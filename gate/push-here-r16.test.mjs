// The page that says "this browser holds a subscription" (gate/pwa-client.mjs) and what the gate does
// with it (gate/push.mjs `here`): nothing of one person is untied or taken by another, and a browser
// that is turning notifications on at that very moment keeps its subscription.
import assert from 'node:assert/strict';
import {createECDH, randomBytes} from 'node:crypto';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import {createBrowsers, shortId} from './browsers.mjs';
import {createPushGate} from './push.mjs';
import {PAGE_JS} from './pwa-client.mjs';

const subscription = () => {
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  return {endpoint: `https://fcm.googleapis.com/send/${randomBytes(8).toString('hex')}`, keys: {p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url')}};
};
const made = async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-push-here-'));
  const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', everyMs: 0, send: async () => 201});
  t.after(async () => { await gate.idle(); gate.dispose(); await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  return {gate, file: async () => JSON.parse(await readFile(join(root, 'push.json'), 'utf8'))};
};
const ada = {id: 7, login: 'ada'}, bob = {id: 8, login: 'bob'};
const labels = async (gate, user) => (await gate.state(user)).devices.map((device) => device.label).sort();

/** A page in small: `answers` are what the gate says to each `here`, in order (null: no good answer). Timers run at once. */
async function page(answers, held) {
  const asked = [];
  let current = held;
  const navigator = {serviceWorker: {register: async () => ({}), getRegistration: async () => ({pushManager: {getSubscription: async () => current}})}};
  const fetch = async (url, how = {}) => { asked.push(JSON.parse(how.body)); const answer = answers.length > 1 ? answers.shift() : answers[0]; return {ok: answer !== null, json: async () => answer}; };
  const timers = [];
  vm.runInNewContext(PAGE_JS, {window: {__harnessBadge: true}, navigator, document: {}, location: {hash: ''}, fetch, JSON, Promise, setTimeout: (handler, ms) => { timers.push(ms); return Promise.resolve().then(handler); }});
  // Everything the page set going has ended once nothing new was asked for a few turns of the loop.
  for (let quiet = 0, seen = -1; quiet < 5;) { await new Promise((resolve) => setImmediate(resolve)); if (asked.length + timers.length === seen) quiet++; else { quiet = 0; seen = asked.length + timers.length; } }
  return {asked, timers, swap: (next) => { current = next; }};
}
const held = () => { const value = {endpoint: 'https://fcm.googleapis.com/send/abc', gone: 0, unsubscribe: async () => { value.gone++; return true; }}; return value; };

test('a browser that is turning notifications on while its page asks keeps its subscription', async () => {
  // The page asks before the subscription reached the gate (Settings posts it a moment after the browser made it):
  // the gate does not know it yet. Asked again a moment later, it does.
  const fresh = held();
  const {asked} = await page([{known: false}, {known: true}], fresh);
  assert.equal(fresh.gone, 0, 'the subscription the person just made is kept');
  assert.deepEqual(asked, [{action: 'here', endpoint: fresh.endpoint}, {action: 'here', endpoint: fresh.endpoint}]);
  // Still unknown the second time: it was removed from elsewhere, and the browser lets go of it.
  const removed = held();
  assert.equal((await page([{known: false}], removed)).asked.length, 2);
  assert.equal(removed.gone, 1);
  // Known at once: asked once.
  const kept = held();
  assert.equal((await page([{known: true}], kept)).asked.length, 1);
  assert.equal(kept.gone, 0);
  // The second answer did not come (signed out meanwhile, or the gate is away): nothing is let go of.
  const unsure = held();
  await page([{known: false}, null], unsure);
  assert.equal(unsure.gone, 0);
});

test('nobody unties or takes the device of another person, and a page with no sign-in changes nothing', async (t) => {
  const {gate, file} = await made(t);
  const phone = subscription(), mine = shortId('ada-phone'), other = shortId('bob-laptop');
  await gate.subscribe(ada, phone, 'Phone', undefined, mine);
  await gate.subscribe(bob, subscription(), 'Laptop', undefined, other);
  // Bob names Ada's address: nothing of hers moves, and he hears only that he has no such device.
  assert.deepEqual(await gate.here(bob, {endpoint: phone.endpoint, session: other}), {known: false});
  assert.equal((await file()).devices.find((device) => device.label === 'Phone').session, mine);
  // His own sign-out, or an admin signing him out everywhere, removes nothing of hers, even under her sign-in id.
  assert.equal(await gate.signedOut(bob, [mine, other]), 1);
  assert.deepEqual([await labels(gate, ada), await labels(gate, bob)], [['Phone'], []]);
  await assert.rejects(gate.unsubscribe(bob, {endpoint: phone.endpoint}), /Device not found/);
  // A page asked with no sign-in the gate can name (a token, a cookie it does not know): the device stays tied as it was.
  for (const session of [null, undefined, false, '', 'nope', 12]) assert.deepEqual(await gate.here(ada, {endpoint: phone.endpoint, session}), {known: true});
  assert.equal((await file()).devices[0].session, mine);
  // What is no address is no device.
  for (const endpoint of [undefined, null, 7, {}, [phone.endpoint]]) assert.deepEqual(await gate.here(ada, {endpoint, session: mine}), {known: false});
});

test('two browsers of one person: signing the other one out removes its device only, a device with no sign-in stays', async (t) => {
  const {gate} = await made(t);
  const rows = new Map([['k-laptop', 'ada'], ['k-phone', 'ada'], ['k-bob', 'bob']]);
  const sessions = {
    listUserSessions: (login) => [...rows].filter(([, who]) => who === login).map(([key]) => ({key, createdAt: 1, lastSeen: 2, via: 'github', agent: ''})),
    deleteSessionKey: (key) => rows.delete(key), deleteUserSessions: (login) => { for (const [key, who] of rows) if (who === login) rows.delete(key); },
  };
  const people = {ada, bob}, ends = [];
  // As gate.mjs wires it.
  const browsers = createBrowsers({sessions, ended: (login, ids) => { ends.push(gate.signedOut(people[login], ids)); }});
  await gate.subscribe(ada, subscription(), 'Laptop', undefined, shortId('k-laptop'));
  await gate.subscribe(ada, subscription(), 'Phone', undefined, shortId('k-phone'));
  await gate.subscribe(ada, subscription(), 'Made long ago');
  await gate.subscribe(bob, subscription(), 'Bob', undefined, shortId('k-bob'));
  browsers.signOutOthers('ada', 'k-laptop');
  await Promise.all(ends);
  assert.deepEqual([await labels(gate, ada), await labels(gate, bob)], [['Laptop', 'Made long ago'], ['Bob']]);
  // The phone signs in again and turns notifications on again: a new sign-in, a new device. The old row is gone, so nothing ends twice.
  rows.set('k-phone-2', 'ada');
  await gate.subscribe(ada, subscription(), 'Phone', undefined, shortId('k-phone-2'));
  assert.throws(() => browsers.signOut('ada', shortId('k-phone'), 'k-laptop'), /already signed out/);
  // An admin signs her out everywhere: every device of a sign-in goes, the one with none stays.
  browsers.signOutEverywhere('ada', 'bob');
  await Promise.all(ends);
  assert.deepEqual([await labels(gate, ada), await labels(gate, bob)], [['Made long ago'], ['Bob']]);
});
