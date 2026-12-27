// The parts of the daily run that decide what happens when something fails.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT } from '../scripts/lib.mjs';
import { fetchWithTimeout, readHead } from '../scripts/net.mjs';
import { settle } from '../scripts/describe.mjs';
import { STEPS, runSteps } from '../scripts/update.mjs';
import worker from '../mcp/worker.mjs';

// Sends the headers and the start of a page, then nothing more.
async function stalling(t) {
  const server = createServer((_, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.write('<title>404 nicht gefunden</title>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${server.address().port}/`;
}

test('Netz: das Zeitlimit gilt auch für den Inhalt', { timeout: 5000 }, async (t) => {
  const res = await fetchWithTimeout(await stalling(t), {}, 300);
  assert.equal(res.status, 200);
  await assert.rejects(res.text(), { name: 'TimeoutError' });
});

test('Netz: vom Seitenanfang zählt, was vor dem Abbruch da war', { timeout: 5000 }, async (t) => {
  assert.match(await readHead(await fetchWithTimeout(await stalling(t), {}, 300)), /nicht gefunden/);
  assert.equal(await readHead(new Response('grüße'), 3), 'grü');
  assert.equal(await readHead(new Response(null)), '');
});

const layer = (name) => ({ kind: 'layer', name });
const reading = (fetched, sources, names) => ({ fetched, sources: sources.map((ok) => ({ ok })), resources: names.map(layer) });
const names = (r) => r.resources.map((x) => x.name);

test('Beschreibungen: fällt eine von zwei Quellen aus, verschwindet nichts', () => {
  const before = reading('2026-12-01T00:00:00Z', [true, true], ['a', 'b', 'c']);
  assert.equal(
    settle(before, reading('2026-12-09T00:00:00Z', [true, false], ['a']), true),
    null,
    'alter Stand bleibt, der nächste Lauf versucht es wieder',
  );
  const later = settle(before, reading('2026-12-16T00:00:00Z', [true, false], ['a', 'd']), true);
  assert.deepEqual(names(later), ['a', 'd', 'b', 'c'], 'nach zwei Wochen zählt das Neue, das Fehlende wird übernommen');
});

test('Beschreibungen: vollständige und erste Abrufe werden übernommen, leere Ausfälle nicht', () => {
  const before = reading('2026-12-01T00:00:00Z', [true], ['a', 'b']);
  assert.deepEqual(names(settle(before, reading('2026-12-09T00:00:00Z', [true], ['a']), true)), ['a']);
  assert.equal(settle(before, reading('2027-03-01T00:00:00Z', [false], []), true), null);
  assert.deepEqual(names(settle(null, reading('2026-12-09T00:00:00Z', [true, false], ['a']), false)), ['a']);
  assert.deepEqual(
    names(settle(before, reading('2026-12-09T00:00:00Z', [true, false], ['x']), false)),
    ['x'],
    'andere Quellen: nichts Altes übernehmen',
  );
});

test('Täglicher Lauf: ein Absturz macht nur den eigenen Schritt rückgängig', (t) => {
  // GitHub would show the warnings of this test as real ones.
  t.mock.method(console, 'log', () => {});
  const dir = mkdtempSync(join(tmpdir(), 'lauf-'));
  const file = join(dir, 'daten.json');
  writeFileSync(file, 'alt');
  const seen = [];
  const run = (name) => {
    if (name === 'validate') return readFileSync(file, 'utf8') === 'ungültig' ? 'Code 1' : null;
    seen.push(name);
    if (name === 'gut') writeFileSync(file, 'neu');
    if (name === 'ungültig') writeFileSync(file, 'ungültig');
    if (name === 'absturz') {
      writeFileSync(file, 'halb');
      writeFileSync(join(dir, 'rest.json'), '');
      return 'beendet mit Code 1';
    }
    return null;
  };
  const failed = runSteps(['gut', 'absturz', 'ungültig', 'danach'], { dir, run });
  assert.deepEqual(seen, ['gut', 'absturz', 'ungültig', 'danach']);
  assert.deepEqual(
    failed.map((f) => f.name),
    ['absturz', 'ungültig'],
  );
  assert.equal(readFileSync(file, 'utf8'), 'neu');
  assert.ok(!existsSync(join(dir, 'rest.json')));
  rmSync(dir, { recursive: true });
});

test('Täglicher Lauf: jeder Schritt hat ein Skript', () => {
  for (const name of STEPS) assert.ok(existsSync(join(ROOT, 'scripts', `${name}.mjs`)), name);
});

test('Worker: fehlt der Katalog, kommt trotzdem eine Antwort als JSON', async (t) => {
  t.mock.method(console, 'error', () => {});
  const env = { ASSETS: { fetch: async () => new Response('', { status: 500 }) } };
  for (const path of ['/api/v1/search?q=wetter', '/api/v1/ort?q=Graz']) {
    const res = await worker.fetch(new Request(`https://x${path}`), env, {});
    assert.equal(res.status, 503, path);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.match((await res.json()).error, /Try again/);
  }
});
