/**
 * One outgoing webhook per person: the events they are told about, sent as a
 * JSON `POST` to an https address they gave, so a script or another service
 * of theirs can react.
 *
 * The address comes from a person, and the gate runs inside a private
 * network, so every send is guarded against being pointed at that network:
 *  - https only, no name and password in the address;
 *  - the host is resolved here, and the request is refused when any of its
 *    addresses is private, loopback, link-local (the cloud metadata address
 *    is one) or otherwise not a public one;
 *  - the connection is made to the address that was checked, not resolved a
 *    second time, so a name can not change between the check and the call;
 *  - a redirect is never followed (it is counted as a failure);
 *  - 5 seconds at most, a small body out, and the answer is not kept.
 *
 * Each request is signed: `X-Harness-Signature: t=<seconds>,v1=<hex>` where
 * the hex is HMAC-SHA256 of `<seconds>.<body>` with the secret made here and
 * shown once. After several failures in a row the webhook is paused until
 * its owner resumes it. "In a row" means deliveries apart in time: the events
 * of one reading leave together, and when they all fail (the receiver was
 * away for a few seconds) that is one failure, not one per event.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { InputError } from '../lib/store.js';
import { personIn, personMade } from './notify.mjs';

export const MAX_FAILURES = 5, TIMEOUT_MS = 5000, MAX_BODY = 4096, MAX_ANSWER = 65_536;
// Events that left within this time of a failure already counted belong to the same burst.
export const BURST_MS = 15_000;
const TEST_EVERY_MS = 5000;

// Everything that is not an ordinary public address.
const REFUSED = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) REFUSED.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 96],          // unspecified, loopback, and the old IPv4-compatible form
  ['::ffff:0:0:0', 96], // IPv4-translated: an IPv4 address inside
  ['64:ff9b::', 96],   // NAT64: an IPv4 address inside
  ['64:ff9b:1::', 48],
  ['100::', 64],       // discard
  ['2001::', 23],      // Teredo and other special uses
  ['2001:db8::', 32],  // documentation
  ['2002::', 16],      // 6to4: an IPv4 address inside
  ['fc00::', 7],       // private (the AWS IPv6 metadata address is here)
  ['fe80::', 10],      // link-local
  ['fec0::', 10],      // old site-local
  ['ff00::', 8],       // multicast
]) REFUSED.addSubnet(net, bits, 'ipv6');

/** The IPv4 address inside an IPv4-mapped IPv6 one (`::ffff:a.b.c.d`), or null. */
function mapped(address) {
  const match = /^::ffff:(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/i.exec(address);
  if (!match) return null;
  if (match[1]) return match[1];
  const high = parseInt(match[2], 16), low = parseInt(match[3], 16);
  return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
}

/** Is this a public internet address? Anything that is not an address is not. */
export function isPublicAddress(address) {
  const text = String(address ?? ''), family = isIP(text);
  if (!family) return false;
  if (family === 4) return !REFUSED.check(text, 'ipv4');
  const inner = mapped(text);
  return inner ? isPublicAddress(inner) : !REFUSED.check(text, 'ipv6');
}

/** The address a person gave, checked as text. Throws an InputError with a plain reason. */
export function checkUrl(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 500) throw new InputError('Give the webhook address, at most 500 characters.');
  let url;
  try { url = new URL(value.trim()); } catch { throw new InputError('This is not a web address.'); }
  if (url.protocol !== 'https:') throw new InputError('The webhook address must start with https://');
  if (url.username || url.password) throw new InputError('The webhook address must not hold a name or a password.');
  const host = hostOf(url);
  if (!host || host === 'localhost' || /\.(localhost|local|internal|lan|home\.arpa)$/.test(host)) throw new InputError('This address is inside a private network and is refused.');
  if (isIP(host) && !isPublicAddress(host)) throw new InputError('This address is inside a private network and is refused.');
  url.hash = '';
  return url;
}

// The host without the brackets of an IPv6 address and without a last dot.
const hostOf = (url) => url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();

/**
 * Where to connect for an address: every address of the host must be public.
 * @param lookup - `(host, {all: true}) => [{address, family}]`, as `dns.promises.lookup`.
 * @returns `{address, family}`, the one the request is then made to.
 */
export async function resolveTarget(url, lookup = dnsLookup) {
  const host = hostOf(url);
  if (isIP(host)) {
    if (!isPublicAddress(host)) throw new InputError('This address is inside a private network and is refused.');
    return {address: host, family: isIP(host)};
  }
  let found;
  try { found = await lookup(host, {all: true}); } catch { throw new InputError('The host of the webhook was not found.', 502); }
  const list = (Array.isArray(found) ? found : [found]).filter((item) => item?.address);
  if (!list.length) throw new InputError('The host of the webhook was not found.', 502);
  if (!list.every((item) => isPublicAddress(item.address))) throw new InputError('This address is inside a private network and is refused.');
  // IPv4 first: a container often has no IPv6 route.
  const pick = list.find((item) => isIP(item.address) === 4) ?? list[0];
  return {address: pick.address, family: isIP(pick.address)};
}

/** The value of the signature header for a body, at a time in seconds. */
export function sign(secret, seconds, body) {
  return `t=${seconds},v1=${createHmac('sha256', secret).update(`${seconds}.${body}`).digest('hex')}`;
}

/** What is sent: `{event, title, body, url, at}`, each text bounded. */
export function payload(notice, origin, ms) {
  const text = (value, max) => String(value ?? '').slice(0, max);
  const link = notice.sessionId ? `#vx-open=${encodeURIComponent(notice.sessionId)}` : notice.panel ? `#vx-panel=${encodeURIComponent(notice.panel)}` : '';
  return {event: text(notice.kind || 'event', 40), title: text(notice.title, 200), body: text(notice.body, 500), url: `${String(origin ?? '').replace(/\/$/, '')}/${link}`.slice(0, 600), at: new Date(ms).toISOString()};
}

/**
 * One `POST` to the address that was checked. The name is kept for TLS, but
 * the socket goes to `address`: the lookup below never asks DNS again.
 * Node's https does not follow redirects, and nothing here does.
 * @param ca - a certificate authority to trust, for the tests only.
 * @returns `{status}`.
 */
export function httpsPost({url, address, family, headers, body, timeoutMs = TIMEOUT_MS, maxAnswer = MAX_ANSWER, ca}) {
  return new Promise((resolve, reject) => {
    const signal = AbortSignal.timeout(timeoutMs);
    const request = https.request({
      host: hostOf(url), servername: isIP(hostOf(url)) ? undefined : hostOf(url), port: url.port || 443, path: `${url.pathname}${url.search}`, method: 'POST', headers, agent: false, signal, ...(ca ? {ca} : {}),
      lookup: (_host, options, done) => (options?.all ? done(null, [{address, family}]) : done(null, address, family)),
    });
    request.on('error', reject);
    request.on('response', (response) => {
      let seen = 0;
      const finish = () => resolve({status: response.statusCode ?? 0});
      // The answer is not used: it is read to its end, or dropped when it is long.
      response.on('data', (chunk) => { seen += chunk.length; if (seen > maxAnswer) { finish(); request.destroy(); } });
      response.on('end', finish);
      response.on('error', finish);
    });
    request.end(body);
  });
}

// A reason a person can read, with nothing of the address or the secret in it.
function reason(error) {
  if (error instanceof InputError) return error.message;
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError' || error?.code === 'ABORT_ERR') return 'No answer within 5 seconds.';
  if (/^(CERT_|DEPTH_|UNABLE_TO_|SELF_SIGNED|ERR_TLS)/.test(String(error?.code ?? ''))) return 'The certificate of the webhook is not valid.';
  return 'The connection failed.';
}

/**
 * @param store - the store of push.json (`createStore`): a webhook is kept in
 *   `people[<owner>].webhook`, beside the person's other notification choices.
 * @param origin - the public address of the harness, for the `url` of an event.
 * @param lookup - replaces DNS in the tests.
 * @param request - replaces `httpsPost` in the tests.
 * @returns `{state, set, remove, resume, test, send, owners, idle}`.
 */
export function createWebhooks({store, origin = '', lookup = dnsLookup, request = httpsPost, now = () => Date.now(), log = () => {}}) {
  const owner = (user) => String(user.id ?? user.login);
  const flying = new Set(), tested = new Map();

  const view = (hook) => (hook ? {
    // The path may hold a token of the other service: only its end is shown back.
    address: (() => { const url = new URL(hook.url), rest = `${url.pathname}${url.search}`; return `https://${url.host}${rest.length > 1 ? `/…${rest.slice(-4)}` : ''}`; })(),
    createdAt: hook.createdAt, paused: hook.paused === true, failures: hook.failures ?? 0, maxFailures: MAX_FAILURES,
    lastAt: hook.lastAt ?? null, lastOkAt: hook.lastOkAt ?? null, lastStatus: hook.lastStatus ?? null, lastError: hook.lastError ?? null,
  } : null);

  const state = async (user) => view(personIn(await store.read(), owner(user))?.webhook);

  /** Keeps a new address and makes its secret, returned this once and never again. */
  async function set(user, value) {
    const url = checkUrl(value);
    await resolveTarget(url, lookup);
    const secret = `whsec_${randomBytes(32).toString('base64url')}`;
    return store.change((data) => {
      const person = personMade(data, owner(user), user.login);
      person.webhook = {url: url.href, secret, createdAt: new Date(now()).toISOString(), failures: 0, paused: false};
      return {webhook: view(person.webhook), secret};
    });
  }

  const edit = (user, fn) => store.change((data) => {
    const person = personIn(data, owner(user));
    if (!person?.webhook) throw new InputError('You have no webhook.', 404);
    return fn(person);
  });
  const remove = (user) => edit(user, (person) => { delete person.webhook; return {webhook: null}; });
  /** Starts a paused webhook again, with its count of failures back to none. */
  const resume = (user) => edit(user, (person) => { person.webhook.paused = false; person.webhook.failures = 0; delete person.webhook.failedAt; return {webhook: view(person.webhook)}; });

  /** One signed request. Never throws: `{ok, status, error}`. */
  async function post(hook, event) {
    const body = JSON.stringify(event);
    if (Buffer.byteLength(body) > MAX_BODY) return {ok: false, status: null, error: 'The event is too long.'};
    try {
      const url = checkUrl(hook.url), target = await resolveTarget(url, lookup), seconds = Math.floor(now() / 1000);
      const {status} = await request({url, ...target, body, timeoutMs: TIMEOUT_MS, headers: {
        'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)), 'user-agent': 'Vertex-Harness-Webhook/1',
        'x-harness-event': event.event, 'x-harness-signature': sign(hook.secret, seconds, body),
      }});
      if (status >= 200 && status < 300) return {ok: true, status, error: null};
      return {ok: false, status, error: status >= 300 && status < 400 ? `The webhook answered with a redirect (${status}), which is not followed.` : `The webhook answered ${status}.`};
    } catch (error) { return {ok: false, status: null, error: reason(error)}; }
  }

  /**
   * Writes how a send went; a failure of a real event counts toward the pause.
   * @param left - when the event left (ms): a failure that left within BURST_MS
   *   of the last one counted is the same burst, and is not counted again.
   */
  function record(key, hook, result, counts, left = now()) {
    return store.change((data) => {
      const current = personIn(data, key)?.webhook;
      // Replaced or removed while the request was on its way: nothing to write.
      if (!current || current.createdAt !== hook.createdAt) return null;
      current.lastAt = new Date(now()).toISOString(); current.lastStatus = result.status; current.lastError = result.error;
      // An answer that comes back after the pause is written, but the count that explains the pause is left as it is.
      if (current.paused) { if (result.ok) current.lastOkAt = current.lastAt; }
      else if (result.ok) { current.lastOkAt = current.lastAt; if (counts) { current.failures = 0; delete current.failedAt; } }
      else if (counts && !(Math.abs(left - Date.parse(current.failedAt ?? '')) < BURST_MS)) {
        current.failedAt = new Date(left).toISOString();
        current.failures = (current.failures ?? 0) + 1;
        if (current.failures >= MAX_FAILURES) { current.paused = true; log(`webhook: the webhook of @${personIn(data, key).login} is paused after ${current.failures} failures in a row`); }
      }
      return view(current);
    });
  }

  /** A test event, sent now and answered to the page. It works on a paused webhook too. */
  async function test(user) {
    const key = owner(user), hook = personIn(await store.read(), key)?.webhook;
    if (!hook) throw new InputError('You have no webhook.', 404);
    if (now() - (tested.get(key) ?? -Infinity) < TEST_EVERY_MS) throw new InputError('Wait a few seconds before the next test.', 429);
    tested.set(key, now());
    const result = await post(hook, payload({kind: 'test', title: 'Test from Vertex Harness', body: 'Your webhook is set up.'}, origin, now()));
    return {...result, webhook: await record(key, hook, result, false)};
  }

  /**
   * Sends an event to a person's webhook, if they have one that is not
   * paused. It does not wait: a slow webhook must not hold the pushes of
   * everyone else. `idle()` waits for what is on its way.
   */
  async function send(key, notice) {
    const hook = personIn(await store.read(), key)?.webhook;
    if (!hook || hook.paused) return false;
    const left = now();
    const work = post(hook, payload(notice, origin, left)).then((result) => record(key, hook, result, true, left)).catch((error) => log(`webhook: ${error.message}`));
    flying.add(work);
    work.finally(() => flying.delete(work));
    return true;
  }

  /** The owners (key and login) who have a webhook that is not paused. */
  async function owners() {
    return Object.entries((await store.read()).people ?? {}).filter(([, person]) => person.webhook && !person.webhook.paused).map(([key, person]) => [key, person.login]);
  }

  return {state, set, remove, resume, test, send, owners, async idle() { while (flying.size) await Promise.allSettled([...flying]); }};
}
