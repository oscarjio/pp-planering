// Gemensam allowlist för alla anrop mot new-api.projektportalen.se/api.
// Används av content.js, background.js (MCP-bryggan), OrderPortal-vyn och MCP-servern.
//
// SÄKERHET
// - READ: endast GET + ett fåtal POST som bara LÄSER (ag-grid/paging). Exakta mönster, aldrig prefix:
//   skrivande POST som t.ex. customerInvoices/delete finns i samma namnrymd.
// - WRITE: EN enda endpoint – tidrapportering (actual-times/multiple). Den får bara användas från
//   tilläggets OrderPortal-sida, för den inloggade användarens egna tider. MCP-bryggan kan aldrig skriva.
// - WRITE (forts.): materialrader på order (lägga till / ta bort), med samma begränsningar.
// Lägg bara till en endpoint efter att ha verifierat vad den gör.
(function (root) {
  const ID = '\\d{1,12}';
  const rx = (list) => list.map((s) => new RegExp(s));

  const READ_GET = rx([
    // Projekt / serviceorder
    `^projects/risk-scores$`,
    `^projects/favorite$`,
    `^projects/${ID}$`,
    `^projects-header/${ID}$`,
    `^projects/${ID}/(budget-worked-hours|project-economy|total-reported-user-times|total-reported-Materials|action-status|calculation-history|supplier-invoice-markups)$`,
    `^projects/${ID}/financials/invoice-numbers$`,
    `^projects/${ID}/todos/pagination/${ID}/${ID}/${ID}$`,
    `^projects/project-overview/tasks-users/${ID}$`,
    `^projects/diary-dates?/${ID}$`,
    `^projects/action-statuses$`,
    `^${ID}/tasks/estimate-actual$`,
    `^${ID}/tasks-deviations/(report-time|materials)$`,
    `^service-orders/${ID}/amounts$`,
    `^service-orders/${ID}/comments/pagination/${ID}/${ID}$`,
    `^deviations/(${ID}|detail/${ID}|comments/${ID})$`,
    // Arbetsyta / klient
    `^workspace/(summary|pipeline|my-projects|to-invoice/projects)$`,
    `^getAllQuantityDisplayedInCounter$`,
    `^clients/(projects/amount|reported-hours/total)$`,
    `^clients/${ID}$`,
    // Tid och resurser
    `^time-manage$`,
    `^time-manage/materials$`,
    `^time-types/client$`,
    `^projects/schedule-demand$`,
    `^employees/schedules$`,
    `^projects/un-schedule$`,
    // Kunder, artiklar
    `^article-groups/articles$`,
    `^search/articles/search$`,
    `^articles/${ID}/salesprice/${ID}/${ID}$`,
    // Kundfakturor
    `^customerInvoices/${ID}$`,
    `^customerInvoices-paging$`,
    `^customer-invoices/(draft/counter|wrong-status)$`,
    // Sök
    `^search$`,
  ]);

  const READ_POST = rx([
    `^projects/list$`,
    `^service-order/list$`,
    `^projects/reported-user-times$`,
    `^projects/reported-user-materials$`,
    `^projects/${ID}/financials/(invoices|supplier-invoices|time|material)$`,
    `^projects/${ID}/total-project-claims$`,
    `^project/economy/claim-times$`,
    `^project/project-invoices$`,
    `^project/project-supplier-invoices$`,
    `^customerInvoices-paging$`,
    `^customers-paging$`,
  ]);

  const WRITE_POST = rx([
    `^actual-times/multiple$`,       // tidrapportering: arbetstid, frånvaro, ersättning (skapa/ändra/ta bort)
    `^materials$`,                   // lägga till material på en order
    `^materials/remove-multiple$`,   // ta bort materialrader
  ]);

  function norm(path) {
    return String(path || '').replace(/^\/+/, '').replace(/^api\//, '').split('?')[0].replace(/\/+$/, '');
  }
  function badPath(p) {
    return !/^[A-Za-z0-9/_-]+$/.test(p) || p.includes('..') || p.includes('//');
  }

  /** Läsande anrop. Returnerar null om tillåtet, annars felorsak. */
  function checkRead(method, path) {
    const m = String(method || 'GET').toUpperCase();
    const p = norm(path);
    if (badPath(p)) return `ogiltig sökväg: ${path}`;
    if (m === 'GET') return READ_GET.some((r) => r.test(p)) ? null : `GET ${p} finns inte i läs-allowlisten`;
    if (m === 'POST') return READ_POST.some((r) => r.test(p)) ? null : `POST ${p} finns inte i läs-allowlisten (endast läsande POST tillåts)`;
    return `metod ${m} är blockerad (endast läsning)`;
  }

  /** Skrivande anrop (bara från OrderPortal-sidan). Returnerar null om tillåtet. */
  function checkWrite(method, path) {
    const m = String(method || '').toUpperCase();
    const p = norm(path);
    if (badPath(p)) return `ogiltig sökväg: ${path}`;
    if (m === 'POST' && WRITE_POST.some((r) => r.test(p))) return null;
    return `${m} ${p} får inte skrivas från tillägget (bara tid och material är tillåtet)`;
  }

  /** Validerar body för tidrapportering: bara egna tider, rimliga värden. */
  function checkTimeBody(body, ownUserId) {
    if (!body || typeof body !== 'object') return 'tom body';
    if (Number(body.UserId) !== Number(ownUserId)) return 'du kan bara rapportera dina egna tider';
    if (!/^\d{4}-\d{2}-\d{2}/.test(String(body.Timestamp || ''))) return 'ogiltigt datum';
    const lists = ['ActualTimeRequests', 'AbsenceTimeRequests', 'ClaimsTimeRequests', 'DeletedActualTimeIds', 'DeletedAbsenceTimeIds', 'DeletedClaimsTimeIds'];
    const allowedTop = new Set([...lists, 'UserId', 'Timestamp']);
    for (const k of Object.keys(body)) if (!allowedTop.has(k)) return `okänt fält: ${k}`;
    let n = 0;
    for (const k of lists) {
      const v = body[k] ?? [];
      if (!Array.isArray(v)) return `${k} måste vara en lista`;
      n += v.length;
    }
    if (n === 0) return 'inget att spara';
    if (n > 20) return 'för många rader i ett anrop';
    for (const k of ['ActualTimeRequests', 'AbsenceTimeRequests']) {
      for (const r of body[k] || []) {
        const q = Number(r.Quantity ?? r.Hours ?? 0);
        if (!(q >= 0 && q <= 24)) return 'antal timmar måste vara 0–24';
      }
    }
    for (const r of body.ClaimsTimeRequests || []) {
      const q = Number(r.Quantity ?? 0); // ersättning kan vara mil, km eller kronor
      if (!(q >= 0 && q <= 100000)) return 'ogiltigt antal för ersättning';
      if (!(Number(r.ProjectId) > 0)) return 'ersättning kräver order';
    }
    return null;
  }

  /** Validerar material-body (POST materials). */
  function checkMaterialBody(body, ownUserId) {
    if (!body || typeof body !== 'object') return 'tom body';
    const allowedTop = new Set(['ProjectId', 'ProjectTaskId', 'TaskType', 'UserId', 'DeleteActualMaterialIds', 'ActualAndExpectedMaterialRequests']);
    for (const k of Object.keys(body)) if (!allowedTop.has(k)) return `okänt fält: ${k}`;
    if (Number(body.UserId) !== Number(ownUserId)) return 'du kan bara rapportera material i ditt eget namn';
    if (!(Number(body.ProjectId) > 0)) return 'projekt saknas';
    if ((body.DeleteActualMaterialIds || []).length) return 'borttagning görs separat';
    const rows = body.ActualAndExpectedMaterialRequests;
    if (!Array.isArray(rows) || rows.length < 1 || rows.length > 20) return '1–20 materialrader per anrop';
    for (const r of rows) {
      if (r.ActualMaterialId) return 'befintliga materialrader ändras i Projektportalen';
      const q = Number(r.ReportQty);
      if (!(q > 0 && q < 100000)) return 'ogiltigt antal';
    }
    return null;
  }
  /** Validerar borttagning av material. */
  function checkMaterialRemoveBody(body) {
    if (!body || typeof body !== 'object') return 'tom body';
    const keys = Object.keys(body);
    if (keys.length !== 1 || keys[0] !== 'DeleteActualMaterialIds') return 'bara DeleteActualMaterialIds tillåts';
    const ids = body.DeleteActualMaterialIds;
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 20 || !ids.every((x) => Number.isInteger(x) && x > 0)) return 'ogiltiga material-id';
    return null;
  }
  /** Väljer rätt body-kontroll för en skriv-endpoint. */
  function checkWriteBody(path, body, ownUserId) {
    const p = norm(path);
    if (p === 'actual-times/multiple') return checkTimeBody(body, ownUserId);
    if (p === 'materials') return checkMaterialBody(body, ownUserId);
    if (p === 'materials/remove-multiple') return checkMaterialRemoveBody(body);
    return 'okänd skriv-endpoint';
  }

  const api = { checkRead, checkWrite, checkWriteBody, checkTimeBody, norm };
  root.PPAllow = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
