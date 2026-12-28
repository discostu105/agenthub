// Guides of this site that answer a question better than a list of sources: catalog/wegweiser.yaml, served as
// api/v1/wegweiser.json. A guide fits if the question has a word from each of its groups.
import { fold } from '../site/search.js';

export function guidesFor(query, guides = []) {
  const words = fold(query).match(/[\p{L}\p{N}]+/gu) ?? [];
  const found = guides.filter((g) => g.search.every((group) => group.some((s) => words.some((w) => w.startsWith(s)))));
  return found.length ? found.map(({ search: _search, ...guide }) => guide) : undefined;
}
