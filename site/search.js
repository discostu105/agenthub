// Search and filter engine of the catalog. Pure functions without DOM, tested in test/search.test.mjs.
// A state looks like this: { q, sort, years: [from, to] | null, type: [], theme: [], ... }.
// A selected value starting with "-" is excluded.

// Within a facet, values widen the result (Tirol or Wien); facets narrow each other (Tirol and API).
// `all`: every chosen value must hold, because these are independent properties.
export const FACETS = [
  { key: 'type', param: 'art' },
  { key: 'theme', param: 'thema' },
  { key: 'land', param: 'region' },
  { key: 'prop', param: null, all: true },
  { key: 'source', param: 'quelle' },
  { key: 'auth', param: 'zugang' },
  { key: 'level', param: 'ebene' },
  { key: 'format', param: 'format' },
  { key: 'tag', param: 'tag' },
];
export const PROPS = ['ki', 'code', 'live', 'frei'];
const SORTS = ['nutzung', 'neu', 'name'];

export const emptyState = () => ({ q: '', sort: '', years: null, ...Object.fromEntries(FACETS.map((f) => [f.key, []])) });
export const bare = (value) => value.replace(/^-/, '');

// ---- Text ----

// Lower case without accents: "Öffi" and "offi" are the same word. `map` leads back to the original position.
export function foldMap(text) {
  let out = '';
  const map = [];
  let i = 0;
  for (const ch of String(text)) {
    const f =
      ch === 'ß' || ch === 'ẞ'
        ? 'ss'
        : ch
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '');
    for (let k = 0; k < f.length; k++) map.push(i);
    out += f;
    i += ch.length;
  }
  map.push(i);
  return { text: out, map };
}
export const fold = (text) => foldMap(text).text;
const wordsOf = (folded) => folded.match(/[\p{L}\p{N}]+/gu) ?? [];

// Words people use for the same thing. Matches found this way rank below literal ones.
const SYNONYMS = [
  ['öffi', 'öffis', 'öpnv', 'nahverkehr', 'fahrplan', 'bus', 'bim', 'straßenbahn', 'ubahn', 'haltestelle', 'abfahrt', 'mobilität'],
  ['zug', 'bahn', 'öbb', 'eisenbahn'],
  ['wetter', 'vorhersage', 'meteorologie', 'klima'],
  ['ki', 'ai', 'llm', 'agenten'],
  ['firma', 'firmen', 'unternehmen', 'firmenbuch', 'betrieb'],
  ['karte', 'landkarte', 'map', 'maps', 'gis', 'geodaten'],
  ['gesetz', 'gesetze', 'recht', 'judikatur', 'ris'],
  ['benzin', 'diesel', 'sprit', 'tanken', 'tankstelle', 'treibstoff', 'spritpreis'],
  ['strom', 'energie', 'strompreis'],
  ['schule', 'schulen', 'bildung'],
  ['budget', 'finanzen', 'haushalt', 'gemeindefinanzen'],
  ['rad', 'fahrrad', 'radweg', 'bike', 'citybike'],
  ['auto', 'verkehr', 'parken', 'stau'],
  ['baum', 'bäume', 'baumkataster'],
  ['feuerwehr', 'einsatz', 'einsätze', 'blaulicht'],
  ['grundstück', 'grundstücke', 'kataster', 'parzelle'],
  ['bad', 'baden', 'schwimmen', 'badestelle'],
  ['spital', 'krankenhaus', 'arzt', 'gesundheit', 'apotheke'],
  ['handy', 'app', 'apps', 'android', 'ios'],
].map((group) => group.map(fold));

// All spellings a query word stands for, each with the weight of a match.
function spellings(word) {
  const out = [{ t: word, w: 1 }];
  const plain = word.replace(/([aou])e/g, '$1');
  if (plain !== word) out.push({ t: plain, w: 0.95 });
  for (const base of new Set([word, plain])) {
    if (base.length < 6) continue;
    const stem = base.replace(/(en|er|es|e|n|s)$/, '');
    if (stem !== base) out.push({ t: stem, w: 0.7 });
  }
  const known = new Set(out.map((s) => s.t));
  for (const group of SYNONYMS) {
    if (!group.some((g) => g === word || g === plain)) continue;
    for (const t of group)
      if (!known.has(t)) {
        known.add(t);
        out.push({ t, w: 0.35, synonym: true });
      }
  }
  return out;
}

// How well one word of a text fits. Short words only count at an edge, so "ris" does not find "Krise".
function fit(word, s) {
  if (word === s.t) return s.w;
  if (s.synonym) return s.t.length >= 5 && word.startsWith(s.t) ? s.w * 0.8 : 0;
  if (word.startsWith(s.t)) return s.w * 0.8;
  if (s.t.length >= 4 ? word.includes(s.t) : s.t.length === 3 && word.endsWith(s.t)) return s.w * 0.5;
  return 0;
}
const best = (word, list) => list.reduce((max, s) => Math.max(max, fit(word, s)), 0);

// "-word" excludes, "quoted words" belong together, and so does everything with a dot or hyphen in it.
export function parseQuery(q) {
  const terms = [];
  for (const m of String(q)
    .slice(0, 200)
    .matchAll(/(-?)(?:"([^"]+)"?|([^\s,;"]+))/g)) {
    const text = fold(m[2] ?? m[3]).trim();
    const parts = wordsOf(text);
    if (!parts.length) continue;
    const phrase = parts.length > 1;
    const word = phrase ? text : parts[0];
    terms.push({ word, raw: m[2] ?? m[3], neg: m[1] === '-', phrase, forms: phrase ? null : spellings(word) });
    if (terms.length === 12) break;
  }
  return terms;
}

// Edit distance with swapped neighbours as one mistake; gives up once it exceeds `max`.
export function distance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before = [];
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    if (Math.min(...row) > max) return max + 1;
    before = prev;
    prev = row;
  }
  return prev[b.length];
}

// Tests single texts against a query, for the list of contents on an entry page.
export function matcher(q) {
  const terms = parseQuery(q).map((t) => ({ ...t, forms: t.forms?.filter((s) => !s.synonym) }));
  return (text) => {
    const folded = fold(text);
    const words = wordsOf(folded);
    return terms.every((t) => (t.phrase ? folded.includes(t.word) : words.some((w) => best(w, t.forms) > 0)) !== t.neg);
  };
}

// Which parts of a text to mark, as [start, end] pairs. `loose` also marks words found through a synonym.
export function marks(text, terms, loose = false) {
  const { text: folded, map } = foldMap(text);
  const out = [];
  const end = (i) => map[i] ?? text.length;
  for (const m of folded.matchAll(/[\p{L}\p{N}]+/gu)) {
    let hit = null;
    for (const term of terms) {
      if (term.neg || term.phrase) continue;
      for (const s of term.forms) {
        if (s.synonym && !loose) continue;
        const f = fit(m[0], s);
        if (f && (!hit || f > hit.f)) hit = { f, at: m.index + m[0].indexOf(s.t), len: s.t.length };
      }
    }
    if (hit) out.push([map[hit.at], end(hit.at + hit.len)]);
  }
  for (const term of terms) {
    if (term.neg || !term.phrase) continue;
    for (let i = folded.indexOf(term.word); i !== -1; i = folded.indexOf(term.word, i + term.word.length))
      out.push([map[i], end(i + term.word.length)]);
  }
  out.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  return out.filter((r, i) => !out.slice(0, i).some((o) => o[1] > r[0]));
}

// ---- Index ----

const WEIGHTS = { name: 10, tags: 6, provider: 4, region: 4, formats: 3, kind: 3, summary: 2 };
// Searchable even where the text of an entry does not say it.
const KIND = {
  api: 'API Schnittstelle',
  'data-service': 'Datendienst Daten',
  baustein: 'Baustein Bibliothek Paket Projekt',
  project: 'Anwendung App Projekt',
  product: 'Produkt',
};

// docs: { id, name, summary, provider, region, tags, formats, type, theme, land, level, auth, sources, props, year, used, score }
export function createEngine(docs) {
  const vocab = new Map(); // word -> { shown, docs: Map(doc -> weight), res: Set(resource) }
  const wordEntry = (word, shown) => {
    let v = vocab.get(word);
    if (!v) vocab.set(word, (v = { shown, docs: new Map(), res: new Set() }));
    return v;
  };
  // Keeps the original spelling of every word, so a correction reads "öffi" and not "offi".
  const eachWord = (text, use) => {
    const { text: folded, map } = foldMap(text);
    for (const m of folded.matchAll(/[\p{L}\p{N}]+/gu))
      use(
        m[0],
        String(text)
          .slice(map[m.index], map[m.index + m[0].length] ?? undefined)
          .toLowerCase(),
      );
  };
  const values = docs.map((d) => ({
    type: [d.type],
    theme: [d.theme],
    land: [d.land],
    prop: d.props,
    source: d.sources,
    auth: [d.auth],
    level: [d.level],
    format: d.formats,
    tag: d.tags,
  }));
  const fullText = docs.map((d) => fold([d.name, d.provider, d.region, d.tags.join(' '), d.formats.join(' '), d.summary].join('\n')));
  const foldedNames = docs.map((d) => fold(d.name));
  docs.forEach((d, i) => {
    const kind = [KIND[d.type], d.props.includes('ki') ? 'KI AI' : ''].join(' ');
    for (const [field, weight] of Object.entries(WEIGHTS)) {
      eachWord(field === 'kind' ? kind : [d[field] ?? ''].flat().join(' '), (word, shown) => {
        const v = wordEntry(word, shown);
        v.docs.set(i, Math.max(v.docs.get(i) ?? 0, weight));
      });
    }
  });

  let resources = [];
  let byDoc = null; // doc -> resource numbers
  let complete = false;

  // Endpoints, layers and datasets of the sources: { entry, label, text }. Loaded later than the entries.
  function addResources(list) {
    const at = new Map(docs.map((d, i) => [d.id, i]));
    resources = list.filter((r) => at.has(r.entry));
    byDoc = new Map();
    resources.forEach((r, n) => {
      r.folded = fold(r.text);
      const i = at.get(r.entry);
      if (!byDoc.has(i)) byDoc.set(i, []);
      byDoc.get(i).push(n);
      eachWord(r.text, (word, shown) => wordEntry(word, shown).res.add(n));
    });
    cache.clear();
    complete = true;
  }
  // Without the contents the entries alone decide what counts as a typo.
  function settle() {
    complete = true;
    cache.clear();
  }

  // Entries and resources one term matches.
  function lookup(term) {
    const inDocs = new Map();
    const inRes = new Set();
    if (term.phrase) {
      fullText.forEach((text, i) => {
        if (text.includes(term.word)) inDocs.set(i, foldedNames[i].includes(term.word) ? 9 : 4);
      });
      resources.forEach((r, n) => {
        if (r.folded.includes(term.word)) inRes.add(n);
      });
      return { inDocs, inRes };
    }
    const literal = term.forms.filter((s) => !s.synonym);
    for (const [word, v] of vocab) {
      const f = best(word, literal);
      // A synonym only counts in a name or tag. In running text it says too little about the entry.
      const s = f ? 0 : best(word, term.forms);
      if (!f && !s) continue;
      for (const [i, weight] of v.docs) if (f || weight >= WEIGHTS.tags) inDocs.set(i, Math.max(inDocs.get(i) ?? 0, (f || s) * weight));
      if (f) for (const n of v.res) inRes.add(n);
    }
    return { inDocs, inRes };
  }

  function correct(word) {
    if (word.length < 4) return null;
    const max = word.length >= 8 ? 2 : 1;
    let found = null;
    for (const [other, v] of vocab) {
      if (other.length < 4) continue;
      const d = distance(word, other, max);
      if (d > max) continue;
      const often = v.docs.size * 3 + v.res.size;
      if (!found || d < found.d || (d === found.d && often > found.often)) found = { d, often, word: other, shown: v.shown };
    }
    return found;
  }

  const cache = new Map();
  // Result of the search text alone; the facets are applied afterwards.
  function searchText(q) {
    if (cache.has(q)) return cache.get(q);
    const terms = parseQuery(q);
    const corrections = [];
    const looked = terms.map(lookup);
    terms.forEach((term, k) => {
      if (term.neg || term.phrase || !complete || looked[k].inDocs.size || looked[k].inRes.size) return;
      const other = correct(term.word);
      if (!other) return;
      corrections.push({ from: term.raw, to: other.shown });
      terms[k] = { ...term, word: other.word, forms: spellings(other.word) };
      looked[k] = lookup(terms[k]);
    });
    const plus = terms.map((t, k) => k).filter((k) => !terms[k].neg);
    const minus = terms.map((t, k) => k).filter((k) => terms[k].neg);
    const whole = fold(q).trim();
    const found = docs.map((d, i) => {
      if (minus.some((k) => looked[k].inDocs.has(i))) return null;
      if (!plus.length) return { rank: 0, inside: [] };
      const missing = plus.filter((k) => !looked[k].inDocs.has(i));
      const need = missing.length ? missing : plus;
      const inside = (byDoc?.get(i) ?? []).filter((n) => need.every((k) => looked[k].inRes.has(n)));
      if (missing.length && !inside.length) return null;
      let rank = d.score / 40 + missing.length * 1.5;
      for (const k of plus) rank += looked[k].inDocs.get(i) ?? 0;
      if (foldedNames[i] === whole) rank += 12;
      else if (whole.length > 2 && foldedNames[i].includes(whole)) rank += 4;
      return {
        rank,
        inside,
        need: inside.length ? need.map((k) => (terms[k].phrase ? `"${terms[k].word}"` : terms[k].word)).join(' ') : '',
      };
    });
    const result = { terms, corrections, found };
    if (cache.size > 40) cache.clear();
    cache.set(q, result);
    return result;
  }

  function allows(i, facet, chosen) {
    if (!chosen.length) return true;
    const own = values[i][facet.key];
    const yes = chosen.filter((v) => v[0] !== '-');
    if (chosen.some((v) => v[0] === '-' && own.includes(v.slice(1)))) return false;
    return !yes.length || (facet.all ? yes.every((v) => own.includes(v)) : yes.some((v) => own.includes(v)));
  }
  const inYears = (d, years) => !years || (d.year !== null && d.year >= years[0] && d.year <= years[1]);

  // The matching entries in order, plus how many entries each filter value would lead to.
  function run(state) {
    const text = searchText(state.q);
    const counts = Object.fromEntries(FACETS.map((f) => [f.key, {}]));
    const years = {};
    const hits = [];
    docs.forEach((d, i) => {
      if (!text.found[i]) return;
      const failed = FACETS.filter((f) => !allows(i, f, state[f.key])).map((f) => f.key);
      if (!inYears(d, state.years)) failed.push('years');
      if (failed.length > 1) return;
      // An entry that only fails one facet still counts there: that is what choosing a further value would add.
      for (const f of FACETS) {
        if (failed.length && (failed[0] !== f.key || f.all)) continue;
        for (const v of values[i][f.key]) counts[f.key][v] = (counts[f.key][v] ?? 0) + 1;
      }
      if ((!failed.length || failed[0] === 'years') && d.year !== null) years[d.year] = (years[d.year] ?? 0) + 1;
      if (!failed.length)
        hits.push({
          doc: d,
          rank: text.found[i].rank,
          inside: text.found[i].inside.map((n) => resources[n].label),
          insideQuery: text.found[i].need,
        });
    });
    const searching = text.terms.some((t) => !t.neg);
    const order =
      {
        name: (a, b) => a.doc.name.localeCompare(b.doc.name, 'de'),
        neu: (a, b) => (b.doc.year ?? 0) - (a.doc.year ?? 0) || b.doc.score - a.doc.score,
        nutzung: (a, b) => b.doc.used - a.doc.used || b.doc.score - a.doc.score,
      }[state.sort] ??
      (searching
        ? (a, b) => b.rank - a.rank || Number(a.doc.type === 'project') - Number(b.doc.type === 'project') || b.doc.score - a.doc.score
        : null);
    if (order) hits.sort(order);
    return { hits, counts, years, terms: text.terms, corrections: text.corrections };
  }
  const count = (state) => run(state).hits.length;

  // What to drop when nothing is left: every single filter or word whose removal brings results back.
  function relax(state) {
    const out = activeFilters(state).map((a) => ({ ...a, state: without(state, a) }));
    const words = state.q.match(/-?"[^"]*"?|[^\s,;"]+/g) ?? [];
    words.forEach((w, k) => out.push({ key: 'q', value: w, state: { ...state, q: words.filter((_, j) => j !== k).join(' ') } }));
    return out
      .map((o) => ({ ...o, count: count(o.state) }))
      .filter((o) => o.count)
      .sort((a, b) => b.count - a.count)
      .slice(0, 4);
  }

  // Filters the typed words stand for, e.g. "wetter api tirol". options: { key, value, names: [folded text] }.
  function suggest(state, options, limit = 5) {
    const words = state.q.split(/[\s,;]+/).filter(Boolean);
    const folded = words.map(fold);
    if (!words.length || words.length > 8) return [];
    const chosen = (o) => state[o.key].some((v) => bare(v) === o.value);
    const readings = []; // { from, to, option, exact }
    for (let from = 0; from < words.length; from++) {
      for (let to = Math.min(words.length, from + 4); to > from; to--) {
        const piece = folded.slice(from, to).join(' ');
        const open = to === words.length; // the last word may still be unfinished
        for (const option of options) {
          if (chosen(option)) continue;
          if (option.names.includes(piece)) readings.push({ from, to, option, exact: 1 });
          else if (
            open &&
            piece.length >= 2 &&
            option.names.some((n) => n.startsWith(piece) || (piece.length >= 3 && n.includes(` ${piece}`)))
          )
            readings.push({ from, to, option, exact: 0 });
        }
      }
    }
    const apply = (list) => {
      const next = { ...state };
      const used = new Set();
      for (const r of list) {
        next[r.option.key] = [...next[r.option.key], r.option.value];
        for (let k = r.from; k < r.to; k++) used.add(k);
      }
      next.q = words.filter((_, k) => !used.has(k)).join(' ');
      return { filters: list.map((r) => r.option), rest: next.q, state: next, count: count(next) };
    };
    const order = new Map(FACETS.map((f, i) => [f.key, i]));
    readings.sort((a, b) => b.to - b.from - (a.to - a.from) || b.exact - a.exact || order.get(a.option.key) - order.get(b.option.key));
    // The whole query read as filters, one per facet.
    const plan = [];
    for (const r of readings) {
      if (r.to - r.from === 1 && !r.exact && words[r.from].length < 3) continue;
      if (plan.some((p) => p.option.key === r.option.key || (p.from < r.to && r.from < p.to))) continue;
      plan.push(r);
    }
    const out = [];
    if (plan.length > 1) out.push(apply(plan.sort((a, b) => a.from - b.from)));
    const seen = new Set();
    for (const r of readings) {
      const id = `${r.option.key} ${r.option.value}`;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(apply([r]));
      if (seen.size === 12) break;
    }
    return out.filter((s) => s.count).slice(0, limit);
  }

  return { docs, run, count, relax, suggest, addResources, settle };
}

// ---- State ----

export function activeFilters(state) {
  const out = FACETS.flatMap((f) => state[f.key].map((value) => ({ key: f.key, value })));
  if (state.years) out.push({ key: 'years', value: state.years.join('-') });
  return out;
}

export function without(state, { key, value }) {
  return key === 'years' ? { ...state, years: null } : { ...state, [key]: state[key].filter((v) => v !== value) };
}

// Chooses a value, or takes the choice back. mode: 'in' or 'not'.
export function toggle(state, key, value, mode = 'in') {
  const wanted = mode === 'not' ? `-${value}` : value;
  const had = state[key].find((v) => bare(v) === value);
  const rest = state[key].filter((v) => bare(v) !== value);
  // Clicking an excluded value clears the exclusion first.
  return { ...state, [key]: had === wanted || (had && mode === 'in') ? rest : [...rest, wanted] };
}

// The address mirrors the state, so every filtered list can be linked. Old links (ki=1, frei=1) stay valid.
export function toQuery(state) {
  const p = [];
  const add = (k, v) => p.push(`${k}=${encodeURIComponent(v).replace(/%2C/g, ',').replace(/%20/g, '+')}`);
  if (state.q.trim()) add('q', state.q.trim());
  for (const f of FACETS) {
    if (!f.param) for (const v of state[f.key]) add(bare(v), v[0] === '-' ? '0' : '1');
    else if (state[f.key].length) add(f.param, state[f.key].join(','));
  }
  if (state.years) add('jahr', state.years[0] === state.years[1] ? state.years[0] : state.years.join('-'));
  if (state.sort) add('sort', state.sort);
  return p.join('&');
}

// known: { type: Set of values, ... }. Anything unknown in the address is ignored.
export function fromQuery(text, known) {
  const params = new URLSearchParams(text);
  const state = emptyState();
  state.q = params.get('q') ?? '';
  if (SORTS.includes(params.get('sort'))) state.sort = params.get('sort');
  for (const f of FACETS) {
    if (!f.param) {
      for (const v of PROPS) if (/^[01]$/.test(params.get(v) ?? '')) state[f.key].push(params.get(v) === '1' ? v : `-${v}`);
    } else {
      const list = (params.get(f.param) ?? '').split(',').filter((v) => known[f.key].has(bare(v)));
      state[f.key] = list.filter((v, i) => list.findIndex((o) => bare(o) === bare(v)) === i);
    }
  }
  const y = /^(\d{4})(?:-(\d{4}))?$/.exec(params.get('jahr') ?? '');
  if (y) state.years = [Number(y[1]), Number(y[2] ?? y[1])].sort((a, b) => a - b);
  return state;
}
