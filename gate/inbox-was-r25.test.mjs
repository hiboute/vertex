// Round 15: an entry "A mission waits for you" replaced by "A mission wait ends soon" (new id, the old ids kept). A page drawn
// before finds the entry of now by the ids it had (`was`), takes its id, and then names it by that id to mark it read.
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createInbox} from './inbox.mjs';

test('the entry of now names the ids it had, and is marked read by its own id only', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-was-r25-'));
  let onRead = 0;
  const inbox = createInbox({storagePath: join(root, 'inbox.json'), now: () => Date.parse('2026-11-11T09:00:00.000Z'), onRead: () => { onRead++; }});
  t.after(async () => { await inbox.idle(); await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  const wait = {kind: 'mission_waiting', tag: 'run:r1', waitId: 'publish@2026-11-11T09:00:00.000Z', panel: 'missions'};
  const first = inbox.add('ada', 'ada', {...wait, title: 'A mission waits for you', body: 'Release: say Go or Stop.'});
  const plain = inbox.add('ada', 'ada', {kind: 'answer', title: 'Answer', body: 'x', tag: 's1'});
  assert.equal(Object.hasOwn(first, 'was'), false);
  assert.equal(Object.hasOwn(plain, 'was'), false);
  const second = inbox.add('ada', 'ada', {...wait, title: 'A mission wait ends soon', body: 'Release: 5 min left to answer.'});
  assert.deepEqual(second.was, [first.id]);
  const third = inbox.add('ada', 'ada', {...wait, title: 'A mission wait ends soon', body: 'Release: 2 min left to answer.'});
  assert.deepEqual(third.was, [second.id, first.id]);
  assert.deepEqual(inbox.list('ada').map((entry) => [entry.id, entry.was, entry.read]), [[third.id, [second.id, first.id], false], [plain.id, undefined, false]]);
  // A page that has not read the inbox since still names the old id: the notice it never showed stays unread.
  assert.equal(inbox.read('ada', {id: first.id}), 0);
  assert.equal(inbox.readAll('ada', [first.id, second.id]), 0);
  assert.equal(inbox.get('ada', first.id).id, third.id, 'the old id still finds the entry of now');
  assert.equal(inbox.get('ada', third.id).read, false);
  // Once it followed, it names the id of now.
  assert.equal(inbox.read('ada', {id: third.id}), 1);
  assert.equal(inbox.get('ada', third.id).read, true);
  assert.equal(inbox.read('ada', {id: 'no-such-id'}), 0);
  assert.equal(inbox.get('ada', plain.id).read, false);
  assert.equal(onRead, 1);
  // What is kept on disk has the ids too: a restart gives the same.
  await inbox.idle();
  assert.deepEqual(createInbox({storagePath: join(root, 'inbox.json'), now: () => Date.parse('2026-11-11T09:00:00.000Z')}).get('ada', third.id).was, [second.id, first.id]);
});
