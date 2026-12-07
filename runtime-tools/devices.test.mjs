// The device hub (devices.js): delivery, acknowledgements, redelivery, offline
// handling, cancel and the device registry, on a fake clock.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createDeviceHub } from './devices.js';
import { createJobs } from './runner.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** A clock and timers that move only when the test says so. */
const fakeTime = () => {
  let t = 1_000_000, seq = 0;
  const pending = new Map();
  const clock = {
    now: () => t,
    timers: {
      setTimeout: (fn, ms) => { const id = ++seq; pending.set(id, { at: t + ms, fn }); return id; },
      clearTimeout: (id) => { pending.delete(id); },
    },
    /** Move time on, firing due timers in order. */
    advance(ms) {
      const end = t + ms;
      for (;;) {
        const due = [...pending.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        pending.delete(due[0]); t = Math.max(t, due[1].at); due[1].fn();
      }
      t = end;
    },
    get pending() { return pending.size; },
  };
  return clock;
};

const setup = () => {
  const clock = fakeTime();
  const hub = createDeviceHub({ now: clock.now, timers: clock.timers, pollMs: 25_000 });
  const runner = { kind: 'device', device: { id: 'mac-1', name: 'Mac mini' }, root: '/Users/me/app' };
  return { clock, hub, runner };
};
const flush = () => new Promise((resolve) => setImmediate(resolve));
const state = async (promise) => { let s = 'pending'; promise.then(() => { s = 'resolved'; }, () => { s = 'rejected'; }); await flush(); return s; };
const v2 = (extra = {}) => ({ id: 'mac-1', name: 'Mac mini', protocol: 2, instance: 'run-a', ...extra });

test('a protocol 2 device gets an unconfirmed operation again on its next poll', async () => {
  const { hub, runner } = setup();
  const waiting = hub.poll(v2());
  const op = hub.start(runner, { action: 'list', id: 'j1', path: '.', root: runner.root });
  const first = await waiting;
  assert.equal(first.protocol, 2);
  assert.equal(first.ops.length, 1);
  // The answer was lost: the next poll does not confirm it, so it comes back first.
  const queued = hub.start(runner, { action: 'read', id: 'j2', path: 'x', root: runner.root });
  const second = await hub.poll(v2());
  assert.deepEqual(second.ops.map((o) => o.request.action), ['list', 'read']);
  assert.equal(second.ops[0].op, first.ops[0].op, 'the same op id, so the Mac can skip a repeat');
  // Confirmed now: not sent a third time.
  const third = hub.poll(v2({ received: second.ops.map((o) => o.op) }));
  assert.equal(await state(third), 'pending');
  hub.events('mac-1', [{ op: second.ops[0].op, event: { type: 'result', entries: [] } }, { op: second.ops[1].op, event: { type: 'result', base64: '' } }]);
  await op.done; await queued.done;
});

test('an event confirms an operation as well as `received`', async () => {
  const { hub, runner } = setup();
  const waiting = hub.poll(v2());
  const op = hub.start(runner, { action: 'exec', id: 'j1', command: 'sleep 5', root: runner.root, timeoutMs: 60_000 });
  const { ops } = await waiting;
  assert.deepEqual(hub.events('mac-1', [{ op: ops[0].op, seq: 1, event: { type: 'started', pid: 9 } }]), { accepted: 1, unknown: [] });
  const next = hub.poll(v2());
  assert.equal(await state(next), 'pending', 'no redelivery of a started op');
  hub.events('mac-1', [{ op: ops[0].op, seq: 2, event: { type: 'result', status: 'done', exitCode: 0 } }]);
  assert.equal((await op.done).status, 'done');
});

test('a legacy device (no protocol) gets each operation at most once', async () => {
  const { hub, runner } = setup();
  const waiting = hub.poll({ id: 'mac-1', name: 'Mac mini' });
  const op = hub.start(runner, { action: 'list', id: 'j1', path: '.', root: runner.root });
  assert.equal((await waiting).ops.length, 1);
  // The next poll does not get it again, only new work.
  const next = hub.poll({ id: 'mac-1', name: 'Mac mini' });
  assert.equal(await state(next), 'pending');
  const read = hub.start(runner, { action: 'read', id: 'j2', path: 'x', root: runner.root });
  const { ops } = await next;
  assert.deepEqual(ops.map((o) => o.request.action), ['read']);
  hub.events('mac-1', ops.map(({ op: id }) => ({ op: id, event: { type: 'result' } })));
  await read.done;
  assert.equal(await state(op.done), 'pending', 'the lost op waits for its deadline, uncertain');
});

test('a second app on the same device id is refused with 409 while the first is polling', async () => {
  const { clock, hub, runner } = setup();
  const waiting = hub.poll(v2());
  assert.throws(() => hub.poll(v2({ instance: 'run-b' })), (error) => error.status === 409 && error.conflict === true && /Another Vertex app/.test(error.message));
  // The first app's poll ends and it stops polling: after ONLINE_MS the new app takes over,
  // and what was in flight on the old one fails as uncertain.
  const op = hub.start(runner, { action: 'exec', id: 'j1', command: 'make', root: runner.root, timeoutMs: 600_000 });
  assert.equal((await waiting).ops.length, 1);
  clock.advance(10_000);
  const taken = hub.poll(v2({ instance: 'run-b' }));
  await assert.rejects(op.done, (error) => /restarted its runner/.test(error.message) && !error.notDelivered);
  assert.equal(await state(taken), 'pending', 'nothing is redelivered to the new app');
  assert.throws(() => hub.poll(v2({ instance: 'run-a' })), /Another Vertex app/);
});

test('the app\'s own next loop takes over at once when it names the instance it replaces', async () => {
  const { hub, runner } = setup();
  const waiting = hub.poll(v2());
  const op = hub.start(runner, { action: 'exec', id: 'j1', command: 'make', root: runner.root, timeoutMs: 600_000 });
  const { ops: [handed] } = await waiting;
  const stale = hub.poll(v2({ received: [handed.op] })); // the old loop's poll, still live on the server
  assert.throws(() => hub.poll(v2({ instance: 'run-b', replaces: 'run-x' })), /Another Vertex app/);
  const taken = hub.poll(v2({ instance: 'run-b', replaces: 'run-a' }));
  assert.deepEqual(await stale, { ops: [], protocol: 2 });
  await assert.rejects(op.done, /restarted its runner/);
  assert.equal(await state(taken), 'pending');
});

test('a new app launch takes over at once when the old one has no live poll', async () => {
  const { hub, runner } = setup();
  const controller = new AbortController();
  const waiting = hub.poll(v2(), controller.signal);
  controller.abort();
  assert.deepEqual(await waiting, { ops: [], protocol: 2 });
  const op = hub.start(runner, { action: 'list', id: 'j1', path: '.', root: runner.root });
  const taken = await hub.poll(v2({ instance: 'run-b' }));
  assert.equal(taken.ops.length, 1, 'queued work goes to the new app');
  hub.events('mac-1', [{ op: taken.ops[0].op, event: { type: 'result', entries: [] } }]);
  await op.done;
});

test('offline: queued operations fail as not delivered, handed-out ones as uncertain', async () => {
  const { clock, hub, runner } = setup();
  const waiting = hub.poll(v2());
  const handed = hub.start(runner, { action: 'exec', id: 'j1', command: 'make', root: runner.root, timeoutMs: 3_600_000 });
  await waiting;
  const queued = hub.start(runner, { action: 'write', id: 'j2', path: 'x', base64: '', root: runner.root });
  // The Mac vanishes: no poll, no events. The queued op fails once ONLINE_MS has passed,
  // the handed-out tool call only after a minute of silence.
  clock.advance(40_000);
  assert.equal(await state(queued.done), 'pending');
  clock.advance(10_000);
  await assert.rejects(queued.done, (error) => error.notDelivered === true && /^Mac mini has not been heard from for 45 s \(asleep, offline or Vertex closed\); wake it or open Vertex\. Nothing ran\.$/.test(error.message));
  clock.advance(5_000);
  assert.equal(await state(handed.done), 'pending');
  clock.advance(5_000);
  await assert.rejects(handed.done, (error) => !error.notDelivered && /^Mac mini has not been heard from for 60 s \(asleep, offline or Vertex closed\); wake it or open Vertex\. The command may still have run; verify its effects\.$/.test(error.message));
  assert.equal(clock.pending, 0, 'no timers left behind');
  // Back online later: nothing stale is handed out.
  const back = hub.poll(v2());
  assert.equal(await state(back), 'pending');
});

test('only requests from the device count as seen: offline ONLINE_MS after its last poll, not after the answer', async () => {
  const { clock, hub, runner } = setup();
  void hub.poll(v2());
  clock.advance(25_000); // the poll ends on the server's timer: no proof the Mac got it
  assert.equal(hub.online('mac-1'), true);
  clock.advance(19_000); // and the Mac never polls again
  assert.equal(hub.online('mac-1'), true);
  clock.advance(1_000);
  assert.equal(hub.online('mac-1'), false);
  await assert.rejects(hub.start(runner, { action: 'list', id: 'j1', path: '.', root: runner.root }).done, (error) => error.notDelivered === true && /offline/.test(error.message));
});

test('an operation whose own timer fires while still queued leaves the queue, as not delivered', async () => {
  const { clock, hub, runner } = setup();
  const keepAlive = () => { hub.events('mac-1', []); };
  const first = hub.poll(v2());
  clock.advance(25_000); await first; // poll ended; the Mac is busy and keeps posting events
  const op = hub.start(runner, { action: 'read', id: 'j1', path: 'x', root: runner.root, timeoutMs: 1_000 });
  for (let i = 0; i < 5; i++) { clock.advance(5_000); keepAlive(); }
  await assert.rejects(op.done, (error) => error.notDelivered === true && /did not pick this up in time; nothing ran/.test(error.message));
  const later = hub.poll(v2());
  assert.equal(await state(later), 'pending', 'the timed-out op is gone from the queue');
});

test('the result deadline starts at delivery; a delivered op that never answers is uncertain', async () => {
  const { clock, hub, runner } = setup();
  const waiting = hub.poll(v2());
  const op = hub.start(runner, { action: 'list', id: 'j1', path: '.', root: runner.root, timeoutMs: 1_000 });
  const { ops } = await waiting;
  // The Mac keeps polling and confirms it, but never answers.
  for (let i = 0; i < 5; i++) { void hub.poll(v2({ received: [ops[0].op] })); clock.advance(5_000); }
  await assert.rejects(op.done, (error) => !error.notDelivered && /did not confirm a result in time/.test(error.message));
});

test('cancel of a queued operation takes it back; nothing is sent', async () => {
  const { clock, hub, runner } = setup();
  const first = hub.poll(v2());
  clock.advance(25_000); await first;
  const exec = hub.start(runner, { action: 'exec', id: 'j1', command: 'rm -rf build', root: runner.root });
  const write = hub.start(runner, { action: 'write', id: 'j2', path: 'x', base64: '', root: runner.root });
  assert.equal(await exec.cancel(), true);
  assert.equal(await write.cancel(), true);
  assert.equal((await exec.done).status, 'cancelled');
  await assert.rejects(write.done, (error) => error.notDelivered === true && /nothing ran/.test(error.message));
  const next = hub.poll(v2());
  assert.equal(await state(next), 'pending', 'neither the op nor a cancel op is handed out');
});

// Legacy: a Mac whose cancel answer has no `stopped` keeps the old behaviour.
test('cancel of a delivered exec sends one cancel op, then settles as cancelled', async () => {
  const { clock, hub, runner } = setup();
  const waiting = hub.poll(v2());
  const exec = hub.start(runner, { action: 'exec', id: 'j1', command: 'sleep 99', root: runner.root, timeoutMs: 600_000 });
  const { ops: [original] } = await waiting;
  const cancelling = exec.cancel();
  assert.equal(await exec.cancel(), false, 'a second cancel is a no-op');
  const { ops } = await hub.poll(v2({ received: [original.op] }));
  assert.deepEqual(ops.map((o) => [o.request.action, o.request.id]), [['cancel', 'j1']]);
  hub.events('mac-1', [{ op: ops[0].op, event: { type: 'result', requested: true } }]);
  assert.equal(await cancelling, true);
  assert.equal(await state(exec.done), 'pending', 'waits a moment for the exec to report its own end');
  clock.advance(2_000);
  assert.deepEqual(await exec.done, { type: 'result', status: 'cancelled', exitCode: null });
  // Its late result is answered as unknown, so the Mac stops posting for it.
  assert.deepEqual(hub.events('mac-1', [{ op: original.op, event: { type: 'result', status: 'cancelled', exitCode: -15 } }]).unknown, [original.op]);
});

test('a cancel op the Mac confirmed but never answered leaves the exec uncertain after 10 s', async () => {
  const { clock, hub, runner } = setup();
  const waiting = hub.poll(v2());
  const exec = hub.start(runner, { action: 'exec', id: 'j1', command: 'sleep 99', root: runner.root, timeoutMs: 600_000 });
  const { ops: [original] } = await waiting;
  void exec.cancel();
  const { ops: [stop] } = await hub.poll(v2({ received: [original.op] }));
  // Handed out, not confirmed yet: no fallback runs.
  clock.advance(10_000);
  assert.equal(await state(exec.done), 'pending');
  // Confirmed (`received`), never answered: 10 s later the exec is uncertain, never "cancelled".
  void hub.poll(v2({ received: [stop.op] }));
  clock.advance(9_000);
  assert.equal(await state(exec.done), 'pending');
  clock.advance(1_000);
  await assert.rejects(exec.done, (error) => !error.notDelivered && /did not answer the cancel in time/.test(error.message));
});

test('cancel, stopped:true: the exec\'s own final event wins; without one it ends as cancelled 10 s later', async () => {
  const { clock, hub, runner } = setup();
  const idle = hub.poll(v2());
  clock.advance(25_000); await idle;
  const first = hub.start(runner, { action: 'exec', id: 'j1', command: 'sleep 99', root: runner.root, timeoutMs: 600_000 });
  const second = hub.start(runner, { action: 'exec', id: 'j2', command: 'sleep 99', root: runner.root, timeoutMs: 600_000 });
  const waiting = hub.poll(v2());
  const { ops: [a, b] } = await waiting;
  void first.cancel(); void second.cancel();
  const { ops: stops } = await hub.poll(v2({ received: [a.op, b.op] }));
  hub.events('mac-1', stops.map((stop) => ({ op: stop.op, seq: 1, event: { type: 'result', requested: true, stopped: true } })));
  for (let i = 0; i < 8; i++) await flush();
  clock.advance(5_000);
  hub.events('mac-1', [{ op: a.op, seq: 1, event: { type: 'result', status: 'cancelled', exitCode: -15 } }]);
  assert.deepEqual(await first.done, { type: 'result', status: 'cancelled', exitCode: -15 });
  clock.advance(4_999);
  assert.equal(await state(second.done), 'pending');
  clock.advance(1);
  assert.deepEqual(await second.done, { type: 'result', status: 'cancelled', exitCode: null });
});

test('cancel, stopped:false: a late real result wins; without one the exec is uncertain, never cancelled', async () => {
  const { clock, hub, runner } = setup();
  const idle = hub.poll(v2());
  clock.advance(25_000); await idle;
  const first = hub.start(runner, { action: 'exec', id: 'j1', command: 'make', root: runner.root, timeoutMs: 600_000 });
  const second = hub.start(runner, { action: 'exec', id: 'j2', command: 'make', root: runner.root, timeoutMs: 600_000 });
  const waiting = hub.poll(v2());
  const { ops: [a, b] } = await waiting;
  void first.cancel(); void second.cancel();
  const { ops: stops } = await hub.poll(v2({ received: [a.op, b.op] }));
  hub.events('mac-1', stops.map((stop) => ({ op: stop.op, seq: 1, event: { type: 'result', requested: true, stopped: false } })));
  for (let i = 0; i < 8; i++) await flush();
  clock.advance(1_000);
  // The exec had ended before the cancel came: its retried result settles it as it was.
  hub.events('mac-1', [{ op: a.op, seq: 1, event: { type: 'result', status: 'done', exitCode: 0 } }]);
  assert.deepEqual(await first.done, { type: 'result', status: 'done', exitCode: 0 });
  clock.advance(1_000);
  await assert.rejects(second.done, (error) => !error.notDelivered && /had no running command with this id; verify its effects/.test(error.message));
});

test('cancel of a delivered file operation is reported as uncertain', async () => {
  const { hub, runner } = setup();
  const waiting = hub.poll(v2());
  const write = hub.start(runner, { action: 'write', id: 'j1', path: 'x', base64: '', root: runner.root });
  await waiting;
  assert.equal(await write.cancel(), true);
  await assert.rejects(write.done, (error) => !error.notDelivered && /may already have run/.test(error.message));
});

test('cancel on an offline device sends nothing and leaves the command uncertain', async () => {
  const { clock, hub, runner } = setup();
  const waiting = hub.poll(v2());
  const exec = hub.start(runner, { action: 'exec', id: 'j1', command: 'sleep 99', root: runner.root, timeoutMs: 3_600_000 });
  await waiting;
  clock.advance(46_000); // offline for new work; the handed-out exec is still pending
  assert.equal(await state(exec.done), 'pending');
  assert.equal(await exec.cancel(), false);
  await assert.rejects(exec.done, (error) => !error.notDelivered && /could not confirm the stop; it may still be running/.test(error.message));
});

test('cancel never claims a stop the Mac did not receive', async () => {
  const { clock, hub, runner } = setup();
  const waiting = hub.poll(v2());
  const exec = hub.start(runner, { action: 'exec', id: 'j1', command: 'make deploy', root: runner.root, timeoutMs: 600_000 });
  const { ops: [original] } = await waiting;
  // The Mac's next poll is stuck on a dead connection: the hub cannot tell whether it got the exec.
  const cancelling = exec.cancel();
  clock.advance(40_000);
  assert.equal(await state(exec.done), 'pending', 'no settle before the Mac says whether it had it');
  // It polls again and names the exec: it had it, so the cancel op goes out in this answer.
  const { ops } = await hub.poll(v2({ received: [original.op] }));
  assert.deepEqual(ops.map((o) => [o.request.action, o.request.id]), [['cancel', 'j1']]);
  hub.events('mac-1', [{ op: ops[0].op, seq: 1, event: { type: 'result', requested: true, stopped: true } }]);
  hub.events('mac-1', [{ op: original.op, seq: 1, event: { type: 'result', status: 'cancelled', exitCode: -15 } }]);
  assert.equal(await cancelling, true);
  assert.deepEqual(await exec.done, { type: 'result', status: 'cancelled', exitCode: -15 });
});

test('an exec cancelled before the Mac confirmed it is not handed out again; nothing ran', async () => {
  const { hub, runner } = setup();
  const waiting = hub.poll(v2());
  const exec = hub.start(runner, { action: 'exec', id: 'j1', command: 'rm -rf build', root: runner.root, timeoutMs: 600_000 });
  await waiting; // this answer is lost: the Mac never sees the exec
  const queued = hub.start(runner, { action: 'list', id: 'j2', path: '.', root: runner.root });
  const cancelling = exec.cancel();
  // The next poll does not name it: the Mac never got it. Neither it nor a cancel op goes out.
  const { ops } = await hub.poll(v2({ received: [] }));
  assert.deepEqual(ops.map((o) => o.request.action), ['list']);
  assert.equal(await cancelling, true);
  assert.deepEqual(await exec.done, { type: 'result', status: 'cancelled', exitCode: null, notDelivered: true });
  hub.events('mac-1', [{ op: ops[0].op, event: { type: 'result', entries: [] } }]);
  await queued.done;
});

test('an exec cancelled before the Mac confirmed it: an event for it counts as having it', async () => {
  const { hub, runner } = setup();
  const waiting = hub.poll(v2());
  const exec = hub.start(runner, { action: 'exec', id: 'j1', command: 'make', root: runner.root, timeoutMs: 600_000 });
  const { ops: [original] } = await waiting;
  const cancelling = exec.cancel();
  hub.events('mac-1', [{ op: original.op, seq: 1, event: { type: 'started', pid: 3 } }]);
  const { ops } = await hub.poll(v2());
  assert.deepEqual(ops.map((o) => o.request.action), ['cancel'], 'the cancel op, not the exec again');
  hub.events('mac-1', [{ op: ops[0].op, seq: 1, event: { type: 'result', requested: true, stopped: true } }, { op: original.op, seq: 2, event: { type: 'result', status: 'cancelled', exitCode: -15 } }]);
  assert.equal(await cancelling, true);
  assert.equal((await exec.done).exitCode, -15);
});

test('an exec cancelled before the Mac confirmed it: a takeover or silence ends it as uncertain', async () => {
  const { clock, hub, runner } = setup();
  let waiting = hub.poll(v2());
  const taken = hub.start(runner, { action: 'exec', id: 'j1', command: 'make', root: runner.root, timeoutMs: 600_000 });
  await waiting;
  const cancelTaken = taken.cancel();
  // Another launch of the app takes over: the old one may have had it.
  clock.advance(1_000);
  waiting = hub.poll(v2({ instance: 'run-b', replaces: 'run-b' }));
  await assert.rejects(taken.done, (error) => !error.notDelivered && /restarted its runner/.test(error.message));
  assert.equal(await cancelTaken, false);
  const silent = hub.start(runner, { action: 'exec', id: 'j2', command: 'make', root: runner.root, timeoutMs: 600_000 });
  await waiting;
  const cancelSilent = silent.cancel();
  // The app is never heard from again: the offline sweep ends it.
  clock.advance(130_000);
  await assert.rejects(silent.done, (error) => !error.notDelivered && /has not been heard from for .*wake it or open Vertex\. The command may still have run/.test(error.message));
  assert.equal(await cancelSilent, false);
});

test('a cancel op that fails after delivery leaves the original uncertain', async () => {
  const { hub, runner } = setup();
  const waiting = hub.poll(v2());
  const exec = hub.start(runner, { action: 'exec', id: 'j1', command: 'make', root: runner.root, timeoutMs: 600_000 });
  const { ops: [original] } = await waiting;
  const cancelling = exec.cancel();
  const { ops: [stop] } = await hub.poll(v2({ received: [original.op] }));
  hub.events('mac-1', [{ op: stop.op, event: { type: 'error', error: 'cancel failed' } }]);
  assert.equal(await cancelling, true);
  await assert.rejects(exec.done, /could not confirm the stop/);
});

test('a running op survives a poll stuck on a dead connection', async () => {
  const { clock, hub, runner } = setup();
  const first = hub.poll(v2());
  clock.advance(1_000);
  const exec = hub.start(runner, { action: 'exec', id: 'j1', command: 'sleep 600', root: runner.root, timeoutMs: 600_000 });
  const { ops: [op] } = await first;
  const second = hub.poll(v2({ received: [op.op] }));
  clock.advance(25_000); await second; // answered empty at 26 s
  // The next poll never reaches the hub; the Mac times out at 61 s and polls again at 62 s.
  clock.advance(36_000);
  assert.equal(await state(exec.done), 'pending');
  void hub.poll(v2());
  hub.events('mac-1', [{ op: op.op, event: { type: 'result', status: 'done', exitCode: 0 } }]);
  assert.equal((await exec.done).status, 'done');
});

test('events: seq drops repeats, unknown ids are listed, the first 1000 are taken', async () => {
  const { hub, runner } = setup();
  const waiting = hub.poll(v2());
  const output = [];
  const exec = hub.start(runner, { action: 'exec', id: 'j1', command: 'yes', root: runner.root }, { onEvent: (event) => output.push(event.text) });
  const { ops: [{ op }] } = await waiting;
  assert.deepEqual(hub.events('mac-1', [{ op, seq: 1, event: { type: 'output', text: 'a' } }, { op, seq: 2, event: { type: 'output', text: 'b' } }]), { accepted: 2, unknown: [] });
  // The same batch posted again after a lost answer, plus one new event.
  assert.deepEqual(hub.events('mac-1', [{ op, seq: 1, event: { type: 'output', text: 'a' } }, { op, seq: 2, event: { type: 'output', text: 'b' } }, { op, seq: 3, event: { type: 'output', text: 'c' } }]), { accepted: 1, unknown: [] });
  assert.deepEqual(output, ['a', 'b', 'c']);
  // Large text is trimmed; base64 (file content) is not.
  const big = 'x'.repeat(70_000);
  hub.events('mac-1', [{ op, seq: 4, event: { type: 'output', text: big, base64: big } }]);
  assert.equal(output.at(-1).length, 64_000);
  // Too many events: the first 1000 are taken, not the whole batch refused.
  const many = Array.from({ length: 1200 }, (_, i) => ({ op, seq: 5 + i, event: { type: 'output', text: '.' } }));
  assert.equal(hub.events('mac-1', many).accepted, 1000);
  assert.deepEqual(hub.events('mac-1', [{ op: 'gone-1', event: { type: 'output', text: 'x' } }, { op: 'gone-1', event: { type: 'output' } }, { op, seq: 2000, event: { type: 'result', status: 'done', exitCode: 0 } }]), { accepted: 1, unknown: ['gone-1'] });
  assert.equal((await exec.done).status, 'done');
  assert.deepEqual(hub.events('mac-1', [{ op, event: { type: 'output', text: 'late' } }]), { accepted: 0, unknown: [op] });
  assert.throws(() => hub.events('mac-2', []), /Unknown device; poll first/);
});

test('one device cannot post events for another device\'s operation', async () => {
  const { hub, runner } = setup();
  const waiting = hub.poll(v2());
  await hub.poll({ id: 'mac-2', name: 'Other' }, AbortSignal.abort());
  const op = hub.start(runner, { action: 'list', id: 'j1', path: '.', root: runner.root });
  const { ops: [{ op: opId }] } = await waiting;
  assert.deepEqual(hub.events('mac-2', [{ op: opId, event: { type: 'result' } }]), { accepted: 0, unknown: [opId] });
  hub.events('mac-1', [{ op: opId, event: { type: 'result', entries: [] } }]);
  await op.done;
});

test('a poll whose request is already aborted leaves no waiter and takes nothing', async () => {
  const { hub, runner } = setup();
  const first = hub.poll(v2());
  const queued = hub.start(runner, { action: 'list', id: 'j1', path: '.', root: runner.root });
  const { ops } = await first;
  hub.events('mac-1', [{ op: ops[0].op, event: { type: 'result', entries: [] } }]);
  await queued.done;
  const answer = await hub.poll(v2(), AbortSignal.abort());
  assert.deepEqual(answer, { ops: [], protocol: 2 });
  // No waiter: a new op stays queued for the next real poll instead of going to the dead one.
  const op = hub.start(runner, { action: 'list', id: 'j2', path: '.', root: runner.root });
  const next = await hub.poll(v2());
  assert.deepEqual(next.ops.map((o) => o.request.id), ['j2']);
  hub.events('mac-1', [{ op: next.ops[0].op, event: { type: 'result', entries: [] } }]);
  await op.done;
});

test('an aborted poll drops its waiter at once', async () => {
  const { clock, hub } = setup();
  const controller = new AbortController();
  const waiting = hub.poll(v2(), controller.signal);
  controller.abort();
  assert.deepEqual(await waiting, { ops: [], protocol: 2 });
  clock.advance(46_000);
  assert.equal(hub.online('mac-1'), false);
});

test('the registry evicts the least recently seen offline device when full, and forgets week-old ones', async () => {
  const { clock, hub } = setup();
  for (let i = 0; i < 20; i++) { await hub.poll({ id: `mac-${i}`, name: `Mac ${i}` }, AbortSignal.abort()); clock.advance(1_000); }
  // All 20 seen within ONLINE_MS: an active registry refuses.
  assert.throws(() => hub.poll({ id: 'new-1', name: 'New' }), /Too many devices/);
  clock.advance(60_000);
  // mac-0 comes back, so mac-1 is now the least recently seen.
  await hub.poll({ id: 'mac-0', name: 'Mac 0' }, AbortSignal.abort());
  await hub.poll({ id: 'new-1', name: 'New' }, AbortSignal.abort());
  const ids = hub.list().map((d) => d.id);
  assert.equal(ids.length, 20);
  assert.ok(!ids.includes('mac-1'), 'the least recently seen offline device went');
  assert.ok(ids.includes('mac-0') && ids.includes('new-1') && ids.includes('mac-2'));
  // A week later, unseen devices are dropped.
  clock.advance(8 * 24 * 3600 * 1000);
  await hub.poll({ id: 'mac-0', name: 'Mac 0' }, AbortSignal.abort());
  assert.deepEqual(hub.list().map((d) => d.id), ['mac-0']);
});

test('a device with pending work is never evicted', async () => {
  const { clock, hub } = setup();
  const runner = { kind: 'device', device: { id: 'mac-0', name: 'Mac 0' }, root: '/Users/me/app' };
  for (let i = 0; i < 20; i++) { await hub.poll({ id: `mac-${i}`, name: `Mac ${i}` }, AbortSignal.abort()); clock.advance(1_000); }
  const waiting = hub.poll({ id: 'mac-0', name: 'Mac 0' });
  const op = hub.start(runner, { action: 'exec', id: 'j1', command: 'make', root: runner.root, timeoutMs: 3_600_000 });
  const { ops: [{ op: opId }] } = await waiting;
  // mac-0 keeps posting events, so it stays online; everyone else has gone quiet.
  for (let i = 0; i < 13; i++) { clock.advance(5_000); hub.events('mac-0', []); }
  for (let i = 0; i < 19; i++) await hub.poll({ id: `new-${i}`, name: `New ${i}` }, AbortSignal.abort());
  assert.deepEqual(hub.list().map((d) => d.id).filter((id) => id.startsWith('mac-')), ['mac-0']);
  assert.throws(() => hub.poll({ id: 'new-19', name: 'New 19' }), /Too many devices/);
  hub.events('mac-0', [{ op: opId, event: { type: 'result', status: 'done', exitCode: 0 } }]);
  assert.equal((await op.done).status, 'done');
});

test('the jobs store records a not-delivered failure as failed, an unanswered one as uncertain', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-devices-'));
  try {
    const { clock, hub, runner } = setup();
    const jobs = createJobs({ root, operation: (r, request, options) => hub.start(r, { ...request, root: r.root }, options) });
    const offline = await jobs.start({ runner, sessionId: 's', command: 'make' });
    assert.equal((await offline.done).status, 'failed');
    const waiting = hub.poll(v2());
    const handed = await jobs.start({ runner, sessionId: 's', command: 'make', timeoutMs: 3_600_000 });
    await waiting;
    // A background job waits out a longer silence than a tool call.
    clock.advance(125_000);
    assert.equal(await state(handed.done), 'pending');
    clock.advance(30 * 60_000);
    const settled = await handed.done;
    assert.equal(settled.status, 'uncertain');
    assert.match(settled.error, /has not been heard from for 30 min \(asleep, offline or Vertex closed\); wake it or open Vertex\. The command may still have run/);
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); }
});

test('a tool cancelled before its op reached the Mac reports a certain cancel', async () => {
  const { untilCancelled } = await import('./index.js');
  const controller = new AbortController();
  controller.abort();
  const never = Promise.reject(Object.assign(new Error('nothing ran'), { notDelivered: true }));
  assert.deepEqual(await untilCancelled(never, controller.signal, 1_000), { status: 'cancelled', exitCode: null });
  const unsure = Promise.reject(new Error('may have run'));
  assert.equal((await untilCancelled(unsure, controller.signal, 1_000)).uncertain, true);
});

// Device secret (contract round 2, section D).
const SECRET = 'mac-secret-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const OTHER = 'other-app-BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB';
const refused = (error) => error.status === 403 && error.secretMismatch === true && error.message === 'This device id belongs to another Vertex app.';
/** Every place the secret could leak to: as given, and its digest in hex and base64. */
const leaks = async (secret) => {
  const { createHash } = await import('node:crypto');
  const hash = createHash('sha256').update(secret).digest();
  return [secret, hash.toString('hex'), hash.toString('base64'), hash.toString('base64url')];
};
const assertNoSecret = async (value, secret = SECRET) => {
  const textValue = typeof value === 'string' ? value : JSON.stringify(value);
  for (const needle of await leaks(secret)) assert.ok(!textValue.includes(needle), `leaked ${needle.slice(0, 6)}...`);
};

test('secret: the first poll with a secret stores it; the same secret keeps working', async () => {
  const { hub } = setup();
  await hub.poll(v2({ secret: SECRET }), AbortSignal.abort());
  // Stored: another secret is now refused (it would be accepted had nothing been stored).
  assert.throws(() => hub.poll(v2({ secret: OTHER })), refused);
  assert.deepEqual(await hub.poll(v2({ secret: SECRET }), AbortSignal.abort()), { ops: [], protocol: 2 });
  assert.deepEqual(hub.events('mac-1', [], { secret: SECRET }), { accepted: 0, unknown: [] });
});

test('secret: a wrong secret is refused on poll and on events, with 403 secretMismatch', async () => {
  const { hub } = setup();
  await hub.poll(v2({ secret: SECRET }), AbortSignal.abort());
  assert.throws(() => hub.poll(v2({ secret: OTHER })), refused);
  assert.throws(() => hub.poll(v2({ secret: OTHER, instance: 'run-b' })), refused);
  assert.throws(() => hub.events('mac-1', [], { secret: OTHER }), refused);
  // A secret of the same length that differs only in its last character.
  assert.throws(() => hub.poll(v2({ secret: SECRET.slice(0, -1) + 'B' })), refused);
});

test('secret: once set, a request without a secret is refused', async () => {
  const { hub } = setup();
  await hub.poll(v2({ secret: SECRET }), AbortSignal.abort());
  assert.throws(() => hub.poll(v2()), refused);
  assert.throws(() => hub.poll(v2({ secret: null })), refused);
  assert.throws(() => hub.events('mac-1', []), refused);
  assert.throws(() => hub.events('mac-1', [], {}), refused);
});

test('secret: a refused poll neither takes over, nor drops the live poll, nor counts as seen', async () => {
  const { clock, hub, runner } = setup();
  const waiting = hub.poll(v2({ secret: SECRET }));
  const op = hub.start(runner, { action: 'exec', id: 'j1', command: 'make', root: runner.root, timeoutMs: 3_600_000 });
  const { ops: [{ op: opId }] } = await waiting;
  // The real app polls again (waiting); an impostor launch tries to take over with another instance.
  const live = hub.poll(v2({ secret: SECRET, received: [opId] }));
  assert.throws(() => hub.poll(v2({ secret: OTHER, instance: 'run-b' })), refused);
  assert.throws(() => hub.poll(v2({ instance: 'run-b', replaces: 'run-a' })), refused);
  assert.equal(await state(op.done), 'pending', 'the running op was not settled by a takeover');
  assert.equal(await state(live), 'pending', 'the live poll was not replaced');
  // Refused events settle nothing.
  assert.throws(() => hub.events('mac-1', [{ op: opId, event: { type: 'result', status: 'done', exitCode: 0 } }], { secret: OTHER }), refused);
  assert.equal(await state(op.done), 'pending');
  // The live poll ends; refused requests alone do not keep the device online.
  clock.advance(25_000);
  await live;
  for (let i = 0; i < 10; i++) { clock.advance(5_000); assert.throws(() => hub.poll(v2({ secret: OTHER, instance: 'run-b' })), refused); assert.throws(() => hub.events('mac-1', [], { secret: OTHER }), refused); }
  assert.equal(hub.online('mac-1'), false);
  hub.events('mac-1', [{ op: opId, event: { type: 'result', status: 'done', exitCode: 0 } }], { secret: SECRET });
  assert.equal((await op.done).status, 'done');
});

test('secret: a legacy device keeps working without one, then takes the first secret it is given', async () => {
  const { hub } = setup();
  await hub.poll({ id: 'mac-1', name: 'Mac mini' }, AbortSignal.abort());
  await hub.poll({ id: 'mac-1', name: 'Mac mini' }, AbortSignal.abort());
  assert.deepEqual(hub.events('mac-1', []), { accepted: 0, unknown: [] });
  // Events carrying a secret are accepted but do not set one.
  assert.deepEqual(hub.events('mac-1', [], { secret: OTHER }), { accepted: 0, unknown: [] });
  await hub.poll({ id: 'mac-1', name: 'Mac mini' }, AbortSignal.abort());
  // The upgrade: the first poll with a secret (from an app that names its instance).
  await hub.poll({ id: 'mac-1', name: 'Mac mini', protocol: 2, instance: 'run-a', secret: SECRET }, AbortSignal.abort());
  assert.throws(() => hub.poll({ id: 'mac-1', name: 'Mac mini' }), refused);
  assert.throws(() => hub.events('mac-1', []), refused);
  assert.throws(() => hub.poll({ id: 'mac-1', name: 'Mac mini', secret: OTHER }), refused);
  await hub.poll({ id: 'mac-1', name: 'Mac mini', secret: SECRET }, AbortSignal.abort());
});

test('secret: a poll refused with 409 stores no secret', async () => {
  const { hub } = setup();
  const live = hub.poll(v2());
  assert.throws(() => hub.poll(v2({ instance: 'run-b', secret: OTHER })), /Another Vertex app is serving/);
  // The legacy app is not locked out, and the later first secret is the one kept.
  hub.poll(v2(), AbortSignal.abort());
  await live;
  await hub.poll(v2({ secret: SECRET }), AbortSignal.abort());
  assert.throws(() => hub.poll(v2({ secret: OTHER })), refused);
});

test('secret: devices are separate; one id\'s secret does not bind another', async () => {
  const { hub } = setup();
  await hub.poll(v2({ secret: SECRET }), AbortSignal.abort());
  await hub.poll({ id: 'mac-2', name: 'Other', protocol: 2, instance: 'run-x', secret: OTHER }, AbortSignal.abort());
  await hub.poll({ id: 'mac-3', name: 'Legacy' }, AbortSignal.abort());
  assert.throws(() => hub.poll({ id: 'mac-2', name: 'Other', secret: SECRET }), refused);
});

test('secret: malformed secrets are refused without quoting them', async () => {
  const { hub } = setup();
  for (const bad of ['short', 'x'.repeat(513), 'has space in it 1234', 'line\nbreak-xxxxxxxxxxxx', 42, {}, ['a'.repeat(20)]]) {
    assert.throws(() => hub.poll(v2({ secret: bad })), (error) => /Device secret must be/.test(error.message) && (typeof bad !== 'string' || !error.message.includes(bad)));
  }
  await hub.poll(v2(), AbortSignal.abort());
  assert.throws(() => hub.events('mac-1', [], { secret: 'short' }), /Device secret must be/);
  // A malformed secret never registered a device.
  assert.throws(() => hub.events('mac-9', []), /Unknown device/);
});

test('secret: the listing never exposes the secret or its digest', async () => {
  const { hub } = setup();
  await hub.poll(v2({ secret: SECRET }), AbortSignal.abort());
  const listed = hub.list();
  assert.equal(listed.length, 1);
  assert.deepEqual(Object.keys(listed[0]).sort(), ['folders', 'id', 'lastSeen', 'name', 'online', 'platform', 'roots']);
  await assertNoSecret(listed);
});

test('secret: eviction from a full registry forgets the secret', async () => {
  const { clock, hub } = setup();
  await hub.poll({ id: 'mac-0', name: 'Mac 0', instance: 'run-0', secret: SECRET }, AbortSignal.abort());
  clock.advance(1_000);
  for (let i = 1; i < 20; i++) { await hub.poll({ id: `mac-${i}`, name: `Mac ${i}`, instance: `run-${i}`, secret: OTHER }, AbortSignal.abort()); clock.advance(1_000); }
  clock.advance(60_000);
  // mac-0, least recently seen and offline, makes room for new-1.
  await hub.poll({ id: 'new-1', name: 'New' }, AbortSignal.abort());
  assert.ok(!hub.list().some((d) => d.id === 'mac-0'));
  // Trust on first use again: another app's secret is accepted, and then kept.
  await hub.poll({ id: 'mac-0', name: 'Mac 0', instance: 'run-z', secret: OTHER }, AbortSignal.abort());
  assert.throws(() => hub.poll({ id: 'mac-0', name: 'Mac 0', secret: SECRET }), refused);
});

test('secret: a full registry evicts devices without a secret before devices with one', async () => {
  const { clock, hub } = setup();
  await hub.poll({ id: 'mac-0', name: 'Mac 0', instance: 'run-0', secret: SECRET }, AbortSignal.abort());
  clock.advance(1_000);
  for (let i = 1; i < 20; i++) { await hub.poll({ id: `mac-${i}`, name: `Mac ${i}` }, AbortSignal.abort()); clock.advance(1_000); }
  clock.advance(60_000);
  // mac-0 is the least recently seen, but it has a secret: mac-1 goes instead.
  await hub.poll({ id: 'new-1', name: 'New' }, AbortSignal.abort());
  const ids = hub.list().map((d) => d.id);
  assert.ok(ids.includes('mac-0') && !ids.includes('mac-1'), ids.join(' '));
  assert.throws(() => hub.poll({ id: 'mac-0', name: 'Mac 0', instance: 'run-z', secret: OTHER }), refused);
});

test('secret: a poll with no instance never sets the first secret, so it cannot lock out a live old app', async () => {
  const { hub, runner } = setup();
  // The old app polls (no instance, no secret) and is waiting.
  const old = hub.poll({ id: 'mac-1', name: 'Mac mini' });
  // Another client with no instance and a secret: not refused (same null instance), but its secret is not kept.
  await hub.poll({ id: 'mac-1', name: 'Mac mini', secret: OTHER }, AbortSignal.abort());
  assert.deepEqual(await old, { ops: [], protocol: 2 });
  const again = hub.poll({ id: 'mac-1', name: 'Mac mini' });
  const op = hub.start(runner, { action: 'list', id: 'j1', path: '.', root: runner.root });
  const { ops } = await again;
  assert.equal(ops.length, 1, 'the old app is not refused and still gets work');
  assert.equal(hub.events('mac-1', [{ op: ops[0].op, event: { type: 'result', entries: [] } }]).accepted, 1, 'nor are its events');
  await op.done;
  // While the old app is polling, a client that names an instance is refused with 409 and stores nothing.
  const waiting = hub.poll({ id: 'mac-1', name: 'Mac mini' });
  assert.throws(() => hub.poll({ id: 'mac-1', name: 'Mac mini', protocol: 2, instance: 'run-x', secret: OTHER }), (error) => error.status === 409);
  hub.poll({ id: 'mac-1', name: 'Mac mini' }, AbortSignal.abort());
  await waiting;
  assert.doesNotThrow(() => hub.poll({ id: 'mac-1', name: 'Mac mini' }, AbortSignal.abort()));
});

test('secret: the 7 day drop forgets the secret, even with no listing in between', async () => {
  const { clock, hub } = setup();
  await hub.poll(v2({ secret: SECRET }), AbortSignal.abort());
  clock.advance(6 * 24 * 3600 * 1000);
  // Under a week: still bound.
  assert.throws(() => hub.poll(v2({ secret: OTHER })), refused);
  clock.advance(2 * 24 * 3600 * 1000);
  await hub.poll(v2({ secret: OTHER }), AbortSignal.abort());
  assert.throws(() => hub.poll(v2({ secret: SECRET })), refused);
});

test('secret: a device with pending work keeps its secret past a week', async () => {
  const { clock, hub, runner } = setup();
  const waiting = hub.poll(v2({ secret: SECRET }));
  hub.start(runner, { action: 'exec', id: 'j1', command: 'make', root: runner.root, timeoutMs: 30 * 24 * 3600 * 1000 });
  await waiting;
  for (let i = 0; i < 8 * 24; i++) { clock.advance(3600 * 1000); hub.events('mac-1', [], { secret: SECRET }); }
  assert.throws(() => hub.poll(v2({ secret: OTHER })), refused);
});

/** The real routes of runtime-tools/index.js on a fake connection. */
const mountRoutes = async (hub) => {
  const { apply, STATE_PATH } = await import('./index.js');
  const routes = new Map();
  const ctx = {
    connection: { fetch: { register: (route) => routes.set(route.path, route) } },
    provide: () => {}, effect: () => {}, on: () => {}, tools: { register: () => {} },
    get: (key) => { throw new Error(`no ${key}`); },
    vertexEnvironments: { list: async () => [] },
  };
  await apply(ctx, { hub, jobs: { list: async () => [], dispose: async () => {} }, previews: { list: () => [], dispose: async () => {} } });
  // `now`: the client is already gone, so a poll answers at once instead of waiting on the fake clock.
  const call = async (path, body, method = 'POST', { now = false } = {}) => {
    const request = new Request(`http://dsh.test${path}`, method === 'POST' ? { method, body: typeof body === 'string' ? body : JSON.stringify(body), ...(now ? { signal: AbortSignal.abort() } : {}) } : { method });
    const response = await routes.get(path).fetch(request);
    return { status: response.status, text: await response.text() };
  };
  return { call, STATE_PATH };
};

test('secret over HTTP: the poll and events routes store, check and refuse; listings and errors never show it', async () => {
  const { hub, runner } = setup();
  const logged = [];
  const saved = {};
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) { saved[level] = console[level]; console[level] = (...args) => logged.push(args.map(String).join(' ')); }
  try {
    const { call, STATE_PATH } = await mountRoutes(hub);
    // First poll (secret at the top level, as the Mac sends it) stores it, and is answered.
    const first = call('/api/runtime-tools/device/poll', { device: { id: 'mac-1', name: 'Mac mini' }, protocol: 2, instance: 'run-a', secret: SECRET });
    for (let i = 0; i < 100 && !hub.online('mac-1'); i++) await flush();
    const op = hub.start(runner, { action: 'read', id: 'r1', path: 'x', root: runner.root });
    const answered = await first;
    assert.equal(answered.status, 200);
    const [{ op: opId }] = JSON.parse(answered.text).ops;
    await assertNoSecret(answered.text);
    // Wrong secret on poll: 403 with secretMismatch and the fixed message.
    for (const body of [
      { device: { id: 'mac-1', name: 'Mac mini' }, protocol: 2, instance: 'run-a', secret: OTHER },
      { device: { id: 'mac-1', name: 'Mac mini', secret: OTHER }, protocol: 2, instance: 'run-a' },
      { device: { id: 'mac-1', name: 'Mac mini' }, protocol: 2, instance: 'run-b' },
    ]) {
      const refusedPoll = await call('/api/runtime-tools/device/poll', body, 'POST', { now: true });
      assert.equal(refusedPoll.status, 403);
      assert.deepEqual(JSON.parse(refusedPoll.text), { error: 'This device id belongs to another Vertex app.', secretMismatch: true });
      await assertNoSecret(refusedPoll.text, OTHER);
    }
    // Wrong or missing secret on events: 403, and the operation stays open.
    for (const body of [{ deviceId: 'mac-1', secret: OTHER, events: [{ op: opId, event: { type: 'result', base64: '' } }] }, { deviceId: 'mac-1', events: [{ op: opId, event: { type: 'result', base64: '' } }] }]) {
      const refusedEvents = await call('/api/runtime-tools/device/events', body);
      assert.equal(refusedEvents.status, 403);
      assert.deepEqual(JSON.parse(refusedEvents.text), { error: 'This device id belongs to another Vertex app.', secretMismatch: true });
    }
    assert.equal(await state(op.done), 'pending');
    // The right secret on events is accepted.
    const ok = await call('/api/runtime-tools/device/events', { deviceId: 'mac-1', secret: SECRET, events: [{ op: opId, event: { type: 'result', base64: '' } }] });
    assert.equal(ok.status, 200);
    assert.deepEqual(JSON.parse(ok.text), { accepted: 1, unknown: [] });
    assert.equal((await op.done).base64, '');
    // A body that is not JSON is refused without quoting it back.
    for (const path of ['/api/runtime-tools/device/poll', '/api/runtime-tools/device/events']) {
      const broken = await call(path, `{"device":{"id":"mac-1"},"secret":"${SECRET}"`, 'POST', { now: true });
      assert.equal(broken.status, 400);
      assert.deepEqual(JSON.parse(broken.text), { error: 'The body must be JSON.' });
    }
    // A malformed secret: 400 that does not quote it.
    const malformed = await call('/api/runtime-tools/device/poll', { device: { id: 'mac-1' }, secret: 'bad secret with spaces' }, 'POST', { now: true });
    assert.equal(malformed.status, 400);
    assert.ok(!malformed.text.includes('bad secret'));
    // Listings: /devices and /state.
    const devices = await call('/api/runtime-tools/devices', null, 'GET');
    assert.equal(devices.status, 200);
    assert.deepEqual(JSON.parse(devices.text).devices.map((d) => d.id), ['mac-1']);
    await assertNoSecret(devices.text);
    const fullState = await call(STATE_PATH, null, 'GET');
    assert.equal(fullState.status, 200);
    assert.deepEqual(JSON.parse(fullState.text).devices.map((d) => d.id), ['mac-1']);
    await assertNoSecret(fullState.text);
  } finally {
    for (const level of Object.keys(saved)) console[level] = saved[level];
  }
  for (const line of logged) { await assertNoSecret(line); await assertNoSecret(line, OTHER); }
});

test('secret over HTTP: a legacy app keeps working until a secret is set, then is refused', async () => {
  const { hub } = setup();
  const { call } = await mountRoutes(hub);
  const legacy = { device: { id: 'mac-1', name: 'Mac mini' } };
  const pollNow = (body) => call('/api/runtime-tools/device/poll', body, 'POST', { now: true });
  assert.equal((await pollNow(legacy)).status, 200);
  assert.equal((await call('/api/runtime-tools/device/events', { deviceId: 'mac-1', events: [] })).status, 200);
  // A secret with no instance is not kept; the old app still works.
  assert.equal((await pollNow({ ...legacy, secret: SECRET })).status, 200);
  assert.equal((await pollNow(legacy)).status, 200);
  assert.equal((await pollNow({ ...legacy, protocol: 2, instance: 'run-a', secret: SECRET })).status, 200);
  const refusedLegacy = await pollNow(legacy);
  assert.equal(refusedLegacy.status, 403);
  assert.equal(JSON.parse(refusedLegacy.text).secretMismatch, true);
  assert.equal((await call('/api/runtime-tools/device/events', { id: 'mac-1', events: [] })).status, 403);
});


// Round 3: restarts, start windows, per-kind offline rules, fairness and answer size.

/** A store that keeps the hub's snapshot in memory, as JSON, like devices.json would. */
const memoryStore = () => {
  let text = null;
  return { load: () => (text ? JSON.parse(text) : null), save: (data) => { text = JSON.stringify(data); }, get data() { return text ? JSON.parse(text) : null; } };
};
/** A hub on a store (with its boot grace), on the given clock. */
const hubOn = (clock, store) => createDeviceHub({ now: clock.now, timers: clock.timers, pollMs: 25_000, store });
const mac = { kind: 'device', device: { id: 'mac-1', name: 'Mac mini' }, root: '/Users/me/app' };
/** The device polled (so it is online for ONLINE_MS) but holds no poll open. */
const touch = async (hub, extra) => { const gone = new AbortController(); gone.abort(); await hub.poll(v2(extra), gone.signal); };

test('restart: a background op and the device record survive; the Mac\'s events land on the adopted op', async () => {
  const clock = fakeTime();
  const store = memoryStore();
  const before = hubOn(clock, store);
  const waiting = before.poll(v2({ secret: SECRET }));
  before.start(mac, { action: 'exec', id: 'j1', command: 'make', root: mac.root, timeoutMs: 3_600_000 }, { background: true, session: 's1' });
  before.start(mac, { action: 'exec', id: 't1', command: 'ls', root: mac.root, timeoutMs: 60_000 });
  const { ops: [{ op: bg }] } = await waiting;
  const { ops: [{ op: fg }] } = await before.poll(v2({ secret: SECRET, received: [bg] }));
  before.events('mac-1', [{ op: bg, seq: 1, event: { type: 'started', pid: 7 } }, { op: fg, seq: 1, event: { type: 'started', pid: 8 } }], { secret: SECRET });
  const saved = store.data;
  assert.deepEqual(saved.ops.map((o) => o.opId), [bg], 'only the background op is kept');
  assert.equal(saved.ops[0].lastSeq, 1);
  assert.equal(saved.ops[0].session, 's1');
  assert.equal(saved.devices[0].instance, 'run-a');
  assert.ok(!JSON.stringify(saved).includes(SECRET), 'the digest only, never the secret');
  assert.match(saved.devices[0].secret, /^[0-9a-f]{64}$/);
  // The process restarts: a new hub on the same store.
  clock.advance(3_000);
  const after = hubOn(clock, store);
  assert.throws(() => after.events('mac-1', [], { secret: OTHER }), refused, 'the secret digest survived');
  assert.ok(after.list().some((d) => d.id === 'mac-1' && d.name === 'Mac mini'));
  // Events that come before the jobs store claims the op are kept, then replayed on adopt;
  // the tool call's caller is gone, so its op is unknown.
  assert.deepEqual(after.events('mac-1', [{ op: bg, seq: 2, event: { type: 'output', text: 'half\n' } }, { op: fg, seq: 2, event: { type: 'output', text: 'x' } }], { secret: SECRET }), { accepted: 1, unknown: [fg] });
  const seen = [];
  const adopted = after.adopt(bg, { onEvent: (event) => seen.push(event) });
  assert.ok(adopted);
  assert.deepEqual(seen, [{ type: 'output', text: 'half\n' }]);
  assert.equal(adopted.lastSeq(), 2);
  // The same app keeps polling: nothing is handed out again.
  const next = after.poll(v2({ secret: SECRET }));
  assert.equal(await state(next), 'pending');
  after.events('mac-1', [{ op: bg, seq: 2, event: { type: 'output', text: 'again' } }, { op: bg, seq: 3, event: { type: 'result', status: 'done', exitCode: 0 } }], { secret: SECRET });
  assert.equal((await adopted.done).status, 'done');
  assert.deepEqual(seen.map((e) => e.type), ['output', 'result'], 'the repeated seq is dropped');
  assert.equal(store.data.ops.length, 0);
});

test('restart: a restored op the Mac had not confirmed is settled at its first poll, also one the store saw only queued', async () => {
  const clock = fakeTime();
  const store = memoryStore();
  const before = hubOn(clock, store);
  const waiting = before.poll(v2());
  before.start(mac, { action: 'exec', id: 'j1', command: 'make', root: mac.root, timeoutMs: 600_000 }, { background: true });
  await waiting; // handed out, never confirmed
  const opId = store.data.ops[0].opId;
  const [queued] = store.data.ops;
  const queuedOnly = memoryStore();
  queuedOnly.save({ ...store.data, ops: [{ ...queued, opId: 'other-op', delivered: false }] });
  const after = hubOn(clock, store);
  const restored = after.adopt(opId);
  assert.equal(await state(restored.done), 'pending');
  void after.poll(v2()); // the same app, not naming it
  await assert.rejects(restored.done, (error) => !error.notDelivered && /^The harness restarted right after handing this to Mac mini, which has not confirmed it; it most likely did not start\. Verify before retrying\.$/.test(error.message));
  // Saved as queued: its hand-out may not have reached the store. The Mac names it: it is adopted.
  const again = hubOn(clock, queuedOnly);
  const named = again.adopt('other-op');
  void again.poll(v2({ received: ['other-op'] }));
  assert.equal(await state(named.done), 'pending');
  again.events('mac-1', [{ op: 'other-op', seq: 1, event: { type: 'result', status: 'done', exitCode: 0 } }]);
  assert.equal((await named.done).status, 'done');
  // Not named by the same app's poll: most likely it never got it.
  const copy = memoryStore();
  copy.save({ ...store.data, ops: [{ ...queued, opId: 'other-op', delivered: false }] });
  const third = hubOn(clock, copy);
  const unnamed = third.adopt('other-op');
  void third.poll(v2());
  await assert.rejects(unnamed.done, /most likely did not start/);
});

test('restart: an adopted op that hears nothing settles uncertain after the background window', async () => {
  const clock = fakeTime();
  const store = memoryStore();
  const before = hubOn(clock, store);
  const waiting = before.poll(v2());
  before.start(mac, { action: 'exec', id: 'j1', command: 'make', root: mac.root, timeoutMs: 3_600_000 }, { background: true });
  const { ops: [{ op }] } = await waiting;
  before.events('mac-1', [{ op, seq: 1, event: { type: 'started' } }]);
  const after = hubOn(clock, store);
  const adopted = after.adopt(op);
  clock.advance(29 * 60_000);
  assert.equal(await state(adopted.done), 'pending');
  clock.advance(2 * 60_000);
  await assert.rejects(adopted.done, (error) => !error.notDelivered && /^Mac mini has not been heard from for 30 min \(asleep, offline or Vertex closed\); wake it or open Vertex\. The command may still have run; verify its effects\.$/.test(error.message));
});

test('restart: for 45 s an op for a device that has not polled since waits for it, then fails saying so', async () => {
  const clock = fakeTime();
  const store = memoryStore();
  const before = hubOn(clock, store);
  void before.poll(v2());
  clock.advance(25_000);
  clock.advance(5 * 60_000); // the old process was gone a while; the device's last poll is minutes old
  const after = hubOn(clock, store);
  clock.advance(2_000);
  const comes = after.start(mac, { action: 'list', id: 'l1', path: '.', root: mac.root });
  const studio = { kind: 'device', device: { id: 'mac-new', name: 'Studio' }, root: '/x' };
  const unseen = after.start(studio, { action: 'list', id: 'l2', path: '.', root: '/x' });
  clock.advance(8_000);
  const { ops } = await after.poll(v2());
  assert.deepEqual(ops.map((o) => o.request.id), ['l1'], 'the Mac reconnects and gets it');
  after.events('mac-1', [{ op: ops[0].op, event: { type: 'result', entries: [] } }]);
  await comes.done;
  clock.advance(40_000);
  await assert.rejects(unseen.done, (error) => error.notDelivered === true && /^The harness restarted \d+ s ago; Studio has not reconnected yet\. Retry in a few seconds\.$/.test(error.message));
  assert.ok(!after.list().some((d) => d.id === 'mac-new'), 'a device only asked for is not listed');
  // Once the grace is over, a device that is still away fails at once.
  await assert.rejects(after.start(studio, { action: 'list', id: 'l3', path: '.', root: '/x' }).done, /^Error: Studio is offline/);
});

test('without a store there is no boot grace: an unknown device is offline at once', async () => {
  const { hub } = setup();
  await assert.rejects(hub.start({ kind: 'device', device: { id: 'mac-x', name: 'Other Mac' }, root: '/x' }, { action: 'list', id: 'l', path: '.', root: '/x' }).done, /Other Mac is offline/);
});

test('deadline: an exec has the Mac\'s start window to start, then its own timeout from `started`; `queued` is exposed', async () => {
  const { clock, hub, runner } = setup();
  const keepAlive = () => { hub.events('mac-1', []); };
  const waiting = hub.poll(v2());
  const exec = hub.start(runner, { action: 'exec', id: 'j1', command: 'make', root: runner.root, timeoutMs: 10_000 });
  const late = hub.start(runner, { action: 'exec', id: 'j2', command: 'make', root: runner.root, timeoutMs: 10_000 });
  const { ops: [{ op: a }] } = await waiting;
  const { ops: [{ op: b }] } = await hub.poll(v2({ received: [a] }));
  hub.events('mac-1', [{ op: a, seq: 1, event: { type: 'queued', running: 16, position: 1 } }, { op: b, seq: 1, event: { type: 'queued', running: 16, position: 2 } }]);
  assert.deepEqual({ ...exec.queued(), at: 0 }, { running: 16, position: 1, at: 0 });
  // Waiting on the Mac for 50 s, longer than its timeout + 20 s: not failed.
  for (let i = 0; i < 10; i++) { clock.advance(5_000); keepAlive(); }
  assert.equal(await state(exec.done), 'pending');
  hub.events('mac-1', [{ op: a, seq: 2, event: { type: 'started', pid: 1 } }]);
  assert.equal(exec.queued(), null);
  // The other one never starts: the Mac's start window (10 s + 20 s) plus the margin ends it.
  clock.advance(10_000); keepAlive();
  await assert.rejects(late.done, (error) => !error.notDelivered && /did not confirm a result in time/.test(error.message));
  // From `started` the exec has 10 s + 20 s.
  clock.advance(15_000); keepAlive();
  assert.equal(await state(exec.done), 'pending');
  clock.advance(6_000);
  await assert.rejects(exec.done, /did not confirm a result in time/);
});

test('offline: a tool call fails 30 s after the Mac closed its poll without polling again; a background job does not', async () => {
  const { clock, hub, runner } = setup();
  const waiting = hub.poll(v2());
  const tool = hub.start(runner, { action: 'exec', id: 't1', command: 'make', root: runner.root, timeoutMs: 600_000 });
  const job = hub.start(runner, { action: 'exec', id: 'j1', command: 'make', root: runner.root, timeoutMs: 600_000 }, { background: true });
  const { ops: [first] } = await waiting;
  const { ops: [second] } = await hub.poll(v2({ received: [first.op] }));
  const controller = new AbortController();
  const held = hub.poll(v2({ received: [second.op] }), controller.signal);
  clock.advance(5_000);
  controller.abort(); // the app quit, or the Mac went to sleep
  await held;
  clock.advance(25_000);
  assert.equal(await state(tool.done), 'pending');
  clock.advance(6_000);
  await assert.rejects(tool.done, (error) => !error.notDelivered && /^Mac mini has not been heard from for 35 s \(asleep, offline or Vertex closed\); wake it or open Vertex\. The command may still have run; verify its effects\.$/.test(error.message));
  assert.equal(await state(job.done), 'pending');
  void hub.poll(v2());
  hub.events('mac-1', [{ op: second.op, event: { type: 'result', status: 'done', exitCode: 0 } }]);
  assert.equal((await job.done).status, 'done');
});

test('offline: a poll that came back from the Mac clears the dropped mark', async () => {
  const { clock, hub, runner } = setup();
  const waiting = hub.poll(v2());
  const tool = hub.start(runner, { action: 'exec', id: 't1', command: 'make', root: runner.root, timeoutMs: 600_000 });
  const { ops: [first] } = await waiting;
  const controller = new AbortController();
  void hub.poll(v2({ received: [first.op] }), controller.signal);
  controller.abort();
  clock.advance(20_000);
  void hub.poll(v2()); // a network change: the app polls again on a new connection
  clock.advance(20_000);
  assert.equal(await state(tool.done), 'pending');
  hub.events('mac-1', [{ op: first.op, event: { type: 'result', status: 'done', exitCode: 0 } }]);
  assert.equal((await tool.done).status, 'done');
});

test('offline: a terminal waits hours, saying once that the Mac is unreachable', async () => {
  const { clock, hub, runner } = setup();
  const waiting = hub.poll(v2());
  const output = [];
  const pty = hub.start(runner, { action: 'pty', id: 'p1', root: runner.root, timeoutMs: 7 * 86_400_000 }, { onEvent: (event) => output.push(event) });
  const { ops: [{ op }] } = await waiting;
  hub.events('mac-1', [{ op, seq: 1, event: { type: 'started' } }]);
  clock.advance(55_000);
  assert.equal(output.length, 1);
  clock.advance(10_000);
  assert.deepEqual(output.slice(1).map((e) => [e.type, Buffer.from(e.base64, 'base64').toString()]), [['output', '\r\n[Vertex: Mac mini is unreachable; waiting]\r\n']]);
  clock.advance(5 * 3600_000);
  assert.equal(await state(pty.done), 'pending');
  assert.equal(output.length, 2, 'said once');
  clock.advance(3600_000);
  await assert.rejects(pty.done, /has not been heard from for 6 h/);
});

test('fairness: at most 14 execs are out on a device; the rest go round-robin by session', async () => {
  const { hub, runner } = setup();
  await touch(hub);
  const exec = (id, session) => hub.start(runner, { action: 'exec', id, command: 'make', root: runner.root, timeoutMs: 600_000 }, { session });
  for (let i = 0; i < 20; i++) exec(`a${i}`, 'A');
  for (let i = 0; i < 3; i++) exec(`b${i}`, 'B');
  hub.start(runner, { action: 'read', id: 'r1', path: 'x', root: runner.root });
  const first = await hub.poll(v2());
  const ids = first.ops.map((o) => o.request.id);
  assert.equal(ids.filter((id) => /^[ab]\d/.test(id)).length, 14);
  assert.ok(ids.includes('r1'), 'a file operation is not held back by the cap');
  assert.deepEqual(ids.filter((id) => id.startsWith('b')), ['b0', 'b1', 'b2'], 'session B is not starved by A');
  const idle = hub.poll(v2({ received: first.ops.map((o) => o.op) }));
  assert.equal(await state(idle), 'pending', 'the cap holds the rest');
  // One exec ends: one more goes out to the waiting poll.
  hub.events('mac-1', [{ op: first.ops[0].op, event: { type: 'result', status: 'done', exitCode: 0 } }]);
  const more = await idle;
  assert.deepEqual(more.ops.map((o) => o.request.id), ['a11']);
});

test('fairness: one slot at a time alternates between sessions', async () => {
  const { hub, runner } = setup();
  await touch(hub);
  const exec = (id, session) => hub.start(runner, { action: 'exec', id, command: 'make', root: runner.root, timeoutMs: 600_000 }, { session });
  for (let i = 0; i < 14; i++) exec(`x${i}`, 'X');
  let answer = await hub.poll(v2());
  assert.equal(answer.ops.length, 14);
  for (let i = 0; i < 4; i++) { exec(`a${i}`, 'A'); exec(`b${i}`, 'B'); }
  const order = [];
  let out = answer.ops.map((o) => o.op);
  for (let i = 0; i < 6; i++) {
    const next = hub.poll(v2({ received: out }));
    hub.events('mac-1', [{ op: out.shift(), event: { type: 'result', status: 'done', exitCode: 0 } }]);
    answer = await next;
    order.push(...answer.ops.map((o) => o.request.id));
    out.push(...answer.ops.map((o) => o.op));
  }
  assert.deepEqual(order.map((id) => id[0]).join(''), 'ababab');
});

test('answer size: one answer carries about 8 MiB of requests at most, and at least one op', async () => {
  const { hub, runner } = setup();
  await touch(hub);
  const big = 'A'.repeat(5 * 1024 * 1024);
  for (const i of [1, 2, 3]) hub.start(runner, { action: 'write', id: `w${i}`, path: `f${i}`, base64: big, root: runner.root });
  hub.start(runner, { action: 'read', id: 'r1', path: 'x', root: runner.root });
  const seen = [];
  let received = [];
  for (let i = 0; i < 3; i++) {
    const { ops } = await hub.poll(v2({ received }));
    assert.ok(JSON.stringify(ops).length < 9 * 1024 * 1024);
    seen.push(ops.map((o) => o.request.id));
    received = ops.map((o) => o.op);
  }
  assert.deepEqual(seen, [['w1'], ['w2'], ['w3', 'r1']]);
  // One request bigger than the cap still goes, alone.
  hub.start(runner, { action: 'write', id: 'huge', path: 'h', base64: 'A'.repeat(9 * 1024 * 1024), root: runner.root });
  assert.deepEqual((await hub.poll(v2({ received }))).ops.map((o) => o.request.id), ['huge']);
});

test('the queue limit says how many wait and what to do', async () => {
  const { hub, runner } = setup();
  await touch(hub);
  for (let i = 0; i < 50; i++) hub.start(runner, { action: 'read', id: `r${i}`, path: 'x', root: runner.root });
  await assert.rejects(hub.start(runner, { action: 'read', id: 'r-last', path: 'x', root: runner.root }).done, (error) => error.notDelivered === true && error.message === 'Mac mini already has 50 operations waiting to be handed out (at most 50); wait for some to finish, or stop a job with remote_job (action cancel). Nothing ran.');
});

test('jobs: dispose stops only jobs this process runs; a device job keeps running and is adopted after a restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-jobs-'));
  try {
    const clock = fakeTime();
    const store = memoryStore();
    const before = hubOn(clock, store);
    const cancelled = [];
    const local = (r, request) => { let end; const done = new Promise((resolve) => { end = resolve; }); return { id: request.id, done, cancel: async () => { cancelled.push(request.id); end({ status: 'cancelled', exitCode: null }); return true; } }; };
    const via = (hub) => (r, request, options) => (r.kind === 'device' ? hub.start(r, { ...request, root: r.root }, options) : local(r, request, options));
    const jobs = createJobs({ root, operation: via(before), hub: before });
    const waiting = before.poll(v2());
    const remote = await jobs.start({ runner: mac, sessionId: 's1', command: 'make', timeoutMs: 3_600_000 });
    const server = await jobs.start({ runner: { kind: 'server', root: '/srv/app' }, sessionId: 's1', command: 'sleep 1' });
    const { ops: [{ op }] } = await waiting;
    before.events('mac-1', [{ op, seq: 1, event: { type: 'queued', running: 16, position: 1 } }]);
    assert.equal(remote.job.waiting, 'waiting for a free command slot on Mac mini (16 running)');
    before.events('mac-1', [{ op, seq: 2, event: { type: 'started', pid: 3 } }, { op, seq: 3, event: { type: 'output', text: 'one\n' } }]);
    assert.equal(remote.job.status, 'running');
    assert.equal(remote.job.waiting, undefined);
    assert.deepEqual(remote.job.device, { opId: op, deviceId: 'mac-1', name: 'Mac mini', root: mac.root, lastSeq: 0, kind: 'background' });
    await jobs.dispose();
    assert.deepEqual(cancelled, [server.job.id], 'only the server job was stopped');
    assert.equal((await server.done).status, 'cancelled');
    const idle = before.poll(v2({ received: [op] }));
    assert.equal(await state(idle), 'pending', 'no cancel op went to the Mac');
    // Restart: a new hub and a new jobs store on the same files.
    const after = hubOn(clock, store);
    const again = createJobs({ root, operation: via(after), hub: after });
    await again.ready;
    const job = await again.get(remote.job.id);
    assert.equal(job.status, 'running');
    assert.equal(job.device.lastSeq, 3);
    void after.poll(v2());
    after.events('mac-1', [{ op, seq: 4, event: { type: 'output', text: 'two\n' } }, { op, seq: 5, event: { type: 'result', status: 'done', exitCode: 0 } }]);
    await flush(); await flush();
    const ended = await again.get(remote.job.id);
    assert.equal(ended.status, 'done');
    assert.equal(ended.output, 'one\ntwo\n');
    // The jobs store can stop the adopted job again.
    await again.dispose();
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); }
});

test('jobs: an adopted device job can be cancelled through the jobs store', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-jobs-'));
  try {
    const clock = fakeTime();
    const store = memoryStore();
    const before = hubOn(clock, store);
    const via = (hub) => (r, request, options) => hub.start(r, { ...request, root: r.root }, options);
    const jobs = createJobs({ root, operation: via(before), hub: before });
    const waiting = before.poll(v2());
    const remote = await jobs.start({ runner: mac, sessionId: 's1', command: 'make', timeoutMs: 3_600_000 });
    const { ops: [{ op }] } = await waiting;
    before.events('mac-1', [{ op, seq: 1, event: { type: 'started', pid: 3 } }]);
    await jobs.dispose();
    const after = hubOn(clock, store);
    const again = createJobs({ root, operation: via(after), hub: after });
    await again.ready;
    void after.poll(v2());
    const cancelling = again.cancel(remote.job.id);
    const { ops: [stop] } = await after.poll(v2());
    assert.equal(stop.request.action, 'cancel');
    assert.equal(stop.request.id, remote.job.id);
    after.events('mac-1', [{ op: stop.op, event: { type: 'result', stopped: true } }, { op, seq: 2, event: { type: 'result', status: 'cancelled', exitCode: null } }]);
    assert.deepEqual(await cancelling, { requested: true });
    await flush(); await flush();
    assert.equal((await again.get(remote.job.id)).status, 'cancelled');
    await again.dispose();
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); }
});

test('jobs: a device job with no hub record after a restart is uncertain, as before', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-jobs-'));
  try {
    const { writeFile: write, mkdir: mk } = await import('node:fs/promises');
    await mk(root, { recursive: true });
    await write(join(root, 'jobs.json'), JSON.stringify([{ id: 'j1', sessionId: 's', command: 'make', status: 'running', output: '', startedAt: new Date().toISOString(), timeoutMs: 60_000, device: { opId: 'gone', deviceId: 'mac-1', name: 'Mac mini', root: '/x', lastSeq: 2, kind: 'background' } }]));
    const jobs = createJobs({ root, operation: () => { throw new Error('unused'); }, hub: hubOn(fakeTime(), memoryStore()) });
    assert.equal((await jobs.get('j1')).status, 'uncertain');
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); }
});

test('jobs: at most 6 active jobs per session; the refusal lists them and says how to stop one', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-jobs-'));
  try {
    const jobs = createJobs({ root, operation: (r, request) => ({ id: request.id, done: new Promise(() => {}), cancel: async () => true }) });
    const runner = { kind: 'ssh', ssh: { host: 'h' } };
    for (let i = 0; i < 6; i++) await jobs.start({ runner, sessionId: 'a', command: `make ${i}` });
    await assert.rejects(jobs.start({ runner, sessionId: 'a', command: 'make 6' }), (error) => /^This session already has 6 active runtime jobs \(at most 6\): \S+ \(starting\): make 0; .*: make 5\. Wait for one to finish, or stop one with remote_job \(action cancel\)\.$/.test(error.message));
    for (let i = 0; i < 6; i++) await jobs.start({ runner, sessionId: 'b', command: 'make' });
    await assert.rejects(jobs.start({ runner, sessionId: 'c', command: 'make' }), /Twelve runtime jobs are already active/);
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); }
});

test('fileStore: atomic, 0600, and read back by a new hub', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-store-'));
  try {
    const { fileStore } = await import('./devices.js');
    const { stat, readdir } = await import('node:fs/promises');
    const file = join(root, 'deep', 'devices.json');
    const clock = fakeTime();
    const store = fileStore(file);
    const hub = hubOn(clock, store);
    void hub.poll(v2({ secret: SECRET }));
    await hub.flush();
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.deepEqual(await readdir(join(root, 'deep')), ['devices.json'], 'no temp file left');
    const again = hubOn(clock, fileStore(file));
    assert.throws(() => again.events('mac-1', [], { secret: OTHER }), refused);
    assert.deepEqual(again.events('mac-1', [], { secret: SECRET }), { accepted: 0, unknown: [] });
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); }
});

test('jobs: cancelSession cancels every active job of that session, whatever its runner', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-jobs-'));
  try {
    const cancelled = [];
    const operation = (r, request) => { let end; const done = new Promise((resolve) => { end = resolve; }); return { id: request.id, done, cancel: async () => { cancelled.push(request.id); end({ status: 'done', exitCode: 0 }); return true; } }; };
    const jobs = createJobs({ root, operation });
    const ssh = await jobs.start({ runner: { kind: 'ssh', ssh: { host: 'h' } }, sessionId: 'a', command: 'make' });
    const local = await jobs.start({ runner: { kind: 'server', root: '/srv' }, sessionId: 'a', command: 'make' });
    const device = await jobs.start({ runner: { kind: 'device', device: { id: 'mac-1', name: 'Mac mini' }, root: '/x' }, sessionId: 'a', command: 'make' });
    const other = await jobs.start({ runner: { kind: 'server', root: '/srv' }, sessionId: 'b', command: 'make' });
    assert.equal(await jobs.cancelSession('a'), 3);
    assert.deepEqual(cancelled.sort(), [ssh.job.id, local.job.id, device.job.id].sort());
    for (const started of [ssh, local, device]) assert.equal((await started.done).status, 'cancelled', 'ends cancelled even if the runner answered otherwise');
    assert.equal(other.job.status, 'starting');
    assert.equal(await jobs.cancelSession('a'), 0);
    assert.equal(await jobs.cancelSession('nobody'), 0);
    // The session's slots are free again.
    for (let i = 0; i < 6; i++) await jobs.start({ runner: { kind: 'server', root: '/srv' }, sessionId: 'a', command: 'make' });
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); }
});

test('a takeover hands the work queued behind the settled ops to the new loop, not the replaced one', async () => {
  const clock = fakeTime();
  const hub = createDeviceHub({ now: clock.now, timers: clock.timers });
  const flushed = () => new Promise((r) => setImmediate(r));
  const runner = { kind: 'device', device: { id: 'mac-1', name: 'Mac' }, root: '/Users/me/app' };
  const v2 = (x = {}) => ({ id: 'mac-1', name: 'Mac', protocol: 2, instance: 'run-a', ...x });
  await Promise.race([hub.poll(v2()), flushed()]);
  clock.advance(25_000);
  for (let i = 0; i < 15; i++) hub.start(runner, { action: 'exec', id: `e${i}`, command: 'sleep 100', root: runner.root, timeoutMs: 600_000 }, { session: 's1' }).done.catch(() => {});
  const got = await hub.poll(v2());
  assert.equal(got.ops.length, 14, 'one exec waits for a slot');
  const oldHeld = hub.poll(v2({ received: got.ops.map((o) => o.op) }));
  const fresh = hub.poll(v2({ instance: 'run-b', replaces: 'run-a' }));
  assert.deepEqual((await oldHeld).ops, [], 'the replaced loop gets nothing');
  assert.deepEqual((await fresh).ops.map((o) => o.request.id), ['e14']);
});

test('archiving a session does not wait for the Mac to confirm the stop, and an unconfirmed stop stays uncertain', async () => {
  const clock = fakeTime();
  const hub = createDeviceHub({ now: clock.now, timers: clock.timers });
  const flushed = () => new Promise((r) => setImmediate(r));
  const { startOperation } = await import('./runner.js');
  const root = await mkdtemp(join(tmpdir(), 'jobs-archive-'));
  try {
    const runner = { kind: 'device', device: { id: 'mac-1', name: 'Mac' }, root: '/Users/me/app' };
    const v2 = (x = {}) => ({ id: 'mac-1', name: 'Mac', protocol: 2, instance: 'run-a', ...x });
    const jobs = createJobs({ root, hub, operation: (r, req, o) => startOperation(r, req, { ...o, hub }) });
    await Promise.race([hub.poll(v2()), flushed()]); clock.advance(25_000);
    const { job, done } = await jobs.start({ runner, sessionId: 's1', command: 'sleep 999', timeoutMs: 3_600_000 });
    const got = await hub.poll(v2());
    hub.events('mac-1', [{ op: got.ops[0].op, seq: 1, event: { type: 'started' } }]);
    const held = hub.poll(v2({ received: got.ops.map((o) => o.op) }));
    // The fake clock does not move here: a stop that waited for the Mac would never resolve.
    const stopped = await Promise.race([jobs.cancelSession('s1').then(() => true), new Promise((r) => setTimeout(() => r(false), 2_000))]);
    assert.ok(stopped, 'session-stop resolves without the Mac');
    assert.equal((await jobs.get(job.id)).status, 'cancelled');
    await held;
    // A late `started` does not bring the archived job back to life.
    hub.events('mac-1', [{ op: got.ops[0].op, seq: 2, event: { type: 'started' } }]);
    assert.equal((await jobs.get(job.id)).status, 'cancelled');
    clock.advance(40_000);
    await done;
    assert.equal((await jobs.get(job.id)).status, 'uncertain', 'the Mac never confirmed the stop');
  } finally { await new Promise((r) => setTimeout(r, 50)); await rm(root, { recursive: true, force: true, maxRetries: 5 }); }
});

// ----- one row per Mac (several copies of Vertex on one Mac, each under its own id)

const M1 = 'a'.repeat(64), M2 = 'b'.repeat(64);
const copy = (id, extra = {}) => ({ id, name: 'Mac mini', protocol: 2, instance: `run-${id}`, ...extra });
const hold = (hub, input) => { const ac = new AbortController(); hub.poll(input, ac.signal); return ac; };

test('macs(): the copies of Vertex on one Mac are one row, the online one first', async () => {
  const { clock, hub } = setup();
  hold(hub, copy('ci', { machine: M1, app: 'dev.vertex.mac.cihost' })).abort();
  clock.advance(60_000);
  hold(hub, copy('look', { machine: M1, app: 'dev.vertex.mac.lookhost' })).abort();
  clock.advance(60_000);
  hold(hub, copy('app', { machine: M1, app: 'dev.vertex.mac', primary: true }));
  assert.equal(hub.list().length, 3, 'every id is still registered');
  assert.deepEqual(hub.macs().map((d) => [d.id, d.online]), [['app', true]]);
  assert.equal('machine' in hub.macs()[0], false, 'the hardware hash is never listed');
  // The release app gone quiet: still its row while nothing else on that Mac is online.
  clock.advance(120_000);
  assert.deepEqual(hub.macs().map((d) => [d.id, d.online]), [['app', false]], 'the release app before a copy seen as late');
  // A CI host online while the app is closed: the Mac's row is the online one.
  hold(hub, copy('ci', { machine: M1, app: 'dev.vertex.mac.cihost' }));
  assert.deepEqual(hub.macs().map((d) => [d.id, d.online]), [['ci', true]]);
});

test('macs(): two Macs with one name stay two rows when their hardware differs', async () => {
  const { hub } = setup();
  hold(hub, copy('a', { machine: M1, primary: true }));
  hold(hub, copy('b', { machine: M2, primary: true }));
  assert.deepEqual(hub.macs().map((d) => d.id).sort(), ['a', 'b']);
});

test('macs(): a record from an older app (no machine) goes behind an online Mac of the same name', async () => {
  const { clock, hub } = setup();
  hold(hub, copy('old1')).abort();
  hold(hub, copy('old2')).abort();
  clock.advance(60_000);
  hold(hub, copy('new', { machine: M1, primary: true }));
  assert.deepEqual(hub.macs().map((d) => d.id), ['new']);
  // Two online Macs, one name, one of them an older app: both stay.
  hold(hub, copy('old1'));
  assert.deepEqual(hub.macs().map((d) => d.id).sort(), ['new', 'old1']);
});

test('a poll with a machine hash drops earlier ids of that Mac: the same app under another id, older records of its name', async () => {
  const { clock, hub } = setup();
  hold(hub, copy('legacy')).abort();                                                     // an app from before the hash
  hold(hub, copy('fresh-legacy', { name: 'Mac mini' })).abort();
  hold(hub, copy('reset-before', { machine: M1, app: 'dev.vertex.mac', primary: true })).abort();
  hold(hub, copy('ci', { machine: M1, app: 'dev.vertex.mac.cihost' })).abort();   // another copy: kept
  hold(hub, copy('other', { name: 'MacBook Air', machine: M2 })).abort();                // another Mac: kept
  clock.advance(2 * 3600_000);
  hold(hub, copy('fresh-legacy')).abort();                                               // seen just now: kept for now
  clock.advance(60_000);
  hold(hub, copy('reset-after', { machine: M1, app: 'dev.vertex.mac', primary: true }));
  assert.deepEqual(hub.list().map((d) => d.id).sort(), ['ci', 'fresh-legacy', 'other', 'reset-after']);
});

test('an earlier id with work in flight, or online, is not dropped', async () => {
  const { clock, hub } = setup();
  const runner = { kind: 'device', device: { id: 'busy', name: 'Mac mini' }, root: '/Users/me/app' };
  const held = hold(hub, copy('busy', { machine: M1, app: 'x' }));
  const op = hub.start(runner, { action: 'list', id: 'j1', path: '.', root: runner.root });
  op.done.catch(() => {});
  held.abort();
  hold(hub, copy('live', { machine: M1, app: 'x' }));
  assert.deepEqual(hub.list().map((d) => d.id).sort(), ['busy', 'live']);
  clock.advance(1);
});

test('machine, app and primary survive a restart of the host', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'devices-'));
  try {
    let saved = null;
    const store = { load: () => saved, save: (data) => { saved = JSON.parse(JSON.stringify(data)); } };
    const clock = fakeTime();
    const one = createDeviceHub({ now: clock.now, timers: clock.timers, store, bootGraceMs: 0 });
    hold(one, copy('ci', { machine: M1, app: 'dev.vertex.mac.cihost' })).abort();
    hold(one, copy('app', { machine: M1, app: 'dev.vertex.mac', primary: true })).abort();
    clock.advance(120_000);
    const two = createDeviceHub({ now: clock.now, timers: clock.timers, store, bootGraceMs: 0 });
    assert.equal(saved.devices.find((d) => d.id === 'app').machine, M1);
    assert.deepEqual(two.macs().map((d) => d.id), ['app']);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('a malformed machine hash or app id is ignored, not refused', async () => {
  const { hub } = setup();
  hold(hub, copy('x', { machine: 'not-a-hash', app: 'bad app id' }));
  hold(hub, copy('y', { machine: 'A'.repeat(64) }));
  assert.equal(hub.macs().length, 2, 'both fall back to the name rule, and both are online');
});

test('a retired id keeps its secret: another client cannot claim it, its own app gets it back', async () => {
  let saved = null;
  const store = { load: () => saved, save: (data) => { saved = JSON.parse(JSON.stringify(data)); } };
  const clock = fakeTime();
  const hub = createDeviceHub({ now: clock.now, timers: clock.timers, store, bootGraceMs: 0 });
  const SECRET = 'victim-secret-0123456789';
  hold(hub, copy('victim', { secret: SECRET })).abort();                        // an older app, with a secret
  clock.advance(2 * 3600_000);
  hold(hub, copy('intruder', { machine: M1, secret: 'intruder-secret-0123456789' }));   // same name, any hash: retires it
  assert.equal(hub.list().some((d) => d.id === 'victim'), false, 'the stale row is gone');
  assert.throws(() => hub.poll(copy('victim', { secret: 'intruder-secret-0123456789' })), (error) => error.status === 403 && error.secretMismatch === true);
  assert.throws(() => hub.poll(copy('victim', { instance: 'x' })), (error) => error.status === 403, 'nor without a secret');
  // It survives a restart of the host.
  const again = createDeviceHub({ now: clock.now, timers: clock.timers, store, bootGraceMs: 0 });
  assert.throws(() => again.poll(copy('victim', { secret: 'intruder-secret-0123456789' })), (error) => error.status === 403);
  hold(again, copy('victim', { secret: SECRET }));
  assert.equal(again.list().some((d) => d.id === 'victim'), true, 'its own app comes back');
  assert.throws(() => again.poll(copy('victim', { secret: 'intruder-secret-0123456789', instance: 'run-victim' })), (error) => error.status === 403, 'and keeps its secret');
});
