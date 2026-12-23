// Live tools: fixed, read-only calls to public APIs with Austrian data (see CREDIT for the services).
// The upstream hosts are hard-coded; no tool fetches a caller-supplied host. Answers are cached briefly and capped in size.
const WL = 'https://www.wienerlinien.at/ogd_realtime';
const GEO = 'https://dataset.api.hub.geosphere.at/v1';
const RIS = 'https://data.bka.gv.at/ris/api/v2.6';
const RIS_DOCS = 'https://ogd.ris.bka.gv.at/Dokumente/';
const PRICES = 'https://api.energy-charts.info/price';
const PRICES_BACKUP = 'https://api.awattar.at/v1/marketdata';
const FUEL = 'https://api.e-control.at/sprit/1.0/search/gas-stations/by-address';
const LEI = 'https://api.gleif.org/api/v1/lei-records';
const TIMEOUT_MS = 12000;
const MAX_BYTES = 3 * 1024 * 1024;
const MINUTE = 60 * 1000;

const CREDIT = {
  wl: { source: 'Wiener Linien, Open Data', license: 'CC BY 4.0' },
  geo: { source: 'GeoSphere Austria, Data Hub', license: 'CC BY 4.0' },
  ris: { source: 'Rechtsinformationssystem des Bundes (RIS), Bundeskanzleramt', license: 'CC BY 4.0' },
  prices: { source: 'Bundesnetzagentur | SMARD.de, via Energy-Charts (Fraunhofer ISE)', license: 'CC BY 4.0' },
  pricesBackup: { source: 'aWATTar, EPEX spot prices for Austria', license: 'not stated by aWATTar' },
  fuel: { source: 'E-Control, Spritpreisrechner', license: 'not stated by E-Control' },
  lei: { source: 'GLEIF, Global LEI Index', license: 'CC0 1.0' },
};

export const LIVE_TOOLS = [
  {
    name: 'wiener_linien_stops',
    description: 'Find Vienna public transport stations (Wiener Linien) by name. Returns the station number (diva) needed for wiener_linien_departures.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Part of the station name, e.g. "karlsplatz", "schottentor".' },
        limit: { type: 'integer', minimum: 1, maximum: 30, default: 10 },
      },
      required: ['query'],
    },
  },
  {
    name: 'wiener_linien_departures',
    description: 'Real-time departures of Wiener Linien (U-Bahn, tram, bus) at one station in Vienna, by station name or diva number. Live data, a few seconds old.',
    inputSchema: {
      type: 'object',
      properties: {
        station: { type: 'string', description: 'Station name, e.g. "Karlsplatz". The best match is used.' },
        diva: { type: 'string', description: 'Station number from wiener_linien_stops. Takes precedence over station.' },
        line: { type: 'string', description: 'Only this line, e.g. "U4", "13A", "D".' },
        departures_per_line: { type: 'integer', minimum: 1, maximum: 10, default: 3 },
      },
    },
  },
  {
    name: 'wiener_linien_disruptions',
    description: 'Current disruptions and elevator outages in the Wiener Linien network, optionally for one line.',
    inputSchema: {
      type: 'object',
      properties: {
        line: { type: 'string', description: 'Only this line, e.g. "U4".' },
        elevators: { type: 'boolean', description: 'Also include elevator outages. Default false.' },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
      },
    },
  },
  {
    name: 'geosphere_current',
    description: 'Latest measured weather (10-minute values: temperature, humidity, rain, wind, pressure, sunshine) from the GeoSphere Austria station nearest to a point in Austria, or from one station by id.',
    inputSchema: {
      type: 'object',
      properties: {
        lat: { type: 'number', description: 'Latitude (WGS84), e.g. 48.2082.' },
        lon: { type: 'number', description: 'Longitude (WGS84), e.g. 16.3738.' },
        station_id: { type: 'string', description: 'GeoSphere station id, e.g. "11035" (Wien Hohe Warte). Takes precedence over lat/lon.' },
      },
    },
  },
  {
    name: 'geosphere_forecast',
    description: 'Hourly weather forecast for a point in Austria from the GeoSphere Austria numerical model (1 km grid, up to 60 hours ahead).',
    inputSchema: {
      type: 'object',
      properties: {
        lat: { type: 'number', description: 'Latitude (WGS84).' },
        lon: { type: 'number', description: 'Longitude (WGS84).' },
        hours: { type: 'integer', minimum: 1, maximum: 60, default: 24 },
      },
      required: ['lat', 'lon'],
    },
  },
  {
    name: 'ris_search',
    description: 'Search Austrian law in the RIS (Rechtsinformationssystem des Bundes): consolidated federal law, state law, or court decisions. Returns titles, references and document URLs. Texts are German.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'One or two search words in German, e.g. "Befristung". All words must occur in the same paragraph or decision, so fewer words find more. Supports the RIS syntax (und, oder, nicht, * as wildcard).' },
        area: {
          type: 'string',
          enum: ['bundesrecht', 'landesrecht', 'justiz', 'vfgh', 'vwgh'],
          default: 'bundesrecht',
          description: 'bundesrecht/landesrecht: consolidated law in force today. justiz: ordinary courts incl. OGH. vfgh: Constitutional Court. vwgh: Supreme Administrative Court.',
        },
        title: { type: 'string', description: 'bundesrecht/landesrecht only: restrict to a law by title or abbreviation, e.g. "ABGB", "Mietrechtsgesetz".' },
        page: { type: 'integer', minimum: 1, default: 1 },
        limit: { type: 'integer', enum: [10, 20, 50], default: 10 },
      },
      required: ['query'],
    },
  },
  {
    name: 'ris_document',
    description: 'Read the text of one RIS document found with ris_search (a paragraph of a law or a court decision). Returns plain text, in pieces for long documents.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'A document URL from ris_search; must start with https://ogd.ris.bka.gv.at/Dokumente/.' },
        offset: { type: 'integer', minimum: 0, default: 0, description: 'Character position to continue from.' },
        max_chars: { type: 'integer', minimum: 500, maximum: 30000, default: 8000 },
      },
      required: ['url'],
    },
  },
  {
    name: 'electricity_prices',
    description: 'Day-ahead wholesale electricity prices for Austria (EPEX spot, bidding zone AT) per hour for today, tomorrow or a past date, with the cheapest consecutive hours for charging or heating. In ct/kWh without grid fees, taxes and supplier margin. Tomorrow is published in the early afternoon.',
    inputSchema: {
      type: 'object',
      properties: {
        day: { type: 'string', description: '"today", "tomorrow" or a date such as "2026-12-01".', default: 'today' },
        window_hours: { type: 'integer', minimum: 1, maximum: 12, default: 3, description: 'Length of the cheapest consecutive period to find.' },
      },
    },
  },
  {
    name: 'fuel_prices',
    description: 'Current fuel prices at the filling stations nearest to a point in Austria, cheapest first (E-Control). E-Control publishes prices only for the cheapest few stations nearby; the others come without a price.',
    inputSchema: {
      type: 'object',
      properties: {
        lat: { type: 'number', description: 'Latitude (WGS84), e.g. 47.0707.' },
        lon: { type: 'number', description: 'Longitude (WGS84), e.g. 15.4395.' },
        fuel: { type: 'string', enum: ['diesel', 'super95', 'cng'], default: 'diesel' },
        include_closed: { type: 'boolean', default: false, description: 'Also list stations that are closed right now.' },
      },
      required: ['lat', 'lon'],
    },
  },
  {
    name: 'company_lookup',
    description: 'Look up an Austrian company by name or company register number (Firmenbuchnummer): legal form, address, register number, LEI, status. Covers only companies with an LEI (about 50,000, mostly those active on financial markets), so no hit does not mean that the company does not exist. No owners, managers or accounts.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Company name or part of it, e.g. "voestalpine".' },
        register_number: { type: 'string', description: 'Firmenbuchnummer, e.g. "FN 66209t". Takes precedence over name.' },
        limit: { type: 'integer', minimum: 1, maximum: 20, default: 5 },
      },
    },
  },
];

// Which tools ask which catalogued service, so that a search hit can point to them.
export const LIVE_FOR = {
  'wiener-linien-echtzeit': ['wiener_linien_departures', 'wiener_linien_disruptions', 'wiener_linien_stops'],
  'geosphere-data-hub': ['geosphere_current', 'geosphere_forecast'],
  'ris-ogd': ['ris_search', 'ris_document'],
  'energy-charts': ['electricity_prices'],
  'e-control-spritpreisrechner': ['fuel_prices'],
  'gleif-lei': ['company_lookup'],
};

export const isLiveTool = (name) => LIVE_TOOLS.some((t) => t.name === name);

// --- fetching -----------------------------------------------------------------------------------------------------

const cache = new Map();
export const clearLiveCache = () => cache.clear();

async function load(url, { ttl, as = 'json', fetchImpl, what, timeout = TIMEOUT_MS }) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  let res;
  try {
    // Workers know no redirect: 'error'. With 'manual' a redirect arrives as a 3xx answer and fails the check below.
    res = await fetchImpl(url, { headers: { accept: as === 'json' ? 'application/json' : '*/*' }, signal: AbortSignal.timeout(timeout), redirect: 'manual' });
  } catch (err) {
    console.warn(`${what}: ${err}`);
    throw new Error(`${what} did not answer (${err.name === 'TimeoutError' ? 'timeout' : 'network error'}). Try again later.`);
  }
  if (!res.ok) {
    // Pass on a short JSON error message (GeoSphere explains bad parameters that way), never an HTML error page.
    const raw = (await res.text().catch(() => '')).trim();
    const detail = raw.startsWith('{') ? raw.replace(/\s+/g, ' ').slice(0, 200) : '';
    throw Object.assign(new Error(`${what} answered HTTP ${res.status}${detail ? `: ${detail}` : ''}`), { status: res.status });
  }
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new Error(`${what} answered with more data than this server passes on.`);
  let value = text;
  if (as === 'json') {
    try { value = JSON.parse(text); } catch { throw new Error(`${what} did not answer with JSON.`); }
  }
  return keep(url, value);
}

function keep(key, value) {
  if (cache.size >= 300) cache.delete(cache.keys().next().value);
  cache.set(key, { at: Date.now(), value });
  return value;
}

const clampInt = (v, min, max, dflt) => Math.min(Math.max(Math.trunc(Number(v)) || dflt, min), max);
// The date in Vienna, as YYYY-MM-DD.
const viennaDay = (at = new Date()) => at.toLocaleDateString('sv-SE', { timeZone: 'Europe/Vienna' });
const list = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss');

function coords(args) {
  const lat = Number(args?.lat);
  const lon = Number(args?.lon);
  if (args?.lat == null || args?.lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error('lat and lon are required as numbers.');
  if (lat < 46.2 || lat > 49.1 || lon < 9.4 || lon > 17.3) throw new Error('The point lies outside Austria (lat 46.2 to 49.1, lon 9.4 to 17.3).');
  return { lat, lon };
}

// --- Wiener Linien ------------------------------------------------------------------------------------------------

export function parseCsv(text) {
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  const cells = (l) => l.split(';').map((c) => c.trim().replace(/^"(.*)"$/, '$1'));
  const head = cells(lines[0] ?? '').map((h) => h.toLowerCase());
  return lines.slice(1).map((l) => Object.fromEntries(cells(l).map((c, i) => [head[i], c])));
}

async function stations(ctx) {
  const csv = await load(`${WL}/doku/ogd/wienerlinien-ogd-haltestellen.csv`, { ...ctx, ttl: 24 * 60 * MINUTE, as: 'text', what: 'Wiener Linien station list' });
  return parseCsv(csv)
    .filter((r) => r.diva && r.platformtext)
    .map((r) => ({ diva: r.diva, name: r.platformtext, municipality: r.municipality || undefined, lat: Number(r.latitude) || undefined, lon: Number(r.longitude) || undefined }));
}

export function matchStations(all, query, limit = 10) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) throw new Error('query must not be empty');
  const q = words.join(' ');
  return all
    .map((s) => {
      const name = fold(s.name);
      if (!words.every((w) => name.includes(w))) return null;
      return { s, rank: name === q ? 0 : name.startsWith(q) ? 1 : 2, len: name.length };
    })
    .filter(Boolean)
    .sort((a, b) => a.rank - b.rank || a.len - b.len || a.s.name.localeCompare(b.s.name))
    .slice(0, limit)
    .map(({ s }) => s);
}

const wlCheck = (body) => {
  const code = body?.message?.messageCode;
  if (code !== undefined && code !== 1) throw new Error(`Wiener Linien: ${body.message.value ?? `error ${code}`}`);
  return body?.data ?? {};
};

export function shapeDepartures(data, { line, perLine = 3 } = {}) {
  const want = line ? fold(line) : null;
  const out = [];
  for (const m of list(data.monitors)) {
    const stop = m.locationStop?.properties?.title;
    for (const l of list(m.lines)) {
      if (want && fold(l.name) !== want) continue;
      const deps = list(l.departures?.departure).slice(0, perLine).map((d) => {
        const t = d.departureTime ?? {};
        return { in_min: t.countdown, planned: t.timePlanned, real: t.timeReal };
      });
      out.push({
        stop, line: l.name, towards: String(l.towards ?? '').trim(), type: l.type,
        barrier_free: l.barrierFree, realtime: l.realtimeSupported, traffic_jam: l.trafficjam || undefined, departures: deps,
      });
    }
  }
  return out.sort((a, b) => String(a.line).localeCompare(String(b.line), 'de', { numeric: true }) || a.towards.localeCompare(b.towards));
}

export function shapeDisruptions(data, limit = 20) {
  const cats = new Map(list(data.trafficInfoCategories).map((c) => [c.id, c.name]));
  return list(data.trafficInfos).slice(0, limit).map((t) => ({
    category: cats.get(t.refTrafficInfoCategoryId) ?? t.name,
    title: t.title,
    description: String(t.description ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600),
    lines: list(t.relatedLines),
    from: t.time?.start,
    until: t.time?.end,
    resumes: t.time?.resume,
  }));
}

async function wlStops(args, ctx) {
  const found = matchStations(await stations(ctx), args?.query, clampInt(args?.limit, 1, 30, 10));
  return { stations: found, ...CREDIT.wl };
}

async function wlDepartures(args, ctx) {
  let station;
  if (args?.diva != null && String(args.diva).trim()) {
    const diva = String(args.diva).trim();
    if (!/^\d{4,10}$/.test(diva)) throw new Error('diva must be a number from wiener_linien_stops.');
    station = { diva };
  } else if (args?.station) {
    [station] = matchStations(await stations(ctx), args.station, 1);
    if (!station) throw new Error(`No Wiener Linien station matches "${args.station}". Try wiener_linien_stops with a shorter name.`);
  } else {
    throw new Error('Give station (a name) or diva (a number).');
  }
  const url = `${WL}/monitor?diva=${station.diva}&activateTrafficInfo=stoerungkurz&activateTrafficInfo=stoerunglang`;
  const body = await load(url, { ...ctx, ttl: 20 * 1000, what: 'Wiener Linien' });
  const data = wlCheck(body);
  const lines = shapeDepartures(data, { line: args?.line, perLine: clampInt(args?.departures_per_line, 1, 10, 3) });
  return {
    station: station.name ?? list(data.monitors)[0]?.locationStop?.properties?.title, diva: station.diva,
    server_time: body.message?.serverTime, lines,
    disruptions: shapeDisruptions(data, 10),
    note: lines.length ? undefined : 'No departures right now for this station' + (args?.line ? ` and line ${args.line}.` : '.'),
    ...CREDIT.wl,
  };
}

async function wlDisruptions(args, ctx) {
  const params = new URLSearchParams();
  for (const n of ['stoerunglang', 'stoerungkurz', ...(args?.elevators ? ['aufzugsinfo'] : [])]) params.append('name', n);
  if (args?.line) {
    const line = String(args.line).trim();
    if (!/^[\p{L}\p{N}]{1,6}$/u.test(line)) throw new Error('line must be a line name such as "U4" or "13A".');
    params.append('relatedLine', line.toUpperCase());
  }
  const body = await load(`${WL}/trafficInfoList?${params}`, { ...ctx, ttl: MINUTE, what: 'Wiener Linien' });
  const items = shapeDisruptions(wlCheck(body), clampInt(args?.limit, 1, 50, 20));
  return { server_time: body?.message?.serverTime, count: items.length, disruptions: items, ...CREDIT.wl };
}

// --- GeoSphere Austria --------------------------------------------------------------------------------------------

const CURRENT = 'station/current/tawes-v1-10min';
const CURRENT_PARAMS = ['TL', 'RF', 'RR', 'FF', 'FFX', 'DD', 'P', 'SO', 'SCHNEE'];
const FORECAST_MODEL = 'nwp-v2-1h-1km';
const FORECAST = `timeseries/forecast/${FORECAST_MODEL}`;
const FORECAST_PARAMS = ['2t', 'tp', 'sf', '10u', '10v', '10fg', '2r', 'tcc'];

export function distanceKm(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

export function nearestStation(all, lat, lon) {
  let best = null;
  for (const s of all) {
    if (s.is_active === false || !Number.isFinite(Number(s.lat)) || !Number.isFinite(Number(s.lon))) continue;
    const km = distanceKm(lat, lon, Number(s.lat), Number(s.lon));
    if (!best || km < best.km) best = { s, km };
  }
  return best;
}

const round = (v, digits = 1) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10 ** digits) / 10 ** digits : null);

async function geoCurrent(args, ctx) {
  const meta = await load(`${GEO}/${CURRENT}/metadata`, { ...ctx, ttl: 6 * 60 * MINUTE, what: 'GeoSphere Austria' });
  const all = list(meta.stations);
  let station;
  let km;
  if (args?.station_id != null && String(args.station_id).trim()) {
    station = all.find((s) => String(s.id) === String(args.station_id).trim());
    if (!station) throw new Error(`Unknown GeoSphere station id "${args.station_id}". Call geosphere_current with lat and lon instead.`);
  } else {
    const { lat, lon } = coords(args);
    const best = nearestStation(all, lat, lon);
    if (!best) throw new Error('GeoSphere Austria lists no active station.');
    ({ s: station, km } = best);
  }
  const known = new Set(list(meta.parameters).map((p) => p.name));
  const params = CURRENT_PARAMS.filter((p) => !known.size || known.has(p));
  const body = await load(`${GEO}/${CURRENT}?parameters=${params.join(',')}&station_ids=${encodeURIComponent(station.id)}`, { ...ctx, ttl: 5 * MINUTE, what: 'GeoSphere Austria' });
  const feature = list(body.features)[0];
  const times = list(body.timestamps);
  const values = {};
  for (const [key, p] of Object.entries(feature?.properties?.parameters ?? {})) {
    const data = list(p.data);
    values[key] = { name: p.name, value: data[data.length - 1] ?? null, unit: p.unit };
  }
  return {
    station: { id: String(station.id), name: station.name, state: station.state, altitude_m: station.altitude, lat: station.lat, lon: station.lon, distance_km: km === undefined ? undefined : round(km) },
    time: times[times.length - 1],
    values,
    ...CREDIT.geo,
  };
}

export function shapeForecast(body, hours, now = Date.now()) {
  const times = list(body.timestamps);
  const p = list(body.features)[0]?.properties?.parameters ?? {};
  const col = (k) => list(p[k]?.data);
  const [t, tp, sf, u, v, gust, rh, cc] = FORECAST_PARAMS.map(col);
  const rows = [];
  for (let i = 0; i < times.length && rows.length < hours; i += 1) {
    if (Date.parse(times[i]) < now - 30 * MINUTE) continue;
    const wind = typeof u[i] === 'number' && typeof v[i] === 'number' ? round(Math.hypot(u[i], v[i]) * 3.6, 0) : null;
    rows.push({
      time: times[i], temp_c: round(t[i]), precip_mm: round(tp[i]), snow_mm: round(sf[i]), wind_kmh: wind,
      gust_kmh: typeof gust[i] === 'number' ? round(gust[i] * 3.6, 0) : null, humidity_pct: round(rh[i], 0), cloud_pct: round(cc[i], 0),
    });
  }
  return rows;
}

async function geoForecast(args, ctx) {
  const { lat, lon } = coords(args);
  const hours = clampInt(args?.hours, 1, 60, 24);
  // Rounded to about 100 m so that nearby questions share one cached answer.
  const point = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  const body = await load(`${GEO}/${FORECAST}?parameters=${FORECAST_PARAMS.join(',')}&lat_lon=${point}`, { ...ctx, ttl: 30 * MINUTE, what: 'GeoSphere Austria' });
  const rows = shapeForecast(body, hours);
  if (!rows.length) throw new Error('GeoSphere Austria returned no forecast for this point.');
  return {
    point: { lat: Number(lat.toFixed(3)), lon: Number(lon.toFixed(3)) },
    model: FORECAST_MODEL, model_run: body.reference_time,
    units: { time: 'UTC', precip_mm: 'rain and melted snow in the hour before', snow_mm: 'snowfall as water in the hour before' },
    hours: rows,
    ...CREDIT.geo,
  };
}

// --- RIS ----------------------------------------------------------------------------------------------------------

const AREAS = {
  bundesrecht: { path: 'Bundesrecht', app: 'BrKons', law: true },
  landesrecht: { path: 'Landesrecht', app: 'LrKons', law: true },
  justiz: { path: 'Judikatur', app: 'Justiz' },
  vfgh: { path: 'Judikatur', app: 'Vfgh' },
  vwgh: { path: 'Judikatur', app: 'Vwgh' },
};
const PAGE_SIZE = { 10: 'Ten', 20: 'Twenty', 50: 'Fifty' };

const text = (v) => (v == null ? undefined : typeof v === 'object' ? (v['#text'] ?? list(v.item).join(', ')) || undefined : String(v));

const plain = (v) => text(v)?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() || undefined;
const cut = (v, n) => (v && v.length > n ? `${v.slice(0, n)}…` : v);

// Decision texts are listed with a viewer address; the plain document lives under /Dokumente/<application>/<number>/.
function decisionTexts(court) {
  return list(court.Entscheidungstexte?.item)
    .map((t) => {
      let at;
      try { at = new URL(t.DokumentUrl); } catch { return null; }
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
  const body = law ? law.BrKons ?? law.LrKons ?? {} : {};
  const court = jud ? jud.Justiz ?? jud.Vfgh ?? jud.Vwgh ?? {} : {};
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
  const params = new URLSearchParams({ Applikation: area.app, Suchworte: query, DokumenteProSeite: PAGE_SIZE[limit], Seitennummer: String(page) });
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
    area: args?.area ?? 'bundesrecht', query, page,
    total,
    hint: total ? undefined : `Nothing found. All words must occur in the same document: try a single word, a wildcard ("Befrist*") or "oder"${area.law ? ', and name the law in title (e.g. "Mietrechtsgesetz")' : ''}.`,
    hits: list(docs.OgdDocumentReference).slice(0, limit).map(shapeRisHit),
    ...CREDIT.ris,
  };
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', sect: '§', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', ndash: '–', mdash: '—', bdquo: '„', ldquo: '“', rdquo: '”', euro: '€' };

export function htmlToText(html) {
  return String(html)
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
    .trim();
}

async function risDocument(args, ctx) {
  let url;
  try { url = new URL(String(args?.url ?? '')); } catch { throw new Error('url is not a valid address.'); }
  if (!url.href.startsWith(RIS_DOCS) || url.username || url.port) throw new Error(`url must start with ${RIS_DOCS} (take it from ris_search).`);
  const html = await load(url.href, { ...ctx, ttl: 60 * MINUTE, as: 'text', what: 'RIS' });
  const full = htmlToText(html);
  const offset = clampInt(args?.offset, 0, full.length, 0);
  const max = clampInt(args?.max_chars, 500, 30000, 8000);
  const end = Math.min(offset + max, full.length);
  return {
    url: url.href, total_chars: full.length, offset,
    next_offset: end < full.length ? end : undefined,
    text: full.slice(offset, end),
    ...CREDIT.ris,
  };
}

// --- electricity, fuel, companies ----------------------------------------------------------------------------------

const viennaTime = (seconds) => new Date(seconds * 1000).toLocaleTimeString('de-AT', { timeZone: 'Europe/Vienna', hour: '2-digit', minute: '2-digit' });
const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;

// Prices come per quarter of an hour in EUR/MWh; a tenth of that is ct/kWh.
export function shapePrices(body, windowHours) {
  const points = list(body.unix_seconds).map((t, i) => ({ t, ct: body.price?.[i] })).filter((p) => typeof p.ct === 'number').map((p) => ({ t: p.t, ct: p.ct / 10 }));
  const byHour = new Map();
  for (const p of points) {
    const hour = Math.floor(p.t / 3600) * 3600;
    (byHour.get(hour) ?? byHour.set(hour, []).get(hour)).push(p.ct);
  }
  const hours = [...byHour].sort((a, b) => a[0] - b[0]).map(([t, cts]) => ({ t, ct: mean(cts) }));
  if (!hours.length) return null;
  let best;
  for (let i = 0; i + windowHours <= hours.length; i++) {
    const part = hours.slice(i, i + windowHours);
    if (part.at(-1).t - part[0].t !== (windowHours - 1) * 3600) continue;
    const ct = mean(part.map((h) => h.ct));
    if (!best || ct < best.ct) best = { from: viennaTime(part[0].t), to: viennaTime(part.at(-1).t + 3600), ct };
  }
  const all = hours.map((h) => h.ct);
  return {
    average: round(mean(all), 2), lowest: round(Math.min(...all), 2), highest: round(Math.max(...all), 2),
    cheapest_window: best && { from: best.from, to: best.to, average: round(best.ct, 2) },
    hours: hours.map((h) => ({ from: viennaTime(h.t), price: round(h.ct, 2) })),
  };
}

// aWATTar takes milliseconds and answers per hour. Ask for a little more than the day, then keep what lies in it in Vienna.
async function backupPrices(date, ctx) {
  const from = Date.parse(`${date}T00:00:00Z`);
  const body = await load(`${PRICES_BACKUP}?start=${from - 2 * 60 * MINUTE}&end=${from + 24 * 60 * MINUTE}`, { ...ctx, ttl: MINUTE, what: 'aWATTar' });
  const hours = list(body.data).filter((h) => viennaDay(new Date(h.start_timestamp)) === date);
  return { unix_seconds: hours.map((h) => h.start_timestamp / 1000), price: hours.map((h) => h.marketprice) };
}

// Energy-Charts allows few requests: on 23 December 2026 the third in a row got HTTP 429 with 29 seconds to wait. Published prices never change, so a complete day
// is fetched once and kept: in memory, and in Cloudflare's cache for the other instances of this worker.
const DAY_SECONDS = 24 * 60 * 60;
async function dayPrices(date, ctx) {
  const key = `https://agenthub.at/cache/electricity/${date}`;
  const hit = cache.get(key);
  if (hit) return hit.value;
  const shared = globalThis.caches?.default;
  const stored = await shared?.match(key).then((r) => r?.json()).catch(() => undefined);
  if (stored) return keep(key, stored);
  let found;
  try {
    found = { body: await load(`${PRICES}?bzn=AT&start=${date}&end=${date}`, { ...ctx, ttl: MINUTE, timeout: 4000, what: 'Energy-Charts' }), credit: CREDIT.prices };
  } catch (err) {
    if (err.status === 404) return null;
    const body = await backupPrices(date, ctx).catch(() => null);
    // Without an answer from either service nobody can say that there are no prices.
    if (!body || (!body.price.length && date <= viennaDay(ctx.today))) throw err;
    found = { body, credit: CREDIT.pricesBackup };
  }
  // The day on which summer time begins has 23 hours.
  const hours = new Set(list(found.body.unix_seconds).filter((_, i) => typeof found.body.price?.[i] === 'number').map((t) => Math.floor(t / 3600)));
  if (hours.size >= 23) {
    keep(key, found);
    await shared?.put(key, Response.json(found, { headers: { 'cache-control': `public, max-age=${DAY_SECONDS}` } })).catch(() => {});
  }
  return found;
}

async function electricityPrices(args, ctx) {
  const today = viennaDay(ctx.today);
  const next = new Date(`${today}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const tomorrow = next.toISOString().slice(0, 10);
  const asked = String(args?.day ?? 'today').trim().toLowerCase();
  const date = asked === 'today' ? today : asked === 'tomorrow' ? tomorrow : asked;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw new Error('day must be "today", "tomorrow" or a date such as "2026-12-01".');
  const missing = date >= tomorrow ? `Prices for ${date} are not published yet. Those for the next day appear in the early afternoon (Vienna time).` : `No prices found for ${date}.`;
  if (date > tomorrow) throw new Error(missing);
  const found = await dayPrices(date, ctx);
  const shaped = found && shapePrices(found.body, clampInt(args?.window_hours, 1, 12, 3));
  if (!shaped) throw new Error(missing);
  return { date, unit: 'ct/kWh', note: 'Wholesale price without grid fees, taxes and supplier margin. Times are Vienna time.', ...shaped, ...found.credit };
}

const FUELS = { diesel: 'DIE', super95: 'SUP', cng: 'GAS' };

async function fuelPrices(args, ctx) {
  const { lat, lon } = coords(args);
  const fuel = args?.fuel ?? 'diesel';
  if (!Object.hasOwn(FUELS, fuel)) throw new Error(`fuel must be one of ${Object.keys(FUELS).join(', ')}.`);
  // Three decimals are about 100 m: close enough, and neighbours share a cached answer.
  const params = new URLSearchParams({ latitude: lat.toFixed(3), longitude: lon.toFixed(3), fuelType: FUELS[fuel], includeClosed: String(args?.include_closed === true) });
  const found = list(await load(`${FUEL}?${params}`, { ...ctx, ttl: 10 * MINUTE, what: 'E-Control' }));
  const stations = found.map((s) => ({
    name: s.name, price: s.prices?.find((p) => p.fuelType === FUELS[fuel])?.amount,
    address: [s.location?.address, [s.location?.postalCode, s.location?.city].filter(Boolean).join(' ')].filter(Boolean).join(', '),
    distance_km: round(s.distance), open: s.open, lat: s.location?.latitude, lon: s.location?.longitude,
  })).sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity) || (a.distance_km ?? 0) - (b.distance_km ?? 0));
  return {
    fuel, unit: fuel === 'cng' ? 'EUR/kg' : 'EUR/l', stations,
    note: stations.length ? 'E-Control gives prices only for the cheapest stations nearby. A station without price is not among them.' : 'No station found here. Try include_closed or another point.',
    ...CREDIT.fuel,
  };
}

// Codes of the ISO 20275 list for legal forms in Austria.
const LEGAL_FORMS = {
  AXSB: 'Gesellschaft mit beschränkter Haftung', EQOV: 'Aktiengesellschaft', ONF1: 'Kommanditgesellschaft', JTAV: 'Offene Gesellschaft', BCSV: 'Flexible Kapitalgesellschaft',
  ECWU: 'Einzelunternehmer', G3R6: 'Einzelkaufmann', '5WWO': 'Privatstiftung', DX6Z: 'Verein', JJYT: 'Körperschaft öffentlichen Rechts',
  NIJH: 'Erwerbs- und Wirtschaftsgenossenschaft', O65B: 'Europäische Gesellschaft (SE)', UI81: 'Gesellschaft des bürgerlichen Rechts',
};

// "FN 066209 t" becomes both spellings found in the data: 66209t and 066209t.
export function registerNumbers(input) {
  const m = /^(?:fn)?0*(\d{1,6})([a-z])$/.exec(String(input).toLowerCase().replace(/[\s.-]/g, ''));
  return m ? [...new Set([m[1] + m[2], m[1].padStart(6, '0') + m[2]])] : null;
}

async function companyLookup(args, ctx) {
  const number = String(args?.register_number ?? '').trim();
  const name = String(args?.name ?? '').trim().slice(0, 100);
  const limit = clampInt(args?.limit, 1, 20, 5);
  const ask = (filter, value) => load(`${LEI}?${new URLSearchParams({ 'filter[entity.legalAddress.country]': 'AT', [filter]: value, 'page[size]': String(limit) })}`, { ...ctx, ttl: 60 * MINUTE, what: 'GLEIF' });
  let body;
  if (number) {
    const spellings = registerNumbers(number);
    if (!spellings) throw new Error('register_number must be up to six digits and a letter, e.g. "FN 66209t".');
    body = await ask('filter[entity.registeredAs]', spellings.join(','));
  } else {
    if (name.length < 2) throw new Error('name or register_number is required.');
    body = await ask('filter[entity.legalName]', name);
    // The full text also covers former and trading names.
    if (!list(body.data).length) body = await ask('filter[fulltext]', name);
  }
  const companies = list(body.data).map(({ attributes: { lei, entity, registration } }) => {
    const { addressLines, postalCode, city } = entity.legalAddress ?? {};
    const form = entity.legalForm ?? {};
    return {
      name: entity.legalName?.name, legal_form: LEGAL_FORMS[form.id] ?? form.other ?? undefined, register_number: entity.registeredAs ?? undefined, lei,
      status: entity.status, address: [...list(addressLines), [postalCode, city].filter(Boolean).join(' ')].filter(Boolean).join(', '),
      founded: entity.creationDate ? viennaDay(new Date(entity.creationDate)) : undefined, checked: registration?.lastUpdateDate?.slice(0, 10),
    };
  });
  return {
    total: body.meta?.pagination?.total ?? companies.length, companies,
    hint: companies.length ? undefined : 'No company with an LEI matches. Many Austrian companies have none; the full register is the Firmenbuch (catalog entry firmenbuch-hvd, needs a key).',
    ...CREDIT.lei,
  };
}

// --- dispatch -----------------------------------------------------------------------------------------------------

const HANDLERS = {
  wiener_linien_stops: wlStops,
  wiener_linien_departures: wlDepartures,
  wiener_linien_disruptions: wlDisruptions,
  geosphere_current: geoCurrent,
  geosphere_forecast: geoForecast,
  ris_search: risSearch,
  ris_document: risDocument,
  electricity_prices: electricityPrices,
  fuel_prices: fuelPrices,
  company_lookup: companyLookup,
};

export function callLive(name, args, { fetchImpl = fetch, today } = {}) {
  return HANDLERS[name](args ?? {}, { fetchImpl, today });
}
