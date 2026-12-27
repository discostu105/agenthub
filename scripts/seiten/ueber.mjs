// /ueber/: where the entries come from and how they are ranked.
import { config } from '../config.mjs';
import { WEIGHT } from '../katalog.mjs';
import { REPORTS, page, section, sub } from './layout.mjs';
import { dateDe, esc, num } from './text.mjs';

// A share per row: number, bar, name and what it means. The number stands beside the bar, colour carries nothing alone.
export const shares = (rows, total, cls = '') =>
  `<ul class="shares${cls && ` ${cls}`}">${rows.map(([n, label, text]) => `<li><b>${num(n)}</b><span class="sbar" aria-hidden="true"><i style="--w:${(100 * n) / total}%"></i></span><p><strong>${label}.</strong> ${text}</p></li>`).join('')}</ul>`;

// Which sources may go into OpenStreetMap, with the evidence for each.
function osmSection(items) {
  const listed = items.filter((e) => e.osm),
    of = (state) => listed.filter((e) => e.osm.state === state).sort((a, b) => a.name.localeCompare(b.name, 'de'));
  if (!listed.length) return '';
  const link = (e) => `<a href="../e/${e.id}/">${esc(e.name)}</a>`;
  const { reviewed, source, list_changed: changed } = listed[0].osm;
  return section(
    'osm',
    'Daten für OpenStreetMap',
    `<p>Die meisten offenen Daten in Österreich stehen unter CC BY. Für eigene Anwendungen genügt das. Wer sie in OpenStreetMap übernehmen will, braucht zusätzlich die <a href="https://blog.openstreetmap.org/2017/03/17/use-of-cc-by-data/" rel="noopener">Zustimmung des Anbieters</a>, weil OpenStreetMap eine andere Lizenz verwendet.</p>
<h3>Freigegeben</h3>
<ul>${[...of('yes'), ...of('partial')].map((e) => `<li>${link(e)}. ${esc(e.osm.note)} <a href="${esc(e.osm.proof)}" rel="noopener">Beleg</a></li>`).join('')}</ul>
<h3>Unklar</h3>
<ul>${of('unclear')
      .map((e) => `<li>${link(e)}. ${esc(e.osm.note)}</li>`)
      .join('')}</ul>
<h3>Keine Freigabe bekannt</h3>
<p>${of('no').map(link).join(', ')}</p>
<p>Grundlage sind die <a href="${esc(source)}" rel="noopener">Liste im OSM-Wiki</a> und die dort verlinkten Schreiben, gelesen am ${dateDe(reviewed)}. ${changed ? `<strong>Die Liste wurde seither geändert (bemerkt am ${dateDe(changed)}), die Angaben hier können überholt sein.</strong>` : 'Ob sich die Liste ändert, wird täglich geprüft.'} Steht bei einem Eintrag nichts, wurde er nicht beurteilt. Das ist keine Rechtsauskunft, und auch bei einer Freigabe gelten die <a href="https://wiki.openstreetmap.org/wiki/Import/Guidelines" rel="noopener">Import-Regeln</a> von OpenStreetMap.</p>`,
  );
}

export function aboutPage(items) {
  const n = (f) => items.filter(f).length;
  const from = (source) => n((e) => e.provenance.source === source);
  const state = (id) => n((e) => e.status.state === id);
  const checks = [
    ['live', 'Erreichbar', 'Die Seite antwortet und zeigt keine Fehlerseite.'],
    [
      'blocked',
      'Nicht prüfbar',
      'Die Seite weist automatische Abrufe ab, meist durch einen Bot-Schutz. Ob sie für Menschen funktioniert, weiß der Katalog dann nicht.',
    ],
    [
      'degraded',
      'Seite nicht gefunden',
      'Die Adresse meldet, dass es die Seite nicht mehr gibt. Nach 7 Tagen wird der Eintrag archiviert.',
    ],
    ['down', 'Nicht erreichbar', 'Der Server antwortet nicht. Nach 30 Tagen wird der Eintrag archiviert.'],
    [
      'moved',
      'Führt woandershin',
      'Die Adresse leitet auf eine Seite weiter, die weder den Namen noch die alte Adresse nennt. Das Projekt kann umbenannt oder eingestellt sein.',
    ],
    ['unverified', 'Noch ungeprüft', 'Neu aufgenommen, die erste Prüfung steht noch aus.'],
  ]
    .map(([id, label, text]) => [state(id), label, text])
    .filter(([count], i) => count || i < 4);
  return page({
    title: `Über | ${config.title}`,
    description: 'Was der Agent Hub Austria ist, wie Einträge hineinkommen, wie geprüft und wie gereiht wird.',
    root: '../',
    active: 'ueber',
    body: sub({
      root: '../',
      title: 'Was das hier ist',
      lede: 'Ein offener Katalog dafür, womit man in Österreich Software bauen kann: öffentliche APIs und Daten von Bund, Ländern und Gemeinden, und die Projekte, die daraus entstanden sind.',
      body: `${section(
        'wozu',
        'Wozu es gut ist',
        `<p>Zwei Dinge soll der Katalog leisten. Zeigen, was es gibt, damit niemand eine Schnittstelle zum dritten Mal sucht. Und zeigen, was andere schon daraus gebaut haben, damit man darauf aufsetzen kann, statt von vorn zu beginnen.</p>
<p>Er ist ein privates Hobbyprojekt ohne kommerzielles Interesse und pflegt sich weitgehend selbst.</p>`,
      )}
${section(
  'quellen',
  'Woher die Einträge kommen',
  `${shares(
    [
      [
        from('datagvat'),
        'Anwendungen von data.gv.at',
        'Dort melden Entwickler, was sie aus offenen Daten gebaut haben. Übernommen wird nur, was eine eigene, erreichbare Adresse hat.',
      ],
      [
        from('seed'),
        'Quellen von Hand angelegt',
        'Die APIs und Datenportale von Bund, Ländern und Städten, jeweils mit geprüfter Adresse.',
      ],
      [
        from('github'),
        'Projekte von GitHub',
        'Eine tägliche Suche findet Repositories mit Österreich-Bezug. Aufgenommen wird ein Fund erst, wenn der Bezug wörtlich in seiner eigenen Beschreibung steht.',
      ],
      [
        from('submission'),
        'Vorschläge',
        `Jede und jeder kann einen <a href="${esc(config.repo)}/issues/new?template=eintrag.yml">Eintrag vorschlagen</a>. Es genügt eine Adresse.`,
      ],
    ],
    items.length,
  )}
<p>Was die Quellen im Einzelnen anbieten, liest der Katalog aus deren Selbstbeschreibung: OpenAPI-Dokumente, die Verzeichnisse von Geodiensten und die Datensatzlisten von data.gv.at. So werden auch einzelne Endpunkte, Kartenebenen und Datensätze durchsuchbar.</p>`,
)}
${section(
  'pruefung',
  'Wie geprüft wird',
  `<p>Einmal täglich ruft eine automatische Prüfung jede Adresse auf. So steht es um die ${num(items.length)} Einträge:</p>
${shares(checks, items.length)}`,
)}
${section(
  'reihung',
  'Wie gereiht wird',
  `<p>Die Reihung ist eine Zahl von 0 bis 100 und entsteht ohne menschliches Zutun. Vier Dinge zählen, je breiter, desto mehr:</p>
<ol class="weights">${[
    [WEIGHT.reuse, 'Wiederverwendung', 'Wie viele andere Einträge bauen darauf auf?'],
    [WEIGHT.substance, 'Auskunft', 'Gibt es Dokumentation, einen Beispielaufruf, eine bekannte Lizenz, klaren Zugang?'],
    [WEIGHT.fresh, 'Aktualität', 'Bei Repositories der letzte Commit, bei gemeldeten Anwendungen das Meldejahr.'],
    [WEIGHT.stars, 'Zuspruch', 'Bei Repositories die GitHub-Sterne. Bei allem anderen entfällt dieser Teil.'],
  ]
    .map(([w, label, text]) => `<li style="--w:${w}"><b>${label}</b><span>bis ${w} Punkte</span><p>${text}</p></li>`)
    .join('')}</ol>
<p>Die Summe wird auf 100 umgerechnet. Ist ein Eintrag nicht erreichbar, fällt die Zahl auf null. Zugriffszahlen dieser Seite fließen nicht ein.</p>`,
)}
${section(
  'auswertungen',
  'Auswertungen',
  `<p>Beim täglichen Prüfen fällt mehr an, als in den Katalog passt. Drei Seiten zeigen es:</p>
<ul>${REPORTS.map(([id, label, text]) => `<li><a href="../${id}/">${label}</a>. ${text}</li>`).join('')}</ul>`,
)}
${osmSection(items)}
${section(
  'grenzen',
  'Was der Katalog nicht kann',
  `<ul>
<li>Beschreibungen stammen aus den Quellen selbst oder wurden automatisch erstellt. Sie können Fehler enthalten.</li>
<li>Die Markierung „KI-Bezug“ beruht auf Stichwörtern in der Beschreibung und ist unvollständig.</li>
<li>Erreichbar heißt, dass die Adresse antwortet. Ob ein Dienst inhaltlich noch gepflegt wird, prüft niemand.</li>
<li>Einträge mit dem Status „nicht prüfbar“ können tot sein, ohne dass der Katalog es merkt.</li>
<li>Die meisten Gemeinden veröffentlichen vor allem ihre Budgetdaten. Viele Lichtpunkte auf der Karte bedeuten also nicht viele verschiedene Datenarten.</li>
</ul>
<p>Etwas stimmt nicht? <a href="${esc(config.repo)}/issues/new">Fehler melden</a></p>`,
)}
${section('dank', 'Daten und Dank', `<p>Datensatzzahlen und Anwendungen: <a href="https://www.data.gv.at" rel="noopener">data.gv.at</a>. Grenzen der Bundesländer und Lage der Gemeinden: Statistik Austria, vereinfacht von Flooh Perlot, CC BY 4.0. Schrift: IBM Plex Sans.</p>`)}`,
    }),
  });
}
