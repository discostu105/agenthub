import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';
import { parquetReadObjects } from 'hyparquet';
import {
  COLUMNS,
  day,
  downloadUrl,
  filesOf,
  formatName,
  kindOf,
  licenceUrl,
  mainFile,
  rowMaker,
  snapshotDue,
  toParquet,
  writeSnapshot,
} from '../scripts/datensaetze.mjs';
import { datasetIndexSection } from '../scripts/seiten/entwickler.mjs';

const places = [
  { code: '60101', name: 'Graz', state: 'Steiermark' },
  { code: '20919', name: 'Mühldorf', state: 'Kärnten' },
  { code: '31326', name: 'Mühldorf', state: 'Niederösterreich' },
];
const file = (url, label) => ({ access_url: [url], ...(label ? { format: { label } } : {}) });
const raw = {
  id: 'a1',
  title: { de: 'Baumkataster <b>Graz</b>' },
  description: { de: 'Alle Bäume' },
  publisher: { name: 'Stadt Graz' },
  catalog: { id: 'graz' },
  keywords: [{ label: 'Baum' }, { label: 'Baum' }, { label: 'Umwelt' }],
  categories: [{ id: 'ENVI' }],
  issued: '2024-02-01T10:00:00.123456Z',
  modified: '_2025-03-04',
  distributions: [
    { ...file('https://alt.example.at/info.pdf', 'PDF'), license: { resource: 'http://creativecommons.org/licenses/by/4.0/deed.de' } },
    file('https://alt.example.at/baum.csv'),
  ],
};
const read = (bytes) =>
  parquetReadObjects({
    file: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    compressors: { ZSTD: (part) => zstdDecompressSync(part) },
  });

test('Index: Formate heißen überall gleich, ein fehlendes kommt aus der Adresse', () => {
  assert.deepEqual(
    ['CSV', '.pdf', 'Esri Shape', 'csv (wfs)', 'kml (WMS)', 'GeoPackage'].map((l) => formatName(l)),
    ['CSV', 'PDF', 'SHP', 'CSV', 'KML', 'GPKG'],
  );
  assert.equal(formatName(undefined, 'https://x.at/daten.ZIP?v=1'), 'ZIP');
  assert.equal(formatName('', 'https://x.at/export.php?format=csv'), null, 'eine Programmendung ist kein Format');
  assert.equal(formatName(undefined, 'https://x.at/daten'), null);
});

test('Index: jede Adresse zählt einmal, das Format darf nachkommen', () => {
  assert.deepEqual(
    filesOf({
      distributions: [
        { access_url: ['https://x.at/1'], download_url: 'https://x.at/1' },
        file('https://x.at/1', 'CSV'),
        file('http://10.0.0.1/geheim.csv', 'CSV'),
        file(' https://x.at/2 ', 'JSON'),
      ],
    }),
    [
      { url: 'https://x.at/1', format: 'CSV' },
      { url: 'https://x.at/2', format: 'JSON' },
    ],
  );
  assert.deepEqual(filesOf({}), []);
});

test('Index: die Datei mit den Daten ist keine Codeliste und kein Beiwerk, und geraten wird nicht', () => {
  const pick = (...list) => mainFile(list.map(([url, format]) => ({ url, format })));
  const base = 'https://data.statistik.gv.at/data/OGD_x_1';
  assert.equal(pick([`${base}_C-A10-0.csv`, 'CSV'], [`${base}_HEADER.csv`, 'CSV'], [`${base}.csv`, 'CSV']), `${base}.csv`);
  assert.equal(pick([`${base}_C-A10-0.csv`, 'CSV'], [`${base}_HEADER.csv`, 'CSV']), null, 'nur Codelisten: lieber nichts als das Falsche');
  assert.equal(pick(['a.pdf', 'PDF'], ['karte', 'WMS'], ['a.geojson', 'GEOJSON']), 'a.geojson');
  assert.equal(pick(['a.shx', 'SHX'], ['a.shp', 'SHP']), 'a.shp');
  assert.equal(pick(['a.pdf', 'PDF'], ['bild.png', 'PNG']), 'a.pdf', 'ein Dokument ist besser als nichts');
  assert.equal(pick(['nord.csv', 'CSV'], ['sued.csv', 'CSV']), null, 'zwei gleichwertige Dateien: keine Antwort');
  assert.equal(pick(['x-2024.csv', 'CSV'], ['x-2025.csv', 'CSV']), 'x-2025.csv', 'sonst gleich: das neueste Jahr');
  const wfs = (more) => `https://x.at/ows?service=WFS&request=GetFeature&typeName=a${more}`;
  assert.equal(pick(['https://x.at/ows?request=GetMap&format=kml', 'KML'], [wfs('&outputFormat=json'), 'JSON']), wfs('&outputFormat=json'));
  assert.equal(pick([wfs('&srsName=EPSG:31256'), 'JSON'], [wfs('&srsName=EPSG:4326'), 'JSON']), wfs('&srsName=EPSG:4326'));
  assert.equal(pick(['nord.zip', 'ZIP'], ['sued.zip', 'ZIP'], ['alles.csv', 'CSV']), 'alles.csv');
  assert.equal(pick(), null);
});

test('Index: Links liefern die ganze Datei und nicht ihre Seite oder Vorschau', () => {
  const share = 'https://docs.umweltbundesamt.at/s/ZdGiSED8GGiqz73';
  assert.equal(downloadUrl(share), `${share}/download`);
  assert.equal(downloadUrl(`${share}/download`), `${share}/download`);
  const vienna = 'https://data.wien.gv.at/daten/geo?request=GetFeature&typeName=ogdwien:X';
  assert.equal(downloadUrl(`${vienna}&maxFeatures=5&outputFormat=json`), `${vienna}&outputFormat=json`);
  assert.equal(downloadUrl(`${vienna}&maxFeatures=5`), vienna);
  assert.equal(downloadUrl(`${vienna}&maxFeatures=1000000`), `${vienna}&maxFeatures=1000000`);
});

test('Index: jede Zeile sagt, wohin sie führt', () => {
  const kind = (title, ...formats) =>
    kindOf(
      title,
      formats.map((format, i) => ({ url: `https://x.at/${i}`, format })),
    );
  assert.equal(kind('Voranschlag 2026 (Gemeinde)', 'CSV'), 'budget');
  assert.equal(kind('Gutachten zum Voranschlag', 'PDF', null), 'dokument');
  assert.equal(kind('Bäume', 'PDF', 'CSV'), 'daten');
  assert.equal(kind('Bäume', null), 'unklar');
  assert.equal(kind('Stadtrecht', 'ODT'), 'dokument');
  assert.equal(formatName('external', 'https://x.at/bericht.pdf'), 'PDF', 'sagt nichts über das Format');
  assert.equal(kind('Bäume'), 'ohne_link');
});

test('Index: Beschreibungen und verpackte Dokumente gelten nicht als Daten', () => {
  const cloud = (n, format) => ({ url: `https://ooe.gemeindecloud.at/s/${n}`, format });
  const both = [cloud(1, 'JSON'), cloud(2, 'PDF')];
  assert.deepEqual([kindOf('Werkvertrag', both), mainFile(both)], ['dokument', both[1].url]);
  const only = [cloud(1, 'JSON')];
  assert.deepEqual([kindOf('Werkvertrag', only), mainFile(only)], ['unklar', null]);
  const table = [cloud(1, 'JSON'), cloud(2, 'XLSX')];
  assert.deepEqual([kindOf('Wahlergebnis', table), mainFile(table)], ['daten', table[1].url]);
  const packed = [{ url: 'https://ifg.datenservices.gv.at/dl/1', format: 'ZIP' }];
  assert.deepEqual([kindOf('Gutachten', packed), mainFile(packed)], ['dokument', packed[0].url]);
  assert.equal(kindOf('Bezirke', [{ url: 'https://e-gov.ooe.gv.at/bezirke.zip', format: 'ZIP' }]), 'daten');
});

test('Index: Tage und Lizenzen in einer Schreibweise', () => {
  assert.equal(day('_2025-03-04').toISOString(), '2025-03-04T00:00:00.000Z');
  for (const bad of [null, '', '2025', '2025-02-30', '2025-13-01']) assert.equal(day(bad), null, String(bad));
  const by4 = 'https://creativecommons.org/licenses/by/4.0/';
  for (const same of [
    by4,
    'http://creativecommons.org/licenses/by/4.0',
    `${by4}deed.de`,
    `${by4}legalcode`,
    'http://publications.europa.eu/resource/authority/licence/CC_BY_4_0',
  ])
    assert.equal(licenceUrl({ resource: same }), by4, same);
  assert.equal(
    licenceUrl('http://publications.europa.eu/resource/authority/licence/CC_BYNCND_4_0'),
    'https://creativecommons.org/licenses/by-nc-nd/4.0/',
  );
  assert.equal(
    licenceUrl({ resource: 'https://creativecommons.org/licenses/by/3.0/at/deed.de' }),
    'https://creativecommons.org/licenses/by/3.0/at/',
  );
  assert.equal(licenceUrl({ resource: 'https://www.offenerhaushalt.at/impressum' }), 'https://www.offenerhaushalt.at/impressum');
  assert.equal(licenceUrl(undefined), null);
});

test('Index: eine Zeile nennt Gemeinde, Kennziffer und tote Links', () => {
  const row = rowMaker(places, new Set(['alt.example.at']))(raw);
  assert.deepEqual(
    Object.keys(row),
    COLUMNS.map(([name]) => name),
    'jede Spalte ist beschrieben und umgekehrt',
  );
  assert.deepEqual(
    [row.titel, row.herausgeber, row.herausgeber_original, row.ebene, row.gkz, row.gemeinde, row.land],
    ['Baumkataster Graz', 'Graz', 'Stadt Graz', 'gemeinde', 60101, 'Graz', 'Steiermark'],
  );
  assert.equal(row.art, 'daten');
  assert.deepEqual(
    [row.schlagwoerter, row.themen, row.formate, row.daten_url, row.links_tot],
    [['Baum', 'Umwelt'], ['ENVI'], ['PDF', 'CSV'], 'https://alt.example.at/baum.csv', true],
  );
  const make = rowMaker(places, new Set(['alt.example.at']));
  assert.equal(
    make({ ...raw, distributions: [...raw.distributions, file('https://neu.example.at/baum.csv')] }).links_tot,
    false,
    'eine Adresse geht noch',
  );
  const nameless = (title) => make({ id: 'd', catalog: { id: 'x', title: { de: title } } });
  assert.deepEqual(
    ['Land Kärnten - Public Sector Information', 'Stadt Graz', 'BMLV Harvester'].map((t) => {
      const r = nameless(t);
      return [r.herausgeber, r.land, r.gkz, r.herausgeber_original];
    }),
    [
      ['Land Kärnten', 'Kärnten', null, null],
      ['Graz', 'Steiermark', 60101, null],
      [null, null, null, null],
    ],
    'ohne Herausgeber sagt der Teilkatalog eines Landes oder einer Stadt, wem der Datensatz gehört',
  );
  assert.equal(make({ id: 'b' }).links_tot, null, 'ohne Adresse gibt es nichts zu sagen');
  assert.equal(make({ id: 'c', publisher: { name: 'Gemeinde Mühldorf' } }).gkz, null, 'bei zwei gleichen Namen wird nicht geraten');
  assert.deepEqual(
    ['Land Tirol', 'Bezirkshauptmannschaft Graz', 'Statistik Austria', 'Verein Irgendwas'].map(
      (name) => make({ id: 'd', publisher: { name } }).ebene,
    ),
    ['land', 'bezirk', 'bund', 'weitere'],
  );
});

test('Index: was geschrieben wird, lässt sich gleich wieder lesen', async () => {
  const rows = [{ ...raw, id: 'z' }, raw, { id: 'leer' }].map(rowMaker(places));
  const bytes = toParquet(rows, '2026-12-22');
  const back = await read(bytes);
  assert.deepEqual(
    back.map((r) => r.id),
    ['a1', 'z', 'leer'],
  );
  assert.deepEqual(back[0], { ...rows[1], veroeffentlicht: new Date('2024-02-01'), geaendert: new Date('2025-03-04') });
  assert.deepEqual([back[2].titel, back[2].gkz, back[2].links, back[2].veroeffentlicht], [null, null, [], null]);
  assert.deepEqual(toParquet([...rows].reverse(), '2026-12-22'), bytes, 'die Reihenfolge der Quelle ändert nichts');
});

test('Index: ein neuer Stand kommt in die Liste, die alten bleiben', () => {
  const out = mkdtempSync(join(tmpdir(), 'index-'));
  const old = {
    date: '2025-12-29',
    file: 'datensaetze-2025-12-29.parquet',
    release: 'datensaetze-2025',
    url: 'https://example.org/alt.parquet',
  };
  try {
    const known = [{ ...old, date: '2026-01-05', rows: 0 }, old];
    const snapshot = writeSnapshot([raw, { id: 'leer' }], new Set(['alt.example.at']), '2026-01-05', { out, known });
    const list = JSON.parse(readFileSync(join(out, 'datensaetze.json'), 'utf8'));
    assert.deepEqual(list, [snapshot, old], 'derselbe Tag steht nur einmal darin');
    assert.deepEqual(readdirSync(out).sort(), ['datensaetze-2026-01-05.parquet', 'datensaetze.json']);
    assert.deepEqual(
      [snapshot.rows, snapshot.dead, snapshot.art, snapshot.release],
      [2, 1, { daten: 1, ohne_link: 1 }, 'datensaetze-2026'],
    );
    assert.match(snapshot.url, /^https:\/\/github\.com\/.+\/releases\/download\/datensaetze-2026\/datensaetze-2026-01-05\.parquet$/);

    const html = datasetIndexSection(list);
    assert.doesNotMatch(html, /&amp;(?:#\d+|quot|lt|gt);/, 'die Abfragen lassen sich so kopieren, wie sie dastehen');
    for (const [name] of COLUMNS) assert.ok(html.includes(`<code>${name}</code>`), name);
    assert.ok(html.includes('ANTI JOIN') && html.includes(old.url));
    assert.ok(!datasetIndexSection([snapshot]).includes('ANTI JOIN'), 'ein einziger Stand lässt sich mit nichts vergleichen');
  } finally {
    rmSync(out, { recursive: true });
  }
});

test('Index: fällig ist er ohne Stand oder nach sieben Tagen', () => {
  const now = new Date('2026-12-30T03:17:00Z');
  assert.deepEqual(
    [[], [{ date: '2026-12-23' }], [{ date: '2026-12-24' }]].map((list) => snapshotDue(list, now)),
    [true, true, false],
  );
});
