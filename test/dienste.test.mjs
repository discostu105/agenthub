import test from 'node:test';
import assert from 'node:assert/strict';
import { load, clearLiveCache } from '../mcp/live/shared.mjs';
import { reliability, remember, serviceOf, servicesOf, verdict } from '../scripts/dienste.mjs';

test('Dienste: eine Adresse je Kartendienst, sonst je Server, und nur ab 20 Datensätzen', () => {
  assert.equal(serviceOf('https://x.at/geo?service=WFS&typeName=a'), 'https://x.at/geo');
  assert.equal(serviceOf('https://x.at/a/b.csv?v=2'), 'https://x.at');
  assert.equal(serviceOf('kaputt'), undefined);
  const row = (url) => ({ links: [['CSV', url]] });
  const list = [...Array(20).keys()].map((i) => row(`https://x.at/${i}.csv`));
  assert.deepEqual([...servicesOf([...list, row('https://y.at/1.csv'), { links: [] }]).keys()], ['https://x.at']);
});

test('Dienste: zwei Wochen Gedächtnis, Urteil über die letzten fünf Tage', () => {
  let days = remember([{ day: '2026-12-01', tests: 3, failed: 3 }], '2026-12-28', [true, false, false]);
  assert.deepEqual(days, [{ day: '2026-12-28', tests: 3, failed: 2 }]);
  days = remember(days, '2026-12-28', [false]);
  assert.deepEqual(days, [{ day: '2026-12-28', tests: 4, failed: 3 }]);
  assert.deepEqual(verdict(days), { answered: 1, tests: 4, since: '2026-12-28' });
  assert.equal(verdict([{ day: '2026-12-28', tests: 3, failed: 1 }]), null, 'one failure may be chance');
  const good = ['24', '25', '26', '27', '28'].map((d) => ({ day: `2026-12-${d}`, tests: 3, failed: 0 }));
  assert.equal(verdict([{ day: '2026-12-20', tests: 3, failed: 3 }, ...good]), null, 'repaired');

  const text = reliability({ 'https://x.at/geo': days, 'https://y.at': good });
  assert.match(text(['https://x.at/geo?service=WFS&typeName=b']), /^x\.at often fails: it answered 1 of 4 tests/);
  assert.equal(text(['https://y.at/a.csv']), undefined);
  assert.equal(text([]), undefined);
});

test('Live-Tools: ein Serverfehler bekommt einen zweiten Versuch, eine falsche Frage und ein Zeitlimit nicht', async () => {
  const ask = async (...answers) => {
    clearLiveCache();
    let asked = 0;
    const fetchImpl = async () => {
      const answer = answers[Math.min(asked++, answers.length - 1)];
      if (answer instanceof Error) throw answer;
      return new Response('{"a":1}', { status: answer });
    };
    const result = await load('https://x.at/', { ttl: 0, fetchImpl, what: 'X' }).catch((err) => err.message);
    return [asked, result];
  };
  assert.deepEqual(await ask(503, 200), [2, { a: 1 }]);
  assert.deepEqual(await ask(new TypeError('reset'), 200), [2, { a: 1 }]);
  assert.match((await ask(500, 500)).join(' '), /^2 X answered HTTP 500/);
  assert.match((await ask(404, 200)).join(' '), /^1 X answered HTTP 404/);
  assert.match(
    (await ask(Object.assign(new Error('zu lang'), { name: 'TimeoutError' }), 200)).join(' '),
    /^1 X did not answer \(timeout\)/,
  );
});
