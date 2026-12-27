import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { CATALOG, readJson } from '../scripts/lib.mjs';
import { figuresOf, loadFigures, parseBudget, parseFigures, parseHistory, prepare, standouts } from '../scripts/kennzahlen.mjs';

const orte = readJson(join(CATALOG, 'orte.json'));
const ready = loadFigures(orte);
const of = (code) =>
  figuresOf(
    orte.places.find((p) => p.code === code),
    ready,
  );
const row = (f, id) => f.rows.find((r) => r.id === id);

test('the files are read by column name, only the newest year', () => {
  const head =
    'JAHR;GCD;GEM_NAME;BEV_ABSOLUT;BEV_UNTER15;BEV_UEBER65;AUSL_STAATSB;EWTQ_15BIS64;ALQ_15PLUS;EDU_15_SEK;EDU_15_TER;AUSPENDLER;PHH;HH_SIZE';
  const f = parseFigures(`${head}\n2023;10101;A;1;1;1;1;1;1;1;1;1;1;1\n2024;10101;A;100;13,8;18,2;9,4;70,9;4,3;59,5;18,7;43,6;50;2,15\n`);
  assert.deepEqual(f, { year: 2024, places: { 10101: [100, 13.8, 18.2, 9.4, 70.9, 18.7, 43.6, 50, 2.15] } });
  assert.throws(() => parseFigures('JAHR;GCD\n2024;1'), /fehlt/);
  // No debt is a value, an empty field is not.
  assert.deepEqual(parseBudget('C-A10-0;C-C41-2;F-EINWOHNER;F-SCHU_SUMME\nA10-2018;1;5;5\nA10-2019;10101;10;0\nA10-2019;10102;10;\n'), {
    year: 2019,
    places: { 10101: [10, 0] },
  });
  assert.equal(parseHistory('C-GRGEMAKT-0;C-H88-0;F-ISIS-1\nGRGEMAKT-10101;H88-14;7\nGRGEMAKT-0;H88-14;9\n').places[10101][13], 7);
});

test('district and state are weighted by people, not averaged over municipalities', () => {
  const places = [
    ['40101', 900],
    ['40102', 100],
  ].map(([code, population]) => ({ code, population, name: code, state: 'Oberösterreich', district: 'X' }));
  const history = Object.fromEntries(places.map((p) => [p.code, Array(15).fill(p.population / 2)]));
  const small = prepare(
    {
      year: 2024,
      budget_year: 2019,
      population_year: 2026,
      history,
      figures: { 40101: [900, 10, 20, 0, 80, 10, 50, 400, 2], 40102: [100, 20, 20, 0, 80, 10, 50, 100, 1] },
      budget: { 40101: [900, 9000], 40102: [100, 0] },
    },
    places,
  );
  const f = figuresOf(places[0], small);
  assert.equal(row(f, 'unter15').state, 11);
  assert.equal(row(f, 'haushalt').district, 1.8);
  assert.equal(row(f, 'schulden').state, 9);
  assert.equal(row(f, 'wachstum').value, 100);
  assert.equal(row(figuresOf(places[1], small), 'schulden').value, 0);
});

test('real places: merged municipalities, statutory cities and Vienna', () => {
  assert.equal(row(of('41605'), 'schulden').value, 449);
  // Merged in 2025, the files know only the predecessors.
  const merged = of('62280');
  assert.equal(merged.rows.length, 9);
  assert.equal(merged.history.length, 16);
  assert.deepEqual(
    of('40101').columns.map((c) => c.key),
    ['state'],
  );
  assert.deepEqual(
    of('90001').columns.map((c) => c.key),
    ['austria'],
  );
  assert.equal(row(of('90201'), 'schulden'), undefined);
  assert.ok(row(of('90001'), 'schulden').value > 1000);
  for (const p of orte.places) {
    const f = figuresOf(p, ready);
    assert.ok(f.rows.length >= 8, p.name);
    for (const r of f.rows)
      for (const c of ['value', ...f.columns.map((x) => x.key)]) assert.ok(Number.isFinite(r[c]), `${p.name} ${r.id} ${c}`);
  }
});

test('only what is clearly unusual stands out', () => {
  const r = (id, lower, higher) => ({ id, label: id, lower, higher, compared: 101 });
  assert.deepEqual(
    standouts([r('a', 95, 5), r('b', 50, 50), r('c', 0, 100)]).map((s) => [s.id, s.more, s.share]),
    [
      ['c', false, 1],
      ['a', true, 0.95],
    ],
  );
});
