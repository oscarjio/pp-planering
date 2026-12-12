// Läser en faktura-PDF: text från digitala sidor, bilder från inskannade sidor (Claude läser bilden).
// Ren JavaScript (pdf.js + pngjs) – inga inbyggda program behövs på datorn.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let pdfjs = null;
function lib() {
  // Laddas först när det behövs. pdf.js varnar via console.log om valfria moduler (canvas) – index.js
  // har redan lett om console.log till stderr så att MCP-protokollet på stdout inte störs.
  if (!pdfjs) {
    // Claude Desktop kör servern i sin inbyggda Node (Electron, process.type = 'utility'). pdf.js tror då
    // att den körs i en webbläsare och letar efter `document`. process.type används inte av något annat
    // i servern, så vi säger att det är Node (Electrons "browser"-process räknas som Node av pdf.js).
    if (process.versions?.electron && process.type && process.type !== 'browser') {
      try { Object.defineProperty(process, 'type', { value: 'browser', configurable: true, writable: true }); } catch { /* ignoreras */ }
    }
    pdfjs = require('pdfjs-dist/legacy/build/pdf.js');
  }
  return pdfjs;
}
const { PNG } = require('pngjs');
const pdfDir = () => path.dirname(require.resolve('pdfjs-dist/package.json'));

// Personnummer (ÅÅMMDD-NNNN, med giltig månad/dag – organisationsnummer har månad ≥ 20 och påverkas inte),
// IBAN och kontonummer efter nyckelord maskeras i texten innan den når Claude.
export function maskera(text) {
  return String(text)
    .replace(/\b(19|20)?\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])[-+ ]?\d{4}\b/g, '[personnummer]')
    .replace(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,4})?\b/g, '[IBAN]')
    .replace(/\b(bankgiro|bg|plusgiro|pg|clearing(?:nr|nummer)?|konto(?:nr|nummer)?|bankkonto|account(?: no\.?)?)(\s*[:.]?\s*)\d[\d -]{3,}\d/gi, '$1$2[kontonummer]');
}

// Pixeldata från pdf.js → PNG, nedskalad så att längsta sidan är högst maxSida px.
function toPng(img, maxSida = 1600) {
  const { width: w, height: h, data, kind } = img;
  const skala = Math.min(1, maxSida / Math.max(w, h));
  const W = Math.max(1, Math.round(w * skala)), H = Math.max(1, Math.round(h * skala));
  const png = new PNG({ width: W, height: H });
  const rad1 = Math.ceil(w / 8);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const sx = Math.min(w - 1, Math.floor(x / skala)), sy = Math.min(h - 1, Math.floor(y / skala)), o = (y * W + x) * 4;
      let r, g, b, a = 255;
      if (kind === 1) { const bit = (data[sy * rad1 + (sx >> 3)] >> (7 - (sx & 7))) & 1; r = g = b = bit ? 255 : 0; }
      else if (kind === 2) { const i = (sy * w + sx) * 3; r = data[i]; g = data[i + 1]; b = data[i + 2]; }
      else { const i = (sy * w + sx) * 4; r = data[i]; g = data[i + 1]; b = data[i + 2]; a = data[i + 3]; }
      png.data[o] = r; png.data[o + 1] = g; png.data[o + 2] = b; png.data[o + 3] = a;
    }
  }
  return PNG.sync.write(png);
}

async function sidbilder(page, max = 2) {
  const P = lib();
  const ops = await page.getOperatorList();
  const O = P.OPS;
  const imgs = [];
  for (let i = 0; i < ops.fnArray.length && imgs.length < max; i++) {
    const fn = ops.fnArray[i];
    let img = null;
    if (fn === O.paintImageXObject || fn === O.paintJpegXObject) {
      const id = ops.argsArray[i][0];
      const store = String(id).startsWith('g_') ? page.commonObjs : page.objs;
      img = await new Promise((res) => { try { store.get(id, res); } catch { res(null); } });
    } else if (fn === O.paintInlineImageXObject) {
      img = ops.argsArray[i][0];
    }
    // Små bilder (logotyper, ikoner) hoppas över
    if (img && img.data && img.width * img.height >= 200 * 200) imgs.push(toPng(img));
  }
  return imgs;
}

/**
 * @param {Uint8Array|Buffer} bytes  PDF
 * @param {{visaSidor?: boolean, maxBildsidor?: number}} opt
 *   visaSidor: skicka sidornas bilder även när sidan har text
 * @returns {Promise<{antalSidor:number, sidor:{sida:number,text:string,bilder?:Buffer[],typ:string}[]}>}
 */
export async function lasPdf(bytes, { visaSidor = false, maxBildsidor = 4 } = {}) {
  const P = lib();
  const dir = pdfDir();
  const doc = await P.getDocument({
    data: new Uint8Array(bytes), isEvalSupported: false, disableFontFace: true, verbosity: 0,
    cMapUrl: path.join(dir, 'cmaps') + path.sep, cMapPacked: true,
    standardFontDataUrl: path.join(dir, 'standard_fonts') + path.sep,
  }).promise;
  const sidor = [];
  const antalSidor = doc.numPages;
  let bildsidor = 0;
  try {
    for (let n = 1; n <= Math.min(doc.numPages, 20); n++) {
      const page = await doc.getPage(n);
      const tc = await page.getTextContent();
      let text = '';
      for (const it of tc.items) { text += it.str; text += it.hasEOL ? '\n' : (it.str ? ' ' : ''); }
      text = maskera(text.replace(/[ \t]+\n/g, '\n').replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim());
      const tunn = text.replace(/\s/g, '').length < 40;
      const sida = { sida: n, text, typ: tunn ? 'inskannad' : 'digital' };
      if ((tunn || visaSidor) && bildsidor < maxBildsidor) {
        const b = await sidbilder(page);
        if (b.length) { sida.bilder = b; bildsidor++; }
        else if (visaSidor && !tunn) sida.not = 'Sidan är digital (vektor) – texten ovan är hela innehållet.';
      }
      sidor.push(sida);
      page.cleanup();
    }
  } finally {
    await doc.destroy();
  }
  return { antalSidor, sidor };
}
