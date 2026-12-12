// WebSocket-brygga mellan MCP-servern och Chrome-tillägget.
import { WebSocketServer } from 'ws';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

// Samma allowlist som Chrome-tillägget (extension/allowlist.js). I release-zippen ligger en kopia bredvid.
function loadAllowlist() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const f of [path.join(here, 'allowlist.js'), path.join(here, '..', 'extension', 'allowlist.js')]) {
    if (!fs.existsSync(f)) continue;
    const sandbox = {};
    sandbox.globalThis = sandbox;
    vm.runInNewContext(fs.readFileSync(f, 'utf8'), sandbox, { filename: f });
    if (sandbox.PPAllow) return sandbox.PPAllow;
  }
  throw new Error('allowlist.js saknas');
}
const PPAllow = loadAllowlist();

const log = (...a) => console.error('[pp-mcp]', ...a); // stdout är reserverad för MCP-protokollet

export function loadToken() {
  if (process.env.PP_MCP_TOKEN) return process.env.PP_MCP_TOKEN.trim();
  const dir = path.join(os.homedir(), '.pp-mcp');
  const file = path.join(dir, 'token');
  try { return fs.readFileSync(file, 'utf8').trim(); } catch {}
  const t = crypto.randomBytes(24).toString('hex');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, t, { mode: 0o600 });
  log(`Ny token skapad i ${file}`);
  return t;
}

export class Bridge {
  constructor({ port = 47821, token }) {
    this.port = port;
    this.token = token;
    this.client = null;
    this.pending = new Map();
    this.seq = 0;
    this.listenError = null;
    this.extVersion = null;
  }

  start() {
    this.wss = new WebSocketServer({
      host: '127.0.0.1',
      port: this.port,
      maxPayload: 50 * 1024 * 1024,
      // Bara Chrome-tillägg får ansluta (stoppar vanliga webbsidor som försöker nå localhost)
      verifyClient: ({ origin }) => typeof origin === 'string' && origin.startsWith('chrome-extension://'),
    });
    this.wss.on('error', (e) => {
      this.listenError = e.code === 'EADDRINUSE'
        ? `Port ${this.port} används redan (körs en annan pp-mcp-instans, t.ex. i Claude Desktop och Claude Code samtidigt?)`
        : String(e.message || e);
      log(this.listenError);
    });
    this.wss.on('listening', () => log(`Väntar på tillägget på ws://127.0.0.1:${this.port}`));
    this.wss.on('connection', (ws) => {
      let authed = false;
      const timer = setTimeout(() => { if (!authed) ws.close(4001, 'ingen hello'); }, 5000);
      ws.on('message', (raw) => {
        let msg; try { msg = JSON.parse(raw); } catch { return; }
        if (!authed) {
          if (msg.type === 'hello' && typeof msg.token === 'string' && safeEqual(msg.token, this.token)) {
            authed = true; clearTimeout(timer);
            if (this.client && this.client !== ws) try { this.client.close(4002, 'ersatt'); } catch {}
            this.client = ws; this.extVersion = msg.version || null;
            ws.send(JSON.stringify({ type: 'welcome' }));
            log(`Tillägget anslutet (v${this.extVersion})`);
          } else {
            ws.close(4003, 'fel token');
          }
          return;
        }
        if (msg.type === 'response' && this.pending.has(msg.id)) {
          const { resolve, timer: t } = this.pending.get(msg.id);
          clearTimeout(t); this.pending.delete(msg.id); resolve(msg);
        }
      });
      ws.on('close', () => { if (this.client === ws) { this.client = null; log('Tillägget frånkopplat'); } });
    });
    this.pinger = setInterval(() => { try { this.client?.send(JSON.stringify({ type: 'ping' })); } catch {} }, 20000);
    this.pinger.unref?.();
  }

  status() {
    return {
      lyssnar: !this.listenError, fel: this.listenError || undefined,
      port: this.port, tillaggAnslutet: !!this.client, tillaggVersion: this.extVersion || undefined,
    };
  }

  /** Inloggad användare (userId, clientId, roleCode) från tilläggets Projektportalen-flik. */
  async whoami() {
    if (this.listenError) throw new Error(this.listenError);
    if (!this.client) throw new Error('Chrome-tillägget är inte anslutet. Kontrollera att Chrome är öppet, att tillägget PP Planering är aktivt och att MCP-bryggan är påslagen med rätt token (tilläggets MCP-sida).');
    if (this.me && this.meClient === this.client) return this.me;
    const id = ++this.seq;
    const me = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('Tillägget svarade inte på vem som är inloggad – uppdatera PP Planering till 0.5.0 eller senare.')); }, 30000);
      this.pending.set(id, { timer, resolve: (msg) => (msg.ok ? resolve(msg.data) : reject(new Error(msg.error || 'okänt fel'))) });
      this.client.send(JSON.stringify({ type: 'whoami', id }));
    });
    if (!(Number(me?.userId) > 0)) throw new Error('Kunde inte avgöra inloggad användare');
    this.me = me; this.meClient = this.client;
    return me;
  }

  /** Lager 1: allowlist i servern innan något skickas. */
  async request(method, apiPath, { query, body } = {}) {
    const m = method.toUpperCase();
    const deny = PPAllow.checkRead(m, apiPath); // MCP får ALDRIG skriva
    if (deny) throw new Error(`Blockerat av servern: ${deny}`);
    if (this.listenError) throw new Error(this.listenError);
    if (!this.client) throw new Error('Chrome-tillägget är inte anslutet. Kontrollera att Chrome är öppet, att tillägget PP Planering är aktivt och att MCP-bryggan är påslagen med rätt token (tilläggets MCP-sida).');
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('Timeout (60 s) – inget svar från tillägget')); }, 60000);
      this.pending.set(id, {
        timer,
        resolve: (msg) => (msg.ok ? resolve(decode(msg.data)) : reject(new Error(msg.error || 'okänt fel'))),
      });
      this.client.send(JSON.stringify({ type: 'request', id, method: m, path: apiPath, query, body }));
    });
  }
}

// Vissa endpoints (t.ex. time-manage) returnerar dubbelkodad JSON.
function decode(d) {
  for (let i = 0; i < 2 && typeof d === 'string'; i++) {
    const s = d.trim();
    if (!(s.startsWith('{') || s.startsWith('[') || s.startsWith('"'))) break;
    try { d = JSON.parse(s); } catch { break; }
  }
  return d;
}

function safeEqual(a, b) {
  const A = Buffer.from(a), B = Buffer.from(b);
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}
