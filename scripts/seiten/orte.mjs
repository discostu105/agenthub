// The pages under /ort/: what data exists about a municipality and what one can do with it.
// placeData() is the content, also published as api/v1/orte/<code>.json; placePage() and placeIndex() render it.
import { config } from '../config.mjs';
import { viewAt } from '../karte.mjs';
import { asset } from './assets.mjs';
import { LINKS, codeBox, icon, page, section, sub } from './layout.mjs';
import { dateDe, de, esc, num } from './text.mjs';
import { covers, fill, isCity, isDistrict, rowPattern } from '../gemeinden.mjs';
import { figuresOf, standouts } from '../kennzahlen.mjs';
import { near } from '../../mcp/orte.mjs';
import { slugify } from '../lib.mjs';

// geo/places.json writes "St. Pölten" and "Salzburg (Stadt)", the official list "Sankt Pölten" and "Salzburg".
const samePlace = (a, b) => {
  const key = (s) => slugify(s.replace(/ \(Stadt\)$/, '').replace(/^Sankt /, 'St. '));
  return key(a) === key(b);
};
// The municipality an entry of the catalog belongs to.
export const placeOf = (e, places) => (e.place ? places.find((p) => p.state === e.land && samePlace(e.place, p.name)) : undefined);

// Names that exist twice carry the state, so that neither address stands for both.
export function placeSlugs(places) {
  const count = new Map();
  for (const p of places) count.set(slugify(p.name), (count.get(slugify(p.name)) ?? 0) + 1);
  return new Map(places.map((p) => [p.code, count.get(slugify(p.name)) > 1 ? `${slugify(p.name)}-${slugify(p.state)}` : slugify(p.name)]));
}

// The five municipalities of the same state whose population is closest.
export const peersOf = (p, places) =>
  places
    .filter((o) => o.state === p.state && o.code !== p.code && o.code[0] !== '9')
    .sort((a, b) => Math.abs(a.population - p.population) - Math.abs(b.population - p.population) || a.code.localeCompare(b.code))
    .slice(0, 5)
    .map(({ code, name, population }) => ({ code, name, population }));

// Years as people write them: 2004-2019, 2021
export function spans(years) {
  const out = [];
  for (const y of years) {
    const last = out.at(-1);
    if (last && y === last[1] + 1) last[1] = y;
    else out.push([y, y]);
  }
  return out.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ');
}

const sh = (text) => `'${text.replaceAll("'", "'\\''")}'`;
export const commandFor = (url, pattern, headless) =>
  pattern ? `curl -s ${sh(url)} | sed -nE ${headless ? '' : '-e 1p '}-e ${sh(`/${pattern}/p`)}` : `curl -s ${sh(url)}`;

function promptFor(q, p, used, peers, asOf) {
  const list = used
    .map(
      (
        s,
        i,
      ) => `${i + 1}. ${s.name} (${s.years ?? 'laufend'}): ${s.text}${s.station ? ` Nächste Station: ${s.station.name}, ${num(s.station.distance_km)} km entfernt.` : ''}
   ${s.command}${s.note ? `\n   Hinweis: ${s.note}` : ''}`,
    )
    .join('\n');
  return `${q.ask.replaceAll('{name}', p.name)}

Ort: ${p.name}, Gemeindekennziffer ${p.code}, Bezirk ${p.district}, ${p.state}, ${num(p.population)} Einwohner (${asOf.slice(0, 4)})
${q.peers ? `Ähnlich große Gemeinden zum Vergleich: ${peers.map((o) => `${o.name} (${o.code})`).join(', ')}. Tausche dafür Kennziffer oder Namen im Abruf aus.\n` : ''}
Daten:
${list}

Verwende nur Zahlen aus diesen Abrufen und nenne zu jeder Quelle und Jahr. Wenn ein Abruf scheitert oder etwas fehlt, sag es, statt zu schätzen.`;
}

export function placeData(p, { orte, data, definitions, slugs, items, ready }) {
  const own = data.places[p.code] ?? { total: 0, finance: {}, other: [] };
  const sources = definitions.sources
    .filter((s) => covers(s, p, new Set(data.missing[s.id])))
    .map((s) => {
      const url = fill(s, p, orte);
      const station = s.station && near(orte[s.station], p)[0];
      return {
        id: s.id,
        theme: s.theme,
        name: s.name,
        text: s.text,
        years: s.years,
        source: s.entry,
        url,
        size: s.size,
        filter: s.row ? rowPattern(s, p) : undefined,
        command: s.type ? undefined : commandFor(url, s.row && rowPattern(s, p), s.headless),
        station: station ? { name: station.name, distance_km: station.distance_km, altitude_m: station.altitude_m } : undefined,
        note: s.note,
        failing: data.failing[s.id] ? true : undefined,
      };
    });
  const by = new Map(sources.map((s) => [s.id, s]));
  const peers = isDistrict(p) || isCity(p) ? [] : peersOf(p, orte.places);
  const questions = definitions.questions
    .filter((q) => q.needs.every((id) => by.has(id)) && (!q.peers || peers.length))
    .map((q) => ({
      question: q.text,
      sources: q.needs,
      prompt: promptFor(
        q,
        p,
        q.needs.map((id) => by.get(id)),
        peers,
        orte.as_of,
      ),
    }));
  return {
    code: p.code,
    name: p.name,
    district: p.district,
    state: p.state,
    population: p.population,
    population_as_of: orte.as_of,
    lat: p.lat,
    lon: p.lon,
    bbox: p.bbox,
    slug: slugs.get(p.code),
    similar_size: peers,
    figures: ready && figuresOf(p, ready),
    questions,
    sources,
    own_datasets: {
      total: own.total,
      as_of: data.datasets_as_of,
      finance: own.finance,
      other: own.other.map(({ theme, ...d }) => ({
        ...d,
        theme: definitions.categories[theme] ?? 'weiteres',
        url: `https://www.data.gv.at/datasets/${d.id}`,
      })),
    },
    projects: items
      .filter(
        (e) =>
          samePlace(e.place ?? '', p.code[0] === '9' ? 'Wien' : p.name) &&
          e.land === p.state &&
          !isDistrict(p) &&
          ['project', 'product'].includes(e.type),
      )
      .map((e) => ({ id: e.id, name: e.name, summary: e.summary })),
    state_sources: items
      .filter((e) => e.land === p.state && !e.place && ['api', 'data-service'].includes(e.type) && !e.id.startsWith('gemeinden-'))
      .map((e) => ({ id: e.id, name: e.name, summary: e.summary })),
  };
}

const PER_THEME = 12;

const figure = (r, v) => {
  if (v === null || v === undefined) return '–';
  const digits = r.id === 'haushalt' ? 2 : r.unit === '€' ? 0 : 1;
  const text = de(Math.abs(v), digits);
  return `${v < 0 ? '−' : r.id === 'wachstum' && v > 0 ? '+' : ''}${text}${r.unit ? `\u00a0${r.unit}` : ''}`;
};

// Population since 1869: one line, every census can be pointed at or reached with the keyboard.
function curve(d) {
  const points = d.figures.history;
  if (points.length < 3) return '';
  const W = 720,
    H = 190,
    top = 34,
    base = 160,
    left = 8,
    right = 712;
  const max = Math.max(...points.map((p) => p[1])),
    [first, last] = [points[0], points.at(-1)];
  const x = (year) => Math.round((left + ((year - first[0]) / (last[0] - first[0])) * (right - left)) * 10) / 10;
  const y = (n) => Math.round((base - (n / max) * (base - top)) * 10) / 10;
  const anchor = (px) => (px < 60 ? 'start' : px > W - 60 ? 'end' : 'middle');
  const label = (p, cls, down = -12) =>
    `<text class="${cls}" x="${x(p[0])}" y="${y(p[1]) + down}" text-anchor="${anchor(x(p[0]))}">${num(p[1])}</text>`;
  const edges = points.map((p, i) => (i ? (x(points[i - 1][0]) + x(p[0])) / 2 : 0));
  return `<figure class="curve"><figcaption>Einwohner von ${esc(d.name)} seit ${first[0]}</figcaption>
<svg viewBox="0 0 ${W} ${H}" role="group" aria-label="Einwohner seit ${first[0]}: ${first[0]} ${num(first[1])}, ${last[0]} ${num(last[1])}">
<path class="base" d="M${left} ${base}H${right}"/>
<path class="line" d="M${points.map((p) => `${x(p[0])} ${y(p[1])}`).join('L')}"/>
<circle class="end" cx="${x(last[0])}" cy="${y(last[1])}" r="4.5"/>
<g class="ends">${label(first, '', y(points[2][1]) < y(first[1]) - 3 && base - y(first[1]) > 30 ? 24 : -12)}${label(last, '')}<text class="year" x="${left}" y="${H - 10}">${first[0]}</text><text class="year" x="${right}" y="${H - 10}" text-anchor="end">${last[0]}</text></g>
${points.map((p, i) => `<g class="pt" tabindex="0" role="img" aria-label="${p[0]}: ${num(p[1])} Einwohner"><rect x="${edges[i]}" y="0" width="${Math.round(((edges[i + 1] ?? W) - edges[i]) * 10) / 10}" height="${H}"/><path d="M${x(p[0])} ${y(p[1])}V${base}"/><circle cx="${x(p[0])}" cy="${y(p[1])}" r="4.5"/>${label(p, 'n')}<text class="year" x="${x(p[0])}" y="${H - 10}" text-anchor="${anchor(x(p[0]))}">${p[0]}</text></g>`).join('\n')}
</svg></figure>`;
}

function glance(d) {
  const { rows, columns } = d.figures;
  const vienna = d.code[0] === '9';
  const special = standouts(rows);
  const others = vienna ? 'Wiener Bezirke' : `Gemeinden in ${esc(d.state)}`;
  const debt = rows.find((r) => r.id === 'schulden');
  const shares = rows.find((r) => r.id === 'unter15');
  const notes = [
    `Quelle: Statistik Austria.${shares ? ` Anteile vom Oktober ${shares.year}.` : ''}`,
    shares &&
      columns.length &&
      `Die Werte für ${columns.map((c) => (c.key === 'district' ? 'den Bezirk' : c.key === 'austria' ? 'Österreich' : vienna ? 'Wien' : 'das Land')).join(' und ')} sind aus den Gemeinden berechnet, Abweichungen von einem Zehntel sind möglich.`,
    rows.some((r) => r.id === 'auspendler') &&
      (vienna ? 'Auspendler arbeiten außerhalb von Wien.' : 'Auspendler arbeiten in einer anderen Gemeinde.'),
    debt &&
      `Schulden vom Ende des Jahres ${debt.year}, neuere gibt es nicht als offene Daten für Programme.${d.code === '90001' ? ' Wien ist auch Bundesland, der Vergleich mit Gemeinden hinkt daher.' : ' Schulden ausgelagerter Betriebe sind nicht enthalten.'}`,
    d.figures.history.length && '1939 wurden Soldaten am Standort gezählt, der Wert kann aus der Reihe fallen.',
  ].filter(Boolean);
  return `${special.length ? `<ul class="special">${special.map((s) => `<li><b>${esc(s.label)}:</b> ${s.more ? 'höherer' : 'niedrigerer'} Wert als in ${s.share === 1 ? 'allen anderen' : `${Math.floor(s.share * 100)} % der`} ${s.share === 1 && vienna ? 'Wiener Bezirken' : others}</li>`).join('')}</ul>` : ''}
${
  rows.length
    ? `<table class="tbl key"><thead><tr><th scope="col"><span class="sr">Kennzahl</span></th><th scope="col" class="n own">${d.name.length > 9 ? 'Ort' : esc(d.name)}</th>${columns.map((c) => `<th scope="col" class="n">${c.label}</th>`).join('')}</tr></thead>
<tbody>${rows.map((r) => `<tr><th scope="row">${esc(r.label).replace('österreichische Staatsbürgerschaft', 'österrei&shy;chische Staats&shy;bürger&shy;schaft').replace('Hochschule', 'Hoch&shy;schule')}${r.sub || r.id === 'schulden' ? `<span class="sub">${esc(r.sub ?? String(r.year))}</span>` : ''}</th><td class="n own">${figure(r, r.value)}</td>${columns.map((c) => `<td class="n">${figure(r, r[c.key])}</td>`).join('')}</tr>`).join('')}</tbody></table>`
    : ''
}
${curve(d)}
<p class="note">${notes.join(' ')}</p>`;
}

// h: the helpers of the site (build.mjs)
export function placePage(d, { definitions, names, twins, viennaSlug }) {
  const root = '../../';
  const vienna = d.code[0] === '9';
  const district = isDistrict(d);
  const { finance, other, total } = d.own_datasets;
  const financeOnly = total > 0 && !other.length;
  const entry = (id) => `<a href="${root}e/${id}/">${esc(names.get(id) ?? id)}</a>`;

  const source = (s) => `<details class="src">
<summary><b>${esc(s.name)}</b>${s.years ? `<span>${esc(s.years)}</span>` : ''}</summary>
<p>${esc(s.text)}${s.station ? ` Die Station ist ${esc(s.station.name)}, ${num(s.station.distance_km)} km entfernt auf ${num(s.station.altitude_m)} m.` : ''}</p>
${s.failing ? '<p class="warn">Bei der letzten Prüfung hat dieser Abruf nicht funktioniert.</p>' : ''}
${s.command ? codeBox(s.filter ? `Nur die Zeilen zu ${esc(d.name)}${s.size ? `, lädt ${esc(s.size)}` : ''}` : 'Abruf', s.command) : ''}
${s.note ? `<p>${esc(s.note)}</p>` : ''}
<p class="from">${s.filter ? `<a href="${esc(s.url)}" rel="noopener">Ganze Datei</a>` : `<a href="${esc(s.url)}" rel="noopener">Im Browser öffnen</a>`} Quelle: ${entry(s.source)}</p>
</details>`;

  const search = (q) => `https://www.data.gv.at/datasets?locale=de&query=${encodeURIComponent(q)}`;
  const money = [
    ['result', 'Rechnungsabschluss', 'Rechnungsabschlüsse'],
    ['plan', 'Voranschlag', 'Voranschläge'],
  ].flatMap(([key, one, many]) => {
    const f = finance[key];
    return f?.live.length
      ? [`<li><a href="${esc(search(`${one} ${d.name}`))}" rel="noopener">${many}</a> <span>${spans(f.live)}</span></li>`]
      : [];
  });
  const dataset = (x) =>
    `<li><a href="${esc(x.url)}" rel="noopener">${esc(x.title)}</a> <span>${x.n ? `${x.from}–${x.to}, ${x.n} Datensätze` : `geändert ${dateDe(x.modified)}`}</span></li>`;
  const theme = (t) => {
    const wide = d.sources.filter((s) => s.theme === t.id),
      mine = other.filter((x) => x.theme === t.id);
    const rows = [...(t.id === 'geld' ? money : []), ...mine.map(dataset)];
    if (!wide.length && !rows.length) return '';
    const shown = rows.slice(0, PER_THEME),
      rest = rows.slice(PER_THEME, 200);
    return `<h3>${esc(t.label)}</h3>
${wide.map(source).join('\n')}
${
  rows.length
    ? `<p class="mine">Von der Gemeinde selbst</p>
<ul class="own">${shown.join('')}</ul>
${rest.length ? `<details class="rest"><summary>${num(rows.length - PER_THEME)} weitere</summary><ul class="own">${rest.join('')}</ul>${rows.length > PER_THEME + 200 ? `<p><a href="${root}api/v1/orte/${d.code}.json">Alle ${num(rows.length)} als JSON</a></p>` : ''}</details>` : ''}
${t.id === 'geld' && money.length ? '<p>Rechnungsabschlüsse und Voranschläge liegen auf offenerhaushalt.at. Im Browser lassen sie sich herunterladen, Programme weist die Seite ab.</p>' : ''}`
    : ''
}`;
  };

  const dead = [...new Set([...(finance.result?.dead ?? []), ...(finance.plan?.dead ?? [])])].sort();
  const gaps = [
    district &&
      `Die Stadt Wien veröffentlicht ihre Daten für alle Bezirke gemeinsam. Sie stehen auf der <a href="../${viennaSlug}/">Seite für Wien</a>.`,
    !district && !total && 'Auf data.gv.at ist kein Datensatz dieser Gemeinde zu finden.',
    twins && `Es gibt zwei Gemeinden namens ${esc(d.name)}. Datensätze, bei denen nicht klar ist, welche gemeint ist, fehlen hier.`,
    financeOnly &&
      'Die Gemeinde veröffentlicht auf data.gv.at nur ihre Finanzen. Protokolle, Baustellen, Müllabfuhr oder Spielplätze sind dort nicht zu finden.',
    dead.length &&
      `Budgets aus ${spans(dead)} sind auf data.gv.at verzeichnet, der Server mit den Dateien existiert aber <a href="${root}tote-links/">nicht mehr</a>.${d.sources.some((s) => s.id === 'haushalt') ? ' Die Summen bis 2019 hat die Statistik Austria, siehe „Einnahmen, Ausgaben und Schulden“.' : ''}`,
    !d.sources.some((s) => s.id === 'schueler') && 'Die Schulstatistik kennt hier keine Schule.',
  ].filter(Boolean);

  const lede = `${num(d.population)} Einwohner${vienna ? '' : `, Bezirk ${esc(d.district)}`}. ${district ? '' : total ? `Die Gemeinde selbst veröffentlicht ${total === 1 ? 'einen Datensatz' : `${num(total)} Datensätze`}${financeOnly ? ', alle zu ihren Finanzen' : ''}. ` : ''}${d.sources.length} österreichweite Quellen haben Daten über den Ort.`;
  const list = (xs) =>
    `<ul class="watched">${xs.map((e) => `<li><a href="${root}e/${e.id}/">${esc(e.name)}</a><span>${esc(e.summary)}</span></li>`).join('')}</ul>`;
  const key = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
  return page({
    title: `${d.name}: offene Daten zur Gemeinde | ${config.title}`,
    description: `Welche offenen Daten es über ${d.name} (${d.state}) gibt und was man damit herausfinden kann, mit fertigen Abrufen und Fragen für KI-Assistenten.`,
    root,
    active: 'ort',
    body: sub({
      root,
      crumbs: `<a href="../">Orte</a><a href="../#${slugify(d.state)}">${esc(d.state)}</a>`,
      title: esc(d.name),
      lede,
      links: LINKS([
        ['Was kann ich fragen?', '#fragen'],
        ['Welche Daten gibt es?', '#daten'],
        ...(district ? [] : [['Auf der Karte', `${root}atlas/?ort=${d.slug}`]]),
        ['Alles als JSON', `${root}api/v1/orte/${d.code}.json`],
      ]),
      view: viewAt(d),
      cls: 'place',
      body: `${d.figures ? section('ueberblick', 'Auf einen Blick', glance(d)) : ''}
${
  d.questions.length
    ? section(
        'fragen',
        'Was du herausfinden kannst',
        `<p>Jede Frage enthält einen fertigen Auftrag mit den richtigen Abrufen für ${esc(d.name)}. Kopiere ihn in einen KI-Assistenten, der Daten aus dem Internet laden darf.</p>
${d.questions.map((q, i) => `<details class="src ask"${i ? '' : ' open'}><summary><b>${esc(q.question)}</b></summary>${codeBox('Auftrag', q.prompt)}</details>`).join('\n')}`,
      )
    : ''
}
${section('daten', 'Welche Daten es gibt', definitions.themes.map(theme).filter(Boolean).join('\n'))}
${gaps.length ? section('luecken', 'Was fehlt', `<ul>${gaps.map((g) => `<li>${g}</li>`).join('')}</ul>`) : ''}
${d.projects.length ? section('projekte', 'Schon gebaut', list(d.projects)) : ''}
${d.state_sources.length ? section('land', vienna ? 'Quellen der Stadt' : `Quellen für ${esc(d.state)}`, `<p>Sie gelten für das ganze Land und enthalten oft auch Daten zu ${esc(d.name)}.</p>${list(d.state_sources)}`) : ''}
${section('schluessel', 'Kennungen', `<dl class="facts plain">${key('Kennziffer', `<code>${d.code}</code>`)}${key('Mittelpunkt', `<code>${d.lat}, ${d.lon}</code> Breite, Länge`)}${key('Ausschnitt', `<code>${d.bbox.join(', ')}</code> West, Süd, Ost, Nord`)}</dl>`)}`,
    }),
  });
}

export const finder = (root, label) => `<form class="ortfind" action="${root}ort/" method="get" role="search" data-root="${root}">
  <label class="find">${icon('suche')}<span class="sr">${label}</span><input name="q" type="search" placeholder="${label}" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="false" aria-controls="orttreffer" aria-autocomplete="list"></label>
  <ul id="orttreffer" role="listbox" aria-label="Orte" hidden></ul>
</form>`;

export function placeIndex(places, slugs) {
  const states = [...new Set(places.map((p) => p.state))];
  const link = (p) => `<a href="${slugs.get(p.code)}/">${esc(p.name)}</a>`;
  const inState = (state) => {
    const mine = places.filter((p) => p.state === state);
    const districts = [...new Set(mine.map((p) => p.district))];
    return districts
      .map((name) => {
        const list = mine.filter((p) => p.district === name);
        return `<details class="src"><summary><b>${esc(name)}</b><span>${num(list.length)}</span></summary><p class="towns">${list
          .sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true }))
          .map(link)
          .join(' ')}</p></details>`;
      })
      .join('\n');
  };
  return page({
    title: `Offene Daten zu deiner Gemeinde | ${config.title}`,
    description: 'Für jede Gemeinde Österreichs: welche offenen Daten es gibt und was man damit herausfinden kann.',
    root: '../',
    active: 'ort',
    body: sub({
      root: '../',
      title: 'Was gibt es über deine Gemeinde?',
      lede: 'Für jede Gemeinde Österreichs und jeden Wiener Bezirk: welche offenen Daten es gibt, was fehlt und welche Fragen man damit beantworten kann.',
      links: LINKS([['Auf der Karte suchen', '../atlas/']]),
      cls: 'place',
      body: `${section('suche', 'Ort suchen', finder('../', 'Name der Gemeinde'))}
${states.map((s) => section(slugify(s), esc(s), inState(s))).join('\n')}
<script src="${asset('../', 'ort.js')}" type="module"></script>`,
    }),
  });
}
