import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRpc } from '../mcp/worker.mjs';
import { LIVE_TOOLS } from '../mcp/live.mjs';
import { registerNumbers } from '../mcp/live/companies.mjs';
import { shapePrices } from '../mcp/live/electricity.mjs';
import { nextChange } from '../mcp/live/fuel.mjs';
import { nearestStation, shapeForecast } from '../mcp/live/geosphere.mjs';
import { shapeRisHit, htmlToText } from '../mcp/live/ris.mjs';
import { clearLiveCache } from '../mcp/live/shared.mjs';
import { parseCsv, matchStations } from '../mcp/live/wiener-linien.mjs';

// Shortened copies of real answers from the three services.
const STATIONS_CSV =
  '\uFEFFDIVA;PlatformText;Municipality;MunicipalityID;Longitude;Latitude\r\n60200196;Bösendorfer Str., Karlsplatz;Wien;49000001;16.3705923;48.2012967\r\n60200657;Karlsplatz;Wien;49000001;16.3689484;48.2009554\r\n60201184;Schottentor;Wien;49000001;16.3620;48.2140\r\n';
const dep = (countdown) => ({
  departureTime: { timePlanned: '2026-12-21T15:53:00.000+0100', timeReal: '2026-12-21T15:53:10.000+0100', countdown },
});
const MONITOR = {
  data: {
    monitors: [
      {
        locationStop: { properties: { name: '60200657', title: 'Karlsplatz' } },
        lines: [
          {
            name: 'U4',
            towards: 'Hütteldorf ',
            type: 'ptMetro',
            barrierFree: true,
            realtimeSupported: true,
            trafficjam: false,
            departures: { departure: [dep(1), dep(6), dep(10), dep(14)] },
          },
        ],
      },
      {
        locationStop: { properties: { name: '60200657', title: 'Karlsplatz U' } },
        lines: [
          {
            name: '1',
            towards: 'Prater Hauptallee',
            type: 'ptTram',
            barrierFree: true,
            realtimeSupported: true,
            trafficjam: false,
            departures: { departure: [dep(2)] },
          },
        ],
      },
    ],
    trafficInfos: [
      {
        refTrafficInfoCategoryId: 2,
        name: 'I1',
        title: 'U1: Betriebsstörung',
        description: '<p>Linie U1:<br>Unregelmäßige Intervalle.</p>',
        relatedLines: ['U1'],
        time: { start: '2026-12-21T15:05:00.000+0100' },
      },
    ],
    trafficInfoCategories: [{ id: 2, name: 'stoerunglang' }],
  },
  message: { value: 'OK', messageCode: 1, serverTime: '2026-12-21T15:50:22.000+0100' },
};
const GEO_META = {
  parameters: [{ name: 'TL' }, { name: 'RF' }, { name: 'RR' }],
  stations: [
    { id: '11034', name: 'WIEN-INNERE STADT', state: 'Wien', lat: 48.1983, lon: 16.3669, altitude: 177, is_active: true },
    { id: '11035', name: 'WIEN/HOHE WARTE', state: 'Wien', lat: 48.2486, lon: 16.3564, altitude: 198, is_active: true },
    { id: '1', name: 'STILLGELEGT', state: 'Wien', lat: 48.2082, lon: 16.3738, altitude: 170, is_active: false },
  ],
};
const GEO_CURRENT = {
  timestamps: ['2026-12-21T14:40+00:00'],
  features: [
    {
      properties: {
        station: '11034',
        parameters: { TL: { name: 'Lufttemperatur', unit: '°C', data: [9.6] }, RR: { name: 'Niederschlag', unit: 'mm', data: [null] } },
      },
    },
  ],
};
const GEO_FORECAST = {
  reference_time: '2026-12-21T09:00+00:00',
  timestamps: ['2026-12-21T10:00+00:00', '2026-12-21T16:00+00:00', '2026-12-21T17:00+00:00'],
  features: [
    {
      properties: {
        parameters: {
          '2t': { data: [3, 4.64, 4.2] },
          tp: { data: [0, 0, 0.52] },
          sf: { data: [0, 0, 0] },
          '10u': { data: [0, 3, 0] },
          '10v': { data: [0, 4, 1] },
          '10fg': { data: [1, 10, 2] },
          '2r': { data: [80, 88.4, 91] },
          tcc: { data: [100, 100, 40] },
        },
      },
    },
  ],
};
const RIS_LAW = {
  OgdSearchResult: {
    OgdDocumentResults: {
      Hits: { '@pageNumber': '1', '@pageSize': '10', '#text': '4' },
      OgdDocumentReference: {
        Data: {
          Metadaten: {
            Allgemein: { DokumentUrl: 'https://ogd.ris.bka.gv.at/eli/bgbl/1981/520/P29/NOR40273695' },
            Bundesrecht: {
              Kurztitel: 'Mietrechtsgesetz',
              BrKons: {
                Dokumenttyp: 'Paragraph',
                ArtikelParagraphAnlage: '§ 29',
                Inkrafttretensdatum: '2026-01-01',
                Abkuerzung: 'MRG',
                GesamteRechtsvorschriftUrl: 'https://ogd.ris.bka.gv.at/GeltendeFassung.wxe?Abfrage=Bundesnormen&Gesetzesnummer=10002531',
              },
            },
          },
          Dokumentliste: {
            ContentReference: {
              Urls: {
                ContentUrl: [
                  { DataType: 'Xml', Url: 'https://ogd.ris.bka.gv.at/Dokumente/Bundesnormen/NOR40273695/NOR40273695.xml' },
                  { DataType: 'Html', Url: 'https://ogd.ris.bka.gv.at/Dokumente/Bundesnormen/NOR40273695/NOR40273695.html' },
                ],
              },
            },
          },
        },
      },
    },
  },
};
const RIS_DECISION = {
  Data: {
    Metadaten: {
      Technisch: { Organ: 'OGH' },
      Judikatur: {
        Dokumenttyp: 'Rechtssatz',
        Geschaeftszahl: { item: '5Ob77/73; 2Ob31/26m' },
        Normen: { item: ['ZPO §273', 'ZPO §503 E4c3'] },
        Entscheidungsdatum: '2026-10-21',
        Justiz: {
          Gericht: 'OGH',
          Entscheidungstexte: {
            item: [
              { Geschaeftszahl: '5 Ob 77/73', Entscheidungsdatum: '1973-06-13' },
              {
                Geschaeftszahl: '2 Ob 31/26m',
                Entscheidungsdatum: '2026-10-21',
                DokumentUrl:
                  'https://ogd.ris.bka.gv.at/Dokument.wxe?Abfrage=Justiz&Dokumentnummer=JJT_20261021_OGH0002_0020OB00031_26M0000_000',
              },
            ],
          },
        },
      },
    },
  },
};
const RIS_HTML =
  '<html><head><title>x</title><style>p{}</style></head><body><h3><span aria-hidden="true">§ 29.</span><span class="sr-only">Paragraph 29,</span></h3><p>(1) Der Mietvertrag wird aufgel&ouml;st &amp; endet&#160;(&sect; 7).</p><script>alert(1)</script></body></html>';

function fakeFetch(routes) {
  const seen = [];
  const impl = async (url) => {
    seen.push(url);
    const hit = routes.find(([part]) => url.includes(part));
    if (!hit) return new Response('<html>nope</html>', { status: 404 });
    const [, body, status = 200] = hit;
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };
  return { impl, seen };
}

const ROUTES = [
  ['haltestellen.csv', STATIONS_CSV],
  ['/monitor?', MONITOR],
  ['/trafficInfoList?', { data: { trafficInfos: [] }, message: { value: 'OK', messageCode: 1 } }],
  ['tawes-v1-10min/metadata', GEO_META],
  ['tawes-v1-10min?', GEO_CURRENT],
  ['nwp-v2-1h-1km?', GEO_FORECAST],
  ['/ris/api/', RIS_LAW],
  ['ogd.ris.bka.gv.at/Dokumente/', RIS_HTML],
];

async function run(name, args, routes = ROUTES) {
  clearLiveCache();
  const net = fakeFetch(routes);
  const noCatalog = async () => {
    throw new Error('catalog down');
  };
  const res = await handleRpc(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    { entries: noCatalog, resources: noCatalog, index: noCatalog, live: { fetchImpl: net.impl, today: new Date('2026-12-21T12:00:00Z') } },
  );
  const body = res.result.content[0].text;
  return { error: res.result.isError ? body : null, data: res.result.isError ? null : JSON.parse(body), seen: net.seen };
}

test('live tools are listed with a schema each', async () => {
  const list = await handleRpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, {});
  const names = list.result.tools.map((t) => t.name);
  for (const t of LIVE_TOOLS) {
    assert.ok(names.includes(t.name), t.name);
    assert.equal(t.inputSchema.type, 'object');
  }
  assert.equal(new Set(names).size, names.length);
});

test('Wiener Linien: station list and name matching', () => {
  const rows = parseCsv(STATIONS_CSV);
  assert.equal(rows[1].diva, '60200657');
  const all = rows.map((r) => ({ diva: r.diva, name: r.platformtext }));
  assert.deepEqual(
    matchStations(all, 'karlsplatz').map((s) => s.diva),
    ['60200657', '60200196'],
  );
  assert.equal(matchStations(all, 'bosendorfer')[0].diva, '60200196');
  assert.throws(() => matchStations(all, '  '));
});

test('Wiener Linien: departures by name, filtered by line, without needing the catalog', async () => {
  const { data, seen } = await run('wiener_linien_departures', { station: 'karlsplatz', line: 'u4', departures_per_line: 2 });
  assert.equal(data.diva, '60200657');
  assert.ok(seen[1].includes('monitor?diva=60200657'));
  assert.deepEqual(
    data.lines.map((l) => [l.line, l.towards, l.departures.map((d) => d.in_min)]),
    [['U4', 'Hütteldorf', [1, 6]]],
  );
  assert.deepEqual(data.disruptions[0], {
    category: 'stoerunglang',
    title: 'U1: Betriebsstörung',
    description: 'Linie U1: Unregelmäßige Intervalle.',
    lines: ['U1'],
    from: '2026-12-21T15:05:00.000+0100',
  });
  assert.equal(data.license, 'CC BY 4.0');
});

test('Wiener Linien: bad input and upstream errors come back as tool errors', async () => {
  assert.match((await run('wiener_linien_departures', {})).error, /station .* or diva/);
  assert.match((await run('wiener_linien_departures', { diva: '1; drop' })).error, /diva must be a number/);
  assert.match((await run('wiener_linien_departures', { station: 'gibtsnicht' })).error, /No Wiener Linien station/);
  const gone = [['/monitor?', { message: { value: 'Haltepunkt existiert nicht!', messageCode: 320 } }]];
  assert.equal((await run('wiener_linien_departures', { diva: '99999999' }, gone)).error, 'Wiener Linien: Haltepunkt existiert nicht!');
  assert.match((await run('wiener_linien_disruptions', { line: 'U4&x=1' })).error, /line must be/);
  const quiet = await run('wiener_linien_disruptions', { line: 'u4', elevators: true });
  assert.equal(quiet.data.count, 0);
  assert.ok(quiet.seen[0].endsWith('name=stoerunglang&name=stoerungkurz&name=aufzugsinfo&relatedLine=U4'));
  assert.match(
    (await run('wiener_linien_disruptions', {}, [['/trafficInfoList?', '<html>busy</html>', 503]])).error,
    /^Wiener Linien answered HTTP 503$/,
  );
});

test('GeoSphere: nearest active station and its latest values', async () => {
  assert.equal(nearestStation(GEO_META.stations, 48.2082, 16.3738).s.id, '11034');
  const { data, seen } = await run('geosphere_current', { lat: 48.2082, lon: 16.3738 });
  assert.equal(data.station.name, 'WIEN-INNERE STADT');
  assert.ok(data.station.distance_km > 1 && data.station.distance_km < 1.5);
  assert.ok(seen[1].endsWith('parameters=TL,RF,RR&station_ids=11034'));
  assert.deepEqual(data.values.TL, { name: 'Lufttemperatur', value: 9.6, unit: '°C' });
  assert.equal(data.values.RR.value, null);
  assert.equal((await run('geosphere_current', { station_id: '11035' })).data.station.distance_km, undefined);
  assert.match((await run('geosphere_current', { station_id: 'x' })).error, /Unknown GeoSphere station/);
  assert.match((await run('geosphere_current', { lat: 52.5, lon: 13.4 })).error, /outside Austria/);
  assert.match((await run('geosphere_current', {})).error, /lat and lon are required/);
});

test('GeoSphere: forecast skips past hours and converts units', async () => {
  const rows = shapeForecast(GEO_FORECAST, 24, Date.parse('2026-12-21T16:10:00Z'));
  assert.deepEqual(rows, [
    { time: '2026-12-21T16:00+00:00', temp_c: 4.6, precip_mm: 0, snow_mm: 0, wind_kmh: 18, gust_kmh: 36, humidity_pct: 88, cloud_pct: 100 },
    { time: '2026-12-21T17:00+00:00', temp_c: 4.2, precip_mm: 0.5, snow_mm: 0, wind_kmh: 4, gust_kmh: 7, humidity_pct: 91, cloud_pct: 40 },
  ]);
  assert.equal(shapeForecast(GEO_FORECAST, 1, 0).length, 1);
  const bad = [['nwp-v2-1h-1km?', { detail: "Parameters {'x'} do not exist" }, 400]];
  assert.match((await run('geosphere_forecast', { lat: 47.27, lon: 11.4 }, bad)).error, /HTTP 400: \{"detail"/);
});

test('RIS: search asks for the version in force and shapes laws and decisions', async () => {
  const { data, seen } = await run('ris_search', { query: 'Befristung', title: 'Mietrechtsgesetz', limit: 20 });
  const asked = new URL(seen[0]);
  assert.equal(asked.pathname, '/ris/api/v2.6/Bundesrecht');
  assert.deepEqual(Object.fromEntries(asked.searchParams), {
    Applikation: 'BrKons',
    Suchworte: 'Befristung',
    DokumenteProSeite: 'Twenty',
    Seitennummer: '1',
    'Fassung.FassungVom': '2026-12-21',
    Titel: 'Mietrechtsgesetz',
  });
  assert.equal(data.total, 4);
  assert.deepEqual(data.hits[0], {
    title: 'Mietrechtsgesetz',
    abbreviation: 'MRG',
    reference: '§ 29',
    kind: 'Paragraph',
    in_force_since: '2026-01-01',
    document_url: 'https://ogd.ris.bka.gv.at/Dokumente/Bundesnormen/NOR40273695/NOR40273695.html',
    page_url: 'https://ogd.ris.bka.gv.at/eli/bgbl/1981/520/P29/NOR40273695',
    law_url: 'https://ogd.ris.bka.gv.at/GeltendeFassung.wxe?Abfrage=Bundesnormen&Gesetzesnummer=10002531',
  });
  const courts = await run('ris_search', { query: 'Miete', area: 'vfgh' });
  assert.ok(courts.seen[0].includes('/Judikatur?Applikation=Vfgh') && !courts.seen[0].includes('Fassung'));
  assert.deepEqual(shapeRisHit(RIS_DECISION), {
    reference: '5Ob77/73; 2Ob31/26m',
    kind: 'Rechtssatz',
    court: 'OGH',
    date: '2026-10-21',
    norms: 'ZPO §273, ZPO §503 E4c3',
    decision_texts: [
      {
        reference: '2 Ob 31/26m',
        date: '2026-10-21',
        document_url:
          'https://ogd.ris.bka.gv.at/Dokumente/Justiz/JJT_20261021_OGH0002_0020OB00031_26M0000_000/JJT_20261021_OGH0002_0020OB00031_26M0000_000.html',
      },
    ],
  });
  assert.equal(data.hint, undefined);
  const none = await run('ris_search', { query: 'Mietzins Befristung' }, [
    ['/ris/api/', { OgdSearchResult: { OgdDocumentResults: { Hits: { '#text': '0' } } } }],
  ]);
  assert.equal(none.data.total, 0);
  assert.match(none.data.hint, /single word.*title/);
  assert.match((await run('ris_search', { query: '' })).error, /query must not be empty/);
  assert.match((await run('ris_search', { query: 'x', area: 'eu' })).error, /Unknown area/);
});

test('RIS: documents only from the RIS document host, as plain text in pieces', async () => {
  assert.equal(htmlToText(RIS_HTML), '§ 29.\n(1) Der Mietvertrag wird aufgelöst & endet (§ 7).');
  const url = 'https://ogd.ris.bka.gv.at/Dokumente/Bundesnormen/NOR40273695/NOR40273695.html';
  const { data } = await run('ris_document', { url, max_chars: 500 });
  assert.equal(data.text, '§ 29.\n(1) Der Mietvertrag wird aufgelöst & endet (§ 7).');
  assert.equal(data.next_offset, undefined);
  for (const bad of [
    'https://example.com/Dokumente/x.html',
    'http://ogd.ris.bka.gv.at/Dokumente/x',
    'https://ogd.ris.bka.gv.at.evil.example/Dokumente/x',
    'https://ogd.ris.bka.gv.at/Dokumente/../../etc',
    'https://user@ogd.ris.bka.gv.at/Dokumente/x',
    'nope',
  ]) {
    const res = await run('ris_document', { url: bad });
    assert.ok(res.error, bad);
    assert.equal(res.seen.length, 0, bad);
  }
});

test('answers are cached per address', async () => {
  clearLiveCache();
  const net = fakeFetch(ROUTES);
  const call = () =>
    handleRpc(
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'wiener_linien_stops', arguments: { query: 'schottentor' } } },
      { live: { fetchImpl: net.impl } },
    );
  await call();
  await call();
  assert.equal(net.seen.length, 1);
});

// --- electricity, fuel, companies: shortened copies of real answers ---

const quarters = (from, prices) => ({
  unix_seconds: prices.flatMap((_, h) => [0, 1, 2, 3].map((q) => Date.parse(from) / 1000 + h * 3600 + q * 900)),
  price: prices.flatMap((p) => [p - 10, p, p, p + 10]),
  unit: 'EUR / MWh',
});
const ask = async (name, args, answer, today = new Date('2026-12-21T12:00:00Z'), routing = undefined) => {
  clearLiveCache();
  const urls = [];
  const fetchImpl = async (url, options) => {
    urls.push(new URL(url));
    return answer(new URL(url), options);
  };
  const res = await handleRpc(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    { live: { fetchImpl, today, routing } },
  );
  const text = res.result.content[0].text;
  return { urls, error: res.result.isError ? text : undefined, body: res.result.isError ? undefined : JSON.parse(text) };
};

test('electricity_prices: hourly means, cheapest window, Vienna days', async () => {
  const prices = await ask('electricity_prices', { window_hours: 2 }, () =>
    Response.json(quarters('2026-12-20T23:00:00Z', [160, 120, 100, -20, 200])),
  );
  assert.equal(prices.urls[0].search, '?bzn=AT&start=2026-12-21&end=2026-12-21');
  assert.deepEqual(prices.body.cheapest_window, { from: '02:00', to: '04:00', average: 4 });
  assert.deepEqual(prices.body.hours[3], { from: '03:00', price: -2 });
  assert.equal(prices.body.highest, 20);
  assert.match(prices.body.source, /SMARD/);
  // 23:30 UTC is already the next day in Vienna.
  const late = await ask(
    'electricity_prices',
    { day: 'tomorrow' },
    () => new Response('{"detail":"no"}', { status: 404 }),
    new Date('2026-12-21T23:30:00Z'),
  );
  assert.equal(late.urls[0].searchParams.get('start'), '2026-12-23');
  assert.match(late.error, /2026-12-23 are not published yet/);
  assert.match((await ask('electricity_prices', {}, () => new Response('', { status: 500 }))).error, /HTTP 500/);
  for (const day of ['2027-01-01', 'gestern', '2026-13-01', '2026-12-01&x=1'])
    assert.equal((await ask('electricity_prices', { day }, () => assert.fail('no request'))).urls.length, 0, day);
  assert.equal(shapePrices({ unix_seconds: [], price: [] }, 3), null);
  // A gap must not be bridged.
  assert.equal(shapePrices({ unix_seconds: [0, 7200], price: [1, 1] }, 2).cheapest_window, undefined);
});

test('electricity_prices: aWATTar steps in, a complete day is fetched once', async () => {
  const HOUR = 3600000,
    start = Date.parse('2026-12-20T23:00:00Z');
  // One hour before and one after the day must not count.
  const backup = {
    data: Array.from({ length: 26 }, (_, i) => ({
      start_timestamp: start + (i - 1) * HOUR,
      end_timestamp: start + i * HOUR,
      marketprice: i === 0 || i === 25 ? -500 : 100 + i,
    })),
  };
  const busy = (then) => (url) => (url.hostname === 'api.energy-charts.info' ? new Response('Too Many Requests', { status: 429 }) : then());
  const today = new Date('2026-12-21T12:00:00Z');
  const first = await ask(
    'electricity_prices',
    {},
    busy(() => Response.json(backup)),
  );
  assert.deepEqual([first.body.hours.length, first.body.lowest, first.body.highest], [24, 10.1, 12.4]);
  assert.match(first.body.source, /aWATTar/);
  // The day is known now: another window needs no request.
  const again = await handleRpc(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'electricity_prices', arguments: { window_hours: 5 } } },
    { live: { fetchImpl: () => assert.fail('no request'), today } },
  );
  assert.deepEqual(JSON.parse(again.result.content[0].text).cheapest_window, { from: '00:00', to: '05:00', average: 10.3 });
  // Both down, or no answer for a day that must have prices: name the failure, do not claim there are none.
  assert.match(
    (
      await ask(
        'electricity_prices',
        {},
        busy(() => new Response('', { status: 503 })),
      )
    ).error,
    /Energy-Charts answered HTTP 429/,
  );
  assert.match(
    (
      await ask(
        'electricity_prices',
        {},
        busy(() => Response.json({ data: [] })),
      )
    ).error,
    /Energy-Charts answered HTTP 429/,
  );
  assert.match(
    (
      await ask(
        'electricity_prices',
        { day: 'tomorrow' },
        busy(() => Response.json({ data: [] })),
      )
    ).error,
    /2026-12-22 are not published yet/,
  );
});

test('fuel_prices: cheapest first, stations without price last', async () => {
  const station = (name, amount, distance) => ({
    name,
    open: true,
    distance,
    location: { address: 'Weg 1', postalCode: '8020', city: 'Graz', latitude: 47, longitude: 15 },
    prices: amount ? [{ fuelType: 'SUP', amount, label: 'Super 95' }] : [],
  });
  const { urls, body } = await ask('fuel_prices', { lat: 47.07071, lon: 15.4395, fuel: 'super95' }, () =>
    Response.json([station('ohne', 0, 0.2), station('teuer', 1.6, 1), station('billig', 1.55, 2)]),
  );
  assert.equal(urls[0].search, '?latitude=47.071&longitude=15.440&fuelType=SUP&includeClosed=false');
  assert.deepEqual(
    body.stations.map((s) => [s.name, s.price]),
    [
      ['billig', 1.55],
      ['teuer', 1.6],
      ['ohne', undefined],
    ],
  );
  assert.equal(body.stations[0].address, 'Weg 1, 8020 Graz');
  assert.match((await ask('fuel_prices', { lat: 47, lon: 15, fuel: 'kerosin' }, () => assert.fail())).error, /fuel must be one of/);
  assert.match((await ask('fuel_prices', { lat: 52.5, lon: 13.4 }, () => assert.fail())).error, /outside Austria/);
});

const hours = (weekday, saturday, sunday, holiday) =>
  Object.entries({ MO: weekday, DI: weekday, MI: weekday, DO: weekday, FR: weekday, SA: saturday, SO: sunday, FE: holiday })
    .filter(([, span]) => span)
    .map(([day, span]) => ({ day, from: span.split('-')[0], to: span.split('-')[1] }));

test('fuel_prices: next opening and closing time, holidays included', () => {
  const shop = hours('06:00-22:00', '07:00-20:00', '08:00-18:00', '09:00-12:00');
  const at = (time) => new Date(time);
  // Monday 21 December 2026, 13:00 in Vienna.
  assert.deepEqual(nextChange(shop, true, at('2026-12-21T12:00:00Z')), { closes: '2026-12-21 22:00' });
  assert.deepEqual(nextChange(shop, false, at('2026-12-21T22:30:00Z')), { opens: '2026-12-22 06:00' });
  // The 25th is a Friday and a holiday, Easter Monday 2027 is 29 March.
  assert.deepEqual(nextChange(shop, false, at('2026-12-24T22:00:00Z')), { opens: '2026-12-25 09:00' });
  assert.deepEqual(nextChange(shop, false, at('2027-03-28T19:00:00Z')), { opens: '2027-03-29 09:00' });
  // Summer time starts on 28 March 2027: wall-clock times stay right.
  assert.deepEqual(nextChange(shop, false, at('2027-03-27T21:00:00Z')), { opens: '2027-03-28 08:00' });
  // 00:00 to 00:00 means closed all day.
  const closedWeekend = hours('07:00-19:00', '00:00-00:00', '00:00-00:00', '00:00-00:00');
  assert.deepEqual(nextChange(closedWeekend, false, at('2026-12-24T20:00:00Z')), { opens: '2026-12-28 07:00' });
  // Without holiday hours nothing is claimed about the time after a holiday.
  const noHoliday = hours('06:00-22:00', '07:00-22:00', '08:00-22:00');
  assert.deepEqual(nextChange(noHoliday, false, at('2026-12-24T22:00:00Z')), {});
  assert.deepEqual(nextChange(noHoliday, true, at('2026-12-24T12:00:00Z')), { closes: '2026-12-24 22:00' });
  // Hours that touch at midnight are one stretch, also when they end at 23:59.
  assert.deepEqual(nextChange(hours('00:00-24:00', '00:00-22:00', '08:00-20:00', '00:00-24:00'), true, at('2026-12-21T12:00:00Z')), {
    closes: '2026-12-27 00:00',
  });
  assert.deepEqual(nextChange(hours('00:00-23:59', '00:00-23:59', '00:00-23:59', '00:00-23:59'), true, at('2026-12-21T12:00:00Z')), {
    always_open: true,
  });
  // Hours past midnight belong to the day before.
  const late = hours('18:00-02:00', '18:00-02:00', '18:00-02:00', '18:00-02:00');
  assert.deepEqual(nextChange(late, true, at('2026-12-22T00:30:00Z')), { closes: '2026-12-22 02:00' });
  // Contradicting or missing hours say nothing.
  assert.deepEqual(nextChange(shop, false, at('2026-12-21T12:00:00Z')), {});
  assert.deepEqual(nextChange(undefined, false, at('2026-12-21T12:00:00Z')), {});
});

test('fuel_prices: does the detour pay off', async () => {
  const station = (name, amount, distance, open = true) => ({
    name,
    open,
    distance,
    location: { address: 'Weg 1', postalCode: '8020', city: 'Graz' },
    openingHours: hours('06:00-22:00', '06:00-22:00', '06:00-22:00', '06:00-22:00'),
    prices: amount ? [{ fuelType: 'DIE', amount }] : [],
  });
  const answer = () =>
    Response.json([station('nah', 1.7, 1), station('fern', 1.6, 10), station('zu', 1.5, 0.5, false), station('ohne', 0, 0.2)]);
  const where = { lat: 47, lon: 15 };
  const { body } = await ask('fuel_prices', { ...where, fill_amount: 50, consumption_per_100km: 5 }, answer);
  const cost = Object.fromEntries(body.stations.map((s) => [s.name, s.cost]));
  assert.deepEqual(cost.nah, { fill: 85, saved_on_fill: 0, drive_at_least: 0.17 });
  assert.deepEqual(cost.fern, {
    fill: 80,
    saved_on_fill: 5,
    drive_at_least: 1.6,
    left_after_drive_at_most: 3.4,
    pays_off_below_extra_km: 62.5,
  });
  assert.equal(cost.ohne, undefined);
  assert.match(body.cost_note, /compared with nah, Weg 1, 8020 Graz, the nearest open station/);
  assert.equal(body.stations.find((s) => s.name === 'nah').closes, '2026-12-21 22:00');
  assert.match(body.hours_note, /Vienna/);

  const fillOnly = await ask('fuel_prices', { ...where, fill_amount: 50 }, answer);
  assert.deepEqual(fillOnly.body.stations.find((s) => s.name === 'fern').cost, { fill: 80, saved_on_fill: 5 });
  const plain = await ask('fuel_prices', where, answer);
  assert.ok(!plain.body.cost_note && plain.body.stations.every((s) => !s.cost));
  assert.match((await ask('fuel_prices', { ...where, consumption_per_100km: 5 }, () => assert.fail())).error, /needs fill_amount/);
  assert.match((await ask('fuel_prices', { ...where, fill_amount: -1 }, () => assert.fail())).error, /fill_amount must be/);
});

test('fuel_prices: road distances on request, straight line when there are none', async () => {
  const station = (name, amount, distance, longitude) => ({
    name,
    open: true,
    distance,
    location: { latitude: 47.1, longitude },
    prices: [{ fuelType: 'DIE', amount }],
  });
  // By air "nah" is nearer, by road it is the other one.
  const stations = [station('fern', 1.6, 3, 15.2), station('nah', 1.7, 1, 15.1), station('insel', 1.8, 2, 15.3)];
  const args = { lat: 47.12345, lon: 15.98765, by_road: true, fill_amount: 50, consumption_per_100km: 5 };
  const answers = (road) => (url, options) => (url.hostname === 'api.e-control.at' ? Response.json(stations) : road(url, options));
  const table = { code: 'Ok', distances: [[0, 8000, 4000, null]], durations: [[0, 600, 290, null]] };
  let headers;
  const ok = answers((_, options) => {
    headers = options.headers;
    return Response.json(table);
  });
  const { body, urls } = await ask('fuel_prices', args, ok, undefined, async () => 0);
  assert.equal(
    urls[1].href,
    'https://routing.openstreetmap.de/routed-car/table/v1/driving/15.988,47.123;15.10000,47.10000;15.20000,47.10000;15.30000,47.10000?sources=0&annotations=distance,duration',
  );
  assert.match(headers['user-agent'], /^agenthub\.at/);
  const [fern, nah, insel] = body.stations;
  assert.deepEqual([fern.road_km, fern.drive_minutes, nah.road_km, nah.drive_minutes, insel.road_km], [4, 5, 8, 10, undefined]);
  assert.deepEqual(fern.cost, { fill: 80, saved_on_fill: 0, drive: 0.64 });
  assert.deepEqual(nah.cost, { fill: 85, saved_on_fill: -5, drive: 1.36, left_after_drive: -6.36 });
  assert.equal(insel.cost.drive_at_least, 0.36);
  assert.match(body.road.source, /FOSSGIS.*OpenStreetMap/);

  // Nothing left, no counter, a failing or a strange service: the prices still come, and the service is not asked twice.
  const refuse = answers(() => assert.fail('must not ask'));
  const down = answers(() => new Response('busy', { status: 503 }));
  const strange = answers(() => Response.json({ code: 'Ok', distances: [[0]] }));
  for (const [answer, routing, requests] of [
    [refuse, async () => null, 1],
    [refuse, undefined, 1],
    [
      refuse,
      async () => {
        throw new Error('counter down');
      },
      1,
    ],
    [down, async () => 0, 2],
    [strange, async () => 0, 2],
  ]) {
    const without = await ask('fuel_prices', args, answer, undefined, routing);
    assert.equal(without.urls.length, requests);
    assert.match(without.body.road.note, /not available/);
    assert.equal(without.body.stations[1].cost.drive_at_least, 0.17);
  }
  const plain = await ask('fuel_prices', { ...args, by_road: undefined }, refuse, undefined, async () => 0);
  assert.equal(plain.body.road, undefined);
});

test('company_lookup: register numbers, names, no hit', async () => {
  assert.deepEqual(registerNumbers('FN 66209 t'), ['66209t', '066209t']);
  assert.deepEqual(registerNumbers('091482H'), ['91482h', '091482h']);
  assert.equal(registerNumbers('66209'), null);
  const record = {
    attributes: {
      lei: '529900ZAXBMQDIWPNB72',
      entity: {
        legalName: { name: 'voestalpine AG' },
        legalAddress: { addressLines: ['voestalpine-Str. 1'], city: 'Linz', postalCode: '4020' },
        registeredAs: '66209t',
        legalForm: { id: 'EQOV' },
        status: 'ACTIVE',
        creationDate: '1993-11-21T23:00:00Z',
      },
      registration: { lastUpdateDate: '2026-07-14T10:00:00Z' },
    },
  };
  const hit = await ask('company_lookup', { register_number: 'FN 66209t' }, () =>
    Response.json({ meta: { pagination: { total: 1 } }, data: [record] }),
  );
  assert.equal(hit.urls[0].searchParams.get('filter[entity.registeredAs]'), '66209t,066209t');
  assert.deepEqual(hit.body.companies, [
    {
      name: 'voestalpine AG',
      legal_form: 'Aktiengesellschaft',
      register_number: '66209t',
      lei: '529900ZAXBMQDIWPNB72',
      status: 'ACTIVE',
      address: 'voestalpine-Str. 1, 4020 Linz',
      founded: '1993-11-22',
      checked: '2026-07-14',
    },
  ]);
  const none = await ask('company_lookup', { name: 'Tischlerei Muster' }, () => Response.json({ data: [] }));
  assert.equal(none.urls.length, 2);
  assert.match(none.body.hint, /Firmenbuch/);
  assert.match((await ask('company_lookup', {}, () => assert.fail())).error, /required/);
  assert.match((await ask('company_lookup', { register_number: 'abc' }, () => assert.fail())).error, /six digits/);
});
