// Index of all datasets at data.gv.at as one Parquet file, one row per dataset. links.mjs reads the datasets every week
// and calls writeIndex(). The file is too large for the Git history: the pipeline keeps it as a release asset,
// build.mjs copies it into the website if it is there.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { zstdCompressSync, zstdDecompressSync } from 'node:zlib';
import { parquetMetadata } from 'hyparquet';
import { parquetWriteBuffer } from 'hyparquet-writer';
import { CATALOG, ROOT, isPublicHttpsUrl, readJson } from './lib.mjs';
import { clean, normalizePublisher } from './describe.mjs';
import { placeFinder } from './gemeinden.mjs';

export const INDEX_FILE = join(ROOT, 'index', 'datensaetze.parquet');
// What the search API has to deliver for one row.
export const FIELDS = 'id,title,description,publisher.name,catalog.id,keywords.label,categories.id,issued,modified,distributions.access_url,distributions.download_url,distributions.format,distributions.license';

const first = (v) => (Array.isArray(v) ? v : [v]).filter((x) => typeof x === 'string' && x.trim());
export const german = (t) => (typeof t === 'string' ? t : t?.de ?? Object.values(t ?? {})[0] ?? '');
// Many datasets still link to plain http. The rules for public addresses are the same.
export const isPublicUrl = (url) => isPublicHttpsUrl(String(url).replace(/^http:/i, 'https:'));

// The portal writes the same format in several ways, and leaves it out for one file in sixteen.
const FORMATS = {
  'ESRI SHAPE': 'SHP', SHAPE: 'SHP', SHAPEFILE: 'SHP', 'EXCEL XLSX': 'XLSX', 'EXCEL XLS': 'XLS', 'PLAIN TEXT': 'TXT', GEOPACKAGE: 'GPKG', JPEG: 'JPG', TIF: 'TIFF', HTM: 'HTML',
  'XYZ CHEMICAL FILE': 'XYZ', 'WORD DOCX': 'DOCX', 'WORD DOC': 'DOC', DBASE: 'DBF', 'ATOM FEED': 'ATOM', 'RSS FEED': 'RSS', 'CSV-DATEI': 'CSV',
};
// Endings of programs on a server say nothing about what they deliver.
const PROGRAMS = new Set(['PHP', 'ASHX', 'ASP', 'ASPX', 'JSP', 'WXE', 'SEARCH']);
export function formatName(label, url = '') {
  const ending = /\.([a-z][a-z0-9]{1,7})$/i.exec(URL.parse(url)?.pathname ?? '')?.[1].toUpperCase();
  const name = clean(label, 40).toUpperCase().replace(/^\./, '').replace(/\s*\(W[FM]S\)$/, '') || (PROGRAMS.has(ending) ? '' : ending);
  return name ? FORMATS[name] ?? name : null;
}

// Every address of a dataset once, in the order of the portal, only those that can be called.
export function filesOf(raw) {
  const files = new Map();
  for (const d of raw.distributions ?? []) {
    for (const u of [...first(d.access_url), ...first(d.download_url)]) {
      const url = u.trim();
      if (isPublicUrl(url) && !files.get(url)) files.set(url, formatName(d.format?.label, url));
    }
  }
  return [...files].map(([url, format]) => ({ url, format }));
}

// The file with the data itself. Statistik Austria lists its code lists and column names as files of their own, often first.
// Others add a description or a picture, or the parts that belong to a shapefile.
const CODE_LIST = /_(?:HEADER|C-[^/]*)\.csv$/i;
const PARTS = new Set(['SHX', 'PRJ', 'CPG', 'TFW', 'XSD']);
const READING = new Set(['PDF', 'HTML', 'DOC', 'DOCX', 'PPTX', 'TXT', 'PNG', 'JPG', 'GIF', 'SVG', 'WMS']);
export function mainFile(files) {
  const own = files.filter((f) => !CODE_LIST.test(f.url) && !PARTS.has(f.format));
  return (own.find((f) => f.format && !READING.has(f.format)) ?? own[0])?.url ?? null;
}

// Some dates carry a stray character in front. A day that does not exist is no date.
export function day(value) {
  const text = /(\d{4}-\d\d-\d\d)/.exec(String(value ?? ''))?.[1];
  const date = new Date(`${text}T00:00:00Z`);
  return text && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text) ? date : null;
}

// The same licence has several addresses: with http, with the language of the page, or as a code of the EU.
export function licenceUrl(license) {
  const url = clean(typeof license === 'string' ? license : license?.resource ?? license?.id, 1000);
  const eu = /\/authority\/licence\/CC_(BY(?:NC|ND|SA)*)_(\d)_(\d)$/.exec(url);
  if (eu) return `https://creativecommons.org/licenses/${eu[1].toLowerCase().match(/../g).join('-')}/${eu[2]}.${eu[3]}/`;
  return url.replace(/^https?:\/\/(?:www\.)?(creativecommons\.org\/.*?)(?:\/(?:deed|legalcode)[.\w-]*)?\/?$/, 'https://$1/') || null;
}

// Column, type and meaning. The names match orte.csv, so that both can be joined over gkz.
export const COLUMNS = [
  ['id', 'text', 'Kennung, die Seite dazu ist https://www.data.gv.at/datasets/{id}'],
  ['titel', 'text', 'Titel'],
  ['beschreibung', 'text', 'Beschreibung, höchstens 2.000 Zeichen'],
  ['herausgeber', 'text', 'Herausgeber in einheitlicher Schreibweise'],
  ['herausgeber_original', 'text', 'Herausgeber, wie er auf data.gv.at steht'],
  ['ebene', 'text', 'bund, land, bezirk, gemeinde oder weitere'],
  ['gkz', 'int', 'Gemeindekennziffer, wenn eine Gemeinde der Herausgeber ist'],
  ['gemeinde', 'text', 'Amtlicher Name zur Kennziffer'],
  ['land', 'text', 'Bundesland von Land, Bezirk oder Gemeinde'],
  ['katalog', 'text', 'Teilkatalog, aus dem data.gv.at den Datensatz hat'],
  ['themen', 'list', 'Themen als EU-Kürzel, etwa ENVI für Umwelt'],
  ['schlagwoerter', 'list', 'Schlagwörter'],
  ['veroeffentlicht', 'date', 'Veröffentlicht am, oft leer'],
  ['geaendert', 'date', 'Zuletzt geändert am'],
  ['lizenz', 'text', 'Adresse der Lizenz, bei Creative Commons vereinheitlicht'],
  ['daten_url', 'text', 'Die Datei mit den eigentlichen Daten, ohne Codelisten und Beschreibungen'],
  ['links', 'list', 'Alle Adressen'],
  ['formate', 'list', 'Format zu jeder Adresse, in derselben Reihenfolge'],
  ['links_tot', 'bool', 'Wahr, wenn alle Adressen auf Server zeigen, die es nicht gibt'],
];

// places: catalog/orte.json, gone: host names without an address.
export function rowMaker(places, gone = new Set()) {
  const find = placeFinder(places);
  const byCode = new Map(places.map((p) => [p.code, p]));
  return (raw) => {
    const files = filesOf(raw);
    const urls = files.map((f) => f.url);
    const titel = clean(german(raw.title), 500);
    const original = clean(raw.publisher?.name, 300);
    const known = normalizePublisher(original);
    const place = byCode.get(find(original, titel, urls));
    const licences = (raw.distributions ?? []).map((d) => licenceUrl(d.license)).filter(Boolean);
    return {
      id: String(raw.id),
      titel: titel || null,
      beschreibung: clean(german(raw.description), 2000) || null,
      herausgeber: known?.name ?? null,
      herausgeber_original: original || null,
      ebene: place ? 'gemeinde' : /^(BH|Bezirkshauptmannschaft) /.test(known?.name) ? 'bezirk' : known?.level ?? null,
      gkz: place ? Number(place.code) : null,
      gemeinde: place?.name ?? null,
      land: place?.state ?? known?.land ?? null,
      katalog: raw.catalog?.id ?? null,
      themen: [...new Set((raw.categories ?? []).map((c) => c?.id).filter(Boolean))],
      schlagwoerter: [...new Set((raw.keywords ?? []).map((k) => clean(k?.label, 100)).filter(Boolean))],
      veroeffentlicht: day(raw.issued),
      geaendert: day(raw.modified),
      lizenz: licences[0] ?? null,
      daten_url: mainFile(files),
      links: urls,
      formate: files.map((f) => f.format),
      links_tot: urls.length ? urls.every((u) => gone.has(new URL(u).hostname)) : null,
    };
  };
}

const TEXT = { type: 'BYTE_ARRAY', converted_type: 'UTF8', repetition_type: 'OPTIONAL' };
const SCHEMA = {
  text: (name) => [{ name, ...TEXT }],
  int: (name) => [{ name, type: 'INT32', repetition_type: 'OPTIONAL' }],
  date: (name) => [{ name, type: 'INT32', converted_type: 'DATE', repetition_type: 'OPTIONAL' }],
  bool: (name) => [{ name, type: 'BOOLEAN', repetition_type: 'OPTIONAL' }],
  list: (name) => [
    { name, repetition_type: 'OPTIONAL', converted_type: 'LIST', num_children: 1 },
    { name: 'list', repetition_type: 'REPEATED', num_children: 1 },
    { name: 'element', ...TEXT },
  ],
};

export function toParquet(rows, date) {
  // Similar rows next to each other compress better, and the same data always gives the same file.
  const key = (r) => `${r.katalog}\t${r.herausgeber}\t${r.titel}\t${r.id}`;
  const sorted = rows.map((r) => [key(r), r]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, r]) => r);
  return Buffer.from(parquetWriteBuffer({
    columnData: COLUMNS.map(([name]) => ({ name, data: sorted.map((r) => r[name]) })),
    schema: [{ name: 'root', num_children: COLUMNS.length }, ...COLUMNS.flatMap(([name, type]) => SCHEMA[type](name))],
    codec: 'ZSTD',
    compressors: { ZSTD: (bytes) => zstdCompressSync(bytes) },
    rowGroupSize: 100000,
    kvMetadata: [{ key: 'stand', value: date }, { key: 'quelle', value: 'data.gv.at, aufbereitet von agenthub.at' }],
  }));
}
export const decompressors = { ZSTD: (bytes) => zstdDecompressSync(bytes) };

// Number of rows and date of an index file, or null if there is none.
export function indexInfo(file = INDEX_FILE) {
  let bytes;
  try { bytes = readFileSync(file); } catch (err) { if (err.code === 'ENOENT') return null; throw err; }
  const meta = parquetMetadata(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  return { file, rows: Number(meta.num_rows), date: meta.key_value_metadata.find((kv) => kv.key === 'stand').value, bytes: bytes.length };
}

export function writeIndex(raws, gone, date, file = INDEX_FILE) {
  const { places } = readJson(join(CATALOG, 'orte.json'));
  const bytes = toParquet(raws.map(rowMaker(places, gone)), date);
  mkdirSync(dirname(file), { recursive: true });
  // Under another name first: a run that breaks off must not leave half a file.
  writeFileSync(`${file}.tmp`, bytes);
  renameSync(`${file}.tmp`, file);
  return { rows: raws.length, bytes: bytes.length };
}
