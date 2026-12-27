// Fuel prices from E-Control.
import { MINUTE, coords, list, load, round } from './shared.mjs';

const CREDIT = { source: 'E-Control, Spritpreisrechner', license: 'not stated by E-Control' };
const FUEL = 'https://api.e-control.at/sprit/1.0/search/gas-stations/by-address';
const FUELS = { diesel: 'DIE', super95: 'SUP', cng: 'GAS' };

async function fuelPrices(args, ctx) {
  const { lat, lon } = coords(args);
  const fuel = args?.fuel ?? 'diesel';
  if (!Object.hasOwn(FUELS, fuel)) throw new Error(`fuel must be one of ${Object.keys(FUELS).join(', ')}.`);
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
      lat: s.location?.latitude,
      lon: s.location?.longitude,
    }))
    .sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity) || (a.distance_km ?? 0) - (b.distance_km ?? 0));
  return {
    fuel,
    unit: fuel === 'cng' ? 'EUR/kg' : 'EUR/l',
    stations,
    note: stations.length
      ? 'E-Control gives prices only for the cheapest stations nearby. A station without price is not among them.'
      : 'No station found here. Try include_closed or another point.',
    ...CREDIT,
  };
}

export default {
  entry: 'e-control-spritpreisrechner',
  tools: [
    {
      name: 'fuel_prices',
      description:
        'Current fuel prices at the filling stations nearest to a point in Austria, cheapest first (E-Control). E-Control publishes prices only for the cheapest few stations nearby; the others come without a price.',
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
      run: fuelPrices,
    },
  ],
};
