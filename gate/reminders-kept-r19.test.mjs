// Round 12: a time a repeating reminder was moved away from ("instead of this time") is not told from the gate either.
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createRemindersKept} from './reminders-kept.mjs';
import {aheadNotices, changeReminders, dueNotices, remindersOf, remindersView} from '../workbench/reminders.js';

const at = (iso) => Date.parse(iso), iso = (ms) => new Date(ms).toISOString();
const rows = [{id: 's1', title: 'Budget'}];
const feedAt = (reminders, ms) => { const view = remindersView({rows, reminders, now: ms}); return {pending: [], running: [], runs: [], at: iso(ms), reminders: dueNotices(view), ahead: aheadNotices(view, reminders)}; };
const minute = (id, time) => `reminder:${id}:${Math.floor(at(time) / 60_000).toString(36)}`;
const given = (kept) => { const out = kept.due(); for (const entry of out) kept.mark(entry.key, entry.notices); return out; };

test('a weekly reminder moved to the day before, the agent away: the gate tells the moved day, not the day it replaced, then the week after', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-ahead-r19-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  // Every week on Tuesday 09:00 UTC from the 17th, moved on Wednesday 11 to Monday 16.
  const data = {reminders: [{id: 'r1', sessionId: 's1', dueAt: '2026-11-17T09:00:00.000Z', createdAt: '2026-11-01T00:00:00.000Z', note: 'private words', repeat: 'week', zone: 'UTC', anchor: '2026-11-17T09:00:00.000Z'}]};
  let clock = at('2026-11-11T10:00:00Z');
  for (const instead of [true, false]) {
    const mine = structuredClone(data);
    changeReminders(mine, {action: 'reminder.move', id: 'r1', day: '2026-11-16', zone: 'UTC', instead}, {known: new Set(['s1']), now: () => clock});
    clock = at('2026-11-11T10:00:00Z');
    let kept = createRemindersKept({storagePath: join(root, `ahead-${instead}.json`), now: () => clock});
    kept.keep('7', 'ada', feedAt(remindersOf(mine), clock));
    const tags = [];
    for (; clock < at('2026-11-25T00:00:00Z'); clock += 1_800_000) {
      for (const entry of given(kept)) tags.push(...entry.notices.map((notice) => notice.tag));
      // The gate restarts on Monday evening: what is passed over is read again from the file.
      if (clock === at('2026-11-16T20:00:00Z')) { await kept.idle(); kept = createRemindersKept({storagePath: join(root, `ahead-${instead}.json`), now: () => clock}); }
    }
    assert.deepEqual(tags, (instead ? ['2026-11-16', '2026-11-24'] : ['2026-11-16', '2026-11-17', '2026-11-24']).map((day) => minute('r1', `${day}T09:00:00Z`)), `instead: ${instead}`);
    await kept.idle();
    assert.doesNotMatch(await readFile(join(root, `ahead-${instead}.json`), 'utf8'), /private words/);
    clock = at('2026-11-11T10:00:00Z');
  }
});

test('a `skip` that is not a time is not kept, and the series is told as if it had none', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-ahead-r19-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  let clock = at('2026-11-11T10:00:00Z');
  const kept = createRemindersKept({storagePath: join(root, 'ahead.json'), now: () => clock});
  const entry = {id: minute('r1', '2026-11-17T09:00:00Z'), sessionId: 's1', title: 'Reminder: Budget', dueAt: '2026-11-17T09:00:00.000Z', repeat: 'week', zone: 'UTC', anchor: '2026-11-17T09:00:00.000Z'};
  for (const skip of ['soon', 7, {}, '1066-01-01T00:00:00Z', '9999-01-01T00:00:00Z', 'x'.repeat(50)]) {
    kept.keep('7', 'ada', {ahead: [{...entry, skip}]});
    assert.deepEqual(kept.list('7'), [entry], JSON.stringify(skip));
    kept.keep('7', 'ada', {ahead: []});
  }
  kept.keep('7', 'ada', {ahead: [{...entry, dueAt: '2026-11-16T09:00:00.000Z', id: minute('r1', '2026-11-16T09:00:00Z'), skip: '2026-11-17T09:00:00Z'}]});
  assert.equal(kept.list('7')[0].skip, '2026-11-17T09:00:00.000Z');
  await kept.idle();
});
