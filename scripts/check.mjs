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

// Short addresses are made to lead somewhere else.
const SHORT = /^(bit\.ly|t\.co|goo\.gl|tinyurl\.com|arcg\.is|flic\.kr|m\.me|youtu\.be|t\.me)$/;
const PARKED = /(^|\.)(hugedomains\.com|sedo\.com|sedoparking\.com|dan\.com|afternic\.com|parkingcrew\.net|bodis\.com)$/;
const SIGN_IN = /(^|\/)(login|signin|sign-in|anmelden|anmeldung)(\/|$)/i;
const plain = (text) => String(text).toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').normalize('NFD').replace(/[^a-z0-9 ]/g, '');
// "www.stadt.wien.gv.at" -> "wien.gv.at": the part somebody has registered.
function registered(host) {
  const parts = host.split('.');
  return parts.slice(/^(co|gv|or|ac)$/.test(parts.at(-2) ?? '') ? -3 : -2).join('.');
}

// An address may answer and still no longer show what the entry describes. Compares where the check started and
// where it ended: 'login', 'parked', 'moved' (a different thing) or null. Moving house under the same name is fine.
export function strayed(name, from, to, title = '') {
  const start = new URL(from), end = new URL(to);
  const host = start.hostname.replace(/^www\./, '');
  if (PARKED.test(end.hostname) && !PARKED.test(host)) return 'parked';
  if (SIGN_IN.test(end.pathname) && !SIGN_IN.test(start.pathname)) return 'login';
  const root = (u) => u.pathname.replace(/\/+$/, '') === '';
  const otherSite = registered(start.hostname) !== registered(end.hostname);
  if (SHORT.test(host) || (!otherSite && !(root(end) && !root(start)))) return null;
  const target = plain(`${end.href} ${title}`);
  const squashed = target.replace(/ /g, '');
  if (otherSite && squashed.includes(plain(registered(host).split('.')[0]))) return null;
  const last = plain(decodeURIComponent(start.pathname.split('/').filter(Boolean).at(-1) ?? ''));
  if (last.length >= 6 && squashed.includes(last)) return null;
  const words = [...new Set(plain(name.replace(/[^\p{L}\p{N}]+/gu, ' ')).split(' ').filter((w) => w.length >= 4))];
  if (!words.length) return null;
  return words.filter((w) => squashed.includes(w)).length * 2 >= words.length ? null : 'moved';
}

const HAND_CHECK_DAYS = 180;

// Some servers accept no connection from the computer this check runs on, though they answer in Austria. Somebody
// tried it by hand and wrote down the day; that holds for half a year.
export function trusted(entry, result, now = Date.now()) {
  const recent = entry.hand_checked && now - Date.parse(entry.hand_checked) < HAND_CHECK_DAYS * 86400000;
  return result.status === 'down' && result.http === 0 && recent ? { ...result, status: 'blocked' } : result;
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
        const where = url === entry.urls.home ? strayed(entry.name, url, res.url, /<title[^>]*>([^<]{0,200})/i.exec(head)?.[1]) : null;
        if (where === 'login') status = 'blocked';
        if (where === 'moved') return { status: 'moved', http: res.status, moved_to: res.url.slice(0, 300), ms: Date.now() - started };
      } else await res.body?.cancel();
      if (strayed(entry.name, url, res.url) === 'parked') status = 'degraded';
      return { status, http: res.status, ms: Date.now() - started };
    } catch {
      // retry once, then report as down
    }
  }
  return trusted(entry, { status: 'down', http: 0, ms: Date.now() - started });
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
  console.log(`live ${count('live')}, nicht prüfbar ${count('blocked')}, nicht gefunden ${count('degraded')}, nicht erreichbar ${count('down')}, führt woandershin ${count('moved')}`);
  for (const [id, s] of Object.entries(status)) if (s.status !== 'live') console.log(`  ${s.status} (${s.http}): ${id}${s.moved_to ? ` -> ${s.moved_to}` : ''}`);
}
