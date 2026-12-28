// The daily update: runs the scripts below one after the other. Each one stands on its own, so if one crashes, hangs or
// leaves an invalid catalog, the catalog goes back to the state before it and the others still run.
// Single steps for trying things out: npm run update -- check osm
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, CATALOG, isMain } from './lib.mjs';

// The order matters: what is found (discover, feedback) is described right after it (enrich), and gemeinden needs orte.
export const STEPS = [
  'check',
  'metrics',
  'bausteine',
  'describe',
  'discover',
  'import-apps',
  'feedback',
  'enrich',
  'samples',
  'recipes',
  'links',
  'merkmale',
  'dienste',
  'osm',
  'osm-orte',
  'orte',
  'beispiele',
  'gemeinden',
  'kennzahlen',
];
// Far above the usual few minutes: on a slow day data.gv.at alone needs 13 for the list of all datasets.
const STEP_MINUTES = 30;

function runScript(name) {
  const { status, signal, error } = spawnSync(process.execPath, [join(ROOT, 'scripts', `${name}.mjs`)], {
    stdio: 'inherit',
    timeout: STEP_MINUTES * 60000,
    killSignal: 'SIGKILL',
  });
  if (/** @type {any} */ (error)?.code === 'ETIMEDOUT') return `nach ${STEP_MINUTES} Minuten abgebrochen`;
  if (error) return error.message;
  return status === 0 ? null : `beendet mit ${signal ?? `Code ${status}`}`;
}

// Runs the steps and returns the failed ones as { name, problem }. `run` returns null or what went wrong.
export function runSteps(steps, { dir = CATALOG, run = runScript } = {}) {
  const failed = [];
  const backup = join(mkdtempSync(join(tmpdir(), 'katalog-')), 'stand');
  try {
    for (const name of steps) {
      rmSync(backup, { recursive: true, force: true });
      cpSync(dir, backup, { recursive: true });
      console.log(`\n== ${name}`);
      const problem = run(name) ?? (run('validate') && 'hinterlässt einen ungültigen Katalog');
      if (!problem) continue;
      rmSync(dir, { recursive: true, force: true });
      cpSync(backup, dir, { recursive: true });
      failed.push({ name, problem });
      console.log(`::warning::Schritt ${name} ${problem}. Der Katalog bleibt für diesen Teil auf dem vorigen Stand.`);
    }
  } finally {
    rmSync(join(backup, '..'), { recursive: true, force: true });
  }
  return failed;
}

if (isMain(import.meta.url)) {
  const asked = process.argv.slice(2);
  const unknown = asked.filter((name) => !STEPS.includes(name));
  if (unknown.length) {
    console.error(`Unbekannt: ${unknown.join(', ')}. Es gibt: ${STEPS.join(', ')}`);
    process.exit(1);
  }
  const failed = runSteps(asked.length ? asked : STEPS);
  // The run goes on with what worked. The workflow reads this and reports the failure at the very end.
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `failed=${failed.map((f) => f.name).join(' ')}\n`);
  else if (failed.length) process.exitCode = 1;
  console.log(
    failed.length ? `\nFehlgeschlagen: ${failed.map((f) => `${f.name} (${f.problem})`).join(', ')}` : '\nAlle Schritte erledigt.',
  );
}
