// Reads what each source says about itself (API endpoints, map layers, datasets) and stores it in catalog/details/<id>.json.
// Only structured, machine-readable descriptions are used here. No language model is involved.
// An entry opts in with a `describe` list; each item names a kind and the address to read.
import { join } from 'node:path';
import { XMLParser } from 'fast-xml-parser';
import { ROOT, CATALOG, DAY, isMain, isPublicHttpsUrl, loadEntries, readJson, writeJson } from './lib.mjs';
import { fetchWithTimeout, mapLimit, sleep } from './net.mjs';
import { STATES } from '../mcp/orte.mjs';
import { tablePage } from '../mcp/search.mjs';
import { readAtlas } from './statatlas.mjs';
import { diffDetails, recordChange, readChanges, writeChanges } from './changes.mjs';

export const DETAILS_DIR = join(CATALOG, 'details');
const MAX_AGE_DAYS = 7;
const MAX_BODY = 8_000_000;
const DEFAULT_LIMIT = 1500;

const xml = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  isArray: (name) => name === 'FeatureType' || name === 'Layer',
});

// Everything read from a remote description is untrusted text: strip markup, collapse whitespace, cap the length.
export function clean(value, max = 300) {
  if (value === null || value === undefined || typeof value === 'object') return '';
  const text = String(value)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

// Service layers often carry technical titles such as "FLWI_Widmungen_Linien"; underscores read better as spaces.
const layerTitle = (value) => clean(value, 160).replace(/_/g, ' ');

function resource(kind, fields) {
  const out = { kind };
  for (const [key, value] of Object.entries(fields)) {
    if (Array.isArray(value) ? value.length : value) out[key] = value;
  }
  return out.name || out.title ? out : null;
}

export function parseOpenApi(spec) {
  const out = [];
  for (const [path, item] of Object.entries(spec?.paths ?? {})) {
    if (!item || typeof item !== 'object') continue;
    for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
      const op = item[method];
      if (!op || typeof op !== 'object') continue;
      const params = [...(item.parameters ?? []), ...(op.parameters ?? [])].map((p) => clean(p?.name, 40)).filter(Boolean);
      const description = [clean(op.description), params.length ? `Parameter: ${[...new Set(params)].join(', ')}` : '']
        .filter(Boolean)
        .join(' ');
      out.push(
        resource('endpoint', {
          name: `${method.toUpperCase()} ${clean(path, 160)}`,
          title: clean(op.summary, 160),
          description: clean(description, 400),
        }),
      );
    }
  }
  return out.filter(Boolean);
}

export function parseWfs(text) {
  const doc = xml.parse(text);
  const types = doc?.WFS_Capabilities?.FeatureTypeList?.FeatureType ?? [];
  return types
    .map((t) => resource('layer', { name: clean(t.Name, 160), title: layerTitle(t.Title), description: clean(t.Abstract) }))
    .filter(Boolean);
}

export function parseWms(text) {
  const doc = xml.parse(text);
  const out = [];
  const walk = (layers) => {
    for (const layer of layers ?? []) {
      if (layer.Name)
        out.push(resource('layer', { name: clean(layer.Name, 160), title: layerTitle(layer.Title), description: clean(layer.Abstract) }));
      walk(layer.Layer);
    }
  };
  walk((doc?.WMS_Capabilities ?? doc?.WMT_MS_Capabilities)?.Capability?.Layer);
  return out.filter(Boolean);
}

export function parseWmts(text) {
  const doc = xml.parse(text);
  const layers = doc?.Capabilities?.Contents?.Layer ?? [];
  return layers
    .map((l) => resource('layer', { name: clean(l.Identifier, 160), title: layerTitle(l.Title), description: clean(l.Abstract) }))
    .filter(Boolean);
}

// The table of contents of Eurostat: main tables, and data by region, as those have the Austrian states.
// Tables that ended years ago stay out: nobody who asks for a figure wants them.
const KEPT_YEARS = 4;
export function parseEurostat(text, now = new Date()) {
  const [head, ...rows] = text.split(/\r?\n/).map((line) => line.split('\t').map((cell) => cell.replace(/^"|"$/g, '').trim()));
  const [title, code, type, updated, first, last] = ['title', 'code', 'type', 'last update of data', 'data start', 'data end'].map(
    (name) => {
      const at = head.indexOf(name);
      if (at < 0) throw new Error(`Spalte ${name} fehlt`);
      return at;
    },
  );
  const out = new Map();
  for (const r of rows) {
    if (!(r[type] === 'table' || (r[type] === 'dataset' && /NUTS/.test(r[title]))) || !/^\w+$/.test(r[code])) continue;
    if (Number(r[last]?.slice(0, 4)) < now.getFullYear() - KEPT_YEARS || out.has(r[code])) continue;
    const day = /^(\d\d)\.(\d\d)\.(\d{4})$/.exec(r[updated]);
    out.set(
      r[code],
      resource('table', {
        name: r[code],
        title: clean(r[title], 200),
        description: `Daten von ${clean(r[first], 10)} bis ${clean(r[last], 10)}`,
        url: tablePage(r[code]),
        updated: day ? `${day[3]}-${day[2]}-${day[1]}` : '',
      }),
    );
  }
  return [...out.values()].filter(Boolean);
}

// The sitemap of Statistik Austria: [{ url, updated }]
export const parseSitemap = (text) =>
  [...text.matchAll(/<url>[\s\S]*?<\/url>/g)].flatMap(([part]) => {
    const url = /<loc>([^<]+)<\/loc>/.exec(part)?.[1].replaceAll('&amp;', '&');
    return url ? [{ url, updated: /<lastmod>(\d{4}-\d\d-\d\d)/.exec(part)?.[1] ?? '' }] : [];
  });

const ENTITIES = { amp: '&', lt: ' ', gt: ' ', quot: '"', nbsp: ' ', shy: '', ndash: '–', auml: 'ä', ouml: 'ö', uuml: 'ü', szlig: 'ß' };
const inHtml = (text) =>
  clean(
    clean(text, 5000).replace(/&(?:#(\d+)|(\w+));/g, (all, code, name) =>
      code ? String.fromCodePoint(Number(code)) : (ENTITIES[name] ?? all),
    ),
    300,
  );
const STATISTIK = 'https://www.statistik.at';
const PAGES = {
  'statistik-seiten': {
    kind: 'page',
    path: /^\/statistiken\/./,
    title: (html) => inHtml(/<title>([^<]*)/.exec(html)?.[1]).replace(/ - STATISTIK AUSTRIA.*$/, ''),
    // The first section of a page. The cut may go through a tag, so its rest is dropped.
    description: (html) =>
      inHtml(/>\s*Beschreibung\s*<\/span>[\s\S]*?class="text-content"[^>]*>([\s\S]{0,3000})/.exec(html)?.[1].replace(/<[^>]*$/, '')),
  },
  'statistik-publikationen': {
    kind: 'publication',
    path: /^\/services\/tools\/serviceangebote\/publikationen\/detail\/\d+$/,
    years: 2,
    title: (html) => inHtml(PUBLICATION.exec(html)?.[1]),
    description: (html) => inHtml(/Veröffentlichung:[^\d]{0,200}\d+\/\d{4}/.exec(html)?.[0]),
  },
};
const PUBLICATION = /<h\d[^>]*>((?:(?!<h\d)[\s\S])*?)<\/h\d>(?:(?!<h\d)[\s\S])*?Veröffentlichung:/;
const PAGES_AT_ONCE = 4;
const MAX_UNREADABLE = 0.1;

// Pages about one topic each. The sitemap says when a page changed, so only new and changed ones are read again.
/** @param {string} kind @param {string} url @param {any[]} known @param {(url: string) => Promise<string>} load */
export async function readPages(kind, url, known, load, now = new Date()) {
  const rule = PAGES[kind];
  const maps = [...(await load(url)).matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, u]) => u.replaceAll('&amp;', '&'));
  const listed = [];
  for (const map of maps.filter((u) => u.startsWith(`${STATISTIK}/sitemap.xml?`))) listed.push(...parseSitemap(await load(map)));
  const oldest = rule.years ? new Date(now.getTime() - rule.years * 365 * DAY).toISOString().slice(0, 10) : '';
  const wanted = listed.filter(
    (p) => p.url.startsWith(`${STATISTIK}/`) && rule.path.test(p.url.slice(STATISTIK.length)) && p.updated >= oldest,
  );
  const before = new Map(known.filter((r) => r.kind === rule.kind).map((r) => [r.url, r]));
  let failed = 0;
  const read = await mapLimit(wanted, PAGES_AT_ONCE, async (page) => {
    const old = before.get(page.url);
    if (old && old.updated === page.updated) return old;
    try {
      const html = await load(page.url);
      const title = rule.title(html);
      if (!title) throw new Error('kein Titel');
      return resource(rule.kind, { name: page.url.slice(STATISTIK.length), title, description: rule.description(html), ...page });
    } catch {
      failed++;
      return old ?? null;
    }
  });
  if (!wanted.length || failed > wanted.length * MAX_UNREADABLE) throw new Error(`${failed} von ${wanted.length} Seiten nicht lesbar`);
  return read.filter(Boolean);
}

// A text the portal keeps per language: German if there is one.
export const pickLanguage = (value) => (value && typeof value === 'object' ? (value.de ?? value.en ?? Object.values(value)[0]) : value);

export function parseDataGvAt(body) {
  return (body?.result?.results ?? [])
    .map((item) => {
      const formats = [
        ...new Set((item.distributions ?? []).map((d) => clean(d?.format?.label ?? d?.format?.id, 20)).filter(Boolean)),
      ].slice(0, 6);
      const id = clean(item.id, 80);
      return resource('dataset', {
        name: id,
        title: clean(pickLanguage(item.title), 200),
        description: clean(pickLanguage(item.description)),
        url: /^[\w-]+$/.test(id) ? `https://www.data.gv.at/datasets/${id}` : '',
        updated: /^\d{4}-\d{2}-\d{2}/.test(String(item.modified ?? '')) ? String(item.modified).slice(0, 10) : '',
        formats,
      });
    })
    .filter(Boolean);
}

const GEMEINDEN = readJson(join(ROOT, 'geo', 'gemeinden.json'), { gemeinden: {} }).gemeinden;
const BUND =
  /^(Bundes|BM[A-ZÖ]|BKA\b|BEV\b|Parlament|Statistik Austria|Umweltbundesamt|FMA\b|AMS\b|Rechnungshof|ASFINAG|ÖBB|RTR|AGES\b|AMA\b|GeoSphere|ZAMG|E-Control|Austro Control|Österreichische Nationalbibliothek|Volksanwaltschaft|Verfassungsgerichtshof|Verwaltungsgerichtshof)/;

const GEMEINDE_BY_LOWER = new Map(Object.keys(GEMEINDEN).map((key) => [key.toLowerCase(), key]));

// Finds the official municipality behind a loosely written place name: "St.Pölten", "Graz - Stadtbaudirektion",
// "80239 Warth (Vbg.)", "Saalfelden" (officially "Saalfelden am Steinernen Meer"). Returns the official name or null.
export function resolvePlace(text, loose = true) {
  const base = String(text)
    .replace(/^\d+\s+/, '')
    .replace(/\s*\([^)]*\)\s*$/, '')
    .replace(/St\.(?=\S)/g, 'St. ')
    .replace(/-NÖ$/, '')
    .trim();
  const exact = GEMEINDE_BY_LOWER.get(base.toLowerCase());
  if (exact || !loose) return exact ?? null;
  const beforeDash = GEMEINDE_BY_LOWER.get(base.split(' - ')[0].trim().toLowerCase());
  if (beforeDash) return beforeDash;
  const words = base.split(/\s+/);
  for (let n = words.length - 1; n >= 1; n--) {
    const shorter = GEMEINDE_BY_LOWER.get(words.slice(0, n).join(' ').toLowerCase());
    if (shorter) return shorter;
  }
  const longer = [...GEMEINDE_BY_LOWER.keys()].filter((key) => key.startsWith(`${base.toLowerCase()} `));
  return longer.length === 1 ? GEMEINDE_BY_LOWER.get(longer[0]) : null;
}

// data.gv.at lists the same publisher under several spellings, often with a postal address or a department attached.
// This reduces a raw name to one form and says on which level of government it sits and, for municipalities, where.
export function normalizePublisher(raw) {
  let name = clean(String(raw ?? '').split(',')[0], 120)
    .replace(/\s*\(IFG\)\s*$/, '')
    .trim();
  const magistrat = /^Magistrat(?:sdirektion)? (?:der )?(?:Landeshaupt)?[Ss]tadt (.+)$/.exec(name);
  if (magistrat) name = `Stadt ${magistrat[1]}`;
  if (!name) return null;
  const land = /^Land (.+)$/.exec(name);
  if (land && STATES.includes(land[1])) return { name, level: 'land', land: land[1] };
  const municipality = (key, title = key) => ({
    name: title,
    level: 'gemeinde',
    place: title,
    land: GEMEINDEN[key][0],
    lon: GEMEINDEN[key][1],
    lat: GEMEINDEN[key][2],
  });
  const local = /^(Stadtgemeinde|Marktgemeinde|Statutarstadt|Landeshauptstadt|Gemeinde|Stadt|Bezirkshauptmannschaft) (.+)$/.exec(name);
  if (local) {
    const key = resolvePlace(local[2]);
    if (local[1] === 'Bezirkshauptmannschaft') return key ? municipality(key, `BH ${key}`) : { name, level: 'gemeinde', place: name };
    return key ? municipality(key) : { name, level: 'gemeinde', place: local[2].trim() };
  }
  if (BUND.test(name)) return { name, level: 'bund' };
  const bare = resolvePlace(name, false);
  if (bare) return municipality(bare);
  return { name, level: 'weitere' };
}

export function mergePublishers(items) {
  const merged = new Map();
  for (const item of items ?? []) {
    const p = normalizePublisher(item?.id ?? item?.title);
    const count = Number(item?.count) || 0;
    if (!p || !count) continue;
    const known = merged.get(p.name);
    if (known) known.count += count;
    else merged.set(p.name, { ...p, count });
  }
  return [...merged.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'de'));
}

let publisherCache = null;
async function loadPublishers(url) {
  if (!publisherCache) {
    const body = JSON.parse(await fetchText(url, 'application/json'));
    const facet = (body?.result?.facets ?? []).find((f) => f.id === 'publisher');
    publisherCache = mergePublishers(facet?.items);
    if (!publisherCache.length) throw new Error('keine Herausgeber in der Antwort');
  }
  return publisherCache;
}

export function publisherResources(publishers, source) {
  return publishers
    .filter((p) => p.level === source.level && (!source.land || p.land === source.land))
    .map((p) =>
      resource('publisher', {
        name: p.name,
        title: p.place ?? p.name,
        description: `${p.count} ${p.count === 1 ? 'Datensatz' : 'Datensätze'} auf data.gv.at`,
        url: `https://www.data.gv.at/datasets?locale=de&query=${encodeURIComponent(p.place ?? p.name)}`,
        count: p.count,
      }),
    );
}

async function fetchText(url, accept) {
  if (!isPublicHttpsUrl(url)) throw new Error('keine öffentliche https-Adresse');
  const res = await fetchWithTimeout(url, { redirect: 'follow', headers: { accept } }, 45000);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  if (text.length > MAX_BODY) throw new Error('Antwort zu groß');
  return text;
}

export const limitOf = (source) => Math.min(source.limit ?? DEFAULT_LIMIT, 3000);

async function readSource(source, known) {
  const limit = limitOf(source);
  switch (source.kind) {
    case 'openapi':
      return parseOpenApi(JSON.parse(await fetchText(source.url, 'application/json'))).slice(0, limit);
    case 'wfs':
      return parseWfs(await fetchText(source.url, 'application/xml')).slice(0, limit);
    case 'wms':
      return parseWms(await fetchText(source.url, 'application/xml')).slice(0, limit);
    case 'wmts':
      return parseWmts(await fetchText(source.url, 'application/xml')).slice(0, limit);
    case 'datagvat': {
      const out = [];
      for (let page = 0; out.length < limit && page < 40; page++) {
        const url = new URL(source.url);
        url.searchParams.set('limit', '100');
        url.searchParams.set('page', String(page));
        const body = JSON.parse(await fetchText(url.href, 'application/json'));
        const items = parseDataGvAt(body);
        out.push(...items);
        if (items.length < 100 || out.length >= (body?.result?.count ?? 0)) break;
        await sleep(500);
      }
      return out.slice(0, limit);
    }
    case 'eurostat':
      return parseEurostat(await fetchText(source.url, 'text/plain')).slice(0, limit);
    case 'statistik-seiten':
    case 'statistik-publikationen':
      return (await readPages(source.kind, source.url, known, (url) => fetchText(url, 'text/html,application/xml'))).slice(0, limit);
    case 'statatlas':
      return (await readAtlas(source.url, (url) => fetchText(url, 'application/json'))).slice(0, limit);
    case 'datagvat-publishers':
      return publisherResources(await loadPublishers(source.url), source).slice(0, limit);
    default:
      throw new Error(`unbekannte Art "${source.kind}"`);
  }
}

const resourceKey = (r) => `${r.kind}|${r.name ?? r.title}`;

// What to store after a reading, or null if the previous state stays and the next run tries again.
// If only some sources of an entry fail, theirs would be missing from the new list. So the old state stays for up to
// two weeks. After that the new list counts, and whatever it lacks is carried over: the failed source may still have it.
export function settle(previous, next, sameSources) {
  const failed = next.sources.some((s) => !s.ok);
  if (!failed || !previous?.resources?.length) return next;
  if (!next.resources.length) return null;
  if (!sameSources) return next;
  if (Date.parse(next.fetched) - Date.parse(previous.fetched) < 2 * MAX_AGE_DAYS * DAY) return null;
  const found = new Set(next.resources.map(resourceKey));
  return { ...next, resources: [...next.resources, ...previous.resources.filter((r) => !found.has(resourceKey(r)))] };
}

if (isMain(import.meta.url)) {
  const force = process.argv.includes('--force');
  const entries = loadEntries()
    .map((l) => l.entry)
    .filter((e) => e.describe?.length);
  const now = Date.now();
  let refreshed = 0;
  let changes = readChanges();
  for (const entry of entries) {
    const file = join(DETAILS_DIR, `${entry.id}.json`);
    const previous = readJson(file, null);
    const key = (list) => JSON.stringify(list.map((s) => [s.kind, s.url, s.level ?? '', s.land ?? '']));
    const sameSources = previous && key(previous.sources) === key(entry.describe);
    if (!force && sameSources && now - Date.parse(previous.fetched) < MAX_AGE_DAYS * DAY) continue;

    const sources = [];
    const resources = [];
    const seen = new Set();
    for (const source of entry.describe) {
      try {
        const found = await readSource(source, previous?.resources ?? []);
        // A list that reached its limit may go on; removals cannot be told from what was cut off.
        const truncated = found.length >= limitOf(source);
        let added = 0;
        for (const r of found) {
          if (seen.has(resourceKey(r))) continue;
          seen.add(resourceKey(r));
          resources.push(r);
          added++;
        }
        sources.push({
          kind: source.kind,
          url: source.url,
          ...(source.level ? { level: source.level } : {}),
          ...(source.land ? { land: source.land } : {}),
          ok: true,
          count: added,
          ...(truncated ? { truncated: true } : {}),
        });
      } catch (err) {
        sources.push({
          kind: source.kind,
          url: source.url,
          ...(source.level ? { level: source.level } : {}),
          ...(source.land ? { land: source.land } : {}),
          ok: false,
          error: clean(err.message, 120),
        });
      }
    }
    const next = settle(previous, { fetched: new Date(now).toISOString(), sources, resources }, sameSources);
    if (!next) {
      console.log(
        `  ${entry.id}: Abruf fehlgeschlagen, alter Stand bleibt (${sources
          .map((s) => s.error)
          .filter(Boolean)
          .join('; ')})`,
      );
      continue;
    }
    if (sameSources) {
      const diff = diffDetails(previous, next, entry.describe.map(limitOf));
      changes = recordChange(changes, entry.id, diff, next.fetched.slice(0, 10));
      if (diff && (diff.added.length || diff.removed.length))
        console.log(`  ${entry.id}: ${diff.added.length} neu, ${diff.removed.length} entfernt`);
    }
    writeJson(file, next);
    refreshed++;
    console.log(
      `  ${entry.id}: ${next.resources.length} Einzelposten${
        sources.some((s) => !s.ok)
          ? ` (Fehler: ${sources
              .filter((s) => !s.ok)
              .map((s) => `${s.kind} ${s.error}`)
              .join('; ')})`
          : ''
      }`,
    );
  }
  writeChanges(changes);
  if (publisherCache) {
    writeJson(join(CATALOG, 'publishers.json'), publisherCache);
    console.log(`  ${publisherCache.length} Herausgeber von data.gv.at gespeichert.`);
  }
  console.log(`${refreshed} von ${entries.length} Beschreibungen aktualisiert.`);
}
