/** A reminder reaches the person when their dsh is not running (gate/reminders-kept.mjs), once. */
import assert from 'node:assert/strict';
import {createECDH, randomBytes} from 'node:crypto';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createPushGate, decrypt} from './push.mjs';
import {AHEAD_MAX, FORGET_AT_ONCE, TOLD_DAYS, TOLD_MAX, createRemindersKept} from './reminders-kept.mjs';
import {aheadNotices, changeReminders, dueNotices, remindersView} from '../workbench/reminders.js';

const at = (iso) => Date.parse(iso), iso = (ms) => new Date(ms).toISOString();
const item = (id, dueAt, extra = {}) => ({id: `reminder:${id}`, sessionId: 's1', title: 'Reminder: Budget', dueAt, ...extra});
const quietFeed = {pending: [], running: [], runs: []};
// What is due, told at once: each notice is marked as its person was told.
const given = (kept, here, options) => { const out = kept.due(here, options); for (const entry of out) kept.mark(entry.key, entry.notices); return out; };

test('the reminders to come of a feed are kept per person, with nothing but an id, a chat, a title and a time', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-ahead-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  const file = join(root, 'reminders-ahead.json');
  let clock = at('2026-11-11T08:00:00Z');
  let kept = createRemindersKept({storagePath: file, now: () => clock});
  kept.keep('7', 'ada', {ahead: [
    item('b:2', '2026-11-12T09:00:00.000Z', {note: 'private words', message: 'private words', title: 'Reminder: deploy with TOKEN=abc123def456ghi'}),
    item('a:1', '2026-11-11T09:00:00+01:00'),
    item('a:1', '2026-11-11T10:00:00.000Z'), // the same id twice: once
    item('x:1', 'never'), {id: 'question:s1:c', sessionId: 's1', dueAt: '2026-11-11T09:00:00.000Z'}, item('y:1', '2026-11-11T09:00:00.000Z', {sessionId: '../etc'}), item('z'.repeat(80), '2026-11-11T09:00:00.000Z'), null, 'text', 5,
  ]});
  kept.keep('8', 'grace', {ahead: [item('g:1', '2026-11-11T08:30:00.000Z', {sessionId: 's9', title: ''})]});
  kept.keep('9', 'nobody', {ahead: 'broken'}); kept.keep('constructor', 'odd', {});
  assert.deepEqual(kept.list('7'), [{id: 'reminder:a:1', sessionId: 's1', title: 'Reminder: Budget', dueAt: '2026-11-11T08:00:00.000Z'}, {id: 'reminder:b:2', sessionId: 's1', title: 'Reminder: deploy with TOKEN=[removed]', dueAt: '2026-11-12T09:00:00.000Z'}]);
  assert.deepEqual([kept.list('8').map((entry) => entry.title), kept.list('9'), kept.list('constructor'), kept.list('__proto__')], [['Reminder'], [], [], []]);
  await kept.idle();
  const text = await readFile(file, 'utf8');
  assert.doesNotMatch(text, /private words|abc123def456ghi/);
  assert.deepEqual(Object.keys(JSON.parse(text).people).sort(), ['7', '8'], 'someone with no reminder to come has no record');
  // The same list again writes nothing; a feed without reminders to come empties the list; a restart reads it back.
  kept.keep('8', 'grace', {ahead: [item('g:1', '2026-11-11T08:30:00.000Z', {sessionId: 's9', title: ''})]});
  await kept.idle();
  assert.equal(await readFile(file, 'utf8'), text);
  kept.keep('8', 'grace', {...quietFeed});
  await kept.idle();
  kept = createRemindersKept({storagePath: file, now: () => clock});
  assert.deepEqual([kept.list('7').length, kept.list('8')], [2, []]);
  // Bounded.
  kept.keep('7', 'ada', {ahead: Array.from({length: 80}, (_, n) => item(`n${n}:1`, iso(clock + (n + 1) * 60_000)))});
  assert.equal(kept.list('7').length, AHEAD_MAX);
  // A file that is not what it should be is started again, and nothing throws.
  await kept.idle();
  await writeFile(file, '{"people":{"7":{"login":"ada","ahead":"x","told":[5,{"tag":7}]},"8":5,"9":{"login":"","ahead":[{"id":"reminder:q:1","sessionId":"s1","dueAt":"2026-11-11T07:00:00.000Z"}]}}}');
  kept = createRemindersKept({storagePath: file, now: () => clock});
  assert.deepEqual([kept.list('7'), kept.list('8'), kept.told('7', 'x'), given(kept)], [[], [], false, []]);
  await writeFile(file, '[]');
  assert.deepEqual(createRemindersKept({storagePath: file, now: () => clock}).due(), []);
});

test('a due reminder is given once for someone whose dsh is not running, a few at a time, and never for someone who left', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-ahead-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  const file = join(root, 'reminders-ahead.json');
  let clock = at('2026-11-11T08:00:00Z');
  let kept = createRemindersKept({storagePath: file, now: () => clock});
  kept.keep('7', 'ada', {ahead: [item('a:1', '2026-11-11T09:00:00.000Z', {sessionId: 'chat-a'}), item('b:1', '2026-11-12T09:00:00.000Z')]});
  kept.keep('8', 'grace', {ahead: [item('g:1', '2026-11-11T09:00:00.000Z')]});
  kept.keep('9', 'gone', {ahead: [item('x:1', '2026-11-11T09:00:00.000Z')]});
  assert.deepEqual(given(kept, new Set()), [], 'nothing is due yet');
  clock = at('2026-11-11T09:00:10Z');
  // Grace's dsh is running: her feed tells her. The third person is no longer of the harness.
  const told = given(kept, new Set(['8']), {only: (login) => login !== 'gone'});
  assert.deepEqual(told, [{key: '7', login: 'ada', notices: [{kind: 'reminder', title: 'Reminder: Budget', body: 'You asked to be reminded of this chat.', tag: 'reminder:a:1', sessionId: 'chat-a'}]}]);
  assert.deepEqual([kept.told('7', 'reminder:a:1'), kept.told('7', 'reminder:b:1'), kept.told('8', 'reminder:g:1'), kept.told('7', ''), kept.told('nobody', 'reminder:a:1')], [true, false, false, false, false]);
  assert.deepEqual([kept.list('7').map((entry) => entry.id), kept.list('8').length, kept.list('9')], [['reminder:b:1'], 1, []]);
  assert.deepEqual(given(kept, new Set(['8'])), [], 'given once');
  // Across a restart of the gate too.
  await kept.idle();
  kept = createRemindersKept({storagePath: file, now: () => clock});
  assert.deepEqual([given(kept, new Set(['8'])), kept.told('7', 'reminder:a:1')], [[], true]);
  // Her dsh is back and its feed still lists nothing to come but b: what was told stays remembered.
  kept.keep('7', 'ada', {ahead: [item('b:1', '2026-11-12T09:00:00.000Z')]});
  assert.equal(kept.told('7', 'reminder:a:1'), true);
  kept.keep('7', 'ada', {});
  assert.equal(kept.told('7', 'reminder:a:1'), true, 'even with nothing left to come');
  // Eight due at the same minute: five, then three.
  kept.keep('7', 'ada', {ahead: Array.from({length: 8}, (_, n) => item(`m${n}:1`, '2026-11-11T10:00:00.000Z'))});
  clock = at('2026-11-11T10:00:05Z');
  const grace = new Set(['8']);
  assert.deepEqual([given(kept, grace).flatMap((entry) => entry.notices).length, given(kept, grace).flatMap((entry) => entry.notices).length, given(kept, grace).length], [5, 3, 0]);
  // Due more than a week ago while everything was away: not news any more, left for the dsh to show as due.
  kept.keep('7', 'ada', {ahead: [item('old:1', '2026-11-12T09:00:00.000Z')]});
  clock = at('2026-11-25T09:00:00Z');
  assert.deepEqual([given(kept, grace), kept.list('7'), kept.told('7', 'reminder:old:1')], [[], [], false]);
  // What was told is forgotten after a month, and the record goes with it.
  clock = at('2026-11-11T10:00:05Z') + (TOLD_DAYS + 1) * 86_400_000;
  assert.equal(kept.told('7', 'reminder:a:1'), false);
  kept.keep('7', 'ada', {});
  await kept.idle();
  assert.deepEqual(Object.keys(JSON.parse(await readFile(file, 'utf8')).people), ['8']);
});

test('through the gate: a reminder due while the dsh is stopped reaches the phone at its time, and is not told again when the dsh is back', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-ahead-push-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  let clock = at('2026-11-11T08:00:00Z'), running = true, feed = quietFeed, started = 0, here = true;
  const ada = {id: 7, login: 'ada'}, calls = [], hooks = [];
  const make = () => createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
    known: (login) => here && login === 'ada',
    people: () => (running ? [{user: ada, feed: async () => { started++; return {...feed, at: iso(clock)}; }}] : []),
    send: async (url, request) => { calls.push({url, ...request}); return 201; },
    webhook: {lookup: async () => [{address: '93.184.216.34', family: 4}], request: async (call) => { hooks.push(String(call.body)); return {status: 200}; }}});
  let gate = make();
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const phone = {ecdh, auth: randomBytes(16).toString('base64url')};
  await gate.subscribe(ada, {endpoint: `https://fcm.googleapis.com/send/${randomBytes(8).toString('hex')}`, keys: {p256dh: ecdh.getPublicKey().toString('base64url'), auth: phone.auth}}, 'Phone');
  await gate.webhooks.set(ada, 'https://hooks.example.com/in');
  const told = () => calls.map((call) => JSON.parse(decrypt(phone, call.body))).map((notice) => notice.tag);
  const nine = '2026-11-11T09:00:00.000Z', noon = '2026-11-11T12:00:00.000Z';
  const ahead = [{id: 'reminder:abc:1', sessionId: 's1', title: 'Reminder: Budget', dueAt: nine}, {id: 'reminder:def:1', sessionId: 's2', title: 'Reminder: Trip', dueAt: noon}];
  // Her dsh runs at 08:00 and its feed names two reminders to come. Then it stops (nobody uses it).
  feed = {...quietFeed, ahead};
  await gate.tick(); clock += 20_000; await gate.tick();
  assert.deepEqual(told(), []);
  running = false; const reads = started;
  // 09:00 comes: the phone hears of it within one tick, with the dsh still stopped, and only once.
  for (clock = at(nine) - 60_000; clock <= at(nine) + 5 * 60_000; clock += 20_000) await gate.tick();
  assert.deepEqual(told(), ['reminder:abc:1']);
  const notice = JSON.parse(decrypt(phone, calls[0].body));
  assert.deepEqual([notice.kind, notice.title, notice.body, notice.sessionId], ['reminder', 'Reminder: Budget', 'You asked to be reminded of this chat.', 's1']);
  assert.equal(started, reads, 'no dsh was read or started for it');
  assert.deepEqual(gate.inbox.list(ada).map((entry) => [entry.kind, entry.title, entry.link]), [['reminder', 'Reminder: Budget', '/#vx-open=s1']]);
  // The gate restarts, still without her dsh: nothing is said again.
  await gate.idle(); gate.dispose(); gate = make();
  clock += 60_000; await gate.tick();
  assert.deepEqual(told(), ['reminder:abc:1']);
  // She opens the app at 10:00: her dsh is back, and its feed lists the reminder as due (the note is in it now). It was told: not again.
  running = true; clock = at('2026-11-11T10:00:00Z');
  feed = {...quietFeed, reminders: [{id: 'reminder:abc:1', sessionId: 's1', title: 'Reminder: Budget', message: 'Ask about the quote', dueAt: nine}], ahead: ahead.slice(1)};
  await gate.tick(); clock += 20_000; await gate.tick();
  assert.deepEqual(told(), ['reminder:abc:1']);
  // Even when her inbox no longer keeps it (she was told many other things since).
  for (let n = 0; n < 60; n++) await gate.notify(ada, {kind: 'weekly', title: `News ${n}`, body: '', tag: `news:${n}`});
  assert.equal(gate.inbox.list(ada).some((entry) => entry.title === 'Reminder: Budget'), false);
  calls.length = 0;
  running = false; clock += 20_000; await gate.tick();
  running = true; clock += 20_000; await gate.tick();
  assert.deepEqual(told(), [], 'a first reading after the dsh was away does not tell it twice');
  // With the dsh running at its time, the feed tells the next one, once, and what was kept does not tell it too.
  clock = at(noon) + 5000; feed = {...quietFeed, reminders: [...feed.reminders, {id: 'reminder:def:1', sessionId: 's2', title: 'Reminder: Trip', message: 'Book the train', dueAt: noon}]};
  await gate.tick();
  running = false; clock += 20_000; await gate.tick(); clock += 20_000; await gate.tick();
  assert.deepEqual(told(), ['reminder:def:1']);
  assert.equal(JSON.parse(decrypt(phone, calls[0].body)).body, 'Book the train');
  await gate.webhooks.idle();
  assert.equal(hooks.filter((body) => /"reminder"/.test(body)).length, 2, 'her webhook got one event for each reminder');

  // Quiet hours hold it for the summary like any other notice, and her choice to hear of no reminder is kept.
  calls.length = 0;
  running = true; feed = {...quietFeed, ahead: [{id: 'reminder:night:1', sessionId: 's1', title: 'Reminder: Budget', dueAt: '2026-11-11T23:00:00.000Z'}, {id: 'reminder:off:1', sessionId: 's1', title: 'Reminder: Budget', dueAt: '2026-11-12T10:00:00.000Z'}]};
  clock = at('2026-11-11T20:00:00Z'); await gate.tick();
  await gate.setPrefs(ada, {quiet: {enabled: true, start: '22:00', end: '07:00', timeZone: 'UTC'}});
  running = false;
  clock = at('2026-11-11T23:00:10Z'); await gate.tick(); clock += 20_000; await gate.tick();
  assert.deepEqual(told(), []);
  assert.equal((await gate.state(ada)).held, 1);
  clock = at('2026-11-12T07:00:10Z'); await gate.tick();
  assert.equal(calls.length, 1, 'one summary in the morning');
  await gate.setPrefs(ada, {events: {reminder: false}});
  calls.length = 0;
  clock = at('2026-11-12T10:00:10Z'); await gate.tick();
  assert.deepEqual(told(), []);
  // Someone who is no longer of the harness is told nothing, and what was kept for them goes.
  await gate.setPrefs(ada, {events: {reminder: true}, quiet: {enabled: false}});
  running = true; feed = {...quietFeed, ahead: [{id: 'reminder:late:1', sessionId: 's1', title: 'Reminder: Budget', dueAt: '2026-11-12T12:00:00.000Z'}]};
  clock = at('2026-11-12T11:00:00Z'); await gate.tick();
  running = false; here = false;
  clock = at('2026-11-12T12:00:10Z'); await gate.tick();
  here = true; clock += 20_000; await gate.tick();
  assert.deepEqual(told(), []);
  await gate.idle();
  assert.deepEqual(JSON.parse(await readFile(join(root, 'reminders-ahead.json'), 'utf8')).people['7']?.ahead ?? [], []);
  gate.dispose();
});

// The feed a workbench gives at one moment for these stored reminders (what `feedView` passes on).
const rows = [{id: 's1', title: 'Budget'}];
const feedAt = (reminders, ms) => { const view = remindersView({rows, reminders, now: ms}); return {...quietFeed, at: iso(ms), reminders: dueNotices(view), ahead: aheadNotices(view, reminders)}; };
const minute = (id, time) => `reminder:${id}:${Math.floor(at(time) / 60_000).toString(36)}`;

test('a repeating reminder: the gate tells each time of the series while the dsh is away, under the id the feed gives that time', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-ahead-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  const file = join(root, 'reminders-ahead.json');
  // Every week day at 09:00 in Paris (08:00 UTC in November), from Wednesday 11 November 2026.
  const stored = [{id: 'r1', sessionId: 's1', dueAt: '2026-11-11T08:00:00.000Z', anchor: '2026-11-11T08:00:00.000Z', zone: 'Europe/Paris', repeat: 'weekdays', note: 'private words'}];
  let clock = at('2026-11-11T07:00:00Z');
  let kept = createRemindersKept({storagePath: file, now: () => clock});
  kept.keep('7', 'ada', feedAt(stored, clock));
  assert.deepEqual(kept.list('7'), [{id: minute('r1', '2026-11-11T08:00:00Z'), sessionId: 's1', title: 'Reminder: Budget', dueAt: '2026-11-11T08:00:00.000Z', repeat: 'weekdays', zone: 'Europe/Paris', anchor: '2026-11-11T08:00:00.000Z'}]);
  // Her dsh stops. A tick every ten minutes until Tuesday: Wednesday, Thursday, Friday, not the week end, Monday, Tuesday.
  const tags = [];
  for (; clock < at('2026-11-17T12:00:00Z'); clock += 600_000) {
    for (const entry of given(kept)) tags.push(...entry.notices.map((notice) => notice.tag));
    // The gate restarts on Thursday evening: nothing is said twice, and the series goes on.
    if (clock === at('2026-11-12T20:00:00Z')) { await kept.idle(); kept = createRemindersKept({storagePath: file, now: () => clock}); }
  }
  const days = ['2026-11-11', '2026-11-12', '2026-11-13', '2026-11-16', '2026-11-17'].map((day) => minute('r1', `${day}T08:00:00Z`));
  assert.deepEqual(tags, days);
  // Each is the id the feed names that time with: a dsh that is back at any of those moments tells nothing again.
  for (const day of ['2026-11-11', '2026-11-12', '2026-11-13', '2026-11-16', '2026-11-17']) assert.equal(feedAt(stored, at(`${day}T08:00:30Z`)).reminders[0].id, minute('r1', `${day}T08:00:00Z`));
  assert.equal(kept.told('7', feedAt(stored, clock).reminders[0].id), true);
  // The file stays small: one entry at the next time, one remembered tag, and never the note.
  await kept.idle();
  const person = JSON.parse(await readFile(file, 'utf8')).people['7'];
  assert.deepEqual([person.ahead.map((entry) => entry.dueAt), person.told.map((entry) => entry.tag)], [['2026-11-18T08:00:00.000Z'], [days.at(-1)]]);
  assert.doesNotMatch(JSON.stringify(person), /private words/);
});

test('a series that was stopped ("Stop repeating"): the gate keeps its next time only, tells it once, and nothing after', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-ahead-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  const file = join(root, 'reminders-ahead.json');
  const data = {reminders: [{id: 'r1', sessionId: 's1', dueAt: '2026-11-11T08:00:00.000Z', anchor: '2026-11-11T08:00:00.000Z', zone: 'Europe/Paris', repeat: 'day'}]};
  let clock = at('2026-11-11T07:00:00Z');
  const kept = createRemindersKept({storagePath: file, now: () => clock});
  kept.keep('7', 'ada', feedAt(data.reminders, clock));
  assert.equal(kept.list('7')[0].repeat, 'day');
  // She stops it; the next reading of her feed names the same time, with nothing of the series.
  changeReminders(data, {action: 'reminder.stop', id: 'r1'}, {known: new Set(['s1']), now: () => clock});
  kept.keep('7', 'ada', feedAt(data.reminders, clock));
  assert.deepEqual(kept.list('7'), [{id: minute('r1', '2026-11-11T08:00:00Z'), sessionId: 's1', title: 'Reminder: Budget', dueAt: '2026-11-11T08:00:00.000Z'}]);
  await kept.idle();
  assert.doesNotMatch(await readFile(file, 'utf8'), /repeat|anchor|Europe/);
  // Her dsh stops for four days: told at its time, once, and no other morning.
  const tags = [];
  for (; clock < at('2026-11-15T12:00:00Z'); clock += 600_000) for (const entry of given(kept)) tags.push(...entry.notices.map((notice) => notice.tag));
  assert.deepEqual(tags, [minute('r1', '2026-11-11T08:00:00Z')]);
  assert.deepEqual(kept.list('7'), []);
});

test('a repeating reminder that is due when the dsh stops: the feed told this time, the gate tells the next ones', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-ahead-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  const stored = [{id: 'r1', sessionId: 's1', dueAt: '2026-11-11T08:00:00.000Z', anchor: '2026-11-11T08:00:00.000Z', zone: 'UTC', repeat: 'day'}];
  let clock = at('2026-11-11T08:05:00Z');
  const kept = createRemindersKept({storagePath: join(root, 'reminders-ahead.json'), now: () => clock});
  // Her dsh runs: the feed names Wednesday as due (it tells it), and gives Thursday as the time to come.
  const feed = feedAt(stored, clock);
  assert.deepEqual([feed.reminders.map((item) => item.id), feed.ahead], [[minute('r1', '2026-11-11T08:00:00Z')], [{id: minute('r1', '2026-11-12T08:00:00Z'), sessionId: 's1', title: 'Reminder: Budget', dueAt: '2026-11-12T08:00:00.000Z', repeat: 'day', zone: 'UTC', anchor: '2026-11-11T08:00:00.000Z'}]]);
  kept.keep('7', 'ada', feed);
  assert.deepEqual(given(kept), [], 'Wednesday is the feed\'s to tell');
  // The dsh stops, and she never said Done.
  clock = at('2026-11-12T08:00:20Z');
  assert.deepEqual(given(kept).flatMap((entry) => entry.notices.map((notice) => notice.tag)), [minute('r1', '2026-11-12T08:00:00Z')]);
  assert.equal(feedAt(stored, clock).reminders[0].id, minute('r1', '2026-11-12T08:00:00Z'), 'the id the feed gives Thursday');
  // Nobody ran for four days (the gate too): only the last time is told, as the feed would.
  clock = at('2026-11-16T10:00:00Z');
  assert.deepEqual(given(kept).flatMap((entry) => entry.notices.map((notice) => notice.tag)), [feedAt(stored, clock).reminders[0].id]);
  assert.deepEqual([given(kept), kept.list('7').map((entry) => entry.dueAt)], [[], ['2026-11-17T08:00:00.000Z']]);
  // The feed told a time while her dsh ran: the gate, asked later with the same list, does not tell that time again.
  kept.keep('7', 'ada', feedAt(stored, at('2026-11-17T08:00:30Z')));
  clock = at('2026-11-17T09:00:00Z');
  assert.deepEqual(given(kept), []);
  await kept.idle();
});

test('a series the gate can not read is a reminder told once, and nothing hangs', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-ahead-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  let clock = at('2026-11-11T07:00:00Z');
  const kept = createRemindersKept({storagePath: join(root, 'reminders-ahead.json'), now: () => clock});
  const good = {id: minute('ok', '2026-11-11T08:00:00Z'), sessionId: 's1', title: 'Reminder: Budget', dueAt: '2026-11-11T08:00:00.000Z', repeat: 'day', zone: 'UTC', anchor: '2026-11-11T08:00:00.000Z'};
  kept.keep('7', 'ada', {ahead: [good,
    {...good, id: minute('a', '2026-11-11T08:00:00Z'), repeat: 'fortnight'}, {...good, id: minute('b', '2026-11-11T08:00:00Z'), zone: 'Mars/Phobos'}, {...good, id: minute('c', '2026-11-11T08:00:00Z'), zone: 5},
    {...good, id: minute('d', '2026-11-11T08:00:00Z'), anchor: 'never'}, {...good, id: minute('e', '2026-11-11T08:00:00Z'), anchor: '+275760-09-13T00:00:00.000Z'}, {...good, id: minute('f', '2026-11-11T08:00:00Z'), anchor: '0001-01-01T00:00:00.000Z'},
    {...good, id: 'reminder:g:1'}, {...good, id: 'reminder:h'}, {...good, id: minute('i', '2026-11-11T08:00:00Z'), anchor: 'x'.repeat(41)}]});
  assert.deepEqual(kept.list('7').map((entry) => entry.repeat ?? ''), ['day', '', '', '', '', '', '', '', '', '']);
  clock = at('2026-11-12T08:00:30Z');
  const tags = [...given(kept), ...given(kept)].flatMap((entry) => entry.notices.map((notice) => notice.tag));
  assert.equal(tags.length, 10);
  assert.deepEqual([given(kept), kept.list('7').map((entry) => entry.id)], [[], [minute('ok', '2026-11-13T08:00:00Z')]]);
  await kept.idle();
});

test('a reminder counts as told only once its person was told: a failure for one stops nobody else and is tried again', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-ahead-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  let clock = at('2026-11-11T08:00:00Z');
  const lines = [], kept = createRemindersKept({storagePath: join(root, 'reminders-ahead.json'), now: () => clock, log: (text) => lines.push(text)});
  kept.keep('7', 'ada', {ahead: [item('a:1', '2026-11-11T09:00:00.000Z')]});
  kept.keep('8', 'grace', {ahead: [item('g:1', '2026-11-11T09:00:00.000Z')]});
  clock = at('2026-11-11T09:00:10Z');
  // Nothing was told yet when `due` returned: a gate that stops here loses nothing.
  assert.equal(kept.due().length, 2);
  assert.deepEqual([kept.told('7', 'reminder:a:1'), kept.list('7').length], [false, 1]);
  const heard = [];
  let broken = true;
  const announce = async ({login, notices}) => { if (broken && login === 'ada') throw new Error('the store could not be read'); heard.push(...notices.map((notice) => `${login} ${notice.tag}`)); return 1; };
  assert.equal(await kept.tell(new Set(), {announce}), 1);
  assert.deepEqual([heard, kept.told('7', 'reminder:a:1'), kept.told('8', 'reminder:g:1'), kept.list('7').length, kept.list('8').length], [['grace reminder:g:1'], false, true, 1, 0]);
  assert.match(lines.join('\n'), /@ada was not told.*the store could not be read/);
  // The next tick: hers is told, and Grace's is not told again.
  broken = false; clock += 20_000;
  assert.equal(await kept.tell(new Set(), {announce}), 1);
  assert.deepEqual([heard, kept.told('7', 'reminder:a:1'), kept.list('7')], [['grace reminder:g:1', 'ada reminder:a:1'], true, []]);
  assert.equal(await kept.tell(new Set(), {announce}), 0);
  await kept.idle();
});

test('through the gate: each time of a series reaches the phone once, from the gate or from the feed, across restarts', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-ahead-push-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  const stored = [{id: 'r1', sessionId: 's1', dueAt: '2026-11-11T09:00:00.000Z', anchor: '2026-11-11T09:00:00.000Z', zone: 'UTC', repeat: 'day', note: 'Stand-up'}];
  let clock = at('2026-11-11T08:00:00Z'), running = true;
  const ada = {id: 7, login: 'ada'}, calls = [];
  const make = () => createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
    people: () => (running ? [{user: ada, feed: async () => feedAt(stored, clock)}] : []),
    send: async (url, request) => { calls.push({url, ...request}); return 201; }});
  let gate = make();
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const phone = {ecdh, auth: randomBytes(16).toString('base64url')};
  await gate.subscribe(ada, {endpoint: `https://fcm.googleapis.com/send/${randomBytes(8).toString('hex')}`, keys: {p256dh: ecdh.getPublicKey().toString('base64url'), auth: phone.auth}}, 'Phone');
  const told = () => calls.map((call) => JSON.parse(decrypt(phone, call.body)).tag);
  const day = (n) => minute('r1', `2026-11-${n}T09:00:00Z`);
  const until = async (time, step = 600_000) => { for (; clock < at(time); clock += step) await gate.tick(); clock = at(time); await gate.tick(); };
  const restart = async () => { await gate.idle(); gate.dispose(); gate = make(); };
  await gate.tick();
  // Wednesday: her dsh is stopped at 09:00. The gate tells it.
  running = false; await until('2026-11-11T09:10:00Z');
  assert.deepEqual(told(), [day(11)]);
  // She opens the app at 10:00 and leaves the reminder due: the feed names Wednesday, which she heard.
  running = true; await until('2026-11-11T10:00:00Z', 20_000);
  assert.deepEqual(told(), [day(11)]);
  // Thursday 09:00, her dsh still runs: the feed tells the new time.
  await until('2026-11-12T09:00:20Z');
  assert.deepEqual(told(), [day(11), day(12)]);
  // It stops with the reminder still due. The gate restarts in the night. Friday and Saturday are told by the gate.
  running = false; await until('2026-11-13T02:00:00Z'); await restart();
  await until('2026-11-14T09:10:00Z');
  assert.deepEqual(told(), [day(11), day(12), day(13), day(14)]);
  // The gate restarts, then her dsh is back on Saturday afternoon: nothing again.
  await restart(); await gate.tick();
  running = true; await until('2026-11-14T15:00:00Z');
  assert.deepEqual(told(), [day(11), day(12), day(13), day(14)]);
  // A restart of the gate with her dsh running, then Sunday by the feed, then her dsh stops: Monday by the gate.
  await restart(); await until('2026-11-15T09:00:20Z');
  running = false; await until('2026-11-16T09:10:00Z');
  running = true; await until('2026-11-16T09:20:00Z', 20_000);
  assert.deepEqual(told(), [11, 12, 13, 14, 15, 16].map(day));
  assert.equal(new Set(told()).size, 6);
  await gate.idle(); gate.dispose();
});

test('a kept file that can not be read, or holds anything at all, starts again or is read for what is sound: nothing throws', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'vertex-ahead-odd-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const clock = at('2026-11-11T10:00:00Z'), minutes = (value) => Math.floor(at(value) / 60_000).toString(36);
  const good = {id: `reminder:w:${minutes('2020-01-01T08:00:00Z')}`, sessionId: 's', title: 'Reminder: Old', dueAt: '2020-01-01T08:00:00.000Z', repeat: 'week', zone: 'Europe/Paris', anchor: '2020-01-01T08:00:00.000Z'};
  const files = {
    'array.json': '[]', 'null.json': 'null', 'empty.json': '', 'people-list.json': '{"people":[]}', 'people-text.json': '{"people":"x"}',
    'half.json': '{"version":1,"people":{"7":{"login":"ada","ahead":[{"id":"reminder:a:1","sessionId":"s"',
    'odd.json': JSON.stringify({version: 9, people: {
      a: 'text', b: [], c: null, d: {login: 5, ahead: 'no', told: 7},
      e: {login: 'eve', ahead: [null, 5, 'x', {id: 'reminder:bad', sessionId: 's', dueAt: 'never'}, {id: 'no', sessionId: 's', dueAt: '2026-11-11T09:00:00Z'}, {id: 'reminder:odd:1', sessionId: 's1', title: {a: 1}, dueAt: '2026-11-11T09:00:00Z', repeat: 'day', zone: 'Mars/Olympus', anchor: 'x'}], told: [null, 3, {tag: 5}, {tag: 'reminder:t:1', at: 'no date'}]},
      f: {login: 'fay', ahead: [good]},
    }}),
  };
  for (const [name, text] of Object.entries(files)) {
    const lines = [], file = join(dir, name);
    await writeFile(file, text);
    const kept = createRemindersKept({storagePath: file, now: () => clock, log: (line) => lines.push(line)});
    const out = kept.due(new Set());
    if (name !== 'odd.json') {
      assert.deepEqual(out, [], name);
      assert.equal(lines.length, name.startsWith('people-') ? 0 : 1, `${name}: said once in the log`);
    } else {
      // What can be read is told: a reminder with an odd title and a series nobody can read (told once), and the last time of a sound series.
      assert.deepEqual(out.map((entry) => [entry.key, entry.login, entry.notices.map((notice) => notice.tag)]), [['e', 'eve', ['reminder:odd:1']], ['f', 'fay', [`reminder:w:${minutes('2026-11-11T08:00:00Z')}`]]]);
      assert.equal(kept.told('e', 'reminder:t:1'), false, 'a remembered tag with no date is not remembered');
      for (const entry of out) kept.mark(entry.key, entry.notices);
      assert.deepEqual(kept.due(new Set()), []);
      assert.deepEqual(kept.list('e'), []);
      assert.deepEqual(kept.list('f').map((entry) => entry.dueAt), ['2026-11-18T08:00:00.000Z']);
      for (const key of ['a', 'b', 'c', 'nobody', 'constructor', '__proto__']) { assert.deepEqual(kept.list(key), [], key); assert.equal(kept.told(key, 'reminder:t:1'), false, key); }
    }
    // It works from there on, also for a person whose key is a name every object has.
    for (const key of ['constructor', '__proto__', '7']) kept.keep(key, `p-${key}`, {ahead: [item(`k:${minutes('2026-11-11T09:59:00Z')}`, '2026-11-11T09:59:00Z')]});
    assert.deepEqual(kept.due(new Set()).map((entry) => [entry.key, entry.login]).filter(([key]) => ['constructor', '__proto__', '7'].includes(key)).sort(), [['7', 'p-7'], ['__proto__', 'p-__proto__'], ['constructor', 'p-constructor']], name);
    await kept.idle();
    const again = createRemindersKept({storagePath: file, now: () => clock});
    assert.deepEqual(['constructor', '__proto__', '7'].map((key) => again.list(key).length), [1, 1, 1], `${name}: written and read again`);
  }
});

test('the kept file stays small: one remembered time per reminder however long a series runs, and a cap on what is remembered', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'vertex-ahead-grow-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const file = join(dir, 'reminders-ahead.json'), minutes = (ms) => Math.floor(ms / 60_000).toString(36);
  let clock = at('2026-03-01T07:00:00Z');
  let kept = createRemindersKept({storagePath: file, now: () => clock});
  const series = (id) => item(`${id}:${minutes(at('2026-03-01T08:00:00Z'))}`, '2026-03-01T08:00:00.000Z', {repeat: 'day', zone: 'Europe/Paris', anchor: '2026-03-01T08:00:00.000Z'});
  kept.keep('7', 'ada', {ahead: [series('a'), series('b')]});
  // Bo has one reminder to come: what is told to Ada never touches it.
  kept.keep('8', 'bo', {ahead: [item('z:1', '2027-06-01T08:00:00Z')]});
  const heard = [];
  // A hundred days with no dsh, the gate restarted every ten: each morning is told once, at 09:00 in Paris whatever the season.
  for (let day = 0; day < 100; day++) {
    clock = at('2026-03-01T08:00:30Z') + day * 86_400_000;
    if (day % 10 === 9) { await kept.idle(); kept = createRemindersKept({storagePath: file, now: () => clock}); }
    for (const entry of given(kept, new Set())) heard.push(...entry.notices.map((notice) => `${entry.login} ${notice.tag}`));
  }
  assert.equal(heard.length, 200);
  assert.equal(new Set(heard).size, 200, 'no morning twice');
  assert(heard.every((line) => line.startsWith('ada reminder:')), 'only Ada is told');
  // 29 March 2026: the clocks of Paris moved, the series follows them (07:00 UTC from then on).
  assert(heard.includes(`ada reminder:a:${minutes(at('2026-03-28T08:00:00Z'))}`) && heard.includes(`ada reminder:a:${minutes(at('2026-03-29T07:00:00Z'))}`));
  await kept.idle();
  const saved = JSON.parse(await readFile(file, 'utf8'));
  assert.deepEqual([saved.people['7'].ahead.length, saved.people['7'].told.length], [2, 2], 'one entry and one remembered time per reminder');
  assert.deepEqual(saved.people['8'].ahead.map((entry) => entry.id), ['reminder:z:1']);
  assert((await readFile(file, 'utf8')).length < 1500);
  // Reminders told once each: what is remembered of them is capped (the oldest go), and forgotten after TOLD_DAYS.
  for (let round = 0; round < 3; round++) {
    kept.keep('9', 'cy', {ahead: Array.from({length: AHEAD_MAX}, (_, index) => item(`once${round}x${index}:1`, iso(clock - 60_000)))});
    for (let turn = 0; turn < AHEAD_MAX / 5; turn++) given(kept, new Set(['7', '8']));
  }
  await kept.idle();
  const after = JSON.parse(await readFile(file, 'utf8')).people['9'];
  assert.deepEqual([after.ahead.length, after.told.length], [0, TOLD_MAX]);
  assert.equal(kept.told('9', 'reminder:once2x49:1'), true);
  assert.equal(kept.told('9', 'reminder:once0x0:1'), false, 'the oldest left');
  clock += (TOLD_DAYS + 1) * 86_400_000;
  assert.equal(kept.told('9', 'reminder:once2x49:1'), false);
  // Their next feed, with nothing to come, removes what is left of them.
  kept.keep('9', 'cy', {ahead: []});
  await kept.idle();
  assert.equal(JSON.parse(await readFile(file, 'utf8')).people['9'], undefined);
});

test('someone who leaves the harness: what was kept for them goes at once, and a login the gate does not know is never told', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-ahead-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  const file = join(root, 'reminders-ahead.json');
  let clock = at('2026-11-11T08:00:00Z');
  const lines = [];
  let kept = createRemindersKept({storagePath: file, now: () => clock, log: (line) => lines.push(line)});
  const series = {repeat: 'day', zone: 'Europe/Paris', anchor: '2026-11-11T08:30:00.000Z'};
  kept.keep('7', 'ada', {ahead: [item('a:1', '2026-11-11T09:00:00.000Z')]});
  kept.keep('8', 'Grace', {ahead: [item('g:1', '2026-11-11T09:00:00.000Z'), {...item(`g2:${Math.floor(at('2026-11-11T08:30:00Z') / 60_000).toString(36)}`, '2026-11-11T08:30:00.000Z'), ...series}]});
  kept.keep('9', 'bob', {ahead: [item('b:1', '2026-11-11T09:00:00.000Z')]});
  // Bob was told one from here, then has nothing to come: what was told is still kept under his login.
  clock = at('2026-11-11T09:00:10Z');
  const members = new Set(['ada', 'grace', 'bob']);
  const only = (login) => members.has(login.toLowerCase());
  assert.deepEqual(given(kept, new Set(['7', '8']), {only}).map((entry) => entry.login), ['bob']);
  // Grace is removed by an admin: her times to come and what was told go at once, whatever the case of the login. Nobody else is touched.
  assert.equal(kept.forget('grace'), 1);
  assert.deepEqual([kept.list('8'), kept.list('7').length, kept.told('9', 'reminder:b:1')], [[], 1, true]);
  await kept.idle();
  assert.deepEqual(Object.keys(JSON.parse(await readFile(file, 'utf8')).people).sort(), ['7', '9']);
  // Nothing of hers is told later, at any time of her series, across a restart of the gate.
  kept = createRemindersKept({storagePath: file, now: () => clock, log: (line) => lines.push(line)});
  members.delete('grace');
  const heard = [];
  for (; clock < at('2026-11-13T12:00:00Z'); clock += 1_800_000) for (const entry of given(kept, new Set(), {only})) heard.push(`${entry.login} ${entry.notices.map((notice) => notice.tag).join(' ')}`);
  assert.deepEqual(heard, ['ada reminder:a:1']);
  // Forgetting someone with nothing kept, or nobody, changes nothing; a name every object has is nobody.
  await kept.idle();
  const before = await readFile(file, 'utf8');
  assert.deepEqual([kept.forget('grace'), kept.forget(''), kept.forget(null), kept.forget(undefined), kept.forget('constructor'), kept.forget('__proto__')], [0, 0, 0, 0, 0, 0]);
  await kept.idle();
  assert.equal(await readFile(file, 'utf8'), before);
  // A dsh that was still being read while she was removed leaves a list again: she is no longer known, so it is never told and goes at the next tick.
  kept.keep('8', 'Grace', {ahead: [item('g:9', iso(clock - 60_000))]});
  assert.deepEqual(given(kept, new Set(), {only}), []);
  assert.deepEqual(kept.list('8'), []);
  // The same login given to someone else later starts with nothing: not her times, not what she was told.
  members.add('grace');
  assert.deepEqual([given(kept, new Set(), {only}), kept.told('8', 'reminder:g:1')], [[], false]);
  await kept.idle();
});

test('when the people of the harness can not be read, nothing kept is removed and nothing is told; unknown logins go a few at a time', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-ahead-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  const file = join(root, 'reminders-ahead.json');
  let clock = at('2026-11-11T08:00:00Z');
  const lines = [];
  const kept = createRemindersKept({storagePath: file, now: () => clock, log: (line) => lines.push(line)});
  kept.keep('7', 'ada', {ahead: [item('a:1', '2026-11-11T09:00:00.000Z')]});
  kept.keep('8', 'grace', {ahead: [item('g:1', '2026-11-11T09:00:00.000Z')]});
  await kept.idle();
  const before = await readFile(file, 'utf8');
  clock = at('2026-11-11T09:00:10Z');
  // The list of people can not be read: nobody is told (they may have left), and nothing is removed (they may not have).
  let asked = 0;
  const broken = () => { asked++; throw new Error('users.json can not be read'); };
  assert.deepEqual(given(kept, new Set(), {only: broken}), []);
  assert.equal(await kept.tell(new Set(), {only: broken, announce: async () => { throw new Error('nobody is announced'); }}), 0);
  assert.deepEqual([asked, kept.list('7').length, kept.list('8').length], [4, 1, 1]);
  await kept.idle();
  assert.equal(await readFile(file, 'utf8'), before, 'the file is as it was');
  assert.deepEqual(lines, ['reminders: the people of the harness could not be read for 2 kept list(s): nothing told, nothing removed'], 'said once, not at each tick');
  // Read for one, not for the other: the one who is known is told, the other waits, with what was kept.
  assert.deepEqual(given(kept, new Set(), {only: (login) => { if (login === 'grace') throw new Error('not now'); return true; }}).map((entry) => entry.login), ['ada']);
  assert.equal(kept.list('8').length, 1);
  // The people can be read again: she is told then, once.
  assert.deepEqual(given(kept, new Set(), {only: () => true}).map((entry) => [entry.login, entry.notices.map((notice) => notice.tag)]), [['grace', ['reminder:g:1']]]);
  assert.deepEqual(given(kept, new Set(), {only: () => true}), []);
  // Many logins the gate does not know (a list of people read wrong): never told, and forgotten a few at each tick, not all at once.
  const many = FORGET_AT_ONCE + 5;
  for (let n = 0; n < many; n++) kept.keep(`k${n}`, `left${n}`, {ahead: [item(`x${n}:1`, iso(clock - 60_000))]});
  const left = () => Array.from({length: many}, (_, n) => kept.list(`k${n}`).length).reduce((sum, count) => sum + count, 0);
  assert.deepEqual([given(kept, new Set(), {only: (login) => !login.startsWith('left')}), left()], [[], 5]);
  // The list is read right at the next tick: those that are still kept are told after all.
  assert.equal(given(kept, new Set(), {only: () => true}).length, 5);
  for (let n = 0; n < many; n++) kept.keep(`k${n}`, `left${n}`, {ahead: [item(`y${n}:1`, iso(clock - 60_000))]});
  // (Ada and Grace are two of the twenty of this tick.)
  assert.deepEqual([given(kept, new Set(), {only: () => false}), left()], [[], 7]);
  assert.deepEqual([given(kept, new Set(), {only: () => false}), left()], [[], 0]);
  await kept.idle();
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).people, {});
});

test('through the gate: a person who is removed is forgotten at once, and the gate is wired to say so and to never guess', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-ahead-push-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  let clock = at('2026-11-11T08:00:00Z'), running = true, readable = true;
  const ada = {id: 7, login: 'ada'}, calls = [], members = new Set(['ada']);
  const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
    known: (login) => { if (!readable) throw new Error('no people to read'); return members.has(login); },
    people: () => (running ? [{user: ada, feed: async () => ({...quietFeed, at: iso(clock), ahead: [{id: 'reminder:abc:1', sessionId: 's1', title: 'Reminder: Budget', dueAt: '2026-11-11T09:00:00.000Z'}]})}] : []),
    send: async (url, request) => { calls.push({url, ...request}); return 201; }});
  t.after(() => gate.dispose());
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const phone = {ecdh, auth: randomBytes(16).toString('base64url')};
  await gate.subscribe(ada, {endpoint: `https://fcm.googleapis.com/send/${randomBytes(8).toString('hex')}`, keys: {p256dh: ecdh.getPublicKey().toString('base64url'), auth: phone.auth}}, 'Phone');
  const told = () => calls.map((call) => JSON.parse(decrypt(phone, call.body))).map((notice) => notice.tag);
  const keptFor = async () => { await gate.idle(); return JSON.parse(await readFile(join(root, 'reminders-ahead.json'), 'utf8')).people['7']?.ahead ?? []; };
  await gate.tick(); clock += 20_000; await gate.tick();
  assert.equal((await keptFor()).length, 1);
  // Her dsh stops, and the people can not be read at 09:00: she is not told, and her reminder is still kept.
  running = false; readable = false;
  clock = at('2026-11-11T09:00:10Z'); await gate.tick();
  assert.deepEqual([told(), (await keptFor()).length], [[], 1]);
  // Read again: told, once.
  readable = true; clock += 20_000; await gate.tick(); clock += 20_000; await gate.tick();
  assert.deepEqual(told(), ['reminder:abc:1']);
  // A new one is kept, then an admin removes her: it goes at once, before any tick, and is never told (her phone is still subscribed).
  running = true; clock = at('2026-11-11T10:00:00Z');
  await gate.tick();
  assert.equal((await keptFor()).length, 1);
  running = false; members.delete('ada');
  assert.equal(gate.left('ada'), 1);
  assert.deepEqual(await keptFor(), []);
  calls.length = 0;
  clock = at('2026-11-12T09:00:10Z'); await gate.tick();
  assert.deepEqual(told(), []);
  // gate.mjs: the route that removes a person says so, and the gate never takes an unread list of people for "nobody".
  const source = await readFile(new URL('../gate.mjs', import.meta.url), 'utf8');
  assert.match(source, /const gone = await users\.removeUser\(rest\[0\], \{ deleteData \}\)[^]{0,400}pushGate\.left\(gone\.login\)/);
  assert.match(source, /known: \(login\) => \{ if \(!users\.listUsers\(\)\.length\) throw new Error\('no people to read'\); return Boolean\(users\.getUser\(login\)\) \}/);
});

test('the people can not be read for days: said once, nothing told, the file does not grow, and everyone is told once when they can be read again', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-ahead-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  const file = join(root, 'reminders-ahead.json');
  let clock = at('2026-11-11T08:00:00Z');
  const lines = [], series = {repeat: 'day', zone: 'UTC', anchor: '2026-11-11T09:00:00.000Z'};
  const kept = createRemindersKept({storagePath: file, now: () => clock, log: (line) => lines.push(line)});
  kept.keep('7', 'ada', {ahead: [{...item(`a:${Math.floor(at('2026-11-11T09:00:00Z') / 60_000).toString(36)}`, '2026-11-11T09:00:00.000Z'), ...series}]});
  kept.keep('8', 'grace', {ahead: [item('g:1', '2026-11-11T09:00:00.000Z')]});
  await kept.idle();
  const before = await readFile(file, 'utf8');
  const broken = () => { throw new Error('no people to read'); };
  // Three days of ticks, every 20 s, with a series that comes due each day.
  let heard = 0;
  for (; clock < at('2026-11-14T08:00:00Z'); clock += 20_000) heard += given(kept, new Set(), {only: broken}).length;
  await kept.idle();
  assert.deepEqual([heard, await readFile(file, 'utf8')], [0, before], 'nothing told, and the file is as it was');
  assert.deepEqual(lines, ['reminders: the people of the harness could not be read for 2 kept list(s): nothing told, nothing removed'], 'one line for the whole stretch');
  // Read again: the series is told at its last time only, the other one is no longer news after three days... it is within a week, so it is told too. Each once.
  const told = given(kept, new Set(), {only: () => true}).map((entry) => [entry.login, entry.notices.map((notice) => notice.tag)]);
  assert.deepEqual(told, [['ada', [`reminder:a:${Math.floor(at('2026-11-13T09:00:00Z') / 60_000).toString(36)}`]], ['grace', ['reminder:g:1']]]);
  assert.deepEqual(given(kept, new Set(), {only: () => true}), []);
  assert.equal(lines.at(-1), 'reminders: the people of the harness can be read again');
  // A new stretch is said again, once.
  kept.keep('8', 'grace', {ahead: [item('g:2', iso(clock + 60_000))]});
  for (let n = 0; n < 5; n++) given(kept, new Set(), {only: broken});
  assert.deepEqual(lines.slice(-2), ['reminders: the people of the harness can be read again', 'reminders: the people of the harness could not be read for 2 kept list(s): nothing told, nothing removed']);
  // The last writes end before the folder is removed.
  await kept.idle();
});

test('through the gate: a person removed while their dsh is being read is not told later, whatever the case of the login', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-ahead-push-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  let clock = at('2026-11-11T08:00:00Z'), running = true, release = null;
  const ada = {id: 7, login: 'ada'}, calls = [], members = new Set(['ada']);
  const feed = () => ({...quietFeed, at: iso(clock), ahead: [{id: 'reminder:abc:1', sessionId: 's1', title: 'Reminder: Budget', dueAt: '2026-11-11T09:00:00.000Z'}]});
  const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
    known: (login) => members.has(login.toLowerCase()),
    people: () => (running ? [{user: ada, feed: () => new Promise((done) => { release = () => done(feed()); })}] : []),
    send: async (url, request) => { calls.push({url, ...request}); return 201; }});
  t.after(() => gate.dispose());
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const phone = {ecdh, auth: randomBytes(16).toString('base64url')};
  await gate.subscribe(ada, {endpoint: `https://fcm.googleapis.com/send/${randomBytes(8).toString('hex')}`, keys: {p256dh: ecdh.getPublicKey().toString('base64url'), auth: phone.auth}}, 'Phone');
  const told = () => calls.map((call) => JSON.parse(decrypt(phone, call.body))).map((notice) => notice.tag);
  const keptFor = async () => { await gate.idle(); return JSON.parse(await readFile(join(root, 'reminders-ahead.json'), 'utf8')).people['7']?.ahead ?? []; };
  const waitFeed = async () => { for (const until = Date.now() + 10_000; !release && Date.now() < until;) await new Promise((done) => setImmediate(done)); assert(release, 'the feed is being read'); };
  let tick = gate.tick(); await waitFeed(); release(); release = null; await tick;
  assert.equal((await keptFor()).length, 1);
  // A tick is reading her dsh when an admin removes her (the login as the admin typed it).
  clock += 20_000;
  tick = gate.tick(); await waitFeed();
  members.delete('ada');
  assert.equal(gate.left('Ada'), 1);
  release(); release = null; await tick;
  // The reading that was on its way may have left her list again: she is no longer known, so nothing is told at 09:00 and it goes.
  running = false; clock = at('2026-11-11T09:00:10Z');
  await gate.tick(); clock += 20_000; await gate.tick();
  assert.deepEqual([told(), await keptFor()], [[], []]);
  assert.deepEqual(JSON.parse(await readFile(join(root, 'reminders-ahead.json'), 'utf8')).people, {});
});
