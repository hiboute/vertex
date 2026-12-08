// The gate's preview door (gate/preview.mjs): the first navigation is checked with the person's own
// dsh, then a capability link forwards only there. The previews themselves are made by the runners
// plugin (hiboute/vertex-plugins plugins/runners); a dsh without it answers 404, and so does the door.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createRuntimeGate } from './preview.mjs';

async function serve(gate) {
  const server = createServer(async (req, res) => {
    if (await gate.handleCapability(req, res)) return;
    if (!await gate.handle(req, res, { user: req.headers.cookie ? { id: 1, uid: 1000, login: 'test' } : null, dsh: { port: 12345, generation: 'process-a' }, origin: 'http://h' })) { res.statusCode = 404; res.end(); }
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  return server;
}

test('gate authenticates preview ownership and forwards only to the signed-in dsh', async (t) => {
  const calls = [];
  const gate = createRuntimeGate({ cookieForDsh: () => 'dsh=owned', resolveDshForUser: async () => ({ port: 12345, generation: 'process-a' }), fetchImpl: async (url, options) => { calls.push({ url: String(url), options }); return new Response('isolated', { headers: { 'content-security-policy': 'sandbox allow-scripts', 'set-cookie': 'bad=1' } }); } });
  const server = await serve(gate);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/__preview/preview-id/assets/a.js`;
  assert.equal((await fetch(url)).status, 404);
  const response = await fetch(url, { headers: { cookie: 'session=valid', authorization: 'Bearer never-forward' } });
  assert.equal(await response.text(), 'isolated'); assert.equal(response.headers.get('set-cookie'), null);
  const forwarded = calls.find((call) => call.options.method === 'GET');
  assert.match(forwarded.url, /^http:\/\/127.0.0.1:12345\/api\/runtime-tools\/preview/);
  assert.equal(new URL(forwarded.url).searchParams.get('path'), '/assets/a.js');
  assert.equal(forwarded.options.headers.cookie, 'dsh=owned');
  assert.equal(forwarded.options.headers.authorization, undefined);
  assert.match(response.url, /~[a-zA-Z0-9_-]{43}/);
  assert.equal((await fetch(response.url, { method: 'POST', headers: { origin: 'https://evil.example' }, body: 'bad' })).status, 403);
});

test('without the runners plugin the dsh answers 404, and the door answers that, with no link made', async (t) => {
  const calls = [];
  const gate = createRuntimeGate({ cookieForDsh: () => 'dsh=owned', resolveDshForUser: async () => ({ port: 12345, generation: 'process-a' }), fetchImpl: async (url, options) => { calls.push({ url: String(url), method: options.method }); return new Response('not found', { status: 404 }); } });
  const server = await serve(gate);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/__preview/preview-id/`, { headers: { cookie: 'session=valid' }, redirect: 'manual' });
  assert.equal(response.status, 404);
  assert.equal(await response.text(), 'Preview is not available in this session.');
  assert.deepEqual(calls.map((call) => call.method), ['HEAD']);
  assert.match(calls[0].url, /\/api\/runtime-tools\/preview\?/);
  // The server goes on answering.
  assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/elsewhere`)).status, 404);
});
