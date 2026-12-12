# PP Planering

Chrome-tillägg för **Projektportalen** (`new-app.projektportalen.se`) med tre delar: **Planering** av bemanning, en **OrderPortal-vy** för order, tid och material, och **Claude (MCP)** som låter Claude läsa Projektportalen.

## Ladda ner

[![Ladda ner senaste versionen](https://img.shields.io/github/v/release/oscarjio/pp-planering?label=Ladda%20ner&style=for-the-badge&color=2563eb)](https://github.com/oscarjio/pp-planering/releases/latest)

| Fil | Vad | Behövs för |
|---|---|---|
| `PP-Planering-x.y.z.zip` | Chrome-tillägget. MCP-filen för Claude Desktop ligger inuti. | Alla |
| `PP-MCP-x.y.z.mcpb` | MCP för Claude Desktop (samma fil som knappen i tillägget ger) | Bara om du vill hämta den separat |
| `PP-MCP-server-x.y.z.zip` | MCP-servern som vanlig Node-mapp | Claude Code eller manuell installation |

<table>
<tr>
<td width="33%"><a href="docs/screenshots/planering-oversikt.png"><img src="docs/screenshots/planering-oversikt.png" alt="Planering"></a><br><b>Planering</b> – bemanning per projekt</td>
<td width="33%"><a href="docs/screenshots/orderportal-orderdetalj-tid.png"><img src="docs/screenshots/orderportal-orderdetalj-tid.png" alt="OrderPortal"></a><br><b>OrderPortal</b> – order, tid och material</td>
<td width="33%"><a href="docs/screenshots/mcp-sidan.png"><img src="docs/screenshots/mcp-sidan.png" alt="Claude (MCP)"></a><br><b>Claude (MCP)</b> – låt Claude läsa</td>
</tr>
</table>

### Installera i fyra steg

**1. Chrome-tillägget.** Packa upp `PP-Planering-x.y.z.zip` till en fast mapp (t.ex. `C:\dev\pp-planering-ext`, inte OneDrive). Öppna `chrome://extensions`, slå på **Utvecklarläge**, klicka **Läs in okomprimerat tillägg** och välj mappen. Fäst ikonen. Logga in i Projektportalen i en flik och klicka på ikonen.

**2. Hämta MCP för Claude.** Klicka **Claude (MCP)** uppe till höger i tillägget och sedan **Hämta MCP för Claude**. Du får `PP-MCP.mcpb`.

**3. Skapa token.** Klicka **Skapa token** och sedan **Kopiera** på samma sida.

**4. Installera i Claude Desktop.** Dubbelklicka `PP-MCP.mcpb`, klicka **Installera** och klistra in token. Med Projektportalen inloggad i Chrome visar MCP-sidan **✓ Claude är ansluten**.

<img src="docs/screenshots/mcp-sidan.png" alt="MCP-sidan med steg 1–3" width="640">

Steg 2–4 behövs bara om du vill använda Claude. Uppdatera tillägget: packa upp nya zippen över samma mapp och klicka ↻ i `chrome://extensions`.

## Nytt i 0.5.3

- Fakturaläsaren fungerar i Claude Desktop: leverantörsfakturor läses, och kundfakturor läses från den sparade PDF:en på ordern (det kunden fick), även utan behörighet på själva fakturan.

## Nytt i 0.5.2

- **Claude kan läsa hela fakturan:** `las_faktura` hämtar kund- eller leverantörsfakturans PDF och läser texten. Inskannade sidor skickas som bilder så att Claude kan läsa dem. Claude ser alltså samma faktura som kunden, och kan stämma av leverantörsfakturor. Bara MCP-filen behöver uppdateras.

## Nytt i 0.5.1

- **"Denna månad" under Mina order:** ordrar där du har skrivit tid den här månaden eller som skapats den här månaden, med beloppet kvar att fakturera.
- **Leverantörsfakturor öppnas som PDF** i OrderPortal-vyn. De hämtas nu via Projektportalens Fortnox-integration, så felet "access-token eller client-secret saknas" försvinner.
- Månadsgenomgången föreslår **slutfaktura** när slutdatumet har passerat och det finns ofakturerat, plus småfixar i texten.

## Nytt i 0.5.0

- **Månadsgenomgång för Claude:** fråga *"Vilka ordrar har jag liggandes denna månad som jag behöver gå igenom?"*. Claude (`manadsgenomgang`) listar ordrarna du skrivit tid på, med ofakturerad tid och material, senaste faktura, ej godkända tidrader och förslag: delfaktura, slutfaktura eller inget att fakturera. Beloppen stämmer med Projektportalens *Att fakturera*.
- **Granskning av alla Claude-verktyg mot riktiga ordrar:** `order_allt` skickar inte längre hela företagets personal- och leverantörslista, `lista_projekt` visar inte längre felaktiga nollbelopp (och har `mina`), sök ger rena id:n och fakturor som inte syns i fakturalistan går att slå upp via ordern.
- **Frånvaro i kalendern:** komp, semester och sjuk räknas in i dagens timmar, så 7 h arbete + 1 h komp ger en full dag.
- Fortfarande **bara läsning** för Claude. Uppdatera både tillägget och MCP-filen (Claude Desktop) till 0.5.0.

## Nytt i 0.4.0

- **Claude Desktop med ett dubbelklick:** MCP-filen följer med tillägget (steg 2–4 ovan). Node behövs inte.
- **OrderPortal-vyn städad:** tidsdialogen visar inloggad användare, tidslistan visar ordernummer, orderdetaljen visar rätt belopp och knappar, och funktioner som saknas i tillägget säger *Görs i Projektportalen*.
- **Mer att läsa:** orderdetaljen har flikar för egenkontroller, dokument och dagbok, och kundfakturor öppnas som PDF. Claude har nya verktyg för samma sak plus `order_allt` (allt om en order). Portkoder och nyckeluppgifter når aldrig Claude.
- **Experimentellt (AV som standard):** byta datum på tidrad och ändra befintlig materialrad. Se [OrderPortal-vyn](#orderportal-vyn).

### Testa

1. Installera enligt stegen ovan (testbygget från pull requesten).
2. **Planering:** Uppdatera, öppna ett kort, prova lista/sök/Exportera.
3. **OrderPortal:** öppna en egen testorder. Lägg till 0,5 h tid, ändra antalet, ta bort raden. Lägg till och ta bort en materialrad. Kontrollera varje steg i Projektportalen. Titta på flikarna Egenkontroller, Dokument och Dagbok på en order som har sådant, och klicka på en kundfaktura (PDF).
4. **Experimentellt** (valfritt): slå på under *Experimentellt* i menyn, flytta en provrad till ett annat datum och ändra antal på en egen materialrad. Kontrollera i Projektportalen och stäng av igen.
5. **Claude:** fråga t.ex. "Vilka ordrar är klara att fakturera?" eller "Visa allt om order <nummer>" (kontrollera att portkod inte syns). Be Claude ändra något – den ska svara att den bara kan läsa.

Fel syns som röda rutor i vyn, i sidans konsol (högerklick → Granska → Console) och under PP Planering i `chrome://extensions`.

## Delarna

1. **Planering** – långtidsplanering av bemanning (nedan).
2. **OrderPortal** – samma gränssnitt som [OrderPortal](https://github.com/oscarjio/orderportal): orderlista, orderdetalj med tid, material och fakturor, veckokalender, tidrapportering och material. Använder din inloggning i Chrome, ingen egen inloggning.
3. **Claude (MCP)** – låter Claude Desktop/Code **läsa** Projektportalen (fakturor, material, tid, kommentarer …). Claude kan inte skriva något. Se [mcp-server/README.md](mcp-server/README.md).

Klicka på tilläggsikonen och välj del med knapparna uppe till höger (eller länkarna längst ner i OrderPortals meny).

## Planering

Visar alla stora projekt (budget ≥ 40 h, justerbart) med timmar kvar, slutdatum och hur mycket som måste mannas upp för att hinna i tid. Målet är **jämn bemanning genom hela projektet**, så att man ser tidigt om ett projekt har 2 månader och 1 500 timmar kvar.

**Planeringen och MCP-bryggan läser bara data.** Det enda tillägget kan skriva är din egen tid och material på order i OrderPortal-vyn (se [Säkerhet](#säkerhet)).

*Skärmbilderna visar påhittad testdata.*

**Översikt** – alla projekt som kort med status, timmar mot plan och bemanningsbehov

![Översikt](docs/screenshots/planering-oversikt.png)

**Detaljvy** – förbrukningskurva från start till slut, var man är idag, timmar per vecka

![Detaljvy](docs/screenshots/planering-detalj.png)

**Listvy**

![Lista](docs/screenshots/planering-lista.png)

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

- **Order**: lista med filter, sortering och detaljvy med tidrader, material, kund- och leverantörsfakturor (kundfaktura öppnas som PDF), egenkontroller, dokument och dagbok (de tre sista bara läsning).
- **Tidsregistrering**: veckokalender, alla tidkoder (arbetstid, tillägg, frånvaro, ersättning). Lägg till, ändra antal/kommentar och ta bort.
- **Material**: lägg till via artikelsök/snabbval med pris från orderns prislista, och ta bort rader.
- Kan inte: skapa eller ändra order och kunder, fylla i egenkontroller, skriva i dagboken eller öppna dokument (görs i Projektportalen).
- **Experimentellt (AV som standard):** under **Experimentellt** längst ner i menyn kan du slå på *byta datum på en tidrad* (arbetstid) och *ändra antal och pris på en befintlig materialrad* (dubbelklicka raden på materialfliken). Formaten är tagna ur Projektportalens egen kod men bara testade mot ett simulerat API, så kontrollera resultatet i Projektportalen. När inställningen är av gör du som tidigare: ta bort raden och lägg in den på nytt.
- Knappar från original-OrderPortal som inte finns i tillägget är nedtonade och visar **Görs i Projektportalen** vid klick.

*Skärmbilderna visar påhittad testdata.*

| | |
|---|---|
| ![Orderlista](docs/screenshots/orderportal-orderlista.png) **Orderlista** | ![Orderdetalj](docs/screenshots/orderportal-orderdetalj-tid.png) **Orderdetalj – tidrader** |
| ![Material](docs/screenshots/orderportal-orderdetalj-material.png) **Orderdetalj – material** | ![Lägg till material](docs/screenshots/orderportal-material-lagg-till.png) **Lägg till material med artikelsök** |
| ![Tidsregistrering](docs/screenshots/orderportal-tidsregistrering.png) **Tidsregistrering med veckokalender** | ![Lägg till tid](docs/screenshots/orderportal-lagg-till-tid.png) **Lägg till tid** |
| ![Fakturor](docs/screenshots/orderportal-orderdetalj-fakturor.png) **Kundfakturor på ordern** | |

Nya API:et har en del andra fältnamn än gamla OrderPortal. Alla anrop är verifierade mot `new-api`, se avsnitt 10 i [docs/projektportalen-api-v2.md](docs/projektportalen-api-v2.md).

## Säkerhet

All trafik går via `content.js` i Projektportalen-fliken, med din befintliga session och CSRF-token. Inget lösenord eller token lagras, och ingen data skickas någon annanstans än till Projektportalen (och till din lokala MCP-server om du slår på bryggan).

`extension/allowlist.js` styr allt, med exakta sökvägar och aldrig prefix:

- **Läskanalen** (planering, OrderPortal-vyn, MCP-bryggan): endast `GET` och några `POST` som bara läser listor.
- **Skrivkanalen**: endast `actual-times/multiple` (tid), `materials` (lägg till material) och `materials/remove-multiple` (ta bort material). Den tar bara emot anrop från tilläggets egen OrderPortal-sida. Bodyn kontrolleras: alltid ditt eget användar-id, rimliga antal och inga okända fält.
- **Experimentella skrivvägar** (datumbyte på tidrad = ta bort + skapa i samma anrop, `PUT materials/multiple`) släpps bara igenom av `content.js` när inställningen *Experimentella skrivfunktioner* är på. Den är avstängd som standard och gäller bara den webbläsaren. Samma body-kontroller gäller (eget användar-id, kända fält, rimliga värden, exakt en rad vid datumbyte).
- **MCP-bryggan** kan bara använda läskanalen. MCP-servern har dessutom en egen spärr och filtrerar bort personnummer, bankuppgifter, portkoder och nyckeluppgifter innan något når Claude.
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
  orderportal/       OrderPortal-vyn (renderer/styles från orderportal, pp-client portad, api-shim.js ersätter Electron,
                     extension-ui.js markerar det som görs i Projektportalen)
  lib/calc.js        beräkningar (ren logik)
  lib/data.js        datainhämtning
  lib/charts.js      SVG-diagram
test/calc.test.js    node --test test/calc.test.js
test/e2e_extension.py    end-to-end, planeringen
test/e2e_orderportal.py  end-to-end, OrderPortal-vyn, skrivspärrar och MCP via bryggan
test/screenshots.py      skärmbilder till docs/screenshots (påhittad data, kör om efter UI-ändringar)
mcp-server/              MCP-servern (Node), se mcp-server/README.md
```

Release: publicera en release med tagg `vX.Y.Z` (eller pusha taggen). GitHub Actions kör testerna, sätter versionen och kör `scripts/build-mcpb.sh`, som bygger `PP-MCP-x.y.z.mcpb` (Claude Desktop-tillägg) och lägger en kopia i Chrome-tillägget. Releasen får tre filer: `PP-Planering-x.y.z.zip` (Chrome-tillägget, med MCP-filen inuti), `PP-MCP-x.y.z.mcpb` och `PP-MCP-server-x.y.z.zip` (för Claude Code/manuell körning). Lokalt: `scripts/build-mcpb.sh` för att få med MCP-filen när tillägget laddas från källkod.

API-kartläggningen finns i `docs/projektportalen-api-v2.md`. Projektportalens API är inofficiellt och kan ändras utan förvarning.
