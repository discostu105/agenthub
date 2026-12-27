import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRpc } from '../mcp/worker.mjs';
import { clearLiveCache } from '../mcp/live/shared.mjs';
import { clearRecentTable, parseCodes, readTable } from '../mcp/live/statistik.mjs';

// A made-up dataset in the form of Statistik Austria.
const ID = 'OGD_probe_PROBE_1';
const UUID = '01644834-dc87-3e4c-913b-ff5db4cb8fb6';
const META = {
  title: 'Beschäftigte und Teilzeitquote',
  notes: 'Werte in Klammern sind <b>unsicher</b>.',
  license: 'Creative Commons Namensnennung 4.0 International',
  extras: {
    metadata_modified: '2026-12-03T09:00:00',
    update_frequency: 'jährlich',
    attribute_description: 'C-ZEIT-0:Jahr;C-G-0:Geschlecht;C-LAND-0:Bundesland;F-ANZ:Beschäftigte;F-TZ:Teilzeitquote',
  },
};
const DATA = `C-ZEIT-0;C-G-0;C-LAND-0;F-ANZ;F-TZ
ZEIT-2024;G-1;LAND-0;300;29,1
ZEIT-2024;G-2;LAND-0;160;12,5
ZEIT-2024;G-3;LAND-0;140;50,2
ZEIT-2025;G-1;LAND-0;310;30,6
ZEIT-2025;G-2;LAND-0;165;12,3
ZEIT-2025;G-3;LAND-0;145;50,4
ZEIT-2025;G-1;LAND-1;100;28,0
ZEIT-2025;G-1;LAND-2;120;31,5
ZEIT-2025;G-1;LAND-3;:;:
`;
const LISTS = {
  'C-ZEIT-0': 'code;name;;en_name\nZEIT-2024;2024;;\nZEIT-2025;2025;;\nZEIT-2026;2026;;\n',
  'C-G-0': 'code;name;;en_name;de_desc\nG-1;insgesamt;;total;"Text; mit\nZeilenumbruch"\nG-2;männlich;;male;\nG-3;weiblich;;female;\n',
  'C-LAND-0': 'code;name\nLAND-0;Österreich\nLAND-1;Burgenland <AT11>\nLAND-2;Kärnten <AT21>\nLAND-3;Tirol <AT33>\n',
};
const served =
  (over = {}) =>
  async (url) => {
    const { pathname, search } = new URL(url);
    if (pathname === '/ogd/json') return search === `?dataset=${ID}` ? Response.json(META) : new Response('');
    const file = pathname.replace(`/data/${ID}`, '');
    if (file === '.csv') return new Response(over.data ?? DATA);
    const list = (over.lists ?? LISTS)[decodeURIComponent(file).slice(1, -4)];
    return list ? new Response(list) : new Response('', { status: 404 });
  };
async function ask(args, fetchImpl = served()) {
  clearLiveCache();
  clearRecentTable();
  const res = await handleRpc(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'statistics_query', arguments: { dataset: ID, ...args } } },
    {
      live: { fetchImpl },
      datasets: async () => ({ fileOf: (id) => (id === UUID ? `https://data.statistik.gv.at/data/${ID}.csv` : undefined) }),
    },
  );
  const text = res.result.content[0].text;
  return res.result.isError ? { error: text } : JSON.parse(text);
}

test('statistics_query: without a question it describes the dataset', async () => {
  const r = await ask({ dataset: `https://data.statistik.gv.at/data/${ID}.csv` });
  assert.deepEqual(r.period, { from: '2024', to: '2025' }, 'only years with figures');
  assert.deepEqual(
    r.dimensions.map((d) => [d.name, d.total, d.count]),
    [
      ['Jahr', undefined, 2],
      ['Geschlecht', 'insgesamt', 3],
      ['Bundesland', 'Österreich', 4],
    ],
  );
  assert.deepEqual(r.measures, ['Beschäftigte', 'Teilzeitquote']);
  assert.equal(r.updated, '2026-12-03');
  assert.match(r.license, /Namensnennung 4\.0/);
  assert.equal(r.about, 'Werte in Klammern sind unsicher .');
});

test('statistics_query: takes the id from search_resources', async () => {
  assert.equal((await ask({ dataset: UUID })).dataset, ID);
  assert.match((await ask({ dataset: UUID.replace('0', '9') })).error, /not a dataset of Statistik Austria/);
});

test('statistics_query: filters by name, sets the rest to the total', async () => {
  const r = await ask({ filter: { geschlecht: ['Frauen', 'Männer'], Jahr: 'latest' }, measures: ['Teilzeitquote'] });
  assert.deepEqual(r.fixed, { Jahr: '2025', Bundesland: 'Österreich' });
  assert.deepEqual(r.rows, [
    { Geschlecht: 'männlich', Teilzeitquote: 12.3 },
    { Geschlecht: 'weiblich', Teilzeitquote: 50.4 },
  ]);
  const series = await ask({ by: ['Jahr'] });
  assert.deepEqual(series.rows[0], { Jahr: '2025', Beschäftigte: 310, Teilzeitquote: 30.6 }, 'newest first');
  const lands = await ask({ filter: { Jahr: '2025', Bundesland: ['Burgenland', 'Tirol'] } });
  assert.equal(lands.rows[0].Teilzeitquote, 28);
  assert.equal(lands.rows[1].Teilzeitquote, null);
  assert.match(lands.note, /not published/);
});

test('statistics_query: adds up only what may be added up', async () => {
  const both = { Geschlecht: ['männlich', 'weiblich'] };
  const r = await ask({ filter: { ...both, Jahr: '2024' }, sum_over: ['Geschlecht'], measures: ['Beschäftigte'] });
  assert.deepEqual(r.rows, [{ Beschäftigte: 300 }]);
  assert.match(r.note, /not a figure published/);
  assert.match((await ask({ filter: both, sum_over: ['Geschlecht'] })).error, /Cannot be summed: Teilzeitquote/);
  assert.match((await ask({ sum_over: ['Geschlecht'], measures: ['Beschäftigte'] })).error, /count twice/);
  const mixed = { filter: { Geschlecht: ['insgesamt', 'weiblich'] }, sum_over: ['Geschlecht'], measures: ['Beschäftigte'] };
  assert.match((await ask(mixed)).error, /mixes the total/);
});

test('statistics_query: errors say what would work', async () => {
  assert.match((await ask({ filter: { Geschlecht: 'divers' } })).error, /No value "divers".*insgesamt \| männlich \| weiblich/);
  assert.match((await ask({ by: ['Alter'] })).error, /No dimension "Alter".*Jahr \| Geschlecht \| Bundesland/);
  assert.match((await ask({ dataset: 'OGD_gibtsnicht_1' })).error, /no dataset "OGD_gibtsnicht_1"/);
  assert.match((await ask({ dataset: 'https://example.at/data.csv' }, () => assert.fail())).error, /not a dataset of Statistik Austria/);
  assert.match((await ask({}, served({ data: '<html>Wartung</html>' }))).error, /changed the form/);
});

test('statistics_query: too large a file is named, not read', async () => {
  const r = await ask({ by: ['Jahr'] }, served({ data: DATA + 'ZEIT-2025;G-1;LAND-1;1;1\n'.repeat(90_000) }));
  assert.match(r.note, /too large.*read_csv/);
  assert.ok(r.columns.includes('C-G-0: Geschlecht'));
});

test('statistics_query: no total where Austria is one of several countries', async () => {
  const lists = { ...LISTS, 'C-LAND-0': 'code;name\nLAND-0;Österreich\nLAND-1;Deutschland\nLAND-2;Italien\nLAND-3;Ungarn\n' };
  const r = await ask({ filter: { Jahr: '2025' } }, served({ lists }));
  assert.equal(r.fixed.Bundesland, undefined);
  assert.match(r.note, /No total is known for "Bundesland"/);
});

test('statistics_query: codes and lines', () => {
  assert.deepEqual(
    [...parseCodes('code;name\r\nA-1;gleich\r\nA-2;gleich\r\nA-3;"mit; Strichpunkt"\r\n')],
    [
      ['A-1', 'gleich [A-1]'],
      ['A-2', 'gleich [A-2]'],
      ['A-3', 'mit; Strichpunkt'],
    ],
  );
  const t = readTable('\uFEFFC-A;F-B\r\nA-1;1\r\nA-2;2\r\n');
  assert.equal(t.count, 2);
  assert.deepEqual([...t.present[0]], ['A-1', 'A-2']);
});
