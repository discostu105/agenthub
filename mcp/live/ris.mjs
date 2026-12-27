// RIS: Austrian law and court decisions.
import { MINUTE, clampInt, list, load, viennaDay } from './shared.mjs';

const CREDIT = { source: 'Rechtsinformationssystem des Bundes (RIS), Bundeskanzleramt', license: 'CC BY 4.0' };
const RIS = 'https://data.bka.gv.at/ris/api/v2.6';
const RIS_DOCS = 'https://ogd.ris.bka.gv.at/Dokumente/';

const AREAS = {
  bundesrecht: { path: 'Bundesrecht', app: 'BrKons', law: true },
  landesrecht: { path: 'Landesrecht', app: 'LrKons', law: true },
  justiz: { path: 'Judikatur', app: 'Justiz' },
  vfgh: { path: 'Judikatur', app: 'Vfgh' },
  vwgh: { path: 'Judikatur', app: 'Vwgh' },
};

const PAGE_SIZE = { 10: 'Ten', 20: 'Twenty', 50: 'Fifty' };
const text = (v) => (v == null ? undefined : typeof v === 'object' ? (v['#text'] ?? list(v.item).join(', ')) || undefined : String(v));
const plain = (v) =>
  text(v)
    ?.replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || undefined;
const cut = (v, n) => (v && v.length > n ? `${v.slice(0, n)}…` : v);

// Decision texts are listed with a viewer address; the plain document lives under /Dokumente/<application>/<number>/.
function decisionTexts(court) {
  return list(court.Entscheidungstexte?.item)
    .map((t) => {
      let at;
      try {
        at = new URL(t.DokumentUrl);
      } catch {
        return null;
      }
      const app = at.searchParams.get('Abfrage');
      const nr = at.searchParams.get('Dokumentnummer');
      if (!/^\w+$/.test(app ?? '') || !/^\w+$/.test(nr ?? '')) return null;
      return { reference: t.Geschaeftszahl, date: t.Entscheidungsdatum, document_url: `${RIS_DOCS}${app}/${nr}/${nr}.html` };
    })
    .filter(Boolean)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .slice(0, 3);
}

export function shapeRisHit(ref) {
  const meta = ref?.Data?.Metadaten ?? {};
  const law = meta.Bundesrecht ?? meta.Landesrecht;
  const jud = meta.Judikatur;
  const body = law ? (law.BrKons ?? law.LrKons ?? {}) : {};
  const court = jud ? (jud.Justiz ?? jud.Vfgh ?? jud.Vwgh ?? {}) : {};
  const urls = list(ref?.Data?.Dokumentliste?.ContentReference).flatMap((c) => list(c?.Urls?.ContentUrl));
  const texts = jud ? decisionTexts(court) : [];
  const out = {
    title: plain(law?.Kurztitel) ?? cut(plain(law?.Titel), 200),
    abbreviation: plain(body.Abkuerzung),
    reference: plain(body.ArtikelParagraphAnlage) ?? cut(plain(jud?.Geschaeftszahl), 120),
    kind: plain(body.Dokumenttyp) ?? plain(jud?.Dokumenttyp),
    state: plain(law?.Bundesland),
    court: plain(court.Gericht) ?? (jud ? plain(meta.Technisch?.Organ) : undefined),
    date: plain(jud?.Entscheidungsdatum),
    in_force_since: plain(body.Inkrafttretensdatum),
    in_force_until: plain(body.Ausserkrafttretensdatum),
    keywords: cut(plain(body.Schlagworte) ?? plain(jud?.Schlagworte), 300),
    summary: cut(plain(court.Leitsatz), 600),
    norms: cut(plain(jud?.Normen), 300),
    document_url: urls.find((u) => u?.DataType === 'Html')?.Url,
    decision_texts: texts.length ? texts : undefined,
    page_url: plain(meta.Allgemein?.DokumentUrl),
    law_url: plain(body.GesamteRechtsvorschriftUrl),
  };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

async function risSearch(args, ctx) {
  const query = String(args?.query ?? '').trim();
  if (!query) throw new Error('query must not be empty');
  if (query.length > 300) throw new Error('query is too long (300 characters at most).');
  const area = AREAS[args?.area ?? 'bundesrecht'];
  if (!area) throw new Error(`Unknown area "${args.area}". Use one of: ${Object.keys(AREAS).join(', ')}.`);
  const limit = PAGE_SIZE[args?.limit] ? Number(args.limit) : 10;
  const page = clampInt(args?.page, 1, 1000, 1);
  const params = new URLSearchParams({
    Applikation: area.app,
    Suchworte: query,
    DokumenteProSeite: PAGE_SIZE[limit],
    Seitennummer: String(page),
  });
  if (area.law) {
    // Only the version in force today; without it every historic version of a paragraph is a separate hit.
    params.set('Fassung.FassungVom', viennaDay(ctx.today));
    if (args?.title) params.set('Titel', String(args.title).trim().slice(0, 200));
  }
  const body = await load(`${RIS}/${area.path}?${params}`, { ...ctx, ttl: 10 * MINUTE, what: 'RIS' });
  const result = body?.OgdSearchResult;
  if (result?.Error) throw new Error(`RIS: ${text(result.Error.Message) ?? 'the search was rejected'}`);
  const docs = result?.OgdDocumentResults ?? {};
  const total = Number(text(docs.Hits)) || 0;
  return {
    area: args?.area ?? 'bundesrecht',
    query,
    page,
    total,
    hint: total
      ? undefined
      : `Nothing found. All words must occur in the same document: try a single word, a wildcard ("Befrist*") or "oder"${area.law ? ', and name the law in title (e.g. "Mietrechtsgesetz")' : ''}.`,
    hits: list(docs.OgdDocumentReference).slice(0, limit).map(shapeRisHit),
    ...CREDIT,
  };
}

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  sect: '§',
  auml: 'ä',
  ouml: 'ö',
  uuml: 'ü',
  Auml: 'Ä',
  Ouml: 'Ö',
  Uuml: 'Ü',
  szlig: 'ß',
  ndash: '–',
  mdash: '—',
  bdquo: '„',
  ldquo: '“',
  rdquo: '”',
  euro: '€',
};

export function htmlToText(html) {
  return (
    String(html)
      .replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, ' ')
      // RIS repeats abbreviations spelled out for screen readers ("§ 29" plus "Paragraph 29"); keep the printed form only.
      .replace(/<(\w+)[^>]*class="[^"]*\bsr-only\b[^"]*"[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<\/(p|div|h[1-6]|li|tr|table|ul|ol)>|<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
      .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
      .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n] ?? m)
      .replace(/[ \t\u00a0]+/g, ' ')
      .replace(/ ?\n ?/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  );
}

async function risDocument(args, ctx) {
  let url;
  try {
    url = new URL(String(args?.url ?? ''));
  } catch {
    throw new Error('url is not a valid address.');
  }
  if (!url.href.startsWith(RIS_DOCS) || url.username || url.port)
    throw new Error(`url must start with ${RIS_DOCS} (take it from ris_search).`);
  const html = await load(url.href, { ...ctx, ttl: 60 * MINUTE, as: 'text', what: 'RIS' });
  const full = htmlToText(html);
  const offset = clampInt(args?.offset, 0, full.length, 0);
  const max = clampInt(args?.max_chars, 500, 30000, 8000);
  const end = Math.min(offset + max, full.length);
  return {
    url: url.href,
    total_chars: full.length,
    offset,
    next_offset: end < full.length ? end : undefined,
    text: full.slice(offset, end),
    ...CREDIT,
  };
}

export default {
  entry: 'ris-ogd',
  tools: [
    {
      name: 'ris_search',
      description:
        'Search Austrian law in the RIS (Rechtsinformationssystem des Bundes): consolidated federal law, state law, or court decisions. Returns titles, references and document URLs. Texts are German.',
      inputSchema: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description:
              'One or two search words in German, e.g. "Befristung". All words must occur in the same paragraph or decision, so fewer words find more. Supports the RIS syntax (und, oder, nicht, * as wildcard).',
          },
          area: {
            type: 'string',
            enum: ['bundesrecht', 'landesrecht', 'justiz', 'vfgh', 'vwgh'],
            default: 'bundesrecht',
            description:
              'bundesrecht/landesrecht: consolidated law in force today. justiz: ordinary courts incl. OGH. vfgh: Constitutional Court. vwgh: Supreme Administrative Court.',
          },
          title: {
            type: 'string',
            description: 'bundesrecht/landesrecht only: restrict to a law by title or abbreviation, e.g. "ABGB", "Mietrechtsgesetz".',
          },
          page: { type: 'integer', minimum: 1, default: 1 },
          limit: { type: 'integer', enum: [10, 20, 50], default: 10 },
        },
        required: ['query'],
      },
      run: risSearch,
    },
    {
      name: 'ris_document',
      description:
        'Read the text of one RIS document found with ris_search (a paragraph of a law or a court decision). Returns plain text, in pieces for long documents.',
      inputSchema: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'A document URL from ris_search; must start with https://ogd.ris.bka.gv.at/Dokumente/.' },
          offset: { type: 'integer', minimum: 0, default: 0, description: 'Character position to continue from.' },
          max_chars: { type: 'integer', minimum: 500, maximum: 30000, default: 8000 },
        },
        required: ['url'],
      },
      run: risDocument,
    },
  ],
};
