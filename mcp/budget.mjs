// Counts what this whole server asks of a service that sets a limit per application, not per visitor. The rate limits of
// Cloudflare count per location, so only a Durable Object knows the total. It stores times, nothing about who asked.
// This folder is bundled for Cloudflare: no Node modules here.
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

// FOSSGIS allows 10 requests per minute started by people, 1,000 per day by programs and one per second, over all users.
// Nobody can say which of the two an assistant is, so both count here, at half of what is allowed.
export const ROUTING = { perMinute: 5, perDay: 500, gap: 1000 };

export class Budget {
  constructor(ctx) {
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS taken (at INTEGER)');
  }

  // Milliseconds to wait before asking, or null when nothing is left.
  take(now, { perMinute, perDay, gap }) {
    this.sql.exec('DELETE FROM taken WHERE at <= ?', now - DAY_MS);
    const { day, minute, last } = this.sql
      .exec('SELECT count(*) AS day, coalesce(sum(at > ?), 0) AS minute, max(at) AS last FROM taken', now - MINUTE_MS)
      .one();
    if (day >= perDay || minute >= perMinute) return null;
    const at = Math.max(now, (last ?? 0) + gap);
    this.sql.exec('INSERT INTO taken VALUES (?)', at);
    return at - now;
  }

  async fetch() {
    return Response.json({ wait: this.take(Date.now(), ROUTING) });
  }
}

// Asks for one request to the routing service. Undefined where no counter is bound: then nothing is asked at all.
export function routingBudget(env) {
  if (!env?.BUDGET) return undefined;
  return async () => (await (await env.BUDGET.get(env.BUDGET.idFromName('routing')).fetch('https://budget/')).json()).wait;
}
