// The gate's word for who asks (kit/attest.js): what the gate signs, a plugin's program verifies,
// and every way a header is not that word is refused with its reason.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { ATTEST_HEADER, AttestError, CLAIMS, VIAS, bodyHash, newJti, replayCache, signAttest, verifyAttest } from './attest.js';

const KEY = crypto.randomBytes(32).toString('base64url');
const NOW = 1_800_000_000_000;
const payload = (over = {}) => ({ iss: 'vertex-gate', aud: 'steel', sub: '4242', id: 4242, login: 'ada', role: 'admin', iat: NOW / 1000, jti: newJti(), m: 'GET', p: '/sessions?live=1', b: bodyHash(), boot: 'boot-1', ...over });
const ask = (over = {}) => ({ aud: 'steel', method: 'GET', path: '/sessions?live=1', now: NOW, ...over });
// A word the gate would not sign, signed all the same: what a program must refuse by itself.
const forged = (said) => { const signed = `v1.${Buffer.from(JSON.stringify(said)).toString('base64url')}`; return `${signed}.${crypto.createHmac('sha256', Buffer.from(KEY, 'base64url')).update(signed).digest('base64url')}`; };
const refused = (fn, reason) => assert.throws(fn, (e) => e instanceof AttestError && e.reason === reason && e.message === `Attestation refused: ${reason}`, reason);

test('a signed word verifies and gives back what the gate said', () => {
  const said = payload({ accessEmail: 'ada@example.com' });
  const header = signAttest(KEY, said);
  assert.match(header, /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
  // What the gate said, and that a person is behind it: a word without "via" is a person's.
  assert.deepEqual(verifyAttest(KEY, header, ask()), { ...said, via: 'person' });
  // The key as bytes is the same key.
  assert.deepEqual(verifyAttest(Buffer.from(KEY, 'base64url'), header, ask()), { ...said, via: 'person' });
  // The signature is the HMAC-SHA256 of "v1.<payload>", so any other implementation can check it.
  const [v, body, sig] = header.split('.');
  assert.equal(sig, crypto.createHmac('sha256', Buffer.from(KEY, 'base64url')).update(`${v}.${body}`).digest('base64url'));
  assert.equal(ATTEST_HEADER, 'x-vertex-attest');
  assert.deepEqual(CLAIMS, ['id', 'login', 'role', 'accessEmail']);
  assert.equal(bodyHash(''), bodyHash());
  assert.equal(bodyHash(Buffer.from('a')), crypto.createHash('sha256').update('a').digest('hex'));
});

test('a header that was touched, or made with another key, is refused', () => {
  const header = signAttest(KEY, payload());
  const [v, body, sig] = header.split('.');
  const forged = Buffer.from(JSON.stringify({ ...payload(), role: 'admin', login: 'eve' })).toString('base64url');
  refused(() => verifyAttest(KEY, `${v}.${forged}.${sig}`, ask()), 'bad signature');
  refused(() => verifyAttest(KEY, `${v}.${body}.${sig.slice(0, -2)}AA`, ask()), 'bad signature');
  refused(() => verifyAttest(KEY, `${v}.${body}.${sig.slice(0, 20)}`, ask()), 'bad signature');
  refused(() => verifyAttest(crypto.randomBytes(32).toString('base64url'), header, ask()), 'bad signature');
  refused(() => verifyAttest(KEY, signAttest(crypto.randomBytes(32), payload()), ask()), 'bad signature');
});

test('a malformed header, a malformed payload or a missing key is refused', () => {
  const header = signAttest(KEY, payload());
  const [, body, sig] = header.split('.');
  for (const bad of [undefined, null, '', 42, 'v1', `v1.${body}`, `v2.${body}.${sig}`, `v1.${body}.${sig}.more`, `v1.${body}+.${sig}`, `v1..${sig}`, `Bearer ${header}`]) refused(() => verifyAttest(KEY, bad, ask()), typeof bad === 'string' && bad ? 'malformed header' : 'no header');
  const signRaw = (text) => { const signed = `v1.${Buffer.from(text).toString('base64url')}`; return `${signed}.${crypto.createHmac('sha256', Buffer.from(KEY, 'base64url')).update(signed).digest('base64url')}`; };
  for (const text of ['not json', '[]', '"word"', 'null']) refused(() => verifyAttest(KEY, signRaw(text), ask()), 'malformed payload');
  for (const key of [undefined, '', 'short', crypto.randomBytes(8), 'not base64url !', {}]) {
    refused(() => verifyAttest(key, header, ask()), 'no usable key (32 bytes, in base64url)');
    refused(() => signAttest(key, payload()), 'no usable key (32 bytes, in base64url)');
  }
  refused(() => signAttest(KEY, 'text'), 'the payload is not an object');
});

test('a word for another program, from another issuer or about nobody is refused', () => {
  refused(() => verifyAttest(KEY, signAttest(KEY, payload({ aud: 'voicebox' })), ask()), 'wrong audience');
  refused(() => verifyAttest(KEY, signAttest(KEY, payload()), ask({ aud: 'voicebox' })), 'wrong audience');
  // A program that does not say who it is believes nothing.
  refused(() => verifyAttest(KEY, signAttest(KEY, payload()), ask({ aud: undefined })), 'wrong audience');
  refused(() => verifyAttest(KEY, signAttest(KEY, payload({ iss: 'someone' })), ask()), 'wrong issuer');
  refused(() => verifyAttest(KEY, forged(payload({ sub: '' })), ask()), 'no subject');
  refused(() => verifyAttest(KEY, forged(payload({ sub: 4242 })), ask()), 'no subject');
  refused(() => verifyAttest(KEY, signAttest(KEY, payload({ jti: undefined })), ask()), 'no jti');
});

test('a word is 30 seconds old at most, on either side of the clock', () => {
  const header = signAttest(KEY, payload());
  assert.ok(verifyAttest(KEY, header, ask({ now: NOW + 30_000 })));
  assert.ok(verifyAttest(KEY, header, ask({ now: NOW - 30_000 })));
  refused(() => verifyAttest(KEY, header, ask({ now: NOW + 30_001 })), 'stale');
  refused(() => verifyAttest(KEY, header, ask({ now: NOW - 30_001 })), 'stale');
  refused(() => verifyAttest(KEY, signAttest(KEY, payload({ iat: 'now' })), ask()), 'stale');
  refused(() => verifyAttest(KEY, signAttest(KEY, payload({ iat: undefined })), ask()), 'stale');
});

test('a word holds for its own method, path and body', () => {
  const header = signAttest(KEY, payload());
  refused(() => verifyAttest(KEY, header, ask({ method: 'DELETE', seen: replayCache() })), 'method mismatch');
  refused(() => verifyAttest(KEY, header, ask({ method: undefined })), 'method mismatch');
  refused(() => verifyAttest(KEY, header, ask({ path: '/sessions' })), 'path mismatch');
  refused(() => verifyAttest(KEY, header, ask({ path: '/sessions?live=2' })), 'path mismatch');
  refused(() => verifyAttest(KEY, header, ask({ path: undefined })), 'path mismatch');
  refused(() => verifyAttest(KEY, header, ask({ body: 'x' })), 'body mismatch');
  // The method is compared as the request line has it, whatever the case the program reads it in.
  assert.ok(verifyAttest(KEY, header, ask({ method: 'get' })));
  const body = JSON.stringify({ url: 'https://example.com' });
  const post = signAttest(KEY, payload({ m: 'POST', p: '/open', b: bodyHash(body) }));
  assert.ok(verifyAttest(KEY, post, ask({ method: 'POST', path: '/open', body: Buffer.from(body), seen: replayCache() })));
  refused(() => verifyAttest(KEY, post, ask({ method: 'POST', path: '/open', body: `${body} `, seen: replayCache() })), 'body mismatch');
  refused(() => verifyAttest(KEY, post, ask({ method: 'POST', path: '/open', seen: replayCache() })), 'body mismatch');
});

test('a word that changes something is taken once; a reading may be asked again', () => {
  const seen = replayCache();
  const post = signAttest(KEY, payload({ m: 'POST', p: '/open' }));
  const again = ask({ method: 'POST', path: '/open', seen });
  assert.ok(verifyAttest(KEY, post, again));
  refused(() => verifyAttest(KEY, post, again), 'replayed');
  // Without a cache a write is not believed at all.
  refused(() => verifyAttest(KEY, post, ask({ method: 'POST', path: '/open' })), 'a write needs a replay cache');
  // A refused word is not kept: a wrong body does not burn the jti of the right request.
  const other = signAttest(KEY, payload({ m: 'DELETE', p: '/open' }));
  refused(() => verifyAttest(KEY, other, ask({ method: 'DELETE', path: '/open', body: 'x', seen })), 'body mismatch');
  assert.ok(verifyAttest(KEY, other, ask({ method: 'DELETE', path: '/open', seen })));
  const get = signAttest(KEY, payload());
  assert.ok(verifyAttest(KEY, get, ask({ seen })));
  assert.ok(verifyAttest(KEY, get, ask({ seen })));
  assert.ok(verifyAttest(KEY, signAttest(KEY, payload({ m: 'HEAD' })), ask({ method: 'HEAD' })));
});

test('the replay cache forgets after a minute, and refuses new words when it is full', () => {
  const cache = replayCache();
  assert.equal(cache.seen('a', 1000), false);
  assert.equal(cache.seen('a', 1000 + 59_999), true);
  assert.equal(cache.seen('a', 1000 + 60_000), false);
  assert.equal(cache.size, 1);
  const small = replayCache({ ttl: 100, max: 2 });
  assert.equal(small.seen('a', 0), false);
  assert.equal(small.seen('b', 50), false);
  assert.equal(small.seen('c', 60), true);
  assert.equal(small.seen('c', 100), false);
  assert.equal(small.size, 2);
});

test('via: who is behind a word, and a word that is not a person\'s never passes for one', () => {
  assert.deepEqual(VIAS, ['person', 'public', 'gate', 'dsh']);
  const bare = ({ sub: _sub, id: _id, login: _login, role: _role, ...rest }) => rest;
  const open = bare(payload({ via: 'public', m: 'POST' }));
  const own = bare(payload({ via: 'gate' }));
  const through = bare(payload({ via: 'dsh', dsh: { sub: '4242', login: 'ada', role: 'admin' } }));
  // A verifier that says nothing of "via" takes a person's word and no other.
  assert.equal(verifyAttest(KEY, signAttest(KEY, payload({ via: 'person' })), ask()).via, 'person');
  refused(() => verifyAttest(KEY, signAttest(KEY, open), ask({ method: 'POST', seen: replayCache() })), 'came via public, not person');
  refused(() => verifyAttest(KEY, signAttest(KEY, own), ask()), 'came via gate, not person');
  refused(() => verifyAttest(KEY, signAttest(KEY, through), ask()), 'came via dsh, not person');
  // One that asks for a kind gets that kind, and is told which.
  const got = verifyAttest(KEY, signAttest(KEY, open), ask({ method: 'POST', seen: replayCache(), via: 'public' }));
  assert.deepEqual([got.via, got.sub, got.role, got.login, got.id], ['public', undefined, undefined, undefined, undefined]);
  assert.equal(verifyAttest(KEY, signAttest(KEY, own), ask({ via: 'gate' })).via, 'gate');
  assert.deepEqual(verifyAttest(KEY, signAttest(KEY, through), ask({ via: ['person', 'dsh'] })).dsh, { sub: '4242', login: 'ada', role: 'admin' });
  refused(() => verifyAttest(KEY, signAttest(KEY, payload()), ask({ via: 'public' })), 'came via person, not public');
  refused(() => verifyAttest(KEY, signAttest(KEY, own), ask({ via: ['public', 'dsh'] })), 'came via gate, not public or dsh');
  for (const via of ['anyone', [], ['person', 'root'], null]) refused(() => verifyAttest(KEY, signAttest(KEY, payload()), ask({ via })), '"via" must be among person, public, gate, dsh');

  // The gate does not sign a word that names a person where none is: not `sub`, not one claim.
  for (const via of ['public', 'gate', 'dsh']) {
    for (const claim of [{ sub: '4242' }, { role: 'admin' }, { login: 'ada' }, { id: 4242 }, { accessEmail: 'ada@example.com' }]) {
      const said = { ...bare(payload({ via, ...(via === 'dsh' ? { dsh: { sub: '4242', login: 'ada', role: 'admin' } } : {}) })), ...claim };
      refused(() => signAttest(KEY, said), `a person named on a word that came via ${via}`);
      // And were one signed all the same, a program refuses it, even one that takes this kind.
      refused(() => verifyAttest(KEY, forged(said), ask({ via })), `a person named on a word that came via ${via}`);
      refused(() => verifyAttest(KEY, forged(said), ask()), `a person named on a word that came via ${via}`);
    }
  }
  refused(() => signAttest(KEY, payload({ via: 'root' })), 'unknown via');
  refused(() => verifyAttest(KEY, forged(payload({ via: 'root' })), ask({ via: VIAS })), 'unknown via');
  refused(() => signAttest(KEY, payload({ dsh: { sub: '1', login: 'x' } })), 'a dsh named on a word for a person');
  refused(() => signAttest(KEY, { ...own, dsh: { sub: '1', login: 'x' } }), 'a dsh named on a word that came via gate');
  for (const dsh of [undefined, null, 'ada', {}, { sub: 4242, login: 'ada' }, { sub: '4242' }, { sub: '', login: 'ada' }]) refused(() => signAttest(KEY, { ...through, dsh }), 'no dsh named');
  // A person's word still needs its person.
  refused(() => signAttest(KEY, bare(payload())), 'no subject');

  // A program whose kit is older than "via" (it asks for a `sub`, as verifyAttest did) refuses all three kinds.
  const before = (said) => typeof said.sub === 'string' && said.sub !== '';
  assert.deepEqual([open, own, through].map(before), [false, false, false]);
  // And one that decides on the role alone, as an admin-only panel does, finds none.
  assert.deepEqual([open, own, through].map((said) => said.role), [undefined, undefined, undefined]);
});
