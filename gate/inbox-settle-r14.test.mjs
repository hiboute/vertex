/** Round 14: of two answers to one wait at the same moment, the entry ends on why the run did not go on. */
import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInbox } from './inbox.mjs';

const root = await mkdtemp(join(tmpdir(), 'vertex-inbox-r14-'));
let files = 0;
const boxes = [];
after(async () => { for (const inbox of boxes) await inbox.idle?.(); await rm(root, { recursive: true, force: true }); });

test('two answers at the same moment: the entry of the inbox ends on why the run did not go on', () => {
  const inbox = createInbox({ storagePath: join(root, `inbox-${files++}.json`) }); boxes.push(inbox);
  inbox.add('ada', 'ada', { kind: 'mission_waiting', title: 'A mission waits for you', body: 'Release', tag: 'run:r1', panel: 'missions', waitId: 'a@t' });
  const entry = inbox.list('ada')[0];
  // The second tap came back first and found Go said, before the runner had looked at the step.
  assert.equal(inbox.settle('ada', entry.id, 'started').outcome, 'started');
  assert.equal(inbox.settle('ada', entry.id, 'paused').outcome, 'paused');
  // And it stays: what was kept never goes back to "started", and Stop never takes its place.
  assert.equal(inbox.settle('ada', entry.id, 'started').outcome, 'paused');
  assert.equal(inbox.settle('ada', entry.id, 'stopped').outcome, 'paused');
  assert.equal(inbox.settle('ada', entry.id, 'over').outcome, 'paused');
  assert.equal(inbox.list('ada')[0].outcome, 'paused');
});
