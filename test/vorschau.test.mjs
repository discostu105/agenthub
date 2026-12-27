import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, CATALOG, readJson } from '../scripts/lib.mjs';
import { SIZE, previewSvgs, renderPreviews, woffToTtf } from '../scripts/seiten/vorschau.mjs';

const svgs = previewSvgs({
  examples: readJson(join(CATALOG, 'beispiele.json')),
  count: 699,
  map: '<svg viewBox="0 0 1 1"><path d="M0 0h1"/></svg>',
});

test('preview images have the size that services expect, and stay small', () => {
  const images = renderPreviews(svgs);
  assert.deepEqual(Object.keys(images), ['start', 'einstieg', 'hitzetage', 'erste-klasse', 'verordnungen', 'trinkbrunnen']);
  for (const { png, alt } of Object.values(images)) {
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [SIZE.width, SIZE.height]);
    assert.ok(png.length < 1e6 && alt);
  }
});

test('text is really drawn, not dropped for want of a font', () => {
  const { a, b } = renderPreviews({
    a: svgs.verordnungen,
    b: { ...svgs.verordnungen, svg: svgs.verordnungen.svg.replace(/<text.*?<\/text>/g, '') },
  });
  assert.ok(a.png.length > b.png.length * 1.5);
});

test('unpacked font starts like a TrueType file', () => {
  const ttf = woffToTtf(readFileSync(join(ROOT, 'node_modules/@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff')));
  assert.equal(ttf.readUInt32BE(0), 0x00010000);
  assert.throws(() => woffToTtf(Buffer.from('<html>')));
});
