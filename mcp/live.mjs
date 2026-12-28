// Live tools: fixed, read-only calls to public APIs with Austrian data. Each service has its own file in live/, with its
// tool descriptions, its requests and its credit. A new service needs a file there and a line in SERVICES.
// The upstream hosts are hard-coded; no tool fetches a caller-supplied host. Answers are cached briefly and capped in size.
import companies from './live/companies.mjs';
import electricity from './live/electricity.mjs';
import fuel from './live/fuel.mjs';
import geosphere from './live/geosphere.mjs';
import ris from './live/ris.mjs';
import statatlas from './live/statatlas.mjs';
import statistik from './live/statistik.mjs';
import wienerLinien from './live/wiener-linien.mjs';

// The order is the one agents see in the list of tools.
/** @type {{ entry: string, tools: { name: string, description: string, inputSchema: object, run: (args: any, ctx: any) => Promise<any> }[] }[]} */
const SERVICES = [wienerLinien, geosphere, ris, statistik, statatlas, electricity, fuel, companies];
const TOOLS = SERVICES.flatMap((service) => service.tools);

export const LIVE_TOOLS = TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));

// Which tools ask which catalogued service, so that a search hit can point to them.
export const LIVE_FOR = Object.fromEntries(SERVICES.map((service) => [service.entry, service.tools.map((tool) => tool.name)]));

export const isLiveTool = (name) => TOOLS.some((tool) => tool.name === name);

/** @param {string} name @param {any} args @param {{ fetchImpl?: typeof fetch, today?: string, fileOf?: (id: string) => Promise<string | undefined>, routing?: () => Promise<number | null> }} [options] */
export function callLive(name, args, { fetchImpl = fetch, today, fileOf, routing } = {}) {
  return TOOLS.find((tool) => tool.name === name).run(args ?? {}, { fetchImpl, today, fileOf, routing });
}
