const $ = (id) => document.getElementById(id);

function newTokenValue() {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

async function render() {
  const st = (await chrome.runtime.sendMessage({ type: 'mcp-state' }).catch(() => null)) || {};
  const el = $('status');
  if (!st.enabled) { el.className = 'status off'; el.textContent = 'MCP-bryggan är avstängd'; }
  else if (st.connected) { el.className = 'status ok'; el.textContent = '✓ Claude är ansluten'; }
  // Att vänta på Claude är normalt (Claude Desktop är inte igång) – gul. Rött bara vid fel.
  else { el.className = 'status ' + (st.lastError && !st.waiting ? 'bad' : 'wait'); el.textContent = 'Väntar på Claude' + (st.lastError ? ' – ' + st.lastError : ''); }
  $('stats').textContent = st.enabled ? `Anrop: ${st.requests || 0} · Blockerade: ${st.blocked || 0}` + (st.lastRequest ? ` · Senast: ${st.lastRequest}` : '') : '';
  $('n3').classList.toggle('done', !!st.connected);
}

async function showToken() {
  const { mcpToken = '' } = await chrome.storage.local.get('mcpToken');
  $('tokenView').textContent = mcpToken || '–';
  $('copy').disabled = !mcpToken;
  $('newToken').textContent = mcpToken ? 'Skapa ny token' : 'Skapa token';
  $('n2').classList.toggle('done', !!mcpToken);
}

(async () => {
  const { mcpPort = 47821, mcpEnabled = false } = await chrome.storage.local.get(['mcpPort', 'mcpEnabled']);
  $('port').value = mcpPort;
  $('enabled').checked = !!mcpEnabled;
  await showToken();
  // Finns MCP-filen i tillägget?
  try {
    const r = await fetch(chrome.runtime.getURL('pp-mcp.mcpb'), { method: 'HEAD' });
    if (!r.ok) throw new Error();
    const size = Number(r.headers.get('content-length')) || 0;
    $('dlInfo').textContent = `PP-MCP.mcpb · v${chrome.runtime.getManifest().version}` + (size ? ` · ${(size / 1048576).toFixed(1)} MB` : '');
  } catch {
    $('download').classList.add('disabled');
    $('download').removeAttribute('href');
    $('dlMissing').hidden = false;
  }
  render();
  setInterval(render, 1500);
})();

$('download').addEventListener('click', () => $('n1').classList.add('done'));

$('newToken').addEventListener('click', async () => {
  const { mcpToken = '' } = await chrome.storage.local.get('mcpToken');
  if (mcpToken && !confirm('Skapa en ny token? Den gamla slutar fungera och du måste klistra in den nya i Claude Desktop (tilläggets inställningar).')) return;
  await chrome.storage.local.set({ mcpToken: newTokenValue(), mcpEnabled: true });
  $('enabled').checked = true;
  await showToken();
  $('copied').textContent = 'Ny token skapad – kopiera den och klistra in i Claude Desktop.';
  setTimeout(render, 300);
});

$('copy').addEventListener('click', async () => {
  const { mcpToken = '' } = await chrome.storage.local.get('mcpToken');
  try { await navigator.clipboard.writeText(mcpToken); $('copied').textContent = 'Kopierad.'; }
  catch { $('copied').textContent = 'Kunde inte kopiera automatiskt – markera token och kopiera med Ctrl+C.'; }
  setTimeout(() => { $('copied').textContent = ''; }, 3000);
});

$('save').addEventListener('click', async () => {
  await chrome.storage.local.set({ mcpEnabled: $('enabled').checked, mcpPort: Number($('port').value) || 47821 });
  $('saved').textContent = 'Sparat';
  setTimeout(() => { $('saved').textContent = ''; }, 2000);
  setTimeout(render, 800);
});
$('enabled').addEventListener('change', () => $('save').click());
