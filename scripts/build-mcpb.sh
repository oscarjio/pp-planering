#!/usr/bin/env bash
# Bygger MCP-servern som ett Claude Desktop-tillägg (.mcpb) och lägger en kopia i Chrome-tillägget,
# så att den kan hämtas från tilläggets MCP-sida ("Hämta MCP för Claude").
#   scripts/build-mcpb.sh [version]     (standard: versionen i extension/manifest.json)
set -euo pipefail
cd "$(dirname "$0")/.."
VER="${1:-$(node -p "require('./extension/manifest.json').version")}"
OUT=build/pp-mcp
rm -rf "$OUT" && mkdir -p "$OUT" dist
cp mcp-server/index.js mcp-server/bridge.js mcp-server/faktura-pdf.js mcp-server/package.json mcp-server/package-lock.json mcp-server/README.md mcp-server/manifest.json "$OUT/"
cp extension/allowlist.js "$OUT/"
cp extension/icons/icon128.png "$OUT/icon.png"
node -e "for (const f of ['$OUT/manifest.json','$OUT/package.json']) { const m=require('./'+f); m.version='$VER'; require('fs').writeFileSync(f, JSON.stringify(m,null,2)+'\n'); }"
(cd "$OUT" && npm ci --omit=dev --omit=optional --no-audit --no-fund --silent)
# pdf.js: bara legacy-bygget (Node), cmaps och standardtypsnitt behövs för att läsa fakturor
P="$OUT/node_modules/pdfjs-dist"
rm -rf "$P/build" "$P/web" "$P/types" "$P/image_decoders" "$P/legacy/web" "$P/legacy/image_decoders"
find "$P" \( -name '*.map' -o -name '*.min.js' -o -name 'pdf.sandbox*' \) -delete
test -f "$P/legacy/build/pdf.js" && test -f "$P/legacy/build/pdf.worker.js"
npx --yes @anthropic-ai/mcpb@2.1.2 validate "$OUT/manifest.json"
npx --yes @anthropic-ai/mcpb@2.1.2 pack "$OUT" "dist/PP-MCP-${VER}.mcpb"
cp "dist/PP-MCP-${VER}.mcpb" extension/pp-mcp.mcpb
# Zip med samma innehåll för den som vill köra servern utan Claude Desktop (t.ex. Claude Code)
(cd build && rm -f "../dist/PP-MCP-server-${VER}.zip" && zip -qr "../dist/PP-MCP-server-${VER}.zip" pp-mcp)
ls -l dist extension/pp-mcp.mcpb
