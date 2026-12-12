// Service worker:
// 1) Klick på ikonen öppnar (eller fokuserar) tilläggets sidor.
// 2) MCP-brygga: håller en WebSocket mot den lokala MCP-servern (pp-mcp) och
//    utför LÄSANDE anrop via content scriptet i en inloggad Projektportalen-flik.
//    Bryggan använder bara meddelandetypen 'pp-api' (läsning) – aldrig 'pp-api-write'.
importScripts('allowlist.js');

const PP_URL = 'https://new-app.projektportalen.se/workspace';
const PP_MATCH = 'https://new-app.projektportalen.se/*';
const DEFAULT_PORT = 47821;

// ---------------------------------------------------------------- ikon
chrome.action.onClicked.addListener(async () => {
  const { startPage = 'dashboard.html' } = await chrome.storage.local.get('startPage');
  await openPage(startPage);
});

async function openPage(page) {
  const url = chrome.runtime.getURL(page);
  try {
    const ctx = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
    const base = chrome.runtime.getURL('');
    const existing = ctx.find((c) => c.tabId >= 0 && c.documentUrl && c.documentUrl.startsWith(base) && c.documentUrl.split('#')[0] === url);
    if (existing) {
      await chrome.tabs.update(existing.tabId, { active: true });
      if (existing.windowId >= 0) await chrome.windows.update(existing.windowId, { focused: true });
      return;
    }
  } catch { /* äldre Chrome */ }
  await chrome.tabs.create({ url });
}

// ---------------------------------------------------------------- MCP-brygga
let ws = null;
let state = { enabled: false, connected: false, lastError: '', lastRequest: '', requests: 0, blocked: 0 };

function setState(patch) {
  state = { ...state, ...patch };
  chrome.storage.session.set({ mcpState: state }).catch(() => {});
}

async function mcpConfig() {
  const { mcpToken = '', mcpPort = DEFAULT_PORT, mcpEnabled = false } = await chrome.storage.local.get(['mcpToken', 'mcpPort', 'mcpEnabled']);
  return { token: mcpToken, port: Number(mcpPort) || DEFAULT_PORT, enabled: !!mcpEnabled };
}

async function connect() {
  const { token, port, enabled } = await mcpConfig();
  setState({ enabled });
  if (!enabled) { if (ws) { try { ws.close(); } catch {} ws = null; } return; }
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  if (!token) { setState({ connected: false, lastError: 'Ingen token angiven' }); return; }
  try { ws = new WebSocket(`ws://127.0.0.1:${port}`); } catch (e) { setState({ connected: false, lastError: String(e) }); return; }
  const sock = ws;
  sock.onopen = () => sock.send(JSON.stringify({ type: 'hello', token, version: chrome.runtime.getManifest().version }));
  sock.onmessage = async (ev) => {
    let msg; try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.type === 'welcome') { setState({ connected: true, waiting: false, lastError: '' }); return; }
    if (msg.type === 'ping') { try { sock.send(JSON.stringify({ type: 'pong' })); } catch {} return; }
    if (msg.type === 'whoami') {
      // Vem är inloggad i Projektportalen (bara id och roll, inga uppgifter om andra)
      const reply = await whoami().catch((e) => ({ ok: false, error: String((e && e.message) || e) }));
      try { sock.send(JSON.stringify({ type: 'response', id: msg.id, ...reply })); } catch {}
      return;
    }
    if (msg.type === 'request') {
      const reply = await handleRequest(msg).catch((e) => ({ ok: false, error: String((e && e.message) || e) }));
      try { sock.send(JSON.stringify({ type: 'response', id: msg.id, ...reply })); } catch {}
    }
  };
  sock.onclose = (ev) => {
    if (ws === sock) ws = null;
    setState({ connected: false, waiting: !ev.reason && ev.code === 1006, lastError: ev.reason || (ev.code === 1006 ? 'starta Claude Desktop (MCP-tillägget körs inte)' : `stängd (${ev.code})`) });
  };
  sock.onerror = () => {};
}

async function handleRequest({ method, path, query, body }) {
  const m = String(method || 'GET').toUpperCase();
  const deny = PPAllow.checkRead(m, path); // bryggan får bara läsa
  if (deny) { setState({ blocked: state.blocked + 1 }); return { ok: false, error: `Blockerat av tillägget: ${deny}` }; }
  setState({ requests: state.requests + 1, lastRequest: `${m} ${PPAllow.norm(path)}` });
  const tabId = await portalTab();
  const req = { method: m, path: '/' + PPAllow.norm(path), query: query || undefined, body: m === 'POST' ? (body ?? {}) : undefined };
  let res;
  try { res = await chrome.tabs.sendMessage(tabId, { type: 'pp-api', req }); } catch (e) { return { ok: false, error: 'Tappade kontakten med Projektportalen-fliken: ' + e.message }; }
  if (!res) return { ok: false, error: 'Inget svar från Projektportalen-fliken' };
  return res.ok ? { ok: true, data: res.data } : { ok: false, error: res.error, status: res.status };
}

async function whoami() {
  const tabId = await portalTab();
  const r = await ping(tabId);
  if (!r || !r.user) return { ok: false, error: 'Hittade ingen inloggad användare i Projektportalen-fliken' };
  return { ok: true, data: { userId: r.user.userId, clientId: r.user.clientId, roleCode: r.user.roleCode } };
}

async function ping(tabId) {
  try { return await chrome.tabs.sendMessage(tabId, { type: 'pp-ping' }); } catch { return null; }
}

async function readyTab(tabId) {
  let r = await ping(tabId);
  if (!r) {
    try { await chrome.scripting.executeScript({ target: { tabId }, files: ['allowlist.js', 'content.js'] }); r = await ping(tabId); } catch {}
  }
  return r && r.ok && r.loggedIn ? r : null;
}

async function portalTab() {
  const tabs = await chrome.tabs.query({ url: PP_MATCH });
  for (const t of tabs) if (await readyTab(t.id)) return t.id;
  // Ingen inloggad flik: öppna en fäst flik i bakgrunden och vänta på sessionen.
  const tab = tabs[0] || await chrome.tabs.create({ url: PP_URL, active: false, pinned: true });
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (await readyTab(tab.id)) return tab.id;
  }
  throw new Error('Inte inloggad i Projektportalen. Logga in i Chrome (new-app.projektportalen.se) och försök igen.');
}

chrome.runtime.onMessage.addListener((msg, sender, send) => {
  if (!msg || sender.id !== chrome.runtime.id || sender.tab?.url?.startsWith('https://')) return;
  if (msg.type === 'mcp-reconnect') { try { ws && ws.close(); } catch {} ws = null; connect().then(() => send(state)); return true; }
  if (msg.type === 'mcp-state') { send(state); return; }
});

chrome.storage.onChanged.addListener((ch, area) => {
  if (area === 'local' && (ch.mcpEnabled || ch.mcpToken || ch.mcpPort)) { try { ws && ws.close(); } catch {} ws = null; connect(); }
});

chrome.alarms.create('pp-mcp-keepalive', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'pp-mcp-keepalive') connect(); });
chrome.runtime.onStartup.addListener(connect);
chrome.runtime.onInstalled.addListener(connect);
connect();
