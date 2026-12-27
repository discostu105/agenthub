import test from 'node:test';
import assert from 'node:assert/strict';
import { austriaSection, fingerprint, osmErrors, osmOf, nextStatus, loadOsm } from '../scripts/osm.mjs';
import { loadEntries } from '../scripts/lib.mjs';

const page = '=== {{Flag|Austria}} ===\n\n====Erlaubt====\n* A\n====Nicht====\n* B\n\n=== {{Flag|Andorra}} ===\n* C\n';

test('osm: only the Austrian part counts, spaces do not', () => {
  const part = austriaSection(page);
  assert.ok(part.includes('* A') && part.includes('* B') && !part.includes('* C'));
  assert.equal(austriaSection('nothing here'), null);
  assert.equal(fingerprint('a  b\n'), fingerprint('a b'));
  assert.equal(fingerprint(austriaSection(page.replace('* C', '* D'))), fingerprint(part));
  assert.notEqual(fingerprint(austriaSection(page.replace('* B', '* D'))), fingerprint(part));
});

test('osm: verdicts are valid and a permission needs evidence', () => {
  const ids = new Set(loadEntries().map((l) => l.entry.id)),
    { osm } = loadOsm();
  assert.deepEqual(osmErrors(osm, ids), []);
  const bad = { ...osm, entries: { nope: { state: 'yes', note: 'x' } } };
  assert.equal(osmErrors(bad, ids).length, 2);
});

test('osm: a changed list is reported until it was read again', () => {
  const osm = { reviewed: '2026-01-01', fingerprint: 'a', entries: { x: { state: 'no' } } };
  const changed = nextStatus(osm, nextStatus(osm, null, 'b', '2026-02-01'), 'b', '2026-02-02');
  assert.deepEqual(changed, { checked: '2026-02-02', changed: '2026-02-01' });
  assert.equal(osmOf('x', osm, changed).list_changed, '2026-02-01');
  assert.deepEqual(nextStatus(osm, changed, 'a', '2026-02-03'), { checked: '2026-02-03' });
  assert.equal(osmOf('y', osm, changed), undefined);
});
