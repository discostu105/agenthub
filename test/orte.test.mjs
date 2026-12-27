import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { CATALOG, readJson } from '../scripts/lib.mjs';
import { describePlace, resolvePlace, placesCsv } from '../mcp/orte.mjs';
import { handleRpc } from '../mcp/worker.mjs';
import { boundsOf, reporting, sumPopulation, toPlaces } from '../scripts/orte.mjs';
import { readClimate, readPupils, readRows } from '../scripts/beispiele.mjs';

const data = readJson(join(CATALOG, 'orte.json'));
const codes = (query, limit) => resolvePlace(data, { query, limit }).matches.map((m) => m.code);

test('the place file is complete', () => {
  assert.ok(data.places.length > 2000);
  assert.equal(new Set(data.places.map((p) => p.code)).size, data.places.length);
  for (const p of data.places) {
    const [w, s, e, n] = p.bbox;
    assert.ok(/^\d{5}$/.test(p.code) && p.name && p.district && p.state && p.population > 0, p.code);
    assert.ok(w <= p.lon && p.lon <= e && s <= p.lat && p.lat <= n, `${p.name}: Mittelpunkt liegt außerhalb`);
  }
  const districts = data.places.filter((p) => p.code[0] === '9' && p.code !== '90001');
  assert.equal(districts.length, 23);
  assert.equal(
    districts.reduce((n, p) => n + p.population, 0),
    data.places.find((p) => p.code === '90001').population,
  );
});

test('names are found the way people write them', () => {
  for (const [query, code] of Object.entries({
    Graz: '60101',
    60101: '60101',
    Wien: '90001',
    Vienna: '90001',
    'Sankt Poelten': '30201',
    'st pölten': '30201',
    Klagenfurt: '20101',
    'Wien 2': '90201',
    'Wien, 22. Bezirk': '92201',
    Leopoldstadt: '90201',
    'Krumbach Vorarlberg': '80221',
    'Innsbruck Tirol': '70101',
  }))
    assert.deepEqual(codes(query), [code], query);
});

test('doubt is shown, not hidden', () => {
  const krumbach = resolvePlace(data, { query: 'Krumbach' });
  assert.deepEqual([krumbach.unique, krumbach.total], [false, 2]);
  assert.equal(codes('Krems')[0], '30101', 'the larger place first');
  assert.ok(resolvePlace(data, { query: 'Haag' }).similar.some((s) => s.name === 'Haag am Hausruck'));
  assert.match(resolvePlace(data, { query: '8010' }).hint, /Postal codes/);
  assert.match(resolvePlace(data, { query: 'Wien 24' }).hint, /No municipality/);
  assert.equal(resolvePlace(data, { query: 'xyzq' }).total, 0);
  assert.match(resolvePlace(data, { query: 'Steiermark' }).hint, /is a state/);
  assert.throws(() => resolvePlace(data, { query: ' ' }), /empty/);
});

test('keys come ready to use', () => {
  const [graz] = resolvePlace(data, { query: 'Graz' }, [
    { id: 'a', name: 'A', type: 'api', land: 'Steiermark', score: 5 },
    { id: 'b', name: 'B', type: 'api', land: 'Steiermark', place: 'Leoben', score: 9 },
    { id: 'c', name: 'C', type: 'project', land: 'Steiermark', score: 9 },
  ]).matches;
  assert.deepEqual(graz.keys.statistik_austria, ['GRGEMAKT-60101']);
  assert.equal(graz.keys.lat_lon, `${graz.lat},${graz.lon}`);
  assert.match(graz.keys.wfs_bbox, /^15\.\d+,47\.\d+,15\.\d+,47\.\d+,EPSG:4326$/);
  assert.ok(graz.stations.current[0].distance_km <= graz.stations.current[1].distance_km);
  assert.deepEqual(graz.sources, [{ id: 'a', name: 'A' }]);
  assert.equal(resolvePlace(data, { query: 'Wien' }).matches[0].keys.statistik_austria.length, 23);
});

test('resolve_place answers over MCP', async () => {
  const res = await handleRpc(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'resolve_place', arguments: { query: 'Bregenz' } } },
    { places: async () => data, index: async () => ({ docs: [] }) },
  );
  assert.equal(JSON.parse(res.result.content[0].text).matches[0].name, 'Bregenz');
});

test('the table suits German-language spreadsheets', () => {
  const rows = placesCsv(data).split('\r\n');
  assert.ok(rows[0].startsWith('\uFEFFgkz;name;'));
  assert.equal(rows.length, data.places.length + 2);
  assert.match(
    rows.find((r) => r.startsWith('60101;')),
    /^60101;Graz;Graz \(Stadt\);Steiermark;\d+;47,\d+;15,\d+;\d+;\d/,
  );
});

test('places are built from the three sources, gaps are an error', () => {
  const at = (id, name, geometry) => ({ features: [{ properties: { g_id: id, g_name: name }, geometry }] });
  const area = {
    type: 'MultiPolygon',
    coordinates: [
      [
        [
          [15.12345, 47],
          [15.2, 47.00001],
          [15.2, 47.1],
          [15.12345, 47],
        ],
      ],
    ],
  };
  const csv = 'C-A10-0;C-C11-0;C-GRGEMAKT-0;C-GALTEJ112-0;F-ISIS-1\r\nA;1;GRGEMAKT-60101;1;3\r\nA;2;GRGEMAKT-60101;1;4\r\n';
  const parts = [at('60101', 'Graz', area), at('60101', 'Graz', { coordinates: [15.15, 47.05] }), at('601', 'Graz(Stadt)')];
  assert.deepEqual(boundsOf(area), [15.12345, 47, 15.2, 47.1]);
  assert.deepEqual(toPlaces(...parts, sumPopulation(csv)), [
    {
      code: '60101',
      name: 'Graz',
      district: 'Graz (Stadt)',
      state: 'Steiermark',
      lat: 47.05,
      lon: 15.15,
      bbox: [15.1234, 47, 15.2, 47.1],
      population: 7,
    },
  ]);
  assert.throws(() => toPlaces(...parts, new Map()), /60101/);
  assert.throws(() => sumPopulation('a;b\n1;2'), /andere Spalten/);
});

test('stations without values are left out', () => {
  const f = (station, data) => ({ properties: { station, parameters: { TL: { data } } } });
  assert.deepEqual([...reporting({ features: [f(1, [null, null]), f('2', [null, 0])] })], ['2']);
});

test('the example result is read only if it is complete', () => {
  assert.throws(() => readRows('kopf\n90101,"1., Innere Stadt",56,15879,35.3\n'), /1 statt 23/);
  assert.throws(() => readRows('kopf\nkaputt\n'), /nicht lesbar/);
});

test('a place leads to its page and to everything known about it', () => {
  const p = { ...data.places.find((o) => o.name === 'Bregenz'), slug: 'bregenz' };
  const m = describePlace(p, { ...data, site: 'https://x.at' }, []);
  assert.equal(m.data, `https://x.at/api/v1/orte/${p.code}.json`);
  assert.equal(m.page, 'https://x.at/ort/bregenz/');
});

test('results of the examples are read or refused', () => {
  const years = Array.from({ length: 92 }, (_, i) => `${1931 + i},365,5,80,3202`).join('\n');
  assert.deepEqual(readClimate(`kopf\n${years}`)[0], { year: 1931, days: 365, hot: 5, frost: 80, site: '3202' });
  assert.throws(() => readClimate('kopf\n1931,365,5,80,3202'));
  assert.throws(() => readClimate('kopf\n<html>'));
  const classes = Array.from({ length: 20 }, (_, i) => `${2006 + i},20,Kinder in der ersten Klasse`);
  const next = Array.from({ length: 6 }, (_, i) => `${2026 + i},12.7,"Kinder im Ort, die schulpflichtig werden"`);
  assert.deepEqual(readPupils(['kopf', ...classes, ...next].join('\n')).at(-1), { year: 2031, children: 12.7, expected: true });
  assert.throws(() => readPupils(['kopf', ...classes].join('\n')));
});
