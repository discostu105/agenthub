import test from 'node:test';
import assert from 'node:assert/strict';
import { pick } from '../scripts/discover.mjs';

const repo = (full_name, more = {}) => ({
  full_name,
  stargazers_count: 0,
  description: 'Abfahrten',
  fork: false,
  archived: false,
  ...more,
});
const names = (list) => list.map((r) => r.full_name);

test('every search gets its turn before one of them fills the run', () => {
  const lists = [[repo('a/1'), repo('a/2'), repo('a/3')], [repo('b/1')], [repo('c/1'), repo('c/2')]];
  assert.deepEqual(names(pick(lists, new Set(), 4)), ['a/1', 'b/1', 'c/1', 'a/2']);
  assert.deepEqual(names(pick(lists, new Set(), 99)), ['a/1', 'b/1', 'c/1', 'a/2', 'c/2', 'a/3']);
});

test('known repositories and doubles are skipped without costing a turn', () => {
  const lists = [
    [repo('A/Known'), repo('a/1')],
    [repo('A/1'), repo('b/1')],
  ];
  assert.deepEqual(names(pick(lists, new Set(['a/known']), 9)), ['a/1', 'b/1']);
});

test('without a star a description is needed, forks and archives stay out', () => {
  const list = [
    repo('a/leer', { description: null }),
    repo('a/stern', { description: null, stargazers_count: 1 }),
    repo('a/fork', { fork: true }),
    repo('a/alt', { archived: true }),
    repo('a/neu'),
  ];
  assert.deepEqual(names(pick([list], new Set(), 9)), ['a/stern', 'a/neu']);
});

test('no room, no candidates', () => assert.deepEqual(pick([[repo('a/1')]], new Set(), 0), []));
