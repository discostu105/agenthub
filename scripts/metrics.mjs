// Collects GitHub signals for entries that have a repository. Writes catalog/metrics.json.
import { join } from 'node:path';
import { CATALOG, githubRepo, isMain, loadEntries, readJson, writeJson } from './lib.mjs';
import { fetchWithTimeout, githubHeaders, mapLimit } from './net.mjs';

const METRICS_FILE = join(CATALOG, 'metrics.json');

if (isMain(import.meta.url)) {
  const entries = loadEntries()
    .map((l) => l.entry)
    .filter((e) => githubRepo(e.urls.repo));
  const previous = readJson(METRICS_FILE, {});
  const metrics = {};

  await mapLimit(entries, 4, async (entry) => {
    try {
      const res = await fetchWithTimeout(`https://api.github.com/repos/${githubRepo(entry.urls.repo)}`, { headers: githubHeaders() });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const repo = await res.json();
      metrics[entry.id] = {
        stars: repo.stargazers_count,
        created: repo.created_at,
        pushed: repo.pushed_at,
        archived: repo.archived,
        license: repo.license?.spdx_id ?? null,
        language: repo.language ?? null,
      };
    } catch (err) {
      console.log(`  keine Metriken für ${entry.id}: ${err.message}`);
      if (previous[entry.id]) metrics[entry.id] = previous[entry.id];
    }
  });

  writeJson(METRICS_FILE, Object.fromEntries(Object.entries(metrics).sort(([a], [b]) => a.localeCompare(b))));
  console.log(`Metriken für ${Object.keys(metrics).length} von ${entries.length} Repositories.`);
}
