import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createLimits, decide, effective, parseLimits } from './limits.mjs';
import { createComputeBroker } from './compute.mjs';
import { createScheduler } from '../compute-queue/scheduler.js';
import { createUsage } from './usage.mjs';

const defaults = { capacity: 4, concurrent: 2, dailyTokens: 0 };

test('an empty field is the default, a number must be in range', () => {
  assert.deepEqual(parseLimits({}, { capacity: 4 }), { concurrent: null, dailyTokens: null });
  assert.deepEqual(parseLimits({ concurrent: '', dailyTokens: null }, { capacity: 4 }), { concurrent: null, dailyTokens: null });
  assert.deepEqual(parseLimits({ concurrent: '3', dailyTokens: 50000 }, { capacity: 4 }), { concurrent: 3, dailyTokens: 50000 });
  for (const bad of [{ concurrent: 0 }, { concurrent: 5 }, { concurrent: 1.5 }, { concurrent: '2x' }, { concurrent: true }, { dailyTokens: 999 }, { dailyTokens: -1 }, { dailyTokens: 1e12 }, { dailyTokens: '1e5' }])
    assert.throws(() => parseLimits(bad, { capacity: 4 }), (error) => error.status === 400 && /whole number/.test(error.message), JSON.stringify(bad));
  assert.throws(() => parseLimits([], { capacity: 4 }), /object/);
  assert.throws(() => parseLimits(null, { capacity: 4 }), /object/);
});

test('without limits of their own a person gets the defaults', () => {
  assert.deepEqual(effective({ role: 'member' }, defaults), { concurrent: 2, concurrentOwn: false, dailyTokens: null, dailyOwn: false, exempt: false });
  assert.deepEqual(effective({ role: 'member' }, { ...defaults, dailyTokens: 100_000 }), { concurrent: 2, concurrentOwn: false, dailyTokens: 100_000, dailyOwn: false, exempt: false });
});

test('limits of their own replace the defaults, never beyond what the harness runs at once', () => {
  assert.deepEqual(effective({ role: 'member', limits: { concurrent: 1, dailyTokens: 5000 } }, { ...defaults, dailyTokens: 100_000 }), { concurrent: 1, concurrentOwn: true, dailyTokens: 5000, dailyOwn: true, exempt: false });
  // Set when the harness ran more requests at once than it does now.
  assert.equal(effective({ role: 'member', limits: { concurrent: 9 } }, defaults).concurrent, 4);
  // A file edited by hand does not break admission.
  assert.equal(effective({ role: 'member', limits: { concurrent: 'many', dailyTokens: -3 } }, defaults).concurrent, 2);
  assert.equal(effective({ role: 'member', limits: { dailyTokens: -3 } }, defaults).dailyTokens, null);
});

test('an admin is not held by the default daily cap, only by one set on their own row', () => {
  const withDefault = { ...defaults, dailyTokens: 100_000 };
  assert.deepEqual(effective({ role: 'admin' }, withDefault), { concurrent: 2, concurrentOwn: false, dailyTokens: null, dailyOwn: false, exempt: true });
  assert.equal(decide(effective({ role: 'admin' }, withDefault), 10_000_000).allowed, true);
  const own = effective({ role: 'admin', limits: { dailyTokens: 2000 } }, withDefault);
  assert.equal(own.dailyTokens, 2000);
  assert.equal(own.exempt, false);
  assert.equal(decide(own, 2000).allowed, false);
});

test('the daily cap stops a request at the limit, with a message that says why', () => {
  const limits = effective({ role: 'member', limits: { dailyTokens: 50_000 } }, defaults);
  assert.deepEqual(decide(limits, 49_999), { allowed: true });
  const stopped = decide(limits, 50_000);
  assert.equal(stopped.allowed, false);
  assert.match(stopped.message, /50,000 tokens for today/);
  assert.match(stopped.message, /midnight UTC/);
  assert.match(stopped.message, /Settings, User access/);
  assert.equal(stopped.message.includes('\u2014'), false);
  assert.deepEqual(decide(effective({ role: 'member' }, defaults), 1e12), { allowed: true });
});

test('the factory answers for people on the list only, and shows use against each limit', () => {
  const people = { ada: { role: 'member', limits: { concurrent: 1, dailyTokens: 3000 } }, bob: { role: 'admin' } };
  const used = { ada: 3500, bob: 10 };
  const limits = createLimits({ getUser: (login) => people[login] ?? null, tokensToday: (login) => used[login] ?? 0, defaults: { ...defaults, dailyTokens: 9000 } });
  assert.equal(limits.concurrent('ada'), 1);
  assert.equal(limits.concurrent('bob'), 2);
  assert.equal(limits.concurrent('nobody'), null);
  assert.equal(limits.concurrent(undefined), null);
  assert.equal(limits.check('ada').allowed, false);
  assert.equal(limits.check('bob').allowed, true);
  assert.equal(limits.check(undefined).allowed, true);
  assert.deepEqual(limits.view('ada', 1), { own: { concurrent: 1, dailyTokens: 3000 }, concurrent: { limit: 1, own: true, running: 1 }, daily: { limit: 3000, own: true, exempt: false, used: 3500 } });
  assert.deepEqual(limits.view('bob'), { own: { concurrent: null, dailyTokens: null }, concurrent: { limit: 2, own: false, running: 0 }, daily: { limit: null, own: false, exempt: true, used: 10 } });
});

const request = (sessionId) => ({ lane: 'interactive', sessionId, provider: 'litellm', model: 'spark' });

test('the scheduler holds each owner to their own limit, and says so to the one who waits', async () => {
  const caps = { slow: 1, wide: 3 };
  const scheduler = await createScheduler({ capacity: 4, maxPerUser: 2, ownerLimit: (owner) => caps[owner] ?? null });
  const first = await scheduler.enqueue('slow', request('a'));
  const second = await scheduler.enqueue('slow', request('b'));
  assert.deepEqual([first.status, second.status], ['active', 'queued']);
  const wait = await scheduler.wait('slow', 'b');
  assert.equal(wait.ownLimit, true);
  assert.equal(wait.ownMax, 1);
  assert.deepEqual(await scheduler.holding(), { slow: 1 });
  // Raised while the request waits: it applies at the next admission.
  caps.slow = 2;
  assert.equal((await scheduler.heartbeat('slow', second.id)).status, 'active');
  // The default for someone without a limit of their own.
  assert.deepEqual([(await scheduler.enqueue('other', request('c'))).status, (await scheduler.enqueue('other', request('d'))).status], ['active', 'active']);
  assert.equal((await scheduler.enqueue('other', request('e'))).status, 'queued');
  assert.deepEqual(await scheduler.holding(), { slow: 2, other: 2 });
});

test('an own limit never exceeds the capacity, and a bad answer falls back to the default', async () => {
  const scheduler = await createScheduler({ capacity: 2, maxPerUser: 1, ownerLimit: (owner) => (owner === 'big' ? 50 : owner === 'odd' ? 0.5 : (() => { throw new Error('store unreadable'); })()) });
  const big = await Promise.all(['a', 'b', 'c'].map((id) => scheduler.enqueue('big', request(id))));
  assert.deepEqual(big.map((r) => r.status), ['active', 'active', 'queued']);
  for (const r of big.slice(0, 2)) await scheduler.finish('big', r.id, { status: 'done' });
  await scheduler.finish('big', big[2].id, { status: 'done' });
  assert.deepEqual([(await scheduler.enqueue('odd', request('x'))).status, (await scheduler.enqueue('odd', request('y'))).status], ['active', 'queued']);
  assert.equal((await scheduler.enqueue('throws', request('z'))).status, 'active');
});

test('the broker refuses a request once the tokens of the day are used, and counts by login', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'vertex-limits-'));
  const usage = createUsage({ authDir: dir, saveMs: 60_000 });
  const people = { ada: { role: 'member', limits: { dailyTokens: 1000, concurrent: 1 } } };
  const limits = createLimits({ getUser: (login) => (Object.hasOwn(people, login) ? people[login] : null), tokensToday: (login) => usage.tokensToday(login), defaults: { capacity: 3, concurrent: 2, dailyTokens: 0 } });
  const broker = await createComputeBroker({ storagePath: join(dir, 'compute.json'), limits, onFinish: (login, done) => usage.record(login, done) });
  t.after(async () => { await broker.close(); usage.close(); await rm(dir, { recursive: true, force: true }); });
  const { VERTEX_COMPUTE_URL: url, VERTEX_COMPUTE_TOKEN: token } = broker.environmentFor({ id: 7, uid: 2007, login: 'ada', role: 'member' });
  const call = async (input) => { const r = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(input) }); return { status: r.status, ...(await r.json()) }; };
  const one = await call({ action: 'enqueue', ...request('s1') });
  assert.equal(one.status, 'active');
  // Their own limit of one answer at once: the second waits.
  const two = await call({ action: 'enqueue', ...request('s2') });
  assert.equal(two.status, 'queued');
  assert.deepEqual(await broker.holding(), { ada: 1 });
  // A person whose login is a name every object has is counted like anyone, from nothing.
  const odd = broker.environmentFor({ id: 9, uid: 2009, login: 'constructor', role: 'member' });
  const theirs = await (await fetch(odd.VERTEX_COMPUTE_URL, { method: 'POST', headers: { authorization: `Bearer ${odd.VERTEX_COMPUTE_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'enqueue', ...request('s9') }) })).json();
  assert.equal(theirs.status, 'active');
  assert.deepEqual(await broker.holding(), { ada: 1, constructor: 1 });
  await fetch(odd.VERTEX_COMPUTE_URL, { method: 'POST', headers: { authorization: `Bearer ${odd.VERTEX_COMPUTE_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'finish', id: theirs.id, status: 'done' }) });
  await call({ action: 'cancel', id: two.id });
  await call({ action: 'finish', id: one.id, status: 'done', usage: { inputTokens: 900, outputTokens: 150 } });
  assert.equal(usage.tokensToday('ada'), 1050);
  const refused = await call({ action: 'enqueue', ...request('s1') });
  assert.equal(refused.status, 429);
  assert.match(refused.error, /limit of 1,000 tokens for today/);
  // Raised by an admin: the next request passes at once.
  people.ada.limits.dailyTokens = 5000;
  assert.equal((await call({ action: 'enqueue', ...request('s1') })).status, 'active');
});
