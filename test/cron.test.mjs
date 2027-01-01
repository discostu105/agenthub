import test from 'node:test';
import assert from 'node:assert/strict';
import { startUpdate } from '../mcp/cron.mjs';

const env = { GITHUB_DISPATCH_TOKEN: 'geheim', GITHUB_REPO: 'wer/was' };

test('Cron: der Worker stößt den Tageslauf auf main an', async () => {
  const sent = [];
  const send = async (url, init) => (sent.push([url, init]), new Response(null, { status: 204 }));
  assert.equal(await startUpdate(env, send), true);
  const [url, init] = sent[0];
  assert.equal(url, 'https://api.github.com/repos/wer/was/actions/workflows/pipeline.yml/dispatches');
  assert.deepEqual([init.method, JSON.parse(init.body), init.headers.authorization], ['POST', { ref: 'main' }, 'Bearer geheim']);
});

test('Cron: ohne Token passiert nichts, eine Absage von GitHub ist ein Fehler', async () => {
  assert.equal(await startUpdate({}, () => assert.fail('nichts zu senden')), false);
  await assert.rejects(
    startUpdate(env, async () => new Response(null, { status: 401 })),
    /HTTP 401/,
  );
});
