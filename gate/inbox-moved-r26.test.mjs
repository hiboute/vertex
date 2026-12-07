// Round 15 hardening: the moment an hour more was given is kept with the limit of a wait (from the feed, `waitMoreAt`), so that
// the Notifications page can say "Moved by one hour at" when the hour was given elsewhere, and while the agent is not running.
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createInbox, inboxPage} from './inbox.mjs';

const T0 = Date.parse('2026-11-11T09:00:00.000Z'), iso = (ms) => new Date(ms).toISOString();
const WAIT = `publish@${iso(T0)}`;

test('the limit the inbox keeps of a wait says when it was moved by an hour, also on the page while the agent is not running', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-moved-r26-'));
  const inbox = createInbox({storagePath: join(root, 'inbox.json'), now: () => T0});
  t.after(async () => { await inbox.idle(); await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  const one = inbox.add('ada', 'ada', {kind: 'mission_waiting', title: 'A mission waits for you', body: 'r1: say Go or Stop.', tag: 'run:r1', waitId: WAIT});
  const feed = (more) => [{id: 'r1', status: 'waiting', waitId: WAIT, waitUntil: iso(T0 + (more ? 90 : 30) * 60_000), waitDefault: 'stop', ...(more ? {waitMoreAt: iso(T0 + 5 * 60_000)} : {})}];
  inbox.waitsSeen('ada', feed(false));
  assert.deepEqual(inbox.get('ada', one.id).wait.limit, {until: iso(T0 + 30 * 60_000), answer: 'stop'});
  assert.equal(inbox.waitsSeen('ada', feed(true)), 1);
  assert.deepEqual(inbox.get('ada', one.id).wait.limit, {until: iso(T0 + 90 * 60_000), answer: 'stop', movedAt: iso(T0 + 5 * 60_000)});
  assert.equal(inbox.waitsSeen('ada', feed(true)), 0, 'the same reading again changes nothing');
  // Their agent is not running: the line of the time left carries the moment, as it does when the agent says it.
  const html = inboxPage({items: inbox.list('ada'), open: null});
  assert.match(html, new RegExp(`data-left data-until="${iso(T0 + 90 * 60_000)}" data-default="stop" data-moved="${iso(T0 + 5 * 60_000)}" data-away`));
  // A moment that is no date is not kept.
  inbox.waitsSeen('ada', [{...feed(true)[0], waitMoreAt: '"><b>'}]);
  assert.deepEqual(inbox.get('ada', one.id).wait.limit, {until: iso(T0 + 90 * 60_000), answer: 'stop'});
  // The wait still passes at its limit as before.
  assert.deepEqual(inbox.waitsPast('ada', T0 + 91 * 60_000).map((wait) => wait.until), [T0 + 90 * 60_000]);
});
