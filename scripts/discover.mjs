// Finds new candidates on GitHub and queues them in catalog/candidates.json.
// Candidates are only suggestions; enrich.mjs decides whether they become entries.
import { join } from 'node:path';
import { CATALOG, loadEntries, readJson, writeJson, readSubmissions, fetchWithTimeout, githubHeaders, githubRepo, today } from './lib.mjs';

const QUEUE_FILE = join(CATALOG, 'candidates.json');
const REJECTED_FILE = join(CATALOG, 'rejected.json');
// enrich.mjs works off a few candidates a day and takes submissions only while the queue has room (200).
// Filling it from here to the brim would lock them out, so this stops far below.
const MAX_QUEUE = 50;
const MAX_NEW_PER_RUN = 20;

// Most small projects have no star at all. Where the words alone say "Austria", none is needed;
// broad topics keep a minimum. "öbb" and "öffi" are left out: GitHub reads them as "obb" and "offi".
const QUERIES = [
  '"wiener linien" in:name,description,topics',
  '"wienerlinien" in:name,description,topics',
  '"geosphere austria" in:name,description',
  'topic:vienna topic:open-data',
  'topic:wien',
  'topic:austria stars:>=2',
  '"data.gv.at" in:readme,description stars:>=2',
  'österreich in:description stars:>=3',
];

// Takes one new repository from each result list in turn, so that no topic fills a whole run.
export function pick(lists, known, room) {
  const seen = new Set(known);
  const rest = lists.map((list) => list.filter((repo) => !repo.fork && !repo.archived && (repo.stargazers_count > 0 || repo.description?.trim())));
  const picked = [];
  while (picked.length < room && rest.some((list) => list.length)) {
    for (const list of rest) {
      if (picked.length >= room) break;
      let repo;
      do repo = list.shift(); while (repo && seen.has(repo.full_name.toLowerCase()));
      if (!repo) continue;
      seen.add(repo.full_name.toLowerCase());
      picked.push(repo);
    }
  }
  return picked;
}

async function search(query) {
  const active = new Date(Date.now() - 2 * 365 * 86400000).toISOString().slice(0, 10);
  const q = `${query} archived:false pushed:>=${active}`;
  try {
    // Last active first: a new project is always near the top, however few stars it has.
    const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=updated&order=desc&per_page=100`;
    const res = await fetchWithTimeout(url, { headers: githubHeaders() });
    if (!res.ok) { console.log(`  Suche fehlgeschlagen (${res.status}): ${query}`); return []; }
    return (await res.json()).items ?? [];
  } catch (err) {
    console.log(`  Suche fehlgeschlagen: ${query}: ${err.message}`);
    return [];
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const queue = readJson(QUEUE_FILE, []);
  const room = Math.min(MAX_NEW_PER_RUN, MAX_QUEUE - queue.length);
  if (room <= 0) {
    console.log(`Warteschlange voll genug (${queue.length}), keine Suche.`);
    process.exit(0);
  }
  const key = (url) => (githubRepo(url) ?? url).toLowerCase();
  const known = new Set([
    ...loadEntries().map(({ entry }) => entry.urls.repo).filter(Boolean),
    ...queue.map((c) => c.url),
    ...readSubmissions().map((s) => s.candidate.url),
    ...Object.keys(readJson(REJECTED_FILE, {})),
  ].map(key));

  const lists = [];
  for (const query of QUERIES) {
    if (lists.length) await new Promise((r) => setTimeout(r, 2500)); // search API allows few requests per minute
    lists.push(await search(query));
  }
  const picked = pick(lists, known, room);
  for (const repo of picked) queue.push({ url: repo.html_url, source: 'github', found: today() });
  writeJson(QUEUE_FILE, queue);
  console.log(`${picked.length} neue Kandidaten, ${queue.length} in der Warteschlange.`);
}
