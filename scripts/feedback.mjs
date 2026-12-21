// Fetches what agents sent through the MCP server and puts it where the daily run finds it:
// suggested addresses into the queue, reported entries into catalog/reports.json. The answers are untrusted.
import { join } from 'node:path';
import { CATALOG, ROOT, loadEntries, readJson, writeJson, readSubmissions, fetchWithTimeout, isPublicHttpsUrl } from './lib.mjs';
import { decide } from './submit.mjs';

const QUEUE_FILE = join(CATALOG, 'candidates.json');
// Agents may fill only part of the queue, so there is always room for people and for the search on GitHub.
const MAX_FROM_AGENTS = 30;

// Adds suggested addresses to the queue. Addresses already known, queued or rejected are left out, so reading twice does no harm.
export function takeSuggestions(suggestions, { entries, queue, pending, rejected }) {
  const next = [...queue];
  for (const { url } of Array.isArray(suggestions) ? suggestions : []) {
    if (next.filter((c) => c.source === 'agent').length >= MAX_FROM_AGENTS) break;
    if (typeof url !== 'string' || url.length > 300 || !isPublicHttpsUrl(url)) continue;
    const { candidate } = decide(url, { entries, queue: next, pending, rejected });
    if (candidate) next.push({ ...candidate, source: 'agent' });
  }
  return next;
}

// Sums up the reports per entry: { id: { last, problems: { kind: count } } }.
export function sumReports(reports, ids) {
  const out = {};
  for (const { entry, problem, day, count } of Array.isArray(reports) ? reports : []) {
    if (!ids.has(entry) || !/^[a-z_]{3,30}$/.test(problem) || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !(count > 0)) continue;
    const r = (out[entry] ??= { last: day, problems: {} });
    if (day > r.last) r.last = day;
    r.problems[problem] = (r.problems[problem] ?? 0) + count;
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const base = process.env.SITE_URL_VAR || process.env.SITE_URL || readJson(join(ROOT, 'site.config.json'), {}).url;
  let data;
  try {
    const res = await fetchWithTimeout(new URL('/api/v1/feedback', base));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    data = await res.json();
  } catch (err) {
    // The update of the catalog must not depend on this.
    console.log(`Rückmeldungen nicht abrufbar (${err.message}), weiter ohne sie.`);
    process.exit(0);
  }
  const entries = loadEntries().map((l) => l.entry);
  const queue = readJson(QUEUE_FILE, []);
  const next = takeSuggestions(data.suggestions, { entries, queue, pending: readSubmissions().map((s) => s.candidate), rejected: readJson(join(CATALOG, 'rejected.json'), {}) });
  if (next.length > queue.length) writeJson(QUEUE_FILE, next);
  const reports = sumReports(data.reports, new Set(entries.map((e) => e.id)));
  writeJson(join(CATALOG, 'reports.json'), reports);
  console.log(`${next.length - queue.length} Vorschläge übernommen, ${Object.keys(reports).length} Einträge gemeldet.`);
  for (const [id, r] of Object.entries(reports)) console.log(`  ${id}: ${Object.entries(r.problems).map(([k, n]) => `${k} ${n}`).join(', ')}`);
  for (const { word, count } of (Array.isArray(data.missing_words) ? data.missing_words : []).slice(0, 20)) console.log(`  gesucht, nicht gefunden: ${String(word).replace(/[^\p{L}-]/gu, '')} (${Number(count)})`);
}
