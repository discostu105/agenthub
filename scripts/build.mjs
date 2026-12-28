// Builds the static site, the JSON API and llms.txt into dist/.
// This file only says what is written where. The pages are in seiten/, the logic behind the catalog in katalog.mjs.
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { buildDatasets } from '../mcp/datasets.mjs';
import { PLACE_CREDIT, placesCsv } from '../mcp/orte.mjs';
import { buildIndex } from '../mcp/search.mjs';
import { FILE as BLOCKS_FILE } from './bausteine.mjs';
import { readChanges } from './changes.mjs';
import { DIST, MCP_URL, SITE_URL, config } from './config.mjs';
import { loadSearchList, loadSnapshots } from './datensaetze.mjs';
import { loadPlaceData, placeFinder } from './gemeinden.mjs';
import { PLACES, lightsData } from './karte.mjs';
import { assemble, projectsUsing, watchedFor } from './katalog.mjs';
import { loadFigures } from './kennzahlen.mjs';
import { loadColumns } from './merkmale.mjs';
import { loadPitfalls } from './datenhinweise.mjs';
import { reliability } from './dienste.mjs';
import { loadTopics } from './laenderthemen.mjs';
import { CATALOG, ROOT, catalogErrors, filesBelow, isMain, loadEntries, readJson } from './lib.mjs';
import { loadOsm, osmOf } from './osm.mjs';
import { loadKindStatus, loadKinds, readRows, toGeoJson } from './osm-orte.mjs';
import { loadGuides } from './wegweiser.mjs';
import { guideMarkdown, loadRecipes, publishedCalls } from './recipes.mjs';
import { atomFeed, changesPage } from './seiten/aenderungen.mjs';
import { assetText, hash } from './seiten/assets.mjs';
import { atlasData, atlasPage } from './seiten/atlas.mjs';
import { badgeSvg } from './seiten/badge.mjs';
import { blocksPage } from './seiten/bausteine.mjs';
import { exampleIndex, examplePages } from './seiten/beispiele.mjs';
import { introPage } from './seiten/einstieg.mjs';
import { entryPage } from './seiten/eintrag.mjs';
import { developersPage } from './seiten/entwickler.mjs';
import { addCanonical, usePreviews } from './seiten/layout.mjs';
import { lifespanPage, survival } from './seiten/lebensdauer.mjs';
import { llmsTxt } from './seiten/llms.mjs';
import { notFoundPage } from './seiten/nicht-gefunden.mjs';
import { placeData, placeIndex, placeOf, placePage, placeSlugs } from './seiten/orte.mjs';
import { builtPage } from './seiten/gebaut.mjs';
import { KIT, mapKitPage } from './seiten/karte-bauen.mjs';
import { topicIndex, topicPage } from './seiten/laender.mjs';
import { legalPages, sitemap } from './seiten/rechtliches.mjs';
import { indexPage } from './seiten/startseite.mjs';
import { deadLinksPage } from './seiten/tote-links.mjs';
import { examplePage } from './seiten/trinkbrunnen.mjs';
import { aboutPage } from './seiten/ueber.mjs';
import { previewSvgs, renderPreviews } from './seiten/vorschau.mjs';

const catalogJson = (name, fallback) => readJson(join(CATALOG, name), fallback);

// Everything below dist/ is written through these. Paths are relative to dist/, folders are created on the way.
function put(path, content) {
  mkdirSync(dirname(join(DIST, path)), { recursive: true });
  writeFileSync(join(DIST, path), content);
}
const putPage = (dir, html) => put(join(dir, 'index.html'), html);
// Compact for machines; `pretty` for the smaller files people also open in the browser.
const putApi = (name, data) => put(`api/v1/${name}`, JSON.stringify(data));
const putApiPretty = (name, data) => put(`api/v1/${name}`, `${JSON.stringify(data, null, 2)}\n`);

// All entries with everything known about them. `items` leaves out what is archived.
function loadCatalog() {
  const loaded = loadEntries();
  const problems = catalogErrors(loaded);
  if (problems.length) throw new Error(`Der Katalog ist ungültig:\n${problems.join('\n')}`);

  const samples = catalogJson('samples.json', {});
  const { osm, status: osmStatus } = loadOsm();
  const recipes = loadRecipes();
  const recipeStatus = catalogJson('recipe-status.json', {});
  const all = assemble(
    loaded.map((l) => l.entry),
    catalogJson('status.json', {}),
    catalogJson('metrics.json', {}),
    readJson(BLOCKS_FILE, {}),
  );
  const items = all.filter((e) => !e.status.archived);
  const byId = new Map(all.map((e) => [e.id, e]));
  const isShown = (id) => !byId.get(id).status.archived;
  for (const e of items) {
    e.builds_on = (e.builds_on ?? []).filter(isShown);
    e.used_by = e.used_by.filter(isShown);
  }

  for (const e of all) {
    const details = catalogJson(join('details', `${e.id}.json`), null);
    e.resources = details?.resources ?? [];
    e.resource_count = e.resources.length;
    if (details) e.resources_fetched = details.fetched;
    delete e.describe; // instructions for the pipeline, of no use to readers
    e.osm = osmOf(e.id, osm, osmStatus);
    if (e.api?.test && samples[e.id]?.url === e.api.test) e.sample = samples[e.id];
    if (recipes[e.id]) {
      e.calls = publishedCalls(recipes[e.id], recipeStatus[e.id]);
      e.pitfalls = recipes[e.id].pitfalls ?? [];
    }
  }
  return { all, items, byId };
}

// The municipalities with their page address, and what is known about each.
function loadPlaces(items) {
  const raw = catalogJson('orte.json');
  const slugs = placeSlugs(raw.places);
  const info = catalogJson('gemeinde-daten.json');
  const orte = {
    ...raw,
    site: SITE_URL,
    places: raw.places.map((p) => ({ ...p, slug: slugs.get(p.code), datasets: info.places[p.code]?.total })),
  };
  const context = { orte, data: info, definitions: loadPlaceData(), slugs, items, ready: loadFigures(orte) };
  return { orte, slugs, definitions: context.definitions, dataOf: (place) => placeData(place, context) };
}

function writeAssets() {
  for (const name of readdirSync(join(ROOT, 'site'))) put(`assets/${name}`, assetText(name));
  put('assets/nacht.svg', assetText('nacht.svg'));
  const font = join(ROOT, 'node_modules', '@fontsource-variable', 'ibm-plex-sans');
  cpSync(join(font, 'files', 'ibm-plex-sans-latin-wght-normal.woff2'), join(DIST, 'assets', 'plex.woff2'));
  cpSync(join(font, 'LICENSE'), join(DIST, 'assets', 'plex-LICENSE.txt'));
}

// Has to run before the first page: every page names its preview image together with its version.
function writePreviews(examples, count) {
  const previews = renderPreviews(previewSvgs({ examples, count, map: assetText('nacht.svg') }));
  for (const [id, p] of Object.entries(previews)) {
    put(`vorschau/${id}.png`, p.png);
  }
  usePreviews(Object.fromEntries(Object.entries(previews).map(([id, { png, alt }]) => [id, { alt, version: hash(png) }])));
}

function writeEntries({ items, byId }, { orte, slugs }, changeLog) {
  const findPlace = placeFinder(orte.places);
  for (const e of items) {
    const town = placeOf(e, orte.places);
    putPage(
      `e/${e.id}`,
      entryPage(e, byId, items, changeLog, town && { name: town.name, slug: town.slug }, (name) => slugs.get(findPlace(name))),
    );
    if (e.calls) put(`e/${e.id}/anleitung.md`, guideMarkdown(e, `${SITE_URL}/e/${e.id}/`));
    putApiPretty(`entries/${e.id}.json`, e);
  }
}

// The catalog as files, and the search indexes the Worker reads.
function writeCatalogApi(items, resources, searchList, topics) {
  const generated = new Date().toISOString();
  putApiPretty('catalog.json', { generated, count: items.length, entries: items.map(({ resources: _r, sample: _s, ...rest }) => rest) });
  putApi('resources.json', { generated, count: resources.length, fields: ['entry', 'kind', 'name', 'title', 'count'], resources });
  // Words of all entries and resources, looked up by the MCP server and /api/v1/search.
  putApi('search-index.json', { generated, index: buildIndex(items, resources, PLACES) });
  // The same for the datasets of data.gv.at, plus one line per dataset with title, licence and links.
  const { datasets: columns, rhythm } = loadColumns();
  const datasets = buildDatasets(searchList, resources, PLACES, columns, {
    rhythm,
    pitfalls: loadPitfalls(),
    unreliable: reliability(),
  });
  putApi('datensatzsuche.json', datasets.index);
  put('api/v1/datensatzsuche.ndjson', datasets.lines);
  // Who publishes what: checked by hand, part of the search answers.
  putApiPretty('laenderthemen.json', { generated, topics });
  putApiPretty('wegweiser.json', { generated, guides: loadGuides() });
  putApiPretty(
    'bausteine.json',
    items.filter((e) => e.reuse).map((e) => ({ id: e.id, name: e.name, summary: e.summary, builds_on: e.builds_on, ...e.reuse })),
  );
  putApi('atlas.json', atlasData(items));
  putApi('lights.json', lightsData());
  cpSync(join(CATALOG, 'schema.json'), join(DIST, 'api', 'v1', 'schema.json'));
}

// The kinds of places from OpenStreetMap that have been read: lines for the worker, GeoJSON for maps and programs.
function writeOsmPlaces() {
  const status = loadKindStatus();
  const kinds = loadKinds()
    .filter(({ id }) => status[id])
    .map(({ id, title, search, note }) => {
      const { as_of, count, by_state } = status[id];
      return { id, title, search, note, as_of, count, by_state };
    });
  for (const kind of kinds) {
    const rows = readRows(kind.id);
    put(`api/v1/osm/${kind.id}.ndjson`, rows.map((r) => JSON.stringify(r)).join('\n'));
    putApi(`osm/${kind.id}.geojson`, toGeoJson(kind, rows, kind.as_of));
  }
  // A map on another website loads these files in the browser, which asks for permission first.
  put('_headers', '/api/v1/osm/*\n  Access-Control-Allow-Origin: *\n');
  putApiPretty('osm/index.json', { license: 'ODbL 1.0', attribution: '© OpenStreetMap contributors', kinds });
  return kinds;
}

function writePlaces({ orte, slugs, definitions, dataOf }, items) {
  putApi('orte.json', { source: PLACE_CREDIT, ...orte });
  put('api/v1/orte.csv', placesCsv(orte));
  putApi(
    'ortsnamen.json',
    orte.places.map((p) => [p.name, p.slug, p.code[0] === '9' ? 'Wien' : `${p.district}, ${p.state}`, p.population]),
  );
  const names = new Map(items.map((e) => [e.id, e.name]));
  const viennaSlug = slugs.get('90001');
  for (const p of orte.places) {
    const d = dataOf(p);
    const twins = orte.places.filter((o) => o.name === p.name).length > 1;
    putApi(`orte/${p.code}.json`, d);
    putPage(`ort/${p.slug}`, placePage(d, { definitions, names, twins, viennaSlug }));
  }
  putPage('ort', placeIndex(orte.places, slugs));
}

function writeExamples(examples, { orte, dataOf }) {
  putApiPretty('beispiele.json', examples);
  const code = (id) => readFileSync(join(ROOT, 'beispiele', `${id}.py`), 'utf8');
  const prompt = (gkz, question) => dataOf(orte.places.find((p) => p.code === gkz)).questions.find((q) => q.question === question).prompt;
  const shown = [
    ...examplePages({ examples, code, prompt, siteUrl: SITE_URL }),
    {
      id: 'trinkbrunnen',
      title: 'Trinkbrunnen je Einwohner in Wien',
      short: 'Karten der Stadt Wien mit den Einwohnerzahlen der Statistik Austria verbunden.',
      html: examplePage(examples.trinkbrunnen, code('trinkbrunnen')),
    },
  ];
  for (const e of shown) {
    put(`beispiele/${e.id}.py`, code(e.id));
    putPage(`beispiele/${e.id}`, e.html);
  }
  putPage('beispiele', exampleIndex(shown));
}

function writeChanges({ items, byId }, changeLog) {
  const visible = new Set(items.map((e) => e.id));
  const events = changeLog.events.filter((ev) => visible.has(ev.entry));
  putApiPretty('changes.json', { since: changeLog.since, events });
  putPage('aenderungen', changesPage(items, byId, events, changeLog.since));
  put(
    'aenderungen.xml',
    atomFeed({
      id: `${SITE_URL}/aenderungen.xml`,
      title: `Änderungen an den Quellen | ${config.title}`,
      link: `${SITE_URL}/aenderungen/`,
      events,
      byId,
    }),
  );
  for (const e of items) {
    const watched = watchedFor(e, byId);
    if (!watched.length) continue;
    put(
      `feeds/${e.id}.xml`,
      atomFeed({
        id: `${SITE_URL}/feeds/${e.id}.xml`,
        title: `Änderungen an den Quellen von ${e.name}`,
        link: `${SITE_URL}/e/${e.id}/#aenderungen`,
        events: events.filter((ev) => watched.includes(ev.entry)),
        byId,
      }),
    );
  }
}

// Pages about the state of the data itself, each with its numbers as a file.
function writeReports(all) {
  const lifespan = survival(
    catalogJson('imported.json', {}),
    catalogJson('status.json', {}),
    new Set(all.map((e) => e.id)),
    new Map(all.map((e) => [e.id, e.name])),
  );
  putApiPretty('lebensdauer.json', { generated: new Date().toISOString(), ...lifespan });
  putPage('lebensdauer', lifespanPage(lifespan));
  const deadLinks = catalogJson('links.json');
  putApiPretty('tote-links.json', deadLinks);
  putPage('tote-links', deadLinksPage(deadLinks));
}

function writeBadges({ items, byId }) {
  for (const e of items) {
    const users = projectsUsing(e, byId);
    if (users) put(`badge/${e.id}.svg`, badgeSvg(users));
  }
}

// The files themselves are on GitHub. This address always leads to the newest one.
function writeSnapshots(snapshots) {
  if (!snapshots.length) return;
  putApiPretty('datensaetze.json', snapshots);
  put('_redirects', `/api/v1/datensaetze.parquet ${snapshots[0].url} 302\n`);
}

// Runs last: it goes through all pages that exist by then.
function writeForSearchEngines() {
  addCanonical(DIST, SITE_URL);
  put(
    'sitemap.xml',
    sitemap(
      SITE_URL,
      filesBelow(DIST)
        .filter((f) => f === 'index.html' || f.endsWith('/index.html'))
        .sort(),
    ),
  );
  put('robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n`);
}

export function build() {
  const catalog = loadCatalog();
  const { all, items, byId } = catalog;
  const places = loadPlaces(items);
  const examples = catalogJson('beispiele.json');
  const changeLog = readChanges();
  const searchList = loadSearchList();
  const snapshots = loadSnapshots();
  // What the servers of the states are worth is measured daily, the rest of the topics is checked by hand.
  const unreliable = reliability();
  const topics = loadTopics();
  for (const t of topics)
    for (const { sources = [] } of Object.values(t.states)) for (const s of sources) s.unreliable = unreliable([s.url]);
  // Compact list of every endpoint, layer and dataset: [entry id, kind, name, title, count].
  const resources = items.flatMap((e) => e.resources.map((r) => [e.id, r.kind, r.name ?? '', r.title ?? '', r.count ?? 0]));

  rmSync(DIST, { recursive: true, force: true });
  put('.nojekyll', '');
  writeAssets();
  writePreviews(examples, items.length);

  writeEntries(catalog, places, changeLog);
  writeCatalogApi(items, resources, searchList, topics);
  writePlaces(places, items);
  writeExamples(examples, places);
  writeChanges(catalog, changeLog);
  writeReports(all);
  writeBadges(catalog);
  writeSnapshots(snapshots);

  put('index.html', indexPage(items, resources.length));
  put('404.html', notFoundPage());
  putPage('atlas', atlasPage(items, resources.length));
  putPage('bausteine', blocksPage(items, byId));
  putPage('laender', topicIndex(topics));
  for (const t of topics) putPage(`laender/${t.id}`, topicPage(t));
  const kit = (file) => readFileSync(join(ROOT, 'beispiele', 'karte', file), 'utf8');
  putPage('karte-bauen', mapKitPage(items, kit, writeOsmPlaces()));
  for (const { file } of KIT) put(`karte-bauen/${file}`, kit(file));
  putPage('gebaut', builtPage(items));
  putPage('entwickler', developersPage(items, resources.length, snapshots, searchList.datasets.length));
  putPage('ueber', aboutPage(items));
  putPage('einstieg', introPage({ items, mcpUrl: MCP_URL }));
  if (config.owner) for (const { id, html } of legalPages({ owner: config.owner })) putPage(id, html);
  put('llms.txt', llmsTxt(items, false, snapshots));
  put('llms-full.txt', llmsTxt(items, true, snapshots));
  writeForSearchEngines();
  console.log(
    `${items.length} Einträge mit ${resources.length} Inhalten gebaut${all.length > items.length ? `, ${all.length - items.length} archiviert` : ''}.`,
  );
}

if (isMain(import.meta.url)) build();
