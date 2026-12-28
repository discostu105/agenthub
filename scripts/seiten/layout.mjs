// The frame every page shares, and the small parts pages are put together from.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SITE_URL, config } from '../config.mjs';
import { viewOf } from '../karte.mjs';
import { STATUS_LABEL, themeColor, themeLabel } from '../katalog.mjs';
import { asset } from './assets.mjs';
import { filesBelow } from '../lib.mjs';
import { esc } from './text.mjs';
import { SIZE } from './vorschau.mjs';

// Line icons, one per theme plus a few for controls. They sit once in every page and are referenced with <use>.
const ICONS = {
  mobilitaet: '<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 11h14M8.500 21l1.500-4M15.500 21 14 17M9 14h.01M15 14h.01"/>',
  recht: '<path d="M12 4v16M8 20h8M5 7h14M5 7l-2.500 6a2.700 2.700 0 0 0 5 0zM19 7l-2.500 6a2.700 2.700 0 0 0 5 0z"/>',
  umwelt: '<path d="M7 18.500h10a4 4 0 0 0 .7-7.940A6 6 0 0 0 6.200 11.600 3.500 3.500 0 0 0 7 18.500z"/>',
  geo: '<path d="M9 4 3.500 6.500V20L9 17.500l6 2.500 5.500-2.500V4L15 6.500zM9 4v13.500M15 6.500V20"/>',
  energie: '<path d="M13 3 5 14h6l-1 7 8-11h-6z"/>',
  wirtschaft: '<rect x="3" y="8" width="18" height="12" rx="2"/><path d="M9 8V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18"/>',
  verwaltung: '<path d="M4 20h16M5 9.500h14L12 4zM7 9.500V17M12 9.500V17M17 9.500V17M5 17h14"/>',
  bildung:
    '<path d="M2.500 9.500 12 5l9.500 4.500L12 14zM6.500 11.500V16c0 1.300 2.500 2.500 5.500 2.500s5.500-1.200 5.500-2.500v-4.500M21.500 9.500V15"/>',
  sicherheit: '<path d="M12 3l7.500 2.500V11c0 4.800-3 8.200-7.500 10-4.500-1.800-7.500-5.200-7.500-10V5.500zM12 8v5M12 16.200h.01"/>',
  gesellschaft:
    '<path d="M4 7h16a1 1 0 0 1 1 1v2.200a2 2 0 0 0 0 3.600V16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2.200a2 2 0 0 0 0-3.600V8a1 1 0 0 1 1-1zM14 7v2M14 11v2M14 15v2"/>',
  weiteres:
    '<rect x="4" y="4" width="6.500" height="6.500" rx="1.500"/><rect x="13.500" y="4" width="6.500" height="6.500" rx="1.500"/><rect x="4" y="13.500" width="6.500" height="6.500" rx="1.500"/><rect x="13.500" y="13.500" width="6.500" height="6.500" rx="1.500"/>',
  suche: '<circle cx="11" cy="11" r="6.500"/><path d="m20 20-4.300-4.300"/>',
  filter: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  zu: '<path d="M6 6l12 12M18 6 6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  winkel: '<path d="m6 9 6 6 6-6"/>',
};
export const icon = (name) => `<svg class="i" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const SPRITE = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${Object.entries(ICONS)
  .map(([id, body]) => `<symbol id="i-${id}" viewBox="0 0 24 24">${body}</symbol>`)
  .join('')}</svg>`;

export const LINKS = (list) =>
  `<ul class="links">${list.map(([label, url, extra = ''], i) => `<li><a${i === 0 ? ' class="primary"' : ''} href="${esc(url)}"${extra}>${label}</a></li>`).join('')}</ul>`;

// Code to copy. The button appears once the script that serves it is running.
export const codeBox = (label, text, cls = '') =>
  `<figure class="code${cls && ` ${cls}`}"><figcaption>${label}<button type="button" class="copy" hidden>Kopieren</button></figcaption><pre tabindex="0"><code>${esc(text)}</code></pre></figure>`;

// Text pages: headings stand in the left column, everything else in the right one.
export const section = (id, title, body) => `<section class="sec" id="${id}"><h2>${title}</h2><div class="secbody">${body}</div></section>`;

// Every page but the start page and the map: a band of the night map with the title, then the content.
export function sub({ root, crumbs = '', title, tile: badge = '', lede = '', links = '', view = viewOf({}), cls = '', body }) {
  return `<main id="inhalt" class="sub">
<header class="band">
  <div class="bandmap" aria-hidden="true"><div style="--x:${(view.x * 100).toFixed(1)}%;--y:${(view.y * 100).toFixed(1)}%;--z:${view.zoom};background-image:url('${asset(root, 'nacht.svg')}')"></div>${view.label ? `<span class="here">${esc(view.label)}</span>` : ''}</div>
  <div class="bandin">
    ${crumbs ? `<p class="crumbs">${crumbs}</p>` : ''}
    <div class="dtitle">${badge}<h1>${title}</h1></div>
    ${lede ? `<p class="lede">${lede}</p>` : ''}
    ${links}
  </div>
</header>
<div class="wrap${cls && ` ${cls}`}">
${body}
</div>
</main>`;
}

// The menu holds what people come for: the catalog, places and examples, then one page for each kind of reader.
const NAV = [
  ['katalog', 'Katalog', '#katalog'],
  ['ort', 'Orte', 'ort/'],
  ['beispiele', 'Beispiele', 'beispiele/'],
  ['einstieg', 'KI-Einstieg', 'einstieg/'],
  ['entwickler', 'Für Entwickler', 'entwickler/'],
];

// Other views of the catalog. They are linked beside its list and at the foot of every page; the menu marks "Katalog" on them.
export const VIEWS = [
  ['bausteine', 'Bausteine', 'bausteine/'],
  ['karte', 'Karte', 'atlas/'],
  ['laender', 'Daten je Bundesland', 'laender/'],
  ['karte-bauen', 'Eine Karte bauen', 'karte-bauen/'],
  ['gebaut', 'Gebaut mit offenen Daten', 'gebaut/'],
];

// Side pages about the data itself. They are linked from the foot of every page and explained on "Über", not in the menu.
export const REPORTS = [
  ['lebensdauer', 'Was aus den Apps wurde', 'Wie viele der auf data.gv.at gemeldeten Anwendungen heute noch antworten.'],
  ['tote-links', 'Tote Links auf data.gv.at', 'Welche Datensätze auf Server verweisen, die es nicht gibt.'],
  ['aenderungen', 'Änderungen an den Quellen', 'Was die Quellen neu anbieten oder nicht mehr anbieten, auch als Feed.'],
];

// The site answers at several addresses (own domain, www, workers.dev). Every page names the one search engines should use.
export function canonical(html, address) {
  return html.includes('rel="canonical"')
    ? html
    : html.replace('</head>', `<link rel="canonical" href="${esc(address)}">\n<meta property="og:url" content="${esc(address)}">\n</head>`);
}

export function addCanonical(dir, site) {
  for (const file of filesBelow(dir)) {
    if (!/(^|\/)index\.html$/.test(file)) continue;
    const path = join(dir, file);
    writeFileSync(path, canonical(readFileSync(path, 'utf8'), `${site}/${file.replace(/index\.html$/, '')}`));
  }
}

// Preview images are drawn once per build. Services keep an image by its address, so a new one gets a new address.
let previews = {};
export function usePreviews(list) {
  previews = list;
}

function previewTags(id) {
  const p = previews[id];
  return p
    ? `<meta property="og:image" content="${SITE_URL}/vorschau/${id}.png?v=${p.version}">
<meta property="og:image:width" content="${SIZE.width}">
<meta property="og:image:height" content="${SIZE.height}">
<meta property="og:image:alt" content="${esc(p.alt)}">
<meta name="twitter:card" content="summary_large_image">
`
    : '';
}

export function page({ title, description, root, body, bodyClass = '', active = '', head = '', image = 'start' }) {
  const nav = NAV.map(
    ([id, label, href]) =>
      `<a href="${root}${href}"${id === active ? ' aria-current="page"' : id === 'katalog' && VIEWS.some(([view]) => view === active) ? ' aria-current="true"' : ''}>${label}</a>`,
  ).join('\n    ');
  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="theme-color" content="#0b1020">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:locale" content="de_AT">
${previewTags(image)}<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 3 3'%3E%3Cpath fill='%23c8102e' d='M0 0h3v3H0z'/%3E%3Cpath fill='%23fff' d='M0 1h3v1H0z'/%3E%3C/svg%3E">
<link rel="preload" href="${root}assets/plex.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${asset(root, 'style.css')}">
<link rel="alternate" type="application/json" href="${root}api/v1/catalog.json" title="Katalog als JSON">
<link rel="alternate" type="application/atom+xml" href="${root}aenderungen.xml" title="Änderungen an den Quellen">
${head}</head>
<body${bodyClass ? ` class="${bodyClass}"` : ''}>
<a class="skip" href="#inhalt">Zum Inhalt springen</a>
${SPRITE}
<header class="top">
  <div class="topin">
  <a class="brand" href="${root || './'}"><span class="flag" aria-hidden="true"></span>${esc(config.title)}</a>
  <nav id="nav" aria-label="Hauptnavigation" popover>
    ${nav}
  </nav>${
    /home|atlas-page/.test(bodyClass)
      ? ''
      : `
  <form class="jump" action="${root || './'}" method="get" role="search">${icon('suche')}<input name="q" type="search" placeholder="Suchen" aria-label="Katalog durchsuchen" autocomplete="off" data-search><kbd aria-hidden="true">/</kbd></form>`
  }
  <button type="button" class="menu" popovertarget="nav">Menü</button>
  </div>
</header>
${body}
<footer class="foot">
  <div class="footin">
  <p>Einträge werden automatisch gefunden und täglich geprüft. Beschreibungen können Fehler enthalten.</p>
  <p>${[...VIEWS, ['ueber', 'Über', 'ueber/']].map(([id, label, href]) => `<a href="${root}${href}"${id === active ? ' aria-current="page"' : ''}>${label}</a>`).join(' ')}</p>
  <p>${REPORTS.map(([id, label]) => `<a href="${root}${id}/"${id === active ? ' aria-current="page"' : ''}>${label}</a>`).join(' ')}</p>
  <p><a href="${esc(config.repo)}/issues/new?template=eintrag.yml">Eintrag vorschlagen</a> <a href="${esc(config.repo)}/issues/new">Fehler melden</a> <a href="${esc(config.repo)}">Quellcode auf GitHub</a>${config.owner ? ` <a href="${root}impressum/">Impressum</a> <a href="${root}datenschutz/">Datenschutz</a>` : ''}</p>
  </div>
</footer>
<script src="${asset(root, 'keys.js')}" defer></script>
</body>
</html>
`;
}

export function statusBadge(e) {
  return `<span class="status status-${e.status.state}">${STATUS_LABEL[e.status.state]}</span>`;
}
export const tile = (e) =>
  `<span class="tile" style="--c:${themeColor(e.theme)}" title="${esc(themeLabel(e.theme))}">${icon(e.theme)}</span>`;
export const mark = (e) => `<span class="tmark" style="--c:${themeColor(e.theme)}" title="${esc(themeLabel(e.theme))}"></span>`;
export const builders = (n) => (n === 1 ? '1 Eintrag baut darauf' : `${n} Einträge bauen darauf`);
