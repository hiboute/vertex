/**
 * Device runners: a computer you sign in from (Vertex for Mac) runs a session's
 * commands and file operations on its own disk. The device holds no port open:
 * it long-polls this host for operations and posts their events back, over the
 * same authenticated connection as any other client of this dsh. Each operation
 * is the worker protocol of worker.py (preflight, read, write, list, cancel,
 * exec), plus `pty`, `pty.input`, `pty.resize` and `pty.signal` for the
 * session's interactive terminal (pty.js), so tools, jobs and environments treat a device like an SSH runner.
 *
 * Delivery. An operation handed out in a poll answer moves from the queue to
 * the device's in-flight list. A device that speaks protocol 2 names the
 * operations it got (`received`) in its next poll, and any event for an
 * operation counts too; an operation it did not confirm is handed out again in
 * that next poll, and the Mac skips ids it already started. An older device
 * (no `protocol`) gets each operation at most once. At most MAX_EXEC_INFLIGHT
 * exec operations are out on a device at once (the Mac runs 16): the others
 * wait here, served round-robin by session, so one session cannot starve the
 * others. One answer carries at most about MAX_ANSWER_BYTES of requests (at
 * least one operation); the rest waits for the next poll.
 *
 * Failures say whether anything ran. An operation that never left the queue
 * (device offline, its own timer, a cancel before delivery) fails with
 * `notDelivered: true`, which the jobs store records as failed. One that was
 * handed out and never answered fails as uncertain: verify its effects.
 * Each Mac app launch polls with its own `instance`; a second app serving the
 * same device id is refused with 409 while the first one is still polling,
 * unless it names that instance as the one it `replaces` (its own previous loop).
 *
 * Deadlines. A queued operation waits at most its timeout plus 20 s. Once
 * handed out, an exec or a terminal must start within the Mac's own start
 * window (MacRunner.startWindow) plus START_MARGIN_MS, and from its `started`
 * event it has its timeout plus 20 s; any other operation has its timeout plus
 * 20 s from delivery. A Mac may report `{type:'queued', running, position}`
 * while an exec waits there for a command slot: the handle's `queued()` says so.
 *
 * Offline. Only requests from the device count as hearing from it (a poll or
 * an events post); a held poll counts while it is open. Queued operations fail
 * once the device has been silent ONLINE_MS. Handed-out ones fail after a
 * silence that depends on their kind: FOREGROUND_OFFLINE_MS for a tool call
 * (counted from the end of the last poll this host held, since a Mac whose
 * next poll is lost only retries after its 35 s request timeout),
 * BACKGROUND_OFFLINE_MS for a background job, PTY_OFFLINE_MS for a terminal
 * (which shows one "[Vertex: <name> is unreachable; waiting]" line meanwhile).
 * A tool call also fails DROPPED_MS after the device closed its poll without
 * polling again (an app that quit, a Mac put to sleep).
 *
 * Restarts. With a `store` (the process hub keeps devices.json next to the
 * jobs store's jobs.json), device records (name, instance, last seen, secret
 * digest) and background operations survive a restart of this host: the
 * Mac's events for a background job land on the restored operation, and the
 * jobs store claims it again with `adopt`. A tool call or a terminal cannot
 * reattach (its caller died): the Mac is answered `unknown` for it. For the
 * first BOOT_GRACE_MS after start, an operation for a device that has not
 * polled yet waits for its first poll instead of failing as offline.
 *
 * Device secret. Each Mac app keeps a random `secret` per server and device id
 * and sends it in every poll and events body. The first poll that carries one
 * (with an `instance`) for a device id stores its sha256 digest (never the
 * secret itself, and never in a listing); from then on a poll or events post
 * for that id must carry the same secret, compared timing-safe on digests,
 * else it is refused with 403 and `secretMismatch: true` before it touches the
 * device (no takeover, no sign of life, no events). A device first seen
 * without a secret (an older app) keeps working without one until a poll gives
 * it one (the upgrade); after that a request without a secret is refused too.
 * Events never set a secret. With a store the digest survives restarts; the
 * eviction of a full registry and the 7 day drop still forget it, and the next
 * poll with a secret is then trusted on first use again.
 */
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkDevice, oneRowPerMac } from '@local/vertex-kit/runners';

// The device checks live in the kit (kit/runners.js): environments names a Mac runner with them too.
export { checkDevice, oneRowPerMac };

const POLL_MS = 25_000;
const ONLINE_MS = 45_000;
const BOOT_GRACE_MS = 45_000;
// Silence after which a handed-out operation fails, by kind.
const FOREGROUND_OFFLINE_MS = 60_000;
const BACKGROUND_OFFLINE_MS = 30 * 60_000;
const PTY_OFFLINE_MS = 6 * 3600_000;
// A terminal says it is waiting after this much silence.
const PTY_NOTE_MS = 60_000;
// A tool call fails this long after the device closed its poll without a new one.
const DROPPED_MS = 30_000;
const SWEEP_MS = 5_000;
const CANCEL_MS = 10_000;
const CANCEL_GRACE_MS = 2_000;
// Network and poll latency on top of the Mac's start window.
const START_MARGIN_MS = 30_000;
const MAX_EXEC_INFLIGHT = 14;
const MAX_ANSWER_BYTES = 8 * 1024 * 1024;
const LAST_SEEN_SAVE_MS = 60_000;
const DEVICE_TTL_MS = 7 * 24 * 3600 * 1000;
const MAX_DEVICES = 20;
const MAX_QUEUE = 50;
const MAX_EVENTS = 1000;
const MAX_ACKS = 1000;
const MAX_BACKLOG = 2000;
const MAX_EVENT_TEXT = 64_000;
const ID = /^[a-zA-Z0-9_-]{1,100}$/;
const SECRET_MIN = 16;
const SECRET_MAX = 512;
const SECRET_MISMATCH = 'This device id belongs to another Vertex app.';
// The Mac a device id runs on: a hash of its hardware id (never the id itself), and which copy of
// Vertex polls (its bundle id: the release app, a CI or screenshot host, a debug build).
const MACHINE = /^[a-f0-9]{32,64}$/;
const APP = /^[A-Za-z0-9.-]{1,100}$/;
// A record without a machine hash (an app from before it was sent) named like a Mac that polls with
// one: dropped once unseen this long, as an earlier id of that Mac.
const STALE_NAME_MS = 3600_000;

/** The secret of a request, or null when it has none. Error texts never quote it. */
const readSecret = (value) => {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || value.length < SECRET_MIN || value.length > SECRET_MAX || /[\x00-\x20\x7f]/.test(value)) throw new Error(`Device secret must be ${SECRET_MIN} to ${SECRET_MAX} characters without spaces.`);
  return value;
};
const digest = (secret) => createHash('sha256').update(secret, 'utf8').digest();
const mismatch = () => Object.assign(new Error(SECRET_MISMATCH), { status: 403, secretMismatch: true });

const text = (value, key, max) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f]/.test(value)) throw new Error(`${key} must be nonempty text of at most ${max} characters.`);
  return value.trim();
};

/** An error that is certain nothing ran: safe to retry, recorded as failed. */
const notDelivered = (message) => Object.assign(new Error(message), { notDelivered: true });

/** "45 s", "2 min", "3 h". */
const span = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 90) return `${s} s`;
  if (s < 90 * 60) return `${Math.round(s / 60)} min`;
  return `${Math.round(s / 3600)} h`;
};

/** MacRunner.startWindow: how long after receipt the Mac still starts an op. */
const macStartWindow = (request) => (request.action === 'pty' ? 30_000 : Math.min(Math.max(0, request.timeoutMs ?? 120_000), 7 * 86_400_000) + 20_000);

/**
 * A JSON file store for the hub: read once, written atomically (temp file, rename), 0600 in a 0700
 * folder; writes are coalesced so at most one runs at a time and the last state always lands.
 * @param file - the path, or a function giving it (resolved at first use).
 */
export function fileStore(file) {
  let path = null, writing = null, pending = null;
  const where = () => (path ??= typeof file === 'function' ? file() : file);
  const kick = () => {
    if (writing || pending === null) return;
    const body = pending;
    pending = null;
    writing = (async () => {
      const target = where();
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      const temp = `${target}.${process.pid}.tmp`;
      await writeFile(temp, body, { mode: 0o600 });
      await rename(temp, target);
    })().catch(() => { /* the next save tries again */ }).finally(() => { writing = null; kick(); });
  };
  return {
    load() {
      try { return JSON.parse(readFileSync(where(), 'utf8')); } catch (error) { if (error.code !== 'ENOENT') console.warn(`runtime-tools: ignoring an unreadable device store: ${error.message}`); return null; }
    },
    save(data) { pending = JSON.stringify(data); kick(); },
    async flush() { while (writing || pending !== null) { kick(); await writing; } },
  };
}

/**
 * @param now - clock in ms (tests pass a fake one).
 * @param pollMs - how long a poll waits for work.
 * @param timers - { setTimeout, clearTimeout } (tests pass fake ones).
 * @param store - { load(), save(data) } keeping devices and background operations across restarts.
 * @param bootGraceMs - how long after start an op waits for a device that has not polled yet.
 */
export function createDeviceHub({ now = Date.now, pollMs = POLL_MS, timers = globalThis, store = null, bootGraceMs = store ? BOOT_GRACE_MS : 0 } = {}) {
  const devices = new Map(), ops = new Map();
  // Restored background ops, by op id, until the jobs store claims them (adopt).
  const orphans = new Map();
  const bootAt = now();
  // sha256 of each device's secret, keyed by its record: a dropped record takes its digest with it,
  // and no listing or spread of a record can reach it.
  const secrets = new WeakMap();
  // Secret digests of ids dropped by `retire`, by id: { digest, lastSeen }. Dropping a picker row must
  // not free its id: a poll for it must still carry the same secret until the id would have expired
  // anyway (DEVICE_TTL_MS after it was last seen, as `prune` does with a whole record).
  const retired = new Map();
  const MAX_RETIRED = 200;
  /** Refuses a request for a device with a secret unless it carries the same one. */
  const checkSecret = (device, secret) => {
    const stored = secrets.get(device);
    if (!stored) return;
    if (secret === null || !timingSafeEqual(digest(secret), stored)) throw mismatch();
  };
  const later = (fn, ms) => timers.setTimeout(fn, ms);
  const clear = (timer) => { if (timer !== undefined && timer !== null) timers.clearTimeout(timer); };
  const online = (device) => Boolean(device && (device.waiter || now() - device.lastSeen < ONLINE_MS));
  const busy = (device) => Boolean(device.waiter || device.queue.length || device.inflight.size || [...ops.values()].some((op) => op.deviceId === device.id));
  /** The device's silence, counted from this host's start at the earliest (it could not reach a stopped host). */
  const silence = (device) => now() - Math.max(device?.lastSeen ?? 0, bootAt);
  const booting = () => now() - bootAt < bootGraceMs;
  const restartText = (name) => `The harness restarted ${Math.round((now() - bootAt) / 1000)} s ago; ${name} has not reconnected yet. Retry in a few seconds.`;
  const silentText = (name, device, what) => `${name} has not been heard from for ${span(silence(device))} (asleep, offline or Vertex closed); wake it or open Vertex. ${what}`;

  // ----- persistence -----
  let loaded = !store, loading = false, savedAt = -Infinity;
  const snapshot = () => ({
    version: 1,
    devices: [...devices.values()].filter((d) => !d.placeholder).map((d) => ({ id: d.id, name: d.name, roots: d.roots ?? [], folders: d.folders ?? [], platform: d.platform, machine: d.machine ?? null, app: d.app ?? null, primary: d.primary === true, lastSeen: d.lastSeen, instance: d.instance ?? null, protocol: d.protocol ?? 1, secret: secrets.get(d)?.toString('hex') ?? null })),
    retired: [...retired.entries()].map(([id, r]) => ({ id, secret: r.digest.toString('hex'), lastSeen: r.lastSeen })),
    ops: [...ops.values()].filter((op) => op.persist).map((op) => ({ opId: op.id, deviceId: op.deviceId, name: op.name, request: op.brief, kind: op.kind, session: op.session, lastSeq: op.lastSeq, delivered: op.delivered, acked: op.acked, started: op.started, instance: device(op)?.inflight.get(op.id)?.instance ?? null, deadlineAt: op.deadlineAt })),
  });
  const device = (op) => devices.get(op.deviceId);
  const save = () => { if (!store || !loaded || loading) return; savedAt = now(); try { store.save(snapshot()); } catch { /* best effort */ } };
  const saveSoon = () => { if (now() - savedAt >= LAST_SEEN_SAVE_MS) save(); };
  const load = () => {
    if (loaded) return;
    loaded = true;
    loading = true;
    let data = null;
    try { data = store.load(); } catch { data = null; }
    for (const d of Array.isArray(data?.devices) ? data.devices : []) {
      if (typeof d?.id !== 'string' || !ID.test(d.id) || devices.has(d.id) || devices.size >= MAX_DEVICES) continue;
      const record = { id: d.id, name: typeof d.name === 'string' ? d.name.slice(0, 80) : 'Mac', roots: Array.isArray(d.roots) ? d.roots : [], folders: Array.isArray(d.folders) ? d.folders : [], platform: typeof d.platform === 'string' ? d.platform : undefined, machine: typeof d.machine === 'string' && MACHINE.test(d.machine) ? d.machine : null, app: typeof d.app === 'string' && APP.test(d.app) ? d.app : null, primary: d.primary === true, lastSeen: Number.isFinite(d.lastSeen) ? d.lastSeen : 0, instance: typeof d.instance === 'string' ? d.instance : null, protocol: d.protocol === 2 ? 2 : 1, queue: [], inflight: new Map(), waiter: null };
      if (typeof d.secret === 'string' && /^[0-9a-f]{64}$/.test(d.secret)) secrets.set(record, Buffer.from(d.secret, 'hex'));
      devices.set(record.id, record);
    }
    for (const r of Array.isArray(data?.retired) ? data.retired.slice(-MAX_RETIRED) : []) {
      if (typeof r?.id === 'string' && ID.test(r.id) && !devices.has(r.id) && typeof r.secret === 'string' && /^[0-9a-f]{64}$/.test(r.secret) && Number.isFinite(r.lastSeen)) retired.set(r.id, { digest: Buffer.from(r.secret, 'hex'), lastSeen: r.lastSeen });
    }
    for (const o of Array.isArray(data?.ops) ? data.ops : []) {
      const dev = devices.get(o?.deviceId);
      if (!dev || typeof o.opId !== 'string' || !ID.test(o.opId.replace(/-/g, '_')) || ops.has(o.opId) || !o.request || typeof o.request !== 'object') continue;
      try { orphans.set(o.opId, restore(dev, o)); } catch { /* a malformed record is skipped */ }
    }
    loading = false;
    if (data) save();
    schedule();
  };

  // Ids of old installs, reset apps and test clients go away after a week unseen.
  // A placeholder (asked for during the boot grace, never polled) goes once nothing waits for it.
  const prune = () => {
    for (const d of [...devices.values()]) if ((d.placeholder || now() - d.lastSeen > DEVICE_TTL_MS) && !busy(d)) devices.delete(d.id);
    for (const [id, r] of [...retired]) if (now() - r.lastSeen > DEVICE_TTL_MS) retired.delete(id);
  };
  // A full registry gives the place of its least recently seen idle, offline device.
  const makeRoom = () => {
    prune();
    if (devices.size < MAX_DEVICES) return true;
    // A device with a secret goes last: dropping it lets anyone claim its id with a new secret.
    let oldest = null;
    const before = (a, b) => (secrets.has(a) !== secrets.has(b) ? !secrets.has(a) : a.lastSeen < b.lastSeen);
    for (const d of devices.values()) if (!online(d) && !busy(d) && (!oldest || before(d, oldest))) oldest = d;
    if (oldest) devices.delete(oldest.id);
    return Boolean(oldest);
  };

  /**
   * Earlier ids of the Mac `dev` polls from, dropped once idle and offline: the same copy of Vertex
   * on the same Mac under another id (Reset runner id, preferences reset), and records from apps that
   * sent no machine hash, named like it and unseen for STALE_NAME_MS. Another copy of Vertex on that
   * Mac (a CI or debug build) keeps its own id: macs() lists it on the Mac's one row.
   */
  const retire = (dev) => {
    if (!dev.machine) return false;
    let dropped = false;
    for (const d of [...devices.values()]) {
      if (d === dev || d.placeholder || online(d) || busy(d)) continue;
      const earlier = d.machine ? d.machine === dev.machine && (d.app ?? null) === (dev.app ?? null) : d.name === dev.name && now() - d.lastSeen > STALE_NAME_MS;
      if (!earlier) continue;
      // Its secret stays bound to its id: nobody can claim the id because its row was dropped.
      const stored = secrets.get(d);
      if (stored) {
        retired.set(d.id, { digest: stored, lastSeen: d.lastSeen });
        while (retired.size > MAX_RETIRED) retired.delete(retired.keys().next().value);
      }
      devices.delete(d.id); dropped = true;
    }
    return dropped;
  };

  // Every few seconds while work is pending: fail the operations of devices that went away.
  let sweeper = null;
  const sweep = () => {
    load();
    clear(sweeper); sweeper = null;
    for (const op of [...ops.values()]) {
      const dev = device(op);
      if (op.delivered) {
        if (dev?.waiter) continue;
        // A tool call counts from the end of the last poll this host held (a lost next poll
        // costs the Mac its 35 s request timeout), anything else from the last request.
        const quiet = op.kind === 'foreground' ? now() - Math.max(dev?.lastSeen ?? 0, dev?.heldUntil ?? 0, bootAt) : silence(dev);
        if (op.kind === 'pty' && quiet >= PTY_NOTE_MS && !op.noted) {
          op.noted = true;
          op.emit({ type: 'output', base64: Buffer.from(`\r\n[Vertex: ${op.name} is unreachable; waiting]\r\n`).toString('base64') });
        }
        const limit = op.kind === 'pty' ? PTY_OFFLINE_MS : op.kind === 'background' ? BACKGROUND_OFFLINE_MS : FOREGROUND_OFFLINE_MS;
        const dropped = op.kind === 'foreground' && dev?.droppedAt != null && now() - dev.droppedAt >= DROPPED_MS;
        if (dev && quiet < limit && !dropped) continue;
        op.settle(null, new Error(silentText(op.name, dev, `The ${op.long ? 'command' : 'operation'} may still have run; verify its effects.`)));
      } else if (!online(dev)) {
        // Right after a restart, a device that has not polled yet gets its chance first.
        if (dev && !dev.polledSinceBoot && booting()) continue;
        op.settle(null, notDelivered(dev && !dev.polledSinceBoot && now() - bootAt < BOOT_GRACE_MS + SWEEP_MS * 2 && bootGraceMs ? restartText(op.name) : silentText(op.name, dev, 'Nothing ran.')));
      }
    }
    schedule();
  };
  const schedule = () => {
    if (sweeper || ops.size === 0) return;
    sweeper = later(sweep, SWEEP_MS);
    sweeper?.unref?.();
  };

  /** The device confirmed it has this operation (`received`, or an event for it). */
  const ack = (dev, opId) => {
    const flight = dev.inflight.get(opId);
    if (!flight || flight.acked) return;
    flight.acked = true;
    flight.restored = false;
    // Cancelled while unconfirmed: the Mac has it after all, so the cancel op goes out.
    flight.withheld?.(true);
    const op = ops.get(opId);
    if (op && !op.acked) { op.acked = true; if (op.persist) save(); try { op.onAcked(); } catch { /* an observer must not stop delivery */ } }
  };

  // Restored flights have no request: the op's own brief says what it is.
  const execOut = (dev) => { let n = 0; for (const flight of dev.inflight.values()) if (ops.get(flight.op)?.brief.action === 'exec') n++; return n; };

  /**
   * What one answer carries: the unconfirmed ops first, then queued ones in order; exec ops only
   * while fewer than MAX_EXEC_INFLIGHT are out, picked round-robin by session; at most about
   * MAX_ANSWER_BYTES in all, and never nothing when something can go.
   */
  const answerFor = (dev, again) => {
    const out = [];
    let bytes = 0;
    const fits = (item) => { const size = ops.get(item.op)?.size ?? 1024; if (out.length && bytes + size > MAX_ANSWER_BYTES) return false; bytes += size; return true; };
    for (const item of again) { if (!fits(item)) break; out.push(item); }
    // Exec ops that may go, round-robin by session from the one after the last served.
    let slots = MAX_EXEC_INFLIGHT - execOut(dev);
    const chosen = new Set();
    if (slots > 0) {
      const bySession = new Map();
      for (const item of dev.queue) if (item.request.action === 'exec') { const key = ops.get(item.op)?.session ?? ''; if (!bySession.has(key)) bySession.set(key, []); bySession.get(key).push(item); }
      const order = [...bySession.keys()];
      const at = order.indexOf(dev.lastSession);
      const turn = at >= 0 ? [...order.slice(at + 1), ...order.slice(0, at + 1)] : order;
      for (let round = 0; slots > 0 && chosen.size < dev.queue.length; round++) {
        let any = false;
        for (const key of turn) { const item = bySession.get(key)[round]; if (item && slots > 0) { chosen.add(item); slots--; any = true; } }
        if (!any) break;
      }
    }
    const rest = [];
    let full = out.length < again.length;
    for (const item of dev.queue) {
      const go = item.request.action !== 'exec' || chosen.has(item);
      if (go && !full && fits(item)) {
        out.push(item);
        if (item.request.action === 'exec') dev.lastSession = ops.get(item.op)?.session ?? '';
      } else { if (go) full = true; rest.push(item); }
    }
    dev.queue = rest;
    return out;
  };

  /** A poll answer: its operations move to the in-flight list until the device confirms them. */
  const handOut = (dev, list) => {
    const at = now();
    for (const item of list) {
      const op = ops.get(item.op);
      if (!op) continue;
      if (!op.delivered) { op.delivered = true; op.arm(op.long ? macStartWindow(op.brief) + START_MARGIN_MS : op.timeoutMs + 20_000); if (op.persist) save(); op.onDelivered(); }
      dev.inflight.set(item.op, { op: item.op, request: item.request, deliveredAt: at, acked: dev.inflight.get(item.op)?.acked ?? false, instance: dev.instance });
    }
    return { ops: list, protocol: 2 };
  };

  const deliver = (dev) => {
    if (!dev?.waiter || dev.queue.length === 0) return;
    const list = answerFor(dev, []);
    if (!list.length) return;
    const { resolve } = dev.waiter;
    dev.waiter = null;
    dev.heldUntil = now();
    resolve(handOut(dev, list));
  };

  /** A device asks for work: answers queued operations, else waits up to pollMs. */
  const poll = (input, signal) => {
    load();
    const id = input?.id;
    if (typeof id !== 'string' || !ID.test(id)) throw new Error('Device id must be 1–100 letters, digits, - or _.');
    const instance = input.instance ?? null;
    if (instance !== null && (typeof instance !== 'string' || !ID.test(instance))) throw new Error('Runner instance must be 1–100 letters, digits, - or _.');
    const replaces = typeof input.replaces === 'string' && ID.test(input.replaces) ? input.replaces : null;
    const name = text(input.name ?? 'Mac', 'Device name', 80);
    const secret = readSecret(input.secret);
    // A device unseen for a week is dropped here too, with its secret.
    prune();
    let dev = devices.get(id);
    // Before anything else: a request with the wrong secret must not take over, nor count as seen.
    if (dev) checkSecret(dev, secret);
    let changed = false;
    // A retired id (or a placeholder made for it after a restart): only the app holding its secret
    // gets it back, with that secret.
    const kept = dev && secrets.has(dev) ? null : retired.get(id);
    if (kept && now() - kept.lastSeen > DEVICE_TTL_MS) retired.delete(id);
    else if (kept && (secret === null || !timingSafeEqual(digest(secret), kept.digest))) throw mismatch();
    if (!dev) {
      if (!makeRoom()) throw new Error('Too many devices are registered on this harness.');
      dev = { id, queue: [], inflight: new Map(), waiter: null, instance, lastSeen: now() };
      devices.set(id, dev);
      changed = true;
    } else if (dev.placeholder) {
      // Ops queued for it right after a restart, before it polled: this is its first poll.
      dev.placeholder = false; dev.instance = instance; changed = true;
    } else if (instance !== dev.instance) {
      // Another app launch: refused while the current one is still polling, else it takes over.
      // The app's own next loop names the instance it replaces and takes over at once.
      const own = replaces !== null && replaces === dev.instance;
      if (!own && dev.waiter && dev.waiter.instance === dev.instance && now() - dev.lastSeen < ONLINE_MS) {
        throw Object.assign(new Error('Another Vertex app is serving this device.'), { status: 409, conflict: true });
      }
      // The replaced loop's held poll ends empty, and the new instance is set first, so the ops
      // queued behind the ones settled here go to the new loop, not the old one.
      const held = dev.waiter;
      dev.waiter = null;
      dev.instance = instance;
      held?.resolve?.({ ops: [], protocol: 2 });
      for (const opId of [...dev.inflight.keys()]) {
        const op = ops.get(opId);
        op?.settle(null, new Error(`${op.name} restarted its runner while running this; verify its effects.`));
        dev.inflight.delete(opId);
      }
      changed = true;
    }
    if (retired.has(id)) { if (!secrets.has(dev)) secrets.set(dev, retired.get(id).digest); retired.delete(id); changed = true; }
    // Trust on first use: the first secret a device id is given is the one it keeps, taken only
    // from a poll that names its `instance`. An instance-less poll is never refused with 409 while
    // an old app (no instance either) is polling, so its secret could lock that app out: on a
    // record with no secret yet, such a poll counts as carrying none.
    if (secret !== null && instance !== null && !secrets.has(dev)) { secrets.set(dev, digest(secret)); changed = true; }
    if (dev.name !== name) changed = true;
    dev.name = name;
    dev.roots = Array.isArray(input.roots) ? input.roots.filter((r) => typeof r === 'string' && r.startsWith('/') && r.length <= 1024).slice(0, 20) : [];
    dev.platform = typeof input.platform === 'string' ? input.platform.slice(0, 40) : undefined;
    // Folders the Mac suggests for a new session (its git repositories, recent folders).
    dev.folders = Array.isArray(input.folders) ? input.folders.filter((r) => typeof r === 'string' && r.startsWith('/') && r.length <= 1024 && !/[\x00-\x1f]/.test(r)).slice(0, 200) : [];
    const machine = typeof input.machine === 'string' && MACHINE.test(input.machine) ? input.machine : null;
    const app = typeof input.app === 'string' && APP.test(input.app) ? input.app : null;
    if ((dev.machine ?? null) !== machine || (dev.app ?? null) !== app || (dev.primary === true) !== (input.primary === true)) changed = true;
    dev.machine = machine; dev.app = app; dev.primary = input.primary === true;
    dev.protocol = input.protocol === 2 ? 2 : 1;
    dev.lastSeen = now();
    if (retire(dev)) changed = true;
    dev.droppedAt = null;
    dev.polledSinceBoot = true;
    for (const op of ops.values()) if (op.deviceId === id) op.noted = false;
    if (Array.isArray(input.received)) {
      for (const opId of input.received.slice(0, MAX_ACKS)) if (typeof opId === 'string') ack(dev, opId);
    }
    // A second poll from the same app replaces the first (a reconnect).
    if (dev.waiter) { const { resolve } = dev.waiter; dev.waiter = null; resolve({ ops: [], protocol: 2 }); }
    // Ops cancelled after they were handed out to this app and before it confirmed them: a protocol 2
    // app names in this poll every op it got from its previous answers, so one not named never
    // reached it (it is not handed out again; nothing ran). One it names goes on to the cancel op,
    // queued now, so it goes out in this answer.
    for (const flight of [...dev.inflight.values()]) if (flight.withheld && flight.instance === instance) flight.withheld(flight.acked);
    // Restored after a restart of this host without the Mac's confirmation: not named now, it most
    // likely never reached the Mac, but the confirmation may have been lost with the old process.
    for (const flight of [...dev.inflight.values()]) {
      if (!flight.restored || flight.instance !== instance || dev.protocol !== 2) continue;
      flight.restored = false;
      if (!flight.acked) ops.get(flight.op)?.settle(null, new Error(`The harness restarted right after handing this to ${name}, which has not confirmed it; it most likely did not start. Verify before retrying.`));
    }
    if (changed) save(); else saveSoon();
    // The client is already gone: nothing to hand out, nobody to wait for.
    if (signal?.aborted) return Promise.resolve({ ops: [], protocol: 2 });
    // What this app was handed and did not confirm goes out again, first.
    const again = dev.protocol === 2
      ? [...dev.inflight.values()].filter((flight) => !flight.acked && !flight.withheld && !flight.restored && flight.instance === instance && flight.request).map(({ op, request }) => ({ op, request }))
      : [];
    const list = again.length || dev.queue.length ? answerFor(dev, again) : [];
    if (list.length) return Promise.resolve(handOut(dev, list));
    const holder = dev;
    return new Promise((resolve) => {
      let timer = null;
      const end = (value) => { clear(timer); signal?.removeEventListener('abort', onAbort); if (holder.waiter === waiter) holder.waiter = null; resolve(value); };
      // The client dropped the request: not an answer the device got, so not a sign of life.
      const onAbort = () => { if (holder.waiter === waiter) holder.droppedAt = now(); end({ ops: [], protocol: 2 }); };
      // Only requests from the device count as hearing from it: the end of this wait does not.
      // It does tell when the device should poll again: a tool call's silence counts from there.
      const onTimeout = () => { if (holder.waiter === waiter) holder.heldUntil = now(); end({ ops: [], protocol: 2 }); };
      const waiter = { instance, resolve: end };
      holder.waiter = waiter;
      timer = later(onTimeout, pollMs);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  };

  /** A device reports events of operations it was handed; `unknown` lists ids this host no longer has. */
  const events = (deviceId, list, { secret } = {}) => {
    load();
    const given = readSecret(secret);
    const dev = typeof deviceId === 'string' ? devices.get(deviceId) : undefined;
    if (!dev) throw new Error('Unknown device; poll first.');
    checkSecret(dev, given);
    dev.lastSeen = now();
    for (const op of ops.values()) if (op.deviceId === deviceId) op.noted = false;
    if (!Array.isArray(list)) throw new Error(`Events must be a list of at most ${MAX_EVENTS}.`);
    let accepted = 0, persisted = false;
    const unknown = new Set();
    for (const item of list.slice(0, MAX_EVENTS)) {
      const opId = item?.op;
      const op = typeof opId === 'string' ? ops.get(opId) : undefined;
      if (!op || op.deviceId !== deviceId) { if (typeof opId === 'string' && opId.length <= 100) unknown.add(opId); continue; }
      if (!item.event || typeof item.event !== 'object' || Array.isArray(item.event)) continue;
      // A batch posted again after a lost answer must not repeat output.
      if (Number.isInteger(item.seq)) { if (item.seq <= op.lastSeq) continue; op.lastSeq = item.seq; if (op.persist) persisted = true; }
      ack(dev, opId);
      const event = { ...item.event };
      if (typeof event.text === 'string' && event.text.length > MAX_EVENT_TEXT) event.text = event.text.slice(0, MAX_EVENT_TEXT);
      accepted++;
      // An exec or a terminal that started has its own timeout from now on.
      if (event.type === 'started' && op.long && !op.started) { op.started = true; op.queued = null; op.arm(op.timeoutMs + 20_000); persisted = persisted || op.persist; }
      if (event.type === 'queued' && !op.started) op.queued = { running: Number.isInteger(event.running) ? event.running : null, position: Number.isInteger(event.position) ? event.position : null, at: now() };
      op.emit(event);
      if (event.type === 'result' || event.type === 'error') op.settle(event);
    }
    // A background job's lastSeq is saved with each post: after a restart, it is what keeps a
    // batch the Mac posts again from repeating output.
    if (persisted) save(); else saveSoon();
    return { accepted, unknown: [...unknown] };
  };

  const list = () => { load(); prune(); return [...devices.values()].filter((d) => !d.placeholder).map(({ id, name, roots, folders = [], platform, lastSeen }) => ({ id, name, roots, folders, platform, online: online(devices.get(id)), lastSeen: lastSeen ? new Date(lastSeen).toISOString() : null })); };
  /** One row per Mac for pickers: see `oneRowPerMac`. */
  const macs = () => {
    const rows = list();
    return oneRowPerMac(rows.map((row) => { const d = devices.get(row.id); return { ...row, machine: d?.machine ?? null, primary: d?.primary === true }; }))
      .map(({ machine, primary, ...row }) => row);
  };

  /**
   * One operation's state and promise: used by start (a new op), restore (from the store) and adopt.
   * Returns the handle { id, opId, done, cancel, queued, lastSeq }.
   */
  const makeOp = ({ dev, runner, name, request, opId = randomUUID(), kind, session = null, persist = false, onEvent = () => {}, onDelivered = () => {}, onAcked = () => {}, signal }) => {
    const id = request.id;
    const long = request.action === 'exec' || request.action === 'pty';
    let ended = false, cancelling = false, op = null, timer = null, listener = onEvent;
    let resolveDone, rejectDone;
    const done = new Promise((resolve, reject) => { resolveDone = resolve; rejectDone = reject; });
    done.catch(() => {});
    const backlog = [];
    const settle = (event, error) => {
      if (ended) return;
      ended = true; clear(timer); op.extra.forEach(clear); ops.delete(opId); signal?.removeEventListener('abort', onAbort);
      op.onEnd?.();
      const queued = dev.queue.findIndex((item) => item.op === opId);
      if (queued >= 0) dev.queue.splice(queued, 1);
      dev.inflight.delete(opId);
      if (persist) save();
      if (error) rejectDone(error);
      else if (event.type === 'error') rejectDone(Object.assign(new Error(event.error ?? 'The device reported an error.'), event.notDelivered === true ? { notDelivered: true } : {}));
      else resolveDone(event);
      // A command slot may have freed: a waiting poll takes the next queued exec.
      deliver(dev);
    };
    // Queued: the timer bounds the wait for delivery. Handed out: it restarts as the result deadline.
    const arm = (ms) => {
      clear(timer);
      op.deadlineAt = now() + ms;
      timer = later(() => (op.delivered
        ? settle(null, new Error(`${name} did not confirm a result in time. Verify its effects before retrying.`))
        : settle(null, notDelivered(!dev.polledSinceBoot && bootGraceMs && now() - bootAt < BOOT_GRACE_MS * 4 ? restartText(name) : `${name} did not pick this up in time; nothing ran.`))), Math.max(1, ms));
    };
    const onAbort = () => { void cancel(); };
    const brief = { action: request.action, id, root: request.root, timeoutMs: request.timeoutMs };
    op = {
      id: opId, deviceId: dev.id, name, kind, session, persist, long, brief, timeoutMs: request.timeoutMs ?? 120_000,
      size: request.action === 'write' || request.base64 || request.content ? JSON.stringify(request).length + 64 : 1024,
      onDelivered, onAcked, acked: false, delivered: false, started: false, lastSeq: 0, extra: [], queued: null, noted: false, deadlineAt: null,
      settle, arm,
      emit: (event) => { if (listener) { try { listener(event); } catch { /* an observer must not stop delivery */ } } else if (backlog.length < MAX_BACKLOG) backlog.push(event); },
    };
    const cancel = async () => {
      if (ended || cancelling || !op) return false;
      cancelling = true;
      // Still queued: take it back; nothing reaches the Mac.
      if (!op.delivered) {
        if (long) op.settle({ type: 'result', status: 'cancelled', exitCode: null, notDelivered: true });
        else op.settle(null, notDelivered(`Operation cancelled before ${name} received it; nothing ran.`));
        return true;
      }
      if (!long) {
        op.settle(null, new Error(`Cancel requested after ${name} received this operation; it may already have run. Verify its effects.`));
        return true;
      }
      // Handed out to a protocol 2 app that has not confirmed it (its answer may be lost): it is not
      // handed out again, and the app's next poll says whether it got it (see poll). Until then
      // the op's own deadline, a takeover and the offline sweep still end it, as uncertain.
      const flight = dev.inflight.get(opId);
      if (dev.protocol === 2 && flight && !flight.acked && !flight.restored && online(dev)) {
        return new Promise((resolve) => {
          op.onEnd = () => resolve(false);
          flight.withheld = (had) => {
            flight.withheld = null;
            if (ended) return resolve(false);
            if (had) return resolve(confirmStop());
            resolve(true);
            op.settle({ type: 'result', status: 'cancelled', exitCode: null, notDelivered: true });
          };
        });
      }
      return confirmStop();
    };
    /** A delivered exec or pty the Mac has (or may have): one cancel op. */
    const confirmStop = async () => {
      // Handed out: one cancel operation. The original op's own final event, whenever it comes,
      // settles it with its true status; the timers below only cover a final that never comes.
      // A protocol 2 Mac answers the cancel with `stopped`: true when it found a running job or
      // terminal with this id and signalled it (its own final event follows), false when nothing
      // with this id was running (it had ended, or never started there).
      const cancelled = () => op.settle({ type: 'result', status: 'cancelled', exitCode: null });
      const uncertain = (message) => () => op.settle(null, new Error(message));
      const unconfirmed = uncertain(`${name} could not confirm the stop; it may still be running. Verify its effects.`);
      let sent = false, failed = false, answer = null, fallback = null;
      const stop = start(runner ?? { device: { id: dev.id, name } }, { action: 'cancel', id, root: request.root, timeoutMs: 15_000 }, {
        onDelivered: () => { sent = true; },
        // Armed once the Mac confirms it has the cancel op, not when it is handed out: an answer
        // lost on the way leaves the cancel op to redelivery, its own deadline and the offline sweep.
        onAcked: () => { if (!ended) { fallback = later(uncertain(`${name} did not answer the cancel in time; it may still be running. Verify its effects.`), CANCEL_MS); op.extra.push(fallback); } },
      });
      try { answer = await stop.done; } catch { failed = true; }
      if (ended) return true;
      clear(fallback);
      if (failed) { unconfirmed(); return sent; }
      if (answer?.stopped === true) op.extra.push(later(cancelled, CANCEL_MS));
      else if (answer?.stopped === false) op.extra.push(later(uncertain(`Cancel requested, but ${name} had no running command with this id; verify its effects.`), CANCEL_GRACE_MS));
      // Legacy: a Mac whose answer has no `stopped` (before this field) keeps the old behaviour,
      // cancelled shortly after its answer unless its own final event comes first.
      else op.extra.push(later(cancelled, CANCEL_GRACE_MS));
      return true;
    };
    ops.set(opId, op);
    signal?.addEventListener('abort', onAbort, { once: true });
    const handle = {
      id, opId, done, cancel,
      /** The Mac's last word while the op waits there for a command slot, or null. */
      queued: () => (op.queued ? { ...op.queued } : null),
      lastSeq: () => op.lastSeq,
      /** Restored ops: start receiving events (those that came first are replayed). */
      listen: (fn) => { listener = fn; for (const event of backlog.splice(0)) op.emit(event); },
    };
    return { op, handle, ended: () => ended };
  };

  /**
   * A background op from the store: in flight again on its device. One the store saw only queued
   * may still have been handed out just before the restart (the write of that was lost): it counts
   * as handed out and unconfirmed, so the device's next poll decides (see poll).
   */
  const restore = (dev, saved) => {
    const request = { action: saved.request.action, id: saved.request.id, root: saved.request.root, timeoutMs: saved.request.timeoutMs };
    const { op, handle } = makeOp({ dev, name: typeof saved.name === 'string' ? saved.name : dev.name, request, opId: saved.opId, kind: ['background', 'foreground', 'pty'].includes(saved.kind) ? saved.kind : 'background', session: saved.session ?? null, persist: true, onEvent: null });
    op.lastSeq = Number.isInteger(saved.lastSeq) ? saved.lastSeq : 0;
    op.acked = saved.acked === true;
    op.started = saved.started === true;
    op.delivered = true;
    if (!saved.delivered) op.acked = false;
    dev.inflight.set(op.id, { op: op.id, request: null, deliveredAt: now(), acked: op.acked, restored: !op.acked, instance: typeof saved.instance === 'string' ? saved.instance : dev.instance });
    op.arm(Number.isFinite(saved.deadlineAt) ? Math.max(saved.deadlineAt - now(), 30_000) : op.timeoutMs + 20_000);
    return handle;
  };

  /**
   * The jobs store takes back a background op after a restart: the restored op (events that came
   * first are replayed), else one rebuilt from its own record, else null (it is gone).
   * @param record - { deviceId, name, request: {action, id, root, timeoutMs}, lastSeq, session, deadlineAt }
   */
  const adopt = (opId, { onEvent = () => {}, record } = {}) => {
    load();
    const restored = orphans.get(opId);
    if (restored) { orphans.delete(opId); restored.listen(onEvent); return restored; }
    if (ops.has(opId) || !record?.request) return null;
    const dev = devices.get(record.deviceId);
    if (!dev) return null;
    const handle = restore(dev, { ...record, opId, delivered: true, acked: true, kind: 'background' });
    orphans.delete(opId);
    handle.listen(onEvent);
    schedule();
    return handle;
  };

  /** Same shape as runner.startOperation: { id, done, cancel }, plus opId, queued() and lastSeq(). */
  const start = (runner, request, { onEvent = () => {}, signal, onDelivered = () => {}, onAcked = () => {}, background = false, session = null } = {}) => {
    load();
    let dev = devices.get(runner.device?.id);
    const name = runner.device?.name ?? dev?.name ?? 'The Mac';
    const fail = (error) => { const done = Promise.reject(error); done.catch(() => {}); return { id: request.id, opId: null, done, cancel: async () => false, queued: () => null, lastSeq: () => 0 }; };
    // Right after a restart a device may not have polled yet: its ops wait for that first poll.
    const waiting = booting() && !dev?.polledSinceBoot;
    if (!online(dev) && !waiting) return fail(notDelivered(dev && !dev.placeholder ? silentText(name, dev, 'Open Vertex on it, signed in to this harness, then try again; nothing ran.') : `${name} is offline. Open Vertex on it, signed in to this harness, then try again.`));
    if (!dev) {
      if (typeof runner.device?.id !== 'string' || !ID.test(runner.device.id) || !makeRoom()) return fail(notDelivered(`${name} is offline. Open Vertex on it, signed in to this harness, then try again.`));
      dev = { id: runner.device.id, name, queue: [], inflight: new Map(), waiter: null, instance: null, lastSeen: 0, placeholder: true };
      devices.set(dev.id, dev);
    }
    if (dev.queue.length >= MAX_QUEUE) return fail(notDelivered(`${name} already has ${dev.queue.length} operations waiting to be handed out (at most ${MAX_QUEUE}); wait for some to finish, or stop a job with remote_job (action cancel). Nothing ran.`));
    const kind = request.action === 'pty' ? 'pty' : background ? 'background' : 'foreground';
    const { op, handle } = makeOp({ dev, runner, name, request, kind, session, persist: kind === 'background', onEvent, onDelivered, onAcked, signal });
    op.arm(op.timeoutMs + 20_000);
    dev.queue.push({ op: op.id, request });
    if (op.persist) save();
    deliver(dev);
    schedule();
    return handle;
  };

  return { poll, events, list, macs, start, adopt, sweep, booting: () => Boolean(store) && booting(), online: (deviceId) => { load(); return online(devices.get(deviceId)); }, flush: async () => { await store?.flush?.(); } };
}

/** The process hub: environments and runtime-tools share it through runner.js. Its store sits next to jobs.json. */
export const deviceHub = createDeviceHub({ store: fileStore(() => join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'runtime-tools', 'devices.json')) });
