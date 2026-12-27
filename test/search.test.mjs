import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createEngine,
  distance,
  emptyState,
  fold,
  fromQuery,
  marks,
  matcher,
  parseQuery,
  toQuery,
  toggle,
  FACETS,
} from '../site/search.js';

const doc = (id, name, more = {}) => ({
  id,
  name,
  summary: '',
  provider: '',
  region: '',
  tags: [],
  formats: [],
  type: 'project',
  theme: 'weiteres',
  land: 'Wien',
  level: '',
  auth: '',
  sources: [],
  props: [],
  year: null,
  used: 0,
  score: 0,
  ...more,
});
const docs = [
  doc('geosphere', 'GeoSphere Data Hub', {
    summary: 'Messwerte der Stationen',
    tags: ['wetter'],
    type: 'api',
    theme: 'umwelt',
    land: 'Österreichweit',
    props: ['live', 'code'],
    year: 2023,
    score: 60,
  }),
  doc('tirol', 'Schneelage Tirol', {
    summary: 'Wetter und Lawinen',
    type: 'api',
    theme: 'umwelt',
    land: 'Tirol',
    props: ['live'],
    year: 2019,
    score: 20,
  }),
  doc('linien', 'Wiener Linien Echtzeit', {
    summary: 'Abfahrten in Wien',
    tags: ['öpnv'],
    type: 'api',
    theme: 'mobilitaet',
    year: 2015,
    score: 70,
  }),
  doc('oeffi', 'Öffi Monitor', { summary: 'Zeigt den nächsten Bus', theme: 'mobilitaet', land: 'Tirol', sources: ['linien'], year: 2015 }),
  doc('krise', 'Krisenkarte', { summary: 'Mit Kaffee', land: 'Steiermark', props: ['ki'], year: 2020 }),
  doc('ris', 'RIS Abfrage', { summary: 'Gesetze', theme: 'recht', year: 2020 }),
  doc('strom', 'Strompreis heute', { theme: 'energie' }),
];
const engine = (resources = []) => {
  const e = createEngine(docs);
  e.addResources(resources);
  return e;
};
const state = (more) => ({ ...emptyState(), ...more });
const ids = (more, e = engine()) => e.run(state(more)).hits.map((h) => h.doc.id);

test('fold drops case and accents', () => {
  assert.equal(fold('Öffi STRAẞE Café'), 'offi strasse cafe');
});

test('umlauts, ae/oe/ue and plain vowels find the same entries', () => {
  for (const q of ['öffi', 'oeffi', 'offi', 'ÖFFI']) assert.equal(ids({ q })[0], 'oeffi', q);
});

test('a name counts more than a summary, a literal match more than a synonym', () => {
  assert.equal(ids({ q: 'tirol' })[0], 'tirol');
  assert.deepEqual(ids({ q: 'öffi' }), ['oeffi', 'linien']);
});

test('short words only match at the edge of a word', () => {
  assert.deepEqual(ids({ q: 'ris' }), ['ris']);
});

test('the kind of an entry is searchable', () => {
  assert.deepEqual(ids({ q: 'wetter api' }).sort(), ['geosphere', 'tirol']);
});

test('all words have to match, -word excludes, quotes keep words together', () => {
  assert.deepEqual(ids({ q: 'wetter lawinen' }), ['tirol']);
  assert.deepEqual(ids({ q: 'wetter -tirol' }), ['geosphere']);
  assert.deepEqual(ids({ q: '"data hub"' }), ['geosphere']);
  assert.deepEqual(ids({ q: '"hub data"' }), []);
  assert.deepEqual(
    parseQuery('-"a b" c').map((t) => [t.word, t.neg, t.phrase]),
    [
      ['a b', true, true],
      ['c', false, false],
    ],
  );
});

test('a typo is corrected and reported in the original spelling', () => {
  const r = engine().run(state({ q: 'strompries' }));
  assert.deepEqual(
    r.hits.map((h) => h.doc.id),
    ['strom'],
  );
  assert.deepEqual(r.corrections, [{ from: 'strompries', to: 'strompreis' }]);
  assert.equal(distance('strompries', 'strompreis', 2), 1);
  assert.equal(createEngine(docs).run(state({ q: 'strompries' })).hits.length, 0, 'no guess before the contents are loaded');
});

test('contents of a source lead to its entry', () => {
  const e = engine([
    { entry: 'geosphere', label: 'Hagelkarte', text: 'hail Hagelkarte' },
    { entry: 'weg', label: 'x', text: 'Hagel' },
  ]);
  const [hit, ...rest] = e.run(state({ q: 'hagel' })).hits;
  assert.equal(rest.length, 0);
  assert.deepEqual([hit.doc.id, hit.inside, hit.insideQuery], ['geosphere', ['Hagelkarte'], 'hagel']);
});

test('values of one facet widen, facets narrow each other', () => {
  assert.deepEqual(ids({ type: ['api'], land: ['Tirol'] }), ['tirol']);
  assert.deepEqual(ids({ type: ['api'], land: ['Tirol', 'Wien'] }), ['tirol', 'linien']);
  assert.deepEqual(ids({ type: ['api'], land: ['-Tirol'] }), ['geosphere', 'linien']);
  assert.deepEqual(ids({ prop: ['live', 'code'] }), ['geosphere'], 'properties all have to hold');
  assert.deepEqual(ids({ years: [2015, 2019] }), ['tirol', 'linien', 'oeffi']);
});

test('every count is what choosing that value leads to', () => {
  const e = engine();
  for (const base of [state({}), state({ type: ['api'] }), state({ q: 'wetter' }), state({ years: [2015, 2020], land: ['Tirol'] })]) {
    const { counts } = e.run(base);
    for (const f of FACETS) {
      for (const [value, n] of Object.entries(counts[f.key])) {
        const alone = { ...base, [f.key]: f.all ? [...base[f.key], value] : [value] };
        assert.equal(n, e.count(alone), `${f.key} ${value}`);
      }
    }
  }
});

test('sorting', () => {
  assert.deepEqual(ids({ sort: 'neu' }).slice(0, 2), ['geosphere', 'krise']);
  assert.equal(ids({ sort: 'name' })[0], 'geosphere');
  assert.deepEqual(
    ids({}),
    docs.map((d) => d.id),
    'without a search the order of the page stays',
  );
});

test('an empty result offers what to drop', () => {
  const ways = engine().relax(state({ q: 'strompreis', land: ['Tirol'] }));
  assert.deepEqual(
    ways.map((w) => [w.key, w.value, w.count]),
    [
      ['q', 'strompreis', 2],
      ['land', 'Tirol', 1],
    ],
  );
});

test('typed words are offered as filters', () => {
  const options = [
    { key: 'type', value: 'api', names: ['apis', 'api'] },
    { key: 'theme', value: 'umwelt', names: ['wetter und umwelt', 'wetter'] },
    { key: 'land', value: 'Tirol', names: ['tirol'] },
  ];
  const [all] = engine().suggest(state({ q: 'Wetter API Tirol' }), options);
  assert.deepEqual([all.filters.map((f) => f.value), all.rest, all.count], [['umwelt', 'api', 'Tirol'], '', 1]);
  assert.deepEqual(
    engine()
      .suggest(state({ q: 'tir' }), options)
      .map((s) => s.filters[0].value),
    ['Tirol'],
  );
  assert.deepEqual(engine().suggest(state({ q: 'tirol', land: ['Tirol'] }), options), []);
});

test('toggle chooses, excludes and takes back', () => {
  let s = toggle(emptyState(), 'land', 'Wien');
  assert.deepEqual(s.land, ['Wien']);
  s = toggle(s, 'land', 'Wien', 'not');
  assert.deepEqual(s.land, ['-Wien']);
  assert.deepEqual(toggle(s, 'land', 'Wien').land, []);
});

test('the address mirrors the state, old links stay valid', () => {
  const known = {
    type: new Set(['api']),
    theme: new Set(),
    land: new Set(['Tirol', 'Wien']),
    source: new Set(),
    auth: new Set(),
    level: new Set(),
    format: new Set(),
    tag: new Set(['open-data']),
  };
  const s = state({
    q: 'öffi & bus',
    type: ['api'],
    land: ['Tirol', '-Wien'],
    prop: ['ki', '-frei'],
    tag: ['open-data'],
    years: [2015, 2020],
    sort: 'neu',
  });
  assert.deepEqual(fromQuery(toQuery(s), known), s);
  assert.deepEqual(fromQuery('?ki=1&frei=1&art=api', known), state({ prop: ['ki', 'frei'], type: ['api'] }));
  assert.deepEqual(fromQuery('?art=quatsch&sort=x&jahr=abc&region=Wien,Wien', known), state({ land: ['Wien'] }));
  assert.equal(toQuery(emptyState()), '');
});

test('marks point into the original text', () => {
  const show = (text, q, loose) => marks(text, parseQuery(q), loose).map(([a, b]) => text.slice(a, b));
  assert.deepEqual(show('Straße und Öffis', 'oeffi strasse'), ['Straße', 'Öffi']);
  assert.deepEqual(show('Klima und Wetter', 'wetter'), ['Wetter']);
  assert.deepEqual(show('Klima und Wetter', 'wetter', true), ['Klima', 'Wetter']);
  assert.deepEqual(show('Data Hub', '"data hub"'), ['Data Hub']);
});

test('matcher filters single texts', () => {
  const m = matcher('baeume -graz');
  assert.ok(m('Bäume in Wien'));
  assert.ok(!m('Bäume in Graz'));
  assert.ok(matcher('')('alles'));
});
