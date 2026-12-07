// Round 16 hardening: the load of the Notifications page and the readings of open pages share one question to the person's agent
// (gate/pwa.mjs `openFor`). An agent that fails, that is not running, or that is asked for someone with no login must not leave
// that shared question behind: the page draws, and the next load asks again.
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createInbox} from './inbox.mjs';
import {createPwa} from './pwa.mjs';
import {WAIT_TEXT, createWaits} from './waits.mjs';

const T0 = Date.parse('2026-11-11T09:00:00.000Z'), iso = (ms) => new Date(ms).toISOString();
const WAIT = `publish@${iso(T0)}`;
const waitingRun = (id) => ({id, revision: 1, status: 'waiting', wait: {stepId: 'publish', askedAt: iso(T0), until: iso(T0 + 30 * 60_000), defaultAnswer: 'stop'}, steps: [{id: 'publish', title: 'Publish', status: 'pending', attempts: 0}]});

async function setup(t, dsh) {
  const root = await mkdtemp(join(tmpdir(), 'inbox-load-r28-app-'));
  const inbox = createInbox({storagePath: join(root, 'inbox.json'), now: () => T0});
  t.after(async () => { await inbox.idle(); await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  const pwa = createPwa({waitMs: 20_000, waits: createWaits({dsh}), inbox: {list: (me) => inbox.list(me.login), read: () => 0, readAll: () => 0, get: (me, id) => inbox.get(me.login, id)}});
  const get = async (login, path, headers = {}) => {
    const out = {text: ''};
    await pwa.handle({method: 'GET', headers}, {writeHead(status) { out.status = status; }, end(text) { out.text = String(text ?? ''); }}, {me: {login}, url: new URL(path, 'https://harness.example'), trusted: false});
    return out;
  };
  inbox.add('ada', 'ada', {kind: 'mission_waiting', title: 'A mission waits for you', body: 'r1: say Go or Stop.', tag: 'run:r1', waitId: WAIT});
  return {page: () => get('ada', '/__harness/inbox'), read: async () => JSON.parse((await get('ada', '/__harness/api/inbox', {'x-harness-waits': '1'})).text)};
}

test('an agent that fails once: the page says to open the app, and the next load and the next reading ask again and offer Go and Stop', async (t) => {
  let asks = 0;
  const {page, read} = await setup(t, () => async () => { if (++asks === 1) throw new Error('socket hang up'); return {status: 200, body: Buffer.from(JSON.stringify({runs: [waitingRun('r1')]}))}; });
  const first = await page();
  assert.equal(first.status, 200);
  assert.ok(first.text.includes(WAIT_TEXT.away));
  assert.doesNotMatch(first.text, /data-answer="go"/);
  assert.equal(asks, 1);
  const second = await page();
  assert.match(second.text, /data-answer="go"/);
  assert.match(second.text, /data-answer="stop"/);
  assert.equal(asks, 2, 'the failed question was not kept: the agent was asked again');
  assert.equal((await read()).items[0].ended, undefined);
  assert.equal(asks, 3);
});

test('an agent that is not running is never asked, by a load or by a reading, and both say nothing is known', async (t) => {
  let made = 0;
  const {page, read} = await setup(t, () => { made++; return null; });
  for (let i = 0; i < 2; i++) {
    const out = await page();
    assert.equal(out.status, 200);
    assert.ok(out.text.includes(WAIT_TEXT.away));
    assert.match(out.text, /data-left-unknown/);
    const got = await read();
    assert.equal(got.items[0].ended, undefined, 'no reading saw it closed: nothing is said of its end');
    assert.equal(got.over, WAIT_TEXT.over);
  }
  assert.equal(made, 4, 'each load and each reading looked for the agent, and found none');
});

test('an agent that answers with something that is not the missions: the load and the reading draw as for an agent that is away', async (t) => {
  const {page, read} = await setup(t, () => async () => ({status: 200, body: Buffer.from('<html>restarting</html>')}));
  const out = await page();
  assert.equal(out.status, 200);
  assert.ok(out.text.includes(WAIT_TEXT.away));
  assert.equal((await read()).items[0].ended, undefined);
});
