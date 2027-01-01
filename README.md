# Agent Hub Austria

Ein offener Katalog für APIs, Datendienste und Projekte mit Österreich-Bezug. Er zeigt, was es gibt und was darauf aufbaut,
und er pflegt sich selbst: Einträge werden automatisch gefunden, beschrieben, geprüft und gereiht.

- Website: https://agenthub.at/
- MCP-Server: https://agenthub.at/mcp
- JSON-API: `api/v1/catalog.json`, `api/v1/entries/<id>.json`, `api/v1/schema.json`
- Für Agenten: `llms.txt` und ein MCP-Server (`mcp/`)

## Einen Eintrag vorschlagen

Ein [Issue mit der Vorlage „Eintrag vorschlagen“](https://github.com/discostu105/agenthub/issues/new?template=eintrag.yml)
anlegen und eine Adresse angeben. Mehr ist nicht nötig. Die Adresse landet als eigene Datei in `catalog/submissions/`
und kommt beim nächsten täglichen Lauf vorne in die Warteschlange.

## Wie es funktioniert

```
Quellen ──► Agent-Pipeline ──► Git-Repo ──► Build ──► Website, JSON-API, llms.txt
(GitHub,     (beschreiben,      (eine YAML    (Status,     MCP-Server liest die JSON-API
 Issues)      hart prüfen)       je Eintrag)   Reihung)
```

Der Workflow `.github/workflows/pipeline.yml` läuft täglich und bei jedem Push. Der tägliche Lauf führt mit `scripts/update.mjs` einen Schritt nach dem anderen aus. Daten holen und Veröffentlichen sind zwei Jobs mit eigener Warteschlange: Ein Push geht auch während des täglichen Laufs sofort online, und veröffentlicht wird immer der neueste Stand des Zweigs. Pünktlich stößt ihn ein Cron des Workers an (siehe Einrichten), der Zeitplan von GitHub kommt Stunden später und springt nur ein, wenn das nicht geklappt hat.
Fällt einer aus oder braucht er länger als 30 Minuten, bekommt der Katalog den Stand vor diesem Schritt zurück und der nächste ist dran. Die Website erscheint trotzdem, der Lauf endet danach rot und nennt den Schritt.

| Schritt | Skript | Ergebnis |
| --- | --- | --- |
| Prüfen | `scripts/check.mjs` | `catalog/status.json`: erreichbar, gestört, nicht erreichbar oder führt woandershin (`moved`, die Adresse leitet auf etwas anderes weiter). Nach 30 Tagen ohne Antwort wird ein Eintrag archiviert. Bekommt nur der Prüfrechner keine Verbindung, gilt `hand_checked` im Eintrag ein halbes Jahr lang: Tag, an dem jemand die Adresse von Österreich aus aufgerufen hat. |
| Messen | `scripts/metrics.mjs` | `catalog/metrics.json`: GitHub-Sterne, Lizenz, Sprache und letzte Aktivität |
| Bausteine | `scripts/bausteine.mjs` | `catalog/bausteine.json`: wie sich ein Projekt mit offener Lizenz einbinden lässt. Einen Paketbefehl gibt es nur, wenn PyPI oder npm nachweist, dass das Paket aus diesem Repository gebaut wurde |
| Finden | `scripts/discover.mjs` | `catalog/candidates.json`: neue Kandidaten aus der GitHub-Suche, höchstens 20 je Lauf und reihum aus allen Suchanfragen. Projekte ohne Sterne brauchen eine Beschreibung. Ab 50 offenen Kandidaten pausiert die Suche, damit Einreichungen Platz haben |
| Lesen | `scripts/describe.mjs` | `catalog/details/`: Endpunkte, Ebenen und Datensätze der Quellen, Tabellen von Eurostat sowie Themenseiten und Publikationen der Statistik Austria, wöchentlich. Was dazukommt oder wegfällt, landet in `catalog/changes.json` |
| Übernehmen | `scripts/import-apps.mjs` | neue Dateien in `catalog/entries/` für Anwendungen, die auf data.gv.at gemeldet sind, ohne Sprachmodell. `catalog/imported.json` merkt sich, was schon geprüft ist |
| Beschreiben | `scripts/enrich.mjs` | neue Dateien in `catalog/entries/`, Ablehnungen in `catalog/rejected.json` |
| Abrufen | `scripts/samples.mjs` | `catalog/samples.json`: der Anfang einer echten Antwort je API, wöchentlich |
| Links prüfen | `scripts/links.mjs` | `catalog/links.json`: welche Datensätze auf data.gv.at auf Server zeigen, die es nicht gibt, dazu eine Stichprobe von Links je Server, wöchentlich. Aus demselben Durchgang entsteht der Index aller Datensätze |
| Bauen | `scripts/build.mjs` | `dist/` mit Website und API, Atom-Feeds der Änderungen, Abzeichen für Quellen und den Auswertungen „Was aus den Apps wurde“ und „Tote Links auf data.gv.at“ |
| Kontrollieren | `scripts/check-dist.mjs` | prüft die fertige Website: Jeder interne Link muss ans Ziel führen, sonst wird nicht veröffentlicht |

### Index aller Datensätze

`scripts/datensaetze.mjs` schreibt einmal pro Woche alle Datensätze von data.gv.at in eine Parquet-Datei, eine Zeile je Datensatz.
Die Spalten beschreibt die Seite „Für Entwickler“.

- Die Dateien liegen auf GitHub Releases, ein Release je Jahr, etwa `datensaetze-2026`. Alte Stände bleiben, damit man sie vergleichen kann. Im Git-Repository steht nur die Liste `catalog/datensaetze.json`.
- `api/v1/datensaetze.parquet` leitet auf die neueste Datei weiter, `api/v1/datensaetze.json` nennt alle. Der Bau braucht nur die Liste.
- Die Pipeline ergänzt die Liste erst nach dem Hochladen. Schlägt es fehl, versucht sie es beim nächsten Lauf wieder.
- Lokal schreibt `npm run links` nach `index/` und lädt nichts hoch.
- `daten_url` bleibt leer, wenn mehrere Dateien infrage kommen.

### Aufnahme ohne Review

Ein Sprachmodell entwirft den Eintrag, entscheidet aber nicht über die Aufnahme. Das tun feste Prüfungen in `scripts/enrich.mjs`:

- Die Adresse ist öffentlich, nutzt https und antwortet.
- Der Österreich-Bezug ist belegt: `.at`-Adresse oder ein wörtliches Zitat aus der Quelle, das Österreich, ein Bundesland oder eine Stadt nennt.
- Links auf Doku und Spezifikation müssen zur selben Website oder zum selben Repository gehören, sonst entfallen sie.
- `builds_on` zählt nur, wenn die Quelle den anderen Eintrag tatsächlich nennt.
- Eine API braucht eine Doku oder einen Aufruf, der im Test Daten liefert. Sonst wird sie nicht aufgenommen.
- Die Beschreibung enthält keine Links und kein Markup, der Name auch keine Klammern, die HTML oder Markdown ergeben.
- Der Eintrag entspricht `catalog/schema.json`.

Alles, was die Pipeline von fremden Seiten liest, gilt als Daten und nie als Anweisung.

### Reihung

Die Bewertung (0 bis 100) setzt sich zusammen aus Verfügbarkeit, der Zahl der Einträge, die darauf aufbauen, und bei
Projekten mit Repository aus GitHub-Sternen und Aktivität. Details in `score()` in `scripts/katalog.mjs`.

### OpenStreetMap

`catalog/osm.json` hält fest, welche Quellen für OpenStreetMap freigegeben sind (`yes`, `partial`, `unclear`, `no`). Die Datei wird von Hand gepflegt: Zählen soll das Schreiben des Anbieters, nicht nur die Liste im OSM-Wiki.
`scripts/osm.mjs` vergleicht die Liste täglich mit dem geprüften Stand. Hat sie sich geändert, steht das auf der Website, bis jemand `catalog/osm.json` neu geprüft und `reviewed` und `fingerprint` angepasst hat. Den neuen Fingerabdruck nennt `npm run osm`.

### Suche und Filter

Die Suche im Katalog läuft vollständig im Browser. `site/search.js` enthält die Logik ohne Zugriff auf die Seite (getestet in
`test/search.test.mjs`), `site/app.js` verbindet sie mit der Oberfläche.

- Umlaute, `oe`-Schreibweisen, Wortstämme, Synonyme und Tippfehler werden berücksichtigt. `"in Anführungszeichen"` sucht wörtlich, `-wort` schließt aus.
- Getippte Wörter werden als Filter angeboten: „Mobilität API Wien“ wird zu Thema, Art und Region.
- Jeder Filterwert zeigt, wie viele Einträge er übrig lässt, und lässt sich auch ausschließen.
- Der Zustand steht in der Adresse, jede gefilterte Liste ist also verlinkbar: `?art=api&region=Tirol,-Wien&jahr=2020-2026`.

## Einrichten

1. **Veröffentlichung auf Cloudflare:** Website und MCP-Server laufen als ein Worker (`wrangler.toml`, Code in
   `mcp/worker.mjs`). Statische Dateien kommen direkt aus `dist/`, nur `/mcp`, `/api/v1/search`, `/api/v1/ort` und `/api/v1/feedback` laufen durch den Worker. Der Free-Plan reicht.
   - Unter Settings > Secrets and variables > Actions die Secrets `CLOUDFLARE_API_TOKEN` (Vorlage „Edit Cloudflare Workers“)
     und `CLOUDFLARE_ACCOUNT_ID` anlegen. Ab dann veröffentlicht die Pipeline auf Cloudflare statt auf GitHub Pages.
   - Ohne eigene Domain: `routes` aus `wrangler.toml` nehmen und die Variable `SITE_URL` auf die workers.dev-Adresse setzen,
     z. B. `https://ai-hub-austria.<konto>.workers.dev`. Sie hat Vorrang vor `url` in `site.config.json`.
   - Mit eigener Domain: die DNS-Zone ins selbe Cloudflare-Konto holen, in `wrangler.toml` unter `routes` eintragen,
     in `site.config.json` `url` setzen und die Variable `SITE_URL` löschen. Die Adresse des MCP-Servers ist dann `<url>/mcp`.
   - Ohne Cloudflare-Secret veröffentlicht die Pipeline wie bisher auf GitHub Pages (Settings > Pages > Source: „GitHub Actions“).
2. **Sprachmodell:** Unter Settings > Secrets and variables > Actions das Secret `ANTHROPIC_API_KEY` oder `OPENROUTER_API_KEY` anlegen. Sind beide da, gilt das erste. Ohne Schlüssel läuft alles außer der Aufnahme neuer Einträge. Über die Variable `ENRICH_MAX` lässt sich begrenzen, wie viele Kandidaten pro Lauf verarbeitet werden (Standard 5).
3. **Pünktlicher Tageslauf (freiwillig):** GitHub startet geplante Läufe oft Stunden zu spät. Deshalb fragt ein Cron des Workers um 03:17 UTC nach dem Lauf (`mcp/cron.mjs`). Dafür unter GitHub > Settings > Developer settings ein Fine-grained Token nur für dieses Repository mit der Berechtigung „Actions: Read and write“ anlegen und als Secret `GITHUB_DISPATCH_TOKEN` beim Worker hinterlegen (`npx wrangler secret put GITHUB_DISPATCH_TOKEN`). Läuft das Token ab, greift wieder der Zeitplan von GitHub. Wer das Repository kopiert, trägt in `wrangler.toml` unter `GITHUB_REPO` das eigene ein.
4. **Impressum und Datenschutz:** Name, Adresse und E-Mail stehen in `site.config.json` unter `owner`, die Texte in `scripts/seiten/rechtliches.mjs`. Wer den Katalog selbst betreibt, trägt dort die eigenen Angaben ein.

## MCP-Server

Der Server in `mcp/` läuft als Cloudflare Worker, braucht keinen Schlüssel und hat zwei Arten von Tools.

**Katalog** (`mcp/worker.mjs`): `search_catalog`, `search_resources`, `get_entry`, `list_related` lesen die veröffentlichte JSON-API.

Die Suche (`mcp/search.mjs`) versteht ganze Fragen auf Deutsch und Englisch. Der Build legt dafür ein Wortverzeichnis an (`api/v1/search-index.json`).

- Fehlt ein Wort, sinkt der Rang, der Treffer bleibt. Seltene Wörter zählen mehr.
- Übersetzungen und Synonyme stehen in `mcp/words.mjs`, Suchwörter je Eintrag im Feld `keywords`. Zusammengesetzte Wörter werden zerlegt.
- Europäische und weltweite Quellen kommen in den Katalog, wenn sie nachweislich Werte für Österreich haben, die es national nicht gleich gut gibt, oder ein Projekt im Katalog darauf aufbaut. Zugang und Lizenz müssen geprüft sein. Quellen der EU und weltweite (`international: true`) stehen in der Suche hinter gleich guten nationalen.
- Orte verschieben den Rang: Österreichweite Quellen bleiben, Einträge anderer Länder fallen zurück.
- Jeder Treffer trägt, wie viel der Frage er abdeckt. Liegt der beste unter 0,6, meldet die Antwort `match: "weak"`, nennt die Wörter, die nirgends vorkommen, und zeigt höchstens drei Treffer.
- `test/fixtures/questions.json` enthält Fragen, wie Agenten sie stellen. Bei jeder muss die richtige Quelle unter den ersten drei stehen. Findet die Suche etwas nicht, gehört die Frage dort hinein.

`search_resources` durchsucht zusätzlich die einzelnen Datensätze von data.gv.at (`mcp/datasets.mjs`).

- `npm run links` schreibt einmal pro Woche `catalog/datensatzsuche.json`: nur Zeilen mit Daten zum Auswerten, ohne Gemeindebudgets, Dokumente und Kundmachungen. Ist die neue Liste nicht einmal halb so lang wie die alte, bleibt die alte.
- `npm run merkmale` schreibt einmal pro Woche `catalog/merkmale.json`: Spalten, Ausprägungen und Rhythmus der Datensätze der Statistik Austria, bei Listen bis 60 Werte. So findet die Suche „Teilzeit“ auch dort, wo es nur in den Daten steht. `matched_in` nennt die Stelle.
- `outdated` am Treffer sagt, dass ein Datensatz wohl eingestellt oder alt ist (`mcp/alter.mjs`). Bei Statistik Austria zählt der angekündigte Rhythmus. Bei allen anderen gilt erst, was fünf Jahre unverändert ist, denn das Datum auf data.gv.at stimmt nicht immer.
- Orte filtern: Nennt die Frage ein Land oder eine Gemeinde, zählen Datensätze anderer Länder nicht als Antwort. `other_states` sagt, wie viele es dort gibt. Passt nur Österreichweites, steht `match: "nationwide"` und ein Hinweis dabei.
- `by_state` beantwortet Themen, die jedes Land für sich veröffentlicht (siehe Länderthemen). `next` nennt fertige Aufrufe für den nächsten Schritt.
- Beschreibungen werden mit durchsucht, zählen aber wenig und stehen nicht in der Antwort. Auch die Karten des STATatlas sind Treffer (`kind: "map"`), ihre Werte liefert `atlas_query`.
- `pitfalls` nennt Fallen, etwa dass die Beschäftigtendaten der Sozialversicherung kein Beschäftigungsausmaß enthalten. Sie stehen mit Beleg in `catalog/datenhinweise.yaml` und sind von Hand geprüft.
- Der Build macht daraus zwei Dateien: `api/v1/datensatzsuche.json` ist das Wortverzeichnis, `api/v1/datensatzsuche.ndjson` hat eine Zeile je Datensatz. Der Worker liest nur die Zeilen der Treffer, sonst reicht die Rechenzeit des Free-Plans nicht.
- Jahrgänge desselben Datensatzes ergeben einen Treffer. Steht ein Jahr in der Frage, führt der Link auf diesen Jahrgang.
- `test/fixtures/datensatz-fragen.json` enthält Fragen mit dem erwarteten Titel und solche, zu denen es nichts gibt.

Ohne MCP geht dieselbe Suche mit `GET /api/v1/search?q=…` (`type`, `auth`, `limit`).

**Live-Abfragen** (`mcp/live.mjs`, je Dienst eine Datei in `mcp/live/`): Der Server fragt einige katalogisierte Dienste selbst ab und gibt gekürzte, einheitliche Antworten zurück.

| Tool | Dienst | Ergebnis |
| --- | --- | --- |
| `wiener_linien_stops` | Wiener Linien | Haltestellen nach Namen suchen |
| `wiener_linien_departures` | Wiener Linien | Abfahrten in Echtzeit an einer Haltestelle, wahlweise für eine Linie |
| `wiener_linien_disruptions` | Wiener Linien | aktuelle Störungen, wahlweise mit Aufzugsausfällen |
| `geosphere_current` | GeoSphere Austria | letzte Messwerte der nächstgelegenen Wetterstation |
| `geosphere_forecast` | GeoSphere Austria | stündliche Vorhersage für einen Punkt, bis 60 Stunden |
| `ris_search` | RIS | Bundesrecht, Landesrecht und Judikatur (Justiz, VfGH, VwGH) durchsuchen |
| `ris_document` | RIS | Text eines Paragraphen oder einer Entscheidung lesen |
| `statistics_query` | Statistik Austria | Zahlen aus einem Datensatz: gefiltert, aufgegliedert und mit Namen statt Codes |
| `atlas_query` | Statistik Austria | Zahlen je Gemeinde, Bezirk oder Land aus den Karten des STATatlas, etwa Einkommen, Pendler und Grundstückspreise |
| `electricity_prices` | Energy-Charts, ersatzweise aWATTar | Börsenstrompreis je Stunde für heute, morgen oder einen vergangenen Tag, dazu die günstigsten Stunden am Stück |
| `fuel_prices` | E-Control | Spritpreise rund um einen Punkt, günstigste zuerst, mit nächster Öffnungszeit; auf Wunsch Fahrstrecke und ob sich ein Umweg auszahlt |
| `company_lookup` | GLEIF | Firma nach Name oder Firmenbuchnummer, nur Unternehmen mit LEI |

`statistics_query` (`mcp/live/statistik.mjs`) liest jeden Datensatz der Statistik Austria bis 2 MB, das sind gut vier von fünf. Bei größeren nennt es Spalten, Adresse und eine Abfrage für DuckDB.

`atlas_query` (`mcp/live/statatlas.mjs`) nutzt die Schnittstelle, mit der der Atlas selbst seine Karten zeichnet. Sie ist nicht dokumentiert und kann sich ändern, deshalb wird jede Antwort geprüft. Die Liste der Karten für die Suche holt `scripts/statatlas.mjs`.

`fuel_prices` kennt ohne `by_road` nur die Luftlinie, die E-Control mitliefert. Mit Tankmenge und Verbrauch rechnet es deshalb Grenzwerte aus: was die Fahrt mindestens kostet, was höchstens übrig bleibt und wie viele zusätzliche Straßenkilometer sich noch auszahlen. Öffnungszeiten gelten auch an Feiertagen (`mcp/feiertage.mjs`). Fehlen sie oder widersprechen sie der Angabe „offen“, nennt es keine Zeit.

Mit `by_road` kommen Straßenkilometer und Fahrzeit vom Routendienst des FOSSGIS e.V. dazu (`mcp/live/strecke.mjs`), mit einer Anfrage für alle Tankstellen. Der Verein lebt von Spenden und [erlaubt](https://www.fossgis.de/arbeitsgruppen/osm-server/nutzungsbedingungen/) im Schnitt 10 Anfragen pro Minute oder 1.000 pro Tag für die ganze Anwendung. Deshalb zählt `mcp/budget.mjs` über alle Nutzer mit und lässt höchstens die Hälfte zu, je Absender 3 pro Minute und 100 pro Tag. Ist nichts mehr frei oder antwortet der Dienst nicht, bleibt es bei der Luftlinie. Nicht als allgemeines Routen-Tool anbieten: Dafür ist der Dienst nicht da.

Für `statistics_query` gilt:

- Ohne Filter beschreibt es Merkmale, Ausprägungen, Kennzahlen und Zeitraum.
- Ein weggelassenes Merkmal steht auf seiner Summe („insgesamt“), falls es eine gibt; `fixed` in der Antwort sagt das. Sonst kommen alle Werte und ein Hinweis.
- Addiert wird nur auf Wunsch (`sum_over`), nie über Summe und Teile zugleich und nicht bei Quoten, Mittelwerten und Indizes. Die Antwort sagt, dass die Summe hier gerechnet wurde.

Regeln für Live-Tools:

- Die Zieladressen stehen fest im Code. Kein Tool ruft eine Adresse auf, die der Aufrufer vorgibt; `ris_document` nimmt nur Adressen unter `https://ogd.ris.bka.gv.at/Dokumente/`.
- Antworten werden kurz zwischengespeichert (Abfahrten 20 Sekunden, Störungen 1 Minute, Messwerte 5 Minuten, Vorhersage 30 Minuten, RIS 10 bis 60 Minuten, Beschreibungen und Codelisten der Statistik Austria 1 Stunde, Strompreise eines vollständigen Tages bis zu einem Tag, Spritpreise 10 Minuten, Fahrstrecken einen Tag, Firmen 1 Stunde), damit viele gleiche Fragen die Dienste nicht belasten.
- Jede Antwort nennt Quelle und Lizenz. Fast alle verlangen, dass die Quelle genannt wird, wenn jemand die Inhalte weitergibt. Die E-Control gibt keine Lizenz an.
- Fehler der Dienste kommen als Tool-Fehler zurück, nicht als leere Ergebnisse.
- Ein weiterer Dienst ist eine Datei in `mcp/live/`, eine Zeile in `mcp/live.mjs` und ein Test mit einer echten, gekürzten Antwort in `test/live.test.mjs`.

Der Zwischenspeicher lebt nur im Speicher einer Worker-Instanz. Ausnahme sind Strompreise und Fahrstrecken: Deren Dienste erlauben nur wenige Anfragen, deshalb liegen sie zusätzlich im Cache von Cloudflare. Live-Abfragen sind je Adresse auf 120 pro Minute begrenzt (`LIVE_LIMIT` in `wrangler.toml`).

`test/runtime.test.mjs` führt den Server in der echten Workers-Laufzeit aus (Miniflare), mit nachgestellten Antworten der Dienste. Node allein verdeckt Unterschiede, etwa bei `fetch`.

**Aufrufanleitungen** (`catalog/recipes/<kennung>.yaml`): fertige Abfragen für eine API, mit Parametern, Beispielwerten, den Feldern der Antwort und den Fallen, die beim Ausprobieren aufgefallen sind.

- `npm run recipes` ruft täglich jedes Beispiel auf und prüft, ob die versprochenen Felder noch da sind. Das Ergebnis steht in `catalog/recipe-status.json`.
- `get_entry` liefert sie in den Feldern `calls` und `pitfalls`, die Eintragsseite zeigt sie unter „Fertige Abfragen“.
- Der Build schreibt jede Anleitung auch als Markdown nach `e/<kennung>/anleitung.md`. `llms.txt` nennt, für welche Quellen es sie gibt.
- In `pitfalls` gehört nur, was jemand an der echten API nachgeprüft hat.

**Orte** (`mcp/orte.mjs`): `resolve_place` und `GET /api/v1/ort?q=…` machen aus dem Namen einer Gemeinde oder eines Wiener Bezirks die Schlüssel, die andere Quellen verlangen: Gemeindekennziffer, Koordinaten in beiden Reihenfolgen, Ausschnitt, Stationsnummern.

- Die Daten stehen in `catalog/orte.json`. `npm run orte` holt Gebiete und Einwohner einmal im Jahr von der Statistik Austria und die Stationen alle 30 Tage von der GeoSphere. Es zählen nur Stationen, die zuletzt Temperaturen gemeldet haben; viele gelten als aktiv, liefern aber nichts. Fällt ein Dienst aus, bleibt der alte Stand.
- Die ganze Liste gibt es als `api/v1/orte.json` und für Tabellenprogramme als `api/v1/orte.csv`.
- Postleitzahlen und Ortsteile fehlen absichtlich: Sie passen nicht eindeutig zu Gemeinden.

**Beispiele** (`beispiele/`): Programme, die mehrere Quellen verbinden. `npm run beispiele` läuft täglich, führt fällige Programme aus und schreibt das Ergebnis nach `catalog/beispiele.json`. Schlägt eines fehl, bleibt das letzte Ergebnis stehen. Die Website zeigt die Beispiele unter `/beispiele/`, gebaut in `scripts/seiten/beispiele.mjs`. Die Gebühren im Beispiel `verordnungen` sind von Hand aus den Verordnungen übernommen und geprüft, sie erneuern sich nicht von selbst.

**Länderthemen** (`catalog/laenderthemen.yaml`): Was jedes der neun Länder zu einem Thema veröffentlicht, mit Adresse, Stand und Eigenheiten, und wo nichts zu finden war. Daraus entstehen `/laender/`, `api/v1/laenderthemen.json` und das Feld `by_state` der Suche (`mcp/laender.mjs`).

- Die Angaben sind von Hand geprüft und erneuern sich nicht von selbst. Wer sie nachprüft, setzt `checked` neu. `npm run validate` prüft, dass jedes Land vorkommt.
- Die Suchwörter in `search` stehen in Kleinbuchstaben und ohne Umlaute.

**Orte aus OpenStreetMap** (`catalog/osm-arten.yaml`, `mcp/osm.mjs`): `osm_places` listet Apotheken, Schulen, Windräder und andere Orte in einem Land, Bezirk, einer Gemeinde oder um einen Punkt.

- `npm run osm-orte` holt jede Art einmal pro Woche mit einer einzigen Abfrage und höchstens acht Arten am Tag, damit nicht jede Frage den Gemeinschaftsserver der Overpass API trifft. Fällt er aus oder fehlt plötzlich fast ein Drittel, bleibt der alte Stand der Art.
- Eine neue Art ist ein Eintrag in `catalog/osm-arten.yaml`. Angeboten wird sie, sobald sie einmal gelesen wurde.
- Der Build schreibt je Art `api/v1/osm/<art>.geojson` und für den Worker eine Datei mit einer Zeile je Ort, sortiert nach Gemeindekennziffer.
- Die Lizenz ist die ODbL. Die Dateien bleiben deshalb getrennt von den amtlichen Daten. Telefonnummern und E-Mail-Adressen werden nicht übernommen.

**Zuverlässigkeit der Server** (`scripts/dienste.mjs`): `npm run dienste` fragt täglich jeden Server, auf den mindestens 20 Datensätze führen, dreimal nach verschiedenen Datensätzen und merkt sich zwei Wochen. Scheitert an den letzten fünf Tagen mindestens ein Viertel, trägt jeder Datensatz dort in der Suche das Feld `unreliable` mit einem Rat. Live-Tools versuchen es nach einem Serverfehler einmal neu.

**Wegweiser** (`catalog/wegweiser.yaml`): Seiten von uns, die eine Frage besser beantworten als eine Quelle, etwa „Karte bauen“ und die Beispiele. Die Suche nennt sie im Feld `guides`.

**Karte bauen** (`beispiele/karte/`, `/karte-bauen/`): kleine Programme, die Grenzen, Einwohner, Gebäude, Gelände und Fahrplan holen, und eine Seite, die sie zeigt. Die Pipeline führt sie nicht aus. Nach einer Änderung einmal von Hand laufen lassen.

**Gebaut mit** (`/gebaut/`): Anwendungen aus dem Katalog, geordnet nach der Quelle, die sie verwenden (`builds_on`).

**Einstieg** (`/einstieg/`, `scripts/seiten/einstieg.mjs`): erklärt KI-Agenten für Menschen ohne Vorwissen. Tarife und Verfügbarkeit der Anbieter in `TOOLS` sind von Hand geprüft und erneuern sich nicht von selbst. Wer sie nachprüft, setzt `checked` neu. Nach 180 Tagen weist die Seite selbst auf ihr Alter hin.

**Vorschaubilder** (`scripts/seiten/vorschau.mjs`): Beim Bauen entstehen unter `/vorschau/` die Bilder, die X, WhatsApp und andere beim Teilen eines Links zeigen: eines für jedes Beispiel, eines für den Einstieg und ein allgemeines für alle übrigen Seiten.

**Gemeindeseiten** (`/ort/<name>/`, `api/v1/orte/<kennziffer>.json`): zeigen je Gemeinde und Wiener Bezirk, welche Daten es gibt, was fehlt und welche Fragen man damit beantworten kann.

- `catalog/ortsdaten.yaml` beschreibt die österreichweiten Quellen mit Adresse und Filter sowie die Fragen. Eine neue Quelle ist dort ein Eintrag, der Rest ergibt sich.
- `npm run gemeinden` schreibt `catalog/gemeinde-daten.json`: wöchentlich die Datensätze der Gemeinden auf data.gv.at, alle 30 Tage, welche Gemeinden in den Dateien wirklich vorkommen, und ob die Abrufe noch antworten. Eine Quelle ohne Daten zur Gemeinde erscheint dort nicht.
- Jahresreihen werden zu einer Zeile zusammengefasst. Ist unklar, zu welcher von zwei gleichnamigen Gemeinden ein Datensatz gehört, wird nicht geraten.
- `npm run kennzahlen` schreibt `catalog/kennzahlen.json`: Anteile, Schulden und Einwohner seit 1869 aus drei Dateien der Statistik Austria. Werte für Bezirk und Land werden daraus beim Bauen berechnet, gewichtet nach den Menschen, auf die sich ein Anteil bezieht.
- `scripts/seiten/orte.mjs` baut daraus die Seiten.

**Rückmeldungen** (`mcp/feedback.mjs`): `report_problem` und `suggest_entry` schreiben in einen kleinen Speicher (Durable Object), den die tägliche Pipeline über `GET /api/v1/feedback` liest (`scripts/feedback.mjs`).

- Vorschläge kommen in dieselbe Warteschlange wie Einreichungen, höchstens 30 gleichzeitig. Die Prüfregeln entscheiden.
- Meldungen landen in `catalog/reports.json`. Für gemeldete Einträge wird die Beispielantwort neu geholt.
- Von Suchen ohne Treffer werden nur einzelne Wörter gezählt. Sie können Namen sein und werden deshalb nie veröffentlicht. Zu sehen sind sie nur im Cloudflare-Konto (Tabelle `words` im Durable Object `Feedback`).
- Je Absender und Tag gibt es Obergrenzen. Gezählt wird nur im Arbeitsspeicher.
- Meldungen und Vorschläge sind öffentlich, alles wird nach 30 Tagen gelöscht. Es gibt keinen Freitext, keine Absenderadresse und keine Uhrzeit. Das muss so bleiben, sonst braucht `/api/v1/feedback` einen Schutz.

## Lokal

```sh
npm ci
npm test            # Schema, Prüfregeln, Reihung, MCP-Server
npm run lint        # ESLint und Prettier, `npm run format` formatiert
npm run typecheck   # Typen aus dem Code und aus JSDoc
npm run build       # schreibt dist/
npm run check-dist  # interne Links in dist/
npm run update      # der ganze tägliche Lauf, ändert catalog/
npx serve dist
npx wrangler dev    # Website und MCP-Server zusammen unter http://localhost:8787
```

Wo was liegt, steht in [CLAUDE.md](CLAUDE.md).

## Datenmodell

Ein Eintrag ist eine YAML-Datei in `catalog/entries/`. Pflichtfelder: `id`, `name`, `type`, `summary`, `provider`,
`urls.home`, `access.auth`, `tags`, `provenance`. `commercial` steht nur dort, wo es bekannt ist. Das wichtigste optionale Feld ist `builds_on`: Es verknüpft
Projekte mit den APIs und Daten, auf denen sie aufbauen. Bei `type: api` ist
auch der Block `api` Pflicht: Adressmuster (`endpoint`), getesteter Aufruf (`test`), Hinweis bei fehlender Doku (`docs_note`) und der
Beleg, woher die API bekannt ist (`evidence`). Das vollständige Schema steht in `catalog/schema.json`.

## Lizenz

Der Programmcode steht unter der [Apache License 2.0](LICENSE).
Die eigenen Katalogtexte und Auswertungen stehen unter [CC BY 4.0](LICENSE-CC-BY-4.0): Jeder darf sie verwenden und ändern, wenn „Agent Hub Austria, agenthub.at“ als Quelle dabeisteht.
Daten und Texte anderer Anbieter in `catalog/` und `geo/` behalten die Bedingungen ihrer Quellen.
