// What the catalog says about an entry: its kind, theme, place, score and relations. Pure functions and labels.
import { reuseOf } from './bausteine.mjs';
import { GEO, PLACES } from './karte.mjs';
import { DAY } from './lib.mjs';

export const TYPE_LABEL = { api: 'API', 'data-service': 'Datendienst', baustein: 'Baustein', project: 'Anwendung', product: 'Produkt' };

// Projects stand on two shelves: building blocks others can use, and applications to look at.
export const shelfOf = (e) => (e.reuse ? 'baustein' : e.type);
export const isSource = (e) => e.type === 'api' || e.type === 'data-service';
export const LEVEL_LABEL = {
  eu: 'EU',
  bund: 'Bund',
  land: 'Länder',
  gemeinde: 'Gemeinde',
  forschung: 'Forschung',
  community: 'Community',
  unternehmen: 'Unternehmen',
};
export const AUTH_LABEL = {
  none: 'ohne Anmeldung',
  'api-key': 'API-Key nötig',
  registration: 'Registrierung nötig',
  oauth: 'OAuth',
  unknown: 'unbekannt',
};
export const STATUS_LABEL = {
  live: 'erreichbar',
  blocked: 'nicht prüfbar',
  degraded: 'Seite nicht gefunden',
  down: 'nicht erreichbar',
  moved: 'führt woandershin',
  unverified: 'noch ungeprüft',
};

// Themes group entries in the atlas. An entry takes the theme of its first tag that belongs to one.
export const THEMES = [
  {
    id: 'mobilitaet',
    label: 'Mobilität',
    color: '#5cc8ff',
    tags: ['öffi', 'bahn', 'mobilität', 'verkehr', 'treibstoff', 'fahrplan', 'e-mobilität', 'laden', 'abfahrtstafel', 'infoscreen'],
  },
  {
    id: 'recht',
    label: 'Recht und Politik',
    color: '#c79bff',
    tags: ['recht', 'gesetze', 'judikatur', 'parlament', 'politik', 'gesetzgebung', 'transparenz', 'civic-tech', 'formalisierung'],
  },
  {
    id: 'umwelt',
    label: 'Wetter und Umwelt',
    color: '#5ee0a0',
    tags: [
      'wetter',
      'klima',
      'wasser',
      'pegel',
      'umwelt',
      'hochwasser',
      'luftgüte',
      'warnungen',
      'hitze',
      'landwirtschaft',
      'fernerkundung',
    ],
  },
  {
    id: 'geo',
    label: 'Karten und Geodaten',
    color: '#ffb454',
    tags: [
      'geodaten',
      'karten',
      'kataster',
      'grundstücke',
      'grenzen',
      'adressen',
      'verwaltungsgrenzen',
      'flächenwidmung',
      'raumordnung',
      'postleitzahlen',
      'vorwahlen',
    ],
  },
  { id: 'energie', label: 'Energie', color: '#ffe66b', tags: ['energie', 'strompreis'] },
  {
    id: 'wirtschaft',
    label: 'Wirtschaft und Unternehmen',
    color: '#b5e853',
    tags: ['firmenbuch', 'unternehmen', 'wirtschaft', 'gewerbe', 'arbeitsmarkt'],
  },
  {
    id: 'verwaltung',
    label: 'Verwaltung und Finanzen',
    color: '#ff8fa3',
    tags: [
      'open-data',
      'katalog',
      'statistik',
      'gemeinde',
      'gemeinden',
      'finanzen',
      'budget',
      'gemeindefinanzen',
      'steuern',
      'finanzonline',
      'e-government',
      'e-rechnung',
      'signatur',
      'stammdaten',
      'bevölkerung',
      'erp',
      'buchhaltung',
      'verwaltung',
      'metadaten',
      'stadt',
    ],
  },
  {
    id: 'bildung',
    label: 'Bildung und Forschung',
    color: '#9db4ff',
    tags: ['bildung', 'schulen', 'hochschulen', 'lehre', 'weiterbildung', 'forschung', 'forschungsdaten', 'wissenschaft'],
  },
  {
    id: 'sicherheit',
    label: 'Sicherheit und Einsätze',
    color: '#ff7a59',
    tags: ['sicherheit', 'feuerwehr', 'einsätze', 'alarmierung', 'notruf', 'polizei', 'rettung', 'katastrophenschutz'],
  },
  {
    id: 'gesellschaft',
    label: 'Kultur, Freizeit und Gesundheit',
    color: '#7ad7d0',
    tags: ['kultur', 'kulturerbe', 'museen', 'gesundheit', 'gesellschaft', 'freizeit', 'sport'],
  },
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

// Ranking. Availability scales everything; on top come reuse by other entries, how well the entry documents itself,
// how recent it is and, for repositories, GitHub stars. Explained for readers on the page "Über".
export const WEIGHT = { reuse: 30, substance: 20, fresh: 20, stars: 20 };

export function score(entry, status, metrics, dependents) {
  const available = { live: 1, unverified: 0.7, blocked: 0.6, moved: 0.2, degraded: 0.15, down: 0 }[status] ?? 0.6;
  const reuse = WEIGHT.reuse * Math.min(1, Math.log2(1 + dependents) / Math.log2(1 + 200));
  const substance =
    (entry.urls.docs || entry.urls.spec ? 6 : 0) +
    (entry.example ? 4 : 0) +
    (entry.access?.license || metrics?.license ? 4 : 0) +
    (entry.access?.auth && entry.access.auth !== 'unknown' ? 6 : 0);
  let fresh;
  let sum = 0;
  let max = WEIGHT.reuse + WEIGHT.substance + WEIGHT.fresh;
  if (metrics) {
    const age = (Date.now() - Date.parse(metrics.pushed ?? 0)) / DAY;
    fresh = age < 90 ? 20 : age < 365 ? 12 : age < 1095 ? 5 : 0;
    max += WEIGHT.stars;
    sum += WEIGHT.stars * Math.min(1, Math.log10((metrics.stars ?? 0) + 1) / 3.5);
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

export function assemble(entries, statusMap, metricsMap, blocks = {}) {
  const usedBy = new Map(entries.map((e) => [e.id, []]));
  for (const e of entries) for (const ref of e.builds_on ?? []) usedBy.get(ref)?.push(e.id);
  return entries
    .map((raw) => {
      // A tested address is an example call, even if nobody wrote one down.
      const e = raw.api?.test && !raw.example ? { ...raw, example: `curl "${raw.api.test}"` } : raw;
      const s = statusMap[e.id];
      // GitHub sometimes rate-limits the page check. If its API has just confirmed the repository, the entry exists.
      const status = s?.status === 'blocked' && metricsMap[e.id] && !metricsMap[e.id].archived ? 'live' : (s?.status ?? 'unverified');
      return {
        ...e,
        ...locate(e.region),
        theme: themeOf(e.tags),
        year: e.since ?? (Number(String(metricsMap[e.id]?.created ?? '').slice(0, 4)) || null),
        status: {
          state: status,
          checked: s?.checked ?? null,
          archived: s?.archived === true,
          ...(status === 'moved' ? { moved_to: s.moved_to } : {}),
        },
        metrics: metricsMap[e.id] ?? null,
        ...(blocks[e.id] && !s?.archived ? { reuse: reuseOf(e, metricsMap[e.id], blocks[e.id]) ?? undefined } : {}),
        used_by: usedBy.get(e.id),
        score: score(e, status, metricsMap[e.id], usedBy.get(e.id).length),
      };
    })
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'de'));
}

export const themeColor = (id) => THEMES.find((t) => t.id === id).color;
export const themeLabel = (id) => THEMES.find((t) => t.id === id).label;

export const TYPE_PLURAL = {
  api: 'APIs',
  'data-service': 'Datendienste',
  baustein: 'Bausteine',
  project: 'Anwendungen',
  product: 'Produkte',
};
export const PROP_LABEL = { ki: 'Mit KI-Bezug', code: 'Quellcode offen', live: 'Zuletzt erreichbar', frei: 'Nicht kommerziell' };
const isCode = (url) => /^https:\/\/(github|gitlab)\.com\//.test(url ?? '');
export const propsOf = (e) =>
  [
    e.ai && 'ki',
    (e.urls.repo || isCode(e.urls.home)) && 'code',
    e.status.state === 'live' && 'live',
    e.commercial === false && 'frei',
  ].filter(Boolean);

export const projectsUsing = (e, byId) => e.used_by.filter((id) => ['project', 'product'].includes(byId.get(id)?.type)).length;

// The sources whose changes matter to an entry: itself, if it is watched, and everything it builds on that is.
export const watchedFor = (e, byId) => [e.id, ...(e.builds_on ?? [])].filter((id) => byId.get(id)?.resources_fetched);
