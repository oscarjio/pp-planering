# PP Planering

Chrome-tillägg för **Projektportalen** (`new-app.projektportalen.se`) med tre delar:

1. **Planering** – långtidsplanering av bemanning (nedan).
2. **OrderPortal** – samma gränssnitt som [OrderPortal](https://github.com/oscarjio/orderportal): orderlista, orderdetalj med tid, material och fakturor, veckokalender, tidrapportering och material. Använder din inloggning i Chrome, ingen egen inloggning.
3. **Claude (MCP)** – låter Claude Desktop/Code **läsa** Projektportalen (fakturor, material, tid, kommentarer …). Claude kan inte skriva något. MCP-filen för Claude Desktop hämtas direkt från tilläggets MCP-sida, se [mcp-server/README.md](mcp-server/README.md).

Klicka på tilläggsikonen och välj del med knapparna uppe till höger (eller länkarna längst ner i OrderPortals meny).

## Planering

Visar alla stora projekt (budget ≥ 40 h, justerbart) med timmar kvar, slutdatum och hur mycket som måste mannas upp för att hinna i tid. Målet är **jämn bemanning genom hela projektet**, så att man ser tidigt om ett projekt har 2 månader och 1 500 timmar kvar.

**Planeringen och MCP-bryggan läser bara data.** Det enda tillägget kan skriva är din egen tid och material på order i OrderPortal-vyn (se [Säkerhet](#säkerhet)).

*Skärmbilderna visar påhittad testdata.*

**Översikt** – alla projekt som kort med status, timmar mot plan och bemanningsbehov

![Översikt](docs/screenshots/oversikt.png)

**Detaljvy** – förbrukningskurva från start till slut, var man är idag, timmar per vecka

![Detaljvy](docs/screenshots/detalj.png)

**Listvy**

![Lista](docs/screenshots/lista.png)

## Installera

1. Hämta senaste `PP-Planering-x.y.z.zip` under [Releases](https://github.com/oscarjio/pp-planering/releases/latest) (MCP-filen för Claude Desktop finns inuti tillägget – knappen **Hämta MCP för Claude** på MCP-sidan; den finns också som `PP-MCP-x.y.z.mcpb` på releasen).
2. Packa upp zippen till en fast mapp, t.ex. `C:\dev\pp-planering-ext` (inte en OneDrive-mapp).
3. Öppna `chrome://extensions`, slå på **Utvecklarläge** uppe till höger.
4. Klicka **Läs in okomprimerat tillägg** och välj den uppackade mappen.
5. Fäst ikonen i verktygsfältet.

Uppdatera: packa upp nya zippen över samma mapp och klicka ↻ på tillägget i `chrome://extensions`.

## Använda

1. Logga in i Projektportalen i en flik (tillägget använder din inloggning).
2. Klicka på tilläggsikonen → översikten öppnas i en egen flik.
3. **Uppdatera** hämtar om data. **Exportera CSV** ger en fil för Excel.

Vad man ser beror på inloggad användares behörighet i Projektportalen. Logga in som chef/admin för att se alla projekt.

### Vyn

- **Nyckeltal** överst: antal aktiva projekt, hur många som är i fas / efter plan / kritiska (klicka för att filtrera), timmar kvar och bemanningsbehov kommande 3 månader mot kapacitet.
- **Sök, filtrera och sortera**: fritext på nummer, namn, projektledare och kund; statusfilter; sortering på behov, slutdatum, timmar kvar, budget m.m. Kort- eller listvy.
- **Projektkort**:
  - *Timmar*-stapeln visar förbrukade timmar mot budget. Den svarta markören ▼ visar var man *borde* vara idag med jämn bemanning. Stapel kortare än markören = efter plan, längre = före plan.
  - Den tunna stapeln under visar hur stor del av projekttiden som gått.
  - *Bemanning* `1,4 → 2,9 pers` = jämn plan → vad som behövs resten av projektet.
  - Raden längst ner sammanfattar läget i klartext.
- **Detaljvy** (klicka på ett kort): förbrukningskurva från start till slutdatum med jämn plan, faktiskt utfall, var man är idag, vad som behövs fram till slut och prognos med nuvarande takt. Under den: timmar per vecka mot planerad och behövd takt. Hovra för värden.
- **Bemanning framåt**: personer som behövs per månad över alla projekt mot kapacitet. Staplar över kapacitetslinjen betyder risk för att behöva hyra in.

Status: 🟢 i fas · 🟠 efter plan (bemanningen måste öka > 15 %) · 🔴 kritisk (måste öka > 50 % och minst en halv person, eller slutdatum passerat) · 🔵 före plan / tidigt överbemannat · ⚪ saknar datum.

Löpande **ramavtal** med stora timramar markeras i detaljvyn och räknas då inte in i behovet.

### Inställningar

Minsta budget, timmar per person och vecka, period för takt, kapacitet (antal personer; annars uppskattas den från Hantera tid) och gränserna för gul/röd.

### Nuvarande takt – varifrån?

1. **Historik:** vid varje uppdatering sparas utfört per projekt lokalt i webbläsaren. Efter en vecka räknas takten fram ur den. Det fungerar för alla roller.
2. **Tidrader per projekt**, om rollen har behörighet.
3. **Hantera tid** (veckoöversikt) som sista utväg.

## OrderPortal-vyn

Samma gränssnitt och arbetssätt som OrderPortal-appen, men mot nya Projektportalen och utan egen inloggning.

- **Order**: lista med filter, sortering och detaljvy med tidrader, material, kund- och leverantörsfakturor.
- **Tidsregistrering**: veckokalender, alla tidkoder (arbetstid, tillägg, frånvaro, ersättning). Lägg till, ändra antal/kommentar och ta bort.
- **Material**: lägg till via artikelsök/snabbval med pris från orderns prislista, och ta bort rader.
- Kan inte: skapa eller ändra order och kunder, ändra datum på befintlig tidrad (ta bort och lägg in ny), ändra befintliga materialrader (ta bort och lägg till), visa faktura-PDF inne i vyn.

Nya API:et har en del andra fältnamn än gamla OrderPortal. Alla anrop är verifierade mot `new-api`, se avsnitt 10 i [docs/projektportalen-api-v2.md](docs/projektportalen-api-v2.md).

## Säkerhet

All trafik går via `content.js` i Projektportalen-fliken, med din befintliga session och CSRF-token. Inget lösenord eller token lagras, och ingen data skickas någon annanstans än till Projektportalen (och till din lokala MCP-server om du slår på bryggan).

`extension/allowlist.js` styr allt, med exakta sökvägar och aldrig prefix:

- **Läskanalen** (planering, OrderPortal-vyn, MCP-bryggan): endast `GET` och några `POST` som bara läser listor.
- **Skrivkanalen**: endast `actual-times/multiple` (tid), `materials` (lägg till material) och `materials/remove-multiple` (ta bort material). Den tar bara emot anrop från tilläggets egen OrderPortal-sida. Bodyn kontrolleras: alltid ditt eget användar-id, rimliga antal och inga okända fält.
- **MCP-bryggan** kan bara använda läskanalen. MCP-servern har dessutom en egen spärr och filtrerar bort personnummer innan något når Claude.
- Ändra/ta bort utgår alltid från originalraden som hämtats (moment, tidkod och projekt följer med). Ordernummer måste matcha exakt en order, annars avbryts sparningen.

## Utveckling

```
extension/
  manifest.json      MV3
  allowlist.js       vad som får läsas/skrivas (delas med mcp-server)
  background.js      öppnar sidorna + MCP-bryggan (WebSocket till lokal server)
  content.js         API-proxy i Projektportalen-fliken (läs- och skrivkanal)
  dashboard.*        planeringen
  mcp.html/.js       Claude (MCP): hämta MCP-filen, skapa token, status
  pp-mcp.mcpb        byggs av scripts/build-mcpb.sh (inte incheckad)
  orderportal/       OrderPortal-vyn (renderer/styles från orderportal, pp-client portad, api-shim.js ersätter Electron)
  lib/calc.js        beräkningar (ren logik)
  lib/data.js        datainhämtning
  lib/charts.js      SVG-diagram
test/calc.test.js    node --test test/calc.test.js
test/e2e_extension.py    end-to-end, planeringen
test/e2e_orderportal.py  end-to-end, OrderPortal-vyn, skrivspärrar och MCP via bryggan
mcp-server/              MCP-servern (Node), se mcp-server/README.md
```

Release: publicera en release med tagg `vX.Y.Z` (eller pusha taggen). GitHub Actions kör testerna, sätter versionen och kör `scripts/build-mcpb.sh`, som bygger `PP-MCP-x.y.z.mcpb` (Claude Desktop-tillägg) och lägger en kopia i Chrome-tillägget. Releasen får tre filer: `PP-Planering-x.y.z.zip` (Chrome-tillägget, med MCP-filen inuti), `PP-MCP-x.y.z.mcpb` och `PP-MCP-server-x.y.z.zip` (för Claude Code/manuell körning). Lokalt: `scripts/build-mcpb.sh` för att få med MCP-filen när tillägget laddas från källkod.

API-kartläggningen finns i `docs/projektportalen-api-v2.md`. Projektportalens API är inofficiellt och kan ändras utan förvarning.
