// Notices when a source adds or drops endpoints, map layers or datasets, by comparing two readings of catalog/details.
// The log lives in catalog/changes.json, newest first. Projects that build on a source can follow it as a feed.
import { join } from 'node:path';
import { CATALOG, DAY, readJson, writeJson } from './lib.mjs';

export const CHANGES_FILE = join(CATALOG, 'changes.json');
const KEEP_DAYS = 400;
const MAX_LISTED = 200;

const key = (r) => `${r.kind}|${r.name ?? r.title}`;
const brief = (r) => ({
  kind: r.kind,
  name: r.name ?? r.title,
  ...(r.title && r.title !== r.name ? { title: r.title } : {}),
  ...(r.url ? { url: r.url } : {}),
});

// Only a reading in which every source answered and none was cut off at its limit shows what is really there.
// Anything less would turn an outage or a long list into a wave of removals.
export function complete(details, limits = []) {
  return (
    Boolean(details?.sources?.length) &&
    details.sources.every((s, i) => s.ok && !s.truncated && (limits[i] === undefined || s.count < limits[i]))
  );
}

// What changed between two readings of the same sources, or null if they cannot be compared fairly.
// Counts on publishers (datasets per municipality) move every day and are not a change in what the source offers.
export function diffDetails(previous, next, limits = []) {
  if (!complete(previous, limits) || !complete(next, limits)) return null;
  const before = new Map(previous.resources.map((r) => [key(r), r]));
  const after = new Map(next.resources.map((r) => [key(r), r]));
  const added = [...after].filter(([k]) => !before.has(k)).map(([, r]) => brief(r));
  const removed = [...before].filter(([k]) => !after.has(k)).map(([, r]) => brief(r));
  return { added, removed };
}

// Adds one event to the log, newest first, and forgets events older than about a year.
// Long lists are cut, the totals stay.
export function recordChange(log, entry, diff, date) {
  const events = log?.events ?? [];
  if (!diff || (!diff.added.length && !diff.removed.length)) return { ...log, events };
  const event = {
    date,
    entry,
    added_total: diff.added.length,
    removed_total: diff.removed.length,
    added: diff.added.slice(0, MAX_LISTED),
    removed: diff.removed.slice(0, MAX_LISTED),
  };
  const cutoff = Date.parse(date) - KEEP_DAYS * DAY;
  return { ...log, events: [event, ...events].filter((e) => Date.parse(e.date) >= cutoff) };
}

// `since` says from when on the log is complete; before that day nothing was compared.
export const readChanges = () => readJson(CHANGES_FILE, { since: new Date().toISOString().slice(0, 10), events: [] });
export const writeChanges = (log) => writeJson(CHANGES_FILE, log);
