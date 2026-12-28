// The guides the search points to, written by hand in catalog/wegweiser.yaml.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import { fold } from '../site/search.js';
import { CATALOG } from './lib.mjs';

export const loadGuides = () => YAML.parse(readFileSync(join(CATALOG, 'wegweiser.yaml'), 'utf8'));

export const guideErrors = (guides) =>
  guides.flatMap((g) => {
    const problems = [];
    if (!g.title || !g.gives) problems.push('title oder gives fehlt');
    if (!/^https:\/\/agenthub\.at\/[a-z/-]+\/$/.test(g.url ?? '')) problems.push('url ist keine Seite von agenthub.at');
    if (!g.search?.length || !g.search.every((group) => group.length && group.every((s) => s === fold(s))))
      problems.push('search fehlt oder ist nicht klein und ohne Umlaute');
    return problems.map((p) => `wegweiser.yaml, ${g.title}: ${p}`);
  });
