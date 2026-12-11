"""Skärmbilder till README och release – det riktiga tillägget mot ett simulerat Projektportalen-API.

Endast påhittad data (företag, personer, ordrar och token är uppdiktade).
Kör:  pip install playwright && playwright install chromium && python test/screenshots.py
      (kör gärna scripts/build-mcpb.sh först så att MCP-sidan visar nedladdningsknappen)
Bilderna sparas i docs/screenshots/ (1440×900). Skriptet går att köra om – bilderna skrivs över.
"""
import json, datetime as dt, random, re, tempfile, os, sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
EXT = os.path.join(ROOT, "extension")
OUT = os.path.join(ROOT, "docs", "screenshots")
os.makedirs(OUT, exist_ok=True)
random.seed(51)
today = dt.date.today()
mon = today - dt.timedelta(days=today.weekday())
def iso(x): return x.isoformat() + "T00:00:00"
def rel(days): return iso(today + dt.timedelta(days=days))

ME = 1
ME_NAME = "Test Testsson"

# ---------- Planering: stora projekt ----------
PROJ = [  # id, nr, namn, PL, kund, budget, start, slut, takt-faktor
    (101, 7101, "Nybyggnad förskola – el och tele", "Anna Exempel", "Exempelstads kommun", 2400, -210, 95, 0.62),
    (102, 7102, "Kvarteret Lärkan – 48 lägenheter", "Erik Prov", "Exempel Fastigheter AB", 3200, -160, 180, 0.98),
    (103, 7103, "Ombyggnad kontor plan 3", "Sara Demo", "Testbolaget Kontor AB", 640, -70, 40, 1.05),
    (104, 7104, "Laddstolpar Parkeringshuset", "Johan Fiktiv", "Exempelstads Parkering AB", 520, -150, -5, 0.78),
    (105, 7105, "Belysningsbyte idrottshall", "Anna Exempel", "Exempelstads kommun", 410, -60, 75, 2.1),
    (106, 7106, "Reningsverk – styrskåp etapp 2", "Erik Prov", "Exempel Vatten AB", 880, 12, 210, 0),
    (107, 7107, "Solceller lagerbyggnad", "Sara Demo", "Logistik Exempel AB", 300, -30, 60, 1.25),
]
risk, plist, pdetail, phist = [], [], {}, {}
for i, n, nm, pl, k, b, s, e, f in PROJ:
    frac = max(0, min(1, (-s) / (e - s)))
    actual = round(b * frac * f, 1)
    risk.append({"ProjectId": i, "ProjectNumber": str(n), "ProjectName": nm, "TotalBudgetHours": b, "TotalActualHours": actual, "RiskLevel": "Låg"})
    plist.append({"ProjectId": i, "ProjectNumber": n, "ProjectName": nm, "ProjectManager": pl, "CustomerName": k, "ProjectType": 1,
                  "StatusName": "Pågående", "ProjectStatusCode": "ACTIVE", "StartDate": rel(s), "EndDate": rel(e)})
    pdetail[i] = {"ProjectId": i, "ProjectNumber": n, "ProjectNameWithoutNumber": nm, "ProjectStatus": {"Id": 1, "Code": "ACTIVE"},
                  "Customer": {"CustomerName": k}, "StartDate": rel(s), "EndDate": rel(e)}
    if actual > 0:
        days = [x for x in range(s, 0) if (today + dt.timedelta(days=x)).weekday() < 5]
        w = [random.uniform(.4, 1.6) for _ in days]; tot = sum(w)
        phist[i] = [{"ReportDate": rel(x), "Quantity": round(actual * wi / tot, 2)} for x, wi in zip(days, w)]

# ---------- OrderPortal: serviceordrar ----------
ORDERS = [
    {"ProjectId": 201, "ProjectNumber": 5101, "ProjectName": "Byte av armaturer trapphus", "CustomerName": "Exempel Fastigheter AB", "CustomerNumber": "K1001",
     "Address": "Exempelgatan 12", "City": "Exempelstad", "PriceType": "Löpande", "Price": 18400, "ProjectStatusCode": "ACTIVE", "IsFavorite": True},
    {"ProjectId": 202, "ProjectNumber": 5102, "ProjectName": "Felsökning jordfelsbrytare", "CustomerName": "Bostadsrättsföreningen Lönnen", "CustomerNumber": "K1002",
     "Address": "Lönnvägen 4", "City": "Testby", "PriceType": "Löpande", "Price": 3600, "ProjectStatusCode": "ASSIGNED", "IsFavorite": False},
    {"ProjectId": 203, "ProjectNumber": 5103, "ProjectName": "Installation laddbox garage", "CustomerName": "Testbolaget Kontor AB", "CustomerNumber": "K1003",
     "Address": "Industrivägen 8", "City": "Exempelstad", "PriceType": "Fast pris", "Price": 24500, "ProjectStatusCode": "OPEN", "IsFavorite": False},
    {"ProjectId": 204, "ProjectNumber": 5104, "ProjectName": "Service nödbelysning", "CustomerName": "Exempelstads kommun", "CustomerNumber": "K1004",
     "Address": "Rådhustorget 1", "City": "Exempelstad", "PriceType": "Löpande", "Price": 9100, "ProjectStatusCode": "ACTIVE", "IsFavorite": False},
    {"ProjectId": 205, "ProjectNumber": 5105, "ProjectName": "Nya uttag kök", "CustomerName": "Logistik Exempel AB", "CustomerNumber": "K1005",
     "Address": "Lagergatan 22", "City": "Testby", "PriceType": "Löpande", "Price": 6200, "ProjectStatusCode": "COMPLETED", "IsFavorite": False},
]
for k, o in enumerate(ORDERS):
    o.update({"ProjectManager": ME_NAME, "StartDateString": (mon - dt.timedelta(days=7 * k)).isoformat()})
CUSTOMERS = [{"CustomerId": 10 + k, "CustomerNumber": o["CustomerNumber"], "Name": o["CustomerName"], "City": o["City"],
              "Address": o["Address"], "IsCompany": True} for k, o in enumerate(ORDERS)]
TASKS = {o["ProjectId"]: [{"ProjectTaskId": 9000 + o["ProjectId"], "Name": "Elinstallation", "ProjectId": o["ProjectId"], "TaskType": 1}] for o in ORDERS}

def order_time_rows(pid):
    rows = []
    for k, (dd, who, q, c) in enumerate([(0, ME_NAME, 6, "Demontering gamla armaturer"), (1, ME_NAME, 7.5, "Montering nya armaturer"),
                                         (1, "Anna Exempel", 4, "Kabeldragning"), (2, ME_NAME, 3, "Provning och egenkontroll")]):
        rows.append({"ActualTimeId": 7000 + pid * 10 + k, "ReportDate": iso(mon - dt.timedelta(days=7) + dt.timedelta(days=dd)), "UserName": who,
                     "ProjectTaskName": "Elinstallation", "TimeTypeId": 0, "Quantity": q, "Comment": c})
    return rows

MATERIALS = [("Kabel EKK 3G1,5", "1123456", 40, "m", 14.5), ("LED-armatur trapphus 18W", "4021345", 8, "st", 845),
             ("Rörelsevakt tak", "4210987", 8, "st", 390), ("Kopplingsdosa", "1834567", 12, "st", 22)]
def order_material_rows(pid):
    return [{"ActualMaterialId": 3000 + pid * 10 + k, "Timestamp": iso(mon - dt.timedelta(days=6)), "UserName": ME_NAME, "ArticleName": n,
             "ArticleNumber": a, "ReportedQty": q, "Unit": u, "Price": p, "UserId": ME, "ProjectId": pid} for k, (n, a, q, u, p) in enumerate(MATERIALS)]

def invoices(pid, supplier):
    if supplier:
        return [{"InvoiceId": 8800 + pid, "InvoiceNumber": "L-24017", "Name": "Elgrossisten Exempel AB", "InvoiceDate": rel(-12), "DueDate": rel(18), "Amount": 9870, "PaidInFull": False}]
    return [{"InvoiceId": 8900 + pid, "InvoiceNumber": "10234", "Name": "Exempel Fastigheter AB", "InvoiceDate": rel(-20), "DueDate": rel(10), "Amount": 14250, "PaidInFull": True}]

def week_for(start):
    s = dt.date.fromisoformat(start[:10])
    mine = []
    plan = [(0, 201, 6, "Demontering gamla armaturer"), (0, 204, 2, "Kontroll nödljus plan 1"), (1, 201, 7.5, "Montering nya armaturer"),
            (2, 202, 3, "Felsökning, bytt jordfelsbrytare"), (2, 204, 4.5, "Byte batterier"), (3, 203, 8, "Laddbox monterad"), (4, 201, 5, "Provning")]
    for k, (dd, pid, q, c) in enumerate(plan):
        day = s + dt.timedelta(days=dd)
        if day > today: continue
        o = next(x for x in ORDERS if x["ProjectId"] == pid)
        mine.append({"ActualTimeId": 7500 + k, "ProjectId": pid, "ProjectName": f"{o['ProjectNumber']} {o['ProjectName']}", "ProjectTaskId": TASKS[pid][0]["ProjectTaskId"],
                     "ProjectTaskName": "Elinstallation", "TimeTypeId": 5, "Quantity": q, "InvoiceQuantity": q, "InvoiceAble": True, "Comment": c,
                     "ReportDate": iso(day), "Timestamp": iso(day)})
    users = [{"UserId": ME, "UserName": ME_NAME, "WeekTotal": sum(x["Quantity"] for x in mine), "UserActualTimeList": mine,
              "UserAbsenceTimeList": [], "UserClaimsTimeList": []}]
    # andra användare: tid på planeringsprojekten (ger takt i planeringsvyn)
    for u in range(2, 8):
        lst = [{"ProjectId": random.choice([101, 102, 102, 103, 105, 107]), "Quantity": 8, "ReportDate": iso(s + dt.timedelta(days=d))} for d in range(5)
               if s + dt.timedelta(days=d) <= today]
        users.append({"UserId": u, "UserName": f"Montör {u}", "UserActualTimeList": lst, "UserAbsenceTimeList": [], "UserClaimsTimeList": []})
    return {"AllUsersReportTime": users}

CORS = {"Access-Control-Allow-Origin": "https://new-app.projektportalen.se", "Access-Control-Allow-Credentials": "true",
        "Access-Control-Allow-Headers": "content-type,x-csrf-token,languageid,accept,client-timezone-offset", "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS"}

def api(route):
    req = route.request; u = urlparse(req.url); path = u.path.replace("/api", "", 1)
    if req.method == "OPTIONS": return route.fulfill(status=204, headers=CORS)
    body = json.loads(req.post_data) if req.post_data else {}
    def ok(x): route.fulfill(status=200, headers={**CORS, "Content-Type": "application/json"}, body=json.dumps(x))
    if req.method != "GET" and path in ("/actual-times/multiple", "/materials", "/materials/remove-multiple"):
        return ok({"Success": True})  # skärmbildsskriptet skriver aldrig, men svara snällt
    if req.method == "GET" and path == "/projects/risk-scores": return ok(risk)
    if req.method == "POST" and path == "/projects/list": return ok({"Rows": plist, "TotalCount": len(plist)})
    if req.method == "POST" and path == "/service-order/list":
        kw = str(body.get("Keyword") or "")
        rows = [o for o in ORDERS if kw in str(o["ProjectNumber"]) or kw.lower() in o["ProjectName"].lower()]
        return ok({"Rows": rows, "TotalCount": len(rows)})
    if req.method == "POST" and path.rstrip("/") == "/customers-paging": return ok({"TotalCount": len(CUSTOMERS), "CustomerViews": CUSTOMERS})
    if req.method == "GET" and path == "/time-manage":
        from urllib.parse import parse_qs
        start = parse_qs(u.query).get("StartDate", [mon.isoformat()])[0]
        return ok(json.dumps(week_for(start)))
    if req.method == "GET" and path == "/time-types/client":
        return ok([{"TimeTypeId": 5, "Name": "010 Arbetstid", "IsShowInMobileApp": True, "IsClaimsType": False, "AbsenceTypeId": None},
                   {"TimeTypeId": 6, "Name": "040 Semester", "IsShowInMobileApp": True, "IsClaimsType": False, "AbsenceTypeId": 1},
                   {"TimeTypeId": 7, "Name": "Milersättning", "IsShowInMobileApp": True, "IsClaimsType": True, "AbsenceTypeId": None}])
    m = re.match(r"^/(\d+)/tasks-deviations/(report-time|materials)$", path)
    if m: return ok([{**t, "Materials": []} for t in TASKS.get(int(m.group(1)), [])])
    m = re.match(r"^/(projects|projects-header)/(\d+)$", path)
    if req.method == "GET" and m:
        pid = int(m.group(2))
        if pid in pdetail: return ok(pdetail[pid])
        o = next((x for x in ORDERS if x["ProjectId"] == pid), ORDERS[0]); return ok({**o, "StatusName": "Pågående", "Description": "Påhittad testorder"})
    if re.match(r"^/service-orders/\d+/amounts$", path): return ok({"Total": 0})
    if re.match(r"^/projects/\d+/(total-reported-user-times|total-reported-Materials|project-economy)$", path): return ok({})
    if req.method == "POST" and path == "/projects/reported-user-times":
        pid = int(body.get("ProjectId") or 0)
        if pid in phist:
            a = phist[pid]; return ok({"Rows": a[body.get("StartRow", 0):body.get("EndRow", 500)], "TotalCount": len(a)})
        r = order_time_rows(pid); return ok({"Rows": r, "TotalCount": len(r)})
    if req.method == "POST" and path == "/projects/reported-user-materials":
        r = order_material_rows(int(body.get("ProjectId") or 0)); return ok({"Rows": r, "TotalCount": len(r)})
    if req.method == "POST" and path in ("/project/project-invoices", "/project/project-supplier-invoices"):
        r = invoices(int(body.get("ProjectId") or 0), "supplier" in path); return ok({"Rows": r, "TotalCount": len(r)})
    if req.method == "POST" and path == "/customerInvoices-paging": return ok({"CustomerInvoices": [], "TotalCount": 0})
    # Egenkontroller, dokument, dagbok – påhittat
    if re.match(r"^/projects/\d+/checklist/summery$", path):
        return ok({"TotalCount": 4, "DoneCount": 2, "NotDoneCount": 1, "NotRelevantCount": 1, "ControlledCount": 1})
    if re.match(r"^/projects/\d+/checklists/first-level$", path):
        return ok({"Checklists": [
            {"Name": "Egenkontroll elinstallation", "StatusName": "Klar", "DoneCount": 12, "TotalCount": 12, "LastUpdate": iso(mon), "LastUpdateUser": "Test Testsson"},
            {"Name": "Egenkontroll brandtätning", "StatusName": "Påbörjad", "DoneCount": 3, "TotalCount": 8, "LastUpdate": iso(mon), "LastUpdateUser": "Montör 2"},
            {"Name": "Egenkontroll jordfelsbrytare", "StatusName": "Klar", "DoneCount": 4, "TotalCount": 4, "LastUpdate": iso(mon - dt.timedelta(days=7)), "LastUpdateUser": "Montör 3"},
            {"Name": "Egenkontroll belysning utomhus", "StatusName": "Ej relevant", "DoneCount": 0, "TotalCount": 6}]})
    if re.match(r"^/projectdocuments-groupby-category/\d+$", path):
        return ok([{"BinaryObjectCategoryId": 1, "BinaryObjectCategoryValue": "Ritningar", "ProjectImages": [],
                    "ProjectDocuments": [{"FileName": "planritning-plan-1.pdf", "CreateDate": iso(mon), "CreateUser": "Test Testsson"}]},
                   {"BinaryObjectCategoryId": 2, "BinaryObjectCategoryValue": "Bilder", "ProjectDocuments": [],
                    "ProjectImages": [{"FileName": "elcentral-fore.jpg", "CreateDate": iso(mon), "CreateUser": "Montör 2"}]}])
    if re.match(r"^/projects/diary-date/\d+$", path): return ok([iso(mon)])
    if path == "/projects/diary": return ok([{"Text": "Kabeldragning klar i källaren. Väntar på leverans av armaturer.", "UserName": "Test Testsson", "Weather": "Mulet"}])
    if req.method == "GET" and path in ("/article-groups/articles", "/articles", "/search/articles/search"):
        return ok([{"ArticleId": 55 + k, "ArticleNumber": a, "Name": n, "Unit": u, "MaterialUnitCode": u, "Price": p, "SalesPrice": p}
                   for k, (n, a, q, u, p) in enumerate(MATERIALS)])
    ok({})

APP_HTML = """<!doctype html><html><body style="font-family:sans-serif"><h1>Projektportalen (simulerad)</h1>
<script>sessionStorage.setItem('pp_session_rotation', JSON.stringify({csrfToken:'TESTTOKEN',loginUser:{userId:1,clientId:9,clientNumber:1000,roleCode:'PROJECTMANAGER'}}));</script></body></html>"""

shots, errs = [], []
def shot(page, name, **kw):
    p = os.path.join(OUT, name); page.screenshot(path=p, **kw); shots.append(name); print("  bild:", name)

with sync_playwright() as pw:
    ctx = pw.chromium.launch_persistent_context(tempfile.mkdtemp(), headless=True, channel="chromium", locale="sv-SE",
        args=[f"--disable-extensions-except={EXT}", f"--load-extension={EXT}"], viewport={"width": 1440, "height": 900})
    ctx.route("https://new-api.projektportalen.se/**", api)
    ctx.route("https://new-app.projektportalen.se/**", lambda r: r.fulfill(status=200, content_type="text/html", body=APP_HTML))
    sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker")
    ext = sw.url.split("/")[2]
    pp = ctx.new_page(); pp.goto("https://new-app.projektportalen.se/workspace"); pp.wait_for_timeout(400)

    print("Planering")
    dash = ctx.new_page(); dash.on("pageerror", lambda e: errs.append("planering: " + str(e)))
    dash.goto(f"chrome-extension://{ext}/dashboard.html"); dash.wait_for_timeout(500)
    dash.click("#btnReload"); dash.wait_for_selector("#main:not(.hidden)", timeout=20000); dash.wait_for_timeout(1200)
    shot(dash, "planering-oversikt.png")
    dash.click('.card[data-id="105"]'); dash.wait_for_timeout(900)
    shot(dash, "planering-detalj.png")
    dash.keyboard.press("Escape"); dash.wait_for_timeout(200)
    dash.click("#viewList"); dash.wait_for_timeout(400)
    shot(dash, "planering-lista.png")

    print("OrderPortal")
    op = ctx.new_page(); op.on("pageerror", lambda e: errs.append("orderportal: " + str(e)))
    op.goto(f"chrome-extension://{ext}/orderportal/index.html"); op.wait_for_timeout(2500)
    op.evaluate("document.querySelector('.nav-item[data-view=orders]').click()"); op.wait_for_timeout(900)
    shot(op, "orderportal-orderlista.png")
    op.dblclick("#orderTbody tr >> nth=0"); op.wait_for_timeout(1800)
    shot(op, "orderportal-orderdetalj-tid.png")
    op.click('[data-detail-tab="material"]'); op.wait_for_timeout(500)
    shot(op, "orderportal-orderdetalj-material.png")
    op.click("#btnDetailAddMaterial"); op.wait_for_timeout(400)
    inp = op.locator("tr.mat-edit-row input").first
    if inp.count():
        inp.fill("LED"); op.wait_for_timeout(900)
    shot(op, "orderportal-material-lagg-till.png")
    op.keyboard.press("Escape"); op.wait_for_timeout(200)
    op.click('[data-detail-tab="customerInvoice"]'); op.wait_for_timeout(400)
    shot(op, "orderportal-orderdetalj-fakturor.png")
    op.click('[data-detail-tab="checklists"]'); op.wait_for_timeout(400)
    shot(op, "orderportal-orderdetalj-egenkontroller.png")
    op.evaluate("document.querySelector('.nav-item[data-view=time]').click()"); op.wait_for_timeout(2000)
    shot(op, "orderportal-tidsregistrering.png")
    op.click("#btnAddTime"); op.wait_for_timeout(700)
    shot(op, "orderportal-lagg-till-tid.png")
    op.keyboard.press("Escape")

    print("MCP-sidan")
    mp = ctx.new_page(); mp.on("pageerror", lambda e: errs.append("mcp: " + str(e)))
    mp.goto(f"chrome-extension://{ext}/mcp.html"); mp.wait_for_timeout(600)
    mp.click("#newToken"); mp.wait_for_timeout(1800)
    # visa en uppenbart påhittad token på bilden (den riktiga, slumpade, visas aldrig)
    mp.evaluate("document.getElementById('tokenView').textContent = '0123456789abcdef'.repeat(3)")
    shot(mp, "mcp-sidan.png", full_page=True)
    ctx.close()

print(f"\n{len(shots)} bilder i docs/screenshots/")
if errs:
    print("JS-fel:", *errs, sep="\n  "); sys.exit(1)
