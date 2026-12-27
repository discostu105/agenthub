// Municipalities of Austria (Vienna by district) with the keys other sources ask for. Writes catalog/orte.json.
// Areas and population change once a year, on 1 January; the list of weather stations is read again every 30 days.
// If a service fails, the file stays as it is.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CATALOG, DAY, isMain, itemLines, readJson } from './lib.mjs';
import { fetchBody } from './net.mjs';
import { STATES } from '../mcp/orte.mjs';

const FILE = join(CATALOG, 'orte.json');
const WFS =
  'https://www.statistik.at/gs-open/GEODATA/ows?service=WFS&version=2.0.0&request=GetFeature&outputFormat=application/json&srsName=EPSG:4326';
const POPULATION = (year) => `https://data.statistik.gv.at/data/OGD_bevstandjbab2002_BevStand_${year}.csv`;
// Time for the big answers, in milliseconds.
const LARGE = 180000;
const STATIONS = 'https://dataset.api.hub.geosphere.at/v1/station';

const round = (n, digits = 4) => Number(n.toFixed(digits));

export function boundsOf(geometry) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  const walk = (c) => {
    if (typeof c[0] !== 'number') {
      c.forEach(walk);
      return;
    }
    box[0] = Math.min(box[0], c[0]);
    box[1] = Math.min(box[1], c[1]);
    box[2] = Math.max(box[2], c[0]);
    box[3] = Math.max(box[3], c[1]);
  };
  walk(geometry.coordinates);
  return box;
}

// Rows are single years of age by sex; the total of a municipality is the sum of its rows.
export function sumPopulation(csv) {
  const [head, ...rows] = csv
    .trim()
    .split(/\r?\n/)
    .map((l) => l.split(';'));
  const place = head.indexOf('C-GRGEMAKT-0'),
    value = head.indexOf('F-ISIS-1');
  if (place < 0 || value < 0) throw new Error('Bevölkerungsstand hat andere Spalten als erwartet');
  const sums = new Map();
  for (const r of rows) sums.set(r[place].replace('GRGEMAKT-', ''), (sums.get(r[place].replace('GRGEMAKT-', '')) ?? 0) + Number(r[value]));
  return sums;
}

export function toPlaces(areas, centres, districts, population) {
  const centre = new Map(centres.features.map((f) => [f.properties.g_id, f.geometry.coordinates]));
  const district = new Map(
    districts.features.map((f) => [
      f.properties.g_id,
      f.properties.g_name
        .replace(/\s+/g, ' ')
        .replace('.,', '., ')
        .replace(/\s*\(Stadt\)$/, ' (Stadt)'),
    ]),
  );
  const places = areas.features
    .map(({ properties: { g_id: gkz, g_name: name }, geometry }) => {
      const [lon, lat] = centre.get(gkz) ?? [];
      const people = population.get(gkz);
      if (lon === undefined || !Number.isFinite(people) || !district.has(gkz.slice(0, 3)))
        throw new Error(`Angaben zu ${gkz} ${name} fehlen`);
      const [w, s, e, n] = boundsOf(geometry);
      // Outwards, so that nothing of the area is cut off.
      return {
        code: gkz,
        name,
        district: district.get(gkz.slice(0, 3)),
        state: STATES[gkz[0] - 1],
        lat: round(lat),
        lon: round(lon),
        bbox: [Math.floor(w * 1e4) / 1e4, Math.floor(s * 1e4) / 1e4, Math.ceil(e * 1e4) / 1e4, Math.ceil(n * 1e4) / 1e4],
        population: people,
      };
    })
    .sort((a, b) => a.code.localeCompare(b.code));
  // The source knows Vienna only by its districts.
  const wien = places.filter((p) => p.code[0] === '9');
  if (wien.length)
    places.push({
      code: '90001',
      name: 'Wien',
      district: 'Wien (Stadt)',
      state: 'Wien',
      lat: 48.2082,
      lon: 16.3738,
      bbox: [
        Math.min(...wien.map((p) => p.bbox[0])),
        Math.min(...wien.map((p) => p.bbox[1])),
        Math.max(...wien.map((p) => p.bbox[2])),
        Math.max(...wien.map((p) => p.bbox[3])),
      ],
      population: wien.reduce((n, p) => n + p.population, 0),
    });
  return places;
}

export const toStations = (meta) =>
  meta.stations
    .filter((s) => s.is_active)
    .map((s) => ({ id: String(s.id), name: s.name, lat: round(s.lat), lon: round(s.lon), altitude_m: Math.round(s.altitude) }));

async function readPlaces(year) {
  const layer = (name) => `${WFS}&typeNames=GEODATA:STATISTIK_AUSTRIA_${name}_${year}0101`;
  const centres = await fetchBody(layer('GEM_MP'), 'json', LARGE);
  const [areas, districts, csv] = await Promise.all([
    fetchBody(layer('GEM'), 'json', LARGE),
    fetchBody(`${layer('POLBEZ')}&propertyName=g_id,g_name`, 'json', LARGE),
    fetchBody(POPULATION(year), 'text', LARGE),
  ]);
  const places = toPlaces(areas, centres, districts, sumPopulation(csv));
  if (places.length < 2000) throw new Error(`nur ${places.length} Gemeinden`);
  return places;
}

// Stations with at least one value. Many are listed as active but have not measured temperature for a long time.
export const reporting = (answer) =>
  new Set(
    answer.features
      .filter((f) => Object.values(f.properties.parameters).some((p) => p.data.some((v) => v !== null)))
      .map((f) => String(f.properties.station)),
  );

const KINDS = {
  current: { path: 'current/tawes-v1-10min', query: () => 'parameters=TL' },
  climate: { path: 'historical/klima-v2-1d', query: (day) => `parameters=tlmax&start=${day(10)}&end=${day(2)}` },
};

async function readStations({ path, query }) {
  const day = (back) => new Date(Date.now() - back * DAY).toISOString().slice(0, 10);
  const all = toStations(await fetchBody(`${STATIONS}/${path}/metadata`, 'json', LARGE));
  const alive = reporting(
    await fetchBody(`${STATIONS}/${path}?${query(day)}&station_ids=${all.map((s) => s.id).join(',')}`, 'json', 45000),
  );
  const found = all.filter((s) => alive.has(s.id));
  if (found.length < 100) throw new Error(`nur ${found.length} Stationen mit Werten`);
  return found;
}

const save = (d) =>
  writeFileSync(
    FILE,
    `{
  "as_of": ${JSON.stringify(d.as_of)},
  "current_as_of": ${JSON.stringify(d.current_as_of)},
  "climate_as_of": ${JSON.stringify(d.climate_as_of)},
  "places": ${itemLines(d.places)},
  "current": ${itemLines(d.current)},
  "climate": ${itemLines(d.climate)}
}\n`,
  );

if (isMain(import.meta.url)) {
  const data = readJson(FILE, { as_of: '', current_as_of: '', climate_as_of: '', places: [], current: [], climate: [] });
  const now = new Date();
  const year = now.getUTCFullYear();
  let changed = false;
  if (!data.as_of.startsWith(String(year))) {
    try {
      data.places = await readPlaces(year);
      data.as_of = `${year}-01-01`;
      changed = true;
    } catch (err) {
      console.log(`Gemeinden ${year} noch nicht gelesen: ${err.message}`);
    }
  }
  await Promise.all(
    Object.entries(KINDS).map(async ([kind, how]) => {
      if (now.getTime() - Date.parse(data[`${kind}_as_of`]) < 30 * DAY) return;
      try {
        data[kind] = await readStations(how);
        data[`${kind}_as_of`] = now.toISOString().slice(0, 10);
        changed = true;
      } catch (err) {
        console.log(`Stationen (${kind}) nicht erneuert: ${err.message}`);
      }
    }),
  );
  if (changed) save(data);
  console.log(
    `${data.places.length} Orte (Stand ${data.as_of}), ${data.current.length} aktuelle und ${data.climate.length} Klimastationen${changed ? ', neu geschrieben' : ''}.`,
  );
}
