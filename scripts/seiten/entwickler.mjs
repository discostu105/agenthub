// /entwickler/: how to use the catalog from a program or an agent.
import { LIVE_FOR } from '../../mcp/live.mjs';
import { MCP_URL, SITE_URL, config } from '../config.mjs';
import { COLUMNS } from '../datensaetze.mjs';
import { slugify } from '../lib.mjs';
import { codeBox, page, section, sub } from './layout.mjs';
import { dateDe, esc, num } from './text.mjs';
import { shares } from './ueber.mjs';

// The index of all datasets: what is in it and how to ask it. The queries run as they are in DuckDB.
export function datasetIndexSection(snapshots) {
  const [{ date, rows, bytes, dead, art, url: newest }, before] = snapshots;
  const url = `${SITE_URL}/api/v1/datensaetze.parquet`;
  const kinds = [
    ['budget', 'Gemeindebudgets', 'Rechnungsabschlüsse und Voranschläge'],
    ['dokument', 'Dokumente', 'Nur Dokumente oder Bilder, darunter Verträge und Gutachten, die Behörden veröffentlichen müssen'],
    ['daten', 'Daten', 'Mindestens eine Datei oder ein Dienst zum Auswerten'],
    ['unklar', 'Unklar', 'Es fehlt die Angabe, was hinter dem Link steckt'],
    ['ohne_link', 'Ohne Link', 'Kein brauchbarer Link'],
  ];
  return section(
    'datensaetze',
    'Alle Datensätze auf data.gv.at',
    `<p>Eine Datei mit allen ${num(rows)} Datensätzen, eine Zeile je Datensatz: <a href="${esc(newest)}"><code>datensaetze.parquet</code></a>, ${num(Math.round(bytes / 1e5) / 10)} MB, Stand ${dateDe(date)}. <a href="https://duckdb.org" rel="noopener">DuckDB</a> und pandas lesen sie direkt von der Adresse, für Polars lädst du sie vorher herunter.</p>
<p>Die Datei sagt, was es gibt und wo es liegt. Die Daten selbst enthält sie nicht. Das steckt hinter den Zeilen:</p>
${shares(
  kinds.filter(([k]) => art[k]).map(([k, label, text]) => [art[k], label, text]),
  rows,
  'wide',
)}
<p>Bei ${num(dead)} Zeilen gibt es die Server hinter den Links nicht mehr.</p>
<p>Diese Abfrage sucht Baumkataster und nimmt die Einwohnerzahl aus der Liste der Gemeinden dazu. Beide Dateien haben die Spalte <code>gkz</code>.</p>
${codeBox(
  'SQL für DuckDB',
  `SELECT gemeinde, einwohner, titel, links
FROM '${url}'
JOIN '${SITE_URL}/api/v1/orte.csv' USING (gkz)
WHERE titel ILIKE '%baumkataster%' AND art = 'daten' AND NOT links_tot
ORDER BY einwohner DESC;`,
)}
<p>Jede Woche kommt eine Datei dazu, die alten bleiben. Unter der Adresse in der Abfrage liegt immer die neueste, alle früheren nennt <a href="../api/v1/datensaetze.json"><code>datensaetze.json</code></a>.${before ? ' So siehst du, was seit der vorigen dazugekommen ist:' : ''}</p>
${
  before
    ? codeBox(
        'SQL für DuckDB',
        `SELECT herausgeber, titel, links
FROM '${newest}'
ANTI JOIN '${before.url}' USING (id);`,
      )
    : ''
}
<dl class="paths">${COLUMNS.map(([name, , what]) => `<div><dt><code>${name}</code></dt><dd>${esc(what)}</dd></div>`).join('')}</dl>
<p>Die Angaben stammen von data.gv.at. Wie du die Daten selbst verwenden darfst, sagt die Spalte <code>lizenz</code>.</p>`,
  );
}

export function developersPage(items, resourceCount, snapshots, datasets) {
  const sample = items.find((e) => e.id === 'wiener-linien-echtzeit') ?? items[0];
  // Long addresses may break after a slash, never inside a word.
  const row = (path, what) =>
    `<div><dt><a href="../${path}"><code>/${path.replaceAll('/', '/<wbr>')}</code></a></dt><dd>${what}</dd></div>`;
  const key = slugify(config.title);
  return page({
    title: `Für Entwickler | ${config.title}`,
    description: 'Der ganze Katalog als JSON, als llms.txt und als MCP-Server. Ohne Anmeldung, ohne Schlüssel.',
    root: '../',
    active: 'entwickler',
    body: sub({
      root: '../',
      title: 'Für Entwickler und Agenten',
      lede: 'Alles, was diese Seite zeigt, gibt es auch maschinenlesbar. Ohne Anmeldung, ohne Schlüssel, einmal täglich neu gebaut.',
      body: `${section(
        'start',
        'Gleich ausprobieren',
        `<p>Dieser Aufruf listet die Namen aller APIs im Katalog.</p>
${codeBox('Shell', `curl -s ${SITE_URL}/api/v1/catalog.json \\\n  | jq '.entries[] | select(.type == "api") | .name'`)}`,
      )}
${section(
  'mcp',
  'MCP-Server',
  `<p>Damit durchsucht ein KI-Assistent den Katalog selbst, in ganzen Fragen auf Deutsch oder Englisch: <code>search_catalog</code>, <code>search_resources</code>, <code>get_entry</code> und <code>list_related</code>.</p>${
    datasets
      ? `
<p><code>search_resources</code> durchsucht neben den Quellen des Katalogs auch ${num(datasets)} einzelne Datensätze von data.gv.at und nennt zu jedem Link, Lizenz und Datum. Jahrgänge desselben Datensatzes sind zusammengefasst.</p>`
      : ''
  }
<p>Passt nichts gut, steht in der Antwort <code>"match": "weak"</code>, dazu die Wörter, die nirgends vorkommen.</p>
<p>Einige Quellen fragt der Server auch gleich selbst ab und antwortet mit Live-Daten:</p>
<dl class="paths">${Object.entries(LIVE_FOR)
    .map(
      ([id, tools]) =>
        `<div><dt>${tools.map((t) => `<code>${t}</code>`).join('<br>')}</dt><dd><a href="../e/${id}/">${esc(items.find((e) => e.id === id)?.name ?? id)}</a></dd></div>`,
    )
    .join('')}</dl>
${
  MCP_URL
    ? `${codeBox('Claude Code', `claude mcp add --transport http ${key} ${MCP_URL}`)}
${codeBox('Konfiguration als JSON', JSON.stringify({ mcpServers: { [key]: { type: 'http', url: MCP_URL } } }, null, 2))}`
    : `<p>Der Server liegt im <a href="${esc(config.repo)}/tree/main/mcp">Repository</a> und lässt sich selbst betreiben.</p>`
}`,
)}
${
  MCP_URL
    ? section(
        'suche',
        'Suche ohne MCP',
        `<p>Dieselbe Suche als einfacher Aufruf. Neben <code>q</code> gibt es <code>type</code>, <code>auth</code> und <code>limit</code>. Passende Datensätze von data.gv.at stehen in <code>matching_datasets</code>.</p>
${codeBox('Shell', `curl -s "${new URL('/api/v1/search', MCP_URL)}?q=Wettervorhersage+Graz&auth=none"`)}`,
      )
    : ''
}
${
  MCP_URL
    ? section(
        'orte',
        'Orte zu Schlüsseln',
        `<p>Jede Quelle benennt Orte anders. Dieser Aufruf nimmt den Namen einer Gemeinde oder eines Wiener Bezirks und liefert Gemeindekennziffer, Koordinaten in beiden Reihenfolgen, Ausschnitt, Einwohnerzahl und die nächsten Wetterstationen. Für Agenten gibt es dasselbe als <code>resolve_place</code>.</p>
${codeBox('Shell', `curl -s "${new URL('/api/v1/ort', MCP_URL)}?q=Graz"`)}
<p>Passen mehrere Orte, steht <code>unique</code> auf <code>false</code>. Das Bundesland dahinter macht es eindeutig, etwa „Krumbach Vorarlberg“. Postleitzahlen und Ortsteile kennt die Abfrage nicht. Wie man damit Quellen verbindet, zeigt ein <a href="../beispiele/">Beispiel</a>.</p>`,
      )
    : ''
}
${section(
  'rueckmeldung',
  'Rückmeldungen von Agenten',
  `<p>Mit <code>report_problem</code> meldet ein Agent, dass bei einem Eintrag etwas nicht stimmt, mit <code>suggest_entry</code> schlägt er eine fehlende Adresse vor. Beides ändert den Katalog nicht direkt: Vorschläge durchlaufen dieselbe Prüfung wie alle anderen.</p>
<p>Gespeichert wird höchstens 30 Tage lang und ohne Angaben zum Absender: der gemeldete Eintrag mit Art des Problems und Tag, die vorgeschlagene Adresse mit Tag. Beides ist unter <code>/api/v1/feedback</code> öffentlich. Findet eine Suche gar nichts, werden ihre einzelnen Wörter gezählt, nie die ganze Frage. Diese Wörter werden nicht veröffentlicht. Damit niemand den Speicher füllt, zählt der Server Meldungen je IP-Adresse und Tag, aber nur im Arbeitsspeicher.</p>`,
)}
${section(
  'api',
  'JSON-API',
  `<dl class="paths">
${row('api/v1/catalog.json', `Alle ${num(items.length)} Einträge mit Beschreibung, Adressen, Zugang, Status, Reihung und Verknüpfungen (<code>builds_on</code>, <code>used_by</code>)`)}
${row(`api/v1/entries/${sample.id}.json`, 'Ein einzelner Eintrag samt seiner Inhalte im Feld <code>resources</code> und fertiger Abfragen im Feld <code>calls</code>, falls es welche gibt. Die Kennung steht in der Adresse jeder Eintragsseite')}
${row('e/geosphere-data-hub/anleitung.md', `Kurzanleitung als Markdown: getestete Abfragen, Parameter, Fallen und Lizenz. Gibt es für ${num(items.filter((e) => e.calls).length)} Quellen, auf deren Seite sie verlinkt ist`)}
${row('api/v1/resources.json', `Alle ${num(resourceCount)} Endpunkte, Kartenebenen und Datensätze der Quellen als kompakte Liste`)}
${row('api/v1/orte.csv', 'Alle Gemeinden und Wiener Bezirke mit Kennziffer, Einwohnerzahl, Koordinaten und nächster Wetterstation, für Tabellenprogramme')}
${row('api/v1/orte.json', 'Dasselbe als JSON, dazu Ausschnitte und die Listen der Stationen')}
${row('api/v1/orte/41605.json', 'Alles zu einer Gemeinde: fertige Abrufe, Fragen, eigene Datensätze. Die Zahl ist die Kennziffer')}
${row('api/v1/atlas.json', 'Die Daten hinter der Karte: Einträge, Themen, Gemeinden mit Koordinaten und Datensatzzahl')}
${row('api/v1/osm/index.json', 'Orte aus OpenStreetMap nach Art, etwa Apotheken, Schulen und Windräder, mit Zahl je Bundesland. Die Orte selbst stehen in <code>api/v1/osm/&lt;art&gt;.geojson</code>, Lizenz ODbL')}
${row('api/v1/laenderthemen.json', 'Welches Bundesland Kindergärten, Überflutungsflächen, Verkehrszählungen und Ärztelisten veröffentlicht, mit Adresse, Format und Stand')}
${row('api/v1/schema.json', 'JSON Schema eines Eintrags')}
${row('api/v1/changes.json', 'Was die beobachteten Quellen neu anbieten oder nicht mehr anbieten, neueste zuerst')}
${row('api/v1/lebensdauer.json', 'Wie viele der auf data.gv.at gemeldeten Anwendungen noch antworten, nach Meldejahr und Quelle')}
${row('api/v1/tote-links.json', 'Welche Datensätze auf data.gv.at auf Server zeigen, die es nicht gibt, und was die Stichprobe bei den übrigen fand')}
</dl>
<p>Die Adressen unter <code>/api/v1/</code> bleiben stabil. Neue Felder können dazukommen, bestehende werden nicht umbenannt.</p>`,
)}
${snapshots.length ? datasetIndexSection(snapshots) : ''}
${section('llms', 'llms.txt', `<p>Unter <a href="../llms.txt"><code>/llms.txt</code></a> steht der Katalog als Textdatei: zuerst, wie man sucht, dann je API und Datendienst eine Zeile. Mit allen Projekten: <a href="../llms-full.txt"><code>/llms-full.txt</code></a>. Gedacht für Sprachmodelle, die sich schnell einen Überblick holen.</p>`)}
${section(
  'feeds',
  'Feeds und Abzeichen',
  `<p>Unter <a href="../aenderungen.xml"><code>/aenderungen.xml</code></a> stehen alle <a href="../aenderungen/">Änderungen an den Quellen</a> als Atom-Feed. Jeder Eintrag, der selbst beobachtet wird oder auf einer beobachteten Quelle aufbaut, hat einen eigenen Feed unter <code>/feeds/&lt;kennung&gt;.xml</code>. Wer ein Projekt betreibt, abonniert also am besten den Feed des eigenen Eintrags.</p>
<p>Quellen, auf denen Projekte aufbauen, haben ein Abzeichen unter <code>/badge/&lt;kennung&gt;.svg</code>, das die Zahl dieser Projekte zeigt. Den fertigen Code zum Einbinden gibt es auf der jeweiligen Eintragsseite.</p>`,
)}
${section(
  'daten',
  'Die Rohdaten',
  `<p>Quelle der Wahrheit ist das <a href="${esc(config.repo)}">Git-Repository</a>: eine YAML-Datei je Eintrag unter <code>catalog/entries/</code>, dazu Prüfstatus, GitHub-Kennzahlen und die ausgelesenen Inhalte der Quellen. Jede Änderung ist dort nachvollziehbar.</p>
<p>Die beschriebenen APIs und Datensätze selbst gehören ihren Anbietern und stehen unter deren Lizenzen. Die Lizenz steht, wo bekannt, beim Eintrag. Die eigenen Texte und Auswertungen des Katalogs darfst du unter <a href="https://creativecommons.org/licenses/by/4.0/deed.de" rel="noopener">CC BY 4.0</a> verwenden, mit „Agent Hub Austria, agenthub.at“ als Quelle.</p>`,
)}`,
    }),
  });
}
