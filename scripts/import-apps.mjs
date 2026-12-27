// Imports the applications that people have registered on data.gv.at as built on Austrian open data.
// No language model is involved: title and description come from the registration, and an application is only
// taken over if its address is public, answers, and is not already in the catalog.
// catalog/imported.json remembers every application that was looked at, so each one is probed only once.
import { join } from 'node:path';
import {
  CATALOG,
  DAY,
  entryErrors,
  githubRepo,
  isMain,
  isPublicHttpsUrl,
  loadEntries,
  plainName,
  readJson,
  slugify,
  today,
  writeEntry,
  writeJson,
} from './lib.mjs';
import { fetchWithTimeout, mapLimit, readHead, sleep } from './net.mjs';
import { clean, pickLanguage } from './describe.mjs';
import { strayed } from './check.mjs';

const API = 'https://www.data.gv.at/api/hub/search/search?filter=resource_applications';
const SEEN_FILE = join(CATALOG, 'imported.json');
const MAX_NEW_PER_RUN = Number(process.env.IMPORT_MAX ?? 1200);
const DEAD = 'Adresse antwortet nicht';
const RETRY_AFTER_DAYS = 7;
const MAX_LIVENESS_ATTEMPTS = 3;

// Whether an application should be looked at in this run. Most outcomes are final, but an address that did not
// answer may have been down only for a moment: it gets three tries, a week apart. Older records without a count had one.
export function dueForCheck(record, now = Date.now()) {
  if (!record) return true;
  if (record.reason !== DEAD) return false;
  return (record.attempts ?? 1) < MAX_LIVENESS_ATTEMPTS && now - Date.parse(record.date) >= RETRY_AFTER_DAYS * DAY;
}

// Publishers of the datasets an application uses, mapped to the catalog entry that stands for them.
export const PUBLISHERS = {
  'Stadt Wien': { entry: 'wien-ogd', region: 'Wien' },
  'Bundesministerium für Justiz': { entry: 'firmenbuch-hvd' },
  'Geoland.at': { entry: 'basemap-at' },
  'geoland.at': { entry: 'basemap-at' },
  'Stadt Linz': { entry: 'linz-open-data', region: 'Linz' },
  'Statistik Austria': { entry: 'statistik-austria-ogd' },
  BEV: { entry: 'bev-stichtagsdaten' },
  Parlament: { entry: 'parlament-open-data' },
  ZAMG: { entry: 'geosphere-data-hub' },
  'Land Oberösterreich': { entry: 'land-ooe-open-data', region: 'Oberösterreich' },
  'Gemeinde Engerwitzdorf': { entry: 'engerwitzdorf-open-data', region: 'Engerwitzdorf' },
  'Land Tirol': { entry: 'land-tirol-open-data', region: 'Tirol' },
  'Land Salzburg': { entry: 'land-salzburg-open-data', region: 'Salzburg' },
  'Land Kärnten': { entry: 'land-kaernten-open-data', region: 'Kärnten' },
  'Land Steiermark': { entry: 'land-steiermark-open-data', region: 'Steiermark' },
  'Land Niederösterreich': { entry: 'land-noe-open-data', region: 'Niederösterreich' },
  'Land Vorarlberg': { entry: 'land-vorarlberg-open-data', region: 'Vorarlberg' },
  'Stadt Graz': { entry: 'graz-open-data', region: 'Graz' },
  'Stadt Innsbruck': { entry: 'innsbruck-open-data', region: 'Innsbruck' },
  'Stadt Salzburg': { entry: 'stadt-salzburg-open-data', region: 'Salzburg (Stadt)' },
};

const THEME_TAGS = {
  TRAN: 'mobilität',
  ENVI: 'umwelt',
  GOVE: 'verwaltung',
  REGI: 'stadt',
  HEAL: 'gesundheit',
  SOCI: 'gesellschaft',
  ECON: 'wirtschaft',
  AGRI: 'landwirtschaft',
  JUST: 'recht',
  ENER: 'energie',
  TECH: 'technologie',
};
// The theme EDUC means "education, culture and sport", so it holds swimming pools and ski maps as well as schools.
// It only counts as education when the title or description says so; otherwise it stands for leisure.
const EDUCATION =
  /(\b(schul|schül|volksschul|musikschul|hochschul|fachhochschul|kindergart|kinderbetreuung|lehrling|lehrstell|lehrkr|lehrer|matura|lernen\b|e-learning|unterricht|universit|studierend|studium|weiterbildung|erwachsenenbildung|bildung)|bildungs|schulen\b)/i;
export const isEducation = (text) => EDUCATION.test(String(text ?? ''));

const TYPE_TAGS = new Set([
  'visualisierung',
  'web-app',
  'mobile-app',
  'datenaufbereitungstools',
  'konzept',
  'partizipation',
  'tutorial',
  'tool',
]);

// Platforms that host many applications: the host name says nothing about who made the application.
const PLATFORMS = new Set([
  'github.com',
  'play.google.com',
  'apps.apple.com',
  'itunes.apple.com',
  'public.tableau.com',
  'youtube.com',
  'chrome.google.com',
  'addons.mozilla.org',
  'microsoft.com',
  'apps.microsoft.com',
]);
// Addresses that cannot show whether the application itself still exists.
const UNVERIFIABLE = new Set(['web.archive.org', 'twitter.com', 'x.com', 'facebook.com', 'm.facebook.com', 't.me']);

// Registrations use http for many sites that have long moved to https; the liveness check decides whether the upgrade works.
export function endpointOf(app) {
  return (Array.isArray(app.endpoint_url) ? app.endpoint_url : [app.endpoint_url])
    .map((u) =>
      String(u ?? '')
        .trim()
        .replace(/^http:\/\//i, 'https://'),
    )
    .find(isPublicHttpsUrl);
}

function summarize(title, description) {
  const plain = String(description ?? '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/www\.\S+/g, ' ')
    .replace(/\\([_*[\]()#-])/g, '$1')
    .replace(/[*#`]{1,3}/g, ' ')
    .replace(/(^|\W)_+|_+(?=\W|$)/g, '$1')
    .replace(/[[\]]/g, ' ');
  const text = clean(plain, 2000);
  if (text.length < 20) return `${title}: eine auf data.gv.at gemeldete Anwendung auf Basis offener Daten.`.slice(0, 320);
  if (text.length <= 320) return text;
  const cut = text.slice(0, 319);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return end > 120 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}…`;
}

// The year an application was registered on data.gv.at, if the record carries a plausible date.
export function yearOf(app) {
  const year = Number(/^(\d{4})-/.exec(String(app?.created ?? app?.issued ?? ''))?.[1]);
  return year >= 2005 && year <= new Date().getFullYear() ? year : null;
}

// What the survival analysis needs to know about every application, taken over or not: when it was registered and
// which catalog sources it names. Kept in catalog/imported.json next to the outcome.
export function facts(app) {
  const year = yearOf(app);
  const sources = [...new Set((app?.publisher ?? []).map((p) => PUBLISHERS[p]?.entry).filter(Boolean))];
  return { ...(year ? { year } : {}), ...(sources.length ? { sources } : {}) };
}

// Turns one registered application into a catalog entry, or says why not. `taken` holds ids and addresses already in use.
export function toEntry(app, taken) {
  const title = clean(pickLanguage(app.title), 80);
  const home = endpointOf(app);
  const appId = clean(app.id, 80);
  if (!title || title.length < 2) return { skip: 'kein Titel' };
  if (!/^[\w-]+$/.test(appId)) return { skip: 'keine gültige Kennung' };
  if (!home || home.length > 300) return { skip: 'keine öffentliche https-Adresse' };
  const host = new URL(home).hostname.replace(/^www\./, '');
  if (host === 'data.gv.at') return { skip: 'kein eigener Auftritt' };
  if (UNVERIFIABLE.has(host)) return { skip: 'nur Archivkopie oder Social-Media-Konto' };
  const address = home.replace(/\/+$/, '').toLowerCase();
  if (taken.addresses.has(address)) return { skip: 'Adresse bereits im Katalog' };

  const id = [slugify(title), slugify(`${title}-${appId.slice(0, 6)}`)].find((candidate) => candidate && !taken.ids.has(candidate));
  if (!id) return { skip: 'Name bereits vergeben' };

  const publishers = (app.publisher ?? []).map((p) => PUBLISHERS[p]).filter(Boolean);
  const buildsOn = [
    ...new Set([
      ...publishers.map((p) => p.entry),
      ...(/firmenbuch/i.test(`${title} ${pickLanguage(app.description) ?? ''}`) ? ['firmenbuch-hvd'] : []),
    ]),
  ].filter((entry) => taken.ids.has(entry));
  const region = publishers.map((p) => p.region).find(Boolean) ?? 'AT';
  const summary = summarize(title, pickLanguage(app.description));
  const themes = (app.themes ?? [])
    .map((t) => {
      const code = typeof t === 'string' ? t : t?.id;
      if (code === 'EDUC') return isEducation(`${title} ${summary}`) ? 'bildung' : 'freizeit';
      return THEME_TAGS[code];
    })
    .filter(Boolean);
  const types = (app.application_type ?? []).filter((t) => TYPE_TAGS.has(t));
  // Applications on the commercial register rarely name the ministry as publisher, so the title and description decide.
  const register = /firmenbuch/i.test(`${title} ${summary}`);
  const tags = [...new Set([...(register ? ['firmenbuch', 'unternehmen'] : []), ...themes, ...types])].slice(0, 6);

  const entry = {
    id,
    name: plainName(title),
    type: 'project',
    summary,
    provider: { name: PLATFORMS.has(host) ? 'auf data.gv.at gemeldet' : host.slice(0, 100), level: 'community' },
    ...(/\b(ki|ai|llm|gpt)\b|künstliche intelligenz|machine learning|chatbot|sprachmodell/i.test(`${title} ${summary}`)
      ? { ai: true }
      : {}),
    urls: {
      home,
      docs: `https://www.data.gv.at/applications/${appId}`,
      ...(githubRepo(home.replace(/\/+$/, '')) ? { repo: home.replace(/\/+$/, '') } : {}),
    },
    access: { auth: 'unknown' },
    region,
    tags: tags.length ? tags : ['anwendung'],
    ...(buildsOn.length ? { builds_on: buildsOn } : taken.ids.has('data-gv-at') ? { builds_on: ['data-gv-at'] } : {}),
    ...(yearOf(app) ? { since: yearOf(app) } : {}),
    provenance: { source: 'datagvat', generated: 'human', added: today() },
  };
  const errors = entryErrors(entry);
  if (errors.length) return { skip: `Schema: ${errors[0]}` };
  return { entry, address };
}

async function fetchAll() {
  const apps = [];
  for (let page = 0; page < 30; page++) {
    const res = await fetchWithTimeout(`${API}&limit=100&page=${page}`, { headers: { accept: 'application/json' } }, 45000);
    if (!res.ok) throw new Error(`data.gv.at antwortet mit HTTP ${res.status}`);
    const body = await res.json();
    const items = body?.result?.results ?? [];
    apps.push(...items);
    if (items.length < 100 || apps.length >= (body?.result?.count ?? 0)) break;
    await sleep(400);
  }
  return apps;
}

async function isLive(url, name) {
  try {
    const res = await fetchWithTimeout(url, { redirect: 'follow' }, 9000);
    const head = /html/i.test(res.headers.get('content-type') ?? '') ? await readHead(res) : (await res.body?.cancel(), '');
    // Only what can actually be verified gets in. A site that refuses the check may be long gone, and an address
    // that leads to something else or to a login does not show the application.
    return res.status >= 200 && res.status < 400 && !strayed(name, url, res.url, /<title[^>]*>([^<]{0,200})/i.exec(head)?.[1]);
  } catch {
    return false;
  }
}

if (isMain(import.meta.url)) {
  const seen = readJson(SEEN_FILE, {});
  const existing = loadEntries().map((l) => l.entry);
  const taken = {
    ids: new Set(existing.map((e) => e.id)),
    addresses: new Set(
      existing
        .flatMap((e) => [e.urls.home, e.urls.repo])
        .filter(Boolean)
        .map((u) => u.replace(/\/+$/, '').toLowerCase()),
    ),
  };
  let apps;
  try {
    apps = await fetchAll();
  } catch (err) {
    console.log(`Import übersprungen: ${err.message}`);
    process.exit(0);
  }
  const fresh = apps.filter((a) => a?.id && dueForCheck(seen[a.id])).slice(0, MAX_NEW_PER_RUN);
  const live = await mapLimit(fresh, 12, async (app) => {
    const url = endpointOf(app);
    return url ? isLive(url, clean(pickLanguage(app.title), 80)) : false;
  });

  const reasons = {};
  let added = 0;
  fresh.forEach((app, i) => {
    let outcome = toEntry(app, taken);
    if (outcome.entry && !live[i]) outcome = { skip: DEAD };
    if (outcome.entry) {
      writeEntry(outcome.entry);
      taken.ids.add(outcome.entry.id);
      taken.addresses.add(outcome.address);
      seen[app.id] = { status: 'aufgenommen', entry: outcome.entry.id, date: today(), ...facts(app) };
      added++;
    } else {
      const attempts = outcome.skip === DEAD ? { attempts: (seen[app.id]?.reason === DEAD ? (seen[app.id].attempts ?? 1) : 0) + 1 } : {};
      seen[app.id] = { status: 'übersprungen', reason: outcome.skip, ...attempts, date: today(), ...facts(app) };
      reasons[outcome.skip.replace(/^Schema:.*/, 'Schema')] = (reasons[outcome.skip.replace(/^Schema:.*/, 'Schema')] ?? 0) + 1;
    }
  });
  // Records written before year and sources were kept get them now.
  for (const app of apps) if (seen[app?.id]) Object.assign(seen[app.id], facts(app));
  // Entries imported before the year was recorded get it now.
  const byEntry = new Map(loadEntries().map((l) => [l.entry.id, l.entry]));
  let dated = 0;
  for (const app of apps) {
    const entry = byEntry.get(seen[app?.id]?.entry);
    const year = yearOf(app);
    if (!entry || entry.since || !year || entry.provenance.source !== 'datagvat') continue;
    const { provenance, ...rest } = entry;
    writeEntry({ ...rest, since: year, provenance });
    dated++;
  }
  if (dated) console.log(`  ${dated} Einträge um das Meldejahr ergänzt.`);
  writeJson(SEEN_FILE, Object.fromEntries(Object.entries(seen).sort(([a], [b]) => a.localeCompare(b))));
  console.log(`${apps.length} Anwendungen auf data.gv.at, ${fresh.length} neu geprüft, ${added} aufgenommen.`);
  for (const [reason, n] of Object.entries(reasons).sort((a, b) => b[1] - a[1])) console.log(`  ${n} übersprungen: ${reason}`);
}
