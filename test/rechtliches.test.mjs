import test from 'node:test';
import assert from 'node:assert/strict';
import { legalPages, sitemap } from '../scripts/rechtliches.mjs';

test('imprint and privacy page carry name, address and mail', () => {
  const h = { page: (p) => p.body, sub: (s) => s.body, section: (id, title, body) => body, esc: (s) => String(s).replaceAll('<', '&lt;'), config: { title: 'T', repo: 'https://x.at/r' } };
  const pages = legalPages({ h, owner: { name: 'A <B>', address: ['Weg 1', '1010 Wien'], email: 'a@x.at' } });
  assert.deepEqual(pages.map((p) => p.id), ['impressum', 'datenschutz']);
  for (const { html } of pages) for (const part of ['A &lt;B>', 'Weg 1', '1010 Wien', 'mailto:a@x.at']) assert.ok(html.includes(part), part);
  assert.match(pages[1].html, /Cloudflare Web Analytics/);
  assert.doesNotMatch(pages[1].html, /zählt keine Besuche/);
});

test('sitemap lists addresses without index.html', () => {
  const xml = sitemap('https://x.at', ['index.html', 'ort/navis/index.html']);
  assert.ok(xml.includes('<loc>https://x.at/</loc>') && xml.includes('<loc>https://x.at/ort/navis/</loc>'));
});
