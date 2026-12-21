// Builds the static site, the JSON API and llms.txt into dist/.
import { cpSync, mkdirSync, rmSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, CATALOG, loadEntries, catalogErrors, readJson, writeJson } from './lib.mjs';

const DIST = join(ROOT, 'dist');
const config = readJson(join(ROOT, 'site.config.json'));
const SITE_URL = (process.env.SITE_URL ?? config.url).replace(/\/$/, '');

const TYPE_LABEL = { api: 'API', 'data-service': 'Datendienst', project: 'Projekt', product: 'Produkt' };
const LEVEL_LABEL = { bund: 'Bund', land: 'Länder', gemeinde: 'Gemeinde', forschung: 'Forschung', community: 'Community', unternehmen: 'Unternehmen' };
const AUTH_LABEL = { none: 'ohne Anmeldung', 'api-key': 'API-Key nötig', registration: 'Registrierung nötig', oauth: 'OAuth', unknown: 'unbekannt' };
const STATUS_LABEL = { live: 'erreichbar', degraded: 'gestört', down: 'nicht erreichbar', unverified: 'noch ungeprüft' };

export function score(entry, status, metrics, dependents) {
  const availability = { live: 40, unverified: 20, degraded: 10, down: 0 }[status];
  let sum = availability + Math.min(dependents, 2) * 15;
  let max = 70;
  if (metrics) {
    max += 30;
    sum += 20 * Math.min(1, Math.log10((metrics.stars ?? 0) + 1) / 3.5);
    const age = (Date.now() - Date.parse(metrics.pushed ?? 0)) / 86400000;
    sum += age < 90 ? 10 : age < 365 ? 5 : 0;
  }
  return Math.round((100 * sum) / max);
}

export function assemble(entries, statusMap, metricsMap) {
  const usedBy = new Map(entries.map((e) => [e.id, []]));
  for (const e of entries) for (const ref of e.builds_on ?? []) usedBy.get(ref)?.push(e.id);
  return entries
    .map((e) => {
      const s = statusMap[e.id];
      const status = s?.status ?? 'unverified';
      return {
        ...e,
        status: { state: status, checked: s?.checked ?? null, archived: s?.archived === true },
        metrics: metricsMap[e.id] ?? null,
        used_by: usedBy.get(e.id),
        score: score(e, status, metricsMap[e.id], usedBy.get(e.id).length),
      };
    })
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'de'));
}

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function page({ title, description, root, body }) {
  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="stylesheet" href="${root}assets/style.css">
<link rel="alternate" type="application/json" href="${root}api/v1/catalog.json" title="Katalog als JSON">
</head>
<body>
<header class="top">
  <a class="brand" href="${root || './'}"><span class="flag" aria-hidden="true"></span>${esc(config.title)}</a>
  <nav aria-label="Hauptnavigation">
    <a href="${root}api/v1/catalog.json">JSON-API</a>
    <a href="${root}llms.txt">llms.txt</a>
    <a href="${esc(config.repo)}/issues/new?template=eintrag.yml">Eintrag vorschlagen</a>
  </nav>
</header>
${body}
<footer class="foot">
  <p>Einträge werden automatisch gefunden, beschrieben und täglich geprüft. Beschreibungen können Fehler enthalten.
  <a href="${esc(config.repo)}/issues/new">Fehler melden</a></p>
  <p><a href="${esc(config.repo)}">Quellcode und Daten auf GitHub</a>${config.imprint_html ? ` <a href="${root}impressum/">Impressum</a>` : ''}</p>
</footer>
</body>
</html>
`;
}

function statusBadge(e) {
  return `<span class="status status-${e.status.state}">${STATUS_LABEL[e.status.state]}</span>`;
}

function indexPage(items) {
  const rows = items.map((e, i) => `
    <li class="row" data-type="${e.type}" data-ai="${e.ai ? 1 : 0}" data-commercial="${e.commercial ? 1 : 0}"
        data-text="${esc([e.name, e.summary, e.provider.name, e.tags.join(' '), e.region ?? ''].join(' ').toLowerCase())}">
      <span class="rank">${i + 1}</span>
      <div class="main">
        <a class="name" href="e/${e.id}/">${esc(e.name)}</a>
        ${e.commercial ? '<span class="mark">kommerziell</span>' : ''}${e.ai ? '<span class="mark">KI</span>' : ''}
        <p class="summary">${esc(e.summary)}</p>
      </div>
      <span class="provider">${esc(e.provider.name)}</span>
      <span class="type">${TYPE_LABEL[e.type]}</span>
      ${statusBadge(e)}
      <span class="score" title="Bewertung aus Verfügbarkeit, GitHub-Aktivität und Zahl der darauf aufbauenden Einträge"><span class="bar"><i style="width:${e.score}%"></i></span>${e.score}</span>
    </li>`).join('');
  const types = Object.entries(TYPE_LABEL).filter(([t]) => items.some((e) => e.type === t));
  return page({
    title: `${config.title}: APIs, Daten und Projekte aus Österreich`,
    description: 'Offener, automatisch gepflegter Katalog für APIs, Datendienste und Projekte mit Österreich-Bezug. Für Menschen durchsuchbar, für Agenten per JSON und MCP abrufbar.',
    root: '',
    body: `<main>
<section class="hero">
  <h1>Womit man in Österreich bauen kann</h1>
  <p class="lede">Öffentliche APIs, offene Daten und die Projekte, die daraus entstehen. Täglich automatisch geprüft, nach Nutzen gereiht.</p>
  <label class="search"><span class="sr">Katalog durchsuchen</span>
    <input id="q" type="search" placeholder="Suchen: Wetter, Öffi, Recht, MCP" autocomplete="off">
  </label>
  <div class="filters" role="group" aria-label="Filter">
    <button type="button" class="chip" data-type="" aria-pressed="true">Alle</button>
    ${types.map(([t, label]) => `<button type="button" class="chip" data-type="${t}" aria-pressed="false">${label === 'API' ? 'APIs' : label + 'e'}</button>`).join('\n    ')}
    <label class="check"><input type="checkbox" id="ai"> nur mit KI-Bezug</label>
    <label class="check"><input type="checkbox" id="free"> ohne kommerzielle Angebote</label>
  </div>
</section>
<section aria-label="Katalog">
  <p class="count" id="count" aria-live="polite">${items.length} Einträge</p>
  <ol class="list" id="list">${rows}
  </ol>
  <p class="empty" id="empty" hidden>Kein Eintrag passt zu dieser Suche. Fehlt etwas? <a href="${esc(config.repo)}/issues/new?template=eintrag.yml">Eintrag vorschlagen</a></p>
</section>
</main>
<script src="assets/app.js" defer></script>`,
  });
}

function entryPage(e, byId) {
  const link = (id) => `<li><a href="../${id}/">${esc(byId.get(id).name)}</a></li>`;
  const fact = (label, value) => (value ? `<div><dt>${label}</dt><dd>${value}</dd></div>` : '');
  const links = [['Website', e.urls.home], ['Dokumentation', e.urls.docs], ['Spezifikation', e.urls.spec], ['Quellcode', e.urls.repo]]
    .filter(([, url]) => url)
    .map(([label, url]) => `<li><a href="${esc(url)}" rel="noopener">${label}</a></li>`).join('');
  const checked = e.status.checked ? `, geprüft am ${new Date(e.status.checked).toLocaleDateString('de-AT', { timeZone: 'Europe/Vienna' })}` : '';
  return page({
    title: `${e.name} | ${config.title}`,
    description: e.summary,
    root: '../../',
    body: `<main class="entry">
<p class="back"><a href="../../">Zurück zum Katalog</a></p>
<h1>${esc(e.name)}</h1>
<p class="lede">${esc(e.summary)}</p>
<ul class="links">${links}</ul>
<dl class="facts">
  ${fact('Anbieter', `${esc(e.provider.name)} (${LEVEL_LABEL[e.provider.level]})`)}
  ${fact('Art', TYPE_LABEL[e.type] + (e.commercial ? ', kommerzielles Angebot' : ''))}
  ${fact('Zugang', AUTH_LABEL[e.access.auth])}
  ${fact('Lizenz', esc(e.access.license ?? e.metrics?.license ?? ''))}
  ${fact('Formate', esc((e.access.formats ?? []).join(', ')))}
  ${fact('Region', esc(e.region))}
  ${fact('Status', `${statusBadge(e)}${checked}`)}
  ${fact('GitHub', e.metrics ? `${e.metrics.stars} Sterne` : '')}
  ${fact('Bewertung', `${e.score} von 100`)}
  ${fact('Schlagwörter', esc(e.tags.join(', ')))}
</dl>
${e.example ? `<h2>Beispielaufruf</h2><pre><code>${esc(e.example)}</code></pre>` : ''}
${e.builds_on?.length ? `<h2>Baut auf</h2><ul class="rel">${e.builds_on.map(link).join('')}</ul>` : ''}
${e.used_by.length ? `<h2>Wird genutzt von</h2><ul class="rel">${e.used_by.map(link).join('')}</ul>` : ''}
<p class="note">${e.provenance.generated === 'llm' ? 'Diese Beschreibung wurde automatisch erstellt.' : ''}
Aufgenommen am ${new Date(e.provenance.added).toLocaleDateString('de-AT')}.
<a href="../../api/v1/entries/${e.id}.json">Eintrag als JSON</a></p>
</main>`,
  });
}

function llmsTxt(items) {
  const lines = items.map((e) => `- [${e.name}](${SITE_URL}/api/v1/entries/${e.id}.json): ${TYPE_LABEL[e.type]}, ${e.provider.name}. ${e.summary}`);
  return `# ${config.title}

> Katalog für APIs, Datendienste und Projekte mit Österreich-Bezug. Automatisch gepflegt und täglich geprüft.

Der gesamte Katalog liegt als JSON unter ${SITE_URL}/api/v1/catalog.json, das Schema eines Eintrags unter ${SITE_URL}/api/v1/schema.json.
Felder je Eintrag: urls (home, docs, spec, repo), access (auth, license, formats), builds_on und used_by (Abhängigkeiten zwischen Einträgen), status, score.
${config.mcp_url ? `MCP-Server: ${config.mcp_url}\n` : ''}
## Einträge

${lines.join('\n')}
`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const loaded = loadEntries();
  const problems = catalogErrors(loaded);
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }

  const all = assemble(loaded.map((l) => l.entry), readJson(join(CATALOG, 'status.json'), {}), readJson(join(CATALOG, 'metrics.json'), {}));
  const items = all.filter((e) => !e.status.archived);
  const byId = new Map(all.map((e) => [e.id, e]));
  for (const e of items) {
    e.builds_on = (e.builds_on ?? []).filter((id) => !byId.get(id).status.archived);
    e.used_by = e.used_by.filter((id) => !byId.get(id).status.archived);
  }

  rmSync(DIST, { recursive: true, force: true });
  mkdirSync(join(DIST, 'assets'), { recursive: true });
  cpSync(join(ROOT, 'site'), join(DIST, 'assets'), { recursive: true });
  const fontDir = join(ROOT, 'node_modules', '@fontsource-variable', 'archivo', 'files');
  const font = existsSync(fontDir) && readdirSync(fontDir).find((f) => /^archivo-latin-wdth-normal\.woff2$/.test(f));
  if (font) cpSync(join(fontDir, font), join(DIST, 'assets', 'archivo.woff2'));

  writeFileSync(join(DIST, 'index.html'), indexPage(items));
  writeFileSync(join(DIST, '.nojekyll'), '');
  for (const e of items) {
    mkdirSync(join(DIST, 'e', e.id), { recursive: true });
    writeFileSync(join(DIST, 'e', e.id, 'index.html'), entryPage(e, byId));
    writeJson(join(DIST, 'api', 'v1', 'entries', `${e.id}.json`), e);
  }
  writeJson(join(DIST, 'api', 'v1', 'catalog.json'), { generated: new Date().toISOString(), count: items.length, entries: items });
  cpSync(join(CATALOG, 'schema.json'), join(DIST, 'api', 'v1', 'schema.json'));
  writeFileSync(join(DIST, 'llms.txt'), llmsTxt(items));
  if (config.imprint_html) {
    mkdirSync(join(DIST, 'impressum'), { recursive: true });
    writeFileSync(join(DIST, 'impressum', 'index.html'), page({ title: `Impressum | ${config.title}`, description: 'Impressum', root: '../', body: `<main class="entry"><h1>Impressum</h1>${config.imprint_html}</main>` }));
  }
  console.log(`${items.length} Einträge gebaut${all.length > items.length ? `, ${all.length - items.length} archiviert` : ''}.`);
}
