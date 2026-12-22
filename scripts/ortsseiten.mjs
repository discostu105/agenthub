// The pages under /ort/: what data exists about a municipality and what one can do with it.
// placeData() is the content, also published as api/v1/orte/<code>.json; placePage() and placeIndex() render it.
import { covers, fill, rowPattern } from './gemeinden.mjs';
import { near } from '../mcp/orte.mjs';
import { slugify } from './lib.mjs';

const de = (n) => n.toLocaleString('de-AT');
// geo/places.json writes "St. Pölten" and "Salzburg (Stadt)", the official list "Sankt Pölten" and "Salzburg".
const samePlace = (a, b) => { const key = (s) => slugify(s.replace(/ \(Stadt\)$/, '').replace(/^Sankt /, 'St. ')); return key(a) === key(b); };
// The municipality an entry of the catalog belongs to.
export const placeOf = (e, places) => (e.place ? places.find((p) => p.state === e.land && samePlace(e.place, p.name)) : undefined);
const isDistrict = (p) => p.code[0] === '9' && p.code !== '90001';

// Names that exist twice carry the state, so that neither address stands for both.
export function placeSlugs(places) {
  const count = new Map();
  for (const p of places) count.set(slugify(p.name), (count.get(slugify(p.name)) ?? 0) + 1);
  return new Map(places.map((p) => [p.code, count.get(slugify(p.name)) > 1 ? `${slugify(p.name)}-${slugify(p.state)}` : slugify(p.name)]));
}

// The five municipalities of the same state whose population is closest.
export const peersOf = (p, places) => places
  .filter((o) => o.state === p.state && o.code !== p.code && o.code[0] !== '9')
  .sort((a, b) => Math.abs(a.population - p.population) - Math.abs(b.population - p.population) || a.code.localeCompare(b.code))
  .slice(0, 5).map(({ code, name, population }) => ({ code, name, population }));

// Years as people write them: 2004-2019, 2021
export function spans(years) {
  const out = [];
  for (const y of years) { const last = out.at(-1); if (last && y === last[1] + 1) last[1] = y; else out.push([y, y]); }
  return out.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ');
}

const sh = (text) => `'${text.replaceAll("'", "'\\''")}'`;
export const commandFor = (url, pattern) => (pattern ? `curl -s ${sh(url)} | sed -nE -e 1p -e ${sh(`/${pattern}/p`)}` : `curl -s ${sh(url)}`);

function promptFor(q, p, used, peers, asOf) {
  const list = used.map((s, i) => `${i + 1}. ${s.name} (${s.years ?? 'laufend'}): ${s.text}
   ${s.command}${s.note ? `\n   Hinweis: ${s.note}` : ''}`).join('\n');
  return `${q.ask.replaceAll('{name}', p.name)}

Ort: ${p.name}, Gemeindekennziffer ${p.code}, Bezirk ${p.district}, ${p.state}, ${de(p.population)} Einwohner (${asOf.slice(0, 4)})
${q.peers ? `Ähnlich große Gemeinden zum Vergleich: ${peers.map((o) => `${o.name} (${o.code})`).join(', ')}. Tausche dafür Kennziffer oder Namen im Abruf aus.\n` : ''}
Daten:
${list}

Verwende nur Zahlen aus diesen Abrufen und nenne zu jeder Quelle und Jahr. Wenn ein Abruf scheitert oder etwas fehlt, sag es, statt zu schätzen.`;
}

export function placeData(p, { orte, data, definitions, slugs, items }) {
  const own = data.places[p.code] ?? { total: 0, finance: {}, other: [] };
  const sources = definitions.sources.filter((s) => covers(s, p, new Set(data.missing[s.id]))).map((s) => {
    const url = fill(s, p, orte);
    const station = s.station && near(orte[s.station], p)[0];
    return {
      id: s.id, theme: s.theme, name: s.name, text: s.text, years: s.years, source: s.entry, url, size: s.size,
      filter: s.row ? rowPattern(s, p) : undefined, command: s.type ? undefined : commandFor(url, s.row && rowPattern(s, p)),
      station: station ? { name: station.name, distance_km: station.distance_km, altitude_m: station.altitude_m } : undefined,
      note: s.note, failing: data.failing[s.id] ? true : undefined,
    };
  });
  const by = new Map(sources.map((s) => [s.id, s]));
  const peers = isDistrict(p) || p.code === '90001' ? [] : peersOf(p, orte.places);
  const questions = definitions.questions.filter((q) => q.needs.every((id) => by.has(id)) && (!q.peers || peers.length))
    .map((q) => ({ question: q.text, sources: q.needs, prompt: promptFor(q, p, q.needs.map((id) => by.get(id)), peers, orte.as_of) }));
  return {
    code: p.code, name: p.name, district: p.district, state: p.state, population: p.population, population_as_of: orte.as_of,
    lat: p.lat, lon: p.lon, bbox: p.bbox, slug: slugs.get(p.code), similar_size: peers,
    questions, sources,
    own_datasets: {
      total: own.total, as_of: data.datasets_as_of, finance: own.finance,
      other: own.other.map(({ theme, ...d }) => ({ ...d, theme: definitions.categories[theme] ?? 'weiteres', url: `https://www.data.gv.at/datasets/${d.id}` })),
    },
    projects: items.filter((e) => samePlace(e.place ?? '', p.code[0] === '9' ? 'Wien' : p.name) && e.land === p.state && !isDistrict(p) && ['project', 'product'].includes(e.type)).map((e) => ({ id: e.id, name: e.name, summary: e.summary })),
    state_sources: items.filter((e) => e.land === p.state && !e.place && ['api', 'data-service'].includes(e.type) && !e.id.startsWith('gemeinden-')).map((e) => ({ id: e.id, name: e.name, summary: e.summary })),
  };
}

const PER_THEME = 12;

// h: the helpers of the site (build.mjs)
export function placePage(d, { h, definitions, names, twins, viennaSlug }) {
  const { esc, section, codeBox, LINKS } = h;
  const root = '../../';
  const vienna = d.code[0] === '9';
  const district = isDistrict(d);
  const { finance, other, total } = d.own_datasets;
  const financeOnly = total > 0 && !other.length;
  const entry = (id) => `<a href="${root}e/${id}/">${esc(names.get(id) ?? id)}</a>`;

  const source = (s) => `<details class="src">
<summary><b>${esc(s.name)}</b>${s.years ? `<span>${esc(s.years)}</span>` : ''}</summary>
<p>${esc(s.text)}${s.station ? ` Die Station ist ${esc(s.station.name)}, ${s.station.distance_km.toLocaleString('de-AT')} km entfernt auf ${de(s.station.altitude_m)} m.` : ''}</p>
${s.failing ? '<p class="warn">Bei der letzten Prüfung hat dieser Abruf nicht funktioniert.</p>' : ''}
${s.command ? codeBox(s.filter ? `Nur die Zeilen zu ${esc(d.name)}${s.size ? `, lädt ${esc(s.size)}` : ''}` : 'Abruf', s.command) : ''}
${s.note ? `<p>${esc(s.note)}</p>` : ''}
<p class="from">${s.filter ? `<a href="${esc(s.url)}" rel="noopener">Ganze Datei</a>` : `<a href="${esc(s.url)}" rel="noopener">Im Browser öffnen</a>`} Quelle: ${entry(s.source)}</p>
</details>`;

  const search = (q) => `https://www.data.gv.at/datasets?locale=de&query=${encodeURIComponent(q)}`;
  const money = [['result', 'Rechnungsabschluss', 'Rechnungsabschlüsse'], ['plan', 'Voranschlag', 'Voranschläge']].flatMap(([key, one, many]) => {
    const f = finance[key];
    return f?.live.length ? [`<li><a href="${esc(search(`${one} ${d.name}`))}" rel="noopener">${many}</a> <span>${spans(f.live)}</span></li>`] : [];
  });
  const dataset = (x) => `<li><a href="${esc(x.url)}" rel="noopener">${esc(x.title)}</a> <span>${x.n ? `${x.from}–${x.to}, ${x.n} Datensätze` : `geändert ${h.dateDe(x.modified)}`}</span></li>`;
  const theme = (t) => {
    const wide = d.sources.filter((s) => s.theme === t.id), mine = other.filter((x) => x.theme === t.id);
    const rows = [...(t.id === 'geld' ? money : []), ...mine.map(dataset)];
    if (!wide.length && !rows.length) return '';
    const shown = rows.slice(0, PER_THEME), rest = rows.slice(PER_THEME, 200);
    return `<h3>${esc(t.label)}</h3>
${wide.map(source).join('\n')}
${rows.length ? `<p class="mine">Von der Gemeinde selbst</p>
<ul class="own">${shown.join('')}</ul>
${rest.length ? `<details class="rest"><summary>${de(rows.length - PER_THEME)} weitere</summary><ul class="own">${rest.join('')}</ul>${rows.length > PER_THEME + 200 ? `<p><a href="${root}api/v1/orte/${d.code}.json">Alle ${de(rows.length)} als JSON</a></p>` : ''}</details>` : ''}
${t.id === 'geld' && money.length ? '<p>Rechnungsabschlüsse und Voranschläge liegen auf offenerhaushalt.at. Im Browser lassen sie sich herunterladen, Programme weist die Seite ab.</p>' : ''}` : ''}`;
  };

  const dead = [...new Set([...(finance.result?.dead ?? []), ...(finance.plan?.dead ?? [])])].sort();
  const gaps = [
    district && `Die Stadt Wien veröffentlicht ihre Daten für alle Bezirke gemeinsam. Sie stehen auf der <a href="../${viennaSlug}/">Seite für Wien</a>.`,
    !district && !total && 'Auf data.gv.at ist kein Datensatz dieser Gemeinde zu finden.',
    twins && `Es gibt zwei Gemeinden namens ${esc(d.name)}. Datensätze, bei denen nicht klar ist, welche gemeint ist, fehlen hier.`,
    financeOnly && 'Die Gemeinde veröffentlicht auf data.gv.at nur ihre Finanzen. Protokolle, Baustellen, Müllabfuhr oder Spielplätze sind dort nicht zu finden.',
    dead.length && `Budgets aus ${spans(dead)} sind auf data.gv.at verzeichnet, der Server mit den Dateien existiert aber <a href="${root}tote-links/">nicht mehr</a>.${d.sources.some((s) => s.id === 'haushalt') ? ' Die Summen bis 2019 hat die Statistik Austria, siehe „Einnahmen, Ausgaben und Schulden“.' : ''}`,
    !d.sources.some((s) => s.id === 'schueler') && 'Die Schulstatistik kennt hier keine Schule.',
  ].filter(Boolean);

  const lede = `${de(d.population)} Einwohner${vienna ? '' : `, Bezirk ${esc(d.district)}`}. ${district ? '' : total ? `Die Gemeinde selbst veröffentlicht ${total === 1 ? 'einen Datensatz' : `${de(total)} Datensätze`}${financeOnly ? ', alle zu ihren Finanzen' : ''}. ` : ''}${d.sources.length} österreichweite Quellen haben Daten über den Ort.`;
  const list = (xs) => `<ul class="watched">${xs.map((e) => `<li><a href="${root}e/${e.id}/">${esc(e.name)}</a><span>${esc(e.summary)}</span></li>`).join('')}</ul>`;
  const key = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
  return h.page({
    title: `${d.name}: offene Daten zur Gemeinde | ${h.config.title}`,
    description: `Welche offenen Daten es über ${d.name} (${d.state}) gibt und was man damit herausfinden kann, mit fertigen Abrufen und Fragen für KI-Assistenten.`,
    root,
    active: 'ort',
    body: h.sub({
      root,
      crumbs: `<a href="../">Orte</a><a href="../#${slugify(d.state)}">${esc(d.state)}</a>`,
      title: esc(d.name),
      lede,
      links: LINKS([['Was kann ich fragen?', '#fragen'], ['Welche Daten gibt es?', '#daten'], ['Alles als JSON', `${root}api/v1/orte/${d.code}.json`]]),
      view: h.viewAt(d),
      cls: 'place',
      body: `${d.questions.length ? section('fragen', 'Was du herausfinden kannst', `<p>Jede Frage enthält einen fertigen Auftrag mit den richtigen Abrufen für ${esc(d.name)}. Kopiere ihn in einen KI-Assistenten, der Daten aus dem Internet laden darf.</p>
${d.questions.map((q, i) => `<details class="src ask"${i ? '' : ' open'}><summary><b>${esc(q.question)}</b></summary>${codeBox('Auftrag', q.prompt)}</details>`).join('\n')}`) : ''}
${section('daten', 'Welche Daten es gibt', definitions.themes.map(theme).filter(Boolean).join('\n'))}
${gaps.length ? section('luecken', 'Was fehlt', `<ul>${gaps.map((g) => `<li>${g}</li>`).join('')}</ul>`) : ''}
${d.projects.length ? section('projekte', 'Schon gebaut', list(d.projects)) : ''}
${d.state_sources.length ? section('land', vienna ? 'Quellen der Stadt' : `Quellen für ${esc(d.state)}`, `<p>Sie gelten für das ganze Land und enthalten oft auch Daten zu ${esc(d.name)}.</p>${list(d.state_sources)}`) : ''}
${section('schluessel', 'Kennungen', `<dl class="facts plain">${key('Kennziffer', `<code>${d.code}</code>`)}${key('Mittelpunkt', `<code>${d.lat}, ${d.lon}</code> Breite, Länge`)}${key('Ausschnitt', `<code>${d.bbox.join(', ')}</code> West, Süd, Ost, Nord`)}</dl>`)}`,
    }),
  });
}

export const finder = (h, root, label) => `<form class="ortfind" action="${root}ort/" method="get" role="search" data-root="${root}">
  <label class="find">${h.icon('suche')}<span class="sr">${label}</span><input name="q" type="search" placeholder="${label}" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="false" aria-controls="orttreffer" aria-autocomplete="list"></label>
  <ul id="orttreffer" role="listbox" aria-label="Orte" hidden></ul>
</form>`;

export function placeIndex(places, slugs, { h }) {
  const states = [...new Set(places.map((p) => p.state))];
  const link = (p) => `<a href="${slugs.get(p.code)}/">${h.esc(p.name)}</a>`;
  const inState = (state) => {
    const mine = places.filter((p) => p.state === state);
    const districts = [...new Set(mine.map((p) => p.district))];
    return districts.map((name) => { const list = mine.filter((p) => p.district === name); return `<details class="src"><summary><b>${h.esc(name)}</b><span>${de(list.length)}</span></summary><p class="towns">${list.sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true })).map(link).join(' ')}</p></details>`; }).join('\n');
  };
  return h.page({
    title: `Offene Daten zu deiner Gemeinde | ${h.config.title}`,
    description: 'Für jede Gemeinde Österreichs: welche offenen Daten es gibt und was man damit herausfinden kann.',
    root: '../',
    active: 'ort',
    body: h.sub({
      root: '../',
      title: 'Was gibt es über deine Gemeinde?',
      lede: 'Für jede Gemeinde Österreichs und jeden Wiener Bezirk: welche offenen Daten es gibt, was fehlt und welche Fragen man damit beantworten kann.',
      cls: 'place',
      body: `${h.section('suche', 'Ort suchen', finder(h, '../', 'Name der Gemeinde'))}
${states.map((s) => h.section(slugify(s), h.esc(s), inState(s))).join('\n')}
<script src="${h.asset('../', 'ort.js')}" type="module"></script>`,
    }),
  });
}
