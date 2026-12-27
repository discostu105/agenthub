// Columns and their values for the datasets of Statistik Austria, so that the search finds what stands inside a dataset:
// "Teilzeit" is a value in the survey of earnings, not a word in its title.
// Also how often each dataset is due to change, which data.gv.at does not know for them.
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

// { columns: [[label, value, value, ...], ...], rhythm } of one dataset. `load` gets the path and the format of a file.
export async function readColumns(id, load) {
  const meta = await load(`ogd/json?dataset=${encodeURIComponent(id)}`, 'json');
  const lists = new Set((meta.resources ?? []).map((r) => r.name));
  const columns = [];
  for (const [code, label] of parseColumns(meta.extras?.attribute_description)) {
    const list = `${id}_${code}`;
    columns.push([label, ...(lists.has(list) ? parseValues(await load(`data/${encodeURIComponent(list)}.csv`, 'text')) : [])]);
  }
  return { columns, rhythm: clean(meta.extras?.update_frequency, 40) || undefined };
}

// The new state, or null if too much failed.
/** @param {any[]} rows @param {{ datasets?: Record<string, any>, rhythm?: Record<string, string> }} before @param {(path: string, as: string) => Promise<any>} load */
export async function collect(rows, before, load) {
  const wanted = rows.map((row) => [row.id, datasetId(row)]).filter(([, id]) => id);
  let failed = 0;
  const read = await mapLimit(wanted, AT_ONCE, async ([key, id]) => {
    try {
      return [key, await readColumns(id, load)];
    } catch (e) {
      failed++;
      console.warn(`Merkmale: ${id}: ${e.message}`);
      return [key, { columns: before.datasets?.[key] ?? [], rhythm: before.rhythm?.[key] }];
    }
  });
  if (!wanted.length || failed > wanted.length * MAX_FAILED) return null;
  read.sort(([a], [b]) => (a < b ? -1 : 1));
  return {
    datasets: Object.fromEntries(read.flatMap(([key, { columns }]) => (columns.length ? [[key, columns]] : []))),
    rhythm: Object.fromEntries(read.flatMap(([key, { rhythm }]) => (rhythm ? [[key, rhythm]] : []))),
  };
}

export const loadColumns = () => ({ rhythm: {}, ...readJson(FILE, { date: null, datasets: {} }) });

const perLine = (map) => Object.entries(map).map(([id, value]) => `${JSON.stringify(id)}:${JSON.stringify(value)}`);

if (isMain(import.meta.url)) {
  const old = loadColumns();
  if (old.date && Date.now() - Date.parse(old.date) < MAX_AGE_DAYS * DAY && !process.argv.includes('--force')) {
    console.log(`Merkmale: Stand ${old.date}, noch aktuell.`);
  } else {
    const found = await collect(loadSearchList().datasets, old, (path, as) => fetchBody(BASE + path, /** @type {any} */ (as), TIMEOUT_MS));
    if (!found) {
      console.error('Merkmale: Zu viele Datensätze nicht lesbar, der alte Stand bleibt.');
      process.exitCode = 1;
    } else {
      // One line per dataset, so that Git stores only what has changed.
      const lines = perLine(found.datasets);
      writeFileSync(
        FILE,
        `{"date":${JSON.stringify(today())},"datasets":{\n${lines.join(',\n')}\n},"rhythm":{\n${perLine(found.rhythm).join(',\n')}\n}}\n`,
      );
      console.log(`Merkmale: ${lines.length} Datensätze.`);
    }
  }
}
