// Round 8 bug hunt: the entry of a wait that ended with no answer is read for that run of that
// person only, whoever else has a run of the same id, and whatever else of theirs waits.
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createPushGate} from './push.mjs';

test('a wait that ended with no answer reads the wait entry of that run and that person only', async () => {
  const root = await mkdtemp(join(tmpdir(), 'push-wait-ended-r12-'));
  try {
    const ada = {id: 1, login: 'ada'}, bob = {id: 2, login: 'bob'};
    let clock = Date.parse('2026-11-11T10:00:00Z');
    const run = (id, status, more = {}) => ({id, name: `Run ${id}`, status, createdAt: '2026-11-11T09:00:00.000Z', ...more});
    const feedOf = (...runs) => ({pending: [], running: [], runs, at: new Date(clock).toISOString()});
    const waiting = (id) => run(id, 'waiting', {waitId: 'publish@1', waitTitle: 'Publish'});
    const feeds = {ada: feedOf(run('r1', 'running'), run('r10', 'running'), run('r2', 'running')), bob: feedOf(run('r1', 'running'))};
    const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0, send: async () => 201,
      people: () => [{user: ada, feed: async () => feeds.ada}, {user: bob, feed: async () => feeds.bob}]});
    await gate.tick();
    // The same run id in two harnesses (each person has their own), and a run of ada whose id starts the same.
    clock += 20_000; feeds.ada = feedOf(waiting('r1'), waiting('r10'), run('r2', 'running')); feeds.bob = feedOf(waiting('r1'));
    await gate.tick();
    const entries = (user) => gate.inbox.list(user).map((entry) => `${entry.kind} ${entry.body.match(/^Run (r\d+)/)[1]} ${entry.read ? 'read' : 'unread'}`).sort();
    assert.deepEqual(entries(ada), ['mission_waiting r1 unread', 'mission_waiting r10 unread']);
    assert.deepEqual(entries(bob), ['mission_waiting r1 unread']);
    // Nobody answers ada's r1 in time. Her r2 fails for another reason in the same reading.
    clock += 31 * 60_000; feeds.ada = feedOf(run('r1', 'cancelled', {expired: true}), waiting('r10'), run('r2', 'failed')); feeds.bob = feedOf(waiting('r1'));
    await gate.tick();
    assert.deepEqual(entries(ada), ['mission_failed r1 unread', 'mission_failed r2 unread', 'mission_waiting r1 read', 'mission_waiting r10 unread']);
    assert.deepEqual(entries(bob), ['mission_waiting r1 unread'], 'the wait of another person with the same run id is not touched');
    assert.deepEqual([await gate.badge(ada), await gate.badge(bob)], [{count: 3}, {count: 1}]);
    // Bob's run of that id is stopped by Bob: quiet, and his entry is left as it is (his answer settles it on the page).
    clock += 20_000; feeds.ada = {...feeds.ada, at: new Date(clock).toISOString()}; feeds.bob = feedOf(run('r1', 'cancelled'));
    await gate.tick();
    assert.deepEqual(entries(bob), ['mission_waiting r1 unread']);
    assert.deepEqual(entries(ada), ['mission_failed r1 unread', 'mission_failed r2 unread', 'mission_waiting r1 read', 'mission_waiting r10 unread']);
    await gate.idle(); gate.dispose();
  } finally { await rm(root, {recursive: true, force: true, maxRetries: 5}); }
});
