// Chaos test of the device hub (devices.js): the REAL createDeviceHub, driven on
// one fake clock by simulated Macs through thousands of seeded random schedules.
//
// The protocol 2 Mac (MacV2) mirrors MacRunner.swift (vertex-mac ios/Mac): one
// `instance` per app launch (sent as `replaces` too), `received` acks dropped
// only after a poll answer, dedupe of op ids (RecentIds, 600 s / 5000), the
// OpScheduler (serial per request id, at most 16 exec at once, cancelWaiting,
// abandon, stop), the start window (startBy), EventSink with per-op `seq`,
// batched posts retried with the same seq, `unknown` -> stop the op's work,
// "Unknown device" -> wait for the next poll then repost, give-up past the
// deadline, checkLive once a minute, 409 backoff (10 s, 10 s, then 30 s),
// kicks on network changes, cancel answers with `stopped`, stop() (final error for every running op, acks
// cleared) and the worker's cancel tombstones. The legacy Mac (LegacyMac)
// mirrors the client before protocol 2: no protocol fields, no seq, no
// dedupe, three tries per post.
//
// The network loses requests and answers, duplicates and delays requests,
// resets connections, and goes down for a while; Macs crash, quit, restart
// their loop or relaunch (new instance, memory lost); the server restarts
// (new hub, every connection reset; tool calls of the old process die with
// it). The hub keeps devices and background jobs in a store whose writes land
// a little later: a deploy flushes it, a hard crash loses the last writes. On
// boot the jobs store adopts every background job again. Agents start many
// ops at once, in several sessions (round-robin, 14 exec slots), some as
// background jobs, and cancel them at random points. The Mac reports `queued`
// while an exec waits for one of its 16 slots.
//
// Invariants, checked for every schedule:
//  1. every op started on the live hub settles (and exactly once);
//  2. no op body runs twice on the Macs for the same op id;
//  3. an op settled with notDelivered never runs on (nor reaches) a Mac;
//  4. events reach the hub at most once each and in order per op;
//  5. a Mac's final event that got through is what the op settled with,
//     unless the op had already settled as uncertain;
//  6. no hub timer is left once everything settled;
//  7. a legacy Mac never gets a 409;
//  8. once the agent cancels an op, no poll answer hands it out (so an op cancelled before the
//     Mac confirmed it never starts there);
//  9. a background job adopted after a restart and not yet settled is never answered `unknown`
//     (the Mac would stop it); its events reach the job at most once each, unless a hard crash
//     lost the store's last writes (then counted, as repeats).
//
// CHAOS_RUNS=n runs n schedules (default 400, about 10 s), CHAOS_SEED=s starts
// at seed s, CHAOS_TRACE=1 prints the trace of each run (use with CHAOS_RUNS=1),
// CHAOS_STATS=1 prints totals, CHAOS_REPORT=1 prints every violation,
// CHAOS_STRICT=1 fails on the known bugs too, CHAOS_HUB=<path> tests another
// copy of devices.js. A failure names its seeds: replay one with
// CHAOS_SEED=<seed> CHAOS_RUNS=1 CHAOS_TRACE=1.
import assert from 'node:assert/strict';
import test from 'node:test';
// CHAOS_HUB=<path> runs the same schedules against another copy of devices.js (a fix, or a mutant).
const { createDeviceHub } = await import(process.env.CHAOS_HUB ? new URL(process.env.CHAOS_HUB, `file://${process.cwd()}/`).href : './devices.js');

const RUNS = Number(process.env.CHAOS_RUNS ?? 400);
const SEED0 = Number(process.env.CHAOS_SEED ?? 1);
const TRACE = process.env.CHAOS_TRACE === '1';

const SEC = 1000, MIN = 60 * SEC;
const STOPPED = 'Vertex stopped serving on this Mac.';
const isFinal = (event) => event?.type === 'result' || event?.type === 'error';
const copy = (value) => (value === undefined ? value : JSON.parse(JSON.stringify(value)));

/** mulberry32: small, fast, seeded. */
const makeRandom = (seed) => {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    chance: (p) => next() < p,
    range: (lo, hi) => lo + next() * (hi - lo),
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: (list) => list[Math.floor(next() * list.length)],
  };
};

/** One clock and one ordered queue of callbacks for everything: hub timers, network, Macs. */
class World {
  constructor() { this.t = 1_000_000; this.heap = []; this.seq = 0; this.step = 0; }
  at(when, fn) {
    const entry = { at: Math.max(when, this.t), seq: ++this.seq, fn, cancelled: false };
    const h = this.heap; h.push(entry);
    let i = h.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (less(h[p], h[i])) break; [h[p], h[i]] = [h[i], h[p]]; i = p; }
    return entry;
  }
  after(ms, fn) { return this.at(this.t + Math.max(0, ms), fn); }
  pop() {
    const h = this.heap, top = h[0], last = h.pop();
    if (h.length) {
      h[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < h.length && less(h[l], h[m])) m = l;
        if (r < h.length && less(h[r], h[m])) m = r;
        if (m === i) break;
        [h[m], h[i]] = [h[i], h[m]]; i = m;
      }
    }
    return top;
  }
  /** Runs every callback due up to `until`; promise reactions run between callbacks. */
  async run(until) {
    while (this.heap.length && this.heap[0].at <= until) {
      const entry = this.pop();
      if (entry.cancelled) continue;
      this.t = entry.at;
      this.step += 1;
      entry.fn();
      // The hub settles promises and its async cancel() awaits a few times: let all of that run now.
      for (let i = 0; i < 8; i++) await null;
    }
    this.t = Math.max(this.t, until);
  }
}
const less = (a, b) => a.at < b.at || (a.at === b.at && a.seq < b.seq);

/** The harness process: one hub on fake timers; a restart kills its timers and connections. */
/** devices.json: a write lands a little after save(); a hard crash loses what had not landed. */
class Store {
  constructor(sim) { this.sim = sim; this.text = null; this.pending = null; this.timer = null; }
  hub() {
    return {
      load: () => (this.text ? JSON.parse(this.text) : null),
      save: (data) => {
        this.pending = JSON.stringify(data);
        if (!this.timer) this.timer = this.sim.world.after(this.sim.rnd.range(1, 200), () => this.commit());
      },
    };
  }
  commit() { if (this.timer) this.timer.cancelled = true; this.timer = null; if (this.pending !== null) this.text = this.pending; this.pending = null; }
  lose() { if (this.timer) this.timer.cancelled = true; this.timer = null; this.pending = null; }
}

class Server {
  constructor(sim) { this.sim = sim; this.gen = 0; this.down = false; this.boot(); }
  boot() {
    const world = this.sim.world, live = new Map();
    let ids = 0;
    this.gen += 1;
    this.live = live;
    this.conns = new Set();
    const timers = {
      setTimeout: (fn, ms) => {
        const id = ++ids, entry = world.after(ms, () => { live.delete(id); fn(); });
        if (TRACE) entry.stack = new Error(`timer ${ms} ms set at t=${world.t - 1_000_000}`).stack;
        live.set(id, entry);
        return id;
      },
      clearTimeout: (id) => { const entry = live.get(id); if (entry) { entry.cancelled = true; live.delete(id); } },
    };
    this.hub = createDeviceHub({ now: () => world.t, pollMs: 25 * SEC, timers, store: this.sim.store?.hub() });
    this.sim.log(`server boot gen=${this.gen}`);
    // The jobs store reads jobs.json and adopts every background job again (a moment after boot:
    // the Mac's first events may come before, and are kept for it).
    if (this.gen > 1) for (const rec of this.sim.recs) if (rec.background && !rec.settled) this.sim.readopt(rec, this.gen);
  }
  crash(downMs) {
    // A deploy flushes the store; a hard crash loses the writes that had not landed.
    const hard = this.sim.rnd.chance(0.5);
    this.sim.log(`server ${hard ? 'crash' : 'deploy'}, down ${Math.round(downMs)} ms`);
    if (this.sim.store) {
      if (hard && this.sim.store.pending !== null) { for (const rec of this.sim.recs) if (rec.background && !rec.settled) rec.lossy = true; this.sim.store.lose(); }
      else this.sim.store.commit();
    }
    for (const entry of this.live.values()) entry.cancelled = true;
    this.live.clear();
    for (const conn of this.conns) conn.reset();
    this.conns.clear();
    this.hub = null;
    this.down = true;
    this.sim.world.after(downMs, () => { this.down = false; this.boot(); });
  }
  events(body) {
    const sim = this.sim;
    for (const item of Array.isArray(body.events) ? body.events.slice(0, 1000) : []) {
      if (!isFinal(item?.event) || !item.event.tok) continue;
      const rec = sim.recOfOp(item.op);
      if (rec && rec.gen === this.gen && !rec.macFinalArrived) rec.macFinalArrived = { event: item.event, at: sim.world.t };
    }
    let answer;
    try { answer = this.hub.events(body.deviceId, body.events, { secret: body.secret }); }
    catch (error) { return failure(error); }
    for (const op of answer.unknown) {
      const rec = sim.recOfOp(op);
      if (rec?.background && rec.adopted && rec.gen === this.gen && !rec.settled) sim.violation('9 adopted job answered unknown', `${rec.tag} (gen ${this.gen})`);
    }
    return { ok: true, status: 200, body: answer };
  }
}
const failure = (error) => ({ ok: false, status: error.status ?? 400, error: error.message, conflict: Boolean(error.conflict) });

/** What a worker on a Mac does: shared by both Mac kinds (MacRunner's RunnerWorker). */
class Worker {
  constructor(mac) { this.mac = mac; this.jobs = new Map(); this.ptys = new Map(); this.tombstones = new Map(); }
  get sim() { return this.mac.sim; }
  handle(a) {
    const { mac, sim } = this, r = sim.rnd, request = a.request, id = request.id;
    sim.onHandle(a.op, mac);
    a.working = true;
    const emit = (event) => a.sink.add(event);
    const end = () => { a.working = false; const next = a.afterWork; a.afterWork = null; next?.(); };
    switch (request.action) {
      case 'cancel': {
        // A protocol 2 Mac says whether it found a running job or terminal with this id and signalled it.
        const stopped = this.cancel(id);
        if (stopped && mac.kind !== 'legacy') sim.onCancelStopped(id);
        emit(mac.kind === 'legacy' ? { type: 'result', requested: true } : { type: 'result', requested: true, stopped });
        end();
        return;
      }
      case 'pty.input':
        mac.later(r.range(1, 300), () => { emit(this.ptys.has(id) ? { type: 'result', ok: true } : { type: 'error', error: 'No terminal with this id.' }); end(); });
        return;
      case 'exec': case 'pty': {
        if (this.takeTombstone(id)) { emit({ type: 'result', exitCode: null, status: 'cancelled', truncated: false }); end(); return; }
        const map = request.action === 'exec' ? this.jobs : this.ptys;
        const job = { id, stopped: false, finished: false };
        map.set(id, job);
        emit({ type: 'started', pid: 4242 });
        const finishJob = (status, exitCode) => {
          if (job.finished) return;
          job.finished = true;
          if (map.get(id) === job) map.delete(id);
          emit({ type: 'result', status, exitCode });
          end();
        };
        job.stop = () => { if (job.stopped || job.finished) return; job.stopped = true; mac.later(r.range(5, 600), () => finishJob('cancelled', -15)); };
        const dur = request.simDur ?? 1000, limit = request.action === 'exec' ? request.timeoutMs : Infinity;
        mac.later(Math.min(dur, limit), () => (dur <= limit ? finishJob(request.action === 'exec' ? 'done' : 'exited', 0) : finishJob('timed_out', -9)));
        const tick = () => { if (job.finished) return; emit({ type: 'output', text: 'x' }); mac.later(r.range(20, 4000), tick); };
        mac.later(r.range(20, 2000), tick);
        return;
      }
      default:
        mac.later(r.range(1, request.simDur ?? 500), () => { emit(r.chance(0.05) ? { type: 'error', error: 'No such file.' } : { type: 'result', ok: true }); end(); });
    }
  }
  /** True when a running job or terminal had this id (it was signalled; its own final event follows). */
  cancel(id) {
    const job = this.jobs.get(id) ?? this.ptys.get(id);
    if (job && !job.stopped && !job.finished) { job.stop(); return true; }
    if (job) return false;
    const now = this.sim.world.t;
    for (const [key, at] of this.tombstones) if (now - at >= 300 * SEC) this.tombstones.delete(key);
    this.tombstones.set(id, now);
    return false;
  }
  cancelAll() { for (const job of [...this.jobs.values(), ...this.ptys.values()]) job.stop(); }
  takeTombstone(id) {
    const at = this.tombstones.get(id);
    this.tombstones.delete(id);
    return at !== undefined && this.sim.world.t - at < 300 * SEC;
  }
}

/** EventSink: events of one op with their seq; nothing is taken after the final. */
class Sink {
  constructor(mac, op, { seq = true } = {}) { this.mac = mac; this.op = op; this.useSeq = seq; this.pending = []; this.seq = 0; this.finished = false; this.replaced = false; this.onFirst = null; this.onChange = null; }
  add(event) {
    if (this.finished) return;
    this.append(event);
  }
  finish(message) {
    if (this.finished) return false;
    this.append({ type: 'error', error: message });
    return true;
  }
  replaceFinal(message) {
    if (!this.finished || this.replaced) return;
    this.replaced = true;
    this.append({ type: 'error', error: message }, true);
  }
  append(event, force = false) {
    if (this.finished && !force) return;
    this.seq += 1;
    const e = { ...event, k: this.seq };
    if (isFinal(e)) { e.tok = `F${++this.mac.sim.toks}`; this.finished = true; this.mac.sim.onFinal(this.op, this.mac, e); }
    this.pending.push(this.useSeq ? { op: this.op, seq: this.seq, event: e } : { op: this.op, event: e });
    const first = this.onFirst; this.onFirst = null; first?.();
    this.onChange?.();
  }
  commit(n) { this.pending.splice(0, Math.min(n, this.pending.length)); }
  abandon() {
    const n = this.pending.length;
    this.pending = []; this.finished = true; this.replaced = true;
    const first = this.onFirst; this.onFirst = null; first?.();
    this.onChange?.();
    return n;
  }
}

/** OpScheduler: serial per request id (each waits for the previous one's first event), at most `limit` exec. */
class Scheduler {
  constructor(mac, limit) { this.mac = mac; this.limit = limit; this.tails = new Map(); this.heavyRunning = 0; this.slotWaiters = []; this.waitingHeavy = new Map(); this.stopped = false; }
  release(gate) { if (gate.open) return; gate.open = true; const w = gate.waiters; gate.waiters = []; for (const fn of w) this.mac.later(0, fn); }
  enqueue(key, heavy) {
    const ticket = { key, heavy, after: key != null ? this.tails.get(key) : undefined, gate: { open: false, waiters: [] }, holdsSlot: false, cancelled: false };
    if (key != null) { this.tails.set(key, ticket.gate); if (heavy) this.waitingHeavy.set(key, ticket); }
    return ticket;
  }
  begin(ticket, cb, onQueued) {
    const go = () => {
      if (!ticket.heavy) return cb(!this.stopped && !ticket.cancelled);
      if (this.stopped || ticket.cancelled) return cb(false);
      if (this.heavyRunning < this.limit) {
        if (ticket.key != null && this.waitingHeavy.get(ticket.key) === ticket) this.waitingHeavy.delete(ticket.key);
        this.heavyRunning += 1; ticket.holdsSlot = true; return cb(true);
      }
      this.slotWaiters.push([ticket, cb]);
      onQueued?.(this.heavyRunning, this.slotWaiters.length);
    };
    if (ticket.after && !ticket.after.open) ticket.after.waiters.push(go); else this.mac.later(0, go);
  }
  started(ticket) { this.release(ticket.gate); }
  finished(ticket) {
    this.release(ticket.gate);
    if (ticket.key != null && this.tails.get(ticket.key) === ticket.gate) this.tails.delete(ticket.key);
    if (ticket.key != null && this.waitingHeavy.get(ticket.key) === ticket) this.waitingHeavy.delete(ticket.key);
    if (!ticket.holdsSlot) return;
    ticket.holdsSlot = false;
    if (!this.slotWaiters.length) { this.heavyRunning -= 1; return; }
    const [next, cb] = this.slotWaiters.shift();
    next.holdsSlot = true;
    if (next.key != null && this.waitingHeavy.get(next.key) === next) this.waitingHeavy.delete(next.key);
    this.mac.later(0, () => cb(true));
  }
  cancelWaiting(key) { const ticket = this.waitingHeavy.get(key); if (!ticket) return false; this.waitingHeavy.delete(key); this.takeOut(ticket); return true; }
  abandon(ticket) {
    if (ticket.holdsSlot) return;
    if (ticket.key != null && this.waitingHeavy.get(ticket.key) === ticket) this.waitingHeavy.delete(ticket.key);
    this.takeOut(ticket);
  }
  takeOut(ticket) {
    ticket.cancelled = true;
    const i = this.slotWaiters.findIndex(([t]) => t === ticket);
    if (i >= 0) { const [, cb] = this.slotWaiters.splice(i, 1)[0]; this.mac.later(0, () => cb(false)); }
  }
  stop() { this.stopped = true; const w = this.slotWaiters; this.slotWaiters = []; for (const [, cb] of w) this.mac.later(0, () => cb(false)); }
}

const POLL_BACKOFF = [1, 2, 5, 10, 30].map((s) => s * SEC);
const POST_BACKOFF = [0.5, 1, 2, 5, 10, 15].map((s) => s * SEC);
const startWindow = (action, timeoutMs) => (action === 'pty' ? 30 * SEC : Math.min(Math.max(0, timeoutMs ?? 120_000), 7 * 86_400_000) + 20 * SEC);

/** Common to both Mac kinds: process life, timers that die with the process, open requests. */
class MacBase {
  constructor(sim, dev) { this.sim = sim; this.dev = dev; this.alive = true; this.open = new Set(); this.worker = new Worker(this); sim.macs.push(this); }
  later(ms, fn) { return this.sim.world.after(ms, () => { if (this.alive) fn(); }); }
  http(kind, body, timeoutMs, cb) { return this.sim.http(this, kind, body, timeoutMs, cb); }
  /** The process ends: no more callbacks; its connections close (the server sees it if the network is up). */
  die() {
    if (!this.alive) return;
    this.sim.log(`${this.name} dies`);
    this.alive = false;
    for (const req of [...this.open]) req.close();
  }
}

/** Vertex for Mac with protocol 2, rule for rule after MacRunner.swift. */
class MacV2 extends MacBase {
  constructor(sim, dev) {
    super(sim, dev);
    this.kind = 'v2';
    this.instance = `inst${++sim.instances}x${sim.rnd.int(1, 1e6)}`;
    this.name = `v2(${dev.id}/${this.instance})`;
    this.gen = 0; this.serving = false; this.acks = []; this.seen = new Map(); this.active = new Map(); this.polls = 0;
    this.kicked = false; this.kickedAt = -Infinity; this.checking = false;
    sim.log(`${this.name} launches`);
    this.start();
  }
  start() {
    this.gen += 1; this.serving = true;
    // MacRunner runs 16 exec at once; the hub sends at most 14. A Mac with fewer free slots (jobs the
    // hub already gave up on still running there) makes execs wait there, and report `queued`.
    this.scheduler = new Scheduler(this, this.dev.slots ?? 16);
    this.acks = []; this.kicked = false; this.checkedAt = this.sim.world.t;
    this.attempt = 0; this.quick = 0; this.conflicts = 0;
    const gen = this.gen;
    this.later(0, () => this.pollOnce(gen));
  }
  /** MacRunner.stop(): the loop ends, every running op ends with a final error, acks are forgotten. */
  stop() {
    this.sim.log(`${this.name} stops serving`);
    this.gen += 1; this.serving = false;
    this.pollReq?.close(); this.pollReq = null;
    if (this.napEntry) { this.napEntry.cancelled = true; this.napEntry = null; }
    this.scheduler.stop();
    this.acks = [];
    for (const a of this.active.values()) a.sink.finish(STOPPED);
    this.worker.cancelAll();
  }
  /** App quit: stop, give the last posts up to 3 s, exit. */
  quit() { this.quitting = true; this.stop(); this.later(3 * SEC, () => this.die()); }
  kick() {
    if (!this.serving) return;
    this.kicked = true;
    if (this.napEntry) { this.napEntry.cancelled = true; this.napEntry = null; const gen = this.gen; this.later(0, () => this.pollOnce(gen)); }
    if (this.sim.world.t - this.kickedAt < SEC) return;
    this.kickedAt = this.sim.world.t;
    this.pollReq?.cancel();
  }
  nap(ms, gen) {
    if (ms <= 0) { this.later(0, () => this.pollOnce(gen)); return; }
    this.napEntry = this.later(ms, () => { this.napEntry = null; this.pollOnce(gen); });
  }
  pollOnce(gen) {
    if (gen !== this.gen) return;
    if (this.kicked) { this.attempt = 0; this.quick = 0; }
    this.kicked = false;
    const received = [...this.acks];
    const body = { id: this.dev.id, name: 'Mac mini', roots: ['/Users/me'], protocol: 2, instance: this.instance, replaces: this.instance, received, secret: this.dev.secret };
    const started = this.sim.world.t;
    this.pollReq = this.http('poll', body, 35 * SEC, (res) => {
      this.pollReq = null;
      if (gen !== this.gen) return;
      if (res.ok && Array.isArray(res.body?.ops)) {
        this.acks.splice(0, Math.min(received.length, this.acks.length));
        this.attempt = 0; this.conflicts = 0; this.polls += 1;
        for (const item of res.body.ops) this.receive(item, gen);
        if (this.sim.world.t - this.checkedAt >= 60 * SEC) this.checkLive(gen);
        this.quick = res.body.ops.length === 0 && this.sim.world.t - started < SEC ? this.quick + 1 : 0;
        this.nap(this.quick <= 0 ? 0 : Math.min(this.quick, 5) * SEC, gen);
        return;
      }
      if (this.kicked) { this.later(0, () => this.pollOnce(gen)); return; }
      if (res.status === 409) {
        this.conflicts += 1;
        this.sim.stats.v2Conflicts += 1;
        this.nap(this.conflicts <= 2 ? 10 * SEC : 30 * SEC, gen);
        return;
      }
      this.nap(POLL_BACKOFF[Math.min(this.attempt, POLL_BACKOFF.length - 1)], gen);
      this.attempt += 1;
    });
  }
  receive(item, gen) {
    const { op, request } = item ?? {};
    if (typeof op !== 'string' || !request) return;
    this.sim.onReceive(op, this);
    this.acks.push(op);
    if (this.acks.length > 1000) this.acks.splice(0, this.acks.length - 1000);
    // RecentIds(ttl: 600, cap: 5000)
    const now = this.sim.world.t;
    for (const [id, at] of this.seen) { if (now - at > 600 * SEC) this.seen.delete(id); else break; }
    if (this.seen.has(op)) { this.sim.stats.deduped += 1; return; }
    this.seen.set(op, now);
    if (this.seen.size > 5000) this.seen.delete(this.seen.keys().next().value);
    const action = request.action ?? '';
    const scheduler = this.scheduler;
    if (action === 'cancel' && typeof request.id === 'string') { this.sim.onReceiveCancel(request); scheduler.cancelWaiting(request.id); }
    const key = action === 'cancel' ? null : request.id ?? null;
    const ticket = scheduler.enqueue(key, action === 'exec');
    const window = startWindow(action, request.timeoutMs);
    const a = {
      op, request, action, requestId: request.id, scheduler, ticket, gen,
      sink: new Sink(this, op), ownsId: action === 'exec' || action === 'pty',
      startBy: now + window, deadline: now + window + 120 * SEC, posting: false, done: false, working: false, afterWork: null,
    };
    a.sink.onFirst = () => scheduler.started(ticket);
    this.active.set(op, a);
    this.later(0, () => this.perform(a));
  }
  perform(a) {
    a.scheduler.begin(a.ticket, (ready) => {
      if (ready && !a.sink.finished && this.sim.world.t <= a.startBy) this.worker.handle(a);
      else if (ready || a.ticket.cancelled) {
        if (a.ownsId) a.sink.add({ type: 'result', status: 'cancelled', exitCode: null, truncated: false });
        else a.sink.finish('Vertex on this Mac did not start this in time; nothing ran.');
      } else a.sink.finish(STOPPED);
      a.sink.onChange = () => this.pump(a);
      this.pump(a);
    }, (running, position) => { a.sink.add({ type: 'queued', running, position }); a.sink.onChange = () => this.pump(a); this.pump(a); });
  }
  /** The loop of perform(): wait for events, gather a batch for one window, post, until the final is posted. */
  pump(a) {
    if (a.posting || a.done) return;
    if (!a.sink.pending.length) { if (a.sink.finished) this.end(a); return; }
    a.posting = true;
    const go = () => this.flush(a, () => { a.posting = false; this.pump(a); });
    if (a.sink.finished) go(); else this.later(a.action.startsWith('pty') ? 30 : 300, go);
  }
  end(a) {
    a.done = true;
    if (this.active.get(a.op) === a) this.active.delete(a.op);
    const finish = () => a.scheduler.finished(a.ticket);
    if (a.working) a.afterWork = finish; else finish();
  }
  flush(a, cb) {
    let attempt = 0, failingSince = null;
    const step = () => {
      const batch = a.sink.pending.slice(0, 500);
      if (!batch.length) return cb();
      this.send(batch, (outcome) => {
        if (outcome.kind === 'delivered') {
          a.sink.commit(batch.length);
          attempt = 0; failingSince = null;
          if (outcome.unknown.length) this.forget(outcome.unknown);
          return step();
        }
        if (outcome.kind === 'refused') {
          a.sink.commit(batch.length);
          if (batch.some((item) => isFinal(item.event))) a.sink.replaceFinal(`Vertex on this Mac could not deliver the result: ${outcome.why}`);
          return step();
        }
        if (a.gen !== this.gen) { a.sink.abandon(); return cb(); }
        const now = this.sim.world.t;
        failingSince ??= now;
        if (now >= Math.max(a.deadline, failingSince + 120 * SEC)) { this.stopWork(a); return cb(); }
        if (outcome.kind === 'unknownDevice') {
          const before = this.polls, until = now + 5 * SEC;
          const wait = () => { if (this.polls !== before || this.sim.world.t >= until || a.gen !== this.gen) step(); else this.later(200, wait); };
          return this.later(200, wait);
        }
        this.later(POST_BACKOFF[Math.min(attempt, POST_BACKOFF.length - 1)], step);
        attempt += 1;
      });
    };
    step();
  }
  send(events, cb) {
    this.http('events', { deviceId: this.dev.id, instance: this.instance, events, secret: this.dev.secret }, 30 * SEC, (res) => {
      if (res.ok && res.body?.accepted !== undefined) return cb({ kind: 'delivered', unknown: res.body.unknown ?? [] });
      if (typeof res.error === 'string' && res.error.includes('Unknown device')) return cb({ kind: 'unknownDevice' });
      if (res.status >= 400 && res.status < 500 && ![404, 408, 409, 425, 429].includes(res.status)) return cb({ kind: 'refused', why: res.error });
      cb({ kind: 'retry' });
    });
  }
  checkLive(gen) {
    this.checkedAt = this.sim.world.t;
    const ops = [...this.active.values()].filter((a) => !a.sink.finished).map((a) => a.op);
    if (!ops.length || this.checking) return;
    this.checking = true;
    this.send(ops.map((op) => ({ op })), (outcome) => {
      this.checking = false;
      if (gen === this.gen && outcome.kind === 'delivered' && outcome.unknown.length) this.forget(outcome.unknown);
    });
  }
  forget(ops) { for (const op of ops) { const a = this.active.get(op); if (a) this.stopWork(a); } }
  stopWork(a) {
    const running = !a.sink.finished;
    a.sink.abandon();
    a.scheduler.abandon(a.ticket);
    if (running && a.ownsId && a.requestId) this.worker.cancel(a.requestId);
  }
}

/** Vertex for Mac before protocol 2: no instance, no acks, no seq, no dedupe; three tries per post. */
class LegacyMac extends MacBase {
  constructor(sim, dev) {
    super(sim, dev);
    this.kind = 'legacy';
    this.name = `legacy(${dev.id}#${++sim.instances})`;
    this.attempt = 0;
    sim.log(`${this.name} launches`);
    this.later(0, () => this.poll());
  }
  poll() {
    this.http('poll', { id: this.dev.id, name: 'Old Mac' }, 60 * SEC, (res) => {
      if (res.ok && Array.isArray(res.body?.ops)) {
        this.attempt = 0;
        for (const item of res.body.ops) this.perform(item);
        this.later(0, () => this.poll());
        return;
      }
      if (res.status === 409) this.sim.violation('7 legacy 409', `${this.name} got 409: ${res.error}`);
      this.later(POLL_BACKOFF[Math.min(this.attempt, POLL_BACKOFF.length - 1)], () => this.poll());
      this.attempt += 1;
    });
  }
  perform({ op, request }) {
    this.sim.onReceive(op, this);
    if (request.action === 'cancel') this.sim.onReceiveCancel(request, true);
    const a = { op, request, action: request.action, sink: new Sink(this, op, { seq: false }), working: false, afterWork: null };
    this.worker.handle(a);
    const loop = () => {
      const done = a.sink.finished;
      const events = a.sink.pending.splice(0);
      this.post(events, 0, () => { if (!done) this.later(300, loop); });
    };
    this.later(300, loop);
  }
  post(events, attempt, cb) {
    if (!events.length) return cb();
    this.http('events', { deviceId: this.dev.id, events }, 60 * SEC, (res) => {
      if (res.ok || attempt >= 2) return cb();
      this.later((attempt + 1) * SEC, () => this.post(events, attempt + 1, cb));
    });
  }
}

/** One schedule: the world, the server, the devices, the agent and the checks. */
class Sim {
  constructor(seed) {
    this.seed = seed;
    this.rnd = makeRandom(seed);
    this.world = new World();
    this.trace = [];
    this.violations = [];
    this.recs = []; this.byTag = new Map(); this.opTag = new Map(); this.handled = new Map(); this.handedOut = new Set();
    this.instances = 0; this.toks = 0; this.tags = 0; this.macs = [];
    this.stats = { ops: 0, redelivered: 0, deduped: 0, v2Conflicts: 0, lost: 0, settledUncertain: 0, settledNotDelivered: 0, settledOk: 0, legacyRepeats: 0, restartRepeats: 0, background: 0, adopted: 0, queuedEvents: 0 };
    this.net = { lossReq: 0, lossResp: 0, dup: 0, slow: 0 };
    // Most runs keep a store (the deployed hub); some run without one (no boot grace, no adoption).
    this.store = this.rnd.chance(0.85) ? new Store(this) : null;
    this.server = new Server(this);
  }
  log(message) { if (TRACE) this.trace.push(`${String(this.world.t - 1_000_000).padStart(9)} ${message}`); }
  violation(kind, detail, sub) { this.violations.push({ kind, detail, sub, t: this.world.t - 1_000_000 }); this.log(`VIOLATION ${kind}: ${detail}`); }
  recOfOp(op) { const tag = this.opTag.get(op); return tag ? this.byTag.get(tag) : undefined; }

  latency() { return this.rnd.chance(this.net.slow) ? this.rnd.range(1 * SEC, 40 * SEC) : this.rnd.range(2, 150); }
  offline(dev) { return dev.offlineUntil > this.world.t; }

  /** One HTTP request from a Mac; `cb` gets its answer once, unless the Mac died. */
  http(client, kind, body, timeoutMs, cb) {
    const { world, rnd } = this, dev = client.dev;
    const req = { done: false, conns: [] };
    const finish = (res) => {
      if (req.done) return;
      req.done = true; timer.cancelled = true; client.open.delete(req);
      for (const conn of req.conns) conn.clientGone();
      if (client.alive && res) cb(res);
    };
    const timer = world.after(timeoutMs, () => finish({ ok: false, error: 'timed out' }));
    req.cancel = () => finish({ ok: false, error: 'cancelled' });
    req.close = () => finish(null);
    client.open.add(req);
    const payload = JSON.stringify(body);
    const send = (delay, primary) => world.after(delay, () => this.arrive(client, req, kind, JSON.parse(payload), primary, finish));
    if (this.offline(dev) || rnd.chance(this.net.lossReq)) {
      this.stats.lost += 1;
      if (rnd.chance(0.4)) world.after(rnd.range(20, 3 * SEC), () => finish({ ok: false, error: 'connection reset' }));
    } else if (client.kind === 'v2' && rnd.chance(this.net.dup)) {
      // A proxy retry: the hub gets the request twice; the first answer is dropped by the proxy and
      // the Mac gets the retry's. (Old Macs never sent seq, so not to them.)
      const first = this.latency();
      send(first, false);
      send(first + rnd.range(0, 5 * SEC), true);
    } else send(this.latency(), true);
    return req;
  }
  arrive(client, req, kind, body, primary, finish) {
    const { world, server } = this, dev = client.dev;
    const reply = (res) => {
      if (!primary) return;
      if (this.offline(dev) || this.rnd.chance(this.net.lossResp)) { this.stats.lost += 1; return; }
      const answer = copy(res);
      world.after(this.latency(), () => finish(answer));
    };
    if (server.down) return reply({ ok: false, status: 502, error: 'Bad gateway' });
    if (kind === 'events') return reply(server.events(body));
    const gen = server.gen, controller = new AbortController();
    const conn = {
      open: true,
      reset: () => { if (!conn.open) return; conn.open = false; if (primary) world.after(this.latency(), () => finish({ ok: false, error: 'connection reset' })); },
      // The client closed the connection: the proxy aborts the upstream request, unless the network is down (half-open).
      clientGone: () => { if (conn.open && !this.offline(dev)) world.after(this.latency(), () => controller.abort()); },
    };
    if (primary) { if (req.done) conn.clientGone(); else req.conns.push(conn); }
    server.conns.add(conn);
    let pending;
    try { pending = server.hub.poll(body, controller.signal); }
    catch (error) { conn.open = false; server.conns.delete(conn); return reply(failure(error)); }
    pending.then((value) => {
      if (server.gen !== gen || !conn.open) return;
      conn.open = false; server.conns.delete(conn);
      for (const item of value.ops ?? []) {
        if (this.handedOut.has(item.op)) this.stats.redelivered += 1;
        this.handedOut.add(item.op);
        const tag = item.request?.tag;
        if (tag) {
          this.opTag.set(item.op, tag);
          const rec = this.byTag.get(tag);
          if (rec) rec.handedOut = true;
          if (rec?.cancelStep !== undefined && world.step > rec.cancelStep) this.violation('8 handed out after cancel', `${rec.tag} (${rec.request.action}) was in a poll answer after the agent cancelled it`);
        }
      }
      reply({ ok: true, status: 200, body: value });
    });
  }

  // ----- the agent side -----
  startOp(dev, request, { background = false, session = null } = {}) {
    if (this.server.down) return null;
    const tag = `T${++this.tags}`;
    request.tag = tag;
    const rec = { tag, gen: this.server.gen, dev: dev.id, request, settled: null, lastK: 0, finalSeen: null, macFinalArrived: null, handedOut: false, handled: 0, legacy: dev.legacy, background: background && Boolean(this.store), session };
    this.recs.push(rec); this.byTag.set(tag, rec);
    this.stats.ops += 1;
    const runner = { kind: 'device', device: { id: dev.id, name: 'Mac mini' }, root: '/Users/me/app' };
    const handle = this.server.hub.start(runner, request, { onEvent: (event) => this.onEvent(rec, event), background: rec.background, session });
    rec.opId = handle.opId;
    if (rec.background) this.stats.background += 1;
    this.follow(rec, handle);
    this.log(`start ${tag} ${request.action} id=${request.id} on ${dev.id}${rec.background ? ' (background)' : ''}${session ? ` session=${session}` : ''}`);
    return rec;
  }
  follow(rec, handle) {
    rec.handle = handle;
    handle.done.then((value) => { if (rec.handle === handle) this.onSettle(rec, 'ok', value); }, (error) => { if (rec.handle === handle) this.onSettle(rec, 'err', error); });
  }
  /** After a restart: the jobs store claims a background job from the new hub (runner.js `ready`). */
  readopt(rec, gen) {
    rec.gen = gen;
    rec.handle = null;
    this.world.after(this.rnd.range(0, 50), () => {
      if (this.server.gen !== gen || rec.settled) return;
      const r = rec.request;
      const handle = this.server.hub.adopt(rec.opId, { onEvent: (event) => this.onEvent(rec, event), record: { deviceId: rec.dev, name: 'Mac mini', session: rec.session, lastSeq: 0, request: { action: r.action, id: r.id, root: r.root, timeoutMs: r.timeoutMs }, deadlineAt: this.world.t + 30 * SEC } });
      this.log(`adopt ${rec.tag}: ${handle ? 'claimed' : 'gone'}`);
      if (!handle) { this.onSettle(rec, 'err', new Error('Harness restarted; remote effects must be checked before retrying.')); return; }
      rec.adopted = true;
      this.stats.adopted += 1;
      this.follow(rec, handle);
    });
  }
  onEvent(rec, event) {
    if (event.type === 'queued') this.stats.queuedEvents += 1;
    if (rec.finalSeen) this.violation('4 event after final', `${rec.tag}: ${JSON.stringify(event)}`);
    if (typeof event.k === 'number') {
      if (event.k <= rec.lastK) {
        if (rec.legacy) this.stats.legacyRepeats += 1;
        else if (rec.lossy) this.stats.restartRepeats += 1;
        else this.violation('4 duplicate or out of order event', `${rec.tag} got k=${event.k} after k=${rec.lastK}`);
      }
      rec.lastK = Math.max(rec.lastK, event.k);
    }
    if (isFinal(event)) rec.finalSeen = event;
  }
  onSettle(rec, kind, value) {
    if (rec.settled) { this.violation('1 settled twice', rec.tag); return; }
    const notDelivered = value?.notDelivered === true;
    rec.settled = { kind, value, at: this.world.t, notDelivered };
    this.log(`settled ${rec.tag} ${kind} ${kind === 'ok' ? JSON.stringify(value) : value.message}${notDelivered ? ' [notDelivered]' : ''}`);
    if (notDelivered) {
      this.stats.settledNotDelivered += 1;
      if (rec.handled) this.violation('3 notDelivered but ran', `${rec.tag} (${rec.request.action}) ran on the Mac and settled notDelivered`);
      if (rec.macReceived) this.violation('3 notDelivered but received', `${rec.tag} (${rec.request.action}) reached a Mac and settled notDelivered: ${value?.message ?? JSON.stringify(value)}`);
    } else if (kind === 'err') this.stats.settledUncertain += 1;
    else this.stats.settledOk += 1;
  }
  onHandle(op, mac) {
    const n = (this.handled.get(op) ?? 0) + 1;
    this.handled.set(op, n);
    const rec = this.recOfOp(op);
    this.log(`${mac.name} runs ${op.slice(0, 8)} ${rec?.tag ?? '(cancel op)'}`);
    if (n > 1) this.violation('2 ran twice', `op ${op} (${rec?.tag ?? 'cancel op'}) ran ${n} times, now on ${mac.name}`);
    if (!rec) return;
    rec.handled += 1;
    if (rec.settled?.notDelivered) this.violation('3 notDelivered but ran', `${rec.tag} runs on ${mac.name} after settling notDelivered`);
  }
  onFinal(op, mac, event) {
    const rec = this.recOfOp(op);
    this.log(`${mac.name} final ${rec?.tag ?? op.slice(0, 8)} ${JSON.stringify(event)}`);
    if (rec && !rec.macFinalAt) rec.macFinalAt = this.world.t;
  }
  onReceive(op, mac) {
    const rec = this.recOfOp(op);
    if (!rec) return;
    rec.macReceived = true;
    if (rec.settled?.notDelivered) this.violation('3 notDelivered but received', `${rec.tag} (${rec.request.action}) reached ${mac.name} after settling notDelivered`);
  }
  onCancelStopped(id) {
    for (const rec of this.recs) if (rec.request.id === id && (rec.request.action === 'exec' || rec.request.action === 'pty')) rec.cancelStopped = true;
  }
  onReceiveCancel(request, legacy = false) {
    // The Mac got a cancel op for this request id: note it on the ops it names.
    for (const rec of this.recs) {
      if (rec.request.id !== request.id || (rec.request.action !== 'exec' && rec.request.action !== 'pty')) continue;
      if (legacy) rec.legacyCancel = true;
      if (rec.cancelReceivedAt === undefined) rec.cancelReceivedAt = this.world.t;
    }
  }

  check() {
    const { server } = this;
    for (const rec of this.recs) {
      if (!rec.settled) {
        // Ops of a server process that died die with it.
        if (rec.gen === server.gen) this.violation('1 never settled', `${rec.tag} (${rec.request.action}) handedOut=${rec.handedOut}`);
        continue;
      }
      const arrived = rec.macFinalArrived?.event;
      if (!arrived) continue;
      const s = rec.settled;
      if (rec.finalSeen?.tok === arrived.tok) {
        const same = arrived.type === 'result' ? s.kind === 'ok' && s.value?.tok === arrived.tok : s.kind === 'err' && s.value?.message === arrived.error;
        if (!same) this.violation('5 settled with something else', `${rec.tag}: Mac ${JSON.stringify(arrived)}, settled ${s.kind} ${s.kind === 'ok' ? JSON.stringify(s.value) : s.value.message}`);
        continue;
      }
      // The Mac's final arrived after the op had settled.
      if (s.notDelivered) this.violation('3 notDelivered but ran', `${rec.tag}: settled notDelivered, then the Mac's final arrived: ${JSON.stringify(arrived)}`);
      else if (s.kind === 'ok' && arrived.type === 'result' && arrived.status !== 'cancelled' && s.value?.tok !== arrived.tok) {
        const sub = rec.cancelReceivedAt === undefined ? 'cancel never received' : rec.macFinalAt < rec.cancelReceivedAt ? 'ended before the cancel' : 'ended after the cancel';
        const how = rec.cancelReceivedAt === undefined ? 'the Mac never received the cancel op'
          : rec.macFinalAt < rec.cancelReceivedAt ? `the command had ended ${Math.round(rec.cancelReceivedAt - rec.macFinalAt)} ms before the Mac received the cancel op`
            : 'the command ended after the Mac received the cancel op';
        // A legacy Mac's cancel answer says nothing about what it stopped: the old behaviour stays for it.
        const legacy = rec.legacyCancel || (rec.cancelReceivedAt === undefined && rec.legacy);
        // stopped:true: the Mac signalled a running job, whose own end then raced the signal and
        // got through only after CANCEL_MS; the contract settles that as cancelled.
        const kind = legacy ? '5 result masked by cancel (legacy Mac)' : rec.cancelStopped ? '5 result masked by cancel (stopped:true, result after CANCEL_MS)' : '5 result masked by cancel';
        this.violation(kind, `${rec.tag} (${rec.request.action}): the hub settled it as ${JSON.stringify(s.value)} at t=${s.at - 1_000_000}; ${how}; the Mac's ${JSON.stringify({ status: arrived.status, exitCode: arrived.exitCode })} arrived ${Math.round(rec.macFinalArrived.at - s.at)} ms later`, sub);
      }
    }
    if (!server.down && server.live.size) {
      this.violation('6 timers left', `${server.live.size} hub timers pending after everything settled, due at t=${[...server.live.values()].map((e) => e.at - 1_000_000).join(', ')}`);
      if (TRACE) for (const entry of server.live.values()) this.log(entry.stack);
    }
  }
}

/** A random schedule for `seed`: returns the sim after its checks. */
async function runSchedule(seed, { force } = {}) {
  const sim = new Sim(seed), { rnd, world } = sim, T0 = world.t;
  const active = force?.T ?? rnd.int(2, 25) * MIN;
  const net = force?.net ?? {
    lossReq: rnd.pick([0, 0, 0.01, 0.05, 0.15, 0.3]),
    lossResp: rnd.pick([0, 0, 0.01, 0.05, 0.15, 0.3]),
    dup: rnd.pick([0, 0, 0.02, 0.1, 0.3]),
    slow: rnd.pick([0, 0, 0.01, 0.05, 0.2]),
  };
  sim.net = net;
  sim.log(`seed ${seed} active=${active / MIN}min net=${JSON.stringify(net)}`);

  // Devices: a protocol 2 Mac, sometimes a legacy one beside it, sometimes upgraded later.
  const devs = [{ id: 'mac-a', secret: `secret-${seed}-aaaaaaaaaaaaaaaa`, legacy: false, offlineUntil: 0, mac: null, slots: rnd.pick([16, 16, 16, 3]) }];
  if (force?.legacy ?? rnd.chance(0.35)) devs.push({ id: 'mac-old', secret: `secret-${seed}-oooooooooooooooo`, legacy: true, offlineUntil: 0, mac: null });
  // One app per device id at a time (a quitting one may still be posting its last events).
  const launch = (dev) => {
    if (dev.mac?.alive && !dev.mac.quitting) dev.mac.die();
    dev.mac = dev.legacy ? new LegacyMac(sim, dev) : new MacV2(sim, dev);
  };
  for (const dev of devs) world.after(rnd.range(0, 5 * SEC), () => launch(dev));

  if (!force?.calm) {
    for (const dev of devs) {
      // Network down for a while: requests and answers are lost, open polls stay half-open.
      for (let i = rnd.int(0, 3); i > 0; i--) {
        const at = rnd.range(0, active), len = rnd.pick([rnd.range(1, 10), rnd.range(10, 60), rnd.range(60, 400)]) * SEC;
        world.at(T0 + at, () => { sim.log(`${dev.id} offline ${Math.round(len)} ms`); dev.offlineUntil = Math.max(dev.offlineUntil, world.t + len); if (!dev.legacy) dev.mac?.kick?.(); });
        world.at(T0 + at + len + 1, () => { if (!sim.offline(dev) && !dev.legacy) { sim.log(`${dev.id} online`); dev.mac?.kick?.(); } });
      }
      // The app crashes or quits, then launches again (a new instance, nothing remembered).
      for (let i = rnd.int(0, 2); i > 0; i--) {
        world.at(T0 + rnd.range(0, active), () => {
          const mac = dev.mac;
          if (!mac?.alive) return;
          if (!dev.legacy && rnd.chance(0.4)) mac.quit(); else mac.die();
          world.after(rnd.pick([rnd.range(0, 2), rnd.range(2, 30), rnd.range(30, 200)]) * SEC, () => { if (!dev.mac?.alive || dev.mac === mac) launch(dev); });
        });
      }
      // Runner off then on in the same launch (sign-out, server change): same instance, memory kept.
      if (!dev.legacy) for (let i = rnd.int(0, 1); i > 0; i--) {
        world.at(T0 + rnd.range(0, active), () => {
          const mac = dev.mac;
          if (!mac?.alive || !mac.serving) return;
          mac.stop();
          world.after(rnd.pick([rnd.range(0, 5), rnd.range(5, 120), rnd.range(120, 700)]) * SEC, () => { if (mac.alive && !mac.serving) mac.start(); });
        });
      }
    }
    // A second copy of the app on the same Mac for a while (same device id and secret): 409s, takeovers.
    if (rnd.chance(0.1)) {
      world.at(T0 + rnd.range(0, active), () => {
        const twin = new MacV2(sim, devs[0]);
        twin.name = `twin-${twin.name}`;
        world.after(rnd.range(10 * SEC, 300 * SEC), () => (rnd.chance(0.5) ? twin.quit() : twin.die()));
      });
    }
    // Upgrade: the legacy app goes away and the protocol 2 app takes over its device id.
    const old = devs.find((d) => d.legacy);
    if (old && rnd.chance(0.25)) {
      world.at(T0 + rnd.range(0, active), () => {
        old.mac?.die();
        world.after(rnd.range(0, 60 * SEC), () => { old.legacy = false; launch(old); });
      });
    }
    // The harness restarts: a new hub; the Macs carry on.
    for (let i = rnd.pick([0, 0, 0, 1, 1, 2]); i > 0; i--) world.at(T0 + rnd.range(0, active), () => { if (!sim.server.down) sim.server.crash(rnd.range(0, 15 * SEC)); });
  }

  // The agent: many ops, in bursts, some cancelled at random points.
  const ptyIds = new Map();
  const rate = force?.rate ?? rnd.pick([0.5, 2, 6, 20]);
  const count = Math.min(force?.ops ?? Math.round(rate * active / MIN), 160);
  let jobs = 0;
  for (let i = 0; i < count; i++) {
    const at = rnd.chance(0.3) ? rnd.range(0, active) : (Math.floor(rnd.range(0, 6)) * active) / 6 + rnd.range(0, 3 * SEC);
    world.at(T0 + at, () => {
      const dev = rnd.pick(devs);
      const roll = rnd.next();
      let request;
      const id = `job${++jobs}`;
      if (roll < 0.45) request = { action: rnd.pick(['list', 'read', 'write', 'preflight']), id, path: '.', simDur: rnd.pick([50, 500, 5000, 40000]), timeoutMs: rnd.pick([undefined, 5000, 30000]) };
      else if (roll < 0.8) request = { action: 'exec', id, command: 'make', timeoutMs: rnd.pick([2000, 15000, 60000, 90000]), simDur: rnd.pick([10, 1000, 10000, 70000, 100000]) };
      else if (roll < 0.9 || !ptyIds.get(dev.id)?.length) { request = { action: 'pty', id, timeoutMs: rnd.pick([30000, 120000, 300000]), simDur: rnd.pick([2000, 60000, 400000]) }; ptyIds.set(dev.id, [...(ptyIds.get(dev.id) ?? []), id]); }
      else request = { action: 'pty.input', id: rnd.pick(ptyIds.get(dev.id)), base64: 'bHMK', timeoutMs: 15000 };
      request.root = '/Users/me/app';
      const rec = sim.startOp(dev, request, { background: request.action === 'exec' && rnd.chance(0.4), session: rnd.pick(['s1', 's2', 's3']) });
      if (rec && rnd.chance(0.25)) {
        world.after(rnd.pick([0, rnd.range(0, 500), rnd.range(0, 10 * SEC), rnd.range(0, 90 * SEC)]), () => {
          if (rec.gen !== sim.server.gen || sim.server.down || !rec.handle) return;
          sim.log(`cancel ${rec.tag}`);
          rec.cancelStep ??= world.step;
          void rec.handle.cancel();
        });
      }
    });
  }

  await world.run(T0 + active);
  // Quiet: a good network, every Mac serving; everything should settle.
  sim.net = { lossReq: 0, lossResp: 0, dup: 0, slow: 0 };
  world.after(20 * SEC, () => {
    sim.log('quiet');
    for (const dev of devs) {
      if (!dev.mac?.alive) launch(dev);
      else if (dev.mac.kind === 'v2' && !dev.mac.serving) dev.mac.start();
    }
  });
  await world.run(world.t + 20 * MIN);
  // The Macs go away for good; the hub must end up with no timers.
  for (const mac of sim.macs) mac.die();
  // Long enough for the slowest offline rule (a terminal waits 6 h).
  await world.run(world.t + 7 * 60 * MIN);
  sim.check();
  return sim;
}

// Known limits, counted, not failed, unless CHAOS_STRICT=1: a legacy Mac's cancel answer has no
// `stopped`, so the hub keeps the old "cancelled shortly after the answer" for it; and after
// stopped:true the hub settles as cancelled when the job's own final has not come within
// CANCEL_MS (the contract), even if that final, once it gets through, says the job ended on its own.
const KNOWN = new Set(process.env.CHAOS_STRICT === '1' ? [] : ['5 result masked by cancel (legacy Mac)', '5 result masked by cancel (stopped:true, result after CANCEL_MS)']);

const describe = (sim) => `seed ${sim.seed}: ${sim.violations.filter((v) => !KNOWN.has(v.kind)).slice(0, 3).map((v) => `[${v.kind}] ${v.detail} (t=${v.t})`).join('; ')}`;

test(`device hub chaos: ${RUNS} seeded schedules keep the invariants`, { timeout: 0 }, async () => {
  const failures = [], kinds = new Map(), known = new Map();
  const totals = { ops: 0, redelivered: 0, deduped: 0, v2Conflicts: 0, settledOk: 0, settledUncertain: 0, settledNotDelivered: 0, background: 0, adopted: 0, restartRepeats: 0, queuedEvents: 0 };
  for (let seed = SEED0; seed < SEED0 + RUNS; seed++) {
    const sim = await runSchedule(seed);
    for (const key of Object.keys(totals)) totals[key] += sim.stats[key];
    if (TRACE) console.log(sim.trace.join('\n'));
    for (const v of sim.violations) {
      const map = KNOWN.has(v.kind) ? known : kinds, key = v.sub ? `${v.kind} (${v.sub})` : v.kind;
      map.set(key, (map.get(key) ?? 0) + 1);
      if (process.env.CHAOS_REPORT === '1') console.log(`seed ${seed} [${v.kind}] ${v.detail}`);
    }
    if (sim.violations.some((v) => !KNOWN.has(v.kind))) failures.push(sim);
  }
  if (process.env.CHAOS_STATS === '1') console.log(JSON.stringify({ runs: RUNS, ...totals, failing: failures.length, kinds: Object.fromEntries(kinds), known: Object.fromEntries(known) }));
  assert.equal(failures.length, 0, `${failures.length} of ${RUNS} schedules broke an invariant (replay one with CHAOS_SEED=<seed> CHAOS_RUNS=1 CHAOS_TRACE=1):\n${failures.slice(0, 10).map(describe).join('\n')}`);
});

// ----- The cancel cases the chaos run found (fixed in devices.js), as small deterministic repros -----

/** A fake clock for a hand-driven hub (as in devices.test.mjs). */
const handClock = () => {
  let t = 1_000_000, ids = 0;
  const pending = new Map();
  return {
    now: () => t,
    timers: { setTimeout: (fn, ms) => { const id = ++ids; pending.set(id, { at: t + ms, fn }); return id; }, clearTimeout: (id) => { pending.delete(id); } },
    async advance(ms) {
      const end = t + ms;
      for (;;) {
        const due = [...pending.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        pending.delete(due[0]); t = Math.max(t, due[1].at); due[1].fn();
        for (let i = 0; i < 8; i++) await null;
      }
      t = end;
    },
  };
};

test('a cancel answered stopped:false keeps the real result of a command that had already finished (chaos repro)', async () => {
  const clock = handClock();
  const hub = createDeviceHub({ now: clock.now, timers: clock.timers, pollMs: 25_000 });
  const runner = { kind: 'device', device: { id: 'mac-1', name: 'Mac mini' }, root: '/Users/me/app' };
  const mac = { id: 'mac-1', name: 'Mac mini', protocol: 2, instance: 'run-a', replaces: 'run-a' };
  const settled = [];
  // 1. The Mac waits; an exec starts and is handed out.
  const first = hub.poll({ ...mac, received: [] });
  const exec = hub.start(runner, { action: 'exec', id: 'job-1', command: 'make install', root: runner.root, timeoutMs: 60_000 });
  exec.done.then((value) => settled.push(value), (error) => settled.push(error));
  const [{ op }] = (await first).ops;
  assert.deepEqual(hub.events('mac-1', [{ op, seq: 1, event: { type: 'started', pid: 7 } }]), { accepted: 1, unknown: [] });
  // 2. The command ends on the Mac (exit 0). Its post of the result fails for now (network): the Mac retries later.
  const result = { op, seq: 2, event: { type: 'result', status: 'done', exitCode: 0 } };
  // 3. The agent cancels. The Mac gets the cancel op, finds no running job with that id (it had ended).
  void exec.cancel();
  const { ops: [cancelOp] } = await hub.poll({ ...mac, received: [op] });
  assert.equal(cancelOp.request.action, 'cancel');
  hub.events('mac-1', [{ op: cancelOp.op, seq: 1, event: { type: 'result', requested: true, stopped: false } }]);
  for (let i = 0; i < 8; i++) await null;
  // 4. The retried result comes within the grace: it settles the exec as it really ended.
  await clock.advance(1_500);
  assert.deepEqual(hub.events('mac-1', [result]), { accepted: 1, unknown: [] });
  for (let i = 0; i < 8; i++) await null;
  assert.deepEqual(settled, [{ type: 'result', status: 'done', exitCode: 0 }]);
});

test('a cancel answered stopped:false and no result is uncertain, never "cancelled" (chaos repro)', async () => {
  const clock = handClock();
  const hub = createDeviceHub({ now: clock.now, timers: clock.timers, pollMs: 25_000 });
  const runner = { kind: 'device', device: { id: 'mac-1', name: 'Mac mini' }, root: '/Users/me/app' };
  const mac = { id: 'mac-1', name: 'Mac mini', protocol: 2, instance: 'run-a', replaces: 'run-a' };
  const settled = [];
  const first = hub.poll({ ...mac, received: [] });
  const exec = hub.start(runner, { action: 'exec', id: 'job-1', command: 'make install', root: runner.root, timeoutMs: 60_000 });
  exec.done.then((value) => settled.push(value), (error) => settled.push(error));
  const [{ op }] = (await first).ops;
  void exec.cancel();
  const { ops: [cancelOp] } = await hub.poll({ ...mac, received: [op] });
  hub.events('mac-1', [{ op: cancelOp.op, seq: 1, event: { type: 'result', requested: true, stopped: false } }]);
  for (let i = 0; i < 8; i++) await null;
  await clock.advance(2_000);
  assert.equal(settled.length, 1);
  assert.ok(settled[0] instanceof Error && !settled[0].notDelivered && /had no running command with this id/.test(settled[0].message), String(settled[0]?.message ?? JSON.stringify(settled[0])));
});

test('a cancel the Mac never received does not report "cancelled" (chaos repro)', async () => {
  const clock = handClock();
  const hub = createDeviceHub({ now: clock.now, timers: clock.timers, pollMs: 25_000 });
  const runner = { kind: 'device', device: { id: 'mac-1', name: 'Mac mini' }, root: '/Users/me/app' };
  const mac = { id: 'mac-1', name: 'Mac mini', protocol: 2, instance: 'run-a', replaces: 'run-a' };
  const settled = [];
  const first = hub.poll({ ...mac, received: [] });
  const exec = hub.start(runner, { action: 'exec', id: 'job-1', command: 'sleep 600', root: runner.root, timeoutMs: 900_000 });
  exec.done.then((value) => settled.push(value), (error) => settled.push(error));
  const [{ op }] = (await first).ops;
  hub.events('mac-1', [{ op, seq: 1, event: { type: 'started', pid: 7 } }]);
  void exec.cancel();
  // The answer carrying the cancel op is lost on the way back (a half-open connection: the Mac's
  // poll waits for its 35 s timeout before it polls again); meanwhile it keeps sending output.
  await hub.poll({ ...mac, received: [op] });
  for (let s = 1; s <= 30; s++) { await clock.advance(1_000); hub.events('mac-1', [{ op, seq: 1 + s, event: { type: 'output', text: '.' } }]); }
  for (let i = 0; i < 8; i++) await null;
  assert.deepEqual(settled, [], 'still running, and the Mac never saw the cancel');
  // The Mac polls again: the unconfirmed cancel op comes back, the Mac stops the job and says so.
  const { ops: [again] } = await hub.poll({ ...mac, received: [] });
  assert.equal(again.request.action, 'cancel');
  hub.events('mac-1', [{ op: again.op, seq: 1, event: { type: 'result', requested: true, stopped: true } }]);
  await clock.advance(300);
  hub.events('mac-1', [{ op, seq: 32, event: { type: 'result', status: 'cancelled', exitCode: -15 } }]);
  for (let i = 0; i < 8; i++) await null;
  assert.deepEqual(settled, [{ type: 'result', status: 'cancelled', exitCode: -15 }]);
});
