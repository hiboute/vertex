/** Plugin management calls answered once per rpcId (gate/rpc-once.mjs). */
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import {createRpcOnce, rpcIdOf} from './rpc-once.mjs';

/** A front server that hands every request to rpcOnce, with a fake dsh behind it that counts what it runs. */
async function rig(t, {options = {}, owner = () => 'ada', slowMs = 0, fail = () => false} = {}) {
  const ran = [];
  const once = createRpcOnce(options);
  const forward = async (body) => {
    if (fail(body)) throw new Error('dsh is not reachable');
    ran.push(body.toString('utf8'));
    await new Promise((r) => setTimeout(r, slowMs));
    return {status: 200, statusMessage: 'OK', headers: {'content-type': 'application/json', 'x-run': String(ran.length)}, body: Buffer.from(JSON.stringify({run: ran.length}))};
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (!once.applies(req, url)) { res.writeHead(404); return res.end(); }
    once.handle(req, res, owner(req), forward).catch((e) => { res.writeHead(502); res.end(e.message); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const port = server.address().port;
  const post = async (path, body, headers = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {method: 'POST', headers: {'content-type': 'application/json', ...headers}, body});
    return {status: res.status, run: res.headers.get('x-run'), text: await res.text()};
  };
  return {ran, once, post};
}

const call = (rpcId, method = 'pluginManager/updateBundle') => JSON.stringify({type: 'client-request', rpcId, method, payload: {args: {name: '@local/loreal-theme', version: '1.2.1'}}});
const UPDATE = '/api/pluginManager/updateBundle';

test('the same call sent again after its answer gets that answer, and dsh runs it once', async (t) => {
  const logged = [];
  const {ran, post} = await rig(t, {options: {log: (line) => logged.push(line)}});
  const first = await post(UPDATE, call('r-1'));
  const again = await post(UPDATE, call('r-1'));
  assert.deepEqual(first, {status: 200, run: '1', text: '{"run":1}'});
  assert.deepEqual(again, first);
  assert.equal(ran.length, 1);
  assert.equal(logged.length, 1);
  assert.match(logged[0], /rpcId r-1/);
});

test('a copy that arrives while the call still runs waits for it and gets the same answer', async (t) => {
  const {ran, post} = await rig(t, {slowMs: 150});
  const [a, b] = await Promise.all([post(UPDATE, call('r-2')), post(UPDATE, call('r-2'))]);
  assert.equal(ran.length, 1);
  assert.deepEqual(a, b);
});

test('new calls, calls of another person, and bodies without an rpcId all run', async (t) => {
  let who = 'ada';
  const {ran, post} = await rig(t, {owner: () => who});
  await post(UPDATE, call('r-3'));
  await post(UPDATE, call('r-4'));
  who = 'bob';
  await post(UPDATE, call('r-3'));
  await post(UPDATE, '{"no":"id"}');
  await post(UPDATE, '{"no":"id"}');
  await post(UPDATE, 'not json');
  assert.equal(ran.length, 6);
});

test('an answer is kept for keepMs only', async (t) => {
  let clock = 1000;
  const {ran, post, once} = await rig(t, {options: {keepMs: 60_000, now: () => clock}});
  await post(UPDATE, call('r-5'));
  clock += 59_000;
  await post(UPDATE, call('r-5'));
  assert.equal(ran.length, 1);
  clock += 2_000;
  await post(UPDATE, call('r-6'));
  assert.equal(once.size(), 1, 'the old answer is dropped');
  await post(UPDATE, call('r-5'));
  assert.equal(ran.length, 3);
});

test('a call dsh could not be asked is not kept, so a copy tries again', async (t) => {
  let down = true;
  const {ran, post} = await rig(t, {fail: () => down});
  assert.equal((await post(UPDATE, call('r-7'))).status, 502);
  down = false;
  assert.equal((await post(UPDATE, call('r-7'))).status, 200);
  assert.equal(ran.length, 1);
});

test('only POSTs under /api/pluginManager/ are taken; a body over the limit is refused', async (t) => {
  const {post, once} = await rig(t, {options: {maxBody: 64}});
  assert.equal(once.applies({method: 'POST'}, new URL('http://x/api/pluginManager/installBundle')), true);
  assert.equal(once.applies({method: 'GET'}, new URL('http://x/api/pluginManager/listBundles')), false);
  assert.equal(once.applies({method: 'POST'}, new URL('http://x/api/sessions/send')), false);
  assert.equal((await post(UPDATE, 'x'.repeat(65))).status, 413);
});

test('rpcIdOf reads the rpcId of a client request only', () => {
  assert.equal(rpcIdOf(Buffer.from(call('abc'))), 'abc');
  assert.equal(rpcIdOf(Buffer.from('{"rpcId":7}')), null);
  assert.equal(rpcIdOf(Buffer.from('{"rpcId":""}')), null);
  assert.equal(rpcIdOf(Buffer.from('[')), null);
});
