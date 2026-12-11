# PP Planering 0.4.0

> Mall för release-texten. Klistra in när v0.4.0 släpps efter testet. Bilderna visar påhittad testdata.

## Nyheter

### Claude Desktop med ett dubbelklick
MCP-filen för Claude Desktop följer nu med Chrome-tillägget. Öppna **Claude (MCP)** i tillägget, klicka **Hämta MCP för Claude**, skapa en token och dubbelklicka filen. Node behövs inte – Claude Desktop har det inbyggt.

![MCP-sidan](https://raw.githubusercontent.com/oscarjio/pp-planering/main/docs/screenshots/mcp-sidan.png)

### Claude kan läsa mer
Nya läsverktyg: **egenkontroller**, **protokoll**, **dagbok**, **dokument**, **arbetsplats** och **order_allt** (allt om en order i ett anrop). Portkoder, larmkoder, nyckeluppgifter, personnummer och bankuppgifter filtreras bort innan något når Claude.

### Egenkontroller, dokument och dagbok i orderdetaljen
Tre nya flikar i OrderPortal-vyns orderdetalj (bara läsning). Kundfakturor öppnas som PDF direkt i vyn.

![Egenkontroller](https://raw.githubusercontent.com/oscarjio/pp-planering/main/docs/screenshots/orderportal-orderdetalj-egenkontroller.png)

### OrderPortal-vyn är städad inför test
- Tidsdialogen visar den inloggade användaren (tid rapporteras alltid på dig).
- Tidslistan visar ordernummer, och godkända rader visas som **Klar**.
- Orderdetaljen visar orderns belopp, och knapparna följer vald flik.
- Knappar från original-OrderPortal som inte finns i tillägget är nedtonade och säger **Görs i Projektportalen**.

![Orderdetalj](https://raw.githubusercontent.com/oscarjio/pp-planering/main/docs/screenshots/orderportal-orderdetalj-tid.png)
![Lägg till tid](https://raw.githubusercontent.com/oscarjio/pp-planering/main/docs/screenshots/orderportal-lagg-till-tid.png)

### Planering
![Planering](https://raw.githubusercontent.com/oscarjio/pp-planering/main/docs/screenshots/planering-oversikt.png)

## Filer

| Fil | Vad |
|---|---|
| `PP-Planering-0.4.0.zip` | Chrome-tillägget (MCP-filen för Claude Desktop finns inuti) |
| `PP-MCP-0.4.0.mcpb` | MCP för Claude Desktop, separat |
| `PP-MCP-server-0.4.0.zip` | MCP-servern för Claude Code eller manuell körning (Node 18+) |

## Installera / uppdatera
Se [README – Ladda ner](https://github.com/oscarjio/pp-planering#ladda-ner). Uppdatera: packa upp den nya zippen över samma mapp och klicka ↻ på tillägget i `chrome://extensions`.

## Säkerhet
- Planeringen och Claude kan bara **läsa**. Varje anrop kontrolleras mot en lista med exakta sökvägar både i MCP-servern och i tillägget.
- Det enda tillägget skriver är din egen tid och ditt eget material på order, från OrderPortal-vyn.

## Kända begränsningar
- Skapa/ändra order och kunder görs i Projektportalen.
- Datum på en befintlig tidrad och befintliga materialrader kan bara ändras med **Experimentellt** påslaget (AV som standard); annars tar man bort och lägger till på nytt.
- Egenkontroller, dokument och dagbok kan bara läsas. Dokument öppnas i Projektportalen.
- Leverantörsfakturor utan länk och sammanslagna lev.faktura-PDF:er visas inte i vyn.
- Projektportalens API är inofficiellt och kan ändras utan förvarning.
