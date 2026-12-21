// Takes the body of a submission issue from ISSUE_BODY and queues the first URL in it.
// Prints a German reply for the issue comment. The body is untrusted: only one URL is taken from it.
// The URL goes into its own file under catalog/submissions/, named after the issue; enrich.mjs moves it into the queue.
import { join } from 'node:path';
import {
  CATALOG, SUBMISSIONS_DIR, loadEntries, readJson, writeJson, readSubmissions, isPublicHttpsUrl, candidateKey, today,
} from './lib.mjs';

const QUEUE_FILE = join(CATALOG, 'candidates.json');
const MAX_QUEUE = 200;

export function extractUrl(body) {
  const match = /https:\/\/[^\s<>()"'\]]+/.exec(body ?? '');
  if (!match) return null;
  const url = match[0].replace(/[.,;:!?]+$/, '');
  return isPublicHttpsUrl(url) && url.length <= 300 ? url : null;
}

// Decides about one submitted address. Returns { reply } and, if it is accepted, { candidate }.
export function decide(url, { entries, queue, pending, rejected }) {
  if (!url) return { reply: 'In der Einreichung wurde keine gültige https-Adresse gefunden. Bitte eine neue Einreichung mit einer vollständigen URL anlegen.' };
  const key = candidateKey(url);
  const known = new Set(entries.flatMap((e) => [e.urls.home, e.urls.repo].filter(Boolean).map(candidateKey)));
  if (known.has(key)) return { reply: 'Dieser Eintrag ist bereits im Katalog.' };
  if ([...queue, ...pending].some((c) => candidateKey(c.url) === key)) return { reply: 'Diese Adresse steht bereits in der Warteschlange.' };
  const earlier = Object.entries(rejected).find(([u]) => candidateKey(u) === key)?.[1];
  if (earlier) return { reply: `Diese Adresse wurde bereits geprüft und nicht aufgenommen (${earlier.reason}).` };
  if (queue.length + pending.length >= MAX_QUEUE) return { reply: 'Die Warteschlange ist gerade voll. Bitte in ein paar Tagen erneut einreichen.' };
  return {
    candidate: { url, source: 'submission', found: today() },
    reply: 'Danke. Die Adresse steht in der Warteschlange und wird beim nächsten täglichen Lauf automatisch geprüft. Aufgenommen wird, was erreichbar ist und einen belegbaren Österreich-Bezug hat.',
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const issue = /^\d+$/.test(process.env.ISSUE_NUMBER ?? '') ? process.env.ISSUE_NUMBER : String(Date.now());
  const { candidate, reply } = decide(extractUrl(process.env.ISSUE_BODY), {
    entries: loadEntries().map((l) => l.entry),
    queue: readJson(QUEUE_FILE, []),
    pending: readSubmissions().map((s) => s.candidate),
    rejected: readJson(join(CATALOG, 'rejected.json'), {}),
  });
  if (candidate) writeJson(join(SUBMISSIONS_DIR, `${issue}.json`), candidate);
  console.log(reply);
}
