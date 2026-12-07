// Round 13 bug hunt: the entry "A mission wait ends soon" rewritten after An hour more, from a page drawn before the early
// notice (it names the entry by an earlier id), and with the longest names a run and a step can show.
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createInbox, movedBody} from './inbox.mjs';
import {deadlineText} from './push.mjs';
import {soonNotice} from './wait-soon.mjs';

const MIN = 60_000, T0 = Date.parse('2026-11-11T09:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();

test('asked from a page drawn before the early notice: the entry of now is rewritten, and both ids still name it', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-moved-r22-'));
  let clock = T0;
  const inbox = createInbox({storagePath: join(root, 'inbox.json'), now: () => clock});
  t.after(async () => { await inbox.idle(); await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  const row = {id: 'r1', name: 'Release', status: 'waiting', waitId: `publish@${iso(T0)}`, waitTitle: 'Publish', waitUntil: iso(T0 + 30 * MIN), waitDefault: 'go'};
  const open = inbox.add('ada', 'ada', {kind: 'mission_waiting', title: 'A mission waits for you', body: 'Release: say Go or Stop before the step "Publish".', tag: 'run:r1', panel: 'missions', waitId: row.waitId});
  inbox.read('ada', {id: open.id});
  clock = T0 + 24 * MIN;
  const soon = inbox.add('ada', 'ada', soonNotice(row, clock));
  assert.notEqual(soon.id, open.id);
  const until = iso(T0 + 90 * MIN), now = inbox.moved('ada', open.id, until, deadlineText({...row, waitUntil: until}, null));
  assert.equal(now.id, soon.id);
  assert.equal(now.body, 'Release: you asked for an hour more before the step "Publish". Without an answer by Wed 11 Nov, 10:30 UTC, the step starts by itself. You can still say Go or Stop.');
  assert.deepEqual([now.read, now.at, now.wait.waitId], [false, soon.at, row.waitId]);
  assert.equal(inbox.get('ada', open.id).id, soon.id); assert.equal(inbox.list('ada').length, 1);
  // Kept across a restart as it is.
  await inbox.idle();
  assert.equal(createInbox({storagePath: join(root, 'inbox.json'), now: () => clock}).get('ada', open.id).body, now.body);
});

test('the longest names: the rewritten text still ends with what happens at the limit and that Go and Stop can be said', () => {
  for (const waitDefault of ['go', 'stop']) for (const zone of [null, 'America/Argentina/Buenos_Aires']) {
    const row = {id: 'r1', name: 'N'.repeat(400), status: 'waiting', waitId: `s@${iso(T0)}`, waitTitle: 'S'.repeat(200), waitUntil: iso(T0 + 200 * MIN), waitDefault};
    const told = soonNotice(row, T0 + 105 * MIN).body, words = deadlineText({...row, waitUntil: iso(T0 + 260 * MIN)}, zone), now = movedBody(told, words);
    assert.ok(now, 'the text of the early notice is read');
    assert.ok(now.length <= 300);
    assert.ok(now.endsWith(`${words} You can still say Go or Stop.`), now);
  }
});
