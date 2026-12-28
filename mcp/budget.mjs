// Counts what this whole server asks of a service that sets a limit per application, not per visitor. The rate limits of
// Cloudflare count per location, so only a Durable Object knows the total. It keeps
// times and a mark per sender that changes every day, never an address.
// This folder is bundled for Cloudflare: no Node modules here.
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

// FOSSGIS allows 10 requests per minute started by people, 1,000 per day by programs and one per second, over all users.
// Nobody can say which of the two an assistant is, so both count here, at half of what is allowed.
// The share per sender keeps one of them from using up the day for all. It is not smaller because the users of a hosted
// assistant come from few addresses.
// The gap is half the time limit of a request (live/strecke.mjs), so no more than the two allowed connections are open.
export const ROUTING = { perMinute: 5, perDay: 500, gap: 5000, senderPerMinute: 3, senderPerDay: 100 };

export class Budget {
  constructor(ctx) {
    this.sql = ctx.storage.sql;
    // The first version counted without senders.
    this.sql.exec('DROP TABLE IF EXISTS taken');
    this.sql.exec('CREATE TABLE IF NOT EXISTS asked (at INTEGER, who TEXT)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS salt (day TEXT PRIMARY KEY, value TEXT)');
  }

  // The same sender gets the same mark for one day (UTC). When the salt is gone, nobody can link the mark to an address.
  async mark(sender, now) {
    const day = new Date(now).toISOString().slice(0, 10);
    this.sql.exec('DELETE FROM salt WHERE day < ?', day);
    this.sql.exec('INSERT INTO salt VALUES (?, ?) ON CONFLICT DO NOTHING', day, crypto.randomUUID());
    const { value } = this.sql.exec('SELECT value FROM salt WHERE day = ?', day).one();
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${value} ${sender}`));
    return [...new Uint8Array(hash).slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  // Milliseconds to wait before asking, or null when nothing is left, for this sender or for all.
  take(now, who, { perMinute, perDay, gap, senderPerMinute, senderPerDay }) {
    this.sql.exec('DELETE FROM asked WHERE at <= ?', now - DAY_MS);
    const counts = 'SELECT count(*) AS day, coalesce(sum(at > ?), 0) AS minute, max(at) AS last FROM asked';
    const all = this.sql.exec(counts, now - MINUTE_MS).one();
    if (all.day >= perDay || all.minute >= perMinute) return null;
    const own = this.sql.exec(`${counts} WHERE who = ?`, now - MINUTE_MS, who).one();
    if (own.day >= senderPerDay || own.minute >= senderPerMinute) return null;
    const at = Math.max(now, (all.last ?? 0) + gap);
    // One request may wait, a queue may not: nobody should wait longer than for the straight line and a later try.
    if (at - now > gap) return null;
    this.sql.exec('INSERT INTO asked VALUES (?, ?)', at, who);
    return at - now;
  }

  async fetch(request) {
    const now = Date.now();
    const who = await this.mark(await request.text(), now);
    return Response.json({ wait: this.take(now, who, ROUTING) });
  }
}

// Asks for one request to the routing service. Undefined where no counter is bound: then nothing is asked at all.
export function routingBudget(env, sender) {
  if (!env?.BUDGET) return undefined;
  return async () => {
    const stub = env.BUDGET.get(env.BUDGET.idFromName('routing'));
    return (await (await stub.fetch('https://budget/', { method: 'POST', body: sender })).json()).wait;
  };
}
