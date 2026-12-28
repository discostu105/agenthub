// The pages under /beispiele/: a question, its answer, the calls in between and a program to run for any other place.
import { config } from '../config.mjs';
import { LINKS, codeBox, page, section, sub } from './layout.mjs';
import { dateDe, de, esc } from './text.mjs';

const mean = (list) => list.reduce((n, v) => n + v, 0) / list.length;

// Fees of Navis and its neighbours in size, copied from the ordinances and compared with their text by hand on 22 December 2026.
const ris = (id) => `https://ogd.ris.bka.gv.at/Dokument.wxe?Abfrage=GemeinderechtAuth&Dokumentnummer=GEMREA_TI_${id}`;
/** @type {{ checked: string, changes: any[], towns: { name: string, slug: string, water: [number, string], sewage: [number, string] }[] }} */
export const FEES = {
  checked: '2026-12-22',
  changes: [
    { label: 'Restmüll', unit: 'je Kilo', old: 0.41, now: 0.43, before: '70333_20251218_5', after: '70333_20261222_4' },
    { label: 'Restmüll, Mindestbetrag', unit: 'je Entleerung', old: 2.6, now: 3, before: '70333_20251218_5', after: '70333_20261222_4' },
    { label: 'Kanal', unit: 'je Kubikmeter', old: 2.69, now: 2.77, before: '70333_20251218_3', after: '70333_20261020_2' },
    { label: 'Wasser', unit: 'je Kubikmeter', old: 0.53, now: 0.54, before: '70333_20251218_4', after: '70333_20261020_3' },
  ],
  towns: [
    { name: 'Navis', slug: 'navis', water: [0.54, '70333_20261020_3'], sewage: [2.77, '70333_20261020_2'] },
    {
      name: 'Going am Wilden Kaiser',
      slug: 'going-am-wilden-kaiser',
      water: [0.7, '70404_20261111_11'],
      sewage: [2.21, '70404_20261111_12'],
    },
    { name: 'Mieders', slug: 'mieders', water: [1.23, '70328_20261027_7'], sewage: [2.77, '70328_20261027_8'] },
    { name: 'Uderns', slug: 'uderns', water: [1.25, '70935_20261124_11'], sewage: [3.05, '70935_20261124_10'] },
    { name: 'Sillian', slug: 'sillian', water: [1.35, '70728_20261203_19'], sewage: [3.08, '70728_20261203_21'] },
  ],
};

// The numbers that the page and its preview image both show.
export function climateFacts(rows) {
  const full = rows.filter((r) => r.days >= 365);
  const between = (a, b, key) => mean(full.filter((r) => r.year >= a && r.year <= b).map((r) => r[key]));
  const lastFull = full.at(-1).year,
    from = lastFull - 9;
  const of = (a, b) => ({ hot: between(a, b, 'hot'), frost: between(a, b, 'frost') });
  return {
    from,
    lastFull,
    now: rows.at(-1),
    record: [...rows].sort((a, b) => b.hot - a.hot)[0],
    early: of(1931, 1990),
    first: of(1993, 2002),
    late: of(from, lastFull),
  };
}
export function schoolFacts(rows) {
  const past = rows.filter((r) => !r.expected);
  return { past, recent: mean(past.slice(-5).map((r) => r.children)), end: rows.filter((r) => r.expected).at(-1) };
}

// One bar per year. pale marks bars that mean something else (named in the legend) and stay out of the averages.
function bars(rows, { title, unit, label, ticks }) {
  const W = 720,
    H = 230,
    top = 26,
    base = 200;
  const first = rows[0].year,
    count = rows.at(-1).year - first + 1,
    step = W / count,
    width = Math.min(step - (step > 12 ? 4 : 2), 24);
  const max = Math.max(...rows.map((r) => r.value));
  const mid = (year) => Math.round((year - first + 0.5) * step * 10) / 10,
    y = (v) => Math.round((base - (v / max) * (base - top)) * 10) / 10;
  const anchor = (px) => (px < 45 ? 'start' : px > W - 45 ? 'end' : 'middle');
  const at = (px) => (px < 45 ? 0 : px > W - 45 ? W : px);
  return `<svg class="ybars" viewBox="0 0 ${W} ${H}" role="group" aria-label="${esc(title)}">
<path class="base" d="M0 ${base}H${W}"/>
<g class="ends">${ticks.map((t) => `<text class="year" x="${at(mid(t))}" y="${H - 8}" text-anchor="${anchor(mid(t))}">${t}</text>`).join('')}${label
    .map((t) => {
      const r = rows.find((o) => o.year === t);
      return `<text x="${at(mid(t))}" y="${y(r.value) - 7}" text-anchor="${anchor(mid(t))}">${de(r.value)}</text>`;
    })
    .join('')}</g>
${rows.map((r) => `<g class="pt${r.pale ? ' pale' : ''}" tabindex="0" role="img" aria-label="${r.year}: ${de(r.value)} ${esc(unit)}${r.note ? `, ${esc(r.note)}` : ''}"><rect class="hit" x="${Math.round((r.year - first) * step * 10) / 10}" y="0" width="${Math.round(step * 10) / 10}" height="${H}"/><rect class="bar" x="${Math.round((mid(r.year) - width / 2) * 10) / 10}" y="${y(r.value)}" width="${Math.round(width * 10) / 10}" height="${Math.round((base - y(r.value)) * 10) / 10}" rx="${width > 8 ? 2 : 1}"/><g class="tip"><text x="${at(mid(r.year))}" y="${y(r.value) - 7}" text-anchor="${anchor(mid(r.year))}">${de(r.value)}</text><text class="year" x="${at(mid(r.year))}" y="${H - 8}" text-anchor="${anchor(mid(r.year))}">${r.year}</text></g></g>`).join('\n')}
</svg>`;
}

const asTable = (head, rows) =>
  `<details class="ftable"><summary>Als Tabelle</summary><table class="tbl"><thead><tr>${head.map((t, i) => `<th${i ? ' class="n"' : ''}>${t}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${i ? ' class="n"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></details>`;

// examples: catalog/beispiele.json; code(id): text of the program; prompt(code, question): the published prompt of a place
export function examplePages({ examples, code, prompt, siteUrl }) {
  const make = (id, { title, short, description, lede, links = [], body }) => ({
    id,
    title,
    short,
    html: page({
      title: `${title} | ${config.title}`,
      description,
      root: '../../',
      active: 'beispiele',
      image: id,
      body: sub({
        root: '../../',
        crumbs: '<a href="../">Beispiele</a>',
        title,
        lede,
        cls: 'over',
        links: LINKS([...links, ['Code herunterladen', `../${id}.py`]]),
        body,
      }),
    }),
  });
  const run = (id, place, what, needs = 'Braucht nur Python ab 3.9.') =>
    section(
      'code',
      'Der Code',
      `<p>${needs} Mit einem anderen Namen am Ende rechnet das Programm für jede andere Gemeinde.</p>
${codeBox('Ausführen', `curl -sO ${siteUrl}/beispiele/${id}.py\npython3 ${id}.py ${place} > ${what}`)}
${codeBox(`${id}.py`, code(id))}`,
    );
  const ask = (place, slug, gkz, question) =>
    section(
      'auftrag',
      'Selbst fragen',
      `<p>Diesen Auftrag in einen KI-Assistenten kopieren, der Befehle ausführen darf, etwa Claude Code. Für deine Gemeinde steht er fertig <a href="../../ort/">auf ihrer Seite</a>, für ${place} auf <a href="../../ort/${slug}/">dieser</a>.</p>
${codeBox('Auftrag', prompt(gkz, question))}`,
    );

  // ---- fees out of PDF ordinances ----
  const rise = (c) => `${c.now > c.old ? '+' : ''}${de(((c.now - c.old) / c.old) * 100, 1)} %`;
  const euro = (n) => `${de(n, 2)}\u00a0€`;
  const [own, ...others] = FEES.towns,
    dear = others.at(-1);
  const fees = make('verordnungen', {
    title: 'Was in Navis am 1.\u00a0Jänner teurer wird',
    short: 'Ein KI-Assistent liest die Verordnungen einer Gemeinde und vergleicht alte und neue Gebühren.',
    description: `Restmüll, Kanal, Wasser: Ein KI-Assistent liest die Verordnungen der Gemeinde Navis im RIS und stellt alte und neue Gebühren gegenüber. Mit Auftrag und Code.`,
    lede: `Die Verordnung über die Müllgebühren wurde am 22. Dezember 2026 kundgemacht. Am selben Tag hat ein KI-Assistent sie gelesen und mit der alten verglichen. Eine Schnittstelle für Gebühren gibt es nicht, nur PDF-Dateien.`,
    body: `<section class="chart" id="ergebnis">
<h2>Navis, alt und neu</h2>
<p>Gebühren inklusive Umsatzsteuer, gültig ab 1. Jänner 2027</p>
<table class="tbl"><thead><tr><th>Gebühr</th><th class="n">2026</th><th class="n">2027</th><th class="n">Änderung</th></tr></thead>
<tbody>${FEES.changes.map((c) => `<tr><td>${c.label}<span class="sub">${c.unit}</span></td><td class="n"><a href="${ris(c.before)}" rel="noopener">${euro(c.old)}</a></td><td class="n"><a href="${ris(c.after)}" rel="noopener">${euro(c.now)}</a></td><td class="n">${rise(c)}</td></tr>`).join('')}</tbody></table>
<p class="note">Gleich bleiben die Grundgebühr für Müll (15 € je Person) und die Zählergebühr für Wasser (10 € im Jahr). Jeder Betrag führt zur Verordnung.</p>
</section>
${section(
  'vergleich',
  'Ist das viel?',
  `<p>Beim Wasser nicht: In Sillian kostet der Kubikmeter ${de(dear.water[0] / own.water[0], 1)}-mal so viel. Verglichen sind ähnlich große Tiroler Gemeinden, Preise je Kubikmeter für 2027.</p>
<table class="tbl"><thead><tr><th>Gemeinde</th><th class="n">Wasser</th><th class="n">Kanal</th></tr></thead>
<tbody>${FEES.towns.map((t) => `<tr><td><a href="../../ort/${t.slug}/">${esc(t.name)}</a></td>${[t.water, t.sewage].map(([n, id]) => `<td class="n"><a href="${ris(id)}" rel="noopener">${euro(n)}</a></td>`).join('')}</tr>`).join('')}</tbody></table>
<p>Dazu kommen Zählergebühren und Mindestmengen, die jede Gemeinde anders regelt. Bei Sillian sagt die Wasserverordnung nicht, ob die Umsatzsteuer enthalten ist. Für Angerberg, die fünfte Vergleichsgemeinde, stehen keine Gebühren im RIS.</p>`,
)}
${section(
  'weg',
  'So kam die Antwort zustande',
  `<p>Zwei Assistenten (Claude Sonnet) bekamen je einen Auftrag von der Seite der Gemeinde: einer zu den Verordnungen, einer zum Vergleich mit ähnlich großen Gemeinden. Dazu kam nur die Bitte, jeden Schritt mitzuschreiben.</p><ol>
<li><strong>Liste holen.</strong> Das <a href="../../e/ris-ogd/">RIS</a> nennt für Navis neun Verordnungen, aber nur mit Titel und Datum.</li>
<li><strong>PDF-Dateien laden</strong> und in Text umwandeln. Darin stehen die Beträge, mitten in den Sätzen.</li>
<li><strong>Alte und neue Fassung vergleichen.</strong> Welche Verordnung welche ablöst, steht jeweils im letzten Paragrafen.</li>
<li><strong>Nachprüfen.</strong> Alle Beträge auf dieser Seite wurden danach noch einmal mit dem Text der Verordnungen verglichen. Der Auftrag unten ist nach diesem Test genauer gefasst.</li>
</ol>`,
)}
${section(
  'fallen',
  'Worauf man achten muss',
  `<ul>
<li>Nicht jede Gemeinde verlautbart im RIS, und ältere Verordnungen fehlen oft. Ohne die alte Fassung lässt sich nicht sagen, was sich ändert.</li>
<li>Manche Beträge sind mit, manche ohne Umsatzsteuer angegeben, manchmal steht nichts dazu.</li>
<li>In Oberösterreich stehen Gebühren oft in einer „Hebesatzverordnung“. Wer nur nach „Gebühr“ sucht, übersieht sie.</li>
<li>Rechtlich gilt nur der Text im RIS.</li>
</ul>`,
)}
${ask('Navis', 'navis', '70333', 'Was zahlen wir für Wasser, Kanal und Müll, und ist das viel?')}
${run('verordnungen', 'Navis', 'verordnungen.txt', 'Holt alle Verordnungen einer Gemeinde als Text, zum Weitergeben an ein Sprachmodell. Braucht Python ab 3.9 und pdftotext.')}`,
  });

  // ---- hot days ----
  const { rows: climate, run: climateRun } = examples.hitzetage;
  const { from, lastFull, now, record, early, first, late } = climateFacts(climate);
  const running = now.days < 365;
  const hot = make('hitzetage', {
    title: 'Hitzetage in Linz seit 1931',
    short: 'Eine Messreihe über mehr als 90 Jahre, mit einem Aufruf geladen und ausgezählt.',
    description: `Bis 1990 hatte Linz im Schnitt ${de(early.hot, 1)} Hitzetage im Jahr, von ${from} bis ${lastFull} waren es ${de(late.hot, 1)}. Mit Auftrag und Code für jede Gemeinde.`,
    lede: `Bis 1990 gab es an der Station Linz Stadt im Schnitt ${de(early.hot, 1)} Tage im Jahr mit mindestens 30 Grad. Von ${from} bis ${lastFull} waren es ${de(late.hot, 1)}. Die meisten bisher hatte ${record.year}: ${record.hot}.`,
    body: `<section class="chart" id="ergebnis">
<h2>Tage mit mindestens 30 Grad</h2>
<p>Station Linz Stadt, ${climate[0].year} bis ${running ? `Dezember ${now.year}`.replace('Dezember', new Date(climateRun).toLocaleDateString('de-AT', { month: 'long' })) : now.year}</p>
${bars(
  climate.map((r) => ({
    year: r.year,
    value: r.hot,
    pale: r.days < 365 && r !== now,
    note: r.days < 365 ? `nur ${r.days} Tage mit Werten` : '',
  })),
  {
    title: `Hitzetage je Jahr, höchster Wert ${record.hot} im Jahr ${record.year}`,
    unit: 'Hitzetage',
    label: [...new Set([1950, 2015, record.year])],
    ticks: [climate[0].year, 1950, 1970, 1990, 2010, now.year],
  },
)}
<p class="note">Blass: Jahre mit Lücken, sie zählen in keinem Schnitt mit. 1941, 1942, 1946 und 1947 fehlen ganz.${running ? ` ${now.year} ist noch nicht zu Ende.` : ''} Quelle: GeoSphere Austria, CC BY 4.0, gezählt am ${dateDe(climateRun)}.</p>
${asTable(
  ['Jahr', 'Hitzetage', 'Frosttage', 'Tage mit Werten'],
  [...climate].reverse().map((r) => [r.year, r.hot, r.frost, r.days]),
)}
</section>
<div class="stats">
  <p><b>${de(first.hot, 1)}</b> Hitzetage im Jahr von 1993 bis 2002</p>
  <p><b>${de(late.hot, 1)}</b> von ${from} bis ${lastFull}, am selben Messort</p>
  <p><b>${de(early.frost)} → ${de(late.frost)}</b> Frosttage im Jahr, bis 1990 und von ${from} bis ${lastFull}</p>
</div>
${section(
  'weg',
  'So kam die Antwort zustande',
  `<p>Die Frage war „Wird es hier heißer?“, gestellt für Engerwitzdorf bei Linz.</p><ol>
<li><strong>Station finden.</strong> Die <a href="../../entwickler/">Ortssuche</a> kennt zu jeder Gemeinde die nächste Station mit Tageswerten. Für Engerwitzdorf ist das Linz Stadt, 9,9 km entfernt.</li>
<li><strong>Alles auf einmal laden.</strong> <a href="../../e/geosphere-data-hub/">GeoSphere Austria</a> gibt die ganze Reihe mit einem Aufruf her, rund zwei Megabyte.</li>
<li><strong>Auszählen.</strong> Hitzetag heißt mindestens 30 Grad, Frosttag unter 0 Grad. Der Assistent und das Programm unten kommen unabhängig voneinander auf dieselben Werte.</li>
</ol>`,
)}
${section(
  'fallen',
  'Worauf man achten muss',
  `<ul>
<li><strong>Die Station ist mehrmals umgezogen.</strong> Ein Teil des Unterschieds zu früher kann daher kommen. Seit Juli 1992 führt die Reihe denselben Messort, deshalb steht oben auch der Vergleich ab 1993.</li>
<li>Die Station liegt in der Stadt, wo es wärmer ist als im Umland.</li>
<li>Laut Stationsliste beginnt die Reihe 1895. Bis Ende 1930 gibt es aber nur Niederschlag, die Temperaturfelder sind leer.</li>
<li>Viele Stationen sind jünger. In Steinach am Brenner, der nächsten für Navis, beginnen die Werte erst 2008.</li>
</ul>`,
)}
${ask('Engerwitzdorf', 'engerwitzdorf', '41605', 'Wird es hier heißer?')}
${run('hitzetage', 'Engerwitzdorf', 'hitzetage.csv')}`,
  });

  // ---- first class ----
  const { rows: pupils, run: pupilsRun } = examples['erste-klasse'];
  const { past, recent, end } = schoolFacts(pupils);
  const school = make('erste-klasse', {
    title: 'Wie viele Kinder in Navis in die Schule kommen',
    short: 'Zwei Statistiken über die Gemeindekennziffer verbunden, ergibt einen Blick fünf Jahre voraus.',
    description: `Zuletzt saßen in Navis im Schnitt ${de(recent)} Kinder in der ersten Klasse. ${end.year} werden nach heutigem Stand ${de(end.children)} schulpflichtig. Mit Auftrag und Code für jede Gemeinde.`,
    lede: `In den letzten fünf Schuljahren saßen in Navis (Tirol) im Schnitt ${de(recent)} Kinder in der ersten Klasse. Im Herbst ${end.year} werden nur rund ${de(end.children)} schulpflichtig, wenn niemand zu- oder wegzieht. Diese Kinder sind schon geboren.`,
    body: `<section class="chart" id="ergebnis">
<h2>Kinder in der ersten Klasse</h2>
<p>Navis, nach dem Herbst, in dem die Schule beginnt</p>
<ul class="flegend"><li><i style="--c:var(--acc)"></i>Erste Klasse, gezählt</li><li><i class="pale" style="--c:var(--acc)"></i>Kinder im Ort, die schulpflichtig werden</li></ul>
${bars(
  pupils.map((r) => ({ year: r.year, value: Math.round(r.children), pale: r.expected, note: r.expected ? 'erwartet' : '' })),
  {
    title: `Erste Klasse in Navis, ${past[0].year} bis ${past.at(-1).year}, und erwartete Kinder bis ${end.year}`,
    unit: 'Kinder',
    label: [2022, past.at(-1).year, end.year],
    ticks: [past[0].year, 2010, 2015, 2020, past.at(-1).year, end.year],
  },
)}
<p class="note">Quelle: Statistik Austria, CC BY 4.0. Einwohner vom 1. Jänner 2026, gerechnet am ${dateDe(pupilsRun)}.</p>
${asTable(
  ['Herbst', 'Kinder', ''],
  pupils.map((r) => [r.year, de(r.children, r.expected ? 1 : 0), r.expected ? 'erwartet' : 'gezählt']),
)}
</section>
${section(
  'weg',
  'So kam die Antwort zustande',
  `<ol>
<li><strong>Kinder zählen.</strong> Die <a href="../../e/statistik-austria-ogd/">Statistik Austria</a> veröffentlicht die Einwohner jeder Gemeinde nach einzelnen Lebensjahren.</li>
<li><strong>Schüler zählen.</strong> Eine zweite Datei enthält die Kinder je Schulstufe. Beide verwenden dieselbe Gemeindekennziffer, für Navis 70333.</li>
<li><strong>Stichtag umrechnen.</strong> Schulpflichtig wird, wer bis 31. August sechs ist, die Lebensjahre gelten aber zum 1. Jänner. Das Programm nimmt deshalb zwei Drittel des einen und ein Drittel des nächsten Jahrgangs.</li>
</ol>`,
)}
${section(
  'fallen',
  'Worauf man achten muss',
  `<ul>
<li><strong>Kleine Zahlen schwanken.</strong> Schon zwei zugezogene Familien ändern das Bild. Es ist eine Fortschreibung, keine Prognose.</li>
<li>Die Schülerzahl gilt für den Ort der Schule, die Einwohnerzahl für den Wohnort. Wo viele Kinder in die Nachbargemeinde zur Schule gehen, passen die beiden schlechter zusammen.</li>
<li>In den Daten steht <code>GALTEJ112-1</code> für 0 Jahre. Wer die Nummer als Alter liest, liegt ein Jahr daneben.</li>
<li>Das Berichtsjahr der Schulstatistik ist hier als Beginn des Schuljahres gelesen, 2025 also als 2025/26. Die Beschreibung der Daten sagt das nicht ausdrücklich.</li>
</ul>`,
)}
${ask('Navis', 'navis', '70333', 'Wie viele Kinder kommen in den nächsten Jahren in die Volksschule?')}
${run('erste-klasse', 'Navis', 'erste-klasse.csv')}`,
  });
  return [fees, hot, school];
}

export function exampleIndex(pages) {
  return page({
    title: `Beispiele | ${config.title}`,
    description:
      'Was man mit offenen Daten aus Österreich herausfinden kann: echte Fragen mit Antwort, Quellen, Auftrag für KI-Assistenten und fertigem Code.',
    root: '../',
    active: 'beispiele',
    body: sub({
      root: '../',
      title: 'Beispiele',
      lede: 'Echte Fragen an offene Daten, mit Antwort, Quellen und Rechenweg. Jedes Beispiel hat einen Auftrag für KI-Assistenten oder ein Programm, das du selbst ausführen kannst.',
      body: section(
        'alle',
        'Fragen und Antworten',
        `<ul class="examples">${pages.map((p) => `<li><a href="${p.id}/"><b>${p.title}</b><span>${p.short}</span></a></li>`).join('')}</ul>
<p>Du willst selbst etwas bauen? Unter <a href="../karte-bauen/">Eine Karte von Österreich bauen</a> gibt es Programme zum Mitnehmen, unter <a href="../gebaut/">Gebaut mit offenen Daten</a> Anwendungen als Vorbild.</p>`,
      ),
    }),
  });
}
