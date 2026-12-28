// The datasets of data.gv.at that lead to data, searchable one by one. The list comes from catalog/datensatzsuche.json, which
// the weekly run writes. The build makes two files of it: the index with all words, and one line per dataset with the rest.
// Both are read as text and only the needed lines are parsed: a worker has a few milliseconds per request.
import { fold } from '../site/search.js';
import { outdated } from './alter.mjs';
import { STATES } from './orte.mjs';
import { answers, createReader, missing, placeFactor, rank, stems, waysToSay, wordList } from './search.mjs';

// Where a word stands: in the title, in the keywords, or in the name of the publisher.
const WEIGHTS = [1, 0.7, 0.35];
// The same for words inside the dataset: the name of a column, or one of its values. [weight, fit]
const INNER = [
  [0.55, 0.95],
  [0.45, 0.85],
];
// And for words of the description: it explains and compares, so a word there says least about the topic. [weight, fit]
// The fit is low enough that a description alone never passes for an answer (GOOD in worker.mjs).
const ABOUT = [[0.3, 0.45]];
const MAX_MATCHED = 3;
const quickFold = (text) =>
  text
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
// The words of the second list that the first one lacks. Both are sorted, so one pass is enough.
function onlyIn(second, first) {
  let k = 0;
  return second.filter((word) => {
    while (k < first.length && first[k] < word) k++;
    return first[k] !== word;
  });
}
// Per word the rows it stands in, each as distance to the one before, times the number of fields plus the field.
const packed = (words, vocab, fields) =>
  words
    .map((word) => {
      let before = 0;
      return [...vocab.get(word)]
        .sort(([a], [b]) => a - b)
        .map(([n, field]) => {
          const step = n - before;
          before = n;
          return (step * fields + field).toString(36);
        })
        .join(',');
    })
    .join(' ');
export const datasetPage = (id) => `https://www.data.gv.at/datasets/${id}`;

// "INVEKOS Schläge Österreich 2026-1" and "… 2025" are one dataset in several editions, and so are the tiles of one height model.
const editionKey = (row) =>
  `${fold(row.title)
    .replace(/crs\d+res\w+/g, ' ')
    .replace(/\b\d{1,2}\.\s?\d{1,2}\.\s?(?:19|20)\d\d\b/g, ' ')
    .replace(/\b(?:19|20)\d\d(?:\s?[-/]\s?\d{1,4})?\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()}|${row.publisher ?? ''}`;
const newestYear = (row) => Math.max(0, ...(row.title.match(/(?<!\d)(?:19|20)\d\d(?!\d)/g) ?? []).map(Number));

// Some publishers leave out where they are, but the title says it: "Apotheken Graz".
function placeInTitle(row, places) {
  if (row.land || row.place) return row;
  const words = ` ${fold(row.title).replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  const land = STATES.find((name) => words.includes(` ${fold(name)} `));
  const town = Object.keys(places).find((name) => !STATES.includes(name) && words.includes(` ${fold(name)} `));
  return town ? { ...row, land: places[town].land, place: town } : land ? { ...row, land } : row;
}

/** @type {(urls: string[]) => string | undefined} */
const noVerdict = () => undefined;

// `resources` are the contents of all entries. Some entries list their datasets themselves: those rows point back to the entry,
// and `covered` names the resources that need not be found a second time.
// `rhythm` says how often a dataset is due to change, `pitfalls` what is easily misread in it (datenhinweise.yaml).
// `unreliable` says for the links of a dataset whether their server often fails (dienste.mjs).
// `columns` has the names and values of the columns for some datasets: { id: [[label, value, ...], ...] } (merkmale.mjs).
export function buildDatasets(
  { date = null, datasets: listed },
  resources = [],
  places = {},
  columns = {},
  { rhythm = {}, pitfalls = {}, unreliable = noVerdict } = {},
) {
  const datasets = listed.map((row) => placeInTitle(row, places));
  const ids = new Set(datasets.map((row) => row.id));
  const covered = resources.flatMap(([, kind, name], r) => (kind === 'dataset' && ids.has(name) ? [r] : []));
  const ownerOf = new Map(covered.map((r) => [resources[r][2], resources[r][0]]));
  const owners = [...new Set(ownerOf.values())].sort();
  const groups = Map.groupBy(datasets, editionKey);
  // The newest edition first, and the datasets changed last: whatever comes first wins when several fit equally well.
  const younger = (a, b) => (b.updated ?? '').localeCompare(a.updated ?? '') || (a.id < b.id ? -1 : 1);
  const rows = [...groups.values()]
    .map((g) => g.sort((a, b) => newestYear(b) - newestYear(a) || (b.title > a.title ? 1 : b.title < a.title ? -1 : 0) || younger(a, b)))
    .sort(([a], [b]) => younger(a, b))
    .flat();
  // Vienna is a city and a state. The state is enough, as in the entries of the catalog.
  const towns = rows.map((row) => (row.land === 'Wien' ? undefined : row.place));
  const names = [...new Set(towns.filter(Boolean))].sort();
  const vocab = new Map(); // stem -> Map(row -> place in WEIGHTS)
  rows.forEach((row, n) =>
    [row.title, (row.keywords ?? []).join(' '), row.publisher ?? ''].forEach((text, field) => {
      for (const word of stems(text)) {
        const at = vocab.get(word) ?? vocab.set(word, new Map()).get(word);
        if (!at.has(n)) at.set(n, field);
      }
    }),
  );
  // Words that stand only inside a dataset, in lists of their own: the lists above keep their public format.
  const inner = new Map(); // stem -> Map(row -> place in INNER)
  rows.forEach((row, n) => {
    const own = columns[row.id] ?? [];
    [own.map(([label]) => label), own.flatMap(([, ...values]) => values)].forEach((texts, field) => {
      for (const word of stems(texts.join(' '))) {
        if (vocab.get(word)?.has(n)) continue;
        const at = inner.get(word) ?? inner.set(word, new Map()).get(word);
        if (!at.has(n)) at.set(n, field);
      }
    });
  });
  // Words that stand only in the description, for the same reason in a third list.
  const about = new Map(); // stem -> Map(row -> 0)
  rows.forEach((row, n) => {
    for (const word of stems(row.about ?? '')) {
      if (word.length < 4 || vocab.get(word)?.has(n) || inner.get(word)?.has(n)) continue;
      (about.get(word) ?? about.set(word, new Map()).get(word)).set(n, 0);
    }
  });
  const words = [...vocab.keys()].sort();
  const aboutWords = [...about.keys()].sort();
  const innerWords = [...inner.keys()].sort();
  let last;
  let group = -1;
  const index = {
    date,
    rows: rows.length,
    // Which edition belongs to which dataset, and where it is from: one number per row.
    group: rows.map((row) => {
      const key = editionKey(row);
      if (key !== last) group++;
      last = key;
      return group;
    }),
    land: rows.map((row) => STATES.indexOf(row.land) + 1).join(''),
    place: towns.map((town) => names.indexOf(town) + 1),
    names,
    owner: rows.map((row) => owners.indexOf(ownerOf.get(row.id)) + 1),
    owners,
    covered,
    words: words.join(' '),
    // Per word the rows it stands in, each as distance to the one before, times three plus the field.
    posts: packed(words, vocab, WEIGHTS.length),
    // The same for words in columns and values, times two plus the field.
    inner_words: innerWords.join(' '),
    inner_posts: packed(innerWords, inner, INNER.length),
    // And for words in the description, only the distance.
    about_words: aboutWords.join(' '),
    about_posts: packed(aboutWords, about, ABOUT.length),
  };
  const lines = rows.map(({ keywords, land, place, about: _about, ...row }) =>
    JSON.stringify({
      ...row,
      place: place ?? land,
      rhythm: rhythm[row.id],
      pitfalls: pitfalls[row.id],
      unreliable: unreliable((row.links ?? []).map(([, url]) => url)),
      columns: columns[row.id],
    }),
  );
  return { index, lines: lines.join('\n') };
}

// One word list with the rows of each word. The lists are sorted, so a word is found by halving.
function lookup(wordText, postText, fields) {
  const words = wordText ? wordText.split(' ') : [];
  let posts; // Not every question needs every list, and cutting them up is most of the work of a fresh start.
  const numberOf = (word) => {
    let [low, high] = [0, words.length - 1];
    while (low < high) {
      const mid = (low + high) >> 1;
      if (words[mid] < word) low = mid + 1;
      else high = mid;
    }
    return words[low] === word ? low : -1;
  };
  return {
    words,
    has: (word) => numberOf(word) >= 0,
    each(word, hit) {
      const at = numberOf(word);
      if (at < 0) return;
      posts ??= postText.split(' ');
      let n = 0;
      for (const step of posts[at].split(',')) {
        const v = parseInt(step, 36);
        n += Math.floor(v / fields);
        hit(n, v % fields);
      }
    },
  };
}

const NO_FILE = 'data.gv.at lists this dataset without any address of a file. Look at the data portal of the publisher or ask there.';

// These files can be queried by a tool of this server, see live/statistik.mjs.
const STATISTIK = /^https:\/\/data\.statistik\.gv\.at\/data\/OGD_/;

export function createDatasets({ index, lines }, places) {
  const outer = lookup(index.words, index.posts, WEIGHTS.length);
  const inner = lookup(index.inner_words ?? '', index.inner_posts ?? '', INNER.length);
  const about = lookup(index.about_words ?? '', index.about_posts ?? '', ABOUT.length);
  const lists = [outer, inner, about];
  const more = [onlyIn(inner.words, outer.words), onlyIn(onlyIn(about.words, outer.words), inner.words)];
  const list = wordList([...outer.words, ...more.flat()], (word) => lists.some((l) => l.has(word)));
  const source = {
    find: list.find,
    each(word, hit) {
      outer.each(word, (n, field) => hit(n, WEIGHTS[field]));
      inner.each(word, (n, field) => hit(n, ...INNER[field]));
      about.each(word, (n, field) => hit(n, ...ABOUT[field]));
    },
  };
  const read = createReader(places, list);
  const where = (n) => ({ land: STATES[index.land[n] - 1] ?? 'AT', place: index.names[index.place[n] - 1] });

  const covered = new Set(index.covered);
  // Where each line starts. Cutting the file into thousands of texts costs more than all the rest of an answer.
  let starts;
  function line(n) {
    if (!starts) {
      starts = [0];
      for (let at = lines.indexOf('\n'); at >= 0; at = lines.indexOf('\n', at + 1)) starts.push(at + 1);
    }
    return lines.slice(starts[n], n + 1 < starts.length ? starts[n + 1] - 1 : undefined);
  }
  // The data file of a dataset by its id at data.gv.at.
  function fileOf(id) {
    const at = lines.indexOf(`{"id":${JSON.stringify(id)}`);
    if (at < 0) return undefined;
    const end = lines.indexOf('\n', at);
    return JSON.parse(lines.slice(at, end < 0 ? undefined : end)).links[0]?.[1];
  }

  let waysOf; // the words of the last question, the same for all its rows
  // What an answer shows of one row. `files` are the links worth calling, the one with the data first.
  // `query` adds where in the columns its words stand.
  /** @param {number} n @param {string} [query] */
  function row(n, query) {
    const { id, links, files, columns, rhythm, pitfalls, ...rest } = JSON.parse(line(n));
    const old = outdated({ updated: rest.updated, rhythm });
    return {
      entry_id: index.owners[index.owner[n] - 1] ?? 'data-gv-at',
      kind: 'dataset',
      name: id,
      ...rest,
      ...(old ? { outdated: old } : {}),
      ...(pitfalls ? { pitfalls } : {}),
      files: links.map(([format, url]) => ({ format: format || undefined, url })),
      all_files: files,
      ...(links.length ? {} : { note: NO_FILE }),
      ...(links.some(([, url]) => STATISTIK.test(url)) ? { live_tools: ['statistics_query'] } : {}),
      page: datasetPage(id),
      ...(query && columns ? { matched_in: matchedIn(columns, query) } : {}),
    };
  }

  // "Voll-, Teilzeitbeschäftigung: Teilzeitbeschäftigte": for each word the best place in the columns, with the value if it
  // stands there. The longest reading of the word wins, then the shortest text around it.
  function matchedIn(columns, query) {
    waysOf = waysOf?.query === query ? waysOf : { query, terms: read(query).terms.map((t) => waysToSay(t).map((way) => way.split(' '))) };
    const places = columns.flatMap(([label, ...values]) => [[label, label], ...values.map((v) => [v, `${label}: ${v}`])]);
    // Folding hundreds of texts one by one takes longer than the search itself, so all are folded at once, and only
    // those with the letters of a word in them are taken apart.
    const folded = quickFold(places.map(([text]) => text).join('\n')).split('\n');
    const out = new Set();
    for (const ways of waysOf.terms) {
      let best = null;
      for (const parts of ways) {
        const size = parts.join(' ').length;
        for (const [k, [text, shown]] of places.entries()) {
          if (!parts.every((p) => folded[k].includes(p))) continue;
          const own = stems(text);
          if (!parts.every((p) => own.some((o) => (p.length >= 5 ? o.includes(p) : o.startsWith(p))))) continue;
          // The word itself before a longer one around it: "Einkommen" before "Einkommensteuer".
          const value = size + (parts.every((p) => own.includes(p)) ? 0.5 : 0);
          if (!best || value > best.value || (value === best.value && text.length < best.length))
            best = { value, shown, length: text.length };
        }
      }
      if (best) out.add(best.shown);
    }
    return out.size ? [...out].slice(0, MAX_MATCHED) : undefined;
  }

  // hits: [{ n, rank, cover, missing, editions, land }], one per dataset. A year in the question picks the edition.
  // A dataset of Vienna is no answer to a question about Burgenland, so it is not among them. `elsewhere` counts what other
  // states have instead: Map(land -> datasets that cover the question).
  /** @param {string} query @param {{ entry_id?: string, limit?: number }} [options] */
  function ask(query, { entry_id, limit = 20 } = {}) {
    const { terms, place, placeTerms } = read(query);
    const used = terms.length ? terms : placeTerms;
    const elsewhere = new Map();
    if (!used.length) return { hits: [], elsewhere };
    const others = new Set();
    const nationwide = !place && /\b(?:osterreich|austria|bundesweit|nationwide)/.test(fold(query));
    const best = new Map();
    for (const [n, hit] of rank(used, source, 5000)) {
      if (entry_id && entry_id !== 'data-gv-at' && index.owners[index.owner[n] - 1] !== entry_id) continue;
      const from = where(n);
      if (place && from.land !== 'AT' && from.land !== place.land) {
        if (terms.length && answers(hit) && !others.has(index.group[n])) {
          others.add(index.group[n]);
          elsewhere.set(from.land, (elsewhere.get(from.land) ?? 0) + 1);
        }
        continue;
      }
      const value =
        hit.sum *
        hit.share *
        (terms.length ? placeFactor(from, place) : 1) *
        (place ? 1 : from.land === 'AT' ? (nationwide ? 1.4 : 1.1) : nationwide ? 0.8 : 1);
      const known = best.get(index.group[n]);
      if (!known || value > known.rank * 1.001) best.set(index.group[n], { n, rank: value, hit });
    }
    const ranked = [...best.values()].sort((a, b) => b.rank - a.rank || a.n - b.n);
    const top = ranked[0]?.rank ?? 0;
    const hits = ranked
      .filter((r) => r.rank >= top * 0.35)
      .slice(0, limit)
      .map(({ n, rank: value, hit }) => ({
        n,
        rank: value,
        share: hit.share,
        cover: hit.cover,
        telling: hit.telling,
        missing: missing(used, hit),
        editions: index.group.lastIndexOf(index.group[n]) - index.group.indexOf(index.group[n]),
        ...where(n),
      }));
    return { hits, elsewhere };
  }
  const search = (query, options) => ask(query, options).hits;

  return { ask, search, row, fileOf, covers: (r) => covered.has(r) };
}
