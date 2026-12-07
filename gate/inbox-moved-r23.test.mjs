// Round 14: the entry "A mission waits for you" names the new limit once An hour more was asked. It said "Without an answer
// by <the old time>", wrong by an hour beside a countdown that was right. It stays one entry, with its id and its unread state.
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createInbox, inboxPage, movedOpen} from './inbox.mjs';
import {changes, deadlineText} from './push.mjs';

const MIN = 60_000, T0 = Date.parse('2026-11-11T09:00:00.000Z'), EM_DASH = String.fromCharCode(0x2014);
const iso = (ms) => new Date(ms).toISOString();
// The text as the gate tells it (gate/push.mjs `changes`), for a run that began to wait between two readings.
const toldOf = (run, zone) => changes(changes(null, {runs: [{id: run.id, name: run.name, status: 'running'}], sessions: []}).snapshot, {runs: [run], sessions: []}, {timeZone: zone}).notices.find((notice) => notice.kind === 'mission_waiting');

test('the words: the old time gives way to the new one, after "You asked for an hour more."; a text with no limit is left alone', () => {
  for (const [more, zone] of [[{waitDefault: 'go', waitTitle: 'Publish'}, null], [{waitDefault: 'stop'}, 'Europe/Paris'], [{waitDefault: 'stop', waitTitle: 'Say "go". Without an answer by now, the run stops.'}, null], [{waitDefault: 'go', waitTitle: 'P'.repeat(200)}, 'Asia/Kolkata']]) {
    const run = {id: 'r1', name: 'Release: the big one', status: 'waiting', waitId: `publish@${iso(T0)}`, waitUntil: iso(T0 + 30 * MIN), ...more};
    const told = toldOf(run, zone);
    assert.ok(told, 'the gate tells the wait'); assert.equal(told.title, 'A mission waits for you');
    const old = deadlineText(run, zone), words = deadlineText({...run, waitUntil: iso(T0 + 90 * MIN)}, zone);
    assert.ok(told.body.endsWith(old));
    const now = movedOpen(told.body, words);
    assert.equal(now, `${told.body.slice(0, -old.length)} You asked for an hour more.${words}`);
    assert.equal(now.includes(old.trim()), false); assert.equal(now.includes(EM_DASH), false); assert.ok(now.length <= 300);
    // A second move (there is none today) would not say it twice.
    assert.equal(movedOpen(now, old), `${told.body.slice(0, -old.length)} You asked for an hour more.${old}`);
  }
  // No limit: nothing to name.
  assert.equal(movedOpen(toldOf({id: 'r1', name: 'Release', status: 'waiting', waitId: 'a@b', waitTitle: 'Publish'}).body, ' Without an answer by Wed 11 Nov, 10:30 UTC, the run stops.'), null);
  assert.equal(movedOpen('Release. Without an answer by Wed 11 Nov, 09:30 UTC, the run stops.', ''), null);
  assert.equal(movedOpen(null, ' Without an answer by Wed 11 Nov, 10:30 UTC, the run stops.'), null);
});

test('the inbox: An hour more from the page rewrites "A mission waits for you" at once, once per limit, and the page and a restart show it', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-moved-r23-')), file = join(root, 'inbox.json');
  const inbox = createInbox({storagePath: file, now: () => T0});
  t.after(async () => { await inbox.idle(); await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  const run = {id: 'r1', name: 'Release', status: 'waiting', waitId: `publish@${iso(T0)}`, waitTitle: 'Publish', waitUntil: iso(T0 + 30 * MIN), waitDefault: 'go'};
  const open = inbox.add('ada', 'ada', toldOf(run, 'Europe/Paris'));
  assert.equal(open.body, 'Release: say Go or Stop before the step "Publish". Without an answer by Wed 11 Nov, 10:30, the step starts by itself.');
  const until = iso(T0 + 90 * MIN), words = deadlineText({...run, waitUntil: until}, 'Europe/Paris'), text = 'Release: say Go or Stop before the step "Publish". You asked for an hour more. Without an answer by Wed 11 Nov, 11:30, the step starts by itself.';
  const now = inbox.moved('ada', open.id, until, words);
  assert.deepEqual([now.id, now.title, now.body, now.read, now.at], [open.id, open.title, text, false, open.at]);
  assert.equal(inbox.moved('ada', open.id, until, words), null, 'once per limit');
  const html = inboxPage({items: inbox.list('ada'), open: Object.assign(new Map([['r1', run.waitId]]), {limit: () => ({until, answer: 'go'}), more: () => false})});
  assert.match(html, /You asked for an hour more\. Without an answer by Wed 11 Nov, 11:30, the step starts by itself\./); assert.doesNotMatch(html, /Without an answer by Wed 11 Nov, 10:30/);
  assert.match(html, /aria-label="Go: Release: say Go or Stop before the step &quot;Publish&quot;\. You asked for an hour more\./);
  await inbox.idle();
  const again = createInbox({storagePath: file, now: () => T0});
  t.after(() => again.idle());
  assert.equal(again.list('ada')[0].body, text);
  // An entry that was answered, and one of another kind with the same words, keep their text.
  const done = inbox.add('ada', 'ada', toldOf({...run, id: 'r2'}, null)); inbox.settle('ada', done.id, 'stopped');
  assert.equal(inbox.moved('ada', done.id, until, words), null);
  const other = inbox.add('ada', 'ada', {kind: 'mission_done', title: 'A mission waits for you', body: open.body, tag: 'run:r3'});
  assert.equal(inbox.moved('ada', other.id, until, words), null);
});

test('a reading of the feed after an hour asked elsewhere: the entry told before it is rewritten, one told after it is not', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-moved-r23-'));
  let clock = T0;
  const inbox = createInbox({storagePath: join(root, 'inbox.json'), now: () => clock});
  t.after(async () => { await inbox.idle(); await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  const run = {id: 'r1', name: 'Release', status: 'waiting', waitId: `publish@${iso(T0)}`, waitUntil: iso(T0 + 30 * MIN), waitDefault: 'stop'};
  const words = (row) => deadlineText(row, null);
  const open = inbox.add('ada', 'ada', toldOf(run, null));
  assert.equal(inbox.waitsSeen('ada', [run], [], words), 1);
  assert.equal(inbox.list('ada')[0].body, 'Release. Without an answer by Wed 11 Nov, 09:30 UTC, the run stops.');
  clock = T0 + 11 * MIN;
  const more = {...run, waitUntil: iso(T0 + 90 * MIN), waitMoreAt: iso(T0 + 10 * MIN)};
  assert.equal(inbox.waitsSeen('ada', [more], [], words), 2);
  const now = inbox.list('ada')[0];
  assert.deepEqual([now.id, now.body, now.read, now.wait.limit.until], [open.id, 'Release. You asked for an hour more. Without an answer by Wed 11 Nov, 10:30 UTC, the run stops.', false, iso(T0 + 90 * MIN)]);
  assert.equal(inbox.waitsSeen('ada', [more], [], words), 0);
  // Told after the hour was asked (a second device subscribed, a restart): its text is already right.
  const late = {...more, id: 'r2'}, told = inbox.add('ada', 'ada', toldOf(late, null));
  inbox.waitsSeen('ada', [more, late], [], words);
  assert.equal(inbox.get('ada', told.id).body, 'Release. Without an answer by Wed 11 Nov, 10:30 UTC, the run stops.');
});
