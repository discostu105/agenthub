// The night map: outlines, lights and the view a page shows of it.
import { join } from 'node:path';
import { CATALOG, ROOT, readJson } from './lib.mjs';

export const GEO = readJson(join(ROOT, 'geo', 'laender.json')).laender;
export const PLACES = readJson(join(ROOT, 'geo', 'places.json'));

// State capitals: entries that belong to a whole state are drawn around its capital on the night map.
export const CAPITALS = {
  Wien: 'Wien',
  Niederösterreich: 'St. Pölten',
  Oberösterreich: 'Linz',
  Salzburg: 'Salzburg (Stadt)',
  Tirol: 'Innsbruck',
  Vorarlberg: 'Bregenz',
  Kärnten: 'Klagenfurt',
  Steiermark: 'Graz',
  Burgenland: 'Eisenstadt',
};

export const MAP = { k: 146, lon0: 9.45, lat1: 49.07, cos: Math.cos((47.7 * Math.PI) / 180), width: 765, height: 395 };
export const project = ([lon, lat]) => [
  Number(((lon - MAP.lon0) * MAP.cos * MAP.k).toFixed(1)),
  Number(((MAP.lat1 - lat) * MAP.k).toFixed(1)),
];

// The small night map on the start page: state outlines and one light per municipality that publishes open data.
export function lightsData() {
  const lands = Object.values(GEO).map((rings) => rings.map((ring) => `M${ring.map((p) => project(p).join(' ')).join('L')}Z`).join(''));
  const lights = readJson(join(CATALOG, 'publishers.json'), [])
    .filter((p) => p.level === 'gemeinde' && p.lon)
    .map((p) => [...project([p.lon, p.lat]), p.count]);
  return { width: MAP.width, height: MAP.height, lands, lights };
}

// The same map as a picture for the header band of every other page. Dots of one size share a path; several paths
// per size let halos add up where municipalities lie close together.
export function nightSvg({ width, height, lands, lights }) {
  const bySize = new Map();
  lights.forEach(([x, y, count], i) => {
    const key = `${(0.5 + Math.sqrt(count) * 0.12).toFixed(1)}|${i % 5}`;
    bySize.set(key, `${bySize.get(key) ?? ''}M${x} ${y}h0`);
  });
  const dots = (size) =>
    [...bySize].map(([key, d]) => `<path stroke-width="${size(Number(key.split('|')[0])).toFixed(1)}" d="${d}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"><g fill="#111a30" fill-rule="evenodd" stroke="#3a4768" stroke-width=".8" stroke-linejoin="round">${lands.map((d) => `<path d="${d}"/>`).join('')}</g><g fill="none" stroke-linecap="round"><g stroke="#ffc464" stroke-opacity=".17">${dots((x) => x * 6)}</g><g stroke="#ffeec4">${dots((x) => x * 1.1 + 0.7)}</g></g></svg>`;
}

// Which part of the map a header band shows: the place or state an entry belongs to, otherwise the whole country.
const spot = (name) => {
  const [x, y] = project([PLACES[name].lon, PLACES[name].lat]);
  return { x: x / MAP.width, y: y / MAP.height };
};

/** @param {{ land?: string, place?: string }} where */
export function viewOf({ land, place }) {
  if (place && PLACES[place]) return { ...spot(place), zoom: 3, label: place };
  if (land && land !== 'AT' && PLACES[CAPITALS[land]]) return { ...spot(CAPITALS[land]), zoom: 2.2, label: land };
  return { x: 0.5, y: 0.5, zoom: 0.95 };
}

export const viewAt = ({ name, lon, lat }) => {
  const [x, y] = project([lon, lat]);
  return { x: x / MAP.width, y: y / MAP.height, zoom: 3, label: name };
};
