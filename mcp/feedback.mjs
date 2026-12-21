// What agents may give back: a problem with an entry, or an address that is missing. Both go into a small store
// (a Durable Object) that the daily pipeline reads through GET /api/v1/feedback. Nothing here changes the catalog directly.
// Everything stored is public, so nothing personal may get in: no free text, no address of the sender, no time of day.
const KEEP_DAYS = 30;
const MAX_SUGGESTIONS_PER_DAY = 30;
const MAX_WORDS = 2000;

export const PROBLEMS = {
  unreachable: 'the address does not answer',
  wrong_docs: 'documentation missing or wrong',
  call_fails: 'a described call does not work',
  access_changed: 'key, registration or licence changed',
  outdated: 'the description no longer fits',
};

export const FEEDBACK_TOOLS = [
  {
    name: 'report_problem',
    description: 'Report that a catalog entry is wrong or an API in it no longer works, after you noticed it yourself. Counted per entry and day, public, without any data about you or the user. The daily run fetches the example answer again; the entry itself is not changed directly.',
    inputSchema: {
      type: 'object',
      properties: {
        entry_id: { type: 'string', description: 'Id of the catalog entry.' },
        problem: { type: 'string', enum: Object.keys(PROBLEMS), description: Object.entries(PROBLEMS).map(([k, v]) => `${k}: ${v}`).join('; ') + '.' },
      },
      required: ['entry_id', 'problem'],
    },
  },
  {
    name: 'suggest_entry',
    description: 'Suggest a public API, data service or project related to Austria that is missing in the catalog. Only the address is stored, and it is public: never send private, internal or personal addresses. Automatic checks decide later whether it is added.',
    inputSchema: {
      type: 'object',
      properties: { url: { type: 'string', description: 'Public https address of the service or its repository. Everything after "?" or "#" is cut off.' } },
      required: ['url'],
    },
  },
];
export const isFeedbackTool = (name) => FEEDBACK_TOOLS.some((t) => t.name === name);

// The address without query and fragment, or null if it is not a public https address.
export function cleanUrl(value) {
  let url;
  try { url = new URL(String(value ?? '').trim()); } catch { return null; }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  if (!host.includes('.') || /\.(local|internal|localhost|lan|home|corp|test|example)$/.test(host) || /^[\d.]+$/.test(host) || host.startsWith('[')) return null;
  const clean = `https://${host}${url.pathname}`;
  return clean.length <= 300 ? clean : null;
}

// Words of a search without any hit. No digits, so no numbers or addresses; never the question as a whole.
export function missingWords(query) {
  const words = String(query ?? '').toLowerCase().split(/\s+/).map((w) => w.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '')).filter((w) => /^\p{L}[\p{L}-]{2,29}$/u.test(w));
  return [...new Set(words)].slice(0, 6);
}

const dayOf = (now) => new Date(now).toISOString().slice(0, 10);

export class Feedback {
  constructor(ctx) {
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS reports (entry TEXT, problem TEXT, day TEXT, n INTEGER, PRIMARY KEY (entry, problem, day))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS suggestions (url TEXT PRIMARY KEY, day TEXT)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS words (word TEXT, day TEXT, n INTEGER, PRIMARY KEY (word, day))');
  }

  count(table, where = '1', ...values) {
    return this.sql.exec(`SELECT count(*) AS n FROM ${table} WHERE ${where}`, ...values).one().n;
  }

  async fetch(request) {
    const now = Date.now();
    const day = dayOf(now);
    const oldest = dayOf(now - KEEP_DAYS * 86400000);
    for (const table of ['reports', 'suggestions', 'words']) this.sql.exec(`DELETE FROM ${table} WHERE day < ?`, oldest);
    const { pathname } = new URL(request.url);
    if (request.method === 'GET') return Response.json(this.read());
    const body = await request.json();
    if (pathname === '/report') {
      this.sql.exec('INSERT INTO reports VALUES (?, ?, ?, 1) ON CONFLICT DO UPDATE SET n = min(n + 1, 1000)', body.entry, body.problem, day);
      return Response.json({ stored: true });
    }
    if (pathname === '/suggest') {
      if (this.count('suggestions', 'url = ?', body.url)) return Response.json({ stored: false, reason: 'already suggested' });
      if (this.count('suggestions', 'day = ?', day) >= MAX_SUGGESTIONS_PER_DAY) return Response.json({ stored: false, reason: 'enough suggestions for today, try again tomorrow' });
      this.sql.exec('INSERT INTO suggestions VALUES (?, ?)', body.url, day);
      return Response.json({ stored: true });
    }
    if (pathname === '/words') {
      for (const word of body.words) {
        if (this.count('words') >= MAX_WORDS) break;
        this.sql.exec('INSERT INTO words VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET n = min(n + 1, 1000)', word, day);
      }
      return Response.json({ stored: true });
    }
    return new Response(null, { status: 404 });
  }

  read() {
    return {
      keep_days: KEEP_DAYS,
      reports: this.sql.exec('SELECT entry, problem, day, n AS count FROM reports ORDER BY day DESC, entry').toArray(),
      suggestions: this.sql.exec('SELECT url, day FROM suggestions ORDER BY day DESC, url').toArray(),
      // A word shows up only after three searches on at least two days, so a name typed once never does.
      missing_words: this.sql.exec('SELECT word, sum(n) AS count FROM words GROUP BY word HAVING sum(n) >= 3 AND count(*) >= 2 ORDER BY count DESC, word LIMIT 200').toArray(),
    };
  }
}

// The store as the worker uses it, or null where none is bound.
export function feedbackStore(env) {
  if (!env.FEEDBACK) return null;
  const stub = env.FEEDBACK.get(env.FEEDBACK.idFromName('main'));
  const post = async (path, body) => (await stub.fetch(`https://feedback${path}`, { method: 'POST', body: JSON.stringify(body) })).json();
  return {
    report: (entry, problem) => post('/report', { entry, problem }),
    suggest: (url) => post('/suggest', { url }),
    words: (words) => post('/words', { words }),
    read: async () => (await stub.fetch('https://feedback/')).json(),
  };
}

export async function callFeedback(name, args, { index, feedback }) {
  if (!feedback) throw new Error('This server does not take feedback.');
  if (feedback.allow && !(await feedback.allow())) throw new Error('Too many messages from your address. Wait a minute and try again.');
  if (name === 'report_problem') {
    const { entry_id, problem } = args ?? {};
    if (!Object.hasOwn(PROBLEMS, problem ?? '')) throw new Error(`problem must be one of ${Object.keys(PROBLEMS).join(', ')}.`);
    if (!(await index()).docs.some((d) => d.id === entry_id)) throw new Error(`Unknown entry id "${entry_id}". Use search_catalog to find ids.`);
    await feedback.report(entry_id, problem);
    return { stored: true, note: 'Counted. The daily run fetches the example answer of this entry again.' };
  }
  const url = cleanUrl(args?.url);
  if (!url) throw new Error('url must be a public https address.');
  const same = (u) => String(u).toLowerCase().replace(/\/+$/, '');
  const known = (await index()).docs.find((d) => same(d.home) === same(url));
  if (known) return { stored: false, reason: 'already in the catalog', entry_id: known.id };
  return { url, ...(await feedback.suggest(url)) };
}
