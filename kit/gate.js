/**
 * kit/gate.js: what a plugin's own program asks the harness.
 *
 * A plugin's program (its `service`, started by the gate beside the harness)
 * is not the harness: it holds no session, no secret of the gate and no way
 * into a person's dsh. What it needs of the harness it asks for, over a unix
 * socket the gate serves in the program's own folder and names in
 * VERTEX_GATE_SOCKET. The socket is who asks: nothing in a call says which
 * plugin calls, and no other program can open it.
 *
 * What may be asked is what the plugin's block lists in "service".asks, once
 * an admin approved it. A call the block does not ask for is refused (403):
 *
 *   "people": true   people(), person(login)     login, GitHub number, role
 *                    peopleSnapshot({ everyMs })  the same list, kept and read
 *                                                without a call (below)
 *   "audit": true    audit({ detail, who })      a line of the audit trail,
 *                                                marked as this plugin's
 *   "status": true   report(message, { detail }) a problem on the Status page
 *                    clearReports(message)       taken off again
 *   "dsh": {...}     dsh(login, { method, path, body, start, timeoutMs })
 *                                                one call to the dsh of an
 *                                                admin: { status, body }
 *   (always)         switchOff(id)               is one of the plugin's own
 *                                                feature switches off
 *   (always)         allowed()                   { id, asks, switches }
 *
 * Every function returns a promise. A call the gate refuses, or cannot
 * answer, rejects with a GateError that carries the status and the gate's
 * sentence; a gate that is not there (the program run by hand, the harness
 * stopping) rejects with a GateError of status 0.
 */
import http from 'node:http';

/** The most an answer of the gate may hold, in bytes. */
export const MAX_ANSWER = 8 * 1024 * 1024;

/** A call the gate refused or could not answer: `status` (0 when the gate was not reached) and, when it sent one, its `body`. */
export class GateError extends Error {
  constructor(message, status = 0, body = null) {
    super(message);
    this.name = 'GateError';
    this.status = status;
    this.body = body;
  }
}

/**
 * The people of the harness, kept: the whole list read in one call (`people()`), again every
 * `everyMs` and whenever asked (`refresh()`), so that a program can look a person up without
 * waiting. The gate tells nothing by itself: a change of role is seen at the next reading, so read
 * again (`await refresh()`) before a decision that must not act on an old list.
 *
 *   get(login)   that person, `{login, id, role}`, or null: from the last list read, at once.
 *                Logins are matched whatever their case, as the harness matches them
 *   all()        the last list read (empty before the first)
 *   refresh()    reads the list now: a promise of it. Asked while a reading runs, the same one.
 *                A reading that fails rejects, and the last list stays
 *   ready        the first reading, as a promise that never rejects (true when it was read)
 *   at()         when the list in hand was read, in ms, or null
 *   stop()       no more readings by itself
 *
 * `read`: what reads the list, a client's `people`. `onError(error)`: told of a reading that
 * failed by itself. The timer does not keep the program alive.
 */
export function peopleSnapshot(read, { everyMs = 30_000, onError = () => {}, now = Date.now } = {}) {
  if (typeof read !== 'function') throw new TypeError('peopleSnapshot needs what reads the people: a client\'s people()');
  if (!Number.isFinite(everyMs) || everyMs < 1000) throw new RangeError('everyMs must be at least 1000');
  let list = [];
  let byLogin = new Map();
  let readAt = null;
  let running = null;
  let stopped = false;
  function refresh() {
    if (running) return running;
    running = Promise.resolve().then(read).then((people) => {
      if (!Array.isArray(people)) throw new GateError('The harness answered no list of people.');
      list = people.filter((p) => p && typeof p.login === 'string');
      byLogin = new Map(list.map((p) => [p.login.toLowerCase(), p]));
      readAt = now();
      return list;
    }).finally(() => { running = null; });
    return running;
  }
  const quiet = () => refresh().then(() => true, (e) => { try { onError(e); } catch { /* the caller's own */ } return false; });
  const ready = quiet();
  const timer = setInterval(() => { if (!stopped) quiet(); }, everyMs);
  timer.unref?.();
  return {
    get: (login) => (typeof login === 'string' ? byLogin.get(login.toLowerCase()) ?? null : null),
    all: () => list,
    refresh,
    ready,
    at: () => readAt,
    stop() { stopped = true; clearInterval(timer); },
  };
}

/**
 * The client of the gate for this program. `socketPath`: where the gate
 * listens (VERTEX_GATE_SOCKET). `timeoutMs`: how long any call may take
 * before it is given up (a call to a dsh waits for as long as it was asked
 * to, and a little more).
 */
export function gateClient({ socketPath = process.env.VERTEX_GATE_SOCKET, timeoutMs = 30_000 } = {}) {
  /** One call: the JSON the gate answered, or a GateError. */
  function call(method, path, body, wait = timeoutMs) {
    return new Promise((resolve, reject) => {
      if (typeof socketPath !== 'string' || !socketPath) return void reject(new GateError('The harness gave this program no gate socket (VERTEX_GATE_SOCKET).'));
      const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
      const req = http.request({ socketPath, method, path, agent: false, headers: payload ? { 'content-type': 'application/json', 'content-length': payload.length } : {} }, (res) => {
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > MAX_ANSWER) return void req.destroy(new GateError('The harness answered more than this program reads.', res.statusCode));
          chunks.push(chunk);
        });
        res.on('error', (e) => reject(e instanceof GateError ? e : new GateError(`The answer of the harness was cut: ${e.message}`, res.statusCode)));
        res.on('end', () => {
          let value = null;
          try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* not JSON */ }
          if (res.statusCode >= 200 && res.statusCode < 300 && value !== null) return void resolve(value);
          reject(new GateError(typeof value?.error === 'string' ? value.error : `The harness answered ${res.statusCode}.`, res.statusCode, value));
        });
      });
      req.setTimeout(wait, () => req.destroy(new GateError(`The harness did not answer in ${Math.round(wait / 1000)} s.`)));
      req.on('error', (e) => reject(e instanceof GateError ? e : new GateError(`The harness could not be reached: ${e.message}`)));
      req.end(payload ?? undefined);
    });
  }

  const people = async () => (await call('GET', '/v1/people')).people;
  return {
    /** What this program may ask: `{id, asks: [names], switches: [ids]}`. */
    allowed: () => call('GET', '/v1'),
    /** The people of the harness, each `{login, id, role}`: `id` is the GitHub number, null before a first sign-in. One call, the whole list. */
    people,
    /** The same list kept and read again by itself, with a `get(login)` that answers at once (peopleSnapshot, above). */
    peopleSnapshot: (options) => peopleSnapshot(people, options),
    /** One person by login, `{login, id, role}`, or null when nobody of that login is on the list. */
    person: (login) => call('GET', `/v1/people/${encodeURIComponent(String(login))}`).then((out) => out.person, (e) => { if (e.status === 404) return null; throw e; }),
    /** Writes one line in the audit trail, marked as this plugin's. `who`: a GitHub login; left out, the plugin itself. */
    audit: ({ detail, who } = {}) => call('POST', '/v1/audit', { detail, ...(who === undefined ? {} : { who }) }),
    /** Raises a problem on the Status page, under the plugin's own name. */
    report: (message, { detail } = {}) => call('POST', '/v1/status', { message, ...(detail === undefined || detail === null ? {} : { detail }) }),
    /** Takes a problem this plugin raised off the Status page: the one of that message, or all of them. Returns how many went. */
    clearReports: async (message) => (await call('POST', '/v1/status/clear', message === undefined ? {} : { message })).cleared,
    /** Whether one of the plugin's own feature switches is off. */
    switchOff: async (id) => (await call('GET', `/v1/switches/${encodeURIComponent(String(id))}`)).off === true,
    /**
     * One call to the dsh of an admin, as the harness makes its own: `{status, body}`, the status
     * and the JSON body the dsh answered (null when it was not JSON). `start: false` calls only a
     * dsh that runs; one that does not rejects with status 409 and `body.notRunning`.
     */
    dsh: (login, { method = 'GET', path, body, start, timeoutMs: wait } = {}) => call('POST', '/v1/dsh', {
      login, method, path, ...(body === undefined ? {} : { body }), ...(start === undefined ? {} : { start }), ...(wait === undefined ? {} : { timeoutMs: wait }),
    }, (wait ?? 60_000) + 5000),
  };
}
