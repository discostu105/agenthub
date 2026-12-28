// /karte-bauen/: a starting point for maps of Austria, with programs that run as they are (beispiele/karte/).
import { config } from '../config.mjs';
import { LINKS, codeBox, page, section, sub } from './layout.mjs';
import { esc, num } from './text.mjs';

export const KIT = [
  {
    file: 'grenzen.py',
    title: 'Gemeindegrenzen mit Einwohnern',
    text: 'Lädt alle Gemeinden und Wiener Bezirke, vereinfacht die Grenzen ohne Lücken und hängt die Einwohnerzahl an.',
    sources: ['statistik-austria-regionale-gliederungen'],
    run: 'uv run grenzen.py',
  },
  {
    file: 'einwohner.py',
    title: 'Wo Menschen wohnen',
    text: 'Fasst das Raster von 100 m zu Quadratkilometern zusammen. Eine andere Zellgröße lässt sich angeben.',
    sources: ['bevoelkerung-raster-zaehlsprengel'],
    run: 'uv run einwohner.py',
  },
  {
    file: 'gebaeude.py',
    title: 'Gebäude einer Gemeinde in 3D',
    text: 'Holt Umrisse und Höhen aus OpenStreetMap. Fehlt die Höhe, wird sie aus den Geschoßen geschätzt.',
    sources: ['openstreetmap-oesterreich'],
    run: 'python3 gebaeude.py Hallstatt',
  },
  {
    file: 'gelaende.py',
    title: 'Gelände aus dem Laserscan',
    text: 'Liest aus Dateien mit 2 GB nur den Ausschnitt einer Gemeinde. Die Karte selbst braucht das nicht, sie nimmt fertige Höhenkacheln.',
    sources: ['bev-hoehenmodell'],
    run: 'uv run gelaende.py Hallstatt',
  },
  {
    file: 'fahrplan.py',
    title: 'Züge je Bahnhof',
    text: 'Zählt im Fahrplan der ÖBB, wie viele Züge an einem Tag wo abfahren. Lädt einmal 170 MB.',
    sources: ['mobilitaetsverbuende-fahrplandaten'],
    run: 'python3 fahrplan.py 2027-01-13',
  },
  {
    file: 'karte.html',
    title: 'Die Karte',
    text: 'Zeigt alles, was die Programme geschrieben haben, auf basemap.at und mit Gelände. Programme, die nicht gelaufen sind, fehlen einfach.',
    sources: ['basemap-at'],
    run: 'python3 -m http.server   # dann http://localhost:8000/karte.html',
  },
];

const PITFALLS = [
  [
    'Koordinatensysteme',
    'Karten im Browser wollen Längen- und Breitengrade (EPSG:4326), die Ämter liefern oft Meter. Üblich sind EPSG:31287 für ganz Österreich, EPSG:31254 bis 31259 je nach Land und Meridian und EPSG:3035 für Raster. Bei WFS hilft <code>srsName=EPSG:4326</code>, sonst rechnet pyproj um. Für die alten Netze (MGI) hängt die Genauigkeit von der Umrechnung ab: Ohne das Gitter des BEV kann das Ergebnis um einen Meter oder mehr abweichen. Das Gitter liegt unter <a href="https://cdn.proj.org/at_bev_AT_GIS_GRID_2021_09_28.tif" rel="noopener">cdn.proj.org</a>.',
  ],
  [
    'Breite und Länge vertauscht',
    'GeoJSON schreibt zuerst die Länge, viele Dienste und Karten zuerst die Breite. Liegt Österreich plötzlich vor Somalia, ist das der Grund.',
  ],
  [
    'Gemeinden ändern sich',
    'Werte und Grenzen müssen denselben Gebietsstand haben. In der Steiermark wurden 2015 viele Gemeinden zusammengelegt, der Bezirk Wien-Umgebung (324) wurde Ende 2016 aufgelöst. 2022 wurden Mühlbachl, Pfons und Matrei zu Matrei am Brenner (70370), 2025 kam Söchau (62252) zu Fürstenfeld (62280).',
  ],
  [
    'Wien ist einmal Gemeinde und einmal 23 Bezirke',
    'Wien hat die Kennziffer 90001, in vielen Tabellen stehen aber nur die Bezirke 90101 bis 92301. Dann fehlt Wien auf der Karte oder zählt doppelt.',
  ],
  [
    'Antworten in Seiten',
    'Dienste von ArcGIS liefern oft höchstens 1.000 oder 2.000 Zeilen und sagen das nur mit <code>exceededTransferLimit</code>. Mit <code>resultOffset</code> weiterblättern und immer <code>orderByFields</code> setzen, sonst kommen Zeilen doppelt. Bei WFS vorher mit <code>resultType=hits</code> zählen.',
  ],
  [
    'Große Dateien',
    'Manche Dateien passen nicht in den Speicher. ZIP-Dateien lassen sich zeilenweise lesen, GeoTIFF und GeoPackage teils über <code>/vsicurl/</code> nur im Ausschnitt. Für den Browser Grenzen vereinfachen oder Vektorkacheln bauen, etwa mit tippecanoe.',
  ],
  ['Fünf Objekte statt aller', 'Die Vorschaulinks der Stadt Wien enden mit <code>maxFeatures=5</code>. Ohne diesen Teil kommt alles.'],
  ['Zeichensätze', 'CSV aus Ämtern ist oft Latin-1 oder Windows-1252, mit Strichpunkt getrennt und mit Komma in den Zahlen.'],
  [
    'Quellen nennen',
    'Fast alle Lizenzen verlangen einen Hinweis auf der Karte. Bei OpenStreetMap gilt zusätzlich die ODbL, wenn du die Daten veränderst und weitergibst.',
  ],
];

/** @param {any[]} items @param {(file: string) => string} code @param {any[]} [places] kinds of places from OpenStreetMap */
export function mapKitPage(items, code, places = []) {
  const names = new Map(items.map((e) => [e.id, e.name]));
  const link = (id) => `<a href="../e/${id}/">${esc(names.get(id) ?? id)}</a>`;
  const more = [
    ['statatlas-interaktiver-online-atlas-von-statistik-austria', 'Einkommen, Pendler, Grundstückspreise und mehr je Gemeinde'],
    ['ueberflutungsflaechen-hochwasser', 'wo Hochwasser hinkommt'],
    ['esa-worldcover', 'Wald, Acker, Siedlung aus Satellitenbildern'],
    ['earth-search', 'Satellitenbilder für einen Ort und Tag'],
    ['transitous', 'Verbindungen und Reisezeiten mit Bahn und Bus'],
    ['geosphere-data-hub', 'Wetter und Klima'],
    ['bev-stichtagsdaten', 'Grundstücke und Adressen'],
    ['gip-verkehrsgraph', 'Straßen und Wege als Netz'],
  ].filter(([id]) => names.has(id));
  return page({
    title: `Eine Karte von Österreich bauen | ${config.title}`,
    description:
      'Fertige Programme für Gemeindegrenzen, Einwohner, Gebäude, Gelände und Fahrplan, dazu eine Karte im Browser und die häufigsten Fallen.',
    root: '../',
    active: 'karte-bauen',
    body: sub({
      root: '../',
      title: 'Eine Karte von Österreich bauen',
      lede: 'Fünf kleine Programme holen Grenzen, Einwohner, Gebäude, Gelände und Züge, eine Seite zeigt sie auf der Karte. Alles läuft ohne Anmeldung und lässt sich als Anfang für Eigenes nehmen.',
      links: LINKS(KIT.map((k) => [k.file, k.file, ' download'])),
      body: `${section(
        'start',
        'In drei Schritten',
        `<ol>
<li>Die Dateien oben in einen Ordner laden. Zwei Programme brauchen nur Python. Drei brauchen <a href="https://docs.astral.sh/uv/" rel="noopener">uv</a>, das die nötigen Pakete selbst holt.</li>
<li>Die Programme starten, die du brauchst. Sie schreiben nach <code>daten/</code>.</li>
<li>Die Karte öffnen.</li>
</ol>
${codeBox('Im Ordner', KIT.map((k) => k.run).join('\n'))}`,
      )}
${section(
  'teile',
  'Was die Teile tun',
  KIT.map(
    (k) =>
      `<h3>${esc(k.title)}</h3><p>${k.text} Quelle: ${k.sources.map(link).join(', ')}.</p><details><summary>${k.file}</summary>${codeBox(k.file, code(k.file))}</details>`,
  ).join('\n'),
)}
${
  places.length
    ? section(
        'orte',
        'Orte zum Herunterladen',
        `<p>Diese Orte gibt es fertig als GeoJSON für ganz Österreich, jeder mit Gemeindekennziffer. Sie stammen aus OpenStreetMap und werden einmal pro Woche erneuert. Freiwillige haben sie eingetragen: Was hier fehlt, kann es trotzdem geben. Die Karte muss „© OpenStreetMap-Mitwirkende“ nennen, die Lizenz ist die ODbL.</p>
<ul>${places.map((k) => `<li><a href="../api/v1/osm/${k.id}.geojson">${esc(k.title)}</a>, ${num(k.count)}</li>`).join('')}</ul>`,
      )
    : ''
}
${section('fallen', 'Worauf man achten muss', `<ul>${PITFALLS.map(([title, text]) => `<li><strong>${title}.</strong> ${text}</li>`).join('\n')}</ul>`)}
${section(
  'weiter',
  'Was noch auf die Karte kann',
  `<ul>${more.map(([id, text]) => `<li>${link(id)}: ${text}</li>`).join('')}</ul>
<p>Manches veröffentlicht jedes Land für sich: <a href="../laender/">Daten je Bundesland</a>. Was andere gebaut haben, steht unter <a href="../gebaut/">Gebaut mit offenen Daten</a>.</p>`,
)}`,
    }),
  });
}
