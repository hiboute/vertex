/** A reminder a person set on a chat (workbench/reminders.js), told through their notifications. */
import assert from 'node:assert/strict';
import {createECDH, randomBytes} from 'node:crypto';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {changes, createBadge, createPushGate, decrypt, waitingIds} from './push.mjs';
import {EVENTS} from './notify.mjs';

const browser = () => {
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const auth = randomBytes(16).toString('base64url');
  return {ecdh, auth, subscription: () => ({endpoint: `https://fcm.googleapis.com/send/${randomBytes(8).toString('hex')}`, keys: {p256dh: ecdh.getPublicKey().toString('base64url'), auth}})};
};
const quietFeed = {pending: [], running: [], runs: []};
const due = (id, dueAt, extra = {}) => ({id, sessionId: 's1', title: 'Reminder: Budget', message: 'You asked to be reminded of this chat.', dueAt, ...extra});

test('a reminder is told once when it is first read as due, and again only when it was moved to later', () => {
  const at = '2026-11-10T10:00:00.000Z';
  const first = changes(null, {...quietFeed, at});
  assert.deepEqual(first.notices, []);
  const one = due('reminder:abc:1', '2026-11-10T10:00:10.000Z', {message: 'Call Grace back'});
  const told = changes(first.snapshot, {...quietFeed, at: '2026-11-10T10:00:20.000Z', reminders: [one]});
  assert.deepEqual(told.notices, [{kind: 'reminder', title: 'Reminder: Budget', body: 'Call Grace back', tag: 'reminder:abc:1', sessionId: 's1'}]);
  // Still due at the next readings: nothing more is said.
  assert.deepEqual(changes(told.snapshot, {...quietFeed, at: '2026-11-10T10:00:40.000Z', reminders: [one]}).notices, []);
  // Moved to later and due again: it has another id, and is told again.
  const gone = changes(told.snapshot, {...quietFeed, at: '2026-11-10T10:01:00.000Z'});
  assert.deepEqual(gone.notices, []);
  assert.deepEqual(changes(gone.snapshot, {...quietFeed, at: '2026-11-10T11:01:00.000Z', reminders: [due('reminder:abc:2', '2026-11-10T11:00:50.000Z')]}).notices.map((notice) => notice.tag), ['reminder:abc:2']);
  // A reminder is never pushed out by other news of the same reading.
  const busy = changes(first.snapshot, {at, running: [], runs: [], pending: [1, 2, 3, 4, 5, 6].map((n) => ({id: `question:s${n}:c`, kind: 'question', title: `Q${n}`, sessionId: `s${n}`})), reminders: [one]});
  assert.equal(busy.notices.length, 5); assert.equal(busy.notices[0].kind, 'reminder');
  assert(EVENTS.some((event) => event.id === 'reminder'), 'a person can turn reminders off like any other kind');
});

test('a first reading tells every due reminder that was not told yet, however long ago it was due', () => {
  const at = '2026-11-10T10:00:00.000Z';
  const feed = {...quietFeed, at, reminders: [due('reminder:new:1', '2026-11-10T09:58:00.000Z'), due('reminder:old:1', '2026-11-10T08:00:00.000Z'), due('reminder:told:1', '2026-11-10T09:59:00.000Z'), due('reminder:odd:1', 'no date'), due('reminder:ahead:1', '2026-11-10T10:05:00.000Z')]};
  const reading = changes(null, feed, {kept: (tag) => tag === 'reminder:told:1'});
  assert.deepEqual(reading.notices.map((notice) => notice.tag), ['reminder:new:1', 'reminder:old:1'], 'two hours late is told, what the inbox keeps is not told twice');
  assert.deepEqual([...reading.snapshot.reminders], ['reminder:new:1', 'reminder:old:1', 'reminder:told:1', 'reminder:odd:1', 'reminder:ahead:1']);
  assert.deepEqual(changes(reading.snapshot, {...quietFeed, at: '2026-11-10T10:00:20.000Z', reminders: feed.reminders.slice(0, 3)}).notices, []);
});

test('more reminders due at once than one reading tells: the rest follows, and other news keeps its place', () => {
  const at = '2026-11-12T08:00:00.000Z', later = (seconds) => new Date(Date.parse(at) + seconds * 1000).toISOString();
  const eight = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => due(`reminder:m${n}:1`, at)), tags = (reading) => reading.notices.map((notice) => notice.tag);
  // All set for "tomorrow morning": five now, three at the next reading, then nothing more.
  const start = changes(null, {...quietFeed, at: later(-20)});
  const first = changes(start.snapshot, {...quietFeed, at, reminders: eight}), second = changes(first.snapshot, {...quietFeed, at: later(20), reminders: eight});
  assert.deepEqual([tags(first), tags(second)], [['reminder:m1:1', 'reminder:m2:1', 'reminder:m3:1', 'reminder:m4:1', 'reminder:m5:1'], ['reminder:m6:1', 'reminder:m7:1', 'reminder:m8:1']]);
  assert.deepEqual(tags(changes(second.snapshot, {...quietFeed, at: later(40), reminders: eight})), []);
  // The same on a first reading (a restart, or the dsh was away).
  const cold = changes(null, {...quietFeed, at, reminders: eight});
  assert.deepEqual([cold.notices.length, tags(changes(cold.snapshot, {...quietFeed, at: later(20), reminders: eight}))], [5, ['reminder:m6:1', 'reminder:m7:1', 'reminder:m8:1']]);
  // An approval and a mission that ended in the same reading are told with them, not pushed out by them.
  const busy = {...quietFeed, at, reminders: eight, pending: [{id: 'approval:s9:c1', kind: 'approval', title: 'Approval needed: bash', sessionId: 's9'}], runs: [{id: 'r1', name: 'Nightly', status: 'verified', createdAt: later(-5)}]};
  const mixed = changes(start.snapshot, busy);
  assert.deepEqual(tags(mixed), ['reminder:m1:1', 'reminder:m2:1', 'reminder:m3:1', 'approval:s9:c1', 'run:r1']);
  const next = changes(mixed.snapshot, {...busy, at: later(20)});
  assert.deepEqual(tags(next), ['reminder:m4:1', 'reminder:m5:1', 'reminder:m6:1', 'reminder:m7:1', 'reminder:m8:1']);
  assert.deepEqual(tags(changes(next.snapshot, {...busy, at: later(40)})), []);
});

test('a reminder that came due while the dsh was not running is told late, and a restart does not tell one twice', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-push-reminders-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  let clock = Date.parse('2026-11-11T08:00:00Z'), running = true, feed = quietFeed;
  const ada = {id: 7, login: 'ada'}, calls = [], hooks = [];
  const make = () => createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
    people: () => (running ? [{user: ada, feed: async () => ({...feed, at: new Date(clock).toISOString()})}] : []),
    send: async (url, request) => { calls.push({url, ...request}); return 201; },
    webhook: {lookup: async () => [{address: '93.184.216.34', family: 4}], request: async (call) => { hooks.push(String(call.body)); return {status: 200}; }}});
  let gate = make();
  const phone = browser();
  await gate.subscribe(ada, phone.subscription(), 'Phone');
  await gate.webhooks.set(ada, 'https://hooks.example.com/in');
  const told = () => calls.map((call) => JSON.parse(decrypt(phone, call.body)).tag);
  await gate.tick();

  // The gate restarts and her dsh is not started again. Her reminder comes due at 09:00; she opens the app at 09:20.
  await gate.idle(); gate.dispose(); gate = make(); running = false;
  const dueAt = Date.parse('2026-11-11T09:00:00Z');
  for (; clock < dueAt + 20 * 60_000; clock += 60_000) await gate.tick();
  running = true; feed = {...quietFeed, reminders: [due('reminder:abc:1', new Date(dueAt).toISOString())]};
  await gate.tick();
  assert.deepEqual(told(), ['reminder:abc:1'], 'twenty minutes late, and told');
  clock += 20_000; await gate.tick();
  assert.deepEqual(told(), ['reminder:abc:1']);

  // A restart five minutes after another one was told: nothing is said again, to the device or to her webhook.
  clock += 60_000; feed = {...quietFeed, reminders: [...feed.reminders, due('reminder:def:1', new Date(clock - 5000).toISOString())]};
  await gate.tick();
  assert.deepEqual(told(), ['reminder:abc:1', 'reminder:def:1']);
  await gate.idle(); gate.dispose(); gate = make();
  clock += 5 * 60_000; await gate.tick();
  // Her dsh stops and comes back: the same.
  running = false; clock += 20_000; await gate.tick();
  running = true; clock += 20_000; await gate.tick();
  assert.deepEqual(told(), ['reminder:abc:1', 'reminder:def:1']);
  await gate.webhooks.idle();
  assert.equal(hooks.filter((body) => /"reminder"/.test(body)).length, 2, 'one event for each reminder');
  assert.equal(gate.inbox.list(ada).length, 2);

  // During quiet hours a restart does not hold the same reminder twice.
  await gate.setPrefs(ada, {quiet: {enabled: true, start: '22:00', end: '07:00', timeZone: 'UTC'}});
  clock = Date.parse('2026-11-11T23:00:00Z');
  feed = {...quietFeed, reminders: [...feed.reminders, due('reminder:ghi:1', new Date(clock - 5000).toISOString())]};
  await gate.tick();
  await gate.idle(); gate.dispose(); gate = make();
  clock += 60_000; await gate.tick();
  assert.equal((await gate.state(ada)).held, 1);
  await gate.idle();
});

test('a due reminder counts on the icon of the app for as long as it waits', () => {
  const feed = {...quietFeed, reminders: [due('reminder:abc:1', '2026-11-10T10:00:00.000Z')]};
  assert.deepEqual(waitingIds(feed), ['reminder:abc:1']);
  const badge = createBadge();
  badge.waiting('ada', waitingIds(feed));
  badge.told('ada', {kind: 'reminder', tag: 'reminder:abc:1'});
  assert.equal(badge.count('ada'), 1, 'counted once: as what waits, not also as what was told');
  badge.waiting('ada', waitingIds(quietFeed));
  assert.equal(badge.count('ada'), 0, 'Done or Later takes it off the icon');
});

test('a reminder reaches the device with a page in front, is held during quiet hours, and is not sent when turned off', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-push-reminders-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  let clock = Date.parse('2026-11-10T20:00:00Z'), feed = {...quietFeed, running: [{id: 's2', title: 'Other chat'}]};
  const ada = {id: 7, login: 'ada'}, calls = [];
  const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
    people: () => [{user: ada, feed: async () => ({...feed, at: new Date(clock).toISOString()})}], send: async (url, request) => { calls.push({url, ...request}); return 201; }});
  const phone = browser();
  await gate.subscribe(ada, phone.subscription(), 'Phone');
  const told = () => calls.map((call) => JSON.parse(decrypt(phone, call.body)));
  await gate.setPrefs(ada, {quiet: {enabled: true, start: '22:00', end: '07:00', timeZone: 'UTC'}});
  await gate.tick();
  // The person is looking at the harness: an answer that ends is not pushed, a reminder is.
  clock += 20_000; gate.seen('ada');
  feed = {...quietFeed, reminders: [due('reminder:abc:1', new Date(clock - 5000).toISOString())]};
  assert.deepEqual(await gate.tick(), {sent: 1});
  assert.deepEqual(told(), [{kind: 'reminder', title: 'Reminder: Budget', body: 'You asked to be reminded of this chat.', tag: 'reminder:abc:1', sessionId: 's1', badge: 1}]);
  clock += 20_000;
  assert.deepEqual(await gate.tick(), {sent: 0});
  // 23:00, in the quiet hours: a second reminder is held, and told in the summary at 07:00.
  clock = Date.parse('2026-11-10T23:00:00Z');
  feed = {...quietFeed, reminders: [...feed.reminders, due('reminder:def:1', new Date(clock - 5000).toISOString(), {title: 'Reminder: Trip', sessionId: 's3'})]};
  assert.deepEqual(await gate.tick(), {sent: 0});
  assert.equal((await gate.state(ada)).held, 1);
  clock = Date.parse('2026-11-11T07:00:00Z');
  assert.deepEqual(await gate.tick(), {sent: 1});
  assert.deepEqual(told().at(-1), {kind: 'digest', title: 'Reminder: Trip', body: 'Held during your quiet hours.', tag: 'digest', sessionId: 's3', of: {kind: 'reminder', tag: 'reminder:def:1'}, badge: 2});
  // Reminders turned off: a third one is not pushed. It still waits on Today.
  await gate.setPrefs(ada, {events: {reminder: false}});
  clock += 60_000;
  feed = {...quietFeed, reminders: [...feed.reminders, due('reminder:ghi:1', new Date(clock - 5000).toISOString())]};
  assert.deepEqual(await gate.tick(), {sent: 0});
  assert.equal(calls.length, 2);
});

test('a reminder changed just before the dsh stops is in what the gate keeps: read at once after a change, and once more before the stop', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-push-last-read-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  let clock = Date.parse('2026-11-11T08:00:00Z'), running = true, feed = quietFeed, slow = false, reads = 0;
  const ada = {id: 7, login: 'ada'}, calls = [], lines = [];
  const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0, log: (line) => lines.push(line),
    people: () => (running ? [{user: ada, feed: async () => { reads++; if (slow) await new Promise((done) => setTimeout(done, 300)); return {...feed, at: new Date(clock).toISOString()}; }}] : []),
    send: async (url, request) => { calls.push({url, ...request}); return 201; }});
  t.after(() => gate.dispose());
  const phone = browser();
  await gate.subscribe(ada, phone.subscription(), 'Phone');
  const told = () => calls.map((call) => JSON.parse(decrypt(phone, call.body)).tag);
  const kept = async () => { await gate.idle(); try { return JSON.parse(await readFile(join(root, 'reminders-ahead.json'), 'utf8')).people['7'].ahead.map((item) => item.id); } catch { return []; } };
  const ahead = (id, dueAt) => ({id, sessionId: 's1', title: 'Reminder: Budget', dueAt});
  await gate.tick();
  assert.deepEqual(await kept(), []);

  // Five seconds after a tick she sets a reminder for 08:30; her dsh stops three seconds later, before the next tick.
  clock += 5000; feed = {...quietFeed, ahead: [ahead('reminder:abc:1', '2026-11-11T08:30:00.000Z')]};
  gate.remindersChanged('ada', 20); gate.remindersChanged('ada', 20);
  await new Promise((done) => setTimeout(done, 80));
  assert.equal(reads, 2, 'two changes in a row make one reading');
  assert.deepEqual(await kept(), ['reminder:abc:1'], 'kept without waiting for the tick');
  assert.deepEqual(told(), [], 'a reading of the reminders announces nothing');
  clock += 3000; running = false;
  for (clock = Date.parse('2026-11-11T08:29:50Z'); clock <= Date.parse('2026-11-11T08:30:30Z'); clock += 20_000) await gate.tick();
  assert.deepEqual(told(), ['reminder:abc:1'], 'told at its time while her dsh is away');

  // The gate is about to stop every dsh: a last reading keeps what changed since the last tick, moved times included.
  running = true; clock += 20_000; feed = quietFeed; await gate.tick();
  clock += 2000; feed = {...quietFeed, ahead: [ahead('reminder:def:1', '2026-11-11T10:00:00.000Z')]};
  assert.equal(await gate.keepReminders(), 1);
  assert.deepEqual(JSON.parse(await readFile(join(root, 'reminders-ahead.json'), 'utf8')).people['7'].ahead.map((item) => item.id), ['reminder:def:1'], 'on the disk when it returns');
  // A reminder ended in those seconds leaves the kept list too: it is not told after the stop.
  feed = quietFeed; await gate.keepReminders();
  assert.deepEqual(await kept(), []);

  // A dsh that does not answer in time holds the stop for the given time only, and what was kept stays.
  feed = {...quietFeed, ahead: [ahead('reminder:ghi:1', '2026-11-11T11:00:00.000Z')]}; await gate.keepReminders();
  slow = true; feed = quietFeed;
  const from = Date.now();
  assert.equal(await gate.keepReminders({withinMs: 30}), 0);
  assert(Date.now() - from < 250, 'the stop is not held by a slow dsh');
  assert.deepEqual(await kept(), ['reminder:ghi:1']);
  // Nobody is read for a login that is not running, and a login that is not text is nothing to read.
  slow = false; running = false; reads = 0;
  assert.equal(await gate.keepReminders({login: 'ada'}), 0);
  gate.remindersChanged(undefined, 1); gate.remindersChanged('', 1);
  await new Promise((done) => setTimeout(done, 30));
  assert.equal(reads, 0);
  await gate.idle();

  // The gate itself: a change in the workbench asks for that reading, and the stop waits for the last one before any dsh is stopped.
  const source = await readFile(new URL('../gate.mjs', import.meta.url), 'utf8');
  assert.match(source, /url\.pathname === '\/api\/workbench\/act'\) pushGate\.afterAct\(req, res, u\.login\)\n\s*proxy\(req, res, url, dsh\)/, 'watched in the same turn as it is piped on');
  assert(source.indexOf('await pushGate.keepReminders()') > 0 && source.indexOf('await pushGate.keepReminders()') < source.indexOf("users.stopAll('SIGTERM')"), 'read before the dsh are stopped');
});

test('a reading of the reminders that started earlier never replaces a later one, and nothing is kept for someone removed meanwhile', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-push-read-order-'));
  let gate;
  // The last write is waited for before the folder goes.
  t.after(async () => { gate.dispose(); await gate.idle(); await rm(root, {recursive: true, force: true}); });
  const clock = Date.parse('2026-11-11T08:00:00Z'), ada = {id: 7, login: 'ada'};
  const ahead = (id, dueAt) => ({id, sessionId: 's1', title: 'Reminder: Budget', dueAt});
  // Each reading answers with what the feed held when it was asked, when its own gate opens.
  let feed = quietFeed, open = [];
  const asked = () => { const value = {...feed, at: new Date(clock).toISOString()}; return new Promise((done) => open.push(() => done(value))); };
  const until = async (ok) => { for (const from = Date.now(); !ok(); ) { if (Date.now() - from > 5000) throw new Error('waited too long'); await new Promise((done) => setTimeout(done, 5)); } };
  gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0, people: () => [{user: ada, feed: asked}]});
  const kept = async () => { await gate.idle(); try { return JSON.parse(await readFile(join(root, 'reminders-ahead.json'), 'utf8')).people['7'].ahead.map((item) => item.id); } catch { return []; } };

  // The tick asks her feed, which is slow to answer. Meanwhile she sets a reminder and the gate is told to stop:
  // the last reading sees it. The answer to the tick, older, comes after it.
  const tick = gate.tick();
  await until(() => open.length === 1);
  feed = {...quietFeed, ahead: [ahead('reminder:abc:1', '2026-11-11T08:30:00.000Z')]};
  const last = gate.keepReminders();
  await until(() => open.length === 2);
  open[1](); assert.equal(await last, 1);
  assert.deepEqual(await kept(), ['reminder:abc:1']);
  open[0](); await tick;
  assert.deepEqual(await kept(), ['reminder:abc:1'], 'the older reading of the tick does not take it away');
  // The other way round: a reading after a change is slow, and the tick that started after it has the newer list.
  open = [];
  const early = gate.keepReminders({login: 'ada'});
  await until(() => open.length === 1);
  feed = {...quietFeed, ahead: [ahead('reminder:def:1', '2026-11-11T09:00:00.000Z')]};
  const next = gate.tick();
  await until(() => open.length === 2);
  open[1](); await next; open[0](); await early;
  assert.deepEqual(await kept(), ['reminder:def:1']);

  // An admin removes her while a reading is on its way, and one more was about to start: nothing is kept for her again.
  open = [];
  const late = gate.keepReminders({login: 'ada'});
  await until(() => open.length === 1);
  gate.remindersChanged('ada', 20);
  assert.equal(gate.left('ada'), 1);
  open[0](); await late;
  await new Promise((done) => setTimeout(done, 80));
  assert.equal(open.length, 1, 'the reading that was about to start is not made');
  await gate.idle();
  assert.deepEqual(Object.keys(JSON.parse(await readFile(join(root, 'reminders-ahead.json'), 'utf8')).people), []);
  // Someone who joins again under that login is read as anyone.
  open = [];
  const again = gate.keepReminders({login: 'ada'});
  await until(() => open.length === 1);
  open[0](); await again;
  assert.deepEqual(await kept(), ['reminder:def:1']);
});
