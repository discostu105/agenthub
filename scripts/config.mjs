// Where the site is built to and which addresses it uses.
import { join } from 'node:path';
import { ROOT, readJson } from './lib.mjs';

export const DIST = join(ROOT, 'dist');
export const config = readJson(join(ROOT, 'site.config.json'));
export const SITE_URL = (process.env.SITE_URL ?? config.url).replace(/\/$/, '');
export const MCP_URL = process.env.MCP_URL ?? config.mcp_url;
