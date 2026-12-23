// Finds out how a project can be reused: language, package and install command. Writes catalog/bausteine.json.
// An install command is something people paste into a terminal, so none is ever copied from a README. The package name
// comes from the repository, and it only counts if the registry (PyPI, npm, ...) links back to the very same repository.
import { join } from 'node:path';
import { CATALOG, loadEntries, readJson, writeJson, fetchWithTimeout, githubHeaders, githubRepo, mapLimit, today } from './lib.mjs';

export const FILE = join(CATALOG, 'bausteine.json');
const MAX_AGE_DAYS = 14;
export const ACTIVE_DAYS = 365;

const PYTHON = /^[A-Za-z0-9]([A-Za-z0-9._-]{0,80}[A-Za-z0-9])?$/;
const NPM = /^(@[a-z0-9][a-z0-9._-]{0,60}\/)?[a-z0-9][a-z0-9._-]{0,80}$/;
const CRATE = /^[A-Za-z][A-Za-z0-9_-]{0,60}$/;
const PACKAGIST = /^[a-z0-9][a-z0-9_.-]{0,60}\/[a-z0-9][a-z0-9_.-]{0,60}$/;

const json = async (url) => {
  const res = await fetchWithTimeout(url, { headers: url.startsWith('https://api.github.com/') ? githubHeaders() : { accept: 'application/json' } });
  if (!res.ok) { await res.body?.cancel(); return null; }
  return res.json();
};

// Does any of these addresses name this repository? "https://github.com/me/tool.git" and ".../tool#readme" do, ".../tool2" does not.
export function linksTo(repo, addresses) {
  const wanted = `github.com/${repo.toLowerCase()}`;
  return addresses.filter(Boolean).some((a) => {
    const text = String(a).toLowerCase();
    const at = text.replace('github.com:', 'github.com/').indexOf(wanted);
    return at >= 0 && !/^[\w-]|^\.(?!git\b)/.test(text.replace('github.com:', 'github.com/').slice(at + wanted.length));
  });
}

const REGISTRIES = {
  pypi: { valid: PYTHON, url: (n) => `https://pypi.org/pypi/${n}/json`, links: (d) => [d.info?.home_page, ...Object.values(d.info?.project_urls ?? {})], page: (n) => `https://pypi.org/project/${n}/`, label: 'PyPI', version: (d) => d.info?.version },
  npm: { valid: NPM, url: (n) => `https://registry.npmjs.org/${n.replace('/', '%2F')}/latest`, links: (d) => [typeof d.repository === 'string' ? d.repository.replace(/^github:/, 'github.com/') : d.repository?.url, d.homepage], page: (n) => `https://www.npmjs.com/package/${n}`, label: 'npm', version: (d) => d.version },
  crates: { valid: CRATE, url: (n) => `https://crates.io/api/v1/crates/${n}`, links: (d) => [d.crate?.repository, d.crate?.homepage], page: (n) => `https://crates.io/crates/${n}`, label: 'crates.io', version: (d) => d.crate?.max_stable_version },
  packagist: { valid: PACKAGIST, url: (n) => `https://repo.packagist.org/p2/${n}.json`, links: (d) => [Object.values(d.packages ?? {})[0]?.[0]?.source?.url], page: (n) => `https://packagist.org/packages/${n}`, label: 'Packagist', version: (d) => Object.values(d.packages ?? {})[0]?.[0]?.version },
};
const COMMAND = { pypi: (n) => `pip install ${n}`, npm: (n) => `npm install ${n}`, crates: (n) => `cargo add ${n}`, packagist: (n) => `composer require ${n}` };

// Package names a repository gives itself, plus names its README tells people to install. Only candidates: the registry decides.
export function candidates(files, readme = '') {
  const found = [];
  const add = (registry, name) => { if (name && REGISTRIES[registry].valid.test(name) && !found.some((f) => f.registry === registry && f.name === name)) found.push({ registry, name }); };
  let pkg = null;
  try { pkg = JSON.parse(files['package.json'] ?? 'null'); } catch { /* not ours to repair */ }
  if (pkg && !pkg.private) add('npm', pkg.name);
  add('pypi', /^\[(?:project|tool\.poetry)\][^[]*?^name\s*=\s*["']([^"']+)["']/ms.exec(files['pyproject.toml'] ?? '')?.[1]);
  add('pypi', /^\s*name\s*=\s*([^\s#]+)/m.exec(/\[metadata\]([^[]*)/.exec(files['setup.cfg'] ?? '')?.[1] ?? '')?.[1]);
  add('pypi', /\bname\s*=\s*["']([^"']+)["']/.exec(files['setup.py'] ?? '')?.[1]);
  add('crates', /^\[package\][^[]*?^name\s*=\s*"([^"]+)"/ms.exec(files['Cargo.toml'] ?? '')?.[1]);
  try { add('packagist', JSON.parse(files['composer.json'] ?? 'null')?.name); } catch { /* same */ }
  for (const [, name] of readme.matchAll(/\b(?:pip3?|uv pip|uv tool|pipx) install (?:-U |--upgrade )?["'`]?([A-Za-z0-9._-]+)/g)) add('pypi', name.replace(/[.]+$/, ''));
  for (const [, name] of readme.matchAll(/\buvx ([A-Za-z0-9._-]+)/g)) add('pypi', name);
  for (const [, name] of readme.matchAll(/\b(?:npm (?:install|i)|yarn add|pnpm add|npx)(?: -\S+)* ["'`]?(@?[a-z0-9][\w./-]*)/g)) add('npm', name);
  return found.slice(0, 8);
}

// A repository that changed hands keeps answering under its old name, and packages often still name that one.
async function sameRepo(repo, addresses, load) {
  if (linksTo(repo, addresses)) return true;
  const own = repo.split('/')[1].toLowerCase();
  const other = addresses.filter(Boolean).map((a) => /github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?(?:[/#?]|$)/i.exec(String(a))?.[1]).find((r) => r?.split('/')[1].toLowerCase() === own);
  return Boolean(other) && (await load(`https://api.github.com/repos/${other}`).catch(() => null))?.full_name?.toLowerCase() === repo.toLowerCase();
}

export async function published(repo, list, load = json) {
  for (const { registry, name } of list) {
    const r = REGISTRIES[registry];
    const data = await load(r.url(name)).catch(() => null);
    if (!data || !(await sameRepo(repo, r.links(data), load))) continue;
    // An npm package with a program of its own is run, not added to a project.
    const command = registry === 'npm' && data.bin && Object.keys(data.bin).length ? `npx ${name}` : COMMAND[registry](name);
    return { command, registry: r.label, page: r.page(name), ...(r.version(data) ? { version: String(r.version(data)).slice(0, 30) } : {}) };
  }
  return null;
}

const MANIFESTS = ['package.json', 'pyproject.toml', 'setup.cfg', 'setup.py', 'Cargo.toml', 'composer.json', 'go.mod'];

// `names` are the files and folders at the top. What cannot be installed from a registry may still be used straight from GitHub.
export function describe(repo, names, files, pack) {
  const has = (n) => names.includes(n);
  const url = `https://github.com/${repo}`;
  if (pack) return { kind: 'package', ...pack };
  if (has('hacs.json')) {
    const [owner, repository] = repo.split('/');
    return { kind: 'home-assistant', registry: 'HACS', page: `https://my.home-assistant.io/redirect/hacs_repository/?owner=${owner}&repository=${repository}&category=${has('custom_components') ? 'integration' : 'plugin'}` };
  }
  const module = /^module\s+(\S+)/m.exec(files['go.mod'] ?? '')?.[1];
  // The path of a Go module is its address, so it has to name this repository.
  if (module?.toLowerCase() === `github.com/${repo.toLowerCase()}`) return { kind: 'package', command: has('main.go') ? `go install ${module}@latest` : `go get ${module}`, registry: 'Go', page: `https://pkg.go.dev/${module}` };
  const python = /^\[(project|build-system|tool\.poetry)\]/m.test(files['pyproject.toml'] ?? '') || /setup\s*\(/.test(files['setup.py'] ?? '');
  // Applications often have a pyproject.toml only to list what they need; without a build section there is nothing to install.
  if (python && (/^\[build-system\]/m.test(files['pyproject.toml'] ?? '') || has('setup.py'))) return { kind: 'package', command: `pip install git+${url}`, registry: 'GitHub', page: url };
  if (has('DESCRIPTION') && has('NAMESPACE')) return { kind: 'package', command: `remotes::install_github("${repo}")`, registry: 'GitHub, für R', page: url };
  return { kind: 'source', command: `git clone ${url}.git` };
}

async function inspect(repo) {
  const api = `https://api.github.com/repos/${repo}`;
  const res = await fetchWithTimeout(`${api}/contents/`, { headers: githubHeaders() });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const names = (await res.json()).map((f) => f.name);
  const raw = async (name) => { const r = await fetchWithTimeout(`https://raw.githubusercontent.com/${repo}/HEAD/${name}`); return r.ok ? (await r.text()).slice(0, 200000) : ''; };
  const files = Object.fromEntries(await Promise.all(MANIFESTS.filter((n) => names.includes(n)).map(async (n) => [n, await raw(n)])));
  const readmeName = names.find((n) => /^readme(\.(md|rst|txt))?$/i.test(n));
  const readme = readmeName ? await raw(readmeName) : '';
  return describe(repo, names, files, await published(repo, candidates(files, readme)));
}

const OPEN = /^(MIT|MIT-0|Apache-2\.0|0BSD|ISC|Unlicense|Zlib|BSL-1\.0|WTFPL|CC0-1\.0|(L|A)?GPL-[23]\.\d(-only|-or-later)?|BSD-\d-Clause(-Clear)?|MPL-\d\.\d|EPL-\d\.\d|EUPL-\d\.\d|OSL-\d\.\d|Artistic-2\.0|CC-BY(-SA)?-4\.0)$/;

// A building block can be taken into another project: its code is public, its licence allows it, and somebody looks after it.
export function reusable(entry, metrics, now = Date.now()) {
  if (!githubRepo(entry.urls.repo) || !metrics || metrics.archived || entry.type !== 'project') return false;
  return OPEN.test(metrics.license ?? '') && now - Date.parse(metrics.pushed ?? 0) < ACTIVE_DAYS * 86400000;
}

// What the site and the API say about it, or null if it is no building block.
export function reuseOf(entry, metrics, found, now) {
  if (!found || !reusable(entry, metrics, now) || found.repo !== githubRepo(entry.urls.repo)) return null;
  const { checked, ...how } = found;
  return { ...how, license: metrics.license, ...(metrics.language ? { language: metrics.language } : {}), pushed: metrics.pushed };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const metrics = readJson(join(CATALOG, 'metrics.json'), {});
  const known = readJson(FILE, {});
  const entries = loadEntries().map((l) => l.entry).filter((e) => reusable(e, metrics[e.id]));
  const out = {};
  let looked = 0;
  await mapLimit(entries, 6, async (e) => {
    const old = known[e.id];
    const repo = githubRepo(e.urls.repo);
    if (old?.repo === repo && Date.now() - Date.parse(old.checked) < MAX_AGE_DAYS * 86400000) { out[e.id] = old; return; }
    try {
      out[e.id] = { repo, checked: today(), ...(await inspect(repo)) };
      looked++;
    } catch (err) {
      console.log(`  ${e.id}: ${err.message}`);
      if (old) out[e.id] = old;
    }
  });
  writeJson(FILE, Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b))));
  const count = (k) => Object.values(out).filter((b) => b.kind === k).length;
  console.log(`${entries.length} Bausteine, ${looked} neu angesehen: ${count('package')} Pakete, ${count('home-assistant')} für Home Assistant, ${count('source')} zum Klonen.`);
}
