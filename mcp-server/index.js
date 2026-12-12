#!/usr/bin/env node
// pp-mcp – read-only MCP-server för Projektportalen.
// Alla anrop går via Chrome-tillägget och användarens inloggade session.
// stdout är reserverad för MCP-protokollet: allt som bibliotek skriver med console.* går till stderr.
for (const k of ['log', 'info', 'warn', 'debug']) console[k] = (...a) => process.stderr.write(a.map(String).join(' ') + '\n');
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { Bridge, loadToken } from './bridge.js';
import { lasPdf } from './faktura-pdf.js';

const PORT = Number(process.env.PP_MCP_PORT) || 47821;
const bridge = new Bridge({ port: PORT, token: loadToken() });
bridge.start();

const get = (p, query) => bridge.request('GET', p, { query });
const post = (p, body) => bridge.request('POST', p, { body });

// ---------- hjälpfunktioner ----------
// Fältnamn som aldrig skickas till Claude: personnummer, lösenord/tokens, bankuppgifter samt
// portkod, larmkod och nyckeluppgifter från arbetsplatsen (EntranceCode, KeyLocation, KeyNumber …).
const SENSITIVE = /social.?security|personnummer|personal.?number|password|secret|token|apikey|api_key|bankaccount|bank.?account|iban|bankgiro|plusgiro|clearing|entrance.?code|door.?code|gate.?code|portkod|alarm.?code|larmkod|key.?location|key.?number|key.?box|nyckel/i;
// Profilbilder (tidsbegränsade blob-länkar) hjälper inte Claude och tar plats.
const NOISE = /^(user)?photo(url)?$|^imageurl$|^userphotourl$/i;
function clean(v) {
  if (Array.isArray(v)) return v.map(clean);
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) {
      if (SENSITIVE.test(k) || NOISE.test(k)) continue;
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
// Lokalt datum (inte UTC), så att "idag" och månadsgränser blir rätt i Sverige.
const isoDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dagarMellan = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 86400000);
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const sum = (rows, f) => r2((rows || []).reduce((s, x) => s + (Number(typeof f === 'function' ? f(x) : x[f]) || 0), 0));
// Tar bort nollor, false och tomma datum (0001-01-01) – projekthuvudet har ~200 fält som oftast är 0.
function kompakt(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return o;
  const r = {};
  for (const [k, v] of Object.entries(o)) {
    if (v === 0 || v === false || (typeof v === 'string' && v.startsWith('0001-01-01'))) continue;
    r[k] = v && typeof v === 'object' && !Array.isArray(v) ? kompakt(v) : v;
  }
  return r;
}
// Moment och personal: bara det som hör till ordern (inte hela företagets personal- och leverantörslista).
function personalPaOrder(t) {
  if (!t || typeof t !== 'object' || t.fel) return t;
  const namn = (u) => (u ? pick(u, ['FullName', 'RoleName', 'PhoneNumber', 'Email']) : undefined);
  return {
    moment: (t.ProjectTasks || []).map((x) => pick(x, ['ProjectTaskId', 'Name', 'BudgetHours', 'IsExwork', 'ReportTimeAble'])),
    personal: (t.ProjectTaskUsers || []).map((u) => ({ ...namn(u), moment: (u.ProjectTasks || []).filter((x) => x.IsCheck).map((x) => x.Name?.trim()) })),
    projektledare: namn(t.ManagerUser), projektledare2: namn(t.ManagerUser2), arbetsledare: namn(t.TeamLeader),
    kundkontakter: (t.CustomerContacts || []).map((c) => pick(c, ['FullName', 'PhoneNumber', 'MobileNumber', 'RoleName'])),
  };
}
// Begränsar samtidiga anrop mot Projektportalen.
async function pool(items, n, fn) {
  const res = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; try { res[k] = { ok: true, v: await fn(items[k]) }; } catch (e) { res[k] = { ok: false, e }; } }
  }));
  return res;
}
const finRows = (projektId, typ, max = 2000) => post(`projects/${projektId}/financials/${typ}`, grid(max, { TaskTypeId: null }));
function lastWeek() {
  const now = new Date(); const day = (now.getDay() + 6) % 7; // mån = 0
  const mon = new Date(now); mon.setDate(now.getDate() - day - 7);
  const sun = new Date(mon); sun.setDate(mon.getDate() + 6);
  return [isoDate(mon), isoDate(sun)];
}
const ID = z.number().int().positive();

// ---------- server ----------
const server = new McpServer(
  { name: 'projektportalen', version: '0.5.3' },
  { instructions:
    'Read-only-åtkomst till Projektportalen (projekt, serviceordrar, kundfakturor, leverantörsfakturor, tid, material, kommentarer, tidrapportering, egenkontroller, protokoll, dagbok, dokument, arbetsplats). ' +
    'Data begränsas av den inloggade användarens roll. Inget kan skrivas eller ändras. ' +
    'Börja ofta med `sok` (global sökning) eller `lista_projekt` (mina=true för egna ordrar) för att hitta ProjectId; `order_allt` ger sedan allt om en order i ett anrop; `kundfaktura` tar fakturanummer direkt. ' +
    'För "vilka ordrar ska jag gå igenom/fakturera denna månad": använd `manadsgenomgang` – den ger ofakturerat och förslag (delfaktura?/slutfaktura?) per order. Förslagen är signaler; användaren beslutar och fakturerar i Projektportalen. ' +
    'Användaren ser normalt bara ekonomi på sina egna ordrar; 403 på andras ordrar är väntat. ' +
    'För frågor om vad en faktura innehåller: `las_faktura` läser hela PDF:en (text, och inskannade sidor som bilder). ' +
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
      // Sökindexet ger id:n som strängar och "0" för fält som inte gäller – gör om till tal och ta bort nollorna.
      const d = { ...(x.Document || {}) };
      for (const k of ['ProjectId', 'ProjectTypeId', 'ProjectCommentId', 'DeviationId', 'InvoiceId', 'SupplierInvoiceId']) {
        const n = Number(d[k]);
        if (!n) delete d[k]; else d[k] = n;
      }
      return { typ: d.Type, ...pick(d, ['ProjectId', 'ProjectTypeId', 'ProjectCommentId', 'DeviationId', 'InvoiceId', 'SupplierInvoiceId', 'Number', 'Name', 'CustomerName', 'Manager', 'Address', 'City', 'Active', 'Booked']),
        Description: typeof d.Description === 'string' ? d.Description.slice(0, 300) : undefined,
        CreateDate: d10(d.CreateDate), StartDate: d10(d.StartDate), EndDate: d10(d.EndDate) };
    });
    return out({ antal: rows.length, traffar: rows });
  });

// projects/list: beloppsfälten (TimeRecordsTotal, MaterialsTotal, Total …) är alltid 0 i listan och tas inte med.
async function projektLista(sok = '') {
  const r = await post('projects/list', { StartRow: 0, EndRow: 2000, SortModel: [], FilterModel: {}, RowGroupCols: [], ValueCols: [], TabIndex: 4, Keyword: sok, GroupKeys: [] });
  return r.Rows || [];
}
const listRad = (x) => ({
  ...pick(x, ['ProjectId', 'ProjectNumber', 'ProjectName', 'StatusName', 'ProjectStatusCode', 'CustomerName', 'CustomerNumber', 'PriceTypeName', 'DeviationCount']),
  ProjectManager: x.ProjectManager?.trim() || undefined, TeamLeader: x.TeamLeader?.trim() || undefined,
  Typ: typNamn(x.ProjectType), StartDate: d10(x.StartDate), EndDate: d10(x.EndDate),
  senastFakturerad: d10(x.SendInvoiceDate), fakturautkast: x.HasDraftInvoice || undefined,
});

tool('lista_projekt', 'Listar projekt och serviceordrar med status, kund, projektledare, arbetsledare, start/slutdatum och senaste fakturadatum. Filtrera på fritext, status, typ, projektledare eller bara mina ordrar. Belopp och ofakturerat finns i `att_fakturera`, `manadsgenomgang` och `order_allt`.',
  {
    sok: z.string().optional().describe('Fritext (nummer, namn, kund)'),
    status: z.string().optional().describe('T.ex. "Pågående", "Tilldelad", "Öppen", "Att fakturera", "Avslutad" (delsträng, skiftlägesokänsligt)'),
    typ: z.enum(['projekt', 'serviceorder']).optional(),
    projektledare: z.string().optional().describe('Delsträng av projektledarens eller arbetsledarens namn'),
    mina: z.boolean().optional().describe('Bara ordrar där jag är projektledare, arbetsledare eller tilldelad (arbetsytans "Mina")'),
    max: z.number().int().min(1).max(500).optional(),
  },
  async ({ sok = '', status, typ, projektledare, mina = false, max = 100 }) => {
    let rows = await projektLista(sok);
    if (mina) {
      const mine = new Set(((await get('workspace/my-projects')) || []).map((x) => x.ProjectId));
      rows = rows.filter((x) => mine.has(x.ProjectId));
    }
    if (status) rows = rows.filter((x) => (x.StatusName || '').toLowerCase().includes(status.toLowerCase()));
    if (typ) rows = rows.filter((x) => x.ProjectType === (typ === 'projekt' ? 1 : 2));
    if (projektledare) rows = rows.filter((x) => `${x.ProjectManager || ''} ${x.ProjectManager2 || ''} ${x.TeamLeader || ''}`.toLowerCase().includes(projektledare.toLowerCase()));
    const total = rows.length;
    return out({ antalTraffar: total, visas: Math.min(max, total), projekt: rows.slice(0, max).map(listRad) });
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
    return out({ huvud: kompakt(v(head)), ekonomi: kompakt(v(econ)), timmar: v(hours), atgarder: v(action), momentOchPersonal: personalPaOrder(v(tasks)) });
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

tool('kundfaktura', 'Full detalj för en kundfaktura: kund, referenser, belopp, moms, ROT, samt fakturerade tidrader, materialrader och betalplansrader per projekt. Ange fakturanummer (som kunden ser) eller CustomerInvoiceId. Fakturor som skapats i Fortnox (inte i Projektportalen) finns bara på ordern – ange då även projektId, så hämtas fakturaraden med PDF-länk från orderns ekonomiflik.',
  { fakturanummer: z.union([z.string(), z.number()]).optional(), fakturaId: ID.optional(), projektId: ID.optional().describe('Ordern fakturan hör till (krävs för Fortnox-fakturor)') },
  async ({ fakturanummer, fakturaId, projektId }) => {
    let id = fakturaId;
    if (!id) {
      if (fakturanummer === undefined) throw new Error('Ange fakturanummer eller fakturaId');
      const { rows } = await invoicePage(String(fakturanummer), 50);
      const hit = rows.find((x) => String(x.InvoiceNumber) === String(fakturanummer)) || (rows.length === 1 ? rows[0] : null);
      if (!hit && projektId) {
        // Fakturerade tid- och materialrader pekar på kundfakturan (CustomerInvoiceId) även när den inte syns i fakturalistan.
        const rader = await Promise.allSettled([finRows(projektId, 'material'), finRows(projektId, 'time')]);
        const cid = rader.flatMap((p) => (p.status === 'fulfilled' ? p.value.Rows || [] : []))
          .find((x) => String(x.InvoiceNumber) === String(fakturanummer) && Number(x.CustomerInvoiceId) > 0)?.CustomerInvoiceId;
        if (cid) { try { return await fakturaDetalj(cid); } catch { /* faller tillbaka på ekonomifliken */ } }
        const r = await finRows(projektId, 'invoices', 500);
        const rad = (r.Rows || []).find((x) => String(x.InvoiceNumber) === String(fakturanummer));
        if (rad) {
          for (const k of Object.keys(rad)) if (/Date$/.test(k)) rad[k] = d10(rad[k]);
          return out({ kalla: 'orderns ekonomiflik (faktura skapad utanför Projektportalen, t.ex. i Fortnox)', faktura: rad,
            obs: 'InvoiceFileUrl är en tidsbegränsad länk till PDF:en (giltig några minuter).' });
        }
      }
      if (!hit) return out({ hittades: false, fakturanummer,
        tips: projektId ? 'Fakturan finns varken i fakturalistan eller på ordern.' : 'Fakturor skapade i Fortnox syns bara på ordern – ange projektId.',
        kandidater: rows.slice(0, 10).map((x) => pick(x, INV_KEYS)) });
      id = hit.CustomerInvoiceId;
    }
    return fakturaDetalj(id);
  });
async function fakturaDetalj(id) {
  const d = await get(`customerInvoices/${id}`);
  for (const k of ['InvoiceDate', 'DueDate', 'SendDate']) if (d[k]) d[k] = d10(d[k]);
  delete d.InvoiceDisplaySettings;
  return out(d);
}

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

// ---------- fakturaunderlag per order ----------
// Räknar fram vad som är ofakturerat utifrån orderns ekonomiflikar (samma rader som i Projektportalen).
// En faktureringsbar rad = InvoiceAble/Billable inte false. Leverantörsfaktura "ej vidarefakturerad" =
// inte på någon kundfaktura och inte makulerad.
async function fakturaunderlag(projektId) {
  const [t, m, k, l] = await Promise.allSettled(['time', 'material', 'invoices', 'supplier-invoices'].map((x) => finRows(projektId, x)));
  if ([t, m, k, l].every((p) => p.status === 'rejected')) {
    const e = t.reason; const fel = /403/.test(String(e?.message)) ? 'Saknar ekonomibehörighet på ordern' : String(e?.message || e);
    return { fel };
  }
  const rows = (p) => (p.status === 'fulfilled' ? p.value.Rows || [] : null);
  const tid = rows(t), mat = rows(m), kf = rows(k), lf = rows(l);
  const fakturerbar = (x) => x.InvoiceAble !== false && x.Billable !== false;
  const oftid = (tid || []).filter((x) => !x.Invoiced && fakturerbar(x));
  const ofmat = (mat || []).filter((x) => !x.Invoiced && x.InvoiceAble !== false);
  const kund = (kf || []).filter((x) => !x.IsCredit);
  // Leverantörsfakturor blir materialrader (SupplierInvoiceNumber) och räknas där. Här flaggas bara de som
  // inte är vidarefakturerade OCH saknar materialrad – de riskerar att aldrig faktureras.
  const levEj = (lf || []).filter((x) => !x.IsOnCustomerInvoice && String(x.Cancelled) !== 'true' && x.InvoiceAble !== false);
  const medRad = new Set((mat || []).map((x) => String(x.SupplierInvoiceNumber || '')).filter(Boolean));
  const levUtanRad = levEj.filter((x) => !medRad.has(String(x.InvoiceNumber)));
  const datum = (rs) => (rs || []).map((x) => d10(x.ReportDate)).filter(Boolean).sort();
  return {
    tid: tid && { timmarTotalt: sum(tid, 'Quantity'), ofaktureradeTimmar: sum(oftid, (x) => x.InvoiceQuantity ?? x.Quantity), ofaktureratKr: sum(oftid, 'SaleTotal'),
      ejGodkandaRader: tid.filter((x) => x.Approved === false).length, forstaTid: datum(tid)[0], senasteTid: datum(tid).at(-1) },
    material: mat && { rader: mat.length, ofaktureradeRader: ofmat.length, ofaktureratKr: sum(ofmat, 'SaleTotal') },
    kundfakturor: kf && { antal: kund.length, faktureratKr: sum(kund, 'Amount'), krediterat: kf.length - kund.length || undefined,
      senaste: kund.map((x) => ({ nr: x.InvoiceNumber, datum: d10(x.InvoiceDate), kr: x.Amount })).sort((a, b) => (a.datum < b.datum ? 1 : -1))[0] },
    leverantorsfakturor: lf && { antal: lf.length, ejVidarefakturerade: levEj.length, utanMaterialrad: levUtanRad.length,
      utanMaterialradLista: levUtanRad.length ? levUtanRad.slice(0, 10).map((x) => ({ leverantor: x.Name, nr: x.InvoiceNumber, datum: d10(x.InvoiceDate), kr: x.AmountWithMarkup ?? x.Amount })) : undefined },
    // Samma beräkning som Projektportalens "Att fakturera": ofakturerad tid + ofakturerat material (inkl. leverantörsfakturor).
    ofaktureratTotaltKr: r2(sum(oftid, 'SaleTotal') + sum(ofmat, 'SaleTotal')),
    ejLasbart: [[t, 'tid'], [m, 'material'], [k, 'kundfakturor'], [l, 'leverantörsfakturor']].filter(([p]) => p.status === 'rejected').map(([p, n]) => `${n}: ${p.reason?.message}`),
  };
}

// Signaler som hjälper användaren avgöra del-/slutfaktura. Claude ska resonera utifrån dem, inte fakturera.
function signaler(o, idag) {
  const s = []; const u = o.underlag || {};
  const ofakt = u.ofaktureratTotaltKr || 0;
  const senast = u.tid?.senasteTid;
  const dagar = senast ? dagarMellan(senast, idag) : null;
  if (o.statusKod === 'INVOICE') s.push('Status "Att fakturera" – redo för slutfaktura');
  if (u.fel) s.push(u.fel);
  const passerat = !!(o.slutdatum && o.slutdatum < idag && !['INVOICE', 'COMPLETED', 'CLOSED'].includes(o.statusKod));
  if (ofakt > 0 && dagar !== null && dagar >= 14) s.push(`Ofakturerat ${ofakt} kr och ingen ny tid på ${dagar} dagar – klar? Slutfaktura`);
  else if (ofakt > 0 && passerat) s.push(`Ofakturerat ${ofakt} kr och slutdatum ${o.slutdatum} har passerat – klar? Slutfaktura`);
  else if (ofakt > 0) s.push(`Pågår med ofakturerat ${ofakt} kr – delfaktura?`);
  if (passerat && !(ofakt > 0)) s.push(`Slutdatum ${o.slutdatum} har passerat`);
  const ej = u.tid?.ejGodkandaRader;
  if (ej) s.push(`${ej} ${ej === 1 ? 'tidrad' : 'tidrader'} ej godkända`.replace('1 tidrad ej godkända', '1 tidrad ej godkänd'));
  if (u.leverantorsfakturor?.utanMaterialrad) s.push(`${u.leverantorsfakturor.utanMaterialrad} leverantörsfaktura(or) saknar materialrad och är inte vidarefakturerade`);
  if (o.fakturautkast) s.push('Fakturautkast finns redan');
  if (!s.length) s.push('Inget ofakturerat');
  let forslag = 'kontrollera';
  if (u.fel) forslag = 'ekonomi ej läsbar';
  else if (o.statusKod === 'INVOICE' || (ofakt > 0 && ((dagar !== null && dagar >= 14) || passerat))) forslag = 'slutfaktura?';
  else if (ofakt > 0) forslag = 'delfaktura?';
  else if (!u.tid?.ejGodkandaRader && !u.leverantorsfakturor?.utanMaterialrad) forslag = 'inget att fakturera';
  return { forslag, signaler: s };
}

tool('manadsgenomgang', 'Mina ordrar att gå igenom för en period (standard: innevarande månad t.o.m. idag). Tar ordrar där jag skrivit tid under perioden (eller alla mina ordrar med omfang="mina_ordrar") och ger per order: min tid i perioden, ofakturerad tid/material/leverantörsfakturor, senaste kundfaktura, status, slutdatum och signaler/förslag (delfaktura?, slutfaktura?, inget att fakturera). Bara läsning – fakturering görs i Projektportalen.',
  {
    manad: z.string().regex(/^\d{4}-\d{2}$/).optional().describe('ÅÅÅÅ-MM, t.ex. "2026-12". Standard: innevarande månad.'),
    fran: DATUM.optional(), till: DATUM.optional(),
    omfang: z.enum(['min_tid', 'mina_ordrar']).optional().describe('min_tid (standard) = ordrar där jag skrivit tid i perioden; mina_ordrar = även mina ordrar utan tid i perioden'),
  },
  async ({ manad, fran, till, omfang = 'min_tid' }) => {
    const idag = isoDate(new Date());
    if (manad) {
      const [y, mo] = manad.split('-').map(Number);
      fran = fran || `${manad}-01`;
      till = till || isoDate(new Date(y, mo, 0));
    }
    fran = fran || `${idag.slice(0, 7)}-01`;
    till = till || idag;
    if (fran > till) throw new Error('fran måste vara före till');
    const me = await bridge.whoami();
    const [tm, lista, mina, attFakt] = await Promise.allSettled([
      get('time-manage', { StartDate: fran, EndDate: till, ShowSevenDays: 'false' }), projektLista(),
      get('workspace/my-projects'), get('workspace/to-invoice/projects', { scope: 'mine' }),
    ]);
    if (tm.status === 'rejected') throw tm.reason;
    const jag = (tm.value.AllUsersReportTime || []).find((u) => Number(u.UserId) === Number(me.userId));
    const minaRader = (jag?.UserActualTimeList || []).filter((x) => Number(x.UserId) === Number(me.userId));
    const perOrder = new Map();
    for (const t of minaRader) {
      const o = perOrder.get(t.ProjectId) || { timmar: 0, dagar: new Set(), kommentarer: [] };
      o.timmar += Number(t.Quantity) || 0; o.dagar.add(d10(t.ReportDate || t.Timestamp));
      if (t.Comment && o.kommentarer.length < 5) o.kommentarer.push(`${d10(t.ReportDate || t.Timestamp)}: ${t.Comment.trim().slice(0, 120)}`);
      perOrder.set(t.ProjectId, o);
    }
    const listMap = new Map((lista.status === 'fulfilled' ? lista.value : []).map((x) => [x.ProjectId, x]));
    const minaIds = mina.status === 'fulfilled' ? (mina.value || []).map((x) => x.ProjectId) : [];
    const attMap = new Map((attFakt.status === 'fulfilled' && Array.isArray(attFakt.value) ? attFakt.value : []).map((x) => [x.ProjectId, x]));
    const ids = [...new Set([...perOrder.keys(), ...(omfang === 'mina_ordrar' ? minaIds : [])])].filter((x) => Number(x) > 0);
    if (ids.length > 60) throw new Error(`${ids.length} ordrar – för många för en genomgång. Korta perioden.`);
    const underlag = await pool(ids, 4, fakturaunderlag);
    const ordrar = ids.map((id, i) => {
      const l = listMap.get(id) || {}; const p = perOrder.get(id); const a = attMap.get(id);
      const o = {
        projektId: id, nr: l.ProjectNumber, namn: l.ProjectName || minaRader.find((x) => x.ProjectId === id)?.ProjectName,
        kund: l.CustomerName || minaRader.find((x) => x.ProjectId === id)?.CustomerName, status: l.StatusName, statusKod: l.ProjectStatusCode,
        typ: l.PriceTypeName, projektledare: l.ProjectManager?.trim() || undefined, arbetsledare: l.TeamLeader?.trim() || undefined,
        slutdatum: d10(l.EndDate), senastFakturerad: d10(l.SendInvoiceDate), fakturautkast: l.HasDraftInvoice || a?.HasDraftInvoice || undefined,
        minTidIPerioden: p ? { timmar: r2(p.timmar), dagar: p.dagar.size, kommentarer: p.kommentarer } : undefined,
        attFaktureraEnligtPortalen: a ? a.Total : undefined,
        underlag: underlag[i].ok ? underlag[i].v : { fel: String(underlag[i].e?.message || underlag[i].e) },
      };
      return { ...o, ...signaler(o, idag) };
    });
    const ordning = { 'slutfaktura?': 0, 'delfaktura?': 1, kontrollera: 2, 'ekonomi ej läsbar': 3, 'inget att fakturera': 4 };
    ordrar.sort((a, b) => ordning[a.forslag] - ordning[b.forslag] || (b.underlag?.ofaktureratTotaltKr || 0) - (a.underlag?.ofaktureratTotaltKr || 0));
    return out({
      period: `${fran} – ${till}`, idag,
      minTidTotalt: r2(minaRader.reduce((s, x) => s + (Number(x.Quantity) || 0), 0)),
      antalOrdrar: ordrar.length,
      ofaktureratTotaltKr: r2(ordrar.reduce((s, x) => s + (x.underlag?.ofaktureratTotaltKr || 0), 0)),
      perForslag: Object.fromEntries(Object.keys(ordning).map((k) => [k, ordrar.filter((x) => x.forslag === k).length]).filter(([, n]) => n)),
      ordrar,
      obs: 'Förslagen är signaler, inte beslut. Ofakturerat räknas på faktureringsbara rader som inte är fakturerade; fastpris/betalplaner syns i order_allt.',
    });
  });

tool('order_allt', 'Allt om en order/projekt i ett anrop: översikt, fakturaunderlag (ofakturerat), ekonomi, kommentarer, tidrader, material, kund- och leverantörsfakturor, ÄTA, egenkontroller, protokoll, dokument, dagboksdatum och arbetsplats. Delar som inte går att läsa (t.ex. saknad behörighet) visas som { fel }.',
  { projektId: ID, maxRader: z.number().int().min(1).max(500).optional().describe('Max rader per lista (standard 100)') },
  async ({ projektId, maxRader = 100 }) => {
    const slim = (x) => { const o = { ...x }; for (const k of ['ProjectId', 'ProjectName', 'ProjectNumber', 'IntegrationInformationId', 'ThirdPartyId', 'ShareSourceProjectId', 'VoucherId', 'EmployeeNumber']) delete o[k];
      for (const k of Object.keys(o)) if (/Date$/.test(k)) o[k] = d10(o[k]); return kompakt(o); };
    const fin = (t) => finRows(projektId, t, maxRader)
      .then((r) => ({ antal: r.TotalCount ?? r.LastRow ?? (r.Rows || []).length, summor: r.Totals, rader: (r.Rows || []).slice(0, maxRader).map(slim) }));
    const delar = {
      huvud: get(`projects-header/${projektId}`).then(kompakt),
      fakturaunderlag: fakturaunderlag(projektId),
      ekonomi: get(`projects/${projektId}/project-economy`).then(kompakt),
      timmar: get(`projects/${projektId}/budget-worked-hours`),
      momentOchPersonal: get(`projects/project-overview/tasks-users/${projektId}`).then(personalPaOrder),
      kommentarer: get(`service-orders/${projektId}/comments/pagination/${Math.min(maxRader, 50)}/1`).then((r) => (r.Rows || r.Items || r)),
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

// ---------- läsa fakturans PDF ----------
async function leverantorsfakturaRad(projektId, nr, id) {
  const r = await post('project/project-supplier-invoices', { startRow: 0, endRow: 500, rowGroupCols: [], valueCols: [], pivotCols: [], pivotMode: false, groupKeys: [], filterModel: {}, sortModel: [], ProjectId: String(projektId), Keyword: '' });
  const rows = r.Rows || [];
  const hit = rows.find((x) => (id && Number(x.InvoiceId) === Number(id)) || (nr != null && (String(x.InvoiceNumber) === String(nr) || String(x.GivenNumber) === String(nr))));
  return { hit, rows };
}
async function kundfakturaId(nr, projektId) {
  const { rows } = await invoicePage(String(nr), 50);
  const hit = rows.find((x) => String(x.InvoiceNumber) === String(nr));
  if (hit) return hit.CustomerInvoiceId;
  if (projektId) {
    const rader = await Promise.allSettled([finRows(projektId, 'material'), finRows(projektId, 'time')]);
    return rader.flatMap((p) => (p.status === 'fulfilled' ? p.value.Rows || [] : []))
      .find((x) => String(x.InvoiceNumber) === String(nr) && Number(x.CustomerInvoiceId) > 0)?.CustomerInvoiceId;
  }
  return undefined;
}
// Projektportalens fillagring (Azure, tidsbegränsad SAS-länk). Bara den värden tillåts – inga andra adresser hämtas.
const LAGRING = /^https:\/\/projectportalstorageprod\.blob\.core\.windows\.net\/[A-Za-z0-9._~%\/-]+\?[^#\s]+$/;
async function hamtaLagradPdf(url) {
  const test = process.env.PP_MCP_TEST_LAGRING; // bara för tester: http://127.0.0.1:port/
  if (!(LAGRING.test(url) || (test && url.startsWith(test)))) throw new Error('PDF-länken pekar inte på Projektportalens fillagring');
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`Sparade PDF:en gick inte att hämta (HTTP ${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 30 * 1024 * 1024) throw new Error('PDF:en är för stor');
  return buf.toString('base64');
}
const b64ur = (v) => String((v && typeof v === 'object' ? (v.Bytes || v.bytes || v.FileContents) : v) || '').replace(/^"|"$/g, '').replace(/\s+/g, '');

tool('las_faktura', 'Läser HELA fakturan (PDF) – kund- eller leverantörsfaktura. Digitala sidor ger texten; inskannade sidor skickas som bilder så att du kan läsa dem (OCR). Sätt visaSidor=true för att även få sidbilder när sidan har text (t.ex. för att se layout, stämplar eller handskrivet). Leverantörsfaktura: ange projektId och fakturanummer (leverantörens nr eller löpnummer/GivenNumber). Kundfaktura: ange fakturanummer (och projektId om den inte hittas). Personnummer och kontonummer maskeras i texten.',
  {
    typ: z.enum(['leverantor', 'kund']),
    fakturanummer: z.union([z.string(), z.number()]).optional(),
    projektId: ID.optional(),
    fakturaId: ID.optional().describe('InvoiceId (leverantör) eller CustomerInvoiceId (kund) om du har det'),
    visaSidor: z.boolean().optional().describe('Skicka sidbilder även för sidor med text'),
  },
  async ({ typ, fakturanummer, projektId, fakturaId, visaSidor = false }) => {
    let b64, meta;
    if (typ === 'leverantor') {
      if (!projektId) throw new Error('Ange projektId för leverantörsfakturor (de hämtas via ordern).');
      if (fakturanummer == null && !fakturaId) throw new Error('Ange fakturanummer eller fakturaId');
      const { hit, rows } = await leverantorsfakturaRad(projektId, fakturanummer, fakturaId);
      if (!hit) return out({ hittades: false, kandidater: rows.slice(0, 20).map((x) => ({ leverantor: x.Name, nr: x.InvoiceNumber, lopnr: x.GivenNumber, datum: d10(x.InvoiceDate), kr: x.AmountDecimal })) });
      meta = { typ: 'leverantörsfaktura', leverantor: hit.Name, nr: hit.InvoiceNumber, lopnr: hit.GivenNumber, datum: d10(hit.InvoiceDate), forfaller: d10(hit.DueDate), kr: hit.AmountDecimal, betald: hit.PaidInFull };
      if (!(Number(hit.IntegrationInformationId) > 0) || hit.GivenNumber == null) throw new Error('Leverantörsfakturan saknar Fortnox-koppling – PDF:en finns bara i Projektportalen.');
      b64 = b64ur(await post('integrations/clients/fortnox/supplierinvoices/pdf', { FortnoxId: Number(hit.IntegrationInformationId), GivenNumber: String(hit.GivenNumber) }));
    } else {
      // 1) Den sparade PDF:en som kunden fick (InvoiceFileUrl på orderns fakturarad). Kräver bara att man ser
      //    ordern – inte fakturabehörighet – och gäller även fakturor skapade i Fortnox.
      if (projektId && fakturanummer != null) {
        const r = await finRows(projektId, 'invoices', 500).catch(() => null);
        const rad = (r?.Rows || []).find((x) => String(x.InvoiceNumber) === String(fakturanummer));
        if (rad) {
          meta = { typ: 'kundfaktura', nr: rad.InvoiceNumber, kund: rad.CustomerName, datum: d10(rad.InvoiceDate), forfaller: d10(rad.DueDate), kr: rad.Amount, kredit: rad.IsCredit || undefined };
          if (rad.InvoiceFileUrl) { try { b64 = await hamtaLagradPdf(rad.InvoiceFileUrl); } catch (e) { meta.lagradPdfFel = e.message; } }
        }
      }
      // 2) Projektportalens PDF-anrop (kräver behörighet på fakturan)
      if (!b64) {
        const id = fakturaId || (fakturanummer != null ? await kundfakturaId(fakturanummer, projektId) : undefined);
        if (!id && !meta) return out({ hittades: false, tips: projektId ? 'Kundfakturan hittades inte på ordern.' : 'Ange projektId – då läses den sparade PDF:en från ordern.' });
        if (!id) throw new Error(meta.lagradPdfFel || 'Fakturan har ingen sparad PDF på ordern.');
        meta = { typ: 'kundfaktura', fakturaId: id, nr: fakturanummer, ...meta };
        try { b64 = b64ur(await get(`customer-invoices/${id}/pdf`)); }
        catch (e) { throw new Error(/403/.test(e.message) && !projektId ? `${e.message} – ange projektId så läses den sparade PDF:en från ordern i stället.` : e.message); }
      }
    }
    // Fakturan kan också vara en ren bildfil (JPEG/PNG) – skicka den direkt som bild.
    const bildtyp = b64.startsWith('/9j/') ? 'image/jpeg' : b64.startsWith('iVBOR') ? 'image/png' : null;
    if (bildtyp) {
      return { content: [{ type: 'text', text: JSON.stringify({ ...meta, format: bildtyp, obs: 'Fakturan är en bild och följer nedan. Text i bilden är inte maskerad – återge inte personnummer eller kontonummer.' }, null, 1) },
        { type: 'image', data: b64, mimeType: bildtyp }] };
    }
    if (!b64.startsWith('JVBER')) throw new Error('Svaret innehöll varken PDF eller bild');
    const pdf = await lasPdf(Buffer.from(b64, 'base64'), { visaSidor });
    const content = [{ type: 'text', text: JSON.stringify({ ...meta, antalSidor: pdf.antalSidor,
      sidor: pdf.sidor.map((s) => ({ sida: s.sida, typ: s.typ, text: s.text || undefined, bilder: s.bilder?.length || undefined, not: s.not })),
      obs: pdf.sidor.some((s) => s.bilder) ? 'Sidbilderna följer nedan. Text i bilderna är inte maskerad – återge inte personnummer eller kontonummer.' : undefined }, null, 1) }];
    for (const s of pdf.sidor) for (const b of s.bilder || []) content.push({ type: 'image', data: b.toString('base64'), mimeType: 'image/png' });
    return { content };
  });

tool('las_api', 'Avancerat: läs valfri endpoint som finns i read-only-allowlisten (sökväg utan "api/", t.ex. "projects/123/calculation-history"). Allt utanför listan blockeras.',
  { metod: z.enum(['GET', 'POST']), sokvag: z.string(), query: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(), body: z.any().optional() },
  async ({ metod, sokvag, query, body }) => out(metod === 'GET' ? await get(sokvag, query) : await bridge.request('POST', sokvag, { body: body ?? {} })));

await server.connect(new StdioServerTransport());
