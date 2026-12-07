import assert from 'node:assert/strict';
import {createECDH, randomBytes} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {countRuns, createWeekly, lastSevenDays, localTime, mondayDue, shortNumber, weekBefore, weekNotice, weekWords} from './weekly.mjs';
import {createPushGate, decrypt} from './push.mjs';

const at = (text) => Date.parse(text);

test('Monday morning is read on the wall clock of the person', () => {
  // 2026-11-09 is a Monday.
  assert.deepEqual(localTime('UTC', at('2026-11-09T08:05:00Z')), {date: '2026-11-09', weekday: 1, minute: 485});
  assert.deepEqual(localTime('Asia/Tokyo', at('2026-11-08T23:30:00Z')), {date: '2026-11-09', weekday: 1, minute: 510});
  assert.equal(localTime('UTC', at('2026-11-15T00:00:00Z')).weekday, 7);

  assert.equal(mondayDue('UTC', at('2026-11-09T07:59:00Z')), null, 'before the hour');
  assert.equal(mondayDue('UTC', at('2026-11-09T08:00:00Z')), '2026-11-09');
  assert.equal(mondayDue('UTC', at('2026-11-09T23:59:00Z')), '2026-11-09', 'a gate that was down at 08:00 still tells that Monday');
  assert.equal(mondayDue('UTC', at('2026-11-10T08:00:00Z')), null, 'never on Tuesday');
  // 08:00 in Paris is 07:00 UTC in winter; in Los Angeles it is Monday 16:00 UTC.
  assert.equal(mondayDue('Europe/Paris', at('2026-11-09T07:00:00Z')), '2026-11-09');
  assert.equal(mondayDue('America/Los_Angeles', at('2026-11-09T08:00:00Z')), null, 'still Monday 00:00 there');
  assert.equal(mondayDue('America/Los_Angeles', at('2026-11-09T16:00:00Z')), '2026-11-09');
  assert.equal(mondayDue('Asia/Tokyo', at('2026-11-08T23:00:00Z')), '2026-11-09', 'already Monday 08:00 there');
  // No time zone saved, or one the runtime does not know: UTC.
  assert.equal(mondayDue(null, at('2026-11-09T08:00:00Z')), '2026-11-09');
  assert.equal(mondayDue('Mars/Olympus', at('2026-11-09T08:00:00Z')), '2026-11-09');
});

test('the week told on Monday is the seven days before it; Today shows the last seven days', () => {
  assert.deepEqual(weekBefore('2026-11-09'), {from: '2026-11-02', to: '2026-11-08'});
  assert.deepEqual(weekBefore('2026-03-02'), {from: '2026-02-23', to: '2026-03-01'});
  assert.deepEqual(lastSevenDays(at('2026-11-11T10:00:00Z')), {from: '2026-11-05', to: '2026-11-11'});
});

test('mission runs are counted by the day they started, and not at all when the dsh is not there', () => {
  const runs = [{createdAt: '2026-11-02T00:00:00Z'}, {createdAt: '2026-11-08T23:59:59Z'}, {createdAt: '2026-11-09T00:00:00Z'}, {createdAt: 'nonsense'}, {}, null];
  assert.equal(countRuns(runs, {from: '2026-11-02', to: '2026-11-08'}), 2);
  assert.equal(countRuns([], {from: '2026-11-02', to: '2026-11-08'}), 0);
  assert.equal(countRuns(null, {from: '2026-11-02', to: '2026-11-08'}), null);
  assert.equal(countRuns({runs: []}, {from: '2026-11-02', to: '2026-11-08'}), null);
});

test('the words of a week', () => {
  assert.deepEqual([812, 1234, 34_500, 1_234_567, 2_500_000_000].map(shortNumber), ['812', '1.2 k', '35 k', '1.2 M', '2.5 B']);
  assert.equal(weekWords({chats: 12, missions: 3, tokens: 1_234_567}), '12 chats · 3 mission runs · 1.2 M tokens');
  assert.equal(weekWords({chats: 1, missions: 1, tokens: 900}), '1 chat · 1 mission run · 900 tokens');
  assert.equal(weekWords({chats: 4, missions: null, tokens: 20_000}), '4 chats · 20 k tokens');
  assert.deepEqual(weekNotice({from: '2026-11-02', to: '2026-11-08', chats: 4, missions: null, tokens: 20_000}, '2026-11-09'),
    {kind: 'weekly', title: 'Your week on the harness', body: '4 chats · 20 k tokens, from 2026-11-02 to 2026-11-08.', tag: 'weekly:2026-11-09', panel: 'workbench'});
  assert.equal(weekNotice({chats: 0, missions: null, tokens: 0}, '2026-11-09'), null, 'an empty week is not told');
  assert.equal(weekNotice({chats: 0, missions: 0, tokens: 0}, '2026-11-09'), null);
});

async function rig(t, {zones = {}} = {}) {
  const root = await mkdtemp(join(tmpdir(), 'vertex-weekly-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5}));
  const state = {clock: at('2026-11-08T12:00:00Z'), sent: [], asked: [], runs: {ada: [{createdAt: '2026-11-03T10:00:00Z'}, {createdAt: '2026-11-10T10:00:00Z'}]}};
  const people = [{id: 1, login: 'ada'}, {id: 2, login: 'bob'}, {id: 3, login: 'idle'}];
  const make = () => createWeekly({
    storagePath: join(root, 'weekly.json'), now: () => state.clock, everyMs: 0,
    usage: (login, from, to) => { state.asked.push([login, from, to]); return login === 'idle' ? {chats: 0, tokens: 0, calls: 0} : {chats: 5, tokens: 42_000, calls: 30}; },
    runs: async (user) => { if (user.login === 'bob') throw new Error('dsh is away'); return state.runs[user.login] ?? null; },
    recipients: async () => people.map((user) => ({user, timeZone: zones[user.login] ?? null})),
    notify: async (user, notice) => { state.sent.push([user.login, notice]); return 1; },
  });
  return {state, make, weekly: make()};
}

test('each person is told once on their Monday morning, also after a restart', async (t) => {
  const {state, make, weekly} = await rig(t, {zones: {bob: 'America/Los_Angeles'}});
  assert.deepEqual(await weekly.tick(), {sent: 0}, 'Sunday: nobody');
  assert.deepEqual(state.sent, []);

  state.clock = at('2026-11-09T08:01:00Z');
  assert.deepEqual(await weekly.tick(), {sent: 1});
  assert.deepEqual(state.sent, [['ada', {kind: 'weekly', title: 'Your week on the harness', body: '5 chats · 1 mission run · 42 k tokens, from 2026-11-02 to 2026-11-08.', tag: 'weekly:2026-11-09', panel: 'workbench'}]]);
  assert.ok(state.asked.some(([login, from, to]) => login === 'idle' && from === '2026-11-02' && to === '2026-11-08'), 'the idle person was looked at');

  // A few minutes later, and with a new gate over the same file: nothing again.
  state.clock = at('2026-11-09T08:06:00Z');
  assert.deepEqual(await weekly.tick(), {sent: 0});
  assert.deepEqual(await make().tick(), {sent: 0});
  assert.equal(state.sent.length, 1);

  // Bob's Monday morning comes eight hours later; his dsh does not answer, so missions are left out.
  state.clock = at('2026-11-09T16:00:00Z');
  assert.deepEqual(await make().tick(), {sent: 1});
  assert.deepEqual(state.sent[1], ['bob', {kind: 'weekly', title: 'Your week on the harness', body: '5 chats · 42 k tokens, from 2026-11-02 to 2026-11-08.', tag: 'weekly:2026-11-09', panel: 'workbench'}]);

  // The Monday after, everyone again, for the new week.
  state.clock = at('2026-11-16T09:00:00Z');
  assert.deepEqual(await weekly.tick(), {sent: 1});
  assert.equal(state.sent[2][1].tag, 'weekly:2026-11-16');
  assert.match(state.sent[2][1].body, /from 2026-11-09 to 2026-11-15/);
});

test('a summary that could not be sent is not sent twice', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-weekly-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5}));
  let tries = 0;
  const logged = [];
  const weekly = createWeekly({storagePath: join(root, 'weekly.json'), now: () => at('2026-11-09T09:00:00Z'), everyMs: 0, log: (line) => logged.push(line),
    usage: () => ({chats: 1, tokens: 10, calls: 1}), recipients: async () => [{user: {login: 'ada'}, timeZone: 'UTC'}],
    notify: async () => { tries += 1; throw new Error('push is down'); }});
  assert.deepEqual(await weekly.tick(), {sent: 0});
  assert.deepEqual(await weekly.tick(), {sent: 0});
  assert.equal(tries, 1);
  assert.match(logged[0], /@ada: push is down/);
});

test('Today reads the last seven days', async (t) => {
  const {state, weekly} = await rig(t);
  state.clock = at('2026-11-11T10:00:00Z');
  assert.deepEqual(await weekly.week({login: 'ada'}), {from: '2026-11-05', to: '2026-11-11', chats: 5, tokens: 42_000, calls: 30, missions: 1, words: '5 chats · 1 mission run · 42 k tokens'});
  assert.equal((await weekly.week({login: 'bob'})).missions, null);
  assert.equal((await weekly.week({login: 'idle'})).missions, null);
});

// The Monday notification as the gate wires it: the people come from the push
// gate (a device or a webhook, with the zone of their quiet hours), and the
// notice goes back through it, so their choices and quiet hours apply.
test('through the push gate: one Monday summary per person, on their own clock, held by quiet hours, never twice', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-weekly-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5}));
  let clock = at('2026-11-08T12:00:00Z');
  const people = Object.fromEntries(['kiri', 'ada', 'paul', 'lena', 'omar', 'hook'].map((login, i) => [login, {id: 30 + i, login}]));
  const pushes = [], posts = [], devices = {};
  const makePush = () => createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
    send: async (url, request) => { pushes.push({url, ...request}); return 201; },
    webhook: {lookup: async () => [{address: '93.184.216.34', family: 4}], request: async (call) => { posts.push(JSON.parse(call.body)); return {status: 200}; }}});
  let push = makePush();
  const makeWeekly = () => createWeekly({storagePath: join(root, 'weekly.json'), now: () => clock, everyMs: 0,
    usage: () => ({chats: 3, tokens: 9000, calls: 12}),
    recipients: async () => (await push.recipients()).flatMap(({login, timeZone}) => (people[login] ? [{user: people[login], timeZone}] : [])),
    notify: (user, notice) => push.notify(user, notice)});
  let weekly = makeWeekly();
  for (const login of ['kiri', 'ada', 'paul', 'lena', 'omar']) {
    const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
    const auth = randomBytes(16).toString('base64url');
    devices[login] = {ecdh, auth, endpoint: `https://fcm.googleapis.com/send/${login}`};
    await push.subscribe(people[login], {endpoint: devices[login].endpoint, keys: {p256dh: ecdh.getPublicKey().toString('base64url'), auth}}, 'Phone');
  }
  await push.webhooks.set(people.hook, 'https://hooks.example.com/week');
  const zone = (login, timeZone, quiet = {}) => push.setPrefs(people[login], {quiet: {enabled: false, timeZone, ...quiet}});
  await zone('kiri', 'Pacific/Kiritimati');                                   // 14 hours ahead of UTC
  await zone('paul', 'Europe/Paris');
  await zone('lena', 'America/Los_Angeles', {enabled: true, start: '22:00', end: '09:30'}); // still quiet at 08:00
  await push.setPrefs(people.omar, {events: {weekly: false}});
  const got = (login) => pushes.filter((call) => call.url === devices[login].endpoint).map((call) => JSON.parse(decrypt(devices[login], call.body)));
  const step = async (instant) => { clock = at(instant); const out = await weekly.tick(); await push.tick(); await push.webhooks.idle(); return out; };

  // Sunday noon UTC: nobody's Monday yet.
  assert.deepEqual(await step('2026-11-08T12:00:00Z'), {sent: 0});
  // Sunday 18:00 UTC is Monday 08:00 on Kiritimati: only Kiri.
  assert.deepEqual(await step('2026-11-08T18:00:00Z'), {sent: 1});
  assert.equal(got('kiri')[0].tag, 'weekly:2026-11-09');
  // Monday 07:00 UTC is 08:00 in Paris. Ada and the webhook saved no zone: UTC, one hour later.
  assert.deepEqual(await step('2026-11-09T07:00:00Z'), {sent: 1});
  assert.equal(got('paul').length, 1);
  assert.equal(got('ada').length, 0);
  // The gate restarts between Paris and UTC: Paul is not told again, Ada is told once.
  push = makePush(); weekly = makeWeekly();
  assert.deepEqual(await step('2026-11-09T08:00:00Z'), {sent: 1});
  assert.deepEqual(await step('2026-11-09T08:05:00Z'), {sent: 0});
  assert.deepEqual([got('kiri').length, got('paul').length, got('ada').length], [1, 1, 1]);
  assert.deepEqual(posts.map((event) => [event.event, event.title]), [['weekly', 'Your week on the harness']]);
  // Omar turned the weekly summary off: nothing, on any reading of his Monday.
  assert.equal(got('omar').length, 0);

  // 16:00 UTC is 08:00 in Los Angeles, inside Lena's quiet hours: held, then told as itself when they end at 09:30.
  assert.deepEqual(await step('2026-11-09T16:00:00Z'), {sent: 0});
  assert.equal((await push.state(people.lena)).held, 1);
  assert.deepEqual(await step('2026-11-09T17:29:00Z'), {sent: 0});
  assert.equal(got('lena').length, 0);
  push = makePush(); weekly = makeWeekly();
  await step('2026-11-09T17:30:00Z');
  assert.deepEqual(got('lena'), [{kind: 'digest', title: 'Your week on the harness', body: 'Held during your quiet hours.', tag: 'digest', panel: 'workbench', of: {kind: 'weekly', tag: 'weekly:2026-11-09'}, badge: 1}]);

  // The rest of the week, at every hour, with a restart each day: nothing more for anyone.
  const before = pushes.length;
  for (let hour = 18; hour <= 18 + 6 * 24; hour += 1) {
    if (hour % 24 === 0) { push = makePush(); weekly = makeWeekly(); }
    const out = await step(new Date(at('2026-11-09T00:00:00Z') + hour * 3_600_000).toISOString());
    // Kiri's next Monday starts on Sunday 18:00 UTC, before the others.
    if (out.sent) assert.ok(clock >= at('2026-11-15T18:00:00Z'), new Date(clock).toISOString());
  }
  assert.equal(pushes.length, before + 1);
  assert.deepEqual(got('kiri').map((notice) => notice.tag), ['weekly:2026-11-09', 'weekly:2026-11-16']);
  assert.equal(posts.length, 1);
});
