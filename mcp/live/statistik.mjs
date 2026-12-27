// Figures from the open data of Statistik Austria: filtered, broken down and with names instead of codes.
// Every dataset there has the same form: one CSV file with codes (C-...) and measures (F-...), one list of names per code column.
import { outdated } from '../alter.mjs';
import { MINUTE, clampInt, list, load } from './shared.mjs';

const BASE = 'https://data.statistik.gv.at/';
const WHAT = 'Statistik Austria';
const HOUR = 60 * MINUTE;
// Reading 2 MB takes about as long as the free plan allows a request. Four out of five datasets are smaller.
const MAX_FILE = 2_000_000;
const SHOWN_VALUES = 60;
const MAX_ROWS = 500;
// So many values may fit a filter that is not the exact name of one.
const MAX_LOOSE = 25;

const fold = (text) =>
  String(text)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replaceAll('ß', 'ss')
    .replace(/\s+/g, ' ')
    .trim();
const tidy = (text, max) =>
  String(text ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

// The names of a code list. Descriptions in it may run over several lines within quotes.
export function parseCodes(csv) {
  const names = new Map();
  let field = 0;
  let cells = [];
  let from = 0;
  let quoted = false;
  const text = csv.replace(/^\uFEFF/, '') + '\n';
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 34) quoted = !quoted;
    else if (!quoted && (c === 59 || c === 10)) {
      if (field < 2) cells.push(text.slice(from, i).replace(/^"|"\r?$|\r$/g, ''));
      field++;
      from = i + 1;
      if (c === 10) {
        if (cells[0] && cells[0] !== 'code') names.set(cells[0], tidy(cells[1], 160) || cells[0]);
        cells = [];
        field = 0;
      }
    }
  }
  // Two values with the same name can only be told apart by their code.
  const seen = new Map();
  for (const name of names.values()) seen.set(name, (seen.get(name) ?? 0) + 1);
  for (const [code, name] of names) if (seen.get(name) > 1) names.set(code, `${name} [${code}]`);
  return names;
}

// The data file, with the codes that really occur in each column. The lists also name values without any figure.
export function readTable(text) {
  const body = text.replace(/^\uFEFF/, '').trimEnd();
  const end = body.indexOf('\n');
  const columns = body
    .slice(0, end < 0 ? undefined : end)
    .trim()
    .split(';');
  const width = columns.findIndex((c) => !c.startsWith('C-'));
  if (width < 1 || !columns.slice(width).every((c) => c.startsWith('F-'))) throw new Error(`${WHAT} changed the form of this file.`);
  const present = Array.from({ length: width }, () => new Set());
  const last = [];
  let count = 0;
  for (let at = end + 1; end >= 0 && at < body.length; count++) {
    for (let d = 0; d < width; d++) {
      const stop = body.indexOf(';', at);
      const code = body.slice(at, stop);
      if (code !== last[d]) present[d].add((last[d] = code));
      at = stop + 1;
    }
    const next = body.indexOf('\n', at);
    at = next < 0 ? body.length : next + 1;
  }
  return { body, start: end + 1, columns, width, present, count };
}

// The lines whose codes are all wanted, as [codes, values]. `wanted` has a Set per column.
export function pickRows({ body, start, width }, wanted) {
  const out = [];
  for (let at = start; start > 0 && at < body.length;) {
    const next = body.indexOf('\n', at);
    const end = next < 0 ? body.length : next;
    const codes = [];
    let ok = true;
    for (let d = 0; ok && d < width; d++) {
      const stop = body.indexOf(';', at);
      const code = body.slice(at, stop);
      ok = wanted[d].has(code);
      codes.push(code);
      at = stop + 1;
    }
    if (ok) out.push([codes, body.slice(at, end).trimEnd().split(';')]);
    at = end + 1;
  }
  return out;
}

// "29,1" is a number, ":" stands for a value that is secret, too uncertain or missing.
const number = (cell) => (/^-?\d+(,\d+)?$/.test(cell) ? Number(cell.replace(',', '.')) : null);

// 2024, 2024 first quarter (20241) and January 2024 (202401) in one order. Names without a year do not count as time.
const moment = (code, name) => {
  const m = /((?:18|19|20)\d\d)(\d{0,2})$/.exec(code) ?? /\b((?:18|19|20)\d\d)\b()/.exec(name);
  return m ? Number(m[1]) * 100 + Number(m[2] || 0) : null;
};
const isTime = (label, values) =>
  /zeit|jahr|monat|quartal|semester|woche/i.test(label) &&
  !/geburt|bau|alter|dauer/i.test(label) &&
  values.every(({ code, name }) => moment(code, name) !== null);

const STATES = ['burgenland', 'karnten', 'tirol'];
const SURE_TOTAL = /^(ins?gesamt|gesamt|total|zusammen|summe|gesamtindex)\b(?! ohne)/;
const LIKELY_TOTAL = /^(alle|beide) |\b(insgesamt|gesamt|total)$/;
// The value that stands for all others of its column. Better none than a wrong one, since the rest is built on it.
function totalOf(values) {
  if (values.length === 1) return values[0];
  const sure = values.filter((v) => SURE_TOTAL.test(fold(v.name)));
  if (sure.length === 1) return sure[0];
  if (sure.length) return undefined;
  if (LIKELY_TOTAL.test(fold(values[0].name)) && values.filter((v) => LIKELY_TOTAL.test(fold(v.name))).length === 1) return values[0];
  // Austria is the total of its states, but not of the countries of birth or where people from abroad are listed as well.
  const all = values.map((v) => fold(v.name));
  const states = STATES.every((state) => all.some((name) => name.startsWith(state)));
  return states && !all.some((name) => /ausland|unbekannt|nichtosterreich/.test(name)) ? values[all.indexOf('osterreich')] : undefined;
}

const SAME = {
  frauen: 'weiblich',
  frau: 'weiblich',
  women: 'weiblich',
  female: 'weiblich',
  manner: 'mannlich',
  mann: 'mannlich',
  men: 'mannlich',
};
Object.assign(SAME, { male: 'mannlich', total: 'insgesamt', gesamt: 'insgesamt' });

// The values a filter means: the exact name or code, otherwise all that contain its words.
function choose(dimension, wish) {
  const { values } = dimension;
  const asked = fold(wish);
  if (dimension.time && /^(latest|newest|neueste[rs]?|aktuell)$/.test(asked)) return [values.reduce((a, b) => (b.at > a.at ? b : a))];
  for (const key of [asked, SAME[asked]].filter(Boolean)) {
    const exact = values.filter((v) => fold(v.name) === key || fold(v.code) === key || fold(v.name).replace(/ <[^>]*>$/, '') === key);
    if (exact.length) return exact;
  }
  if (/^(insgesamt|gesamt|total)$/.test(asked) && dimension.total) return [dimension.total];
  const words = (SAME[asked] ?? asked).split(' ');
  const loose = values.filter((v) => words.every((w) => ` ${fold(v.name).replace(/[^a-z0-9]+/g, ' ')}`.includes(` ${w}`)));
  if (loose.length && loose.length <= MAX_LOOSE) return loose;
  const some = (loose.length ? loose : values).slice(0, 20).map((v) => v.name);
  throw new Error(
    `${loose.length ? `"${wish}" fits ${loose.length} values` : `No value "${wish}"`} in "${dimension.label}". ${loose.length ? 'Among them' : 'There are'}: ${some.join(' | ')}${(loose.length || values.length) > 20 ? ' | ...' : ''}`,
  );
}

function named(columns, wish, what) {
  const asked = fold(wish);
  const found =
    columns.find((c) => fold(c.label) === asked || fold(c.code) === asked) ??
    [columns.filter((c) => fold(c.label).includes(asked))].find((all) => all.length === 1)?.[0];
  if (!found) throw new Error(`No ${what} "${wish}". There are: ${columns.map((c) => c.label).join(' | ')}`);
  return found;
}

// Averages, shares and indices cannot be added up.
const NOT_ADDITIVE =
  /quote|anteil|rate\b|raten\b|index|messzahl|mittel|durchschnitt|median|quartil|quantil|prozent|%|veränderung|einfluss|gewicht|\bje\b|\bpro\b|dauer|preis|ziffer|erwartung/i;

const datasetId = (text) => /\bOGD_[\w-]+/.exec(text)?.[0].replace(/_HEADER$|_C-[\w-]+$/, '');

// The last table stays in memory, because a question mostly follows on a description. More than one could be too much for a worker.
let recent = null;
export const clearRecentTable = () => (recent = null);

async function open(id, ctx) {
  const file = `${BASE}data/${id}.csv`;
  // For an unknown dataset the answer is empty, with status 200.
  const meta = await load(`${BASE}ogd/json?dataset=${id}`, { ...ctx, ttl: HOUR, what: WHAT }).catch((err) => {
    if (err.status === 404 || err.empty) return null;
    throw err;
  });
  if (!meta?.title) throw new Error(`Statistik Austria has no dataset "${id}". Use search_resources to find one.`);
  const labels = new Map(
    String(meta.extras?.attribute_description ?? '')
      .split(/;(?=[A-Z]+-[^:;]+:)/)
      .map((part) => [part.slice(0, part.indexOf(':')).trim(), tidy(part.slice(part.indexOf(':') + 1), 160)]),
  );
  const about = {
    dataset: id,
    title: tidy(meta.title, 200),
    about: tidy(meta.notes, 700) || undefined,
    source: 'Statistik Austria - data.statistik.gv.at',
    license: tidy(meta.license, 100) || undefined,
    updated: meta.extras?.metadata_modified?.slice(0, 10),
    update_frequency: tidy(meta.extras?.update_frequency, 60) || undefined,
    file,
  };
  about.outdated = outdated({ updated: about.updated, rhythm: about.update_frequency });
  let table = recent?.id === id && Date.now() - recent.at < 10 * MINUTE ? recent.table : null;
  if (!table) {
    try {
      table = readTable(await load(file, { ...ctx, ttl: 0, as: 'text', what: WHAT, store: false, max: MAX_FILE }));
    } catch (err) {
      if (!err.tooLarge) throw err;
      return { about, labels };
    }
    recent = { id, at: Date.now(), table };
  }
  const label = (code) => labels.get(code) || code;
  const dimensions = await Promise.all(
    table.columns.slice(0, table.width).map(async (code, d) => {
      const names = await load(`${BASE}data/${id}_${encodeURIComponent(code)}.csv`, { ...ctx, ttl: HOUR, as: 'text', what: WHAT }).then(
        parseCodes,
        (err) => {
          // Without a list the codes still tell something. Any other failure must not look like that.
          if (err.status === 404) return new Map();
          throw err;
        },
      );
      const rank = new Map([...names.keys()].map((key, i) => [key, i]));
      const values = [...table.present[d]]
        .sort((a, b) => (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity) || 0)
        .map((key) => ({ code: key, name: names.get(key) ?? key, at: moment(key, names.get(key) ?? '') }));
      const time = isTime(label(code), values);
      return { code, label: label(code), d, values, time, total: time ? undefined : totalOf(values) };
    }),
  );
  // Two columns may have the same label.
  const all = [...dimensions, ...table.columns.slice(table.width).map((code, m) => ({ code, label: label(code), m }))];
  for (const column of all)
    if (all.some((o) => o !== column && o.label === column.label)) column.label = `${column.label} [${column.code}]`;
  return { about, table, dimensions, measures: all.slice(dimensions.length) };
}

const span = (dimension) => {
  const sorted = [...dimension.values].sort((a, b) => a.at - b.at);
  return { from: sorted[0].name, to: sorted.at(-1).name };
};

function describe({ about, table, dimensions, measures }) {
  return {
    ...about,
    period: dimensions.filter((d) => d.time).map(span)[0],
    dimensions: dimensions.map((d) => ({
      name: d.label,
      total: d.total?.name,
      count: d.values.length,
      // Of a time series the newest values matter most.
      values: (d.time ? [...d.values].sort((a, b) => b.at - a.at) : d.values).slice(0, SHOWN_VALUES).map((v) => v.name),
    })),
    measures: measures.map((m) => m.label),
    rows: table.count,
    note: 'Call again with filter and by to get figures. Dimensions you leave out are set to their total, if they have one.',
  };
}

export async function query(args, ctx) {
  const wish = String(args?.dataset ?? '').trim();
  if (!wish) throw new Error('dataset is required: an id or file address from search_resources.');
  const id = datasetId(wish) ?? datasetId((/^[0-9a-f-]{36}$/i.test(wish) && (await ctx.fileOf?.(wish))) || '');
  if (!id)
    throw new Error(
      'This is not a dataset of Statistik Austria. Only those can be queried here; see files in search_resources for others.',
    );
  const found = await open(id, ctx);
  const { about, table, dimensions, measures } = found;
  if (!table)
    return {
      ...about,
      columns: [...found.labels].map(([code, label]) => `${code}: ${label}`),
      note: `This file is too large to be read here. Download it, or query it with DuckDB: SELECT * FROM read_csv('${about.file}', delim=';', decimal_separator=',', nullstr=':'). The names of the codes are in ${about.file.replace('.csv', '')}_<column>.csv.`,
    };
  const filter = args.filter ?? {};
  if (typeof filter !== 'object' || Array.isArray(filter)) throw new Error('filter must be an object: {"dimension": "value"}.');
  const by = list(args.by);
  const sums = list(args.sum_over).map((name) => named(dimensions, name, 'dimension'));
  if (!Object.keys(filter).length && !by.length && !sums.length && !list(args.measures).length)
    return describe({ about, table, dimensions, measures });

  const shown = list(args.measures).length ? [...new Set(list(args.measures).map((name) => named(measures, name, 'measure')))] : measures;
  const chosen = dimensions.map(() => null);
  for (const [name, wishes] of Object.entries(filter)) {
    const dimension = named(dimensions, name, 'dimension');
    chosen[dimension.d] = [...new Set(list(wishes).flatMap((w) => choose(dimension, w)))];
  }
  const split = new Set(by.map((name) => named(dimensions, name, 'dimension')));
  const fixed = {};
  const without = [];
  for (const dimension of dimensions) {
    const { d, label, values, total } = dimension;
    if (sums.includes(dimension)) {
      if (!chosen[d] && total && values.length > 1)
        throw new Error(`"${label}" has the total "${total.name}". Leave it out of sum_over, otherwise everything would count twice.`);
      if (chosen[d]?.includes(total) && chosen[d].length > 1)
        throw new Error(`The filter on "${label}" mixes the total "${total.name}" with its parts. They cannot be summed.`);
    } else if (!chosen[d] && !split.has(dimension) && total) {
      chosen[d] = [total];
      fixed[label] = total.name;
    } else if (!chosen[d] && !split.has(dimension)) {
      split.add(dimension);
      if (!dimension.time) without.push(label);
    } else if (chosen[d]?.length === 1) fixed[label] = chosen[d][0].name;
    if (chosen[d]?.length > 1) split.add(dimension);
    chosen[d] ??= values;
  }
  if (sums.length) {
    const bad = shown.filter((m) => NOT_ADDITIVE.test(m.label));
    if (bad.length)
      throw new Error(`Cannot be summed: ${bad.map((m) => m.label).join(' | ')}. Name other measures, or leave out sum_over.`);
  }

  const names = chosen.map((values) => new Map(values.map((v) => [v.code, v])));
  let rows = pickRows(table, names).map(([codes, cells]) => ({ codes, values: shown.map((m) => number(cells[m.m])) }));
  const visible = dimensions.filter((dimension) => !sums.includes(dimension) && names[dimension.d].size > 1);
  const summed = rows.length;
  let gaps = 0;
  if (sums.length) {
    const groups = new Map();
    for (const { codes, values } of rows) {
      const key = visible.map((v) => codes[v.d]).join(';');
      const group = groups.get(key) ?? groups.set(key, { codes, values: values.map(() => null) }).get(key);
      values.forEach((v, i) => {
        if (v === null) gaps++;
        else group.values[i] = (group.values[i] ?? 0) + v;
      });
    }
    // Adding up decimals leaves traces like 0.30000000000000004.
    rows = [...groups.values()].map((g) => ({ ...g, values: g.values.map((v) => (v === null ? null : Number(v.toPrecision(12)))) }));
  }
  const time = visible.find((v) => v.time);
  if (time) rows.sort((a, b) => names[time.d].get(b.codes[time.d]).at - names[time.d].get(a.codes[time.d]).at);
  const limit = clampInt(args.limit, 1, MAX_ROWS, 50);
  const hidden = rows.slice(0, limit).some((r) => r.values.includes(null));
  const notes = [
    !rows.length &&
      `No figure for this combination. Fixed were: ${JSON.stringify(fixed)}. Set other values with filter, or name the dimension in by.`,
    without.length &&
      `No total is known for ${without.map((l) => `"${l}"`).join(', ')}, so all values are listed. They may include subtotals.`,
    sums.length &&
      `Summed here over ${sums.map((s) => `"${s.label}"`).join(', ')} from ${summed} rows; not a figure published by Statistik Austria. Check that the values hold no subtotals.${gaps ? ` ${gaps} values are not published and are missing from the sums.` : ''}`,
    hidden && !sums.length && 'null: not published, because it is secret, too uncertain or missing.',
    rows.length > limit &&
      `${rows.length} rows fit, ${limit} are shown${time ? ', the newest first' : ''}. Narrow the filter or raise limit (up to ${MAX_ROWS}).`,
  ].filter(Boolean);
  return {
    ...about,
    period: dimensions.filter((d) => d.time).map(span)[0],
    fixed,
    summed_over: sums.length
      ? Object.fromEntries(
          sums.map((s) => [s.label, chosen[s.d].length <= 20 ? chosen[s.d].map((v) => v.name) : `${chosen[s.d].length} values`]),
        )
      : undefined,
    rows_total: rows.length,
    rows: rows.slice(0, limit).map(({ codes, values }) => ({
      ...Object.fromEntries(visible.map((v) => [v.label, names[v.d].get(codes[v.d]).name])),
      ...Object.fromEntries(shown.map((m, i) => [m.label, values[i]])),
    })),
    note: notes.join(' ') || undefined,
  };
}

const names = { type: 'array', items: { type: 'string' } };
export default {
  entry: 'statistik-austria-ogd',
  tools: [
    {
      name: 'statistics_query',
      description:
        'Get figures out of a dataset of Statistik Austria: filtered, broken down by its dimensions and with names instead of codes, along with source, license and date. Find the dataset with search_resources. First call it with dataset alone: that lists the dimensions with their values, the measures and the period. Then ask with filter and by. Dimensions you leave out are set to their total ("insgesamt") if they have one, and "fixed" in the answer says so. Nothing is added up unless you ask with sum_over. "about" may hold warnings on how to read the figures, pass them on.',
      inputSchema: {
        type: 'object',
        properties: {
          dataset: {
            type: 'string',
            description: 'The name (id) or the file address of the dataset from search_resources, or its OGD_... identifier.',
          },
          filter: {
            type: 'object',
            additionalProperties: { anyOf: [{ type: 'string' }, names] },
            description:
              'Dimension to value or list of values, by name, e.g. {"Geschlecht": "weiblich", "Zeit": "latest"}. "latest" picks the newest period.',
          },
          by: { ...names, description: 'Dimensions to break the figures down by, e.g. ["Bundesland"].' },
          measures: { ...names, description: 'Only these measures. Default: all.' },
          sum_over: {
            ...names,
            description:
              'Add the figures up over these dimensions (those in filter, if there is one). Only for counts and amounts, not for averages or shares.',
          },
          limit: { type: 'integer', minimum: 1, maximum: MAX_ROWS, default: 50 },
        },
        required: ['dataset'],
      },
      run: query,
    },
  ],
};
