// Round 16 hunt: the self-test line "Files kept for notifications" on a reminders-ahead.json that the code of
// round 16 wrote: a `handed` entry with `via` (the notice in the middle) and, in the same record, an act kept
// before the hour the agent put the reminder at. The whole self-test is run, as an admin runs it. Then the same
// file with one thing broken: the line names the file and how many records, never a tag, a person or a note.
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {newKeys} from './push.mjs';
import {LATER_MS, createRemindersKept} from './reminders-kept.mjs';
import {createSelfTest} from './selftest.mjs';
import {createStatus} from './status.mjs';
import {aheadNotices, changeReminders, dueNotices, remindersOf, remindersView} from '../workbench/reminders.js';

const iso = (ms) => new Date(ms).toISOString(), MIN = 60_000, HOUR = 3_600_000, DAY = 86_400_000;
const tagOf = (id, ms) => `reminder:${id}:${Math.floor(ms / 60_000).toString(36)}`;
const T0 = Date.parse('2026-11-10T09:00:00Z'), ID = 'dddddddddddd', NOTE = 'private words of the note';

test('Self-test: reminders-ahead.json with a `via` and an act kept before the hour passes; a list that is not one, or a file that is not JSON, is named', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-selftest-r28-ops-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  const path = join(root, 'reminders-ahead.json'), state = {clock: T0 - HOUR};
  const rows = [{id: 's1', title: 'Fix the build'}], data = {reminders: [{id: ID, sessionId: 's1', dueAt: iso(T0), createdAt: iso(T0 - DAY), note: NOTE}]};
  const view = () => remindersView({rows, reminders: remindersOf(data), now: state.clock});
  const ask = async (_path, body) => { if (!body) return {status: 200, value: view()}; try { return {status: 200, value: changeReminders(data, body, {known: new Set(['s1']), now: () => state.clock})}; } catch (error) { return {status: error.status ?? 400, value: {error: error.message}}; } };
  const kept = createRemindersKept({storagePath: path, now: () => state.clock});
  const back = async (ms) => { state.clock = ms; const taken = await kept.deliver('7', ask); kept.keep('7', 'ada', {reminders: dueNotices(view()), ahead: aheadNotices(view(), remindersOf(data))}); return taken; };
  const tell = (ms) => { state.clock = ms; const tags = []; for (const entry of kept.due()) { tags.push(...entry.notices.map((notice) => notice.tag)); kept.mark(entry.key, entry.notices); } return tags; };

  // Told, In an hour, that hour told from the gate, In an hour on that notice, taken by the agent: `via`.
  await back(T0 - HOUR);
  const [first] = tell(T0 + 20_000);
  state.clock = T0 + MIN; kept.act('7', 'ada', {act: 'later', tag: first});
  const H1 = T0 + MIN + LATER_MS, [middle] = tell(H1 + 20_000);
  state.clock = H1 + MIN; kept.act('7', 'ada', {act: 'later', tag: middle});
  assert.equal(await back(H1 + 5 * MIN), 1);
  const H2 = H1 + MIN + LATER_MS;
  // Before the second hour, the agent away: Done on the first notice is kept as an act.
  state.clock = H1 + 10 * MIN;
  assert.deepEqual(kept.act('7', 'ada', {act: 'done', tag: first}), {act: 'done', tag: first, also: [middle]});
  await kept.idle();
  const whole = JSON.parse(await readFile(path, 'utf8')), mine = whole.people['7'];
  assert.deepEqual(mine.handed.map(({at, ...rest}) => rest), [{tag: tagOf(ID, H2), of: first, via: middle}]);
  assert.deepEqual(mine.acts.map(({at, ...rest}) => rest), [{act: 'done', tag: first, from: tagOf(ID, H2)}]);

  const env = {LITELLM_BASE_URL: 'http://litellm.internal:4000/v1', LITELLM_API_KEY: 'sk-main-0000'};
  const status = createStatus({authDir: root, env, now: () => state.clock, fetchImpl: async () => ({ok: true, status: 200, json: async () => ({data: [{id: 'spark'}]})})});
  status.volume = () => ({total: 100 * 2 ** 30, free: 50 * 2 ** 30}); status.backup = () => null;
  const selfTest = createSelfTest({status, agent: async () => ({status: 200}), push: async () => ({publicKey: newKeys().publicKey, devices: []}), sparks: () => null, authDir: root, noticesDir: root, env, now: () => state.clock, everyMs: 0});
  t.after(() => selfTest.dispose());
  const line = async () => (await selfTest.run({login: 'ada', role: 'admin'})).checks.find((check) => check.id === 'notice-files');
  const quiet = (out) => { for (const word of ['reminder:', ID, 'ada', 'private', '"7"']) assert.equal(JSON.stringify(out).includes(word), false, word); };

  const fine = await line();
  assert.deepEqual([fine.name, fine.state, fine.says], ['Files kept for notifications', 'ok', 'The files kept for notifications (later.json, reminders-ahead.json, badge.json, inbox.json) can be read as what they should be; 3 of the 4 are not written yet.']);

  // One list of the record is not a list: a warning that names the file and counts the records.
  for (const [name, value] of [['handed', mine.handed[0]], ['acts', mine.acts[0]], ['handed', middle], ['acts', 'done']]) {
    await writeFile(path, JSON.stringify({...whole, people: {7: {...mine, [name]: value}, 8: {...mine, login: 'bob'}}}));
    const out = await line();
    assert.equal(out.state, 'warn', name);
    assert.ok(out.says.includes('the reminders ahead (reminders-ahead.json): 1 of 2 records is not what the gate writes'), out.says);
    assert.ok(out.says.includes('in reminders-ahead.json the list that is not one, and keeps the other lists of the record'), out.says);
    assert.ok(out.todo, name);
    quiet(out);
  }
  // And the gate does what the line says: the odd list is left out, the other lists of the record are kept.
  await writeFile(path, JSON.stringify({...whole, people: {7: {...mine, acts: mine.acts[0]}}}));
  const again = createRemindersKept({storagePath: path, now: () => state.clock});
  assert.deepEqual(again.acts('7'), []);
  assert.deepEqual([again.told('7', first), again.told('7', middle)], [true, true]);

  // The file cut in the middle of a write: a failure, named by its file.
  await writeFile(path, JSON.stringify(whole).slice(0, 80));
  const cut = await line();
  assert.equal(cut.state, 'fail');
  assert.ok(cut.says.includes('the reminders ahead (reminders-ahead.json) is not JSON'), cut.says);
  quiet(cut);
  // Written again as it was: fine again.
  await writeFile(path, JSON.stringify(whole));
  assert.equal((await line()).state, 'ok');
});
