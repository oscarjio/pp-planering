// Testar "Denna månad"-fliken i OrderPortal-vyn (api-shim ordersThisMonth) med låtsad Projektportalen och PÅHITTAD data.
// Kör: node test/orderportal_manad.test.cjs
const vm = require('vm'), fs = require('fs'), assert = require('assert');
const dir = require('path').join(__dirname, '..', 'extension', 'orderportal') + '/';
const now = new Date(); const pad = (n) => String(n).padStart(2, '0');
const m = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
const resp = (req) => {
  const p = req.path.replace(/^\//, '');
  if (p === 'time-manage') return { AllUsersReportTime: [{ UserId: 2, UserActualTimeList: [{ ProjectId: 99, UserId: 2, Quantity: 8 }] },
    { UserId: 1, UserName: 'Test', UserActualTimeList: [{ ProjectId: 10, UserId: 1, Quantity: 2, ReportDate: `${m}-02T00:00:00` }, { ProjectId: 10, UserId: 1, Quantity: 1.5, ReportDate: `${m}-03` }, { ProjectId: 77, ProjectName: '777 - Saknas i listan', CustomerName: 'K', UserId: 1, Quantity: 1, ReportDate: `${m}-03` }] }] };
  if (p === 'workspace/my-projects') return [{ ProjectId: 10 }, { ProjectId: 11 }, { ProjectId: 12 }];
  if (p === 'workspace/to-invoice/projects') return [{ ProjectId: 10, Total: 5000 }, { ProjectId: 11, Total: 300, HasDraftInvoice: true }];
  if (p === 'projects/list') return { Rows: [
    { ProjectId: 10, ProjectNumber: 100, ProjectName: 'Med tid', CustomerName: 'A', CreatedString: '2020-01-01' },
    { ProjectId: 11, ProjectNumber: 110, ProjectName: 'Skapad nu', CustomerName: 'B', CreatedString: `${m}-05` },
    { ProjectId: 12, ProjectNumber: 120, ProjectName: 'Gammal utan tid', CreatedString: '2020-01-01' },
    { ProjectId: 13, ProjectNumber: 130, ProjectName: 'Annans nya', CreatedString: `${m}-05` }] };
  return {};
};
const chrome = { tabs: { query: async () => [{ id: 1 }], sendMessage: async (id, msg) => msg.type === 'pp-ping'
  ? { ok: true, loggedIn: true, user: { userId: 1, clientId: 1, roleCode: 'X' } } : { ok: true, data: resp(msg.req) }, create: async () => {} },
  runtime: { getManifest: () => ({ version: 't' }) }, scripting: {} };
const ctx = { window: {}, chrome, document: { getElementById: () => null }, console, setTimeout, URL, Blob: class {}, atob };
ctx.window.window = ctx.window; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(dir + 'pp-client.js', 'utf8'), ctx);
vm.runInContext(fs.readFileSync(dir + 'api-shim.js', 'utf8').replace(/\bwindow\./g, 'window.'), ctx);
(async () => {
  const r = await ctx.window.api.serviceOrders.thisMonth();
  assert.ok(r.ok, r.error);
  const ids = r.data.map((x) => x.ProjectId);
  assert.strictEqual(JSON.stringify(ids), "[10,11,77]");
  assert.strictEqual(r.data[0]._manad.minaTimmar, 3.5);
  assert.strictEqual(r.data[0]._manad.attFakturera, 5000);
  assert.ok(r.data[1]._manad.skapadIMånaden && r.data[1]._manad.fakturautkast);
  assert.strictEqual(r.data[2].ProjectNumber, '777');
  console.log('OK', JSON.stringify(r.data.map((x) => [x.ProjectNumber, x._manad])));
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
