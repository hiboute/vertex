// The gate's half of gate-auth (gate-auth/protocol.js): signs each request it
// forwards to a person's dsh, and decides per dsh process whether the header
// path is on.
//
// The header path is on for a dsh only after its @local/gate-auth bundle
// answered a signed health probe with a proof made with that dsh's key. Until
// then, or when the bundle is absent (an older image's profile, a bundle that
// failed to load), the gate keeps the launch-token path: the `?token=` line
// read from dsh's output and the `/?token=` redirect.
//
// Two modes, as the bundle reports them:
//   provider  dsh verifies the header on every request (dsh 0.2.3+).
//   session   dsh 0.2.2 has no provider seam: the gate asks the bundle, with a
//             signed request, for a dsh owner cookie and adds it to what it
//             forwards (as well as the header). The cookie stays in the
//             gate's memory; browsers never see it.
//
// The secret is made here for one dsh start, passed to that dsh only in its
// environment, kept only in this object, and never logged.
import http from 'node:http';
import {
  HEADER, SECRET_ENV, LOGIN_ENV, HEALTH_PATH, SESSION_PATH, ROUTE_PREFIX,
  newSecret, parseSecret, sign, healthProof, nonceOf,
} from '../gate-auth/protocol.js';

export { HEADER, ROUTE_PREFIX };
/** Re-mint a session cookie when less than this is left of it. */
const COOKIE_MARGIN_MS = 24 * 3600_000;
const MODES = new Set(['provider', 'session']);

/** Whether a request path belongs to the bundle's routes (never forwarded for a browser). */
export const isGateAuthPath = (pathname) => pathname === ROUTE_PREFIX || String(pathname).startsWith(`${ROUTE_PREFIX}/`);

function call(port, { method, path, headers, signal, timeoutMs = 5000 }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers, ...(signal ? { signal } : {}) }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (c) => { size += c.length; if (size > 64 * 1024) req.destroy(new Error('answer too large')); else chunks.push(c); });
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
    req.end();
  });
}

/**
 * Remove the Cookie pairs named `name` from a Cookie header and add `pair`.
 * @returns the new header value.
 */
export function withCookie(header, pair) {
  const name = pair.slice(0, pair.indexOf('='));
  const kept = String(header || '').split(';').map((s) => s.trim()).filter((p) => p && p.split('=')[0].trim() !== name);
  return [...kept, pair].join('; ');
}

/**
 * The gate-auth state of one dsh process.
 * @param {{login: string, port: number, secret?: string, log?: (msg: string) => void}} options
 */
export function createDshAuth({ login, port, secret = newSecret(), log = () => {} }) {
  const key = parseSecret(secret);
  if (!key) throw new Error('gate-auth: bad secret');
  let probing = null, probedAt = 0;
  let mode = null; // null until a probe proved the bundle; then 'provider' | 'session'
  const cookies = new Map(); // host -> { cookie, expiresAt } | Promise
  const header = (method, target, host) => sign(key, { login, method, target, host });

  /** Environment for the dsh process only (not its setup or helpers). */
  const env = () => ({ [SECRET_ENV]: secret, [LOGIN_ENV]: login });

  /**
   * Ask the bundle whether it is there and holds this key.
   * @returns the mode, or null (bundle absent, inactive, or a wrong proof).
   */
  async function probe(host, signal) {
    const value = header('GET', HEALTH_PATH, host);
    const out = await call(port, { method: 'GET', path: HEALTH_PATH, headers: { host, [HEADER]: value }, signal });
    if (out.status !== 200) return null;
    let body;
    try { body = JSON.parse(out.body); } catch { return null; }
    if (body?.v !== 1 || !MODES.has(body.mode) || typeof body.proof !== 'string') return null;
    const expected = healthProof(key, nonceOf(value), body.mode);
    if (body.proof.length !== expected.length || !Buffer.from(body.proof).equals(Buffer.from(expected))) {
      log(`gate-auth: @${login}'s dsh answered the health probe with a wrong proof`);
      return null;
    }
    if (mode !== body.mode) log(`gate-auth: @${login}'s dsh signs in by header (${body.mode})`);
    mode = body.mode;
    return mode;
  }

  async function mint(host) {
    const out = await call(port, { method: 'POST', path: SESSION_PATH, headers: { host, 'content-length': '0', [HEADER]: header('POST', SESSION_PATH, host) } });
    if (out.status !== 200) throw new Error(`session answered ${out.status}`);
    const body = JSON.parse(out.body);
    if (typeof body?.cookie !== 'string' || !/^[A-Za-z0-9_-]{1,128}=[A-Za-z0-9_.-]{1,4096}$/.test(body.cookie) || !Number.isSafeInteger(body.expiresAt)) throw new Error('session answer malformed');
    return { cookie: body.cookie, expiresAt: body.expiresAt };
  }

  async function sessionCookie(host) {
    const have = cookies.get(host);
    if (have && !(have instanceof Promise) && have.expiresAt - Date.now() > COOKIE_MARGIN_MS) return have.cookie;
    if (have instanceof Promise) return (await have).cookie;
    const pending = mint(host);
    cookies.set(host, pending);
    try {
      const got = await pending;
      cookies.set(host, got);
      return got.cookie;
    } catch (e) {
      cookies.delete(host);
      throw e;
    }
  }

  return {
    login,
    env,
    probe,
    /** Whether the header path is on for this dsh. */
    get active() { return mode !== null; },
    get mode() { return mode; },
    /**
     * Headers to add to one forwarded request: the signed header and, in
     * session mode, the Cookie header with the gate's dsh cookie in it.
     * @param {{method: string, target: string, host: string, cookie?: string}} request
     * @returns {Promise<Record<string, string>>}
     */
    async headers({ method, target, host, cookie }) {
      if (!mode) throw new Error('gate-auth is not active');
      const out = { [HEADER]: header(method, target, host) };
      if (mode === 'session') out.cookie = withCookie(cookie, await sessionCookie(host));
      return out;
    },
    /**
     * Probe again in the background when the header path is off, at most every 10 s
     * (a dsh whose bundle loaded late, or after invalidate()).
     */
    reprobe(host) {
      if (mode || probing || Date.now() - probedAt < 10_000) return;
      probedAt = Date.now();
      probing = probe(host).catch(() => null).finally(() => { probing = null; });
    },
    /** dsh refused what the gate sent: forget the cookie, and ask the bundle again before the next request. */
    invalidate() {
      cookies.clear();
      if (mode) log(`gate-auth: @${login}'s dsh refused the header path; probing again`);
      mode = null;
    },
  };
}

/**
 * Sign one request the gate forwards to a dsh, when the header path is on for
 * it: adds the header and, in session mode, puts the gate's dsh cookie in
 * `headers.cookie`. `headers` are the ones the gate forwards (the browser's,
 * without the gate's own cookies and headers); it is changed in place.
 * @param {{auth?: ReturnType<typeof createDshAuth>}} dsh - from ensureDsh.
 * @param {{method?: string, url?: string}} req
 * @param {Record<string, string>} headers - must hold the Host the request is forwarded with.
 * @returns {Promise<boolean>} whether the request was signed (false: launch-token path).
 */
export async function signForward(dsh, req, headers) {
  const auth = dsh?.auth;
  if (!auth) return false;
  if (!auth.active) {
    auth.reprobe(headers.host);
    return false;
  }
  try {
    Object.assign(headers, await auth.headers({ method: req.method || 'GET', target: req.url || '/', host: headers.host, cookie: headers.cookie }));
    return true;
  } catch {
    // The session cookie could not be minted: this request goes the launch-token way.
    auth.invalidate();
    return false;
  }
}

/**
 * Wait until the gate can sign in to a dsh that is starting: its gate-auth
 * bundle proved itself ('header'), or dsh printed its launch token and the
 * bundle did not answer within `graceMs` of it ('token'). Probes every
 * `everyMs` until `stopped()` (the dsh exited, or the wait timed out): null.
 * @param {{auth: ReturnType<typeof createDshAuth>, host: string, tokenAt: () => number, stopped: () => boolean, graceMs?: number, everyMs?: number}} options
 * @returns {Promise<'header' | 'token' | null>}
 */
export async function untilSignIn({ auth, host, tokenAt, stopped, graceMs = 5_000, everyMs = 250 }) {
  while (!stopped()) {
    if (await auth.probe(host).catch(() => null)) return 'header';
    const at = tokenAt();
    if (at && Date.now() - at >= graceMs) return 'token';
    await new Promise((r) => setTimeout(r, everyMs));
  }
  return null;
}
