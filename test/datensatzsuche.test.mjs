// The search over the single datasets of data.gv.at: which rows get in, what is found, and when it says that nothing fits.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CATALOG, ROOT, loadEntries, readJson } from '../scripts/lib.mjs';
import { assemble } from '../scripts/katalog.mjs';
import { aboutText, bestLinks, filesOf, formatName, kindOf, loadSearchList, searchRow, writeSearchList } from '../scripts/datensaetze.mjs';
import { buildDatasets, createDatasets } from '../mcp/datasets.mjs';
import { buildIndex, stem } from '../mcp/search.mjs';
import { collect, loadColumns, parseColumns, parseValues } from '../scripts/merkmale.mjs';
import { searchCatalog, searchResources } from '../mcp/worker.mjs';
import { loadTopics } from '../scripts/laenderthemen.mjs';

const PLACES = readJson(join(ROOT, 'geo', 'places.json'));
const engineOf = (list, resources = [], columns = {}) =>
  createDatasets(JSON.parse(JSON.stringify(buildDatasets(list, resources, PLACES, columns))), PLACES);
const row = (more) => ({
  id: 'x',
  titel: 'Bäume',
  art: 'daten',
  herausgeber: 'Stadt',
  land: null,
  gemeinde: null,
  geaendert: new Date('2026-03-04'),
  lizenz: null,
  schlagwoerter: [],
  daten_url: null,
  links: ['https://x.at/a.csv'],
  formate: ['CSV'],
  links_tot: false,
  ...more,
});

test('Datensatzsuche: ein gepackter Fahrplan ist kein Textdokument, nur weil das Portal TXT sagt', () => {
  assert.equal(formatName('TXT', 'http://x.at/gtfs/gtfs.zip'), 'ZIP');
  assert.equal(formatName('TXT', 'http://x.at/liesmich.txt'), 'TXT');
  assert.equal(formatName('CSV', 'http://x.at/daten.zip'), 'CSV', 'eine gepackte CSV-Datei bleibt CSV');
  const files = filesOf({
    distributions: [
      { access_url: ['http://x.at/gtfs.zip'], format: { label: 'TXT' } },
      { access_url: ['http://x.at/stops.txt'], format: { label: 'TXT' } },
    ],
  });
  assert.equal(kindOf('Fahrplandaten GTFS', files), 'daten');
});

test('Datensatzsuche: Daten und Kartendienste kommen hinein, Budgets, Kundmachungen und tote Links nicht', () => {
  assert.deepEqual(searchRow(row()), {
    id: 'x',
    title: 'Bäume',
    publisher: 'Stadt',
    land: undefined,
    place: undefined,
    updated: '2026-03-04',
    license: undefined,
    keywords: [],
    links: [['CSV', 'https://x.at/a.csv']],
    files: undefined,
    about: undefined,
  });
  assert.ok(searchRow(row({ art: 'dokument', links: ['https://x.at/karte?service=WMS'], formate: [null] })));
  for (const no of [
    { art: 'budget' },
    { art: 'dokument', formate: ['PDF'] },
    { links_tot: true },
    { titel: null },
    { titel: 'Preiskundmachung für 3 Sorten Zigarren' },
    { titel: 'ZT-1600 Arbeitsrichtlinie Maschinen' },
  ])
    assert.equal(searchRow(row(no)), null, JSON.stringify(no));
  assert.deepEqual(searchRow(row({ schlagwoerter: ['HVD', 'Baum', 'national'] })).keywords, ['Baum']);
});

test('Datensatzsuche: zuerst die Datei mit den Daten, dann je Format eine Adresse', () => {
  const files = [
    ['a.pdf', 'PDF'],
    ['b.csv', 'CSV'],
    ['c.csv', 'CSV'],
    ['d', 'WMS'],
    ['e.geojson', 'GEOJSON'],
    ['f.gpkg', 'GPKG'],
  ].map(([url, format]) => ({ url, format }));
  assert.deepEqual(
    bestLinks(files, 'c.csv').map((f) => f.url),
    ['c.csv', 'd', 'e.geojson'],
  );
});

test('Datensatzsuche: eine plötzlich halb leere Liste ersetzt die alte nicht', () => {
  const dir = mkdtempSync(join(tmpdir(), 'liste-'));
  try {
    const file = join(dir, 'liste.json');
    const rows = ['c', 'a', 'b', 'd'].map((id) => row({ id }));
    assert.equal(writeSearchList(rows, '2026-01-01', file), 4);
    assert.deepEqual(
      readJson(file).datasets.map((d) => d.id),
      ['a', 'b', 'c', 'd'],
    );
    assert.equal(readFileSync(file, 'utf8').split('\n').length, 7, 'eine Zeile je Datensatz');
    assert.equal(writeSearchList(rows.slice(0, 1), '2026-01-08', file), 4);
    assert.equal(readJson(file).date, '2026-01-01');
  } finally {
    rmSync(dir, { recursive: true });
  }
});

const small = {
  date: '2026-01-01',
  datasets: [
    { id: 'f24', title: 'Felder Österreich 2024', publisher: 'AMA', keywords: [], links: [['CSV', 'https://x.at/24.csv']] },
    { id: 'f26', title: 'Felder Österreich 2026-1', publisher: 'AMA', keywords: [], links: [['CSV', 'https://x.at/26.csv']], files: 4 },
    { id: 'f25', title: 'Felder Österreich 2025', publisher: 'AMA', keywords: [], links: [] },
    { id: 'a-graz', title: 'Apotheken Graz', keywords: ['Gesundheit'], links: [] },
    { id: 'a-linz', title: 'Apotheken', publisher: 'Linz', land: 'Oberösterreich', place: 'Linz', keywords: [], links: [] },
    { id: 'hq30', title: 'Überflutungsflächen HQ30', publisher: 'BMLUK', keywords: ['Hochwasser'], links: [] },
    { id: 'hq100', title: 'Überflutungsflächen HQ100', publisher: 'BMLUK', keywords: ['Hochwasser'], links: [] },
  ],
};

test('Datensatzsuche: Jahrgänge sind ein Datensatz, das Jahr in der Frage wählt aus', () => {
  const engine = engineOf(small);
  const find = (q) => engine.search(q).map((h) => [engine.row(h.n).name, h.editions]);
  assert.deepEqual(find('Felder'), [['f26', 2]]);
  assert.deepEqual(find('Felder 2024'), [['f24', 2]]);
  assert.deepEqual(
    find('Hochwasser')
      .map(([id]) => id)
      .sort(),
    ['hq100', 'hq30'],
    'HQ30 und HQ100 sind zweierlei',
  );
  const [hit] = engine.search('Felder');
  assert.deepEqual(engine.row(hit.n), {
    entry_id: 'data-gv-at',
    kind: 'dataset',
    name: 'f26',
    title: 'Felder Österreich 2026-1',
    publisher: 'AMA',
    files: [{ format: 'CSV', url: 'https://x.at/26.csv' }],
    all_files: 4,
    page: 'https://www.data.gv.at/datasets/f26',
  });
});

test('Datensatzsuche: der Ort zählt, auch wenn er nur im Titel steht', () => {
  const engine = engineOf(small);
  const first = (q) => engine.row(engine.search(q)[0].n).name;
  assert.equal(first('Apotheken Steiermark'), 'a-graz');
  assert.equal(first('Apotheken Oberösterreich'), 'a-linz');
  assert.equal(first('pharmacies Upper Austria'), 'a-linz');
});

const item = {
  id: 'ama',
  name: 'Agrarmarkt',
  type: 'api',
  summary: 'Felder und Hofstellen',
  provider: { name: 'AMA' },
  tags: ['landwirtschaft'],
  urls: { home: 'https://x.at' },
  access: { auth: 'none' },
  status: { state: 'live' },
  score: 1,
  land: 'AT',
};
const inside = [
  ['ama', 'dataset', 'f26', 'Felder Österreich 2026-1'],
  ['ama', 'layer', 'hof', 'Hofstellen'],
];

test('Datensatzsuche: ein Datensatz eines Eintrags kommt einmal, mit Verweis auf den Eintrag', () => {
  const engine = engineOf(small, inside);
  const index = buildIndex([item], inside, PLACES);
  const { results, match } = searchResources(index, inside, { query: 'Felder' }, engine);
  assert.equal(match, undefined);
  assert.deepEqual(
    results.map((r) => [r.entry_id, r.entry_name, r.name, r.other_editions]),
    [['ama', 'Agrarmarkt', 'f26', 2]],
  );
  assert.deepEqual(searchResources(index, inside, { query: 'Apotheken', entry_id: 'ama' }, engine).results, []);
  assert.deepEqual(
    searchResources(index, inside, { query: 'Hofstellen' }, null).results.map((r) => r.name),
    ['hof'],
    'geht auch ohne die Liste',
  );
});

test('Datensatzsuche: die Antwort sagt, wenn nichts passt', () => {
  const engine = engineOf(small, inside);
  const index = buildIndex([item], inside, PLACES);
  const weak = searchResources(index, inside, { query: 'Apotheken Öffnungszeiten Nachtdienst' }, engine);
  assert.equal(weak.match, 'weak');
  assert.match(weak.hint, /nothing found for "Öffnungszeiten", "Nachtdienst"/);
  assert.match(weak.hint, /datensaetze\.parquet/);
  assert.ok(weak.results.length <= 3 && weak.results[0].missing.length === 2);
  assert.match(searchResources(index, inside, { query: 'qqqxyz' }, engine).hint, /^Nothing fits/);
  const catalog = searchCatalog(index, inside, { query: 'Apotheken Graz' }, engine);
  assert.deepEqual([catalog.results, catalog.matching_datasets[0].title], [[], 'Apotheken Graz']);
  assert.match(catalog.hint, /matching_datasets fit/);
  assert.equal(searchCatalog(index, inside, { query: 'Apotheken Graz', type: 'project' }, engine).matching_datasets, undefined);
  assert.equal(searchCatalog(index, inside, { query: 'Felder' }, engine).match, undefined);
});

// The portal changes every week, so single questions may slip without stopping the daily update.
const questions = readJson(join(ROOT, 'test', 'fixtures', 'datensatz-fragen.json'));
const real = engineOf(loadSearchList(), [], loadColumns().datasets);
test('Datensatzsuche: neun von zehn Fragen finden ihren Datensatz unter den ersten fünf', (t) => {
  const all = [...questions.tuned, ...questions.holdout, ...questions.holdout2];
  const missed = all
    .filter(
      ([question, wanted]) =>
        !real
          .search(question, { limit: 5 })
          .map((h) => real.row(h.n))
          .some((r) => new RegExp(wanted).test(`${r.title} | ${r.publisher}`)),
    )
    .map(([q]) => q);
  for (const q of missed) t.diagnostic(`missed "${q}"`);
  assert.ok(missed.length <= all.length * 0.1, missed.join('; '));
});

test('Datensatzsuche: was es nicht gibt, wird nicht als Treffer ausgegeben', () => {
  for (const question of questions.nothing)
    assert.ok(
      real.search(question).every((h) => h.cover < 0.6),
      question,
    );
});

const work = {
  date: '2026-01-01',
  datasets: [
    { id: 'verdienst', title: 'Verdienste 2022', publisher: 'Statistik', keywords: [], links: [['CSV', 'https://x.at/v.csv']] },
    { id: 'forschung', title: 'Beschäftigte in der Forschung', keywords: [], links: [] },
    { id: 'gendern', title: 'Gendering-Wortkatalog', keywords: [], links: [] },
  ],
};
const workColumns = {
  verdienst: [
    ['Geschlecht', 'weiblich'],
    ['Arbeitszeit', 'Voll- und Teilzeitbeschäftigte', 'Teilzeitbeschäftigte'],
  ],
};

test('Datensatzsuche: Wortformen, Spalten und Ausprägungen führen zum Datensatz, die halbe Zusammensetzung nicht', () => {
  const engine = engineOf(work, [], workColumns);
  const names = (q) => engine.search(q).map((h) => engine.row(h.n).name);
  for (const q of ['Teilzeit', 'Teilzeitbeschäftigte', 'Teilzeitbeschäftigung', 'part-time']) assert.deepEqual(names(q), ['verdienst'], q);
  assert.equal(names('Beschäftigung')[0], 'forschung', 'der Titel zählt mehr als eine Ausprägung');
  assert.equal(names('Gender Teilzeit')[0], 'verdienst');
  const [hit] = engine.search('Teilzeitbeschäftigung');
  assert.deepEqual(engine.row(hit.n, 'Teilzeitbeschäftigung').matched_in, ['Arbeitszeit: Teilzeitbeschäftigte']);
  assert.equal(engine.row(hit.n).columns, undefined);
  assert.deepEqual(names('Forschungsbeschäftigte'), ['forschung']);
});

test('Datensatzsuche: ohne passenden Eintrag antwortet der Katalog mit Datensätzen samt Dateien', () => {
  const found = searchCatalog(
    buildIndex([item], [], PLACES),
    [],
    { query: 'Teilzeitbeschäftigung in Österreich' },
    engineOf(work, [], workColumns),
  );
  assert.deepEqual(found.results, []);
  assert.deepEqual(
    found.matching_datasets.map((d) => [d.name, d.entry_id, d.files]),
    [['verdienst', 'data-gv-at', [{ format: 'CSV', url: 'https://x.at/v.csv' }]]],
  );
});

test('Wortstämme: Ableitungen werden eins, verschiedene Wörter nicht', () => {
  const same = (a, b) => stem(a) === stem(b);
  assert.ok(same('beschaftigung', 'beschaftigte') && same('forderungen', 'fordern') && same('genehmigung', 'genehmigte'));
  for (const [a, b] of [
    ['zeitung', 'zeit'],
    ['tageszeitung', 'tageszeit'],
    ['stromung', 'strom'],
    ['steuerung', 'steuer'],
    ['schulung', 'schule'],
    ['stellung', 'stelle'],
  ])
    assert.ok(!same(a, b), a);
});

test('Merkmale: Spalten und Codelisten lesen, bei zu vielen Fehlern bleibt der alte Stand', async () => {
  assert.deepEqual(parseColumns('F-A_1:Mittel;C-VZTZ-0:Voll-, Teilzeit;C-X-0:Alter; in Jahren'), [
    ['F-A_1', 'Mittel'],
    ['C-VZTZ-0', 'Voll-, Teilzeit'],
    ['C-X-0', 'Alter; in Jahren'],
  ]);
  assert.deepEqual(parseColumns(undefined), []);
  assert.deepEqual(parseValues('\uFEFFcode;name;en_name\nA;Teilzeit;Part\nB;Vollzeit;Full\n'), ['Teilzeit', 'Vollzeit']);
  assert.deepEqual(parseValues(`code;name\n${Array.from({ length: 61 }, (_, i) => `${i};n${i}`).join('\n')}`), []);
  assert.throws(() => parseValues('<html>'));
  const rows = [{ id: 'x', links: [['CSV', 'https://data.statistik.gv.at/data/OGD_x_1.csv']] }];
  const load = async (path) =>
    path.startsWith('ogd/')
      ? {
          resources: [{ name: 'OGD_x_1_C-A-0' }],
          extras: { update_frequency: 'monatlich', attribute_description: 'C-A-0:Arbeitszeit;F-B:Zahl' },
        }
      : 'code;name\nA;Teilzeit';
  assert.deepEqual(await collect(rows, {}, load), { datasets: { x: [['Arbeitszeit', 'Teilzeit'], ['Zahl']] }, rhythm: { x: 'monatlich' } });
  const broken = async () => Promise.reject(new Error('weg'));
  assert.equal(await collect(rows, { datasets: { x: [['alt']] } }, broken), null);
});

test('Datensatzsuche: Teilzeit in allen Wortformen findet die Verdienststrukturerhebung, nicht den Wortkatalog', () => {
  const titles = (q, limit) => real.search(q, { limit }).map((h) => real.row(h.n).title);
  for (const q of questions.teilzeit)
    assert.ok(
      titles(q, 3).some((t) => /^Verdienststrukturerhebung 2022/.test(t)),
      q,
    );
  for (const q of [...questions.teilzeit, 'Gender Index Teilzeitquote'])
    assert.ok(!titles(q, 20).some((t) => /Gendering|F&E|FuE|Außenhandel|Direktinvestition/.test(t)), q);
});

test('Datensatzsuche: Eurostat und Themenseiten ergänzen die österreichischen Datensätze und verdrängen sie nicht', () => {
  const items = assemble(
    loadEntries().map((l) => l.entry),
    {},
    {},
  );
  const inside = items.flatMap((e) =>
    (readJson(join(CATALOG, 'details', `${e.id}.json`), {}).resources ?? []).map((r) => [e.id, r.kind, r.name ?? '', r.title ?? '']),
  );
  const places = readJson(join(ROOT, 'geo', 'places.json'));
  const index = buildIndex(items, inside, places);
  const engine = createDatasets(buildDatasets(loadSearchList(), inside, places, readJson(join(CATALOG, 'merkmale.json')).datasets), places);
  for (const query of ['Teilzeit', 'Teilzeitbeschäftigte', 'Teilzeitbeschäftigung']) {
    const { results } = searchResources(index, inside, { query, limit: 10 }, engine);
    assert.ok(
      // The atlas map with part-time work per municipality may stand in front of it.
      results.slice(0, 4).some((r) => /^Verdienststrukturerhebung 2022/.test(r.title)),
      query,
    );
    // The page on the topic calls it "Teilzeitarbeit, Teilzeitquote", the tables of Eurostat "Teilzeitbeschäftigung".
    const page = query === 'Teilzeit' ? /^https:\/\/www\.statistik\.at\/statistiken\// : /databrowser\/view\/\w+\//;
    assert.ok(
      results.some((r) => page.test(r.page ?? '')),
      query,
    );
  }
  const found = (query) => searchCatalog(index, inside, { query }, engine).results.map((r) => r.id);
  assert.ok(found('Inflation').indexOf('statistik-austria-ogd') < found('Inflation').indexOf('ezb-datenportal'));
  assert.equal(found('Wohnkredit Zinsen')[0], 'ezb-datenportal');
  assert.equal(found('Umsetzung EU-Richtlinie Österreich')[0], 'eur-lex-cellar');
  assert.equal(found('Satellitenbilder')[0], 'copernicus-data-space');
  for (const query of questions.nothing.filter((q) => !questions.nothing_atlas.includes(q))) {
    const { match, results } = searchResources(index, inside, { query }, engine);
    assert.ok(match === 'weak' || !results.length, query);
  }
  for (const query of questions.nothing_atlas)
    assert.ok(
      searchResources(index, inside, { query }, engine).results.some((r) => r.kind === 'map'),
      query,
    );

  const topics = loadTopics();
  const STATUS = { nothing: 'nothing found on data.gv.at', partly: 'only partly published', published: 'published' };
  for (const { q, top, nationwide, by_state, others, next } of questions.failed_before) {
    const answer = searchResources(index, inside, { query: q }, engine, topics);
    if (top)
      assert.ok(
        answer.results.slice(0, 5).some((r) => new RegExp(top).test(r.title)),
        `${q}: ${answer.results.map((r) => r.title)}`,
      );
    if (nationwide) assert.ok(['nationwide', 'weak'].includes(answer.match) && /^Nothing published by or for/.test(answer.hint), q);
    if (by_state) assert.equal(answer.by_state.status, STATUS[by_state], q);
    if (others) assert.ok(answer.other_states[others] > 0, q);
    if (next) assert.equal(answer.next[0].tool, next, q);
    assert.ok(!answer.results.some((r) => r.about !== undefined), 'descriptions are searched, not shown');
  }
  // Every dataset of the topics is the one its title says.
  const listed = new Map(loadSearchList().datasets.map((d) => [d.id, d]));
  for (const t of topics)
    for (const [land, { sources = [] }] of Object.entries(t.states))
      for (const s of sources) {
        const d = listed.get(s.dataset);
        if (d) assert.deepEqual([d.land, d.title.startsWith(s.title)], [land, true], `${land}: ${s.title} / ${d.title}`);
      }
});

test('Datensatzsuche: ein anderes Land ist keine Antwort, wird aber gezählt', () => {
  const at = (id, titel, land, more = {}) => searchRow(row({ id, titel, land, ...more }));
  const list = {
    date: '2026-12-28',
    datasets: [
      at('a', 'Kindergärten', 'Tirol'),
      at('b', 'Kindergärten', 'Wien', { herausgeber: 'Wien' }),
      at('c', 'Kindergärten und Horte', 'Wien'),
    ],
  };
  const places = { Innsbruck: { land: 'Tirol' } };
  const engine = createDatasets(buildDatasets(list, [], places), places);
  const { hits, elsewhere } = engine.ask('Kindergärten Tirol');
  assert.deepEqual(
    hits.map((h) => engine.row(h.n).name),
    ['a'],
  );
  assert.deepEqual([...elsewhere], [['Wien', 2]]);
  assert.equal(engine.ask('Kindergärten').hits.length, 3);
});

test('Datensatzsuche: die Beschreibung hilft beim Finden, ist aber allein keine Antwort', () => {
  const list = {
    date: '2026-12-28',
    datasets: [searchRow(row({ id: 'a', titel: 'Einrichtungen', beschreibung: 'Standorte der Krabbelstuben im ganzen Land.' }))],
  };
  const engine = createDatasets(buildDatasets(list, [], {}), {});
  const [hit] = engine.ask('Krabbelstuben').hits;
  assert.ok(hit && hit.cover < 0.6);
  assert.equal(engine.row(hit.n).about, undefined);
  assert.ok(aboutText('x'.repeat(100) + ' ' + 'y'.repeat(300), '').length <= 280);
});

test('Datensatzsuche: ohne Datei nur, was ein Datenportal eines Landes meldet, mit Hinweis', () => {
  const none = { art: 'ohne_link', links: [], formate: [], daten_url: null, land: 'Niederösterreich' };
  assert.equal(searchRow(row(none)), null);
  assert.equal(searchRow(row({ ...none, katalog: 'harvest-noe', titel: 'Studie zur Pflege' })), null);
  const listed = searchRow(row({ ...none, katalog: 'harvest-noe', titel: 'Landeskindergärten' }));
  const engine = createDatasets(buildDatasets({ date: '2026-12-28', datasets: [listed] }, [], {}), {});
  assert.ok(engine.row(0).note);
});
