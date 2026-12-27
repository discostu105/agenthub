import test from 'node:test';
import assert from 'node:assert/strict';
import { loadEntries } from '../scripts/lib.mjs';
import { loadRecipes, recipeErrors, exampleCall, judge, publishedCalls, readText, settled, guideMarkdown } from '../scripts/recipes.mjs';

const call = {
  name: 'x',
  url: 'https://a.at/{art}?q={wort}',
  params: { art: { hint: 'h', example: 'ä b' }, wort: { hint: 'h', example: "n='1'&x" } },
  returns: { a: 'b' },
  expect: ['a.0.b'],
};

test('all recipes are complete and belong to an entry', () => {
  assert.deepEqual(recipeErrors(loadRecipes(), new Set(loadEntries().map((l) => l.entry.id))), []);
});

test('mistakes in a recipe are named', () => {
  const errors = (c, id = 'x') => recipeErrors({ [id]: { calls: [{ ...call, ...c }] } }, new Set(['x'])).join('; ');
  assert.equal(errors({}), '');
  assert.match(errors({}, 'y'), /kein Eintrag/);
  assert.match(errors({ params: {} }), /\{art\} braucht/);
  assert.match(errors({ url: 'https://a.at/{art}' }), /wort kommt in der Adresse nicht vor/);
  assert.match(errors({ url: 'http://a.at/{art}{wort}' }), /keine öffentliche/);
  assert.match(errors({ expect: undefined }), /expect/);
  assert.match(errors({ params: { ...call.params, art: { hint: 'h', example: 'a', values: ['b'] } } }), /nicht in values/);
});

test('example values are encoded, also inside a JSON body', () => {
  assert.equal(exampleCall(call).url, "https://a.at/%C3%A4%20b?q=n%3D'1'%26x");
  const post = exampleCall({ method: 'POST', url: 'https://a.at/', body: '{"q":["{wort}"]}', params: { wort: { example: 'a"b' } } });
  assert.deepEqual(JSON.parse(post.body), { q: ['a"b'] });
});

test('an answer is judged by its content', () => {
  const ok = { status: 200, type: 'application/json', body: '{"a":[{"b":null}]}' };
  assert.equal(judge(call, ok), null);
  assert.equal(judge(call, { ...ok, status: 503 }), 'HTTP 503');
  assert.equal(judge(call, { ...ok, body: '{"a":[]}' }), 'Feld fehlt: a.0.b');
  assert.equal(judge(call, { ...ok, body: '<html>' }), 'Antwort ist kein JSON');
  assert.equal(judge({ expect: [] }, { ...ok, body: '{"error":{"code":400}}' }), 'Antwort meldet einen Fehler');
  assert.equal(judge({ expect_text: '<obs' }, { ...ok, body: '<obs v="1"/>' }), null);
  assert.equal(judge({ expect_type: 'image/' }, { ...ok, type: 'text/html' }), 'Inhaltstyp text/html');
});

test('a failed test is published as such', () => {
  const [c] = publishedCalls({ calls: [call] }, { x: { ok: false, checked: '2026-12-21', problem: 'HTTP 500' } });
  assert.deepEqual([c.works, c.problem, c.method], [false, 'HTTP 500', 'GET']);
});

test('a guide as Markdown carries call, example, pitfalls and licence', () => {
  const calls = publishedCalls(
    { calls: [call, { ...call, name: 'y', method: 'POST', body: '{"q":"{wort}"}' }] },
    { x: { ok: true, checked: '2026-12-22T03:00:00Z' }, y: { ok: false, checked: '2026-12-22T03:00:00Z', problem: 'HTTP 500' } },
  );
  const md = guideMarkdown(
    {
      name: 'Dienst',
      summary: 'Text.',
      provider: { name: 'Stelle' },
      access: { auth: 'none', license: 'CC BY 4.0' },
      urls: { home: 'https://a.at/' },
      calls,
      pitfalls: ['Obacht.'],
    },
    'https://x/e/a/',
  );
  for (const part of [
    '# Dienst: Kurzanleitung',
    '- Zugang: ohne Anmeldung',
    '- Lizenz: CC BY 4.0',
    '- Obacht.',
    'GET https://a.at/{art}?q={wort}',
    '<https://a.at/%C3%A4%20b?',
    '{"q":"{wort}"}',
    'zuletzt getestet am 2026-12-22',
    'fehlgeschlagen (HTTP 500)',
  ])
    assert.ok(md.includes(part), part);
  assert.ok(!md.includes('undefined') && !md.includes('Dokumentation'));
});

test('a large answer is cut off by its real size', async () => {
  assert.equal(await readText(new Response('grüß'), 10), 'grüß');
  assert.equal(await readText(new Response('x'.repeat(11)), 10), null);
  assert.equal(await readText(new Response(null)), '');
});

test('one failed connection does not mark a call as broken, a wrong answer does', () => {
  const failed = (problem, last_ok) => settled({ ok: false, checked: '2026-12-21T03:00:00Z', problem, last_ok });
  assert.deepEqual(failed('nicht erreichbar', '2026-12-20T03:00:00Z'), { ok: true, checked: '2026-12-20T03:00:00Z' });
  assert.equal(failed('HTTP 503', '2026-12-20T03:00:00Z').ok, true);
  assert.equal(failed('nicht erreichbar', '2026-12-17T03:00:00Z').ok, false);
  assert.equal(failed('nicht erreichbar', null).ok, false);
  assert.equal(failed('HTTP 404', '2026-12-20T03:00:00Z').ok, false);
  assert.equal(failed('Feld fehlt: a', '2026-12-20T03:00:00Z').ok, false);
  assert.equal(settled(undefined), undefined);
});
