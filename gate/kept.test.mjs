/** A small piece of state kept on the data volume (gate/kept.mjs): the number on the icon, the inbox. */
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createKept} from './kept.mjs';

const fresh = () => ({version: 1, people: {}});

test('what is kept is read once, written whole for its owner only, and read back by the next start', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'kept-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5}));
  const file = join(root, 'auth', 'deep', 'state.json'), logged = [];
  const kept = createKept(file, fresh, {log: (line) => logged.push(line)});
  assert.deepEqual(kept.data, fresh());
  await kept.idle();
  await assert.rejects(stat(file), {code: 'ENOENT'}, 'nothing is written before a change');
  kept.data.people.ada = {seen: ['a']};
  await kept.save();
  assert.equal(await readFile(file, 'utf8'), '{"version":1,"people":{"ada":{"seen":["a"]}}}\n');
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal((await stat(join(root, 'auth', 'deep'))).mode & 0o777, 0o700);
  assert.deepEqual(createKept(file, fresh).data, kept.data);
  assert.deepEqual(logged, [], 'a file that is not there yet is not worth a line in the log');
});

test('many changes in a row, also while a write is on its way, end as one whole file with the last of them', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'kept-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5}));
  const file = join(root, 'state.json'), kept = createKept(file, fresh);
  // As two requests do at the same moment: each changes, each asks for a write.
  const writes = [];
  for (let i = 0; i < 200; i++) { kept.data.people[`p${i % 7}`] = {n: i}; writes.push(kept.save()); }
  assert.equal(new Set(writes).size, 1, 'one write is at work, not one per change');
  // A change that lands while the file is being written is not lost.
  await new Promise((resolve) => setImmediate(resolve));
  kept.data.people.late = {n: 'last'};
  kept.save();
  await kept.idle();
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), kept.data);
  assert.equal(kept.data.people.late.n, 'last');
  assert.deepEqual(await readdir(root), ['state.json'], 'no temporary file is left');
  // Again after it was idle: a new write starts.
  kept.data.people.late = {n: 'after'};
  await kept.save();
  assert.equal(JSON.parse(await readFile(file, 'utf8')).people.late.n, 'after');
  // At every moment the file on the volume is whole: a reader never meets half of one.
  let broken = 0, reading = true;
  const reader = (async () => { while (reading) { try { JSON.parse(await readFile(file, 'utf8')); } catch { broken++; } } })();
  for (let i = 0; i < 50; i++) { kept.data.people.big = {text: 'x'.repeat(20_000 + i)}; await kept.save(); }
  reading = false; await reader;
  assert.equal(broken, 0);
});

test('a file that cannot be read starts again and says so, and a write that fails is said and tried at the next change', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'kept-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5}));
  for (const [name, text] of [['cut.json', '{"version":1,"people":{"ada":{"se'], ['list.json', '[1,2]'], ['null.json', 'null'], ['text.json', '"people"'], ['empty.json', '']]) {
    const file = join(root, name), logged = [];
    await writeFile(file, text);
    const kept = createKept(file, fresh, {log: (line) => logged.push(line)});
    assert.deepEqual(kept.data, fresh(), name);
    assert.match(logged.join('\n'), /could not be read .*started again/, name);
    // The damaged file is replaced at the first change.
    kept.data.people.ada = {n: 1};
    await kept.save();
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), {version: 1, people: {ada: {n: 1}}}, name);
  }
  // The place cannot be written (a file sits where the folder should be): said, nothing thrown, and written once it can be.
  await writeFile(join(root, 'block'), 'a file');
  const logged = [], file = join(root, 'block', 'state.json'), kept = createKept(file, fresh, {log: (line) => logged.push(line)});
  kept.data.people.ada = {n: 1};
  await kept.save();
  assert.match(logged.join('\n'), /could not be written/);
  await kept.idle();
  await rm(join(root, 'block'));
  await mkdir(join(root, 'block'));
  kept.data.people.ada = {n: 2};
  await kept.save();
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), {version: 1, people: {ada: {n: 2}}});
  assert.deepEqual(await readdir(join(root, 'block')), ['state.json']);
});
