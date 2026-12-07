// Round 12 bug hunt: the time a repeating reminder was moved away from must reach the gate through the feed the agent really gives (`feedView`).
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createRemindersKept} from './reminders-kept.mjs';
import {feedView} from '../workbench/index.js';
import {aheadNotices, changeReminders, dueNotices, remindersOf, remindersView} from '../workbench/reminders.js';

const at = (iso) => Date.parse(iso), iso = (ms) => new Date(ms).toISOString();
const rows = [{id: 's1', title: 'Budget'}];
// The feed as the route `/api/workbench/feed` answers it, sent as JSON.
const feedAt = (reminders, ms) => { const view = remindersView({rows, reminders, now: ms}); return JSON.parse(JSON.stringify(feedView({reminders: dueNotices(view), ahead: aheadNotices(view, reminders), at: iso(ms)}))); };
const minute = (id, time) => `reminder:${id}:${Math.floor(at(time) / 60_000).toString(36)}`;

test('the feed of the agent says which time a moved reminder replaces: with the agent stopped, the gate does not tell that time', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-ahead-r20-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  // Every week on Tuesday 09:00 UTC from the 17th, moved on Wednesday 11 to Monday 16, instead of Tuesday 17.
  const data = {reminders: [{id: 'r1', sessionId: 's1', dueAt: '2026-11-17T09:00:00.000Z', createdAt: '2026-11-01T00:00:00.000Z', note: 'private words', repeat: 'week', zone: 'UTC', anchor: '2026-11-17T09:00:00.000Z'}]};
  let clock = at('2026-11-11T10:00:00Z');
  changeReminders(data, {action: 'reminder.move', id: 'r1', day: '2026-11-16', zone: 'UTC'}, {known: new Set(['s1']), now: () => clock});
  const feed = feedAt(remindersOf(data), clock);
  assert.deepEqual(feed.ahead, [{id: minute('r1', '2026-11-16T09:00:00Z'), sessionId: 's1', title: 'Reminder: Budget', dueAt: '2026-11-16T09:00:00.000Z', repeat: 'week', zone: 'UTC', anchor: '2026-11-17T09:00:00.000Z', skip: '2026-11-17T09:00:00.000Z'}]);
  const kept = createRemindersKept({storagePath: join(root, 'ahead.json'), now: () => clock});
  kept.keep('7', 'ada', feed);
  const tags = [];
  for (; clock < at('2026-11-25T00:00:00Z'); clock += 1_800_000) for (const entry of kept.due()) { tags.push(...entry.notices.map((notice) => notice.tag)); kept.mark(entry.key, entry.notices); }
  assert.deepEqual(tags, ['2026-11-16', '2026-11-24'].map((day) => minute('r1', `${day}T09:00:00Z`)));
  await kept.idle();
  assert.doesNotMatch(await readFile(join(root, 'ahead.json'), 'utf8'), /private words/);
});

test('the feed gives a replaced time only as a short text on a repeating reminder: anything else is left out', () => {
  const one = {id: 'reminder:r1:abc', sessionId: 's1', title: 'Reminder: Budget', dueAt: '2026-11-16T09:00:00.000Z'};
  const ahead = (item) => feedView({ahead: [item]}).ahead[0];
  assert.equal(ahead({...one, skip: '2026-11-17T09:00:00.000Z'}).skip, undefined, 'told once: nothing is replaced');
  const weekly = {...one, repeat: 'week', zone: 'UTC', anchor: '2026-11-17T09:00:00.000Z'};
  assert.equal('skip' in ahead(weekly), false);
  assert.equal('skip' in ahead({...weekly, skip: {toString: () => 'x'}}), false);
  assert.equal(ahead({...weekly, skip: `2026-11-17T09:00:00.000Z${'x'.repeat(200)}`}).skip.length, 40);
});
