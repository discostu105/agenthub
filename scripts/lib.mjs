import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import YAML from 'yaml';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const CATALOG = join(ROOT, 'catalog');
export const ENTRIES_DIR = join(CATALOG, 'entries');
// Each submission lands in its own file, so the submission workflow and the daily run never edit the same file.
export const SUBMISSIONS_DIR = join(CATALOG, 'submissions');
// Candidates wait here for enrich.mjs; what it turned down is remembered so that nobody proposes it again.
export const QUEUE_FILE = join(CATALOG, 'candidates.json');
export const REJECTED_FILE = join(CATALOG, 'rejected.json');
export const MAX_QUEUE = 200;
export const DAY = 24 * 60 * 60 * 1000;

// Whether a file was started as a program and not imported by another one.
export const isMain = (url) => Boolean(process.argv[1]) && url === pathToFileURL(process.argv[1]).href;

export function readJson(path, fallback) {
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : fallback;
}

// All files in a folder and its subfolders, relative to it.
export const filesBelow = (dir) => readdirSync(dir, { recursive: true, encoding: 'utf8' });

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
    if (!c?.url || keys.has(candidateKey(c.url))) {
      done.push(i);
      return;
    }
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

const ajv = new Ajv2020({ allErrors: true });
addFormats.default(ajv);
const validateSchema = ajv.compile(readJson(join(CATALOG, 'schema.json')));

// Hosts that must never be probed or linked: loopback, private ranges, bare IPs.
export function isPublicHttpsUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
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
  for (const [key, value] of [
    ['test', entry?.api?.test],
    ['evidence/url', entry?.api?.evidence?.url],
  ]) {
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
  if (!urls.docs && !urls.spec && !api?.endpoint && !api?.test)
    errors.push('/api braucht Dokumentation, Spezifikation oder eine Adresse zum Aufrufen');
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

// A name as the schema allows it. Names end up in HTML, Markdown and texts that agents read, and some come from strangers.
export const plainName = (value) =>
  String(value ?? '')
    .replace(/["`]/g, "'")
    .replace(/[<>[\]]/g, '')
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .trim();

// Lower case, with umlauts the way addresses write them.
export const spelledOut = (text) =>
  String(text).toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss');

export function slugify(text) {
  return spelledOut(text)
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
}

// A list or object as JSON with one item per line, so a change shows up as such in the history. For use inside a larger file.
export function itemLines(value) {
  const [open, close] = Array.isArray(value) ? '[]' : '{}';
  const items = Array.isArray(value)
    ? value.map((v) => JSON.stringify(v))
    : Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`);
  return items.length ? `${open}\n${items.map((item) => `    ${item}`).join(',\n')}\n  ${close}` : open + close;
}

// The day in UTC, as YYYY-MM-DD.
export const today = () => new Date().toISOString().slice(0, 10);
