/**
 * kit/attest.js: the harness's word for who asks, signed per request.
 *
 * A plugin's own program (its `service`, started by the gate beside the
 * harness) gets no cookie and no sign-in. The gate, which knows who the person
 * is, says so in one header of each request it passes on:
 *
 *   x-vertex-attest: v1.<payload>.<signature>
 *
 * `payload` is JSON in base64url, `signature` the HMAC-SHA256 of
 * "v1.<payload>" in base64url, made with the key the gate gave the program at
 * its start (VERTEX_ATTEST_KEY, new at each start). The payload:
 *
 *   iss    "vertex-gate"
 *   aud    the plugin's id: a word for another plugin's program is refused
 *   via    who is behind the request (below); left out, a person
 *   sub    the person's GitHub numeric id, as a string
 *   id, login, role, accessEmail
 *          the claims the plugin's block asked for, and no other; accessEmail
 *          only when Cloudflare Access verified it
 *   dsh    on a word that came through a dsh: { sub, login, role }, whose dsh
 *   iat    when it was signed, in seconds
 *   jti    a random name of this one word
 *   m, p   the method, and the path with its query, as sent to the program
 *   b      the SHA-256 of the body, in hex (of nothing, for no body)
 *   boot   the gate start that signed it
 *
 * `via` says who is behind the request, and what the word may carry:
 *
 *   "person"  a signed-in person, from a page of the harness: `sub` and the
 *             claims. A word without `via` is one of these, as every word was
 *   "public"  anyone, without sign-in (a block's "public" address): nobody is
 *             named
 *   "gate"    the gate itself asks (a block's "inbox" and "check"): nobody is
 *             named
 *   "dsh"     a program running in a person's dsh, through the block's "door":
 *             `dsh` says whose, and nothing says a person asked
 *
 * Only a "person" word has `sub` or a claim of a person: on any other they are
 * refused, by the gate that signs and by the program that verifies. So a
 * program that looks at `sub` or `role` and never at `via` cannot take a
 * public, gate or dsh word for a person; one whose kit is older than `via`
 * refuses them too, for want of a `sub`. verifyAttest takes "person" words
 * unless told otherwise (`via`).
 *
 * The gate signs (signAttest); the program verifies each request
 * (verifyAttest) and believes nothing else about who asks. A word holds for
 * one request: its method, path and body are part of it, it is 30 seconds old
 * at most, and one that changes something is taken once (replayCache).
 */
import crypto from 'node:crypto';

export const ATTEST_HEADER = 'x-vertex-attest';
export const ISSUER = 'vertex-gate';
/** What a block may ask the gate to say about the person, beside `sub`. */
export const CLAIMS = ['id', 'login', 'role', 'accessEmail'];
/** How old a word may be, and how far ahead of this clock, in seconds. */
export const MAX_AGE_SECONDS = 30;
/** How long a word that changes something is remembered, in milliseconds. */
export const REPLAY_MS = 60_000;

/** Who may be behind a request the gate passes on. */
export const VIAS = ['person', 'public', 'gate', 'dsh'];

const VERSION = 'v1';
const B64URL = /^[A-Za-z0-9_-]+$/;
const SAFE = new Set(['GET', 'HEAD']);

/** A header that is not the gate's word for this request; `reason` says why in a few words. */
export class AttestError extends Error {
  constructor(reason) {
    super(`Attestation refused: ${reason}`);
    this.name = 'AttestError';
    this.reason = reason;
  }
}

/** The key as bytes: a Buffer as it is, a string from base64url (as VERTEX_ATTEST_KEY is written). At least 32 bytes. */
function keyBytes(key) {
  const bytes = typeof key === 'string' && B64URL.test(key) ? Buffer.from(key, 'base64url') : Buffer.isBuffer(key) || key instanceof Uint8Array ? Buffer.from(key) : null;
  if (!bytes || bytes.length < 32) throw new AttestError('no usable key (32 bytes, in base64url)');
  return bytes;
}

const mac = (key, signed) => crypto.createHmac('sha256', key).update(signed).digest();

/** The SHA-256 of a body in hex: a Buffer, a string, or nothing (the hash of the empty body). */
export function bodyHash(body) {
  return crypto.createHash('sha256').update(body === undefined || body === null ? '' : body).digest('hex');
}

/** A new `jti`. */
export const newJti = () => crypto.randomBytes(16).toString('base64url');

/**
 * Who a payload says is behind the request: one of VIAS. Throws when it says more than that kind
 * may: a person's `sub` or claims on a word that is not a person's, a `dsh` anywhere but on a
 * word from a dsh, or no one named where someone must be.
 */
function viaOf(payload) {
  const via = payload.via === undefined ? 'person' : payload.via;
  if (!VIAS.includes(via)) throw new AttestError('unknown via');
  const named = payload.sub !== undefined || CLAIMS.some((claim) => payload[claim] !== undefined);
  if (via === 'person') {
    if (payload.dsh !== undefined) throw new AttestError('a dsh named on a word for a person');
    if (typeof payload.sub !== 'string' || !payload.sub) throw new AttestError('no subject');
    return via;
  }
  if (named) throw new AttestError(`a person named on a word that came via ${via}`);
  if (via === 'dsh') {
    const of = payload.dsh;
    if (!of || typeof of !== 'object' || Array.isArray(of) || typeof of.sub !== 'string' || !of.sub || typeof of.login !== 'string' || !of.login) throw new AttestError('no dsh named');
  } else if (payload.dsh !== undefined) throw new AttestError(`a dsh named on a word that came via ${via}`);
  return via;
}

/**
 * The header value for `payload` (an object, written as it is), signed with `key`. A payload that
 * names a person where its `via` allows none is not signed.
 */
export function signAttest(key, payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new AttestError('the payload is not an object');
  viaOf(payload);
  const signed = `${VERSION}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
  return `${signed}.${mac(keyBytes(key), signed).toString('base64url')}`;
}

/**
 * The words already taken, for REPLAY_MS each: `seen(jti, now)` is true for one it has, and keeps
 * one it has not. It holds `max` of them at most: beyond that every new word is refused (true)
 * until old ones lapse, so a flood cannot make it forget one.
 */
export function replayCache({ ttl = REPLAY_MS, max = 10_000 } = {}) {
  const taken = new Map();
  return {
    seen(jti, now = Date.now()) {
      for (const [k, until] of taken) { if (until > now) break; taken.delete(k); }
      if (taken.has(jti) || taken.size >= max) return true;
      taken.set(jti, now + ttl);
      return false;
    },
    get size() { return taken.size; },
  };
}

/**
 * Checks the header of one request and returns its payload (`sub`, the claims, `boot`, ...), or
 * throws an AttestError that says why. `aud`: this plugin's id. `method` and `path`: the request
 * line as received (req.method, req.url). `body`: the body as received, a Buffer or a string, or
 * nothing when there is none. `now`: milliseconds. `seen`: a replayCache, needed for any method but
 * GET and HEAD. `via`: who may be behind the request, one of VIAS or a list of them; left out,
 * a person only, as before there was any other. The payload returned always says its `via`.
 */
export function verifyAttest(key, header, { aud, method, path, body, now = Date.now(), seen, via = 'person' } = {}) {
  const wanted = Array.isArray(via) ? via : [via];
  if (!wanted.length || wanted.some((v) => !VIAS.includes(v))) throw new AttestError(`"via" must be among ${VIAS.join(', ')}`);
  const secret = keyBytes(key);
  if (typeof header !== 'string' || !header) throw new AttestError('no header');
  const parts = header.split('.');
  if (parts.length !== 3 || parts[0] !== VERSION || !B64URL.test(parts[1]) || !B64URL.test(parts[2])) throw new AttestError('malformed header');
  const given = Buffer.from(parts[2], 'base64url');
  const expected = mac(secret, `${parts[0]}.${parts[1]}`);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) throw new AttestError('bad signature');
  let payload;
  try { payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')); } catch { throw new AttestError('malformed payload'); }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new AttestError('malformed payload');
  if (payload.iss !== ISSUER) throw new AttestError('wrong issuer');
  if (typeof aud !== 'string' || !aud || payload.aud !== aud) throw new AttestError('wrong audience');
  const came = viaOf(payload);
  if (!wanted.includes(came)) throw new AttestError(`came via ${came}, not ${wanted.join(' or ')}`);
  if (!Number.isFinite(payload.iat) || !Number.isFinite(now) || Math.abs(now / 1000 - payload.iat) > MAX_AGE_SECONDS) throw new AttestError('stale');
  const verb = String(method ?? '').toUpperCase();
  if (!verb || payload.m !== verb) throw new AttestError('method mismatch');
  if (typeof path !== 'string' || !path || payload.p !== path) throw new AttestError('path mismatch');
  if (payload.b !== bodyHash(body)) throw new AttestError('body mismatch');
  if (typeof payload.jti !== 'string' || !payload.jti) throw new AttestError('no jti');
  if (!SAFE.has(verb)) {
    if (!seen || typeof seen.seen !== 'function') throw new AttestError('a write needs a replay cache');
    if (seen.seen(payload.jti, now)) throw new AttestError('replayed');
  }
  return payload.via === undefined ? { ...payload, via: came } : payload;
}
