// What is easily misread in single datasets of data.gv.at, checked by hand: catalog/datenhinweise.yaml.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import { CATALOG, isPublicHttpsUrl } from './lib.mjs';

const FILE = join(CATALOG, 'datenhinweise.yaml');
export const readHints = () => YAML.parse(readFileSync(FILE, 'utf8'));

export function hintErrors(hints) {
  return hints.flatMap(({ ids, hint, source, checked }, i) =>
    [
      !(Array.isArray(ids) && ids.length && ids.every((id) => typeof id === 'string')) && 'ids fehlen',
      !(typeof hint === 'string' && hint && hint.length <= 300) && 'hint fehlt oder ist länger als 300 Zeichen',
      !isPublicHttpsUrl(source) && 'source ist keine öffentliche Adresse',
      !/^\d{4}-\d\d-\d\d$/.test(String(checked)) && 'checked ist kein Tag',
    ]
      .filter(Boolean)
      .map((problem) => `datenhinweise.yaml, Hinweis ${i + 1}: ${problem}`),
  );
}

// { id: [hint, ...] }
export function loadPitfalls(hints = readHints()) {
  /** @type {Record<string, string[]>} */
  const byId = {};
  for (const { ids, hint } of hints) for (const id of ids) (byId[id] ??= []).push(hint);
  return byId;
}
