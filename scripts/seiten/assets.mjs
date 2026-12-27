// Files under /assets/ and their addresses.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { lightsData, nightSvg } from '../karte.mjs';
import { ROOT } from '../lib.mjs';

// Asset addresses carry a short content hash so browsers pick up a new version right after a deploy.
const assetVersion = {};
export const hash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 10);

export function assetText(name) {
  if (name === 'nacht.svg') return nightSvg(lightsData());
  const text = readFileSync(join(ROOT, 'site', name), 'utf8');
  // Imports between modules carry the version too, otherwise an old module could meet a new page.
  return name.endsWith('.js')
    ? text.replace(/(from '\.\/)([\w-]+\.js)'/g, (_, start, file) => `${start}${file}?v=${hash(assetText(file))}'`)
    : text;
}

export function asset(root, name) {
  assetVersion[name] ??= hash(assetText(name));
  return `${root}assets/${name}?v=${assetVersion[name]}`;
}
