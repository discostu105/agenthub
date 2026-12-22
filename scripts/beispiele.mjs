// Runs the examples in beispiele/ against the real services and keeps their result for the website.
// If a service fails, the last good result stays.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { ROOT, CATALOG, readJson, writeJson, today } from './lib.mjs';

const FILE = join(CATALOG, 'beispiele.json');

export function readRows(csv) {
  const rows = csv.trim().split('\n').slice(1).map((line) => {
    const m = /^(\d{5}),"?([^"]+?)"?,(\d+),(\d+),([\d.]+)$/.exec(line);
    if (!m) throw new Error(`Zeile nicht lesbar: ${line}`);
    return { code: m[1], district: m[2], fountains: Number(m[3]), population: Number(m[4]), per_10000: Number(m[5]) };
  });
  if (rows.length !== 23) throw new Error(`${rows.length} statt 23 Bezirke`);
  return rows;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const csv = execFileSync('python3', [join(ROOT, 'beispiele', 'trinkbrunnen.py')], {
      encoding: 'utf8', timeout: 180000, env: { ...process.env, ORTE_URL: `file://${join(CATALOG, 'orte.json')}` },
    });
    writeJson(FILE, { ...readJson(FILE, {}), trinkbrunnen: { run: today(), rows: readRows(csv) } });
    console.log('Beispiel Trinkbrunnen: 23 Bezirke.');
  } catch (err) { console.log(`Beispiel Trinkbrunnen nicht erneuert: ${err.message.split('\n')[0]}`); }
}
