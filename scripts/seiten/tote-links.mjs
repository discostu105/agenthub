// /tote-links/: datasets that point to servers which no longer exist.
import { config } from '../config.mjs';
import { page, section, sub } from './layout.mjs';
import { pct } from './lebensdauer.mjs';
import { dateDe, esc, num } from './text.mjs';

const LINK_GROUPS = [
  {
    key: 'dead_datasets',
    cls: 'dead',
    label: 'Server existiert nicht',
    color: 'var(--red)',
    text: 'Datensätze haben nur Links auf Server, die es nicht gibt',
  },
  {
    key: 'unchecked_datasets',
    cls: 'unklar',
    label: 'nicht prüfbar',
    color: 'var(--unsure)',
    text: 'Datensätze liegen auf Servern, die sich automatisch nicht prüfen lassen',
  },
  {
    key: 'answering_datasets',
    cls: 'lebt',
    label: 'Server antwortet',
    color: 'var(--alive)',
    text: 'Datensätze liegen auf Servern, die antworten',
  },
  { key: 'no_links', cls: 'tot', label: 'ohne Link', color: 'var(--gone)' },
];

// What a missing server used to hold and where the data can still be found. Checked by hand.
const GONE_NOTES = {
  'vrv97.offenerhaushalt.at':
    'Rechnungsabschlüsse und Voranschläge von Gemeinden, fast alle aus den Jahren 2001 bis 2019. Einnahmen, Ausgaben und Schulden aller Gemeinden für 2000 bis 2019 gibt es weiterhin bei Statistik Austria: <a href="https://www.data.gv.at/datasets/ee729737-3b88-35cd-b03d-187260b85b26" rel="noopener">Ausgewählte Haushaltsdaten</a>.',
};

const datasetLink = (x) =>
  `<a href="https://www.data.gv.at/datasets/${encodeURIComponent(x.id)}" rel="noopener">${esc(x.title || x.id)}</a>`;
const datasetsN = (n) => (n === 1 ? '1 Datensatz' : `${num(n)} Datensätze`);

export function deadLinksPage(data) {
  const share = pct(data.dead_datasets, data.datasets);
  const counts = { ...data, no_links: data.datasets - data.with_links };
  const groups = LINK_GROUPS.map((g) => ({ ...g, n: counts[g.key] })).filter((g) => g.n);
  const [top] = data.gone;
  const mostly =
    top && top.datasets >= 0.9 * data.dead_datasets
      ? ` Fast alle zeigen auf denselben Server, <span class="host">${esc(top.host)}</span>.`
      : '';
  const { sampled, unchecked } = data;
  const examples = (list) =>
    `<span class="sub">${list[0].publisher ? `${esc(list[0].publisher)}: ` : 'Beispiel: '}${datasetLink(list[0])}</span>`;
  const missingRows = sampled.hosts.map(
    (h) =>
      `<tr><td><span class="host">${esc(h.host)}</span>${examples(h.examples)}</td><td class="n">${num(h.missing)} von ${num(h.checked)}</td><td class="n">${num(h.datasets)}</td></tr>`,
  );
  const missingTable = (rows) =>
    `<table class="tbl hosts"><thead><tr><th>Server</th><th class="n">Fehlen</th><th class="n">Datensätze</th></tr></thead><tbody>${rows.join('\n')}</tbody></table>`;
  const SHOWN = 12;
  const big = unchecked.filter((h) => h.datasets >= 10);
  return page({
    title: `Tote Links auf data.gv.at | ${config.title}`,
    description: `${num(data.dead_datasets)} von ${num(data.datasets)} Datensätzen auf data.gv.at haben nur Links auf Server, die es nicht gibt. Welche Server fehlen und wie geprüft wird.`,
    root: '../',
    active: 'tote-links',
    body: sub({
      root: '../',
      title: 'Tote Links auf data.gv.at',
      lede: `Der Katalog der Verwaltung verzeichnet ${num(data.datasets)} Datensätze. Bei ${num(data.dead_datasets)} davon, also ${share} Prozent, führt jeder Link zu einem Server, den es nicht gibt.${mostly}`,
      cls: 'over',
      body: `<section class="chart" id="ueberblick">
<h2>Was hinter den Datensätzen steht</h2>
<p>Alle ${num(data.datasets)} Datensätze, geprüft am ${dateDe(data.checked)}</p>
<div class="fbar tall" role="img" aria-label="${groups.map((g) => `${g.label}: ${num(g.n)}`).join(', ')}">${groups.map((g) => `<i class="f-${g.cls}" style="--w:${(100 * g.n) / data.datasets}%;--c:${g.color}" title="${esc(g.label)}: ${num(g.n)}"></i>`).join('')}</div>
<ul class="flegend">${groups.map((g) => `<li><i class="f-${g.cls}" style="--c:${g.color}"></i>${g.label} <b>${num(g.n)}</b></li>`).join('')}</ul>
</section>
<div class="stats">
  ${groups
    .filter((g) => g.text)
    .map((g) => `<p><b>${pct(g.n, data.datasets)} %</b> der ${g.text}</p>`)
    .join('\n  ')}
</div>
${section(
  'server',
  'Server, die es nicht gibt',
  `<p>Auf diese ${num(data.hosts.gone)} Adressen verweisen Datensätze, aber kein Nameserver kennt sie. Manche Server wurden abgeschaltet, andere Adressen waren von Anfang an falsch eingetragen. Betroffen sind Datensätze von ${num(data.dead_publishers)} Herausgebern.</p>
<table class="tbl hosts"><thead><tr><th>Server</th><th class="n">Datensätze</th></tr></thead><tbody>${data.gone.map((g) => `<tr><td><span class="host">${esc(g.host)}</span>${GONE_NOTES[g.host] ? `<p>${GONE_NOTES[g.host]}</p>` : ''}${examples(g.examples)}</td><td class="n">${num(g.datasets)}</td></tr>`).join('\n')}</tbody></table>`,
)}
${
  sampled.hosts.length
    ? section(
        'stichprobe',
        'Stichprobe bei den übrigen',
        `<p>Von jedem Server, den es gibt, wurden bis zu ${num(sampled.per_host)} Links aufgerufen, zusammen ${num(sampled.links)}. Davon melden ${num(sampled.weg)}, dass es die Datei oder Seite nicht mehr gibt, ${num(sampled.offen)} ließen sich nicht prüfen. Auf diesen ${num(sampled.hosts.length)} Servern fehlt etwas:</p>
${missingTable(missingRows.slice(0, SHOWN))}
${missingRows.length > SHOWN ? `<details class="ftable"><summary>${num(missingRows.length - SHOWN)} weitere Server</summary>${missingTable(missingRows.slice(SHOWN))}</details>` : ''}`,
      )
    : ''
}
${
  big.length
    ? section(
        'offen',
        'Nicht prüfbar',
        `<p>Diese Server weisen automatische Abrufe ab oder haben nicht geantwortet. Ihre Daten können für Menschen im Browser trotzdem da sein.</p>
<ul class="watched">${big.map((h) => `<li><span class="host">${esc(h.host)}</span><span>${datasetsN(h.datasets)}</span></li>`).join('')}</ul>${
          unchecked.length > big.length
            ? `
<p>Dazu kommen ${num(unchecked.length - big.length)} Server mit jeweils weniger als zehn Datensätzen.</p>`
            : ''
        }`,
      )
    : ''
}
${section(
  'methode',
  'Wie das geprüft wird',
  `<ul>
<li><strong>Grundlage</strong> sind alle Datensätze, die data.gv.at über seine Schnittstelle ausgibt, mit zusammen ${num(data.links)} Links auf ${num(data.hosts.total)} Servern. Die Prüfung läuft einmal pro Woche.</li>
<li><strong>Server existiert nicht</strong> heißt: Drei voneinander unabhängige Nameserver kennen die Adresse nicht. Das ist für jeden Link geprüft, nicht hochgerechnet.</li>
<li><strong>Nicht gefunden</strong> heißt: Der Server selbst meldet zweimal hintereinander, dass es die Seite nicht gibt. Hat ein Server keinen einzigen Link bestätigt, gilt das nur, wenn wenigstens seine Startseite antwortet.</li>
<li><strong>Die Stichprobe</strong> ist keine Hochrechnung. Sie wechselt von Woche zu Woche, damit mit der Zeit andere Links an die Reihe kommen.</li>
<li><strong>Server antwortet</strong> heißt nicht, dass jeder Link funktioniert oder dass die Daten aktuell sind.</li>
</ul>
<p>Alle Zahlen und Beispiele stehen als <a href="../api/v1/tote-links.json">JSON</a> bereit. Wie es den gemeldeten Anwendungen geht, zeigt die Auswertung <a href="../lebensdauer/">Was aus den Apps wurde</a>.</p>`,
)}`,
    }),
  });
}
