/**
 * Builds media/fonts/tokalator-icons.woff from the one-colour mark so the status bar can show $(tokalator-mark).
 *
 * Usage:
 *   pnpm build:icons
 */

import * as fs from 'fs';
import * as path from 'path';
import { Readable } from 'stream';

const SVGIcons2SVGFontStream = require('svgicons2svgfont');
const svg2ttf = require('svg2ttf');
const ttf2woff = require('ttf2woff');

const media = path.join(__dirname, '..', 'media');
const out = path.join(media, 'fonts', 'tokalator-icons.woff');
const MARK = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="2" y="1" width="2.2" height="22" rx="1.1"/><rect x="19.8" y="1" width="2.2" height="22" rx="1.1"/><rect x="4.2" y="2.2" width="15.6" height="1.2"/><rect x="4.2" y="20.6" width="15.6" height="1.2"/><rect x="4.9" y="4.6" width="14.2" height="6.8" rx="1.3"/><rect x="4.2" y="15.4" width="8.6" height="1"/><rect x="18.4" y="15.4" width="1.4" height="1"/><circle cx="15.6" cy="15.9" r="2.6"/></svg>';
const GLYPHS = [{ name: 'tokalator-mark', svg: MARK, code: 0xe001 }];

async function svgFont(): Promise<string> {
  const stream = new SVGIcons2SVGFontStream({ fontName: 'tokalator-icons', fontHeight: 1000, normalize: true, log: () => undefined });
  let font = '';
  stream.on('data', (chunk: Buffer) => { font += chunk.toString(); });
  const done = new Promise<void>((resolve, reject) => { stream.on('end', resolve); stream.on('error', reject); });
  for (const g of GLYPHS) {
    const glyph: any = Readable.from([g.svg]);
    glyph.metadata = { name: g.name, unicode: [String.fromCodePoint(g.code)] };
    stream.write(glyph);
  }
  stream.end();
  await done;
  return font;
}

void svgFont().then(svg => {
  const ttf = Buffer.from(svg2ttf(svg, { ts: 0 }).buffer);
  fs.writeFileSync(out, Buffer.from(ttf2woff(new Uint8Array(ttf)).buffer));
  console.log(`Wrote ${path.relative(process.cwd(), out)} (${GLYPHS.map(g => `${g.name} U+${g.code.toString(16).toUpperCase()}`).join(', ')})`);
});
