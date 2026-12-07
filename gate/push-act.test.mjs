/**
 * The gate reads a person's reminders again after a `POST /api/workbench/act` only when its action can
 * change them (gate/push.mjs, `afterAct`), and never misses one that does (workbench/reminders.js, `REMINDER_ACTIONS`).
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {ACT_MAX, actChangesReminders, createPushGate} from './push.mjs';
import {apply} from '../workbench/index.js';
import {REMINDER_ACTIONS, changeReminders} from '../workbench/reminders.js';
import { withSessionQuery } from '../tests/fake-session-query.mjs';

const indexSource = await readFile(new URL('../workbench/index.js', import.meta.url), 'utf8');
// Every action name the workbench compares `body.action` with, read from its source: a new one is tried here without a word.
const named = new Set([...REMINDER_ACTIONS]);
for (const [, name] of indexSource.matchAll(/body\.action\s*[!=]==?\s*'([\w.]+)'/g)) named.add(name);
for (const [, list] of indexSource.matchAll(/\[([^\]]*)\]\.includes\(body\.action\)/g)) for (const [, name] of list.matchAll(/'([\w.]+)'/g)) named.add(name);
const others = [...named].filter((name) => !REMINDER_ACTIONS.includes(name));
const until = async (ok, what) => { for (const from = Date.now(); !(await ok()); ) { if (Date.now() - from > 10_000) throw new Error(`waited too long for ${what}`); await new Promise((done) => setTimeout(done, 10)); } };

test('which bodies of an act can change the reminders: the reminder actions, anything unreadable, and nothing else', () => {
  assert.deepEqual([...REMINDER_ACTIONS], ['reminder.set', 'reminder.later', 'reminder.done', 'reminder.stop', 'reminder.move']);
  for (const name of ['chats.tag', 'chats.archive', 'chat.pin', 'bookmark.add', 'template.save', 'handoff', 'fix', 'acknowledge']) assert(others.includes(name), `${name} is read from the source of the workbench`);
  for (const action of REMINDER_ACTIONS) {
    assert.equal(actChangesReminders(JSON.stringify({action, id: 'abc'})), true, action);
    assert.equal(actChangesReminders(Buffer.from(` {"id":"abc",\n"action" : "${action}"} `)), true, action);
  }
  for (const action of others) assert.equal(actChangesReminders(Buffer.from(JSON.stringify({action, id: 'abc', sessionId: 's1', note: 'reminder.set'}))), false, action);
  // Read as the workbench reads it: the last `action` of a body is the one that counts, and only its exact name.
  assert.equal(actChangesReminders('{"action":"chat.pin","action":"reminder.done"}'), true);
  assert.equal(actChangesReminders('{"action":"reminder.done","action":"chat.pin"}'), false);
  for (const body of [{}, {action: 'Reminder.set'}, {action: 'reminder.set '}, {action: 'reminder'}, {action: ['reminder.set']}, {action: null}, {kind: 'reminder.set'}, null, [], [{action: 'reminder.set'}], 7, 'reminder.set']) assert.equal(actChangesReminders(JSON.stringify(body)), false, JSON.stringify(body));
  // What can not be read here might be read elsewhere: in doubt, yes.
  for (const raw of ['', '{', '{"action":"reminder.set"', 'action=reminder.set', Buffer.from([0xff, 0xfe, 0x00])]) assert.equal(actChangesReminders(raw), true, String(raw));
});

test('through the gate: the reminders are read again after an act that can change them, and after no other', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-push-act-'));
  let reads = 0;
  const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', everyMs: 0,
    people: () => [{user: {id: 7, login: 'ada'}, feed: async () => { reads++; return {pending: [], running: [], runs: [], at: new Date().toISOString()}; }}]});
  // A dsh in small, and a gate in small that pipes to it as gate.mjs does: watched, then piped, in the same turn.
  const got = [];
  const dsh = http.createServer((req, res) => { const chunks = []; req.on('data', (chunk) => chunks.push(chunk)); req.on('end', () => { got.push(Buffer.concat(chunks).toString('utf8')); res.writeHead(got.at(-1).includes('"refuse"') ? 409 : 200, {'content-type': 'application/json'}); res.end('{}'); }); });
  await new Promise((done) => dsh.listen(0, '127.0.0.1', done));
  const front = http.createServer((req, res) => {
    gate.afterAct(req, res, 'ada', 150);
    const up = http.request({host: '127.0.0.1', port: dsh.address().port, method: req.method, path: req.url, headers: req.headers}, (answer) => { res.writeHead(answer.statusCode, answer.headers); answer.pipe(res); });
    req.pipe(up);
  });
  await new Promise((done) => front.listen(0, '127.0.0.1', done));
  t.after(async () => { gate.dispose(); front.closeAllConnections(); dsh.closeAllConnections(); await Promise.all([new Promise((done) => front.close(done)), new Promise((done) => dsh.close(done))]); await gate.idle(); await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  // `pieces` sends the body in several writes (a slow device), `headers` adds to what is sent.
  const act = (body, {pieces = 1, headers = {}} = {}) => new Promise((done, failed) => {
    const raw = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)), size = Math.ceil(raw.length / pieces) || 1;
    const request = http.request({host: '127.0.0.1', port: front.address().port, method: 'POST', path: '/api/workbench/act', headers: {'content-type': 'application/json', ...headers}}, (answer) => { answer.resume(); answer.on('end', () => done(answer.statusCode)); });
    request.on('error', failed);
    (async () => { for (let at = 0; at < raw.length; at += size) { request.write(raw.subarray(at, at + size)); if (pieces > 1) await new Promise((next) => setTimeout(next, 5)); } request.end(); })();
  });
  // Long enough for a reading that was asked for to be made (it is asked 150 ms after the last
  // answer: acts answered together on a busy machine still make one reading).
  const settle = () => new Promise((done) => setTimeout(done, 500));

  // Every other action of the workbench, each with words of a reminder in it: no reading.
  for (const action of others) assert.equal(await act({action, id: 'abc', sessionId: 's1', note: 'reminder.set', when: 'hour'}), 200, action);
  assert.equal(await act({action: 'chat.pin', sessionId: 's1'}, {pieces: 4}), 200);
  await settle();
  assert.equal(reads, 0, 'nothing that can change a reminder was sent');
  assert.equal(got.length, others.length + 1);

  // Each action that can change them: one reading each, and the body reaches the dsh whole.
  let expected = 0;
  for (const action of REMINDER_ACTIONS) {
    const body = {action, id: 'abc', sessionId: 's1', when: 'hour'};
    assert.equal(await act(body), 200, action);
    await until(() => reads === expected + 1, `the reading after ${action}`); expected++;
    assert.equal(got.at(-1), JSON.stringify(body));
  }
  // Sent in pieces, the name of the action cut in two: still seen.
  const slow = {action: 'reminder.later', id: 'abc', when: 'tomorrow', zone: 'Europe/Paris'};
  assert.equal(await act(slow, {pieces: 7}), 200);
  await until(() => reads === expected + 1, 'the reading after an act sent in pieces'); expected++;
  assert.equal(got.at(-1), JSON.stringify(slow));
  // Refused by the dsh: read all the same (a reading too many costs nothing).
  assert.equal(await act({action: 'reminder.done', id: 'refuse'}), 409);
  await until(() => reads === expected + 1, 'the reading after a refused reminder action'); expected++;
  // In doubt, read: a body nobody can read here, one that is packed, and one larger than what is looked at.
  for (const [body, options] of [['{"action":"reminder.set"', {}], [{action: 'chat.pin'}, {headers: {'content-encoding': 'gzip'}}], [{action: 'chat.pin', note: 'x'.repeat(ACT_MAX)}, {pieces: 3}]]) {
    await act(body, options);
    await until(() => reads === expected + 1, 'the reading in doubt'); expected++;
  }
  // Several in a row make one reading, and the quiet ones between them none.
  await Promise.all([act({action: 'reminder.set', sessionId: 's1', when: 'hour'}), act({action: 'chat.pin', sessionId: 's1'}), act({action: 'reminder.done', id: 'abc'})]);
  await until(() => reads === expected + 1, 'one reading for several changes'); expected++;
  await act({action: 'template.save', title: 'A', prompt: 'B'});
  await settle();
  assert.equal(reads, expected, 'no reading more');
});

test('the workbench itself: only the listed actions ever change the reminders it holds', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-act-reminders-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5}));
  const routes = new Map(), storePath = join(root, 'workbench.json');
  const row = (sessionId, title) => ({sessionId, running: false, blank: false, updatedAt: Date.now(), projections: {values: {title}}});
  const sessions = [row('s1', 'Budget'), row('s2', 'Plan')], archived = new Set();
  const events = [{seq: 1, type: 'assistant/message', time: Date.now(), data: {message: {id: 'm1', content: [{type: 'text', text: 'An answer.'}]}}}];
  apply({connection: {fetch: {register: (route) => routes.set(route.path, route)}}, on: () => {}, effect: () => {},
    ...withSessionQuery({list: async () => ({items: sessions}), inspect: async () => ({events})}),
    workspaceRegistry: {list: () => [], get archivedSessionIds() { return [...archived]; }, archiveSession: async (id) => { archived.add(id); }, unarchiveSession: async (id) => { archived.delete(id); }}}, {storePath, resumeTurns: false});
  const act = async (body) => { const answer = await routes.get('/api/workbench/act').fetch(new Request('http://localhost/api/workbench/act', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)})); return {status: answer.status, value: await answer.json()}; };
  const held = async () => JSON.stringify(JSON.parse(await readFile(storePath, 'utf8').catch(() => '{}')).reminders ?? []);
  const shown = async () => { const answer = await routes.get('/api/workbench/reminders').fetch(new Request('http://localhost/api/workbench/reminders')); const view = await answer.json(); return JSON.stringify([view.due, view.upcoming]); };

  // The listed ones do change them, each in its turn.
  const set = await act({action: 'reminder.set', sessionId: 's1', when: 'tomorrow', zone: 'Europe/Paris', repeat: 'day', note: 'Call'});
  assert.equal(set.status, 200); const id = set.value.reminder.id;
  let before = await held();
  for (const body of [{action: 'reminder.later', id, when: 'hour'}, {action: 'reminder.done', id}, {action: 'reminder.stop', id}, {action: 'reminder.set', sessionId: 's2', when: 'week', zone: 'Europe/Paris'}]) {
    assert.equal(actChangesReminders(JSON.stringify(body)), true, body.action);
    assert.equal((await act(body)).status, 200, body.action);
    const after = await held();
    assert.notEqual(after, before, `${body.action} changed what is held`); before = after;
  }
  assert.equal(JSON.parse(before).length, 2);

  // Every other action, aimed at the reminder and at its chat, with everything a reminder action takes: what is held, and what is shown, stay as they were.
  const view = await shown();
  let done = 0;
  for (const action of others) {
    const body = {action, id, sessionId: 's1', sessionIds: ['s1'], messageId: 'm1', when: 'hour', at: new Date(Date.now() + 3_600_000).toISOString(), zone: 'Europe/Paris', repeat: 'week', note: 'Moved', tag: 'work', tags: ['work'], title: 'A template', prompt: 'Do this', text: 'Some text', revision: 'r1', dueAt: JSON.parse(before)[0].dueAt};
    assert.equal(actChangesReminders(JSON.stringify(body)), false, action);
    const answer = await act(body);
    if (answer.status === 200) done++;
    assert.equal(await held(), before, `${action} left the reminders as they were`);
    assert.equal(await shown(), view, `${action} left what is shown as it was`);
  }
  // Archived and restored, the chat keeps its reminder as it is.
  assert.deepEqual([...archived], ['s1']);
  assert.equal((await act({action: 'chats.archive', restore: true, sessionIds: ['s1']})).status, 200);
  assert.equal(await held(), before);
  assert(done >= 5, `several of the other actions went through (${done})`);
  // An action that is not listed never reaches the reminders, even handed to them directly.
  for (const action of [...others, 'reminder.clear', 'reminder']) assert.throws(() => changeReminders({reminders: JSON.parse(before)}, {action, id}, {known: new Set(['s1', 's2'])}), /Unknown reminder action\./, action);
  // In the source: the reminders are changed in one place, reached through the list, and written by nothing else.
  assert.equal(indexSource.match(/changeReminders\(/g).length, 1);
  assert.match(indexSource, /if\(REMINDER_ACTIONS\.includes\(body\.action\)\)\{[^}]*changeReminders\(data,body,\{known\}\)/);
  assert.doesNotMatch(indexSource, /\.reminders\s*=[^=]|delete\s+\w+\.reminders/);
});

test('through the gate: a body of exactly the size looked at is read for its action, one byte more is in doubt, and a body cut short breaks nothing', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-push-act-edge-'));
  let reads = 0;
  const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', everyMs: 0,
    people: () => [{user: {id: 7, login: 'ada'}, feed: async () => { reads++; return {pending: [], running: [], runs: [], at: new Date().toISOString()}; }}]});
  const got = [], failures = [];
  const dsh = http.createServer((req, res) => { const chunks = []; req.on('data', (chunk) => chunks.push(chunk)); req.on('error', () => {}); req.on('end', () => { got.push(Buffer.concat(chunks).toString('utf8')); res.writeHead(200, {'content-type': 'application/json'}); res.end('{}'); }); });
  await new Promise((done) => dsh.listen(0, '127.0.0.1', done));
  const front = http.createServer((req, res) => {
    try { gate.afterAct(req, res, 'ada', 20); } catch (error) { failures.push(error); }
    const up = http.request({host: '127.0.0.1', port: dsh.address().port, method: req.method, path: req.url, headers: req.headers}, (answer) => { res.writeHead(answer.statusCode, answer.headers); answer.pipe(res); });
    up.on('error', () => {}); req.on('error', () => up.destroy()); req.on('aborted', () => up.destroy());
    req.pipe(up);
  });
  await new Promise((done) => front.listen(0, '127.0.0.1', done));
  const unhandled = (error) => failures.push(error);
  process.on('uncaughtException', unhandled);
  t.after(async () => { process.off('uncaughtException', unhandled); gate.dispose(); front.closeAllConnections(); dsh.closeAllConnections(); await Promise.all([new Promise((done) => front.close(done)), new Promise((done) => dsh.close(done))]); await gate.idle(); await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  // `length` says whether the size is announced (content-length) or the body comes in chunks of the transfer.
  const act = (raw, {pieces = 1, length = true} = {}) => new Promise((done, failed) => {
    const size = Math.ceil(raw.length / pieces) || 1;
    const request = http.request({host: '127.0.0.1', port: front.address().port, method: 'POST', path: '/api/workbench/act', headers: {'content-type': 'application/json', ...(length ? {'content-length': raw.length} : {})}}, (answer) => { answer.resume(); answer.on('end', () => done(answer.statusCode)); });
    request.on('error', failed);
    (async () => { for (let at = 0; at < raw.length; at += size) { request.write(raw.subarray(at, at + size)); if (pieces > 1) await new Promise((next) => setTimeout(next, 5)); } request.end(); })();
  });
  const settle = () => new Promise((done) => setTimeout(done, 250));
  const sized = (action, bytes) => { const empty = Buffer.byteLength(JSON.stringify({action, note: ''})); return Buffer.from(JSON.stringify({action, note: 'x'.repeat(bytes - empty)})); };

  // Exactly the most that is looked at, announced or in chunks, in one piece or several: read, and it is no reminder action.
  for (const options of [{}, {length: false}, {pieces: 9}, {pieces: 9, length: false}]) {
    const raw = sized('chat.pin', ACT_MAX);
    assert.equal(raw.length, ACT_MAX);
    assert.equal(await act(raw, options), 200);
    assert.equal(got.at(-1).length, ACT_MAX, 'the body reaches the dsh whole');
  }
  await settle();
  assert.equal(reads, 0, 'a body of 64 KB that changes no reminder makes no reading');
  // One byte more: not looked at, so in doubt, whatever its action.
  assert.equal(await act(sized('chat.pin', ACT_MAX + 1), {pieces: 9, length: false}), 200);
  await until(() => reads === 1, 'the reading after a body just over 64 KB');
  // A reminder action of exactly that size is seen.
  assert.equal(await act(sized('reminder.set', ACT_MAX), {pieces: 5}), 200);
  await until(() => reads === 2, 'the reading after a reminder action of 64 KB');
  // Letters of several bytes cut between two pieces are put together again before the body is read.
  const accents = Buffer.from(JSON.stringify({action: 'chat.tags', sessionId: 's1', tags: ['été', '日本語', '😀']}));
  assert.equal(await act(accents, {pieces: accents.length, length: false}), 200);
  assert.equal(got.at(-1), accents.toString('utf8'));
  await settle();
  assert.equal(reads, 2, 'no reading for a body in many small pieces that changes no reminder');

  // A body cut short (the device went away half way): nothing throws, at most one reading, and the next act is watched as usual.
  await new Promise((done) => {
    const request = http.request({host: '127.0.0.1', port: front.address().port, method: 'POST', path: '/api/workbench/act', headers: {'content-type': 'application/json', 'content-length': 500}});
    request.on('error', () => done());
    request.write('{"action":"reminder.set","sessionId":"s1"', () => setTimeout(() => { request.destroy(); done(); }, 30));
  });
  await settle();
  assert(reads <= 3, `a body cut short makes one reading at most, not ${reads - 2}`);
  assert.deepEqual(failures, []);
  const before = reads;
  assert.equal(await act(Buffer.from(JSON.stringify({action: 'chat.pin', sessionId: 's1'}))), 200);
  await settle();
  assert.equal(reads, before);
  assert.equal(await act(Buffer.from(JSON.stringify({action: 'reminder.done', id: 'abc'}))), 200);
  await until(() => reads === before + 1, 'the reading after the next reminder action');
  assert.deepEqual(failures, []);
});
