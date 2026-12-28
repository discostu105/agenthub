// The page of a single entry under /e/<id>/.
import { config } from '../config.mjs';
import { viewOf } from '../karte.mjs';
import { AUTH_LABEL, TYPE_LABEL, isSource, shelfOf, themeColor, themeLabel, watchedFor } from '../katalog.mjs';
import { OSM_LABEL } from '../osm.mjs';
import { changesSection } from './aenderungen.mjs';
import { asset } from './assets.mjs';
import { badgeSection } from './badge.mjs';
import { blocksFor, useSection } from './bausteine.mjs';
import { LINKS, builders, codeBox, icon, mark, page, statusBadge, sub, tile } from './layout.mjs';
import { dateDe, esc, num } from './text.mjs';

const EVIDENCE_LABEL = {
  official: ['Der Anbieter beschreibt sie selbst', 'Beschreibung des Anbieters'],
  'open-data': ['Sie ist als offener Datensatz gemeldet', 'Eintrag im Datenkatalog'],
  code: ['Öffentlicher Code verwendet sie', 'Code ansehen'],
  response: ['Sie antwortet auf unseren Testaufruf', 'Antwort ansehen'],
};

// Plain addresses in a note become links; those with {placeholders} stay text.
const linked = (text) =>
  esc(text).replace(/https:\/\/[^\s{}]+[^\s{}.,](?![^\s]*\{)/g, (url) => `<a href="${url}" rel="noopener">${url}</a>`);

// How to call the API: address, example, a real answer, documentation and how the catalog knows about it.
function apiSection(e) {
  const { endpoint, test, note, docs_note: docsNote, evidence } = e.api;
  const link = (url, label) => `<a href="${esc(url)}" rel="noopener">${label}</a>`;
  const docs = [e.urls.docs && link(e.urls.docs, 'Dokumentation'), e.urls.spec && link(e.urls.spec, 'Spezifikation')]
    .filter(Boolean)
    .join(', ');
  const [why, whyLink] = EVIDENCE_LABEL[evidence.kind];
  const source = evidence.url ?? (evidence.kind === 'response' ? test : null);
  const row = (label, value) => (value ? `<div><dt>${label}</dt><dd>${value}</dd></div>` : '');
  return `<section class="call" id="aufruf"><h2>So rufst du die API auf</h2>
<dl class="facts plain">
${row('Adresse', endpoint && `<code>${esc(endpoint)}</code>`)}
${row('Zugang', AUTH_LABEL[e.access.auth])}
${row('Doku', [docs, linked(docsNote ?? '')].filter(Boolean).join('. '))}
${row('Beleg', `${why}${source ? `: ${link(source, whyLink)}` : ''}`)}
</dl>
${note ? `<p>${linked(note)}</p>` : ''}
${e.example ? codeBox('Beispielaufruf', e.example) : ''}
${
  e.sample
    ? `${codeBox(`Echte Antwort${e.sample.cut ? ' (Anfang)' : ''}`, `${e.sample.text}${e.sample.cut ? '\n…' : ''}`, 'answer')}
<p class="stamp">${e.sample.format}, abgerufen am ${dateDe(e.sample.fetched)}. ${link(e.sample.url, 'Ganze Antwort ansehen')}</p>`
    : ''
}
</section>`;
}

// Tested calls with their parameters and the traps, from catalog/recipes/.
function recipesSection(e) {
  if (!e.calls?.length) return '';
  const list = (rows) =>
    `<dl class="facts plain fields">${rows.map(([k, v]) => `<div><dt><code>${esc(k)}</code></dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`;
  const tested = (c) =>
    c.works === undefined
      ? ''
      : `<p class="stamp">${c.works ? `Funktioniert, zuletzt getestet am ${dateDe(c.tested)}.` : `Beim letzten Test am ${dateDe(c.tested)} fehlgeschlagen: ${esc(c.problem)}.`}</p>`;
  return `<section class="call" id="abfragen"><h2>Fertige Abfragen</h2>
${e.calls
  .map((c) => {
    const params = Object.entries(c.params ?? {}).map(([k, p]) => [k, `${p.hint}${p.values ? ` Möglich: ${p.values.join(', ')}.` : ''}`]);
    return `<h3>${esc(c.name)}</h3>
${codeBox('Aufruf', c.method === 'POST' ? `curl -X POST -H "content-type: application/json" "${c.example_url}" -d '${c.example_body}'` : `curl "${c.example_url}"`)}
${params.length ? `<h4>Angaben</h4>${list(params)}` : ''}
<h4>Antwort</h4>${list(Object.entries(c.returns))}
${tested(c)}`;
  })
  .join('\n')}
${e.pitfalls.length ? `<h3>Worauf man achten muss</h3><ul>${e.pitfalls.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
<p><a href="anleitung.md">Anleitung als Markdown</a>, zum Beispiel für einen KI-Agenten</p>
</section>`;
}

// What an entry builds on (left) and what builds on it (right), joined by lines in the colour of the source.
const ROW = 3.75;

function relations(e, byId) {
  const sorted = (ids) => [...ids].map((id) => byId.get(id)).sort((a, b) => b.score - a.score);
  const from = sorted(e.builds_on ?? []),
    to = sorted(e.used_by);
  if (!from.length && !to.length) return '';
  const shown = to.length > 6 ? to.slice(0, 5) : to,
    more = to.length - shown.length;
  const node = (o) => `<li><a href="../${o.id}/">${mark(o)}<b>${esc(o.name)}</b><span>${TYPE_LABEL[shelfOf(o)]}</span></a></li>`;
  const height = Math.max(from.length, shown.length + (more ? 1 : 0)) * ROW,
    mid = height / 2;
  const lines = (list, count, flip) =>
    `<svg class="rlines" viewBox="0 0 100 ${height}" preserveAspectRatio="none" aria-hidden="true">${Array.from(
      { length: count },
      (_, i) => {
        const y = mid + (i - (count - 1) / 2) * ROW,
          [a, b] = flip ? [mid, y] : [y, mid];
        return `<path style="--c:${themeColor((flip ? e : list[i]).theme)}" d="M0 ${a}C50 ${a} 50 ${b} 100 ${b}"/>`;
      },
    ).join('')}</svg>`;
  const title = from.length && to.length ? 'Worauf es aufbaut und was daraus entstand' : to.length ? builders(to.length) : 'Baut auf';
  return `<section class="rels"${to.length ? ' id="nutzer"' : ''}><h2>${title}</h2>
<div class="rel" style="--h:${height}rem">
${from.length ? `<ul class="rfrom" aria-label="Baut auf">${from.map(node).join('')}</ul>${lines(from, from.length, false)}` : ''}
<p class="rself">${tile(e)}<b>${esc(e.name)}</b></p>
${to.length ? `${lines(to, shown.length + (more ? 1 : 0), true)}<ul class="rto" aria-label="${builders(to.length)}">${shown.map(node).join('')}${more ? `<li class="rmore"><a href="../../?quelle=${e.id}#katalog">${num(more)} weitere im Katalog</a></li>` : ''}</ul>` : ''}
</div>
<p class="allin"><a href="../../atlas/?e=${e.id}&amp;focus=1">Verknüpfungen auf der Karte ansehen</a></p>
</section>`;
}

export function entryPage(e, byId, items, changeLog, town, pageOf) {
  const card = (id) => {
    const o = byId.get(id);
    return `<li><a href="../${id}/">${mark(o)}<b>${esc(o.name)}</b><span>${TYPE_LABEL[shelfOf(o)]}, ${esc(o.provider.name)}</span></a></li>`;
  };
  const fact = (label, value) => (value ? `<div><dt>${label}</dt><dd>${value}</dd></div>` : '');
  const links = (
    e.type === 'api'
      ? [
          ['API-Doku', e.urls.docs],
          ['Spezifikation', e.urls.spec],
          ['API testen', e.api?.test],
          ['Website', e.urls.home],
          ['Quellcode', e.urls.repo],
        ]
      : [
          ['Website', e.urls.home],
          ['Dokumentation', e.urls.docs],
          ['Spezifikation', e.urls.spec],
          ['Quellcode', e.urls.repo],
        ]
  )
    .filter(([, url]) => url)
    .map(([label, url]) => [label, url, ' rel="noopener"']);
  if (town) links.push([`Alles über ${esc(town.name)}`, `../../ort/${town.slug}/`]);
  const checked = e.status.checked ? `, geprüft am ${dateDe(e.status.checked)}` : '';
  const related = new Set([e.id, ...(e.builds_on ?? []), ...e.used_by]);
  const base = e.builds_on?.[0];
  const filtered = (param, value, label) => `<a href="../../?${param}=${encodeURIComponent(value)}#katalog">${esc(label)}</a>`;
  const similar = items
    .filter((o) => !related.has(o.id) && o.theme === e.theme && shelfOf(o) === shelfOf(e))
    .sort((a, b) => (b.builds_on?.[0] === base && base ? 1 : 0) - (a.builds_on?.[0] === base && base ? 1 : 0) || b.score - a.score)
    .slice(0, 4);
  const LEVEL_ONE = {
    eu: 'EU',
    bund: 'Bund',
    land: 'Land',
    gemeinde: 'Stadt oder Gemeinde',
    forschung: 'Forschung',
    community: 'Community',
    unternehmen: 'Unternehmen',
  };
  return page({
    title: `${e.name} | ${config.title}`,
    description: e.summary,
    root: '../../',
    head: watchedFor(e, byId).length
      ? `<link rel="alternate" type="application/atom+xml" href="../../feeds/${e.id}.xml" title="Änderungen an den Quellen von ${esc(e.name)}">\n`
      : '',
    body: `${sub({
      root: '../../',
      cls: 'detail',
      view: viewOf(e),
      crumbs: `<a href="../../#katalog">Katalog</a> ${filtered('thema', e.theme, themeLabel(e.theme))}`,
      tile: tile(e),
      title: esc(e.name),
      lede: esc(e.summary),
      links: LINKS(links),
      body: `<aside class="dside" aria-label="Eckdaten">
<dl class="facts">
  ${fact('Status', `${statusBadge(e)}${checked}${e.status.moved_to ? `. <a href="${esc(e.status.moved_to)}" rel="noopener nofollow">Ziel der Weiterleitung</a>` : ''}${e.hand_checked && e.status.state === 'blocked' ? `. Unser Prüfrechner bekommt keine Verbindung, von Österreich aus hat die Adresse am ${dateDe(e.hand_checked)} geantwortet` : ''}`)}
  ${fact('Anbieter', esc(e.provider.name))}
  ${fact('Ebene', filtered('ebene', e.provider.level, LEVEL_ONE[e.provider.level]))}
  ${fact('Art', filtered('art', shelfOf(e), TYPE_LABEL[shelfOf(e)]) + (e.commercial ? ', kommerzielles Angebot' : '') + (e.ai ? ', mit KI-Bezug' : ''))}
  ${fact('Zugang', e.access.auth === 'unknown' ? '' : filtered('zugang', e.access.auth, AUTH_LABEL[e.access.auth]))}
  ${fact('Lizenz', esc(e.access.license ?? e.metrics?.license ?? (isSource(e) ? 'keine gefunden, vor der Nutzung beim Anbieter fragen' : '')))}
  ${fact('OpenStreetMap', e.osm ? `${OSM_LABEL[e.osm.state]}${['yes', 'partial'].includes(e.osm.state) ? ` (<a href="${esc(e.osm.proof)}" rel="noopener">Beleg</a>)` : ''}. ${e.osm.note ? `${esc(e.osm.note)} ` : ''}${e.osm.list_changed ? 'Die Liste im OSM-Wiki hat sich seither geändert. ' : ''}<a class="why" href="../../ueber/#osm">Was das heißt</a>` : '')}
  ${fact('Formate', (e.access.formats ?? []).map((f) => filtered('format', f, f)).join(', '))}
  ${fact('Region', e.region ? filtered('region', e.land, e.region === 'AT' ? 'Österreichweit' : e.region) : '')}
  ${fact('Seit', e.year ?? '')}
  ${fact('GitHub', e.metrics ? `${num(e.metrics.stars)} Sterne` : '')}
  ${fact('Inhalte', e.resources.length ? `<a href="#inhalte">${kindSummary(e.resources)}</a>` : '')}
  ${fact('Reihung', `${e.score} von 100 <a class="why" href="../../ueber/#reihung">Wie das entsteht</a>`)}
  ${fact('Schlagwörter', e.tags.map((t) => filtered('tag', t, t)).join(', '))}
</dl>
</aside>
${e.api ? apiSection(e) : ''}
<div class="dmain">
${useSection(e)}
${!e.api && e.example ? codeBox('Beispielaufruf', e.example) : ''}
${recipesSection(e)}
${blocksFor(e, byId)}
${relations(e, byId)}
${resourcesSection(e, pageOf)}
${changesSection(e, byId, changeLog.events)}
${similar.length ? `<h2>Ähnliche Einträge</h2><ul class="cards">${similar.map((o) => card(o.id)).join('')}</ul>` : ''}
${badgeSection(e, byId)}
<p class="note">${e.provenance.generated === 'llm' ? 'Diese Beschreibung wurde automatisch erstellt. ' : ''}${e.provenance.source === 'datagvat' ? 'Beschreibung übernommen aus der Meldung auf data.gv.at. ' : ''}Aufgenommen am ${dateDe(e.provenance.added)}.
<a href="../../api/v1/entries/${e.id}.json">Eintrag als JSON</a> <a href="${esc(config.repo)}/issues/new">Fehler melden</a></p>
</div>`,
    })}
${e.resources.length ? `<script src="${asset('../../', 'detail.js')}" type="module"></script>` : ''}`,
  });
}

const KIND_LABEL = {
  endpoint: ['Endpunkt', 'Endpunkte'],
  layer: ['Ebene', 'Ebenen'],
  dataset: ['Datensatz', 'Datensätze'],
  table: ['Tabelle', 'Tabellen'],
  page: ['Themenseite', 'Themenseiten'],
  publication: ['Publikation', 'Publikationen'],
  map: ['Karte', 'Karten'],
  publisher: ['Herausgeber', 'Herausgeber'],
};

export function kindSummary(resources) {
  const counts = {};
  for (const r of resources) counts[r.kind] = (counts[r.kind] ?? 0) + 1;
  return Object.entries(counts)
    .map(([kind, n]) => `${n} ${KIND_LABEL[kind][n === 1 ? 0 : 1]}`)
    .join(', ');
}

// The individual endpoints, layers or datasets a source describes itself with. All text here comes from the source and is escaped.
function resourcesSection(e, pageOf) {
  const rs = e.resources;
  if (!rs.length) return '';
  const items = rs
    .map((r) => {
      const label = esc(r.title || r.name);
      const town = r.kind === 'publisher' ? pageOf?.(r.name) : null;
      const meta = [(r.formats ?? []).join(', '), r.updated ? `aktualisiert ${dateDe(r.updated)}` : ''].filter(Boolean).join(', ');
      return `<li data-text="${esc([r.name, r.title, r.description].filter(Boolean).join(' ').toLowerCase())}">
      <span class="rtitle">${town ? `<a href="../../ort/${town}/">${label}</a>` : r.url ? `<a href="${esc(r.url)}" rel="noopener">${label}</a>` : label}</span>
      ${r.title && r.name && !['dataset', 'publisher', 'page', 'publication'].includes(r.kind) ? `<code>${esc(r.name)}</code>` : ''}
      ${r.description && r.description !== r.title ? `<p>${town && r.url ? `<a href="${esc(r.url)}" rel="noopener">${esc(r.description)}</a>` : esc(r.description)}</p>` : ''}
      ${meta ? `<span class="rmeta">${esc(meta)}</span>` : ''}
    </li>`;
    })
    .join('\n');
  return `<h2 id="inhalte">Was es hier gibt</h2>
<p class="rcount"><span id="rcount">${kindSummary(rs)}</span>, automatisch aus der Selbstbeschreibung der Quelle gelesen am ${dateDe(e.resources_fetched)}.</p>
${rs.length > 12 ? `<label class="find small">${icon('suche')}<span class="sr">Inhalte durchsuchen</span><input id="rq" type="search" placeholder="Inhalte durchsuchen" autocomplete="off"></label>` : ''}
<ul class="resources" id="resources">${items}</ul>
<p class="more"><button type="button" class="btn" id="rall" hidden></button></p>
<p class="empty" id="rempty" hidden>Kein Inhalt passt zu dieser Suche.</p>`;
}
