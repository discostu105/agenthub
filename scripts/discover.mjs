// Finds new candidates on GitHub and queues them in catalog/candidates.json.
// Candidates are only suggestions; enrich.mjs decides whether they become entries.
import { join } from 'node:path';
import { CATALOG, loadEntries, readJson, writeJson, readSubmissions, fetchWithTimeout, githubHeaders, githubRepo, today } from './lib.mjs';

const QUEUE_FILE = join(CATALOG, 'candidates.json');
const REJECTED_FILE = join(CATALOG, 'rejected.json');
const MAX_QUEUE = 200;
const MAX_NEW_PER_RUN = 20;

const QUERIES = [
  'topic:austria stars:>=5',
  'topic:vienna topic:open-data stars:>=2',
  'topic:wien stars:>=3',
  '"data.gv.at" in:readme,description stars:>=2',
  '"wienerlinien" in:name,description stars:>=3',
  '"geosphere austria" in:name,description stars:>=2',
  'österreich in:description stars:>=10',
];

const known = new Set();
for (const { entry } of loadEntries()) {
  const repo = githubRepo(entry.urls.repo);
  if (repo) known.add(repo.toLowerCase());
}
const queue = readJson(QUEUE_FILE, []);
const rejected = readJson(REJECTED_FILE, {});
for (const c of [...queue, ...readSubmissions().map((s) => s.candidate)]) known.add((githubRepo(c.url) ?? c.url).toLowerCase());
for (const url of Object.keys(rejected)) known.add((githubRepo(url) ?? url).toLowerCase());

const twoYearsAgo = Date.now() - 2 * 365 * 86400000;
let added = 0;

for (const q of QUERIES) {
  if (added >= MAX_NEW_PER_RUN || queue.length >= MAX_QUEUE) break;
  try {
    const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=30`;
    const res = await fetchWithTimeout(url, { headers: githubHeaders() });
    if (!res.ok) { console.log(`  Suche fehlgeschlagen (${res.status}): ${q}`); continue; }
    const { items = [] } = await res.json();
    for (const repo of items) {
      if (added >= MAX_NEW_PER_RUN || queue.length >= MAX_QUEUE) break;
      const key = repo.full_name.toLowerCase();
      if (known.has(key) || repo.fork || repo.archived || Date.parse(repo.pushed_at) < twoYearsAgo) continue;
      known.add(key);
      queue.push({ url: repo.html_url, source: 'github', found: today() });
      added++;
    }
  } catch (err) {
    console.log(`  Suche fehlgeschlagen: ${q}: ${err.message}`);
  }
  await new Promise((r) => setTimeout(r, 2500)); // search API allows few requests per minute
}

writeJson(QUEUE_FILE, queue);
console.log(`${added} neue Kandidaten, ${queue.length} in der Warteschlange.`);
