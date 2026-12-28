// Runs the worker in the real Workers runtime (workerd). The upstream services are faked, so no network is needed.
// Node accepts fetch options that Workers reject; only this test notices.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { Miniflare, Response, convertV4MiniflareOptions } from 'miniflare';
import { LIVE_TOOLS } from '../mcp/live.mjs';
import { buildIndex } from '../mcp/search.mjs';

// The entry module has to come first.
const MODULES = [
  'mcp/worker.mjs',
  ...readdirSync('mcp', { recursive: true })
    .filter((f) => f.endsWith('.mjs') && f !== 'worker.mjs')
    .map((f) => `mcp/${f}`),
  'site/search.js',
].map((path) => ({ type: 'ESModule', path }));
const CSV =
  'DIVA;PlatformText;Municipality;MunicipalityID;Longitude;Latitude\r\n60200657;Karlsplatz;Wien;49000001;16.3689484;48.2009554\r\n';
const upstream = (request) => {
  const { pathname } = new URL(request.url);
  if (pathname.endsWith('.csv')) return new Response(CSV);
  if (pathname.endsWith('/moved.html')) return new Response(null, { status: 302, headers: { location: 'https://example.com/' } });
  if (pathname.includes('/Dokumente/')) return new Response('<p>&sect; 1</p>');
  if (pathname.endsWith('/trafficInfoList')) return Response.json({ data: { trafficInfos: [] }, message: { value: 'OK', messageCode: 1 } });
  return new Response('{}', { status: 503 });
};

async function start(t, limit = 1000) {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modulesRoot: '.',
      modules: MODULES,
      compatibilityDate: '2026-01-01',
      outboundService: upstream,
      ratelimits: { LIVE_LIMIT: { namespace_id: '1', simple: { limit, period: 60 } } },
    }),
  );
  t.after(() => mf.dispose());
  return async (name, args) => {
    const res = await mf.dispatchFetch('https://x/mcp', {
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    return (await res.json()).result;
  };
}

test('Workers runtime: live tools reach their services, redirects are not followed', async (t) => {
  const call = await start(t);
  const stops = await call('wiener_linien_stops', { query: 'karlsplatz' });
  assert.equal(stops.isError, undefined, stops.content[0].text);
  assert.equal(JSON.parse(stops.content[0].text).stations[0].diva, '60200657');
  const doc = 'https://ogd.ris.bka.gv.at/Dokumente/Bundesnormen';
  assert.equal(JSON.parse((await call('ris_document', { url: `${doc}/x.html` })).content[0].text).text, '§ 1');
  assert.match((await call('ris_document', { url: `${doc}/moved.html` })).content[0].text, /^RIS answered HTTP 302$/);
  // No tool may fail before its request leaves the worker.
  for (const { name } of LIVE_TOOLS) {
    const res = await call(name, { query: 'x', diva: '60200657', lat: 48.2, lon: 16.4, url: `${doc}/y.html` });
    assert.doesNotMatch(res.content[0].text, /network error/, name);
  }
});

test('Workers runtime: electricity prices are shared between instances', async (t) => {
  const from = Date.parse('2026-11-30T23:00:00Z');
  const day = { data: Array.from({ length: 24 }, (_, i) => ({ start_timestamp: from + i * 3600000, marketprice: 100 + i })) };
  let requests = 0;
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modulesRoot: '.',
      modules: MODULES,
      compatibilityDate: '2026-01-01',
      outboundService: (request) => {
        requests++;
        return request.url.includes('awattar') ? Response.json(day) : new Response('Too Many Requests', { status: 429 });
      },
    }),
  );
  t.after(() => mf.dispose());
  const call = async (date) =>
    JSON.parse(
      (
        await (
          await mf.dispatchFetch('https://x/mcp', {
            method: 'POST',
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              method: 'tools/call',
              params: { name: 'electricity_prices', arguments: { day: date } },
            }),
          })
        ).json()
      ).result.content[0].text,
    );
  assert.equal((await call('2026-12-01')).hours.length, 24);
  assert.equal(requests, 2);
  const shared = (await mf.getCaches()).default;
  const kept = await shared.match('https://agenthub.at/cache/electricity/2026-12-01');
  assert.ok(kept, 'the day is in the shared cache');
  // What another instance has stored is used without asking anyone.
  await shared.put(
    'https://agenthub.at/cache/electricity/2026-12-02',
    new Response(await kept.text(), { headers: { 'cache-control': 'public, max-age=60' } }),
  );
  assert.equal((await call('2026-12-02')).average, 11.15);
  assert.equal(requests, 2);
});

test('Workers runtime: live requests are limited per address', async (t) => {
  const call = await start(t, 2);
  await call('wiener_linien_disruptions', {});
  await call('wiener_linien_disruptions', {});
  assert.match((await call('wiener_linien_disruptions', {})).content[0].text, /Too many live requests/);
});

test('Workers runtime: the search answers over plain HTTP', async (t) => {
  const docs = [
    {
      id: 'a',
      name: 'Wetter',
      type: 'api',
      summary: 'x',
      provider: { name: 'p' },
      tags: ['wetter'],
      urls: { home: 'h' },
      access: { auth: 'none' },
      status: { state: 'live' },
      score: 1,
      land: 'AT',
    },
  ];
  const orte = {
    as_of: '2026-01-01',
    places: [
      {
        code: '60101',
        name: 'Graz',
        district: 'Graz (Stadt)',
        state: 'Steiermark',
        lat: 47.066,
        lon: 15.436,
        bbox: [15.3, 47, 15.6, 47.2],
        population: 1,
      },
    ],
    current: [],
    climate: [],
  };
  const files = { 'search-index.json': { index: buildIndex(docs, [], {}) }, 'resources.json': { resources: [] }, 'orte.json': orte };
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modulesRoot: '.',
      modules: MODULES,
      compatibilityDate: '2026-01-01',
      bindings: { CATALOG_URL: 'https://catalog.test/catalog.json' },
      outboundService: (request) => Response.json(files[new URL(request.url).pathname.slice(1)]),
    }),
  );
  t.after(() => mf.dispose());
  const res = await mf.dispatchFetch('https://x/api/v1/search?q=weather%20forecast%20vienna');
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  assert.equal((await res.json()).results[0].id, 'a');
  // Places: found, not found and missing question are all proper JSON answers.
  const place = async (query) => {
    const r = await mf.dispatchFetch(`https://x/api/v1/ort${query}`);
    return [r.status, await r.json()];
  };
  assert.equal((await place('?q=graz'))[1].matches[0].code, '60101');
  assert.deepEqual(
    (await place('?q=Tirol')).map((x) => x.total ?? x),
    [200, 0],
  );
  assert.equal((await place(''))[0], 400);
});

test('Workers runtime: feedback is stored without data about the sender', async (t) => {
  const docs = [
    {
      id: 'a',
      name: 'Wetter',
      type: 'api',
      summary: 'x',
      provider: { name: 'p' },
      tags: ['wetter'],
      urls: { home: 'https://known.at/' },
      access: { auth: 'none' },
      status: { state: 'live' },
      score: 1,
      land: 'AT',
    },
  ];
  const files = { 'search-index.json': { index: buildIndex(docs, [], {}) }, 'resources.json': { resources: [] } };
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modulesRoot: '.',
      modules: MODULES,
      compatibilityDate: '2026-01-01',
      bindings: { CATALOG_URL: 'https://catalog.test/catalog.json' },
      outboundService: (request) => Response.json(files[new URL(request.url).pathname.slice(1)]),
      durableObjects: { FEEDBACK: { className: 'Feedback', useSQLite: true } },
      ratelimits: { FEEDBACK_LIMIT: { namespace_id: '2', simple: { limit: 9, period: 60 } } },
    }),
  );
  t.after(() => mf.dispose());
  const call = async (name, args) => {
    const res = await mf.dispatchFetch('https://x/mcp', {
      method: 'POST',
      headers: { 'cf-connecting-ip': '203.0.113.7' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    const { content, isError } = (await res.json()).result;
    return isError ? content[0].text : JSON.parse(content[0].text);
  };
  assert.equal((await call('report_problem', { entry_id: 'a', problem: 'unreachable' })).stored, true);
  await call('report_problem', { entry_id: 'a', problem: 'unreachable' });
  assert.match(await call('report_problem', { entry_id: 'nope', problem: 'unreachable' }), /Unknown entry/);
  assert.match(await call('report_problem', { entry_id: 'a', problem: 'free text' }), /must be one of/);
  assert.equal((await call('suggest_entry', { url: 'https://new.at/api?key=1' })).stored, true);
  assert.equal((await call('suggest_entry', { url: 'https://new.at/api' })).reason, 'already suggested');
  assert.equal((await call('suggest_entry', { url: 'https://known.at' })).entry_id, 'a');
  assert.match((await call('search_catalog', { query: 'Angelkarten Muster' })).hint, /were counted/);
  const res = await mf.dispatchFetch('https://x/api/v1/feedback');
  const stored = await res.json();
  assert.deepEqual(
    stored.reports.map(({ entry, problem, count }) => [entry, problem, count]),
    [['a', 'unreachable', 2]],
  );
  assert.deepEqual(
    stored.suggestions.map((s) => s.url),
    ['https://new.at/api'],
  );
  // Words of a search can be names and are never published, the sender is not stored.
  assert.doesNotMatch(JSON.stringify(stored), /203\.0\.113|angelkarten|muster/i);
  await call('suggest_entry', { url: 'https://b.at/' });
  assert.match(await call('suggest_entry', { url: 'https://c.at/' }), /Too many messages/);
  assert.equal((await mf.dispatchFetch('https://x/api/v1/feedback', { method: 'POST' })).status, 405);
});

test('Workers runtime: one sender cannot use up the day for everyone', async (t) => {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modulesRoot: '.',
      modules: MODULES,
      compatibilityDate: '2026-01-01',
      durableObjects: { FEEDBACK: { className: 'Feedback', useSQLite: true } },
    }),
  );
  t.after(() => mf.dispose());
  const store = await mf.getDurableObjectNamespace('FEEDBACK');
  const stub = store.get(store.idFromName('main'));
  const post = async (path, body) => (await stub.fetch(`https://feedback${path}`, { method: 'POST', body: JSON.stringify(body) })).json();
  const from = async (sender, n) => {
    const out = [];
    for (let i = 0; i < n; i++) out.push((await post('/suggest', { sender, url: `https://${sender}${i}.at/` })).stored);
    return out;
  };
  assert.deepEqual(await from('a', 7), [true, true, true, true, true, false, false]);
  assert.deepEqual(await from('b', 1), [true]);
  for (let i = 0; i < 25; i++) await post('/report', { sender: 'a', entry: 'x', problem: 'outdated' });
  assert.equal((await (await stub.fetch('https://feedback/')).json()).reports[0].count, 20);
});

test('Workers runtime: the budget for road distances counts over all visitors', async (t) => {
  let asked = 0;
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modulesRoot: '.',
      modules: MODULES,
      compatibilityDate: '2026-01-01',
      outboundService: (request) => {
        const url = new URL(request.url);
        if (url.hostname === 'api.e-control.at')
          return Response.json([{ name: 'x', open: true, distance: 1, location: { latitude: 47, longitude: 15 }, prices: [] }]);
        assert.match(request.headers.get('user-agent'), /^agenthub\.at/);
        asked++;
        return Response.json({ code: 'Ok', distances: [[0, 1500]], durations: [[0, 120]] });
      },
      durableObjects: { BUDGET: { className: 'Budget', useSQLite: true } },
    }),
  );
  t.after(() => mf.dispose());
  const call = async (lat) => {
    const res = await mf.dispatchFetch('https://x/mcp', {
      method: 'POST',
      headers: { 'cf-connecting-ip': `203.0.113.${Math.round(lat * 10) % 100}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'fuel_prices', arguments: { lat, lon: 15, by_road: true } },
      }),
    });
    return JSON.parse((await res.json()).result.content[0].text).stations[0].road_km;
  };
  // The same way again costs nothing.
  assert.deepEqual([await call(47), await call(47)], [1.5, 1.5]);
  assert.equal(asked, 1);
  const more = await Promise.all([47.1, 47.2, 47.3].map(call));
  // One waits for its turn, the others get the straight line.
  assert.equal(more.filter((km) => km === 1.5).length, 1);
  assert.equal(asked, 2);
});
