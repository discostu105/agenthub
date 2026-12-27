// Key figures of every municipality with their district and state, for the pages under /ort/.
// Writes catalog/kennzahlen.json from three files of Statistik Austria (read again every 30 days, they change once a year).
// figuresOf() turns that into the table of one place. If the service fails, the previous state stays.
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { CATALOG, DAY, isMain, itemLines, readJson, today } from './lib.mjs';
import { fetchBody } from './net.mjs';

const FILE = join(CATALOG, 'kennzahlen.json');
const BASE = 'https://data.statistik.gv.at/data/';
const FILES = { figures: 'OGDEXT_AEST_GEMTAB_1.csv', budget: 'OGD_gem_basis_quer1_GemHH_BQ_1.csv', history: 'OGD_f0743_VZ_HIS_GEM_3.csv' };
const COLUMNS = ['BEV_ABSOLUT', 'BEV_UNTER15', 'BEV_UEBER65', 'AUSL_STAATSB', 'EWTQ_15BIS64', 'EDU_15_TER', 'AUSPENDLER', 'PHH', 'HH_SIZE'];
const [PEOPLE, YOUNG, OLD, FOREIGN, WORKING, DEGREE, COMMUTE, HOMES, SIZE] = COLUMNS.keys();
// The censuses H88-1 to H88-15
export const CENSUS = [1869, 1880, 1890, 1900, 1910, 1923, 1934, 1939, 1951, 1961, 1971, 1981, 1991, 2001, 2011];
const SINCE = CENSUS.indexOf(2001);
// Municipalities that some of the files still know only by their predecessors.
const MERGED = { 62280: ['62252', '62267'], 70370: ['70327', '70330', '70341'] };

const table = (csv) => {
  const [head, ...rows] = csv
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n/)
    .map((l) => l.split(';'));
  return (...names) => {
    const at = names.map((n) => {
      const i = head.indexOf(n);
      if (i < 0) throw new Error(`Spalte ${n} fehlt`);
      return i;
    });
    return rows.map((r) => at.map((i) => r[i]));
  };
};
const value = (text) => (text?.trim() ? Number(text.replace(',', '.')) : null);

export function parseFigures(csv) {
  const rows = table(csv)('JAHR', 'GCD', ...COLUMNS);
  const year = Math.max(...rows.map((r) => Number(r[0])));
  return { year, places: Object.fromEntries(rows.filter((r) => Number(r[0]) === year).map(([, code, ...v]) => [code, v.map(value)])) };
}
export function parseBudget(csv) {
  const rows = table(csv)('C-A10-0', 'C-C41-2', 'F-EINWOHNER', 'F-SCHU_SUMME');
  const year = Math.max(...rows.map((r) => Number(r[0].replace('A10-', ''))));
  return {
    year,
    places: Object.fromEntries(
      rows
        .filter((r) => r[0] === `A10-${year}` && value(r[2]) && value(r[3]) !== null)
        .map(([, code, people, debt]) => [code, [value(people), value(debt)]]),
    ),
  };
}
export function parseHistory(csv) {
  const places = {};
  for (const [area, census, n] of table(csv)('C-GRGEMAKT-0', 'C-H88-0', 'F-ISIS-1')) {
    const code = area.replace('GRGEMAKT-', ''),
      i = Number(census.replace('H88-', '')) - 1;
    if (/^\d{5}$/.test(code) && CENSUS[i]) (places[code] ??= CENSUS.map(() => null))[i] = value(n);
  }
  return { places };
}

// Shares are weighted by the people they refer to. The file gives rounded shares, so the result is accurate to about a tenth.
const adults = (r) => r[PEOPLE] * (100 - r[YOUNG]);
const workAge = (r) => r[PEOPLE] * (100 - r[YOUNG] - r[OLD]);
const people = (r) => r[PEOPLE];
export const ROWS = [
  { id: 'wachstum', label: 'Einwohner seit 2001', unit: '%', signed: true },
  { id: 'unter15', label: 'Unter 15 Jahren', unit: '%', at: YOUNG, weight: people },
  { id: 'ueber65', label: 'Über 65 Jahren', unit: '%', at: OLD, weight: people },
  { id: 'ausland', label: 'Ohne österreichische Staatsbürgerschaft', unit: '%', at: FOREIGN, weight: people },
  { id: 'haushalt', label: 'Personen je Haushalt', unit: '', digits: 2, at: SIZE, weight: (r) => r[HOMES] },
  { id: 'erwerb', label: 'Erwerbstätig', sub: 'von den 15- bis 64-Jährigen', unit: '%', at: WORKING, weight: workAge },
  { id: 'auspendler', label: 'Auspendler', sub: 'von den Erwerbstätigen', unit: '%', at: COMMUTE, weight: (r) => workAge(r) * r[WORKING] },
  { id: 'hochschule', label: 'Hochschule, Akademie oder Kolleg', sub: 'ab 15 Jahren', unit: '%', at: DEGREE, weight: adults },
  { id: 'schulden', label: 'Schulden der Gemeinde je Einwohner', unit: '€', digits: 0 },
];

const mean = (rows, at, weight) => {
  let sum = 0,
    all = 0;
  for (const r of rows) {
    const w = r?.[at] == null ? 0 : weight(r);
    if (w > 0) {
      sum += r[at] * w;
      all += w;
    }
  }
  return all ? sum / all : null;
};
const round = (n, digits) => (n === null || !Number.isFinite(n) ? null : Number(n.toFixed(digits)));

// Everything the pages need, computed once: valueOf(codes, row) for one place or any group of them.
export function prepare(data, places) {
  const now = new Map(places.map((p) => [p.code, p.population]));
  const pick = (source, codes) =>
    codes.flatMap((c) => (source[c] ? [source[c]] : (MERGED[c] ?? []).flatMap((o) => (source[o] ? [source[o]] : []))));
  const history = (code) => {
    const parts =
      code === '90001'
        ? pick(
            data.history,
            [...now.keys()].filter((c) => c[0] === '9' && c !== '90001'),
          )
        : pick(data.history, [code]);
    return parts.length ? CENSUS.map((_, i) => (parts.some((r) => r[i] === null) ? null : parts.reduce((n, r) => n + r[i], 0))) : null;
  };
  function valueOf(codes, row) {
    if (row.id === 'wachstum') {
      const both = codes.map((c) => [history(c)?.[SINCE], now.get(c)]).filter(([a, b]) => a && b);
      return both.length ? round((both.reduce((n, x) => n + x[1], 0) / both.reduce((n, x) => n + x[0], 0) - 1) * 100, 1) : null;
    }
    if (row.id === 'schulden') {
      const rows = pick(data.budget, codes);
      return rows.length ? round(rows.reduce((n, r) => n + r[1], 0) / rows.reduce((n, r) => n + r[0], 0), 0) : null;
    }
    return round(mean(pick(data.figures, codes), row.at, row.weight), row.digits ?? 1);
  }

  // The files are of different years. A group is every code with the same beginning, so that predecessors count as well.
  const groups = new Map();
  const group = (start, row) => {
    const key = `${start}|${row.id}`;
    if (!groups.has(key)) {
      const source = row.id === 'schulden' ? data.budget : row.id === 'wachstum' ? Object.fromEntries(now) : data.figures;
      groups.set(
        key,
        valueOf(
          Object.keys(source).filter((c) => c !== '90001' && c.startsWith(start)),
          row,
        ),
      );
    }
    return groups.get(key);
  };
  const own = new Map(
    places.map((p) => [
      p.code,
      Object.fromEntries(
        ROWS.map((row) => {
          // Vienna's budget stands under the code of its first district.
          if (row.id === 'schulden' && p.code[0] === '9') return [row.id, p.code === '90001' ? valueOf(['90101'], row) : null];
          return [row.id, p.code === '90001' ? group('9', row) : valueOf([p.code], row)];
        }),
      ),
    ]),
  );
  const others = (p) => places.filter((o) => o.state === p.state && o.code !== '90001');
  return { data, own, group, history, now, others, alone: (p) => others(p).filter((o) => o.district === p.district).length < 2 };
}

export function figuresOf(p, ready) {
  const { data, own, group, history, now, others, alone } = ready;
  const mine = own.get(p.code);
  const vienna = p.code[0] === '9',
    city = p.code === '90001';
  const columns = city
    ? [['austria', 'Österreich', '']]
    : vienna
      ? [['state', 'Wien', '9']]
      : [...(alone(p) ? [] : [['district', 'Bezirk', p.code.slice(0, 3)]]), ['state', 'Land', p.code[0]]];
  const same = city ? [] : others(p);
  const rows = ROWS.filter((r) => mine[r.id] !== null).map((r) => {
    const values = same.map((o) => own.get(o.code)[r.id]).filter((v) => v !== null);
    const below = values.filter((v) => v < mine[r.id]).length,
      above = values.filter((v) => v > mine[r.id]).length;
    return {
      id: r.id,
      label: r.label,
      sub: r.sub,
      unit: r.unit,
      year: r.id === 'schulden' ? data.budget_year : r.id === 'wachstum' ? undefined : data.year,
      value: mine[r.id],
      ...Object.fromEntries(columns.map(([key, , start]) => [key, group(start, r)])),
      // Of the municipalities in the state (in Vienna: the districts), how many have a lower and how many a higher value
      ...(values.length ? { lower: below, higher: above, compared: values.length } : {}),
    };
  });
  const past = history(p.code);
  return {
    columns: columns.map(([key, label]) => ({ key, label })),
    rows,
    history: past ? [...past.flatMap((n, i) => (n === null ? [] : [[CENSUS[i], n]])), [Number(data.population_year), now.get(p.code)]] : [],
  };
}

// What sets the place apart: figures where at least nine tenths of the others lie on one side.
export const standouts = (rows) =>
  rows
    .filter((r) => r.compared)
    .map((r) => {
      const more = r.lower >= r.higher,
        n = more ? r.lower : r.higher;
      return { id: r.id, label: r.label, more, share: n / Math.max(1, r.compared - 1) };
    })
    .filter((s) => s.share >= 0.9)
    .sort((a, b) => b.share - a.share)
    .slice(0, 3);

export const loadFigures = (orte) => {
  const d = readJson(FILE);
  return prepare({ ...d, population_year: orte.as_of.slice(0, 4) }, orte.places);
};

if (isMain(import.meta.url)) {
  const old = readJson(FILE, { as_of: '' });
  if (process.argv.includes('--force') || !old.as_of || Date.now() - Date.parse(old.as_of) >= 30 * DAY) {
    try {
      const [figures, budget, history] = await Promise.all([
        fetchBody(BASE + FILES.figures, 'text').then(parseFigures),
        fetchBody(BASE + FILES.budget, 'text').then(parseBudget),
        fetchBody(BASE + FILES.history, 'text').then(parseHistory),
      ]);
      for (const [name, part] of Object.entries({ figures, budget, history }))
        if (Object.keys(part.places).length < 2000) throw new Error(`${FILES[name]}: nur ${Object.keys(part.places).length} Gemeinden`);
      const sorted = (o) => itemLines(Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b))));
      writeFileSync(
        FILE,
        `{
  "as_of": "${today()}",
  "year": ${figures.year},
  "budget_year": ${budget.year},
  "columns": ${JSON.stringify(COLUMNS)},
  "figures": ${sorted(figures.places)},
  "budget": ${sorted(budget.places)},
  "history": ${sorted(history.places)}
}\n`,
      );
      console.log(`Kennzahlen ${figures.year}, Schulden ${budget.year} für ${Object.keys(figures.places).length} Gemeinden gelesen.`);
    } catch (err) {
      console.log(`Kennzahlen nicht erneuert: ${err.message}`);
    }
  } else console.log(`Kennzahlen vom ${old.as_of} sind aktuell.`);
}
