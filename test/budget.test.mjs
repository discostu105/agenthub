import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Budget } from '../mcp/budget.mjs';

// The small part of Cloudflare's SQL store that the counter uses.
function store() {
  const db = new DatabaseSync(':memory:');
  return {
    exec(query, ...values) {
      const rows = db.prepare(query).all(...values);
      return { one: () => rows[0] };
    },
  };
}

test('budget: a gap between two, a limit per minute and one per day', () => {
  const budget = new Budget({ storage: { sql: store() } });
  const limits = { perMinute: 3, perDay: 5, gap: 1000, senderPerMinute: 9, senderPerDay: 9 };
  const start = Date.parse('2026-12-29T10:00:00Z');
  const take = (seconds) => budget.take(start + seconds * 1000, 'a', limits);
  // One may wait for its turn, the next is sent away.
  assert.deepEqual([take(0), take(0), take(0), take(2), take(3)], [0, 1000, null, 0, null]);
  assert.equal(take(59), null);
  assert.deepEqual([take(70), take(80), take(300)], [0, 0, null]);
  // A day later the first ones no longer count.
  assert.equal(take(86400 + 10), 0);
});

test('budget: one sender cannot use up the day for all', () => {
  const budget = new Budget({ storage: { sql: store() } });
  const limits = { perMinute: 5, perDay: 9, gap: 0, senderPerMinute: 2, senderPerDay: 3 };
  const take = (who, minute) => budget.take(Date.parse('2026-12-29T10:00:00Z') + minute * 60000, who, limits);
  assert.deepEqual([take('a', 0), take('a', 0), take('a', 0), take('b', 0)], [0, 0, null, 0]);
  assert.deepEqual([take('a', 5), take('a', 10), take('b', 10)], [0, null, 0]);
});

test('budget: a sender has one mark per day, without the address', async () => {
  const budget = new Budget({ storage: { sql: store() } });
  const [day, next] = [Date.parse('2026-12-29T10:00:00Z'), Date.parse('2026-12-30T10:00:00Z')];
  const mark = await budget.mark('203.0.113.7', day);
  assert.match(mark, /^[0-9a-f]{16}$/);
  assert.equal(await budget.mark('203.0.113.7', day + 1000), mark);
  assert.notEqual(await budget.mark('203.0.113.8', day), mark);
  assert.notEqual(await budget.mark('203.0.113.7', next), mark);
});
