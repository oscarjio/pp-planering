const $ = (id) => document.getElementById(id);

async function render() {
  const st = (await chrome.runtime.sendMessage({ type: 'mcp-state' }).catch(() => null)) || {};
  const el = $('status');
  if (!st.enabled) { el.className = 'status off'; el.textContent = 'Avstängd'; }
  else if (st.connected) { el.className = 'status ok'; el.textContent = 'Ansluten till MCP-servern'; }
  else { el.className = 'status bad'; el.textContent = 'Ej ansluten' + (st.lastError ? ' – ' + st.lastError : ''); }
  $('stats').textContent = `Anrop: ${st.requests || 0} · Blockerade: ${st.blocked || 0}` + (st.lastRequest ? ` · Senast: ${st.lastRequest}` : '');
}

(async () => {
  const { mcpToken = '', mcpPort = 47821, mcpEnabled = false } = await chrome.storage.local.get(['mcpToken', 'mcpPort', 'mcpEnabled']);
  $('token').value = mcpToken;
  $('port').value = mcpPort;
  $('enabled').checked = !!mcpEnabled;
  render();
  setInterval(render, 1500);
})();

$('save').addEventListener('click', async () => {
  await chrome.storage.local.set({
    mcpEnabled: $('enabled').checked,
    mcpToken: $('token').value.trim(),
    mcpPort: Number($('port').value) || 47821,
  });
  $('saved').textContent = 'Sparat';
  setTimeout(() => { $('saved').textContent = ''; }, 2000);
  setTimeout(render, 800);
});
