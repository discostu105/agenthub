// /lebensdauer/: what became of the applications registered on data.gv.at.
import { config } from '../config.mjs';
import { page, section, sub } from './layout.mjs';
import { esc, num } from './text.mjs';

const FATES = [
  { id: 'lebt', label: 'antwortet', color: 'var(--alive)' },
  { id: 'unklar', label: 'nicht prüfbar', color: 'var(--unsure)' },
  { id: 'tot', label: 'antwortet nicht mehr', color: 'var(--gone)' },
];

// The fate of one registered application: its address still answers, refuses the check, or no longer answers.
// Applications without an address of their own, and duplicates, cannot tell and are left out (null).
export function fateOf(record, statusMap, ids) {
  if (record.status === 'aufgenommen') {
    if (!ids.has(record.entry)) return null;
    const s = statusMap[record.entry];
    // Taken over today and not yet checked: the import itself has just seen it answer.
    if (!s) return 'lebt';
    if (s.archived || s.status === 'down' || s.status === 'degraded') return 'tot';
    return s.status === 'blocked' || s.status === 'moved' ? 'unklar' : 'lebt';
  }
  return /antwortet nicht|nicht gefunden/.test(record.reason ?? '') ? 'tot' : null;
}

const tally = (list) => {
  const t = { n: list.length, lebt: 0, unklar: 0, tot: 0 };
  for (const r of list) t[r.fate]++;
  return t;
};

export function survival(imported, statusMap, ids, names = new Map()) {
  const rows = Object.values(imported)
    .map((r) => ({ year: r.year ?? null, sources: r.sources ?? [], fate: fateOf(r, statusMap, ids) }))
    .filter((r) => r.fate);
  const years = [...new Set(rows.map((r) => r.year).filter(Boolean))]
    .sort((a, b) => a - b)
    .map((year) => ({ year, ...tally(rows.filter((r) => r.year === year)) }));
  const sources = [...new Set(rows.flatMap((r) => r.sources))]
    .map((id) => ({ id, name: names.get(id) ?? id, ...tally(rows.filter((r) => r.sources.includes(id))) }))
    .filter((s) => s.n >= 10)
    .sort((a, b) => b.lebt / b.n - a.lebt / a.n || b.n - a.n);
  return { registered: Object.keys(imported).length, total: tally(rows), years, sources };
}

export const pct = (part, whole) => (whole ? Math.round((100 * part) / whole) : 0);

// One horizontal bar per row, split into the three fates. Numbers stand next to each bar so colour is never the only cue.
function fateBars(rows, label) {
  return `<ol class="fates">${rows
    .map(
      (r) => `
  <li><span class="flabel">${label(r)}</span><span class="fbar">${FATES.map((f) => (r[f.id] ? `<i class="f-${f.id}" style="--w:${(100 * r[f.id]) / r.n}%;--c:${f.color}" title="${r[f.id]} von ${r.n}: ${f.label}"></i>` : '')).join('')}</span><span class="fval"><b>${pct(r.lebt, r.n)} %</b> von ${num(r.n)}</span></li>`,
    )
    .join('')}
</ol>`;
}

function fateTable(rows, head, label) {
  return `<details class="ftable"><summary>Als Tabelle</summary><table class="tbl"><thead><tr><th>${head}</th><th>Gemeldet</th>${FATES.map((f) => `<th>${f.label}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr><td>${label(r)}</td><td>${num(r.n)}</td>${FATES.map((f) => `<td>${num(r[f.id])}</td>`).join('')}</tr>`).join('')}</tbody></table></details>`;
}

// Share of each year's applications that still answer. The line is stretched to the box; dots, labels and the reading
// for each year are HTML on top of it, so they keep their size on every screen.
function curve(years) {
  const at = (i) => ((i + 0.5) / years.length) * 100,
    share = (y) => pct(y.lebt, y.n);
  const line = years.map((y, i) => `${at(i).toFixed(2)} ${100 - share(y)}`).join('L');
  const low = years.reduce((m, y, i) => (share(y) < share(years[m]) ? i : m), 0);
  return `<div class="curve">
<div class="cplot">
<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="cgrid" d="M0 0H100M0 50H100M0 100H100"/><path class="carea" d="M${at(0)} 100L${line}L${at(years.length - 1)} 100Z"/><path class="cline" d="M${line}"/></svg>
<p class="cy" aria-hidden="true"><span>100 %</span><span>50 %</span><span>0</span></p>
<ol>${years.map((y, i) => `<li${i === low ? ' class="named low"' : i === 0 || i === years.length - 1 ? ' class="named"' : ''} style="--y:${share(y)}%"><i></i><b>${share(y)} %</b><span class="ctip"><strong>${y.year}</strong> ${num(y.lebt)} von ${num(y.n)} antworten</span><span class="cx">${y.year}</span></li>`).join('')}</ol>
</div>
</div>`;
}

export function lifespanPage(data) {
  const { total, years, sources } = data;
  const shown = years.filter((y) => y.n >= 5);
  const early = shown.slice(0, 4);
  const earlyT = tally([]);
  for (const y of early) for (const f of ['n', 'lebt', 'unklar', 'tot']) earlyT[f] += y[f];
  const recent = shown.filter((y) => y.year >= new Date().getFullYear() - 3);
  const recentT = tally([]);
  for (const y of recent) for (const f of ['n', 'lebt', 'unklar', 'tot']) recentT[f] += y[f];
  const legend = `<ul class="flegend">${FATES.map((f) => `<li><i class="f-${f.id}" style="--c:${f.color}"></i>${f.label}</li>`).join('')}</ul>`;
  return page({
    title: `Was aus den Apps wurde | ${config.title}`,
    description: `Von ${num(total.n)} auf data.gv.at gemeldeten Anwendungen mit eigener Adresse antworten noch ${pct(total.lebt, total.n)} Prozent. Ausgewertet nach Meldejahr und Datenquelle.`,
    root: '../',
    active: 'lebensdauer',
    body: sub({
      root: '../',
      title: 'Was aus den Apps wurde',
      lede: `Seit 2012 melden Entwicklerinnen und Entwickler auf data.gv.at, was sie aus offenen Daten gebaut haben. Von ${num(total.n)} Anwendungen mit eigener Adresse antworten heute noch ${num(total.lebt)}, also ${pct(total.lebt, total.n)} Prozent.`,
      cls: 'over',
      body: `<section class="chart" id="jahre">
<h2>Je jünger, desto eher noch da</h2>
<p>Anteil der gemeldeten Anwendungen, deren Adresse heute noch antwortet, nach Meldejahr</p>
${curve(shown)}
${fateTable(shown, 'Jahr', (r) => r.year)}
</section>
<div class="stats">
  <p><b>${pct(earlyT.lebt, earlyT.n)} %</b> der ${num(earlyT.n)} Anwendungen aus ${early[0]?.year} bis ${early.at(-1)?.year} antworten noch</p>
  <p><b>${pct(recentT.lebt, recentT.n)} %</b> der ${num(recentT.n)} Anwendungen aus ${recent[0]?.year} bis ${recent.at(-1)?.year}</p>
  <p><b>${num(total.tot)}</b> Adressen antworten nicht mehr</p>
</div>
${section(
  'quellen',
  'Nach Datenquelle',
  `<p>Anwendungen, die Daten dieser Quelle nutzen, laut ihrer Meldung. Eine Anwendung kann mehrere Quellen nutzen. Gezeigt sind Quellen mit mindestens zehn Anwendungen.</p>
${legend}
${fateBars(sources, (r) => `<a href="../e/${r.id}/">${esc(r.name)}</a>`)}
${fateTable(sources, 'Quelle', (r) => `<a href="../e/${r.id}/">${esc(r.name)}</a>`)}`,
)}
${section(
  'methode',
  'Wie das gezählt wird',
  `<ul>
<li><strong>Grundlage</strong> sind alle ${num(data.registered)} Anwendungen, die der Katalog auf data.gv.at gefunden hat. Das Meldejahr und die genutzten Quellen stammen aus der Meldung.</li>
<li><strong>Antwortet</strong> heißt: Die gemeldete Adresse liefert eine Seite und keine erkennbare Fehlerseite. Ob die Anwendung dahinter noch funktioniert oder gepflegt wird, prüft niemand. Eine Adresse, die inzwischen auf etwas ganz anderes zeigt, zählt also noch als lebendig.</li>
<li><strong>Antwortet nicht mehr</strong> heißt: Die Adresse war bei drei Versuchen im Abstand von einer Woche nicht erreichbar, oder sie zeigt seit einer Woche „nicht gefunden“, oder ein Eintrag im Katalog ist seither ausgefallen.</li>
<li><strong>Nicht prüfbar</strong> sind Adressen, die automatische Abrufe abweisen.</li>
<li><strong>Nicht gezählt</strong> sind Meldungen ohne eigene Adresse, nur mit einem Link auf ein Social-Media-Konto oder eine Archivkopie, und doppelte Meldungen.</li>
<li>Viele Anwendungen sind nie als Dauerbetrieb gedacht gewesen: Abschlussarbeiten, Wettbewerbsbeiträge, Prototypen. Dass sie verschwinden, ist kein Versagen. Die Zahlen zeigen, wie viel davon heute noch nachzunutzen ist.</li>
</ul>
<p>Die Zahlen werden täglich neu berechnet und stehen als <a href="../api/v1/lebensdauer.json">JSON</a> bereit. Die lebenden Anwendungen stehen im <a href="../?sort=neu#katalog">Katalog</a>. Wie es den Datensätzen selbst geht, zeigt die Auswertung <a href="../tote-links/">Tote Links auf data.gv.at</a>.</p>`,
)}`,
    }),
  });
}
