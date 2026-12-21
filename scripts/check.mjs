// Daily health check. Writes catalog/status.json; entries themselves stay untouched.
import { join } from 'node:path';
import { CATALOG, loadEntries, readJson, writeJson, fetchWithTimeout, mapLimit, isPublicHttpsUrl } from './lib.mjs';

const STATUS_FILE = join(CATALOG, 'status.json');
const ARCHIVE_AFTER_DAYS = 30;
const MISSING_AFTER_DAYS = 7;

// 401, 403 and 429 mean the server answered but restricts access (login, bot protection, rate limit).
export function classify(http) {
  if (http >= 200 && http < 400) return 'live';
  // The site answers, but refuses this check (bot protection, login, rate limit). Whether the page behind it still exists stays unknown.
  if (http === 401 || http === 403 || http === 429) return 'blocked';
  if (http >= 400 && http < 500) return 'degraded';
  return 'down';
}

export function looksMissing(html) {
  const title = /<title[^>]*>([^<]{0,200})<\/title>/i.exec(html)?.[1] ?? '';
  return /(^|\D)404(\D|$)|not found|nicht gefunden|seite existiert nicht|page (does not|doesn't) exist|domain (is )?for sale|domain steht zum verkauf/i.test(title);
}

async function probe(entry) {
  const url = entry.urls.probe ?? entry.api?.test ?? entry.urls.home;
  if (!isPublicHttpsUrl(url)) return { status: 'down', http: 0, ms: 0 };
  const started = Date.now();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetchWithTimeout(url, { redirect: 'follow' });
      let status = classify(res.status);
      // Some sites answer "200 OK" and show a not-found page. The page title gives that away.
      if (status === 'live' && /html/i.test(res.headers.get('content-type') ?? '')) {
        const head = (await res.text().catch(() => '')).slice(0, 20000);
        if (looksMissing(head)) return { status: 'degraded', http: res.status, soft404: true, ms: Date.now() - started };
      } else await res.body?.cancel();
      return { status, http: res.status, ms: Date.now() - started };
    } catch {
      // retry once, then report as down
    }
  }
  return { status: 'down', http: 0, ms: Date.now() - started };
}

export function nextState(previous, result, now) {
  const state = { ...result, checked: now };
  // An outage may pass, so unreachable entries get 30 days. A page that answers "not found" is gone, a week is enough.
  if (result.status === 'down' || result.status === 'degraded') {
    state.down_since = previous?.down_since ?? now;
    const days = (Date.parse(now) - Date.parse(state.down_since)) / 86400000;
    state.archived = days >= (result.status === 'down' ? ARCHIVE_AFTER_DAYS : MISSING_AFTER_DAYS);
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
  console.log(`live ${count('live')}, nicht prüfbar ${count('blocked')}, nicht gefunden ${count('degraded')}, nicht erreichbar ${count('down')}`);
  for (const [id, s] of Object.entries(status)) if (s.status !== 'live') console.log(`  ${s.status} (${s.http}): ${id}`);
}
