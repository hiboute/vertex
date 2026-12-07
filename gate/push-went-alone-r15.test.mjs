// When the limit of a wait passes and its step starts by itself (Go by default, missions/wait.js),
// the person is told so: a notification and an entry of their inbox, under the rules of the others.
import assert from 'node:assert/strict';
import {createECDH, randomBytes} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {WENT_ALONE, WORKER, changes, createPushGate, decrypt} from './push.mjs';
import {createWaits} from './waits.mjs';

const T0 = Date.parse('2026-11-11T10:00:00Z'), iso = (ms) => new Date(ms).toISOString();
const UNTIL = T0 + 30 * 60_000;
const run = (id, status, more = {}) => ({id, name: `Run ${id}`, status, createdAt: iso(T0 - 3_600_000), ...more});
const waiting = (id, more = {}) => run(id, 'waiting', {waitId: 'publish@1', waitTitle: 'Publish', waitUntil: iso(UNTIL), waitDefault: 'go', ...more});
const feedOf = (at, ...runs) => ({pending: [], running: [], runs, at: iso(at)});
const browser = () => {
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const auth = randomBytes(16).toString('base64url');
  return {ecdh, auth, subscription: () => ({endpoint: `https://fcm.googleapis.com/send/${randomBytes(8).toString('hex')}`, keys: {p256dh: ecdh.getPublicKey().toString('base64url'), auth}})};
};

test('a step that started by itself is told once, and only when the limit passed with nobody answering', () => {
  const read = (...feeds) => { let before, out; for (const feed of feeds) { out = changes(before, feed); before = out.snapshot; } return out; };
  const open = [feedOf(T0, run('r1', 'running')), feedOf(T0 + 20_000, waiting('r1'))];
  const told = read(...open, feedOf(UNTIL + 5_000, run('r1', 'running')));
  assert.deepEqual(told.notices, [{kind: 'mission_waiting', title: 'A mission step started by itself', body: 'Run r1: nobody answered in time, so the step "Publish" started (Go by default).', tag: 'went:r1', panel: 'missions', closes: 'run:r1', closesWait: 'publish@1', confirm: {runId: 'r1', waitId: 'publish@1', until: UNTIL, title: 'Publish'}}]);
  assert.deepEqual(changes(told.snapshot, feedOf(UNTIL + 25_000, run('r1', 'running'))).notices, [], 'once');
  // The run already ended when it is read: both are told, each under its own tag.
  assert.deepEqual(read(...open, feedOf(UNTIL + 5_000, run('r1', 'verified'))).notices.map((notice) => [notice.title, notice.tag]), [['A mission step started by itself', 'went:r1'], ['Mission done', 'run:r1']]);
  // So is a second wait of the same run.
  assert.deepEqual(read(...open, feedOf(UNTIL + 5_000, waiting('r1', {waitId: 'deploy@2', waitTitle: 'Deploy', waitUntil: iso(UNTIL + 3_600_000)}))).notices.map((notice) => notice.tag), ['went:r1', 'run:r1']);
  // A step with no title.
  assert.equal(read(feedOf(T0, run('r1', 'running')), feedOf(T0 + 20_000, waiting('r1', {waitTitle: undefined})), feedOf(UNTIL + 5_000, run('r1', 'running'))).notices[0].body, 'Run r1: nobody answered in time, so the step started (Go by default).');

  // The person said Go before the limit: nothing started by itself.
  assert.deepEqual(read(...open, feedOf(T0 + 60_000, run('r1', 'running'))).notices, []);
  // Still waiting after the limit (the runner has not looked yet): nothing yet, and told once it started.
  const late = read(...open, feedOf(UNTIL + 5_000, waiting('r1')));
  assert.deepEqual(late.notices, []);
  assert.deepEqual(changes(late.snapshot, feedOf(UNTIL + 25_000, run('r1', 'queued'))).notices.map((notice) => notice.tag), ['went:r1']);
  // Stop was said, or the default of the wait is Stop (the run ends: told as before), or the wait has no limit.
  assert.deepEqual(read(...open, feedOf(UNTIL + 5_000, run('r1', 'cancelled'))).notices, []);
  assert.deepEqual(read(open[0], feedOf(T0 + 20_000, waiting('r1', {waitDefault: 'stop'})), feedOf(UNTIL + 5_000, run('r1', 'cancelled', {expired: true}))).notices.map((notice) => notice.title), ['A mission stopped: nobody said Go in time']);
  assert.deepEqual(read(open[0], feedOf(T0 + 20_000, waiting('r1', {waitUntil: undefined, waitDefault: undefined})), feedOf(UNTIL + 5_000, run('r1', 'running'))).notices, []);
  // A first reading (the gate restarted) knows of no wait: nothing is made up.
  assert.deepEqual(read(feedOf(UNTIL + 5_000, run('r1', 'running'))).notices, []);
  assert.doesNotMatch(told.notices[0].title + told.notices[0].body, /\u2014/);
  assert.equal(told.notices[0].title, WENT_ALONE);
});

test('the person gets a notification and an inbox entry, quiet hours hold the push, and a choice turned off tells nothing', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'push-went-alone-'));
  let clock = T0;
  const ada = {id: 1, login: 'ada'}, bob = {id: 2, login: 'bob'}, cy = {id: 3, login: 'cy'}, calls = [], asked = [];
  const feeds = {ada: feedOf(T0, run('r1', 'running')), bob: feedOf(T0, run('r1', 'running')), cy: feedOf(T0, run('r1', 'running'))};
  const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
    send: async (url, request) => { calls.push({url, ...request}); return 201; },
    wentAlone: async (user, wait) => { asked.push([user.login, wait]); return true; },
    people: () => [ada, bob, cy].map((user) => ({user, feed: async () => feeds[user.login]}))});
  t.after(async () => { await gate.idle(); gate.dispose(); await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  const phone = browser(), tablet = browser();
  const sub = phone.subscription();
  await gate.subscribe(ada, sub, 'Phone');
  await gate.subscribe(bob, tablet.subscription(), 'Tablet');
  await gate.subscribe(cy, browser().subscription(), 'Laptop');
  // Bob is in his quiet hours all day; Cy does not want to hear of missions that need a decision.
  await gate.setPrefs(bob, {quiet: {enabled: true, start: '00:00', end: '23:59', timeZone: 'UTC'}});
  await gate.setPrefs(cy, {events: {mission_waiting: false}});
  const entries = (user) => gate.inbox.list(user).map((entry) => `${entry.title} | ${entry.read ? 'read' : 'unread'}`).sort();
  const all = (make) => { for (const name of Object.keys(feeds)) feeds[name] = make(); };

  await gate.tick();
  clock += 20_000; all(() => feedOf(clock, waiting('r1')));
  await gate.tick();
  assert.deepEqual(entries(ada), ['A mission waits for you | unread']);
  calls.length = 0;
  clock = UNTIL + 10_000; all(() => feedOf(clock, run('r1', 'running')));
  await gate.tick();

  // Ada: one push, as the worker reads it, and an entry. The entry of the wait is read: it was dealt with.
  const mine = calls.filter((call) => call.url === sub.endpoint);
  assert.equal(mine.length, 1);
  const pushed = JSON.parse(decrypt(phone, mine[0].body));
  assert.deepEqual({...pushed, badge: undefined}, {kind: 'mission_waiting', title: 'A mission step started by itself', body: 'Run r1: nobody answered in time, so the step "Publish" started (Go by default).', tag: 'went:r1', panel: 'missions', closes: 'run:r1', closesWait: 'publish@1', badge: undefined});
  assert.deepEqual(entries(ada), ['A mission step started by itself | unread', 'A mission waits for you | read']);
  const entry = gate.inbox.list(ada).find((item) => item.title === WENT_ALONE);
  assert.deepEqual([entry.link, entry.wait], ['/#vx-panel=missions', undefined], 'it opens Missions, and offers no Go or Stop');
  assert.deepEqual(asked.find(([login]) => login === 'ada'), ['ada', {runId: 'r1', waitId: 'publish@1'}]);
  // Bob, in quiet hours: the entry is kept, nothing is pushed now, and one is held for the summary.
  assert.deepEqual(entries(bob), ['A mission step started by itself | unread', 'A mission waits for you | read']);
  assert.equal(calls.length, 1, 'only Ada was pushed to');
  assert.equal((await gate.state(bob)).held, 2);
  // Cy turned that kind off: nothing at all.
  assert.deepEqual(entries(cy), []);
  // Told once.
  clock += 20_000; all(() => feedOf(clock, run('r1', 'running')));
  await gate.tick();
  assert.equal(calls.length, 1);
  assert.equal(gate.inbox.list(ada).length, 2);
});

test('nothing is said when the run says otherwise, and the run is asked again when it could not be read', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'push-went-alone-'));
  let clock = T0, feed = feedOf(T0, run('r1', 'running'), run('r2', 'running')), answers = {r1: false, r2: null};
  const ada = {id: 1, login: 'ada'}, asked = [];
  const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0, send: async () => 201,
    wentAlone: async (user, {runId}) => { asked.push(runId); if (answers[runId] === 'throw') throw new Error('away'); return answers[runId]; },
    people: () => [{user: ada, feed: async () => feed}]});
  t.after(async () => { await gate.idle(); gate.dispose(); await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  const titles = () => gate.inbox.list(ada).filter((entry) => entry.title === WENT_ALONE).map((entry) => entry.body.slice(0, 6));
  const next = async (...runs) => { clock += 20_000; feed = feedOf(clock, ...runs); await gate.tick(); };
  await gate.tick();
  await next(waiting('r1'), waiting('r2'));
  clock = UNTIL;
  // r1: the person said Go a moment before the limit (the run says so). r2: its run cannot be read now.
  await next(run('r1', 'running'), run('r2', 'running'));
  assert.deepEqual(asked, ['r1', 'r2']);
  assert.deepEqual(titles(), []);
  // Still not readable (the request fails this time): asked again, and r1 never again.
  answers.r2 = 'throw';
  await next(run('r1', 'running'), run('r2', 'running'));
  assert.deepEqual(asked, ['r1', 'r2', 'r2']);
  answers.r2 = true;
  await next(run('r1', 'running'), run('r2', 'running'));
  assert.deepEqual(titles(), ['Run r2']);
  await next(run('r1', 'running'), run('r2', 'running'));
  assert.deepEqual(asked, ['r1', 'r2', 'r2', 'r2']);
  assert.deepEqual(titles(), ['Run r2']);
});

test('what the gate asks is what gate/waits.mjs reads from the run: Go by default whose step started', async () => {
  // The missions of a person as their dsh gives them, after the limit of a wait passed.
  const step = (go, more = {}) => ({id: 'publish', title: 'Publish', status: 'running', attempts: 1, go: {askedAt: '1', waitId: 'publish@1', ...go}, ...more});
  const runs = [
    {id: 'alone', status: 'running', steps: [step({answer: 'go', by: 'default'})]},
    {id: 'person', status: 'running', steps: [step({answer: 'go', by: 'person'})]},
    {id: 'paused', status: 'paused', steps: [step({answer: 'go', by: 'default', after: 'paused'}, {status: 'pending', attempts: 0})]},
    {id: 'stopped', status: 'cancelled', steps: [step({answer: 'stop', by: 'person'})]},
  ];
  let running = true;
  const waits = createWaits({dsh: () => (running ? async () => ({status: 200, body: Buffer.from(JSON.stringify({runs}))}) : null)});
  // As gate.mjs wires it.
  const wentAlone = async (user, {runId, waitId}) => { const open = await waits.open(user); return open ? open.answered(runId, waitId) === 'defaultGo' : null; };
  const said = async (runId) => wentAlone({login: 'ada'}, {runId, waitId: 'publish@1'});
  assert.deepEqual([await said('alone'), await said('person'), await said('paused'), await said('stopped'), await said('gone')], [true, false, false, false, false]);
  running = false;
  assert.equal(await said('alone'), null);
});

test('on the device, the notice takes the place of the wait it ends: its Go and Stop go from the screen', async () => {
  const handlers = {}, shown = [], closed = [], asked = [];
  const self = {addEventListener: (name, handler) => { handlers[name] = handler; }, skipWaiting() {}, Notification: {maxActions: 2},
    registration: {showNotification: async (title, options) => { shown.push({title, ...options}); }, getNotifications: async (filter) => { asked.push(filter); return [{close: () => closed.push(filter.tag)}]; }},
    clients: {claim: async () => {}}};
  new Function('self', WORKER)(self);
  const push = async (notice) => { const waits = []; handlers.push({data: {json: () => notice}, waitUntil: (promise) => waits.push(promise)}); await Promise.all(waits); };
  await push({kind: 'mission_waiting', title: WENT_ALONE, body: 'Run r1', tag: 'went:r1', panel: 'missions', closes: 'run:r1'});
  assert.deepEqual([asked, closed], [[{tag: 'run:r1'}], ['run:r1']]);
  assert.deepEqual([shown[0].tag, shown[0].actions, shown[0].data.panel], ['went:r1', undefined, 'missions'], 'shown under its own tag, with no button');
  // Any other notice closes nothing.
  await push({kind: 'answer', title: 'Answer ready', tag: 'turn:s1'});
  assert.equal(asked.length, 1);
});
