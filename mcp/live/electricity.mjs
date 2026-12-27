// Day-ahead electricity prices from Energy-Charts, with aWATTar as a backup.
import { MINUTE, cache, clampInt, keep, list, load, round, viennaDay } from './shared.mjs';

const CREDIT = { source: 'Bundesnetzagentur | SMARD.de, via Energy-Charts (Fraunhofer ISE)', license: 'CC BY 4.0' };
const BACKUP_CREDIT = { source: 'aWATTar, EPEX spot prices for Austria', license: 'not stated by aWATTar' };
const PRICES = 'https://api.energy-charts.info/price';
const PRICES_BACKUP = 'https://api.awattar.at/v1/marketdata';
const viennaTime = (seconds) =>
  new Date(seconds * 1000).toLocaleTimeString('de-AT', { timeZone: 'Europe/Vienna', hour: '2-digit', minute: '2-digit' });
const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;

// Prices come per quarter of an hour in EUR/MWh; a tenth of that is ct/kWh.
export function shapePrices(body, windowHours) {
  const points = list(body.unix_seconds)
    .map((t, i) => ({ t, ct: body.price?.[i] }))
    .filter((p) => typeof p.ct === 'number')
    .map((p) => ({ t: p.t, ct: p.ct / 10 }));
  const byHour = new Map();
  for (const p of points) {
    const hour = Math.floor(p.t / 3600) * 3600;
    (byHour.get(hour) ?? byHour.set(hour, []).get(hour)).push(p.ct);
  }
  const hours = [...byHour].sort((a, b) => a[0] - b[0]).map(([t, cts]) => ({ t, ct: mean(cts) }));
  if (!hours.length) return null;
  let best;
  for (let i = 0; i + windowHours <= hours.length; i++) {
    const part = hours.slice(i, i + windowHours);
    if (part.at(-1).t - part[0].t !== (windowHours - 1) * 3600) continue;
    const ct = mean(part.map((h) => h.ct));
    if (!best || ct < best.ct) best = { from: viennaTime(part[0].t), to: viennaTime(part.at(-1).t + 3600), ct };
  }
  const all = hours.map((h) => h.ct);
  return {
    average: round(mean(all), 2),
    lowest: round(Math.min(...all), 2),
    highest: round(Math.max(...all), 2),
    cheapest_window: best && { from: best.from, to: best.to, average: round(best.ct, 2) },
    hours: hours.map((h) => ({ from: viennaTime(h.t), price: round(h.ct, 2) })),
  };
}

// aWATTar takes milliseconds and answers per hour. Ask for a little more than the day, then keep what lies in it in Vienna.
async function backupPrices(date, ctx) {
  const from = Date.parse(`${date}T00:00:00Z`);
  const body = await load(`${PRICES_BACKUP}?start=${from - 2 * 60 * MINUTE}&end=${from + 24 * 60 * MINUTE}`, {
    ...ctx,
    ttl: MINUTE,
    what: 'aWATTar',
  });
  const hours = list(body.data).filter((h) => viennaDay(new Date(h.start_timestamp)) === date);
  return { unix_seconds: hours.map((h) => h.start_timestamp / 1000), price: hours.map((h) => h.marketprice) };
}

// Energy-Charts allows few requests: on 23 December 2026 the third in a row got HTTP 429 with 29 seconds to wait. Published prices never change, so a complete day
// is fetched once and kept: in memory, and in Cloudflare's cache for the other instances of this worker.
const DAY_SECONDS = 24 * 60 * 60;

async function dayPrices(date, ctx) {
  const key = `https://agenthub.at/cache/electricity/${date}`;
  const hit = cache.get(key);
  if (hit) return hit.value;
  // Only Cloudflare has a default cache; under Node this is undefined.
  const shared = /** @type {any} */ (globalThis).caches?.default;
  const stored = await shared
    ?.match(key)
    .then((r) => r?.json())
    .catch(() => undefined);
  if (stored) return keep(key, stored);
  let found;
  try {
    found = {
      body: await load(`${PRICES}?bzn=AT&start=${date}&end=${date}`, { ...ctx, ttl: MINUTE, timeout: 4000, what: 'Energy-Charts' }),
      credit: CREDIT,
    };
  } catch (err) {
    if (err.status === 404) return null;
    const body = await backupPrices(date, ctx).catch(() => null);
    // Without an answer from either service nobody can say that there are no prices.
    if (!body || (!body.price.length && date <= viennaDay(ctx.today))) throw err;
    found = { body, credit: BACKUP_CREDIT };
  }
  // The day on which summer time begins has 23 hours.
  const hours = new Set(
    list(found.body.unix_seconds)
      .filter((_, i) => typeof found.body.price?.[i] === 'number')
      .map((t) => Math.floor(t / 3600)),
  );
  if (hours.size >= 23) {
    keep(key, found);
    await shared?.put(key, Response.json(found, { headers: { 'cache-control': `public, max-age=${DAY_SECONDS}` } })).catch(() => {});
  }
  return found;
}

async function electricityPrices(args, ctx) {
  const today = viennaDay(ctx.today);
  const next = new Date(`${today}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const tomorrow = next.toISOString().slice(0, 10);
  const asked = String(args?.day ?? 'today')
    .trim()
    .toLowerCase();
  const date = asked === 'today' ? today : asked === 'tomorrow' ? tomorrow : asked;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)))
    throw new Error('day must be "today", "tomorrow" or a date such as "2026-12-01".');
  const missing =
    date >= tomorrow
      ? `Prices for ${date} are not published yet. Those for the next day appear in the early afternoon (Vienna time).`
      : `No prices found for ${date}.`;
  if (date > tomorrow) throw new Error(missing);
  const found = await dayPrices(date, ctx);
  const shaped = found && shapePrices(found.body, clampInt(args?.window_hours, 1, 12, 3));
  if (!shaped) throw new Error(missing);
  return {
    date,
    unit: 'ct/kWh',
    note: 'Wholesale price without grid fees, taxes and supplier margin. Times are Vienna time.',
    ...shaped,
    ...found.credit,
  };
}

export default {
  entry: 'energy-charts',
  tools: [
    {
      name: 'electricity_prices',
      description:
        'Day-ahead wholesale electricity prices for Austria (EPEX spot, bidding zone AT) per hour for today, tomorrow or a past date, with the cheapest consecutive hours for charging or heating. In ct/kWh without grid fees, taxes and supplier margin. Tomorrow is published in the early afternoon.',
      inputSchema: {
        type: 'object',
        properties: {
          day: { type: 'string', description: '"today", "tomorrow" or a date such as "2026-12-01".', default: 'today' },
          window_hours: {
            type: 'integer',
            minimum: 1,
            maximum: 12,
            default: 3,
            description: 'Length of the cheapest consecutive period to find.',
          },
        },
      },
      run: electricityPrices,
    },
  ],
};
