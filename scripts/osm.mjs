// May the data of a source go into OpenStreetMap? CC BY alone is not enough for OSM, it asks every publisher for permission.
// catalog/osm.json is written by hand: each verdict comes from reading the letter of the publisher, not only the list in the OSM wiki.
// This script compares that list every day with the state the verdicts are based on and writes catalog/osm-status.json.
// If the list has changed, the website says so until somebody has read it again. Sources without a verdict show nothing.
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { CATALOG, isMain, readJson, today, writeJson } from './lib.mjs';
import { fetchWithTimeout } from './net.mjs';

export const OSM_WIKI = 'https://wiki.openstreetmap.org/wiki/Contributors#Austria';
const RAW = 'https://wiki.openstreetmap.org/w/index.php?title=Contributors&action=raw';
const FILE = join(CATALOG, 'osm.json');
const STATUS = join(CATALOG, 'osm-status.json');

export const OSM_LABEL = {
  yes: 'Freigegeben',
  partial: 'Teilweise freigegeben',
  unclear: 'Unklar, vor einem Import nachfragen',
  no: 'Keine Freigabe bekannt',
};

// The part of the wiki page about Austria, up to the next country.
export function austriaSection(wikitext) {
  const start = wikitext.search(/^===\s*\{\{Flag\|Austria\}\}\s*===\s*$/m);
  if (start < 0) return null;
  const rest = wikitext.slice(start + 3),
    end = rest.search(/^={2,3}[^=]/m);
  return end < 0 ? null : rest.slice(0, end);
}

export const fingerprint = (text) => createHash('sha256').update(text.replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 16);

export function osmErrors(osm, ids) {
  const problems = [];
  if (!/^[0-9a-f]{16}$/.test(osm.fingerprint ?? '') || !/^\d{4}-\d\d-\d\d$/.test(osm.reviewed ?? ''))
    problems.push('osm.json: reviewed oder fingerprint fehlt');
  for (const [id, v] of Object.entries(osm.entries)) {
    if (!ids.has(id)) problems.push(`osm.json: unbekannter Eintrag "${id}"`);
    if (!OSM_LABEL[v.state]) problems.push(`osm.json: ${id} hat keinen gültigen state`);
    if (v.state !== 'no' && !v.note) problems.push(`osm.json: ${id} braucht eine note`);
    if (['yes', 'partial'].includes(v.state) && !v.proof?.startsWith('https://'))
      problems.push(`osm.json: ${id} ist freigegeben, aber ohne Beleg`);
  }
  return problems;
}

// What the entry carries on its page and in the API.
export function osmOf(id, osm, status) {
  const v = osm.entries[id];
  return v && { ...v, source: OSM_WIKI, reviewed: osm.reviewed, ...(status?.changed ? { list_changed: status.changed } : {}) };
}

export function nextStatus(osm, before, now, date) {
  if (now === osm.fingerprint) return { checked: date };
  return { checked: date, changed: before?.changed ?? date };
}

export const loadOsm = () => ({ osm: readJson(FILE), status: readJson(STATUS, null) });

if (isMain(import.meta.url)) {
  const { osm, status } = loadOsm();
  try {
    const res = await fetchWithTimeout(RAW, {}, 30000);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const section = austriaSection(await res.text());
    if (!section) throw new Error('Abschnitt über Österreich nicht gefunden');
    const now = fingerprint(section),
      next = nextStatus(osm, status, now, today());
    writeJson(STATUS, next);
    console.log(
      next.changed
        ? `::warning::Die OSM-Liste für Österreich hat sich geändert (${now}). catalog/osm.json neu prüfen.`
        : 'OSM-Liste unverändert.',
    );
  } catch (e) {
    console.log(`::warning::OSM-Liste nicht lesbar (${e.message}), der vorige Stand bleibt.`);
  }
}
