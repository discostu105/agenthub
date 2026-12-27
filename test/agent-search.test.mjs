// The search agents use, measured with the questions they ask.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { ROOT, CATALOG, loadEntries, readJson } from '../scripts/lib.mjs';
import { assemble } from '../scripts/katalog.mjs';
import { buildIndex, createSearch, stem } from '../mcp/search.mjs';

const items = assemble(
  loadEntries().map((l) => l.entry),
  {},
  readJson(join(CATALOG, 'metrics.json'), {}),
);
const resources = items.flatMap((e) =>
  (readJson(join(CATALOG, 'details', `${e.id}.json`), {}).resources ?? []).map((r) => [e.id, r.kind, r.name ?? '', r.title ?? '']),
);
const engine = createSearch(JSON.parse(JSON.stringify(buildIndex(items, resources, readJson(join(ROOT, 'geo', 'places.json'))))));
const ids = (query, more = {}) => engine.entries({ query, limit: 5, ...more }).map((h) => h.doc.id);

const questions = readJson(join(ROOT, 'test', 'fixtures', 'questions.json'));
// The catalog grows every day, so a single question may slip without stopping the daily update.
test('at least nine of ten questions find their source among the first three', (t) => {
  const all = [...questions.tuned, ...questions.holdout];
  const missed = all
    .map(([question, wanted]) => ({ question, wanted, got: ids(question).slice(0, 3) }))
    .filter(({ wanted, got }) => !got.some((id) => wanted.includes(id)));
  for (const { question, wanted, got } of missed)
    t.diagnostic(`missed "${question}": wanted ${wanted.join(' or ')}, got ${got.join(', ') || 'nothing'}`);
  assert.ok(missed.length <= all.length * 0.1, missed.map((m) => m.question).join('; '));
});

test('a place keeps nationwide sources and drops other states', () => {
  const lands = engine.entries({ query: 'geodaten karten Tirol', limit: 5 }).map((h) => h.doc.land);
  assert.equal(lands[0], 'Tirol');
  assert.ok(
    lands.every((l) => l === 'Tirol' || l === 'AT'),
    lands.join(),
  );
});

test('filters, empty and hopeless questions', () => {
  assert.ok(engine.entries({ query: 'wetter', type: 'project' }).every((h) => h.doc.type === 'project'));
  assert.ok(engine.entries({ query: 'firma', auth: 'none' }).every((h) => h.doc.auth === 'none'));
  assert.equal(engine.entries({ limit: 7 }).length, 7);
  assert.deepEqual(ids('qqqxyz'), []);
  assert.equal(engine.entries({ query: 'Vienna' })[0].doc.land, 'Wien');
});

test('endings are cut the same way for singular and plural', () => {
  for (const [a, b] of [
    ['company', 'companies'],
    ['price', 'prices'],
    ['Gesetz', 'Gesetze'],
    ['law', 'laws'],
    ['departure', 'departures'],
  ])
    assert.equal(stem(a.toLowerCase()), stem(b.toLowerCase()), a);
});
