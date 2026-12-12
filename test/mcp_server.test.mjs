// End-to-end-test av MCP-servern utan Chrome: en låtsad tilläggsanslutning (WebSocket) svarar med
// PÅHITTAD testdata, och en riktig MCP-klient anropar verktygen över stdio.
// Kör: node --test test/mcp_server.test.mjs   (kräver `npm ci` i mcp-server/)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(root, 'mcp-server', 'package.json'));
const WebSocket = req('ws');
const sdk = (p) => import(pathToFileURL(req.resolve(`@modelcontextprotocol/sdk/${p}`)).href);

const PORT = 47900 + Math.floor(Math.random() * 90);
const TOKEN = 'testtoken-' + Math.random().toString(36).slice(2);
const ME = 1001;
const idag = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
const manad = idag.slice(0, 7);
const dagI = (n) => `${manad}-${String(n).padStart(2, '0')}`;
const forra = (() => { const d = new Date(); d.setDate(d.getDate() - 20); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();

// ---- påhittad data ----
const tidrad = (projektId, datum, h, extra = {}) => ({ ProjectId: projektId, ProjectName: `${projektId} - Testorder`, UserId: ME, Quantity: h, ReportDate: datum + 'T00:00:00', Comment: 'Testarbete', CustomerName: 'Testkund AB', ...extra });
const ORDRAR = [
  { ProjectId: 11, ProjectNumber: 5011, ProjectName: 'Pågående testjobb', StatusName: 'Pågående', ProjectStatusCode: 'ACTIVE', ProjectType: 2, CustomerName: 'Testkund AB', ProjectManager: 'Test Ledare', TeamLeader: 'Test Person', EndDate: '2099-01-01T00:00:00', PriceTypeName: 'Serviceorder', TimeRecordsTotal: 0 },
  { ProjectId: 12, ProjectNumber: 5012, ProjectName: 'Färdigt testjobb', StatusName: 'Att fakturera', ProjectStatusCode: 'INVOICE', ProjectType: 2, CustomerName: 'Annan Kund AB', EndDate: '2000-01-01T00:00:00' },
  { ProjectId: 14, ProjectNumber: 5014, ProjectName: 'Litet jobb klart', StatusName: 'Öppna', ProjectStatusCode: 'OPEN', ProjectType: 2, CustomerName: 'Testkund AB', TeamLeader: ' ', EndDate: '2000-01-02T00:00:00' },
  { ProjectId: 13, ProjectNumber: 5013, ProjectName: 'Annans order', StatusName: 'Pågående', ProjectStatusCode: 'ACTIVE', ProjectType: 2, CustomerName: 'Tredje AB' },
];
const FIN = {
  11: {
    time: [{ Quantity: 4, InvoiceQuantity: 4, SaleTotal: 2000, Invoiced: false, InvoiceAble: true, Billable: true, Approved: false, ReportDate: dagI(1) },
      { Quantity: 2, InvoiceQuantity: 2, SaleTotal: 1000, Invoiced: true, InvoiceAble: true, Billable: true, Approved: true, ReportDate: forra }],
    material: [{ SaleTotal: 500, Invoiced: false, InvoiceAble: true }, { SaleTotal: 99, Invoiced: false, InvoiceAble: false },
      { SaleTotal: 920, Invoiced: false, InvoiceAble: true, SupplierInvoiceNumber: 'L1' }, { SaleTotal: 115, Invoiced: true, InvoiceAble: true, SupplierInvoiceNumber: 'L0', InvoiceNumber: '9001', CustomerInvoiceId: 77 }],
    invoices: [{ InvoiceNumber: '9001', InvoiceDate: forra + 'T00:00:00', Amount: 1000, IsCredit: false, InvoiceFileUrl: 'https://example.invalid/f.pdf' }],
    'supplier-invoices': [{ Name: 'Grossist AB', InvoiceNumber: 'L1', InvoiceDate: dagI(1), Amount: 800, AmountWithMarkup: 920, IsOnCustomerInvoice: false, Cancelled: 'false' },
      { Name: 'Grossist AB', InvoiceNumber: 'L0', Amount: 100, AmountWithMarkup: 115, IsOnCustomerInvoice: true, Cancelled: 'false' },
      { Name: 'Glömd AB', InvoiceNumber: 'L9', Amount: 50, AmountWithMarkup: 60, IsOnCustomerInvoice: false, Cancelled: 'false' }],
  },
  14: { time: [{ Quantity: 1, SaleTotal: 600, Invoiced: false, Approved: false, ReportDate: dagI(1) }], material: [], invoices: [], 'supplier-invoices': [] },
  12: { time: [{ Quantity: 3, SaleTotal: 1500, Invoiced: false, ReportDate: dagI(1) }], material: [], invoices: [], 'supplier-invoices': [] },
};
const requests = [];
function svar(method, p, query, body) {
  requests.push(`${method} ${p}`);
  if (p === 'time-manage') {
    return { AllUsersReportTime: [
      { UserId: 2002, UserName: 'Någon Annan', UserActualTimeList: [{ ...tidrad(13, dagI(1), 8), UserId: 2002 }] },
      { UserId: ME, UserName: 'Test Person', UserActualTimeList: [tidrad(11, dagI(1), 4), tidrad(12, dagI(1), 3), tidrad(14, dagI(1), 1)] },
    ] };
  }
  if (p === 'projects/list') return { Rows: ORDRAR.filter((x) => !body.Keyword || String(x.ProjectNumber).includes(body.Keyword)) };
  if (p === 'workspace/my-projects') return [{ ProjectId: 11 }, { ProjectId: 12 }, { ProjectId: 13 }];
  if (p === 'workspace/to-invoice/projects') return [{ ProjectId: 11, Total: 3420, HasDraftInvoice: false }];
  const fm = p.match(/^projects\/(\d+)\/financials\/(.+)$/);
  if (fm) {
    const f = FIN[fm[1]];
    if (!f) { const e = new Error(`Saknar behörighet (403) för /${p}`); e.status = 403; throw e; }
    return { Rows: f[fm[2]], TotalCount: f[fm[2]].length, Totals: {} };
  }
  if (p === 'projects-header/11') return { ProjectId: 11, Description: 'Test', StartDate: '0001-01-01T00:00:00', TotalWorkedHours: 6, WorkTotal: 0, Active: false };
  if (p === 'projects/project-overview/tasks-users/11') return {
    ProjectTasks: [{ ProjectTaskId: 1, Name: 'Elektriker', BudgetHours: 0 }],
    ProjectTaskUsers: [{ FullName: 'Test Person', RoleName: 'Projektledare', PhotoUrl: 'https://example.invalid/p.jpg', ProjectTasks: [{ Name: 'Elektriker', IsCheck: true }] }],
    Users: Array.from({ length: 50 }, (_, i) => ({ FullName: `Anställd ${i}`, Email: `a${i}@example.invalid` })),
    Suppliers: [{ Name: 'Leverantör', OrganizationNumber: '000000-0000' }],
  };
  if (p === 'search') return [{ Document: { Type: 'Project', ProjectId: '11', ProjectCommentId: '0', InvoiceId: '0', Number: '5011', Name: 'Pågående testjobb' } }];
  if (p === 'customerInvoices-paging') return { TotalCount: 0, CustomerInvoices: [] };
  if (p === 'project/project-supplier-invoices') return { Rows: [{ InvoiceId: 5, Name: 'Skanngrossist AB', InvoiceNumber: 'S-1', GivenNumber: '42', IntegrationInformationId: 9, AmountDecimal: 100 },
    { InvoiceId: 6, Name: 'Utan koppling AB', InvoiceNumber: 'U-1', GivenNumber: '43', IntegrationInformationId: 0 },
    { InvoiceId: 7, Name: 'Bildleverantör AB', InvoiceNumber: 'J-1', GivenNumber: '44', IntegrationInformationId: 9 }] };
  if (p === 'integrations/clients/fortnox/supplierinvoices/pdf') return { Bytes: body.GivenNumber === '42' ? PDF_SKANN : body.GivenNumber === '44' ? '/9j/4AAQSkZJRgABAQ' : '' };
  if (p === 'customer-invoices/77/pdf') { const e = new Error('Saknar behörighet (403) för /customer-invoices/77/pdf'); e.status = 403; throw e; }
  if (p === 'customerInvoices/77') return { CustomerInvoiceId: 77, InvoiceNumber: '9001', InvoiceDate: forra + 'T00:00:00' };
  if (/^projects\/11\//.test(p) || /^service-orders\//.test(p) || /^project-tasks\//.test(p) || /^11\//.test(p) || /^projectdocuments/.test(p)) return [];
  return {};
}

// Påhittade fakturor som PDF: en digital (text) och en "inskannad" (bara en bild)
let PDF_TEXT, PDF_SKANN;
async function skapaPdf() {
  const { PDFDocument, StandardFonts } = await import(pathToFileURL(req.resolve('pdf-lib')).href);
  const { PNG } = req('pngjs');
  const a = await PDFDocument.create(); const f = await a.embedFont(StandardFonts.Helvetica);
  a.addPage().drawText('FAKTURA 9001\nTestkund AB\nArbete 4 h  2 000,00 kr\nKund pnr 850101-1234\nBankgiro: 123-4567\nAtt betala: 2 500,00 kr', { x: 50, y: 700, size: 12, font: f, lineHeight: 16 });
  PDF_TEXT = Buffer.from(await a.save()).toString('base64');
  const img = new PNG({ width: 800, height: 400 });
  for (let i = 0; i < img.data.length; i += 4) { const x = (i / 4) % 800; img.data[i] = img.data[i + 1] = img.data[i + 2] = x % 40 < 20 ? 30 : 230; img.data[i + 3] = 255; }
  const b = await PDFDocument.create(); const pg = b.addPage([800, 400]);
  pg.drawImage(await b.embedPng(PNG.sync.write(img)), { x: 0, y: 0, width: 800, height: 400 });
  PDF_SKANN = Buffer.from(await b.save()).toString('base64');
}

import http from 'node:http';
let lagring, lagringUrl;

let client, ext, transport;
before(async () => {
  await skapaPdf();
  // Låtsad fillagring för kundfakturans sparade PDF
  lagring = http.createServer((q, r) => { if (q.url.startsWith('/f.pdf')) { r.writeHead(200, { 'Content-Type': 'application/pdf' }); r.end(Buffer.from(PDF_TEXT, 'base64')); } else { r.writeHead(404); r.end(); } });
  await new Promise((r) => lagring.listen(0, '127.0.0.1', r));
  lagringUrl = `http://127.0.0.1:${lagring.address().port}/`;
  FIN[11].invoices[0].InvoiceFileUrl = lagringUrl + 'f.pdf?sig=x';
  FIN[11].invoices.push({ InvoiceNumber: '9002', InvoiceDate: '2000-01-01', Amount: 5, IsCredit: false, InvoiceFileUrl: 'https://evil.example/x.pdf?sig=1' });
  const { Client } = await sdk('client/index.js');
  const { StdioClientTransport } = await sdk('client/stdio.js');
  transport = new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'mcp-server', 'index.js')], env: { ...process.env, PP_MCP_PORT: String(PORT), PP_MCP_TOKEN: TOKEN, PP_MCP_TEST_LAGRING: 'http://127.0.0.1:' }, stderr: 'ignore' });
  client = new Client({ name: 'test', version: '1' });
  await client.connect(transport);
  // Låtsat Chrome-tillägg
  for (let i = 0; i < 50 && !ext; i++) {
    try {
      ext = await new Promise((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${PORT}`, { origin: 'chrome-extension://test' }); w.on('open', () => res(w)); w.on('error', rej); });
    } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  ext.send(JSON.stringify({ type: 'hello', token: TOKEN, version: '0.5.0' }));
  ext.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.type === 'whoami') ext.send(JSON.stringify({ type: 'response', id: m.id, ok: true, data: { userId: ME, clientId: 1, roleCode: 'PROJECTMANAGER' } }));
    if (m.type === 'request') {
      try { ext.send(JSON.stringify({ type: 'response', id: m.id, ok: true, data: svar(m.method, m.path, m.query, m.body) })); }
      catch (e) { ext.send(JSON.stringify({ type: 'response', id: m.id, ok: false, error: e.message, status: e.status })); }
    }
  });
  await new Promise((r) => setTimeout(r, 200));
});
after(async () => { try { ext?.close(); } catch {} await client?.close(); lagring?.close(); });

const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args });
  const text = r.content[0].text;
  return r.isError ? { fel: text } : JSON.parse(text);
};

test('alla verktyg är märkta read-only', async () => {
  const { tools } = await client.listTools();
  assert.ok(tools.some((t) => t.name === 'manadsgenomgang'));
  for (const t of tools) assert.equal(t.annotations?.readOnlyHint, true, t.name);
});

test('manadsgenomgang: bara mina ordrar med tid, rätt ofakturerat och förslag', async () => {
  const r = await call('manadsgenomgang');
  assert.equal(r.antalOrdrar, 3, 'annans order (13) ska inte med');
  assert.equal(r.minTidTotalt, 8);
  const o14 = r.ordrar.find((x) => x.projektId === 14);
  assert.equal(o14.forslag, 'slutfaktura?', 'slutdatum passerat + ofakturerat');
  assert.equal(o14.arbetsledare, undefined, 'tomt namn ska bort');
  assert.ok(o14.signaler.includes('1 tidrad ej godkänd'));
  const o12 = r.ordrar.find((x) => x.projektId === 12);
  const o11 = r.ordrar.find((x) => x.projektId === 11);
  assert.equal(o12.forslag, 'slutfaktura?');
  assert.equal(r.ordrar[0].projektId, 12, 'slutfaktura sorteras först');
  // 11: tid 2000 + material 500 + lev.faktura L1 som materialrad 920 (99 ej faktureringsbart, 115 redan fakturerat)
  assert.equal(o11.underlag.ofaktureratTotaltKr, 3420);
  assert.equal(o11.underlag.tid.ofaktureradeTimmar, 4);
  assert.equal(o11.underlag.leverantorsfakturor.utanMaterialrad, 1, 'bara L9 saknar materialrad');
  assert.ok(o11.signaler.some((s) => /saknar materialrad/.test(s)));
  assert.equal(o11.underlag.kundfakturor.senaste.nr, '9001');
  assert.equal(o11.forslag, 'delfaktura?');
  assert.ok(o11.signaler.some((s) => /ej godkänd/.test(s)));
  assert.equal(o11.attFaktureraEnligtPortalen, 3420);
});

test('manadsgenomgang: ordrar utan ekonomibehörighet markeras', async () => {
  const r = await call('manadsgenomgang', { omfang: 'mina_ordrar' });
  assert.equal(r.antalOrdrar, 4);
  const o13 = r.ordrar.find((x) => x.projektId === 13);
  assert.equal(o13.forslag, 'ekonomi ej läsbar');
  assert.match(o13.underlag.fel, /ekonomibehörighet/);
  assert.equal(o13.minTidIPerioden, undefined, 'annans tid räknas inte som min');
});

test('order_allt: ingen företagslista, inga profilbilder, kompakt huvud', async () => {
  const r = await call('order_allt', { projektId: 11 });
  const s = JSON.stringify(r);
  assert.ok(!s.includes('Anställd 3'), 'hela personallistan ska bort');
  assert.ok(!s.includes('000000-0000'), 'leverantörslistan ska bort');
  assert.ok(!s.includes('p.jpg'), 'profilbilder ska bort');
  assert.equal(r.huvud.StartDate, undefined);
  assert.equal(r.huvud.WorkTotal, undefined);
  assert.equal(r.momentOchPersonal.personal[0].FullName, 'Test Person');
  assert.equal(r.fakturaunderlag.ofaktureratTotaltKr, 3420);
});

test('lista_projekt: inga nollbelopp, mina-filter', async () => {
  const r = await call('lista_projekt', { mina: true });
  assert.equal(r.antalTraffar, 3);
  assert.equal(r.projekt[0].TimeRecordsTotal, undefined);
});

test('sok: id som tal, nollor borta', async () => {
  const r = await call('sok', { sokord: 'test' });
  assert.equal(r.traffar[0].ProjectId, 11);
  assert.equal(r.traffar[0].InvoiceId, undefined);
});

test('kundfaktura: faktura utanför fakturalistan hittas via projektId', async () => {
  const r = await call('kundfaktura', { fakturanummer: '9001', projektId: 11 });
  assert.equal(r.CustomerInvoiceId, 77, 'detalj via CustomerInvoiceId på fakturerad materialrad');
  const rf = await call('kundfaktura', { fakturanummer: '9001', projektId: 11, fakturaId: undefined });
  assert.ok(rf);
  const r2 = await call('kundfaktura', { fakturanummer: '9001' });
  assert.equal(r2.hittades, false);
  assert.match(r2.tips, /projektId/);
});

test('allowlist: leverantörsfaktura-PDF får läsas, annat under integrations blockeras', () => {
  const A = req(path.join(root, 'extension', 'allowlist.js'));
  assert.equal(A.checkRead('POST', 'integrations/clients/fortnox/supplierinvoices/pdf'), null);
  assert.ok(A.checkRead('POST', 'integrations/clients/fortnox/supplierinvoices'));
  assert.ok(A.checkRead('POST', 'integrations/clients/fortnox/supplierinvoices/pdf/x'));
  assert.ok(A.checkRead('GET', 'integrations/clients/fortnox/supplierinvoices/pdf'));
});

test('las_faktura: kundfaktura som text, personnummer och bankgiro maskerade', async () => {
  const r = await client.callTool({ name: 'las_faktura', arguments: { typ: 'kund', fakturanummer: '9001', projektId: 11 } });
  assert.ok(!r.isError, r.content?.[0]?.text);
  const j = JSON.parse(r.content[0].text);
  const text = j.sidor[0].text;
  assert.match(text, /Att betala: 2 500,00 kr/);
  assert.ok(!text.includes('850101-1234') && text.includes('[personnummer]'));
  assert.ok(!text.includes('123-4567') && /Bankgiro: \[kontonummer\]/.test(text));
  assert.equal(r.content.length, 1, 'digital sida ger ingen bild');
});

test('las_faktura: inskannad leverantörsfaktura ger sidbild', async () => {
  const r = await client.callTool({ name: 'las_faktura', arguments: { typ: 'leverantor', projektId: 11, fakturanummer: '42' } });
  assert.ok(!r.isError, r.content?.[0]?.text);
  const j = JSON.parse(r.content[0].text);
  assert.equal(j.leverantor, 'Skanngrossist AB');
  assert.equal(j.sidor[0].typ, 'inskannad');
  const img = r.content.find((c) => c.type === 'image');
  assert.ok(img && img.mimeType === 'image/png');
  assert.equal(Buffer.from(img.data, 'base64').subarray(1, 4).toString(), 'PNG');
  const j2 = await client.callTool({ name: 'las_faktura', arguments: { typ: 'leverantor', projektId: 11, fakturanummer: 'J-1' } });
  assert.equal(j2.content.find((c) => c.type === 'image')?.mimeType, 'image/jpeg', 'JPEG-faktura skickas som bild');
  const u = await call('las_faktura', { typ: 'leverantor', projektId: 11, fakturanummer: 'U-1' });
  assert.match(u.fel, /Fortnox-koppling/);
});

test('las_faktura: kundfaktura utan projektId och utan fakturabehörighet ger tydligt fel', async () => {
  const r = await call('las_faktura', { typ: 'kund', fakturanummer: '9001' });
  assert.match(r.fel || r.tips || '', /projektId/, JSON.stringify(r));
});

test('las_faktura: länk utanför Projektportalens fillagring hämtas aldrig', async () => {
  const r = await call('las_faktura', { typ: 'kund', fakturanummer: '9002', projektId: 11 });
  assert.ok(r.fel, 'ska ge fel');
  assert.match(r.fel, /fillagring|ingen sparad PDF/);
});

test('skrivning blockeras i servern innan något skickas', async () => {
  const n = requests.length;
  const r = await call('las_api', { metod: 'POST', sokvag: 'actual-times/multiple', body: {} });
  assert.match(r.fel, /Blockerat/);
  const r2 = await call('las_api', { metod: 'POST', sokvag: 'customerInvoices/delete', body: {} });
  assert.match(r2.fel, /Blockerat/);
  assert.equal(requests.length, n, 'inget anrop får nå tillägget');
});
