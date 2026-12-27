// Everything the scripts need to talk to other servers. Requests go through here, so all of them carry the same name
// and none can hang forever.
export const USER_AGENT = 'agenthub-bot/1.0 (+https://github.com/discostu105/agenthub)';

// The limit covers the body as well: a server that stalls halfway through its answer must not hold up the daily run.
export const fetchWithTimeout = (url, options = {}, ms = 15000) =>
  fetch(url, {
    ...options,
    signal: AbortSignal.timeout(ms),
    headers: { 'user-agent': USER_AGENT, ...(options.headers ?? {}) },
  });

// The body of a successful answer as 'json' or 'text'; anything else is an error.
export async function fetchBody(url, as = 'json', ms = 120000) {
  const res = await fetchWithTimeout(url, {}, ms);
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url.slice(0, 160)}`);
  return res[as]();
}

// The start of a page, enough for its title. What has arrived counts, also if the rest never comes.
export async function readHead(res, max = 20000) {
  const decoder = new TextDecoder();
  let text = '';
  try {
    for await (const chunk of res.body ?? []) {
      text += decoder.decode(chunk, { stream: true });
      if (text.length >= max) break;
    }
  } catch {
    /* the title may already be there */
  }
  return text.slice(0, max);
}

export function githubHeaders() {
  const headers = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' };
  if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  return headers;
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Works through a list a few items at a time, so that no service gets a burst of requests.
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await fn(items[i], i);
      }
    }),
  );
  return results;
}
