# PP Planering 0.5.3

## Rättat: fakturaläsaren (`las_faktura`)
- **Leverantörsfakturor** gav felet "document is not defined" i Claude Desktop. Claude Desktop kör MCP:n i sin inbyggda Node, och där trodde PDF-läsaren att den körde i en webbläsare. Det är rättat.
- **Kundfakturor** läses nu i första hand från den sparade PDF:en på orderns fakturarad, alltså exakt det kunden fick. Det fungerar även om du inte har behörighet på själva fakturan (t.ex. när någon annan är projektledare), och även för fakturor som skapats i Fortnox. Ange ordern (projektId) tillsammans med fakturanumret. MCP-servern hämtar bara från Projektportalens fillagring (`projectportalstorageprod.blob.core.windows.net`), inga andra adresser.

## Uppdatera
Bara MCP-filen: dubbelklicka `PP-MCP-0.5.3.mcpb` och installera över den gamla i Claude Desktop.
