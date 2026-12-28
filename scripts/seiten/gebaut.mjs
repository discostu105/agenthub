// /gebaut/: what people made with the sources of the catalog, from builds_on of the projects.
import { config } from '../config.mjs';
import { page, section, sub } from './layout.mjs';
import { esc, num } from './text.mjs';

const SOURCES = 15;
const SHOWN = 6;
const firstSentence = (text) => /^.{20,}?[.!?](?= [A-ZÄÖÜ]|$)/.exec(text)?.[0] ?? text;

// The sources with the most projects that still answer, each with its best ones. A project is shown only once, with the
// source that has the fewest others to show: otherwise the same few would stand under every source.
export function builtWith(items) {
  const byId = new Map(items.map((e) => [e.id, e]));
  const projects = items.filter(
    (e) => ['project', 'product'].includes(e.type) && e.builds_on?.length && !['down', 'moved'].includes(e.status.state),
  );
  const using = new Map();
  for (const p of projects)
    for (const id of new Set(p.builds_on))
      if (byId.has(id) && !['project', 'product'].includes(byId.get(id).type)) using.set(id, [...(using.get(id) ?? []), p]);
  const top = [...using].sort(([a, x], [b, y]) => y.length - x.length || (a < b ? -1 : 1)).slice(0, SOURCES);
  const taken = new Set();
  const picked = new Map(
    [...top].reverse().map(([id, list]) => {
      const best = list
        .filter((p) => !taken.has(p.id))
        .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1))
        .slice(0, SHOWN);
      for (const p of best) taken.add(p.id);
      return [id, best];
    }),
  );
  return {
    projects: projects.length,
    sources: top.map(([id, list]) => ({ entry: byId.get(id), count: list.length, best: picked.get(id) })),
  };
}

export function builtPage(items) {
  const { projects, sources } = builtWith(items);
  return page({
    title: `Gebaut mit offenen Daten | ${config.title}`,
    description: 'Welche Anwendungen mit offenen Daten aus Österreich entstanden sind, geordnet nach der Quelle, die sie verwenden.',
    root: '../',
    active: 'gebaut',
    body: sub({
      root: '../',
      title: 'Gebaut mit offenen Daten',
      lede: `${num(projects)} Anwendungen im Katalog nennen ihre Datenquellen. Hier stehen die ${sources.length} meistgenutzten Quellen und was daraus wurde.`,
      body: `${sources
        .map(({ entry, count, best }) =>
          section(
            entry.id,
            esc(entry.name),
            `<p><a href="../e/${entry.id}/">Zur Quelle</a>, verwendet von ${num(count)} Anwendungen.</p>
<ul>${best.map((p) => `<li><a href="../e/${p.id}/">${esc(p.name)}</a>. ${esc(firstSentence(p.summary))}</li>`).join('')}</ul>`,
          ),
        )
        .join('\n')}
${section(
  'eigenes',
  'Deine Anwendung fehlt?',
  `<p><a href="${esc(config.repo)}/issues/new?template=eintrag.yml">Schlag sie vor</a>. Hilfreich ist, welche Quellen sie verwendet. Wer selbst etwas bauen will, findet unter <a href="../karte-bauen/">Eine Karte bauen</a> einen Anfang.</p>`,
)}`,
    }),
  });
}
