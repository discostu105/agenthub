// /laender/ and /laender/<topic>/: which state publishes what, checked by hand in catalog/laenderthemen.yaml.
import { STATES } from '../../mcp/orte.mjs';
import { config } from '../config.mjs';
import { STATUS } from '../laenderthemen.mjs';
import { datasetPage } from '../../mcp/datasets.mjs';
import { LINKS, page, section, sub } from './layout.mjs';
import { dateDe, esc } from './text.mjs';

const asOf = (day) => (day === undefined ? 'nicht angegeben' : /^\d{4}$/.test(String(day)) ? String(day) : dateDe(day));
const has = (topic, status) => STATES.filter((land) => topic.states[land].status === status);

const source = (
  s,
) => `<p><a href="${esc(s.url)}" rel="noopener">${esc(s.title)}</a>, <a href="${esc(datasetPage(s.dataset))}" rel="noopener">Seite am Portal</a></p>
<p>${[esc(s.format), `Stand der Daten: ${asOf(s.data_as_of)}`, `Lizenz: ${s.licence ? esc(s.licence) : 'am Portal nicht angegeben'}`, s.coordinates && `Koordinaten: ${esc(s.coordinates)}`].filter(Boolean).join(' · ')}</p>
${s.note ? `<p>${esc(s.note)}</p>` : ''}${s.unreliable ? '<p>Der Server fällt derzeit oft aus. Bei einem Fehler nach ein paar Sekunden noch einmal versuchen.</p>' : ''}`;

export const topicPage = (t) =>
  page({
    title: `${t.title}: Daten je Bundesland | ${config.title}`,
    description: `${t.intro} Mit Adresse, Format, Stand und Lizenz für alle neun Bundesländer.`,
    root: '../../',
    active: 'laender',
    body: sub({
      root: '../../',
      crumbs: '<a href="../">Daten je Bundesland</a>',
      title: esc(t.title),
      lede: esc(t.intro),
      body: `${section(
        'laender',
        'Die neun Bundesländer',
        `<table class="tbl"><thead><tr><th>Land</th><th>Was es gibt</th></tr></thead><tbody>
${STATES.map((land) => {
  const cell = t.states[land];
  return `<tr id="${esc(
    land
      .toLowerCase()
      .normalize('NFD')
      .replace(/[^a-z]/g, ''),
  )}"><td><b>${land}</b><span class="sub">${STATUS[cell.status]}</span></td><td>${(cell.sources ?? []).map(source).join('')}${cell.note ? `<p>${esc(cell.note)}</p>` : cell.status === 'none' ? '<p>Auf data.gv.at haben wir nichts gefunden.</p>' : ''}</td></tr>`;
}).join('\n')}
</tbody></table>
<p>Geprüft am ${dateDe(t.checked)}. „Stand der Daten“ ist der Tag, für den die Daten gelten, oder der letzte bekannte Tag der Datei. Ein Land kann etwas veröffentlichen, das wir übersehen haben. <a href="${esc(config.repo)}/issues/new">Hinweise</a> helfen.</p>`,
      )}
${section('bund', 'Für ganz Österreich', `<ul>${t.nationwide.map((n) => `<li><a href="${esc(n.url)}" rel="noopener">${esc(n.title)}</a>. ${esc(n.note ?? '')}</li>`).join('')}</ul>`)}`,
    }),
  });

const SHORT = { data: 'ja', partial: 'zum Teil', none: '–' };
export const topicIndex = (topics) =>
  page({
    title: `Daten je Bundesland | ${config.title}`,
    description:
      'Welches Bundesland Kindergärten, Überflutungsflächen, Verkehrszählungen und Ärztelisten offen anbietet und welches nicht.',
    root: '../',
    active: 'laender',
    body: sub({
      root: '../',
      title: 'Daten je Bundesland',
      lede: 'Vieles veröffentlicht jedes Land für sich, in eigenen Formaten oder gar nicht. Hier steht für einige Themen, was es wo gibt.',
      links: LINKS([['Als JSON', '../api/v1/laenderthemen.json']]),
      body: section(
        'themen',
        'Themen',
        `<div class="sideways"><table class="tbl"><thead><tr><th>Land</th>${topics.map((t) => `<th><a href="${t.id}/">${esc(t.title)}</a></th>`).join('')}</tr></thead><tbody>
${STATES.map((land) => `<tr><td>${land}</td>${topics.map((t) => `<td>${SHORT[t.states[land].status]}</td>`).join('')}</tr>`).join('\n')}
</tbody></table></div>
<ul>${topics.map((t) => `<li><a href="${t.id}/">${esc(t.title)}</a>: ${has(t, 'data').length} Länder veröffentlichen Daten, ${has(t, 'partial').length} nur zum Teil, bei ${has(t, 'none').length} haben wir nichts gefunden.</li>`).join('')}</ul>
<p>„Zum Teil“ heißt: nur ein Teil der Daten, unfertig oder nur auf Umwegen. Ein Strich heißt, dass wir auf data.gv.at nichts gefunden haben.</p>`,
      ),
    }),
  });
