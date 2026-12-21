// Takes the body of a submission issue from ISSUE_BODY and queues the first URL in it.
// Prints a German reply for the issue comment. The body is untrusted: only one URL is taken from it.
import { join } from 'node:path';
import { CATALOG, loadEntries, readJson, writeJson, isPublicHttpsUrl, githubRepo, today } from './lib.mjs';

const QUEUE_FILE = join(CATALOG, 'candidates.json');
const MAX_QUEUE = 200;

export function extractUrl(body) {
  const match = /https:\/\/[^\s<>()"'\]]+/.exec(body ?? '');
  if (!match) return null;
  const url = match[0].replace(/[.,;:!?]+$/, '');
  return isPublicHttpsUrl(url) && url.length <= 300 ? url : null;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const url = extractUrl(process.env.ISSUE_BODY);
  const queue = readJson(QUEUE_FILE, []);
  const rejected = readJson(join(CATALOG, 'rejected.json'), {});
  const key = (u) => (githubRepo(u) ?? u).toLowerCase().replace(/\/$/, '');
  const known = new Set(loadEntries().flatMap(({ entry }) => [entry.urls.home, entry.urls.repo].filter(Boolean).map(key)));

  let reply;
  if (!url) reply = 'In der Einreichung wurde keine gültige https-Adresse gefunden. Bitte eine neue Einreichung mit einer vollständigen URL anlegen.';
  else if (known.has(key(url))) reply = 'Dieser Eintrag ist bereits im Katalog.';
  else if (queue.some((c) => key(c.url) === key(url))) reply = 'Diese Adresse steht bereits in der Warteschlange.';
  else if (rejected[url]) reply = `Diese Adresse wurde bereits geprüft und nicht aufgenommen (${rejected[url].reason}).`;
  else if (queue.length >= MAX_QUEUE) reply = 'Die Warteschlange ist gerade voll. Bitte in ein paar Tagen erneut einreichen.';
  else {
    queue.push({ url, source: 'submission', found: today() });
    writeJson(QUEUE_FILE, queue);
    reply = 'Danke. Die Adresse steht in der Warteschlange und wird beim nächsten täglichen Lauf automatisch geprüft. Aufgenommen wird, was erreichbar ist und einen belegbaren Österreich-Bezug hat.';
  }
  console.log(reply);
}
