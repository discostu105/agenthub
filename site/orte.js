// The names of all municipalities, for the place search (ort.js) and the catalog search (app.js).
import { fold } from './search.js';

// "St. Pölten", "Sankt Poelten" and "st pölten" are the same name.
export const norm = (text) =>
  fold(text)
    .replace(/ae/g, 'a')
    .replace(/oe/g, 'o')
    .replace(/ue/g, 'u')
    .replace(/\bsankt\b/g, 'st')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

export const toNames = (rows) => rows.map(([name, slug, area, people]) => ({ name, slug, area, people, key: norm(name) }));

let names = null;
export const loadPlaces = (root) =>
  (names ??= fetch(`${root}api/v1/ortsnamen.json`)
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    })
    .then(toNames)
    .catch((error) => {
      console.warn('Ortsnamen nicht geladen', error);
      names = null;
      return [];
    }));

// While typing a place name: the best matches first.
export function findPlaces(list, text, max = 8) {
  const asked = norm(text);
  if (!asked) return [];
  const rank = (o) =>
    o.key === asked
      ? 4
      : o.key.startsWith(asked)
        ? 3
        : ` ${o.key}`.includes(` ${asked}`)
          ? 2
          : asked.length > 2 && o.key.includes(asked)
            ? 1
            : 0;
  return list
    .map((o) => ({ o, r: rank(o) }))
    .filter((x) => x.r)
    .sort((a, b) => b.r - a.r || b.o.people - a.o.people)
    .slice(0, max)
    .map((x) => x.o);
}

// In a search for anything: places named in full ("Budget Engerwitzdorf"), otherwise names that begin like the whole
// query. The longest name wins, so "Hart bei Graz" does not also offer Graz.
export function placesIn(list, text, max = 3) {
  const asked = norm(text);
  if (asked.length < 3) return [];
  const full = list.filter((o) => o.key.length > 2 && ` ${asked} `.includes(` ${o.key} `));
  const named = full.filter((o) => !full.some((p) => p.key !== o.key && ` ${p.key} `.includes(` ${o.key} `)));
  const hits = named.length
    ? named
    : asked.length > 3
      ? list.filter((o) => o.key.startsWith(asked) || o.key.startsWith(`wien ${asked}`))
      : [];
  return hits.sort((a, b) => b.people - a.people).slice(0, max);
}
