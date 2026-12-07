/**
 * @local/gate-auth, Host half: lets the gate sign its person into their own
 * dsh with a per-request HMAC header (protocol.js) instead of the launch token
 * dsh prints and the `/?token=` cookie exchange.
 *
 * The gate starts each dsh with SECRET_ENV and LOGIN_ENV in its environment.
 * This module reads both once, when dsh imports it, and removes them from
 * process.env so no command, MCP server or other child of dsh inherits them.
 * Without both (a dsh not started by the gate, a test) the plugin stays
 * inactive and dsh's own sign-in is unchanged.
 *
 * Two modes, chosen by what the running dsh offers, through public seams only:
 *
 * - provider (dsh 0.2.3+): `connection.authentication.register(provider)`.
 *   A request whose header verifies, from a loopback socket, speaks for this
 *   plugin's owner Peer. That covers every route that requires a Peer: the
 *   index page, `/api`, and the `/api/remote.mux` WebSocket upgrade.
 * - session (dsh 0.2.2): no provider seam exists. A signed loopback POST to
 *   SESSION_PATH answers a dsh owner cookie made in process with
 *   `connection.authenticatedUrl` and `connection.authorizeIndex`, the same
 *   exchange `/?token=` performs; the launch token never leaves the process.
 *   The gate keeps that cookie in memory and adds it to the requests it
 *   forwards; no browser ever holds it.
 *
 * HEALTH_PATH answers a signed loopback GET with the mode and a proof that
 * this process holds the key; the gate switches to the header path only after
 * that answer. Every route here refuses anything else with a bare 404.
 */
import {
  HEADER, SECRET_ENV, LOGIN_ENV, HEALTH_PATH, SESSION_PATH,
  parseSecret, createVerifier, healthProof, nonceOf,
} from './protocol.js';

export const name = 'gate-auth';
export const inject = ['connection'];

// Read once per process, then gone from the environment children inherit.
const SECRET = process.env[SECRET_ENV];
const LOGIN = process.env[LOGIN_ENV];
delete process.env[SECRET_ENV];
delete process.env[LOGIN_ENV];

const firstHeader = (headers, name) => {
  if (!headers) return undefined;
  if (typeof headers.get === 'function') return headers.get(name) ?? undefined;
  const v = headers[name];
  return Array.isArray(v) ? (v.length === 1 ? v[0] : undefined) : v;
};

/** The plugin: the key and login come from the environment only, never from cordis config. */
export function apply(ctx) {
  return applyWith(ctx, { secret: SECRET, login: LOGIN });
}

/**
 * The plugin with explicit inputs (tests).
 * @param ctx - Host plugin context.
 * @param options - `{secret, login, now?}`.
 */
export function applyWith(ctx, { secret, login, now } = {}) {
  const key = parseSecret(secret);
  const logger = ctx.logger ?? console;
  if (!key || typeof login !== 'string') {
    if (secret !== undefined) logger.warn?.('gate-auth: secret or login missing or malformed; inactive');
    return;
  }
  let verifier;
  try { verifier = createVerifier({ key, login, ...(now ? { now } : {}) }); } catch (e) {
    logger.warn?.(`gate-auth: ${e.message}; inactive`);
    return;
  }

  // Refusals are logged by reason, at most once a minute, never with the header.
  let lastWarn = 0, quiet = 0;
  const refused = (why) => {
    const at = Date.now();
    if (at - lastWarn < 60_000) { quiet++; return; }
    logger.warn?.(`gate-auth: refused a request (${why})${quiet ? `, and ${quiet} more since the last notice` : ''}`);
    lastWarn = at; quiet = 0;
  };

  // A header is single-use, but dsh may check one request more than once, and
  // not always with its socket (dsh 0.2.3 reads `/` as a Fetch Request). The
  // first check, made on the socket, holds the header value as admitted while
  // that request or upgraded socket is open; later checks of the same value
  // pass without the socket. Any other value goes through the full check.
  const admitted = new Set();
  const admit = (value, closer) => {
    if (admitted.has(value)) return;
    admitted.add(value);
    let done = false, timer = null;
    const drop = () => { if (!done) { done = true; admitted.delete(value); if (timer) clearTimeout(timer); } };
    closer?.once?.('close', drop);
    // A carrier that never says it closed must not keep the value for long.
    if (!done) { timer = setTimeout(drop, 10 * 60_000); timer.unref?.(); }
  };
  /**
   * @param request - `{headers, method, url, socket}` as dsh gives it.
   * @param closer - what ends the request (its response or socket); omitted: no socket, no first check.
   */
  const check = ({ headers, method, url, socket }, closer = socket) => {
    const value = firstHeader(headers, HEADER);
    if (typeof value !== 'string') return false;
    if (admitted.has(value)) return true;
    if (!closer) return false;
    const out = verifier.verify({ value, method: method ?? 'GET', target: url ?? '', host: firstHeader(headers, 'host'), remoteAddress: socket?.remoteAddress });
    if (!out.ok) { refused(out.why); return false; }
    admit(value, closer);
    return true;
  };

  let mode = null;
  const connection = ctx.connection;
  const sessionCapable = typeof connection?.authenticatedUrl === 'function' && typeof connection?.authorizeIndex === 'function';

  // dsh 0.2.3+: a registered provider.
  ctx.inject(['connection.authentication'], (authCtx) => {
    const peer = authCtx.connection.createPeer({ principal: { kind: 'owner' } });
    authCtx.connection.authentication.register({
      authenticate(request) {
        return check(request) ? peer : undefined;
      },
    });
    mode = 'provider';
    authCtx.effect(() => () => { if (mode === 'provider') mode = null; }, 'gate-auth: provider mode');
  });

  /** A dsh owner cookie for one authority, through the same exchange as `/?token=`. */
  const mintCookie = (host) => {
    const token = new URL(connection.authenticatedUrl('http://127.0.0.1/')).searchParams.get('token');
    if (!token) throw new Error('no launch token');
    let status = 0, headers = {};
    const res = { writeHead(s, h) { status = s; headers = h ?? {}; return res; }, setHeader() {}, end() {} };
    connection.authorizeIndex({ method: 'GET', url: `/?token=${encodeURIComponent(token)}`, headers: { host } }, res);
    const set = [].concat(headers['set-cookie'] ?? headers['Set-Cookie'] ?? []);
    if (status !== 303 || set.length !== 1) throw new Error(`exchange answered ${status}`);
    const [pair, ...attrs] = String(set[0]).split(';').map((s) => s.trim());
    const maxAge = attrs.map((a) => /^max-age=(\d+)$/i.exec(a)?.[1]).find(Boolean);
    if (!pair.includes('=') || !maxAge) throw new Error('exchange gave no cookie');
    return { cookie: pair, expiresAt: Date.now() + Number(maxAge) * 1000 };
  };

  const send = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };
  const refuse = (res) => { res.writeHead(404, { 'cache-control': 'no-store' }); res.end(); };

  ctx.inject(['webServer'], (webCtx) => {
    // dsh 0.2.3+: the first look at every HTTP request, on its socket, before any route.
    webCtx.on('webserver/request', async (req, res, next) => {
      if (firstHeader(req.headers, HEADER) !== undefined && !check(req, res)) delete req.headers[HEADER];
      await next();
    });
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact', path: HEALTH_PATH, auth: 'anonymous',
      handler(req, res) {
        if (req.method !== 'GET' || !check(req, res)) return refuse(res);
        const current = mode ?? (sessionCapable ? 'session' : null);
        if (!current) return send(res, 503, { v: 1, mode: null });
        send(res, 200, { v: 1, mode: current, proof: healthProof(key, nonceOf(firstHeader(req.headers, HEADER)), current) });
      },
    }), 'gate-auth: health route');
    if (!sessionCapable) return;
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact', path: SESSION_PATH, auth: 'anonymous',
      handler(req, res) {
        if (req.method !== 'POST' || !check(req, res)) return refuse(res);
        req.resume();
        try {
          send(res, 200, mintCookie(firstHeader(req.headers, 'host')));
        } catch (e) {
          logger.warn?.(`gate-auth: no session: ${e.message}`);
          send(res, 503, { error: 'no session' });
        }
      },
    }), 'gate-auth: session route');
  });
}
