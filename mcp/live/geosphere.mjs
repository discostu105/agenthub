// GeoSphere Austria: measured weather and forecast.
import { MINUTE, clampInt, coords, distanceKm, list, load, round } from './shared.mjs';

const CREDIT = { source: 'GeoSphere Austria, Data Hub', license: 'CC BY 4.0' };
const GEO = 'https://dataset.api.hub.geosphere.at/v1';
const CURRENT = 'station/current/tawes-v1-10min';
const CURRENT_PARAMS = ['TL', 'RF', 'RR', 'FF', 'FFX', 'DD', 'P', 'SO', 'SCHNEE'];
const FORECAST_MODEL = 'nwp-v2-1h-1km';
const FORECAST = `timeseries/forecast/${FORECAST_MODEL}`;
const FORECAST_PARAMS = ['2t', 'tp', 'sf', '10u', '10v', '10fg', '2r', 'tcc'];

export function nearestStation(all, lat, lon) {
  let best = null;
  for (const s of all) {
    if (s.is_active === false || !Number.isFinite(Number(s.lat)) || !Number.isFinite(Number(s.lon))) continue;
    const km = distanceKm(lat, lon, Number(s.lat), Number(s.lon));
    if (!best || km < best.km) best = { s, km };
  }
  return best;
}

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
  const body = await load(`${GEO}/${CURRENT}?parameters=${params.join(',')}&station_ids=${encodeURIComponent(station.id)}`, {
    ...ctx,
    ttl: 5 * MINUTE,
    what: 'GeoSphere Austria',
  });
  const feature = list(body.features)[0];
  const times = list(body.timestamps);
  const values = {};
  for (const [key, p] of Object.entries(feature?.properties?.parameters ?? {})) {
    const data = list(p.data);
    values[key] = { name: p.name, value: data[data.length - 1] ?? null, unit: p.unit };
  }
  return {
    station: {
      id: String(station.id),
      name: station.name,
      state: station.state,
      altitude_m: station.altitude,
      lat: station.lat,
      lon: station.lon,
      distance_km: km === undefined ? undefined : round(km),
    },
    time: times[times.length - 1],
    values,
    ...CREDIT,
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
      time: times[i],
      temp_c: round(t[i]),
      precip_mm: round(tp[i]),
      snow_mm: round(sf[i]),
      wind_kmh: wind,
      gust_kmh: typeof gust[i] === 'number' ? round(gust[i] * 3.6, 0) : null,
      humidity_pct: round(rh[i], 0),
      cloud_pct: round(cc[i], 0),
    });
  }
  return rows;
}

async function geoForecast(args, ctx) {
  const { lat, lon } = coords(args);
  const hours = clampInt(args?.hours, 1, 60, 24);
  // Rounded to about 100 m so that nearby questions share one cached answer.
  const point = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  const body = await load(`${GEO}/${FORECAST}?parameters=${FORECAST_PARAMS.join(',')}&lat_lon=${point}`, {
    ...ctx,
    ttl: 30 * MINUTE,
    what: 'GeoSphere Austria',
  });
  const rows = shapeForecast(body, hours);
  if (!rows.length) throw new Error('GeoSphere Austria returned no forecast for this point.');
  return {
    point: { lat: Number(lat.toFixed(3)), lon: Number(lon.toFixed(3)) },
    model: FORECAST_MODEL,
    model_run: body.reference_time,
    units: { time: 'UTC', precip_mm: 'rain and melted snow in the hour before', snow_mm: 'snowfall as water in the hour before' },
    hours: rows,
    ...CREDIT,
  };
}

export default {
  entry: 'geosphere-data-hub',
  tools: [
    {
      name: 'geosphere_current',
      description:
        'Latest measured weather (10-minute values: temperature, humidity, rain, wind, pressure, sunshine) from the GeoSphere Austria station nearest to a point in Austria, or from one station by id.',
      inputSchema: {
        type: 'object',
        properties: {
          lat: { type: 'number', description: 'Latitude (WGS84), e.g. 48.2082.' },
          lon: { type: 'number', description: 'Longitude (WGS84), e.g. 16.3738.' },
          station_id: {
            type: 'string',
            description: 'GeoSphere station id, e.g. "11035" (Wien Hohe Warte). Takes precedence over lat/lon.',
          },
        },
      },
      run: geoCurrent,
    },
    {
      name: 'geosphere_forecast',
      description:
        'Hourly weather forecast for a point in Austria from the GeoSphere Austria numerical model (1 km grid, up to 60 hours ahead).',
      inputSchema: {
        type: 'object',
        properties: {
          lat: { type: 'number', description: 'Latitude (WGS84).' },
          lon: { type: 'number', description: 'Longitude (WGS84).' },
          hours: { type: 'integer', minimum: 1, maximum: 60, default: 24 },
        },
        required: ['lat', 'lon'],
      },
      run: geoForecast,
    },
  ],
};
