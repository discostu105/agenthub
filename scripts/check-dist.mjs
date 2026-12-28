// Checks the finished website in dist/: does every internal link lead somewhere, are the pages there that everything
// else points to, did a missing value end up in the HTML? The unit tests see single functions, this sees the result.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { ROOT, filesBelow, isMain, readJson } from './lib.mjs';

const PAGES = [
  'index.html',
  '404.html',
  'atlas/index.html',
  'aenderungen/index.html',
  'bausteine/index.html',
  'beispiele/index.html',
  'einstieg/index.html',
  'gebaut/index.html',
  'karte-bauen/index.html',
  'laender/index.html',
  'entwickler/index.html',
  'lebensdauer/index.html',
  'ort/index.html',
  'tote-links/index.html',
  'ueber/index.html',
];
const FILES = [
  'aenderungen.xml',
  'llms.txt',
  'llms-full.txt',
  'robots.txt',
  'sitemap.xml',
  ...[
    'atlas',
    'catalog',
    'changes',
    'datensatzsuche',
    'laenderthemen',
    'orte',
    'osm/index',
    'resources',
    'schema',
    'search-index',
    'tote-links',
    'wegweiser',
  ].map((n) => `api/v1/${n}.json`),
];
// A missing value printed as an attribute, as a piece of an address or as the whole content of an element. The word alone
// may be part of a title somebody else wrote.
const MISSING = /(?:[>"/=]\s*(?:undefined|NaN|null)\s*[<"/])|\[object (?:Object|Promise)\]/;

const decode = (s) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

// The addresses a page refers to on this site, as [file or folder, anchor]. `page` is its path below the root.
export function internalLinks(html, page, site) {
  const base = `${site}/${page.replace(/index\.html$/, '')}`;
  // On GitHub Pages the site lives below a folder.
  const { origin, pathname } = new URL(`${site}/`);
  return [...html.matchAll(/\s(?:href|src)="([^"]*)"/g)].flatMap(([, raw]) => {
    const url = URL.parse(decode(raw), base);
    if (!url || url.origin !== origin) return [];
    const path = url.pathname.startsWith(pathname) ? url.pathname.slice(pathname.length) : url.pathname;
    return [[decodeURIComponent(path), decodeURIComponent(url.hash.slice(1))]];
  });
}

// `read(path)` returns the text of a file, `has(path)` whether something is served there. Returns the problems found.
export function checkPages(pages, { read, has, site }) {
  const problems = [];
  const anchors = new Map();
  const wanted = [];
  for (const page of pages) {
    const html = read(page);
    const missing = MISSING.exec(html);
    if (missing)
      problems.push(`${page}: fehlender Wert: ${html.slice(Math.max(0, missing.index - 60), missing.index + 40).replace(/\s+/g, ' ')}`);
    if (!/<title>[^<]+<\/title>/.test(html)) problems.push(`${page}: kein Titel`);
    const ids = [...html.matchAll(/\sid="([^"]*)"/g)].map((m) => decode(m[1]));
    anchors.set(page, new Set(ids));
    const twice = ids.find((id, i) => ids.indexOf(id) !== i);
    if (twice !== undefined) problems.push(`${page}: id "${twice}" kommt mehrfach vor`);
    for (const [path, anchor] of internalLinks(html, page, site)) wanted.push([page, path, anchor]);
  }
  const known = new Map();
  for (const [page, path, anchor] of wanted) {
    if (!known.has(path)) known.set(path, has(path));
    if (!known.get(path)) problems.push(`${page}: Link ins Leere: /${path}`);
    const target = path === '' || path.endsWith('/') ? `${path}index.html` : path;
    if (anchor && anchors.has(target) && !anchors.get(target).has(anchor)) problems.push(`${page}: Anker fehlt: /${path}#${anchor}`);
  }
  return problems;
}

if (isMain(import.meta.url)) {
  const DIST = join(ROOT, 'dist');
  const site = (process.env.SITE_URL ?? readJson(join(ROOT, 'site.config.json')).url).replace(/\/$/, '');
  const pages = filesBelow(DIST)
    .filter((f) => f.endsWith('.html'))
    .map((f) => f.split('\\').join('/'))
    .sort();
  const redirects = existsSync(join(DIST, '_redirects'))
    ? readFileSync(join(DIST, '_redirects'), 'utf8')
        .split('\n')
        .map((l) => l.split(' ')[0].slice(1))
        .filter(Boolean)
    : [];
  // The worker answers these itself, see wrangler.toml.
  const served = new Set([...redirects, 'mcp', 'api/v1/search', 'api/v1/ort', 'api/v1/feedback']);
  const has = (path) => {
    if (served.has(path)) return true;
    const file = join(DIST, posix.normalize(path || '.'));
    if (!existsSync(file)) return false;
    return !statSync(file).isDirectory() || existsSync(join(file, 'index.html'));
  };
  const problems = [
    ...[...PAGES, ...FILES]
      .filter((f) => !existsSync(join(DIST, f)) || !statSync(join(DIST, f)).size)
      .map((f) => `${f} fehlt oder ist leer`),
    ...checkPages(pages, { read: (p) => readFileSync(join(DIST, p), 'utf8'), has, site }),
  ];
  if (problems.length) {
    console.error(problems.slice(0, 50).join('\n'));
    console.error(`\n${problems.length} Problem(e) auf ${pages.length} Seiten.`);
    process.exit(1);
  }
  console.log(`${pages.length} Seiten geprüft: alle internen Links führen ans Ziel.`);
}
