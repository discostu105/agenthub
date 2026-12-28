import test from 'node:test';
import assert from 'node:assert/strict';
import { guidesFor } from '../mcp/wegweiser.mjs';
import { kindFor, linesOf, osmHint, osmPlaces } from '../mcp/osm.mjs';
import { CATALOG, readJson } from '../scripts/lib.mjs';
import { join } from 'node:path';
import { countsOf, finder, kindErrors, loadKindStatus, loadKinds, question, readRows, toGeoJson, toRows } from '../scripts/osm-orte.mjs';
import { guideErrors, loadGuides } from '../scripts/wegweiser.mjs';

const KINDS = loadKinds();
const ROWS = [
  ['20101', 'n1', 'Adler-Apotheke', 46.62, 14.3, { address: 'Hauptplatz 1' }],
  ['20201', 'n2', 'Stadt-Apotheke', 46.61, 13.85, {}],
  ['40709', 'w3', '', 47.56, 13.65, {}],
  ['50101', 'n4', 'Dom-Apotheke', 47.8, 13.04, {}],
  ['90101', 'r5', 'Alte Apotheke', 48.21, 16.37, {}],
];
const FILE = ROWS.map((r) => JSON.stringify(r)).join('\n');
const kinds = KINDS.map((k) => ({ ...k, as_of: '2026-12-28', count: ROWS.length, by_state: countsOf(ROWS) }));
const orte = readJson(join(CATALOG, 'orte.json'));
const ask = (args) => osmPlaces({ kind: 'apotheken', ...args }, { kinds, file: async () => FILE, places: async () => orte });
const names = async (args) => (await ask(args)).places.map((p) => p.name);

test('OSM-Orte: Land, Bezirk, Gemeinde, Kennziffer und Umkreis', async () => {
  assert.deepEqual(await names({ place: 'Kärnten' }), ['Adler-Apotheke', 'Stadt-Apotheke']);
  assert.deepEqual(await names({ place: 'Carinthia' }), ['Adler-Apotheke', 'Stadt-Apotheke']);
  assert.deepEqual(await names({ place: '202' }), ['Stadt-Apotheke']);
  assert.deepEqual(await names({ place: 'Wien' }), ['Alte Apotheke']);
  assert.deepEqual(await names({ place: 'Tirol' }), []);
  const [one] = (await ask({ place: 'Bezirk Gmunden' })).places;
  assert.deepEqual([one.municipality, one.name, one.osm], ['Hallstatt', undefined, 'https://www.openstreetmap.org/way/3']);
  assert.equal((await ask({ place: 'Hallstatt' })).total, 1);
  const salzburg = await ask({ place: 'Salzburg' });
  assert.match(salzburg.hint, /50101/);
  assert.equal((await ask({ place: 'Salzburg (Stadt)' })).code, '50101');
  const near = await ask({ lat: 46.62, lon: 14.3, radius_km: 50 });
  assert.deepEqual([near.places.map((p) => p.name), near.places[0].distance_km], [['Adler-Apotheke', 'Stadt-Apotheke'], 0]);
  assert.match((await ask({ place: '2', limit: 1 })).more, /^1 more/);
});

test('OSM-Orte: ohne Ort die Zahl je Land, bei Fehlern eine Auswahl', async () => {
  const all = await ask({});
  assert.deepEqual([all.total, all.by_state.Kärnten, all.places], [5, 2, undefined]);
  assert.match(all.source, /OpenStreetMap contributors/);
  assert.match(all.note, /no official register/);
  await assert.rejects(ask({ kind: 'Einhörner' }), /Kinds: apotheken \(Apotheken\)/);
  await assert.rejects(ask({ place: 'Atlantis' }), /No state, district or municipality/);
  await assert.rejects(ask({ place: 'Krumbach' }), /Several places fit.*Use the code/);
  await assert.rejects(ask({ place: '12' }), /A code has/);
  await assert.rejects(ask({ lat: 10, lon: 10 }), /outside Austria/);
});

test('OSM-Orte: Zeilen eines Gebiets, am Anfang, in der Mitte und am Ende', () => {
  assert.equal(linesOf(FILE, '').length, 5);
  assert.equal(linesOf(FILE, '2').length, 2);
  assert.equal(linesOf(FILE, '9').length, 1);
  assert.deepEqual(linesOf(FILE, '7'), []);
  assert.deepEqual(linesOf('', '7'), []);
});

test('OSM-Orte: Die Suche erkennt die Art, das genauere Wort gewinnt', () => {
  const id = (q) => kindFor(q, KINDS)?.id;
  for (const [q, wanted] of Object.entries({
    'Windräder Standorte': 'windraeder',
    'Skigebiete Lifte': 'lifte',
    'Spitäler Standorte Österreich': 'spitaeler',
    'Schulen Standorte Tirol': 'schulen',
    'Hochschulen Wien': 'hochschulen',
    'Zahnärzte Graz': 'zahnaerzte',
    'Kindergarten Burgenland': 'kindergaerten',
    'pharmacies in Carinthia': 'apotheken',
    'drinking fountains': 'trinkbrunnen',
  }))
    assert.equal(id(q), wanted, q);
  for (const q of ['Schulstatistik', 'Einkommen je Gemeinde', 'Bäume Wien', 'Strompreis morgen']) assert.equal(id(q), undefined, q);
  const hint = osmHint('Apotheken Kärnten', { name: null, land: 'Kärnten' }, kinds);
  assert.deepEqual([hint.kind, hint.places_in_state], ['apotheken', 2]);
  assert.equal(osmHint('Apotheken', null, undefined), undefined, 'without the file the search goes on');
});

test('OSM-Orte: aus Overpass wird je Ort eine Zeile', () => {
  const square = (code, x) => ({
    properties: { g_id: code },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [x, 47],
          [x + 1, 47],
          [x + 1, 48],
          [x, 48],
          [x, 47],
        ],
      ],
    },
  });
  const codeOf = finder([square('70101', 11), square('50101', 12)]);
  assert.deepEqual([codeOf(11.5, 47.5), codeOf(12.5, 47.5), codeOf(20, 47.5)], ['70101', '50101', undefined]);
  const kind = { id: 'x', title: 'X', filter: ['["amenity"="toilets"]'], tags: ['fee'], public: true };
  const at = (id, tags, lat = 47.5, lon = 11.5) => ({ type: 'node', id, lat, lon, tags });
  const rows = toRows(
    [
      at(1, { name: 'WC', fee: 'no', phone: '0123', 'contact:email': 'a@b.at', website: 'javascript:alert(1)' }),
      { type: 'way', id: 2, center: { lat: 47.5001, lon: 11.5 }, tags: { name: 'WC', fee: 'no', wheelchair: 'yes' } },
      at(3, { access: 'private' }),
      at(4, { disused: 'yes' }),
      at(5, {}),
      at(6, {}),
      at(7, { name: 'draußen' }, 47.5, 20),
      at(
        8,
        { name: 'Salzburg', 'addr:street': 'Gasse', 'addr:housenumber': '1', 'addr:postcode': '5020', 'addr:city': 'Salzburg' },
        47.5,
        12.5,
      ),
    ],
    kind,
    codeOf,
  );
  assert.deepEqual(
    rows.map((r) => r[1]),
    ['n8', 'n5', 'n6', 'w2'],
    'drawn twice is one place, nameless ones stay',
  );
  assert.deepEqual(rows[3][5], { wheelchair: 'yes', fee: 'no' });
  assert.equal(rows[0][5].address, 'Gasse 1, 5020 Salzburg');
  const geo = toGeoJson(kind, rows, '2026-12-28');
  assert.match(geo.license, /ODbL/);
  assert.deepEqual(geo.features[0].geometry.coordinates, [12.5, 47.5]);
  assert.ok(question(kind).includes('nwr["amenity"="toilets"](area.a);'));
});

test('OSM-Orte und Wegweiser im Katalog sind in Ordnung', () => {
  assert.deepEqual(kindErrors(KINDS), []);
  assert.match(kindErrors([{ ...KINDS[0], filter: ['node; out'], search: ['Ä'] }]).join('\n'), /filter[\s\S]*search/);
  for (const [id, { count, by_state }] of Object.entries(loadKindStatus())) {
    const rows = readRows(id);
    assert.equal(rows.length, count, id);
    assert.deepEqual(countsOf(rows), by_state, id);
    assert.ok(
      rows.every((r, i) => !i || r[0] >= rows[i - 1][0]),
      `${id} is sorted`,
    );
  }
  assert.deepEqual(guideErrors(loadGuides()), []);
});

test('Wegweiser: wer eine Karte bauen will, bekommt den Baukasten', () => {
  const guides = loadGuides();
  const urls = (q) => (guidesFor(q, guides) ?? []).map((g) => new URL(g.url).pathname);
  for (const q of [
    'Ich will eine 3D Karte von Österreich bauen',
    'build a map of Austria',
    'Karte von Österreich Gemeindegrenzen',
    'make a web map',
  ])
    assert.deepEqual(urls(q), ['/karte-bauen/'], q);
  assert.deepEqual(urls('Hitzetage Linz Klima'), ['/beispiele/hitzetage/']);
  for (const q of ['Lärmkarte Straßenlärm', 'Wettervorhersage Graz', 'Strompreis', 'Kinderbetreuung Tirol'])
    assert.deepEqual(urls(q), [], q);
  assert.equal(guidesFor('Karte bauen', guides)[0].search, undefined);
});
