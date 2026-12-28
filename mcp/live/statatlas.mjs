// STATatlas: the maps of Statistik Austria as figures per municipality, district or state. It has what the open data lacks,
// such as income, commuters, part-time work and property prices for every municipality.
// The interface is the one the atlas itself uses. It is not documented, so every answer is checked before it is passed on.
import { fold } from '../../site/search.js';
import { STATES } from '../orte.mjs';
import { cache, clampInt, keep, list, load, round } from './shared.mjs';

const SERVICE =
  'https://www.statistik.at/gs-atlas/ATLAS_IMAP_WFS/ows?service=WFS&version=1.0.0&request=GetFeature&outputFormat=application%2Fjson&typeName=';
const WHAT = 'The atlas of Statistik Austria';
const LISTS_TTL = 6 * 60 * 60 * 1000;
const VALUES_TTL = 60 * 60 * 1000;
// The description of the largest map has 4.6 MB, most of it the same text again for every layer.
const MAX_BYTES = 6 * 1024 * 1024;
const MAX_ROWS = 200;
const MAX_MAPS = 15;
const MAX_PLACES = 50;
const MAX_WORDS = 200; // letters of a question or a name
const LEVELS = {
  gem: 'municipality',
  polbez: 'district',
  bdl: 'state',
  nuts2: 'state (NUTS 2)',
  nuts3: 'region (NUTS 3)',
  zsp: 'census tract',
  gbez: 'court district',
  prognosereg: 'forecast region',
  world: 'country',
};
const NOT_A_VALUE = -9999;
const LEVEL_WORD =
  /^(?:gemeinden?|bezirken?|bezirke|bundesland|bundeslaender|oesterreich|austria|municipalit(?:y|ies)|districts?|states?|je|pro|per)$/;

// Every text comes as "Deutsch#English", some with HTML in it.
export const german = (text) =>
  String(text ?? '')
    .split('#')[0]
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
const english = (text) => String(text ?? '').split('#')[1] ?? '';
const words = (text) => fold(String(text)).match(/[\p{L}\p{N}]+/gu) ?? [];
export const pageOf = (id) => `https://www.statistik.at/atlas/?mapid=${encodeURIComponent(id)}`;

async function features(path, ctx, ttl, store = true) {
  const body = await load(SERVICE + path, { ...ctx, ttl, store, what: WHAT, max: MAX_BYTES });
  if (!Array.isArray(body?.features)) throw new Error(`${WHAT} answered in an unknown form.`);
  return body.features.map((f) => f.properties ?? {});
}

async function maps(ctx) {
  const all = await features('ATLAS_IMAP_WFS:ATLAS_IMAP_ALL_MAPS_PG', ctx, LISTS_TTL);
  // A map stands in the list once per theme. Those with a link of their own are other websites without figures here.
  const own = all.filter((m) => /^\w+$/.test(m.map_id ?? '') && !m.link_extern);
  return [...new Map(own.map((m) => [m.map_id, m])).values()];
}

const shown = (m) => ({ map: m.map_id, title: german(m.map_title), theme: german(m.map_thema) || undefined, page: pageOf(m.map_id) });

// How many words of the question a map answers. A word in the title counts more than one in the keywords or the explanation.
function matching(all, query) {
  const long = words(query).filter((w) => w.length > 2);
  // "Einkommen je Gemeinde" asks for income. Nearly every map has municipalities.
  const topic = long.filter((w) => !LEVEL_WORD.test(w));
  const wanted = topic.length ? topic : long;
  /** @type {[(m: any) => string, number][]} */
  const fields = [
    [(m) => `${german(m.map_title)} ${english(m.map_title)}`, 3],
    [(m) => m.map_keyword, 2],
    [(m) => m.map_info_txt, 1],
  ];
  return all
    .map((m) => {
      const texts = fields.map(([read, weight]) => ({ own: words(read(m)), weight }));
      const points = wanted.map((w) => Math.max(0, ...texts.map(({ own, weight }) => (own.some((o) => o.includes(w)) ? weight : 0))));
      return { m, found: points.filter(Boolean).length, points: points.reduce((a, b) => a + b, 0) };
    })
    .filter((x) => x.found)
    .sort((a, b) => b.found - a.found || b.points - a.points)
    .map((x) => x.m);
}

// The layers of a map. Each one has a layer below it per year, and only one of those carries the name.
// Only this short form is kept, the answer itself has megabytes.
async function layersOf(id, ctx) {
  const key = `atlas:${id}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < LISTS_TTL) return hit.value;
  const raw = await features(`ATLAS_IMAP_WFS:GET_ATLAS_MAP_PG&viewparams=map_id:${id}`, ctx, 0, false);
  if (!raw.length) throw new Error(`${WHAT} has no map "${id}".`);
  const layers = [];
  for (const [layer, parts] of Map.groupBy(raw, (r) => r.layer_id)) {
    const named = parts.find((r) => r.layer_name && r.layer_name !== 'time_join') ?? parts[0];
    const periods = parts.flatMap((r) => {
      let params;
      try {
        params = JSON.parse(r.wms_params || '{}');
      } catch {
        return []; // One layer out of thousands has broken parameters.
      }
      const label = german(r.sublayer_name) || String(r.layer_sourcedate ?? '').slice(0, 10);
      return r.wfs_layername ? [{ label, type: r.wfs_layername, params }] : [];
    });
    if (!periods.length) continue; // Grids are pictures only.
    periods.sort((a, b) => b.label.localeCompare(a.label));
    layers.push({
      layer,
      title: german(named.legend_title) || german(named.layer_name),
      group: german(named.layer_name),
      english: `${english(named.legend_title)} ${english(named.layer_name)}`,
      absolute: german(named.legend_title_abs) || undefined,
      unit: german(named.data_extension) || undefined,
      level: LEVELS[named.geom_level] ?? named.geom_level,
      note: german(named.layer_special_txt) || undefined,
      empty: german(parts.map((r) => r.no_data).find(Boolean)) || undefined,
      periods,
    });
  }
  const { map_info_txt, map_quelle } = raw[0];
  const value = { info: { map_info_txt, map_quelle }, layers };
  return keep(key, value, JSON.stringify(value).length);
}

const describeLayer = ({ layer, title, group, absolute, unit, level, periods }) => ({
  layer,
  title,
  ...(group && !title.includes(group) ? { group } : {}),
  absolute,
  unit,
  level,
  periods: periods.length > 6 ? `${periods.at(-1).label} to ${periods[0].label} (${periods.length})` : periods.map((p) => p.label),
});

// "41" is a district and "4" a state, so that one code picks everything inside it.
function placeFilter(places) {
  const wanted = list(places)
    .map((p) => String(p).trim())
    .filter(Boolean);
  if (!wanted.length) return null;
  if (wanted.length > MAX_PLACES || wanted.some((p) => p.length > MAX_WORDS))
    throw new Error(`place takes at most ${MAX_PLACES} names or codes. Ask for a state or a district to get all rows inside it.`);
  const tests = wanted.map((text) => {
    if (/^\d{1,5}$/.test(text)) return (row) => row.code.startsWith(text);
    const name = fold(text);
    const state = STATES.findIndex((s) => fold(s) === name) + 1;
    return (row, own) =>
      own === name ||
      // Codes of NUTS regions start with letters, only the official ones start with the number of the state.
      (state > 0 && /^\d/.test(row.code) && row.code.startsWith(String(state))) ||
      // Vienna is one municipality in some layers and 23 districts in others.
      own.startsWith(`${name} `) ||
      own.startsWith(`${name}(`);
  });
  return (row) => {
    const own = fold(row.name);
    return tests.some((t) => t(row, own));
  };
}

const number = (v) => (typeof v !== 'number' || v === NOT_A_VALUE ? null : round(v, 3));

async function query(args, ctx) {
  const asked = String(args.map ?? '')
    .trim()
    .slice(0, MAX_WORDS);
  if (!asked) throw new Error('map is required: the id of a map, or words such as "Pendler" to find one.');
  const all = await maps(ctx);
  const exact = all.find((m) => m.map_id === asked);
  if (!exact) {
    const found = matching(all, asked);
    if (!found.length)
      throw new Error(`No map fits "${asked}". Themes: ${[...new Set(all.map((m) => german(m.map_thema)).filter(Boolean))].join(', ')}.`);
    return {
      maps: found.slice(0, MAX_MAPS).map(shown),
      more: found.length > MAX_MAPS ? found.length - MAX_MAPS : undefined,
      next: 'Call atlas_query again with one of these ids as map to see its layers.',
    };
  }
  const { info, layers } = await layersOf(exact.map_id, ctx);
  const about = {
    ...shown(exact),
    about: german(info.map_info_txt).slice(0, 700) || undefined,
    source: `Statistik Austria, STATatlas${german(info.map_quelle) ? ` (${german(info.map_quelle)})` : ''}`,
    license: '© Statistik Austria. Name the source; the atlas itself states no licence, see the imprint of statistik.at.',
  };
  const usable = args.level ? layers.filter((l) => l.level === args.level) : layers;
  if (!args.layer && args.place == null && args.year == null)
    return {
      ...about,
      layers: usable.slice(0, 60).map(describeLayer),
      next: usable.length
        ? 'Ask for figures with layer, and with place or year if you need only some.'
        : 'This map has only pictures, no figures.',
    };
  if (!usable.length)
    throw new Error(
      `"${about.title}" has no figures${args.level ? ` per ${args.level}. Levels: ${[...new Set(layers.map((l) => l.level))].join(', ')}` : ''}.`,
    );

  const terms = words(String(args.layer ?? '').slice(0, MAX_WORDS));
  const layer = args.layer
    ? (usable.find((l) => l.layer === args.layer) ??
      usable.find((l) => {
        const own = fold(`${l.title} ${l.group} ${l.absolute ?? ''} ${l.english}`);
        return terms.length && terms.every((t) => own.includes(t));
      }))
    : usable[0];
  if (!layer)
    throw new Error(
      `No layer "${args.layer}". Layers: ${usable
        .slice(0, 30)
        .map((l) => `${l.layer} (${l.title}, per ${l.level})`)
        .join('; ')}`,
    );
  const year = args.year == null ? null : String(args.year);
  const period = year ? layer.periods.find((p) => p.label.includes(year)) : layer.periods[0];
  if (!period) throw new Error(`No figures for ${year}. Periods: ${layer.periods.map((p) => p.label).join(', ')}.`);

  const params = Object.entries(period.params)
    .filter(([, v]) => v !== null && v !== '')
    .map(([k, v]) => `${k}:${v}`)
    .join(';');
  const raw = await features(`${encodeURIComponent(period.type)}&viewparams=${encodeURIComponent(params)}`, ctx, VALUES_TTL);
  if (raw.length && !('V1' in raw[0] && 'ID' in raw[0]))
    throw new Error(`"${layer.title}" is stored in a form this tool cannot read. See ${about.page}`);
  const rows = raw.map((r) => {
    const value = number(r.V1);
    const absolute = number(r.V1_ABS);
    return { code: String(r.ID), name: String(r.NAME ?? ''), value, ...(layer.absolute && absolute !== null ? { absolute } : {}) };
  });
  const filter = placeFilter(args.place);
  const picked = filter ? rows.filter(filter) : rows;
  if (filter && !picked.length)
    throw new Error(`No ${layer.level} fits "${list(args.place).join('", "')}". Use a name or an official code from resolve_place.`);
  const direction = args.sort === 'ascending' ? 1 : args.sort === 'descending' ? -1 : 0;
  if (direction) picked.sort((a, b) => (a.value === null ? 1 : b.value === null ? -1 : (a.value - b.value) * direction));
  const max = clampInt(args.limit, 1, MAX_ROWS, 50);
  const empty = picked.filter((r) => r.value === null).length;
  return {
    ...about,
    about: undefined,
    layer: describeLayer(layer),
    period: period.label,
    note: layer.note,
    rows: picked.slice(0, max),
    total: picked.length,
    without_value: empty ? `${empty} rows have no value${layer.empty ? `: ${layer.empty}` : ''}` : undefined,
    other_layers: args.layer || usable.length < 2 ? undefined : usable.slice(1, 12).map((l) => `${l.layer}: ${l.title}, per ${l.level}`),
    // All rows at once, for a program: the same request this tool makes.
    all_rows: `${SERVICE}${encodeURIComponent(period.type)}&viewparams=${encodeURIComponent(params)}`,
  };
}

export default {
  entry: 'statatlas-interaktiver-online-atlas-von-statistik-austria',
  tools: [
    {
      name: 'atlas_query',
      description:
        'Figures of Statistik Austria per municipality, district or state from the maps of the STATatlas: income, commuters, part-time work, employment, education, households, age, citizenship, buildings, flats, property prices, municipal finances, tourism, accidents, farming. Use it when statistics_query has no figures below the level of states. Call it three times: with words as map to find a map, with the id of the map to see its layers and years, then with layer and place for the figures. all_rows in the answer is the address of the whole layer as JSON for a program; the codes there are official municipality codes.',
      inputSchema: {
        type: 'object',
        properties: {
          map: { type: 'string', description: 'Id of a map, e.g. "them_bevoelkerung_pendler", or words in German or English to find one.' },
          layer: { type: 'string', description: 'Id of a layer from the description of the map, or words from its title.' },
          level: { type: 'string', enum: [...new Set(Object.values(LEVELS))], description: 'Only layers with figures at this level.' },
          place: {
            anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' }, maxItems: MAX_PLACES }],
            description: 'Names or official codes. A state ("Tirol", "7") or a district code ("703") picks all rows inside it.',
          },
          year: { type: 'string', description: 'A year from the periods of the layer. Default: the newest.' },
          sort: { type: 'string', enum: ['descending', 'ascending'], description: 'Order by value. Default: by code.' },
          limit: { type: 'integer', minimum: 1, maximum: MAX_ROWS, default: 50 },
        },
        required: ['map'],
      },
      run: query,
    },
  ],
};
