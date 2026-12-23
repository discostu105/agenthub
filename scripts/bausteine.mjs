// Finds out how a project can be reused: language, package and install command. Writes catalog/bausteine.json.
// An install command is something people paste into a terminal. A name in a README or a manifest proves nothing, because
// anybody can register a name that was never published, and the link from a package to its repository is written by
// whoever publishes it. So a package only counts with provenance: PyPI and npm then attest which repository built it.
// Without that the command points at the repository itself.
import { join } from 'node:path';
import { CATALOG, loadEntries, readJson, writeJson, fetchWithTimeout, githubHeaders, githubRepo, mapLimit, today } from './lib.mjs';

export const FILE = join(CATALOG, 'bausteine.json');
const MAX_AGE_DAYS = 14;
export const ACTIVE_DAYS = 365;

const PYTHON = /^[A-Za-z0-9]([A-Za-z0-9._-]{0,80}[A-Za-z0-9])?$/;
const NPM = /^(@[a-z0-9][a-z0-9._-]{0,60}\/)?[a-z0-9][a-z0-9._-]{0,80}$/;

const json = async (url, accept = 'application/json') => {
  const res = await fetchWithTimeout(url, { headers: url.startsWith('https://api.github.com/') ? githubHeaders() : { accept } });
  if (!res.ok) { await res.body?.cancel(); return null; }
  return res.json();
};

// Which repository built the newest version, as attested by the registry. null without proof.
const REGISTRIES = {
  pypi: {
    valid: PYTHON, label: 'PyPI', page: (n) => `https://pypi.org/project/${n}/`,
    async origin(name, load) {
      const d = await load(`https://pypi.org/pypi/${name}/json`);
      const version = d?.info?.version;
      const file = d?.urls?.[0]?.filename;
      if (!version || !file) return null;
      const p = await load(`https://pypi.org/integrity/${name}/${encodeURIComponent(version)}/${encodeURIComponent(file)}/provenance`, 'application/vnd.pypi.integrity.v1+json');
      const publishers = (p?.attestation_bundles ?? []).map((b) => b.publisher);
      if (!publishers.length || publishers.some((x) => x?.kind !== 'GitHub' || x.repository !== publishers[0].repository)) return null;
      return { repo: publishers[0].repository, version, command: `pip install ${name}` };
    },
  },
  npm: {
    valid: NPM, label: 'npm', page: (n) => `https://www.npmjs.com/package/${n}`,
    async origin(name, load) {
      const path = name.replace('/', '%2F');
      const d = await load(`https://registry.npmjs.org/${path}/latest`);
      if (!d?.version || !d.dist?.attestations) return null;
      const a = await load(`https://registry.npmjs.org/-/npm/v1/attestations/${path}@${encodeURIComponent(d.version)}`);
      const slsa = a?.attestations?.find((x) => String(x.predicateType).startsWith('https://slsa.dev/provenance/'));
      if (!slsa) return null;
      const said = JSON.parse(Buffer.from(slsa.bundle.dsseEnvelope.payload, 'base64').toString());
      const repo = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(said.predicate?.buildDefinition?.externalParameters?.workflow?.repository ?? '')?.[1];
      // An npm package with a program of its own is run, not added to a project.
      return repo ? { repo, version: d.version, command: d.bin && Object.keys(d.bin).length ? `npx ${name}` : `npm install ${name}` } : null;
    },
  },
};

// Names worth asking the registry about. Only candidates: the attested origin decides.
export function candidates(files, readme = '') {
  const found = [];
  const add = (registry, name) => { if (name && REGISTRIES[registry].valid.test(name) && !found.some((f) => f.registry === registry && f.name === name)) found.push({ registry, name }); };
  let pkg = null;
  try { pkg = JSON.parse(files['package.json'] ?? 'null'); } catch { /* not ours to repair */ }
  if (pkg && !pkg.private) add('npm', pkg.name);
  add('pypi', /^\[(?:project|tool\.poetry)\][^[]*?^name\s*=\s*["']([^"']+)["']/ms.exec(files['pyproject.toml'] ?? '')?.[1]);
  add('pypi', /^\s*name\s*=\s*([^\s#]+)/m.exec(/\[metadata\]([^[]*)/.exec(files['setup.cfg'] ?? '')?.[1] ?? '')?.[1]);
  add('pypi', /\bname\s*=\s*["']([^"']+)["']/.exec(files['setup.py'] ?? '')?.[1]);
  for (const [, name] of readme.matchAll(/\b(?:pip3?|uv pip|uv tool|pipx) install (?:-U |--upgrade )?["'`]?([A-Za-z0-9._-]+)/g)) add('pypi', name.replace(/[.]+$/, ''));
  for (const [, name] of readme.matchAll(/\buvx ([A-Za-z0-9._-]+)/g)) add('pypi', name);
  for (const [, name] of readme.matchAll(/\b(?:npm (?:install|i)|yarn add|pnpm add|npx)(?: -\S+)* ["'`]?(@?[a-z0-9][\w./-]*)/g)) add('npm', name);
  return found.slice(0, 8);
}

// A repository that changed hands keeps answering under its old name, and older versions were built under that one.
async function sameRepo(repo, other, load) {
  if (other.toLowerCase() === repo.toLowerCase()) return true;
  return (await load(`https://api.github.com/repos/${other}`))?.full_name?.toLowerCase() === repo.toLowerCase();
}

export async function published(repo, list, load = json) {
  for (const { registry, name } of list) {
    const r = REGISTRIES[registry];
    try {
      const origin = await r.origin(name, load);
      if (!origin || !(await sameRepo(repo, origin.repo, load))) continue;
      return { command: origin.command, registry: r.label, page: r.page(name), version: String(origin.version).slice(0, 30) };
    } catch { /* no answer is no proof */ }
  }
  return null;
}

const MANIFESTS = ['package.json', 'pyproject.toml', 'setup.cfg', 'setup.py', 'go.mod'];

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
