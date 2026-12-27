import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { CATALOG, loadEntries, readJson } from '../scripts/lib.mjs';
import { condense, covers, fill, loadPlaceData, placeFinder, rowPattern } from '../scripts/gemeinden.mjs';
import { findPlaces, placesIn, toNames } from '../site/orte.js';
import { commandFor, peersOf, placeData, placeSlugs, spans } from '../scripts/seiten/orte.mjs';

const orte = readJson(join(CATALOG, 'orte.json'));
const data = readJson(join(CATALOG, 'gemeinde-daten.json'));
const definitions = loadPlaceData();
const slugs = placeSlugs(orte.places);
const place = (code) => orte.places.find((p) => p.code === code);
const view = (code, over = {}) => placeData(place(code), { orte, data: { ...data, ...over }, definitions, slugs, items: [] });

test('publishers are assigned to the right municipality or to none', () => {
  const find = placeFinder(orte.places);
  assert.equal(find('Gemeinde Engerwitzdorf'), '41605');
  assert.equal(find('Gemeinde Sankt Gilgen'), find('Gemeinde St.Gilgen'));
  assert.ok(find('Gemeinde Sankt Gilgen'));
  assert.equal(find('Stadt Wien'), '90001');
  assert.equal(find('Bezirkshauptmannschaft Mistelbach'), null);
  assert.equal(find('Land Tirol'), null);
  // Names that exist twice
  assert.equal(find('Gemeinde Krumbach', 'Rechnungsabschluss Krumbach 2020 (Gemeinde)'), null);
  assert.equal(find('Gemeinde Krumbach', '', ['https://vrv97.offenerhaushalt.at/data/download/32315_2006_STA_RA']), '32315');
  assert.equal(find('80221 Krumbach'), '80221');
  assert.equal(find('Gemeinde Warth', 'Rechnungsabschluss Warth (NÖ) 2024 (Gemeinde)'), '31843');
  assert.equal(find('Warth (Vbg.)', 'Voranschlag 2024 (Gemeinde)'), '80239');
});

test('yearly datasets become one line, dead files are told apart', () => {
  const d = (id, title, urls = ['https://x.at/a'], modified = '2025-01-01') => ({ id, title, urls, modified, theme: 'GOVE' });
  const r = condense(
    [
      d('1', 'Rechnungsabschluss Navis 2019 (Statistik Austria)', ['https://tot.at/1']),
      d('2', 'Rechnungsabschluss Navis 2020 (Gemeinde)'),
      d('3', 'Rechnungsabschluss Navis 2020 (Statistik Austria)', ['https://tot.at/2']),
      d('4', 'Voranschlag Navis 2026 (Gemeinde)'),
      d('5', 'Hundeabgabe 2023'),
      d('6', 'Hundeabgabe 2024'),
      d('7', 'Budget 2003-2012'),
      d('8', 'Budget 2013-2019'),
      d('9', 'Spielplätze'),
    ],
    new Set(['tot.at']),
  );
  assert.equal(r.total, 9);
  assert.deepEqual(r.finance, { result: { live: [2020], dead: [2019] }, plan: { live: [2026], dead: [] } });
  assert.deepEqual(
    r.other.find((o) => o.title === 'Hundeabgabe'),
    { id: '6', title: 'Hundeabgabe', theme: 'GOVE', modified: '2025-01-01', from: 2023, to: 2024, n: 2 },
  );
  assert.deepEqual(r.other.map((o) => o.title).sort(), ['Budget 2003-2012', 'Budget 2013-2019', 'Hundeabgabe', 'Spielplätze']);
});

test('the definitions fit together', () => {
  const ids = new Set(definitions.sources.map((s) => s.id)),
    themes = new Set(definitions.themes.map((t) => t.id)),
    entries = new Set(loadEntries().map((l) => l.entry.id));
  assert.equal(ids.size, definitions.sources.length);
  for (const s of definitions.sources) {
    assert.ok(themes.has(s.theme) && entries.has(s.entry) && s.name && s.text, s.id);
    assert.ok(s.row ? s.row.includes('{code}') && s.size : s.expect || s.type, s.id);
    for (const p of [place('41605'), place('90001'), place('90201')]) assert.ok(!/[{}'\s]/.test(fill(s, p, orte)), s.id);
  }
  for (const q of definitions.questions) for (const id of q.needs) assert.ok(ids.has(id), `${q.text}: ${id}`);
  for (const t of Object.values(definitions.categories)) assert.ok(themes.has(t), t);
});

test('a source shows only where it has data', () => {
  const budget = definitions.sources.find((s) => s.id === 'haushalt');
  // The file files the whole city under the code of the first district.
  assert.ok(!covers(budget, place('90101')) && covers(budget, place('90001')));
  assert.match(rowPattern(budget, place('90001')), /90101/);
  assert.ok(!covers(budget, place('41605'), new Set(['41605'])));
  const without = view('70333', { missing: { ...data.missing, schueler: ['70333'] } });
  assert.ok(!without.sources.some((s) => s.id === 'schueler'));
  assert.ok(!without.questions.some((q) => q.sources.includes('schueler')));
});

test('every place gets its own address and complete questions', () => {
  assert.equal(new Set(slugs.values()).size, orte.places.length);
  assert.equal(slugs.get('80221'), 'krumbach-vorarlberg');
  for (const p of orte.places) {
    const d = view(p.code);
    assert.ok(d.sources.length >= 8 && d.questions.length >= 3, p.name);
    for (const q of d.questions)
      assert.ok(q.prompt.includes(p.name) && !/\{name\}|\{code\}|undefined/.test(q.prompt), `${p.name}: ${q.question}`);
  }
  const peers = peersOf(place('41605'), orte.places);
  assert.equal(peers.length, 5);
  assert.ok(peers.every((o) => o.code[0] === '4' && o.code !== '41605' && Math.abs(o.population - 9093) < 1500));
});

test('years and commands read well', () => {
  assert.equal(spans([2004, 2005, 2006, 2008]), '2004–2006, 2008');
  assert.equal(commandFor('https://x.at/a.csv', '^A;70333;'), "curl -s 'https://x.at/a.csv' | sed -nE -e 1p -e '/^A;70333;/p'");
  assert.ok(!commandFor('https://x.at/a.csv', 'A', true).includes('1p'));
});

test('the catalog search leads to the municipality', () => {
  const list = toNames(orte.places.map((p) => [p.name, slugs.get(p.code), p.state, p.population]));
  const hits = (q) => placesIn(list, q).map((p) => p.name);
  assert.deepEqual(hits('engerwitzdorf'), ['Engerwitzdorf']);
  assert.deepEqual(hits('engerwitz'), ['Engerwitzdorf']);
  assert.deepEqual(hits('Budget Engerwitzdorf'), ['Engerwitzdorf']);
  assert.deepEqual(hits('Hart bei Graz'), ['Hart bei Graz']);
  assert.deepEqual(hits('Krumbach'), ['Krumbach', 'Krumbach']);
  assert.deepEqual(hits('leopoldstadt'), ['Wien-Leopoldstadt']);
  assert.deepEqual(hits('Sankt Pölten'), hits('st. poelten'));
  assert.deepEqual(hits('wetter'), []);
  assert.deepEqual(hits(''), []);
  assert.equal(findPlaces(list, 'Graz')[0].name, 'Graz');
});
