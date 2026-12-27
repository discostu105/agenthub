import test from 'node:test';
import assert from 'node:assert/strict';
import { outdated } from '../mcp/alter.mjs';
import { buildDatasets, createDatasets } from '../mcp/datasets.mjs';
import { hintErrors, loadPitfalls, readHints } from '../scripts/datenhinweise.mjs';

const NOW = Date.parse('2026-12-28');

test('Alter: eingestellt ist, was seinen eigenen Rhythmus weit verfehlt', () => {
  const at = (updated, rhythm) => outdated({ updated, rhythm }, NOW);
  assert.match(at('2022-07-01', 'monatlich'), /^Probably discontinued.*"monatlich".*2022-07-01/);
  assert.equal(at('2026-10-15', 'monatlich'), undefined);
  assert.equal(at('2025-03-01', 'jährlich'), undefined, 'one year late is common');
  assert.match(at('2023-11-15', 'jährlich'), /discontinued/);
  assert.equal(at('2024-11-19', 'nicht geplant'), undefined, 'a survey of its own');
  assert.match(at('2017-08-09', 'nach Bedarf'), /^Probably old/);
});

test('Alter: ohne Rhythmus gilt nur, was fünf Jahre unverändert ist, und ohne Datum nichts', () => {
  assert.equal(outdated({ updated: '2024-04-30' }, NOW), undefined);
  assert.match(outdated({ updated: '2018-03-01' }, NOW), /file itself may be newer/);
  assert.equal(outdated({}, NOW), undefined);
  assert.equal(outdated({ updated: 'unbekannt' }, NOW), undefined);
});

test('Datenhinweise: vollständig belegt, und am Treffer zu sehen', () => {
  assert.deepEqual(hintErrors(readHints()), []);
  assert.equal(hintErrors([{ ids: [], hint: '', source: 'http://x', checked: 'gestern' }]).length, 4);
  assert.match(loadPitfalls()['unselbstaendig-beschaeftigte'][0], /kein Beschäftigungsausmaß/);

  const list = {
    datasets: [
      { id: 'a', title: 'Beschäftigte', updated: '2015-01-01', links: [] },
      { id: 'b', title: 'Apotheken', links: [] },
    ],
  };
  const engine = createDatasets(buildDatasets(list, [], {}, {}, { rhythm: { a: 'monatlich' }, pitfalls: { a: ['Falle'] } }), {});
  const row = (q) => engine.row(engine.search(q)[0].n, q);
  assert.deepEqual(row('Beschäftigte').pitfalls, ['Falle']);
  assert.match(row('Beschäftigte').outdated, /discontinued/);
  assert.equal(row('Beschäftigte').rhythm, undefined, 'the rhythm itself is part of the sentence');
  assert.ok(!('pitfalls' in row('Apotheken')) && !('outdated' in row('Apotheken')));
});
