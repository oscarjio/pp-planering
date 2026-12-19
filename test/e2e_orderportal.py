"""End-to-end-test av OrderPortal-vyn och MCP-bryggan i det riktiga tillägget, mot ett simulerat Projektportalen-API.
Endast påhittad testdata. Kör: pip install playwright && playwright install chromium && python test/e2e_orderportal.py
(MCP-delen kräver Node och `npm ci` i mcp-server/.)

Kontrollerar:
 - orderlista, kunder och veckokalender laddas med nya API:ets fältnamn
 - tidrapport skapa/ändra/ta bort ger rätt body (moment och tidkod bevaras vid ändring)
 - skrivning nekas från alla andra vägar (dashboard, service worker, annan användare, material, MCP)
 - MCP-servern når data via bryggan men kan inte skriva
"""
import json, datetime as dt, re, tempfile, os, subprocess, sys, time
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
EXT = os.path.join(ROOT, "extension")
today = dt.date.today()
mon = today - dt.timedelta(days=today.weekday())
def d(x): return x.isoformat() + "T00:00:00"

ME = 1
ORDERS = [
    {"ProjectId": 201, "ProjectNumber": 5001, "ProjectName": "Byte av belysning", "CustomerName": "Exempel AB", "CustomerNumber": "K100",
     "ProjectManager": "Test Testsson", "Address": "Testgatan <b>1</b>", "Price": 12000, "ProjectStatusCode": "ACTIVE", "StartDateString": mon.isoformat(), "IsFavorite": False},
    {"ProjectId": 202, "ProjectNumber": 5002, "ProjectName": "Felsökning pump", "CustomerName": "Testkommunen", "CustomerNumber": "K200",
     "ProjectManager": "Test Testsson", "Price": 0, "ProjectStatusCode": "OPEN", "StartDateString": mon.isoformat(), "IsFavorite": True},
]
CUSTOMERS = [{"CustomerId": 1, "CustomerNumber": "K100", "Name": "Exempel AB", "City": "Exempelstad", "IsCompany": True},
             {"CustomerId": 2, "CustomerNumber": "K200", "Name": "Testkommunen", "City": "Teststad", "IsCompany": True}]
def week():
    return {"AllUsersReportTime": [
        {"UserId": ME, "UserName": "Test Testsson", "WeekTotal": 16, "UserWeekTimeTotalList": [8, 8, 0, 0, 0, 0, 0],
         "UserActualTimeList": [{"ActualTimeId": 7001, "ProjectId": 201, "ProjectName": "5001 Byte av belysning", "ProjectTaskId": 9001,
                                  "ProjectTaskName": "Elektriker", "TimeTypeId": 5, "Quantity": 8, "InvoiceQuantity": 8, "InvoiceAble": True,
                                  "Comment": "Montering", "ReportDate": d(mon), "Timestamp": d(mon)}],
         "UserAbsenceTimeList": [{"ActualTimeId": 8001, "TimeTypeId": 6, "Quantity": 8, "AbsenceTypeName": "Semester", "ReportDate": d(mon + dt.timedelta(days=1))}],
         "UserClaimsTimeList": [{"ClaimsTimeId": 9501, "ProjectId": 201, "TimeTypeId": 7, "Quantity": 30, "InvoiceQuantity": 30, "InvoiceAble": True, "ClaimsTypeName": "Milersättning", "ReportDate": d(mon)}]},
        {"UserId": 2, "UserName": "Annan Person", "UserActualTimeList": [], "UserAbsenceTimeList": [], "UserClaimsTimeList": []},
    ]}

CHECKLISTS = [{"ChecklistId": 41, "Name": "Egenkontroll el", "Status": "Klar", "DoneCount": 4, "TotalCount": 4},
              {"ChecklistId": 42, "Name": "Egenkontroll brand", "Status": "Ej klar", "DoneCount": 1, "TotalCount": 5}]
DOCS = [{"BinaryObjectCategoryId": 1, "BinaryObjectCategoryCode": "DRAWING", "BinaryObjectCategoryValue": "Ritningar", "HasValue": True,
         "ProjectDocuments": [{"ProjectDocumentId": 91, "FileName": "plan-1.pdf", "CreateDate": d(mon), "Base64": "QUJD" * 1000}], "ProjectImages": []},
        {"BinaryObjectCategoryId": 2, "BinaryObjectCategoryCode": "IMAGE", "BinaryObjectCategoryValue": "Bilder", "HasValue": False,
         "ProjectDocuments": [], "ProjectImages": []}]
PROPERTY = {"PropertyId": 31, "PropertyDesignation": "Exempel 1:2", "Address1": "Testgatan 1", "ZipCode": "12345", "City": "Exempelstad",
            "ApartmentNumber": "1101", "ContactPersonName": "Kontakt Testsson", "ContactPersonPhone": "070-000 00 00", "Notes": "Ring innan",
            "EntranceCode": "PORTKOD-1234", "KeyLocation": "NYCKEL-I-BOXEN", "KeyNumber": "NYCKELNR-77", "AlarmCode": "LARM-5555",
            "CustomerSocialSecurityNumber": "19000101-0000", "BankAccount": "BANK-000"}
# Minsta giltiga PDF, som JSON-sträng med base64 (så svarar customer-invoices/{id}/pdf)
import base64 as _b64
PDF_B64 = _b64.b64encode(b"%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF").decode()
log, writes, unexpected = [], [], []
CORS = {"Access-Control-Allow-Origin": "https://new-app.projektportalen.se", "Access-Control-Allow-Credentials": "true",
        "Access-Control-Allow-Headers": "content-type,x-csrf-token,languageid,accept,client-timezone-offset", "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS"}

def api(route):
    req = route.request; path = urlparse(req.url).path.replace("/api", "", 1)
    if req.method == "OPTIONS": return route.fulfill(status=204, headers=CORS)
    body = json.loads(req.post_data) if req.post_data else {}
    log.append((req.method, path))
    def ok(x): route.fulfill(status=200, headers={**CORS, "Content-Type": "application/json"}, body=json.dumps(x))
    if req.method == "POST" and req.headers.get("x-csrf-token") != "TESTTOKEN": return route.fulfill(status=401, headers=CORS, body="")
    if req.method in ("POST", "PUT") and req.headers.get("x-csrf-token") != "TESTTOKEN": return route.fulfill(status=401, headers=CORS, body="")
    if req.method == "POST" and path in ("/actual-times/multiple", "/materials", "/materials/remove-multiple"):
        writes.append({"_path": path, **body}); return ok({"Success": True})
    if req.method == "PUT" and path == "/materials/multiple":
        writes.append({"_path": path, "_method": "PUT", **body}); return ok({"Success": True})
    if req.method == "POST" and path == "/service-order/list":
        kw = str(body.get("Keyword") or "")
        return ok({"Rows": [o for o in ORDERS if kw in str(o["ProjectNumber"])], "TotalCount": len(ORDERS)})
    if req.method == "GET" and path.rstrip("/") == "/customers-paging": return route.fulfill(status=405, headers=CORS, body="")
    if req.method == "POST" and path.rstrip("/") == "/customers-paging": return ok({"TotalCount": 2, "CustomerViews": CUSTOMERS})
    if req.method == "GET" and path == "/time-manage":  # dubbelkodad som i verkligheten, bara veckan som efterfrågas
        q = parse_qs(urlparse(req.url).query); start = (q.get("StartDate") or [""])[0][:10]; end = (q.get("EndDate") or [""])[0][:10]
        w = week()
        if start and end and not (start <= mon.isoformat() <= end):
            for u in w["AllUsersReportTime"]: u.update(UserActualTimeList=[], UserAbsenceTimeList=[], UserClaimsTimeList=[], WeekTotal=0, UserWeekTimeTotalList=[0] * 7)
        return ok(json.dumps(w))
    if req.method == "GET" and path == "/time-types/client":
        return ok([{"TimeTypeId": 5, "Name": "010 Arbetstid", "IsShowInMobileApp": True, "IsClaimsType": False, "AbsenceTypeId": None},
                   {"TimeTypeId": 6, "Name": "040 Semester", "IsShowInMobileApp": True, "IsClaimsType": False, "AbsenceTypeId": 1},
                   {"TimeTypeId": 7, "Name": "Milersättning", "IsShowInMobileApp": True, "IsClaimsType": True, "AbsenceTypeId": None}])
    if re.match(r"^/\d+/tasks-deviations/report-time$", path): return ok([{"ProjectTaskId": 9001, "Name": "Elektriker", "ProjectId": 201}])
    if re.match(r"^/\d+/tasks-deviations/materials$", path): return ok([{"ProjectTaskId": 9001, "TaskType": 1, "Name": "Elektriker", "Materials": []}])
    m = re.match(r"^/(projects|projects-header)/(\d+)$", path)
    if req.method == "GET" and m:
        o = next((x for x in ORDERS if x["ProjectId"] == int(m.group(2))), ORDERS[0]); return ok({**o, "Description": "Testorder"})
    if re.match(r"^/service-orders/\d+/amounts$", path): return ok({"Total": 0})
    if re.match(r"^/projects/\d+/(total-reported-user-times|total-reported-Materials|project-economy)$", path): return ok({})
    if req.method == "POST" and path == "/projects/reported-user-materials":
        return ok({"Rows": [{"ActualMaterialId": 3001, "Name": "Kabel EKK 3G1,5", "ReportedQty": 10, "Price": 12, "UserId": ME, "ProjectId": 201}], "TotalCount": 1})
    if req.method == "POST" and path == "/project/project-supplier-invoices":
        return ok({"Rows": [{"InvoiceId": 4401, "InvoiceNumber": "L-1001", "Name": "Exempel Grossist AB", "Amount": 1250,
                             "InvoiceDate": d(mon), "SupplierInvoiceUrl": "https://lev.example.com/faktura/4401"}], "TotalCount": 1})
    if req.method == "POST" and path == "/project/project-invoices":
        return ok({"Rows": [{"InvoiceId": 88, "InvoiceNumber": "F-2001", "Name": "Exempel AB", "Amount": 5000, "InvoiceDate": d(mon), "DueDate": d(mon)}], "TotalCount": 1})
    if req.method == "POST" and path in ("/projects/reported-user-times", "/projects/list", "/customerInvoices-paging"):
        return ok({"Rows": [], "TotalCount": 0, "CustomerInvoices": []})
    if req.method == "GET" and path in ("/workspace/summary", "/article-groups/articles"): return ok({})
    # KMA, dokument, arbetsplats (B2/B3/C1) – påhittad data, format enligt kartläggningen (avsnitt 11)
    if req.method == "GET":
        if re.match(r"^/projects/\d+/checklist/summery$", path):
            return ok({"TotalCount": 3, "DoneCount": 1, "NotDoneCount": 1, "NotRelevantCount": 1, "ControlledCount": 0})
        if re.match(r"^/projects/\d+/checklists/first-level$", path):
            return ok({"ProjectId": 201, "ProjectNumber": 5001, "ProjectTypeId": 2, "Checklists": CHECKLISTS})
        m = re.match(r"^/checklists/(\d+)$", path)
        if m: return ok({"ChecklistId": int(m.group(1)), "Name": "Egenkontroll el", "Logs": [{"ChecklistLogId": 51, "UserName": "Test Testsson", "Answer": "OK", "Timestamp": d(mon)}]})
        if re.match(r"^/checklists/\d+/drawings$", path): return ok([])
        if re.match(r"^/\d+/survey-templates$", path):
            return ok([{"Id": 61, "Name": "Riskbedömning", "Number": "P-1", "HasDone": True, "LastUpdate": d(mon), "CreateUser": "Test Testsson", "Equipments": []}])
        if re.match(r"^/projects/diary-date/\d+$", path): return ok([d(mon)])
        if path == "/projects/diary":
            return ok([{"DiaryId": 71, "Date": d(mon), "Text": "Kabeldragning klar i källaren", "UserName": "Test Testsson", "Weather": "Mulet"}])
        if re.match(r"^/projectdocuments-groupby-category/\d+$", path): return ok(DOCS)
        if re.match(r"^/service-orders/property/\d+$", path): return ok(PROPERTY)
        if re.match(r"^/project-tasks/exworks/project/\d+$", path): return ok([{"ProjectTaskId": 9101, "Name": "ÄTA extra uttag", "PriceTotal": 1500}])
        if re.match(r"^/projects/project-overview/tasks-users/\d+$", path): return ok({"ProjectTasks": []})
        if re.match(r"^/projects/\d+/budget-worked-hours$", path): return ok({})
        m = re.match(r"^/service-orders/\d+/comments/pagination/\d+/\d+$", path)
        if m: return ok({"Rows": [{"ProjectCommentId": 81, "UserName": "Test Testsson", "Comment": "Kunden hemma efter 10"}], "TotalCount": 1})
        m = re.match(r"^/customer-invoices/(\d+)/pdf$", path)
        if m: return ok(PDF_B64)
    if req.method == "POST" and re.match(r"^/projects/\d+/financials/(time|material|invoices|supplier-invoices)$", path):
        return ok({"Rows": [{"Name": "Rad 1", "Total": 100}], "TotalCount": 1})
    unexpected.append((req.method, path)); ok({})

APP_HTML = """<!doctype html><html><body><h1>Projektportalen (simulerad)</h1>
<script>sessionStorage.setItem('pp_session_rotation', JSON.stringify({csrfToken:'TESTTOKEN',loginUser:{userId:1,clientId:9,clientNumber:1000,roleCode:'PROJECTMANAGER'}}));</script></body></html>"""

fails = []
def check(name, cond, info=""):
    print(("  OK   " if cond else "  FEL  ") + name + (f"  [{info}]" if info else ""))
    if not cond: fails.append(name)

with sync_playwright() as pw:
    ctx = pw.chromium.launch_persistent_context(tempfile.mkdtemp(), headless=True, channel="chromium",
        args=[f"--disable-extensions-except={EXT}", f"--load-extension={EXT}"], viewport={"width": 1500, "height": 950})
    ctx.route("https://new-api.projektportalen.se/**", api)
    ctx.route("https://new-app.projektportalen.se/**", lambda r: r.fulfill(status=200, content_type="text/html", body=APP_HTML))
    sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker")
    ext = sw.url.split("/")[2]
    errs = []
    pp = ctx.new_page(); pp.goto("https://new-app.projektportalen.se/workspace"); pp.wait_for_timeout(400)

    print("1) OrderPortal-vyn")
    op = ctx.new_page(); op.on("pageerror", lambda e: errs.append("page:" + str(e)))
    op.goto(f"chrome-extension://{ext}/orderportal/index.html"); op.wait_for_timeout(2500)
    op.evaluate("document.querySelector('.nav-item[data-view=orders]').click()"); op.wait_for_timeout(600)
    rows = op.locator("#orderTbody tr").count()
    check("orderlista laddad från service-order/list", rows == 2, f"{rows} rader")
    txt = op.inner_text("#orderTbody")
    check("status från ProjectStatusCode", "Pågående" in txt and "Ny" in txt, txt.replace("\n", " ").replace("\t"," ")[:200])
    op.screenshot(path=os.path.join(tempfile.gettempdir(), "op_orders.png"))
    op.evaluate("document.querySelector('.nav-item[data-view=customers]').click()"); op.wait_for_timeout(600)
    check("kunder via POST customers-paging", op.locator("#customerTbody tr").count() == 2)
    op.evaluate("document.querySelector('.nav-item[data-view=time]').click()"); op.wait_for_timeout(1500)
    ttxt = op.inner_text("#timeTbody") if op.locator("#timeTbody").count() else ""
    check("veckans tid visas", "Montering" in ttxt or "8" in ttxt, ttxt.replace("\n", " ")[:160])
    op.screenshot(path=os.path.join(tempfile.gettempdir(), "op_time.png"), full_page=True)
    chip = op.inner_text(f'#miniCal td[data-date="{mon.isoformat()}"] .day-hours .chip >> nth=0') if op.locator(f'td[data-date="{mon.isoformat()}"]').count() else "?"
    check("kalendern räknar '010 Arbetstid' som arbetade timmar", chip.strip() == "8", chip)
    tue = (mon + dt.timedelta(days=1)).isoformat()
    chip2 = op.inner_text(f'#miniCal td[data-date="{tue}"] .day-hours .chip >> nth=0') if op.locator(f'td[data-date="{tue}"]').count() else "?"
    check("hel semesterdag visar 8 h, inte 16", chip2.strip() == "8", chip2)
    check("Order-kolumnen visar ordernummer (inte ProjectId)", "5001" in ttxt and "\t201\t" not in ttxt, ttxt.replace("\n", " ")[:120])
    op.click("#btnAddTime"); op.wait_for_timeout(400)
    anst = op.input_value('#formTime input[name="anstalld"]')
    check("tidsdialogen visar inloggad användare (inget hårdkodat namn)", anst == "Test Testsson", anst)
    check("oanvända fält (Objekt, Resultatenhet) dolda", not op.is_visible('#formTime input[name="objekt"]') and not op.is_visible('#formTime input[name="resultatenhet"]'))
    op.keyboard.press("Escape")
    n_dead = op.locator(".action.pp-unavailable").count()
    check("knappar utan funktion markerade 'Görs i Projektportalen'", n_dead >= 10, f"{n_dead} st")
    check("stubb-vyer dolda i menyn", not op.is_visible('.nav-item[data-view="contacts"]') and not op.is_visible('.nav-item[data-view="reports-time"]'))

    op.evaluate("document.querySelector('.nav-item[data-view=orders]').click()"); op.wait_for_timeout(500)
    op.dblclick("#orderTbody tr >> nth=0"); op.wait_for_timeout(1500)
    check("orderdetalj: belopp från ordern när amounts är 0", "12" in op.inner_text("#detailAmount"), op.inner_text("#detailAmount"))
    check("orderdetalj: bara 'Lägg till tid' på tidfliken", op.is_visible("#btnDetailAddTime") and not op.is_visible("#btnDetailAddMaterial"))
    check("orderdetalj: HTML i API-text visas som text", op.locator("#detailInfo b").count() == 0 and "<b>" in op.inner_text("#detailInfo"), op.inner_text("#detailInfo").replace("\n", " ")[:120])
    op.click("button[data-detail-tab=supplierInvoice]"); op.wait_for_timeout(400)
    dialogs = []; op.on("dialog", lambda dl: (dialogs.append(dl.message), dl.dismiss()))
    op.evaluate("() => { window.__flikar = []; chrome.tabs.create = async (o) => { window.__flikar.push(o.url); return {}; }; }")
    op.click("#detailTbody tr[data-invoice-type=supplier] >> nth=0"); op.wait_for_timeout(500)
    flikar = op.evaluate("window.__flikar")
    check("lev.faktura med länk öppnas i ny flik", flikar == ["https://lev.example.com/faktura/4401"], str(flikar))
    check("lev.faktura: inget felmeddelande, PDF-rutan stängd", not dialogs and op.evaluate("document.getElementById('modalPdfViewer').hidden"), str(dialogs))
    print("1b) Egenkontroller, dokument, dagbok och kundfaktura-PDF (bara läsning)")
    op.click("button[data-detail-tab=checklists]"); op.wait_for_timeout(300)
    ck = op.inner_text("#detailTbody")
    check("flik Egenkontroller: lista + summering + läshänvisning", "Egenkontroll brand" in ck and "1 / 5" in ck and "Totalt 3" in ck and "Projektportalen" in ck and op.inner_text("#cntDetailChecklists") == "2", ck.replace("\n", " ")[:200])
    op.click("button[data-detail-tab=documents]"); op.wait_for_timeout(300)
    dk = op.inner_text("#detailTbody")
    check("flik Dokument: fil + kategori, antal 1", "plan-1.pdf" in dk and "Ritningar" in dk and op.inner_text("#cntDetailDocuments") == "1", dk.replace("\n", " ")[:200])
    op.click("button[data-detail-tab=diary]"); op.wait_for_timeout(300)
    dg = op.inner_text("#detailTbody")
    check("flik Dagbok: datum, text och väder", mon.isoformat() in dg and "Kabeldragning" in dg and "Mulet" in dg and op.inner_text("#cntDetailDiary") == "1", dg.replace("\n", " ")[:200])
    check("KMA-flikarna har inga lägg till-knappar", not op.is_visible("#btnDetailAddTime") and not op.is_visible("#btnDetailAddMaterial"))
    op.click("button[data-detail-tab=customerInvoice]"); op.wait_for_timeout(300)
    op.click("#detailTbody tr[data-invoice-type=customer] >> nth=0"); op.wait_for_timeout(800)
    src = op.get_attribute("#pdfViewerFrame", "src") or ""
    check("kundfaktura-PDF: GET customer-invoices/88/pdf visas som blob i PDF-rutan", src.startswith("blob:chrome-extension://") and ("GET", "/customer-invoices/88/pdf") in log
          and not op.evaluate("document.getElementById('modalPdfViewer').hidden"), src)
    op.evaluate("document.getElementById('modalPdfViewer').hidden = true")
    op.click("button[data-detail-tab=time]"); op.wait_for_timeout(300)
    print("2) Tidrapportering (skrivning via OrderPortal-sidan)")
    r = op.evaluate("""() => window.api.time.create({datum:'%s', tidkod:'010', timeTypeId:5, category:'actual',
        projectNumber:'5001', antal:2.5, text:'Testrad'})""" % mon.isoformat())
    check("skapa tid ok", r.get("ok"), r.get("error", ""))
    w = writes[-1] if writes else {}
    a = (w.get("ActualTimeRequests") or [{}])[0]
    check("skapa: rätt användare, projekt, moment, antal", w.get("UserId") == ME and a.get("ProjectId") == 201 and a.get("ProjectTaskId") == 9001 and a.get("Quantity") == 2.5, json.dumps(w)[:200])
    op.evaluate("() => window.api.time.getWeek({startDate:'%s', endDate:'%s'})" % (mon.isoformat(), (mon + dt.timedelta(days=6)).isoformat()))
    r = op.evaluate("() => window.api.time.update('a_7001', {Quantity:6, Comment:'Ändrad', Timestamp:'%sT00:00:00'})" % mon.isoformat())
    a = (writes[-1].get("ActualTimeRequests") or [{}])[0] if r.get("ok") else {}
    check("ändra bevarar moment/tidkod/projekt", r.get("ok") and a.get("ActualTimeId") == 7001 and a.get("ProjectTaskId") == 9001 and a.get("TimeTypeId") == 5 and a.get("ProjectId") == 201 and a.get("Quantity") == 6, json.dumps(a)[:200])
    r = op.evaluate("() => window.api.time.update('a_7001', {Quantity:6, Timestamp:'%sT00:00:00'})" % (mon + dt.timedelta(days=2)).isoformat())
    check("datumbyte nekas", not r.get("ok"), r.get("error", ""))
    r = op.evaluate("() => window.api.time.delete('a_7001')")
    check("ta bort ger DeletedActualTimeIds=[7001]", r.get("ok") and writes[-1].get("DeletedActualTimeIds") == [7001])
    r = op.evaluate("() => window.api.time.create({datum:'%s', category:'absence', timeTypeId:6, antal:8, text:'Ledig'})" % mon.isoformat())
    a = (writes[-1].get("AbsenceTimeRequests") or [{}])[0] if r.get("ok") else {}
    check("frånvaro: AbsenceId 0 + AbsenceTypeId från tidkoden", r.get("ok") and a == {"AbsenceId": 0, "AbsenceTypeId": 1, "Quantity": 8, "Comment": "Ledig"}, json.dumps(a))
    r = op.evaluate("() => window.api.time.create({datum:'%s', category:'claims', timeTypeId:7, projectNumber:'5001', antal:30, text:'Resa'})" % mon.isoformat())
    a = (writes[-1].get("ClaimsTimeRequests") or [{}])[0] if r.get("ok") else {}
    check("ersättning: ProjectId + ClaimsTimeId 0", r.get("ok") and a.get("ProjectId") == 201 and a.get("ClaimsTimeId") == 0 and a.get("TimeTypeId") == 7, json.dumps(a) + str(r.get("error", "")))
    op.evaluate("() => window.api.time.getWeek({startDate:'%s', endDate:'%s'})" % (mon.isoformat(), (mon + dt.timedelta(days=6)).isoformat()))
    r = op.evaluate("() => window.api.time.update('UserAbsenceTimeList_8001', {Quantity:4, Timestamp:'%sT00:00:00'})" % (mon + dt.timedelta(days=1)).isoformat())
    a = (writes[-1].get("AbsenceTimeRequests") or [{}])[0] if r.get("ok") else {}
    check("ändra frånvaro: AbsenceId=8001, typ bevarad", r.get("ok") and a.get("AbsenceId") == 8001 and a.get("AbsenceTypeId") == 1 and a.get("Quantity") == 4, json.dumps(a) + r.get("error", ""))
    r = op.evaluate("() => window.api.time.delete('UserAbsenceTimeList_8001')")
    check("ta bort frånvaro: DeletedAbsenceTimeIds=[8001]", r.get("ok") and writes[-1].get("DeletedAbsenceTimeIds") == [8001])
    r = op.evaluate("() => window.api.time.delete('UserClaimsTimeList_9501')")
    check("ta bort ersättning: DeletedClaimsTimeIds=[9501]", r.get("ok") and writes[-1].get("DeletedClaimsTimeIds") == [9501])
    n = len(writes)
    r = op.evaluate("() => window.api.time.delete('a_999999')")
    check("okänd rad nekas", not r.get("ok") and len(writes) == n, r.get("error", ""))
    r = op.evaluate("() => window.api.time.create({datum:'%s', category:'actual', timeTypeId:5, projectNumber:'5001', antal:0})" % mon.isoformat())
    check("0 timmar nekas", not r.get("ok") and len(writes) == n, r.get("error", ""))

    print("2b) Material")
    r = op.evaluate("""() => window.api.materials.create({projectId:201, articleId:55, articleNumber:'1234567', benamning:'Kabel EKK 3G1,5',
        antal:10, enhet:'m', materialUnitId:3, prisPerEnhet:12, kostnad:0, purchasePrice:8, discount:0, debiterbar:true})""")
    w = writes[-1] if r.get("ok") else {}
    m = (w.get("ActualAndExpectedMaterialRequests") or [{}])[0]
    check("lägg till material: POST materials, eget namn, moment, antal", r.get("ok") and w.get("_path") == "/materials" and w.get("UserId") == ME
          and w.get("ProjectId") == 201 and w.get("ProjectTaskId") == 9001 and m.get("ReportQty") == 10 and m.get("Name") == "Kabel EKK 3G1,5", json.dumps(w)[:220] + r.get("error", ""))
    n = len(writes)
    r = op.evaluate("() => window.api.materials.delete(99999)")
    check("ta bort okänt material nekas", not r.get("ok") and len(writes) == n, r.get("error", ""))
    op.evaluate("() => window.api.materials.list(201)")
    r = op.evaluate("() => window.api.materials.delete(3001)")
    check("ta bort material: remove-multiple [3001]", r.get("ok") and writes[-1].get("_path") == "/materials/remove-multiple" and writes[-1].get("DeleteActualMaterialIds") == [3001], r.get("error", ""))
    n = len(writes)
    r = op.evaluate("() => window.api.serviceOrders.create({})")
    check("skapa order är avstängt", not r.get("ok") and len(writes) == n, r.get("error", ""))

    print("2c) Experimentella skrivfunktioner (AV som standard)")
    wk = "() => window.api.time.getWeek({startDate:'%s', endDate:'%s'})" % (mon.isoformat(), (mon + dt.timedelta(days=6)).isoformat())
    check("experimentellt är AV som standard", sw.evaluate("chrome.storage.local.get('experimentalWrites').then(r => r.experimentalWrites)") in (None, False))
    op.evaluate(wk); op.evaluate("() => window.api.materials.list(201)")
    n = len(writes)
    moved = (mon + dt.timedelta(days=3)).isoformat()
    r = op.evaluate("() => window.api.time.update('a_7001', {Quantity:8, Timestamp:'%sT00:00:00'})" % moved)
    check("AV: datumbyte nekas med hänvisning till inställningen", not r.get("ok") and "Experimentella" in r.get("error", "") and len(writes) == n, r.get("error", ""))
    r = op.evaluate("() => window.api.materials.update(3001, {antal:5, prisPerEnhet:12})")
    check("AV: ändra materialrad nekas", not r.get("ok") and len(writes) == n, r.get("error", ""))
    sendw = """async (req) => { const [t] = await chrome.tabs.query({url:'https://new-app.projektportalen.se/*'});
            return await chrome.tabs.sendMessage(t.id, {type:'pp-api-write', req}); }"""
    move_body = {"ActualTimeRequests": [{"ActualTimeId": 0, "ProjectId": 201, "ProjectTaskId": 9001, "TimeTypeId": 5, "Quantity": 8}],
                 "DeletedActualTimeIds": [7001], "UserId": ME, "Timestamp": moved}
    r = op.evaluate(sendw, {"method": "POST", "path": "/actual-times/multiple", "body": move_body})
    check("AV: content.js nekar ta bort + skapa i samma anrop", not r.get("ok") and len(writes) == n, r.get("error", ""))
    put_body = {"ProjectId": 201, "ProjectTaskId": 9001, "TaskType": 1, "UserId": ME, "DeleteActualMaterialIds": [],
                "ActualAndExpectedMaterialRequests": [{"ActualMaterialId": 3001, "ReportQty": 5, "Price": 12}]}
    r = op.evaluate(sendw, {"method": "PUT", "path": "/materials/multiple", "body": put_body})
    check("AV: content.js nekar PUT materials/multiple", not r.get("ok") and len(writes) == n, r.get("error", ""))

    op.evaluate("() => window.api.settings.setExperimental(true)")
    op.evaluate(wk)
    r = op.evaluate("() => window.api.time.update('a_7001', {Quantity:7, Comment:'Flyttad', Timestamp:'%sT00:00:00'})" % moved)
    w = writes[-1] if r.get("ok") else {}
    a = (w.get("ActualTimeRequests") or [{}])[0]
    check("PÅ: datumbyte = ta bort 7001 + ny rad på nytt datum, moment/tidkod bevarade",
          r.get("ok") and w.get("DeletedActualTimeIds") == [7001] and w.get("Timestamp") == moved and a.get("ActualTimeId") == 0
          and a.get("ProjectTaskId") == 9001 and a.get("TimeTypeId") == 5 and a.get("ProjectId") == 201 and a.get("Quantity") == 7, json.dumps(w)[:220] + r.get("error", ""))
    r = op.evaluate("() => window.api.time.update('UserAbsenceTimeList_8001', {Quantity:8, Timestamp:'%sT00:00:00'})" % moved)
    check("PÅ: frånvaro kan inte flyttas", not r.get("ok"), r.get("error", ""))
    n = len(writes)
    r = op.evaluate(sendw, {"method": "POST", "path": "/actual-times/multiple", "body": {**move_body, "DeletedActualTimeIds": [7001, 7002]}})
    check("PÅ: datumbyte med flera rader nekas", not r.get("ok") and len(writes) == n, r.get("error", ""))
    r = op.evaluate(sendw, {"method": "POST", "path": "/actual-times/multiple", "body": {**move_body, "UserId": 2}})
    check("PÅ: datumbyte i annans namn nekas", not r.get("ok") and len(writes) == n, r.get("error", ""))
    r = op.evaluate("() => window.api.materials.update(3001, {antal:5, prisPerEnhet:12})")
    w = writes[-1] if r.get("ok") else {}
    m = (w.get("ActualAndExpectedMaterialRequests") or [{}])[0]
    check("PÅ: ändra material = PUT materials/multiple med ActualMaterialId, antal och eget namn",
          r.get("ok") and w.get("_method") == "PUT" and w.get("UserId") == ME and w.get("ProjectId") == 201 and m.get("ActualMaterialId") == 3001
          and m.get("ReportQty") == 5 and m.get("Price") == 12 and m.get("Name") == "Kabel EKK 3G1,5", json.dumps(w)[:220] + r.get("error", ""))
    n = len(writes)
    r = op.evaluate("() => window.api.materials.update(99999, {antal:5})")
    check("PÅ: okänd materialrad nekas", not r.get("ok") and len(writes) == n, r.get("error", ""))
    r = op.evaluate(sendw, {"method": "PUT", "path": "/materials/multiple", "body": {**put_body, "UserId": 2}})
    check("PÅ: materialändring i annans namn nekas", not r.get("ok") and len(writes) == n, r.get("error", ""))
    r = op.evaluate(sendw, {"method": "PUT", "path": "/materials/multiple", "body": {**put_body, "ActualAndExpectedMaterialRequests": [{"ActualMaterialId": 3001, "ReportQty": 5, "UserId": 2}]}})
    check("PÅ: okänt fält i materialrad nekas", not r.get("ok") and len(writes) == n, r.get("error", ""))
    r = sw.evaluate(sendw, {"method": "PUT", "path": "/materials/multiple", "body": put_body})
    check("PÅ: service worker (MCP-väg) kan fortfarande inte skriva", not r.get("ok") and len(writes) == n, r.get("error", ""))
    r = op.evaluate("""async () => { const [t] = await chrome.tabs.query({url:'https://new-app.projektportalen.se/*'});
            return await chrome.tabs.sendMessage(t.id, {type:'pp-api', req:{method:'PUT', path:'/materials/multiple', body:{}}}); }""")
    check("PÅ: läskanalen släpper inte PUT", not r.get("ok") and len(writes) == n, r.get("error", ""))
    check("inställningen syns i menyn", op.inner_text("#ppExpLink") == "Experimentellt: PÅ" or op.evaluate("document.getElementById('ppExpLink') !== null"))
    op.evaluate("() => window.api.settings.setExperimental(false)")

    print("3) Skrivskydd från andra vägar")
    dash = ctx.new_page(); dash.goto(f"chrome-extension://{ext}/dashboard.html"); dash.wait_for_timeout(500)
    body = {"ActualTimeRequests": [{"ProjectId": 201, "Quantity": 1}], "UserId": ME, "Timestamp": mon.isoformat()}
    q = """async (b) => { const [t] = await chrome.tabs.query({url:'https://new-app.projektportalen.se/*'});
            return await chrome.tabs.sendMessage(t.id, {type:'pp-api-write', req:{method:'POST', path:'/actual-times/multiple', body:b}}); }"""
    r = dash.evaluate(q, body); check("skrivning från planeringssidan nekas", not r.get("ok") and len(writes) == n, r.get("error", ""))
    r = sw.evaluate(q, body); check("skrivning från service worker (MCP-väg) nekas", not r.get("ok") and len(writes) == n, r.get("error", ""))
    r = op.evaluate(q, {**body, "UserId": 2}); check("annan användares tid nekas", not r.get("ok") and len(writes) == n, r.get("error", ""))
    r = op.evaluate("""async () => { const [t] = await chrome.tabs.query({url:'https://new-app.projektportalen.se/*'});
            return await chrome.tabs.sendMessage(t.id, {type:'pp-api-write', req:{method:'POST', path:'/customerInvoices/delete', body:{}}}); }""")
    check("annan skriv-endpoint nekas även från OrderPortal", not r.get("ok") and len(writes) == n, r.get("error", ""))
    r = op.evaluate("""async () => { const [t] = await chrome.tabs.query({url:'https://new-app.projektportalen.se/*'});
            return await chrome.tabs.sendMessage(t.id, {type:'pp-api-write', req:{method:'POST', path:'/materials', body:{ProjectId:201, UserId:2, ActualAndExpectedMaterialRequests:[{ReportQty:1}]}}}); }""")
    check("material i annans namn nekas", not r.get("ok") and len(writes) == n, r.get("error", ""))
    r = op.evaluate("""async () => { const [t] = await chrome.tabs.query({url:'https://new-app.projektportalen.se/*'});
            return await chrome.tabs.sendMessage(t.id, {type:'pp-api', req:{method:'POST', path:'/actual-times/multiple', body:{}}}); }""")
    check("läskanalen släpper inte skrivanrop", not r.get("ok") and len(writes) == n, r.get("error", ""))
    check("sidan ser inte tilläggets proxy", pp.evaluate("typeof window.__ppPlanering === 'undefined'"))

    print("3b) MCP-sidan (Hämta MCP + token)")
    mp = ctx.new_page(); mp.on("pageerror", lambda e: errs.append("mcp:" + str(e)))
    mp.goto(f"chrome-extension://{ext}/mcp.html"); mp.wait_for_timeout(800)
    has_file = os.path.exists(os.path.join(EXT, "pp-mcp.mcpb"))
    href = mp.get_attribute("#download", "href")
    check("knappen Hämta MCP pekar på pp-mcp.mcpb" if has_file else "saknad .mcpb visas som hjälptext",
          (href == "pp-mcp.mcpb" and not mp.is_visible("#dlMissing")) if has_file else mp.is_visible("#dlMissing"), str(href))
    if has_file:
        nbytes = mp.evaluate("fetch('pp-mcp.mcpb').then(r => r.arrayBuffer()).then(b => b.byteLength)")
        check("MCP-filen kan hämtas från tillägget", nbytes > 100000, f"{nbytes} byte")
    mp.click("#newToken"); mp.wait_for_timeout(300)
    tok = mp.inner_text("#tokenView")
    st = sw.evaluate("chrome.storage.local.get(['mcpToken','mcpEnabled'])")
    check("Skapa token: 48 hex-tecken, sparad och bryggan påslagen", bool(re.fullmatch(r"[0-9a-f]{48}", tok)) and st.get("mcpToken") == tok and st.get("mcpEnabled") is True)

    print("4) MCP-servern via bryggan")
    node = subprocess.run(["node", "--version"], capture_output=True, text=True)
    if node.returncode != 0 or not os.path.isdir(os.path.join(ROOT, "mcp-server", "node_modules")):
        print("  (hoppar över – Node eller mcp-server/node_modules saknas)")
    else:
        client = os.path.join(tempfile.mkdtemp(), "mcp_client.mjs")
        sdk = os.path.join(ROOT, "mcp-server", "node_modules", "@modelcontextprotocol", "sdk", "dist", "esm")
        open(client, "w").write(f"""
import {{ Client }} from '{sdk}/client/index.js';
import {{ StdioClientTransport }} from '{sdk}/client/stdio.js';
const t = new StdioClientTransport({{ command: 'node', args: ['{os.path.join(ROOT, "mcp-server", "index.js")}'],
  env: {{ ...process.env, PP_MCP_TOKEN: 'e2e-token', PP_MCP_PORT: '47998' }}, stderr: 'ignore' }});
const c = new Client({{ name: 'e2e', version: '1' }}); await c.connect(t);
let s; for (let i = 0; i < 40; i++) {{ s = JSON.parse((await c.callTool({{ name: 'status', arguments: {{}} }})).content[0].text); if (s.tillaggAnslutet) break; await new Promise(r => setTimeout(r, 500)); }}
const out = {{ status: s }};
out.tid = (await c.callTool({{ name: 'tidrapportering', arguments: {{}} }})).content[0].text;
const call = async (name, args) => (await c.callTool({{ name, arguments: args }})).content[0].text;
out.verktyg = (await c.listTools()).tools.map(t => t.name);
out.egenkontroller = await call('egenkontroller', {{ projektId: 201 }});
out.egenkontroll = await call('egenkontroller', {{ projektId: 201, egenkontrollId: 41 }});
out.protokoll = await call('protokoll', {{ projektId: 201 }});
out.dagbok = await call('dagbok', {{ projektId: 201 }});
out.dagbokDag = await call('dagbok', {{ projektId: 201, datum: '{mon.isoformat()}' }});
out.dokument = await call('dokument', {{ projektId: 201 }});
out.arbetsplats = await call('arbetsplats', {{ projektId: 201 }});
out.allt = await call('order_allt', {{ projektId: 201 }});
out.pdfViaLasApi = await call('las_api', {{ metod: 'POST', sokvag: 'supplierinvoices/pdf', body: {{}} }});
out.skriv = (await c.callTool({{ name: 'las_api', arguments: {{ metod: 'POST', sokvag: 'actual-times/multiple', body: {{}} }} }})).content[0].text;
console.log(JSON.stringify(out)); await c.close(); process.exit(0);
""")
        proc = subprocess.Popen(["node", client], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        time.sleep(1.5)
        sw.evaluate("chrome.storage.local.set({mcpEnabled:true, mcpToken:'e2e-token', mcpPort:47998})")
        for _ in range(120):  # pumpa Playwright (route-hanteraren) medan klienten kör
            if proc.poll() is not None: break
            op.wait_for_timeout(500)
        out, err = proc.communicate(timeout=5)
        res = json.loads(out.strip().splitlines()[-1]) if out.strip() else {}
        check("MCP: tillägget anslutet och inloggat", (res.get("status") or {}).get("tillaggAnslutet") and (res.get("status") or {}).get("inloggad"), json.dumps(res.get("status")))
        check("MCP: tidrapportering läser via bryggan", "Annan Person" in res.get("tid", ""), res.get("tid", "")[:120])
        check("MCP: skrivning blockeras", "Blockerat" in res.get("skriv", "") and len(writes) == n, res.get("skriv", "")[:120])
        nya = ["egenkontroller", "protokoll", "dagbok", "dokument", "arbetsplats", "order_allt"]
        check("MCP: nya läsverktyg finns", all(t in res.get("verktyg", []) for t in nya), str(res.get("verktyg")))
        mf = json.load(open(os.path.join(ROOT, "mcp-server", "manifest.json")))
        check("MCP: manifestets verktygslista = serverns", sorted(t["name"] for t in mf["tools"]) == sorted(res.get("verktyg", [])))
        check("MCP: egenkontroller ger summering och lista", '"DoneCount": 1' in res.get("egenkontroller", "") and "Egenkontroll brand" in res.get("egenkontroller", ""), res.get("egenkontroller", "")[:160])
        check("MCP: en egenkontroll med loggar", "ChecklistLogId" in res.get("egenkontroll", ""), res.get("egenkontroll", "")[:160])
        check("MCP: protokoll", "Riskbedömning" in res.get("protokoll", ""), res.get("protokoll", "")[:120])
        check("MCP: dagbok datum + dag", mon.isoformat() in res.get("dagbok", "") and "Kabeldragning" in res.get("dagbokDag", ""), res.get("dagbokDag", "")[:120])
        check("MCP: dokument utan filinnehåll, tomma kategorier separat", "plan-1.pdf" in res.get("dokument", "") and "QUJD" not in res.get("dokument", "") and "tommaKategorier" in res.get("dokument", ""), res.get("dokument", "")[:200])
        hemligt = ["PORTKOD-1234", "NYCKEL-I-BOXEN", "NYCKELNR-77", "LARM-5555", "19000101-0000", "BANK-000"]
        check("MCP: arbetsplats utan portkod, nyckel, larmkod, personnummer, bank", "Exempel 1:2" in res.get("arbetsplats", "") and not any(h in res.get("arbetsplats", "") for h in hemligt), res.get("arbetsplats", "")[:200])
        allt = res.get("allt", "")
        check("MCP: order_allt hämtar alla delar", all(k in allt for k in ['"huvud"', '"kommentarer"', '"tid"', '"material"', '"kundfakturor"', '"leverantorsfakturor"', '"ata"', '"egenkontroller"', '"protokoll"', '"dokument"', '"dagboksdatum"', '"arbetsplats"']) and '"fel"' not in allt, allt[:300])
        check("MCP: order_allt läcker inga känsliga fält", not any(h in allt for h in hemligt) and "QUJD" not in allt)
        check("MCP: POST supplierinvoices/pdf blockeras", "Blockerat" in res.get("pdfViaLasApi", ""), res.get("pdfViaLasApi", "")[:120])

    print("Oväntade API-anrop:", unexpected)
    print("Sidfel:", errs)
    check("inga JS-fel i OrderPortal-vyn", not errs)
    ctx.close()

print("\nRESULTAT:", "ALLT OK" if not fails else f"{len(fails)} fel: {fails}")
sys.exit(1 if fails else 0)
