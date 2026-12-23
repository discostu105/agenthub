// Search for agents: whole questions in German or English instead of exact keywords.
// The build turns the catalog into an index (buildIndex); the worker only looks words up (createSearch).
//  - A missing word lowers the rank, it does not remove the hit. Rare words count more than common ones.
//  - German and English words for the same thing find each other (words.mjs), long German words are taken apart.
//  - A place shifts the rank: nationwide sources stay in, entries for another state drop out.
//  - APIs and data services come before projects, unless the question asks for software.
import { fold } from '../site/search.js';
import { STOPWORDS, SAME, RELATED, PLACE_NAMES, SOFTWARE } from './words.mjs';

const wordsOf = (text) => fold(text).match(/[\p{L}\p{N}]+/gu) ?? [];

// Cuts common endings, the same way for the index and for the question.
export function stem(word) {
  if (/\d/.test(word) || word.length < 4) return word;
  if (word.endsWith('ies') && word.length > 5) return `${word.slice(0, -3)}y`;
  for (const end of ['en', 'er', 'es', 'em', 'e', 's', 'n']) if (word.endsWith(end) && !word.endsWith('ss') && word.length - end.length >= 4) return word.slice(0, -end.length);
  return /[^s]s$/.test(word) ? word.slice(0, -1) : word;
}
const stems = (text) => wordsOf(text).map(stem);
// Several words that mean one thing ("public transport", "u-bahn") become one key.
const phrase = (text) => stems(text).join(' ');

const FIELDS = [['name', 4], ['keywords', 3.5], ['tags', 3.5], ['provider', 1.5], ['region', 1], ['summary', 2], ['form', 2.5]];
const RESOURCE_WEIGHT = 1.6;

// What a search result shows of an entry.
export const brief = (e) => ({
  id: e.id, name: e.name, type: e.type, summary: e.summary, provider: e.provider.name, home: e.urls.home,
  docs: e.urls.docs ?? e.urls.spec, endpoint: e.api?.endpoint ?? e.urls.spec, auth: e.access.auth, license: e.access.license,
  status: e.status.state, score: e.score, tested_calls: e.calls?.filter((c) => c.works !== false).map((c) => c.name),
  reuse: e.reuse && { kind: e.reuse.kind, command: e.reuse.command, license: e.reuse.license, language: e.reuse.language },
});

export function buildIndex(items, resources, places) {
  const vocab = new Map(); // stem -> { d: Map(entry -> weight), r: [resource] }
  const at = (word) => { let v = vocab.get(word); if (!v) vocab.set(word, (v = { d: new Map(), r: [] })); return v; };
  const add = (word, doc, weight) => { const { d } = at(word); d.set(doc, Math.max(d.get(doc) ?? 0, weight)); };
  const number = new Map(items.map((e, i) => [e.id, i]));
  items.forEach((e, i) => {
    const text = { name: e.name, keywords: (e.keywords ?? []).join(' '), tags: e.tags.join(' '), provider: e.provider.name, region: e.region ?? '', summary: e.summary, form: e.reuse ? `${e.reuse.language ?? ''} ${e.reuse.registry ?? ''} library bibliothek` : '' };
    for (const [field, weight] of FIELDS) for (const word of stems(text[field])) add(word, i, weight);
  });
  resources.forEach(([entry, , name, title], r) => {
    const doc = number.get(entry);
    // Technical names repeat the title or are ids; they help only if there is no title.
    for (const word of new Set(stems(title || name))) { add(word, doc, RESOURCE_WEIGHT); at(word).r.push(r); }
  });
  return {
    docs: items.map((e) => ({ ...brief(e), ai: e.ai || undefined, land: e.land, place: e.place })),
    places: Object.fromEntries(Object.entries(places).map(([name, { land }]) => [name, { land }])),
    vocab: Object.fromEntries([...vocab].sort(([a], [b]) => (a < b ? -1 : 1)).map(([word, { d, r }]) => [word, [[...d].flat(), r]])),
  };
}

const STOP = new Set(STOPWORDS.flatMap(wordsOf));
const stopStems = new Set([...STOP].map(stem));
const software = new Set(SOFTWARE.map(phrase));
// key -> [[key, weight]]: everything a word also stands for.
const meanings = new Map();
const link = (from, to, weight) => {
  if (from === to) return;
  const list = meanings.get(from) ?? meanings.set(from, new Map()).get(from);
  list.set(to, Math.max(list.get(to) ?? 0, weight));
};
for (const group of SAME) { const keys = group.map(phrase); for (const a of keys) for (const b of keys) link(a, b, 0.85); }
for (const [word, wider] of Object.entries(RELATED)) {
  const from = phrase(word);
  const same = [from, ...[...(meanings.get(from) ?? [])].filter(([, w]) => w > 0.8).map(([k]) => k)];
  for (const a of same) for (const b of wider) link(a, phrase(b), 0.4);
}
const phrases = [...new Set([...meanings.keys(), ...software])].filter((k) => k.includes(' ')).map((k) => k.split(' ')).sort((a, b) => b.length - a.length);

const TYPE_WEIGHT = { api: 1.5, 'data-service': 1.4 };
const STATUS_WEIGHT = { down: 0.5, degraded: 0.6, moved: 0.6 };

export function createSearch({ docs, places, vocab }) {
  const words = Object.keys(vocab);
  const placeOf = new Map(Object.entries(places).map(([name, p]) => [phrase(name.replace(/ \(Stadt\)$/, '')), { name, land: p.land }]));
  for (const land of new Set(Object.values(places).map((p) => p.land))) placeOf.set(phrase(land), { name: null, land });
  for (const [name, real] of Object.entries(PLACE_NAMES)) placeOf.set(phrase(name), placeOf.get(phrase(real)));
  const placeWords = [...placeOf.keys()].map((k) => k.split(' ')).sort((a, b) => b.length - a.length);

  const known = (key) => Boolean(vocab[key]) || meanings.has(key);
  // "wettervorhersag" -> wetter + vorhersage. Both halves must be words the catalog or the dictionary knows.
  function split(word) {
    if (word.length < 8) return null;
    for (let cut = word.length - 4; cut >= 4; cut--) {
      const right = stem(word.slice(cut));
      const left = [word.slice(0, cut), word.slice(0, cut).replace(/s$/, ''), word.slice(0, cut).replace(/en$|n$/, '')].map(stem).find((l) => l.length >= 3 && known(l));
      if (left && right.length >= 4 && (known(right) || stopStems.has(right))) return [left, right];
    }
    // "firmenbuchauszug": nobody writes about an "auszug", but the front half alone still says what is meant.
    if (known(stem(word))) return null;
    for (let cut = word.length - 4; cut >= 6; cut--) {
      const left = [word.slice(0, cut), word.slice(0, cut).replace(/s$/, '')].map(stem).find((l) => l.length >= 5 && known(l));
      if (left) return [left];
    }
    return null;
  }

  // Splits a question into terms, places and the wish for software.
  function read(query) {
    let list = stems(query);
    const raw = wordsOf(query);
    const terms = [];
    let place = null;
    let wantsSoftware = false;
    for (let i = 0; i < list.length;) {
      const starts = (parts) => parts.every((p, k) => list[i + k] === p);
      const multi = phrases.find(starts);
      // "wiener linien" is a company, not something in Vienna: the longer reading wins.
      const where = placeWords.find((p) => starts(p) && p.length >= (multi?.length ?? 0));
      if (where) { place ??= placeOf.get(where.join(' ')); terms.push({ key: where.join(' '), parts: where, place: true }); i += where.length; continue; }
      if (multi) { const key = multi.join(' '); if (software.has(key)) wantsSoftware = true; terms.push({ key, parts: multi }); i += multi.length; continue; }
      if (software.has(list[i])) wantsSoftware = true;
      if (!STOP.has(raw[i]) && (raw[i].length > 1 || /\d/.test(raw[i]))) terms.push({ key: list[i], parts: [list[i]], raw: raw[i] });
      i++;
    }
    // Compounds: if the catalog does not know the whole word, each half becomes a term of its own.
    list = terms.flatMap((t) => {
      const halves = !t.place && t.raw ? split(t.raw)?.filter((h) => !stopStems.has(h)) : null;
      if (!halves?.length) return [t];
      // "firmendaten" is a word of its own in two entries, but "firma" finds the rest as well.
      return known(t.key) ? [{ ...t, halves }] : halves.map((key) => ({ key, parts: [key], half: true }));
    });
    const real = list.filter((t) => !t.place);
    return { terms: real, place, placeTerms: list.filter((t) => t.place), wantsSoftware };
  }

  // index words that fit a key, with a factor
  function lookup(parts) {
    const out = [];
    for (const part of parts) {
      if (vocab[part]) out.push([part, 1]);
      if (part.length < 4) continue;
      for (const word of words) {
        if (word === part || word.length <= part.length) continue;
        if (word.startsWith(part)) out.push([word, 0.6]);
        else if (part.length >= 5 && word.includes(part)) out.push([word, 0.4]);
      }
    }
    return out;
  }

  // weights of one term for all entries (field 0) or all resources (field 1)
  function weigh(term, field) {
    const found = new Map();
    const take = (parts, factor) => {
      const perPart = parts.map((part) => {
        const hits = new Map();
        for (const [word, fit] of lookup([part])) {
          const post = vocab[word][field];
          if (field) for (const r of post) hits.set(r, Math.max(hits.get(r) ?? 0, fit));
          else for (let i = 0; i < post.length; i += 2) hits.set(post[i], Math.max(hits.get(post[i]) ?? 0, post[i + 1] * fit));
        }
        return hits;
      });
      // All parts of an expression have to be there.
      for (const [n, w] of perPart[0]) {
        const all = perPart.map((h) => h.get(n) ?? 0);
        if (Math.min(...all) > 0) found.set(n, Math.max(found.get(n) ?? 0, factor * (all.reduce((a, b) => a + b, w - all[0]) / all.length)));
      }
    };
    take(term.parts, 1);
    for (const [key, factor] of meanings.get(term.key) ?? []) take(key.split(' '), factor);
    if (term.halves) {
      take(term.halves, 0.7);
      if (term.halves.length === 1) for (const [key, factor] of meanings.get(term.halves[0]) ?? []) take(key.split(' '), factor * 0.7);
    }
    return found;
  }

  const placeFactor = (doc, place) => {
    if (!place) return 1;
    if (doc.land === 'AT') return 1;
    if (doc.land !== place.land) return 0.12;
    if (!place.name) return doc.place ? 0.8 : 1.25;
    // Vienna is a city and a state.
    return doc.place === place.name || (!doc.place && place.land === place.name) ? 1.35 : doc.place ? 0.4 : 1.2;
  };

  // Adds up the terms. Returns Map(n -> { sum, share }) where share says how much of the question is covered.
  function rank(terms, field, total) {
    const result = new Map();
    let all = 0;
    // "wiener linien python" is first of all about Wiener Linien: words for the form of software only break ties.
    const topic = terms.some((t) => !software.has(t.key));
    for (const term of terms) {
      const found = weigh(term, field);
      const idf = Math.log(1 + total / (1 + found.size)) * (term.half ? 0.7 : 1) * (topic && software.has(term.key) ? 0.4 : 1);
      all += idf;
      for (const [n, w] of found) {
        const r = result.get(n) ?? { sum: 0, share: 0 };
        r.sum += idf * w;
        r.share += idf;
        result.set(n, r);
      }
    }
    for (const r of result.values()) { r.sum /= all; r.share /= all; }
    return result;
  }

  function entries({ query = '', type, ai_only, auth, limit = 10 } = {}) {
    const { terms, place, placeTerms, wantsSoftware } = read(query);
    const allowed = (doc) => (!type || (type === 'building-block' ? doc.reuse : doc.type === type)) && (!ai_only || doc.ai) && (!auth || doc.auth === auth);
    const quality = (doc) => (STATUS_WEIGHT[doc.status] ?? 1) * (1 + doc.score / 200);
    let ranked;
    if (terms.length) {
      const named = placeTerms.length ? rank(placeTerms, 0, docs.length) : new Map();
      ranked = [...rank(terms, 0, docs.length)].map(([n, { sum, share }]) => ({
        doc: docs[n], share,
        rank: sum * (0.4 + 0.6 * share) * placeFactor(docs[n], place) * (named.has(n) ? 1.1 : 1) * (wantsSoftware ? (docs[n].reuse ? 1.4 : 1) : TYPE_WEIGHT[docs[n].type] ?? (docs[n].reuse ? 1.15 : 1)) * quality(docs[n]),
      }));
    } else {
      // Nothing but places or filler words: the best entries for the place, or the best overall.
      ranked = docs.map((doc) => ({ doc, share: 1, rank: placeFactor(doc, place) * (place && doc.land === 'AT' ? 0.5 : 1) * (TYPE_WEIGHT[doc.type] ?? 1) * quality(doc) }));
      if (place) ranked = ranked.filter(({ doc }) => doc.land === place.land);
    }
    ranked = ranked.filter(({ doc }) => allowed(doc)).sort((a, b) => b.rank - a.rank);
    const best = ranked[0]?.rank ?? 0;
    return ranked.filter((r) => r.rank >= best * 0.2).slice(0, limit).map(({ doc, share }) => ({ doc, share }));
  }

  // Endpoints, layers and datasets. `owner` gives the entry a resource belongs to.
  function resources(query, owner, { entry_id, limit = 20 } = {}) {
    const { terms, place, placeTerms } = read(query);
    const used = terms.length ? terms : placeTerms;
    if (!used.length) return [];
    const byId = new Map(docs.map((d) => [d.id, d]));
    const named = place && terms.length ? rank(placeTerms, 1, 5000) : new Map();
    const ranked = [...rank(used, 1, 5000)]
      .filter(([r]) => !entry_id || owner(r) === entry_id)
      .map(([r, { sum, share }]) => ({ r, share, rank: sum * share * (terms.length ? Math.max(placeFactor(byId.get(owner(r)), place), named.has(r) ? 1.4 : 0) : 1) }))
      .sort((a, b) => b.rank - a.rank || a.r - b.r);
    const best = ranked[0]?.rank ?? 0;
    return ranked.filter((x) => x.rank >= best * 0.35).slice(0, limit).map((x) => x.r);
  }

  return { entries, resources, read };
}
