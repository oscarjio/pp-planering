// Ersätter Electron-appens preload (window.api) i Chrome-tillägget.
// Samma kontrakt som OrderPortal: varje metod returnerar { ok, data } eller { ok:false, error }.
//
// Läsning   -> 'pp-api'        (allowlist i content scriptet)
// Tid/material -> 'pp-api-write' (actual-times/multiple, materials, materials/remove-multiple – i eget namn)
// Allt annat skrivande (skapa/ändra order, kunder) är AVSTÄNGT i tillägget.
(function () {
  const PP_URL = 'https://new-app.projektportalen.se/workspace';
  const PP_MATCH = 'https://new-app.projektportalen.se/*';
  const DISABLED = 'Avstängt i tillägget – det skriver bara tid och material. Gör detta i Projektportalen.';

  let tabId = null;
  let user = null;        // { UserId, UserName, ClientId, RoleCode }
  let client = null;
  let readyPromise = null;

  async function ping(id) {
    try { return await chrome.tabs.sendMessage(id, { type: 'pp-ping' }); } catch { return null; }
  }
  async function findTab() {
    const tabs = await chrome.tabs.query({ url: PP_MATCH });
    for (const t of tabs) {
      let r = await ping(t.id);
      if (!r) {
        try { await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['allowlist.js', 'content.js'] }); r = await ping(t.id); } catch {}
      }
      if (r && r.ok && r.loggedIn) { tabId = t.id; return r; }
    }
    return null;
  }

  function banner(show) {
    let el = document.getElementById('ppConnectBanner');
    if (!show) { if (el) el.remove(); return; }
    if (el) return;
    el = document.createElement('div');
    el.id = 'ppConnectBanner';
    el.className = 'pp-connect-banner';
    el.innerHTML = '<span>Väntar på en inloggad Projektportalen-flik…</span>';
    const b = document.createElement('button');
    b.textContent = 'Öppna Projektportalen';
    b.addEventListener('click', () => chrome.tabs.create({ url: PP_URL, active: true }));
    el.appendChild(b);
    document.body.appendChild(el);
  }

  async function connect() {
    for (;;) {
      const r = await findTab();
      if (r) {
        banner(false);
        user = { UserId: r.user.userId, ClientId: r.user.clientId, RoleCode: r.user.roleCode, UserName: '' };
        client = new window.ProjektportalenClient({ transport, user });
        // Namn: slå upp i Hantera tid (samma källa som Projektportalen visar)
        try {
          const iso = (d) => d.toISOString().slice(0, 10);
          const today = new Date();
          const data = await transport({ method: 'GET', path: '/time-manage', query: { StartDate: iso(today), EndDate: iso(today), ShowSevenDays: true } });
          const me = (data && data.AllUsersReportTime || []).find((u) => Number(u.UserId) === Number(user.UserId));
          if (me) { user.UserName = me.UserName; client.digestAuth.username = me.UserName; }
        } catch { /* namn är bara kosmetiskt */ }
        const av = document.getElementById('ppUserAvatar');
        if (av && user.UserName) {
          av.title = user.UserName;
          av.textContent = user.UserName.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
        }
        return;
      }
      banner(true);
      await new Promise((res) => setTimeout(res, 2000));
    }
  }
  const ready = () => (readyPromise ||= connect());

  async function send(type, req) {
    if (tabId == null) await findTab();
    let res;
    try { res = await chrome.tabs.sendMessage(tabId, { type, req }); }
    catch {
      const t = await findTab();
      if (!t) { const e = new Error('Tappade kontakten med Projektportalen-fliken. Öppna Projektportalen och logga in.'); e.status = 0; throw e; }
      res = await chrome.tabs.sendMessage(tabId, { type, req });
    }
    if (!res) throw new Error('Inget svar från Projektportalen-fliken.');
    if (!res.ok) { const e = new Error(res.error || 'Okänt fel'); e.status = res.status; throw e; }
    return res.data;
  }

  function transport({ method, path, query, body, write }) {
    return send(write ? 'pp-api-write' : 'pp-api', { method, path, query, body });
  }

  // ---------------------------------------------------------------- tidrader
  // Renderern identifierar rader som "a_<ActualTimeId>", "UserAbsenceTimeList_<ActualTimeId>",
  // "UserClaimsTimeList_<ClaimsTimeId>". Varje hämtad vecka indexeras så att ändra/ta bort alltid
  // utgår från originalraden (annars nollställs moment/tidkod eller fel typ av rad träffas).
  // Body-formaten följer nya Projektportalens egen tidrapportering (verifierat i appens kod 2026-12-09):
  //   arbetstid  ActualTimeRequests  {ActualTimeId, ProjectId, ProjectTaskId, TimeTypeId, Billable, DeviationId, Quantity, InvoiceQuantity, Comment, InvoiceAble}
  //   frånvaro   AbsenceTimeRequests {AbsenceId (= radens ActualTimeId, 0 = ny), AbsenceTypeId, Quantity, Comment}
  //   ersättning ClaimsTimeRequests  {ProjectId, ClaimsTimeId (0 = ny), TimeTypeId, Quantity, InvoiceQuantity, InvoiceAble, Comment}
  //   ta bort    DeletedActualTimeIds / DeletedAbsenceTimeIds (ActualTimeId) / DeletedClaimsTimeIds (ClaimsTimeId)
  const timeIndex = new Map(); // "actual:123" -> { raw, date }
  function indexWeek(data) {
    const me = (data && data.AllUsersReportTime || []).find((u) => Number(u.UserId) === Number(user.UserId));
    if (!me) return;
    const add = (kind, list, idKey) => (list || []).forEach((r) => {
      const id = r[idKey];
      if (id != null && id !== 0) timeIndex.set(`${kind}:${id}`, { raw: r, date: String(r.ReportDate || r.Timestamp || '').slice(0, 10) });
    });
    add('actual', me.UserActualTimeList, 'ActualTimeId');
    add('absence', me.UserAbsenceTimeList, 'ActualTimeId');
    add('claims', me.UserClaimsTimeList, 'ClaimsTimeId');
  }
  function parseTimeId(id) {
    const s = String(id);
    let m;
    if ((m = s.match(/^a_(\d+)$/)) || (m = s.match(/^(\d+)$/))) return { kind: 'actual', id: Number(m[1]) };
    if ((m = s.match(/Absence[A-Za-z]*_(\d+)$/))) return { kind: 'absence', id: Number(m[1]) };
    if ((m = s.match(/Claim[A-Za-z]*_(\d+)$/))) return { kind: 'claims', id: Number(m[1]) };
    throw new Error('Kan inte avgöra vilken tidrad som avses – ladda om veckan och försök igen.');
  }
  function lookup(id) {
    const p = parseTimeId(id);
    const hit = timeIndex.get(`${p.kind}:${p.id}`);
    if (!hit) throw new Error('Hittade inte originalraden. Ladda om veckan och försök igen.');
    return { ...p, ...hit };
  }
  const emptyBatch = (date) => ({
    ActualTimeRequests: [], AbsenceTimeRequests: [], ClaimsTimeRequests: [],
    DeletedActualTimeIds: [], DeletedAbsenceTimeIds: [], DeletedClaimsTimeIds: [],
    UserId: user.UserId, Timestamp: date,
  });
  const postTime = (body) => client._request('POST', '/actual-times/multiple', { body });
  // "Experimentella skrivfunktioner" (avstängt som standard). Kontrolleras även i content.js/allowlist.js.
  async function experimental() {
    try { return (await chrome.storage.local.get('experimentalWrites')).experimentalWrites === true; } catch { return false; }
  }
  const EXP_HINT = 'Slå på "Experimentella skrivfunktioner" i OrderPortal-menyn för att göra det här i tillägget, eller gör det i Projektportalen.';
  const num = (v, d = 0) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : d; };

  let timeTypesCache = null;
  async function timeTypes() { return (timeTypesCache ||= await client.getTimeTypes()) || []; }
  async function absenceTypeFor(timeTypeId) {
    const tt = (await timeTypes()).find((t) => Number(t.TimeTypeId) === Number(timeTypeId));
    return tt && tt.AbsenceTypeId > 0 ? Number(tt.AbsenceTypeId) : null;
  }
  // Nya API:et skickar bara TimeTypeId på tidraderna – fyll i namnet så att vyn visar rätt tidkod.
  async function nameTimeTypes(data) {
    let list = [];
    try { list = await timeTypes(); } catch { return; }
    const byId = new Map(list.map((t) => [Number(t.TimeTypeId), t.Name]));
    for (const u of (data && data.AllUsersReportTime) || []) {
      for (const k of ['UserActualTimeList', 'UserClaimsTimeList']) {
        for (const r of u[k] || []) {
          if (!r.TimeTypeName && Number(r.TimeTypeId) > 0 && byId.has(Number(r.TimeTypeId))) r.TimeTypeName = byId.get(Number(r.TimeTypeId));
        }
      }
    }
  }

  // Strikt uppslag: ordernumret måste matcha exakt en order, annars avbryts (aldrig gissa projekt-id).
  async function resolveProject(args) {
    if (args.projectId) return Number(args.projectId);
    let nr = args.projectNumber ?? args.projektNumber;
    if (nr == null || String(nr).trim() === '') return null;
    nr = String(nr).trim().split(/\s+/)[0];
    const res = await client.listServiceOrders({ keyword: nr, endRow: 50 });
    const rows = (res && (res.Rows || res.rows)) || [];
    let hits = rows.filter((r) => String(r.ProjectNumber) === nr);
    if (!hits.length) {
      const pl = await client._request('POST', '/projects/list', { body: { StartRow: 0, EndRow: 50, SortModel: [], FilterModel: {}, RowGroupCols: [], ValueCols: [], TabIndex: 4, Keyword: nr, GroupKeys: [] } });
      hits = ((pl && pl.Rows) || []).filter((r) => String(r.ProjectNumber) === nr);
    }
    if (hits.length !== 1) throw new Error(hits.length ? `Ordernummer ${nr} är inte entydigt.` : `Hittade ingen order med nummer ${nr}.`);
    return Number(hits[0].ProjectId);
  }

  async function createTime(args) {
    const category = args.category || 'actual';
    const date = String(args.datum || '').slice(0, 10);
    const q = num(args.antal);
    if (!(q > 0)) throw new Error('Ange antal timmar.');
    if (category === 'absence') {
      const absId = await absenceTypeFor(args.timeTypeId);
      if (!absId) throw new Error('Tidkoden är inte en frånvarokod.');
      const body = emptyBatch(date);
      body.AbsenceTimeRequests.push({ AbsenceId: 0, AbsenceTypeId: absId, Quantity: q, Comment: args.text || '' });
      return postTime(body);
    }
    if (category === 'claims') {
      const pid = await resolveProject(args);
      if (!pid) throw new Error('Välj kundorder för ersättningen.');
      const body = emptyBatch(date);
      body.ClaimsTimeRequests.push({ ProjectId: pid, ClaimsTimeId: 0, TimeTypeId: Number(args.timeTypeId), Quantity: q, InvoiceQuantity: q, InvoiceAble: true, Comment: args.text || '' });
      return postTime(body);
    }
    // Arbetstid: OrderPortals logik (slår upp projekt och moment) – formatet är verifierat.
    const pid = await resolveProject(args);
    if (!pid) throw new Error('Välj kundorder.');
    return client.createTimeEntry({ ...args, projectId: pid, userId: user.UserId });
  }

  async function deleteTime(id) {
    const t = lookup(id);
    const body = emptyBatch(t.date);
    ({ actual: body.DeletedActualTimeIds, absence: body.DeletedAbsenceTimeIds, claims: body.DeletedClaimsTimeIds })[t.kind].push(t.id);
    return postTime(body);
  }

  async function updateTime(id, patch) {
    const t = lookup(id);
    const newDate = String(patch.Timestamp || patch.datum || t.date).slice(0, 10);
    const o = t.raw;
    const q = num(patch.Quantity ?? patch.antal ?? o.Quantity);
    const comment = patch.Comment ?? patch.text ?? o.Comment ?? '';
    if (newDate !== t.date) {
      // D1 (experimentellt): flytta raden = ta bort originalet och skapa en kopia på nya datumet i samma anrop.
      if (!(await experimental())) throw new Error('Datum kan inte ändras på en befintlig rad – ta bort raden och lägg in den på nytt. ' + EXP_HINT);
      if (t.kind !== 'actual') throw new Error('Bara arbetstid kan flyttas till ett annat datum. Ta bort raden och lägg in den på nytt.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(newDate)) throw new Error('Ogiltigt datum.');
      if (!(q > 0 && q <= 24)) throw new Error('Antal timmar måste vara 0–24.');
      const body = emptyBatch(newDate);
      body.DeletedActualTimeIds.push(t.id);
      body.ActualTimeRequests.push({
        ActualTimeId: 0, ProjectId: o.ProjectId, ProjectTaskId: o.ProjectTaskId || 0,
        TimeTypeId: o.TimeTypeId ?? 0, DeviationId: o.DeviationId || 0,
        Billable: o.Billable ?? o.IsInvoice ?? true, InvoiceAble: o.InvoiceAble ?? true, Quantity: q,
        InvoiceQuantity: (o.InvoiceQuantity == null || num(o.InvoiceQuantity) === num(o.Quantity)) ? q : o.InvoiceQuantity,
        Comment: comment,
      });
      return postTime(body);
    }
    const body = emptyBatch(t.date);
    if (t.kind === 'actual') {
      body.ActualTimeRequests.push({
        ActualTimeId: t.id, ProjectId: o.ProjectId, ProjectTaskId: o.ProjectTaskId || 0,
        TimeTypeId: o.TimeTypeId ?? 0, DeviationId: o.DeviationId || 0,
        Billable: o.Billable ?? o.IsInvoice ?? true, InvoiceAble: o.InvoiceAble ?? true, Quantity: q,
        // Fakturerbart antal följer med om det var samma som antal, annars behålls det
        InvoiceQuantity: (o.InvoiceQuantity == null || num(o.InvoiceQuantity) === num(o.Quantity)) ? q : o.InvoiceQuantity,
        Comment: comment,
      });
    } else if (t.kind === 'absence') {
      const absId = o.AbsenceTypeId || await absenceTypeFor(o.TimeTypeId);
      if (!absId) throw new Error('Kunde inte avgöra frånvarotyp – ändra raden i Projektportalen.');
      body.AbsenceTimeRequests.push({ AbsenceId: t.id, AbsenceTypeId: absId, Quantity: q, Comment: comment });
    } else {
      body.ClaimsTimeRequests.push({
        ProjectId: o.ProjectId, ClaimsTimeId: t.id, TimeTypeId: o.TimeTypeId, Quantity: q,
        InvoiceQuantity: (o.InvoiceQuantity == null || num(o.InvoiceQuantity) === num(o.Quantity)) ? q : o.InvoiceQuantity,
        InvoiceAble: o.InvoiceAble ?? true, Comment: comment,
      });
    }
    return postTime(body);
  }

  // ---------------------------------------------------------------- material
  const materialIds = new Set(); // id:n från senast hämtade materiallistor (borttagning kräver träff här)
  const materialRows = new Map(); // id -> { raw, projectId } för ändring (experimentellt)
  function indexMaterials(data, pid) {
    const rows = Array.isArray(data) ? data : (data && (data.rows || data.Rows || data.Items || data.Data)) || [];
    for (const r of rows) if (r && r.ActualMaterialId) {
      materialIds.add(Number(r.ActualMaterialId));
      materialRows.set(Number(r.ActualMaterialId), { raw: r, projectId: Number(r.ProjectId || pid) || 0 });
    }
  }
  async function deleteMaterial(id) {
    const ids = (Array.isArray(id) ? id : [id]).map((x) => Number(String(x).replace(/\D+/g, '')));
    if (!ids.length || ids.some((x) => !materialIds.has(x))) throw new Error('Hittade inte materialraden – ladda om ordern och försök igen.');
    return client.deleteOrderMaterial(ids);
  }
  // D2 (experimentellt): ändra antal/pris/kommentar på befintlig materialrad via PUT materials/multiple.
  // Raden byggs från originalet så att artikel, enhet och moment följer med.
  async function updateMaterial(id, patch = {}) {
    if (!(await experimental())) throw new Error('Befintliga materialrader ändras i Projektportalen (eller ta bort och lägg till på nytt här). ' + EXP_HINT);
    const mid = Number(String(id).replace(/\D+/g, ''));
    const hit = materialRows.get(mid);
    if (!hit) throw new Error('Hittade inte materialraden – ladda om ordern och försök igen.');
    const o = hit.raw;
    const pick = (...k) => { for (const x of k) if (o[x] != null && o[x] !== '') return o[x]; return undefined; };
    const q = num(patch.antal ?? patch.ReportQty ?? pick('ReportedQty', 'ReportQty', 'Quantity'));
    if (!(q > 0 && q < 100000)) throw new Error('Ange ett antal större än 0.');
    const price = num(patch.prisPerEnhet ?? patch.Price ?? pick('Price', 'UnitPrice', 'SalesPrice'));
    const oldQ = num(pick('ReportedQty', 'ReportQty', 'Quantity'));
    const oldInv = pick('ReportInvoiceQty', 'InvoiceQty');
    let taskId = Number(pick('ProjectTaskId')) || 0;
    let taskType = Number(pick('TaskType')) || 0;
    if (!taskId) {
      const tasks = await client._request('GET', `/${encodeURIComponent(hit.projectId)}/tasks-deviations/materials`);
      const t = Array.isArray(tasks) ? tasks[0] : null;
      taskId = Number(t && t.ProjectTaskId) || 0; taskType = Number(t && t.TaskType) || taskType;
    }
    const row = {
      ActualMaterialId: mid,
      Name: String(pick('ArticleName', 'MaterialName', 'Name') || ''),
      ArticleId: Number(pick('ArticleId')) || 0,
      ArticleNumber: String(pick('ArticleNumber') || ''),
      MaterialUnitId: Number(pick('MaterialUnitId', 'UnitId')) || 0,
      ReportQty: q,
      ReportInvoiceQty: (oldInv == null || num(oldInv) === oldQ) ? q : num(oldInv),
      BudgetQty: num(pick('BudgetQty')),
      Price: price,
      Total: Math.round(q * price * 100) / 100,
      CostPrice: num(pick('CostPrice')),
      GrossPrice: num(pick('GrossPrice')),
      PurchasePrice: num(pick('PurchasePrice')),
      Discount: num(pick('Discount')),
      InvoiceAble: pick('InvoiceAble') ?? true,
      WholeSaleId: Number(pick('WholeSaleId')) || 0,
      Comment: String(patch.Comment ?? patch.kommentar ?? pick('Comment') ?? ''),
      CreateDate: String(pick('CreateDate', 'Timestamp', 'ReportDate') || new Date().toISOString()),
    };
    const body = { ProjectId: hit.projectId, ProjectTaskId: taskId, TaskType: taskType, UserId: user.UserId,
      DeleteActualMaterialIds: [], ActualAndExpectedMaterialRequests: [row] };
    return client._request('PUT', '/materials/multiple', { body });
  }

  // ---------------------------------------------------------------- denna månad
  // Mina ordrar som är aktuella för månadens fakturering: där jag skrivit tid i månaden eller som
  // skapats i månaden (bland mina ordrar). Belopp att fakturera från arbetsytans "Att fakturera".
  async function ordersThisMonth() {
    const pad = (n) => String(n).padStart(2, '0');
    const now = new Date();
    const manad = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
    const from = `${manad}-01`, to = `${manad}-${pad(now.getDate())}`;
    const [tm, mine, toInv, list] = await Promise.all([
      client._request('GET', '/time-manage', { query: { StartDate: from, EndDate: to, ShowSevenDays: false } }),
      client._request('GET', '/workspace/my-projects').catch(() => []),
      client._request('GET', '/workspace/to-invoice/projects', { query: { scope: 'mine' } }).catch(() => []),
      client._request('POST', '/projects/list', { body: { StartRow: 0, EndRow: 2000, SortModel: [], FilterModel: {}, RowGroupCols: [], ValueCols: [], TabIndex: 4, Keyword: '', GroupKeys: [] } }),
    ]);
    const me = ((tm && tm.AllUsersReportTime) || []).find((u) => Number(u.UserId) === Number(user.UserId));
    const tid = new Map();
    for (const r of (me && me.UserActualTimeList) || []) {
      if (Number(r.UserId) && Number(r.UserId) !== Number(user.UserId)) continue;
      const pid = Number(r.ProjectId); if (!pid) continue;
      const t = tid.get(pid) || { timmar: 0, dagar: new Set(), rad: r };
      t.timmar += Number(r.Quantity) || 0;
      t.dagar.add(String(r.ReportDate || r.Timestamp || '').slice(0, 10));
      tid.set(pid, t);
    }
    const mina = new Set((Array.isArray(mine) ? mine : []).map((x) => Number(x.ProjectId)));
    const att = new Map((Array.isArray(toInv) ? toInv : []).map((x) => [Number(x.ProjectId), x]));
    const rows = (list && list.Rows) || [];
    const byId = new Map(rows.map((x) => [Number(x.ProjectId), x]));
    const skapad = (x) => String(x.CreatedString || x.Created || '').slice(0, 7) === manad;
    const ids = new Set([...tid.keys(), ...rows.filter((x) => mina.has(Number(x.ProjectId)) && skapad(x)).map((x) => Number(x.ProjectId))]);
    return [...ids].map((pid) => {
      const t = tid.get(pid);
      const raw = byId.get(pid) || {
        ProjectId: pid, ProjectNumber: String((t && t.rad.ProjectName) || '').split(' - ')[0] || pid,
        ProjectName: String((t && t.rad.ProjectName) || '').split(' - ').slice(1).join(' - '), CustomerName: (t && t.rad.CustomerName) || '',
      };
      const a = att.get(pid);
      return { ...raw, _manad: {
        minaTimmar: t ? Math.round(t.timmar * 100) / 100 : 0, dagar: t ? [...t.dagar].filter(Boolean).sort() : [],
        skapadIMånaden: skapad(raw), attFakturera: a ? Number(a.Total) || 0 : 0, fakturautkast: !!(a && a.HasDraftInvoice),
      } };
    }).sort((x, y) => y._manad.attFakturera - x._manad.attFakturera || y._manad.minaTimmar - x._manad.minaTimmar);
  }

  const wrap = (fn) => async (...args) => {
    try { await ready(); return { ok: true, data: await fn(...args) }; }
    catch (e) { return { ok: false, error: e.message }; }
  };
  const disabled = async () => ({ ok: false, error: DISABLED });

  window.api = {
    getVersion: async () => chrome.runtime.getManifest().version,
    authStatus: async () => {
      await ready();
      return { authenticated: true, user: { ...user, FullName: user.UserName, ClientName: 'Projektportalen' } };
    },
    login: disabled,
    setDigestManually: disabled,
    notifyAuthSuccess: async () => ({ ok: true }),
    logout: async () => { await chrome.tabs.create({ url: PP_URL, active: true }); return { ok: true }; },

    serviceOrders: {
      list: wrap((args) => client.listServiceOrders(args)),
      thisMonth: wrap(() => ordersThisMonth()),
      get: wrap((id) => client.getServiceOrder(id)),
      timeEntries: wrap((pid) => client.getOrderTimeEntries(pid)),
      create: disabled,
      update: disabled,
    },
    customers: { list: wrap((args) => client.listCustomers(args)) },
    time: {
      getWeek: wrap(async (args) => { const d = await client.getTimeWeek(args); indexWeek(d); await nameTimeTypes(d); return d; }),
      create: wrap((args) => createTime(args)),
      update: wrap((id, patch) => updateTime(id, patch)),
      delete: wrap((id) => deleteTime(id)),
    },
    materials: {
      list: wrap(async (pid, opts) => { const d = await client.getOrderMaterials(pid, opts || {}); indexMaterials(d, pid); return d; }),
      create: wrap((args) => client.addOrderMaterial({ ...args, userId: user.UserId })),
      update: wrap((id, patch) => updateMaterial(id, patch)),
      delete: wrap((id) => deleteMaterial(id)),
    },
    articles: {
      search: wrap((args) => client.searchArticlesBroad(args || {})),
      snabbval: wrap((args) => client.searchArticlesSnabbval(args || {})),
      groups: wrap(() => client.getArticleGroups()),
      salesprice: wrap((articleId, projectId) => client.getArticleSalesPrice(articleId, projectId)),
    },
    timeTypes: { list: wrap(() => timeTypes()) },
    invoices: {
      customer: wrap((pid, args) => client.getOrderCustomerInvoices(pid, args)),
      supplier: wrap((pid, args) => client.getOrderSupplierInvoices(pid, args)),
      pdf: async (id, type, meta) => {
        const toBlobUrl = (b64) => {
          const bin = atob(b64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          return URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
        };
        // Leverantörsfaktura: PDF via Projektportalens Fortnox-integration (samma som webbappen och mobilappen).
        // Radens SupplierInvoiceUrl pekar mot api.fortnox.se och kräver Fortnox-nycklar – den går inte att öppna.
        const fortnoxId = Number(meta && (meta.integrationInformationId ?? meta.IntegrationInformationId));
        const given = meta && (meta.givenNumber ?? meta.GivenNumber);
        if (type === 'supplier' && fortnoxId > 0 && given != null && given !== '') {
          try {
            await ready();
            const b64 = await client.getSupplierInvoicePdfBase64(fortnoxId, given);
            return { ok: true, dataUrl: toBlobUrl(b64) };
          } catch (e) {
            return { ok: false, error: `${e.message || e} – öppna fakturan i Projektportalen.` };
          }
        }
        const url = [meta && meta.fileUrl, meta && meta.invoiceFileUrl, meta && (meta.SupplierInvoiceUrl || meta.supplierInvoiceUrl)]
          .find((u) => typeof u === 'string' && /^https:\/\//.test(u) && !/fortnox\.se/i.test(u));
        if (url) { await chrome.tabs.create({ url, active: true }); return { ok: true, openedInTab: true }; }
        if (type === 'supplier') return { ok: false, error: 'Leverantörsfakturan saknar Fortnox-koppling – öppna den i Projektportalen.' };
        // Kundfaktura: GET customer-invoices/{id}/pdf ger base64 → Blob-URL som visas i PDF-rutan (C2).
        if (type === 'customer' && Number(id) > 0) {
          try {
            await ready();
            const b64 = await client.getCustomerInvoicePdfBase64(id);
            return { ok: true, dataUrl: toBlobUrl(b64) };
          } catch (e) {
            return { ok: false, error: `${e.message || e} – öppna fakturan i Projektportalen.` };
          }
        }
        return { ok: false, error: 'PDF kan inte visas i tillägget – öppna fakturan i Projektportalen.' };
      },
    },
    // Egenkontroller, dokument och dagbok – bara läsning (C1)
    kma: {
      checklists: wrap((pid) => client.getOrderChecklists(pid)),
      documents: wrap((pid) => client.getOrderDocuments(pid)),
      diary: wrap((pid) => client.getOrderDiary(pid)),
    },
    dashboard: { counters: wrap(async () => ({})) },
    settings: {
      experimental: async () => experimental(),
      setExperimental: async (on) => { await chrome.storage.local.set({ experimentalWrites: on === true }); return { ok: true }; },
    },

    // PDF-export av order: öppna utskriftsvy (välj "Spara som PDF").
    printOrderPdf: async ({ html }) => {
      const blob = new Blob([html], { type: 'text/html' });
      const url = URL.createObjectURL(blob);
      const w = window.open(url, '_blank');
      if (!w) return { ok: false, error: 'Popup blockerad' };
      w.addEventListener('load', () => setTimeout(() => w.print(), 300));
      return { ok: true, printDialog: true };
    },
  };

  ready();
})();
