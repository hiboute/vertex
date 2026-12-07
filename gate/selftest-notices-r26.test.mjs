// Round 15 hunt: the check "Files kept for notifications" knows the list `handed` of reminders-ahead.json
// (the hours an In an hour became once the agent took it, gate/reminders-kept.mjs).
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {NOTICE_FILES, noticeFilesCheck} from './selftest.mjs';
import {LATER_MS, createRemindersKept} from './reminders-kept.mjs';

const iso = (ms) => new Date(ms).toISOString(), MIN = 60_000, T0 = Date.parse('2026-11-10T09:00:00Z');
const reader = (files) => async (file) => { const name = file.split('/').pop(); if (!(name in files)) throw Object.assign(new Error('none'), {code: 'ENOENT'}); return typeof files[name] === 'string' ? files[name] : JSON.stringify(files[name]); };

test('reminders-ahead.json as the gate writes it once an In an hour was handed to the agent (with `handed`) passes the check', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-notices-r26-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  const state = {clock: T0 - MIN}, tag = `reminder:dddddddddddd:${Math.floor(T0 / MIN).toString(36)}`;
  const kept = createRemindersKept({storagePath: join(root, 'reminders-ahead.json'), now: () => state.clock});
  kept.keep('7', 'ada', {reminders: [], ahead: [{id: tag, sessionId: 's1', title: 'Reminder: Fix the build', dueAt: iso(T0)}]});
  state.clock = T0 + 20_000;
  for (const entry of kept.due()) kept.mark(entry.key, entry.notices);
  const {until} = kept.act('7', 'ada', {act: 'later', tag});
  // The agent is back and puts the reminder at that hour.
  state.clock = T0 + 5 * MIN;
  const ask = async (_path, body) => (body ? {status: 200, value: {reminder: {id: 'dddddddddddd', dueAt: body.at}}} : {status: 200, value: {due: [{id: 'dddddddddddd', dueAt: iso(T0)}]}});
  assert.equal(await kept.deliver('7', ask), 1);
  await kept.idle();
  const written = JSON.parse(await readFile(join(root, 'reminders-ahead.json'), 'utf8'));
  assert.deepEqual(written.people['7'].handed.map((item) => [item.tag, item.of]), [[`reminder:dddddddddddd:${Math.floor((T0 + 20_000 + LATER_MS) / MIN).toString(36)}`, tag]]);
  assert.equal(Date.parse(until), T0 + 20_000 + LATER_MS);
  const out = await noticeFilesCheck(root);
  assert.deepEqual([out.state, out.says], ['ok', 'The files kept for notifications (later.json, reminders-ahead.json, badge.json, inbox.json) can be read as what they should be; 3 of the 4 are not written yet.']);
});

test('a record of reminders-ahead.json whose `handed` is not a list is not what the gate writes: the check warns, and names no person and nothing the file holds', async () => {
  const SECRET = 'Call the notary about the house', fine = {login: 'grace', ahead: [], told: [{tag: 'reminder:a:1', at: iso(T0)}], at: iso(T0)};
  assert.equal((await noticeFilesCheck('/x', reader({'reminders-ahead.json': {version: 1, people: {1: fine, 2: {...fine, handed: []}, 3: {...fine, handed: [{tag: 'reminder:a:2', of: 'reminder:a:1', at: iso(T0)}]}}}}))).state, 'ok');
  for (const handed of [SECRET, {tag: SECRET}, 3, true]) {
    const out = await noticeFilesCheck('/x', reader({'reminders-ahead.json': {version: 1, people: {1: fine, 2: {...fine, handed}}}}));
    assert.equal(out.state, 'warn', JSON.stringify(handed));
    assert.equal(out.says, `The files kept for notifications can be read, but not every record: the reminders ahead (reminders-ahead.json): 1 of 2 records is not what the gate writes. The gate does not leave the whole record out, only what is odd in it: in reminders-ahead.json ${NOTICE_FILES[1].leaves}. A record that is not an object is left out whole.`);
    assert.ok(!`${out.says}${out.todo}`.includes('notary') && !`${out.says}${out.todo}`.includes('grace'));
  }
});

test('what the check says the gate does with an odd `handed` is what it does: that list is left out, the other lists of the record are kept', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-notices-r26-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  const {writeFile} = await import('node:fs/promises');
  const tag = `reminder:dddddddddddd:${Math.floor((T0 + 86_400_000) / MIN).toString(36)}`;
  await writeFile(join(root, 'reminders-ahead.json'), JSON.stringify({version: 1, people: {7: {login: 'ada', ahead: [{id: tag, sessionId: 's1', title: 'Reminder: Fix the build', dueAt: iso(T0 + 86_400_000)}], told: [], handed: 'words', at: iso(T0)}}}));
  const kept = createRemindersKept({storagePath: join(root, 'reminders-ahead.json'), now: () => T0});
  assert.deepEqual(kept.list('7').map((item) => item.id), [tag]);
  assert.equal(kept.act('7', 'ada', {act: 'done', tag}), null);
});
