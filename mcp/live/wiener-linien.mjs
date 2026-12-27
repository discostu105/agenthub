// Wiener Linien: stations, departures and disruptions in Vienna.
import { fold } from '../../site/search.js';
import { MINUTE, clampInt, list, load } from './shared.mjs';

const CREDIT = { source: 'Wiener Linien, Open Data', license: 'CC BY 4.0' };
const WL = 'https://www.wienerlinien.at/ogd_realtime';

export function parseCsv(text) {
  const lines = String(text)
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((l) => l.trim());
  const cells = (l) => l.split(';').map((c) => c.trim().replace(/^"(.*)"$/, '$1'));
  const head = cells(lines[0] ?? '').map((h) => h.toLowerCase());
  return lines.slice(1).map((l) => Object.fromEntries(cells(l).map((c, i) => [head[i], c])));
}

async function stations(ctx) {
  const csv = await load(`${WL}/doku/ogd/wienerlinien-ogd-haltestellen.csv`, {
    ...ctx,
    ttl: 24 * 60 * MINUTE,
    as: 'text',
    what: 'Wiener Linien station list',
  });
  return parseCsv(csv)
    .filter((r) => r.diva && r.platformtext)
    .map((r) => ({
      diva: r.diva,
      name: r.platformtext,
      municipality: r.municipality || undefined,
      lat: Number(r.latitude) || undefined,
      lon: Number(r.longitude) || undefined,
    }));
}

export function matchStations(all, query, limit = 10) {
  const words = fold(query ?? '')
    .split(/\s+/)
    .filter(Boolean);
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

/** @param {any} data @param {{ line?: string, perLine?: number }} [options] */
export function shapeDepartures(data, { line, perLine = 3 } = {}) {
  const want = line ? fold(line) : null;
  const out = [];
  for (const m of list(data.monitors)) {
    const stop = m.locationStop?.properties?.title;
    for (const l of list(m.lines)) {
      if (want && fold(l.name) !== want) continue;
      const deps = list(l.departures?.departure)
        .slice(0, perLine)
        .map((d) => {
          const t = d.departureTime ?? {};
          return { in_min: t.countdown, planned: t.timePlanned, real: t.timeReal };
        });
      out.push({
        stop,
        line: l.name,
        towards: String(l.towards ?? '').trim(),
        type: l.type,
        barrier_free: l.barrierFree,
        realtime: l.realtimeSupported,
        traffic_jam: l.trafficjam || undefined,
        departures: deps,
      });
    }
  }
  return out.sort((a, b) => String(a.line).localeCompare(String(b.line), 'de', { numeric: true }) || a.towards.localeCompare(b.towards));
}

export function shapeDisruptions(data, limit = 20) {
  const cats = new Map(list(data.trafficInfoCategories).map((c) => [c.id, c.name]));
  return list(data.trafficInfos)
    .slice(0, limit)
    .map((t) => ({
      category: cats.get(t.refTrafficInfoCategoryId) ?? t.name,
      title: t.title,
      description: String(t.description ?? '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 600),
      lines: list(t.relatedLines),
      from: t.time?.start,
      until: t.time?.end,
      resumes: t.time?.resume,
    }));
}

async function wlStops(args, ctx) {
  const found = matchStations(await stations(ctx), args?.query, clampInt(args?.limit, 1, 30, 10));
  return { stations: found, ...CREDIT };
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
    station: station.name ?? list(data.monitors)[0]?.locationStop?.properties?.title,
    diva: station.diva,
    server_time: body.message?.serverTime,
    lines,
    disruptions: shapeDisruptions(data, 10),
    note: lines.length ? undefined : 'No departures right now for this station' + (args?.line ? ` and line ${args.line}.` : '.'),
    ...CREDIT,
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
  return { server_time: body?.message?.serverTime, count: items.length, disruptions: items, ...CREDIT };
}

export default {
  entry: 'wiener-linien-echtzeit',
  tools: [
    {
      name: 'wiener_linien_stops',
      description:
        'Find Vienna public transport stations (Wiener Linien) by name. Returns the station number (diva) needed for wiener_linien_departures.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Part of the station name, e.g. "karlsplatz", "schottentor".' },
          limit: { type: 'integer', minimum: 1, maximum: 30, default: 10 },
        },
        required: ['query'],
      },
      run: wlStops,
    },
    {
      name: 'wiener_linien_departures',
      description:
        'Real-time departures of Wiener Linien (U-Bahn, tram, bus) at one station in Vienna, by station name or diva number. Live data, a few seconds old.',
      inputSchema: {
        type: 'object',
        properties: {
          station: { type: 'string', description: 'Station name, e.g. "Karlsplatz". The best match is used.' },
          diva: { type: 'string', description: 'Station number from wiener_linien_stops. Takes precedence over station.' },
          line: { type: 'string', description: 'Only this line, e.g. "U4", "13A", "D".' },
          departures_per_line: { type: 'integer', minimum: 1, maximum: 10, default: 3 },
        },
      },
      run: wlDepartures,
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
      run: wlDisruptions,
    },
  ],
};
