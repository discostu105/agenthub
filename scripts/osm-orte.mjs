// Places of everyday life in all of Austria from OpenStreetMap: pharmacies, schools, wind turbines and so on. The states publish
// many of these lists in nine ways or not at all. Kinds are listed in catalog/osm-arten.yaml, the places go to catalog/osm-orte/.
// Read once a week with one request per kind and a few kinds a day, so that nobody has to ask the community server of the
// Overpass API for them.
// If a kind cannot be read or lost much, its old file stays.
//   npm run osm-orte -- --force windraeder
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import { STATES } from '../mcp/orte.mjs';
import { distanceKm } from '../mcp/live/shared.mjs';
import { fold } from '../site/search.js';
import { CATALOG, DAY, isMain, readJson, today, writeJson } from './lib.mjs';
import { fetchBody, fetchWithTimeout, sleep } from './net.mjs';

const DIR = join(CATALOG, 'osm-orte');
const STATUS_FILE = join(CATALOG, 'osm-orte.json');
const OVERPASS = 'https://overpass-api.de/api/interpreter';
const AREAS = (year) =>
  `https://www.statistik.at/gs-open/GEODATA/ows?service=WFS&version=2.0.0&request=GetFeature&outputFormat=application/json&srsName=EPSG:4326&typeNames=GEODATA:STATISTIK_AUSTRIA_GEM_${year}0101`;
// Tags that help with every kind. Phone numbers and addresses for mail stay out: they may belong to a single person.
const COMMON = ['operator', 'opening_hours', 'wheelchair'];
const LONGEST = 200;
const A_DAY = 8;
const PAUSE = 5000;
const SAME_PLACE_KM = 0.08;

export const loadKinds = () => YAML.parse(readFileSync(join(CATALOG, 'osm-arten.yaml'), 'utf8'));
export const loadKindStatus = () => readJson(STATUS_FILE, {});
export const kindFile = (id) => join(DIR, `${id}.ndjson`);

export function kindErrors(kinds) {
  const seen = new Set();
  return kinds.flatMap((k) => {
    const problems = [];
    if (!/^[a-z]+$/.test(k.id ?? '') || seen.has(k.id)) problems.push('id fehlt oder kommt doppelt vor');
    seen.add(k.id);
    if (!k.title) problems.push('title fehlt');
    if (!k.filter?.length || !k.filter.every((f) => /^(?:\[[^[\]]+\])+$/.test(f))) problems.push('filter fehlt oder ist ungültig');
    if (!k.search?.length || !k.search.every((s) => s === fold(s))) problems.push('search fehlt oder ist nicht klein und ohne Umlaute');
    return problems.map((p) => `osm-arten.yaml, ${k.id}: ${p}`);
  });
}

export const question = ({ filter }) =>
  `[out:json][timeout:120];area["ISO3166-1"="AT"][admin_level=2]->.a;(${filter.map((f) => `nwr${f}(area.a);`).join('')});out tags center;`;

// Finds the municipality of a point. `areas` are the features of Statistik Austria.
export function finder(areas) {
  const list = areas.map(({ properties, geometry }) => {
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [outer] of polygons)
      for (const [x, y] of outer) {
        box[0] = Math.min(box[0], x);
        box[1] = Math.min(box[1], y);
        box[2] = Math.max(box[2], x);
        box[3] = Math.max(box[3], y);
      }
    return { code: String(properties.g_id), polygons, box };
  });
  const inRing = (ring, x, y) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  return (lon, lat) =>
    list.find(
      ({ box, polygons }) =>
        lon >= box[0] &&
        lat >= box[1] &&
        lon <= box[2] &&
        lat <= box[3] &&
        polygons.some(([outer, ...holes]) => inRing(outer, lon, lat) && !holes.some((h) => inRing(h, lon, lat))),
    )?.code;
}

const cut = (v) => String(v).replace(/\s+/g, ' ').trim().slice(0, LONGEST);

function addressOf(t) {
  const street = [t['addr:street'] ?? t['addr:place'], t['addr:housenumber']].filter(Boolean).join(' ');
  const town = [t['addr:postcode'], t['addr:city']].filter(Boolean).join(' ');
  return [street, town].filter(Boolean).join(', ');
}

// One row per place: [municipality, OSM id, name, lat, lon, more]. Sorted by municipality, so that the worker finds a region
// without reading the rest.
export function toRows(elements, kind, codeOf) {
  const rows = [];
  for (const { type, id, lat, lon, center, tags = {} } of elements) {
    const at = center ?? { lat, lon };
    if (!Number.isFinite(at.lat) || tags.disused === 'yes' || tags.abandoned === 'yes') continue;
    if (kind.public && ['private', 'no'].includes(tags.access)) continue;
    const code = codeOf(at.lon, at.lat);
    if (!code) continue; // The border in OpenStreetMap differs by some metres.
    const more = {};
    const address = addressOf(tags);
    if (address) more.address = cut(address);
    const website = tags.website ?? tags['contact:website'];
    if (/^https?:\/\//.test(website ?? '')) more.website = cut(website);
    for (const key of [...COMMON, ...(kind.tags ?? [])]) if (tags[key]) more[key] = cut(tags[key]);
    rows.push([
      code,
      `${type[0]}${id}`,
      cut(tags.name ?? tags['name:de'] ?? ''),
      Number(at.lat.toFixed(5)),
      Number(at.lon.toFixed(5)),
      more,
    ]);
  }
  rows.sort((a, b) => a[0].localeCompare(b[0]) || a[2].localeCompare(b[2], 'de') || a[1].localeCompare(b[1]));
  // Some places are drawn twice, as a point and as a building. Without a name nothing says that two are the same.
  const kept = [];
  for (const row of rows) {
    const twin = row[2]
      ? kept.findLastIndex((o) => o[0] === row[0] && o[2] === row[2] && distanceKm(o[3], o[4], row[3], row[4]) < SAME_PLACE_KM)
      : -1;
    if (twin < 0) kept.push(row);
    else if (Object.keys(row[5]).length > Object.keys(kept[twin][5]).length) kept[twin] = row;
  }
  return kept;
}

export const countsOf = (rows) => STATES.map((_, i) => rows.filter(([code]) => code[0] === String(i + 1)).length);
export const readRows = (id) =>
  readFileSync(kindFile(id), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));

export const toGeoJson = (kind, rows, asOf) => ({
  type: 'FeatureCollection',
  name: kind.title,
  license: 'ODbL 1.0, https://opendatacommons.org/licenses/odbl/',
  attribution: '© OpenStreetMap contributors, https://www.openstreetmap.org/copyright. Municipality codes: Statistik Austria, CC BY 4.0',
  as_of: asOf,
  features: rows.map(([gkz, osm, name, lat, lon, more]) => ({
    type: 'Feature',
    id: osm,
    properties: { name: name || null, gkz, ...more },
    geometry: { type: 'Point', coordinates: [lon, lat] },
  })),
});

async function read(kind) {
  const res = await fetchWithTimeout(OVERPASS, { method: 'POST', body: new URLSearchParams({ data: question(kind) }) }, 150000);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json();
  // Overpass answers 200 even if it ran out of time halfway, and says so only here.
  if (body.remark) throw new Error(body.remark.slice(0, 200));
  return body;
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  const force = args.includes('--force');
  const asked = args.filter((a) => !a.startsWith('--'));
  const status = loadKindStatus();
  const age = ({ id }) => Date.now() - Date.parse(status[id]?.read ?? 0);
  const due = loadKinds()
    .filter((kind) => (asked.length ? asked.includes(kind.id) : age(kind) >= 6.5 * DAY) || (force && !asked.length))
    .sort((a, b) => age(b) - age(a))
    .slice(0, force ? Infinity : A_DAY);
  if (!due.length) console.log('Alle Orte aus OpenStreetMap sind aktuell.');
  else {
    const year = new Date().getFullYear();
    const load = (y) => fetchBody(AREAS(y), 'json', 180000);
    // The areas of a new year appear in the course of it.
    const areas = await load(year).catch(() => load(year - 1));
    if (areas.features.length < 2000) throw new Error(`nur ${areas.features.length} Gemeinden`);
    const codeOf = finder(areas.features);
    mkdirSync(DIR, { recursive: true });
    let failed = 0;
    let inARow = 0;
    for (const kind of due) {
      // Whoever is turned away twice should not keep knocking. The next run goes on with what is oldest.
      if (inARow === 2) {
        failed++;
        continue;
      }
      const { id } = kind;
      try {
        const body = await read(kind).catch(() => sleep(20000).then(() => read(kind)));
        const rows = toRows(body.elements, kind, codeOf);
        if (!rows.length || rows.length < (status[id]?.count ?? 0) * 0.7)
          throw new Error(`nur ${rows.length} statt ${status[id]?.count ?? 'einiger'} Orte`);
        writeFileSync(kindFile(id), `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`);
        status[id] = { read: today(), as_of: body.osm3s.timestamp_osm_base.slice(0, 10), count: rows.length, by_state: countsOf(rows) };
        writeJson(STATUS_FILE, status);
        inARow = 0;
        console.log(`  ${id}: ${rows.length}`);
      } catch (err) {
        failed++;
        inARow++;
        console.log(`  ${id}: bleibt beim alten Stand, ${err.cause?.code ?? err.message}`);
      }
      await sleep(PAUSE);
    }
    console.log(`${due.length - failed} von ${due.length} Arten gelesen.`);
    if (failed === due.length) process.exitCode = 1;
  }
}
