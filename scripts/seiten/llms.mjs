// llms.txt and llms-full.txt.
import { MCP_URL, SITE_URL, config } from '../config.mjs';
import { COLUMNS } from '../datensaetze.mjs';
import { AUTH_LABEL, TYPE_LABEL, shelfOf } from '../katalog.mjs';
import { num } from './text.mjs';

// llms.txt stays short enough to read in one go: how to ask, then the sources. llms-full.txt adds the projects.
export function llmsTxt(items, full, snapshots) {
  // Some summaries come from strangers. Without brackets they cannot add links of their own.
  const plain = (text) => text.replace(/[[\]]/g, '');
  const line = (e) =>
    `- [${e.name}](${SITE_URL}/api/v1/entries/${e.id}.json): ${TYPE_LABEL[shelfOf(e)]}, ${e.provider.name}, ${AUTH_LABEL[e.access.auth]}. ${plain(e.summary)}`;
  const sources = items.filter((e) => e.type === 'api' || e.type === 'data-service');
  const projects = items.filter((e) => !sources.includes(e) && !e.reuse);
  const blocks = items.filter((e) => e.reuse);
  const block = (e) =>
    `- [${e.name}](${SITE_URL}/api/v1/entries/${e.id}.json): ${[e.reuse.command ? `\`${e.reuse.command}\`` : 'Home Assistant (HACS)', e.reuse.license, e.reuse.language, e.builds_on?.length ? `uses ${e.builds_on.join(', ')}` : ''].filter(Boolean).join(', ')}. ${/^.{20,}?[.!?](?= [A-ZÄÖÜ]|$)/.exec(e.summary)?.[0] ?? e.summary}`;
  const ask = MCP_URL
    ? `
- MCP server (best way, no key): ${MCP_URL}
  Search, details of every entry, and live answers: Vienna departures, weather, Austrian law, figures and maps from Statistik Austria, electricity and fuel prices, companies.
- Without MCP: GET ${new URL('/api/v1/search', MCP_URL)}?q=weather+forecast+vienna
  Whole questions in German or English. Optional: type (api, data-service, project), auth (none, api-key, registration), limit.
  "match": "weak" means nothing fits well, "missing" lists the words that were not found. "matching_datasets" are single datasets at data.gv.at with link and licence; the MCP tool search_resources finds more of them. "by_state" is the checked answer for topics each state publishes on its own.`
    : '';
  return `# ${config.title}

> Catalog of APIs, open data services and projects related to Austria, maintained automatically and checked daily. Texts are German.
> Katalog für APIs, Datendienste und Projekte mit Österreich-Bezug. Automatisch gepflegt und täglich geprüft.

## How to use it
${ask}
- Municipalities and Vienna districts with official code, coordinates, population: ${SITE_URL}/api/v1/orte.csv${MCP_URL ? ` or one place: GET ${new URL('/api/v1/ort', MCP_URL)}?q=Graz` : ''}
- What data exists about one municipality, with ready-made calls and questions: ${SITE_URL}/api/v1/orte/{code}.json, for people ${SITE_URL}/ort/{name}/
- Which of the nine states publishes kindergartens, flood zones, traffic counts and doctors, checked by hand with address, format, date and gaps: ${SITE_URL}/api/v1/laenderthemen.json
- Pharmacies, schools, hospitals, wind turbines, ski lifts and other places in all of Austria from OpenStreetMap as GeoJSON (ODbL), list of kinds: ${SITE_URL}/api/v1/osm/index.json
- Starter kit for maps of Austria (boundaries, population grid, buildings, terrain, timetable) with programs that run as they are: ${SITE_URL}/karte-bauen/
- One entry with address pattern, access, licence, contents and, for many APIs, tested calls with pitfalls: ${SITE_URL}/api/v1/entries/{id}.json
- Short guide in Markdown (tested calls, parameters, pitfalls, licence): ${SITE_URL}/e/{id}/anleitung.md, for ${items
    .filter((e) => e.calls)
    .map((e) => e.id)
    .join(', ')}
- Everything at once: ${SITE_URL}/api/v1/catalog.json (several MB, too large for most contexts; prefer the search). Schema: ${SITE_URL}/api/v1/schema.json
- Licence: texts and evaluations of this catalog are CC BY 4.0, credit "Agent Hub Austria, agenthub.at". The sources keep their own licences, see each entry.
- All ${num(items.reduce((n, e) => n + e.resources.length, 0))} endpoints, map layers and datasets of the sources: ${SITE_URL}/api/v1/resources.json${
    snapshots.length
      ? `
- All ${num(snapshots[0].rows)} datasets at data.gv.at as one Parquet file for SQL (DuckDB, pandas), one row each with publisher, municipality code gkz, dates, licence and links: ${SITE_URL}/api/v1/datensaetze.parquet. It lists what exists, not the data itself. Columns: ${COLUMNS.map(([name]) => name).join(', ')}. Weekly snapshots: ${SITE_URL}/api/v1/datensaetze.json`
      : ''
  }

## APIs and data services

${sources.map(line).join('\n')}

## Building blocks

Open source, free licence, changed within the last year. A package name is only given if PyPI or npm attest that it was built from this repository, otherwise the command points at the repository itself. As JSON: ${SITE_URL}/api/v1/bausteine.json

${blocks.map(block).join('\n')}

## Applications

${full ? projects.map(line).join('\n') : `${num(projects.length)} applications that build on these sources are listed in ${SITE_URL}/llms-full.txt`}
`;
}
