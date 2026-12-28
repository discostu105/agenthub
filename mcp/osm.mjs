// osm_places: places of one kind in a region, from the files the build makes of catalog/osm-orte/. No request leaves this server.
// A file has one line per place, sorted by municipality code, so a region is found without reading the rest.
import { fold } from '../site/search.js';
import { clampInt, coords, distanceKm } from './live/shared.mjs';
import { STATES, districtCode, resolvePlace, stateNumber } from './orte.mjs';

const MAX_ROWS = 200;
const FILES = 'https://agenthub.at/api/v1/osm/';
const CAVEAT =
  'OpenStreetMap is made by volunteers and is no official register. Coverage differs by region and kind: a place that is missing here may still exist.';
const CREDIT = '© OpenStreetMap contributors, https://www.openstreetmap.org/copyright. Municipality codes: Statistik Austria, CC BY 4.0';
const LICENSE = 'ODbL 1.0: name the source; a database made from this data has to carry the same licence.';

export const OSM_TOOLS = [
  {
    name: 'osm_places',
    description:
      'Where are the pharmacies, schools, hospitals, wind turbines, ski lifts and other places? Lists every place of one kind in a state, district or municipality of Austria, or around a point, with coordinates, address and municipality code, from OpenStreetMap (copied once a week). Use it when no official list exists for the region; search_resources says so and names the kind. Without place it counts per state. geojson in the answer is the whole kind for all of Austria as one file for maps and programs. Not an official register: pass the note on.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          description:
            'A kind in German or English, e.g. "pharmacy", "Windräder", "schools", "ski lift". A kind that does not exist returns the list of kinds.',
        },
        place: {
          type: 'string',
          description:
            'State ("Kärnten"), district ("Bezirk Gmunden"), municipality ("Hallstatt") or the start of an official code ("2", "407", "40709").',
        },
        lat: { type: 'number', description: 'With lon: places around this point, the nearest first.' },
        lon: { type: 'number' },
        radius_km: { type: 'number', minimum: 0.1, maximum: 50, default: 5 },
        limit: { type: 'integer', minimum: 1, maximum: MAX_ROWS, default: 50 },
      },
      required: ['kind'],
    },
  },
];
export const isOsmTool = (name) => OSM_TOOLS.some((t) => t.name === name);

const wordsOf = (text) => fold(text).match(/[\p{L}\p{N}]+/gu) ?? [];

// The kind a question is about. "search" holds beginnings of words, those with a space are looked for as a whole.
// The longest one wins: "Zahnarzt" is no "Arzt" and a "Hochschule" no "Schule".
export function kindFor(query, kinds = []) {
  const words = wordsOf(query);
  const text = words.join(' ');
  let best;
  for (const kind of kinds)
    for (const s of kind.search) {
      const fits = s.includes(' ') ? text.includes(s) : words.some((w) => w.startsWith(s));
      if (fits && s.length > (best?.size ?? 0)) best = { kind, size: s.length };
    }
  return best?.kind;
}

// What a search tells about places of the kind in question.
/** @param {string} query @param {{ name: string | null, land: string } | null} place @param {any[]} [kinds] */
export function osmHint(query, place, kinds) {
  const kind = kindFor(query, kinds);
  if (!kind) return undefined;
  const state = place ? STATES.indexOf(place.land) : -1;
  return {
    kind: kind.id,
    title: kind.title,
    ...(state >= 0 ? { state: place.land, places_in_state: kind.by_state[state] } : { places_in_austria: kind.count }),
    geojson: `${FILES}${kind.id}.geojson`,
    note: CAVEAT,
  };
}

// The start of the municipality codes in a region, and what to call it.
function regionOf(text, data) {
  if (/^\d+$/.test(text)) {
    if (![1, 3, 5].includes(text.length))
      throw new Error('A code has one digit for a state, three for a district or five for a municipality.');
    if (text === '90001') return { prefix: '9', name: 'Wien' };
    const known = data.places.find((p) => p.code.startsWith(text));
    if (!known) throw new Error(`No municipality has a code starting with ${text}.`);
    return { prefix: text, name: { 1: known.state, 3: `Bezirk ${known.district}`, 5: known.name }[text.length] };
  }
  const state = stateNumber(text);
  if (state)
    return {
      prefix: String(state),
      name: STATES[state - 1],
      hint: state === 5 ? 'Salzburg is read as the state. For the city use the code 50101.' : undefined,
    };
  const asDistrict = districtCode(data, text);
  if (asDistrict && /bezirk|district|[- ]land\b|umgebung/i.test(text))
    return { prefix: asDistrict, name: data.places.find((p) => p.code.startsWith(asDistrict)).district };
  const { matches, total, similar = [] } = resolvePlace(data, { query: text, limit: 10 });
  if (total === 1)
    return {
      prefix: matches[0].code === '90001' ? '9' : matches[0].code,
      name: matches[0].name,
      hint: asDistrict
        ? `This is the municipality. For the whole district use the code ${asDistrict}.`
        : similar.length
          ? `Similar names: ${similar.map((s) => `${s.name} (${s.code})`).join(', ')}.`
          : undefined,
    };
  if (asDistrict) return { prefix: asDistrict, name: `Bezirk ${text}` };
  if (!total) throw new Error(`No state, district or municipality is called "${text}". Try resolve_place, or lat and lon.`);
  throw new Error(`Several places fit "${text}": ${matches.map((m) => `${m.name}, ${m.state} (${m.code})`).join('; ')}. Use the code.`);
}

// The lines whose code starts with `prefix`.
export function linesOf(text, prefix) {
  const first = `["${prefix}`;
  let from = text.startsWith(first) ? 0 : text.indexOf(`\n${first}`) + 1;
  if (!from && !text.startsWith(first)) return [];
  const out = [];
  while (text.startsWith(first, from)) {
    const end = text.indexOf('\n', from);
    out.push(text.slice(from, end < 0 ? undefined : end));
    if (end < 0) break;
    from = end + 1;
  }
  return out;
}

// Districts with a municipality that may reach into the circle.
function districtsAround(data, lat, lon, km) {
  const dLat = km / 110;
  const dLon = km / 73; // A degree is at least that long at 49 degrees north.
  const near = data.places.filter(({ bbox: [w, s, e, n] }) => w <= lon + dLon && e >= lon - dLon && s <= lat + dLat && n >= lat - dLat);
  return [...new Set(near.map((p) => p.code.slice(0, 3)))].filter((code) => code !== '900');
}

/** @param {any} args @param {{ kinds: any[], file: (id: string) => Promise<string>, places: () => Promise<any> }} sources */
export async function osmPlaces(args, { kinds, file, places }) {
  const asked = String(args?.kind ?? '')
    .trim()
    .slice(0, 100);
  const kind = kinds.find((k) => k.id === asked) ?? kindFor(asked, kinds);
  if (!kind)
    throw new Error(
      kinds.length
        ? `No kind of place fits "${asked}". Kinds: ${kinds.map((k) => `${k.id} (${k.title})`).join(', ')}.`
        : 'The places cannot be read right now. Try again in a minute.',
    );
  const about = {
    kind: kind.id,
    title: kind.title,
    as_of: kind.as_of,
    source: CREDIT,
    license: LICENSE,
    note: [CAVEAT, kind.note].filter(Boolean).join(' '),
    geojson: `${FILES}${kind.id}.geojson`,
  };
  const around = args.lat != null || args.lon != null;
  const region = String(args.place ?? '')
    .trim()
    .slice(0, 100);
  if (!around && !region)
    return {
      ...about,
      total: kind.count,
      by_state: Object.fromEntries(STATES.map((s, i) => [s, kind.by_state[i]])),
      next: 'Call again with place, or with lat and lon, to get the places themselves.',
    };

  const data = await places();
  const names = new Map(data.places.map((p) => [p.code, p.name]));
  const text = await file(kind.id);
  const max = clampInt(args.limit, 1, MAX_ROWS, 50);
  let lines; // Taken apart only when shown: a state has thousands of peaks.
  let where;
  if (around) {
    const { lat, lon } = coords(args);
    const radius = Math.min(Math.max(Number(args.radius_km) || 5, 0.1), 50);
    where = { around: { lat, lon, radius_km: radius } };
    lines = districtsAround(data, lat, lon, radius)
      .flatMap((prefix) => linesOf(text, prefix))
      .map((line) => {
        const row = JSON.parse(line);
        return { row, km: distanceKm(lat, lon, row[3], row[4]) };
      })
      .filter(({ km }) => km <= radius)
      .sort((a, b) => a.km - b.km);
  } else {
    const { prefix, name, hint } = regionOf(region, data);
    where = { place: name, code: prefix, hint };
    lines = linesOf(text, prefix);
  }
  const total = lines.length;
  const rows = lines.slice(0, max).map((line) => (typeof line === 'string' ? { row: JSON.parse(line) } : line));
  return {
    ...about,
    ...where,
    total,
    more: total > max ? `${total - max} more: raise limit (up to ${MAX_ROWS}) or read the geojson file.` : undefined,
    places: rows.map(({ row: [code, osm, name, lat, lon, more], km }) => ({
      name: name || undefined,
      lat,
      lon,
      ...(km === undefined ? {} : { distance_km: Math.round(km * 100) / 100 }),
      municipality: names.get(code),
      code,
      ...more,
      osm: `https://www.openstreetmap.org/${{ n: 'node', w: 'way', r: 'relation' }[osm[0]]}/${osm.slice(1)}`,
    })),
  };
}
