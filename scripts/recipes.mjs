// Call recipes: tested calls for an API, one file per entry under catalog/recipes/.
// Run daily, this calls every example and writes to catalog/recipe-status.json whether the answer still has the promised fields.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import { CATALOG, DAY, isMain, isPublicHttpsUrl, readJson, writeJson } from './lib.mjs';
import { fetchWithTimeout, mapLimit, sleep } from './net.mjs';

const DIR = join(CATALOG, 'recipes');
const STATUS_FILE = join(CATALOG, 'recipe-status.json');
const MAX_BYTES = 5_000_000;

export function loadRecipes() {
  if (!existsSync(DIR)) return {};
  return Object.fromEntries(
    readdirSync(DIR)
      .filter((f) => f.endsWith('.yaml'))
      .sort()
      .map((f) => [f.slice(0, -5), YAML.parse(readFileSync(join(DIR, f), 'utf8'))]),
  );
}

const names = (template) => [...String(template ?? '').matchAll(/\{(\w+)\}/g)].map((m) => m[1]);

// The call with the example values filled in.
export function exampleCall({ method = 'GET', url, body, params = {} }) {
  const value = (name) => String(params[name].example);
  return {
    method,
    url: url.replace(/\{(\w+)\}/g, (_, n) => encodeURIComponent(value(n))),
    ...(body ? { body: body.replace(/\{(\w+)\}/g, (_, n) => JSON.stringify(value(n)).slice(1, -1)) } : {}),
  };
}

// Returns human-readable problems with the recipes themselves, without calling anything.
export function recipeErrors(recipes, ids) {
  const problems = [];
  for (const [id, recipe] of Object.entries(recipes)) {
    const say = (text) => problems.push(`recipes/${id}.yaml: ${text}`);
    if (!ids.has(id)) say('kein Eintrag mit dieser Kennung');
    if (!recipe?.calls?.length) {
      say('calls fehlt');
      continue;
    }
    if (new Set(recipe.calls.map((c) => c.name)).size !== recipe.calls.length) say('zwei Aufrufe heißen gleich');
    for (const c of recipe.calls) {
      const used = new Set([...names(c.url), ...names(c.body)]);
      const params = c.params ?? {};
      for (const n of used) if (params[n]?.example === undefined || !params[n]?.hint) say(`${c.name}: {${n}} braucht hint und example`);
      for (const [n, p] of Object.entries(params)) {
        if (!used.has(n)) say(`${c.name}: ${n} kommt in der Adresse nicht vor`);
        if (p.values && !p.values.includes(p.example)) say(`${c.name}: example von ${n} steht nicht in values`);
      }
      if (!c.name || !c.returns) say('name und returns sind Pflicht');
      if (![undefined, 'GET', 'POST'].includes(c.method)) say(`${c.name}: method muss GET oder POST sein`);
      if (!c.expect && !c.expect_text && !c.expect_type) say(`${c.name}: expect, expect_text oder expect_type fehlt`);
      if (!isPublicHttpsUrl(String(c.url).replace(/\{\w+\}/g, 'x'))) say(`${c.name}: keine öffentliche https-Adresse`);
    }
  }
  return problems;
}

// One failed connection says little about an API: the test runs from a single place once a day. For three days
// after the last success the last good result stands. A wrong answer counts at once.
export function settled(last) {
  if (!last || last.ok || !/^(nicht erreichbar|Zeitüberschreitung|HTTP (429|5\d\d))$/.test(last.problem)) return last;
  return last.last_ok && Date.parse(last.checked) - Date.parse(last.last_ok) < 3 * DAY ? { ok: true, checked: last.last_ok } : last;
}

// What the site and the MCP server publish: every call with a filled-in example and the result of the last test.
export function publishedCalls({ calls }, status = {}) {
  return calls.map((c) => {
    const { url, body } = exampleCall(c);
    const last = settled(status[c.name]);
    return {
      name: c.name,
      method: c.method ?? 'GET',
      url: c.url,
      body: c.body,
      params: c.params,
      example_url: url,
      example_body: body,
      returns: c.returns,
      works: last?.ok,
      tested: last?.checked,
      problem: last?.problem,
    };
  });
}

// One guide as Markdown, for people and agents that read a file rather than the JSON.
export function guideMarkdown(e, page) {
  const day = (iso) => iso.slice(0, 10);
  const rows = (pairs) => pairs.map(([k, v]) => `- \`${k}\`: ${v}`).join('\n');
  const state = (c) =>
    c.works === undefined
      ? ''
      : c.works
        ? `Funktioniert, zuletzt getestet am ${day(c.tested)}.`
        : `Achtung: beim letzten Test am ${day(c.tested)} fehlgeschlagen (${c.problem}).`;
  const call = (c) =>
    [
      `### ${c.name}`,
      `\`\`\`\n${c.method} ${c.url}\n${c.body ? `\n${c.body}\n` : ''}\`\`\``,
      Object.keys(c.params ?? {}).length
        ? `Angaben:\n\n${rows(Object.entries(c.params).map(([k, p]) => [k, `${p.hint}${p.values ? ` Möglich: ${p.values.join(', ')}.` : ''} Beispiel: \`${p.example}\``]))}`
        : '',
      `Beispiel: <${c.example_url}>${c.example_body ? `\n\n\`\`\`json\n${c.example_body}\n\`\`\`` : ''}`,
      `Antwort:\n\n${rows(Object.entries(c.returns))}`,
      state(c),
    ]
      .filter(Boolean)
      .join('\n\n');
  const access = { none: 'ohne Anmeldung', 'api-key': 'mit API-Schlüssel', registration: 'nach Registrierung', oauth: 'mit OAuth' }[
    e.access.auth
  ];
  const facts = [
    ['Anbieter', e.provider.name],
    ['Zugang', access],
    ['Lizenz', e.access.license ?? 'keine gefunden'],
    ['Dokumentation', e.urls.docs],
    ['Spezifikation', e.urls.spec],
    ['Website', e.urls.home],
    ['Katalogeintrag', page],
  ];
  return `${[
    `# ${e.name}: Kurzanleitung`,
    e.summary,
    facts
      .filter(([, v]) => v)
      .map(([k, v]) => `- ${k}: ${v}`)
      .join('\n'),
    e.pitfalls?.length ? `## Worauf man achten muss\n\n${e.pitfalls.map((p) => `- ${p}`).join('\n')}` : '',
    '## Abfragen',
    'Teile in {geschweiften Klammern} ersetzen und für die Adresse kodieren.',
    ...e.calls.map(call),
  ]
    .filter(Boolean)
    .join('\n\n')}\n`;
}

const at = (data, path) => path.split('.').reduce((v, key) => v?.[key], data);

// Compares an answer with what the recipe promises. Returns null or what is wrong.
export function judge(call, { status, type, body }) {
  if (status < 200 || status > 299) return `HTTP ${status}`;
  if (call.expect_type) return type.startsWith(call.expect_type) ? null : `Inhaltstyp ${type || 'fehlt'}`;
  if (call.expect_text) return body.includes(call.expect_text) ? null : `Antwort ohne ${call.expect_text}`;
  let data;
  try {
    data = JSON.parse(body);
  } catch {
    return 'Antwort ist kein JSON';
  }
  if (data?.error && !call.expect.length) return 'Antwort meldet einen Fehler';
  const missing = call.expect.filter((path) => at(data, path) === undefined);
  return missing.length ? `Feld fehlt: ${missing.join(', ')}` : null;
}

// The whole body, or null as soon as it is larger than allowed. Counts the bytes, since content-length may be missing or wrong.
export async function readText(res, max = MAX_BYTES) {
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.length;
    if (size > max) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function tryCall(call) {
  const { method, url, body } = exampleCall(call);
  try {
    const res = await fetchWithTimeout(
      url,
      {
        method,
        body,
        headers: { accept: 'application/json, */*;q=0.8', ...(body ? { 'content-type': 'application/json' } : {}) },
      },
      30000,
    );
    if (!isPublicHttpsUrl(res.url)) {
      await res.body?.cancel();
      return 'Weiterleitung auf eine nicht öffentliche Adresse';
    }
    const text = await readText(res);
    if (text === null) return 'Antwort ist zu groß';
    return judge(call, { status: res.status, type: res.headers.get('content-type') ?? '', body: text });
  } catch (err) {
    return err.name === 'TimeoutError' ? 'Zeitüberschreitung' : 'nicht erreichbar';
  }
}

if (isMain(import.meta.url)) {
  const previous = readJson(STATUS_FILE, {});
  const now = new Date().toISOString();
  // One API after the other gets its calls in sequence, so no service sees a burst.
  const done = await mapLimit(Object.entries(loadRecipes()), 6, async ([id, { calls }]) => {
    const results = {};
    for (const call of calls) {
      let problem = await tryCall(call);
      if (problem) {
        await sleep(2000);
        problem = await tryCall(call);
      }
      const before = previous[id]?.[call.name];
      results[call.name] = problem
        ? { ok: false, checked: now, problem, last_ok: before?.ok ? before.checked : (before?.last_ok ?? null) }
        : { ok: true, checked: now };
      if (problem) console.log(`  ${id}: ${call.name}: ${problem}`);
    }
    return [id, results];
  });
  writeJson(STATUS_FILE, Object.fromEntries(done.sort(([a], [b]) => a.localeCompare(b))));
  const all = done.flatMap(([, r]) => Object.values(r));
  console.log(`${all.filter((r) => r.ok).length} von ${all.length} Aufrufen funktionieren.`);
}
