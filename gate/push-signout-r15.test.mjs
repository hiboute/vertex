// A browser signed out from another one also loses its push device: the device is kept with the
// sign-in of its browser (the short id of gate/browsers.mjs), told when it is made and by each page after.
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

const browser = () => {
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  return {subscription: () => ({endpoint: `https://fcm.googleapis.com/send/${randomBytes(8).toString('hex')}`, keys: {p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url')}})};
};
const made = async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-push-out-'));
  const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', everyMs: 0, send: async () => 201});
  t.after(async () => { await gate.idle(); gate.dispose(); await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  return {gate, file: async () => JSON.parse(await readFile(join(root, 'push.json'), 'utf8'))};
};
const ada = {id: 7, login: 'ada'}, bob = {id: 8, login: 'bob'};
const labels = async (gate, user) => (await gate.state(user)).devices.map((device) => device.label).sort();

test('a device is kept with the sign-in it was made in, and goes when that sign-in is ended from elsewhere', async (t) => {
  const {gate, file} = await made(t);
  const phone = shortId('phone-key'), laptop = shortId('laptop-key');
  await gate.subscribe(ada, browser().subscription(), 'Phone', undefined, phone);
  await gate.subscribe(ada, browser().subscription(), 'Laptop', undefined, laptop);
  await gate.subscribe(ada, browser().subscription(), 'Old tablet');
  // The same sign-in id under another person is another browser: it stays.
  await gate.subscribe(bob, browser().subscription(), 'Bob', undefined, phone);
  assert.deepEqual((await file()).devices.map((device) => device.session ?? null), [phone, laptop, null, phone]);
  // Nothing of a sign-in reaches a page.
  assert.ok((await gate.state(ada)).devices.every((device) => !('session' in device) && !('endpoint' in device)));

  assert.equal(await gate.signedOut(ada, [phone]), 1);
  assert.deepEqual(await labels(gate, ada), ['Laptop', 'Old tablet']);
  assert.deepEqual(await labels(gate, bob), ['Bob']);
  // Asked again, or with what is no sign-in id: nothing more goes.
  assert.equal(await gate.signedOut(ada, [phone]), 0);
  assert.equal(await gate.signedOut(ada, [null, undefined, '', 'x', {}]), 0);
  assert.equal(await gate.signedOut(ada, null), 0);
  assert.deepEqual(await labels(gate, ada), ['Laptop', 'Old tablet']);
  // What is no sign-in id is not kept with a device.
  await gate.subscribe(ada, browser().subscription(), 'Odd', undefined, '../../etc');
  assert.equal((await file()).devices.at(-1).session, undefined);
});

test('a page ties the device of its browser to the sign-in it has now', async (t) => {
  const {gate, file} = await made(t);
  const old = browser().subscription(), first = shortId('first'), second = shortId('second');
  await gate.subscribe(ada, old, 'Made before sign-ins were kept');
  assert.deepEqual(await gate.here(ada, {endpoint: old.endpoint, session: first}), {known: true});
  assert.equal((await file()).devices[0].session, first);
  // The browser signed in again: the device follows, and the sign-in it had no longer removes it.
  assert.deepEqual(await gate.here(ada, {endpoint: old.endpoint, session: second}), {known: true});
  assert.equal(await gate.signedOut(ada, [first]), 0);
  assert.equal(await gate.signedOut(ada, [second]), 1);
  // Removed: the page hears that the gate no longer has it. So does another person with that address.
  assert.deepEqual(await gate.here(ada, {endpoint: old.endpoint, session: second}), {known: false});
  await gate.subscribe(ada, old, 'Again', undefined, first);
  assert.deepEqual(await gate.here(bob, {endpoint: old.endpoint, session: second}), {known: false});
  assert.equal((await file()).devices[0].session, first);
  assert.deepEqual(await gate.here(ada, {}), {known: false});
});

test('each way of ending a sign-in says which ones ended', () => {
  const rows = new Map([['k1', 'ada'], ['k2', 'ada'], ['k3', 'ada'], ['k4', 'bob']]);
  const sessions = {
    listUserSessions: (login) => [...rows].filter(([, who]) => who === login).map(([key]) => ({key, createdAt: 1, lastSeen: 2, via: 'github', agent: ''})),
    deleteSessionKey: (key) => rows.delete(key),
    deleteUserSessions: (login) => { for (const [key, who] of rows) if (who === login) rows.delete(key); },
  };
  const told = [];
  const browsers = createBrowsers({sessions, ended: (login, ids) => told.push([login, ids])});
  browsers.signOut('ada', shortId('k2'), 'k1');
  assert.deepEqual(told.pop(), ['ada', [shortId('k2')]]);
  rows.set('k2', 'ada');
  browsers.signOutOthers('ada', 'k1');
  assert.deepEqual(told.pop(), ['ada', [shortId('k3'), shortId('k2')]]);
  // Nothing ended: nothing is told.
  browsers.signOutOthers('ada', 'k1');
  assert.equal(told.length, 0);
  browsers.signOutEverywhere('bob', 'ada');
  assert.deepEqual(told.pop(), ['bob', [shortId('k4')]]);
  // A failure in what follows a sign-out never undoes it.
  const failing = createBrowsers({sessions, ended: () => { throw new Error('no'); }});
  assert.equal(failing.signOut('ada', shortId('k1'), 'k1').current, true);
  assert.equal(rows.size, 0);
});

test('a page tells the gate the address its browser holds, and lets go of one the gate no longer has', async () => {
  const open = async (answer, subscription) => {
    const calls = [];
    const navigator = {serviceWorker: {register: async () => ({}), getRegistration: async (scope) => { calls.push(['registration', scope]); return subscription ? {pushManager: {getSubscription: async () => subscription}} : undefined; }}};
    let run = null;
    const fetch = async (url, how = {}) => { calls.push([url, how.body ? JSON.parse(how.body) : null, how.headers?.['x-harness']]); return {ok: answer !== null, json: async () => answer}; };
    vm.runInNewContext(PAGE_JS, {window: {__harnessBadge: true}, navigator, document: {}, location: {hash: ''}, fetch, JSON, Promise, setTimeout: (handler) => { if (run) handler(); else run = handler; }});
    await run();
    return calls;
  };
  const sub = () => { const value = {endpoint: 'https://fcm.googleapis.com/send/abc', gone: 0, unsubscribe: async () => { value.gone++; return true; }}; return value; };
  const kept = sub();
  assert.deepEqual(await open({known: true}, kept), [['registration', '/__harness/'], ['/__harness/api/push', {action: 'here', endpoint: kept.endpoint}, '1']]);
  assert.equal(kept.gone, 0);
  const removed = sub();
  await open({known: false}, removed);
  assert.equal(removed.gone, 1);
  // The gate did not answer (signed out, or away): the browser keeps what it has.
  const unsure = sub();
  await open(null, unsure);
  assert.equal(unsure.gone, 0);
  // No subscription: nothing is asked.
  assert.deepEqual(await open({known: true}, null), [['registration', '/__harness/']]);
});
