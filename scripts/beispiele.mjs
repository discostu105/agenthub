// Runs the examples in beispiele/ against the real services and keeps their results for the website.
// If a service fails, the last good result stays.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { ROOT, CATALOG, DAY, isMain, readJson, today, writeJson } from './lib.mjs';

const FILE = join(CATALOG, 'beispiele.json');

const lines = (csv) => csv.trim().split('\n').slice(1);
const match = (line, pattern) => {
  const m = pattern.exec(line);
  if (!m) throw new Error(`Zeile nicht lesbar: ${line}`);
  return m;
};

export function readRows(csv) {
  const rows = lines(csv).map((line) => {
    const m = match(line, /^(\d{5}),"?([^"]+?)"?,(\d+),(\d+),([\d.]+)$/);
    return { code: m[1], district: m[2], fountains: Number(m[3]), population: Number(m[4]), per_10000: Number(m[5]) };
  });
  if (rows.length !== 23) throw new Error(`${rows.length} statt 23 Bezirke`);
  return rows;
}

export function readClimate(csv) {
  const rows = lines(csv).map((line) => {
    const m = match(line, /^(\d{4}),(\d+),(\d+),(\d+),([\d ]+)$/);
    return { year: Number(m[1]), days: Number(m[2]), hot: Number(m[3]), frost: Number(m[4]), site: m[5] };
  });
  if (rows.length < 80) throw new Error(`nur ${rows.length} Jahre`);
  return rows;
}

export function readPupils(csv) {
  const rows = lines(csv).map((line) => {
    const m = match(line, /^(\d{4}),([\d.]+),"?(Kinder in der ersten Klasse|Kinder im Ort, die schulpflichtig werden)"?$/);
    return { year: Number(m[1]), children: Number(m[2]), expected: m[3].includes('schulpflichtig') };
  });
  if (rows.filter((r) => r.expected).length !== 6 || rows.length < 20) throw new Error(`nur ${rows.length} Jahre`);
  return rows;
}

// days: how long a result counts as fresh. The files behind the last one change once a year and are large.
const EXAMPLES = [
  { id: 'trinkbrunnen', args: [], read: readRows, days: 1 },
  { id: 'hitzetage', args: ['Engerwitzdorf'], read: readClimate, days: 7 },
  { id: 'erste-klasse', args: ['Navis'], read: readPupils, days: 30 },
];

if (isMain(import.meta.url)) {
  for (const { id, args, read, days } of EXAMPLES) {
    const kept = readJson(FILE, {});
    if (kept[id] && Date.parse(today()) - Date.parse(kept[id].run) < days * DAY) continue;
    try {
      const csv = execFileSync('python3', [join(ROOT, 'beispiele', `${id}.py`), ...args], {
        encoding: 'utf8',
        timeout: 180000,
        env: { ...process.env, ORTE_URL: `file://${join(CATALOG, 'orte.json')}` },
      });
      const rows = read(csv);
      writeJson(FILE, { ...kept, [id]: { run: today(), rows } });
      console.log(`Beispiel ${id}: ${rows.length} Zeilen.`);
    } catch (err) {
      console.log(`Beispiel ${id} nicht erneuert: ${err.message.split('\n')[0]}`);
    }
  }
}
