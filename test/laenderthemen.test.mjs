import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { byState, topicFor } from '../mcp/laender.mjs';
import { STATES } from '../mcp/orte.mjs';
import { loadTopics, topicErrors } from '../scripts/laenderthemen.mjs';
import { ROOT } from '../scripts/lib.mjs';
import { builtWith } from '../scripts/seiten/gebaut.mjs';
import { KIT, mapKitPage } from '../scripts/seiten/karte-bauen.mjs';
import { topicIndex, topicPage } from '../scripts/seiten/laender.mjs';

const topics = loadTopics();

test('Länderthemen: vollständig, und Fehler werden benannt', () => {
  assert.deepEqual(topicErrors(topics), []);
  const [good] = structuredClone(topics);
  const broken = (change) => {
    const t = structuredClone(good);
    change(t);
    return topicErrors([t]).join('\n');
  };
  assert.match(
    broken((t) => delete t.states.Wien),
    /Wien fehlt/,
  );
  assert.match(
    broken((t) => (t.states.Burgenland.status = 'data')),
    /Burgenland: status und sources passen nicht/,
  );
  assert.match(
    broken((t) => (t.states.Tirol.sources[0].url = 'http://10.0.0.1/x')),
    /Tirol: url ist keine öffentliche/,
  );
  assert.match(
    broken((t) => (t.search = ['Ärzte'])),
    /ohne Umlaute/,
  );
  assert.match(topicErrors([good, good]).join('\n'), /doppelt/);
});

test('Länderthemen: Die Suche erkennt das Thema und antwortet für das gefragte Land', () => {
  const id = (query) => topicFor(query, topics)?.id;
  assert.equal(id('Kindergärten im Burgenland'), 'kindergaerten');
  assert.equal(id('Zahnärzte'), 'aerzte');
  assert.equal(id('Hochwasserzonen'), 'hochwasser');
  assert.equal(id('traffic counts Vienna'), 'verkehrszaehlung');
  assert.equal(id('Bäume'), undefined);
  assert.equal(byState('Bäume', null, topics), undefined);
  assert.equal(byState('Kindergarten', null), undefined, 'without the file the search goes on');

  const none = byState('Kindergarten', { land: 'Burgenland' }, topics);
  assert.equal(none.status, 'nothing found on data.gv.at');
  assert.ok(none.published_elsewhere.includes('Wien') && none.nationwide.length && !none.sources);
  const own = byState('Kindergarten', { land: 'Steiermark' }, topics);
  assert.ok(own.sources[0].url.endsWith('.zip') && !own.nationwide && !own.published_elsewhere);
  const all = byState('Verkehrszählung', null, topics);
  assert.equal(all.published.length + all.partly.length + all.nothing_found.length, STATES.length);
});

test('Länderthemen: Seiten nennen alle Länder und maskieren fremde Texte', () => {
  const t = structuredClone(topics[0]);
  t.states.Wien.sources[0].title = '<script>x</script>';
  const html = topicPage(t);
  for (const land of STATES) assert.ok(html.includes(`<b>${land}</b>`), land);
  assert.ok(!html.includes('<script>x') && html.includes('&lt;script&gt;x'));
  assert.ok(topics.every((x) => topicIndex(topics).includes(`href="${x.id}/"`)));
});

test('Karte bauen: jede Datei ist da und steht auf der Seite', () => {
  const code = (file) => readFileSync(join(ROOT, 'beispiele', 'karte', file), 'utf8');
  const html = mapKitPage([], code);
  for (const { file } of KIT) assert.ok(html.includes(`href="${file}"`) && code(file).length > 500, file);
});

test('Gebaut mit: Anwendungen bei ihrer Quelle, jede nur einmal, ohne die toten', () => {
  const source = (id) => ({ id, name: id, type: 'api', status: { state: 'live' } });
  const app = (id, builds_on, state = 'live', score = 1) => ({
    id,
    name: id,
    type: 'project',
    summary: 'x',
    builds_on,
    status: { state },
    score,
  });
  const { projects, sources } = builtWith([
    source('a'),
    source('b'),
    app('p', ['a', 'b']),
    app('q', ['a'], 'live', 9),
    app('r', ['a'], 'down'),
    app('s', ['p']),
  ]);
  assert.equal(projects, 3);
  assert.deepEqual(
    sources.map((s) => [s.entry.id, s.count, s.best.map((p) => p.id)]),
    [
      ['a', 2, ['q']],
      ['b', 1, ['p']],
    ],
  );
});
