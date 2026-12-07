/**
 * The gate-auth protocol, shared by the gate (signer) and the @local/gate-auth
 * bundle inside each person's dsh (verifier). No dependencies: the gate
 * imports this file directly, dsh loads it through the bundle.
 *
 * On every request it forwards to a person's dsh, the gate adds one header:
 *
 *   x-vertex-gate-auth: v1.<login>.<ts>.<nonce>.<mac>
 *
 * `ts` is milliseconds since the epoch, `nonce` 16 random bytes and `mac`
 * HMAC-SHA256, both base64url. The MAC covers the version, login, ts, nonce,
 * method, normalized request target and Host, so a header is good for one
 * request only: another path, method or authority fails, and the verifier
 * keeps every nonce it accepted until its timestamp leaves the window.
 *
 * The key is a per-dsh secret of 32 random bytes the gate makes when it
 * starts that dsh and passes in its environment (SECRET_ENV); it is never
 * written to disk or logged by either side.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const HEADER = 'x-vertex-gate-auth';
export const SECRET_ENV = 'VERTEX_GATE_AUTH_SECRET';
export const LOGIN_ENV = 'VERTEX_GATE_AUTH_LOGIN';
/** Routes of the bundle; the gate never forwards a browser request under this prefix. */
export const ROUTE_PREFIX = '/__vertex-gate-auth';
export const HEALTH_PATH = `${ROUTE_PREFIX}/health`;
export const SESSION_PATH = `${ROUTE_PREFIX}/session`;
/** How far a header's timestamp may be from the verifier's clock, either way. */
export const WINDOW_MS = 30_000;
/** Most nonces held at once; past it every new header is refused (fails closed). */
export const MAX_NONCES = 200_000;
const VERSION = 'v1';
const LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const B64URL = /^[A-Za-z0-9_-]+$/;
const SECRET_BYTES = 32;

const b64url = (buf) => Buffer.from(buf).toString('base64url');

/** A new secret for one dsh start, base64url. */
export const newSecret = () => b64url(randomBytes(SECRET_BYTES));

/**
 * The secret's bytes, or null when the value is not a canonical base64url
 * encoding of at least 32 bytes.
 * @param {unknown} value
 */
export function parseSecret(value) {
  if (typeof value !== 'string' || !B64URL.test(value)) return null;
  const bytes = Buffer.from(value, 'base64url');
  if (bytes.length < SECRET_BYTES || b64url(bytes) !== value) return null;
  return bytes;
}

/**
 * The request target as both sides read it: pathname and search of the raw
 * target resolved against a fixed origin (dsh's web server does the same).
 * @param {string | URL} target
 */
export function normalizeTarget(target) {
  const url = target instanceof URL ? target : new URL(String(target || '/'), 'http://gate-auth.invalid');
  return url.pathname + url.search;
}

const material = ({ login, ts, nonce, method, target, host }) =>
  [`vertex-gate-auth/${VERSION}`, login, String(ts), nonce, String(method || 'GET').toUpperCase(), normalizeTarget(target), String(host || '').toLowerCase()].join('\n');

const mac = (key, text) => createHmac('sha256', key).update(text).digest();

/**
 * The header value for one request.
 * @param {Buffer} key - from parseSecret.
 * @param {{login: string, method: string, target: string, host: string, now?: number, nonce?: string}} request
 */
export function sign(key, { login, method, target, host, now = Date.now(), nonce = b64url(randomBytes(16)) }) {
  if (!LOGIN.test(login)) throw new Error('gate-auth: not a login');
  const ts = Math.trunc(now);
  return [VERSION, login, ts, nonce, b64url(mac(key, material({ login, ts, nonce, method, target, host })))].join('.');
}

/** Constant-time comparison of two MACs of any length. */
export function sameMac(a, b) {
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Whether a socket address is loopback (IPv4 127/8, IPv6 ::1, or v4-mapped 127/8). */
export function isLoopback(address) {
  if (typeof address !== 'string') return false;
  const a = address.toLowerCase();
  if (a === '::1') return true;
  const v4 = a.startsWith('::ffff:') ? a.slice(7) : a;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(v4);
}

/**
 * A verifier for one dsh: its key, the login it is the owner of, and the
 * nonces it has accepted. Every refusal is a reason string, never a throw.
 * @param {{key: Buffer, login: string, now?: () => number, windowMs?: number, maxNonces?: number}} options
 */
export function createVerifier({ key, login, now = Date.now, windowMs = WINDOW_MS, maxNonces = MAX_NONCES }) {
  if (!Buffer.isBuffer(key) || key.length < SECRET_BYTES) throw new Error('gate-auth: no usable key');
  if (!LOGIN.test(login)) throw new Error('gate-auth: no usable login');
  const seen = new Map(); // nonce -> ts of every accepted header still inside the window
  let prunedAt = -Infinity;
  // A nonce whose ts left the window is refused as expired anyway, so it can go.
  const prune = (at, force) => {
    if (!force && at - prunedAt < 1000) return;
    prunedAt = at;
    for (const [nonce, ts] of seen) if (ts < at - windowMs) seen.delete(nonce);
  };
  /**
   * Check one request.
   * @param {{value: unknown, method?: string, target: string | URL, host: unknown, remoteAddress: unknown}} request
   * @returns {{ok: true} | {ok: false, why: string}}
   */
  function verify({ value, method, target, host, remoteAddress }) {
    if (!isLoopback(remoteAddress)) return { ok: false, why: 'not from loopback' };
    if (typeof value !== 'string' || value.length > 256) return { ok: false, why: 'no header' };
    const parts = value.split('.');
    if (parts.length !== 5) return { ok: false, why: 'malformed' };
    const [version, who, tsText, nonce, given] = parts;
    if (version !== VERSION) return { ok: false, why: 'unknown version' };
    if (!/^\d{1,16}$/.test(tsText) || !B64URL.test(nonce) || nonce.length < 16 || nonce.length > 64 || !B64URL.test(given)) return { ok: false, why: 'malformed' };
    if (typeof host !== 'string' || !host) return { ok: false, why: 'no host' };
    let target_;
    try { target_ = normalizeTarget(target); } catch { return { ok: false, why: 'malformed target' }; }
    const ts = Number(tsText);
    const expected = mac(key, material({ login: who, ts, nonce, method, target: target_, host }));
    const actual = Buffer.from(given, 'base64url');
    // The MAC first, in constant time, so nothing below tells a forger anything.
    if (!sameMac(actual, expected)) return { ok: false, why: 'bad signature' };
    if (who !== login) return { ok: false, why: 'other login' };
    const at = now();
    if (Math.abs(at - ts) > windowMs) return { ok: false, why: 'expired' };
    prune(at, false);
    if (seen.has(nonce)) return { ok: false, why: 'replayed' };
    if (seen.size >= maxNonces) prune(at, true);
    if (seen.size >= maxNonces) return { ok: false, why: 'too many requests in the window' };
    seen.set(nonce, ts);
    return { ok: true };
  }
  return { verify, size: () => seen.size };
}

/**
 * Proof that a health answer comes from a dsh holding the key: a MAC over the
 * request's nonce and the mode it reports.
 */
export function healthProof(key, nonce, mode) {
  return b64url(mac(key, `vertex-gate-auth/${VERSION}/health\n${nonce}\n${mode}`));
}

/** The nonce field of a header value, or null. */
export const nonceOf = (value) => (typeof value === 'string' ? value.split('.')[3] ?? null : null);
