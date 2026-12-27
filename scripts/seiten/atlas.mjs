// /atlas/: the page around the interactive map, and the data it draws.
import { join } from 'node:path';
import { config } from '../config.mjs';
import { CAPITALS, GEO, PLACES } from '../karte.mjs';
import { THEMES } from '../katalog.mjs';
import { CATALOG, readJson } from '../lib.mjs';
import { asset } from './assets.mjs';
import { icon, page } from './layout.mjs';
import { placeSlugs } from './orte.mjs';

// Everything the atlas draws, in one compact file.
export function atlasData(items) {
  // Every municipality has a page, so every one is on the map, also those that publish nothing themselves.
  const { places } = readJson(join(CATALOG, 'orte.json')),
    own = readJson(join(CATALOG, 'gemeinde-daten.json')).places,
    slugs = placeSlugs(places);
  const towns = places
    .filter((p) => p.code[0] !== '9' || p.code === '90001')
    .map((p) => [p.name, p.state, p.lon, p.lat, own[p.code]?.total ?? 0, slugs.get(p.code), p.district, p.population]);
  return {
    themes: THEMES.map(({ id, label, color }) => ({ id, label, color })),
    laender: GEO,
    places: PLACES,
    capitals: Object.fromEntries(Object.entries(CAPITALS).filter(([, place]) => PLACES[place])),
    towns,
    entries: items.map((e) => ({
      id: e.id,
      name: e.name,
      type: e.type,
      theme: e.theme,
      level: e.provider.level,
      provider: e.provider.name,
      land: e.land,
      place: e.place ?? null,
      ai: e.ai === true,
      score: e.score,
      year: e.year,
      summary: e.summary,
      builds_on: e.builds_on ?? [],
      used_by: e.used_by,
    })),
  };
}

export function atlasPage(items, resourceCount) {
  return page({
    title: `Karte | ${config.title}`,
    description:
      'Vier Ansichten auf den Katalog: wo in Österreich offene Daten entstehen, was es zu welchem Thema gibt, wer worauf aufbaut und wie alles seit 2012 gewachsen ist.',
    root: '../',
    bodyClass: 'atlas-page',
    active: 'karte',
    body: `<main class="atlas" id="inhalt">
<h1 class="sr">Karte und Atlas der Quellen und Projekte</h1>
<div class="abar">
  <div class="atabs" role="group" aria-label="Ansicht wählen">
    <button type="button" data-view="map" aria-pressed="true">Landkarte</button>
    <button type="button" data-view="galaxy" aria-pressed="false">Galaxie</button>
    <button type="button" data-view="flow" aria-pressed="false">Geflecht</button>
    <button type="button" data-view="time" aria-pressed="false">Zeitreise</button>
  </div>
  <label class="asearch">${icon('suche')}<span class="sr">In der Karte suchen</span>
    <input id="aq" type="search" placeholder="Gemeinde oder Eintrag suchen" autocomplete="off" data-search>
  </label>
  <button type="button" class="athemes" popovertarget="aguide">Themen</button>
</div>
<div class="abody">
  <div class="aside">
    <aside id="apanel" class="apanel" aria-label="Ausgewählt" hidden></aside>
    <div id="aguide" class="aguide" popover>
      <h2 id="athemes">Themen</h2>
      <div id="alegend" class="alegend" role="group" aria-labelledby="athemes"></div>
      <h2 id="aways">Einstiege</h2>
      <div class="apresets" role="group" aria-labelledby="aways">
        <button type="button" data-preset="gemeinde" aria-pressed="false">Meine Gemeinde finden</button>
        <button type="button" data-preset="wien" aria-pressed="false">Wer nutzt Wiener Daten?</button>
        <button type="button" data-preset="ki" aria-pressed="false">KI-Projekte</button>
      </div>
    </div>
  </div>
  <div class="astage">
    <canvas id="atlas" tabindex="0"
      aria-label="Karte mit ${items.length} Einträgen und ${resourceCount} Inhalten in vier Ansichten: Landkarte zeigt jede Gemeinde mit offenen Daten. Galaxie zeigt jeden Eintrag als Kreis, gruppiert nach Thema oder Quelle. Geflecht zeigt Quellen und die Projekte, die darauf aufbauen. Zeitreise zeigt das Wachstum über die Jahre. Dieselben Daten stehen als Liste im Katalog."></canvas>
    <p id="astatus" class="astatus" aria-live="polite">Karte wird geladen</p>
    <div class="azoom" role="group" aria-label="Ausschnitt">
      <button type="button" id="azout" aria-label="Verkleinern">−</button>
      <button type="button" id="azin" aria-label="Vergrößern">+</button>
      <button type="button" id="afit">Alles zeigen</button>
    </div>
    <div id="agroup" class="agroup" role="group" aria-label="Gruppieren" hidden>
      <button type="button" data-group="quelle" aria-pressed="true">Nach Quelle</button>
      <button type="button" data-group="thema" aria-pressed="false">Nach Thema</button>
    </div>
    <div id="atime" class="atime" hidden>
      <button type="button" id="aplay">Abspielen</button>
      <label><span class="sr">Jahr</span><input id="ayear" type="range" step="1"></label>
      <output id="ayearlabel" for="ayear"></output>
    </div>
    <p id="atip" class="atip" hidden></p>
  </div>
</div>
</main>
<script src="${asset('../', 'atlas.js')}" defer></script>`,
  });
}
