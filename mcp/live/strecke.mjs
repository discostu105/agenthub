// Road distances from the OSRM server of FOSSGIS e.V., which volunteers run on donations.
// Terms: https://www.fossgis.de/arbeitsgruppen/osm-server/nutzungsbedingungen/ (read on 28 December 2026).
// So: one request for all targets, a name in the user agent, no second try, a day in the cache, and a budget for the whole server.
import { MINUTE, cache, keep, load, round } from './shared.mjs';

const TABLE = 'https://routing.openstreetmap.de/routed-car/table/v1/driving/';
const DAY = 24 * 60 * MINUTE;
// Usually it answers at once, but at times it took 8.5 seconds for the same question (29 December 2026).
const PATIENCE = 10000;
const HEADERS = { 'user-agent': 'agenthub.at/1.0 (+https://agenthub.at/impressum/)', referer: 'https://agenthub.at/' };

export const ROAD_CREDIT = {
  source: 'Routing: FOSSGIS e.V. (OSRM), data © OpenStreetMap contributors',
  license: 'ODbL 1.0',
  license_url: 'https://www.openstreetmap.org/copyright',
  report_map_errors: 'https://www.openstreetmap.org/fixthemap',
};

const place = ({ lat, lon }, digits) => `${lon.toFixed(digits)},${lat.toFixed(digits)}`;

/**
 * Kilometres and minutes by car from one point to each target, in the order of the targets.
 * Null for a target that cannot be reached. Throws when the service gives nothing or the budget is used up.
 * @param {{ lat: number, lon: number }} from @param {{ lat: number, lon: number }[]} targets @param {any} ctx
 * @returns {Promise<({ km: number, minutes: number } | null)[]>}
 */
export async function roadDistances(from, targets, ctx) {
  // Sorted, so that a changed order of prices still finds the kept answer.
  const places = [...new Set(targets.map((t) => place(t, 5)))].sort();
  // Three decimals are about 100 m: the service does not learn the exact address.
  const url = `${TABLE}${[place(from, 3), ...places].join(';')}?sources=0&annotations=distance,duration`;
  const legs = await table(url, places.length, ctx);
  return targets.map((t) => legs[places.indexOf(place(t, 5))]);
}

async function table(url, size, ctx) {
  const key = `https://agenthub.at/cache/road/${encodeURIComponent(url)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < DAY) return hit.value;
  // Only Cloudflare has a default cache; under Node this is undefined.
  const shared = /** @type {any} */ (globalThis).caches?.default;
  const stored = await shared
    ?.match(key)
    .then((r) => r?.json())
    .catch(() => undefined);
  if (stored) return keep(key, stored);
  const wait = await ctx.routing?.();
  if (typeof wait !== 'number') throw new Error('No request to the routing service is left right now.');
  if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
  const body = await load(url, {
    ...ctx,
    ttl: 0,
    store: false,
    retry: false,
    headers: HEADERS,
    timeout: PATIENCE,
    what: 'FOSSGIS routing',
  });
  const [distances, durations] = [body?.distances?.[0], body?.durations?.[0]];
  // The first value is the way from the start to itself.
  if (body?.code !== 'Ok' || distances?.length !== size + 1 || durations?.length !== size + 1)
    throw new Error('FOSSGIS routing answered in an unknown form.');
  const legs = distances
    .slice(1)
    .map((m, i) =>
      typeof m === 'number' && typeof durations[i + 1] === 'number'
        ? { km: round(m / 1000), minutes: Math.round(durations[i + 1] / 60) }
        : null,
    );
  keep(key, legs);
  await shared?.put(key, Response.json(legs, { headers: { 'cache-control': `public, max-age=${DAY / 1000}` } })).catch(() => {});
  return legs;
}
