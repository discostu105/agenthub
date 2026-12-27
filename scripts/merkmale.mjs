// Columns and their values for the datasets of Statistik Austria, so that the search finds what stands inside a dataset:
// "Teilzeit" is a value in the survey of earnings, not a word in its title.
// Writes catalog/merkmale.json once a week, keyed by the id at data.gv.at. What cannot be read keeps its previous state.
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { CATALOG, DAY, isMain, readJson, today } from './lib.mjs';
import { fetchBody, mapLimit } from './net.mjs';
import { clean } from './describe.mjs';
import { loadSearchList } from './datensaetze.mjs';

const FILE = join(CATALOG, 'merkmale.json');
const BASE = 'https://data.statistik.gv.at/';
const MAX_AGE_DAYS = 7;
const AT_ONCE = 6;
const TIMEOUT_MS = 20000;
// Longer lists are whole classifications (municipalities, branches, goods). They stand in many datasets and tell them apart badly.
const MAX_VALUES = 60;
// More failures than this mean that the service has a problem, not single datasets.
const MAX_FAILED = 0.1;

const datasetId = (row) => row.links.map(([, url]) => /\/data\/(OGD_[\w-]+)\.csv$/i.exec(url)?.[1]).find(Boolean);

// "F-VESTE_AM:Arithmetisches Mittel;C-VZTZ-0:Voll-, Teilzeitbeschäftigung" -> [[code, label]]. A label may contain a semicolon.
export function parseColumns(text) {
  return String(text ?? '')
    .split(/;(?=[A-Z]+-[^:;]+:)/)
    .map((part) => [part.slice(0, part.indexOf(':')).trim(), clean(part.slice(part.indexOf(':') + 1), 120)])
    .filter(([code, label]) => /^[A-Z]+-/.test(code) && label);
}

// The names in a code list, or nothing if the list is too long.
export function parseValues(csv) {
  const [head, ...rows] = csv
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n/);
  const at = head.split(';').indexOf('name');
  if (at < 0) throw new Error('Spalte name fehlt');
  if (rows.length > MAX_VALUES) return [];
  return [...new Set(rows.map((r) => clean(r.split(';')[at]?.replace(/^"|"$/g, ''), 80)).filter(Boolean))];
}

// [[label, value, value, ...], ...] of one dataset. `load` gets the path and the format of a file.
export async function readColumns(id, load) {
  const meta = await load(`ogd/json?dataset=${encodeURIComponent(id)}`, 'json');
  const lists = new Set((meta.resources ?? []).map((r) => r.name));
  const columns = [];
  for (const [code, label] of parseColumns(meta.extras?.attribute_description)) {
    const list = `${id}_${code}`;
    columns.push([label, ...(lists.has(list) ? parseValues(await load(`data/${encodeURIComponent(list)}.csv`, 'text')) : [])]);
  }
  return columns;
}

// The new state, or null if too much failed.
/** @param {any[]} rows @param {Record<string, any>} before @param {(path: string, as: string) => Promise<any>} load */
export async function collect(rows, before, load) {
  const wanted = rows.map((row) => [row.id, datasetId(row)]).filter(([, id]) => id);
  let failed = 0;
  const read = await mapLimit(wanted, AT_ONCE, async ([key, id]) => {
    try {
      return [key, await readColumns(id, load)];
    } catch (e) {
      failed++;
      console.warn(`Merkmale: ${id}: ${e.message}`);
      return [key, before[key] ?? []];
    }
  });
  if (!wanted.length || failed > wanted.length * MAX_FAILED) return null;
  return Object.fromEntries(read.filter(([, columns]) => columns.length).sort(([a], [b]) => (a < b ? -1 : 1)));
}

export const loadColumns = () => readJson(FILE, { date: null, datasets: {} });

if (isMain(import.meta.url)) {
  const old = loadColumns();
  if (old.date && Date.now() - Date.parse(old.date) < MAX_AGE_DAYS * DAY && !process.argv.includes('--force')) {
    console.log(`Merkmale: Stand ${old.date}, noch aktuell.`);
  } else {
    const datasets = await collect(loadSearchList().datasets, old.datasets, (path, as) =>
      fetchBody(BASE + path, /** @type {any} */ (as), TIMEOUT_MS),
    );
    if (!datasets) {
      console.error('Merkmale: Zu viele Datensätze nicht lesbar, der alte Stand bleibt.');
      process.exitCode = 1;
    } else {
      // One line per dataset, so that Git stores only what has changed.
      const lines = Object.entries(datasets).map(([id, columns]) => `${JSON.stringify(id)}:${JSON.stringify(columns)}`);
      writeFileSync(FILE, `{"date":${JSON.stringify(today())},"datasets":{\n${lines.join(',\n')}\n}}\n`);
      console.log(`Merkmale: ${lines.length} Datensätze.`);
    }
  }
}
