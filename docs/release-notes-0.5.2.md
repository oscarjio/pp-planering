# PP Planering 0.5.2

## Nytt: Claude läser hela fakturan
Nya verktyget `las_faktura` hämtar fakturans PDF via din inloggning och läser den:
- **Kundfakturor:** precis det kunden har fått. Bra när en kund ringer och frågar om en faktura.
- **Leverantörsfakturor** (via Projektportalens Fortnox-integration): för att kontrollera vad som faktiskt är fakturerat, t.ex. mot materialraderna på ordern.
- Sidor med text läses direkt. **Inskannade sidor** (även JPEG) och fakturor som är rena bildfiler skickas som bilder, och Claude läser dem (OCR). Med `visaSidor` får Claude även bilderna av sidor som har text.
- Personnummer och kontonummer maskeras i texten. Uppgifter i inskannade bilder kan inte maskeras, och Claude är instruerad att inte återge dem.

Exempel: *"Kunden frågar om faktura 2130 – vad står det på den?"* eller *"Kontrollera Ahlsell-fakturan på 41634."*

## Uppdatera
Bara MCP-filen: dubbelklicka `PP-MCP-0.5.2.mcpb` och installera över den gamla i Claude Desktop. Chrome-tillägget behöver inte uppdateras (0.5.1 räcker).

## Säkerhet
Fortfarande bara läsning. Inga nya endpoints – kund-PDF och leverantörsfaktura-PDF fanns redan i läslistan.
