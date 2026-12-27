import test from 'node:test';
import assert from 'node:assert/strict';
import { Feedback, cleanUrl, missingWords, senderOf } from '../mcp/feedback.mjs';
import { takeSuggestions, sumReports } from '../scripts/feedback.mjs';

test('only public addresses are kept, without anything personal in the query', () => {
  assert.equal(cleanUrl('https://API.example.at/v1?token=abc&mail=x@y.at#z'), 'https://api.example.at/v1');
  for (const bad of [
    'http://a.at/',
    'https://localhost/',
    'https://10.0.0.1/',
    'https://[::1]/',
    'https://u:p@a.at/',
    'https://wiki.corp/',
    'https://a.at:8443/',
    'javascript:alert(1)',
    '',
    null,
    `https://a.at/${'x'.repeat(300)}`,
  ])
    assert.equal(cleanUrl(bad), null, String(bad));
});

test('searches are reduced to single words', () => {
  assert.deepEqual(missingWords('Wo bekomme ich max@muster.at 0664123456 Angelkarten-Preise? Angelkarten-Preise'), [
    'bekomme',
    'ich',
    'angelkarten-preise',
  ]);
  assert.equal(missingWords('eins zwei drei vier fünf sechs sieben acht').length, 6);
  assert.deepEqual(missingWords(undefined), []);
});

test('suggestions: known, queued, rejected and bad addresses are left out, agents get part of the queue', () => {
  const state = {
    entries: [{ urls: { home: 'https://known.at/' } }],
    queue: [{ url: 'https://queued.at/', source: 'github' }],
    pending: [],
    rejected: { 'https://no.at/': { reason: 'x' } },
  };
  const next = takeSuggestions(
    [
      { url: 'https://known.at' },
      { url: 'https://queued.at' },
      { url: 'https://no.at/' },
      { url: 'http://x.at/' },
      { url: 5 },
      { url: 'https://new.at/' },
      { url: 'https://new.at/' },
    ],
    state,
  );
  assert.deepEqual(
    next.slice(1).map((c) => [c.url, c.source]),
    [['https://new.at/', 'agent']],
  );
  assert.equal(
    takeSuggestions(
      Array.from({ length: 80 }, (_, i) => ({ url: `https://s${i}.at/` })),
      state,
    ).length,
    31,
  );
  assert.deepEqual(takeSuggestions('nonsense', state), state.queue);
});

test('reports are summed per entry and checked', () => {
  const day = '2026-12-20';
  assert.deepEqual(
    sumReports(
      [
        { entry: 'a', problem: 'outdated', day, count: 2 },
        { entry: 'a', problem: 'outdated', day: '2026-12-21', count: 1 },
        { entry: 'zz', problem: 'outdated', day, count: 1 },
        { entry: 'a', problem: '<b>', day, count: 1 },
      ],
      new Set(['a']),
    ),
    { a: { last: '2026-12-21', problems: { outdated: 3 } } },
  );
  assert.deepEqual(sumReports(null, new Set()), {});
});

test('an IPv6 network counts as one sender', () => {
  assert.equal(senderOf('2001:db8:1:2:3:4:5:6'), senderOf('2001:db8:1:2:ffff::1'));
  assert.equal(senderOf('2001:db8::1'), '2001:db8:0:0');
  assert.equal(senderOf('2001:db8::1:2:3:4'), senderOf('2001:0DB8:0:0:9:9:9:9'));
  assert.equal(senderOf('2001:db8:0:5::1'), '2001:db8:0:5');
  assert.notEqual(senderOf('2001:db8:0:5::1'), senderOf('2001:db8:0:6::1'));
  assert.equal(senderOf('::1'), '0:0:0:0');
  assert.equal(senderOf('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(senderOf('203.0.113.7'), '203.0.113.7');
  assert.equal(senderOf(null), 'unknown');
});

test('with too many senders new ones are refused, known ones keep their allowance', () => {
  const store = new Feedback({ storage: { sql: { exec() {} } } });
  for (let i = 0; i < 50000; i++) store.allowance('report', `s${i}`, 'd');
  assert.equal(store.allowance('report', 'new', 'd'), 0);
  assert.equal(store.allowance('report', 's1', 'd'), 1);
  assert.equal(store.allowance('report', 'new', 'next day'), 1);
});
