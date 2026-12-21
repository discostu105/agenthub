// Builds the static site, the JSON API and llms.txt into dist/.
import { cpSync, mkdirSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ROOT, CATALOG, loadEntries, catalogErrors, readJson, writeJson } from './lib.mjs';
import { readChanges } from './changes.mjs';

const DIST = join(ROOT, 'dist');
const config = readJson(join(ROOT, 'site.config.json'));
const SITE_URL = (process.env.SITE_URL ?? config.url).replace(/\/$/, '');
const MCP_URL = process.env.MCP_URL ?? config.mcp_url;

const TYPE_LABEL = { api: 'API', 'data-service': 'Datendienst', project: 'Projekt', product: 'Produkt' };
const LEVEL_LABEL = { bund: 'Bund', land: 'Länder', gemeinde: 'Gemeinde', forschung: 'Forschung', community: 'Community', unternehmen: 'Unternehmen' };
const AUTH_LABEL = { none: 'ohne Anmeldung', 'api-key': 'API-Key nötig', registration: 'Registrierung nötig', oauth: 'OAuth', unknown: 'unbekannt' };
const STATUS_LABEL = { live: 'erreichbar', blocked: 'nicht prüfbar', degraded: 'Seite nicht gefunden', down: 'nicht erreichbar', unverified: 'noch ungeprüft' };

const GEO = readJson(join(ROOT, 'geo', 'laender.json')).laender;
const PLACES = readJson(join(ROOT, 'geo', 'places.json'));

// Themes group entries in the atlas. An entry takes the theme of its first tag that belongs to one.
export const THEMES = [
  { id: 'mobilitaet', label: 'Mobilität', color: '#5cc8ff', tags: ['öffi', 'bahn', 'mobilität', 'verkehr', 'treibstoff', 'fahrplan', 'e-mobilität', 'laden', 'abfahrtstafel', 'infoscreen'] },
  { id: 'recht', label: 'Recht und Politik', color: '#c79bff', tags: ['recht', 'gesetze', 'judikatur', 'parlament', 'politik', 'gesetzgebung', 'transparenz', 'civic-tech', 'formalisierung'] },
  { id: 'umwelt', label: 'Wetter und Umwelt', color: '#5ee0a0', tags: ['wetter', 'klima', 'wasser', 'pegel', 'umwelt', 'hochwasser', 'luftgüte', 'warnungen', 'hitze', 'landwirtschaft', 'fernerkundung'] },
  { id: 'geo', label: 'Karten und Geodaten', color: '#ffb454', tags: ['geodaten', 'karten', 'kataster', 'grundstücke', 'grenzen', 'adressen', 'verwaltungsgrenzen', 'flächenwidmung', 'raumordnung', 'postleitzahlen', 'vorwahlen'] },
  { id: 'energie', label: 'Energie', color: '#ffe66b', tags: ['energie', 'strompreis'] },
  { id: 'wirtschaft', label: 'Wirtschaft und Unternehmen', color: '#b5e853', tags: ['firmenbuch', 'unternehmen', 'wirtschaft', 'gewerbe', 'arbeitsmarkt'] },
  { id: 'verwaltung', label: 'Verwaltung und Finanzen', color: '#ff8fa3', tags: ['open-data', 'katalog', 'statistik', 'gemeinde', 'gemeinden', 'finanzen', 'budget', 'gemeindefinanzen', 'steuern', 'finanzonline', 'e-government', 'e-rechnung', 'signatur', 'stammdaten', 'bevölkerung', 'erp', 'buchhaltung', 'verwaltung', 'metadaten', 'stadt'] },
  { id: 'bildung', label: 'Bildung und Forschung', color: '#9db4ff', tags: ['bildung', 'schulen', 'hochschulen', 'lehre', 'weiterbildung', 'forschung', 'forschungsdaten', 'wissenschaft'] },
  { id: 'sicherheit', label: 'Sicherheit und Einsätze', color: '#ff7a59', tags: ['sicherheit', 'feuerwehr', 'einsätze', 'alarmierung', 'notruf', 'polizei', 'rettung', 'katastrophenschutz'] },
  { id: 'gesellschaft', label: 'Kultur, Freizeit und Gesundheit', color: '#7ad7d0', tags: ['kultur', 'kulturerbe', 'museen', 'gesundheit', 'gesellschaft', 'freizeit', 'sport'] },
  { id: 'weiteres', label: 'Weiteres', color: '#9aa7bd', tags: [] },
];

export function themeOf(tags) {
  for (const tag of tags) {
    const theme = THEMES.find((t) => t.tags.includes(tag));
    if (theme) return theme.id;
  }
  return 'weiteres';
}

// Maps the free-text region of an entry to a federal state, or to 'AT' for everything nationwide or unknown.
export function locate(region) {
  if (GEO[region]) return { land: region };
  if (PLACES[region]) return { land: PLACES[region].land, place: region };
  return { land: 'AT' };
}

const MAP = { k: 146, lon0: 9.45, lat1: 49.07, cos: Math.cos((47.7 * Math.PI) / 180), width: 765, height: 395 };
const project = ([lon, lat]) => [Number(((lon - MAP.lon0) * MAP.cos * MAP.k).toFixed(1)), Number(((MAP.lat1 - lat) * MAP.k).toFixed(1))];
const num = (n) => n.toLocaleString('de-AT');

// The small night map on the start page: state outlines and one light per municipality that publishes open data.
export function lightsData() {
  const lands = Object.values(GEO).map((rings) => rings.map((ring) => `M${ring.map((p) => project(p).join(' ')).join('L')}Z`).join(''));
  const lights = readJson(join(CATALOG, 'publishers.json'), []).filter((p) => p.level === 'gemeinde' && p.lon).map((p) => [...project([p.lon, p.lat]), p.count]);
  return { width: MAP.width, height: MAP.height, lands, lights };
}

// Ranking. Availability scales everything; on top come reuse by other entries, how well the entry documents itself,
// how recent it is and, for repositories, GitHub stars. Explained for readers on the page "Über".
export function score(entry, status, metrics, dependents) {
  const available = { live: 1, unverified: 0.7, blocked: 0.6, degraded: 0.15, down: 0 }[status] ?? 0.6;
  const reuse = 30 * Math.min(1, Math.log2(1 + dependents) / Math.log2(1 + 200));
  const substance = (entry.urls.docs || entry.urls.spec ? 6 : 0) + (entry.example ? 4 : 0) + (entry.access?.license || metrics?.license ? 4 : 0) + (entry.access?.auth && entry.access.auth !== 'unknown' ? 6 : 0);
  let fresh;
  let sum = 0;
  let max = 70;
  if (metrics) {
    const age = (Date.now() - Date.parse(metrics.pushed ?? 0)) / 86400000;
    fresh = age < 90 ? 20 : age < 365 ? 12 : age < 1095 ? 5 : 0;
    max += 20;
    sum += 20 * Math.min(1, Math.log10((metrics.stars ?? 0) + 1) / 3.5);
  } else if (entry.since) {
    const age = new Date().getFullYear() - entry.since;
    fresh = age <= 0 ? 20 : age === 1 ? 14 : age <= 3 ? 8 : age <= 6 ? 3 : 0;
  } else {
    // Sources without a date are judged by being reachable: a live API is current by definition.
    fresh = entry.type === 'api' || entry.type === 'data-service' ? 14 : 0;
  }
  sum += reuse + substance + fresh;
  return Math.round((100 * available * sum) / max);
}

export function assemble(entries, statusMap, metricsMap) {
  const usedBy = new Map(entries.map((e) => [e.id, []]));
  for (const e of entries) for (const ref of e.builds_on ?? []) usedBy.get(ref)?.push(e.id);
  return entries
    .map((raw) => {
      // A tested address is an example call, even if nobody wrote one down.
      const e = raw.api?.test && !raw.example ? { ...raw, example: `curl "${raw.api.test}"` } : raw;
      const s = statusMap[e.id];
      // GitHub sometimes rate-limits the page check. If its API has just confirmed the repository, the entry exists.
      const status = s?.status === 'blocked' && metricsMap[e.id] && !metricsMap[e.id].archived ? 'live' : s?.status ?? 'unverified';
      return {
        ...e,
        ...locate(e.region),
        theme: themeOf(e.tags),
        year: e.since ?? (Number(String(metricsMap[e.id]?.created ?? '').slice(0, 4)) || null),
        status: { state: status, checked: s?.checked ?? null, archived: s?.archived === true },
        metrics: metricsMap[e.id] ?? null,
        used_by: usedBy.get(e.id),
        score: score(e, status, metricsMap[e.id], usedBy.get(e.id).length),
      };
    })
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'de'));
}

// Asset addresses carry a short content hash so browsers pick up a new version right after a deploy.
const assetVersion = {};
const hash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 10);
function assetText(name) {
  const text = readFileSync(join(ROOT, 'site', name), 'utf8');
  // Imports between modules carry the version too, otherwise an old module could meet a new page.
  return name.endsWith('.js') ? text.replace(/(from '\.\/)([\w-]+\.js)'/g, (_, start, file) => `${start}${file}?v=${hash(assetText(file))}'`) : text;
}
function asset(root, name) {
  assetVersion[name] ??= hash(assetText(name));
  return `${root}assets/${name}?v=${assetVersion[name]}`;
}

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Line icons, one per theme plus a few for controls. They sit once in every page and are referenced with <use>.
const ICONS = {
  mobilitaet: '<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 11h14M8.500 21l1.500-4M15.500 21 14 17M9 14h.01M15 14h.01"/>',
  recht: '<path d="M12 4v16M8 20h8M5 7h14M5 7l-2.500 6a2.700 2.700 0 0 0 5 0zM19 7l-2.500 6a2.700 2.700 0 0 0 5 0z"/>',
  umwelt: '<path d="M7 18.500h10a4 4 0 0 0 .7-7.940A6 6 0 0 0 6.200 11.600 3.500 3.500 0 0 0 7 18.500z"/>',
  geo: '<path d="M9 4 3.500 6.500V20L9 17.500l6 2.500 5.500-2.500V4L15 6.500zM9 4v13.500M15 6.500V20"/>',
  energie: '<path d="M13 3 5 14h6l-1 7 8-11h-6z"/>',
  wirtschaft: '<rect x="3" y="8" width="18" height="12" rx="2"/><path d="M9 8V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18"/>',
  verwaltung: '<path d="M4 20h16M5 9.500h14L12 4zM7 9.500V17M12 9.500V17M17 9.500V17M5 17h14"/>',
  bildung: '<path d="M2.500 9.500 12 5l9.500 4.500L12 14zM6.500 11.500V16c0 1.300 2.500 2.500 5.500 2.500s5.500-1.200 5.500-2.500v-4.500M21.500 9.500V15"/>',
  sicherheit: '<path d="M12 3l7.500 2.500V11c0 4.800-3 8.200-7.500 10-4.500-1.800-7.500-5.200-7.500-10V5.500zM12 8v5M12 16.200h.01"/>',
  gesellschaft: '<path d="M4 7h16a1 1 0 0 1 1 1v2.200a2 2 0 0 0 0 3.600V16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2.200a2 2 0 0 0 0-3.600V8a1 1 0 0 1 1-1zM14 7v2M14 11v2M14 15v2"/>',
  weiteres: '<rect x="4" y="4" width="6.500" height="6.500" rx="1.500"/><rect x="13.500" y="4" width="6.500" height="6.500" rx="1.500"/><rect x="4" y="13.500" width="6.500" height="6.500" rx="1.500"/><rect x="13.500" y="13.500" width="6.500" height="6.500" rx="1.500"/>',
  suche: '<circle cx="11" cy="11" r="6.500"/><path d="m20 20-4.300-4.300"/>',
  filter: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  zu: '<path d="M6 6l12 12M18 6 6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  winkel: '<path d="m6 9 6 6 6-6"/>',
};
const icon = (name) => `<svg class="i" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const SPRITE = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${Object.entries(ICONS).map(([id, body]) => `<symbol id="i-${id}" viewBox="0 0 24 24">${body}</symbol>`).join('')}</svg>`;

const NAV = [['karte', 'Karte', 'atlas/'], ['katalog', 'Katalog', '#katalog'], ['lebensdauer', 'Lebensdauer', 'lebensdauer/'], ['aenderungen', 'Änderungen', 'aenderungen/'], ['entwickler', 'Für Entwickler', 'entwickler/'], ['ueber', 'Über', 'ueber/']];

function page({ title, description, root, body, bodyClass = '', active = '', head = '' }) {
  const nav = NAV.map(([id, label, href]) => `<a href="${root}${href}"${id === active ? ' aria-current="page"' : ''}>${label}</a>`).join('\n    ');
  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="theme-color" content="#0b1020" media="${/home|atlas-page/.test(bodyClass) ? 'all' : '(prefers-color-scheme: dark)'}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:locale" content="de_AT">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 3 3'%3E%3Cpath fill='%23c8102e' d='M0 0h3v3H0z'/%3E%3Cpath fill='%23fff' d='M0 1h3v1H0z'/%3E%3C/svg%3E">
<link rel="preload" href="${root}assets/plex.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${asset(root, 'style.css')}">
<link rel="alternate" type="application/json" href="${root}api/v1/catalog.json" title="Katalog als JSON">
<link rel="alternate" type="application/atom+xml" href="${root}aenderungen.xml" title="Änderungen an den Quellen">
${head}</head>
<body${bodyClass ? ` class="${bodyClass}"` : ''}>
<a class="skip" href="#inhalt">Zum Inhalt springen</a>
${SPRITE}
<header class="top">
  <div class="topin">
  <a class="brand" href="${root || './'}"><span class="flag" aria-hidden="true"></span>${esc(config.title)}</a>
  <nav aria-label="Hauptnavigation">
    ${nav}
  </nav>${/home|atlas-page/.test(bodyClass) ? '' : `
  <form class="jump" action="${root || './'}" method="get" role="search">${icon('suche')}<input name="q" type="search" placeholder="Suchen" aria-label="Katalog durchsuchen" autocomplete="off" data-search><kbd aria-hidden="true">/</kbd></form>`}
  </div>
</header>
${body}
<footer class="foot">
  <div class="footin">
  <p>Einträge werden automatisch gefunden und täglich geprüft. Beschreibungen können Fehler enthalten.</p>
  <p><a href="${esc(config.repo)}/issues/new?template=eintrag.yml">Eintrag vorschlagen</a> <a href="${esc(config.repo)}/issues/new">Fehler melden</a> <a href="${esc(config.repo)}">Quellcode auf GitHub</a>${config.imprint_html ? ` <a href="${root}impressum/">Impressum</a>` : ''}</p>
  </div>
</footer>
<script src="${asset(root, 'keys.js')}" defer></script>
</body>
</html>
`;
}

function statusBadge(e) {
  return `<span class="status status-${e.status.state}">${STATUS_LABEL[e.status.state]}</span>`;
}

const themeColor = (id) => THEMES.find((t) => t.id === id).color;
const themeLabel = (id) => THEMES.find((t) => t.id === id).label;
const tile = (e) => `<span class="tile" style="--c:${themeColor(e.theme)}" title="${esc(themeLabel(e.theme))}">${icon(e.theme)}</span>`;
const mark = (e) => `<span class="tmark" style="--c:${themeColor(e.theme)}" title="${esc(themeLabel(e.theme))}"></span>`;
const builders = (n) => (n === 1 ? '1 Eintrag baut darauf' : `${n} Einträge bauen darauf`);

const TYPE_PLURAL = { api: 'APIs', 'data-service': 'Datendienste', project: 'Projekte', product: 'Produkte' };
const PROP_LABEL = { ki: 'Mit KI-Bezug', code: 'Quellcode offen', live: 'Zuletzt erreichbar', frei: 'Nicht kommerziell' };
const isCode = (url) => /^https:\/\/(github|gitlab)\.com\//.test(url ?? '');
export const propsOf = (e) => [e.ai && 'ki', (e.urls.repo || isCode(e.urls.home)) && 'code', e.status.state === 'live' && 'live', !e.commercial && 'frei'].filter(Boolean);

// Other words for a filter value. The search field offers the filter when someone types one of them.
const ALIASES = {
  type: { api: ['API', 'Schnittstelle', 'Schnittstellen'], 'data-service': ['Datendienst', 'Datenportal', 'Datenportale'], project: ['Projekt', 'App', 'Apps', 'Anwendung', 'Anwendungen'], product: ['Produkt'] },
  land: { AT: ['Österreich', 'bundesweit'], Wien: ['Vienna'], Niederösterreich: ['NÖ', 'St. Pölten'], Oberösterreich: ['OÖ', 'Linz'], Steiermark: ['Stmk', 'Graz'], Kärnten: ['Ktn', 'Klagenfurt'], Salzburg: ['Sbg'], Tirol: ['Innsbruck'], Vorarlberg: ['Vbg', 'Bregenz'], Burgenland: ['Bgld', 'Eisenstadt'] },
  auth: { none: ['ohne Key', 'ohne Schlüssel', 'ohne Login', 'ohne Registrierung'], 'api-key': ['API-Key', 'Schlüssel'], registration: ['Registrierung', 'Anmeldung nötig'] },
  level: { gemeinde: ['Gemeinde', 'Gemeinden', 'Städte'], land: ['Land', 'Bundesland', 'Bundesländer'], unternehmen: ['Firmen'], forschung: ['Universität', 'Uni'] },
  prop: { ki: ['KI', 'AI', 'Künstliche Intelligenz'], code: ['Open Source', 'Quellcode', 'GitHub'], live: ['erreichbar'], frei: ['ohne kommerzielle'] },
};

// One tick box per value. Counts are those of the whole catalog; app.js keeps them current.
function facetGroups(items) {
  const values = (get) => {
    const n = {};
    for (const e of items) for (const v of get(e)) n[v] = (n[v] ?? 0) + 1;
    return n;
  };
  const group = (key, title, get, options, extra = {}) => {
    const n = values(get);
    const list = (options ?? Object.entries(n).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'de')).map(([v]) => [v, v])).filter(([v]) => n[v]);
    const rows = list.map(([value, label, lead = '']) => {
      const names = [...new Set([label, value, ...(ALIASES[key]?.[value] ?? []), ...(extra.names?.(value) ?? [])])];
      return `<li class="opt" data-value="${esc(value)}" data-names="${esc(names.join('|'))}"><label><input type="checkbox">${lead}<span class="ol">${esc(label)}</span></label><button type="button" class="not" aria-pressed="false" aria-label="${esc(label)} ausschließen">ohne</button><span class="on">${n[value]}</span></li>`;
    }).join('');
    const long = list.length > 9;
    return `<details class="facet${extra.two ? ' two' : ''}" data-key="${key}" data-title="${esc(extra.short ?? title)}"${long ? ' data-long' : ''}${extra.closed ? '' : ' open'}>
<summary>${title}<span class="fsel" hidden></span>${icon('winkel')}</summary>
<div class="fbody">${extra.before ?? ''}${list.length > 14 ? `<input class="ffind" type="search" placeholder="${esc(extra.find)}" aria-label="${esc(extra.find)}" autocomplete="off">` : ''}
<ul>${rows}</ul>${long ? '<p class="none" hidden>Nichts davon im aktuellen Ergebnis</p><button type="button" class="all" hidden></button>' : ''}</div>
</details>`;
  };
  const dot = (t) => `<span class="tmark" style="--c:${t.color}"></span>`;
  const names = new Map(items.map((e) => [e.id, e.name]));
  const years = items.map((e) => e.year).filter(Boolean);
  const [from, to] = [Math.min(...years), Math.max(...years)];
  const yearFacet = `<details class="facet" data-key="years" data-title="Jahr" data-from="${from}" data-to="${to}" open>
<summary>Jahr<span class="fsel" hidden></span>${icon('winkel')}</summary>
<div class="fbody years"><div class="bars" aria-hidden="true">${Array.from({ length: to - from + 1 }, (_, i) => `<i data-year="${from + i}"><b></b></i>`).join('')}</div>
<div class="range"><input type="range" id="yfrom" min="${from}" max="${to}" value="${from}" aria-label="Von Jahr"><input type="range" id="yto" min="${from}" max="${to}" value="${to}" aria-label="Bis Jahr"></div>
<p class="ylabels" aria-hidden="true"><span>${from}</span><span>${to}</span></p></div>
</details>`;
  const vienna = project(PLACES.Wien ? [PLACES.Wien.lon, PLACES.Wien.lat] : [16.37, 48.21]);
  // Vienna is too small to hit on a map of this size, so it is drawn as a circle on top.
  const regionMap = `<svg class="landmap" viewBox="-6 -6 ${MAP.width + 12} ${MAP.height + 12}" aria-hidden="true">${Object.entries(GEO).filter(([land]) => land !== 'Wien').map(([land, rings]) => `<path data-land="${esc(land)}" fill-rule="evenodd" d="${rings.map((ring) => `M${ring.map((p) => project(p).map(Math.round).join(' ')).join('L')}Z`).join('')}"><title>${esc(land)}</title></path>`).join('')}<circle data-land="Wien" cx="${vienna[0]}" cy="${vienna[1]}" r="30"><title>Wien</title></circle></svg>`;
  return [
    group('type', 'Art', (e) => [e.type], Object.entries(TYPE_PLURAL)),
    group('theme', 'Thema', (e) => [e.theme], THEMES.map((t) => [t.id, t.label, dot(t)]), { names: (id) => [...THEMES.find((t) => t.id === id).label.split(/, | und /), ...THEMES.find((t) => t.id === id).tags] }),
    group('land', 'Region', (e) => [e.land], ['AT', ...Object.keys(GEO)].map((l) => [l, l === 'AT' ? 'Österreichweit' : l]), { before: regionMap, two: true }),
    group('prop', 'Eigenschaften', propsOf, Object.entries(PROP_LABEL)),
    group('source', 'Baut auf', (e) => e.builds_on ?? [], [...items].sort((a, b) => b.used_by.length - a.used_by.length).map((e) => [e.id, names.get(e.id)]), { find: 'Quelle finden' }),
    yearFacet,
    group('auth', 'Zugang', (e) => (e.access.auth === 'unknown' ? [] : [e.access.auth]), [['none', 'Ohne Anmeldung'], ['api-key', 'Mit API-Key'], ['registration', 'Mit Registrierung'], ['oauth', 'OAuth']]),
    group('level', 'Wer es anbietet', (e) => [e.provider.level], Object.entries({ ...LEVEL_LABEL, gemeinde: 'Städte und Gemeinden' }), { short: 'Anbieter', closed: true }),
    group('format', 'Format', (e) => e.access.formats ?? [], null, { find: 'Format finden', closed: true }),
    group('tag', 'Schlagwort', (e) => e.tags, null, { find: 'Schlagwort finden', closed: true }),
  ].join('\n');
}

// Shown under the search field while nothing is chosen. Each one is simply a set of filters.
function presets(items) {
  const newest = Math.max(...items.map((e) => e.year ?? 0));
  const n = (f) => items.filter(f).length;
  return [
    ['APIs ohne Anmeldung', 'art=api&zugang=none', n((e) => e.type === 'api' && e.access.auth === 'none')],
    ['Mit KI-Bezug', 'ki=1', n((e) => e.ai)],
    [`Neu ${newest}`, `jahr=${newest}`, n((e) => e.year === newest)],
    ['Projekte mit offenem Code', 'art=project&code=1', n((e) => e.type === 'project' && propsOf(e).includes('code'))],
    ['Auf Wiener Daten gebaut', 'quelle=wien-ogd', n((e) => e.builds_on?.includes('wien-ogd'))],
    ['Mobilität', 'thema=mobilitaet', n((e) => e.theme === 'mobilitaet')],
  ].filter(([, , count]) => count).map(([label, query, count]) => `<a class="pill" href="?${esc(query)}#katalog">${esc(label)} <span>${num(count)}</span></a>`).join('');
}

function indexPage(items, resourceCount) {
  const rows = items.map((e) => `
    <li class="row" data-id="${e.id}" data-type="${e.type}" data-theme="${e.theme}" data-level="${e.provider.level}" data-land="${esc(e.land)}" data-region="${esc(e.region === 'AT' ? '' : e.region ?? '')}" data-tags="${esc(e.tags.join(','))}" data-formats="${esc((e.access.formats ?? []).join(','))}" data-auth="${e.access.auth}" data-sources="${(e.builds_on ?? []).join(',')}" data-props="${propsOf(e).join(',')}" data-score="${e.score}" data-year="${e.year ?? ''}" data-used="${e.used_by.length}">
      ${tile(e)}
      <div class="main">
        <h3><a class="name" href="e/${e.id}/">${esc(e.name)}</a>${e.ai ? '<span class="badge">KI</span>' : ''}${e.commercial ? '<span class="badge">kommerziell</span>' : ''}</h3>
        <p class="summary">${esc(e.summary)}</p>
        <p class="meta"><span>${TYPE_LABEL[e.type]}</span><span class="prov">${esc(e.provider.name)}</span>${e.year ? `<span>seit ${e.year}</span>` : ''}${e.status.state === 'live' ? '' : statusBadge(e)}${e.tags.slice(0, 3).map((t) => `<a class="tag" href="?tag=${encodeURIComponent(t)}#katalog" data-tag="${esc(t)}">${esc(t)}</a>`).join('')}</p>
      </div>
      ${e.used_by.length ? `<p class="use"><b>${num(e.used_by.length)}</b> ${e.used_by.length === 1 ? 'baut darauf' : 'bauen darauf'}</p>` : ''}
    </li>`).join('');
  const publishers = readJson(join(CATALOG, 'publishers.json'), []).filter((p) => p.level === 'gemeinde' && p.lon).length;
  return page({
    title: `${config.title}: APIs, Daten und Projekte aus Österreich`,
    description: 'Offener, automatisch gepflegter Katalog für APIs, Datendienste und Projekte mit Österreich-Bezug. Für Menschen durchsuchbar, für Agenten per JSON und MCP abrufbar.',
    root: '',
    active: 'katalog',
    bodyClass: 'home',
    head: '<noscript><style>.facets,.finder,.toolbar .fld{display:none!important}.catalog{display:block}</style></noscript>\n',
    body: `<main id="inhalt">
<section class="hero">
  <div class="heroin">
    <div class="herotext">
      <h1>Womit man in Österreich bauen kann</h1>
      <p class="lede">Öffentliche APIs, offene Daten und die Projekte, die daraus entstehen. Täglich automatisch geprüft.</p>
      <p class="figures"><a href="#katalog"><b>${num(items.length)}</b> Einträge</a><a href="entwickler/#api"><b>${num(resourceCount)}</b> Endpunkte, Ebenen und Datensätze</a><a href="atlas/"><b>${num(publishers)}</b> Gemeinden mit offenen Daten</a></p>
    </div>
    <a class="heromap" href="atlas/" aria-label="Karte öffnen: jede Gemeinde mit offenen Daten als Lichtpunkt">
      <canvas id="lights" width="${MAP.width}" height="${MAP.height}"></canvas>
      <span class="heromapcta">Karte öffnen</span>
    </a>
  </div>
</section>
<div class="finder" id="finder">
  <div class="finderin">
    <div class="findrow">
      <label class="find">${icon('suche')}<span class="sr">Katalog durchsuchen</span><input id="q" type="search" placeholder="z. B. Mobilität API Wien" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" data-search><kbd aria-hidden="true">/</kbd></label>
      <button type="button" class="btn fopen" id="fopen" aria-haspopup="dialog">${icon('filter')}<span>Filter</span><b id="fnum" hidden></b></button>
    </div>
    <div class="strip" id="strip" role="group" aria-label="Filter">
      <div class="presets" id="presets">${presets(items)}</div>
      <div class="live" id="live"></div>
    </div>
  </div>
</div>
<section class="catalog" id="katalog" aria-label="Katalog">
  <dialog class="facets" id="facets" aria-label="Filter">
    <div class="fhead"><h2>Filter</h2><button type="button" class="link" data-reset hidden>Zurücksetzen</button><button type="button" class="iconbtn" id="fclose" aria-label="Schließen">${icon('zu')}</button></div>
    <div class="fscroll">
${facetGroups(items)}
    </div>
    <div class="ffoot"><button type="button" class="btn primary" id="fdone">${num(items.length)} Einträge zeigen</button></div>
  </dialog>
  <div class="results">
    <div class="toolbar">
      <h2 class="count" id="count" aria-live="polite">${num(items.length)} Einträge</h2>
      <label class="fld"><span>Reihung</span><select id="sort"><option value="">Empfohlen</option><option value="nutzung">Meistgenutzt</option><option value="neu">Neueste</option><option value="name">Name</option></select></label>
    </div>
    <p class="notice" id="notice" hidden></p>
    <ol class="list" id="list">${rows}
    </ol>
    <p class="more"><button type="button" class="btn" id="more" hidden>Mehr anzeigen</button></p>
    <div class="empty" id="empty" hidden>
      <h3>Dazu gibt es keinen Eintrag</h3>
      <div id="relax"></div>
      <p>Fehlt etwas? <a href="${esc(config.repo)}/issues/new?template=eintrag.yml">Eintrag vorschlagen</a></p>
    </div>
  </div>
</section>
</main>
<script src="${asset('', 'hero.js')}" defer></script>
<script src="${asset('', 'app.js')}" type="module"></script>`,
  });
}

const EVIDENCE_LABEL = {
  official: ['Der Anbieter beschreibt sie selbst', 'Beschreibung des Anbieters'],
  'open-data': ['Sie ist als offener Datensatz gemeldet', 'Eintrag im Datenkatalog'],
  code: ['Öffentlicher Code verwendet sie', 'Code ansehen'],
  response: ['Sie antwortet auf unseren Testaufruf', 'Antwort ansehen'],
};

// Plain addresses in a note become links; those with {placeholders} stay text.
const linked = (text) => esc(text).replace(/https:\/\/[^\s{}]+[^\s{}.,](?![^\s]*\{)/g, (url) => `<a href="${url}" rel="noopener">${url}</a>`);

// How to call the API: address, example, a real answer, documentation and how the catalog knows about it.
function apiSection(e) {
  const { endpoint, test, note, docs_note: docsNote, evidence } = e.api;
  const link = (url, label) => `<a href="${esc(url)}" rel="noopener">${label}</a>`;
  const docs = [e.urls.docs && link(e.urls.docs, 'Dokumentation'), e.urls.spec && link(e.urls.spec, 'Spezifikation')].filter(Boolean).join(', ');
  const [why, whyLink] = EVIDENCE_LABEL[evidence.kind];
  const source = evidence.url ?? (evidence.kind === 'response' ? test : null);
  const row = (label, value) => (value ? `<div><dt>${label}</dt><dd>${value}</dd></div>` : '');
  const day = (iso) => new Date(iso).toLocaleDateString('de-AT', { timeZone: 'Europe/Vienna' });
  return `<section class="call" id="aufruf"><h2>So rufst du die API auf</h2>
<dl>
${row('Adresse', endpoint && `<code>${esc(endpoint)}</code>`)}
${row('Zugang', AUTH_LABEL[e.access.auth])}
${row('Doku', [docs, esc(docsNote)].filter(Boolean).join('. '))}
${row('Beleg', `${why}${source ? `: ${link(source, whyLink)}` : ''}`)}
</dl>
${note ? `<p>${linked(note)}</p>` : ''}
${e.example ? `<h3>Beispielaufruf</h3><pre><code>${esc(e.example)}</code></pre>` : ''}
${e.sample ? `<h3>Echte Antwort${e.sample.cut ? ' (Anfang)' : ''}</h3><pre class="answer" tabindex="0"><code>${esc(e.sample.text)}${e.sample.cut ? '\n…' : ''}</code></pre>
<p class="stamp">${e.sample.format}, abgerufen am ${day(e.sample.fetched)}. ${link(e.sample.url, 'Ganze Antwort ansehen')}</p>` : ''}
</section>`;
}

function entryPage(e, byId, items, changeLog) {
  const card = (id) => {
    const o = byId.get(id);
    return `<li><a href="../${id}/">${mark(o)}<b>${esc(o.name)}</b><span>${TYPE_LABEL[o.type]}, ${esc(o.provider.name)}</span></a></li>`;
  };
  const cards = (ids) => {
    const sorted = [...ids].sort((a, b) => byId.get(b).score - byId.get(a).score);
    const first = sorted.slice(0, 12), rest = sorted.slice(12);
    return `<ul class="cards">${first.map(card).join('')}</ul>${rest.length ? `<details class="allrel"><summary>Alle ${ids.length} zeigen</summary><ul class="cards">${rest.map(card).join('')}</ul></details>` : ''}`;
  };
  const fact = (label, value) => (value ? `<div><dt>${label}</dt><dd>${value}</dd></div>` : '');
  const links = (e.type === 'api'
    ? [['API-Doku', e.urls.docs], ['Spezifikation', e.urls.spec], ['API testen', e.api?.test], ['Website', e.urls.home], ['Quellcode', e.urls.repo]]
    : [['Website', e.urls.home], ['Dokumentation', e.urls.docs], ['Spezifikation', e.urls.spec], ['Quellcode', e.urls.repo]])
    .filter(([, url]) => url)
    .map(([label, url], i) => `<li><a${i === 0 ? ' class="primary"' : ''} href="${esc(url)}" rel="noopener">${label}</a></li>`).join('');
  const checked = e.status.checked ? `, geprüft am ${new Date(e.status.checked).toLocaleDateString('de-AT', { timeZone: 'Europe/Vienna' })}` : '';
  const related = new Set([e.id, ...(e.builds_on ?? []), ...e.used_by]);
  const base = e.builds_on?.[0];
  const filtered = (param, value, label) => `<a href="../../?${param}=${encodeURIComponent(value)}#katalog">${esc(label)}</a>`;
  const similar = items.filter((o) => !related.has(o.id) && o.theme === e.theme && o.type === e.type)
    .sort((a, b) => (b.builds_on?.[0] === base && base ? 1 : 0) - (a.builds_on?.[0] === base && base ? 1 : 0) || b.score - a.score).slice(0, 4);
  const LEVEL_ONE = { bund: 'Bund', land: 'Land', gemeinde: 'Stadt oder Gemeinde', forschung: 'Forschung', community: 'Community', unternehmen: 'Unternehmen' };
  return page({
    title: `${e.name} | ${config.title}`,
    description: e.summary,
    root: '../../',
    head: watchedFor(e, byId).length ? `<link rel="alternate" type="application/atom+xml" href="../../feeds/${e.id}.xml" title="Änderungen an den Quellen von ${esc(e.name)}">\n` : '',
    body: `<main class="entry detail" id="inhalt">
<header class="dhead">
<p class="crumbs"><a href="../../#katalog">Katalog</a> ${filtered('thema', e.theme, themeLabel(e.theme))}</p>
<div class="dtitle">${tile(e)}<h1>${esc(e.name)}</h1></div>
<p class="lede">${esc(e.summary)}</p>
<ul class="links">${links}<li><a href="../../atlas/?e=${e.id}&amp;focus=1">Verknüpfungen im Atlas</a></li></ul>
</header>
<aside class="dside" aria-label="Eckdaten">
<dl class="facts">
  ${fact('Status', `${statusBadge(e)}${checked}`)}
  ${fact('Anbieter', esc(e.provider.name))}
  ${fact('Ebene', filtered('ebene', e.provider.level, LEVEL_ONE[e.provider.level]))}
  ${fact('Art', filtered('art', e.type, TYPE_LABEL[e.type]) + (e.commercial ? ', kommerzielles Angebot' : '') + (e.ai ? ', mit KI-Bezug' : ''))}
  ${fact('Zugang', e.access.auth === 'unknown' ? '' : filtered('zugang', e.access.auth, AUTH_LABEL[e.access.auth]))}
  ${fact('Lizenz', esc(e.access.license ?? e.metrics?.license ?? ''))}
  ${fact('Formate', (e.access.formats ?? []).map((f) => filtered('format', f, f)).join(', '))}
  ${fact('Region', e.region ? filtered('region', e.land, e.region === 'AT' ? 'Österreichweit' : e.region) : '')}
  ${fact('Seit', e.year ?? '')}
  ${fact('GitHub', e.metrics ? `${num(e.metrics.stars)} Sterne` : '')}
  ${fact('Inhalte', e.resources.length ? `<a href="#inhalte">${kindSummary(e.resources)}</a>` : '')}
  ${fact('Reihung', `${e.score} von 100 <a class="why" href="../../ueber/#reihung">Wie das entsteht</a>`)}
  ${fact('Schlagwörter', e.tags.map((t) => filtered('tag', t, t)).join(', '))}
</dl>
</aside>
${e.api ? apiSection(e) : ''}
<div class="dmain">
${!e.api && e.example ? `<h2>Beispielaufruf</h2><pre><code>${esc(e.example)}</code></pre>` : ''}
${e.builds_on?.length ? `<h2>Baut auf</h2>${cards(e.builds_on)}` : ''}
${e.used_by.length ? `<h2 id="nutzer">${builders(e.used_by.length)}</h2>${cards(e.used_by)}<p class="allin"><a href="../../?quelle=${e.id}#katalog">Im Katalog weiter filtern</a></p>` : ''}
${resourcesSection(e)}
${changesSection(e, byId, changeLog.events)}
${badgeSection(e, byId)}
${similar.length ? `<h2>Ähnliche Einträge</h2><ul class="cards">${similar.map((o) => card(o.id)).join('')}</ul>` : ''}
<p class="note">${e.provenance.generated === 'llm' ? 'Diese Beschreibung wurde automatisch erstellt. ' : ''}${e.provenance.source === 'datagvat' ? 'Beschreibung übernommen aus der Meldung auf data.gv.at. ' : ''}Aufgenommen am ${new Date(e.provenance.added).toLocaleDateString('de-AT')}.
<a href="../../api/v1/entries/${e.id}.json">Eintrag als JSON</a> <a href="${esc(config.repo)}/issues/new">Fehler melden</a></p>
</div>
</main>
${e.resources.length ? `<script src="${asset('../../', 'detail.js')}" type="module"></script>` : ''}`,
  });
}

function developersPage(items, resourceCount) {
  const sample = items.find((e) => e.id === 'wiener-linien-echtzeit') ?? items[0];
  const row = (path, what) => `<tr><td><a href="../${path}"><code>/${path}</code></a></td><td>${what}</td></tr>`;
  return page({
    title: `Für Entwickler | ${config.title}`,
    description: 'Der ganze Katalog als JSON, als llms.txt und als MCP-Server. Ohne Anmeldung, ohne Schlüssel.',
    root: '../',
    active: 'entwickler',
    body: `<main class="entry prose" id="inhalt">
<h1>Für Entwickler und Agenten</h1>
<p class="lede">Alles, was diese Seite zeigt, gibt es auch maschinenlesbar. Ohne Anmeldung, ohne Schlüssel, als statische Dateien, die einmal täglich neu gebaut werden.</p>

<h2 id="api">JSON-API</h2>
<table class="tbl">
<thead><tr><th>Adresse</th><th>Inhalt</th></tr></thead>
<tbody>
${row('api/v1/catalog.json', `Alle ${num(items.length)} Einträge mit Beschreibung, Adressen, Zugang, Status, Reihung und Verknüpfungen (<code>builds_on</code>, <code>used_by</code>)`)}
${row(`api/v1/entries/${sample.id}.json`, 'Ein einzelner Eintrag samt seiner Inhalte im Feld <code>resources</code>. Die Kennung steht in der Adresse jeder Eintragsseite')}
${row('api/v1/resources.json', `Alle ${num(resourceCount)} Endpunkte, Kartenebenen und Datensätze der Quellen als kompakte Liste`)}
${row('api/v1/atlas.json', 'Die Daten hinter der Karte: Einträge, Themen, Gemeinden mit Koordinaten und Datensatzzahl')}
${row('api/v1/schema.json', 'JSON Schema eines Eintrags')}
${row('api/v1/changes.json', 'Was die beobachteten Quellen neu anbieten oder nicht mehr anbieten, neueste zuerst')}
${row('api/v1/lebensdauer.json', 'Wie viele der auf data.gv.at gemeldeten Anwendungen noch antworten, nach Meldejahr und Quelle')}
</tbody>
</table>
<pre><code>curl -s ${SITE_URL}/api/v1/catalog.json \\
  | jq '.entries[] | select(.type == "api") | .name'</code></pre>
<p>Die Adressen unter <code>/api/v1/</code> bleiben stabil. Neue Felder können dazukommen, bestehende werden nicht umbenannt.</p>

<h2 id="feeds">Feeds und Abzeichen</h2>
<p>Unter <a href="../aenderungen.xml"><code>/aenderungen.xml</code></a> stehen alle <a href="../aenderungen/">Änderungen an den Quellen</a> als Atom-Feed. Jeder Eintrag, der selbst beobachtet wird oder auf einer beobachteten Quelle aufbaut, hat einen eigenen Feed unter <code>/feeds/&lt;kennung&gt;.xml</code>. Wer ein Projekt betreibt, abonniert also am besten den Feed des eigenen Eintrags.</p>
<p>Quellen, auf denen Projekte aufbauen, haben ein Abzeichen unter <code>/badge/&lt;kennung&gt;.svg</code>, das die Zahl dieser Projekte zeigt. Den fertigen Code zum Einbinden gibt es auf der jeweiligen Eintragsseite.</p>

<h2 id="llms">llms.txt</h2>
<p>Unter <a href="../llms.txt"><code>/llms.txt</code></a> steht der Katalog als eine Textdatei: je Eintrag eine Zeile mit Name, Art, Anbieter, Beschreibung und der Adresse des JSON. Gedacht für Sprachmodelle, die sich schnell einen Überblick holen.</p>

<h2 id="mcp">MCP-Server</h2>
${MCP_URL
    ? `<p>Der MCP-Server läuft unter <code>${esc(MCP_URL)}</code> und bietet vier Werkzeuge: <code>search_catalog</code>, <code>search_resources</code>, <code>get_entry</code> und <code>list_related</code>.</p>`
    : `<p>Ein MCP-Server mit vier Werkzeugen (<code>search_catalog</code>, <code>search_resources</code>, <code>get_entry</code>, <code>list_related</code>) liegt fertig im Repository unter <a href="${esc(config.repo)}/tree/main/mcp"><code>mcp/</code></a>. Er ist noch nicht öffentlich gehostet. Wer ihn selbst betreiben will, braucht ein Cloudflare-Konto und <code>npx wrangler deploy</code> im Ordner <code>mcp</code>.</p>`}

<h2 id="daten">Die Rohdaten</h2>
<p>Quelle der Wahrheit ist das <a href="${esc(config.repo)}">Git-Repository</a>: eine YAML-Datei je Eintrag unter <code>catalog/entries/</code>, dazu Prüfstatus, GitHub-Kennzahlen und die ausgelesenen Inhalte der Quellen. Jede Änderung ist dort nachvollziehbar.</p>
<p>Die beschriebenen APIs und Datensätze selbst gehören ihren Anbietern und stehen unter deren Lizenzen. Die Lizenz steht, wo bekannt, beim Eintrag.</p>
</main>`,
  });
}

function aboutPage(items) {
  const n = (f) => num(items.filter(f).length);
  return page({
    title: `Über | ${config.title}`,
    description: 'Was der AI Hub Austria ist, wie Einträge hineinkommen, wie geprüft und wie gereiht wird.',
    root: '../',
    active: 'ueber',
    body: `<main class="entry prose" id="inhalt">
<h1>Was das hier ist</h1>
<p class="lede">Ein offener Katalog dafür, womit man in Österreich Software bauen kann: öffentliche APIs und Daten von Bund, Ländern und Gemeinden, und die Projekte, die daraus entstanden sind.</p>
<p>Zwei Dinge soll er leisten. Zeigen, was es gibt, damit niemand eine Schnittstelle zum dritten Mal sucht. Und zeigen, was andere schon daraus gebaut haben, damit man darauf aufsetzen kann, statt von vorn zu beginnen.</p>
<p>Der Katalog ist ein privates Hobbyprojekt ohne kommerzielles Interesse. Er pflegt sich weitgehend selbst.</p>

<h2 id="quellen">Woher die Einträge kommen</h2>
<ul>
<li><strong>${n((e) => e.provenance.source === 'seed')} Quellen von Hand angelegt:</strong> die APIs und Datenportale von Bund, Ländern und Städten, jeweils mit geprüfter Adresse.</li>
<li><strong>${n((e) => e.provenance.source === 'datagvat')} Anwendungen von data.gv.at:</strong> dort melden Entwickler, was sie aus offenen Daten gebaut haben. Übernommen wird nur, was eine eigene, erreichbare Adresse hat.</li>
<li><strong>${n((e) => e.provenance.source === 'github')} Projekte von GitHub:</strong> eine tägliche Suche findet Repositories mit Österreich-Bezug. Aufgenommen wird ein Fund erst, wenn der Bezug wörtlich in seiner eigenen Beschreibung steht.</li>
<li><strong>Vorschläge:</strong> Jede und jeder kann einen <a href="${esc(config.repo)}/issues/new?template=eintrag.yml">Eintrag vorschlagen</a>. Es genügt eine Adresse.</li>
</ul>
<p>Was die Quellen im Einzelnen anbieten, liest der Katalog aus deren Selbstbeschreibung: OpenAPI-Dokumente, die Verzeichnisse von Geodiensten und die Datensatzlisten von data.gv.at. So werden auch einzelne Endpunkte, Kartenebenen und Datensätze durchsuchbar.</p>

<h2 id="pruefung">Wie geprüft wird</h2>
<p>Einmal täglich ruft eine automatische Prüfung jede Adresse auf. Aktuell sind ${n((e) => e.status.state === 'live')} von ${num(items.length)} Einträgen erreichbar.</p>
<ul>
<li><strong>Erreichbar:</strong> Die Seite antwortet und zeigt keine Fehlerseite.</li>
<li><strong>Nicht prüfbar:</strong> Die Seite weist automatische Abrufe ab, meist durch einen Bot-Schutz. Ob sie für Menschen funktioniert, weiß der Katalog dann nicht. Das betrifft derzeit ${n((e) => e.status.state === 'blocked')} Einträge.</li>
<li><strong>Seite nicht gefunden:</strong> Die Adresse meldet, dass es die Seite nicht mehr gibt. Nach 7 Tagen wird der Eintrag archiviert.</li>
<li><strong>Nicht erreichbar:</strong> Der Server antwortet nicht. Nach 30 Tagen wird der Eintrag archiviert.</li>
</ul>

<h2 id="reihung">Wie gereiht wird</h2>
<p>Die Reihung ist eine Zahl von 0 bis 100 und entsteht ohne menschliches Zutun aus vier Dingen:</p>
<ul>
<li><strong>Wiederverwendung:</strong> Wie viele andere Einträge bauen darauf auf? Das zählt am meisten.</li>
<li><strong>Auskunft:</strong> Gibt es Dokumentation, einen Beispielaufruf, eine bekannte Lizenz, klaren Zugang?</li>
<li><strong>Aktualität:</strong> Bei Repositories der letzte Commit, bei gemeldeten Anwendungen das Meldejahr.</li>
<li><strong>Zuspruch:</strong> Bei Repositories die GitHub-Sterne.</li>
</ul>
<p>Ist ein Eintrag nicht erreichbar, fällt die Zahl auf null. Zugriffszahlen dieser Seite fließen nicht ein, sie werden nicht erhoben.</p>

<h2 id="grenzen">Was der Katalog nicht kann</h2>
<ul>
<li>Beschreibungen stammen aus den Quellen selbst oder wurden automatisch erstellt. Sie können Fehler enthalten.</li>
<li>Die Markierung „KI-Bezug“ beruht auf Stichwörtern in der Beschreibung und ist unvollständig.</li>
<li>Erreichbar heißt, dass die Adresse antwortet. Ob ein Dienst inhaltlich noch gepflegt wird, prüft niemand.</li>
<li>Einträge mit dem Status „nicht prüfbar“ können tot sein, ohne dass der Katalog es merkt.</li>
<li>Die meisten Gemeinden veröffentlichen vor allem ihre Budgetdaten. Viele Lichtpunkte auf der Karte bedeuten also nicht viele verschiedene Datenarten.</li>
</ul>
<p>Etwas stimmt nicht? <a href="${esc(config.repo)}/issues/new">Fehler melden</a>.</p>

<h2 id="dank">Daten und Dank</h2>
<p>Datensatzzahlen und Anwendungen: <a href="https://www.data.gv.at" rel="noopener">data.gv.at</a>. Grenzen der Bundesländer und Lage der Gemeinden: Statistik Austria, vereinfacht von Flooh Perlot, CC BY 4.0. Schrift: IBM Plex Sans.</p>
</main>`,
  });
}

const KIND_LABEL = { endpoint: ['Endpunkt', 'Endpunkte'], layer: ['Ebene', 'Ebenen'], dataset: ['Datensatz', 'Datensätze'], publisher: ['Herausgeber', 'Herausgeber'] };

function kindSummary(resources) {
  const counts = {};
  for (const r of resources) counts[r.kind] = (counts[r.kind] ?? 0) + 1;
  return Object.entries(counts).map(([kind, n]) => `${n} ${KIND_LABEL[kind][n === 1 ? 0 : 1]}`).join(', ');
}

// The individual endpoints, layers or datasets a source describes itself with. All text here comes from the source and is escaped.
function resourcesSection(e) {
  const rs = e.resources;
  if (!rs.length) return '';
  const items = rs.map((r) => {
    const label = esc(r.title || r.name);
    const meta = [(r.formats ?? []).join(', '), r.updated ? `aktualisiert ${new Date(r.updated).toLocaleDateString('de-AT')}` : ''].filter(Boolean).join(', ');
    return `<li data-text="${esc([r.name, r.title, r.description].filter(Boolean).join(' ').toLowerCase())}">
      <span class="rtitle">${r.url ? `<a href="${esc(r.url)}" rel="noopener">${label}</a>` : label}</span>
      ${r.title && r.name && r.kind !== 'dataset' && r.kind !== 'publisher' ? `<code>${esc(r.name)}</code>` : ''}
      ${r.description && r.description !== r.title ? `<p>${esc(r.description)}</p>` : ''}
      ${meta ? `<span class="rmeta">${esc(meta)}</span>` : ''}
    </li>`;
  }).join('\n');
  return `<h2 id="inhalte">Was es hier gibt</h2>
<p class="rcount"><span id="rcount">${kindSummary(rs)}</span>, automatisch aus der Selbstbeschreibung der Quelle gelesen am ${new Date(e.resources_fetched).toLocaleDateString('de-AT', { timeZone: 'Europe/Vienna' })}.</p>
${rs.length > 12 ? `<label class="find small">${icon('suche')}<span class="sr">Inhalte durchsuchen</span><input id="rq" type="search" placeholder="Inhalte durchsuchen" autocomplete="off"></label>` : ''}
<ul class="resources" id="resources">${items}</ul>
<p class="empty" id="rempty" hidden>Kein Inhalt passt zu dieser Suche.</p>`;
}

// State capitals: entries that belong to a whole state are drawn around its capital on the night map.
const CAPITALS = { Wien: 'Wien', Niederösterreich: 'St. Pölten', Oberösterreich: 'Linz', Salzburg: 'Salzburg (Stadt)', Tirol: 'Innsbruck', Vorarlberg: 'Bregenz', Kärnten: 'Klagenfurt', Steiermark: 'Graz', Burgenland: 'Eisenstadt' };

// Everything the atlas draws, in one compact file.
export function atlasData(items) {
  const publishers = readJson(join(CATALOG, 'publishers.json'), []).filter((p) => p.level === 'gemeinde' && p.lon).map((p) => [p.name, p.land, p.lon, p.lat, p.count]);
  return {
    themes: THEMES.map(({ id, label, color }) => ({ id, label, color })),
    laender: GEO,
    places: PLACES,
    capitals: Object.fromEntries(Object.entries(CAPITALS).filter(([, place]) => PLACES[place])),
    publishers,
    entries: items.map((e) => ({ id: e.id, name: e.name, type: e.type, theme: e.theme, level: e.provider.level, provider: e.provider.name, land: e.land, place: e.place ?? null, ai: e.ai === true, score: e.score, year: e.year, summary: e.summary, builds_on: e.builds_on ?? [], used_by: e.used_by })),
  };
}

function atlasPage(items, resourceCount) {
  return page({
    title: `Karte | ${config.title}`,
    description: 'Vier Ansichten auf den Katalog: wo in Österreich offene Daten entstehen, was es zu welchem Thema gibt, wer worauf aufbaut und wie alles seit 2012 gewachsen ist.',
    root: '../',
    bodyClass: 'atlas-page',
    active: 'karte',
    body: `<main class="atlas" id="inhalt">
<h1 class="sr">Karte und Atlas der Quellen und Projekte</h1>
<div class="abar">
  <div class="atabs" role="group" aria-label="Ansicht wählen">
    <button type="button" data-view="map" aria-pressed="true">Landkarte</button>
    <button type="button" data-view="galaxy" aria-pressed="false">Galaxie</button>
    <button type="button" data-view="flow" aria-pressed="false">Geflecht</button>
    <button type="button" data-view="time" aria-pressed="false">Zeitreise</button>
  </div>
  <label class="asearch"><span class="sr">In der Karte suchen</span>
    <input id="aq" type="search" placeholder="Gemeinde oder Eintrag suchen" autocomplete="off" data-search>
  </label>
  <div class="ascroll">
    <div class="apresets" role="group" aria-label="Einstiege">
      <button type="button" data-preset="gemeinde" aria-pressed="false">Meine Gemeinde</button>
      <button type="button" data-preset="wien" aria-pressed="false">Wer nutzt Wiener Daten?</button>
      <button type="button" data-preset="ki" aria-pressed="false">KI-Projekte</button>
    </div>
    <div id="alegend" class="alegend" role="group" aria-label="Thema hervorheben"></div>
  </div>
</div>
<div class="astage">
  <canvas id="atlas" tabindex="0"
    aria-label="Karte mit ${items.length} Einträgen und ${resourceCount} Inhalten in vier Ansichten: Landkarte zeigt jede Gemeinde mit offenen Daten. Galaxie zeigt jeden Eintrag als Kreis, gruppiert nach Thema oder Quelle. Geflecht zeigt Quellen und die Projekte, die darauf aufbauen. Zeitreise zeigt das Wachstum über die Jahre. Dieselben Daten stehen als Liste im Katalog."></canvas>
  <p id="astatus" class="astatus" aria-live="polite">Karte wird geladen</p>
  <div class="azoom" role="group" aria-label="Ausschnitt">
    <button type="button" id="azin" aria-label="Vergrößern">+</button>
    <button type="button" id="azout" aria-label="Verkleinern">−</button>
    <button type="button" id="afit" aria-label="Alles zeigen" title="Alles zeigen">⤢</button>
  </div>
  <div id="agroup" class="agroup" role="group" aria-label="Gruppieren" hidden>
    <button type="button" data-group="quelle" aria-pressed="true">Nach Quelle</button>
    <button type="button" data-group="thema" aria-pressed="false">Nach Thema</button>
  </div>
  <div id="atime" class="atime" hidden>
    <button type="button" id="aplay">Abspielen</button>
    <label><span class="sr">Jahr</span><input id="ayear" type="range" step="1"></label>
    <output id="ayearlabel" for="ayear"></output>
  </div>
  <p id="atip" class="atip" hidden></p>
  <aside id="apanel" class="apanel" hidden></aside>
</div>
</main>
<script src="${asset('../', 'atlas.js')}" defer></script>`,
  });
}

// ---- Lebensdauer: what became of the applications registered on data.gv.at ----

const FATES = [
  { id: 'lebt', label: 'antwortet', color: 'var(--green)' },
  { id: 'unklar', label: 'nicht prüfbar', color: 'var(--unclear)' },
  { id: 'tot', label: 'antwortet nicht mehr', color: 'var(--red)' },
];

// The fate of one registered application: its address still answers, refuses the check, or no longer answers.
// Applications without an address of their own, and duplicates, cannot tell and are left out (null).
export function fateOf(record, statusMap, ids) {
  if (record.status === 'aufgenommen') {
    if (!ids.has(record.entry)) return null;
    const s = statusMap[record.entry];
    // Taken over today and not yet checked: the import itself has just seen it answer.
    if (!s) return 'lebt';
    if (s.archived || s.status === 'down' || s.status === 'degraded') return 'tot';
    return s.status === 'blocked' ? 'unklar' : 'lebt';
  }
  return /antwortet nicht|nicht gefunden/.test(record.reason ?? '') ? 'tot' : null;
}

const tally = (list) => {
  const t = { n: list.length, lebt: 0, unklar: 0, tot: 0 };
  for (const r of list) t[r.fate]++;
  return t;
};

export function survival(imported, statusMap, ids, names = new Map()) {
  const rows = Object.values(imported).map((r) => ({ year: r.year ?? null, sources: r.sources ?? [], fate: fateOf(r, statusMap, ids) })).filter((r) => r.fate);
  const years = [...new Set(rows.map((r) => r.year).filter(Boolean))].sort((a, b) => a - b)
    .map((year) => ({ year, ...tally(rows.filter((r) => r.year === year)) }));
  const sources = [...new Set(rows.flatMap((r) => r.sources))]
    .map((id) => ({ id, name: names.get(id) ?? id, ...tally(rows.filter((r) => r.sources.includes(id))) }))
    .filter((s) => s.n >= 10)
    .sort((a, b) => b.lebt / b.n - a.lebt / a.n || b.n - a.n);
  return { registered: Object.keys(imported).length, total: tally(rows), years, sources };
}

const pct = (part, whole) => (whole ? Math.round((100 * part) / whole) : 0);

// One horizontal bar per row, split into the three fates. Numbers stand next to each bar so colour is never the only cue.
function fateBars(rows, label) {
  return `<ol class="fates">${rows.map((r) => `
  <li><span class="flabel">${label(r)}</span><span class="fbar">${FATES.map((f) => (r[f.id] ? `<i style="--w:${(100 * r[f.id]) / r.n}%;--c:${f.color}" title="${r[f.id]} von ${r.n}: ${f.label}"></i>` : '')).join('')}</span><span class="fval"><b>${pct(r.lebt, r.n)} %</b> von ${num(r.n)}</span></li>`).join('')}
</ol>`;
}

function fateTable(rows, head, label) {
  return `<details class="ftable"><summary>Als Tabelle</summary><table class="tbl"><thead><tr><th>${head}</th><th>Gemeldet</th>${FATES.map((f) => `<th>${f.label}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr><td>${label(r)}</td><td>${num(r.n)}</td>${FATES.map((f) => `<td>${num(r[f.id])}</td>`).join('')}</tr>`).join('')}</tbody></table></details>`;
}

function lifespanPage(data) {
  const { total, years, sources } = data;
  const shown = years.filter((y) => y.n >= 5);
  const early = shown.slice(0, 4);
  const earlyT = tally([]);
  for (const y of early) for (const f of ['n', 'lebt', 'unklar', 'tot']) earlyT[f] += y[f];
  const recent = shown.filter((y) => y.year >= new Date().getFullYear() - 3);
  const recentT = tally([]);
  for (const y of recent) for (const f of ['n', 'lebt', 'unklar', 'tot']) recentT[f] += y[f];
  const legend = `<ul class="flegend">${FATES.map((f) => `<li><i style="--c:${f.color}"></i>${f.label}</li>`).join('')}</ul>`;
  return page({
    title: `Was aus den Apps wurde | ${config.title}`,
    description: `Von ${num(total.n)} auf data.gv.at gemeldeten Anwendungen mit eigener Adresse antworten noch ${pct(total.lebt, total.n)} Prozent. Ausgewertet nach Meldejahr und Datenquelle.`,
    root: '../',
    active: 'lebensdauer',
    body: `<main class="entry prose" id="inhalt">
<h1>Was aus den Apps wurde</h1>
<p class="lede">Seit 2012 melden Entwicklerinnen und Entwickler auf data.gv.at, was sie aus offenen Daten gebaut haben. Von ${num(total.n)} gemeldeten Anwendungen mit eigener Adresse antworten heute noch ${num(total.lebt)}, also ${pct(total.lebt, total.n)} Prozent.</p>
<div class="stats">
  <p><b>${pct(earlyT.lebt, earlyT.n)} %</b> der ${num(earlyT.n)} Anwendungen aus ${early[0]?.year} bis ${early.at(-1)?.year} antworten noch</p>
  <p><b>${pct(recentT.lebt, recentT.n)} %</b> der ${num(recentT.n)} Anwendungen aus ${recent[0]?.year} bis ${recent.at(-1)?.year}</p>
  <p><b>${num(total.tot)}</b> Adressen antworten nicht mehr</p>
</div>

<h2 id="jahre">Nach Meldejahr</h2>
<p>Anteil der Anwendungen eines Jahrgangs, deren Adresse heute antwortet.</p>
${legend}
${fateBars(shown, (r) => r.year)}
${fateTable(shown, 'Jahr', (r) => r.year)}

<h2 id="quellen">Nach Datenquelle</h2>
<p>Anwendungen, die Daten dieser Quelle nutzen, laut ihrer Meldung. Eine Anwendung kann mehrere Quellen nutzen. Gezeigt sind Quellen mit mindestens zehn Anwendungen.</p>
${legend}
${fateBars(sources, (r) => `<a href="../e/${r.id}/">${esc(r.name)}</a>`)}
${fateTable(sources, 'Quelle', (r) => `<a href="../e/${r.id}/">${esc(r.name)}</a>`)}

<h2 id="methode">Wie das gezählt wird</h2>
<ul>
<li><strong>Grundlage</strong> sind alle ${num(data.registered)} Anwendungen, die der Katalog auf data.gv.at gefunden hat. Das Meldejahr und die genutzten Quellen stammen aus der Meldung.</li>
<li><strong>Antwortet</strong> heißt: Die gemeldete Adresse liefert eine Seite und keine erkennbare Fehlerseite. Ob die Anwendung dahinter noch funktioniert oder gepflegt wird, prüft niemand. Eine Adresse, die inzwischen auf etwas ganz anderes zeigt, zählt also noch als lebendig.</li>
<li><strong>Antwortet nicht mehr</strong> heißt: Die Adresse war bei drei Versuchen im Abstand von einer Woche nicht erreichbar, oder sie zeigt seit einer Woche „nicht gefunden“, oder ein Eintrag im Katalog ist seither ausgefallen.</li>
<li><strong>Nicht prüfbar</strong> sind Adressen, die automatische Abrufe abweisen.</li>
<li><strong>Nicht gezählt</strong> sind Meldungen ohne eigene Adresse, nur mit einem Link auf ein Social-Media-Konto oder eine Archivkopie, und doppelte Meldungen.</li>
<li>Viele Anwendungen sind nie als Dauerbetrieb gedacht gewesen: Abschlussarbeiten, Wettbewerbsbeiträge, Prototypen. Dass sie verschwinden, ist kein Versagen. Die Zahlen zeigen, wie viel davon heute noch nachzunutzen ist.</li>
</ul>
<p>Die Zahlen werden täglich neu berechnet und stehen als <a href="../api/v1/lebensdauer.json">JSON</a> bereit. Die lebenden Anwendungen stehen im <a href="../?sort=neu#katalog">Katalog</a>.</p>
</main>`,
  });
}

// ---- Abzeichen: a small image sources can put on their own site ----

const projectsUsing = (e, byId) => e.used_by.filter((id) => ['project', 'product'].includes(byId.get(id)?.type)).length;

export function badgeSvg(count) {
  const left = 'AI Hub Austria';
  const right = `${num(count)} ${count === 1 ? 'Projekt baut' : 'Projekte bauen'} darauf`;
  // Fonts differ between systems; textLength pins every text to the width the badge was laid out for.
  const width = (text) => Math.round(text.length * 6.4);
  const lw = 6 + 10 + 5 + width(left) + 7;
  const rw = 7 + width(right) + 7;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${lw + rw}" height="20" role="img" aria-label="${esc(left)}: ${esc(right)}">
<title>${esc(left)}: ${esc(right)}</title>
<clipPath id="r"><rect width="${lw + rw}" height="20" rx="3"/></clipPath>
<g clip-path="url(#r)"><rect width="${lw}" height="20" fill="#0b1020"/><rect x="${lw}" width="${rw}" height="20" fill="#17704f"/></g>
<rect x="6" y="5" width="10" height="10" fill="#c8102e"/><rect x="6" y="8.33" width="10" height="3.33" fill="#fff"/>
<g fill="#fff" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11"><text x="21" y="14" textLength="${width(left)}" lengthAdjust="spacingAndGlyphs">${esc(left)}</text><text x="${lw + 7}" y="14" textLength="${width(right)}" lengthAdjust="spacingAndGlyphs">${esc(right)}</text></g>
</svg>
`;
}

function badgeSection(e, byId) {
  const n = projectsUsing(e, byId);
  if (!n) return '';
  const img = `${SITE_URL}/badge/${e.id}.svg`;
  const link = `${SITE_URL}/e/${e.id}/`;
  const alt = `${n} ${n === 1 ? 'Projekt baut' : 'Projekte bauen'} auf ${e.name} auf`;
  return `<h2 id="abzeichen">Auf der eigenen Website zeigen</h2>
<p>Dieses Abzeichen zeigt, wie viele Projekte im Katalog auf ${esc(e.name)} aufbauen. Die Zahl wird täglich aktualisiert.</p>
<p><a href="${esc(link)}"><img src="../../badge/${e.id}.svg" alt="${esc(alt)}"></a></p>
<p class="snip">HTML</p>
<pre><code>${esc(`<a href="${link}"><img src="${img}" alt="${alt}"></a>`)}</code></pre>
<p class="snip">Markdown</p>
<pre><code>${esc(`[![${alt}](${img})](${link})`)}</code></pre>`;
}

// ---- Änderungen: what sources added or dropped, and who is affected ----

const dateDe = (d) => new Date(d).toLocaleDateString('de-AT', { timeZone: 'Europe/Vienna' });
const itemLabel = (r) => `${esc(r.title ?? r.name)}${r.title && r.kind === 'layer' ? ` <code>${esc(r.name)}</code>` : ''}`;
const itemLink = (r) => (r.url ? `<a href="${esc(r.url)}" rel="noopener">${itemLabel(r)}</a>` : itemLabel(r));

function changeArticle(ev, byId, root) {
  const src = byId.get(ev.entry);
  const users = src?.used_by.length ?? 0;
  const list = (items, total, sign, label) => (total ? `<h4>${num(total)} ${label}</h4><ul class="clist">${items.map((r) => `<li><span aria-hidden="true">${sign}</span> ${itemLink(r)}</li>`).join('')}${total > items.length ? `<li>und ${num(total - items.length)} weitere</li>` : ''}</ul>` : '');
  const parts = [ev.added_total ? `${num(ev.added_total)} neu` : '', ev.removed_total ? `${num(ev.removed_total)} entfernt` : ''].filter(Boolean).join(', ');
  return `<article class="change">
  <h3><time datetime="${ev.date}">${dateDe(ev.date)}</time> <a href="${root}e/${ev.entry}/">${esc(src?.name ?? ev.entry)}</a></h3>
  <p>${parts}.${users ? ` <a href="${root}e/${ev.entry}/#nutzer">${builders(users)}</a>.` : ''}</p>
  <details><summary>Was sich geändert hat</summary>${list(ev.removed, ev.removed_total, '−', 'entfernt')}${list(ev.added, ev.added_total, '+', 'neu')}</details>
</article>`;
}

// The sources whose changes matter to an entry: itself, if it is watched, and everything it builds on that is.
const watchedFor = (e, byId) => [e.id, ...(e.builds_on ?? [])].filter((id) => byId.get(id)?.resources_fetched);

function changesSection(e, byId, events) {
  const watched = watchedFor(e, byId);
  if (!watched.length) return '';
  const mine = events.filter((ev) => watched.includes(ev.entry)).slice(0, 5);
  const names = watched.map((id) => esc(byId.get(id).name)).join(', ');
  return `<h2 id="aenderungen">Änderungen an ${watched.length === 1 && watched[0] === e.id ? 'dieser Quelle' : 'den Quellen'}</h2>
<p>Beobachtet ${watched.length === 1 && watched[0] === e.id ? 'wird, was diese Quelle über sich selbst verzeichnet' : `wird: ${names}`}. Neue und verschwundene Inhalte erscheinen hier und im <a href="../../feeds/${e.id}.xml">Feed</a>.</p>
${mine.length ? mine.map((ev) => changeArticle(ev, byId, '../../')).join('\n') : '<p>Seit Beginn der Beobachtung wurde keine Änderung festgestellt.</p>'}`;
}

function changesPage(items, byId, events, since) {
  const watched = items.filter((e) => e.resources_fetched).sort((a, b) => b.used_by.length - a.used_by.length || a.name.localeCompare(b.name, 'de'));
  return page({
    title: `Änderungen an den Quellen | ${config.title}`,
    description: 'Welche Endpunkte, Kartenebenen und Datensätze die Quellen neu anbieten oder nicht mehr anbieten, und welche Projekte davon betroffen sind. Als Feed abonnierbar.',
    root: '../',
    active: 'aenderungen',
    body: `<main class="entry prose" id="inhalt">
<h1>Änderungen an den Quellen</h1>
<p class="lede">Wer auf einer Schnittstelle aufbaut, merkt meist erst am Fehler, dass eine Kartenebene oder ein Datensatz verschwunden ist. Hier steht es vorher.</p>
<p>Der Katalog liest jede Woche, was ${num(watched.length)} Quellen über sich selbst verzeichnen: Endpunkte aus OpenAPI-Beschreibungen, Ebenen aus den Verzeichnissen der Geodienste, Datensätze und Herausgeber von data.gv.at. Kommt etwas dazu oder fällt etwas weg, steht es hier. Jede Eintragsseite hat einen eigenen Feed, der die Änderungen an allen Quellen zeigt, auf denen der Eintrag aufbaut.</p>
<ul class="links"><li><a class="primary" href="../aenderungen.xml">Alle Änderungen als Feed</a></li><li><a href="../api/v1/changes.json">Als JSON</a></li></ul>

<h2 id="neu">Zuletzt</h2>
${events.length ? events.slice(0, 60).map((ev) => changeArticle(ev, byId, '../')).join('\n') : `<p>Noch keine Änderung festgestellt${since ? `. Die Beobachtung läuft seit ${dateDe(since)}` : ''}. Verglichen wird nur, wenn eine Quelle vollständig geantwortet hat, damit ein Ausfall nicht als Verschwinden gilt.</p>`}

<h2 id="quellen">Beobachtete Quellen</h2>
<table class="tbl">
<thead><tr><th>Quelle</th><th>Bauen darauf</th><th>Feed</th></tr></thead>
<tbody>
${watched.map((e) => `<tr><td><a href="../e/${e.id}/">${esc(e.name)}</a><span class="sub">${kindSummary(e.resources) || 'keine Inhalte'}, gelesen am ${dateDe(e.resources_fetched)}</span></td><td>${num(e.used_by.length)}</td><td><a href="../feeds/${e.id}.xml">Feed</a></td></tr>`).join('\n')}
</tbody>
</table>
</main>`,
  });
}

const xmlEsc = esc;

function atomFeed({ id, title, link, events, byId }) {
  const updated = events[0] ? `${events[0].date}T00:00:00Z` : '2026-12-21T00:00:00Z';
  const items = events.slice(0, 50).map((ev) => {
    const src = byId.get(ev.entry);
    const name = src?.name ?? ev.entry;
    const summary = [ev.added_total ? `${ev.added_total} neu` : '', ev.removed_total ? `${ev.removed_total} entfernt` : ''].filter(Boolean).join(', ');
    const lines = [...ev.removed.map((r) => `− ${r.title ?? r.name}`), ...ev.added.map((r) => `+ ${r.title ?? r.name}`)];
    const more = ev.added_total + ev.removed_total - lines.length;
    return `<entry>
<id>${xmlEsc(`${SITE_URL}/aenderungen/#${ev.entry}-${ev.date}`)}</id>
<title>${xmlEsc(`${name}: ${summary}`)}</title>
<updated>${ev.date}T00:00:00Z</updated>
<link href="${xmlEsc(`${SITE_URL}/e/${ev.entry}/`)}"/>
<content type="text">${xmlEsc([...lines, ...(more > 0 ? [`und ${more} weitere`] : [])].join('\n'))}</content>
</entry>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
<id>${xmlEsc(id)}</id>
<title>${xmlEsc(title)}</title>
<updated>${updated}</updated>
<author><name>${xmlEsc(config.title)}</name></author>
<link rel="self" href="${xmlEsc(id)}"/>
<link href="${xmlEsc(link)}"/>
${items}
</feed>
`;
}

function llmsTxt(items) {
  const lines = items.map((e) => `- [${e.name}](${SITE_URL}/api/v1/entries/${e.id}.json): ${TYPE_LABEL[e.type]}, ${e.provider.name}. ${e.summary}`);
  return `# ${config.title}

> Katalog für APIs, Datendienste und Projekte mit Österreich-Bezug. Automatisch gepflegt und täglich geprüft.

Der gesamte Katalog liegt als JSON unter ${SITE_URL}/api/v1/catalog.json, das Schema eines Eintrags unter ${SITE_URL}/api/v1/schema.json.
Felder je Eintrag: urls (home, docs, spec, repo), access (auth, license, formats), builds_on und used_by (Abhängigkeiten zwischen Einträgen), status, score.
Einzelne Endpunkte, Kartenebenen und Datensätze der Quellen stehen im Feld resources der Einzeleinträge und gesammelt unter ${SITE_URL}/api/v1/resources.json.
${MCP_URL ? `MCP-Server: ${MCP_URL}\n` : ''}
## Einträge

${lines.join('\n')}
`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const loaded = loadEntries();
  const problems = catalogErrors(loaded);
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }

  const samples = readJson(join(CATALOG, 'samples.json'), {});
  const all = assemble(loaded.map((l) => l.entry), readJson(join(CATALOG, 'status.json'), {}), readJson(join(CATALOG, 'metrics.json'), {}));
  const items = all.filter((e) => !e.status.archived);
  const byId = new Map(all.map((e) => [e.id, e]));
  for (const e of items) {
    e.builds_on = (e.builds_on ?? []).filter((id) => !byId.get(id).status.archived);
    e.used_by = e.used_by.filter((id) => !byId.get(id).status.archived);
  }

  for (const e of all) {
    const details = readJson(join(CATALOG, 'details', `${e.id}.json`), null);
    e.resources = details?.resources ?? [];
    e.resource_count = e.resources.length;
    if (details) e.resources_fetched = details.fetched;
    delete e.describe;
    if (e.api?.test && samples[e.id]?.url === e.api.test) e.sample = samples[e.id];
  }

  const changeLog = readChanges();
  rmSync(DIST, { recursive: true, force: true });
  mkdirSync(join(DIST, 'assets'), { recursive: true });
  for (const name of readdirSync(join(ROOT, 'site'))) writeFileSync(join(DIST, 'assets', name), assetText(name));
  cpSync(join(ROOT, 'node_modules', '@fontsource-variable', 'ibm-plex-sans', 'files', 'ibm-plex-sans-latin-wght-normal.woff2'), join(DIST, 'assets', 'plex.woff2'));

  writeFileSync(join(DIST, '.nojekyll'), '');
  for (const e of items) {
    mkdirSync(join(DIST, 'e', e.id), { recursive: true });
    writeFileSync(join(DIST, 'e', e.id, 'index.html'), entryPage(e, byId, items, changeLog));
    writeJson(join(DIST, 'api', 'v1', 'entries', `${e.id}.json`), e);
  }
  const slim = items.map(({ resources, sample, ...rest }) => rest);
  writeJson(join(DIST, 'api', 'v1', 'catalog.json'), { generated: new Date().toISOString(), count: items.length, entries: slim });
  // Compact index of every endpoint, layer and dataset: [entry id, kind, name, title].
  const index = items.flatMap((e) => e.resources.map((r) => [e.id, r.kind, r.name ?? '', r.title ?? '', r.count ?? 0]));
  writeFileSync(join(DIST, 'api', 'v1', 'resources.json'), JSON.stringify({ generated: new Date().toISOString(), count: index.length, fields: ['entry', 'kind', 'name', 'title', 'count'], resources: index }));
  cpSync(join(CATALOG, 'schema.json'), join(DIST, 'api', 'v1', 'schema.json'));
  writeFileSync(join(DIST, 'llms.txt'), llmsTxt(items));
  writeFileSync(join(DIST, 'api', 'v1', 'atlas.json'), JSON.stringify(atlasData(items)));
  writeFileSync(join(DIST, 'api', 'v1', 'lights.json'), JSON.stringify(lightsData()));
  writeFileSync(join(DIST, 'index.html'), indexPage(items, index.length));
  const visible = new Set(items.map((e) => e.id));
  const events = changeLog.events.filter((ev) => visible.has(ev.entry));
  writeJson(join(DIST, 'api', 'v1', 'changes.json'), { since: changeLog.since, events });
  writeFileSync(join(DIST, 'aenderungen.xml'), atomFeed({ id: `${SITE_URL}/aenderungen.xml`, title: `Änderungen an den Quellen | ${config.title}`, link: `${SITE_URL}/aenderungen/`, events, byId }));
  mkdirSync(join(DIST, 'feeds'), { recursive: true });
  for (const e of items) {
    const watched = watchedFor(e, byId);
    if (!watched.length) continue;
    writeFileSync(join(DIST, 'feeds', `${e.id}.xml`), atomFeed({ id: `${SITE_URL}/feeds/${e.id}.xml`, title: `Änderungen an den Quellen von ${e.name}`, link: `${SITE_URL}/e/${e.id}/#aenderungen`, events: events.filter((ev) => watched.includes(ev.entry)), byId }));
  }
  mkdirSync(join(DIST, 'badge'), { recursive: true });
  for (const e of items) if (projectsUsing(e, byId)) writeFileSync(join(DIST, 'badge', `${e.id}.svg`), badgeSvg(projectsUsing(e, byId)));
  const lifespan = survival(readJson(join(CATALOG, 'imported.json'), {}), readJson(join(CATALOG, 'status.json'), {}), new Set(all.map((e) => e.id)), new Map(all.map((e) => [e.id, e.name])));
  writeJson(join(DIST, 'api', 'v1', 'lebensdauer.json'), { generated: new Date().toISOString(), ...lifespan });
  for (const [dir, html] of [['entwickler', developersPage(items, index.length)], ['ueber', aboutPage(items)], ['lebensdauer', lifespanPage(lifespan)], ['aenderungen', changesPage(items, byId, events, changeLog.since)]]) {
    mkdirSync(join(DIST, dir), { recursive: true });
    writeFileSync(join(DIST, dir, 'index.html'), html);
  }
  mkdirSync(join(DIST, 'atlas'), { recursive: true });
  writeFileSync(join(DIST, 'atlas', 'index.html'), atlasPage(items, index.length));
  writeFileSync(join(DIST, '404.html'), page({ title: `Nicht gefunden | ${config.title}`, description: 'Diese Seite gibt es nicht.', root: `${new URL(SITE_URL).pathname.replace(/\/$/, '')}/`, body: `<main class="entry prose" id="inhalt"><h1>Diese Seite gibt es nicht</h1><p class="lede">Vielleicht wurde der Eintrag archiviert, weil seine Adresse 30 Tage lang nicht erreichbar war.</p><ul class="links"><li><a class="primary" href="${new URL(SITE_URL).pathname.replace(/\/$/, '')}/#katalog">Zum Katalog</a></li><li><a href="${new URL(SITE_URL).pathname.replace(/\/$/, '')}/atlas/">Zur Karte</a></li></ul></main>` }));
  if (config.imprint_html) {
    mkdirSync(join(DIST, 'impressum'), { recursive: true });
    writeFileSync(join(DIST, 'impressum', 'index.html'), page({ title: `Impressum | ${config.title}`, description: 'Impressum', root: '../', body: `<main class="entry prose" id="inhalt"><h1>Impressum</h1>${config.imprint_html}</main>` }));
  }
  console.log(`${items.length} Einträge mit ${index.length} Inhalten gebaut${all.length > items.length ? `, ${all.length - items.length} archiviert` : ''}.`);
}
