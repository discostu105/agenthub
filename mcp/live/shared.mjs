// What all live tools share: fetching with a time limit, a size limit and a short cache, and reading arguments.
// This folder is bundled for Cloudflare: no Node modules here.

const TIMEOUT_MS = 12000;
const RETRY_AFTER = 400;
const MAX_BYTES = 3 * 1024 * 1024;
export const MINUTE = 60 * 1000;
export const cache = new Map();
export const clearLiveCache = () => cache.clear();

// The text of an answer, given up as soon as it is too large: a worker has little memory.
async function readText(res, what, max) {
  const tooLarge = () => Object.assign(new Error(`${what} answered with more data than this server passes on.`), { tooLarge: true });
  if (Number(res.headers?.get?.('content-length')) > max) {
    await res.body?.cancel();
    throw tooLarge();
  }
  if (!res.body?.getReader) return res.text();
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  for (let size = 0; ;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw tooLarge();
    }
    text += decoder.decode(value, { stream: true });
  }
}

export async function load(
  url,
  { ttl, as = 'json', fetchImpl, what, timeout = TIMEOUT_MS, store = true, max = MAX_BYTES, retry = true, headers = {} },
) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  const ask = () =>
    // Workers know no redirect: 'error'. With 'manual' a redirect arrives as a 3xx answer and fails the check below.
    fetchImpl(url, {
      headers: { accept: as === 'json' ? 'application/json' : '*/*', ...headers },
      signal: AbortSignal.timeout(timeout),
      redirect: 'manual',
    });
  let res;
  try {
    // Many public services fail now and then and answer the next moment. A timeout is not tried again: it took long enough.
    res = await ask().catch((err) => {
      if (!retry || err.name === 'TimeoutError') throw err;
      return null;
    });
    if (!res || (retry && [500, 502, 503, 504].includes(res.status))) {
      await res?.body?.cancel();
      await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER));
      res = await ask();
    }
  } catch (err) {
    console.warn(`${what}: ${err}`);
    throw new Error(`${what} did not answer (${err.name === 'TimeoutError' ? 'timeout' : 'network error'}). Try again later.`, {
      cause: err,
    });
  }
  if (!res.ok) {
    // Pass on a short JSON error message (GeoSphere explains bad parameters that way), never an HTML error page.
    const raw = (await res.text().catch(() => '')).trim();
    const detail = raw.startsWith('{') ? raw.replace(/\s+/g, ' ').slice(0, 200) : '';
    throw Object.assign(new Error(`${what} answered HTTP ${res.status}${detail ? `: ${detail}` : ''}`), { status: res.status });
  }
  const text = await readText(res, what, max);
  let value = text;
  if (as === 'json') {
    try {
      value = JSON.parse(text);
    } catch {
      throw Object.assign(new Error(`${what} did not answer with JSON.`), { empty: !text.trim() });
    }
  }
  return store ? keep(url, value, text.length) : value;
}

// A worker has 128 MB for everything. Parsed answers take several times the space of their text.
const MAX_KEPT = 12 * 1024 * 1024;

// `size` is about how long the value is as text. The oldest answers go first.
export function keep(key, value, size = 1000) {
  cache.delete(key);
  if (size > MAX_KEPT) return value;
  let total = size;
  for (const kept of cache.values()) total += kept.size;
  for (const [old, kept] of cache) {
    if (cache.size < 300 && total <= MAX_KEPT) break;
    cache.delete(old);
    total -= kept.size;
  }
  cache.set(key, { at: Date.now(), value, size });
  return value;
}

export const clampInt = (v, min, max, dflt) => Math.min(Math.max(Math.trunc(Number(v)) || dflt, min), max);

// The date in Vienna, as YYYY-MM-DD.
export const viennaDay = (at = new Date()) => at.toLocaleDateString('sv-SE', { timeZone: 'Europe/Vienna' });

export const list = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

export function coords(args) {
  const lat = Number(args?.lat);
  const lon = Number(args?.lon);
  if (args?.lat == null || args?.lon == null || !Number.isFinite(lat) || !Number.isFinite(lon))
    throw new Error('lat and lon are required as numbers.');
  if (lat < 46.2 || lat > 49.1 || lon < 9.4 || lon > 17.3)
    throw new Error('The point lies outside Austria (lat 46.2 to 49.1, lon 9.4 to 17.3).');
  return { lat, lon };
}

export function distanceKm(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

export const round = (v, digits = 1) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10 ** digits) / 10 ** digits : null);
