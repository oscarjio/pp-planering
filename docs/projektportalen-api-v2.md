# Projektportalen – nya API:et (v2, new-app) – kartläggning för planeringsverktyget

> Kartlagt 2026-11-25 via live-trafik i `new-app.projektportalen.se`, inloggad med en användare med roll PROJECTMANAGER.
> Ersätter i praktiken `orderportal/docs/api-spec.md` (som gäller gamla `api-app3`). Inofficiellt – kan ändras utan förvarning.

## Det som har ändrats sedan OrderPortal

| | Gammalt (OrderPortal) | Nytt |
|---|---|---|
| Webbapp | `app3.projektportalen.se` | `new-app.projektportalen.se` (app3 redirectar hit) |
| API-bas | `https://api-app3.projektportalen.se/api` | `https://new-api.projektportalen.se/api` |
| Inloggning | HTTP Digest (RFC 7616), egen HA1 | Microsoft Entra External ID / MSAL (`extern.projektportalen.se`) |
| Auth per anrop | `Authorization: Digest …` | **Sessionscookie** (`withCredentials: true`) + `X-CSRF-Token` på skrivande/POST-anrop |
| Realtime | ASP.NET SignalR (`/signalr/signalr/*`) | ASP.NET Core SignalR (`/signalr/negotiate?negotiateVersion=1`) |

**Konsekvens:** `pp-client.js` + `digest-auth.js` i OrderPortal fungerar inte mot nya API:et. Många *paths* är dock oförändrade (se nedan) – det är auth och host som byts.

### Auth-detaljer (nytt)

- Alla anrop görs med `credentials: 'include'`; servern läser en HttpOnly-sessionscookie på `new-api.projektportalen.se`. Ingen `Authorization`-header.
- Headers webbappen skickar: `Accept`, `languageId`, `X-Correlation-ID` (valfri), och på POST/PUT även `X-CSRF-Token` + `Content-Type: application/json`.
- **CSRF-token** ligger i `sessionStorage['pp_session_rotation']` (JSON):
  `{ csrfToken, expiresAt, loginUser: { userId, clientId, clientNumber, roleCode, features }, remembered }`.
  Token roteras (expiresAt ≈ 15 min fram) – läs om den inför varje POST, cacha inte.
- GET fungerar utan CSRF-token.

**För Chrome-tillägget:** enklast är ett content script / injicerad panel på `new-app.projektportalen.se` som läser CSRF-token ur sessionStorage och anropar `new-api` med `credentials: 'include'`. Då återanvänds användarens inloggning helt – ingen egen login behövs. Host-permissions: `https://new-app.projektportalen.se/*`, `https://new-api.projektportalen.se/*`.

### Behörighet / scope – viktigt

Vad API:et returnerar beror på **inloggad användares roll**. Med roll PROJECTMANAGER (exempel från kartläggningen):
- `POST /projects/list` → 86 rader (oavsett TabIndex – TabIndex verkar ignoreras här)
- `GET /projects/risk-scores` → 337 projekt
- `GET /workspace/summary?scope=all` → `ScopeCounts: { Mine: 25, Company: 490 }`

Planeringsverktyget måste alltså köras inloggat som chefen (eller en admin) för att se alla projekt. Testa med hans konto innan siffror tolkas.

## Endpoints för planeringsverktyget

### 1. Projektlista med datum – `POST /projects/list`

Body (ag-grid server-side):
```json
{ "StartRow": 0, "EndRow": 500, "SortModel": [], "FilterModel": {}, "RowGroupCols": [],
  "ValueCols": [], "TabIndex": 4, "Keyword": "", "GroupKeys": [] }
```
Svar: `{ Rows: [...], Success, LastRow, TotalCount }`. 68 fält per rad, de viktiga:

| Fält | Användning |
|---|---|
| `ProjectId`, `ProjectNumber`, `ProjectName` | Identitet |
| `ProjectType` | 1 = projekt?, 2 = serviceorder? (verifiera) |
| `PriceType` | Löpande vs fastpris – viktigt för att tolka budget |
| `StatusName` / `StatusId` / `ProjectStatusCode` | Sett: `Pågående/ACTIVE`, `Tilldelad/ASSIGNED`, `Öppna/OPEN`, `Avslutad/COMPLETED` |
| `StartDate`, `EndDate` (+ `…String`) | **Slutdatum** för planering |
| `ProjectManager`, `ProjectManager2`, `CustomerName` | Presentation |
| `TimeRecordsTotal`, `MaterialsTotal`, `Price` | Ekonomi (kr) |
| `HasLogedStaff`, `DeviationCount` | Bemanning/avvikelser |

(Gamla `POST /project/general-list` finns kvar men returnerar 0 rader i nya vyn.)

### 2. Budget vs utfall för ALLA projekt i ett anrop – `GET /projects/risk-scores`

Array, ett objekt per projekt:
`ProjectId, ClientId, ProjectName, ProjectNumber, RiskScore, RiskLevel, AtaCount, DeviationCount, EarlyDeviationCount, HasAtaAndDeviationCombo, EarlyBurnPercent, BudgetRevisionCount, TotalBudgetHours, TotalActualHours, BudgetUsagePercent`

→ **Kärnkällan.** Joina på `ProjectId` med `/projects/list` → kvarvarande timmar + slutdatum utan N+1-anrop. `EarlyBurnPercent` passar för att hitta tidig överbemanning.

### 3. Detalj per projekt (vid behov)

| Metod | Path | Innehåll |
|---|---|---|
| GET | `/projects/{id}` | `TotalBudgetHours`, `TotalWorkedHours`, `IntoDays`, `UntilDays` (dagar till slutdatum), Start/EndDate, task-/ÄTA-/avvikelse-timmar |
| GET | `/projects-header/{id}` | Samma + `Users`, `ProjectTaskUsers`, `ProjectTasks`, `NeedSchedule` |
| GET | `/projects/{id}/budget-worked-hours` | `{ ProjectId, TotalWorkedHours, TotalBudgetHours }` |
| GET | `/projects/{id}/project-economy` | Normal-/ÄTA-/avvikelseekonomi, PL-userIds |
| GET | `/projects/{id}/total-reported-user-times` | `TotalBudgetHours, TotalQuantity, TotalInvoiceTime, TotalCost, TotalSales` |
| GET | `/projects/project-overview/tasks-users/{id}` | Moment med `BudgetHours` + tilldelade användare |
| POST | `/projects/reported-user-times` | Tidrader per projekt (ag-grid-body med `ProjectId`) – för burn rate per projekt |

### 4. Förbrukningstakt (burn rate) – `GET /time-manage?StartDate=YYYY-MM-DD&EndDate=YYYY-MM-DD&ShowSevenDays=true`

Svar kan vara dubbelkodad JSON-sträng → `JSON.parse` två gånger.
`{ WeekTotalList, AllProjectsWeekTotalList, AllUsersReportTime[], WeekTotalTime, AllProjectsWeekTotalTime }`
- `AllUsersReportTime[]`: en per anställd – `UserId, UserName, EmployeeGroupId, WeekTotal, UserActualTimeList[], UserAbsenceTimeList[], EmployeeScheduleList[] …`
- `UserActualTimeList[]`: `ProjectId, ProjectName, Quantity, Timestamp, ReportDate, TimeTypeId, Approved, …`

→ Summera `Quantity` per `ProjectId` per vecka de senaste 4–8 veckorna = nuvarande takt. Ger också antal aktiva personer och frånvaro.

### 5. Resursplanering / kapacitet (`/employeeSchedule` i UI)

| Metod | Path | Innehåll |
|---|---|---|
| GET | `/projects/schedule-demand?start=YYYY-MM-DD&end=YYYY-MM-DD` | Per projekt: `Buckets[]` per dag med `DemandHours`, `AllocatedHours` |
| GET | `/employees/schedules?startDate=…&endDate=…` | Personalgrupper → `ScheduleEmployees[]` (`EmployeeId, UserId, EmployeeName, ScheduleProjects[]`) |
| GET | `/projects/un-schedule?startDate=…&endDate=…` | Ej planerade projekt: `BudgetHours, ScheduledMinutes, StartDate, EndDate …` |
| GET | `/users/profile/getSchedule` | Användarens standardschema (`ScheduleStartTime`, `ScheduleEndTime`) |

Personalgrupper som finns: Kollektivanställda, Samverkan, Tjänsteman Admin/Ekonomi, Tjänsteman operativ (m.fl., 10 st). UI visar per person "Bokade / Tillgängliga / Beläggning" (t.ex. 0 h / 40 h / 0 %).

### 6. Övrigt nytt (arbetsytan)

`GET /workspace/summary?scope=mine|all`, `GET /workspace/pipeline?scope=…`, `GET /workspace/my-projects`, `GET /projects/action-statuses?page=&pageSize=&scope=&includePeople=true` (åtgärder som "Uppdatera slutdatumet", försenade projekt), `POST /projects/financials`, `GET /clients/project-priorities/active`, `GET /forecast/counter`.

## Planeringslogik (v1)

**Urval:** bara stora projekt med budget – `TotalBudgetHours ≥ 40` (justerbar tröskel). Projekt med 0/låg budget visas inte.

**Mål:** jämn bemanning genom hela projektet – undvika lägen som "2 månader kvar och 1 500 h kvar" som kräver massiv uppmanning på slutet.

Kärnmått per projekt:
- `planeradTakt = TotalBudgetHours / projektets totala längd i veckor (Start→Slut)` = den jämna bemanningen projektet "borde" ha
- `förväntatUtfört = TotalBudgetHours × (förfluten tid / total tid)` (linjär plan)
- `avvikelse = TotalActualHours − förväntatUtfört` → negativ = efter plan
- `behövdTakt = kvar / veckorKvar`
- `uppmanningsfaktor = behövdTakt / planeradTakt` (1,0 = i fas; 1,5 = måste öka 50 %)
- Personer = takt / 40 h/vecka

Statusfärg: 🟢 faktor ≤ 1,15 · 🟠 1,15–1,5 · 🔴 > 1,5 eller kvar > 0 efter slutdatum · 🔵 utfört ≫ förväntat tidigt (överbemannat/budgetrisk).

Vy: lista sorterad på faktor + per projekt en enkel kurva (plan-linje vs faktiskt ackumulerat, med "behövd linje" till slutdatum). Summa behövda personer per månad framåt över alla stora projekt → långtidsbehov/inhyrning.

### Ursprungligt förslag (detaljer)

Per aktivt projekt:
- `kvar = TotalBudgetHours − TotalActualHours` (risk-scores)
- `arbetsdagarKvar ≈ (EndDate − idag) × 5/7`
- `takt = rapporterade h/vecka senaste 4 v` (time-manage)
- `behövdTakt = kvar / veckorKvar` → **behövda personer = behövdTakt / 40**
- `prognos slutdatum = idag + kvar / takt`
- Flaggor: 🔴 behövd takt > 1,5 × nuvarande takt (måste manna upp) · 🟠 prognos efter slutdatum · 🔵 `EarlyBurnPercent` högt / takt ≫ behövd (tidigt överbemannat) · ⚪ saknar budget eller slutdatum

Aggregerat per vecka/månad framåt: summa behövda personer mot tillgänglig kapacitet (antal anställda i relevanta grupper × 40 h − frånvaro − planerat). Gap > 0 = behov av inhyrning.

**Fallgrop (sett i testkörning):** löpande ramavtal/serviceorder med stora "budgetar" (t.ex. 3 000 h ramar på årsbasis) ger orimliga behov (14 personer). Dessa måste filtreras/viktas via `PriceType`/`ProjectType` eller markeras manuellt som "ram".

## Öppna frågor

1. Hur filtreras `/projects/list` på status/typ (FilterModel-schema)? TabIndex ignoreras.
2. Vad returnerar listan med chefens/admin-roll (alla 490)?
3. Mappning `ProjectType` / `PriceType` → text.
4. Hur `/projects/financials` (POST) ser ut – kan ersätta flera detaljanrop.
5. `schedule-demand`: var kommer `DemandHours` ifrån (budget utspridd eller manuellt)?

> Avsnitt 7–9 (MCP-endpoints för fakturor, material, kommentarer, sök och tidrapportering) finns sammanfattade i `extension/allowlist.js` och `mcp-server/README.md`.

## 10. OrderPortal-vyn – verifierat mot nya API:et (2026-12-09)

Alla anrop som OrderPortal-klienten gör kördes mot `new-api` med riktiga id:n. Resultat:

| Anrop | Status | Kommentar |
|---|---|---|
| POST `service-order/list` | ✅ 200 | `{Rows}`. **`StatusName` finns inte längre** → `ProjectStatusCode` (OPEN/ASSIGNED/ACTIVE/COMPLETED). `StartDateString` finns nu. |
| GET `projects/{id}`, `projects-header/{id}`, `service-orders/{id}/amounts` | ✅ 200 | |
| POST `projects/reported-user-times`, `projects/reported-user-materials` | ✅ 200 | `{Rows}` |
| GET `{id}/tasks-deviations/report-time`, `…/materials` | ✅ 200 | Har `ProjectTaskId`, `TaskType`, `Name` |
| GET `customers-paging` | ❌ 405 | **Nu POST** med samma fält i body → `{TotalCount, ActiveCount, InActiveCount, CustomerViews}` |
| GET `time-manage` | ✅ 200 | Dubbelkodad JSON. Tidrader har bara `TimeTypeId` (0 = vanlig arbetstid), inget `TimeTypeName`. Frånvarorader nycklas på `ActualTimeId`. `UserWeekTimeTotalList` = 7 dagssummor. |
| GET `time-types/client` | ✅ 200 | `TimeTypeId, Name, AbsenceTypeId, IsClaimsType, IsShowInMobileApp, Percentage …` |
| POST `project/project-invoices`, `project/project-supplier-invoices` | ✅ 200 | |
| GET `search/articles/search`, `article-groups/articles`, `articles/{id}/salesprice/{priceListId}/0` | ✅ 200 | `UnitId, Price, PurchasePrice, Discount` oförändrade |

### Skrivformat (läst ur nya appens egen kod)

`POST actual-times/multiple` – samma endpoint för all tid:
```
{ ActualTimeRequests:[{ ActualTimeId(0=ny), ProjectId, ProjectTaskId, TimeTypeId, Billable, DeviationId, Quantity, InvoiceQuantity, Comment, InvoiceAble }],
  AbsenceTimeRequests:[{ AbsenceId (= radens ActualTimeId, 0=ny), AbsenceTypeId, Quantity, Comment }],
  ClaimsTimeRequests:[{ ProjectId, ClaimsTimeId(0=ny), TimeTypeId, Quantity, InvoiceQuantity, InvoiceAble, Comment }],
  DeletedActualTimeIds:[ActualTimeId], DeletedAbsenceTimeIds:[ActualTimeId], DeletedClaimsTimeIds:[ClaimsTimeId],
  UserId, Timestamp:"YYYY-MM-DD" }
```
`AbsenceTypeId` kommer från tidkodens `AbsenceTypeId` i `time-types/client`.

Material (dialogen på en order):
- Lägg till: `POST materials` `{ ProjectId, ProjectTaskId, TaskType, UserId, DeleteActualMaterialIds:[], ActualAndExpectedMaterialRequests:[{ Name, Total, MaterialUnitId, ArticleId, InvoiceAble, ArticleNumber, Comment, Discount, CreateDate, ReportQty, ReportInvoiceQty, BudgetQty, Price, CostPrice, GrossPrice, PurchasePrice, WholeSaleId }] }`
- Ändra: `PUT materials/multiple` (samma body, med `ActualMaterialId` per rad) – används inte av tillägget
- Ta bort: `POST materials/remove-multiple` `{ DeleteActualMaterialIds:[…] }` (alt. `DELETE materials/{id}`)

### Buggar i gamla OrderPortal som rättats i tillägget
- Rad-id skickades som `Number('a_123')` = `NaN` vid ändra/ta bort → nu tolkas id:t och originalraden slås upp.
- Ändra tid skickade bara antal/kommentar → moment och tidkod nollställdes. Nu byggs raden från originalet.
- Okänt ordernummer skickades vidare som projekt-id → nu krävs exakt träff.

## 11. KMA, dokument, arbetsplats, PDF och moment – kartlagt 2026-12-10 (bara läsning)

Källa: appens JS-paket (tjänsteklasserna) + GET-anrop mot egna serviceordrar och projekt. Alla nedan gav **200** och är bara läsande. Skrivande anrop i samma namnrymd listas sist och får **aldrig** in i läs-allowlisten.

### Egenkontroller (`kma/checklist`)
| Metod | Sökväg | Svar |
|---|---|---|
| GET | `/projects/{id}/checklist/summery` | `{TotalCount, DoneCount, NotDoneCount, NotRelevantCount, ControlledCount}` (stavfelet "summery" finns i API:et) |
| GET | `/projects/{id}/checklists/first-level` | `{ProjectId, ProjectNumber, ProjectTypeId, SupplierId, Checklists[]}` |
| GET | `/projects/checklists/{id}` | Hela trädet (array), lång timeout i appen |
| GET | `/projects/checklists/{checklistId}/first-level-children` | Barn till en nod |
| GET | `/checklists/{checklistId}` | Egenkontroll med loggar (svar/signering) |
| GET | `/projects/checklist-logs/{logId}/details` | Detalj för en logg |
| GET | `/checklists/{checklistId}/drawings` | Ritningar kopplade till egenkontrollen |

### Protokoll (`kma/survey`, nya `kma/protocols` bakom funktionsflagga)
| Metod | Sökväg | Svar |
|---|---|---|
| GET | `/{id}/survey-templates` | `[{Id, ClientSurveyTemplateId, Name, Number, HasDone, Precondition, IsGasProtocol, LastUpdate, LastUpdateTime, PrintDateString, CreateUser, UserId, Equipments[]}]` |
| GET | `/projects/{id}/protocols/occurrences`, `/protocols/{pid}/history`, `/protocol-rounds/{rid}`, `/protocol-rounds/{rid}/history`, `/protocol-rounds/{rid}/answer-history`, `/protocol-rounds/{rid}/original-pdf` | Nya protokollmodulen. Inte provad live (flaggan verkar avstängd för kontot). |

### Dagbok (`kma/diary`)
| Metod | Sökväg | Svar |
|---|---|---|
| GET | `/projects/diary-date/{id}` | Datum med poster (array) |
| GET | `/projects/diary?ProjectId={id}&Date=YYYY-MM-DD` | Poster för en dag |
| GET | `/projects/diary-dates/{id}` | Datum för attest |

### Dokument
| Metod | Sökväg | Svar |
|---|---|---|
| GET | `/projectdocuments-groupby-category/{id}` | 9 kategorier: `{BinaryObjectCategoryId, BinaryObjectCategoryCode, BinaryObjectCategoryValue, HasValue, DeletAble, ProjectDocuments[], ProjectImages[]}` |
| GET | `/projectdocuments/category-groupby-date/{id}/{categoryId}` | En kategori per datum |

Filhanteraren (`serviceOrderDocuments/file-manager`) går mot en **separat värd** (`new-api-file…`) med egen filtoken och POST `files/file-operations/{klientnr}` (Syncfusion, action i body). Den tas **inte** med i tillägget: annan värd, annan token, och samma POST används för skrivning.

### Arbetsplats (`property`)
| Metod | Sökväg | Svar |
|---|---|---|
| GET | `/service-orders/property/{id}` | `{PropertyId, PropertyDesignation, Address1, Address2, ZipCode, City, ApartmentNumber, Customer, CustomerId, ContactPersonName, ContactPersonPhone, OperatorName, Notes, Latitude, Longitude, PropertyImages[], EntranceCode, KeyLocation, KeyNumber …}` |

⚠️ **`EntranceCode`, `KeyLocation` och `KeyNumber` är portkod och nyckeluppgifter** – ska filtreras bort i MCP (och visas bara i OrderPortal-vyn för inloggad användare, om alls).

### Moment, ÄTA, avvikelser och kommentarer
| Metod | Sökväg | Svar |
|---|---|---|
| GET | `/projects/project-overview/tasks-users/{id}` | `ProjectTasks[]` med `ProjectTaskId, Name, BudgetHours, IsExwork, CostTotal, PriceTotal, TG, ReportTimeAble …` |
| GET | `/{id}/tasks-deviations/materials` | Moment och avvikelser med `TaskType`, `Status`, `Materials[]` |
| GET | `/project-tasks/exworks/project/{id}` | ÄTA på projektet |
| GET | `/deviations/{id}/comments/pagination/{size}/{page}` | Kommentarer på avvikelse |
| GET | `/service-orders/{id}/comments/pagination/{size}/{page}` | **Fungerar även för typ 1-projekt** (svarar på öppen fråga 6) |

### Faktura-PDF
| Metod | Sökväg | Svar |
|---|---|---|
| GET | `/customer-invoices/{id}/pdf` | 200, **JSON-sträng med base64-PDF** (börjar `JVBERi0`). Valfria parametrar `asIssued=true`, `applySupplierInvoicePdfSelection`, `includedSupplierInvoicePdfIds`. Bara läsning. |
| POST | `/supplierinvoices/pdf` | Sammanslagen lev.faktura-PDF – POST, inte provad. Lev.fakturor med `SupplierInvoiceUrl` öppnas direkt (redan i tillägget). |

### Leverantörsfakturor globalt
`POST /project/project-supplier-invoices` (paging, `getProjectSupplierInvoicesPaging`) är finansvyns globala lista. Inte provad live (POST som inte tidigare är känd som läsande). `POST /customer-invoices/material-supplier-invoices` kopplar material ↔ lev.faktura.

### Skrivande i samma namnrymder – aldrig i läslistan
`POST/PUT /checklists/logs`, `DELETE /projects/{id}/checklists/{cid}/logs/{lid}`, `POST/PUT /projects/diaries`, `DELETE /projects/{id}/diaries/{did}/images/{iid}`, `POST/PUT/DELETE /projectdocuments…`, `POST /file/*`, `POST/PUT /customers/properties`, alla `protocols/*` med POST/PUT/DELETE, `PUT /projects/supplier-invoices/*`.

## 12. Skapa/ändra serviceorder och kund – format ur appens kod (2026-12-11, D3/D4)

Bara framtaget ur nya appens JS-paket. **Inget av detta är provat mot riktiga Projektportalen och inget av det finns i tilläggets skrivkanal.**

### Serviceorder (D3)
| Metod | Sökväg | Används till |
|---|---|---|
| GET | `/projects/checkNumber/{nummer}` | Kontroll att ordernumret är ledigt (anropas före skapa) |
| POST | `/service-orders/` | Skapa serviceorder. Svar: nya `ProjectId` |
| PUT | `/service-orders/` | Finns i tjänsteklassen men används inte av sidorna i paketet |
| PUT | `/service-orders/settings` | Ändra serviceorder (sidan *Inställningar* på ordern) |
| POST | `/service-orders/{id}/convert` | Gör om serviceorder till projekt |
| DELETE | `/projects/{id}` | Ta bort serviceorder |

Body för `POST /service-orders/` (samma modell som `POST /projects` med `ProjectTypeId` = serviceorder):
`ProjectName`, `ServiceOrderName`, `ProjectNumber`, `ProjectTypeId`, `CustomerId`, `Property: { PropertyId, BinaryObjects: [] }`, `ManagerUserId`, `ManagerUserId2`, `OwnerUserId` (inloggad), `TeamLeaderId`, `StartDate`, `EndDate`, `StartTime`, `EndTime`, `Description`, `Notes`, `CustomerOrderNumber`, `ContractReference`, `CustomerContactIds[]`, `YourReferenceId`, `YourReference`, `PriceListId`, `PriceType`, `OfferPrice`, `EstimatedPrice`, `WorkCost`, `ProjectTasks[]`, `EstimatedMaterialRequests[]`, `SubContractorRequests[]`, `ProjectOtherCostRequests[]`, `ClientProjectRoles[]`, `InvitedSuppliers[]`, `SupplierIds[]`, `ProjectTemplateIds[]`, `ProjectCloneTemplateId`, `ProjectPolicyDocuments`, `PaymentPlanPercentageId`, `ProjectPaymentPlans`, `ProjectSurves`, `GroupNumberId`, `CostCenterId`, `ProjectKindId`, `ProjectSegmentId`, `ProjectCategoryId`, `ConstructionId`, `ReferenceCode`, `ClientProjectPriorityId`, flaggor (`NeedSchedule`, `NeedRisk`, `IsRequiredComment`, `IsRequireForecast`, `ShowEstimatedMaterial`, `IsInternal`, `EnableMultipleLevels`, `IsShowInProposal/Project/ServiceOrder`), `CultureId`, `Frequency`.

**Obligatoriskt i formuläret:** kund, arbetsplats (`CustomerPropertyId`), ordernummer, ordernamn, startdatum, slutdatum, prislista (`PriceListId > 0`), projektledare. Beroende på klientinställningar även kundens ordernummer, gruppnummer, kostnadsställe, projektslag, segment och kategori.

**Efter skapandet gör appen fler anrop från webbläsaren:** beskrivningsmallen (`replaceAndUpdateDescription`), dokument från policymallar och export till Fortnox/Visma/Hogia. Ett tillägg som bara anropar `POST /service-orders/` skulle alltså skapa en order som inte når ekonomisystemet.

### Kund (D4)
| Metod | Sökväg | Används till |
|---|---|---|
| POST | `/customers` | Skapa kund. Svar: nya `CustomerId` |
| PUT | `/customers` | Ändra kund |
| POST | `/customers/{customerId}/properties` | Lägg till arbetsplats på kund |
| POST | `/roaring`, `/roaring/individual` | Uppslag av org.nr/personnr (extern tjänst) |

Modell (standardvärden i appen): `CustomerId: 0, ClientId, Name, Address1, Address2, ZipCode, City, CountryId, OrganizationalNumber, PhoneNumber, Phone2, Fax, Homepage, Email, EmailInvoice, Notes, PropertyDesignation, ResidenceAssociationOrganisationNumber, GLN, OurReference, YourReference, VatNumber, CostCenter, Active: true, IsReversedVat: false, IsCompany, CustomerNumber, IsSyncWithEdi: false, BankName, PaymentTermId, PriceListId, InvoiceDefaultDeliveryType: "PRINT", DefaultDeliveryTypeId: 1, DefaultCustomerInvoiceReportTemplateId, DefaultCustomerInvoiceReportEmailTemplateId, CustomerInvoiceTemplateId, Latitude, Longitude, AutoCreateCustomerContact`.

**Obligatoriskt:** namn, fakturaadress (`Address1`), ort, land. Appen geokodar adressen och skickar sedan kunden till Fortnox, Visma och Hogia från webbläsaren.

### Beslut för tillägget
Skapa/ändra serviceorder och kund läggs **inte** in i skrivkanalen, inte ens bakom "Experimentella skrivfunktioner": kraven skiljer sig per klient, och appens efterföljande anrop (ERP-export, mallar) skulle saknas. Knapparna visar "Görs i Projektportalen".
