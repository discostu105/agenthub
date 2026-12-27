// Calls the test address of every API once a week and keeps the start of the answer in catalog/samples.json,
// so an entry page can show what the API really returns.
import { join } from 'node:path';
import { CATALOG, DAY, isMain, isPublicHttpsUrl, loadEntries, readJson, writeJson } from './lib.mjs';
import { fetchWithTimeout, mapLimit } from './net.mjs';

const SAMPLES_FILE = join(CATALOG, 'samples.json');
const MAX_AGE_DAYS = 7;
const MAX_BYTES = 2_000_000;
const MAX_LINES = 24;
const MAX_CHARS = 1200;

// Reads at most MAX_BYTES, since some answers are far larger than the excerpt needs.
async function readStart(res) {
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    chunks.push(chunk);
    size += chunk.length;
    if (size >= MAX_BYTES) break;
  }
  const charset = /charset=([\w-]+)/i.exec(res.headers.get('content-type') ?? '')?.[1] ?? 'utf-8';
  const bytes = Buffer.concat(chunks);
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

// Turns an answer into a short readable excerpt. Returns null if it is a web page, empty or binary.
export function excerpt(body) {
  let text = body.replace(/^\uFEFF/, '').trim();
  if (!text || /^(<!--[\s\S]*?-->\s*)*<(!doctype html|html)/i.test(text) || text.includes('\0')) return null;
  let format = 'Text';
  let full = null;
  try {
    const data = JSON.parse(text);
    full = JSON.stringify(data, null, 2);
    // Outlines of areas would fill the whole excerpt with numbers.
    text = JSON.stringify(data, (key, value) => (key === 'coordinates' && Array.isArray(value?.[0]) ? ['…'] : value), 2);
    format = 'JSON';
  } catch {
    if (text.startsWith('<')) {
      format = 'XML';
      text = text.replace(/>\s*</g, '>\n<');
    } else if (/^[[{]/.test(text)) format = 'JSON';
  }
  full ??= text;
  const lines = text.split(/\r?\n/).map((l) => (l.length > 160 ? `${l.slice(0, 159)}…` : l));
  let short = lines.slice(0, MAX_LINES).join('\n');
  if (short.length > MAX_CHARS) short = short.slice(0, MAX_CHARS).replace(/\n[^\n]*$/, '');
  return { format, text: short.toWellFormed(), cut: short !== full.replace(/\r\n/g, '\n') };
}

export async function loadSample(url) {
  if (!isPublicHttpsUrl(url)) return null;
  try {
    const res = await fetchWithTimeout(
      url,
      { redirect: 'follow', headers: { accept: 'application/json, application/xml;q=0.9, */*;q=0.8' } },
      25000,
    );
    if (!res.ok) {
      await res.body?.cancel();
      return null;
    }
    return excerpt(await readStart(res));
  } catch {
    return null;
  }
}

if (isMain(import.meta.url)) {
  const previous = readJson(SAMPLES_FILE, {});
  const now = new Date();
  // An entry reported by agents is fetched again before the week is over.
  const reports = readJson(join(CATALOG, 'reports.json'), {});
  const withTest = loadEntries()
    .map((l) => l.entry)
    .filter((e) => e.api?.test);
  const samples = {};
  let fetched = 0;
  await mapLimit(withTest, 6, async ({ id, api }) => {
    const old = previous[id]?.url === api.test ? previous[id] : null;
    const reported = reports[id] && Date.parse(reports[id].last) + DAY > Date.parse(old?.fetched);
    if (old && !reported && now.getTime() - Date.parse(old.fetched) < MAX_AGE_DAYS * DAY) {
      samples[id] = old;
      return;
    }
    const sample = await loadSample(api.test);
    if (sample) {
      samples[id] = { url: api.test, fetched: now.toISOString(), ...sample };
      fetched++;
    } else {
      console.log(`  keine Antwort: ${id} (${api.test})`);
      if (old) samples[id] = old;
    }
  });
  writeJson(SAMPLES_FILE, Object.fromEntries(Object.entries(samples).sort(([a], [b]) => a.localeCompare(b))));
  console.log(`${fetched} Antworten neu geholt, ${Object.keys(samples).length} von ${withTest.length} vorhanden.`);
}
