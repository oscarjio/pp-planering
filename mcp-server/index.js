#!/usr/bin/env node
// pp-mcp – read-only MCP-server för Projektportalen.
// Alla anrop går via Chrome-tillägget och användarens inloggade session.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { Bridge, loadToken } from './bridge.js';

const PORT = Number(process.env.PP_MCP_PORT) || 47821;
const bridge = new Bridge({ port: PORT, token: loadToken() });
bridge.start();

const get = (p, query) => bridge.request('GET', p, { query });
const post = (p, body) => bridge.request('POST', p, { body });

// ---------- hjälpfunktioner ----------
// Fältnamn som aldrig skickas till Claude: personnummer, lösenord/tokens, bankuppgifter samt
// portkod, larmkod och nyckeluppgifter från arbetsplatsen (EntranceCode, KeyLocation, KeyNumber …).
const SENSITIVE = /social.?security|personnummer|personal.?number|password|secret|token|apikey|api_key|bankaccount|bank.?account|iban|bankgiro|plusgiro|clearing|entrance.?code|door.?code|gate.?code|portkod|alarm.?code|larmkod|key.?location|key.?number|key.?box|nyckel/i;
function clean(v) {
  if (Array.isArray(v)) return v.map(clean);
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) {
      if (SENSITIVE.test(k)) continue;
      if (x === null || x === undefined || x === '' || (Array.isArray(x) && x.length === 0)) continue;
      o[k] = clean(x);
    }
    return o;
  }
  if (typeof v === 'number' && !Number.isInteger(v)) return Math.round(v * 100) / 100;
  return v;
}
const MAX = 80000;
function out(obj) {
  let s = JSON.stringify(clean(obj), null, 1);
  if (s.length > MAX) s = s.slice(0, MAX) + `\n… [avkortat: ${s.length} tecken totalt – begränsa urvalet]`;
  return { content: [{ type: 'text', text: s }] };
}
const fail = (e) => ({ isError: true, content: [{ type: 'text', text: String(e?.message || e) }] });
const tool = (name, description, shape, fn) =>
  server.registerTool(name, { description, inputSchema: shape, annotations: { readOnlyHint: true, openWorldHint: true } },
    async (args) => { try { return await fn(args || {}); } catch (e) { return fail(e); } });
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]));
const d10 = (s) => (typeof s === 'string' ? s.slice(0, 10) : s);
const grid = (end, extra = {}) => ({ StartRow: 0, EndRow: end, SortModel: [], FilterModel: {}, RowGroupCols: [], GroupKeys: [], ValueCols: [], ...extra });
const typNamn = (t) => (t === 1 ? 'Projekt' : t === 2 ? 'Serviceorder' : t);
const isoDate = (d) => d.toISOString().slice(0, 10);
function lastWeek() {
  const now = new Date(); const day = (now.getDay() + 6) % 7; // mån = 0
  const mon = new Date(now); mon.setDate(now.getDate() - day - 7);
  const sun = new Date(mon); sun.setDate(mon.getDate() + 6);
  return [isoDate(mon), isoDate(sun)];
}
const ID = z.number().int().positive();

// ---------- server ----------
const server = new McpServer(
  { name: 'projektportalen', version: '0.4.0' },
  { instructions:
    'Read-only-åtkomst till Projektportalen (projekt, serviceordrar, kundfakturor, leverantörsfakturor, tid, material, kommentarer, tidrapportering, egenkontroller, protokoll, dagbok, dokument, arbetsplats). ' +
    'Data begränsas av den inloggade användarens roll. Inget kan skrivas eller ändras. ' +
    'Börja ofta med `sok` (global sökning) eller `lista_projekt` för att hitta ProjectId; `order_allt` ger sedan allt om en order i ett anrop; `kundfaktura` tar fakturanummer direkt. ' +
    'Portkoder, larmkoder, nyckeluppgifter, personnummer och bankuppgifter filtreras bort och ska inte efterfrågas. ' +
    'Belopp är i SEK. Svara på svenska.' });

tool('status', 'Visar om MCP-servern är ansluten till Chrome-tillägget och om användaren är inloggad.', {}, async () => {
  const s = bridge.status();
  if (s.tillaggAnslutet) {
    try { await get('workspace/summary', { scope: 'mine' }); s.inloggad = true; } catch (e) { s.inloggad = false; s.inloggningsfel = e.message; }
  }
  return out(s);
});

tool('sok', 'Global sökning i Projektportalen (samma som Ctrl+K): projekt, serviceordrar, kommentarer, ÄTA, avvikelser, fakturor m.m. Ger ProjectId/InvoiceId att använda i andra verktyg.',
  { sokord: z.string().min(1).describe('Fritext, t.ex. kundnamn, ordernummer, adress, ord i en kommentar'), max: z.number().int().min(1).max(100).optional() },
  async ({ sokord, max = 30 }) => {
    const r = await get('search', { ClientId: '$clientId', UserId: '$userId', Keyword: sokord, OrderByFieldName: 'Score' });
    const rows = (Array.isArray(r) ? r : []).slice(0, max).map((x) => {
      const d = x.Document || {};
      return { typ: d.Type, ...pick(d, ['ProjectId', 'ProjectTypeId', 'ProjectCommentId', 'DeviationId', 'InvoiceId', 'SupplierInvoiceId', 'Number', 'Name', 'CustomerName', 'Manager', 'Address', 'City', 'Active', 'Booked']),
        Description: typeof d.Description === 'string' ? d.Description.slice(0, 300) : undefined,
        CreateDate: d10(d.CreateDate), StartDate: d10(d.StartDate), EndDate: d10(d.EndDate) };
    });
    return out({ antal: rows.length, traffar: rows });
  });

tool('lista_projekt', 'Listar projekt och serviceordrar med status, kund, projektledare, datum och upparbetat (tid/material i kr). Filtrering sker på fritext, status, typ och projektledare.',
  {
    sok: z.string().optional().describe('Fritext (nummer, namn, kund)'),
    status: z.string().optional().describe('T.ex. "Pågående", "Tilldelad", "Öppna", "Avslutad" (delsträng, skiftlägesokänsligt)'),
    typ: z.enum(['projekt', 'serviceorder']).optional(),
    projektledare: z.string().optional().describe('Delsträng av projektledarens namn'),
    max: z.number().int().min(1).max(500).optional(),
  },
  async ({ sok = '', status, typ, projektledare, max = 100 }) => {
    const r = await post('projects/list', { StartRow: 0, EndRow: 1000, SortModel: [], FilterModel: {}, RowGroupCols: [], ValueCols: [], TabIndex: 4, Keyword: sok, GroupKeys: [] });
    let rows = r.Rows || [];
    if (status) rows = rows.filter((x) => (x.StatusName || '').toLowerCase().includes(status.toLowerCase()));
    if (typ) rows = rows.filter((x) => x.ProjectType === (typ === 'projekt' ? 1 : 2));
    if (projektledare) rows = rows.filter((x) => `${x.ProjectManager || ''} ${x.ProjectManager2 || ''}`.toLowerCase().includes(projektledare.toLowerCase()));
    const total = rows.length;
    rows = rows.slice(0, max).map((x) => ({
      ...pick(x, ['ProjectId', 'ProjectNumber', 'ProjectName', 'StatusName', 'CustomerName', 'ProjectManager', 'PriceType', 'TimeRecordsTotal', 'MaterialsTotal', 'Price', 'DeviationCount']),
      Typ: typNamn(x.ProjectType), StartDate: d10(x.StartDate), EndDate: d10(x.EndDate),
    }));
    return out({ antalTraffar: total, visas: rows.length, projekt: rows });
  });

tool('projekt_oversikt', 'Översikt för ett projekt/serviceorder: beskrivning, datum, budget vs utfall i timmar, ekonomi (normal/ÄTA/avvikelse), åtgärder och försenade att-göra, moment och personal.',
  { projektId: ID },
  async ({ projektId }) => {
    const [head, econ, hours, action, tasks] = await Promise.allSettled([
      get(`projects-header/${projektId}`), get(`projects/${projektId}/project-economy`),
      get(`projects/${projektId}/budget-worked-hours`), get(`projects/${projektId}/action-status`),
      get(`projects/project-overview/tasks-users/${projektId}`),
    ]);
    const v = (p) => (p.status === 'fulfilled' ? p.value : { fel: p.reason?.message });
    return out({ huvud: v(head), ekonomi: v(econ), timmar: v(hours), atgarder: v(action), momentOchPersonal: v(tasks) });
  });

tool('projekt_kommentarer', 'Läser kommentarer/anteckningar på en serviceorder eller ett projekt (nyast först).',
  { projektId: ID, antal: z.number().int().min(1).max(200).optional() },
  async ({ projektId, antal = 50 }) => {
    const r = await get(`service-orders/${projektId}/comments/pagination/${antal}/1`);
    const rows = (r.Rows || r.Items || r || []).map((c) => ({ ...pick(c, ['ProjectCommentId', 'UserName', 'Comment']), tid: c.Timestamp, bilder: c.ProjectCommentImages?.length || undefined }));
    return out({ antal: rows.length, totalt: r.TotalCount, kommentarer: rows });
  });

const EKONOMI = {
  tid: 'time', material: 'material', leverantorsfakturor: 'supplier-invoices', kundfakturor: 'invoices',
};
tool('projekt_ekonomi', 'Rader från projektets ekonomiflikar: "tid" (tidrader), "material" (inköp/material med inköps- och försäljningspris, fakturerat ja/nej), "leverantorsfakturor" (leverantör, belopp, betald, vidarefakturerad), "kundfakturor". Kräver ekonomibehörighet på projektet.',
  { projektId: ID, typ: z.enum(['tid', 'material', 'leverantorsfakturor', 'kundfakturor']), max: z.number().int().min(1).max(2000).optional() },
  async ({ projektId, typ, max = 500 }) => {
    const r = await post(`projects/${projektId}/financials/${EKONOMI[typ]}`, grid(max, { TaskTypeId: null }));
    let rows = r.Rows || [];
    const drop = ['ProjectId', 'ProjectName', 'ProjectNumber', 'IntegrationInformationId', 'ThirdPartyId', 'ShareSourceProjectId', 'VoucherId'];
    rows = rows.map((x) => { const o = { ...x }; for (const k of drop) delete o[k]; for (const k of Object.keys(o)) if (/Date$/.test(k)) o[k] = d10(o[k]); return o; });
    return out({ typ, antal: rows.length, totalt: r.TotalCount ?? r.LastRow, summor: r.Totals, perTyp: r.TypeCounts, rader: rows });
  });

// Kundfakturor
const INV_KEYS = ['CustomerInvoiceId', 'InvoiceNumber', 'CustomerName', 'ProjectNumbers', 'ProjectName', 'ProjectId', 'Total', 'TotalIncludeVat', 'TotalToPay', 'CostTotal', 'Booked', 'IsCreditInvoice', 'InvoiceCancelled', 'IsExported', 'EmailStatus', 'ProjectManager', 'YourReference', 'YourOrderNumber', 'InvoiceStatusWrong'];
async function invoicePage(keyword, max) {
  const r = await post('customerInvoices-paging', { isAsc: false, keyword: keyword || '', orderByPropertyName: 'Numbers', pageIndex: 1, pageSize: max, tabIndex: 7, FilterProperties: [] });
  return { total: r.TotalCount, rows: r.CustomerInvoices || [] };
}
tool('kundfakturor', 'Söker och listar kundfakturor (alla flikar). Filtrera på fritext (kund, fakturanummer, projekt) och status. "obetald"/"forfallen" bygger på TotalToPay > 0 resp. förfallodatum passerat.',
  { sok: z.string().optional(), status: z.enum(['alla', 'obetald', 'forfallen', 'kredit']).optional(), max: z.number().int().min(1).max(500).optional() },
  async ({ sok, status = 'alla', max = 50 }) => {
    const { total, rows } = await invoicePage(sok, status === 'alla' ? max : 500);
    const today = isoDate(new Date());
    let list = rows;
    if (status === 'obetald') list = list.filter((x) => x.TotalToPay > 0 && !x.IsCreditInvoice && !x.InvoiceCancelled);
    if (status === 'forfallen') list = list.filter((x) => x.TotalToPay > 0 && !x.IsCreditInvoice && !x.InvoiceCancelled && d10(x.DueDate) < today);
    if (status === 'kredit') list = list.filter((x) => x.IsCreditInvoice);
    list = list.slice(0, max).map((x) => ({ ...pick(x, INV_KEYS), InvoiceDate: d10(x.InvoiceDate), DueDate: d10(x.DueDate) }));
    return out({ totaltIPortalen: total, visas: list.length, fakturor: list });
  });

tool('kundfaktura', 'Full detalj för en kundfaktura: kund, referenser, belopp, moms, ROT, samt fakturerade tidrader, materialrader och betalplansrader per projekt. Ange fakturanummer (som kunden ser) eller CustomerInvoiceId.',
  { fakturanummer: z.union([z.string(), z.number()]).optional(), fakturaId: ID.optional() },
  async ({ fakturanummer, fakturaId }) => {
    let id = fakturaId;
    if (!id) {
      if (fakturanummer === undefined) throw new Error('Ange fakturanummer eller fakturaId');
      const { rows } = await invoicePage(String(fakturanummer), 50);
      const hit = rows.find((x) => String(x.InvoiceNumber) === String(fakturanummer)) || (rows.length === 1 ? rows[0] : null);
      if (!hit) return out({ hittades: false, fakturanummer, kandidater: rows.slice(0, 10).map((x) => pick(x, INV_KEYS)) });
      id = hit.CustomerInvoiceId;
    }
    const d = await get(`customerInvoices/${id}`);
    for (const k of ['InvoiceDate', 'DueDate', 'SendDate']) if (d[k]) d[k] = d10(d[k]);
    delete d.InvoiceDisplaySettings;
    return out(d);
  });

tool('att_fakturera', 'Projekt/serviceordrar som är redo att fakturera (arbetsytans "Att fakturera"): ofakturerade rader, förfallna betalplaner och om utkast finns.',
  { omfang: z.enum(['mine', 'all']).optional().describe('mine = mina projekt, all = hela företaget (enligt behörighet)') },
  async ({ omfang = 'all' }) => {
    const r = await get('workspace/to-invoice/projects', { scope: omfang });
    const rows = (Array.isArray(r) ? r : []).map((x) => ({ ...x, Typ: typNamn(x.ProjectTypeId) })).sort((a, b) => (b.Total || 0) - (a.Total || 0));
    return out({ antal: rows.length, summa: rows.reduce((s, x) => s + (x.Total || 0), 0), projekt: rows });
  });

tool('tidrapportering', 'Vem har rapporterat tid och inte under en period (standard: förra veckan mån–sön). Ger per person totalt, per projekt, frånvaro, godkännande och vilka vardagar som saknar rapport. Visar bara de personer användarens roll får se.',
  { fran: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), till: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), baraSaknade: z.boolean().optional().describe('Visa bara personer som saknar rapporterad tid någon vardag') },
  async ({ fran, till, baraSaknade = false }) => {
    const [f0, t0] = lastWeek();
    fran = fran || f0; till = till || t0;
    const r = await get('time-manage', { StartDate: fran, EndDate: till, ShowSevenDays: 'true' });
    const users = r.AllUsersReportTime || [];
    const weekdays = [];
    for (let d = new Date(fran + 'T12:00:00'); isoDate(d) <= till; d.setDate(d.getDate() + 1)) if (d.getDay() % 6 !== 0) weekdays.push(isoDate(d));
    const sum = (a, f = 'Quantity') => (a || []).reduce((s, x) => s + (Number(x[f]) || 0), 0);
    let people = users.map((u) => {
      const tid = u.UserActualTimeList || [], fr = u.UserAbsenceTimeList || [];
      const perProj = {};
      for (const t of tid) { const k = `${t.ProjectName || t.ProjectId}`; perProj[k] = (perProj[k] || 0) + (Number(t.Quantity) || 0); }
      const dagar = new Set([...tid, ...fr].map((x) => d10(x.ReportDate || x.Date || x.Timestamp)).filter(Boolean));
      const saknadeDagar = weekdays.filter((d) => !dagar.has(d));
      const ejGodkanda = tid.filter((t) => t.Approved === false).length;
      return {
        namn: u.UserName, roll: u.RoleCode, anstalld: u.IsEmployee,
        timmar: Math.round(sum(tid) * 100) / 100, franvaroTimmar: Math.round(sum(fr) * 100) / 100,
        franvaro: fr.length ? [...new Set(fr.map((x) => x.AbsenceTypeName).filter(Boolean))] : undefined,
        perProjekt: perProj, saknadeVardagar: saknadeDagar, ejGodkandaRader: ejGodkanda || undefined,
        senasteProjekt: u.LatestProjectName,
      };
    });
    if (baraSaknade) people = people.filter((p) => p.saknadeVardagar.length > 0);
    people.sort((a, b) => b.saknadeVardagar.length - a.saknadeVardagar.length || a.timmar - b.timmar);
    return out({ period: `${fran} – ${till}`, vardagar: weekdays.length, antalPersoner: people.length,
      utanNagonTid: people.filter((p) => p.timmar === 0 && p.franvaroTimmar === 0).map((p) => p.namn), personer: people });
  });

tool('risk_oversikt', 'Budget vs utfall i timmar för alla projekt (riskpoäng, ÄTA/avvikelser, förbrukning i %). Bra för "vilka projekt drar över?".',
  { minBudgetTimmar: z.number().optional(), max: z.number().int().min(1).max(500).optional() },
  async ({ minBudgetTimmar = 0, max = 100 }) => {
    const r = await get('projects/risk-scores');
    const rows = (Array.isArray(r) ? r : []).filter((x) => (x.TotalBudgetHours || 0) >= minBudgetTimmar)
      .sort((a, b) => (b.RiskScore || 0) - (a.RiskScore || 0)).slice(0, max)
      .map((x) => { const o = { ...x }; delete o.ClientId; return o; });
    return out({ antal: rows.length, projekt: rows });
  });

tool('avvikelse', 'Detalj och kommentarer för en avvikelse (DeviationId från sök).',
  { avvikelseId: ID },
  async ({ avvikelseId }) => {
    const [d, c] = await Promise.allSettled([get(`deviations/detail/${avvikelseId}`), get(`deviations/comments/${avvikelseId}`)]);
    return out({ detalj: d.status === 'fulfilled' ? d.value : { fel: d.reason?.message }, kommentarer: c.status === 'fulfilled' ? c.value : { fel: c.reason?.message } });
  });

// ---------- KMA, dokument, arbetsplats (kartlagt 2026-12-10, avsnitt 11) ----------
const settled = (p) => (p.status === 'fulfilled' ? p.value : { fel: p.reason?.message });
const DATUM = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
// Bilddata och miniatyrer tar plats och hjälper inte Claude – bara metadata skickas.
function utanFildata(v) {
  if (Array.isArray(v)) return v.map(utanFildata);
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) {
      if (/base64|thumbnail|binarydata|filecontent|imagedata/i.test(k)) continue;
      if (typeof x === 'string' && x.length > 2000 && /^[A-Za-z0-9+/=]+$/.test(x.slice(0, 200))) continue;
      o[k] = utanFildata(x);
    }
    return o;
  }
  return v;
}

tool('egenkontroller', 'Egenkontroller (KMA) på ett projekt/serviceorder: räknare (totalt, klara, ej klara, ej relevanta, kontrollerade) och listan på första nivån. Ange egenkontrollId för att läsa en egenkontroll med svar och signeringar.',
  { projektId: ID, egenkontrollId: ID.optional() },
  async ({ projektId, egenkontrollId }) => {
    if (egenkontrollId) {
      const [d, ritn] = await Promise.allSettled([get(`checklists/${egenkontrollId}`), get(`checklists/${egenkontrollId}/drawings`)]);
      return out(utanFildata({ egenkontroll: settled(d), ritningar: settled(ritn) }));
    }
    const [sum, lista] = await Promise.allSettled([get(`projects/${projektId}/checklist/summery`), get(`projects/${projektId}/checklists/first-level`)]);
    const l = settled(lista);
    return out(utanFildata({ summering: settled(sum), egenkontroller: l?.Checklists ?? l }));
  });

tool('protokoll', 'Protokoll (KMA-enkäter) på ett projekt/serviceorder: namn, nummer, om det är ifyllt, senast ändrat och av vem.',
  { projektId: ID },
  async ({ projektId }) => {
    const r = await get(`${projektId}/survey-templates`);
    const rows = (Array.isArray(r) ? r : []).map((x) => ({ ...pick(x, ['Id', 'Name', 'Number', 'HasDone', 'Precondition', 'IsGasProtocol', 'CreateUser']),
      senastAndrad: d10(x.LastUpdate), utrustning: x.Equipments?.length || undefined }));
    return out({ antal: rows.length, protokoll: rows });
  });

tool('dagbok', 'Dagbok på ett projekt/serviceorder. Utan datum: vilka datum som har poster. Med datum (ÅÅÅÅ-MM-DD): dagens poster.',
  { projektId: ID, datum: DATUM.optional() },
  async ({ projektId, datum }) => {
    if (datum) return out(utanFildata({ datum, poster: await get('projects/diary', { ProjectId: projektId, Date: datum }) }));
    const r = await get(`projects/diary-date/${projektId}`);
    const dates = (Array.isArray(r) ? r : []).map((x) => d10(typeof x === 'string' ? x : x?.Date ?? x?.DiaryDate ?? x)).filter(Boolean);
    return out({ antalDatum: dates.length, datum: dates });
  });

tool('dokument', 'Dokument och bilder på ett projekt/serviceorder, grupperade per kategori (bara namn, datum och typ – filinnehåll hämtas inte). Ange kategoriId för en kategori per datum.',
  { projektId: ID, kategoriId: ID.optional() },
  async ({ projektId, kategoriId }) => {
    if (kategoriId) return out(utanFildata({ kategoriId, perDatum: await get(`projectdocuments/category-groupby-date/${projektId}/${kategoriId}`) }));
    const r = await get(`projectdocuments-groupby-category/${projektId}`);
    const kat = (Array.isArray(r) ? r : []).map((k) => ({
      kategoriId: k.BinaryObjectCategoryId, kod: k.BinaryObjectCategoryCode, namn: k.BinaryObjectCategoryValue,
      antalDokument: k.ProjectDocuments?.length || 0, antalBilder: k.ProjectImages?.length || 0,
      dokument: utanFildata(k.ProjectDocuments || []), bilder: utanFildata(k.ProjectImages || []),
    }));
    return out({ kategorier: kat.filter((k) => k.antalDokument || k.antalBilder), tommaKategorier: kat.filter((k) => !k.antalDokument && !k.antalBilder).map((k) => k.namn) });
  });

tool('arbetsplats', 'Arbetsplatsen för en serviceorder/projekt: fastighetsbeteckning, adress, lägenhet, kund, kontaktperson, anteckningar och koordinater. Portkod, larmkod och nyckeluppgifter visas aldrig.',
  { projektId: ID },
  async ({ projektId }) => out(utanFildata(await get(`service-orders/property/${projektId}`))));

tool('order_allt', 'Allt om en order/projekt i ett anrop: översikt, ekonomi, kommentarer, tidrader, material, kund- och leverantörsfakturor, ÄTA, egenkontroller, protokoll, dokument, dagboksdatum och arbetsplats. Delar som inte går att läsa (t.ex. saknad behörighet) visas som { fel }.',
  { projektId: ID, maxRader: z.number().int().min(1).max(500).optional().describe('Max rader per lista (standard 100)') },
  async ({ projektId, maxRader = 100 }) => {
    const fin = (t) => post(`projects/${projektId}/financials/${t}`, grid(maxRader, { TaskTypeId: null }))
      .then((r) => ({ antal: r.TotalCount ?? r.LastRow ?? (r.Rows || []).length, summor: r.Totals, rader: (r.Rows || []).slice(0, maxRader) }));
    const delar = {
      huvud: get(`projects-header/${projektId}`),
      ekonomi: get(`projects/${projektId}/project-economy`),
      timmar: get(`projects/${projektId}/budget-worked-hours`),
      momentOchPersonal: get(`projects/project-overview/tasks-users/${projektId}`),
      kommentarer: get(`service-orders/${projektId}/comments/pagination/${Math.min(maxRader, 50)}/1`).then((r) => r.Rows || r.Items || r),
      tid: fin('time'), material: fin('material'), kundfakturor: fin('invoices'), leverantorsfakturor: fin('supplier-invoices'),
      ata: get(`project-tasks/exworks/project/${projektId}`),
      egenkontroller: Promise.all([get(`projects/${projektId}/checklist/summery`), get(`projects/${projektId}/checklists/first-level`)])
        .then(([s, l]) => ({ summering: s, lista: l?.Checklists ?? l })),
      protokoll: get(`${projektId}/survey-templates`),
      dokument: get(`projectdocuments-groupby-category/${projektId}`).then((r) => (Array.isArray(r) ? r : [])
        .filter((k) => k.ProjectDocuments?.length || k.ProjectImages?.length)
        .map((k) => ({ kategori: k.BinaryObjectCategoryValue, kategoriId: k.BinaryObjectCategoryId, dokument: k.ProjectDocuments, bilder: k.ProjectImages }))),
      dagboksdatum: get(`projects/diary-date/${projektId}`),
      arbetsplats: get(`service-orders/property/${projektId}`),
    };
    const keys = Object.keys(delar);
    const res = await Promise.allSettled(Object.values(delar));
    const o = { projektId };
    keys.forEach((k, i) => { o[k] = settled(res[i]); });
    return out(utanFildata(o));
  });

tool('las_api', 'Avancerat: läs valfri endpoint som finns i read-only-allowlisten (sökväg utan "api/", t.ex. "projects/123/calculation-history"). Allt utanför listan blockeras.',
  { metod: z.enum(['GET', 'POST']), sokvag: z.string(), query: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(), body: z.any().optional() },
  async ({ metod, sokvag, query, body }) => out(metod === 'GET' ? await get(sokvag, query) : await bridge.request('POST', sokvag, { body: body ?? {} })));

await server.connect(new StdioServerTransport());
