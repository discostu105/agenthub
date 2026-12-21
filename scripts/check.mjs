// Daily health check. Writes catalog/status.json; entries themselves stay untouched.
import { join } from 'node:path';
import { CATALOG, loadEntries, readJson, writeJson, fetchWithTimeout, mapLimit, isPublicHttpsUrl } from './lib.mjs';

const STATUS_FILE = join(CATALOG, 'status.json');
const ARCHIVE_AFTER_DAYS = 30;

// 401, 403 and 429 mean the server answered but restricts access (login, bot protection, rate limit).
export function classify(http) {
  if (http >= 200 && http < 400) return 'live';
  if (http === 401 || http === 403 || http === 429) return 'live';
  if (http >= 400 && http < 500) return 'degraded';
  return 'down';
}

async function probe(entry) {
  const url = entry.urls.probe ?? entry.urls.home;
  if (!isPublicHttpsUrl(url)) return { status: 'down', http: 0, ms: 0 };
  const started = Date.now();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetchWithTimeout(url, { redirect: 'follow' });
      await res.body?.cancel();
      return { status: classify(res.status), http: res.status, ms: Date.now() - started };
    } catch {
      // retry once, then report as down
    }
  }
  return { status: 'down', http: 0, ms: Date.now() - started };
}

export function nextState(previous, result, now) {
  const state = { ...result, checked: now };
  if (result.status === 'down') {
    state.down_since = previous?.down_since ?? now;
    const days = (Date.parse(now) - Date.parse(state.down_since)) / 86400000;
    state.archived = days >= ARCHIVE_AFTER_DAYS;
  }
  return state;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const entries = loadEntries().map((l) => l.entry);
  const previous = readJson(STATUS_FILE, {});
  const now = new Date().toISOString();
  const results = await mapLimit(entries, 5, probe);
  const status = {};
  entries.forEach((entry, i) => { status[entry.id] = nextState(previous[entry.id], results[i], now); });
  writeJson(STATUS_FILE, status);
  const count = (s) => Object.values(status).filter((v) => v.status === s).length;
  console.log(`live ${count('live')}, gestört ${count('degraded')}, nicht erreichbar ${count('down')}`);
  for (const [id, s] of Object.entries(status)) if (s.status !== 'live') console.log(`  ${s.status} (${s.http}): ${id}`);
}
