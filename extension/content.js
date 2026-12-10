// Content script på new-app.projektportalen.se.
// Proxy mot new-api med användarens egen inloggade session (cookies + CSRF-token från sessionStorage).
//
// SÄKERHET (se allowlist.js):
// - 'pp-api'       : endast LÄSANDE anrop i PPAllow.checkRead. Används av planeringen, OrderPortal-vyn och MCP-bryggan.
// - 'pp-api-write' : endast tid (actual-times/multiple) och material (materials, materials/remove-multiple),
//                    endast från tilläggets OrderPortal-sida och endast i den inloggade användarens namn.
//                    Experimentella skrivvägar (datumbyte på tidrad, PUT materials/multiple) tillåts bara när
//                    chrome.storage.local.experimentalWrites === true (avstängt som standard).
(() => {
  const prev = window.__ppPlanering;
  if (prev && prev.alive()) return;
  window.__ppPlanering = { alive: () => { try { return !!chrome.runtime.id; } catch { return false; } } };

  const API = 'https://new-api.projektportalen.se/api/';
  const Allow = globalThis.PPAllow;

  function session() {
    try { return JSON.parse(sessionStorage.getItem('pp_session_rotation') || 'null'); } catch { return null; }
  }

  async function call({ method = 'GET', path, query, body }, { write = false } = {}) {
    method = String(method).toUpperCase();
    if (!Allow) throw new Error('allowlist saknas – ladda om tillägget');
    let experimental = false;
    if (write) {
      try { experimental = (await chrome.storage.local.get('experimentalWrites')).experimentalWrites === true; } catch { experimental = false; }
    }
    const deny = write ? Allow.checkWrite(method, path, { experimental }) : Allow.checkRead(method, path);
    if (deny) throw new Error(`Blockerat av skrivskyddet: ${deny}`);
    const s = session();
    const lu = (s && s.loginUser) || {};
    if (write) {
      const bad = Allow.checkWriteBody(path, body, lu.userId, { experimental });
      if (bad) throw new Error(`Skrivningen nekades: ${bad}`);
    }
    const url = new URL(API + String(path).replace(/^\/+/, ''));
    if (query) {
      for (let [k, v] of Object.entries(query)) {
        if (v === '$clientId') v = lu.clientId;   // platshållare från sessionen
        if (v === '$userId') v = lu.userId;
        if (v === undefined || v === null || v === '') continue;
        url.searchParams.set(k, String(v));
      }
    }
    const headers = { Accept: 'application/json', languageId: '1', 'client-timezone-offset': String(-new Date().getTimezoneOffset()) };
    const hasBody = method === 'POST' || (write && method === 'PUT');
    if (hasBody) {
      if (!s || !s.csrfToken) throw new Error('Ingen inloggad session hittades i Projektportalen.');
      headers['Content-Type'] = 'application/json';
      headers['X-CSRF-Token'] = s.csrfToken;
    }
    const res = await fetch(url.toString(), {
      method, credentials: 'include', headers,
      body: hasBody ? JSON.stringify(body || {}) : undefined,
    });
    const text = await res.text();
    if (!res.ok) {
      let detail = '';
      try { const j = JSON.parse(text); detail = j.detail || j.title || j.Message || ''; } catch { detail = text.slice(0, 200); }
      const err = new Error(res.status === 401
        ? 'Inloggningen i Projektportalen har gått ut – ladda om Projektportalen-fliken och logga in igen.'
        : res.status === 403 ? `Saknar behörighet (403) för ${path}${detail ? ': ' + detail : ''}` : `HTTP ${res.status} för ${path}${detail ? ': ' + detail : ''}`);
      err.status = res.status;
      throw err;
    }
    let data = text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null;
    if (typeof data === 'string') { try { data = JSON.parse(data); } catch { /* dubbelkodad JSON förekommer */ } }
    return data;
  }

  function fromOrderPortalPage(sender) {
    try {
      return sender && sender.id === chrome.runtime.id && !sender.tab /* tilläggssida, inte content script */ &&
        typeof sender.url === 'string' && sender.url.startsWith(chrome.runtime.getURL('orderportal/'));
    } catch { return false; }
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'pp-ping') {
      const s = session();
      sendResponse({
        ok: true,
        loggedIn: !!(s && s.csrfToken),
        user: s && s.loginUser ? {
          userId: s.loginUser.userId, clientId: s.loginUser.clientId,
          clientNumber: s.loginUser.clientNumber, roleCode: s.loginUser.roleCode,
        } : null,
      });
      return;
    }
    if (msg.type === 'pp-api') {
      call(msg.req).then(
        (data) => sendResponse({ ok: true, data }),
        (e) => sendResponse({ ok: false, error: e.message, status: e.status || null }),
      );
      return true;
    }
    if (msg.type === 'pp-api-write') {
      if (!fromOrderPortalPage(sender)) {
        sendResponse({ ok: false, error: 'Skrivning är bara tillåten från tilläggets OrderPortal-sida.' });
        return;
      }
      call(msg.req, { write: true }).then(
        (data) => sendResponse({ ok: true, data }),
        (e) => sendResponse({ ok: false, error: e.message, status: e.status || null }),
      );
      return true;
    }
  });
})();
