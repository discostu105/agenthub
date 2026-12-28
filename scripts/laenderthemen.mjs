// Who publishes what: topics that every state handles on its own, checked by hand in catalog/laenderthemen.yaml.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import { STATES } from '../mcp/orte.mjs';
import { fold } from '../site/search.js';
import { CATALOG, isPublicHttpsUrl } from './lib.mjs';

const FILE = join(CATALOG, 'laenderthemen.yaml');
export const STATUS = { data: 'veröffentlicht', partial: 'nur zum Teil', none: 'nichts gefunden' };
const DAY = /^\d{4}-\d\d-\d\d$/;
const AS_OF = /^\d{4}(?:-\d\d-\d\d)?$/;

export const loadTopics = () => YAML.parse(readFileSync(FILE, 'utf8'));

export function topicErrors(topics) {
  const seen = new Set();
  return topics.flatMap((t) => {
    const problems = [];
    const need = (ok, problem) => ok || problems.push(problem);
    need(/^[a-z-]+$/.test(t.id ?? '') && !seen.has(t.id), 'id fehlt oder kommt doppelt vor');
    seen.add(t.id);
    need(t.title && t.intro, 'title oder intro fehlt');
    need(DAY.test(String(t.checked)), 'checked ist kein Tag');
    need(
      Array.isArray(t.search) && t.search.length && t.search.every((s) => s === fold(s)),
      'search fehlt oder ist nicht klein und ohne Umlaute',
    );
    for (const n of t.nationwide ?? []) need(n.title && isPublicHttpsUrl(n.url), `bundesweit: „${n.title}“ ohne gültige Adresse`);
    for (const land of STATES) {
      const cell = t.states?.[land];
      if (!cell) {
        problems.push(`${land} fehlt`);
        continue;
      }
      need(cell.status in STATUS, `${land}: status ist unbekannt`);
      need((cell.status === 'none') === !cell.sources?.length, `${land}: status und sources passen nicht zusammen`);
      for (const s of cell.sources ?? []) {
        need(s.dataset && s.title && s.format, `${land}: dataset, title oder format fehlt`);
        need(isPublicHttpsUrl(s.url), `${land}: url ist keine öffentliche Adresse`);
        need(s.data_as_of === undefined || AS_OF.test(String(s.data_as_of)), `${land}: data_as_of ist weder Jahr noch Tag`);
      }
    }
    for (const land of Object.keys(t.states ?? {})) need(STATES.includes(land), `${land} ist kein Bundesland`);
    return problems.map((problem) => `laenderthemen.yaml, ${t.id}: ${problem}`);
  });
}

// Datasets that only lead to a web page are not in the search list, so nothing can be said about them.
export const datasetIds = (topics) =>
  topics.flatMap((t) =>
    Object.values(t.states).flatMap((c) => (c.sources ?? []).filter((s) => s.format !== 'Webseite').map((s) => s.dataset)),
  );
