// Diagnostic helper: fetches the URLs in PROBE_URLS (whitespace-separated) and prints status, type, size and the start of the body.
import { isPublicHttpsUrl } from './lib.mjs';
import { fetchWithTimeout } from './net.mjs';

const head = Number(process.env.PROBE_HEAD ?? 400);
for (const url of (process.env.PROBE_URLS ?? '').split(/\s+/).filter(Boolean)) {
  if (!isPublicHttpsUrl(url)) {
    console.log(`\n== ${url}\n   keine öffentliche https-Adresse`);
    continue;
  }
  try {
    const res = await fetchWithTimeout(
      url,
      { redirect: 'follow', headers: { accept: 'application/json, application/xml;q=0.9, */*;q=0.8' } },
      30000,
    );
    const body = await res.text();
    console.log(
      `\n== ${url}\n   ${res.status} ${res.headers.get('content-type')} ${body.length} Zeichen${res.url !== url ? ` -> ${res.url}` : ''}`,
    );
    const at = process.env.PROBE_FIND ? Math.max(0, body.indexOf(process.env.PROBE_FIND)) : 0;
    console.log(`   ${body.slice(at, at + head).replace(/\s+/g, ' ')}`);
  } catch (err) {
    console.log(`\n== ${url}\n   Fehler: ${err.message}`);
  }
}
