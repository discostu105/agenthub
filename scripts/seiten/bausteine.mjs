// How building blocks look on the site: one row with install command, the box on a project's own page, and the overview.
import { config } from '../config.mjs';
import { LINKS, codeBox, page, section, sub } from './layout.mjs';
import { dateDe, esc } from './text.mjs';

// What a licence asks for, in one sentence. Only the families that occur; anything else is left to the licence text.
/** @type {[RegExp, string][]} */
const ASKS = [
  [
    /^(MIT(?!-0)|Apache-2\.0|BSD-|ISC|Zlib|BSL-1\.0)/,
    'Du darfst den Code auch in kommerziellen und geschlossenen Projekten verwenden, der Lizenztext muss dabeibleiben.',
  ],
  [/^(0BSD|MIT-0|Unlicense|CC0|WTFPL)/, 'Du darfst den Code ohne Auflagen verwenden.'],
  [
    /^AGPL/,
    'Wer den Code weitergibt oder damit einen Dienst im Netz betreibt, muss den Quellcode des Ganzen unter derselben Lizenz anbieten.',
  ],
  [/^GPL/, 'Wer ein Programm mit diesem Code weitergibt, muss den Quellcode des Ganzen unter derselben Lizenz anbieten.'],
  [/^(LGPL|MPL|EPL|EUPL)/, 'Änderungen an diesem Code müssen offen bleiben, wenn du ihn weitergibst.'],
];
export const licenceHint = (id) => ASKS.find(([re]) => re.test(id))?.[1] ?? '';

const isMcp = (e) => e.tags.includes('mcp') || /\bmcp\b/i.test(e.name);
/** @type {[string, string, string, (e: any) => boolean][]} */
const GROUPS = [
  ['mcp', 'Für KI-Agenten', 'MCP-Server, die einem Assistenten österreichische Daten zugänglich machen.', isMcp],
  ['pakete', 'Pakete für deinen Code', 'Mit einem Befehl eingebunden.', (e) => e.reuse.kind === 'package'],
  [
    'smart-home',
    'Für Home Assistant',
    'Integrationen und Karten, die sich über HACS installieren lassen.',
    (e) => e.reuse.kind === 'home-assistant',
  ],
  ['quellcode', 'Zum Weiterbauen', 'Ganze Programme mit offener Lizenz. Klonen, anpassen, veröffentlichen.', () => true],
];
export function groupBlocks(items) {
  // What works with a source from the catalog stands first, general tools from Austria follow.
  const blocks = items.filter((e) => e.reuse);
  const left = new Set([...blocks.filter((e) => e.builds_on?.length), ...blocks.filter((e) => !e.builds_on?.length)]);
  return GROUPS.map(([id, title, text, fits]) => {
    const list = [...left].filter(fits);
    for (const e of list) left.delete(e);
    return { id, title, text, list };
  }).filter((g) => g.list.length);
}

const LABEL = { package: 'Installieren', source: 'Klonen' };
const command = (e) => (e.reuse.command ? codeBox(/^npx /.test(e.reuse.command) ? 'Starten' : LABEL[e.reuse.kind], e.reuse.command) : '');
const hacs = (e) =>
  e.reuse.kind === 'home-assistant'
    ? `<p class="hacs"><a class="btn" href="${esc(e.reuse.page)}" rel="noopener">In HACS öffnen</a></p>`
    : '';

// One row: what it is, what it runs on, how to get it. `root` leads to the top of the site.
export function blockRow(e, byId, root) {
  const sources = (e.builds_on ?? []).map((id) => byId.get(id)).filter(Boolean);
  const facts = [e.reuse.language, e.reuse.license, `geändert am ${dateDe(e.reuse.pushed)}`]
    .filter(Boolean)
    .map((f) => `<span>${esc(f)}</span>`)
    .join('');
  return `<li class="block" id="${e.id}">
<h3><a href="${root}e/${e.id}/">${esc(e.name)}</a></h3>
<p>${esc(e.summary)}</p>
<p class="meta">${facts}</p>
${sources.length ? `<p class="onto">Nutzt ${sources.map((s) => `<a href="${root}e/${s.id}/">${esc(s.name)}</a>`).join(', ')}</p>` : ''}
${command(e)}${hacs(e)}
</li>`;
}

// On the page of a source: what is ready to use with it.
export function blocksFor(e, byId) {
  const list = e.used_by
    .map((id) => byId.get(id))
    .filter((o) => o?.reuse)
    .sort((a, b) => b.score - a.score);
  if (!list.length) return '';
  const shown = list.slice(0, 6);
  return `<section class="blocks" id="bausteine"><h2>${list.length === 1 ? 'Ein Baustein dafür' : 'Bausteine dafür'}</h2>
<p>${e.type === 'project' ? 'Offener, gepflegter Code, der darauf aufbaut.' : 'Offener, gepflegter Code, der diese Quelle schon verwendet.'}</p>
<ul>${shown.map((o) => blockRow({ ...o, builds_on: o.builds_on.filter((id) => id !== e.id) }, byId, '../../')).join('')}</ul>
${list.length > shown.length ? `<p><a href="../../?art=baustein&amp;quelle=${e.id}#katalog">Alle ${list.length} Bausteine für ${esc(e.name)}</a></p>` : ''}
</section>`;
}

// On the page of a building block itself.
export function useSection(e) {
  if (!e.reuse) return '';
  const r = e.reuse;
  const link = (url, label) => `<a href="${esc(url)}" rel="noopener">${esc(label)}</a>`;
  const from =
    r.kind === 'package' && r.version
      ? `Aus ${link(r.page, r.registry)}, Version ${esc(r.version)}. Laut ${esc(r.registry)} aus genau diesem Repository gebaut.`
      : r.kind === 'package'
        ? 'Direkt aus dem Repository.'
        : r.kind === 'home-assistant'
          ? 'Der Knopf öffnet dein eigenes Home Assistant. HACS muss dort eingerichtet sein.'
          : 'Direkt aus dem Repository. Wie es startet und ob es auch ein fertiges Paket gibt, steht in der README.';
  return `<section class="use-it" id="verwenden"><h2>So verwendest du es</h2>
${command(e)}${hacs(e)}
<p>${from}</p>
<dl class="facts plain">
<div><dt>Lizenz</dt><dd>${esc(r.license)}. ${licenceHint(r.license)}</dd></div>
${r.language ? `<div><dt>Sprache</dt><dd>${esc(r.language)}</dd></div>` : ''}
<div><dt>Letzte Änderung</dt><dd>${dateDe(r.pushed)}</dd></div>
<div><dt>Quellcode</dt><dd>${link(e.urls.repo, r.repo)}</dd></div>
</dl>
</section>`;
}

export function blocksPage(items, byId) {
  const groups = groupBlocks(items);
  const total = groups.reduce((n, g) => n + g.list.length, 0);
  return page({
    title: `Bausteine: offener Code zum Aufbauen | ${config.title}`,
    description: `${total} Pakete, MCP-Server, Integrationen und Programme mit offener Lizenz, auf denen du aufbauen kannst. Mit Installationsbefehl, Lizenz und letzter Änderung.`,
    root: '../',
    active: 'bausteine',
    body: sub({
      root: '../',
      title: 'Bausteine',
      lede: `${total} Projekte, auf denen du aufbauen kannst, statt von vorn zu beginnen. Jedes hat offenen Code, eine freie Lizenz und wurde im letzten Jahr geändert.`,
      links: LINKS(groups.map((g) => [`${g.title} (${g.list.length})`, `#${g.id}`])),
      body: `${groups.map((g) => section(g.id, g.title, `<p>${g.text}</p><ul class="blocklist">${g.list.map((e) => blockRow(e, byId, '../')).join('')}</ul>`)).join('\n')}
${section(
  'auswahl',
  'Wie die Auswahl entsteht',
  `<p>Automatisch und täglich. Ein Projekt steht hier, wenn GitHub eine anerkannte freie Lizenz erkennt, das Repository nicht archiviert ist und es in den letzten zwölf Monaten eine Änderung gab. Ob der Code gut ist, sagt das nicht.</p>
<p>Ein Paketname allein beweist nichts, denn einen freien Namen kann jeder belegen. Einen Befehl für PyPI oder npm zeigen wir deshalb nur, wenn das Verzeichnis bestätigt, dass die neueste Version aus genau diesem Repository gebaut wurde. Sonst führt der Befehl direkt zum Repository. Trotzdem gilt wie immer: lies, was du installierst.</p>
<p>Dein Paket steht nur mit <code>git clone</code> da? Veröffentliche es aus GitHub Actions mit Herkunftsnachweis, bei PyPI über einen <a href="https://docs.pypi.org/trusted-publishers/" rel="noopener">Trusted Publisher</a>, bei npm mit <a href="https://docs.npmjs.com/generating-provenance-statements" rel="noopener">Provenance</a>. Dann erscheint der Paketbefehl von selbst.</p>`,
)}
${section(
  'mitmachen',
  'Dein Projekt fehlt?',
  `<p>Schlag es vor, es genügt die Adresse des Repositorys. Eine Lizenzdatei ist der wichtigste Schritt, damit andere es verwenden dürfen. Baut dein Projekt auf einem anderen aus dem Katalog auf, schreib das dazu, dann werden die beiden verknüpft.</p>
<p><a class="btn" href="${esc(config.repo)}/issues/new?template=eintrag.yml">Projekt vorschlagen</a></p>`,
)}`,
    }),
  });
}
