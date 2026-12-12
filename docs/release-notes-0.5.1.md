# PP Planering 0.5.1

## Rättat
- **Leverantörsfakturor går att öppna** i OrderPortal-vyn. PDF:en hämtas via Projektportalens Fortnox-integration, på samma sätt som i Projektportalen och mobilappen. Tidigare öppnades länken till api.fortnox.se, och det gav felet "Kan inte logga in, access-token eller client-secret saknas".
- **Månadsgenomgång (Claude):** en order där slutdatumet har passerat och det finns ofakturerat föreslås nu som *slutfaktura?* i stället för *delfaktura?*. En tom arbetsledare visas inte längre, och det står "1 tidrad" i stället för "1 tidrader".

## Uppdatera
1. Packa upp `PP-Planering-0.5.1.zip` över samma mapp och klicka ↻ på tillägget i `chrome://extensions`.
2. Dubbelklicka `PP-MCP-0.5.1.mcpb` och installera över den gamla i Claude Desktop.

## Säkerhet
Den enda nya endpointen i läslistan är `POST integrations/clients/fortnox/supplierinvoices/pdf`. Den hämtar bara PDF:en, och ett test kontrollerar att inget annat under `integrations` släpps igenom.
