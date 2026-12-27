// /beispiele/trinkbrunnen/.
import { SITE_URL, config } from '../config.mjs';
import { LINKS, codeBox, page, section, sub } from './layout.mjs';
import { dateDe, de, esc } from './text.mjs';

// A worked example: what comes out, how the sources fit together, and the script to run.
export function examplePage({ run, rows }, code) {
  const total = rows.reduce((n, r) => n + r.fountains, 0),
    people = rows.reduce((n, r) => n + r.population, 0);
  // "7., Neubau" -> number and name
  const parts = (r) => r.district.split('., ');
  const [[n1, first], [n2, last]] = [rows[0], rows.at(-1)].map(parts);
  return page({
    title: `Trinkbrunnen je Einwohner in Wien | ${config.title}`,
    description: 'Ein Beispiel, das Geodaten der Stadt Wien mit Einwohnerzahlen der Statistik Austria verbindet. Mit fertigem Python-Code.',
    root: '../../',
    image: 'trinkbrunnen',
    active: 'beispiele',
    body: sub({
      root: '../../',
      crumbs: '<a href="../">Beispiele</a>',
      title: 'Trinkbrunnen je Einwohner in Wien',
      lede: `Im ${n1}. Bezirk (${esc(first)}) kommen ${de(rows[0].per_10000, 1)} Trinkbrunnen auf 10.000 Einwohner, im ${n2}. (${esc(last)}) nur ${de(rows.at(-1).per_10000, 1)}. Das Beispiel zeigt, wie man zwei Anbieter über einen gemeinsamen Schlüssel verbindet.`,
      links: LINKS([
        ['Code herunterladen', '../trinkbrunnen.py'],
        ['Ergebnis als JSON', '../../api/v1/beispiele.json'],
      ]),
      body: `${section(
        'ergebnis',
        'Ergebnis',
        `<table class="tbl">
<thead><tr><th>Bezirk</th><th class="n">Brunnen</th><th class="n">Einwohner</th><th class="n">je 10.000</th></tr></thead>
<tbody>
${rows.map((r) => `<tr><td>${esc(parts(r).join('. '))}</td><td class="n">${de(r.fountains)}</td><td class="n">${de(r.population)}</td><td class="n">${de(r.per_10000, 1)}</td></tr>`).join('\n')}
<tr><td>Wien</td><td class="n">${de(total)}</td><td class="n">${de(people)}</td><td class="n">${de((total / people) * 10000, 1)}</td></tr>
</tbody>
</table>
<p>Gerechnet am ${dateDe(run)}. Quellen: Stadt Wien – data.wien.gv.at, Statistik Austria – data.statistik.gv.at, beide CC BY 4.0.</p>`,
      )}
${section(
  'weg',
  'So hängt es zusammen',
  `<ol>
<li>Die Stadt Wien liefert <a href="../../e/wien-ogd/">Brunnen und Bezirksgrenzen</a>. Ein Brunnen kennt seinen Bezirk nicht, also prüft das Programm, in welcher Fläche er liegt.</li>
<li>Jede Bezirksgrenze trägt im Feld <code>STATAUSTRIA_GEM_CODE</code> die Gemeindekennziffer der <a href="../../e/statistik-austria-ogd/">Statistik Austria</a>, etwa 90701 für Neubau.</li>
<li>Unter derselben Kennziffer steht die Einwohnerzahl in <a href="../../api/v1/orte.json"><code>orte.json</code></a>.</li>
</ol>`,
)}
${section(
  'fallen',
  'Worauf man achten muss',
  `<ul>
<li>Die Ebene heißt Trinkbrunnen, enthält aber auch Zierbrunnen, Spielbrunnen und Nebelduschen. Gezählt werden hier nur Trinkbrunnen und Trinkhydranten. Auslaufbrunnen sind nicht dabei.</li>
<li>Ob ein Brunnen gerade in Betrieb ist, steht nicht in den Daten.</li>
<li>Im 1. Bezirk wohnen wenige Menschen, aber viele sind untertags dort. Je Einwohner steht er deshalb besonders gut da.</li>
</ul>`,
)}
${section(
  'code',
  'Der Code',
  `<p>Braucht nur Python ab 3.9 und schreibt eine CSV-Tabelle. Dauert etwa 15 Sekunden.</p>
${codeBox('Ausführen', `curl -sO ${SITE_URL}/beispiele/trinkbrunnen.py\npython3 trinkbrunnen.py > trinkbrunnen.csv`)}
${codeBox('trinkbrunnen.py', code)}`,
)}`,
    }),
  });
}
