# AI Hub Austria

Ein offener Katalog für APIs, Datendienste und Projekte mit Österreich-Bezug. Er zeigt, was es gibt und was darauf aufbaut,
und er pflegt sich selbst: Einträge werden automatisch gefunden, beschrieben, geprüft und gereiht.

- Website: https://discostu105.github.io/ai-hub-austria/
- JSON-API: `api/v1/catalog.json`, `api/v1/entries/<id>.json`, `api/v1/schema.json`
- Für Agenten: `llms.txt` und ein MCP-Server (`mcp/`)

## Einen Eintrag vorschlagen

Ein [Issue mit der Vorlage „Eintrag vorschlagen“](https://github.com/discostu105/ai-hub-austria/issues/new?template=eintrag.yml)
anlegen und eine Adresse angeben. Mehr ist nicht nötig.

## Wie es funktioniert

```
Quellen ──► Agent-Pipeline ──► Git-Repo ──► Build ──► Website, JSON-API, llms.txt
(GitHub,     (beschreiben,      (eine YAML    (Status,     MCP-Server liest die JSON-API
 Issues)      hart prüfen)       je Eintrag)   Reihung)
```

Der Workflow `.github/workflows/pipeline.yml` läuft täglich und bei jedem Push:

| Schritt | Skript | Ergebnis |
| --- | --- | --- |
| Prüfen | `scripts/check.mjs` | `catalog/status.json`: erreichbar, gestört oder nicht erreichbar. Nach 30 Tagen ohne Antwort wird ein Eintrag archiviert. |
| Messen | `scripts/metrics.mjs` | `catalog/metrics.json`: GitHub-Sterne und letzte Aktivität |
| Finden | `scripts/discover.mjs` | `catalog/candidates.json`: neue Kandidaten aus der GitHub-Suche |
| Beschreiben | `scripts/enrich.mjs` | neue Dateien in `catalog/entries/`, Ablehnungen in `catalog/rejected.json` |
| Bauen | `scripts/build.mjs` | `dist/` mit Website und API |

### Aufnahme ohne Review

Ein Sprachmodell entwirft den Eintrag, entscheidet aber nicht über die Aufnahme. Das tun feste Prüfungen in `scripts/enrich.mjs`:

- Die Adresse ist öffentlich, nutzt https und antwortet.
- Der Österreich-Bezug ist belegt: `.at`-Adresse oder ein wörtliches Zitat aus der Quelle, das Österreich, ein Bundesland oder eine Stadt nennt.
- Links auf Doku und Spezifikation müssen zur selben Website oder zum selben Repository gehören, sonst entfallen sie.
- `builds_on` zählt nur, wenn die Quelle den anderen Eintrag tatsächlich nennt.
- Die Beschreibung enthält keine Links und kein Markup.
- Der Eintrag entspricht `catalog/schema.json`.

Alles, was die Pipeline von fremden Seiten liest, gilt als Daten und nie als Anweisung.

### Reihung

Die Bewertung (0 bis 100) setzt sich zusammen aus Verfügbarkeit, der Zahl der Einträge, die darauf aufbauen, und bei
Projekten mit Repository aus GitHub-Sternen und Aktivität. Details in `score()` in `scripts/build.mjs`.

## Einrichten

1. **GitHub Pages:** Settings > Pages > Source auf „GitHub Actions“ stellen. Bis dahin baut der Workflow die Website, veröffentlicht sie aber nicht.
2. **Sprachmodell:** Unter Settings > Secrets and variables > Actions das Secret `ANTHROPIC_API_KEY` anlegen. Ohne Schlüssel läuft alles außer der Aufnahme neuer Einträge. Über die Variable `ENRICH_MAX` lässt sich begrenzen, wie viele Kandidaten pro Lauf verarbeitet werden (Standard 5).
3. **Impressum:** In `site.config.json` das Feld `imprint_html` befüllen. Dann erscheint der Link im Seitenfuß.
4. **MCP-Server:** `cd mcp && npx wrangler deploy` mit einem Cloudflare-Konto. Die Adresse danach in `site.config.json` unter `mcp_url` eintragen.

## MCP-Server

Der Server in `mcp/` läuft als Cloudflare Worker, braucht keinen Schlüssel und hat zwei Arten von Tools.

**Katalog** (`mcp/worker.mjs`): `search_catalog`, `search_resources`, `get_entry`, `list_related` lesen die veröffentlichte JSON-API.

**Live-Abfragen** (`mcp/live.mjs`): Der Server fragt drei katalogisierte Dienste selbst ab und gibt gekürzte, einheitliche Antworten zurück.

| Tool | Dienst | Ergebnis |
| --- | --- | --- |
| `wiener_linien_stops` | Wiener Linien | Haltestellen nach Namen suchen |
| `wiener_linien_departures` | Wiener Linien | Abfahrten in Echtzeit an einer Haltestelle, wahlweise für eine Linie |
| `wiener_linien_disruptions` | Wiener Linien | aktuelle Störungen, wahlweise mit Aufzugsausfällen |
| `geosphere_current` | GeoSphere Austria | letzte Messwerte der nächstgelegenen Wetterstation |
| `geosphere_forecast` | GeoSphere Austria | stündliche Vorhersage für einen Punkt, bis 60 Stunden |
| `ris_search` | RIS | Bundesrecht, Landesrecht und Judikatur (Justiz, VfGH, VwGH) durchsuchen |
| `ris_document` | RIS | Text eines Paragraphen oder einer Entscheidung lesen |

Regeln für Live-Tools:

- Die Zieladressen stehen fest im Code. Kein Tool ruft eine Adresse auf, die der Aufrufer vorgibt; `ris_document` nimmt nur Adressen unter `https://ogd.ris.bka.gv.at/Dokumente/`.
- Antworten werden kurz zwischengespeichert (Abfahrten 20 Sekunden, Störungen 1 Minute, Messwerte 5 Minuten, Vorhersage 30 Minuten, RIS 10 bis 60 Minuten), damit viele gleiche Fragen die Dienste nicht belasten.
- Jede Antwort nennt Quelle und Lizenz (alle drei CC BY 4.0). Wer die Inhalte weitergibt, muss die Quelle nennen.
- Fehler der Dienste kommen als Tool-Fehler zurück, nicht als leere Ergebnisse.
- Ein weiterer Dienst ist ein Eintrag in `LIVE_TOOLS` und `HANDLERS` plus ein Test mit einer echten, gekürzten Antwort in `test/live.test.mjs`.

Der Zwischenspeicher lebt nur im Speicher einer Worker-Instanz. Eine Begrenzung der Aufrufe je Client gibt es im Code nicht; dafür ist eine Rate-Limiting-Regel in Cloudflare vorgesehen.

## Lokal

```sh
npm ci
npm test          # Schema, Prüfregeln, Reihung, MCP-Server
npm run build     # schreibt dist/
npx serve dist
```

## Datenmodell

Ein Eintrag ist eine YAML-Datei in `catalog/entries/`. Pflichtfelder: `id`, `name`, `type`, `summary`, `provider`,
`commercial`, `urls.home`, `access.auth`, `tags`, `provenance`. Das wichtigste optionale Feld ist `builds_on`: Es verknüpft
Projekte mit den APIs und Daten, auf denen sie aufbauen. Das vollständige Schema steht in `catalog/schema.json`.
