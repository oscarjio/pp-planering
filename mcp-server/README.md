# PP MCP-server – read-only MCP för Projektportalen

Låter Claude (Desktop eller Code) läsa data i Projektportalen: projekt, serviceordrar, kundfakturor,
leverantörsfakturor, tid, material, kommentarer och tidrapportering. All åtkomst sker genom
**din inloggade session i Chrome**. Servern har ingen egen inloggning och **kan inte skriva något**.

```
Claude ──stdio──► index.js ──WebSocket 127.0.0.1:47821──► PP Planering-tillägget ──content script (din session)──► new-api.projektportalen.se
```

## Read-only i tre lager

1. **Servern** exponerar bara namngivna läsverktyg och kontrollerar varje anrop mot läs-listan i `allowlist.js` (samma fil som tillägget).
2. **Tillägget** kontrollerar samma läs-lista igen. Bryggan använder bara tilläggets läskanal – tid/material-skrivningen i OrderPortal-vyn är en separat kanal som bara accepterar anrop från tilläggets egen OrderPortal-sida.
3. **Bara GET och ett fåtal läsande POST** (ag-grid/paging) är tillåtna. PUT, PATCH och DELETE blockeras alltid.
   Exakta sökvägar används, aldrig prefix, eftersom skrivande POST (t.ex. `customerInvoices/delete`) finns i samma namnrymd.

Dessutom filtreras känsliga fält (personnummer, tokens, bankuppgifter) bort innan något når Claude.
WebSocket-servern lyssnar bara på 127.0.0.1, tar bara emot anslutningar från `chrome-extension://` och kräver en hemlig token.

## Installation (Windows)

1. **Servern**: hämta `PP-MCP-server-x.y.z.zip` från [Releases](https://github.com/oscarjio/pp-planering/releases/latest)
   och packa upp till t.ex. `C:\dev\pp-mcp` (inte OneDrive). Zippen innehåller allt (även `node_modules`); det enda som krävs är Node 18+.
   Kör en gång för att skapa token: `node C:\dev\pp-mcp\index.js` → token sparas i `%USERPROFILE%\.pp-mcp\token`. Avsluta med Ctrl+C.

2. **Tillägget** (PP Planering, samma release): klicka på ikonen → **MCP** uppe till höger. Bocka i *Aktivera MCP-bryggan*,
   klistra in token och klicka *Spara och anslut*.

3. **Claude Desktop** – `%APPDATA%\Claude\claude_desktop_config.json`:
   ```json
   {
     "mcpServers": {
       "projektportalen": { "command": "node", "args": ["C:\\dev\\pp-mcp\\index.js"] }
     }
   }
   ```
   Starta om Claude Desktop. **Claude Code**: `claude mcp add projektportalen -- node C:\dev\pp-mcp\index.js`

4. Var inloggad på `new-app.projektportalen.se` i Chrome. Om ingen flik är öppen öppnar tillägget en fäst flik i bakgrunden.
   MCP-sidan i tillägget ska visa **Ansluten till MCP-servern**.

Kör bara en instans åt gången (port 47821). Byt port med miljövariabeln `PP_MCP_PORT` och ange samma port i tillägget.

Från källkod: `cd mcp-server && npm ci && node index.js`.

## Verktyg

| Verktyg | Vad |
|---|---|
| `status` | Är tillägget anslutet och användaren inloggad? |
| `sok` | Global sökning (som Ctrl+K): projekt, kommentarer, ÄTA, avvikelser, fakturor |
| `lista_projekt` | Projekt och serviceordrar med status, kund, PL, datum, upparbetat |
| `projekt_oversikt` | Beskrivning, budget vs utfall, ekonomi, åtgärder, moment och personal |
| `projekt_kommentarer` | Kommentarer på ordern |
| `projekt_ekonomi` | Tid-, material-, leverantörsfaktura- och kundfakturarader för ett projekt |
| `kundfakturor` | Sök kundfakturor, filtrera obetald/förfallen/kredit |
| `kundfaktura` | Full faktura (via fakturanummer) med fakturerade tid- och materialrader |
| `att_fakturera` | Projekt redo att fakturera |
| `tidrapportering` | Vem har och vem har inte rapporterat tid (standard: förra veckan) |
| `risk_oversikt` | Budget vs utfall och riskpoäng för alla projekt |
| `avvikelse` | Avvikelse med kommentarer |
| `las_api` | Avancerat: valfri endpoint som finns i allowlisten |

## Exempelfrågor

- "Kunden ringer om faktura 10234 – vad är den för något?"
- "Vilka ordrar är klara att fakturera? Sammanfatta."
- "Vilka har inte skrivit tid förra veckan?"
- "Vilka leverantörsfakturor på order 4711 är inte vidarefakturerade?"
- "Vad står i kommentarerna på serviceordern för Storgatan 5?"
- "Vilka kundfakturor är förfallna?"

## Behörighet

Du ser exakt det som den inloggade användaren ser i Projektportalen. En projektledare får t.ex. 403 på
ekonomiflikarna i andras projekt och ser bara en del av personalen i tidrapporteringen.
Logga in med ett konto som har rätt behörighet för helhetsbilden.

## Lägga till endpoints

Kartläggningen finns i projektdokumentet `projektportalen-api-v2.md`. Verifiera att ett anrop **bara läser**
innan det läggs till i `extension/allowlist.js` (läs-listan). Ladda sedan om tillägget och starta om servern.
