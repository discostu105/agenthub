// Fuel prices from E-Control.
import { isHoliday } from '../feiertage.mjs';
import { MINUTE, coords, list, load, round } from './shared.mjs';

const CREDIT = { source: 'E-Control, Spritpreisrechner', license: 'not stated by E-Control' };
const FUEL = 'https://api.e-control.at/sprit/1.0/search/gas-stations/by-address';
const FUELS = { diesel: 'DIE', super95: 'SUP', cng: 'GAS' };

const WEEKDAYS = ['SO', 'MO', 'DI', 'MI', 'DO', 'FR', 'SA'];
const DAY_MINUTES = 24 * 60;

const minutes = (time) => {
  const [, h, m] = /^(\d{1,2}):(\d{2})/.exec(time ?? '') ?? [];
  return h === undefined ? NaN : Number(h) * 60 + Number(m);
};

// When an open station closes or a closed one opens, in Vienna wall-clock time. Empty when the hours do not tell.
export function nextChange(hours, open, now) {
  const [today, clock] = now.toLocaleString('sv-SE', { timeZone: 'Europe/Vienna' }).split(' ');
  const start = Date.parse(`${today}T00:00:00Z`);
  const dayAt = (i) => new Date(start + i * DAY_MINUTES * MINUTE).toISOString().slice(0, 10);
  const spans = [];
  // From yesterday, whose hours may run past midnight, to the same weekday next week.
  let known = 8;
  for (let i = -1; i < known; i++) {
    const day = dayAt(i);
    const code = isHoliday(day) ? 'FE' : WEEKDAYS[new Date(day).getUTCDay()];
    const rows = list(hours).filter((h) => h.day === code);
    // Some stations give no holiday hours. What comes after such a day is unknown, not closed.
    if (!rows.length && i >= 0) known = i;
    for (const row of rows) {
      const from = minutes(row.from);
      let to = minutes(row.to);
      // 00:00 to 00:00 is how E-Control writes a closed day.
      if (Number.isNaN(from) || Number.isNaN(to) || from === to) continue;
      if (to < from) to += DAY_MINUTES;
      if (to === DAY_MINUTES - 1) to = DAY_MINUTES;
      spans.push([i * DAY_MINUTES + from, i * DAY_MINUTES + to]);
    }
  }
  const at = minutes(clock);
  const say = (minute) => {
    const inDay = minute % DAY_MINUTES;
    const two = (n) => String(n).padStart(2, '0');
    return `${dayAt(Math.floor(minute / DAY_MINUTES))} ${two(Math.floor(inDay / 60))}:${two(inDay % 60)}`;
  };
  spans.sort((a, b) => a[0] - b[0]);
  let end;
  for (const [from, to] of spans) if (from <= (end ?? at) && to > (end ?? at)) end = to;
  // E-Control says whether a station is open. Where its hours say otherwise, a time would only mislead.
  if (open !== (end !== undefined)) return {};
  if (!open) {
    const next = spans.find(([from]) => from > at);
    return next ? { opens: say(next[0]) } : {};
  }
  if (end < known * DAY_MINUTES) return { closes: say(end) };
  return known === 8 ? { always_open: true } : {};
}

function positive(args, name, max) {
  if (args?.[name] == null) return undefined;
  const value = Number(args[name]);
  if (!(value > 0 && value <= max)) throw new Error(`${name} must be a number above 0 and up to ${max}.`);
  return value;
}

// What filling up costs, and what a lower price leaves after driving there and back.
function costOf(station, reference, amount, consumption) {
  const saved = (reference.price - station.price) * amount;
  const cost = { fill: round(station.price * amount, 2), saved_on_fill: round(saved, 2) };
  if (consumption === undefined || typeof station.distance_km !== 'number') return cost;
  const perKm = (consumption / 100) * station.price;
  const drive = 2 * station.distance_km * perKm;
  return {
    ...cost,
    drive_at_least: round(drive, 2),
    ...(station !== reference && { left_after_drive_at_most: round(saved - drive, 2) }),
    ...(saved > 0 && { pays_off_below_extra_km: round(saved / perKm) }),
  };
}

async function fuelPrices(args, ctx) {
  const { lat, lon } = coords(args);
  const fuel = args?.fuel ?? 'diesel';
  if (!Object.hasOwn(FUELS, fuel)) throw new Error(`fuel must be one of ${Object.keys(FUELS).join(', ')}.`);
  const amount = positive(args, 'fill_amount', 1000);
  const consumption = positive(args, 'consumption_per_100km', 100);
  if (consumption !== undefined && amount === undefined) throw new Error('consumption_per_100km needs fill_amount as well.');
  const now = ctx.today ? new Date(ctx.today) : new Date();
  // Three decimals are about 100 m: close enough, and neighbours share a cached answer.
  const params = new URLSearchParams({
    latitude: lat.toFixed(3),
    longitude: lon.toFixed(3),
    fuelType: FUELS[fuel],
    includeClosed: String(args?.include_closed === true),
  });
  const found = list(await load(`${FUEL}?${params}`, { ...ctx, ttl: 10 * MINUTE, what: 'E-Control' }));
  const stations = found
    .map((s) => ({
      name: s.name,
      price: s.prices?.find((p) => p.fuelType === FUELS[fuel])?.amount,
      address: [s.location?.address, [s.location?.postalCode, s.location?.city].filter(Boolean).join(' ')].filter(Boolean).join(', '),
      distance_km: round(s.distance),
      open: s.open,
      ...nextChange(s.openingHours, s.open, now),
      lat: s.location?.latitude,
      lon: s.location?.longitude,
    }))
    .sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity) || (a.distance_km ?? 0) - (b.distance_km ?? 0));
  const priced = stations.filter((s) => typeof s.price === 'number' && typeof s.distance_km === 'number');
  const usable = priced.some((s) => s.open) ? priced.filter((s) => s.open) : priced;
  const reference = amount === undefined ? undefined : usable.toSorted((a, b) => a.distance_km - b.distance_km)[0];
  return {
    fuel,
    unit: fuel === 'cng' ? 'EUR/kg' : 'EUR/l',
    stations: reference
      ? stations.map((s) => (typeof s.price === 'number' ? { ...s, cost: costOf(s, reference, amount, consumption) } : s))
      : stations,
    note: stations.length
      ? 'E-Control gives prices only for the cheapest stations nearby. A station without price is not among them.'
      : 'No station found here. Try include_closed or another point.',
    ...(stations.some((s) => s.opens || s.closes) && {
      hours_note:
        'opens and closes are Vienna local time, from the regular hours the station reported, public holidays included. Shorter hours on 24 and 31 December are not in the data.',
    }),
    ...(reference && {
      cost_note:
        `cost is in EUR for ${amount} ${fuel === 'cng' ? 'kg' : 'l'}, compared with ${[reference.name, reference.address].filter(Boolean).join(', ')}, the nearest ${reference.open ? 'open ' : ''}station with a price.` +
        (consumption === undefined
          ? ' Give consumption_per_100km to include the drive.'
          : ' distance_km is a straight line and roads are longer: the drive there and back costs at least drive_at_least, so left_after_drive_at_most is an upper limit. It counts the nearest station as on the way. pays_off_below_extra_km does not depend on the straight line: the lower price pays off if the detour adds fewer road kilometres than that in total.'),
    }),
    ...CREDIT,
  };
}

export default {
  entry: 'e-control-spritpreisrechner',
  tools: [
    {
      name: 'fuel_prices',
      description:
        'Current fuel prices at the filling stations nearest to a point in Austria, cheapest first (E-Control). E-Control publishes prices only for the cheapest few stations nearby; the others come without a price. Says when a station closes or next opens, holidays included. With fill_amount and consumption_per_100km it also works out whether a detour pays off.',
      inputSchema: {
        type: 'object',
        properties: {
          lat: { type: 'number', description: 'Latitude (WGS84), e.g. 47.0707.' },
          lon: { type: 'number', description: 'Longitude (WGS84), e.g. 15.4395.' },
          fuel: { type: 'string', enum: ['diesel', 'super95', 'cng'], default: 'diesel' },
          include_closed: { type: 'boolean', default: false, description: 'Also list stations that are closed right now.' },
          fill_amount: { type: 'number', description: 'How much to fill up, in litres (cng: kg), e.g. 45. Adds the cost per station.' },
          consumption_per_100km: {
            type: 'number',
            description: 'Consumption of the car in litres (cng: kg) per 100 km, e.g. 6.5. Needs fill_amount. Adds the cost of the drive.',
          },
        },
        required: ['lat', 'lon'],
      },
      run: fuelPrices,
    },
  ],
};
