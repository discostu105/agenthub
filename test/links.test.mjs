import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import {
  SAMPLE,
  isPublicUrl,
  toDataset,
  hostVerdict,
  linkVerdict,
  callOnce,
  isInternalAddress,
  believe,
  sample,
  report,
} from '../scripts/links.mjs';
import { deadLinksPage } from '../scripts/seiten/tote-links.mjs';

const raw = (id, publisher, ...urls) => ({
  id,
  title: { en: `Titel ${id}` },
  publisher: { name: publisher },
  distributions: urls.map((u) => ({ access_url: [u] })),
});

test('Links: http und https zählen, private Adressen nicht', () => {
  assert.ok(isPublicUrl('http://data.example.at/a.csv'));
  assert.ok(isPublicUrl('https://data.example.at/a.csv'));
  for (const bad of ['http://10.0.0.1/a', 'http://localhost/a', 'ftp://example.at/a', 'C:\\daten.csv', ''])
    assert.equal(isPublicUrl(bad), false, bad);
});

test('Links: jede Adresse eines Datensatzes zählt einmal', () => {
  const d = toDataset({
    id: 'a',
    title: { de: 'Bäume <b>Wien</b>', en: 'Trees' },
    publisher: { name: 'Stadt Wien' },
    distributions: [
      { access_url: ['https://x.at/1'], download_url: 'https://x.at/1' },
      { access_url: [' https://x.at/2 '] },
      { access_url: ['kaputt'] },
      {},
    ],
  });
  assert.deepEqual(d, { id: 'a', title: 'Bäume Wien', publisher: 'Wien', urls: ['https://x.at/1', 'https://x.at/2'] });
  assert.deepEqual(toDataset({ id: 'b' }).urls, []);
});

test('Links: ein Server gilt nur als verschwunden, wenn alle Nameserver das sagen', () => {
  assert.equal(hostVerdict(['weg', 'weg', 'weg']), 'weg');
  assert.equal(hostVerdict(['weg', 'offen', 'weg']), 'offen', 'eine Störung beweist nichts');
  assert.equal(hostVerdict(['weg', 'da']), 'da');
  assert.equal(hostVerdict([]), 'offen');
});

test('Links: nur „nicht gefunden“ und „entfernt“ beweisen einen toten Link', () => {
  assert.deepEqual([200, 304, 404, 410].map(linkVerdict), ['ok', 'ok', 'weg', 'weg']);
  for (const http of [401, 403, 429, 500, 503]) assert.equal(linkVerdict(http), 'offen', String(http));
});

test('Links: „nicht gefunden“ zählt nicht, wenn der Server das auf alles antwortet', () => {
  const only404 = [
    { url: 'a', verdict: 'weg' },
    { url: 'b', verdict: 'offen' },
  ];
  assert.deepEqual(
    believe(only404, 'weg').map((r) => r.verdict),
    ['offen', 'offen'],
    'auch die Startseite fehlt: der Server weist die Prüfung ab',
  );
  assert.deepEqual(
    believe(only404, 'offen').map((r) => r.verdict),
    ['offen', 'offen'],
  );
  assert.deepEqual(
    believe(only404, 'ok').map((r) => r.verdict),
    ['weg', 'offen'],
  );
  const mixed = [
    { url: 'a', verdict: 'weg' },
    { url: 'b', verdict: 'ok' },
  ];
  assert.deepEqual(believe(mixed, 'weg'), mixed, 'andere Links gehen, also ist die Antwort glaubwürdig');
});

test('Links: die Stichprobe ist am selben Tag gleich und wechselt von Lauf zu Lauf', () => {
  const list = Array.from({ length: 200 }, (_, i) => ({ url: `https://x.at/${i}` }));
  const a = sample(list, SAMPLE, '2026-12-21');
  assert.equal(a.length, SAMPLE);
  assert.deepEqual(a, sample([...list].reverse(), SAMPLE, '2026-12-21'));
  assert.notDeepEqual(a, sample(list, SAMPLE, '2026-12-28'));
  assert.equal(sample(list.slice(0, 3), SAMPLE, 'x').length, 3, 'kleine Server werden vollständig geprüft');
});

test('Links: Bericht zählt Datensätze, Links und Server getrennt', () => {
  const datasets = [
    raw('1', 'Gemeinde Kallham', 'https://alt.example.at/1', 'https://alt.example.at/2'),
    raw('2', 'Gemeinde Kallham', 'https://alt.example.at/3', 'https://neu.example.at/3'),
    raw('3', 'Stadt Wien', 'https://neu.example.at/4'),
    raw('4', 'Stadt Wien', 'https://still.example.at/5'),
    raw('5', 'Stadt Wien'),
    raw('6', 'Stadt Wien', 'https://sperre.example.at/6'),
  ].map(toDataset);
  const state = new Map([
    ['alt.example.at', 'weg'],
    ['neu.example.at', 'da'],
    ['still.example.at', 'offen'],
    ['sperre.example.at', 'da'],
  ]);
  const calls = new Map([
    [
      'neu.example.at',
      [
        { url: 'https://neu.example.at/3', dataset: datasets[1], verdict: 'ok' },
        { url: 'https://neu.example.at/4', dataset: datasets[2], verdict: 'weg' },
      ],
    ],
    ['sperre.example.at', [{ url: 'https://sperre.example.at/6', dataset: datasets[5], verdict: 'offen' }]],
  ]);
  const previous = {
    gone: [
      { host: 'alt.example.at', since: '2026-01-05' },
      { host: 'wieder-da.example.at', since: '2026-01-05' },
    ],
  };
  const r = report(datasets, state, calls, previous, '2026-12-21');
  assert.deepEqual([r.datasets, r.with_links, r.links, r.dead_links, r.dead_datasets, r.partly_dead_datasets], [6, 5, 7, 3, 1, 1]);
  assert.deepEqual([r.unchecked_datasets, r.answering_datasets], [2, 2], 'jeder Datensatz mit Links steht in genau einer Gruppe');
  assert.equal(r.dead_datasets + r.unchecked_datasets + r.answering_datasets, r.with_links);
  assert.deepEqual(r.hosts, { total: 4, gone: 1, open: 1 });
  assert.equal(r.gone[0].since, '2026-01-05', 'der erste Fund bleibt stehen');
  assert.deepEqual([r.gone[0].links, r.gone[0].datasets, r.gone[0].publishers, r.gone[0].examples.length], [3, 2, 1, 3]);
  assert.equal(r.dead_publishers, 1);
  assert.deepEqual([r.sampled.links, r.sampled.ok, r.sampled.weg, r.sampled.offen], [3, 1, 1, 1]);
  assert.deepEqual(r.unchecked, [{ host: 'sperre.example.at', links: 1, datasets: 1 }]);
  assert.deepEqual(
    r.sampled.hosts.map((h) => [h.host, h.checked, h.missing, h.examples[0].id]),
    [['neu.example.at', 2, 1, '3']],
  );
  assert.equal(report(datasets, state, calls, null, '2026-12-21').gone[0].since, '2026-12-21');
});

test('Links: die Seite nennt die Zahlen und übernimmt kein fremdes Markup', () => {
  const datasets = [
    { id: 'x"1', title: '<img src=x onerror=alert(1)>', publisher: '<b>Amt</b>', urls: ['https://weg.example.at/1'] },
    { id: '2', title: 'Bäume', publisher: '', urls: ['https://da.example.at/2'] },
    { id: '3', title: 'Leer', publisher: '', urls: [] },
  ];
  const state = new Map([
    ['weg.example.at', 'weg'],
    ['da.example.at', 'da'],
  ]);
  const html = (calls) => deadLinksPage(report(datasets, state, new Map(calls), null, '2026-12-21'));
  const page = html([['da.example.at', [{ url: datasets[1].urls[0], dataset: datasets[1], verdict: 'weg' }]]]);
  assert.match(page, /Bei 1 davon, also 33 Prozent/);
  assert.match(page, /datasets\/x%221"/);
  assert.match(page, /1 von 1/);
  assert.doesNotMatch(page, /<img src=x|<b>Amt/);
  // Nothing missing and nothing refused: those two sections stay away.
  const quiet = html([['da.example.at', [{ url: datasets[1].urls[0], dataset: datasets[1], verdict: 'ok' }]]]);
  assert.doesNotMatch(quiet, /id="stichprobe"|id="offen"/);
});

test('Links: ein Aufruf endet auch, wenn der Server mitten in der Antwort stehen bleibt', async () => {
  const pages = { '/ok': '<title>Bäume</title>', '/weich': '<title>Seite nicht gefunden</title>' };
  const moved = { '/umgezogen': '/ok', '/kreis': '/kreis', '/intern': 'http://router.example.at/' };
  const asked = [];
  const server = createServer((req, res) => {
    if (req.url === '/weg') {
      res.writeHead(404).end();
      return;
    }
    if (moved[req.url]) {
      res.writeHead(302, { location: moved[req.url] }).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    if (pages[req.url]) res.end(pages[req.url]);
    else res.flushHeaders();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const at = (path) =>
    callOnce(`http://127.0.0.1:${server.address().port}${path}`, {
      // Long enough for a busy machine: only /haengt may run into it.
      ms: 2000,
      allowed: async (url) => {
        asked.push(url);
        return url.startsWith('http://127.0.0.1:');
      },
    });
  try {
    assert.deepEqual(await Promise.all(['/ok', '/weich', '/weg', '/haengt'].map(at)), ['ok', 'weg', 'weg', 'offen']);
    assert.deepEqual(await Promise.all(['/umgezogen', '/kreis'].map(at)), ['ok', 'offen']);
    assert.equal(await at('/intern'), 'offen');
    assert.equal(asked.at(-1), 'http://router.example.at/', 'auch das Ziel einer Umleitung wird vorher geprüft');
    assert.equal(await callOnce(`http://127.0.0.1:${server.address().port}/ok`), 'offen', 'ohne Ausnahme wird nichts Internes aufgerufen');
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('Links: Adressen im eigenen Netz werden erkannt', () => {
  for (const ip of [
    '127.0.0.1',
    '10.1.2.3',
    '172.20.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '::1',
    '::ffff:192.168.1.1',
    '::ffff:c0a8:101',
    'fd00::1',
    'fe80::1',
    'kein-ip',
  ])
    assert.ok(isInternalAddress(ip), ip);
  for (const ip of ['194.232.104.150', '172.66.147.243', '192.0.66.2', '2606:4700::6812:1', '2a02:1788::1'])
    assert.equal(isInternalAddress(ip), false, ip);
});
