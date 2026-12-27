// /aenderungen/ and the Atom feeds: what sources added or removed.
import { SITE_URL, config } from '../config.mjs';
import { GEO } from '../karte.mjs';
import { watchedFor } from '../katalog.mjs';
import { kindSummary } from './eintrag.mjs';
import { LINKS, builders, page, section, sub } from './layout.mjs';
import { dateDe, esc, num } from './text.mjs';

const itemLabel = (r) => `${esc(r.title ?? r.name)}${r.title && r.kind === 'layer' ? ` <code>${esc(r.name)}</code>` : ''}`;
const itemLink = (r) => (r.url ? `<a href="${esc(r.url)}" rel="noopener">${itemLabel(r)}</a>` : itemLabel(r));

function changeArticle(ev, byId, root, dated = true) {
  const src = byId.get(ev.entry);
  const users = src?.used_by.length ?? 0;
  const list = (items, total, sign, label) =>
    total
      ? `<h4>${num(total)} ${label}</h4><ul class="clist">${items.map((r) => `<li><span aria-hidden="true">${sign}</span> ${itemLink(r)}</li>`).join('')}${total > items.length ? `<li>und ${num(total - items.length)} weitere</li>` : ''}</ul>`
      : '';
  const parts = [ev.added_total ? `${num(ev.added_total)} neu` : '', ev.removed_total ? `${num(ev.removed_total)} entfernt` : '']
    .filter(Boolean)
    .join(', ');
  return `<article class="change">
  <h3>${dated ? `<time datetime="${ev.date}">${dateDe(ev.date)}</time> ` : ''}<a href="${root}e/${ev.entry}/">${esc(src?.name ?? ev.entry)}</a></h3>
  <p>${parts}.${users ? ` <a href="${root}e/${ev.entry}/#nutzer">${builders(users)}</a>.` : ''}</p>
  <details><summary>Was sich geändert hat</summary>${list(ev.removed, ev.removed_total, '−', 'entfernt')}${list(ev.added, ev.added_total, '+', 'neu')}</details>
</article>`;
}

export function changesSection(e, byId, events) {
  const watched = watchedFor(e, byId);
  if (!watched.length) return '';
  const mine = events.filter((ev) => watched.includes(ev.entry)).slice(0, 5);
  const names = watched.map((id) => esc(byId.get(id).name)).join(', ');
  return `<h2 id="aenderungen">Änderungen an ${watched.length === 1 && watched[0] === e.id ? 'dieser Quelle' : 'den Quellen'}</h2>
<p>Beobachtet ${watched.length === 1 && watched[0] === e.id ? 'wird, was diese Quelle über sich selbst verzeichnet' : `wird: ${names}`}. Neue und verschwundene Inhalte erscheinen hier und im <a href="../../feeds/${e.id}.xml">Feed</a>.</p>
${mine.length ? mine.map((ev) => changeArticle(ev, byId, '../../')).join('\n') : '<p>Seit Beginn der Beobachtung wurde keine Änderung festgestellt.</p>'}`;
}

export function changesPage(items, byId, events, since) {
  const watched = items
    .filter((e) => e.resources_fetched)
    .sort((a, b) => b.used_by.length - a.used_by.length || a.name.localeCompare(b.name, 'de'));
  const reuse = watched.filter((e) => e.used_by.length),
    rest = watched.filter((e) => !e.used_by.length);
  const towns = rest.filter((e) => e.id.startsWith('gemeinden-')),
    others = rest.filter((e) => !towns.includes(e));
  // The day of the last reading is said once. Only a source that was read on another day carries its own date.
  const last = watched
    .map((e) => e.resources_fetched)
    .sort()
    .at(-1);
  const own = (e) => (dateDe(e.resources_fetched) === dateDe(last) ? '' : `, gelesen am ${dateDe(e.resources_fetched)}`);
  const holds = (e) => `${kindSummary(e.resources) || 'keine Inhalte'}${own(e)}`;
  const plain = (list, name = (e) => e.name) =>
    `<ul class="watched">${list.map((e) => `<li><a href="../e/${e.id}/">${esc(name(e))}</a><span>${holds(e)}</span></li>`).join('')}</ul>`;
  const days = [...new Set(events.slice(0, 60).map((ev) => ev.date))];
  return page({
    title: `Änderungen an den Quellen | ${config.title}`,
    description:
      'Welche Endpunkte, Kartenebenen und Datensätze die Quellen neu anbieten oder nicht mehr anbieten, und welche Projekte davon betroffen sind. Als Feed abonnierbar.',
    root: '../',
    active: 'aenderungen',
    body: sub({
      root: '../',
      title: 'Änderungen an den Quellen',
      lede: 'Wer auf einer Schnittstelle aufbaut, merkt meist erst am Fehler, dass eine Kartenebene oder ein Datensatz verschwunden ist. Hier steht es vorher.',
      links: LINKS([
        ['Alle Änderungen als Feed', '../aenderungen.xml'],
        ['Als JSON', '../api/v1/changes.json'],
      ]),
      body: `${section(
        'neu',
        'Zuletzt',
        events.length
          ? days
              .map(
                (day) =>
                  `<h3 class="day"><time datetime="${day}">${dateDe(day)}</time></h3>${events
                    .slice(0, 60)
                    .filter((ev) => ev.date === day)
                    .map((ev) => changeArticle(ev, byId, '../', false))
                    .join('\n')}`,
              )
              .join('\n')
          : `<p>Noch keine Änderung festgestellt${since ? `. Die Beobachtung läuft seit ${dateDe(since)}` : ''}. Verglichen wird nur, wenn eine Quelle vollständig geantwortet hat, damit ein Ausfall nicht als Verschwinden gilt.</p>`,
      )}
${section(
  'quellen',
  'Beobachtete Quellen',
  `<p>Der Katalog liest jede Woche, was ${num(watched.length)} Quellen über sich selbst verzeichnen${last ? `, zuletzt am ${dateDe(last)}` : ''}: Endpunkte aus OpenAPI-Beschreibungen, Ebenen aus den Verzeichnissen der Geodienste, Datensätze und Herausgeber von data.gv.at. Auf ${num(reuse.length)} davon bauen Einträge im Katalog auf.</p>
<table class="tbl">
<thead><tr><th>Quelle</th><th class="n">Bauen darauf</th><th>Feed</th></tr></thead>
<tbody>
${reuse.map((e) => `<tr><td><a href="../e/${e.id}/">${esc(e.name)}</a><span class="sub">${holds(e)}</span></td><td class="n">${num(e.used_by.length)}</td><td><a href="../feeds/${e.id}.xml" aria-label="Feed von ${esc(e.name)}">Feed</a></td></tr>`).join('\n')}
</tbody>
</table>`,
)}
${
  towns.length
    ? section(
        'gemeinden',
        'Gemeinden nach Bundesland',
        plain(towns, (e) => (GEO[e.land] ? e.land : e.name)),
      )
    : ''
}
${
  others.length
    ? section(
        'weitere',
        'Weitere Quellen',
        `${plain(others)}
<p>Jede Quelle hat einen eigenen Feed, er steht auf ihrer Seite unter „Änderungen“. Die Seite eines Projekts zeigt die Änderungen an allen Quellen, auf denen es aufbaut.</p>`,
      )
    : ''
}`,
    }),
  });
}

const xmlEsc = esc;

export function atomFeed({ id, title, link, events, byId }) {
  const updated = events[0] ? `${events[0].date}T00:00:00Z` : '2026-12-21T00:00:00Z';
  const items = events
    .slice(0, 50)
    .map((ev) => {
      const src = byId.get(ev.entry);
      const name = src?.name ?? ev.entry;
      const summary = [ev.added_total ? `${ev.added_total} neu` : '', ev.removed_total ? `${ev.removed_total} entfernt` : '']
        .filter(Boolean)
        .join(', ');
      const lines = [...ev.removed.map((r) => `− ${r.title ?? r.name}`), ...ev.added.map((r) => `+ ${r.title ?? r.name}`)];
      const more = ev.added_total + ev.removed_total - lines.length;
      return `<entry>
<id>${xmlEsc(`${SITE_URL}/aenderungen/#${ev.entry}-${ev.date}`)}</id>
<title>${xmlEsc(`${name}: ${summary}`)}</title>
<updated>${ev.date}T00:00:00Z</updated>
<link href="${xmlEsc(`${SITE_URL}/e/${ev.entry}/`)}"/>
<content type="text">${xmlEsc([...lines, ...(more > 0 ? [`und ${more} weitere`] : [])].join('\n'))}</content>
</entry>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
<id>${xmlEsc(id)}</id>
<title>${xmlEsc(title)}</title>
<updated>${updated}</updated>
<author><name>${xmlEsc(config.title)}</name></author>
<link rel="self" href="${xmlEsc(id)}"/>
<link href="${xmlEsc(link)}"/>
${items}
</feed>
`;
}
