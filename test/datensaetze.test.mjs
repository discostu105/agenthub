import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parquetReadObjects } from 'hyparquet';
import { COLUMNS, day, decompressors, filesOf, formatName, indexInfo, licenceUrl, mainFile, rowMaker, toParquet, writeIndex } from '../scripts/datensaetze.mjs';
import { datasetIndexSection } from '../scripts/build.mjs';

const places = [
  { code: '60101', name: 'Graz', state: 'Steiermark' },
  { code: '20919', name: 'Mühldorf', state: 'Kärnten' },
  { code: '31326', name: 'Mühldorf', state: 'Niederösterreich' },
];
const file = (url, label) => ({ access_url: [url], ...(label ? { format: { label } } : {}) });
const raw = {
  id: 'a1', title: { de: 'Baumkataster <b>Graz</b>' }, description: { de: 'Alle Bäume' }, publisher: { name: 'Stadt Graz' }, catalog: { id: 'graz' },
  keywords: [{ label: 'Baum' }, { label: 'Baum' }, { label: 'Umwelt' }], categories: [{ id: 'ENVI' }], issued: '2024-02-01T10:00:00.123456Z', modified: '_2025-03-04',
  distributions: [{ ...file('https://alt.example.at/info.pdf', 'PDF'), license: { resource: 'http://creativecommons.org/licenses/by/4.0/deed.de' } }, file('https://alt.example.at/baum.csv')],
};
const read = (bytes) => parquetReadObjects({ file: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), compressors: decompressors });

test('Index: Formate heißen überall gleich, ein fehlendes kommt aus der Adresse', () => {
  assert.deepEqual(['CSV', '.pdf', 'Esri Shape', 'csv (wfs)', 'kml (WMS)', 'GeoPackage'].map((l) => formatName(l)), ['CSV', 'PDF', 'SHP', 'CSV', 'KML', 'GPKG']);
  assert.equal(formatName(undefined, 'https://x.at/daten.ZIP?v=1'), 'ZIP');
  assert.equal(formatName('', 'https://x.at/export.php?format=csv'), null, 'eine Programmendung ist kein Format');
  assert.equal(formatName(undefined, 'https://x.at/daten'), null);
});

test('Index: jede Adresse zählt einmal, das Format darf nachkommen', () => {
  assert.deepEqual(filesOf({ distributions: [{ access_url: ['https://x.at/1'], download_url: 'https://x.at/1' }, file('https://x.at/1', 'CSV'), file('http://10.0.0.1/geheim.csv', 'CSV'), file(' https://x.at/2 ', 'JSON')] }),
    [{ url: 'https://x.at/1', format: 'CSV' }, { url: 'https://x.at/2', format: 'JSON' }]);
  assert.deepEqual(filesOf({}), []);
});

test('Index: die Datei mit den Daten ist keine Codeliste, kein Beiwerk und wenn möglich kein Dokument', () => {
  const pick = (...list) => mainFile(list.map(([url, format]) => ({ url, format })));
  const base = 'https://data.statistik.gv.at/data/OGD_x_1';
  assert.equal(pick([`${base}_C-A10-0.csv`, 'CSV'], [`${base}_HEADER.csv`, 'CSV'], [`${base}.csv`, 'CSV']), `${base}.csv`);
  assert.equal(pick([`${base}_C-A10-0.csv`, 'CSV'], [`${base}_HEADER.csv`, 'CSV']), null, 'nur Codelisten: lieber nichts als das Falsche');
  assert.equal(pick(['a.pdf', 'PDF'], ['karte', 'WMS'], ['a.geojson', 'GEOJSON']), 'a.geojson');
  assert.equal(pick(['a.shx', 'SHX'], ['a.shp', 'SHP']), 'a.shp');
  assert.equal(pick(['a.pdf', 'PDF'], ['b.pdf', 'PDF']), 'a.pdf', 'ein Dokument ist besser als nichts');
  assert.equal(pick(), null);
});

test('Index: Tage und Lizenzen in einer Schreibweise', () => {
  assert.equal(day('_2025-03-04').toISOString(), '2025-03-04T00:00:00.000Z');
  for (const bad of [null, '', '2025', '2025-02-30', '2025-13-01']) assert.equal(day(bad), null, String(bad));
  const by4 = 'https://creativecommons.org/licenses/by/4.0/';
  for (const same of [by4, 'http://creativecommons.org/licenses/by/4.0', `${by4}deed.de`, `${by4}legalcode`, 'http://publications.europa.eu/resource/authority/licence/CC_BY_4_0']) assert.equal(licenceUrl({ resource: same }), by4, same);
  assert.equal(licenceUrl('http://publications.europa.eu/resource/authority/licence/CC_BYNCND_4_0'), 'https://creativecommons.org/licenses/by-nc-nd/4.0/');
  assert.equal(licenceUrl({ resource: 'https://creativecommons.org/licenses/by/3.0/at/deed.de' }), 'https://creativecommons.org/licenses/by/3.0/at/');
  assert.equal(licenceUrl({ resource: 'https://www.offenerhaushalt.at/impressum' }), 'https://www.offenerhaushalt.at/impressum');
  assert.equal(licenceUrl(undefined), null);
});

test('Index: eine Zeile nennt Gemeinde, Kennziffer und tote Links', () => {
  const row = rowMaker(places, new Set(['alt.example.at']))(raw);
  assert.deepEqual(Object.keys(row), COLUMNS.map(([name]) => name), 'jede Spalte ist beschrieben und umgekehrt');
  assert.deepEqual([row.titel, row.herausgeber, row.herausgeber_original, row.ebene, row.gkz, row.gemeinde, row.land], ['Baumkataster Graz', 'Graz', 'Stadt Graz', 'gemeinde', 60101, 'Graz', 'Steiermark']);
  assert.deepEqual([row.schlagwoerter, row.themen, row.formate, row.daten_url, row.links_tot], [['Baum', 'Umwelt'], ['ENVI'], ['PDF', 'CSV'], 'https://alt.example.at/baum.csv', true]);
  const make = rowMaker(places, new Set(['alt.example.at']));
  assert.equal(make({ ...raw, distributions: [...raw.distributions, file('https://neu.example.at/baum.csv')] }).links_tot, false, 'eine Adresse geht noch');
  assert.equal(make({ id: 'b' }).links_tot, null, 'ohne Adresse gibt es nichts zu sagen');
  assert.equal(make({ id: 'c', publisher: { name: 'Gemeinde Mühldorf' } }).gkz, null, 'bei zwei gleichen Namen wird nicht geraten');
  assert.deepEqual(['Land Tirol', 'Bezirkshauptmannschaft Graz', 'Statistik Austria', 'Verein Irgendwas'].map((name) => make({ id: 'd', publisher: { name } }).ebene), ['land', 'bezirk', 'bund', 'weitere']);
});

test('Index: was geschrieben wird, lässt sich gleich wieder lesen', async () => {
  const rows = [{ ...raw, id: 'z' }, raw, { id: 'leer' }].map(rowMaker(places));
  const bytes = toParquet(rows, '2026-12-22');
  const back = await read(bytes);
  assert.deepEqual(back.map((r) => r.id), ['a1', 'z', 'leer']);
  assert.deepEqual(back[0], { ...rows[1], veroeffentlicht: new Date('2024-02-01'), geaendert: new Date('2025-03-04') });
  assert.deepEqual([back[2].titel, back[2].gkz, back[2].links, back[2].veroeffentlicht], [null, null, [], null]);
  assert.deepEqual(toParquet([...rows].reverse(), '2026-12-22'), bytes, 'die Reihenfolge der Quelle ändert nichts');
});

test('Index: Datei trägt ihren Stand, fehlt sie, ist das kein Fehler', () => {
  const dir = mkdtempSync(join(tmpdir(), 'index-'));
  try {
    const path = join(dir, 'neu', 'datensaetze.parquet');
    assert.equal(indexInfo(path), null);
    writeIndex([raw], new Set(), '2026-12-22', path);
    const info = indexInfo(path);
    assert.deepEqual([info.rows, info.date], [1, '2026-12-22']);
    assert.deepEqual(readdirSync(join(dir, 'neu')), ['datensaetze.parquet'], 'keine halbe Datei bleibt liegen');
    const html = datasetIndexSection(info);
    assert.doesNotMatch(html, /&amp;(?:#\d+|quot|lt|gt);/, 'die Abfragen lassen sich so kopieren, wie sie dastehen');
    for (const [name] of COLUMNS) assert.ok(html.includes(`<code>${name}</code>`), name);
  } finally { rmSync(dir, { recursive: true }); }
});
