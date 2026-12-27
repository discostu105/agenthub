// The start page: search, filters and the list of all entries.
import { join } from 'node:path';
import { config } from '../config.mjs';
import { GEO, MAP, PLACES, project } from '../karte.mjs';
import { LEVEL_LABEL, PROP_LABEL, THEMES, TYPE_LABEL, TYPE_PLURAL, isSource, propsOf, shelfOf } from '../katalog.mjs';
import { CATALOG, readJson } from '../lib.mjs';
import { asset } from './assets.mjs';
import { VIEWS, icon, page, statusBadge, tile } from './layout.mjs';
import { finder } from './orte.mjs';
import { esc, num } from './text.mjs';

// Other words for a filter value. The search field offers the filter when someone types one of them.
const ALIASES = {
  type: {
    api: ['API', 'Schnittstelle', 'Schnittstellen'],
    'data-service': ['Datendienst', 'Datenportal', 'Datenportale'],
    baustein: ['Baustein', 'Bibliothek', 'Library', 'Paket', 'Open-Source-Projekt'],
    project: ['Anwendung', 'App', 'Apps', 'Projekt', 'Projekte'],
    product: ['Produkt'],
  },
  land: {
    AT: ['Österreich', 'bundesweit'],
    Wien: ['Vienna'],
    Niederösterreich: ['NÖ', 'St. Pölten'],
    Oberösterreich: ['OÖ', 'Linz'],
    Steiermark: ['Stmk', 'Graz'],
    Kärnten: ['Ktn', 'Klagenfurt'],
    Salzburg: ['Sbg'],
    Tirol: ['Innsbruck'],
    Vorarlberg: ['Vbg', 'Bregenz'],
    Burgenland: ['Bgld', 'Eisenstadt'],
  },
  auth: {
    none: ['ohne Key', 'ohne Schlüssel', 'ohne Login', 'ohne Registrierung'],
    'api-key': ['API-Key', 'Schlüssel'],
    registration: ['Registrierung', 'Anmeldung nötig'],
  },
  level: {
    gemeinde: ['Gemeinde', 'Gemeinden', 'Städte'],
    land: ['Land', 'Bundesland', 'Bundesländer'],
    unternehmen: ['Firmen'],
    forschung: ['Universität', 'Uni'],
  },
  prop: {
    ki: ['KI', 'AI', 'Künstliche Intelligenz'],
    code: ['Open Source', 'Quellcode', 'GitHub'],
    live: ['erreichbar'],
    frei: ['ohne kommerzielle'],
  },
};

// One tick box per value. Counts are those of the whole catalog; app.js keeps them current.
function facetGroups(items) {
  const values = (get) => {
    const n = {};
    for (const e of items) for (const v of get(e)) n[v] = (n[v] ?? 0) + 1;
    return n;
  };
  const group = (key, title, get, options, extra = {}) => {
    const n = values(get);
    const list = (
      options ??
      Object.entries(n)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'de'))
        .map(([v]) => [v, v])
    ).filter(([v]) => n[v]);
    const rows = list
      .map(([value, label, lead = '']) => {
        const names = [...new Set([label, value, ...(ALIASES[key]?.[value] ?? []), ...(extra.names?.(value) ?? [])])];
        return `<li class="opt" data-value="${esc(value)}" data-names="${esc(names.join('|'))}"><label><input type="checkbox">${lead}<span class="ol">${esc(label)}</span></label><button type="button" class="not" aria-pressed="false" aria-label="${esc(label)} ausschließen">ohne</button><span class="on">${n[value]}</span></li>`;
      })
      .join('');
    const long = list.length > 9;
    return `<details class="facet${extra.two ? ' two' : ''}" data-key="${key}" data-title="${esc(extra.short ?? title)}"${long ? ' data-long' : ''}${extra.closed ? '' : ' open'}>
<summary>${title}<span class="fsel" hidden></span>${icon('winkel')}</summary>
<div class="fbody">${extra.before ?? ''}${list.length > 14 ? `<input class="ffind" type="search" placeholder="${esc(extra.find)}" aria-label="${esc(extra.find)}" autocomplete="off">` : ''}
<ul>${rows}</ul>${long ? '<p class="none" hidden>Nichts davon im aktuellen Ergebnis</p><button type="button" class="all" hidden></button>' : ''}</div>
</details>`;
  };
  const dot = (t) => `<span class="tmark" style="--c:${t.color}"></span>`;
  const names = new Map(items.map((e) => [e.id, e.name]));
  const years = items.map((e) => e.year).filter(Boolean);
  const [from, to] = [Math.min(...years), Math.max(...years)];
  const yearFacet = `<details class="facet" data-key="years" data-title="Jahr" data-from="${from}" data-to="${to}" open>
<summary>Jahr<span class="fsel" hidden></span>${icon('winkel')}</summary>
<div class="fbody years"><div class="bars" aria-hidden="true">${Array.from({ length: to - from + 1 }, (_, i) => `<i data-year="${from + i}"><b></b></i>`).join('')}</div>
<div class="range"><input type="range" id="yfrom" min="${from}" max="${to}" value="${from}" aria-label="Von Jahr"><input type="range" id="yto" min="${from}" max="${to}" value="${to}" aria-label="Bis Jahr"></div>
<p class="ylabels" aria-hidden="true"><span>${from}</span><span>${to}</span></p></div>
</details>`;
  const vienna = project(PLACES.Wien ? [PLACES.Wien.lon, PLACES.Wien.lat] : [16.37, 48.21]);
  // Vienna is too small to hit on a map of this size, so it is drawn as a circle on top.
  const regionMap = `<svg class="landmap" viewBox="-6 -6 ${MAP.width + 12} ${MAP.height + 12}" aria-hidden="true">${Object.entries(GEO)
    .filter(([land]) => land !== 'Wien')
    .map(
      ([land, rings]) =>
        `<path data-land="${esc(land)}" fill-rule="evenodd" d="${rings.map((ring) => `M${ring.map((p) => project(p).map(Math.round).join(' ')).join('L')}Z`).join('')}"><title>${esc(land)}</title></path>`,
    )
    .join('')}<circle data-land="Wien" cx="${vienna[0]}" cy="${vienna[1]}" r="30"><title>Wien</title></circle></svg>`;
  return [
    group('type', 'Art', (e) => [shelfOf(e)], Object.entries(TYPE_PLURAL)),
    group(
      'theme',
      'Thema',
      (e) => [e.theme],
      THEMES.map((t) => [t.id, t.label, dot(t)]),
      { names: (id) => [...THEMES.find((t) => t.id === id).label.split(/, | und /), ...THEMES.find((t) => t.id === id).tags] },
    ),
    group(
      'land',
      'Region',
      (e) => [e.land],
      ['AT', ...Object.keys(GEO)].map((l) => [l, l === 'AT' ? 'Österreichweit' : l]),
      { before: regionMap, two: true },
    ),
    group('prop', 'Eigenschaften', propsOf, Object.entries(PROP_LABEL)),
    group(
      'source',
      'Baut auf',
      (e) => e.builds_on ?? [],
      [...items].sort((a, b) => b.used_by.length - a.used_by.length).map((e) => [e.id, names.get(e.id)]),
      { find: 'Quelle finden' },
    ),
    yearFacet,
    group('auth', 'Zugang', (e) => (e.access.auth === 'unknown' ? [] : [e.access.auth]), [
      ['none', 'Ohne Anmeldung'],
      ['api-key', 'Mit API-Key'],
      ['registration', 'Mit Registrierung'],
      ['oauth', 'OAuth'],
    ]),
    group('level', 'Wer es anbietet', (e) => [e.provider.level], Object.entries({ ...LEVEL_LABEL, gemeinde: 'Städte und Gemeinden' }), {
      short: 'Anbieter',
      closed: true,
    }),
    group('format', 'Format', (e) => e.access.formats ?? [], null, { find: 'Format finden', closed: true }),
    group('tag', 'Schlagwort', (e) => e.tags, null, { find: 'Schlagwort finden', closed: true }),
  ].join('\n');
}

// Shown under the search field while nothing is chosen. Each one is simply a set of filters.
function presets(items) {
  const newest = Math.max(...items.map((e) => e.year ?? 0));
  const n = (f) => items.filter(f).length;
  return [
    ['APIs und Daten', 'art=api,data-service', n(isSource)],
    ['Bausteine', 'art=baustein', n((e) => e.reuse)],
    ['Anwendungen', 'art=project', n((e) => shelfOf(e) === 'project')],
    ['APIs ohne Anmeldung', 'art=api&zugang=none', n((e) => e.type === 'api' && e.access.auth === 'none')],
    ['Mit KI-Bezug', 'ki=1', n((e) => e.ai)],
    [`Neu ${newest}`, `jahr=${newest}`, n((e) => e.year === newest)],
    ['Mobilität', 'thema=mobilitaet', n((e) => e.theme === 'mobilitaet')],
  ]
    .filter(([, , count]) => count)
    .map(([label, query, count]) => `<a class="pill" href="?${esc(query)}#katalog">${esc(label)} <span>${num(count)}</span></a>`)
    .join('');
}

export function indexPage(all, resourceCount) {
  // Applications come last: whoever opens the catalog wants to build something first of all.
  const items = [...all.filter((e) => shelfOf(e) !== 'project'), ...all.filter((e) => shelfOf(e) === 'project')];
  const rows = items
    .map(
      (e) => `
    <li class="row" data-id="${e.id}" data-type="${shelfOf(e)}" data-theme="${e.theme}" data-level="${e.provider.level}" data-land="${esc(e.land)}" data-region="${esc(e.region === 'AT' ? '' : (e.region ?? ''))}" data-tags="${esc(e.tags.join(','))}" data-formats="${esc((e.access.formats ?? []).join(','))}" data-auth="${e.access.auth}" data-sources="${(e.builds_on ?? []).join(',')}" data-props="${propsOf(e).join(',')}" data-score="${e.score}" data-year="${e.year ?? ''}" data-used="${e.used_by.length}">
      ${tile(e)}
      <div class="main">
        <h3><a class="name" href="e/${e.id}/">${esc(e.name)}</a>${e.ai ? '<span class="badge">KI</span>' : ''}${e.commercial ? '<span class="badge">kommerziell</span>' : ''}</h3>
        <p class="summary">${esc(e.summary)}</p>
        ${e.reuse?.kind === 'package' ? `<p class="cmd"><code>${esc(e.reuse.command)}</code></p>` : ''}
        <p class="meta"><span>${TYPE_LABEL[shelfOf(e)]}</span><span class="prov">${esc(e.provider.name)}</span>${e.year ? `<span>seit ${e.year}</span>` : ''}${e.status.state === 'live' ? '' : statusBadge(e)}${e.tags
          .slice(0, 3)
          .map((t) => `<a class="tag" href="?tag=${encodeURIComponent(t)}#katalog" data-tag="${esc(t)}">${esc(t)}</a>`)
          .join('')}</p>
      </div>
      ${e.used_by.length ? `<p class="use"><b>${num(e.used_by.length)}</b> ${e.used_by.length === 1 ? 'baut darauf' : 'bauen darauf'}</p>` : ''}
    </li>`,
    )
    .join('');
  const publishers = readJson(join(CATALOG, 'publishers.json'), []).filter((p) => p.level === 'gemeinde' && p.lon).length;
  return page({
    title: `${config.title}: APIs, Daten und Projekte aus Österreich`,
    description:
      'Offener, automatisch gepflegter Katalog für APIs, Datendienste und Projekte mit Österreich-Bezug. Für Menschen durchsuchbar, für Agenten per JSON und MCP abrufbar.',
    root: '',
    active: 'katalog',
    bodyClass: 'home',
    head: '<noscript><style>.facets,.finder,.toolbar .fld{display:none!important}.catalog{display:block}</style></noscript>\n',
    body: `<main id="inhalt">
<section class="hero">
  <div class="heroin">
    <div class="herotext">
      <h1>Womit man in Österreich bauen kann</h1>
      <p class="lede">Öffentliche APIs, offene Daten und die Projekte, die daraus entstehen. Täglich automatisch geprüft.</p>
      ${finder('', 'Deine Gemeinde')}
      <p class="figures"><a href="#katalog"><b>${num(items.length)}</b> Einträge</a><a href="entwickler/#api"><b>${num(resourceCount)}</b> Endpunkte, Ebenen und Datensätze</a><a href="atlas/"><b>${num(publishers)}</b> Gemeinden mit offenen Daten</a></p>
      <p class="newhere">Neu bei KI-Agenten? <a href="einstieg/">Hier anfangen</a></p>
    </div>
    <a class="heromap" href="atlas/" aria-label="Karte öffnen: jede Gemeinde mit offenen Daten als Lichtpunkt">
      <canvas id="lights" width="${MAP.width}" height="${MAP.height}"></canvas>
      <span class="heromapcta">Karte öffnen</span>
    </a>
  </div>
</section>
<div class="finder" id="finder">
  <div class="finderin">
    <div class="findrow">
      <label class="find">${icon('suche')}<span class="sr">Katalog durchsuchen</span><input id="q" type="search" placeholder="z. B. Mobilität API Wien" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" data-search><kbd aria-hidden="true">/</kbd></label>
      <button type="button" class="btn fopen" id="fopen" aria-haspopup="dialog">${icon('filter')}<span>Filter</span><b id="fnum" hidden></b></button>
    </div>
    <div class="strip" id="strip" role="group" aria-label="Filter">
      <div class="presets" id="presets">${presets(items)}</div>
      <div class="live" id="live"></div>
    </div>
  </div>
</div>
<section class="catalog" id="katalog" aria-label="Katalog">
  <dialog class="facets" id="facets" aria-label="Filter">
    <div class="fhead"><h2>Filter</h2><button type="button" class="link" data-reset hidden>Zurücksetzen</button><button type="button" class="iconbtn" id="fclose" aria-label="Schließen">${icon('zu')}</button></div>
    <div class="fscroll">
${facetGroups(items)}
    </div>
    <div class="ffoot"><button type="button" class="btn primary" id="fdone">${num(items.length)} Einträge zeigen</button></div>
  </dialog>
  <div class="results">
    <div class="toolbar">
      <h2 class="count" id="count" aria-live="polite">${num(items.length)} Einträge</h2>
      <p class="views">Siehe auch ${VIEWS.map(([, label, href]) => `<a href="${href}">${label}</a>`).join(' ')}</p>
      <label class="fld"><span>Reihung</span><select id="sort"><option value="">Empfohlen</option><option value="nutzung">Meistgenutzt</option><option value="neu">Neueste</option><option value="name">Name</option></select></label>
      <a class="how" href="ueber/#reihung">So wird gereiht</a>
    </div>
    <p class="notice" id="notice" hidden></p>
    <div class="orthits" id="orte" hidden></div>
    <ol class="list" id="list">${rows}
    </ol>
    <p class="more"><button type="button" class="btn" id="more" hidden>Mehr anzeigen</button></p>
    <div class="empty" id="empty" hidden>
      <h3>Dazu gibt es keinen Eintrag</h3>
      <div id="relax"></div>
      <p>Fehlt etwas? <a href="${esc(config.repo)}/issues/new?template=eintrag.yml">Eintrag vorschlagen</a></p>
    </div>
  </div>
</section>
</main>
<script src="${asset('', 'hero.js')}" defer></script>
<script src="${asset('', 'app.js')}" type="module"></script>
<script src="${asset('', 'ort.js')}" type="module"></script>`,
  });
}
