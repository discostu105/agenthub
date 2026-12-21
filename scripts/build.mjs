// Builds the static site, the JSON API and llms.txt into dist/.
import { cpSync, mkdirSync, rmSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ROOT, CATALOG, loadEntries, catalogErrors, readJson, writeJson } from './lib.mjs';

const DIST = join(ROOT, 'dist');
const config = readJson(join(ROOT, 'site.config.json'));
const SITE_URL = (process.env.SITE_URL ?? config.url).replace(/\/$/, '');

const TYPE_LABEL = { api: 'API', 'data-service': 'Datendienst', project: 'Projekt', product: 'Produkt' };
const LEVEL_LABEL = { bund: 'Bund', land: 'Länder', gemeinde: 'Gemeinde', forschung: 'Forschung', community: 'Community', unternehmen: 'Unternehmen' };
const AUTH_LABEL = { none: 'ohne Anmeldung', 'api-key': 'API-Key nötig', registration: 'Registrierung nötig', oauth: 'OAuth', unknown: 'unbekannt' };
const STATUS_LABEL = { live: 'erreichbar', degraded: 'gestört', down: 'nicht erreichbar', unverified: 'noch ungeprüft' };

const GEO = readJson(join(ROOT, 'geo', 'laender.json')).laender;
const PLACES = readJson(join(ROOT, 'geo', 'places.json'));

// Themes group entries in the atlas. An entry takes the theme of its first tag that belongs to one.
export const THEMES = [
  { id: 'mobilitaet', label: 'Mobilität', color: '#5cc8ff', tags: ['öffi', 'bahn', 'mobilität', 'verkehr', 'treibstoff', 'fahrplan', 'e-mobilität', 'laden', 'abfahrtstafel', 'infoscreen'] },
  { id: 'recht', label: 'Recht und Politik', color: '#c79bff', tags: ['recht', 'gesetze', 'judikatur', 'parlament', 'politik', 'gesetzgebung', 'transparenz', 'civic-tech', 'formalisierung'] },
  { id: 'umwelt', label: 'Wetter und Umwelt', color: '#5ee0a0', tags: ['wetter', 'klima', 'wasser', 'pegel', 'umwelt', 'hochwasser', 'luftgüte', 'warnungen', 'hitze', 'landwirtschaft', 'fernerkundung'] },
  { id: 'geo', label: 'Karten und Geodaten', color: '#ffb454', tags: ['geodaten', 'karten', 'kataster', 'grundstücke', 'grenzen', 'adressen', 'verwaltungsgrenzen', 'flächenwidmung', 'raumordnung', 'postleitzahlen', 'vorwahlen'] },
  { id: 'energie', label: 'Energie', color: '#ffe66b', tags: ['energie', 'strompreis'] },
  { id: 'verwaltung', label: 'Verwaltung und Finanzen', color: '#ff8fa3', tags: ['open-data', 'katalog', 'statistik', 'gemeinde', 'gemeinden', 'finanzen', 'budget', 'gemeindefinanzen', 'steuern', 'finanzonline', 'e-government', 'e-rechnung', 'signatur', 'stammdaten', 'bevölkerung', 'erp', 'buchhaltung', 'verwaltung', 'metadaten', 'wirtschaft', 'stadt'] },
  { id: 'gesellschaft', label: 'Bildung und Gesellschaft', color: '#7ad7d0', tags: ['bildung', 'gesundheit', 'gesellschaft', 'kultur'] },
  { id: 'weiteres', label: 'Weiteres', color: '#9aa7bd', tags: [] },
];

export function themeOf(tags) {
  for (const tag of tags) {
    const theme = THEMES.find((t) => t.tags.includes(tag));
    if (theme) return theme.id;
  }
  return 'weiteres';
}

// Maps the free-text region of an entry to a federal state, or to 'AT' for everything nationwide or unknown.
export function locate(region) {
  if (GEO[region]) return { land: region };
  if (PLACES[region]) return { land: PLACES[region].land, place: region };
  return { land: 'AT' };
}

const MAP = { k: 146, lon0: 9.45, lat1: 49.07, cos: Math.cos((47.7 * Math.PI) / 180), width: 765, height: 395 };
const project = ([lon, lat]) => [((lon - MAP.lon0) * MAP.cos * MAP.k).toFixed(1), ((MAP.lat1 - lat) * MAP.k).toFixed(1)];
const plural = (n) => `${n} ${n === 1 ? 'Eintrag' : 'Einträge'}`;

function mapSection(items) {
  const counts = {};
  for (const e of items) counts[e.land] = (counts[e.land] ?? 0) + 1;
  const lands = Object.entries(GEO).map(([name, rings]) => {
    const d = rings.map((ring) => `M${ring.map((p) => project(p).join(' ')).join('L')}Z`).join('');
    return `<path class="land${counts[name] ? ' has' : ''}" data-land="${esc(name)}" fill-rule="evenodd" d="${d}"><title>${esc(name)}: ${plural(counts[name] ?? 0)}</title></path>`;
  }).join('');
  // Small dots: every municipality that publishes open data on data.gv.at, sized by how much. Large dots: places with entries of their own.
  const publishing = readJson(join(CATALOG, 'publishers.json'), []).filter((p) => p.level === 'gemeinde' && p.lon).map((p) => {
    const [x, y] = project([p.lon, p.lat]);
    // Nearly every municipality has a few dozen budget datasets; larger dots mark those that publish clearly more.
    const r = p.count >= 100 ? 4 : p.count >= 45 ? 2.4 : 1;
    return `<circle class="pub${p.count >= 45 ? ' active' : ''}" cx="${x}" cy="${y}" r="${r}"><title>${esc(p.place)}: ${p.count} ${p.count === 1 ? 'Datensatz' : 'Datensätze'}</title></circle>`;
  }).join('');
  const dots = publishing + [...new Set(items.map((e) => e.place).filter(Boolean))].map((place) => {
    const [x, y] = project([PLACES[place].lon, PLACES[place].lat]);
    return `<circle class="place" cx="${x}" cy="${y}" r="4.5"><title>${esc(place)}</title></circle>`;
  }).join('');
  const button = (land, label, n, pressed = false) =>
    `<button type="button" class="chip" data-land="${esc(land)}" aria-pressed="${pressed}"${n === 0 ? ' disabled' : ''}>${esc(label)}${n === null ? '' : ` <span class="n">${n}</span>`}</button>`;
  return `<section class="where" aria-label="Nach Region filtern">
  <svg class="map" viewBox="0 0 ${MAP.width} ${MAP.height}" role="img" aria-label="Karte der österreichischen Bundesländer. Die Auswahl geht auch über die Schaltflächen daneben.">${lands}${dots}</svg>
  <div class="regions" role="group" aria-label="Region">
    ${button('', 'Alle Regionen', null, true)}
    ${button('AT', 'Österreichweit', counts.AT ?? 0)}
    ${Object.keys(GEO).map((name) => button(name, name, counts[name] ?? 0)).join('\n    ')}
    <p class="credit">Graue Punkte zeigen Gemeinden mit offenen Daten auf data.gv.at, größere jene mit besonders vielen Datensätzen. Rote Punkte sind Orte mit eigenen Einträgen. Grenzen: Statistik Austria, vereinfacht von Flooh Perlot, CC BY 4.0.</p>
  </div>
</section>`;
}

// Small diagram of the direct neighbours of an entry: what it builds on (left) and what builds on it (right).
function neighbourSvg(e, byId) {
  const left = e.builds_on ?? [];
  const right = e.used_by;
  if (!left.length && !right.length) return '';
  const rows = Math.max(left.length, right.length, 1);
  const boxW = 210, boxH = 38, gap = 14, width = 760, height = rows * (boxH + gap) + gap;
  const short = (text) => (text.length > 25 ? `${text.slice(0, 24)}…` : text);
  const yFor = (i, n) => gap + ((rows - n) * (boxH + gap)) / 2 + i * (boxH + gap);
  const cx = (width - boxW) / 2, cy = (height - boxH) / 2;
  const box = (x, y, name, cls) => `<rect class="${cls}" x="${x}" y="${y}" width="${boxW}" height="${boxH}"/><text x="${x + boxW / 2}" y="${y + boxH / 2}" class="${cls}">${esc(short(name))}</text>`;
  const side = (ids, x, fromLeft) => ids.map((id, i) => {
    const y = yFor(i, ids.length);
    const line = fromLeft
      ? `<line x1="${x + boxW}" y1="${y + boxH / 2}" x2="${cx - 7}" y2="${cy + boxH / 2}" marker-end="url(#tip)"/>`
      : `<line x1="${cx + boxW}" y1="${cy + boxH / 2}" x2="${x - 7}" y2="${y + boxH / 2}" marker-end="url(#tip)"/>`;
    return `${line}<a href="../${id}/">${box(x, y, byId.get(id).name, 'other')}</a>`;
  }).join('');
  return `<svg class="neighbours" viewBox="0 0 ${width} ${height}" aria-hidden="true">
<defs><marker id="tip" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0L8 4L0 8Z"/></marker></defs>
${side(left, 0, true)}${side(right, width - boxW, false)}${box(cx, cy, e.name, 'self')}
</svg>`;
}

export function score(entry, status, metrics, dependents) {
  const availability = { live: 40, unverified: 20, degraded: 10, down: 0 }[status];
  let sum = availability + Math.min(dependents, 2) * 15;
  let max = 70;
  if (metrics) {
    max += 30;
    sum += 20 * Math.min(1, Math.log10((metrics.stars ?? 0) + 1) / 3.5);
    const age = (Date.now() - Date.parse(metrics.pushed ?? 0)) / 86400000;
    sum += age < 90 ? 10 : age < 365 ? 5 : 0;
  }
  return Math.round((100 * sum) / max);
}

export function assemble(entries, statusMap, metricsMap) {
  const usedBy = new Map(entries.map((e) => [e.id, []]));
  for (const e of entries) for (const ref of e.builds_on ?? []) usedBy.get(ref)?.push(e.id);
  return entries
    .map((e) => {
      const s = statusMap[e.id];
      const status = s?.status ?? 'unverified';
      return {
        ...e,
        ...locate(e.region),
        theme: themeOf(e.tags),
        year: e.since ?? (Number(String(metricsMap[e.id]?.created ?? '').slice(0, 4)) || null),
        status: { state: status, checked: s?.checked ?? null, archived: s?.archived === true },
        metrics: metricsMap[e.id] ?? null,
        used_by: usedBy.get(e.id),
        score: score(e, status, metricsMap[e.id], usedBy.get(e.id).length),
      };
    })
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'de'));
}

// Asset addresses carry a short content hash so browsers pick up a new version right after a deploy.
const assetVersion = {};
function asset(root, name) {
  assetVersion[name] ??= createHash('sha256').update(readFileSync(join(ROOT, 'site', name))).digest('hex').slice(0, 10);
  return `${root}assets/${name}?v=${assetVersion[name]}`;
}

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function page({ title, description, root, body, bodyClass = '' }) {
  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="stylesheet" href="${asset(root, 'style.css')}">
<link rel="alternate" type="application/json" href="${root}api/v1/catalog.json" title="Katalog als JSON">
</head>
<body${bodyClass ? ` class="${bodyClass}"` : ''}>
<header class="top">
  <a class="brand" href="${root || './'}"><span class="flag" aria-hidden="true"></span>${esc(config.title)}</a>
  <nav aria-label="Hauptnavigation">
    <a href="${root}atlas/">Atlas</a>
    <a href="${root}api/v1/catalog.json">JSON-API</a>
    <a href="${root}llms.txt">llms.txt</a>
    <a href="${esc(config.repo)}/issues/new?template=eintrag.yml">Eintrag vorschlagen</a>
  </nav>
</header>
${body}
<footer class="foot">
  <p>Einträge werden automatisch gefunden, beschrieben und täglich geprüft. Beschreibungen können Fehler enthalten.
  <a href="${esc(config.repo)}/issues/new">Fehler melden</a></p>
  <p><a href="${esc(config.repo)}">Quellcode und Daten auf GitHub</a>${config.imprint_html ? ` <a href="${root}impressum/">Impressum</a>` : ''}</p>
</footer>
</body>
</html>
`;
}

function statusBadge(e) {
  return `<span class="status status-${e.status.state}">${STATUS_LABEL[e.status.state]}</span>`;
}

function indexPage(items) {
  const rows = items.map((e, i) => `
    <li class="row" data-id="${e.id}" data-level="${e.provider.level}" data-type="${e.type}" data-land="${esc(e.land)}" data-ai="${e.ai ? 1 : 0}" data-commercial="${e.commercial ? 1 : 0}"
        data-text="${esc([e.name, e.summary, e.provider.name, e.tags.join(' '), e.region ?? ''].join(' ').toLowerCase())}">
      <span class="rank">${i + 1}</span>
      <div class="main">
        <a class="name" href="e/${e.id}/">${esc(e.name)}</a>
        ${e.commercial ? '<span class="mark">kommerziell</span>' : ''}${e.ai ? '<span class="mark">KI</span>' : ''}
        <p class="summary">${esc(e.summary)}</p>
      </div>
      <span class="provider">${esc(e.provider.name)}</span>
      <span class="type">${TYPE_LABEL[e.type]}</span>
      ${statusBadge(e)}
      <span class="score" title="Bewertung aus Verfügbarkeit, GitHub-Aktivität und Zahl der darauf aufbauenden Einträge"><span class="bar"><i style="width:${e.score}%"></i></span>${e.score}</span>
    </li>`).join('');
  const types = Object.entries(TYPE_LABEL).filter(([t]) => items.some((e) => e.type === t));
  return page({
    title: `${config.title}: APIs, Daten und Projekte aus Österreich`,
    description: 'Offener, automatisch gepflegter Katalog für APIs, Datendienste und Projekte mit Österreich-Bezug. Für Menschen durchsuchbar, für Agenten per JSON und MCP abrufbar.',
    root: '',
    body: `<main>
<section class="hero">
  <h1>Womit man in Österreich bauen kann</h1>
  <p class="lede">Öffentliche APIs, offene Daten und die Projekte, die daraus entstehen. Täglich automatisch geprüft, nach Nutzen gereiht.</p>
  <label class="search"><span class="sr">Katalog durchsuchen</span>
    <input id="q" type="search" placeholder="Suchen: Wetter, Öffi, Recht, MCP" autocomplete="off">
  </label>
  <div class="filters" role="group" aria-label="Filter">
    <button type="button" class="chip" data-type="" aria-pressed="true">Alle</button>
    ${types.map(([t, label]) => `<button type="button" class="chip" data-type="${t}" aria-pressed="false">${label === 'API' ? 'APIs' : label + 'e'}</button>`).join('\n    ')}
    <label class="check"><input type="checkbox" id="ai"> nur mit KI-Bezug</label>
    <label class="check"><input type="checkbox" id="free"> ohne kommerzielle Angebote</label>
  </div>
  <div class="filters levels" role="group" aria-label="Ebene">
    <button type="button" class="chip" data-level="" aria-pressed="true">Alle Ebenen</button>
    ${Object.entries(LEVEL_LABEL).filter(([l]) => items.some((e) => e.provider.level === l)).map(([l, label]) => `<button type="button" class="chip" data-level="${l}" aria-pressed="false">${label === 'Gemeinde' ? 'Städte und Gemeinden' : label}</button>`).join('\n    ')}
  </div>
</section>
${mapSection(items)}
<section aria-label="Katalog">
  <p class="count" id="count" aria-live="polite">${items.length} Einträge</p>
  <ol class="list" id="list">${rows}
  </ol>
  <p class="more"><button type="button" class="chip" id="more" hidden>Mehr anzeigen</button></p>
  <p class="empty" id="empty" hidden>Kein Eintrag passt zu dieser Suche. Fehlt etwas? <a href="${esc(config.repo)}/issues/new?template=eintrag.yml">Eintrag vorschlagen</a></p>
</section>
</main>
<script src="${asset('', 'app.js')}" defer></script>`,
  });
}

function entryPage(e, byId) {
  const link = (id) => `<li><a href="../${id}/">${esc(byId.get(id).name)}</a></li>`;
  const fact = (label, value) => (value ? `<div><dt>${label}</dt><dd>${value}</dd></div>` : '');
  const links = [['Website', e.urls.home], ['Dokumentation', e.urls.docs], ['Spezifikation', e.urls.spec], ['Quellcode', e.urls.repo]]
    .filter(([, url]) => url)
    .map(([label, url]) => `<li><a href="${esc(url)}" rel="noopener">${label}</a></li>`).join('');
  const checked = e.status.checked ? `, geprüft am ${new Date(e.status.checked).toLocaleDateString('de-AT', { timeZone: 'Europe/Vienna' })}` : '';
  return page({
    title: `${e.name} | ${config.title}`,
    description: e.summary,
    root: '../../',
    body: `<main class="entry">
<p class="back"><a href="../../">Zurück zum Katalog</a></p>
<h1>${esc(e.name)}</h1>
<p class="lede">${esc(e.summary)}</p>
<ul class="links">${links}</ul>
<dl class="facts">
  ${fact('Anbieter', `${esc(e.provider.name)} (${LEVEL_LABEL[e.provider.level]})`)}
  ${fact('Art', TYPE_LABEL[e.type] + (e.commercial ? ', kommerzielles Angebot' : ''))}
  ${fact('Zugang', AUTH_LABEL[e.access.auth])}
  ${fact('Lizenz', esc(e.access.license ?? e.metrics?.license ?? ''))}
  ${fact('Formate', esc((e.access.formats ?? []).join(', ')))}
  ${fact('Region', esc(e.region))}
  ${fact('Status', `${statusBadge(e)}${checked}`)}
  ${fact('GitHub', e.metrics ? `${e.metrics.stars} Sterne` : '')}
  ${fact('Bewertung', `${e.score} von 100`)}
  ${fact('Schlagwörter', esc(e.tags.join(', ')))}
  ${fact('Inhalte', e.resources.length ? `<a href="#inhalte">${kindSummary(e.resources)}</a>` : '')}
</dl>
${e.example ? `<h2>Beispielaufruf</h2><pre><code>${esc(e.example)}</code></pre>` : ''}
${resourcesSection(e)}
${neighbourSvg(e, byId)}
${e.builds_on?.length ? `<h2>Baut auf</h2><ul class="rel">${e.builds_on.map(link).join('')}</ul>` : ''}
${e.used_by.length ? `<h2>Wird genutzt von</h2><ul class="rel">${e.used_by.map(link).join('')}</ul>` : ''}
<p class="note">${e.provenance.generated === 'llm' ? 'Diese Beschreibung wurde automatisch erstellt.' : ''}${e.provenance.source === 'datagvat' ? 'Beschreibung übernommen aus der Meldung auf data.gv.at.' : ''}
Aufgenommen am ${new Date(e.provenance.added).toLocaleDateString('de-AT')}.
<a href="../../api/v1/entries/${e.id}.json">Eintrag als JSON</a> <a href="../../atlas/?e=${e.id}">Im Atlas zeigen</a></p>
</main>`,
  });
}

const KIND_LABEL = { endpoint: ['Endpunkt', 'Endpunkte'], layer: ['Ebene', 'Ebenen'], dataset: ['Datensatz', 'Datensätze'], publisher: ['Herausgeber', 'Herausgeber'] };

function kindSummary(resources) {
  const counts = {};
  for (const r of resources) counts[r.kind] = (counts[r.kind] ?? 0) + 1;
  return Object.entries(counts).map(([kind, n]) => `${n} ${KIND_LABEL[kind][n === 1 ? 0 : 1]}`).join(', ');
}

// The individual endpoints, layers or datasets a source describes itself with. All text here comes from the source and is escaped.
function resourcesSection(e) {
  const rs = e.resources;
  if (!rs.length) return '';
  const items = rs.map((r) => {
    const label = esc(r.title || r.name);
    const meta = [(r.formats ?? []).join(', '), r.updated ? `aktualisiert ${new Date(r.updated).toLocaleDateString('de-AT')}` : ''].filter(Boolean).join(', ');
    return `<li data-text="${esc([r.name, r.title, r.description].filter(Boolean).join(' ').toLowerCase())}">
      <span class="rtitle">${r.url ? `<a href="${esc(r.url)}" rel="noopener">${label}</a>` : label}</span>
      ${r.title && r.name && r.kind !== 'dataset' && r.kind !== 'publisher' ? `<code>${esc(r.name)}</code>` : ''}
      ${r.description && r.description !== r.title ? `<p>${esc(r.description)}</p>` : ''}
      ${meta ? `<span class="rmeta">${esc(meta)}</span>` : ''}
    </li>`;
  }).join('\n');
  return `<h2 id="inhalte">Was es hier gibt</h2>
<p class="rcount"><span id="rcount">${kindSummary(rs)}</span>, automatisch aus der Selbstbeschreibung der Quelle gelesen am ${new Date(e.resources_fetched).toLocaleDateString('de-AT', { timeZone: 'Europe/Vienna' })}.</p>
${rs.length > 12 ? '<label class="search small"><span class="sr">Inhalte durchsuchen</span><input id="rq" type="search" placeholder="Inhalte durchsuchen" autocomplete="off"></label>' : ''}
<ul class="resources" id="resources">${items}</ul>
<p class="empty" id="rempty" hidden>Kein Inhalt passt zu dieser Suche.</p>
<script src="${asset('../../', 'detail.js')}" defer></script>`;
}

// State capitals: entries that belong to a whole state are drawn around its capital on the night map.
const CAPITALS = { Wien: 'Wien', Niederösterreich: 'St. Pölten', Oberösterreich: 'Linz', Salzburg: 'Salzburg (Stadt)', Tirol: 'Innsbruck', Vorarlberg: 'Bregenz', Kärnten: 'Klagenfurt', Steiermark: 'Graz', Burgenland: 'Eisenstadt' };

// Everything the atlas draws, in one compact file.
export function atlasData(items) {
  const publishers = readJson(join(CATALOG, 'publishers.json'), []).filter((p) => p.level === 'gemeinde' && p.lon).map((p) => [p.name, p.land, p.lon, p.lat, p.count]);
  return {
    themes: THEMES.map(({ id, label, color }) => ({ id, label, color })),
    laender: GEO,
    places: PLACES,
    capitals: Object.fromEntries(Object.entries(CAPITALS).filter(([, place]) => PLACES[place])),
    publishers,
    entries: items.map((e) => ({ id: e.id, name: e.name, type: e.type, theme: e.theme, level: e.provider.level, provider: e.provider.name, land: e.land, place: e.place ?? null, ai: e.ai === true, score: e.score, year: e.year, summary: e.summary, builds_on: e.builds_on ?? [], used_by: e.used_by })),
  };
}

function atlasPage(items, resourceCount) {
  return page({
    title: `Atlas | ${config.title}`,
    description: 'Drei Ansichten auf den Katalog: wer worauf aufbaut, wo in Österreich offene Daten entstehen, und wie alles seit 2012 gewachsen ist.',
    root: '../',
    bodyClass: 'atlas-page',
    body: `<main class="atlas">
<h1 class="sr">Atlas der Quellen und Projekte</h1>
<div class="abar">
  <div class="atabs" role="group" aria-label="Ansicht wählen">
    <button type="button" data-view="flow" aria-pressed="true">Geflecht</button>
    <button type="button" data-view="map" aria-pressed="false">Landkarte</button>
    <button type="button" data-view="time" aria-pressed="false">Zeitreise</button>
  </div>
  <label class="asearch"><span class="sr">Im Atlas suchen</span>
    <input id="aq" type="search" placeholder="Suchen lässt Treffer aufleuchten" autocomplete="off">
  </label>
  <div class="azoom" role="group" aria-label="Ausschnitt">
    <button type="button" id="azout" aria-label="Verkleinern">−</button>
    <button type="button" id="azin" aria-label="Vergrößern">+</button>
    <button type="button" id="afit">Alles zeigen</button>
  </div>
  <div class="apresets" role="group" aria-label="Einstiege">
    <button type="button" data-preset="wien" aria-pressed="false">Wer nutzt Wiener Daten?</button>
    <button type="button" data-preset="ki" aria-pressed="false">KI-Projekte</button>
    <button type="button" data-preset="gemeinde" aria-pressed="false">Meine Gemeinde</button>
  </div>
  <div id="alegend" class="alegend" role="group" aria-label="Thema hervorheben"></div>
  <p id="astatus" class="astatus" aria-live="polite">Atlas wird geladen</p>
</div>
<div class="astage">
  <canvas id="atlas" tabindex="0"
    aria-label="Atlas mit ${items.length} Einträgen und ${resourceCount} Inhalten in drei Ansichten: Geflecht zeigt Quellen und die Projekte, die darauf aufbauen. Landkarte zeigt jede Gemeinde mit offenen Daten. Zeitreise zeigt das Wachstum über die Jahre. Dieselben Daten stehen als Liste auf der Startseite."></canvas>
  <div id="atime" class="atime" hidden>
    <button type="button" id="aplay">Abspielen</button>
    <label><span class="sr">Jahr</span><input id="ayear" type="range" step="1"></label>
    <output id="ayearlabel" for="ayear"></output>
  </div>
  <p id="atip" class="atip" hidden></p>
  <aside id="apanel" class="apanel" hidden></aside>
</div>
<p class="ahint">Ziehen verschiebt, Mausrad oder zwei Finger zoomen, Antippen zeigt Details. Je näher, desto mehr steht da. Dieselben Daten gibt es als <a href="../">Liste</a>.</p>
</main>
<script src="${asset('../', 'atlas.js')}" defer></script>`,
  });
}

function llmsTxt(items) {
  const lines = items.map((e) => `- [${e.name}](${SITE_URL}/api/v1/entries/${e.id}.json): ${TYPE_LABEL[e.type]}, ${e.provider.name}. ${e.summary}`);
  return `# ${config.title}

> Katalog für APIs, Datendienste und Projekte mit Österreich-Bezug. Automatisch gepflegt und täglich geprüft.

Der gesamte Katalog liegt als JSON unter ${SITE_URL}/api/v1/catalog.json, das Schema eines Eintrags unter ${SITE_URL}/api/v1/schema.json.
Felder je Eintrag: urls (home, docs, spec, repo), access (auth, license, formats), builds_on und used_by (Abhängigkeiten zwischen Einträgen), status, score.
Einzelne Endpunkte, Kartenebenen und Datensätze der Quellen stehen im Feld resources der Einzeleinträge und gesammelt unter ${SITE_URL}/api/v1/resources.json.
${config.mcp_url ? `MCP-Server: ${config.mcp_url}\n` : ''}
## Einträge

${lines.join('\n')}
`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const loaded = loadEntries();
  const problems = catalogErrors(loaded);
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }

  const all = assemble(loaded.map((l) => l.entry), readJson(join(CATALOG, 'status.json'), {}), readJson(join(CATALOG, 'metrics.json'), {}));
  const items = all.filter((e) => !e.status.archived);
  const byId = new Map(all.map((e) => [e.id, e]));
  for (const e of items) {
    e.builds_on = (e.builds_on ?? []).filter((id) => !byId.get(id).status.archived);
    e.used_by = e.used_by.filter((id) => !byId.get(id).status.archived);
  }

  for (const e of all) {
    const details = readJson(join(CATALOG, 'details', `${e.id}.json`), null);
    e.resources = details?.resources ?? [];
    e.resource_count = e.resources.length;
    if (details) e.resources_fetched = details.fetched;
    delete e.describe;
  }

  rmSync(DIST, { recursive: true, force: true });
  mkdirSync(join(DIST, 'assets'), { recursive: true });
  cpSync(join(ROOT, 'site'), join(DIST, 'assets'), { recursive: true });
  const fontDir = join(ROOT, 'node_modules', '@fontsource-variable', 'archivo', 'files');
  const font = existsSync(fontDir) && readdirSync(fontDir).find((f) => /^archivo-latin-wdth-normal\.woff2$/.test(f));
  if (font) cpSync(join(fontDir, font), join(DIST, 'assets', 'archivo.woff2'));

  writeFileSync(join(DIST, 'index.html'), indexPage(items));
  writeFileSync(join(DIST, '.nojekyll'), '');
  for (const e of items) {
    mkdirSync(join(DIST, 'e', e.id), { recursive: true });
    writeFileSync(join(DIST, 'e', e.id, 'index.html'), entryPage(e, byId));
    writeJson(join(DIST, 'api', 'v1', 'entries', `${e.id}.json`), e);
  }
  const slim = items.map(({ resources, ...rest }) => rest);
  writeJson(join(DIST, 'api', 'v1', 'catalog.json'), { generated: new Date().toISOString(), count: items.length, entries: slim });
  // Compact index of every endpoint, layer and dataset: [entry id, kind, name, title].
  const index = items.flatMap((e) => e.resources.map((r) => [e.id, r.kind, r.name ?? '', r.title ?? '', r.count ?? 0]));
  writeFileSync(join(DIST, 'api', 'v1', 'resources.json'), JSON.stringify({ generated: new Date().toISOString(), count: index.length, fields: ['entry', 'kind', 'name', 'title', 'count'], resources: index }));
  cpSync(join(CATALOG, 'schema.json'), join(DIST, 'api', 'v1', 'schema.json'));
  writeFileSync(join(DIST, 'llms.txt'), llmsTxt(items));
  writeFileSync(join(DIST, 'api', 'v1', 'atlas.json'), JSON.stringify(atlasData(items)));
  mkdirSync(join(DIST, 'atlas'), { recursive: true });
  writeFileSync(join(DIST, 'atlas', 'index.html'), atlasPage(items, index.length));
  if (config.imprint_html) {
    mkdirSync(join(DIST, 'impressum'), { recursive: true });
    writeFileSync(join(DIST, 'impressum', 'index.html'), page({ title: `Impressum | ${config.title}`, description: 'Impressum', root: '../', body: `<main class="entry"><h1>Impressum</h1>${config.imprint_html}</main>` }));
  }
  console.log(`${items.length} Einträge mit ${index.length} Inhalten gebaut${all.length > items.length ? `, ${all.length - items.length} archiviert` : ''}.`);
}
