# PP Planering 0.5.0

## Nyheter

### Månadsgenomgång med Claude
Fråga Claude: *"Vilka ordrar har jag liggandes denna månad som jag behöver gå igenom?"*

Nya verktyget `manadsgenomgang` tar ordrarna du skrivit tid på under månaden (eller valfri period) och visar för varje order:
- din tid i perioden med kommentarer
- ofakturerad tid och material i kronor (samma belopp som Projektportalens *Att fakturera*)
- senaste kundfaktura, ej godkända tidrader och leverantörsfakturor som saknar materialrad
- status, slutdatum och ett förslag: **slutfaktura?**, **delfaktura?** eller **inget att fakturera**

Förslagen är signaler. Du bestämmer och fakturerar i Projektportalen.

### Granskning av Claude-verktygen
Alla verktyg är testade mot riktiga ordrar:
- `order_allt` skickar bara personalen på ordern, inte hela företagets personal- och leverantörslista, och har ett färdigt fakturaunderlag.
- `lista_projekt` visar inte längre beloppsfält som alltid var 0. Den visar arbetsledare och senaste fakturadatum, och med `mina` bara dina ordrar.
- `sok` ger id:n som tal utan tomma fält.
- `kundfaktura` hittar fakturor som inte syns i fakturalistan om du anger ordern.
- Profilbildslänkar och tomma fält skickas inte till Claude.

### Frånvaro i kalendern
I OrderPortal-vyns kalender räknas frånvaro (komp, semester, sjuk …) nu in i dagens timmar. 7 h arbete + 1 h komp ger en full dag (grön). Tidigare räknades frånvaron som ett "tillägg". Håll muspekaren över siffran för att se fördelningen.

## Filer

| Fil | Vad |
|---|---|
| `PP-Planering-0.5.0.zip` | Chrome-tillägget (MCP-filen för Claude Desktop finns inuti) |
| `PP-MCP-0.5.0.mcpb` | MCP för Claude Desktop, separat |
| `PP-MCP-server-0.5.0.zip` | MCP-servern för Claude Code eller manuell körning (Node 18+) |

## Uppdatera
1. Packa upp `PP-Planering-0.5.0.zip` över samma mapp och klicka ↻ på tillägget i `chrome://extensions`.
2. Dubbelklicka `PP-MCP-0.5.0.mcpb` (eller hämta den från tilläggets MCP-sida) och installera över den gamla i Claude Desktop. Token är oförändrad.

Både tillägget och MCP-filen måste vara 0.5.0 för att `manadsgenomgang` ska fungera.

## Säkerhet
- Claude kan bara **läsa**. Varje anrop kontrolleras mot en lista med exakta sökvägar i både MCP-servern och tillägget. Ett nytt test säkerställer att skrivanrop stoppas innan de når tillägget.
- Det nya anropet "vem är inloggad" ger bara ditt användar-id och din roll.
