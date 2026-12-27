// Preview images: what X, WhatsApp and others show when somebody shares a link. 1200 x 630, drawn from the same data as the pages.
// X writes the page title over the lower left corner, so nothing important stands there.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { Resvg } from '@resvg/resvg-js';
import { ROOT } from '../lib.mjs';
import { FEES, climateFacts, schoolFacts } from './beispiele.mjs';
import { de, esc } from './text.mjs';

export const SIZE = { width: 1200, height: 630 };
const C = { night: '#0b1020', ink: '#edf0f7', muted: '#a3aec6', line: '#2a3350', lamp: '#ffc464' };

// The renderer reads TrueType only. A WOFF file is the same font with each table packed, so unpack them.
export function woffToTtf(woff) {
  if (woff.toString('latin1', 0, 4) !== 'wOFF') throw new Error('keine WOFF-Datei');
  const count = woff.readUInt16BE(12),
    power = Math.floor(Math.log2(count));
  const head = Buffer.alloc(12 + count * 16);
  woff.copy(head, 0, 4, 8);
  [count, 16 * 2 ** power, power, count * 16 - 16 * 2 ** power].forEach((v, i) => head.writeUInt16BE(v, 4 + i * 2));
  const parts = [head];
  let offset = head.length;
  for (let i = 0; i < count; i++) {
    const at = 44 + i * 20;
    const [start, packed, length, checksum] = [4, 8, 12, 16].map((n) => woff.readUInt32BE(at + n));
    const raw = woff.subarray(start, start + packed);
    const table = packed < length ? inflateSync(raw) : raw;
    woff.copy(head, 12 + i * 16, at, at + 4);
    [checksum, offset, length].forEach((v, n) => head.writeUInt32BE(v, 16 + i * 16 + n * 4));
    parts.push(table, Buffer.alloc((4 - (length % 4)) % 4));
    offset += length + ((4 - (length % 4)) % 4);
  }
  return Buffer.concat(parts);
}

// The bold cut carries its own family name.
/** @param {number} x @param {number} y @param {number} size @param {any} value @param {{ fill?: string, bold?: boolean, anchor?: string }} [style] */
const text = (x, y, size, value, { fill = C.ink, bold, anchor = 'start' } = {}) =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" ${bold ? 'font-family="IBM Plex Sans SemiBold" font-weight="600" ' : ''}text-anchor="${anchor}">${esc(value)}</text>`;
const frame = (
  body,
) => `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE.width}" height="${SIZE.height}" viewBox="0 0 ${SIZE.width} ${SIZE.height}" font-family="IBM Plex Sans"><rect width="100%" height="100%" fill="${C.night}"/>${body}
<g><rect x="64" y="52" width="36" height="36" rx="6" fill="#c8102e"/><rect x="64" y="64" width="36" height="12" fill="#fff"/>${text(116, 80, 28, 'Agent Hub Austria', { bold: true })}${text(1136, 80, 26, 'agenthub.at', { fill: C.muted, anchor: 'end' })}</g></svg>`;

function bars(rows, { top, base, labels }) {
  const step = 1072 / rows.length,
    width = Math.min(step * 0.76, 44),
    max = Math.max(...rows.map((r) => r.value));
  const y = (v) => base - (v / max) * (base - top);
  return `<path d="M64 ${base}H1136" stroke="${C.line}" stroke-width="2"/>${rows
    .map((r, i) => {
      const mid = 64 + (i + 0.5) * step;
      const [x, anchor] = step > 40 ? [mid, 'middle'] : i < 2 ? [64, 'start'] : i > rows.length - 3 ? [1136, 'end'] : [mid, 'middle'];
      return `<rect x="${(mid - width / 2).toFixed(1)}" y="${y(r.value).toFixed(1)}" width="${width.toFixed(1)}" height="${(base - y(r.value)).toFixed(1)}" rx="${Math.min(3, width / 4)}" fill="${C.lamp}"${r.pale ? ' opacity="0.4"' : ''}/>${labels.includes(r.label) ? text(x, base + 34, 24, r.label, { fill: C.muted, anchor }) : ''}`;
    })
    .join('')}`;
}
const pair = (x, number, label, fill) => text(x, 292, 80, number, { bold: true, fill }) + text(x, 330, 26, label, { fill: C.muted });

function start({ count, map }) {
  const inner = map.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');
  return frame(`<g transform="translate(374 130) scale(1.05)">${inner}</g><defs><linearGradient id="v"><stop offset="0.3" stop-color="${C.night}"/><stop offset="0.75" stop-color="${C.night}" stop-opacity="0"/></linearGradient></defs><rect width="1200" height="630" fill="url(#v)"/>
${text(64, 230, 68, 'Österreichs', { bold: true })}${text(64, 308, 68, 'offene Daten,', { bold: true })}${text(64, 386, 68, 'nutzbar für KI', { bold: true })}
${text(64, 446, 30, `${de(count)} APIs, Datenquellen und Projekte,`, { fill: C.muted })}${text(64, 486, 30, 'täglich geprüft', { fill: C.muted })}`);
}

function hot({ rows }) {
  const f = climateFacts(rows);
  const by = new Map(rows.map((r) => [r.year, r])),
    years = [];
  for (let y = rows[0].year; y <= rows.at(-1).year; y++)
    years.push({ label: String(y), value: by.get(y)?.hot ?? 0, pale: by.get(y)?.days < 365 && y !== f.now.year });
  return frame(`${text(64, 168, 52, `Hitzetage in Linz seit ${rows[0].year}`, { bold: true })}
${text(1136, 330, 26, 'mindestens 30 Grad', { fill: C.muted, anchor: 'end' })}
${pair(64, de(f.early.hot, 1), 'Tage pro Jahr bis 1990', C.ink)}${pair(380, de(f.late.hot, 1), `Tage pro Jahr ${f.from}–${f.lastFull}`, C.lamp)}
${bars(years, { top: 360, base: 536, labels: [String(rows[0].year), '1960', '1990', String(rows.at(-1).year)] })}`);
}

function school({ rows }) {
  const f = schoolFacts(rows);
  return frame(`${text(64, 168, 52, `Kinder in der ersten Klasse in Navis bis ${f.end.year}`, { bold: true })}
${pair(64, de(f.recent), 'in der ersten Klasse, zuletzt im Schnitt', C.ink)}${pair(620, de(f.end.children), `werden ${f.end.year} schulpflichtig`, C.lamp)}
${bars(
  rows.map((r) => ({ label: String(r.year), value: Math.round(r.children), pale: r.expected })),
  { top: 360, base: 536, labels: [rows[0].year, f.past.at(-1).year, f.end.year].map(String) },
)}`);
}

function fees() {
  const rows = FEES.changes.filter((c) => c.label !== 'Restmüll, Mindestbetrag');
  return frame(`${text(64, 168, 52, 'Was in Navis am 1. Jänner teurer wird', { bold: true })}${text(64, 212, 28, 'Ein KI-Assistent hat die Verordnungen der Gemeinde gelesen.', { fill: C.muted })}
${text(640, 276, 26, '2026', { fill: C.muted, anchor: 'end' })}${text(860, 276, 26, '2027', { fill: C.muted, anchor: 'end' })}
${rows
  .map((c, i) => {
    const y = 344 + i * 88;
    return `<path d="M64 ${y - 54}H1136" stroke="${C.line}" stroke-width="2"/>${text(64, y, 40, c.label, { bold: true })}${text(250, y, 26, c.unit, { fill: C.muted })}${text(640, y, 40, `${de(c.old, 2)} €`, { fill: C.muted, anchor: 'end' })}${text(860, y, 40, `${de(c.now, 2)} €`, { anchor: 'end' })}${text(1136, y, 44, `+${de(((c.now - c.old) / c.old) * 100, 1)} %`, { bold: true, fill: C.lamp, anchor: 'end' })}`;
  })
  .join('')}`);
}

function fountains({ rows }) {
  const list = [...rows].sort((a, b) => b.per_10000 - a.per_10000);
  const part = (r) => {
    const [, n, name] = /(\d+)\.,\s*(.+)$/.exec(r.district) ?? [null, String(Number(r.code.slice(1, 3))), r.district];
    return { n, name };
  };
  const [first, last] = [part(list[0]), part(list.at(-1))];
  return frame(`${text(64, 168, 52, 'Trinkbrunnen je 10.000 Einwohner in Wien', { bold: true })}
${pair(64, de(list[0].per_10000, 1), `${first.n}. ${first.name}`, C.lamp)}${pair(620, de(list.at(-1).per_10000, 1), `${last.n}. ${last.name}`, C.ink)}
${bars(
  list.map((r) => ({ label: `${part(r).n}.`, value: r.per_10000 })),
  { top: 360, base: 536, labels: list.map((r) => `${part(r).n}.`) },
)}`);
}

// The images as SVG, each with a text for people who cannot see it.
// One question on its way through an agent: the difference to a chatbot at a glance.
function intro() {
  const steps = ['Ort finden', 'Preise abfragen', 'Vergleichen'];
  const width = 336,
    gap = 32;
  return frame(`${text(64, 184, 68, 'KI-Agenten einfach erklärt', { bold: true })}
${text(64, 234, 30, 'Für alle, die bisher nur ChatGPT kennen', { fill: C.muted })}
<rect x="64" y="284" width="1072" height="84" rx="20" fill="#131a2e" stroke="${C.line}" stroke-width="2"/>${text(96, 337, 32, '„Wo tanke ich rund um Hartberg am günstigsten?“')}
${steps
  .map((label, i) => {
    const x = 64 + i * (width + gap);
    return `<path d="${i ? `M${x - gap} 452H${x}` : `M${x + 44} 368V410`}" stroke="${C.lamp}" stroke-width="3"/><rect x="${x}" y="410" width="${width}" height="84" rx="20" fill="#131a2e" stroke="${C.lamp}" stroke-width="2"/><circle cx="${x + 44}" cy="452" r="20" fill="${C.lamp}"/>${text(x + 44, 461, 26, String(i + 1), { bold: true, fill: C.night, anchor: 'middle' })}${text(x + 80, 463, 30, label, { bold: true })}`;
  })
  .join('')}`);
}

export function previewSvgs({ examples, count, map }) {
  const f = climateFacts(examples.hitzetage.rows),
    s = schoolFacts(examples['erste-klasse'].rows);
  return {
    start: {
      svg: start({ count, map }),
      alt: 'Karte von Österreich bei Nacht mit einem Lichtpunkt für jede Gemeinde, die offene Daten veröffentlicht',
    },
    einstieg: {
      svg: intro(),
      alt: 'KI-Agenten einfach erklärt: Auf die Frage nach der günstigsten Tankstelle findet ein Agent den Ort, fragt die Preise ab und vergleicht sie',
    },
    hitzetage: {
      svg: hot(examples.hitzetage),
      alt: `Balkendiagramm der Hitzetage in Linz: bis 1990 im Schnitt ${de(f.early.hot, 1)} pro Jahr, ${f.from} bis ${f.lastFull} ${de(f.late.hot, 1)}`,
    },
    'erste-klasse': {
      svg: school(examples['erste-klasse']),
      alt: `Balkendiagramm: zuletzt im Schnitt ${de(s.recent)} Kinder in der ersten Klasse in Navis, ${s.end.year} werden ${de(s.end.children)} schulpflichtig`,
    },
    verordnungen: { svg: fees(), alt: 'Tabelle mit alten und neuen Gebühren in Navis für Restmüll, Kanal und Wasser' },
    trinkbrunnen: {
      svg: fountains(examples.trinkbrunnen),
      alt: 'Balkendiagramm der Trinkbrunnen je 10.000 Einwohner in den Wiener Bezirken',
    },
  };
}

export function renderPreviews(svgs) {
  const dir = mkdtempSync(join(tmpdir(), 'vorschau-'));
  try {
    const fontFiles = [400, 600].map((weight) => {
      const file = join(dir, `${weight}.ttf`);
      writeFileSync(
        file,
        woffToTtf(
          readFileSync(join(ROOT, 'node_modules', '@fontsource', 'ibm-plex-sans', 'files', `ibm-plex-sans-latin-${weight}-normal.woff`)),
        ),
      );
      return file;
    });
    return Object.fromEntries(
      Object.entries(svgs).map(([id, { svg, alt }]) => [
        id,
        { alt, png: new Resvg(svg, { font: { fontFiles, loadSystemFonts: false, defaultFontFamily: 'IBM Plex Sans' } }).render().asPng() },
      ]),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
