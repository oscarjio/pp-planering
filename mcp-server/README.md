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

Dessutom filtreras känsliga fält (personnummer, tokens, bankuppgifter, portkod, larmkod och nyckeluppgifter) bort innan något når Claude.
WebSocket-servern lyssnar bara på 127.0.0.1, tar bara emot anslutningar från `chrome-extension://` och kräver en hemlig token.

## Installation

**Claude Desktop (rekommenderat, ingen Node behövs – Claude Desktop har det inbyggt):**

1. Installera Chrome-tillägget PP Planering och öppna dess sida **Claude (MCP)** (knappen uppe till höger i Planering eller länken i OrderPortals meny).
2. Klicka **Hämta MCP för Claude** → du får `PP-MCP.mcpb`.
3. Klicka **Skapa token** och sedan **Kopiera**.
4. Dubbelklicka `PP-MCP.mcpb` (eller dra in den i Claude Desktop, eller Inställningar → Tillägg → Avancerat → Installera tillägg), klicka **Installera** och klistra in token.
5. Ha Projektportalen inloggad i en Chrome-flik. MCP-sidan visar **✓ Claude är ansluten**.

![MCP-sidan i tillägget: hämta MCP-filen, skapa token, installera](https://raw.githubusercontent.com/oscarjio/pp-planering/main/docs/screenshots/mcp-sidan.png)

*Påhittad token på bilden.*

**Claude Code / manuellt (Node 18+):** packa upp `PP-MCP-server-x.y.z.zip` från releasen, t.ex. till `C:\dev\pp-mcp`, och kör

```
claude mcp add projektportalen -e PP_MCP_TOKEN=<token från MCP-sidan> -- node C:\dev\pp-mcp\index.js
```

Utan `PP_MCP_TOKEN` skapar servern en egen token i `%USERPROFILE%\.pp-mcp\token` som du då klistrar in på MCP-sidan i stället.
Porten är 47821 (`PP_MCP_PORT` / Port-inställningen i Claude Desktop – samma värde som på MCP-sidan). Kör bara en instans åt gången.

Ofakturerat räknas som Projektportalens *Att fakturera*: faktureringsbar tid och material (leverantörsfakturor blir materialrader) som inte är fakturerade.
Verktygen kräver att tillägget och MCP-filen har samma version (0.5.0 eller senare för `manadsgenomgang`).

Tester: `cd mcp-server && npm ci && cd .. && node --test test/mcp_server.test.mjs` (låtsat tillägg med påhittad data).

Bygga själv: `scripts/build-mcpb.sh` → `dist/PP-MCP-x.y.z.mcpb`, `dist/PP-MCP-server-x.y.z.zip` och en kopia i `extension/pp-mcp.mcpb`.

## Verktyg

| Verktyg | Vad |
|---|---|
| `status` | Är tillägget anslutet och användaren inloggad? |
| `sok` | Global sökning (som Ctrl+K): projekt, kommentarer, ÄTA, avvikelser, fakturor |
| `manadsgenomgang` | **Mina ordrar att gå igenom** (standard: denna månad): ordrar där jag skrivit tid, ofakturerat per order och förslag *delfaktura? / slutfaktura? / inget att fakturera* |
| `lista_projekt` | Projekt och serviceordrar med status, kund, PL/arbetsledare, datum, senast fakturerad; `mina: true` för egna |
| `projekt_oversikt` | Beskrivning, budget vs utfall, ekonomi, åtgärder, moment och personal |
| `projekt_kommentarer` | Kommentarer på ordern |
| `projekt_ekonomi` | Tid-, material-, leverantörsfaktura- och kundfakturarader för ett projekt |
| `kundfakturor` | Sök kundfakturor, filtrera obetald/förfallen/kredit |
| `las_faktura` | **Läser hela fakturan (PDF)**, kund- eller leverantörsfaktura: texten från digitala sidor, och inskannade sidor som bilder som Claude läser. `visaSidor: true` ger sidbilder även när det finns text. Personnummer och kontonummer maskeras i texten |
| `kundfaktura` | Full faktura (via fakturanummer) med fakturerade tid- och materialrader; ange `projektId` för fakturor som inte syns i fakturalistan |
| `att_fakturera` | Projekt redo att fakturera |
| `tidrapportering` | Vem har och vem har inte rapporterat tid (standard: förra veckan) |
| `risk_oversikt` | Budget vs utfall och riskpoäng för alla projekt |
| `avvikelse` | Avvikelse med kommentarer |
| `egenkontroller` | Räknare och lista över egenkontroller; en egenkontroll med svar och signeringar |
| `protokoll` | Protokoll (KMA-enkäter) och om de är ifyllda |
| `dagbok` | Datum med dagboksposter, eller en dags poster |
| `dokument` | Dokument och bilder per kategori (bara namn och datum, inget filinnehåll) |
| `arbetsplats` | Fastighet, adress, kontaktperson och anteckningar – **utan portkod, larmkod och nyckeluppgifter** |
| `order_allt` | Allt om en order i ett anrop: översikt, fakturaunderlag (ofakturerat), ekonomi, kommentarer, tid, material, fakturor, ÄTA, egenkontroller, protokoll, dokument, dagbok, arbetsplats |
| `las_api` | Avancerat: valfri endpoint som finns i allowlisten |

## Exempelfrågor

- "Kunden frågar om faktura 2130 – vad står det på den?"
- "Kontrollera Ahlsell-fakturan på 41634 – stämmer den mot materialraderna?"
- "Vilka ordrar har jag liggandes denna månad som jag behöver gå igenom?"
- "Vilka av mina ordrar ska slutfaktureras och vilka ska delfaktureras?"
- "Kunden ringer om faktura 10234 – vad är den för något?"
- "Vilka ordrar är klara att fakturera? Sammanfatta."
- "Vilka har inte skrivit tid förra veckan?"
- "Vilka leverantörsfakturor på order 4711 är inte vidarefakturerade?"
- "Vad står i kommentarerna på serviceordern för Storgatan 5?"
- "Vilka kundfakturor är förfallna?"

### Exempel (påhittad data)

> **Du:** Kunden ringer om faktura 10234 – vad är den för något?
>
> **Claude:** *(använder `kundfaktura`)* Faktura **10234** till **Exempel Fastigheter AB** är på **14 250 kr** inkl. moms,
> daterad 20 november med förfallodag 20 december, och den är **betald**. Den gäller serviceorder **5101 Byte av armaturer
> trapphus** (Exempelgatan 12) och består av:
> - 17,5 h arbetstid (elinstallation, vecka 48)
> - 8 st LED-armatur trapphus 18W och 8 st rörelsevakter
> - 40 m kabel och kopplingsdosor
>
> Det finns 4 timmar till på ordern som inte är fakturerade än.

## Behörighet

Du ser exakt det som den inloggade användaren ser i Projektportalen. En projektledare får t.ex. 403 på
ekonomiflikarna i andras projekt och ser bara en del av personalen i tidrapporteringen.
Logga in med ett konto som har rätt behörighet för helhetsbilden.

## Lägga till endpoints

Kartläggningen finns i projektdokumentet `projektportalen-api-v2.md`. Verifiera att ett anrop **bara läser**
innan det läggs till i `extension/allowlist.js` (läs-listan). Ladda sedan om tillägget och starta om servern.
