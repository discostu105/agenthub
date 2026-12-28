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

test('budget: one per second, a limit per minute and one per day', () => {
  const budget = new Budget({ storage: { sql: store() } });
  const limits = { perMinute: 3, perDay: 5, gap: 1000 };
  const start = Date.parse('2026-12-29T10:00:00Z');
  const take = (seconds) => budget.take(start + seconds * 1000, limits);
  assert.deepEqual([take(0), take(0), take(0), take(0)], [0, 1000, 2000, null]);
  assert.equal(take(59), null);
  assert.deepEqual([take(70), take(80), take(300)], [0, 0, null]);
  // A day later the first ones no longer count.
  assert.equal(take(86400 + 10), 0);
});
