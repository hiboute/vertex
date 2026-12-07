// What the gate keeps on disk about a wait for Go (its limit, on the entry of the inbox), and what it
// does with it: a wait whose limit passed while the gate was down is told when the gate is back, once.
import assert from 'node:assert/strict';
import {createECDH, randomBytes} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createInbox} from './inbox.mjs';
import {WENT_ALONE, changes, createPushGate} from './push.mjs';

const T0 = Date.parse('2026-11-11T10:00:00Z'), iso = (ms) => new Date(ms).toISOString();
const UNTIL = T0 + 30 * 60_000;
const WAIT_ENDED = 'A mission stopped: nobody said Go in time';
const run = (id, status, more = {}) => ({id, name: `Run ${id}`, status, createdAt: iso(T0 - 3_600_000), ...more});
const waiting = (id, more = {}) => run(id, 'waiting', {waitId: 'publish@1', waitTitle: 'Publish', waitUntil: iso(UNTIL), waitDefault: 'go', ...more});
const feedOf = (at, ...runs) => ({pending: [], running: [], runs, at: iso(at)});
const waitNotice = (id, waitId = 'publish@1') => ({kind: 'mission_waiting', title: 'A mission waits for you', body: `Run ${id}: say Go or Stop before the step "Publish".`, tag: `run:${id}`, panel: 'missions', waitId});

test('the inbox keeps the limit of a wait a reading saw open, and that a wait was seen closed', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'waits-kept-'));
  let clock = T0;
  const inbox = createInbox({storagePath: join(root, 'inbox.json'), now: () => clock});
  t.after(async () => { await inbox.idle(); await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  for (const id of ['go', 'stop', 'free', 'gone']) inbox.add('ada', 'ada', waitNotice(id));
  inbox.add('ada', 'ada', {kind: 'answer', title: 'Answer ready', body: 'A chat', tag: 'turn:s1', sessionId: 's1'});
  const wait = (id) => inbox.list('ada').find((entry) => entry.wait?.runId === id).wait;
  // Nothing is known of a limit before a reading says it.
  assert.deepEqual(wait('go'), {runId: 'go', waitId: 'publish@1'});
  assert.deepEqual(inbox.waitsPast('ada', UNTIL + 1), []);
  assert.equal(inbox.waitsSeen('ada', [waiting('go'), waiting('stop', {waitDefault: 'stop'}), waiting('free', {waitUntil: undefined, waitDefault: undefined}), run('gone', 'running')]), 4);
  assert.deepEqual(wait('go'), {runId: 'go', waitId: 'publish@1', limit: {until: iso(UNTIL), answer: 'go'}});
  assert.deepEqual(wait('stop').limit, {until: iso(UNTIL), answer: 'stop'});
  assert.deepEqual(wait('free').limit, {until: null, answer: 'stop'}, 'a wait with no limit is known as such');
  assert.deepEqual(wait('gone'), {runId: 'gone', waitId: 'publish@1', closed: true});
  // The same reading again writes nothing.
  assert.equal(inbox.waitsSeen('ada', [waiting('go'), waiting('stop', {waitDefault: 'stop'}), waiting('free', {waitUntil: undefined, waitDefault: undefined}), run('gone', 'running')]), 0);
  assert.equal(inbox.waitsSeen('ada', undefined), 0, 'a feed with no runs says nothing');
  // Before the limit nothing is past; after it, the two waits with a limit, and never the one seen closed or the one with no limit.
  assert.deepEqual(inbox.waitsPast('ada', UNTIL - 1), []);
  assert.deepEqual(inbox.waitsPast('ada', UNTIL), [{runId: 'go', waitId: 'publish@1', until: UNTIL, answer: 'go', title: 'Publish'}, {runId: 'stop', waitId: 'publish@1', until: UNTIL, answer: 'stop', title: 'Publish'}]);
  // Kept on disk: another gate reads the same.
  await inbox.idle();
  const again = createInbox({storagePath: join(root, 'inbox.json'), now: () => clock});
  assert.deepEqual(again.waitsPast('ada', UNTIL).map((item) => item.runId), ['go', 'stop']);
  await again.idle();
  // An answered wait is no longer asked about, and a wait of the run that is not the one of the entry closes it.
  inbox.settle('ada', inbox.list('ada').find((entry) => entry.wait?.runId === 'go').id, 'started');
  inbox.waitsSeen('ada', [waiting('stop', {waitId: 'deploy@2'})]);
  assert.deepEqual(inbox.waitsPast('ada', UNTIL), []);
});

test('a first reading tells the waits whose kept limit passed and that ended meanwhile, and no other', () => {
  const past = (answer, more = {}) => [{runId: 'r1', waitId: 'publish@1', until: UNTIL, answer, title: 'Publish', ...more}];
  const first = (feed, list, more = {}) => changes(undefined, feed, {past: list, ...more}).notices;
  // Go by default: the step started by itself. The gate asks the run before it says so (`confirm`).
  assert.deepEqual(first(feedOf(UNTIL + 60_000, run('r1', 'running')), past('go')), [{kind: 'mission_waiting', title: WENT_ALONE, body: 'Run r1: nobody answered in time, so the step "Publish" started (Go by default).', tag: 'went:r1', panel: 'missions', closes: 'run:r1', closesWait: 'publish@1', confirm: {runId: 'r1', waitId: 'publish@1', until: UNTIL, title: 'Publish'}}]);
  assert.equal(first(feedOf(UNTIL + 60_000, run('r1', 'verified')), past('go', {title: ''}))[0].body, 'Run r1: nobody answered in time, so the step started (Go by default).');
  // Stop by default: the run ended.
  assert.deepEqual(first(feedOf(UNTIL + 60_000, run('r1', 'cancelled', {expired: true})), past('stop')), [{kind: 'mission_failed', title: WAIT_ENDED, body: 'Run r1', tag: 'run:r1', panel: 'missions'}]);
  // Still the open wait (the runner has not looked yet): left to the next readings, which tell it as before.
  const still = changes(undefined, feedOf(UNTIL + 60_000, waiting('r1')), {past: past('go')});
  assert.deepEqual(still.notices, []);
  assert.deepEqual(changes(still.snapshot, feedOf(UNTIL + 80_000, run('r1', 'running'))).notices.map((notice) => notice.tag), ['went:r1']);
  // The limit has not passed, the run is gone, Stop was said, or the run did not end on its wait: nothing.
  assert.deepEqual(first(feedOf(UNTIL - 60_000, run('r1', 'running')), past('go')), []);
  assert.deepEqual(first(feedOf(UNTIL + 60_000), past('go')), []);
  assert.deepEqual(first(feedOf(UNTIL + 60_000, run('r1', 'cancelled')), past('go')), []);
  assert.deepEqual(first(feedOf(UNTIL + 60_000, run('r1', 'cancelled')), past('stop')), []);
  assert.deepEqual(first(feedOf(UNTIL + 60_000, run('r1', 'verified')), past('stop')), []);
  // Only a first reading asks: a later one has its own memory of the waits.
  assert.deepEqual(changes(changes(undefined, feedOf(T0, run('r1', 'running'))).snapshot, feedOf(UNTIL + 60_000, run('r1', 'running')), {past: past('go')}).notices, []);
  // With news left for later by the reading before the restart: both are told, and a due reminder too.
  const mixed = changes(undefined, {...feedOf(UNTIL + 60_000, run('r1', 'running'), run('r2', 'verified')), reminders: [{id: 'rem1', title: 'Call', message: 'now', dueAt: iso(UNTIL)}]}, {past: past('go'), waited: ['run:r2']});
  assert.deepEqual(mixed.notices.map((notice) => notice.tag), ['rem1', 'went:r1', 'run:r2']);
  assert.deepEqual(changes(undefined, {...feedOf(UNTIL + 60_000, run('r1', 'running')), reminders: [{id: 'rem1', title: 'Call', message: 'now', dueAt: iso(UNTIL)}]}, {past: past('go')}).notices.map((notice) => notice.tag), ['rem1', 'went:r1']);
});

test('a wait whose limit passed while the gate was down is told when the gate starts again, once', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'waits-down-'));
  let clock = T0;
  const ada = {id: 1, login: 'ada'}, bob = {id: 2, login: 'bob'}, cy = {id: 3, login: 'cy'}, dee = {id: 4, login: 'dee'};
  const feeds = {}, asked = [];
  const all = (make) => { for (const user of [ada, bob, cy, dee]) feeds[user.login] = make(user.login); };
  const gates = [];
  const start = () => {
    const calls = [];
    const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
      send: async (url, request) => { calls.push({url, ...request}); return 201; },
      // Cy said Go herself just before the gate went down: her run says so.
      wentAlone: async (user, wait) => { asked.push([user.login, wait.runId, wait.waitId]); return user.login !== 'cy'; },
      people: () => [ada, bob, cy, dee].map((user) => ({user, feed: async () => feeds[user.login]}))});
    gates.push(gate);
    return Object.assign(gate, {calls});
  };
  t.after(async () => { for (const gate of gates) { await gate.idle(); gate.dispose(); } await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  const titles = (gate, user) => gate.inbox.list(user).map((entry) => `${entry.title} | ${entry.read ? 'read' : 'unread'}`).sort();

  // The gate runs: each of them has a wait open. Bob's stops the run at its limit; the others say Go by default.
  const one = start();
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  await one.subscribe(ada, {endpoint: 'https://fcm.googleapis.com/send/ada', keys: {p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url')}}, 'Phone');
  all(() => feedOf(clock, run('r1', 'running')));
  await one.tick();
  clock += 20_000; all((login) => feedOf(clock, waiting('r1', login === 'bob' ? {waitDefault: 'stop'} : {})));
  await one.tick();
  for (const user of [ada, bob, cy, dee]) assert.deepEqual(titles(one, user), ['A mission waits for you | unread']);
  assert.deepEqual(one.inbox.list(ada)[0].wait.limit, {until: iso(UNTIL), answer: 'go'}, 'the limit is kept with the entry');
  // The gate goes down before the limit, and is back after it. Meanwhile each run went on by itself;
  // Dee's still waits (her agent has not looked at it yet).
  await one.idle(); one.dispose();
  clock = UNTIL + 3_600_000;
  all((login) => feedOf(clock, login === 'bob' ? run('r1', 'cancelled', {expired: true}) : login === 'dee' ? waiting('r1') : run('r1', 'running')));
  const two = start();
  await two.tick();
  assert.deepEqual(titles(two, ada), [`${WENT_ALONE} | unread`, 'A mission waits for you | read']);
  assert.deepEqual(titles(two, bob), [`${WAIT_ENDED} | unread`, 'A mission waits for you | read']);
  assert.deepEqual(titles(two, cy), ['A mission waits for you | unread'], 'she said Go herself: nothing started by itself');
  assert.deepEqual(titles(two, dee), ['A mission waits for you | unread'], 'still open: nothing yet');
  assert.deepEqual(asked, [['ada', 'r1', 'publish@1'], ['cy', 'r1', 'publish@1']]);
  assert.deepEqual([one.calls.length, two.calls.length], [1, 1], 'one push for the one device, as for the wait itself');
  assert.doesNotMatch(JSON.stringify(two.inbox.list(ada)), /\u2014/);
  // Dee's agent looks at the wait: told at the next reading, as when the gate never stopped.
  clock += 20_000; all((login) => feedOf(clock, login === 'bob' ? run('r1', 'cancelled', {expired: true}) : run('r1', 'running')));
  await two.tick();
  assert.deepEqual(titles(two, dee), [`${WENT_ALONE} | unread`, 'A mission waits for you | read']);
  // Once: the next readings tell nothing more, and neither does another restart.
  clock += 20_000; all((login) => feedOf(clock, login === 'bob' ? run('r1', 'cancelled', {expired: true}) : run('r1', 'running')));
  await two.tick();
  await two.idle(); two.dispose();
  const three = start();
  clock += 60_000; all((login) => feedOf(clock, login === 'bob' ? run('r1', 'cancelled', {expired: true}) : run('r1', 'running')));
  await three.tick(); clock += 20_000; await three.tick();
  for (const user of [ada, bob, dee]) assert.equal(three.inbox.list(user).length, 2);
  assert.equal(three.inbox.list(cy).length, 1);
  assert.equal(three.calls.length, 0);
  assert.equal(asked.length, 3, 'the runs are asked no more (Ada, Cy, then Dee)');
});

test('the inbox page: with the agent not running, the time left comes from what the gate kept, and is never made up', async () => {
  const {inboxPage} = await import('./inbox.mjs');
  const {LEFT_UNKNOWN, leftHtml, leftText} = await import('./waits.mjs');
  const entry = (run, wait = {}) => ({id: `e-${run}`, kind: 'mission_waiting', title: 'A mission waits for you', body: `${run}: say Go`, at: iso(Date.now()), link: '/#vx-panel=missions', read: false, wait: {runId: run, waitId: 'publish@1', ...wait}});
  const far = iso(Date.now() + 3 * 3_600_000 - 5000), gone = iso(Date.now() - 60_000);
  const html = inboxPage({open: null, items: [entry('far', {limit: {until: far, answer: 'go'}}), entry('gone', {limit: {until: gone, answer: 'stop'}}), entry('free', {limit: {until: null, answer: 'stop'}}), entry('old'), entry('shut', {limit: {until: far, answer: 'go'}, closed: true})]});
  const answer = (run) => html.split(`data-id="e-${run}"`)[1].split('</li>')[0].split('<div class="answer">')[1];
  const text = (run) => answer(run).replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
  assert.equal(text('far'), '|Open the app to answer.|3 h left, then the step starts by itself.|');
  assert.match(answer('far'), new RegExp(`data-left data-until="${far}" data-default="go" data-away>`));
  assert.equal(text('gone'), '|Open the app to answer.|The limit has passed: the run stops once the app is open again.|');
  assert.equal(text('free'), '|Open the app to answer.|No limit: it waits until you answer.|');
  assert.equal(text('old'), `|Open the app to answer.|${LEFT_UNKNOWN}|`);
  assert.doesNotMatch(answer('old'), /data-left[ =>]/, 'nothing for the page to count down');
  assert.doesNotMatch(text('old'), /\d/, 'no time');
  assert.equal(text('shut'), '|The wait was already over.|');
  for (const run of ['far', 'gone', 'free', 'old', 'shut']) assert.doesNotMatch(answer(run), /<button/);
  // An answer kept on the entry is said as before, whatever is kept of the limit.
  assert.match(inboxPage({open: null, items: [{...entry('done', {limit: {until: far, answer: 'go'}}), outcome: 'started'}]}), /You said Go: the step started\.<\/span><\/div>/);
  // With the agent running the run itself says the limit, and the words at the limit are the ones of before.
  const open = Object.assign(new Map([['far', 'publish@1']]), {limit: () => ({until: gone, answer: 'go'})});
  assert.match(inboxPage({open, items: [entry('far', {limit: {until: far, answer: 'stop'}})]}), /data-default="go">The limit has passed: the step starts by itself\.<\/span>/);
  assert.equal(leftText(1000, 2000, 'go'), 'The limit has passed: the step starts by itself.');
  assert.equal(leftText(1000, 2000, 'go', true), 'The limit has passed: the step starts by itself once the app is open again.');
  assert.equal(leftText(59_000, 0, 'stop', true), '59 s left, then the run stops.');
  assert.equal(leftHtml(null, 0, true), '');
  assert.doesNotMatch(html + LEFT_UNKNOWN, /\u2014/);
});
