import test from 'node:test';
import assert from 'node:assert/strict';
import { TASKS, TOOLS, introPage, isStale } from '../scripts/einstieg.mjs';

const esc = (v) => String(v);
const h = {
  esc, config: { title: 'T', repo: 'https://example.org' }, dateDe: String, LINKS: () => '',
  page: (p) => p.body, sub: (p) => p.body, section: (id, title, body) => `<section id="${id}"><h2>${title}</h2>${body}</section>`,
  codeBox: (label, text) => `<pre>${text}</pre>`,
};
const build = (extra = {}) => introPage({ h, items: [], mcpUrl: 'https://example.org/mcp', now: new Date('2026-12-24'), ...extra });

test('every tool says what it costs and where that was read', () => {
  for (const t of TOOLS.groups.flatMap((g) => g.tools)) {
    assert.ok(t.maker && t.text && t.cost && t.data, t.name);
    assert.ok(t.sources.length && t.sources.every((s) => s.startsWith('https://')), t.name);
  }
});

test('the page says so when its facts are old', () => {
  assert.equal(isStale('2026-12-23', new Date('2027-05-01')), false);
  assert.equal(isStale('2026-12-23', new Date('2027-08-01')), true);
  assert.doesNotMatch(build(), /über ein halbes Jahr her/);
  assert.match(build({ now: new Date('2027-08-01') }), /über ein halbes Jahr her/);
});

test('exercises need the MCP server and disappear without it', () => {
  assert.ok(TASKS.every((t) => build().includes(t.prompt)));
  assert.doesNotMatch(build({ mcpUrl: undefined }), /id="ausprobieren"|undefined/);
});
