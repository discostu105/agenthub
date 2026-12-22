// What data exists about each municipality. Writes catalog/gemeinde-daten.json for the pages under /ort/.
// 1. Datasets the municipalities publish on data.gv.at, assigned to the official code and condensed (weekly).
// 2. For the nationwide sources in catalog/ortsdaten.yaml: which municipalities they really contain (every 30 days)
//    and whether the calls still answer (weekly).
// If a service fails, the previous state stays.
import { join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { parse } from 'yaml';
import { CATALOG, readJson, USER_AGENT } from './lib.mjs';
import { normalizePublisher } from './describe.mjs';
import { near } from '../mcp/orte.mjs';

const FILE = join(CATALOG, 'gemeinde-daten.json');
const SEARCH = 'https://www.data.gv.at/api/hub/search/search?filter=dataset';
const DAY = 86400000;
export const STATE_NOTE = { NÖ: 'Niederösterreich', 'Vbg.': 'Vorarlberg', Vbg: 'Vorarlberg', 'Ktn.': 'Kärnten', Ktn: 'Kärnten' };

export const loadPlaceData = () => parse(readFileSync(join(CATALOG, 'ortsdaten.yaml'), 'utf8'));

async function get(url, as = 'json', ms = 120000) {
  const res = await fetch(url, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url.slice(0, 160)}`);
  return res[as]();
}

// Runs the tasks a few at a time, so that no service gets a burst of requests.
async function pool(tasks, size) {
  const out = new Array(tasks.length);
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => { while (next < tasks.length) { const i = next++; out[i] = await tasks[i](); } }));
  return out;
}

// Finds the code for a dataset. Three names exist twice (Krumbach, Mühldorf, Warth). For those the publisher's name
// does not decide it, only a code in the address of a file or a state in the title does. Otherwise: no guess.
const plain = (name) => name.toLowerCase().replace(/\bsankt\b/g, 'st.').replace(/st\.\s*/g, 'st. ').replace(/[\s-]+/g, ' ').trim();
const LOCAL = /^(?:Stadtgemeinde|Marktgemeinde|Statutarstadt|Landeshauptstadt|Gemeinde|Stadt|Markt)\s+/;
export function placeFinder(places) {
  const byName = new Map();
  for (const p of places) byName.set(plain(p.name), [...(byName.get(plain(p.name)) ?? []), p]);
  const codes = new Map(places.map((p) => [p.code, p]));
  return (publisher, title = '', urls = []) => {
    const bare = publisher.split(',')[0].replace(/^\d{5}\s+/, '').replace(/\s*\([^)]*\)\s*$/, '').replace(LOCAL, '');
    let same = byName.get(plain(bare)) ?? [];
    if (!same.length) {
      const known = normalizePublisher(publisher);
      if (known?.level !== 'gemeinde' || known.name.startsWith('BH ')) return null;
      if (known.place === 'Wien') return '90001';
      same = byName.get(plain(known.place)) ?? [];
    }
    if (same.length < 2) return same[0]?.code ?? null;
    const own = codes.get(/^(\d{5}) /.exec(publisher)?.[1] ?? urls.map((u) => /\/(\d{5})_\d{4}_/.exec(u)?.[1]).find(Boolean));
    if (own && same.includes(own)) return own.code;
    const states = [...`${title} ${publisher}`.matchAll(/\(([^)]+)\)/g)].map((m) => STATE_NOTE[m[1]]).filter(Boolean);
    return same.find((p) => states.includes(p.state))?.code ?? null;
  };
}

const FINANCE = /^(Rechnungsabschluss|Voranschlag) .*?((?:19|20)\d\d) \((Gemeinde|Statistik Austria)\)$/;
const YEAR = /(?:19|20)\d\d/g;

// Dozens of yearly budgets become one line each, and so does any other title that repeats with a different year.
export function condense(datasets, gone = new Set()) {
  const finance = {};
  const groups = new Map();
  for (const d of datasets) {
    const m = FINANCE.exec(d.title);
    if (m) {
      const key = m[1] === 'Voranschlag' ? 'plan' : 'result';
      const dead = d.urls.length > 0 && d.urls.every((u) => gone.has(URL.parse(u)?.hostname));
      const years = (finance[key] ??= { live: new Set(), dead: new Set() });
      years[dead ? 'dead' : 'live'].add(Number(m[2]));
      continue;
    }
    const years = d.title.match(YEAR) ?? [];
    // Only a single year can be a series; "2003-2012" is a period and belongs to the name.
    const key = years.length === 1 ? `${d.title.replace(YEAR, '…')}|${d.theme}` : d.id;
    groups.set(key, [...(groups.get(key) ?? []), { ...d, year: years.length === 1 ? Number(years[0]) : null }]);
  }
  for (const f of Object.values(finance)) {
    for (const y of f.live) f.dead.delete(y);
    f.live = [...f.live].sort(); f.dead = [...f.dead].sort();
  }
  const other = [...groups.values()].map((list) => {
    const newest = list.reduce((a, b) => ((b.year ?? 0) > (a.year ?? 0) || (b.year === a.year && b.modified > a.modified) ? b : a));
    const years = [...new Set(list.map((d) => d.year))].sort();
    const title = years.length > 1 ? newest.title.replace(YEAR, '').replace(/\(\s*\)/g, '').replace(/\s+/g, ' ').replace(/^[\s,:–-]+|[\s,:–-]+$/g, '') : newest.title;
    return { id: newest.id, title: title || newest.title, theme: newest.theme, modified: newest.modified, ...(years.length > 1 ? { from: years[0], to: years.at(-1), n: list.length } : {}) };
  }).sort((a, b) => b.modified.localeCompare(a.modified) || a.title.localeCompare(b.title, 'de') || a.id.localeCompare(b.id));
  return { total: datasets.length, finance, other };
}

async function readDatasets(places, gone) {
  const find = placeFinder(places);
  const facets = (await get(`${SEARCH}&limit=0`)).result.facets.find((f) => f.id === 'publisher')?.items ?? [];
  const local = facets.filter((f) => { const p = normalizePublisher(f.id); return (p?.level === 'gemeinde' && !p.name.startsWith('BH ')) || find(f.id); });
  const batches = [];
  for (const f of local) {
    const last = batches.at(-1);
    if (last && last.count + f.count <= 900 && last.names.length < 25) { last.names.push(f.id); last.count += f.count; } else batches.push({ names: [f.id], count: f.count });
  }
  const pages = batches.flatMap((b) => Array.from({ length: Math.ceil(b.count / 1000) }, (_, page) => () => get(`${SEARCH}&limit=1000&page=${page}&includes=id,title,modified,publisher.name,categories.id,distributions.access_url&facets=${encodeURIComponent(JSON.stringify({ publisher: b.names }))}`)));
  const lists = new Map();
  const unknown = new Map();
  const seen = new Set();
  for (const { result } of await pool(pages, 4)) {
    for (const x of result.results) {
      if (seen.has(x.id)) continue;
      seen.add(x.id);
      const title = String(x.title?.de ?? Object.values(x.title ?? {})[0] ?? '').replace(/\s+/g, ' ').trim();
      const urls = (x.distributions ?? []).flatMap((d) => d.access_url ?? []);
      const name = x.publisher?.name ?? '';
      const code = title && find(name, title, urls);
      if (!code) { unknown.set(name, (unknown.get(name) ?? 0) + 1); continue; }
      lists.set(code, [...(lists.get(code) ?? []), { id: x.id, title: title.slice(0, 160), urls, modified: String(x.modified ?? '').slice(0, 10), theme: x.categories?.[0]?.id ?? '' }]);
    }
  }
  const expected = local.reduce((n, f) => n + f.count, 0);
  // Half an answer must not make municipalities look empty.
  if (seen.size < expected * 0.98 || lists.size < 1000) throw new Error(`nur ${seen.size} von ${expected} Datensätzen gelesen`);
  return { lists, unknown, places: Object.fromEntries([...lists].sort(([a], [b]) => a.localeCompare(b)).map(([code, list]) => [code, condense(list, gone)])) };
}

// ---- Nationwide sources ----

const isCity = (p) => p.code === '90001';
const isDistrict = (p) => p.code[0] === '9' && !isCity(p);
// Some files know Vienna only as a whole and file it under the code of the first district.
export function rowPattern(source, p) {
  const code = isCity(p) ? (source.vienna === 'whole' ? '90101' : '9[0-9][0-9]01') : p.code;
  return source.row.replace('{code}', code);
}
export function covers(source, p, missing) {
  if (source.states && !source.states.includes(p.state)) return false;
  if (source.vienna === 'whole' && p.code[0] === '9') return isCity(p);
  if (source.vienna === 'none' && p.code[0] === '9') return false;
  return isCity(p) || !missing?.has(p.code);
}

export function fill(source, p, data) {
  const [w, s, e, n] = p.bbox;
  // Apostrophes too, otherwise the address cannot stand in a shell command.
  const enc = (v) => encodeURIComponent(v).replaceAll("'", '%27');
  const values = {
    code: p.code, lat: p.lat, lon: p.lon, w, s, e, n, name: enc(p.name),
    station: () => near(data.current, p)[0]?.id, climate: () => near(data.climate, p)[0]?.id,
    codes: enc(isCity(p) ? "LIKE '9%'" : `= '${p.code}'`),
  };
  return source.url.replace(/\{(\w+)\}/g, (_, key) => {
    const v = typeof values[key] === 'function' ? values[key]() : values[key];
    if (v === undefined) throw new Error(`${source.id}: unbekannter Platzhalter {${key}}`);
    return v;
  });
}

async function readCoverage(source, places) {
  const text = await get(source.url, 'text', 180000);
  const found = new Set([...text.matchAll(new RegExp(source.row.replace('{code}', '(\\d{5})'), 'gm'))].map((m) => m[1]));
  if (found.size < 1500) throw new Error(`nur ${found.size} Gemeinden erkannt`);
  return places.filter((p) => !isCity(p) && !found.has(p.code)).map((p) => p.code);
}

async function checkCall(source, places, data) {
  // A town and a small village, so that a call that only works for large places is noticed.
  for (const code of source.sample ?? ['41605', '70333']) {
    const p = places.find((x) => x.code === code);
    const res = await fetch(fill(source, p, data), { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(45000), method: source.row ? 'HEAD' : 'GET' });
    if (!res.ok) return `HTTP ${res.status}`;
    if (source.row) continue;
    const text = source.type ? '' : await res.text();
    if (source.type ? !(res.headers.get('content-type') ?? '').startsWith(source.type) : !text.includes(source.expect)) return `Antwort für ${p.name} ohne ${source.type ?? source.expect}`;
  }
  return null;
}

const lines = (o) => { const list = Object.entries(o); return list.length ? `{\n${list.map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n  }` : '{}'; };
const save = (d) => writeFileSync(FILE, `{
  "datasets_as_of": ${JSON.stringify(d.datasets_as_of)},
  "coverage_as_of": ${JSON.stringify(d.coverage_as_of)},
  "calls_as_of": ${JSON.stringify(d.calls_as_of)},
  "missing": ${lines(d.missing)},
  "failing": ${lines(d.failing)},
  "places": ${lines(d.places)}
}\n`);

if (import.meta.url === `file://${process.argv[1]}`) {
  const force = process.argv.includes('--force');
  const orte = readJson(join(CATALOG, 'orte.json'));
  const gone = new Set((readJson(join(CATALOG, 'links.json'), {}).gone ?? []).map((g) => g.host));
  const data = { datasets_as_of: '', coverage_as_of: '', calls_as_of: '', missing: {}, failing: {}, places: {}, ...readJson(FILE, {}) };
  const today = new Date().toISOString().slice(0, 10);
  const due = (key, days) => force || !data[key] || Date.now() - Date.parse(data[key]) >= days * DAY;
  const { sources } = loadPlaceData();
  await Promise.all([
    due('datasets_as_of', 7) && readDatasets(orte.places, gone).then(({ places, unknown }) => {
      data.places = places; data.datasets_as_of = today;
      const lost = [...unknown].sort((a, b) => b[1] - a[1]);
      console.log(`  ${Object.keys(places).length} Orte mit eigenen Datensätzen. Nicht zugeordnet: ${lost.reduce((n, [, c]) => n + c, 0)} Datensätze von ${lost.length} Herausgebern (${lost.slice(0, 25).map(([n, c]) => `${n} ${c}`).join('; ')})`);
    }).catch((err) => console.log(`  Datensätze nicht erneuert: ${err.message}`)),
    due('coverage_as_of', 30) && pool(sources.filter((s) => s.row && !s.huge).map((s) => async () => {
      try { data.missing[s.id] = await readCoverage(s, orte.places); console.log(`  ${s.id}: ${data.missing[s.id].length} Orte fehlen`); return true; } catch (err) { console.log(`  ${s.id}: Abdeckung nicht gelesen: ${err.message}`); return false; }
    }), 3).then((ok) => { if (ok.every(Boolean)) data.coverage_as_of = today; }),
    (due('calls_as_of', 7) || Object.keys(data.failing).length > 0) && pool(sources.map((s) => async () => {
      const problem = await checkCall(s, orte.places, orte).catch((err) => err.message);
      if (problem) { data.failing[s.id] = problem; console.log(`  ${s.id}: ${problem}`); } else delete data.failing[s.id];
    }), 4).then(() => { data.calls_as_of = today; }),
  ]);
  save(data);
  console.log(`Gemeindedaten: ${Object.keys(data.places).length} Orte, ${sources.length} landesweite Quellen, ${Object.keys(data.failing).length} davon gestört.`);
}
