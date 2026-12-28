import test from 'node:test';
import assert from 'node:assert/strict';
import { callLive } from '../mcp/live.mjs';
import { cache, clearLiveCache, keep } from '../mcp/live/shared.mjs';
import { atlasMap, readAtlas } from '../scripts/statatlas.mjs';

// Shortened copies of what the service behind the atlas answers.
const MAPS = [
  {
    map_id: 'them_pendler',
    map_title: 'Erwerbspendler:innen#Commuters',
    map_thema: 'Bevölkerung#Population',
    map_keyword: 'Auspendler,Einpendler',
  },
  {
    map_id: 'them_spital',
    map_title: 'Spitalsaufenthalte#Hospital stays',
    map_thema: 'Gesundheit#Health',
    map_keyword: '',
    map_info_txt: 'je Gemeinde',
  },
  { map_id: 'extern', map_title: 'Anderswo', link_extern: 'https://x.at' },
];
const layer = (year, more = {}) => ({
  layer_id: 'L1',
  layer_name: year === 2024 ? 'Auspendler#Out-commuters' : 'time_join',
  sublayer_name: `${year}`,
  legend_title: 'Anteil der Auspendler in %#Share',
  legend_title_abs: 'Auspendler#Out',
  geom_level: 'gem',
  wfs_layername: 'ATLAS_IMAP_WFS:GEM',
  wms_params: JSON.stringify({ DDT: 'x', YEAR: year }),
  layer_sourcedate: `${year}-10-31`,
  map_info_txt: 'Text#text',
  ...more,
});
const LAYERS = [layer(2023), layer(2024), layer(2022, { wms_params: '{broken' })];
const VALUES = [
  { ID: '40101', NAME: 'Linz', V1: 31.25, V1_ABS: 34000 },
  { ID: '70101', NAME: 'Innsbruck', V1: -9999 },
  { ID: '70301', NAME: 'Absam', V1: 80.1, V1_ABS: 3000 },
];
const asked = [];
const fetchImpl = async (url) => {
  asked.push(String(url));
  const rows = url.includes('ALL_MAPS') ? MAPS : url.includes('GET_ATLAS_MAP') ? (url.includes('them_pendler') ? LAYERS : []) : VALUES;
  return new Response(JSON.stringify({ features: rows.map((properties) => ({ properties })) }));
};
const ask = (args) => callLive('atlas_query', args, { fetchImpl });
test.beforeEach(() => (clearLiveCache(), (asked.length = 0)));

test('STATatlas: von Worten zur Karte, zur Ebene, zu den Werten', async () => {
  const found = await ask({ map: 'Pendler Gemeinde' });
  assert.deepEqual(
    found.maps.map((m) => m.map),
    ['them_pendler'],
    '"Gemeinde" says nothing about the topic',
  );
  const { layers } = await ask({ map: 'them_pendler' });
  assert.deepEqual([layers.length, layers[0].layer, layers[0].level, layers[0].periods], [1, 'L1', 'municipality', ['2024', '2023']]);
  const tirol = await ask({ map: 'them_pendler', layer: 'L1', place: 'Tirol' });
  assert.deepEqual(tirol.rows, [
    { code: '70101', name: 'Innsbruck', value: null },
    { code: '70301', name: 'Absam', value: 80.1, absolute: 3000 },
  ]);
  assert.match(tirol.without_value, /^1 rows/);
  assert.match(decodeURIComponent(tirol.all_rows), /GEM&viewparams=DDT:x;YEAR:2024$/, 'the newest year');
  const sorted = await ask({ map: 'them_pendler', layer: 'auspendler', year: 2023, sort: 'descending', limit: 1 });
  assert.deepEqual([sorted.rows[0].name, sorted.total, sorted.period], ['Absam', 3, '2023']);
});

test('STATatlas: Fehler sagen, was es stattdessen gibt', async () => {
  await assert.rejects(ask({}), /map is required/);
  await assert.rejects(ask({ map: 'Quantenphysik' }), /No map fits.*Bevölkerung, Gesundheit/);
  await assert.rejects(ask({ map: 'them_pendler', layer: 'xyz' }), /No layer "xyz".*L1/);
  await assert.rejects(ask({ map: 'them_pendler', place: 'Atlantis' }), /No municipality fits "Atlantis"/);
  await assert.rejects(ask({ map: 'them_pendler', year: '1999' }), /No figures for 1999.*2024/);
  clearLiveCache();
  await assert.rejects(callLive('atlas_query', { map: 'x' }, { fetchImpl: async () => new Response('{"error":1}') }), /unknown form/);
});

test('STATatlas: Grenzen gelten auch ohne das Schema, und behalten wird nur die Kurzform', async () => {
  await assert.rejects(ask({ map: 'them_pendler', place: Array(51).fill('Linz') }), /at most 50/);
  await assert.rejects(ask({ map: 'them_pendler', place: 'x'.repeat(5000) }), /at most 50/);
  assert.ok(![...cache.keys()].some((key) => key.includes('GET_ATLAS_MAP')));
  asked.length = 0;
  await ask({ map: 'them_pendler' });
  assert.deepEqual(asked, [], 'the second question needs no request');
});

test('Zwischenspeicher: Die ältesten Antworten weichen, wenn es zu viel wird', () => {
  const MB = 1024 * 1024;
  for (const key of ['a', 'b', 'c']) keep(key, key, 5 * MB);
  assert.deepEqual([...cache.keys()], ['b', 'c']);
  assert.equal(keep('d', 'd', 50 * MB), 'd');
  assert.ok(!cache.has('d') && cache.has('c'));
  for (let i = 0; i < 400; i++) keep(`k${i}`, i);
  assert.ok(cache.size <= 300 && cache.has('k399'));
});

test('STATatlas im Katalog: eine Karte mit Themen und Ebenen, ohne Zahlen keine', async () => {
  const map = atlasMap(MAPS[0], LAYERS);
  assert.equal(map.title, 'Erwerbspendler:innen je Gemeinde: Auspendler, Einpendler, Anteil der Auspendler');
  assert.deepEqual([map.kind, map.name, map.updated], ['map', 'them_pendler', '2024-10-31']);
  assert.equal(atlasMap(MAPS[0], [layer(2024, { wfs_layername: null })]), null);

  let failed = false;
  const load = async (url) => {
    if (!failed && url.includes('ALL_MAPS')) {
      failed = true;
      throw new Error('kurz weg');
    }
    return (await fetchImpl(url)).text();
  };
  assert.deepEqual(
    (await readAtlas('https://x.at/', load)).map((m) => m.name),
    ['them_pendler'],
    'one failure is tried again',
  );
  await assert.rejects(
    readAtlas('https://x.at/', async () => {
      throw new Error('weg');
    }),
    /weg/,
    'half a list is worse than the old one',
  );
});
