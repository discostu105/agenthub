// Turns the name of a place into the keys Austrian sources ask for. Pure lookup in api/v1/orte.json, no network.
import { fold } from '../site/search.js';
import { distanceKm } from './live/shared.mjs';

export const PLACE_TOOLS = [
  {
    name: 'resolve_place',
    description:
      'Look up an Austrian municipality or Vienna district by name or official code (Gemeindekennziffer). Returns the ready-made keys other sources need: municipality code, the code used in Statistik Austria files, coordinates in both orders, bounding box, population, nearest weather stations with their numbers, and the catalog sources for that state. The address in data leads to a JSON with everything known about the place: ready-made calls for each source, what the municipality publishes itself, and what is missing. Use it before you combine sources.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Name, e.g. "Graz", "Krumbach Vorarlberg", "Wien 2. Bezirk", "Leopoldstadt", or a five-digit code such as "60101".',
        },
        limit: { type: 'integer', minimum: 1, maximum: 20, default: 5 },
      },
      required: ['query'],
    },
  },
];
export const isPlaceTool = (name) => PLACE_TOOLS.some((t) => t.name === name);

export const PLACE_CREDIT = 'Statistik Austria (municipalities, population), GeoSphere Austria (stations), CC BY 4.0';

// The states in the order of the official code: a municipality 6xxxx lies in the sixth one.
export const STATES = [
  'Burgenland',
  'Kärnten',
  'Niederösterreich',
  'Oberösterreich',
  'Salzburg',
  'Steiermark',
  'Tirol',
  'Vorarlberg',
  'Wien',
];

// "St. Pölten", "Sankt Pölten" and "st poelten" are the same name.
const words = (text) =>
  (fold(text).match(/[\p{L}\p{N}]+/gu) ?? [])
    .map((w) => (w === 'sankt' ? 'st' : w))
    .map((w) => w.replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u'));
const STATE_CODES = {
  burgenland: 1,
  karnten: 2,
  niederosterreich: 3,
  oberosterreich: 4,
  salzburg: 5,
  steiermark: 6,
  tirol: 7,
  vorarlberg: 8,
  wien: 9,
  carinthia: 2,
  styria: 6,
  tyrol: 7,
};
const NAMES = { vienna: 'wien' };

// "Wien 2", "2. Bezirk", "Wien, 22. Bezirk" -> the code of the district.
function viennaDistrict(query) {
  const m = /^(?:wien|vienna)?[\s,]*(\d{1,2})\s*\.?\s*(?:bezirk|gemeindebezirk|district)?$/.exec(fold(query).trim());
  if (!m || !/wien|vienna|bezirk|district/.test(fold(query))) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= 23 ? `9${String(n).padStart(2, '0')}01` : null;
}

// The number of a state by its name, German or English. Salzburg and Vienna are cities too: the caller decides.
export function stateNumber(text) {
  const own = words(text).filter((w) => !['land', 'bundesland', 'state', 'of'].includes(w));
  if (own.length === 2 && ['ober', 'nieder', 'upper', 'lower'].includes(own[0]) && ['osterreich', 'austria'].includes(own[1]))
    return ['ober', 'upper'].includes(own[0]) ? 4 : 3;
  return own.length === 1 ? STATE_CODES[NAMES[own[0]] ?? own[0]] : undefined;
}
// "Bezirk Gmunden", "Linz-Land" -> the first three digits of the codes in this district.
export function districtCode(data, text) {
  const own = words(text)
    .filter((w) => !['bezirk', 'politischer', 'district'].includes(w))
    .join(' ');
  return data.places.find((p) => p.code[0] !== '9' && words(p.district).join(' ') === own)?.code.slice(0, 3);
}

// Every word must be found: in the name (as a beginning), or as the state or district that tells namesakes apart.
function rank(place, asked) {
  const own = words(place.name);
  const area = new Set([...words(place.state), ...words(place.district)]);
  const state = Number(place.code[0]);
  let whole = 0,
    part = 0,
    named = 0;
  for (const w of asked) {
    if (own.includes(w)) whole++;
    else if (w.length > 1 && own.some((o) => o.startsWith(w))) part++;
    else if (area.has(w) || STATE_CODES[w] === state) named++;
    else return 0;
  }
  if (!whole && !part) return 0;
  if (whole === own.length && !part) return 1000 - named;
  // A district of Vienna is also meant by its bare name.
  if (own[0] === 'wien' && own.length > 1 && !part && whole === own.length - 1 && !asked.includes('wien')) return 900 - named;
  return 100 + whole * 10 + (own[0] === asked[0] ? 20 : own[0].startsWith(asked[0]) ? 10 : 0);
}

export const near = (stations, { lat, lon }) =>
  stations
    .map((s) => ({
      id: s.id,
      name: s.name,
      distance_km: Math.round(distanceKm(lat, lon, s.lat, s.lon) * 10) / 10,
      altitude_m: s.altitude_m,
    }))
    .sort((a, b) => a.distance_km - b.distance_km)
    .slice(0, 3);

export function describePlace(p, data, docs = []) {
  const city = p.code === '90001';
  const vienna = p.code[0] === '9';
  const parts = city ? data.places.filter((o) => o.code[0] === '9' && o.code !== '90001') : [p];
  return {
    code: p.code,
    name: p.name,
    kind: vienna && !city ? 'district' : 'municipality',
    district: p.district,
    state: p.state,
    population: p.population,
    lat: p.lat,
    lon: p.lon,
    bbox: p.bbox,
    keys: {
      statistik_austria: parts.map((o) => `GRGEMAKT-${o.code}`),
      lat_lon: `${p.lat},${p.lon}`,
      lon_lat: `${p.lon} ${p.lat}`,
      wfs_bbox: `${p.bbox.join(',')},EPSG:4326`,
    },
    stations: { current: near(data.current, p), climate: near(data.climate, p) },
    datasets_on_data_gv_at: p.datasets,
    data: p.slug && `${data.site}/api/v1/orte/${p.code}.json`,
    page: p.slug && `${data.site}/ort/${p.slug}/`,
    sources: docs
      .filter(
        (d) => d.type !== 'project' && d.type !== 'product' && d.land === p.state && (!d.place || d.place === (vienna ? 'Wien' : p.name)),
      )
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map((d) => ({ id: d.id, name: d.name })),
  };
}

/** @param {any} data @param {{ query?: string, limit?: number | string }} [args] @param {any[]} [docs] */
export function resolvePlace(data, { query, limit } = {}, docs = []) {
  const text = String(query ?? '')
    .trim()
    .slice(0, 100);
  if (!text) throw new Error('query must not be empty');
  const max = Math.min(Math.max(Math.trunc(Number(limit)) || 5, 1), 20);
  const code = /^\d{5}$/.test(text) ? text : viennaDistrict(text);
  let found;
  let state = false;
  let similar = [];
  if (code) found = data.places.filter((p) => p.code === code);
  else {
    const asked = words(text).map((w) => NAMES[w] ?? w);
    state = asked.length === 1 && Boolean(STATE_CODES[asked[0]]) && !['wien', 'salzburg'].includes(asked[0]);
    const hits = data.places
      .map((p) => ({ p, r: asked.length && !state ? rank(p, asked) : 0 }))
      .filter((h) => h.r)
      .sort((a, b) => b.r - a.r || b.p.population - a.p.population);
    // If the name itself fits, longer names that contain it are not matches.
    const exact = hits.filter((h) => h.r >= 800);
    found = (exact.length ? exact : hits).map((h) => h.p);
    // Still named, because "Haag" may well mean Haag am Hausruck.
    if (exact.length && !asked.includes('wien'))
      similar = hits
        .filter((h) => h.r < 800 && asked.every((w) => words(h.p.name).includes(w)))
        .slice(0, 5)
        .map((h) => ({ code: h.p.code, name: h.p.name, state: h.p.state }));
  }
  return {
    query: text,
    unique: found.length === 1,
    total: found.length,
    matches: found.slice(0, max).map((p) => describePlace(p, data, docs)),
    similar: similar.length ? similar : undefined,
    hint:
      found.length > 1
        ? 'Several places fit. Add the state or the district, or use the code.'
        : found.length
          ? undefined
          : state
            ? 'This is a state, not a municipality. Ask for a municipality in it.'
            : /^\d{4}$/.test(text)
              ? 'Postal codes do not match municipalities one to one and are not supported. Use the name.'
              : 'No municipality has this name. Villages that belong to a municipality are not listed; try the name of the municipality.',
    as_of: data.as_of,
    source: PLACE_CREDIT,
  };
}

const cell = (v) => (/[;"\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v ?? ''));
// The same as a table for spreadsheets: semicolons and decimal commas, as German-language programs expect.
export function placesCsv(data) {
  const comma = (n) => String(n).replace('.', ',');
  const head = [
    'gkz',
    'name',
    'bezirk',
    'land',
    'einwohner',
    'lat',
    'lon',
    'station_aktuell',
    'station_aktuell_km',
    'station_klima',
    'station_klima_km',
  ];
  const rows = data.places.map((p) => {
    const [a] = near(data.current, p),
      [k] = near(data.climate, p);
    return [
      p.code,
      p.name,
      p.district,
      p.state,
      p.population,
      comma(p.lat),
      comma(p.lon),
      a?.id,
      a && comma(a.distance_km),
      k?.id,
      k && comma(k.distance_km),
    ];
  });
  return `\uFEFF${[head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`;
}
