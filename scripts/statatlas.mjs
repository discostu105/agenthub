// The maps of the STATatlas as contents of its catalog entry, so that "Einkommen je Gemeinde" finds the map with the figures.
// mcp/live/statatlas.mjs asks the same service for the figures themselves.
import { german, pageOf } from '../mcp/live/statatlas.mjs';
import { mapLimit, sleep } from './net.mjs';

const LEVELS = [
  ['gem', 'Gemeinde'],
  ['polbez', 'Bezirk'],
  ['bdl', 'Bundesland'],
  ['nuts2', 'Bundesland'],
  ['nuts3', 'NUTS-3-Region'],
];
const MAX_TOPICS = 6;
const PAUSE = 1500;
const MAX_TITLE = 190;
const FIELDS = 'layer_id,layer_name,legend_title,geom_level,layer_sourcedate,wfs_layername';

const list = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} und ${names.at(-1)}`);

// "Durchschnittlicher Baugrundstückpreis 2021 – 2025 in €/m²" -> "Baugrundstückpreis"
const short = (topic) =>
  topic
    .replace(/^Durchschnittliche[rs]? /, '')
    .replace(/\s*\(?\b\d{4}(?:\s?[-–/]\s?\d{2,4})?\b\)?/g, '')
    .replace(/\s+in (?:%|€\S*|EUR\S*)$/, '')
    .trim();

// Only titles are searched. The one of the map says "Erwerbspendler:innen", people ask for "Auspendler": so what the layers
// show and the keywords stand behind it, as far as there is room and as long as they add a word.
function titleOf(title, extra) {
  let out = '';
  for (const text of extra) {
    if (`${title} ${out}`.toLowerCase().includes(text.toLowerCase())) continue;
    const longer = out ? `${out}, ${text}` : text;
    if (title.length + longer.length + 2 <= MAX_TITLE) out = longer;
  }
  return out ? `${title}: ${out}` : title;
}

// One map as a resource. Maps whose layers have no figures (grids, drawn maps) are left out: there is nothing to query.
export function atlasMap(map, layers) {
  const usable = layers.filter((l) => l.wfs_layername && LEVELS.some(([id]) => id === l.geom_level));
  if (!usable.length) return null;
  const levels = [...new Set(LEVELS.filter(([id]) => usable.some((l) => l.geom_level === id)).map(([, name]) => name))];
  const topics = [...new Set(usable.map((l) => german(l.legend_title) || german(l.layer_name)).filter((t) => t && t !== 'time_join'))];
  const keywords = german(map.map_keyword).split(',').filter(Boolean);
  const plain = topics.map(short);
  return {
    kind: 'map',
    name: map.map_id,
    title: titleOf(`${german(map.map_title)} je ${list(levels)}`, [...keywords, ...plain.toSorted((a, b) => a.length - b.length)]),
    description: topics.slice(0, MAX_TOPICS).join('; ').slice(0, 400),
    url: pageOf(map.map_id),
    updated: usable
      .map((l) => String(l.layer_sourcedate ?? '').slice(0, 10))
      .sort()
      .at(-1),
  };
}

// `load(url)` returns the text of an answer. If one map fails, all of them do: half a list would look like maps taken down.
export async function readAtlas(base, load) {
  // Ninety requests in a row: one of them may hit a bad moment, so each gets a second try.
  const ask = async (path) => {
    const text = await load(base + path).catch(async () => (await sleep(PAUSE), load(base + path)));
    return JSON.parse(text).features.map((f) => f.properties);
  };
  const all = await ask('ATLAS_IMAP_WFS:ATLAS_IMAP_ALL_MAPS_PG');
  const own = new Map(all.filter((m) => /^\w+$/.test(m.map_id ?? '') && !m.link_extern).map((m) => [m.map_id, m]));
  const found = await mapLimit([...own.values()], 4, async (map) =>
    atlasMap(map, await ask(`ATLAS_IMAP_WFS:GET_ATLAS_MAP_PG&viewparams=map_id:${map.map_id}&propertyName=${FIELDS}`)),
  );
  return found.filter(Boolean);
}
