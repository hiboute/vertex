import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHmac} from 'node:crypto';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import https from 'node:https';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createStore} from '../lib/store.js';
import {BURST_MS, MAX_FAILURES, checkUrl, createWebhooks, httpsPost, isPublicAddress, payload, resolveTarget, sign} from './webhook.mjs';

test('only public addresses pass', () => {
  for (const good of ['1.1.1.1', '8.8.8.8', '93.184.216.34', '172.15.0.1', '172.32.0.1', '100.63.0.1', '100.128.0.1', '169.253.0.1', '2606:4700:4700::1111', '2a00:1450:4007:80e::200e', '::ffff:8.8.8.8'])
    assert.equal(isPublicAddress(good), true, good);
  for (const bad of [
    '127.0.0.1', '127.8.9.10', '0.0.0.0', '10.0.0.5', '172.16.0.1', '172.31.255.254', '192.168.1.1', '169.254.169.254', '169.254.0.1', '100.64.0.1', '100.100.100.200',
    '192.0.0.1', '192.0.2.1', '198.18.0.1', '198.51.100.1', '203.0.113.1', '224.0.0.1', '239.255.255.250', '240.0.0.1', '255.255.255.255',
    '::', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '::ffff:a9fe:a9fe', '::127.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', '2001::1',
    'fc00::1', 'fd00:ec2::254', 'fd12:3456::1', 'fe80::1', 'fec0::1', 'ff02::1', 'localhost', 'example.com', '', null, undefined, '1.2.3', '999.1.1.1',
  ]) assert.equal(isPublicAddress(bad), false, String(bad));
});

test('an address is https, without a password, and not a private name', () => {
  assert.equal(checkUrl(' https://hooks.example.com/services/T0/B0?x=1#frag ').href, 'https://hooks.example.com/services/T0/B0?x=1');
  assert.equal(checkUrl('https://hooks.example.com:8443/x').port, '8443');
  for (const [bad, why] of [
    ['http://hooks.example.com/x', /https/], ['ftp://hooks.example.com/x', /https/], ['javascript:alert(1)', /https/], ['file:///etc/passwd', /https/],
    ['https://user:pass@hooks.example.com/x', /name or a password/], ['https://user@hooks.example.com/x', /name or a password/],
    ['https://localhost/x', /private network/], ['https://LOCALHOST./x', /private network/], ['https://db.internal/x', /private network/], ['https://printer.local/x', /private network/], ['https://app.localhost/x', /private network/],
    ['https://127.0.0.1/x', /private network/], ['https://[::1]/x', /private network/], ['https://169.254.169.254/latest/meta-data/', /private network/],
    // Other ways to write 127.0.0.1 and 10.0.0.1, which the URL parser turns back into plain addresses.
    ['https://2130706433/x', /private network/], ['https://0x7f.0.0.1/x', /private network/], ['https://017700000001/x', /private network/], ['https://127.1/x', /private network/], ['https://[::ffff:10.0.0.1]/x', /private network/],
    ['not an address', /not a web address/], ['', /at most 500/], [null, /at most 500/], [`https://hooks.example.com/${'x'.repeat(500)}`, /at most 500/],
  ]) assert.throws(() => checkUrl(bad), why, String(bad));
});

test('the host is resolved and refused when any of its addresses is private', async () => {
  const names = {
    'public.example': [{address: '2606:4700::1', family: 6}, {address: '93.184.216.34', family: 4}],
    'six.example': [{address: '2606:4700::1', family: 6}],
    'litellm': [{address: '172.18.0.5', family: 4}],
    'rebind.example': [{address: '93.184.216.34', family: 4}, {address: '127.0.0.1', family: 4}],
    'meta.example': [{address: '169.254.169.254', family: 4}],
    'mapped.example': [{address: '::ffff:10.0.0.1', family: 6}],
    'empty.example': [],
  };
  const asked = [];
  const lookup = async (host, options) => { asked.push([host, options]); if (!(host in names)) throw Object.assign(new Error('ENOTFOUND'), {code: 'ENOTFOUND'}); return names[host]; };
  assert.deepEqual(await resolveTarget(new URL('https://public.example/x'), lookup), {address: '93.184.216.34', family: 4});
  assert.deepEqual(asked[0], ['public.example', {all: true}]);
  assert.deepEqual(await resolveTarget(new URL('https://six.example/x'), lookup), {address: '2606:4700::1', family: 6});
  for (const host of ['litellm', 'rebind.example', 'meta.example', 'mapped.example']) await assert.rejects(resolveTarget(new URL(`https://${host}/x`), lookup), /private network/, host);
  for (const host of ['empty.example', 'missing.example']) await assert.rejects(resolveTarget(new URL(`https://${host}/x`), lookup), /was not found/, host);
  // An address needs no lookup, and is checked all the same.
  const before = asked.length;
  assert.deepEqual(await resolveTarget(new URL('https://1.1.1.1/x'), lookup), {address: '1.1.1.1', family: 4});
  assert.deepEqual(await resolveTarget(new URL('https://[2606:4700::1]/x'), lookup), {address: '2606:4700::1', family: 6});
  await assert.rejects(resolveTarget(new URL('https://10.1.2.3/x'), lookup), /private network/);
  await assert.rejects(resolveTarget(new URL('https://[fd00::1]/x'), lookup), /private network/);
  assert.equal(asked.length, before);
});

test('the signature is an HMAC of the time and the body, and the event is bounded', () => {
  const header = sign('whsec_abc', 1_762_800_000, '{"event":"test"}');
  assert.equal(header, `t=1762800000,v1=${createHmac('sha256', 'whsec_abc').update('1762800000.{"event":"test"}').digest('hex')}`);
  assert.notEqual(header, sign('whsec_other', 1_762_800_000, '{"event":"test"}'));
  const at = Date.parse('2026-11-11T08:00:00Z');
  assert.deepEqual(payload({kind: 'answer', title: 'Answer ready', body: 'Fix the build', tag: 'turn:s1', sessionId: 's 1'}, 'https://harness.example/', at),
    {event: 'answer', title: 'Answer ready', body: 'Fix the build', url: 'https://harness.example/#vx-open=s%201', at: '2026-11-11T08:00:00.000Z'});
  assert.equal(payload({kind: 'mission_done', title: 'Mission done', panel: 'missions'}, 'https://harness.example', at).url, 'https://harness.example/#vx-panel=missions');
  const long = payload({kind: 'upkeep', title: 'x'.repeat(900), body: 'y'.repeat(900)}, 'https://harness.example', at);
  assert.equal(long.title.length, 200);
  assert.equal(long.body.length, 500);
  assert.equal(long.url, 'https://harness.example/');
});

const setup = async (t, extra = {}) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-hook-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const state = {clock: Date.parse('2026-11-11T08:00:00Z'), calls: [], answer: 204, logs: [], file: join(root, 'push.json')};
  const store = createStore(state.file, () => ({version: 1, keys: null, devices: []}));
  const lookup = async (host) => (host === 'inside.example' ? [{address: '10.0.0.9', family: 4}] : host === 'moving.example' ? [{address: state.moved ? '127.0.0.1' : '93.184.216.34', family: 4}] : [{address: '93.184.216.34', family: 4}]);
  const request = async (call) => { state.calls.push(call); if (state.answer instanceof Error) throw state.answer; return {status: state.answer}; };
  const hooks = createWebhooks({store, origin: 'https://harness.example', lookup, request, now: () => state.clock, log: (line) => state.logs.push(line), ...extra});
  return {state, store, hooks};
};
const ada = {id: 7, login: 'ada'}, bob = {id: 8, login: 'bob'};

test('a webhook is kept per person, its secret shown once, and each request signed', async (t) => {
  const {state, hooks} = await setup(t);
  assert.equal(await hooks.state(ada), null);
  await assert.rejects(hooks.set(ada, 'http://hooks.example.com/x'), /https/);
  await assert.rejects(hooks.set(ada, 'https://inside.example/x'), /private network/);
  await assert.rejects(hooks.set(ada, 'https://192.168.1.10/x'), /private network/);
  await assert.rejects(hooks.test(ada), /no webhook/);
  await assert.rejects(hooks.remove(ada), /no webhook/);
  assert.equal(state.calls.length, 0);

  const made = await hooks.set(ada, 'https://hooks.example.com/services/T0/secret-token-1234');
  assert.match(made.secret, /^whsec_[\w-]{43}$/);
  assert.equal(made.webhook.address, 'https://hooks.example.com/…1234');
  const shown = await hooks.state(ada);
  assert.deepEqual(shown, {address: 'https://hooks.example.com/…1234', createdAt: '2026-11-11T08:00:00.000Z', paused: false, failures: 0, maxFailures: MAX_FAILURES, lastAt: null, lastOkAt: null, lastStatus: null, lastError: null});
  // Neither the secret nor the token in the path comes back, to its owner or to anyone.
  assert.ok(!JSON.stringify(shown).includes(made.secret) && !JSON.stringify(shown).includes('secret-token'));
  assert.equal(await hooks.state(bob), null);
  assert.deepEqual(await hooks.owners(), [['7', 'ada']]);

  const result = await hooks.test(ada);
  assert.equal(result.ok, true);
  assert.equal(result.webhook.lastStatus, 204);
  const call = state.calls[0];
  assert.equal(call.url.href, 'https://hooks.example.com/services/T0/secret-token-1234');
  assert.equal(call.address, '93.184.216.34');
  assert.equal(call.timeoutMs, 5000);
  assert.deepEqual(JSON.parse(call.body), {event: 'test', title: 'Test from Vertex Harness', body: 'Your webhook is set up.', url: 'https://harness.example/', at: '2026-11-11T08:00:00.000Z'});
  assert.equal(call.headers['x-harness-signature'], sign(made.secret, Math.floor(state.clock / 1000), call.body));
  assert.equal(call.headers['x-harness-event'], 'test');
  assert.equal(call.headers['content-type'], 'application/json');
  await assert.rejects(hooks.test(ada), /Wait a few seconds/);

  // A new address makes a new secret; removing forgets both.
  const again = await hooks.set(ada, 'https://other.example.com/');
  assert.notEqual(again.secret, made.secret);
  assert.equal(again.webhook.address, 'https://other.example.com');
  assert.deepEqual(await hooks.remove(ada), {webhook: null});
  assert.equal(await hooks.state(ada), null);
  assert.ok(!(await readFile(state.file, 'utf8')).includes('whsec_'));
});

test('failures are counted, the webhook is paused after several, and its owner resumes it', async (t) => {
  const {state, hooks} = await setup(t);
  await hooks.set(ada, 'https://hooks.example.com/x');
  const notice = {kind: 'answer', title: 'Answer ready', body: 'Fix the build', sessionId: 's1'};
  assert.equal(await hooks.send('7', notice), true);
  assert.equal(await hooks.send('8', notice), false);
  await hooks.idle();
  assert.equal((await hooks.state(ada)).lastOkAt, '2026-11-11T08:00:00.000Z');
  assert.equal(JSON.parse(state.calls[0].body).event, 'answer');

  // A redirect is not followed: it is a failure like any other.
  state.answer = 302;
  state.clock += 60_000; await hooks.send('7', notice); await hooks.idle();
  assert.match((await hooks.state(ada)).lastError, /redirect \(302\), which is not followed/);
  assert.equal(state.calls.length, 2);
  state.answer = 500;
  state.clock += 60_000; await hooks.send('7', notice); await hooks.idle();
  assert.equal((await hooks.state(ada)).lastError, 'The webhook answered 500.');
  state.answer = Object.assign(new Error('The operation was aborted due to timeout'), {name: 'TimeoutError'});
  state.clock += 60_000; await hooks.send('7', notice); await hooks.idle();
  assert.equal((await hooks.state(ada)).lastError, 'No answer within 5 seconds.');
  state.answer = Object.assign(new Error('connect ECONNREFUSED 93.184.216.34:443 whsec_leak'), {code: 'ECONNREFUSED'});
  state.clock += 60_000; await hooks.send('7', notice); await hooks.idle();
  assert.equal((await hooks.state(ada)).lastError, 'The connection failed.');
  assert.deepEqual([(await hooks.state(ada)).failures, (await hooks.state(ada)).paused], [4, false]);
  // One success in between starts the count again.
  state.answer = 200;
  state.clock += 60_000; await hooks.send('7', notice); await hooks.idle();
  assert.equal((await hooks.state(ada)).failures, 0);

  state.answer = 503;
  for (let i = 0; i < MAX_FAILURES; i++) { state.clock += 60_000; await hooks.send('7', notice); await hooks.idle(); }
  const paused = await hooks.state(ada);
  assert.deepEqual([paused.failures, paused.paused], [MAX_FAILURES, true]);
  assert.deepEqual(state.logs, ['webhook: the webhook of @ada is paused after 5 failures in a row']);
  // Paused: nothing is sent, and it is no longer among the people to tell.
  const before = state.calls.length;
  assert.equal(await hooks.send('7', notice), false);
  assert.deepEqual(await hooks.owners(), []);
  assert.equal(state.calls.length, before);
  // A test still goes out, and neither counts nor resumes.
  state.answer = 200;
  assert.equal((await hooks.test(ada)).ok, true);
  assert.equal((await hooks.state(ada)).paused, true);
  assert.deepEqual((await hooks.resume(ada)).webhook.failures, 0);
  assert.equal(await hooks.send('7', notice), true);
  await hooks.idle();
  assert.equal((await hooks.state(ada)).paused, false);
});

test('a name that moves to a private address after it was saved is refused at send time', async (t) => {
  const {state, hooks} = await setup(t);
  await hooks.set(ada, 'https://moving.example/x');
  state.moved = true;
  await hooks.send('7', {kind: 'answer', title: 'Answer ready'}); await hooks.idle();
  assert.equal(state.calls.length, 0);
  assert.match((await hooks.state(ada)).lastError, /private network/);
  state.clock += 10_000;
  assert.equal((await hooks.test(ada)).ok, false);
  assert.equal(state.calls.length, 0);
});

test('a result for a webhook that was replaced meanwhile is not written to the new one', async (t) => {
  let release;
  const {state, hooks} = await setup(t, {request: () => new Promise((resolve) => { release = () => resolve({status: 500}); })});
  await hooks.set(ada, 'https://hooks.example.com/old');
  await hooks.send('7', {kind: 'answer', title: 'Answer ready'});
  while (!release) await new Promise((resolve) => setImmediate(resolve));
  state.clock += 1000;
  await hooks.set(ada, 'https://hooks.example.com/new');
  release(); await hooks.idle();
  assert.deepEqual([(await hooks.state(ada)).failures, (await hooks.state(ada)).lastAt], [0, null]);
});

// The real transport, against a TLS server on this machine whose certificate
// is for a name that does not exist: reaching it proves the socket goes to
// the address that was checked and that DNS is not asked a second time.
test('the request goes to the checked address, does not follow a redirect, and gives up in time', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-hook-tls-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=hook.invalid', '-addext', 'subjectAltName=DNS:hook.invalid', '-keyout', join(root, 'key.pem'), '-out', join(root, 'cert.pem')], {stdio: 'ignore'});
  } catch { return t.skip('openssl is not available to make a test certificate'); }
  const cert = await readFile(join(root, 'cert.pem')), key = await readFile(join(root, 'key.pem')), seen = [];
  const server = https.createServer({cert, key}, (req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      seen.push({method: req.method, url: req.url, host: req.headers.host, signature: req.headers['x-harness-signature'], body: Buffer.concat(chunks).toString('utf8')});
      if (req.url === '/redirect') { res.writeHead(302, {location: '/moved'}); return res.end(); }
      if (req.url === '/slow') return; // never answers
      if (req.url === '/huge') { res.writeHead(200); const fill = () => { while (res.write(Buffer.alloc(16_384))); res.once('drain', fill); }; return fill(); }
      res.writeHead(204); res.end();
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const port = server.address().port, body = '{"event":"test"}';
  const post = (path, extra = {}) => httpsPost({url: new URL(`https://hook.invalid:${port}${path}`), address: '127.0.0.1', family: 4, body, ca: cert, headers: {'content-type': 'application/json', 'x-harness-signature': sign('whsec_abc', 1, body)}, ...extra});

  assert.deepEqual(await post('/in?a=1'), {status: 204});
  assert.deepEqual(seen[0], {method: 'POST', url: '/in?a=1', host: `hook.invalid:${port}`, signature: sign('whsec_abc', 1, body), body});
  assert.deepEqual(await post('/redirect'), {status: 302});
  assert.deepEqual(seen.map((item) => item.url), ['/in?a=1', '/redirect']);
  assert.deepEqual(await post('/huge', {maxAnswer: 100_000}), {status: 200});
  const started = Date.now();
  await assert.rejects(post('/slow', {timeoutMs: 300}), (error) => error.name === 'TimeoutError' || error.name === 'AbortError');
  assert.ok(Date.now() - started < 3000);
  // Without the test authority the certificate is refused: TLS is checked.
  await assert.rejects(post('/in', {ca: undefined}), /self.signed|certificate/i);
});

test('every other way to write an inside address is refused, as text and after the lookup', async () => {
  // As a person may type it: decimal, octal, hex, short forms, a last dot, full-width digits, IPv6 in all its spellings.
  for (const bad of [
    'https://3232235777/x', 'https://0300.0250.0001.0001/x', 'https://0xc0a80101/x', 'https://10.1/x', 'https://0/x', 'https://127.0.0.1./x', 'https://１２７.０.０.１/x',
    'https://[0:0:0:0:0:0:0:1]/x', 'https://[::]/x', 'https://[::ffff:7f00:1]/x', 'https://[0:0:0:0:0:ffff:127.0.0.1]/x', 'https://[::127.0.0.1]/x', 'https://[64:ff9b::a00:1]/x',
    'https://[2002:a00:1::]/x', 'https://[fe80::1]/x', 'https://[fd00:ec2::254]/x', 'https://[FC00::1]/x', 'https://[::ffff:0:10.0.0.1]/x',
    'https://100.100.100.200/x', 'https://metadata.google.internal/x', 'https://LocalHost/x', 'https://gate.lan/x', 'https://nas.home.arpa./x',
  ]) assert.throws(() => checkUrl(bad), /private network/, bad);
  // A zone or a bare IPv6 address is not a web address at all.
  for (const bad of ['https://[fe80::1%25eth0]/x', 'https://::1/x', 'https://[::1/x']) assert.throws(() => checkUrl(bad), /not a web address/, bad);
  for (const bad of ['::ffff:0:127.0.0.1', '::ffff:0:a00:1', '0:0:0:0:0:ffff:7f00:1', '0000:0000:0000:0000:0000:0000:0000:0001', 'fe80::1%eth0', '2001:0:53aa:64c:0:0:f5ff:fffe', '100::1', 'febf::1'])
    assert.equal(isPublicAddress(bad), false, bad);

  // A public name that points inside: every address the name has is checked, whatever comes first.
  const names = {
    'short': [{address: '172.20.0.3', family: 4}],
    'loop6.example': [{address: '::1', family: 6}],
    'mapped6.example': [{address: '::ffff:127.0.0.1', family: 6}],
    'siit.example': [{address: '::ffff:0:127.0.0.1', family: 6}],
    'nat64.example': [{address: '64:ff9b::a9fe:a9fe', family: 6}],
    'link6.example': [{address: '2606:4700::1', family: 6}, {address: 'fe80::1', family: 6}],
    'zero.example': [{address: '0.0.0.0', family: 4}],
    'last.example': [{address: '93.184.216.34', family: 4}, {address: '2606:4700::1', family: 6}, {address: '192.168.0.1', family: 4}],
    'junk.example': [{address: 'inside', family: 4}],
    'one.example': {address: '10.0.0.1', family: 4},
  };
  const lookup = async (host) => names[host];
  for (const host of Object.keys(names)) await assert.rejects(resolveTarget(new URL(`https://${host}/x`), lookup), /private network/, host);
  // The name is asked without its last dot and in small letters, as it is then called.
  const asked = [];
  await resolveTarget(new URL('https://Hooks.Example.COM./x'), async (host) => { asked.push(host); return [{address: '93.184.216.34', family: 4}]; });
  assert.deepEqual(asked, ['hooks.example.com']);
});

test('a redirect toward the inside is never followed, and five in a row pause the webhook', async (t) => {
  const {state, hooks} = await setup(t);
  await hooks.set(ada, 'https://hooks.example.com/x');
  for (const status of [301, 302, 303, 307, 308]) {
    state.answer = status; state.clock += 60_000;
    assert.equal(await hooks.send('7', {kind: 'answer', title: 'Answer ready'}), true);
    await hooks.idle();
    assert.match((await hooks.state(ada)).lastError, new RegExp(`redirect \\(${status}\\), which is not followed`));
  }
  // One request per event, each to the address that was saved: nothing went anywhere else.
  assert.deepEqual(state.calls.map((call) => [call.url.href, call.address]), Array(5).fill(['https://hooks.example.com/x', '93.184.216.34']));
  assert.equal((await hooks.state(ada)).paused, true);
});

test('failures are counted across a restart, and a burst that left together counts once', async (t) => {
  const {state, store, hooks} = await setup(t);
  await hooks.set(ada, 'https://hooks.example.com/x');
  state.answer = 500;
  const notice = {kind: 'answer', title: 'Answer ready'};
  for (let i = 0; i < 3; i += 1) { state.clock += 60_000; await hooks.send('7', notice); await hooks.idle(); }
  // A new gate over the same file goes on counting where the old one stopped.
  const again = createWebhooks({store, origin: 'https://harness.example', lookup: async () => [{address: '93.184.216.34', family: 4}], now: () => state.clock, log: (line) => state.logs.push(line),
    request: async (call) => { state.calls.push(call); return {status: state.answer}; }});
  assert.equal((await again.state(ada)).failures, 3);
  state.clock += 60_000; await again.send('7', notice); await again.idle();
  assert.equal((await again.state(ada)).paused, false);
  state.clock += 60_000; await again.send('7', notice); await again.idle();
  assert.deepEqual([(await again.state(ada)).failures, (await again.state(ada)).paused], [MAX_FAILURES, true]);
  assert.equal(await again.send('7', notice), false);

  // Eight events of one reading leave together and all fail (the receiver was away for a moment):
  // that is one failure, not eight, and the webhook goes on.
  await again.resume(ada);
  state.logs.length = 0; state.clock += 60_000;
  for (let i = 0; i < 8; i += 1) { assert.equal(await again.send('7', notice), true); state.clock += 500; }
  await again.idle();
  const burst = await again.state(ada);
  assert.deepEqual([burst.failures, burst.paused], [1, false]);
  assert.deepEqual(state.logs, []);
  // The readings that follow fail too, each a burst: five failures over time pause it, said once.
  for (let reading = 2; reading <= MAX_FAILURES; reading += 1) {
    state.clock += BURST_MS;
    for (let i = 0; i < 6; i += 1) await again.send('7', notice);
    await again.idle();
    assert.deepEqual([(await again.state(ada)).failures, (await again.state(ada)).paused], [reading, reading === MAX_FAILURES]);
  }
  assert.deepEqual(state.logs, ['webhook: the webhook of @ada is paused after 5 failures in a row']);
  // A success between two bursts starts the count again, and the next burst is counted.
  await again.resume(ada);
  state.clock += 60_000; await again.send('7', notice); await again.idle();
  state.answer = 200; state.clock += 1000; await again.send('7', notice); await again.idle();
  assert.equal((await again.state(ada)).failures, 0);
  state.answer = 500; state.clock += 1000; await again.send('7', notice); await again.idle();
  assert.equal((await again.state(ada)).failures, 1, 'a failure right after a success is a new one');
  for (let i = 2; i <= MAX_FAILURES; i += 1) { state.clock += 60_000; await again.send('7', notice); await again.idle(); }
  assert.equal((await again.state(ada)).paused, true);

  // An answer that comes back after the pause does not make it read "paused after 0 failures".
  let release;
  const slow = createWebhooks({store, origin: 'https://harness.example', lookup: async () => [{address: '93.184.216.34', family: 4}], now: () => state.clock,
    request: (call) => (call.body.includes('"slow"') ? new Promise((resolve) => { release = () => resolve({status: 200}); }) : Promise.resolve({status: 500}))});
  await slow.resume(ada);
  await slow.send('7', {kind: 'answer', title: 'slow'});
  while (!release) await new Promise((resolve) => setImmediate(resolve));
  for (let i = 1; i <= MAX_FAILURES; i += 1) {
    state.clock += 60_000; await slow.send('7', notice);
    while ((await slow.state(ada)).failures < i) await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal((await slow.state(ada)).paused, true);
  release(); await slow.idle();
  const late = await slow.state(ada);
  assert.deepEqual([late.failures, late.paused, late.lastStatus], [MAX_FAILURES, true, 200]);
});
