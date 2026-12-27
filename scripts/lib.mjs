import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import Ajv from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const CATALOG = join(ROOT, 'catalog');
export const ENTRIES_DIR = join(CATALOG, 'entries');
// Each submission lands in its own file, so the submission workflow and the daily run never edit the same file.
export const SUBMISSIONS_DIR = join(CATALOG, 'submissions');
export const USER_AGENT = 'agenthub-bot/1.0 (+https://github.com/discostu105/agenthub)';

export function readJson(path, fallback) {
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : fallback;
}

export function writeJson(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n');
}

export function loadEntries() {
  if (!existsSync(ENTRIES_DIR)) return [];
  return readdirSync(ENTRIES_DIR)
    .filter((f) => f.endsWith('.yaml'))
    .sort()
    .map((f) => ({ file: f, entry: YAML.parse(readFileSync(join(ENTRIES_DIR, f), 'utf8')) }));
}

export function readSubmissions() {
  if (!existsSync(SUBMISSIONS_DIR)) return [];
  return readdirSync(SUBMISSIONS_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => ({ path: join(SUBMISSIONS_DIR, f), candidate: readJson(join(SUBMISSIONS_DIR, f)) }));
}

// The same address in comparable form: a GitHub repository by owner/name, anything else without trailing slash.
export function candidateKey(url) {
  const lower = String(url).toLowerCase();
  return githubRepo(lower) ?? lower.replace(/\/+$/, '');
}

// Puts submissions at the front of the queue, since a person asked for them; addresses already queued are not added twice.
// Submissions that arrive at the same time can each pass the check in submit.mjs, so the cap is applied again here.
// Returns the new queue and the indexes of submissions that are dealt with (queued or duplicates); the rest wait for a later run.
export function mergeSubmissions(queue, submissions, max = Infinity) {
  const keys = new Set(queue.map((c) => candidateKey(c.url)));
  const fresh = [];
  const done = [];
  submissions.forEach((c, i) => {
    if (!c?.url || keys.has(candidateKey(c.url))) { done.push(i); return; }
    if (queue.length + fresh.length >= max) return;
    keys.add(candidateKey(c.url));
    fresh.push(c);
    done.push(i);
  });
  return { queue: [...fresh, ...queue], done };
}

export function writeEntry(entry) {
  mkdirSync(ENTRIES_DIR, { recursive: true });
  writeFileSync(join(ENTRIES_DIR, `${entry.id}.yaml`), YAML.stringify(entry, { lineWidth: 0 }));
}

const ajv = new Ajv({ allErrors: true });
addFormats(ajv);
const validateSchema = ajv.compile(readJson(join(CATALOG, 'schema.json')));

// Hosts that must never be probed or linked: loopback, private ranges, bare IPs.
export function isPublicHttpsUrl(value) {
  let url;
  try { url = new URL(value); } catch { return false; }
  if (url.protocol !== 'https:' || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  if (!host.includes('.') || host.endsWith('.local') || host.endsWith('.internal')) return false;
  if (/^[\d.]+$/.test(host) || host.includes(':') || host.startsWith('[')) return false;
  return true;
}

export function schemaErrors(entry) {
  if (validateSchema(entry)) return [];
  return validateSchema.errors.map((e) => `${e.instancePath || '/'} ${e.message}`);
}

export function entryErrors(entry) {
  const errors = schemaErrors(entry);
  for (const [key, value] of Object.entries(entry?.urls ?? {})) {
    if (typeof value === 'string' && !isPublicHttpsUrl(value)) errors.push(`/urls/${key} ist keine öffentliche https-Adresse`);
  }
  for (const [key, value] of [['test', entry?.api?.test], ['evidence/url', entry?.api?.evidence?.url]]) {
    if (typeof value === 'string' && !isPublicHttpsUrl(value)) errors.push(`/api/${key} ist keine öffentliche https-Adresse`);
  }
  if (entry?.type === 'api') errors.push(...apiErrors(entry));
  return errors;
}

// An entry may only call itself an API if a reader can find the interface: documentation or an address to call,
// and in any case where the knowledge about it comes from.
export function apiErrors(entry) {
  const { urls = {}, api } = entry;
  const errors = [];
  if (!api?.evidence) errors.push('/api/evidence fehlt: Woher ist bekannt, dass es die API gibt?');
  if (!urls.docs && !urls.spec && !api?.endpoint && !api?.test) errors.push('/api braucht Dokumentation, Spezifikation oder eine Adresse zum Aufrufen');
  if (!urls.docs && !urls.spec && !api?.docs_note) errors.push('/api/docs_note fehlt: Ohne Dokumentation muss das dabeistehen');
  return errors;
}

// Returns a list of human-readable problems across the whole catalog.
export function catalogErrors(loaded) {
  const problems = [];
  const ids = new Set(loaded.map((l) => l.entry?.id));
  const seen = new Set();
  for (const { file, entry } of loaded) {
    for (const e of entryErrors(entry)) problems.push(`${file}: ${e}`);
    if (!entry) continue;
    if (`${entry.id}.yaml` !== file) problems.push(`${file}: id "${entry.id}" passt nicht zum Dateinamen`);
    if (seen.has(entry.id)) problems.push(`${file}: id "${entry.id}" ist doppelt`);
    seen.add(entry.id);
    for (const ref of entry.builds_on ?? []) {
      if (ref === entry.id) problems.push(`${file}: builds_on verweist auf sich selbst`);
      else if (!ids.has(ref)) problems.push(`${file}: builds_on verweist auf unbekannten Eintrag "${ref}"`);
    }
  }
  return problems;
}

export function githubRepo(url) {
  const m = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url ?? '');
  return m ? `${m[1]}/${m[2]}` : null;
}

export function slugify(text) {
  return text.toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
}

// The limit covers the body as well: a server that stalls halfway through its answer must not hold up the daily run.
export const fetchWithTimeout = (url, options = {}, ms = 15000) => fetch(url, {
  ...options,
  signal: AbortSignal.timeout(ms),
  headers: { 'user-agent': USER_AGENT, ...(options.headers ?? {}) },
});

// The start of a page, enough for its title. What has arrived counts, also if the rest never comes.
export async function readHead(res, max = 20000) {
  const decoder = new TextDecoder();
  let text = '';
  try {
    for await (const chunk of res.body ?? []) {
      text += decoder.decode(chunk, { stream: true });
      if (text.length >= max) break;
    }
  } catch { /* the title may already be there */ }
  return text.slice(0, max);
}

export function githubHeaders() {
  const headers = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' };
  if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  return headers;
}

export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }));
  return results;
}

export const today = () => new Date().toISOString().slice(0, 10);
