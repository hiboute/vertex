import assert from 'node:assert/strict';
import test from 'node:test';
import {OFFLINE_PAGE, OFFLINE_PATH, OFFLINE_WORKER} from './offline.mjs';
import {WORKER} from './pwa.mjs';

/** The worker in a browser made of what it touches: `network(request)` answers or throws. */
async function worker(network, {cached = true} = {}) {
  const handlers = {}, stored = new Map(), asked = [], waits = [];
  const cache = (name) => ({
    add: async (request) => { asked.push(request.url); if (!cached) throw new TypeError('Failed to fetch'); stored.get(name).set(request.url, {status: 200, calm: true}); },
    match: async (url) => stored.get(name).get(url),
  });
  const scope = {
    addEventListener: (name, handler) => { (handlers[name] ??= []).push(handler); },
    skipWaiting() {}, clients: {claim: async () => {}}, registration: {showNotification: async () => {}}, location: {origin: 'https://harness.example'},
  };
  const caches = {
    open: async (name) => { if (!stored.has(name)) stored.set(name, new Map()); return cache(name); },
    keys: async () => [...stored.keys()],
    delete: async (name) => stored.delete(name),
  };
  stored.set('vx-offline-old', new Map([[OFFLINE_PATH, {status: 200, old: true}]]));
  stored.set('someone-else', new Map());
  class FakeRequest { constructor(url, options = {}) { this.url = url; Object.assign(this, options); } }
  new Function('self', 'caches', 'fetch', 'Request', WORKER)(scope, caches, async (request) => network(request), FakeRequest);
  for (const name of ['install', 'activate']) for (const handler of handlers[name]) handler({waitUntil: (promise) => waits.push(promise)});
  await Promise.all(waits);
  /** What a request gets: the worker's answer, or `undefined` when it leaves the request to the browser. */
  const get = async (request) => {
    let answer;
    for (const handler of handlers.fetch) handler({request: {method: 'GET', mode: 'navigate', destination: 'document', ...request}, respondWith: (promise) => { answer = promise; }});
    return answer;
  };
  return {get, stored, asked};
}

test('a page asked for while the network is away gets the calm page; everything else is left alone', async () => {
  const seen = [];
  const {get, stored, asked} = await worker(async (request) => { seen.push(request.url); throw new TypeError('Failed to fetch'); });
  // Kept at install: the one page, asked for afresh. The cache of an older worker is dropped, others are not touched.
  assert.deepEqual(asked, [OFFLINE_PATH]);
  assert.deepEqual([...stored.keys()].filter((name) => name.startsWith('vx-offline-')).length, 1);
  assert.ok(stored.has('someone-else') && !stored.has('vx-offline-old'));

  assert.deepEqual(await get({url: 'https://harness.example/?session=s1'}), {status: 200, calm: true});
  // Never an API answer, a script, a frame, or something that is sent.
  assert.equal(await get({url: 'https://harness.example/api/workbench/state', mode: 'cors', destination: ''}), undefined);
  assert.equal(await get({url: 'https://harness.example/assets/app.js', mode: 'no-cors', destination: 'script'}), undefined);
  assert.equal(await get({url: 'https://harness.example/__preview/p1/', destination: 'iframe'}), undefined);
  assert.equal(await get({url: 'https://harness.example/__harness/share', method: 'POST'}), undefined);
  // Nor the hand-off to the phone app, or a preview opened in its own tab.
  assert.equal(await get({url: 'https://harness.example/__app/auth?x=1'}), undefined);
  assert.equal(await get({url: 'https://harness.example/__preview/p1~grant/'}), undefined);
  assert.deepEqual(seen, ['https://harness.example/?session=s1'], 'only the page went through the worker');
});

test('a proxy that says the harness is away gets the calm page; what the harness answers is passed on as it is', async () => {
  let status = 200;
  const {get} = await worker(async () => ({status, real: true}));
  for (status of [200, 302, 0, 401, 403, 404, 500]) assert.deepEqual(await get({url: 'https://harness.example/'}), {status, real: true}, String(status));
  for (status of [502, 503, 504, 520, 522, 530]) assert.deepEqual(await get({url: 'https://harness.example/'}), {status: 200, calm: true}, String(status));
  // A page of the gate itself with such a status keeps its own text: a failed sign-in is not asked for again.
  status = 502; assert.deepEqual(await get({url: 'https://harness.example/__harness/auth/callback?code=c&state=s'}), {status: 502, real: true});
});

test('without the kept page the browser gets what it would have got', async () => {
  let fail = true;
  const {get} = await worker(async () => { if (fail) throw new TypeError('Failed to fetch'); return {status: 503, real: true}; }, {cached: false});
  await assert.rejects(get({url: 'https://harness.example/'}), /Failed to fetch/);
  fail = false;
  assert.deepEqual(await get({url: 'https://harness.example/'}), {status: 503, real: true});
});

test('the calm page says nothing about anyone, loads nothing, and its script is valid', () => {
  assert.match(OFFLINE_PAGE, /<h1>Not connected<\/h1>/);
  assert.match(OFFLINE_PAGE, /brings you back where you were/);
  assert.doesNotMatch(OFFLINE_PAGE, /\u2014/);
  // Nothing fetched from anywhere but the gate's own favicons: the page must draw with no network.
  assert.deepEqual([...OFFLINE_PAGE.matchAll(/(?:src|href)="([^"]+)"/g)].map((match) => match[1]), ['/__harness/favicon.svg', '/__harness/favicon-dark.svg']);
  assert.doesNotThrow(() => new Function(/<script>([\s\S]*)<\/script>/.exec(OFFLINE_PAGE)[1]));
  assert.ok(WORKER.endsWith(OFFLINE_WORKER));
  assert.doesNotThrow(() => new Function('self', 'caches', WORKER));
});

/** The script of the page with a clock and a network the test moves. */
function calm({pathname = '/', probe, kept = null, online = true}) {
  const nodes = {status: {textContent: ''}, why: {textContent: ''}, now: {addEventListener: (name, handler) => { nodes.now.click = handler; }}};
  const went = [], store = new Map(kept ? [['harness.offline', JSON.stringify(kept)]] : []);
  let second = null;
  const location = {pathname, reload: () => went.push('reload'), replace: (to) => went.push(to)};
  const windowLike = {addEventListener() {}};
  new Function('document', 'navigator', 'location', 'sessionStorage', 'fetch', 'setInterval', 'window', /<script>([\s\S]*)<\/script>/.exec(OFFLINE_PAGE)[1])(
    {getElementById: (id) => nodes[id], addEventListener() {}, visibilityState: 'visible'}, {onLine: online}, location,
    {getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value)}, async (url, options) => probe(url, options), (handler) => { second = handler; }, windowLike);
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return {nodes, went, store, seconds: async (count) => { for (let i = 0; i < count; i++) { second(); await settle(); } }, settle};
}

test('the page tries again by itself, waits longer each time, and reloads when the gate answers', async () => {
  const probes = [];
  let there = false;
  const view = calm({probe: async (url, options) => { probes.push([url, options.cache]); if (!there) throw new TypeError('Failed to fetch'); return {status: 404}; }, online: false});
  assert.equal(view.nodes.why.textContent, 'This device is offline.');
  assert.equal(view.nodes.status.textContent, 'Trying again in 3 s.');
  await view.seconds(3);
  assert.deepEqual(probes, [['/__probe', 'no-store']]);
  assert.deepEqual(view.went, []);
  assert.equal(view.nodes.status.textContent, 'Trying again in 5 s.');
  await view.seconds(5);
  assert.equal(probes.length, 2);
  assert.equal(view.nodes.status.textContent, 'Trying again in 8 s.');
  // "Try now" does not wait.
  there = true;
  view.nodes.now.click();
  await view.settle();
  assert.deepEqual(view.went, ['reload'], 'the same address: back where the person was');
  assert.equal(JSON.parse(view.store.get('harness.offline')).tries, 1);
});

test('a proxy answering for the gate is not the gate, and a reload that failed just before waits longer', async () => {
  let status = 502;
  const view = calm({pathname: OFFLINE_PATH, probe: async () => ({status}), kept: {tries: 3, at: Date.now() - 5000}});
  assert.equal(view.nodes.why.textContent, 'The harness is not answering. It may be restarting.');
  assert.equal(view.nodes.status.textContent, 'Trying again in 12 s.');
  await view.seconds(12);
  assert.deepEqual(view.went, []);
  status = 404;
  view.nodes.now.click();
  await view.settle();
  assert.deepEqual(view.went, ['/'], 'opened by its own address, it goes to the app');
  // Long ago does not count.
  assert.equal(calm({probe: async () => ({status: 502}), kept: {tries: 5, at: Date.now() - 600_000}}).nodes.status.textContent, 'Trying again in 3 s.');
});
