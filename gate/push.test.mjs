import assert from 'node:assert/strict';
import {createECDH, createPublicKey, randomBytes, verify} from 'node:crypto';
import {mkdtemp, readFile, readdir, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {inboxPage} from './inbox.mjs';
import {WORKER, attentionChanges, changes, createBadge, createPushGate, waitingIds, decrypt, encrypt, newKeys, serviceOf, vapid} from './push.mjs';

const browser = () => {
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const auth = randomBytes(16).toString('base64url');
  return {ecdh, auth, subscription: (host = 'fcm.googleapis.com') => ({endpoint: `https://${host}/send/${randomBytes(8).toString('hex')}`, keys: {p256dh: ecdh.getPublicKey().toString('base64url'), auth}})};
};

test('a record is read back by the browser it was made for, and by no other', () => {
  const one = browser(), other = browser(), keys = one.subscription().keys;
  const record = encrypt(keys, JSON.stringify({title: 'Answer ready', body: 'Été à Paris'}));
  assert.deepEqual(JSON.parse(decrypt(one, record)), {title: 'Answer ready', body: 'Été à Paris'});
  assert.throws(() => decrypt(other, record));
  assert.throws(() => encrypt({p256dh: 'AAAA', auth: keys.auth}, 'x'), /usable keys/);
});

test('the request is signed for the push service with the harness key', () => {
  const keys = newKeys(), header = vapid({endpoint: 'https://fcm.googleapis.com/send/abc', keys, subject: 'https://harness.example', now: 1_000_000});
  const [, token, key] = /^vapid t=([\w.-]+), k=([\w-]+)$/.exec(header);
  assert.equal(key, keys.publicKey);
  const [head, claims, signature] = token.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(claims, 'base64url')), {aud: 'https://fcm.googleapis.com', exp: 1000 + 12 * 3600, sub: 'https://harness.example'});
  const point = Buffer.from(keys.publicKey, 'base64url');
  const publicKey = createPublicKey({format: 'jwk', key: {kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url')}});
  assert.equal(verify('sha256', Buffer.from(`${head}.${claims}`), {key: publicKey, dsaEncoding: 'ieee-p1363'}, Buffer.from(signature, 'base64url')), true);
});

test('only the browsers push services are called', () => {
  for (const good of ['https://fcm.googleapis.com/fcm/send/x', 'https://web.push.apple.com/abc', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-par02p.notify.windows.com/w/?token=x']) assert.ok(serviceOf(good), good);
  for (const bad of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://fcm.googleapis.com.evil.example/x', 'https://evilpush.apple.com.example/x', 'https://user@fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://litellm:4000/x', 'nope']) assert.equal(serviceOf(bad), null, bad);
});

test('the first reading tells nothing; later ones tell what changed', () => {
  const first = changes(null, {pending: [{id: 'approval:s1:c1', title: 'Approval needed: bash', sessionId: 's1'}], running: [{id: 's1', title: 'Fix the build'}, {id: 's2', title: 'Write the report'}], runs: [{id: 'r1', name: 'Nightly', status: 'running'}, {id: 'r2', name: 'Old', status: 'verified'}]});
  assert.deepEqual(first.notices, []);
  const same = changes(first.snapshot, {pending: [{id: 'approval:s1:c1', title: 'Approval needed: bash', sessionId: 's1'}], running: [{id: 's1', title: 'Fix the build'}, {id: 's2', title: 'Write the report'}], runs: [{id: 'r1', name: 'Nightly', status: 'running'}, {id: 'r2', name: 'Old', status: 'verified'}]});
  assert.deepEqual(same.notices, []);
  const next = changes(same.snapshot, {pending: [{id: 'question:s3:c9', title: 'Question: Plan', message: 'Which database?', sessionId: 's3'}], running: [{id: 's1', title: 'Fix the build'}, {id: 's3', title: 'Plan'}], runs: [{id: 'r1', name: 'Nightly', status: 'failed'}, {id: 'r2', name: 'Old', status: 'verified'}]});
  assert.deepEqual(next.notices, [
    {kind: 'approval', title: 'Question: Plan', body: 'Which database?', tag: 'question:s3:c9', sessionId: 's3'},
    {kind: 'answer', title: 'Answer ready', body: 'Write the report', tag: 'turn:s2', sessionId: 's2'},
    {kind: 'mission_failed', title: 'Mission stopped: failed', body: 'Nightly', tag: 'run:r1', panel: 'missions'},
  ]);
  const quiet = changes(first.snapshot, {pending: [], running: [], runs: [{id: 'r1', name: 'Nightly', status: 'cancelled'}]});
  assert.deepEqual(quiet.notices.map((notice) => notice.tag), ['turn:s1', 'turn:s2']);
  assert.equal(changes(first.snapshot, {pending: [], running: [], runs: [{id: 'r1', name: 'Nightly', status: 'verified'}]}).notices.at(-1).title, 'Mission done');
});

test('devices are kept per person, pushed to when no page is in front, and dropped when gone', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-push-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5}));
  let clock = Date.parse('2026-11-10T12:00:00Z'), feed = {pending: [], running: [{id: 's1', title: 'Fix the build'}], runs: []}, answer = 201;
  const ada = {id: 7, login: 'ada'}, bob = {id: 8, login: 'bob'}, calls = [];
  const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
    people: () => [{user: ada, feed: async () => feed}], send: async (url, request) => { calls.push({url, ...request}); return answer; }});
  const phone = browser(), laptop = browser();
  const {publicKey} = await gate.state(ada);
  assert.equal(Buffer.from(publicKey, 'base64url').length, 65);
  await assert.rejects(gate.subscribe(ada, {endpoint: 'https://127.0.0.1/x', keys: phone.subscription().keys}), /not a known push service/);
  await assert.rejects(gate.subscribe(ada, {endpoint: 'https://fcm.googleapis.com/x', keys: {p256dh: 'AA', auth: 'AA'}}), /usable keys/);
  const first = phone.subscription(), second = laptop.subscription('web.push.apple.com');
  const device = await gate.subscribe(ada, first, 'iPhone · Safari');
  await gate.subscribe(ada, first, 'iPhone · Safari');
  await gate.subscribe(ada, second, 'Mac · Safari');
  assert.equal((await gate.state(ada)).devices.length, 2);
  assert.deepEqual((await gate.state(bob)).devices, []);
  await assert.rejects(gate.unsubscribe(bob, {id: device.id}), /not found/);
  const stored = await readFile(join(root, 'push.json'), 'utf8');
  assert.equal((await gate.state(ada)).publicKey, publicKey);
  assert.ok(stored.includes(first.endpoint));

  assert.deepEqual(await gate.tick(), {sent: 0});
  feed = {pending: [], running: [], runs: []};
  gate.seen('Ada');
  assert.deepEqual(await gate.tick(), {sent: 0});
  feed = {pending: [{id: 'approval:s1:c2', title: 'Approval needed: bash', message: 'npm publish', sessionId: 's1'}], running: [{id: 's1', title: 'Fix the build'}], runs: []};
  clock += 60_000;
  assert.deepEqual(await gate.tick(), {sent: 2});
  assert.equal(calls.length, 2);
  const toPhone = calls.find((call) => call.url === first.endpoint);
  assert.equal(toPhone.headers['content-encoding'], 'aes128gcm');
  assert.match(toPhone.headers.authorization, /^vapid t=/);
  assert.match(toPhone.headers.topic, /^[\w-]{1,32}$/);
  assert.deepEqual(JSON.parse(decrypt(phone, toPhone.body)), {kind: 'approval', title: 'Approval needed: bash', body: 'npm publish', tag: 'approval:s1:c2', sessionId: 's1', badge: 1});

  answer = 410;
  await assert.rejects(gate.test(ada), /did not accept/);
  assert.deepEqual((await gate.state(ada)).devices, []);
  await assert.rejects(gate.test(ada), /Turn notifications on/);
});

test('each notice says what kind of event it is', () => {
  const first = changes(null, {pending: [], running: [], runs: [{id: 'r1', name: 'A', status: 'running'}, {id: 'r2', name: 'B', status: 'running'}, {id: 'r3', name: 'C', status: 'queued'}], night: []});
  const next = changes(first.snapshot, {
    pending: [{id: 'question:s1:c1', kind: 'question', title: 'Question: Plan', sessionId: 's1'}, {id: 'approval:s2:c1', kind: 'approval', title: 'Approval needed: bash', sessionId: 's2'}],
    running: [], runs: [{id: 'r1', name: 'A', status: 'verified'}, {id: 'r2', name: 'B', status: 'waiting'}, {id: 'r3', name: 'C', status: 'failed'}],
  });
  assert.deepEqual(next.notices.map((notice) => notice.kind), ['question', 'approval', 'mission_done', 'mission_waiting', 'mission_failed']);
  const night = changes(first.snapshot, {pending: [], running: [], runs: [], night: [{id: 'night:r1,r2', title: 'Night queue: 2 runs', message: '2 verified'}]});
  assert.deepEqual(night.notices, [{kind: 'night', title: 'Night queue: 2 runs', body: '2 verified', tag: 'night:r1,r2', panel: 'missions'}]);
  assert.deepEqual(changes(night.snapshot, {night: [{id: 'night:r1,r2', title: 'Night queue: 2 runs'}]}).notices, []);
  // A reading kept from before the night summary was in the feed still works.
  const old = {pending: new Set(), running: new Map(), runs: new Map()};
  assert.equal(changes(old, {night: [{id: 'night:r9', title: 'Night queue: 1 run'}]}).notices.length, 1);
});

test('what the gate raises is told once, and not on the first reading', () => {
  const item = {id: 'upkeep:2026-11-10', title: 'Nightly upkeep: 2 things to look at', message: 'Disk · Backup'};
  const first = attentionChanges(undefined, [item]);
  assert.deepEqual(first.notices, []);
  assert.deepEqual(attentionChanges(first.seen, [item]).notices, []);
  const next = attentionChanges(first.seen, [item, {id: 'stop:1', title: 'The commands of a chat were stopped', message: 'Chat abc: memory.', sessionId: 's1'}]);
  assert.deepEqual(next.notices, [{kind: 'upkeep', title: 'The commands of a chat were stopped', body: 'Chat abc: memory.', tag: 'stop:1', sessionId: 's1'}]);
});

test('a kind a person turned off is not pushed, and the choice is theirs alone', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-push-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5}));
  let clock = Date.parse('2026-11-10T12:00:00Z'), feed = {pending: [], running: [{id: 's1', title: 'One'}], runs: [{id: 'r1', name: 'Nightly', status: 'running'}]}, raised = [];
  const ada = {id: 7, login: 'ada'}, bob = {id: 8, login: 'bob'}, calls = [];
  const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
    people: () => [{user: ada, feed: async () => feed}, {user: bob, feed: async () => feed}], attention: async (login) => (login === 'ada' ? raised : []),
    send: async (url, request) => { calls.push({url, ...request}); return 201; }});
  const phone = browser(), other = browser();
  await gate.subscribe(ada, phone.subscription(), 'Phone');
  await gate.subscribe(bob, other.subscription(), 'Laptop');
  const before = await gate.state(ada);
  assert.ok(before.kinds.some((kind) => kind.id === 'answer' && kind.label));
  assert.ok(Object.values(before.events).every(Boolean));
  await assert.rejects(gate.setPrefs(ada, {events: {nope: false}}), /not known/);
  assert.equal((await gate.setPrefs(ada, {events: {answer: false}})).events.answer, false);
  assert.equal((await gate.state(ada)).events.answer, false);
  assert.equal((await gate.state(bob)).events.answer, true);
  assert.equal((await gate.state(ada)).devices.length, 1);

  await gate.tick();
  feed = {pending: [], running: [], runs: [{id: 'r1', name: 'Nightly', status: 'failed'}]};
  raised = [{id: 'upkeep:1', title: 'Nightly upkeep: 1 thing to look at', message: 'Disk'}];
  // Ada hears of the mission and of the upkeep, not of the answer; Bob hears of the answer and the mission.
  assert.deepEqual(await gate.tick(), {sent: 4});
  const titles = (who, url) => calls.filter((call) => call.url === url).map((call) => JSON.parse(decrypt(who, call.body)).title);
  assert.deepEqual(titles(phone, calls[0].url), ['Mission stopped: failed', 'Nightly upkeep: 1 thing to look at']);
  assert.deepEqual(titles(other, calls[1].url), ['Answer ready', 'Mission stopped: failed']);
});

test('pushes are held during quiet hours, then told as one summary when they end', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-push-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5}));
  let clock = Date.parse('2026-11-10T21:00:00Z'), feed = {pending: [], running: [{id: 's1', title: 'One'}, {id: 's2', title: 'Two'}, {id: 's3', title: 'Three'}], runs: [{id: 'r1', name: 'Nightly', status: 'running'}]};
  const ada = {id: 7, login: 'ada'}, calls = [];
  const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
    people: () => [{user: ada, feed: async () => feed}], send: async (url, request) => { calls.push({url, ...request}); return 201; }});
  const phone = browser();
  await gate.subscribe(ada, phone.subscription(), 'Phone');
  const told = () => calls.map((call) => JSON.parse(decrypt(phone, call.body)));
  assert.deepEqual((await gate.state(ada)).quiet, {enabled: false, start: '22:00', end: '07:00', timeZone: null});
  await assert.rejects(gate.setPrefs(ada, {quiet: {enabled: true, start: '22:00', end: '22:00', timeZone: 'UTC'}}), /must differ/);
  await gate.setPrefs(ada, {quiet: {enabled: true, start: '22:00', end: '07:00', timeZone: 'UTC'}});
  await gate.tick();

  // 21:30, before the quiet hours: told at once.
  clock = Date.parse('2026-11-10T21:30:00Z');
  assert.equal((await gate.state(ada)).quietNow, false);
  feed = {...feed, running: feed.running.slice(1)};
  assert.deepEqual(await gate.tick(), {sent: 1});
  // 23:00 and 02:00, on both sides of midnight: held.
  clock = Date.parse('2026-11-10T23:00:00Z');
  feed = {...feed, running: feed.running.slice(1)};
  assert.deepEqual(await gate.tick(), {sent: 0});
  clock = Date.parse('2026-11-11T02:00:00Z');
  feed = {pending: [], running: [], runs: [{id: 'r1', name: 'Nightly', status: 'failed'}]};
  assert.deepEqual(await gate.tick(), {sent: 0});
  assert.equal((await gate.state(ada)).held, 3);
  assert.equal((await gate.state(ada)).quietNow, true);
  clock = Date.parse('2026-11-11T06:59:00Z');
  assert.deepEqual(await gate.tick(), {sent: 0});
  assert.equal(calls.length, 1);
  // A test asked for by the person is never held.
  assert.equal((await gate.test(ada)).sent, 1);
  // 07:00: one summary, and nothing more after it.
  clock = Date.parse('2026-11-11T07:00:00Z');
  assert.deepEqual(await gate.tick(), {sent: 1});
  assert.deepEqual(told().at(-1), {kind: 'digest', title: '3 notifications during your quiet hours', body: 'Latest: Mission stopped: failed · Answer ready · Answer ready', tag: 'digest', inbox: true, badge: 4});
  assert.equal((await gate.state(ada)).held, 0);
  clock += 60_000;
  assert.deepEqual(await gate.tick(), {sent: 0});
  assert.equal(calls.length, 3);

  // Turning quiet hours off in the middle of them tells what was held on the next reading.
  clock = Date.parse('2026-11-11T23:00:00Z');
  feed = {pending: [{id: 'question:s9:c1', kind: 'question', title: 'Question: Plan', sessionId: 's9'}], running: [], runs: []};
  assert.deepEqual(await gate.tick(), {sent: 0});
  await gate.setPrefs(ada, {quiet: {enabled: false}});
  assert.deepEqual(await gate.tick(), {sent: 1});
  assert.deepEqual(told().at(-1), {kind: 'digest', title: 'Question: Plan', body: 'Held during your quiet hours.', tag: 'digest', sessionId: 's9', of: {kind: 'question', tag: 'question:s9:c1'}, badge: 5});
});

test('a webhook gets the events its owner chose, also in quiet hours and without any device', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-push-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5}));
  let clock = Date.parse('2026-11-10T23:00:00Z'), feed = {pending: [], running: [{id: 's1', title: 'One'}], runs: [{id: 'r1', name: 'Nightly', status: 'running'}]};
  const ada = {id: 7, login: 'ada'}, bob = {id: 8, login: 'bob'}, pushes = [], posts = [];
  const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
    people: () => [{user: ada, feed: async () => feed}, {user: bob, feed: async () => feed}], send: async (url, request) => { pushes.push({url, ...request}); return 201; },
    webhook: {lookup: async () => [{address: '93.184.216.34', family: 4}], request: async (call) => { posts.push(call); return {status: 200}; }}});
  // Ada has a webhook and no device; Bob has a device, quiet hours, and a webhook.
  assert.equal((await gate.state(ada)).webhook, null);
  const {secret} = await gate.webhooks.set(ada, 'https://ada.example.com/hook');
  await gate.webhooks.set(bob, 'https://bob.example.com/hook');
  await gate.subscribe(bob, browser().subscription(), 'Phone');
  await gate.setPrefs(ada, {events: {answer: false}});
  await gate.setPrefs(bob, {quiet: {enabled: true, start: '22:00', end: '07:00', timeZone: 'UTC'}});
  const shown = await gate.state(ada);
  assert.equal(shown.webhook.address, 'https://ada.example.com/…hook');
  assert.ok(!JSON.stringify(shown).includes(secret));

  await gate.tick();
  feed = {pending: [], running: [], runs: [{id: 'r1', name: 'Nightly', status: 'verified'}]};
  gate.seen('bob');
  assert.deepEqual(await gate.tick(), {sent: 0});
  await gate.webhooks.idle();
  const got = (host) => posts.filter((call) => call.url.hostname === host).map((call) => JSON.parse(call.body));
  assert.deepEqual(got('ada.example.com'), [{event: 'mission_done', title: 'Mission done', body: 'Nightly', url: 'https://harness.example/#vx-panel=missions', at: '2026-11-10T23:00:00.000Z'}]);
  assert.deepEqual(got('bob.example.com').map((event) => event.event), ['answer', 'mission_done']);
  assert.equal(pushes.length, 0);
});

test('what the gate says by itself goes through the same choices, and a page in front does not swallow it', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-push-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5}));
  let clock = Date.parse('2026-11-09T08:00:00Z');
  const ada = {id: 7, login: 'ada'}, bob = {id: 8, login: 'bob'}, cy = {id: 9, login: 'cy'}, calls = [];
  const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0, send: async (url, request) => { calls.push({url, ...request}); return 201; }});
  const phone = browser(), laptop = browser();
  await gate.subscribe(ada, phone.subscription(), 'Phone');
  await gate.subscribe(bob, laptop.subscription(), 'Laptop');
  const told = (device) => calls.map((call) => { try { return JSON.parse(decrypt(device, call.body)); } catch { return null; } }).filter(Boolean);

  const kinds = (await gate.state(ada)).kinds.map((kind) => kind.id);
  assert.ok(kinds.includes('weekly') && kinds.includes('budget'));
  assert.deepEqual(await gate.recipients(), [{login: 'ada', timeZone: null}, {login: 'bob', timeZone: null}]);

  // Ada has a page in front of her: a weekly summary reaches her phone all the same.
  gate.seen('ada');
  const weekly = {kind: 'weekly', title: 'Your week on the harness', body: '5 chats · 42 k tokens', tag: 'weekly:2026-11-09'};
  assert.equal(await gate.notify(ada, weekly), 1);
  assert.deepEqual(told(phone), [{...weekly, badge: 1}]);
  // Someone without a device or a webhook: nothing to send, and no error.
  assert.equal(await gate.notify(cy, weekly), 0);

  // Turned off, it is not sent; the other kind still is.
  await gate.setPrefs(ada, {events: {weekly: false}});
  assert.equal(await gate.notify(ada, weekly), 0);
  const alert = {kind: 'budget', title: 'You used 80% of your tokens for today', body: '800 of 1,000 tokens.', tag: 'limit:80:2026-11-09'};
  assert.equal(await gate.notify(ada, alert), 1);
  assert.equal(told(phone).length, 2);

  // Bob's quiet hours hold it, and his saved time zone is what "Monday morning" is read in.
  await gate.setPrefs(bob, {quiet: {enabled: true, start: '22:00', end: '10:00', timeZone: 'Europe/Paris'}});
  assert.deepEqual((await gate.recipients()).find((row) => row.login === 'bob'), {login: 'bob', timeZone: 'Europe/Paris'});
  assert.equal(await gate.notify(bob, alert), 0);
  assert.equal((await gate.state(bob)).held, 1);
  clock = Date.parse('2026-11-09T09:00:00Z');
  await gate.tick();
  assert.equal(told(laptop).at(-1).title, alert.title);
});

test('a run that ended between two readings without being seen at work is still told', () => {
  const feedOf = (...runs) => ({pending: [], running: [], runs: runs.map(([id, status]) => ({id, name: `Run ${id}`, status}))});
  const first = changes(null, feedOf(['r1', 'waiting'], ['r2', 'paused'], ['r3', 'tonight'], ['r4', 'waiting'], ['r5', 'verified'], ['r6', 'waiting']));
  // r1: the person approved, and the last step took less than one reading. r2: resumed, then it failed at once.
  const next = changes(first.snapshot, feedOf(['r1', 'verified'], ['r2', 'failed'], ['r3', 'failed'], ['r4', 'cancelled'], ['r5', 'verified'], ['r6', 'waiting'], ['r7', 'failed']));
  assert.deepEqual(next.notices.map((notice) => [notice.kind, notice.title, notice.tag]), [
    ['mission_done', 'Mission done', 'run:r1'], ['mission_failed', 'Mission stopped: failed', 'run:r2'], ['mission_failed', 'Mission stopped: failed', 'run:r3'],
  ], 'a cancelled run, one that did not change, and one never read before tell nothing');
  // Told once: the next reading is quiet.
  assert.deepEqual(changes(next.snapshot, feedOf(['r1', 'verified'], ['r2', 'failed'], ['r3', 'failed'])).notices, []);
  // A second decision asked for right after the first is the same state: nothing can be told apart.
  assert.deepEqual(changes(first.snapshot, feedOf(['r1', 'waiting'])).notices, []);
});

test('a run that starts and ends within one reading is told, an old one that comes back is not', () => {
  const run = (id, status, createdAt) => ({id, name: `Run ${id}`, status, ...(createdAt ? {createdAt} : {})});
  const feedOf = (at, ...runs) => ({at, pending: [], running: [], runs});
  const first = changes(null, feedOf('2026-11-10T10:00:00.000Z', run('old', 'verified', '2026-11-10T09:00:00.000Z')));
  assert.deepEqual(first.notices, []);
  const next = changes(first.snapshot, feedOf('2026-11-10T10:00:20.000Z',
    run('old', 'verified', '2026-11-10T09:00:00.000Z'),
    run('quick', 'failed', '2026-11-10T10:00:05.000Z'),
    run('asks', 'waiting', '2026-11-10T10:00:06.000Z'),
    run('works', 'running', '2026-11-10T10:00:07.000Z'),
    run('stopped', 'cancelled', '2026-11-10T10:00:08.000Z'),
    run('unarchived', 'failed', '2026-11-09T08:00:00.000Z'),
    run('undated', 'failed'),
    run('odd', 'failed', 'not a date')));
  assert.deepEqual(next.notices.map((notice) => [notice.kind, notice.tag]), [['mission_failed', 'run:quick'], ['mission_waiting', 'run:asks']]);
  assert.deepEqual(changes(next.snapshot, feedOf('2026-11-10T10:00:40.000Z', run('quick', 'failed', '2026-11-10T10:00:05.000Z'), run('asks', 'waiting', '2026-11-10T10:00:06.000Z'))).notices, [], 'told once');
  // A feed that is empty for a moment: every run comes back as never read, and all are older than that reading.
  const empty = changes(next.snapshot, feedOf('2026-11-10T10:00:40.000Z'));
  assert.deepEqual(changes(empty.snapshot, feedOf('2026-11-10T10:01:00.000Z', run('old', 'verified', '2026-11-10T09:00:00.000Z'), run('quick', 'failed', '2026-11-10T10:00:05.000Z'))).notices, [], 'no burst');
  // A feed without its date (an older workbench) keeps the old rule.
  const undated = changes(null, {pending: [], running: [], runs: []});
  assert.deepEqual(changes(undated.snapshot, feedOf('2026-11-10T10:00:20.000Z', run('quick', 'failed', '2026-11-10T10:00:05.000Z'))).notices, []);
});

test('quiet hours follow each person\'s own clock, across midnight, a clock change and a restart, with one summary each', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-push-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5}));
  const at = (text) => Date.parse(text);
  let clock = at('2026-10-31T16:00:00Z');
  const feeds = {asha: {pending: [], running: [], runs: []}, nate: {pending: [], running: [], runs: []}};
  const asha = {id: 21, login: 'asha'}, nate = {id: 22, login: 'nate'}, calls = [];
  const make = () => createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
    people: () => [{user: asha, feed: async () => feeds.asha}, {user: nate, feed: async () => feeds.nate}], send: async (url, request) => { calls.push({url, ...request}); return 201; }});
  let gate = make();
  const phones = {asha: browser(), nate: browser()};
  const told = (who) => calls.flatMap((call) => { try { return [JSON.parse(decrypt(phones[who], call.body))]; } catch { return []; } });
  await gate.subscribe(asha, phones.asha.subscription(), 'Phone');
  await gate.subscribe(nate, phones.nate.subscription(), 'Phone');
  // The same hours on two clocks: Kolkata is five and a half hours ahead of UTC, New York four behind (five after the night of 1 November).
  await gate.setPrefs(asha, {quiet: {enabled: true, start: '22:00', end: '07:00', timeZone: 'Asia/Kolkata'}});
  await gate.setPrefs(nate, {quiet: {enabled: true, start: '22:00', end: '07:00', timeZone: 'America/New_York'}});
  // A question for both, at an instant: the first reading only starts the count.
  const ask = async (instant, id) => {
    clock = at(instant);
    await gate.tick();
    for (const feed of Object.values(feeds)) feed.pending = [{id: `question:${id}:c1`, kind: 'question', title: `Question ${id}`, sessionId: id}];
    return gate.tick();
  };

  // 17:00 UTC: 22:30 in Kolkata (held), 13:00 in New York (told).
  assert.deepEqual(await ask('2026-10-31T17:00:00Z', 'a'), {sent: 1});
  // 01:00 UTC: 06:30 in Kolkata, the other side of her midnight (held), 21:00 in New York (told).
  assert.deepEqual(await ask('2026-11-01T01:00:00Z', 'b'), {sent: 1});
  assert.deepEqual(told('nate').map((notice) => notice.title), ['Question a', 'Question b']);
  assert.deepEqual(told('asha'), []);
  assert.equal((await gate.state(asha)).held, 2);

  // The gate restarts during her quiet hours: what was held is in the file, and nothing is told early.
  gate = make();
  clock = at('2026-11-01T01:29:00Z');
  assert.deepEqual(await gate.tick(), {sent: 0});
  assert.equal((await gate.state(asha)).held, 2);
  // 07:00 in Kolkata: her one summary. He gets nothing of it.
  clock = at('2026-11-01T01:30:00Z');
  assert.deepEqual(await gate.tick(), {sent: 1});
  assert.deepEqual(told('asha'), [{kind: 'digest', title: '2 notifications during your quiet hours', body: 'Latest: Question b · Question a', tag: 'digest', inbox: true, badge: 2}]);
  assert.deepEqual(await gate.tick(), {sent: 0});
  assert.deepEqual(await make().tick(), {sent: 0}, 'another restart does not tell the summary again');

  // 03:00 UTC: 23:00 in New York (held), 08:30 in Kolkata (told).
  assert.deepEqual(await ask('2026-11-01T03:00:00Z', 'c'), {sent: 1});
  assert.equal(told('asha').at(-1).title, 'Question c');
  // The clocks of New York go back at 06:00 UTC: 01:30 comes twice, and 07:00 is now 12:00 UTC, not 11:00.
  for (const instant of ['2026-11-01T05:30:00Z', '2026-11-01T06:30:00Z', '2026-11-01T11:00:00Z', '2026-11-01T11:59:00Z']) {
    clock = at(instant);
    assert.deepEqual(await gate.tick(), {sent: 0}, instant);
  }
  assert.equal((await gate.state(nate)).quietNow, true);
  clock = at('2026-11-01T12:00:00Z');
  assert.deepEqual(await gate.tick(), {sent: 1});
  assert.deepEqual(told('nate').at(-1), {kind: 'digest', title: 'Question c', body: 'Held during your quiet hours.', tag: 'digest', sessionId: 'c', of: {kind: 'question', tag: 'question:c:c1'}, badge: 3});
  assert.equal(calls.length, 5);
});

test('more is held than a summary can name: it says how many, and names the latest', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-push-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5}));
  let clock = Date.parse('2026-11-10T23:00:00Z');
  const ada = {id: 7, login: 'ada'}, calls = [], phone = browser();
  const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0, send: async (url, request) => { calls.push({url, ...request}); return 201; }});
  await gate.subscribe(ada, phone.subscription(), 'Phone');
  await gate.setPrefs(ada, {quiet: {enabled: true, start: '22:00', end: '07:00', timeZone: 'UTC'}});
  for (let i = 1; i <= 40; i += 1) assert.equal(await gate.notify(ada, {kind: 'budget', title: `Alert ${i} ${'x'.repeat(200)}`, body: 'b', tag: `t${i}`}), 0);
  const kept = JSON.parse(await readFile(join(root, 'push.json'), 'utf8')).people['7'].held;
  assert.equal(kept.count, 40);
  assert.equal(kept.items.length, 5, 'the file keeps a few titles, however many were held');
  clock = Date.parse('2026-11-11T07:00:00Z');
  assert.deepEqual(await gate.tick(), {sent: 1});
  const summary = JSON.parse(decrypt(phone, calls[0].body));
  assert.equal(summary.title, '40 notifications during your quiet hours');
  assert.ok(summary.body.startsWith('Latest: Alert 40 ') && summary.body.length <= 300);
  assert.equal(JSON.parse(await readFile(join(root, 'push.json'), 'utf8')).people['7'].held, undefined);
});

test('a summary the push service refused is kept and tried again, a few times at most', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-push-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5}));
  let clock = Date.parse('2026-11-10T23:00:00Z'), status = 201;
  const ada = {id: 7, login: 'ada'}, calls = [], logs = [], phone = browser();
  const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0, log: (line) => logs.push(line),
    send: async (url, request) => { calls.push({url, ...request}); if (status === 0) throw new Error('fetch failed'); return status; }});
  const held = async () => (await gate.state(ada)).held;
  await gate.subscribe(ada, phone.subscription(), 'Phone');
  await gate.setPrefs(ada, {quiet: {enabled: true, start: '22:00', end: '07:00', timeZone: 'UTC'}});
  for (const title of ['One', 'Two']) await gate.notify(ada, {kind: 'budget', title, body: 'b', tag: title});

  // 07:00, and the push service is down for a moment: nothing is forgotten.
  clock = Date.parse('2026-11-11T07:00:00Z'); status = 0;
  assert.deepEqual(await gate.tick(), {sent: 0});
  assert.equal(calls.length, 1);
  assert.equal(await held(), 2, 'the night is still held after one failure');
  // Not hammered: the next reading, seconds later, waits.
  clock += 20_000;
  await gate.tick();
  assert.equal(calls.length, 1);
  // A minute later it is back: the summary arrives, once.
  clock += 60_000; status = 201;
  assert.deepEqual(await gate.tick(), {sent: 1});
  assert.equal(JSON.parse(decrypt(phone, calls.at(-1).body)).title, '2 notifications during your quiet hours');
  assert.equal(await held(), 0);
  clock += 3_600_000;
  assert.deepEqual(await gate.tick(), {sent: 0});
  assert.equal(calls.length, 2);

  // A device whose service always refuses (403) is not tried forever.
  clock = Date.parse('2026-11-11T23:00:00Z');
  await gate.notify(ada, {kind: 'budget', title: 'Three', body: 'b', tag: 'three'});
  clock = Date.parse('2026-11-12T07:00:00Z'); status = 403;
  const before = calls.length;
  for (let i = 0; i < 200; i += 1) { await gate.tick(); clock += 60_000; }
  assert.equal(calls.length - before, 4, 'four tries, then it is dropped');
  assert.equal(await held(), 0);
  assert.ok(logs.some((line) => /summary .* dropped/.test(line)));

  // A device its service forgot (410) is removed, and the summary with it: nobody is left to tell.
  status = 201;
  clock = Date.parse('2026-11-12T23:00:00Z');
  await gate.notify(ada, {kind: 'budget', title: 'Four', body: 'b', tag: 'four'});
  clock = Date.parse('2026-11-13T07:00:00Z'); status = 410;
  await gate.tick();
  assert.equal(await held(), 0);
  assert.equal((await gate.state(ada)).devices.length, 0);
});

test('the time zone of the browser is kept when none is stored, and never replaces one the person chose', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-push-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5}));
  const ada = {id: 7, login: 'ada'}, bob = {id: 8, login: 'bob'}, cy = {id: 9, login: 'constructor'};
  const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', everyMs: 0, send: async () => 201});
  const zoneOf = async (login) => (await gate.recipients()).find((row) => row.login === login)?.timeZone;

  // Sent with the subscription: the Monday summary no longer waits for saved quiet hours.
  await gate.subscribe(ada, browser().subscription(), 'Phone', 'Asia/Kolkata');
  assert.equal(await zoneOf('ada'), 'Asia/Kolkata');
  assert.deepEqual((await gate.state(ada)).quiet, {enabled: false, start: '22:00', end: '07:00', timeZone: 'Asia/Kolkata'}, 'quiet hours stay off');
  // Another browser, elsewhere: the stored zone stays.
  await gate.subscribe(ada, browser().subscription(), 'Laptop', 'America/New_York');
  assert.deepEqual(await gate.setZone(ada, 'Europe/Paris'), {timeZone: 'Asia/Kolkata'});
  assert.equal(await zoneOf('ada'), 'Asia/Kolkata');

  // A zone the person chose is never replaced.
  await gate.subscribe(bob, browser().subscription(), 'Phone');
  assert.equal(await zoneOf('bob'), null);
  await gate.setPrefs(bob, {quiet: {enabled: true, start: '23:00', end: '06:00', timeZone: 'Europe/Paris'}});
  await gate.setZone(bob, 'Asia/Tokyo');
  assert.deepEqual((await gate.state(bob)).quiet, {enabled: true, start: '23:00', end: '06:00', timeZone: 'Europe/Paris'});

  // What is not a time zone is left out, without failing the subscription.
  for (const bad of ['Mars/Olympus', '', 42, null, {}, 'x'.repeat(80)]) {
    await gate.subscribe(cy, browser().subscription(), 'Phone', bad);
    assert.deepEqual(await gate.setZone(cy, bad), {timeZone: null});
  }
  assert.equal(await zoneOf('constructor'), null);
  assert.deepEqual(await gate.setZone(cy, 'Europe/Paris'), {timeZone: 'Europe/Paris'});
});

test('a person kept under their login (no GitHub id yet) may be called like something every object has', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-push-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5}));
  let clock = Date.parse('2026-11-10T23:00:00Z');
  const calls = [], hooked = [];
  const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0, send: async (url, request) => { calls.push(request); return 201; },
    webhook: {lookup: async () => [{address: '93.184.216.34', family: 4}], request: async (call) => { hooked.push(JSON.parse(call.body)); return {status: 204}; }}});
  const clean = () => assert.deepEqual([Object.keys(Object.prototype), Object.quiet, Object.events, Object.held, Object.webhook, ({}).quiet, ({}).login], [[], undefined, undefined, undefined, undefined, undefined, undefined]);
  for (const login of ['constructor', '__proto__', 'toString']) {
    const user = {login}, phone = browser();
    // Before anything is saved, they read as anyone new.
    assert.deepEqual([(await gate.state(user)).events.answer, (await gate.state(user)).quiet.timeZone, (await gate.state(user)).webhook, (await gate.state(user)).held], [true, null, null, 0], login);
    assert.equal(await gate.notify(user, {kind: 'budget', title: 'Early', body: 'b', tag: 'e'}), 0);
    await gate.subscribe(user, phone.subscription(), 'Phone', 'Europe/Paris');
    assert.deepEqual(await gate.setZone(user, 'Asia/Tokyo'), {timeZone: 'Europe/Paris'});
    await gate.setPrefs(user, {events: {answer: false}, quiet: {enabled: true, start: '22:00', end: '07:00', timeZone: 'UTC'}});
    const {secret} = await gate.webhooks.set(user, 'https://hooks.example.com/x');
    assert.match(secret, /^whsec_/);
    clean();
    const state = await gate.state(user);
    assert.deepEqual([state.events.answer, state.quiet.timeZone, state.devices.length, state.webhook.paused], [false, 'UTC', 1, false], login);
    // Held in their quiet hours, sent to their webhook at once, and summed up in the morning.
    const before = {calls: calls.length, hooked: hooked.length};
    assert.equal(await gate.notify(user, {kind: 'budget', title: 'Night', body: 'b', tag: 'n'}), 0);
    await gate.webhooks.idle();
    assert.equal(hooked.length, before.hooked + 1);
    assert.equal((await gate.state(user)).held, 1);
    assert.deepEqual((await gate.recipients()).find((row) => row.login === login), {login, timeZone: 'UTC'});
    clock += 9 * 3_600_000;
    assert.deepEqual(await gate.tick(), {sent: 1});
    assert.equal(JSON.parse(decrypt(phone, calls.at(-1).body)).title, 'Night');
    assert.equal((await gate.state(user)).held, 0);
    assert.equal((await gate.webhooks.remove(user)).webhook, null);
    await gate.unsubscribe(user, {endpoint: (JSON.parse(await readFile(join(root, 'push.json'), 'utf8')).devices[0]).endpoint});
    clock -= 9 * 3_600_000;
    clean();
  }
  assert.deepEqual(Object.keys(JSON.parse(await readFile(join(root, 'push.json'), 'utf8')).people).sort(), ['__proto__', 'constructor', 'toString']);
});

test('the number on the app icon counts what waits and what was told, until the person looks', () => {
  assert.deepEqual(waitingIds({pending: [{id: 'approval:s1:c1'}], runs: [{id: 'r1', status: 'waiting'}, {id: 'r2', status: 'running'}, {id: 'r3', status: 'verified'}], night: [{id: 'night:r4'}]}), ['approval:s1:c1', 'run:r1', 'night:r4']);
  assert.deepEqual(waitingIds({}), []);
  assert.deepEqual(waitingIds(null), []);

  const badge = createBadge({maxEvents: 3});
  assert.equal(badge.count('Ada'), 0);
  badge.waiting('ada', ['approval:s1:c1', 'run:r1']);
  badge.raised('ADA', ['stop:1']);
  assert.equal(badge.count('ada'), 3, 'one person whatever the case of the login');
  // The notice of something that waits is the same thing: it is not counted twice.
  badge.told('ada', {kind: 'approval', tag: 'approval:s1:c1'});
  badge.told('ada', {kind: 'mission_waiting', tag: 'run:r1'});
  assert.equal(badge.count('ada'), 3);
  // An answer and a run that ended are told once and counted until she looks.
  badge.told('ada', {kind: 'answer', tag: 'turn:s2'});
  badge.told('ada', {kind: 'answer', tag: 'turn:s2'});
  badge.told('ada', {kind: 'mission_done', tag: 'run:r1'});
  assert.equal(badge.count('ada'), 5);
  assert.equal(badge.count('bob'), 0);

  // She looks: zero, and what still waits is not counted again.
  badge.seen('ada');
  assert.equal(badge.count('ada'), 0);
  badge.waiting('ada', ['approval:s1:c1', 'run:r1']);
  assert.equal(badge.count('ada'), 0);
  // Only what comes after counts.
  badge.waiting('ada', ['approval:s1:c1', 'question:s3:c1']);
  assert.equal(badge.count('ada'), 1);
  // Answered, then asked again under the same id later: it is new again.
  badge.waiting('ada', []);
  badge.raised('ada', []);
  assert.equal(badge.count('ada'), 0);
  badge.waiting('ada', ['approval:s1:c1']);
  assert.equal(badge.count('ada'), 1);
  // Bounded, and a notice without a tag is left out.
  for (let i = 0; i < 10; i++) badge.told('ada', {kind: 'answer', tag: `turn:${i}`});
  badge.told('ada', {kind: 'answer'});
  assert.equal(badge.count('ada'), 4);
  badge.forget('ada');
  assert.equal(badge.count('ada'), 0);
});

test('a push carries the number, a page in front clears it, and it is read without starting anything', async () => {
  const root = await mkdtemp(join(tmpdir(), 'push-badge-'));
  try {
    const ada = {id: 1, login: 'ada'}, bob = {id: 2, login: 'bob'}, calls = [];
    let clock = Date.parse('2026-11-11T10:00:00Z'), feed = {pending: [], running: [], runs: []}, raised = [], down = false;
    const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
      people: () => [{user: ada, feed: async () => { if (down) throw new Error('feed 502'); return feed; }}],
      attention: async (login) => (login === 'ada' ? raised : []),
      send: async (url, request) => { calls.push({url, ...request}); return 201; }});
    const phone = browser(), told = () => calls.map((call) => JSON.parse(decrypt(phone, call.body)));
    await gate.subscribe(ada, phone.subscription(), 'Phone');
    await gate.tick();

    // Two things wait and an answer is ready: each push says how many by now.
    feed = {pending: [{id: 'approval:s1:c1', kind: 'approval', title: 'Approval needed', sessionId: 's1'}, {id: 'question:s2:c1', kind: 'question', title: 'Question', sessionId: 's2'}], running: [{id: 's3', title: 'Long answer'}], runs: []};
    await gate.tick();
    assert.deepEqual(told().map((notice) => notice.badge), [2, 2]);
    feed = {...feed, running: []};
    await gate.tick();
    assert.deepEqual(told().at(-1).tag, 'turn:s3');
    assert.equal(told().at(-1).badge, 3);
    assert.deepEqual(await gate.badge(ada), {count: 3});

    // Her page comes in front: all of it was looked at, and the number is zero. The three she was told stay unread in her inbox.
    gate.seen('ada');
    assert.deepEqual(await gate.badge(ada), {count: 0});
    assert.deepEqual(gate.inbox.list(ada).map((entry) => [entry.title, entry.read]), [['Answer ready', false], ['Question', false], ['Approval needed', false]]);
    assert.equal(gate.inbox.readAll(ada), 3);
    assert.deepEqual(await gate.badge(ada), {count: 0});
    // What the gate raises counts too, and the next push carries the new number.
    clock += 60_000;
    raised = [{id: 'stop:1', title: 'The commands of a chat were stopped', message: 'Chat abc: memory.'}];
    await gate.tick();
    assert.equal(told().at(-1).tag, 'stop:1');
    assert.equal(told().at(-1).badge, 1);
    // A test notification leaves the number alone.
    await gate.test(ada);
    assert.equal('badge' in told().at(-1), false);

    // A feed that cannot be read keeps the last reading; a dsh that is not running has nothing live.
    down = true;
    assert.deepEqual(await gate.badge(ada), {count: 1});
    assert.deepEqual(await gate.badge(bob), {count: 0});
  } finally { await rm(root, {recursive: true, force: true, maxRetries: 5}); }
});

test('what the number is made of is given and taken back, and nothing is forgotten before a real reading', () => {
  const before = createBadge();
  before.waiting('ada', ['approval:s1:c1', 'run:r1']);
  before.raised('ada', ['stop:1']);
  before.seen('ada');
  before.told('ada', {kind: 'answer', tag: 'turn:s2'});
  assert.deepEqual(before.dump('ADA'), {seen: ['approval:s1:c1', 'run:r1', 'stop:1'], events: ['answer:turn:s2']});
  assert.deepEqual([...before.keys('ada')], ['answer:turn:s2']);
  // Read in the inbox: no longer counted, whether it was told or still waits.
  const read = createBadge();
  read.waiting('ada', ['approval:s1:c1']); read.raised('ada', []);
  read.told('ada', {kind: 'answer', tag: 'turn:s2'});
  assert.equal(read.count('ada'), 2);
  read.read('ada', {kind: 'answer', tag: 'turn:s2'});
  read.read('ada', {kind: 'approval', tag: 'approval:s1:c1'});
  read.read('ada', {kind: 'approval', tag: 'approval:other'});
  read.read('ada');
  assert.deepEqual([read.count('ada'), read.dump('ada')], [0, {seen: ['approval:s1:c1'], events: []}]);

  const after = createBadge();
  after.restore('ada', JSON.parse(JSON.stringify(before.dump('ada'))));
  assert.equal(after.count('ada'), 1, 'what was told and not looked at');
  // The feed is read before what the gate raises: what was looked at of the second list is still known.
  after.waiting('ada', ['approval:s1:c1', 'run:r1']);
  after.raised('ada', ['stop:1', 'stop:2']);
  assert.equal(after.count('ada'), 2, 'one new thing, and what was told');
  // Both lists were read: what no longer waits is forgotten, and counts when it comes back.
  after.waiting('ada', ['approval:s1:c1']);
  after.waiting('ada', ['approval:s1:c1', 'run:r1']);
  assert.equal(after.count('ada'), 3);

  // Their dsh is not running: nothing waits live, and what they looked at is kept for when it is back.
  const stopped = createBadge();
  stopped.restore('ada', {seen: ['approval:s1:c1'], events: []});
  stopped.away('ada');
  stopped.raised('ada', []);
  assert.equal(stopped.count('ada'), 0);
  stopped.seen('ada');
  stopped.waiting('ada', ['approval:s1:c1']);
  assert.equal(stopped.count('ada'), 0, 'looked at before the restart');

  // What does not look like a dump is left out, and the lists are bounded.
  const odd = createBadge({maxEvents: 2, maxSeen: 2});
  odd.restore('ada', {seen: ['a', 7, '', null, 'b', 'c', 'x'.repeat(201)], events: 'nope'});
  assert.deepEqual(odd.dump('ada'), {seen: ['b', 'c'], events: []});
  odd.restore('ada', null);
  assert.deepEqual(odd.dump('ada'), {seen: [], events: []});
  odd.waiting('ada', ['1', '2', '3']); odd.raised('ada', []); odd.seen('ada');
  assert.equal(odd.dump('ada').seen.length, 2);
});

test('the number is right after the gate restarts: what was looked at stays looked at, what was told stays told', async () => {
  const root = await mkdtemp(join(tmpdir(), 'push-badge-kept-'));
  try {
    const ada = {id: 1, login: 'Ada'}, bob = {id: 2, login: 'constructor'};
    let clock = Date.parse('2026-11-11T10:00:00Z'), raised = [];
    let feed = {pending: [{id: 'approval:s1:c1', kind: 'approval', title: 'Approval needed', sessionId: 's1'}], running: [{id: 's3', title: 'Long answer'}], runs: []};
    const phone = browser();
    const start = (running = true) => createPushGate({storagePath: join(root, 'auth', 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
      people: () => (running ? [{user: ada, feed: async () => feed}, {user: bob, feed: async () => ({pending: [{id: 'question:b:1'}]})}] : []),
      attention: async (login) => (login === 'Ada' ? raised : []), send: async () => 201});
    const first = start();
    await first.subscribe(ada, phone.subscription(), 'Phone');
    await first.tick();
    assert.deepEqual(await first.badge(ada), {count: 1});
    first.seen('ada');
    assert.deepEqual(await first.badge(ada), {count: 0});
    // Away: an answer is ready, and a command was stopped.
    clock += 60_000;
    feed = {...feed, running: []};
    raised = [{id: 'stop:1', title: 'The commands of a chat were stopped', message: 'Chat abc: memory.'}];
    await first.tick();
    assert.deepEqual(await first.badge(ada), {count: 2});
    assert.deepEqual(await first.badge(bob), {count: 1});
    await first.idle();
    first.dispose();

    // The file holds ids and tags, never a text, and only its owner may read it.
    const file = join(root, 'auth', 'badge.json'), kept = JSON.parse(await readFile(file, 'utf8'));
    assert.deepEqual(Object.keys(kept.people), ['ada']);
    assert.deepEqual([kept.people.ada.seen, kept.people.ada.events], [['approval:s1:c1'], ['answer:turn:s3']]);
    assert.doesNotMatch(JSON.stringify(kept), /Approval needed|Long answer|memory/);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.deepEqual((await readdir(join(root, 'auth'))).sort(), ['badge.json', 'inbox.json', 'push.json'], 'no temporary file is left');

    // Restarted, her dsh not started yet: what she was told still counts, the approval she looked at does not come back.
    const second = start(false);
    assert.deepEqual(await second.badge(ada), {count: 2});
    second.dispose();
    const third = start();
    assert.deepEqual(await third.badge(ada), {count: 2});
    await third.tick();
    assert.deepEqual(await third.badge(ada), {count: 2});
    // She looks: zero, and that is kept too, with what she was told still unread in her inbox.
    third.seen('ADA');
    assert.deepEqual(await third.badge(ada), {count: 0});
    assert.equal(third.inbox.list(ada).filter((entry) => !entry.read).length, 2);
    assert.equal(third.inbox.readAll(ada), 2);
    await third.idle();
    third.dispose();
    const fourth = start();
    assert.deepEqual(await fourth.badge(ada), {count: 0});
    assert.deepEqual(await fourth.badge(bob), {count: 1}, 'a login like something every object has');
    await fourth.idle();
    assert.deepEqual(Object.keys(JSON.parse(await readFile(file, 'utf8')).people), ['ada']);
    fourth.dispose();

    // A file that cannot be read starts again and does not stop the gate; a record nobody touched for a month is dropped.
    await writeFile(file, '{"people": [');
    const logged = [], broken = createPushGate({storagePath: join(root, 'auth', 'push.json'), subject: 'https://harness.example', everyMs: 0, log: (line) => logged.push(line)});
    assert.deepEqual(await broken.badge(ada), {count: 0});
    assert.match(logged.join('\n'), /could not be read/);
    await writeFile(file, JSON.stringify({version: 1, people: {ada: {seen: [], events: ['answer:turn:old'], at: new Date(clock - 31 * 86_400_000).toISOString()}, eve: {seen: [], events: ['answer:turn:new'], at: new Date(clock).toISOString()}}}));
    raised = [];
    const old = start(false);
    assert.deepEqual([await old.badge(ada), await old.badge({id: 3, login: 'eve'})], [{count: 0}, {count: 1}]);
  } finally { await rm(root, {recursive: true, force: true, maxRetries: 5}); }
});

test('the worker sets the number where the browser has one, and stays quiet where it has none', async () => {
  const run = async (navigator, payload) => {
    const handlers = {}, shown = [], waits = [];
    const self = {addEventListener: (name, handler) => { handlers[name] = handler; }, skipWaiting() {}, clients: {claim: async () => {}}, registration: {showNotification: async (title, options) => { shown.push({title, ...options}); }}, location: {origin: 'https://harness.example'}, navigator};
    new Function('self', WORKER)(self);
    handlers.push({data: {json: () => payload}, waitUntil: (promise) => waits.push(promise)});
    await Promise.all(waits);
    return shown;
  };
  const set = [];
  const withBadge = {setAppBadge: async (count) => { set.push(count); }, clearAppBadge: async () => { set.push('clear'); }};
  assert.equal((await run(withBadge, {title: 'Approval needed', badge: 3}))[0].title, 'Approval needed');
  await run(withBadge, {title: 'Summary', badge: 0});
  await run(withBadge, {title: 'Notifications are on'});
  await run(withBadge, {title: 'Odd', badge: '7'});
  assert.deepEqual(set, [3, 'clear']);
  // No Badging API (Firefox, a plain tab on a phone): the notice is shown all the same.
  assert.equal((await run({}, {title: 'Answer ready', badge: 2})).length, 1);
  assert.equal((await run(undefined, {title: 'Answer ready', badge: 2})).length, 1);
  // An API that refuses (no permission) does not stop the notice.
  assert.equal((await run({setAppBadge: async () => { throw new Error('denied'); }, clearAppBadge: async () => {}}, {title: 'Answer ready', badge: 2})).length, 1);
});

test('the inbox keeps what was told, with or without a device, in quiet hours too, and the unread count in the number', async () => {
  const root = await mkdtemp(join(tmpdir(), 'push-inbox-'));
  try {
    const ada = {id: 1, login: 'ada'}, bob = {id: 2, login: 'bob'}, cy = {id: 3, login: 'cy'}, calls = [];
    let clock = Date.parse('2026-11-11T10:00:00Z');
    const feeds = {ada: {pending: [], running: [], runs: []}, bob: {pending: [], running: [], runs: []}, cy: {pending: [], running: [], runs: []}};
    const make = () => createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
      people: () => [ada, bob, cy].map((user) => ({user, feed: async () => feeds[user.login]})),
      send: async (url, request) => { calls.push({url, ...request}); return url.includes('refused') ? 403 : 201; }});
    let gate = make();
    const phone = browser(), told = () => calls.map((call) => JSON.parse(decrypt(phone, call.body)));
    await gate.subscribe(ada, phone.subscription(), 'Phone');
    await gate.tick();
    assert.deepEqual([gate.inbox.list(ada), gate.inbox.list(bob)], [[], []], 'the first reading tells nothing');

    // Ada has a phone, Bob has no device at all, Cy has his page in front of him.
    const asks = (who) => ({pending: [{id: `approval:${who}:c1`, kind: 'approval', title: 'Approval needed: bash', message: 'deploy with API_KEY=sk-live-0123456789abcdef', sessionId: `s-${who}`}], running: [], runs: [{id: 'r1', name: 'Nightly', status: 'verified', createdAt: new Date(clock + 1000).toISOString()}]});
    for (const who of ['ada', 'bob', 'cy']) feeds[who] = {...asks(who), at: new Date(clock + 2000).toISOString()};
    for (const who of ['ada', 'bob', 'cy']) feeds[who] = {...feeds[who], runs: []};
    gate.seen('cy');
    clock += 20_000;
    await gate.tick();
    assert.equal(told().length, 1);
    const mine = gate.inbox.list(ada);
    assert.deepEqual(mine.map((entry) => [entry.kind, entry.title, entry.link, entry.read, entry.at]), [['approval', 'Approval needed: bash', '/#vx-open=s-ada', false, new Date(clock).toISOString()]]);
    assert.doesNotMatch(JSON.stringify(mine), /sk-live/, 'the text is redacted');
    assert.deepEqual(gate.inbox.list(bob).map((entry) => entry.link), ['/#vx-open=s-bob'], 'no device: kept all the same');
    assert.deepEqual(gate.inbox.list(cy), [], 'in front of him: nothing was told');
    assert.deepEqual([await gate.badge(ada), await gate.badge(bob), await gate.badge(cy)], [{count: 1}, {count: 1}, {count: 1}], 'what waits and its unread entry are one thing');

    // Ada looks at the app: the approval was looked at, and its entry, still unread on the inbox page, no longer counts.
    gate.seen('ada');
    assert.deepEqual(await gate.badge(ada), {count: 0});
    assert.deepEqual(gate.inbox.list(ada).map((entry) => entry.read), [false]);
    assert.equal(gate.inbox.read(ada, {kind: 'approval', tag: 'approval:ada:c1'}), 1);
    assert.deepEqual(await gate.badge(ada), {count: 0});
    assert.equal(gate.inbox.read(ada, {id: gate.inbox.list(bob)[0].id}), 0, 'never the entry of someone else');
    assert.deepEqual(await gate.badge(bob), {count: 1});

    // Quiet hours: nothing is pushed, the inbox has it. A kind turned off is not kept.
    await gate.setPrefs(ada, {quiet: {enabled: true, start: '09:00', end: '12:00', timeZone: 'UTC'}, events: {mission_done: false}});
    clock += 60_000;
    feeds.ada = {pending: feeds.ada.pending, running: [{id: 's9', title: 'Long answer'}], runs: [{id: 'r2', name: 'Weekly', status: 'running'}]};
    await gate.tick();
    clock += 20_000;
    feeds.ada = {pending: feeds.ada.pending, running: [], runs: [{id: 'r2', name: 'Weekly', status: 'verified'}]};
    await gate.tick();
    assert.equal(told().length, 1);
    assert.deepEqual(gate.inbox.list(ada).map((entry) => [entry.kind, entry.read]), [['answer', false], ['approval', true]], 'the mission that ended is a kind she turned off');
    assert.equal(gate.inbox.list(ada)[0].body, 'Long answer');
    assert.match(gate.inbox.list(ada)[1].body, /^deploy with API_KEY=\[/);
    assert.deepEqual(await gate.badge(ada), {count: 1});

    // What the gate says by itself is kept too, also when the push service refuses the device.
    await gate.subscribe(bob, {...browser().subscription(), endpoint: 'https://fcm.googleapis.com/send/refused'}, 'Old phone');
    assert.equal(await gate.notify(bob, {kind: 'weekly', title: 'Your week on the harness', body: '5 chats', tag: 'weekly:2026-11-09', panel: 'workbench'}), 0);
    assert.deepEqual(gate.inbox.list(bob).map((entry) => [entry.kind, entry.link]), [['weekly', '/#vx-panel=workbench'], ['approval', '/#vx-open=s-bob']]);
    assert.deepEqual(await gate.badge(bob), {count: 2});
    // A test notification is not kept.
    await gate.test(ada);
    assert.equal(gate.inbox.list(ada).length, 2);

    // A restart: the inbox and its unread count are as they were.
    await gate.idle();
    gate.dispose();
    gate = make();
    assert.deepEqual(gate.inbox.list(bob).map((entry) => [entry.kind, entry.read]), [['weekly', false], ['approval', false]]);
    assert.deepEqual(await gate.badge(bob), {count: 2});
    assert.equal(gate.inbox.readAll(bob), 2);
    assert.deepEqual(await gate.badge(bob), {count: 0});
    const file = await readFile(join(root, 'inbox.json'), 'utf8');
    assert.doesNotMatch(file, /sk-live|fcm\.googleapis|p256dh/);
  } finally { await rm(root, {recursive: true, force: true, maxRetries: 5}); }
});

test('what was told before the last look does not come back on the icon, across a restart too, and stays unread in the inbox', async () => {
  const root = await mkdtemp(join(tmpdir(), 'push-looked-'));
  try {
    const ada = {id: 1, login: 'ada'};
    let clock = Date.parse('2026-11-11T10:00:00Z'), feed = {pending: [], running: [], runs: []};
    const make = () => createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
      people: () => [{user: ada, feed: async () => ({...feed, at: new Date(clock).toISOString()})}], send: async () => 201});
    let gate = make();
    await gate.subscribe(ada, browser().subscription(), 'Phone');
    await gate.tick();
    // A reminder comes due with her page in front. She says Done on the page, keeps looking a moment, then leaves.
    gate.seen('ada');
    clock += 20_000;
    feed = {...feed, reminders: [{id: 'reminder:abc:1', sessionId: 's1', title: 'Reminder: Budget', message: 'Call back', dueAt: new Date(clock - 5000).toISOString()}]};
    await gate.tick();
    assert.deepEqual(await gate.badge(ada), {count: 1}, 'told, and not looked at yet');
    clock += 20_000; feed = {pending: [], running: [], runs: []};
    gate.seen('ada'); await gate.tick();
    for (const wait of [60_000, 3_600_000, 20 * 3_600_000]) { clock += wait; await gate.tick(); assert.deepEqual(await gate.badge(ada), {count: 0}, `${wait / 60_000} minutes after she left`); }
    assert.deepEqual(gate.inbox.list(ada).map((entry) => [entry.kind, entry.read]), [['reminder', false]], 'still unread on the inbox page');

    // An answer told while she was away counts until she looks, then no more: also after a restart.
    feed = {...feed, running: [{id: 's2', title: 'Long answer'}]};
    clock += 60_000; await gate.tick();
    feed = {...feed, running: []};
    clock += 60_000; await gate.tick();
    assert.deepEqual(await gate.badge(ada), {count: 1});
    await gate.idle(); gate.dispose(); gate = make();
    assert.deepEqual(await gate.badge(ada), {count: 1}, 'not looked at: it counts after a restart');
    clock += 60_000; gate.seen('ada');
    assert.deepEqual(await gate.badge(ada), {count: 0});
    await gate.idle();
    const kept = JSON.parse(await readFile(join(root, 'badge.json'), 'utf8')).people.ada;
    assert.equal(kept.looked, new Date(clock).toISOString(), 'the time of her last look is kept');
    // Looking again with nothing new told writes nothing more.
    clock += 20_000; gate.seen('ada'); await gate.idle();
    assert.equal(JSON.parse(await readFile(join(root, 'badge.json'), 'utf8')).people.ada.looked, kept.looked);
    gate.dispose(); gate = make();
    clock += 60_000; await gate.tick();
    assert.deepEqual(await gate.badge(ada), {count: 0}, 'looked at before the restart');
    assert.deepEqual(gate.inbox.list(ada).map((entry) => [entry.kind, entry.read]), [['answer', false], ['reminder', false]]);
    await gate.idle();
  } finally { await rm(root, {recursive: true, force: true, maxRetries: 5}); }
});

test('a notification opened from the device is marked read in the inbox, then its chat opens', async () => {
  const run = async (data, fetch) => {
    const handlers = {}, opened = [], waits = [];
    const self = {addEventListener: (name, handler) => { handlers[name] = handler; }, skipWaiting() {}, registration: {showNotification: async () => {}}, location: {origin: 'https://harness.example'},
      clients: {claim: async () => {}, matchAll: async () => [], openWindow: async (url) => { opened.push(url); }}};
    new Function('self', 'fetch', WORKER)(self, fetch);
    // What `push` puts on a notification is what `notificationclick` reads.
    let shown = null;
    self.registration.showNotification = async (title, options) => { shown = options; };
    handlers.push({data: {json: () => data}, waitUntil: (promise) => waits.push(promise)});
    await Promise.all(waits);
    handlers.notificationclick({notification: {close() {}, data: shown.data}, waitUntil: (promise) => waits.push(promise)});
    await Promise.all(waits);
    return opened;
  };
  const posts = [];
  const fetch = async (url, options) => { posts.push([url, options.method, options.headers['x-harness'], JSON.parse(options.body)]); return {ok: true}; };
  assert.deepEqual(await run({kind: 'approval', title: 'Approval needed', tag: 'approval:s1:c1', sessionId: 's1'}, fetch), ['/#vx-open=s1']);
  assert.deepEqual(posts, [['/__harness/api/inbox', 'POST', '1', {action: 'read', kind: 'approval', tag: 'approval:s1:c1'}]]);
  // A test notification has no kind: nothing to mark. A gate that does not answer does not stop the chat from opening.
  assert.deepEqual(await run({title: 'Notifications are on', tag: 'test'}, fetch), ['/']);
  assert.equal(posts.length, 1);
  assert.deepEqual(await run({kind: 'mission_done', title: 'Mission done', tag: 'run:r1', panel: 'missions'}, async () => { throw new Error('offline'); }), ['/#vx-panel=missions']);
});

test('a tap on a notification opens or focuses the app without waiting for the network', async () => {
  const tap = (pages, fetch) => {
    const handlers = {}, opened = [], focused = [], waits = [];
    const self = {addEventListener: (name, handler) => { handlers[name] = handler; }, skipWaiting() {}, registration: {}, location: {origin: 'https://harness.example'},
      clients: {claim: async () => {}, matchAll: async () => pages.map((url) => ({url, focus: async () => { focused.push(url); }, postMessage() {}})), openWindow: async (url) => { opened.push(url); }}};
    new Function('self', 'fetch', WORKER)(self, fetch);
    handlers.notificationclick({notification: {close() {}, data: {sessionId: 's1', kind: 'approval', tag: 'approval:s1:c1'}}, waitUntil: (promise) => waits.push(promise)});
    return {opened, focused, waits};
  };
  // The gate does not answer (a stalled connection): the request stays open.
  const asked = [];
  let answer;
  const stalled = (url, options) => { asked.push(options); return new Promise((resolve) => { answer = resolve; }); };
  const closed = tap([], stalled);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(closed.opened, ['/#vx-open=s1'], 'opened while the request is still on its way');
  assert.deepEqual([asked.length, asked[0].keepalive, asked[0].method], [1, true, 'POST'], 'asked once, in a way that outlives the worker');
  // The worker is kept alive for the request too, and a request that fails is not an error of the tap.
  let done = false;
  const all = Promise.all(closed.waits).then(() => { done = true; });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(done, false);
  answer({ok: true}); await all;
  // A page already open is brought to the front the same way.
  const open = tap(['https://harness.example/'], stalled);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual([open.focused, open.opened], [['https://harness.example/'], []]);
  answer({ok: true}); await Promise.all(open.waits);
  // A fetch that throws at once, or is refused: the app opens, and nothing is left unhandled.
  const thrown = tap([], () => { throw new Error('no network'); });
  await Promise.all(thrown.waits);
  assert.deepEqual(thrown.opened, ['/#vx-open=s1']);
});

test('more news than one reading tells: the rest is told at the next readings, each thing once, none dropped', () => {
  const at = '2026-11-12T08:00:00.000Z', later = (seconds) => new Date(Date.parse(at) + seconds * 1000).toISOString(), tags = (reading) => reading.notices.map((notice) => notice.tag);
  const quiet = {pending: [], running: [], runs: [], night: []};
  // Seven approvals at once (a mission that fans out): five now, two next, then nothing.
  const seven = [1, 2, 3, 4, 5, 6, 7].map((n) => ({id: `approval:s${n}:c1`, kind: 'approval', title: `Approval needed: step ${n}`, sessionId: `s${n}`}));
  const start = changes(null, {...quiet, at: later(-20)});
  const first = changes(start.snapshot, {...quiet, at, pending: seven}), second = changes(first.snapshot, {...quiet, at: later(20), pending: seven});
  assert.deepEqual([tags(first), tags(second)], [seven.slice(0, 5).map((item) => item.id), seven.slice(5).map((item) => item.id)]);
  assert.deepEqual(tags(changes(second.snapshot, {...quiet, at: later(40), pending: seven})), []);
  // One that was answered before its turn came is not told at all.
  assert.deepEqual(tags(changes(first.snapshot, {...quiet, at: later(20), pending: seven.slice(0, 6)})), ['approval:s6:c1']);

  // Every kind of news waits its turn: answers, missions that ended, the summary of the night.
  const working = {...quiet, at: later(-20), running: [1, 2, 3].map((n) => ({id: `c${n}`, title: `Chat ${n}`})), runs: [1, 2, 3].map((n) => ({id: `r${n}`, name: `Run ${n}`, status: 'running', createdAt: later(-60)}))};
  const before = changes(changes(null, working).snapshot, {...working, at: later(-10)});
  assert.deepEqual(before.notices, []);
  const ended = {...quiet, at, runs: [{id: 'r1', name: 'Run 1', status: 'verified', createdAt: later(-60)}, {id: 'r2', name: 'Run 2', status: 'failed', createdAt: later(-60)}, {id: 'r3', name: 'Run 3', status: 'waiting', createdAt: later(-60)}, {id: 'r4', name: 'Run 4', status: 'verified', createdAt: later(-5)}], night: [{id: 'night:2026-11-12', title: 'Night queue: 2 done', message: 'Two missions ran.'}]};
  const one = changes(before.snapshot, ended), two = changes(one.snapshot, {...ended, at: later(20)}), three = changes(two.snapshot, {...ended, at: later(40)});
  assert.deepEqual([tags(one), tags(two), tags(three)], [['turn:c1', 'turn:c2', 'turn:c3', 'run:r1', 'run:r2'], ['run:r3', 'run:r4', 'night:2026-11-12'], []]);
  assert.deepEqual(two.notices.map((notice) => notice.kind), ['mission_waiting', 'mission_done', 'night']);

  // With reminders in the same reading: they keep their places, and the news they push out follows.
  const due = [1, 2, 3].map((n) => ({id: `reminder:m${n}:1`, sessionId: 's1', title: 'Reminder: Budget', message: 'Call back', dueAt: at}));
  const mixed = changes(start.snapshot, {...quiet, at, pending: seven, reminders: due}), next = changes(mixed.snapshot, {...quiet, at: later(20), pending: seven, reminders: due}), last = changes(next.snapshot, {...quiet, at: later(40), pending: seven, reminders: due});
  assert.deepEqual([tags(mixed), tags(next), tags(last)], [
    ['reminder:m1:1', 'reminder:m2:1', 'approval:s1:c1', 'approval:s2:c1', 'approval:s3:c1'],
    ['reminder:m3:1', 'approval:s4:c1', 'approval:s5:c1', 'approval:s6:c1', 'approval:s7:c1'],
    [],
  ]);

  // What the gate raises by itself: three at a reading, the others at the next.
  const raised = [1, 2, 3, 4, 5].map((n) => ({id: `stop:${n}`, title: 'The commands of a chat were stopped', message: `Chat ${n}`}));
  const quietly = attentionChanges(undefined, []), a = attentionChanges(quietly.seen, raised), b = attentionChanges(a.seen, raised);
  assert.deepEqual([tags(a), tags(b), tags(attentionChanges(b.seen, raised))], [['stop:1', 'stop:2', 'stop:3'], ['stop:4', 'stop:5'], []]);
  // A thing named twice in one reading is told once, and not again at the next reading.
  const twice = [1, 1, 1, 1].map(() => ({id: 'stop:9', title: 'Stopped', message: 'Again'}));
  const c = attentionChanges(new Set(), twice);
  assert.deepEqual([tags(c), tags(attentionChanges(c.seen, twice))], [['stop:9'], []]);
  const same = {pending: [1, 2, 3, 4, 5, 6].map(() => ({id: 'p1', kind: 'approval', title: 'Allow', message: 'x', sessionId: 's'})), running: [], runs: []};
  const empty = changes(undefined, {pending: [], running: [], runs: []}), dup = changes(empty.snapshot, same);
  assert.deepEqual([tags(dup), tags(changes(dup.snapshot, same))], [["p1"], []]);
});

test('leaving the app clears the number without counting as a page in front: what comes just after is told', async () => {
  const root = await mkdtemp(join(tmpdir(), 'push-left-'));
  try {
    const ada = {id: 1, login: 'ada'}, calls = [];
    let clock = Date.parse('2026-11-11T10:00:00Z'), feed = {pending: [], running: [{id: 's1', title: 'Long answer'}], runs: []};
    const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
      people: () => [{user: ada, feed: async () => ({...feed, at: new Date(clock).toISOString()})}], send: async (url, request) => { calls.push(request); return 201; }});
    const phone = browser(), told = () => calls.map((call) => JSON.parse(decrypt(phone, call.body)).tag);
    await gate.subscribe(ada, phone.subscription(), 'Phone');
    // She asks something with her page in front (the page says so now and then), then locks the phone.
    gate.seen('ada');
    await gate.tick();
    // The page said "in front" five seconds before she left: that mark must not outlive the leave.
    clock += 60_000; gate.seen('ada'); clock += 5_000;
    gate.seen('ada', {away: true});
    // The answer is ready twenty seconds later: no page is in front, so her phone is told and her inbox keeps it.
    clock += 20_000; feed = {...feed, running: []};
    await gate.tick();
    assert.deepEqual(told(), ['turn:s1']);
    assert.deepEqual(gate.inbox.list(ada).map((entry) => entry.kind), ['answer']);
    assert.deepEqual(await gate.badge(ada), {count: 1});
    // Leaving did clear the number of what was there before, and kept the time of the look.
    clock += 60_000; gate.seen('ada', {away: true});
    assert.deepEqual(await gate.badge(ada), {count: 0});
    // With a page really in front, nothing is pushed for a moment, as before.
    feed = {...feed, running: [{id: 's2', title: 'Second'}]}; clock += 20_000; await gate.tick();
    gate.seen('ada'); clock += 20_000; feed = {...feed, running: []}; await gate.tick();
    assert.deepEqual(told(), ['turn:s1']);
    await gate.idle(); gate.dispose();
  } finally { await rm(root, {recursive: true, force: true, maxRetries: 5}); }
});

test('seven things wait at once: the phone and the inbox get five, then two, each once, and the number counts them all', async () => {
  const root = await mkdtemp(join(tmpdir(), 'push-cap-'));
  try {
    const ada = {id: 1, login: 'ada'}, calls = [];
    let clock = Date.parse('2026-11-11T10:00:00Z'), feed = {pending: [], running: [], runs: []}, raised = [];
    const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0, attention: async () => raised,
      people: () => [{user: ada, feed: async () => ({...feed, at: new Date(clock).toISOString()})}], send: async (url, request) => { calls.push(request); return 201; }});
    const phone = browser(), told = () => calls.map((call) => JSON.parse(decrypt(phone, call.body)).tag);
    await gate.subscribe(ada, phone.subscription(), 'Phone');
    await gate.tick();
    const seven = [1, 2, 3, 4, 5, 6, 7].map((n) => ({id: `approval:s${n}:c1`, kind: 'approval', title: `Approval needed: step ${n}`, message: 'bash', sessionId: `s${n}`}));
    feed = {...feed, pending: seven};
    clock += 20_000; await gate.tick();
    assert.deepEqual(told(), seven.slice(0, 5).map((item) => item.id));
    assert.equal(gate.inbox.list(ada).length, 5);
    assert.deepEqual(await gate.badge(ada), {count: 7}, 'the number counts what waits, told or not yet');
    clock += 20_000; await gate.tick();
    assert.deepEqual(told(), seven.map((item) => item.id));
    for (let i = 0; i < 3; i++) { clock += 20_000; await gate.tick(); }
    assert.deepEqual(told(), seven.map((item) => item.id), 'nothing is told twice');
    assert.deepEqual(gate.inbox.list(ada).map((entry) => entry.link).sort(), seven.map((item) => `/#vx-open=${item.sessionId}`));
    assert.deepEqual(await gate.badge(ada), {count: 7});
    // The same for what the gate raises by itself: three, then the rest.
    raised = [1, 2, 3, 4].map((n) => ({id: `stop:${n}`, title: 'The commands of a chat were stopped', message: `Chat ${n}`}));
    calls.length = 0;
    clock += 20_000; await gate.tick();
    assert.deepEqual(told(), ['stop:1', 'stop:2', 'stop:3']);
    clock += 20_000; await gate.tick(); clock += 20_000; await gate.tick();
    assert.deepEqual(told(), ['stop:1', 'stop:2', 'stop:3', 'stop:4']);
    await gate.idle(); gate.dispose();
  } finally { await rm(root, {recursive: true, force: true, maxRetries: 5}); }
});

test('what one reading left for later is named, and a first reading tells of it only what still waits', () => {
  const at = '2026-11-11T10:00:00.000Z', quiet = {pending: [], running: [], runs: [], at};
  const ask = (n) => ({id: `approval:s${n}:c1`, kind: 'approval', title: `Approval needed: step ${n}`, sessionId: `s${n}`});
  const start = changes(null, {...quiet, running: [{id: 'a1', title: 'Write the report'}], runs: [{id: 'r1', name: 'Nightly', status: 'running'}]});
  assert.deepEqual(start.left, []);
  // Five approvals take the five places: an answer, a run that ended and two more approvals wait their turn.
  const busy = {...quiet, pending: [1, 2, 3, 4, 5, 6, 7].map(ask), runs: [{id: 'r1', name: 'Nightly', status: 'failed'}, {id: 'r0', name: 'Old', status: 'verified'}]};
  const full = changes(start.snapshot, busy);
  assert.deepEqual(full.notices.map((notice) => notice.tag), [1, 2, 3, 4, 5].map((n) => `approval:s${n}:c1`));
  assert.deepEqual(full.left, ['approval:s6:c1', 'approval:s7:c1', 'turn:a1', 'run:r1']);
  // The gate restarts here. Without the tags, the first reading tells nothing (as before).
  assert.deepEqual(changes(null, busy).notices, []);
  // With them: what still waits is told, and nothing else (not the five told before, not the old run). One approval was answered meanwhile.
  const after = {...busy, pending: busy.pending.filter((item) => item.id !== 'approval:s6:c1')};
  const first = changes(null, after, {waited: full.left});
  assert.deepEqual(first.notices.map(({kind, tag, sessionId, panel}) => ({kind, tag, where: sessionId ?? panel})), [{kind: 'approval', tag: 'approval:s7:c1', where: 's7'}, {kind: 'answer', tag: 'turn:a1', where: 'a1'}, {kind: 'mission_failed', tag: 'run:r1', where: 'missions'}]);
  assert.deepEqual(first.left, []);
  // Once: the next reading is quiet, and so is a first reading with no tags kept.
  assert.deepEqual(changes(first.snapshot, after).notices, []);
  // A chat that is at work again has no answer ready, and a tag of something unknown tells nothing.
  assert.deepEqual(changes(null, {...after, running: [{id: 'a1', title: 'Write the report'}]}, {waited: ['turn:a1', 'run:gone', 'nope']}).notices, []);
  // More waits than one reading tells, after the restart too: five, and the others are left again.
  const many = {...quiet, pending: [1, 2, 3, 4, 5, 6, 7, 8].map(ask)};
  const cold = changes(null, many, {waited: many.pending.slice(1).map((item) => item.id)});
  assert.deepEqual([cold.notices.map((notice) => notice.tag), cold.left], [[2, 3, 4, 5, 6].map((n) => `approval:s${n}:c1`), ['approval:s7:c1', 'approval:s8:c1']]);
  assert.deepEqual(changes(cold.snapshot, many).notices.map((notice) => notice.tag), ['approval:s7:c1', 'approval:s8:c1']);
});

test('seven approvals wait and the gate restarts after the first five: the two others are still told, once', async () => {
  const root = await mkdtemp(join(tmpdir(), 'push-later-'));
  try {
    const ada = {id: 1, login: 'ada'}, calls = [];
    let clock = Date.parse('2026-11-11T10:00:00Z'), feed = {pending: [], running: [], runs: []};
    const make = () => createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
      people: () => [{user: ada, feed: async () => ({...feed, at: new Date(clock).toISOString()})}], send: async (url, request) => { calls.push(request); return 201; }});
    const phone = browser(), told = () => calls.map((call) => JSON.parse(decrypt(phone, call.body)).tag);
    let gate = make();
    await gate.subscribe(ada, phone.subscription(), 'Phone');
    await gate.tick();
    const seven = [1, 2, 3, 4, 5, 6, 7].map((n) => ({id: `approval:s${n}:c1`, kind: 'approval', title: `Approval needed: step ${n}`, message: 'bash', sessionId: `s${n}`}));
    feed = {...feed, pending: seven};
    clock += 20_000; await gate.tick();
    assert.deepEqual(told(), seven.slice(0, 5).map((item) => item.id));
    await gate.idle(); gate.dispose();
    // Tags are kept, each with its short title (see the test of the titles), and no other text.
    assert.deepEqual(JSON.parse(await readFile(join(root, 'later.json'), 'utf8')).people['1'].tags, ['approval:s6:c1', 'approval:s7:c1']);

    // The gate restarts. One of the two was answered meanwhile.
    gate = make();
    feed = {...feed, pending: seven.filter((item) => item.id !== 'approval:s6:c1')};
    clock += 60_000; await gate.tick();
    assert.deepEqual(told(), [...seven.slice(0, 5).map((item) => item.id), 'approval:s7:c1'], 'what still waits is told, and only that');
    assert.equal(gate.inbox.list(ada).length, 6);
    for (let i = 0; i < 2; i++) { clock += 20_000; await gate.tick(); }
    await gate.idle(); gate.dispose();
    assert.deepEqual(JSON.parse(await readFile(join(root, 'later.json'), 'utf8')).people, {}, 'nothing is left for later any more');
    // Another restart: nothing is told again.
    gate = make();
    clock += 60_000; await gate.tick(); clock += 20_000; await gate.tick();
    assert.equal(calls.length, 6);
    await gate.idle(); gate.dispose();
  } finally { await rm(root, {recursive: true, force: true, maxRetries: 5}); }
});

test('quiet for a while: nothing is pushed, the inbox and the number still get it, and one summary comes when it is over, across a restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'push-pause-'));
  try {
    const ada = {id: 7, login: 'ada'}, bob = {id: 8, login: 'bob'}, calls = [];
    let clock = Date.parse('2026-11-11T10:00:00Z'), feed = {pending: [], running: [{id: 's1', title: 'One'}, {id: 's2', title: 'Two'}, {id: 's3', title: 'Three'}], runs: []};
    const make = () => createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
      people: () => [{user: ada, feed: async () => ({...feed, at: new Date(clock).toISOString()})}], send: async (url, request) => { calls.push(request); return 201; }});
    const phone = browser(), told = () => calls.map((call) => JSON.parse(decrypt(phone, call.body)));
    let gate = make();
    await gate.subscribe(ada, phone.subscription(), 'Phone');
    await gate.tick();
    assert.deepEqual(await gate.inbox.quiet(ada), {until: null, hours: [1, 4, 8]});
    await assert.rejects(gate.inbox.setQuiet(ada, 24), /Choose 1, 4 or 8 hours of quiet\./);
    await assert.rejects(gate.inbox.setQuiet(ada, Infinity), /Choose/);
    assert.deepEqual(await gate.inbox.setQuiet(ada, 4), {until: '2026-11-11T14:00:00.000Z', hours: [1, 4, 8]});
    assert.equal((await gate.state(ada)).pause, '2026-11-11T14:00:00.000Z');
    assert.equal((await gate.inbox.quiet(bob)).until, null, 'the quiet of one person is theirs alone');

    // An answer comes: not pushed, kept in the inbox and counted on the icon.
    clock += 20 * 60_000; feed = {...feed, running: feed.running.slice(1)};
    assert.deepEqual(await gate.tick(), {sent: 0});
    assert.equal(calls.length, 0);
    assert.deepEqual(gate.inbox.list(ada).map((entry) => entry.title), ['Answer ready']);
    assert.deepEqual(await gate.badge(ada), {count: 1});
    // A test the person asks for is never held.
    assert.equal((await gate.test(ada)).sent, 1);
    calls.length = 0;
    await gate.idle(); gate.dispose();

    // The gate restarts in the middle of it: still quiet, until the same time.
    gate = make();
    assert.deepEqual(await gate.inbox.quiet(ada), {until: '2026-11-11T14:00:00.000Z', hours: [1, 4, 8]});
    await gate.tick();
    clock += 60 * 60_000; feed = {...feed, running: feed.running.slice(1)};
    assert.deepEqual(await gate.tick(), {sent: 0});
    clock = Date.parse('2026-11-11T13:59:40Z');
    assert.deepEqual(await gate.tick(), {sent: 0});
    assert.equal(calls.length, 0);
    assert.equal((await gate.state(ada)).held, 2);
    // The time is over: pushes resume by themselves, with one summary of what came meanwhile.
    clock = Date.parse('2026-11-11T14:00:00Z');
    assert.deepEqual(await gate.inbox.quiet(ada), {until: null, hours: [1, 4, 8]});
    assert.deepEqual(await gate.tick(), {sent: 1});
    assert.deepEqual(told(), [{kind: 'digest', title: '2 notifications while it was quiet', body: 'Latest: Answer ready · Answer ready', tag: 'digest', inbox: true, badge: 2}]);
    clock += 20_000; feed = {...feed, running: []};
    assert.deepEqual(await gate.tick(), {sent: 1});
    assert.deepEqual(told().map((notice) => notice.tag), ['digest', 'turn:s3'], 'what comes after is pushed as before');
    assert.equal(gate.inbox.list(ada).length, 3);

    // Quiet again, nothing comes, resumed now: no summary of nothing.
    calls.length = 0;
    await gate.inbox.setQuiet(ada, 8);
    clock += 60_000;
    assert.deepEqual(await gate.tick(), {sent: 0});
    assert.deepEqual(await gate.inbox.setQuiet(ada, 0), {until: null, hours: [1, 4, 8]});
    assert.deepEqual(await gate.tick(), {sent: 0});
    // Quiet, one thing comes, resumed now: it is told at the next reading, as itself.
    await gate.inbox.setQuiet(ada, 1);
    clock += 20_000; feed = {...feed, pending: [{id: 'question:s9:c1', kind: 'question', title: 'Question: Plan', sessionId: 's9'}]};
    assert.deepEqual(await gate.tick(), {sent: 0});
    await gate.inbox.setQuiet(ada, 0);
    assert.deepEqual(await gate.tick(), {sent: 1});
    assert.deepEqual(told().map(({title, body, sessionId}) => ({title, body, sessionId})), [{title: 'Question: Plan', body: 'Held while it was quiet.', sessionId: 's9'}]);
    await gate.idle(); gate.dispose();
  } finally { await rm(root, {recursive: true, force: true, maxRetries: 5}); }
});

test('a run that waits for Go again is told again, and a wait that ended without an answer is told', () => {
  const run = (id, status, more = {}) => ({id, name: `Run ${id}`, status, ...more});
  const feedOf = (at, ...runs) => ({at, pending: [], running: [], runs});
  const first = changes(null, feedOf('2026-11-11T10:00:00.000Z', run('r1', 'waiting', {waitId: 'stage@2026-11-11T09:59:50.000Z', waitTitle: 'Stage'}), run('r2', 'waiting', {waitId: 'a@1'}), run('r3', 'waiting', {waitId: 'a@1'}), run('r4', 'running'), run('old', 'cancelled', {expired: true})));
  assert.deepEqual(first.notices, [], 'a first reading tells nothing');
  // r1: Go, a short step, and it waits before another step, all within one reading. r2: nobody answered.
  // r3: the person said Stop. r4: it now waits for something else than Go (evidence to check).
  const next = changes(first.snapshot, feedOf('2026-11-11T10:00:20.000Z', run('r1', 'waiting', {waitId: 'publish@2026-11-11T10:00:12.000Z', waitTitle: 'Publish'}), run('r2', 'cancelled', {expired: true}), run('r3', 'cancelled'), run('r4', 'waiting'), run('old', 'cancelled', {expired: true})));
  assert.deepEqual(next.notices, [
    {kind: 'mission_waiting', title: 'A mission waits for you', body: 'Run r1: say Go or Stop before the step "Publish"', tag: 'run:r1', panel: 'missions', waitId: 'publish@2026-11-11T10:00:12.000Z'},
    {kind: 'mission_failed', title: 'A mission stopped: nobody said Go in time', body: 'Run r2', tag: 'run:r2', panel: 'missions'},
    {kind: 'mission_waiting', title: 'A mission waits for you', body: 'Run r4', tag: 'run:r4', panel: 'missions'},
  ]);
  // Each is told once, and the same wait read again is not news.
  const same = changes(next.snapshot, feedOf('2026-11-11T10:00:40.000Z', run('r1', 'waiting', {waitId: 'publish@2026-11-11T10:00:12.000Z'}), run('r2', 'cancelled', {expired: true}), run('r4', 'waiting')));
  assert.deepEqual(same.notices, []);
  // The same step asked again later (a new run of the wait) is another wait.
  assert.deepEqual(changes(same.snapshot, feedOf('2026-11-11T10:01:00.000Z', run('r1', 'waiting', {waitId: 'publish@2026-11-11T10:00:55.000Z'}))).notices.map((notice) => notice.waitId), ['publish@2026-11-11T10:00:55.000Z']);
  // A run that started, waited and ran out of time between two readings is told; an old one that comes back is not.
  const quick = changes(same.snapshot, feedOf('2026-11-11T10:01:00.000Z', run('new', 'cancelled', {expired: true, createdAt: '2026-11-11T10:00:45.000Z'}), run('back', 'cancelled', {expired: true, createdAt: '2026-11-10T08:00:00.000Z'})));
  assert.deepEqual(quick.notices.map((notice) => [notice.kind, notice.tag]), [['mission_failed', 'run:new']]);
  // When one reading has no place for it, the second wait is told by the next one, not lost.
  const busy = feedOf('2026-11-11T10:00:20.000Z', run('r1', 'waiting', {waitId: 'publish@2'}));
  busy.pending = Array.from({length: 5}, (_, i) => ({id: `approval:${i}`, kind: 'approval', sessionId: `s${i}`, title: 'Approval needed'}));
  const crowded = changes(first.snapshot, busy);
  assert.deepEqual(crowded.notices.map((notice) => notice.kind), Array(5).fill('approval'));
  assert.deepEqual(changes(crowded.snapshot, busy).notices.map((notice) => [notice.kind, notice.waitId]), [['mission_waiting', 'publish@2']]);
});

test('a notice that takes the place of an earlier one on the device alerts again: the second wait of a run is not silent', async () => {
  const handlers = {}, shown = [], waits = [];
  // As a browser does: `renotify` without a tag is a TypeError, and nothing would be shown.
  const showNotification = async (title, options) => { if (options.renotify && !options.tag) throw new TypeError('renotify needs a tag'); shown.push({title, ...options}); };
  const self = {addEventListener: (name, handler) => { handlers[name] = handler; }, skipWaiting() {}, clients: {claim: async () => {}}, registration: {showNotification}, location: {origin: 'https://harness.example'}};
  new Function('self', WORKER)(self);
  const push = (payload) => handlers.push({data: payload === undefined ? null : {json: () => payload}, waitUntil: (promise) => waits.push(promise)});
  push({title: 'A mission waits for you', body: 'Release: say Go or Stop before the step "Stage"', tag: 'run:r1', kind: 'mission_waiting'});
  push({title: 'A mission waits for you', body: 'Release: say Go or Stop before the step "Publish"', tag: 'run:r1', kind: 'mission_waiting'});
  // No tag in the notice, an empty one, or no data at all: the worker gives its own tag, so the option stays valid.
  push({title: 'Notifications are on'}); push({title: 'Odd', tag: ''}); push();
  await Promise.all(waits);
  assert.deepEqual(shown.map((notice) => [notice.tag, notice.renotify]), [['run:r1', true], ['run:r1', true], ['harness', true], ['harness', true], ['harness', true]]);
});

test('quiet asked again while the summary is on its way: what is held then is still summed up as held while it was quiet', async () => {
  const root = await mkdtemp(join(tmpdir(), 'push-pause-again-'));
  try {
    const ada = {id: 7, login: 'ada'}, calls = [];
    let clock = Date.parse('2026-11-11T10:00:00Z'), during = null;
    const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
      send: async (url, request) => { calls.push(request); const run = during; during = null; if (run) await run(); return 201; }});
    const phone = browser(), told = () => calls.map((call) => JSON.parse(decrypt(phone, call.body)));
    await gate.subscribe(ada, phone.subscription(), 'Phone');
    await gate.inbox.setQuiet(ada, 1);
    await gate.notify(ada, {kind: 'weekly', title: 'Your week', body: 'Three chats.', tag: 'week:1'});
    await gate.notify(ada, {kind: 'budget', title: 'Budget at 80%', body: '', tag: 'budget:1'});
    // The hour is over. While the push service takes the summary, she asks for another hour and something comes.
    clock += 3_600_000;
    during = async () => { await gate.inbox.setQuiet(ada, 1); await gate.notify(ada, {kind: 'budget', title: 'Budget at 100%', body: '', tag: 'budget:2'}); };
    assert.deepEqual(await gate.tick(), {sent: 1});
    assert.equal((await gate.state(ada)).held, 1, 'what came meanwhile waits for the next summary');
    clock += 3_600_000;
    assert.deepEqual(await gate.tick(), {sent: 1});
    assert.deepEqual(told().map(({title, body}) => ({title, body})), [{title: '2 notifications while it was quiet', body: 'Latest: Budget at 80% · Your week'}, {title: 'Budget at 100%', body: 'Held while it was quiet.'}]);
    clock += 20_000;
    assert.deepEqual(await gate.tick(), {sent: 0}, 'each summary once');
    await gate.idle(); gate.dispose();
  } finally { await rm(root, {recursive: true, force: true, maxRetries: 5}); }
});

test('what was left for later is kept per person, and a file that makes no sense tells nothing and stops nothing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'push-later-people-'));
  try {
    const ada = {id: 1, login: 'ada'}, bob = {id: 2, login: 'bob'}, eve = {login: 'constructor'}, sent = [];
    const asks = (who, count) => Array.from({length: count}, (_, i) => ({id: `approval:${who}${i + 1}:c1`, kind: 'approval', title: `Approval needed: ${who} ${i + 1}`, message: 'bash', sessionId: `${who}${i + 1}`}));
    let clock = Date.parse('2026-11-11T10:00:00Z'), feeds = {ada: [], bob: [], constructor: []}, running = [ada, bob, eve];
    const phones = new Map();
    const make = () => createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
      people: () => running.map((user) => ({user, feed: async () => ({pending: feeds[user.login], running: [], runs: [], at: new Date(clock).toISOString()})})),
      send: async (url, request) => { const [login, phone] = phones.get(url); sent.push(`${login}:${JSON.parse(decrypt(phone, request.body)).tag}`); return 201; }});
    let gate = make();
    for (const user of running) { const phone = browser(), subscription = phone.subscription(); phones.set(subscription.endpoint, [user.login, phone]); await gate.subscribe(user, subscription, 'Phone'); }
    await gate.tick();
    feeds = {ada: asks('a', 7), bob: asks('b', 6), constructor: asks('e', 6)};
    clock += 20_000; await gate.tick();
    assert.equal(sent.length, 15);
    await gate.idle(); gate.dispose();
    const file = join(root, 'later.json');
    assert.deepEqual(Object.fromEntries(Object.entries(JSON.parse(await readFile(file, 'utf8')).people).map(([key, record]) => [key, record.tags])), {1: ['approval:a6:c1', 'approval:a7:c1'], 2: ['approval:b6:c1'], constructor: ['approval:e6:c1']});
    assert.equal(Object.prototype.tags, undefined);

    // The gate restarts while only Bob's dsh is running: he is told his own, and what waits for the others stays kept.
    sent.length = 0; running = [bob];
    gate = make();
    clock += 60_000; await gate.tick();
    assert.deepEqual(sent, ['bob:approval:b6:c1']);
    clock += 20_000; await gate.tick(); await gate.idle();
    assert.deepEqual(Object.keys(JSON.parse(await readFile(file, 'utf8')).people).sort(), ['1', 'constructor']);
    // Ada and the third person come back later, with the gate still up: each hears what was left for them, once.
    sent.length = 0; running = [ada, bob, eve];
    clock += 3_600_000; await gate.tick();
    assert.deepEqual(sent.sort(), ['ada:approval:a6:c1', 'ada:approval:a7:c1', 'constructor:approval:e6:c1']);
    for (let i = 0; i < 2; i++) { clock += 20_000; await gate.tick(); }
    assert.equal(sent.length, 3);
    await gate.idle(); gate.dispose();
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).people, {});

    // A file that makes no sense: the gate starts, tells nothing from it, and keeps a sound one again.
    for (const text of ['', 'null', '[]', '"later"', '{"people":[]}', '{"people":"x"}', '{"people":{"1":null,"2":"x","constructor":7}}', '{"people":{"1":{"tags":"approval:a1:c1"},"2":{"tags":{"length":2}}}}', '{"people":{"1":{"tags":[null,7,"",{"a":1},["approval:a1:c1"]]}}}', '{"people":{"__proto__":{"tags":["approval:a1:c1"]}}}']) {
      await writeFile(file, text);
      sent.length = 0;
      gate = make();
      clock += 60_000; await gate.tick(); clock += 20_000; await gate.tick();
      assert.deepEqual(sent, [], text);
      await gate.idle(); gate.dispose();
    }
    // Tags only, bounded: a long list or a long tag in the file is cut when read, and what does not wait is told to nobody.
    await writeFile(file, JSON.stringify({people: {1: {tags: [...Array.from({length: 500}, (_, i) => `approval:gone${i}:c1`), 'approval:a1:c1']}, 2: {tags: ['approval:b1:c1', `approval:${'x'.repeat(300)}`]}}}));
    sent.length = 0;
    gate = make();
    clock += 60_000; await gate.tick();
    assert.deepEqual(sent, ['bob:approval:b1:c1'], 'the first fifty tags are read, the others are not');
    clock += 20_000; await gate.tick(); await gate.idle(); gate.dispose();
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).people, {});
  } finally { await rm(root, {recursive: true, force: true, maxRetries: 5}); }
});

test('quiet for a while beside quiet hours: one summary, when both are over, and Resume now does not end the quiet hours', async () => {
  const root = await mkdtemp(join(tmpdir(), 'push-pause-hours-'));
  try {
    const ada = {id: 7, login: 'ada'}, calls = [];
    let clock = Date.parse('2026-11-11T06:40:00Z');
    const make = () => createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0, send: async (url, request) => { calls.push(request); return 201; }});
    const phone = browser(), told = () => calls.map((call) => JSON.parse(decrypt(phone, call.body)));
    let gate = make();
    await gate.subscribe(ada, phone.subscription(), 'Phone');
    await gate.setPrefs(ada, {quiet: {enabled: true, start: '22:00', end: '07:00', timeZone: 'UTC'}});
    const tell = (n) => gate.notify(ada, {kind: 'budget', title: `Notice ${n}`, body: '', tag: `n:${n}`});
    assert.equal(await tell(1), 0);
    // Ten minutes before the quiet hours end she asks for one more hour.
    clock = Date.parse('2026-11-11T06:50:00Z');
    assert.equal((await gate.inbox.setQuiet(ada, 1)).until, '2026-11-11T07:50:00.000Z');
    assert.deepEqual([(await gate.state(ada)).quietNow, (await gate.state(ada)).pause, (await gate.state(ada)).held], [true, '2026-11-11T07:50:00.000Z', 1]);
    // 07:00: the quiet hours are over, her hour is not. Nothing is told, also across a restart.
    clock = Date.parse('2026-11-11T07:10:00Z');
    assert.deepEqual(await gate.tick(), {sent: 0});
    assert.equal(await tell(2), 0);
    await gate.idle(); gate.dispose();
    gate = make();
    assert.deepEqual(await gate.tick(), {sent: 0});
    // The gate is down when her hour ends: the first reading after it tells one summary, with no dsh running.
    await gate.idle(); gate.dispose();
    clock = Date.parse('2026-11-11T08:30:00Z');
    gate = make();
    assert.equal((await gate.inbox.quiet(ada)).until, null);
    assert.deepEqual(await gate.tick(), {sent: 1});
    assert.deepEqual(told(), [{kind: 'digest', title: '2 notifications while it was quiet', body: 'Latest: Notice 2 · Notice 1', tag: 'digest', inbox: true, badge: 2}]);
    for (let i = 0; i < 3; i++) { clock += 20_000; assert.deepEqual(await gate.tick(), {sent: 0}); }
    await gate.idle(); gate.dispose();
    gate = make();
    assert.deepEqual(await gate.tick(), {sent: 0}, 'not told again after another restart');
    assert.equal(await tell(3), 1, 'what comes after is pushed as before');

    // The other way round: quiet for 8 hours in the evening, resumed inside the quiet hours. The hours still hold.
    calls.length = 0;
    clock = Date.parse('2026-11-11T21:00:00Z');
    await gate.inbox.setQuiet(ada, 8);
    assert.equal(await tell(4), 0);
    clock = Date.parse('2026-11-11T23:00:00Z');
    assert.deepEqual(await gate.inbox.setQuiet(ada, 0), {until: null, hours: [1, 4, 8]});
    assert.deepEqual(await gate.tick(), {sent: 0});
    assert.equal(await tell(5), 0);
    assert.equal((await gate.state(ada)).held, 2);
    clock = Date.parse('2026-11-12T07:00:00Z');
    assert.deepEqual(await gate.tick(), {sent: 1});
    assert.equal(told().length, 1);
    assert.equal(told()[0].title, '2 notifications while it was quiet');
    await gate.idle(); gate.dispose();
  } finally { await rm(root, {recursive: true, force: true, maxRetries: 5}); }
});

test('a wait that ends with no answer: the entry "A mission waits for you" of that run is read when the stop is told, and the icon counts one thing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'push-wait-ended-'));
  try {
    const ada = {id: 1, login: 'ada'}, calls = [];
    let clock = Date.parse('2026-11-11T10:00:00Z');
    const run = (id, status, more = {}) => ({id, name: `Run ${id}`, status, createdAt: '2026-11-11T09:00:00.000Z', ...more});
    const feedOf = (...runs) => ({pending: [], running: [], runs, at: new Date(clock).toISOString()});
    let feed = feedOf(run('r1', 'running'), run('r3', 'running'));
    const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
      people: () => [{user: ada, feed: async () => feed}], send: async (url, request) => { calls.push({url, ...request}); return 201; }});
    const phone = browser(), told = () => calls.map((call) => JSON.parse(decrypt(phone, call.body)));
    await gate.subscribe(ada, phone.subscription(), 'Phone');
    await gate.tick();
    // Two runs wait for Go.
    clock += 20_000; feed = feedOf(run('r1', 'waiting', {waitId: 'publish@1', waitTitle: 'Publish'}), run('r3', 'waiting', {waitId: 'send@1'}));
    await gate.tick();
    const entries = () => gate.inbox.list(ada).map((entry) => [entry.kind, `run:${entry.body.match(/^Run (r\d)/)[1]}`, entry.read]);
    assert.deepEqual(entries(), [['mission_waiting', 'run:r3', false], ['mission_waiting', 'run:r1', false]]);
    assert.deepEqual(await gate.badge(ada), {count: 2});
    // Nobody answers r1 in time: it stops by itself. Two things are on the icon: that stop, and r3 that still waits.
    clock += 31 * 60_000; feed = feedOf(run('r1', 'cancelled', {expired: true}), run('r3', 'waiting', {waitId: 'send@1'}));
    await gate.tick();
    assert.deepEqual([told().at(-1).title, told().at(-1).tag, told().at(-1).badge], ['A mission stopped: nobody said Go in time', 'run:r1', 2]);
    // One unread entry for r1 (the stop), its wait is read. The entries of the other runs are as they were.
    assert.deepEqual(entries(), [['mission_failed', 'run:r1', false], ['mission_waiting', 'run:r3', false], ['mission_waiting', 'run:r1', true]]);
    assert.equal(gate.inbox.list(ada).filter((entry) => !entry.read && entry.body.startsWith('Run r1')).length, 1);
    assert.deepEqual(await gate.badge(ada), {count: 2});
    // Read again and again, nothing more is told and nothing else is marked.
    clock += 20_000; feed = {...feed, at: new Date(clock).toISOString()}; const before = calls.length;
    await gate.tick();
    assert.equal(calls.length, before); assert.equal(gate.inbox.list(ada).filter((entry) => !entry.read).length, 2);

    // A mission that failed for another reason leaves the entry of its wait alone (it was answered, or it says "over").
    clock += 20_000; feed = feedOf(run('r1', 'cancelled', {expired: true}), run('r3', 'failed'));
    await gate.tick();
    assert.deepEqual(entries().slice(0, 2), [['mission_failed', 'run:r3', false], ['mission_failed', 'run:r1', false]]);
    assert.deepEqual(entries().find(([kind, tag]) => kind === 'mission_waiting' && tag === 'run:r3'), ['mission_waiting', 'run:r3', false]);
    await gate.idle(); gate.dispose();
  } finally { await rm(root, {recursive: true, force: true, maxRetries: 5}); }
});

test('an answer left for later keeps the title of its chat across a restart, bounded, and an old file with tags only still loads', async () => {
  const root = await mkdtemp(join(tmpdir(), 'push-later-title-'));
  try {
    const ada = {id: 1, login: 'ada'}, calls = [], file = join(root, 'later.json');
    const long = `Write the report ${'x'.repeat(300)}`;
    let clock = Date.parse('2026-11-11T10:00:00Z'), feed = {pending: [], running: [{id: 'a1', title: 'Write the report'}, {id: 'a2', title: long}], runs: []};
    const make = () => createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
      people: () => [{user: ada, feed: async () => ({...feed, at: new Date(clock).toISOString()})}], send: async (url, request) => { calls.push(request); return 201; }});
    const phone = browser(), told = () => calls.map((call) => JSON.parse(decrypt(phone, call.body))).map(({title, body, tag, sessionId}) => ({title, body, tag, sessionId}));
    let gate = make();
    await gate.subscribe(ada, phone.subscription(), 'Phone');
    await gate.tick();
    // Both chats finish in the reading where five approvals take the five places.
    const five = [1, 2, 3, 4, 5].map((n) => ({id: `approval:s${n}:c1`, kind: 'approval', title: `Approval needed: step ${n}`, message: 'rm -rf build', sessionId: `s${n}`}));
    feed = {pending: five, running: [], runs: []};
    clock += 20_000; await gate.tick(); await gate.idle(); gate.dispose();
    assert.equal(calls.length, 5);
    const kept = JSON.parse(await readFile(file, 'utf8')).people['1'];
    assert.deepEqual(kept.tags, ['turn:a1', 'turn:a2']);
    assert.equal(kept.titles[0], 'Write the report');
    assert.equal(kept.titles[1].length, 90, 'a long title is cut');
    assert.deepEqual(Object.keys(kept).sort(), ['at', 'tags', 'titles'], 'a tag and a title, nothing else of the chat');
    assert.doesNotMatch(JSON.stringify(kept), /rm -rf/);

    // The gate restarts: "Answer ready" still says which chat.
    calls.length = 0;
    gate = make();
    clock += 60_000; await gate.tick();
    assert.deepEqual(told(), [{title: 'Answer ready', body: 'Write the report', tag: 'turn:a1', sessionId: 'a1'}, {title: 'Answer ready', body: kept.titles[1], tag: 'turn:a2', sessionId: 'a2'}]);
    clock += 20_000; await gate.tick(); await gate.idle(); gate.dispose();
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).people, {});
    assert.equal(calls.length, 2, 'told once');

    // A file written before titles were kept (tags only), and one whose titles make no sense: the answers are still told.
    for (const record of [{tags: ['turn:a1']}, {tags: ['turn:a1'], titles: 'nope'}, {tags: ['turn:a1'], titles: [{}]}]) {
      calls.length = 0;
      await writeFile(file, JSON.stringify({version: 1, people: {1: {...record, at: new Date(clock).toISOString()}}}));
      gate = make();
      clock += 60_000; await gate.tick(); await gate.idle(); gate.dispose();
      assert.deepEqual(told(), [{title: 'Answer ready', body: '', tag: 'turn:a1', sessionId: 'a1'}]);
    }
  } finally { await rm(root, {recursive: true, force: true, maxRetries: 5}); }
});

test('what changes leaves for later carries a title per tag, and takes it back on a first reading', () => {
  const at = '2026-11-11T10:00:00.000Z', ask = (n) => ({id: `approval:s${n}:c1`, kind: 'approval', title: `Approval needed: step ${n}`, sessionId: `s${n}`});
  const start = changes(null, {pending: [], running: [{id: 'a1', title: 'Write the report'}], runs: [], at});
  assert.deepEqual(start.later, []);
  const busy = {pending: [1, 2, 3, 4, 5, 6].map(ask), running: [], runs: [], at};
  const full = changes(start.snapshot, busy);
  assert.deepEqual(full.later, [{tag: 'approval:s6:c1', title: 'Approval needed: step 6'}, {tag: 'turn:a1', title: 'Write the report'}]);
  assert.deepEqual(full.left, full.later.map((item) => item.tag));
  const first = changes(null, {...busy, pending: []}, {waited: full.later});
  assert.deepEqual(first.notices.map(({title, body, tag}) => ({title, body, tag})), [{title: 'Answer ready', body: 'Write the report', tag: 'turn:a1'}]);
  // Tags alone, as an old file gives them, still tell it.
  assert.deepEqual(changes(null, {...busy, pending: []}, {waited: ['turn:a1']}).notices.map(({title, body}) => ({title, body})), [{title: 'Answer ready', body: ''}]);
});

test('a tap on a summary: of one held notice, that one is read in the inbox and its chat opens; of several, the inbox opens and nothing is read', async () => {
  const root = await mkdtemp(join(tmpdir(), 'push-digest-tap-'));
  try {
    const ada = {id: 7, login: 'ada'}, calls = [];
    let clock = Date.parse('2026-11-11T10:00:00Z');
    const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0, send: async (url, request) => { calls.push(request); return 201; }});
    const phone = browser(), last = () => JSON.parse(decrypt(phone, calls.at(-1).body));
    await gate.subscribe(ada, phone.subscription(), 'Phone');
    // The worker of the phone, with the gate behind its fetch.
    const tap = async (notice) => {
      const handlers = {}, opened = [], waits = [], posts = [];
      let shown = null;
      const self = {addEventListener: (name, handler) => { handlers[name] = handler; }, skipWaiting() {}, registration: {showNotification: async (title, options) => { shown = options; }}, location: {origin: 'https://harness.example'},
        clients: {claim: async () => {}, matchAll: async () => [{url: 'https://harness.example/', focus: async () => { opened.push('focused'); }, postMessage: (message) => opened.push(message)}], openWindow: async (url) => { opened.push(url); }}};
      const fetch = async (url, options) => { const body = JSON.parse(options.body); posts.push(body); gate.inbox.read(ada, {kind: body.kind, tag: body.tag}); return {ok: true}; };
      new Function('self', 'fetch', WORKER)(self, fetch);
      handlers.push({data: {json: () => notice}, waitUntil: (promise) => waits.push(promise)});
      await Promise.all(waits);
      handlers.notificationclick({notification: {close() {}, data: shown.data}, waitUntil: (promise) => waits.push(promise)});
      await Promise.all(waits);
      return {opened, posts};
    };
    const unread = () => gate.inbox.list(ada).filter((entry) => !entry.read).map((entry) => entry.title);

    // One notice held while it was quiet: the summary is that notice.
    await gate.inbox.setQuiet(ada, 1);
    assert.equal(await gate.notify(ada, {kind: 'answer', title: 'Answer ready', body: 'Write the report', tag: 'turn:s1', sessionId: 's1'}), 0);
    clock += 3_600_000 + 1000;
    assert.deepEqual(await gate.tick(), {sent: 1});
    assert.deepEqual(last(), {kind: 'digest', title: 'Answer ready', body: 'Held while it was quiet.', tag: 'digest', sessionId: 's1', of: {kind: 'answer', tag: 'turn:s1'}, badge: 1});
    assert.deepEqual(unread(), ['Answer ready']);
    const one = await tap(last());
    assert.deepEqual(one.posts, [{action: 'read', kind: 'answer', tag: 'turn:s1'}]);
    assert.deepEqual(one.opened, ['focused', {type: 'vx-open', sessionId: 's1', panel: null}]);
    assert.deepEqual(unread(), [], 'the entry of the held notice is read');
    assert.deepEqual(await gate.badge(ada), {count: 0});

    // Three held: the summary stands for none of them.
    await gate.inbox.setQuiet(ada, 1);
    for (const n of [1, 2, 3]) await gate.notify(ada, {kind: 'answer', title: `Answer ${n}`, body: '', tag: `turn:t${n}`, sessionId: `t${n}`});
    clock += 3_600_000 + 1000;
    assert.deepEqual(await gate.tick(), {sent: 1});
    assert.equal(last().title, '3 notifications while it was quiet');
    const several = await tap(last());
    assert.deepEqual([several.posts, several.opened], [[], ['/__harness/inbox']]);
    assert.deepEqual(unread(), ['Answer 3', 'Answer 2', 'Answer 1']);
    // A summary of one from before this (it names no notice): its place opens, nothing is read.
    assert.deepEqual(await tap({kind: 'digest', title: 'Mission done', body: 'Held during your quiet hours.', tag: 'digest', panel: 'missions'}), {opened: ['focused', {type: 'vx-open', sessionId: null, panel: 'missions'}], posts: []});
    await gate.idle(); gate.dispose();
  } finally { await rm(root, {recursive: true, force: true, maxRetries: 5}); }
});

test('an open tab is told of quiet for a while: quietNow, and how long it still lasts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'push-pause-tab-'));
  try {
    const ada = {id: 7, login: 'ada'};
    let clock = Date.parse('2026-11-11T10:00:00Z');
    const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0});
    const tab = async () => { const {quietNow, pause, pauseMs} = await gate.state(ada); return {quietNow, pause, pauseMs}; };
    assert.deepEqual(await tab(), {quietNow: false, pause: null, pauseMs: 0});
    await gate.inbox.setQuiet(ada, 1);
    assert.deepEqual(await tab(), {quietNow: true, pause: '2026-11-11T11:00:00.000Z', pauseMs: 3_600_000});
    clock += 45 * 60_000;
    assert.deepEqual(await tab(), {quietNow: true, pause: '2026-11-11T11:00:00.000Z', pauseMs: 900_000});
    // Over by itself, and Resume now.
    clock += 15 * 60_000;
    assert.deepEqual(await tab(), {quietNow: false, pause: null, pauseMs: 0});
    await gate.inbox.setQuiet(ada, 4); await gate.inbox.setQuiet(ada, 0);
    assert.deepEqual(await tab(), {quietNow: false, pause: null, pauseMs: 0});
    // Quiet hours alone are quiet too, with no time left to count.
    await gate.setPrefs(ada, {quiet: {enabled: true, start: '09:00', end: '13:00', timeZone: 'UTC'}});
    assert.deepEqual(await tab(), {quietNow: true, pause: null, pauseMs: 0});
    await gate.idle(); gate.dispose();
  } finally { await rm(root, {recursive: true, force: true, maxRetries: 5}); }
});

test('titles left for later stay with their own tag when the file has entries that make no sense, and a title is cut and stays plain text', async () => {
  const root = await mkdtemp(join(tmpdir(), 'push-later-step-'));
  try {
    const ada = {id: 1, login: 'ada'}, calls = [], file = join(root, 'later.json');
    let clock = Date.parse('2026-11-11T10:00:00Z');
    const make = () => createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
      people: () => [{user: ada, feed: async () => ({pending: [], running: [], runs: [], at: new Date(clock).toISOString()})}], send: async (url, request) => { calls.push(request); return 201; }});
    const phone = browser(), told = () => calls.map((call) => JSON.parse(decrypt(phone, call.body))).map(({body, tag}) => ({body, tag}));
    let gate = make();
    await gate.subscribe(ada, phone.subscription(), 'Phone'); await gate.idle(); gate.dispose();
    const restart = async (record) => {
      calls.length = 0;
      await writeFile(file, JSON.stringify({version: 1, people: {1: {...record, at: new Date(clock).toISOString()}}}));
      gate = make();
      clock += 60_000; await gate.tick(); await gate.idle();
      const list = gate.inbox.list(ada); gate.dispose();
      return list;
    };
    // Tags that are no tag (a number, an empty text, one that is too long) are left out, and each title that stays is the one of its tag.
    await restart({tags: [5, '', `turn:${'z'.repeat(300)}`, 'turn:a1', 'turn:a2'], titles: ['five', 'empty', 'long', 'Chat one']});
    assert.deepEqual(told(), [{body: 'Chat one', tag: 'turn:a1'}, {body: '', tag: 'turn:a2'}]);
    // More titles than tags: the extra ones name nothing.
    await restart({tags: ['turn:a3'], titles: ['Chat three', 'Nobody', 'Nobody else']});
    assert.deepEqual(told(), [{body: 'Chat three', tag: 'turn:a3'}]);
    // A title of 10 000 characters is cut, and line breaks become spaces.
    await restart({tags: ['turn:a4'], titles: [`First line\r\nsecond ${'y'.repeat(10_000)}`]});
    assert.equal(told()[0].body.length, 90);
    assert.match(told()[0].body, /^First line second y+…$/);
    // Markup in a title is text in the push, and text on the inbox page.
    const list = await restart({tags: ['turn:a5'], titles: ['<img src=x onerror=alert(1)> & "quotes"']});
    assert.deepEqual(told(), [{body: '<img src=x onerror=alert(1)> & "quotes"', tag: 'turn:a5'}]);
    const html = inboxPage({items: list});
    assert.doesNotMatch(html, /<img src=x/);
    assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt; &amp; /);
    // Each was told once, and nothing is left in the file.
    calls.length = 0; gate = make(); clock += 60_000; await gate.tick(); await gate.idle(); gate.dispose();
    assert.equal(calls.length, 0);
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).people, {});
  } finally { await rm(root, {recursive: true, force: true, maxRetries: 5}); }
});

test('a summary of one tapped when the gate refuses, the network is away or the summary names its notice badly: its place still opens', async () => {
  const tap = async (notice, fetch) => {
    const handlers = {}, opened = [], waits = [];
    let shown = null;
    const self = {addEventListener: (name, handler) => { handlers[name] = handler; }, skipWaiting() {}, registration: {showNotification: async (title, options) => { shown = options; }}, location: {origin: 'https://harness.example'},
      clients: {claim: async () => {}, matchAll: async () => [], openWindow: async (url) => { opened.push(url); }}};
    new Function('self', 'fetch', WORKER)(self, fetch);
    handlers.push({data: {json: () => notice}, waitUntil: (promise) => waits.push(promise)});
    await Promise.all(waits);
    handlers.notificationclick({notification: {close() {}, data: shown.data}, waitUntil: (promise) => waits.push(promise)});
    await Promise.all(waits);
    return opened;
  };
  const one = {kind: 'digest', title: 'Answer ready', body: 'Held while it was quiet.', tag: 'digest', sessionId: 's1', of: {kind: 'answer', tag: 'turn:s1'}};
  const posts = [], refused = async (url, options) => { posts.push(JSON.parse(options.body)); return {ok: false, status: 401}; };
  // Signed out: the gate answers 401. The chat is opened all the same (the gate asks for sign-in there).
  assert.deepEqual(await tap(one, refused), ['/#vx-open=s1']);
  assert.deepEqual(posts, [{action: 'read', kind: 'answer', tag: 'turn:s1'}]);
  // No network: a fetch that rejects, or throws at once.
  assert.deepEqual(await tap(one, async () => { throw new Error('offline'); }), ['/#vx-open=s1']);
  assert.deepEqual(await tap(one, () => { throw new Error('offline'); }), ['/#vx-open=s1']);
  // A summary that names its notice badly asks nothing of the gate, and opens its place.
  posts.length = 0;
  for (const of of ['answer', {kind: 'answer'}, {tag: 'turn:s1'}, [], 7, null]) assert.deepEqual(await tap({...one, of, sessionId: undefined, panel: 'missions'}, refused), ['/#vx-panel=missions']);
  assert.deepEqual(posts, []);
  // A summary of several while signed out or with no network: the inbox is opened, nothing is asked.
  assert.deepEqual(await tap({kind: 'digest', title: '2 notifications while it was quiet', body: 'Latest: A · B', tag: 'digest', inbox: true, of: {kind: 'answer', tag: 'turn:s1'}}, async () => { throw new Error('offline'); }), ['/__harness/inbox']);
});

test('what a tapped summary reads: only an entry of the person who is signed in, and nothing when it was read already, is gone, or was held before notices were named', async () => {
  const root = await mkdtemp(join(tmpdir(), 'push-digest-of-'));
  try {
    const ada = {id: 7, login: 'ada'}, bob = {id: 8, login: 'bob'}, calls = [], file = join(root, 'push.json');
    let clock = Date.parse('2026-11-11T10:00:00Z');
    const make = () => createPushGate({storagePath: file, subject: 'https://harness.example', now: () => clock, everyMs: 0, send: async (url, request) => { calls.push(request); return 201; }});
    let gate = make();
    const phone = browser(), last = () => JSON.parse(decrypt(phone, calls.at(-1).body));
    await gate.subscribe(ada, phone.subscription(), 'Phone');
    const unread = (user) => gate.inbox.list(user).filter((entry) => !entry.read).map((entry) => entry.title);
    // Both were told of the same week (the same kind and tag); hers was held while it was quiet.
    const week = {kind: 'weekly', title: 'Your week on the harness', body: '3 chats', tag: 'weekly:2026-11-09', panel: 'workbench'};
    await gate.notify(bob, week);
    await gate.inbox.setQuiet(ada, 1);
    await gate.notify(ada, week);
    clock += 3_600_000 + 1000;
    assert.deepEqual(await gate.tick(), {sent: 1});
    const {of} = last();
    assert.deepEqual(of, {kind: 'weekly', tag: 'weekly:2026-11-09'});
    // The gate reads for whoever asks, by their session: her summary names no person, and his reading leaves her entry as it is.
    assert.equal(gate.inbox.read(bob, of), 1);
    assert.deepEqual([unread(ada), unread(bob)], [['Your week on the harness'], []]);
    // Read already (twice the same tap), then no longer kept (14 days later): nothing changes and nothing fails.
    assert.equal(gate.inbox.read(ada, of), 1);
    assert.equal(gate.inbox.read(ada, of), 0);
    clock += 15 * 86_400_000;
    assert.equal(gate.inbox.read(ada, of), 0);
    assert.deepEqual(gate.inbox.list(ada), []);
    await gate.idle(); gate.dispose();

    // push.json as round 7 wrote it: what was held has a title and a place, no kind and no tag.
    const data = JSON.parse(await readFile(file, 'utf8'));
    data.people['7'].held = {count: 1, pause: true, items: [{title: 'Answer ready', at: new Date(clock).toISOString(), sessionId: 's9'}]};
    await writeFile(file, JSON.stringify(data));
    gate = make();
    assert.equal((await gate.state(ada)).held, 1);
    assert.deepEqual(await gate.tick(), {sent: 1});
    assert.deepEqual(last(), {kind: 'digest', title: 'Answer ready', body: 'Held while it was quiet.', tag: 'digest', sessionId: 's9'});
    assert.equal((await gate.state(ada)).held, 0);
    await gate.idle(); gate.dispose();
  } finally { await rm(root, {recursive: true, force: true, maxRetries: 5}); }
});
