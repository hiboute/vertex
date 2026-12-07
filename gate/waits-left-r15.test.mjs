// Round 10, item 9: the entry of a wait for Go says how long is left before its limit and what
// happens then ("the step starts by itself" for Go by default, or "the run stops"); no limit says so.
import assert from 'node:assert/strict';
import test from 'node:test';
import {inboxPage} from './inbox.mjs';
import {createWaits, leftHtml, leftLive, leftText, limitOf} from './waits.mjs';

const NOW = Date.parse('2026-11-11T09:00:00.000Z'), MIN = 60_000, HOUR = 60 * MIN;
const ada = {login: 'ada', role: 'member'};

test('the time left, in words a person reads at a glance, and what happens at the limit', () => {
  const left = (ms, answer) => leftText(NOW + ms, NOW, answer);
  assert.equal(left(12 * MIN, 'go'), '12 min left, then the step starts by itself.');
  assert.equal(left(12 * MIN, 'stop'), '12 min left, then the run stops.');
  assert.equal(left(12 * MIN), '12 min left, then the run stops.', 'Stop is the default');
  // Never less than what is left: 61 seconds read "2 min", and seconds are counted under a minute.
  assert.equal(left(61_000), '2 min left, then the run stops.');
  assert.equal(left(60_000), '1 min left, then the run stops.');
  assert.equal(left(59_001), '1 min left, then the run stops.');
  assert.equal(left(59_000), '59 s left, then the run stops.');
  assert.equal(left(45_000, 'go'), '45 s left, then the step starts by itself.');
  assert.equal(left(1), '1 s left, then the run stops.');
  assert.equal(left(HOUR), '1 h left, then the run stops.');
  assert.equal(left(HOUR + 5 * MIN), '1 h 5 min left, then the run stops.');
  assert.equal(left(23 * HOUR + 59 * MIN + 1), '1 day left, then the run stops.');
  assert.equal(left(25 * HOUR), '1 day 1 h left, then the run stops.');
  assert.equal(left(7 * 24 * HOUR, 'go'), '7 days left, then the step starts by itself.');
  // At the limit and after it: what happens, until the harness has done it.
  assert.equal(left(0, 'go'), 'The limit has passed: the step starts by itself.');
  assert.equal(left(-5 * MIN), 'The limit has passed: the run stops.');
  for (const none of [null, undefined, NaN, '']) assert.equal(leftText(none, NOW, 'go'), 'No limit: it waits until you answer.');
  // The page runs the function as it is written: it stands on its own.
  const again = new Function(`return (${leftText})`)();
  assert.equal(again(NOW + 90_000, NOW, 'go'), '2 min left, then the step starts by itself.');
  assert.equal(typeof new Function(`return (${leftLive})`)(), 'function');
});

const waiting = (wait) => ({id: 'run1', revision: 3, status: 'waiting', wait: {stepId: 'publish', askedAt: '2026-11-11T08:50:00.000Z', ...wait}, steps: [{id: 'publish', status: 'pending', attempts: 0, go: {askedAt: '2026-11-11T08:50:00.000Z'}}]});

test('the limit of the wait a run has open, read from the person\'s own missions', async () => {
  assert.deepEqual(limitOf(waiting({until: '2026-11-11T09:20:00.000Z', limitMinutes: 30, defaultAnswer: 'go'})), {until: '2026-11-11T09:20:00.000Z', answer: 'go'});
  assert.deepEqual(limitOf(waiting({until: '2026-11-11T09:20:00.000Z', limitMinutes: 30})), {until: '2026-11-11T09:20:00.000Z', answer: 'stop'});
  assert.deepEqual(limitOf(waiting({until: null, limitMinutes: null})), {until: null, answer: 'stop'});
  assert.deepEqual(limitOf(waiting({until: 'not a date', defaultAnswer: 'go'})), {until: null, answer: 'stop'}, 'a default without a limit never comes');
  assert.equal(limitOf({id: 'run1', status: 'running', wait: null, steps: []}), null);
  const runs = [waiting({until: '2026-11-11T09:20:00.000Z', defaultAnswer: 'go'}), {...waiting({until: null}), id: 'run2'}, {id: 'run3', status: 'running', steps: []}];
  const open = await createWaits({dsh: () => async () => ({status: 200, body: Buffer.from(JSON.stringify({runs}))})}).open(ada);
  assert.deepEqual([open.limit('run1'), open.limit('run2'), open.limit('run3'), open.limit('nope')], [{until: '2026-11-11T09:20:00.000Z', answer: 'go'}, {until: null, answer: 'stop'}, null, null]);
});

test('the line of the entry: a date and one of two words, nothing else from the run', () => {
  assert.equal(leftHtml({until: '2026-11-11T09:20:00.000Z', answer: 'go'}, NOW), '<span class="left mut" style="font-size:14px" data-left data-until="2026-11-11T09:20:00.000Z" data-default="go">20 min left, then the step starts by itself.</span>');
  assert.equal(leftHtml({until: null, answer: 'stop'}, NOW), '<span class="left mut" style="font-size:14px" data-left data-until="" data-default="stop">No limit: it waits until you answer.</span>');
  assert.equal(leftHtml(null, NOW), ''); assert.equal(leftHtml(undefined, NOW), '');
  const odd = leftHtml({until: '"><script>alert(1)</script>', answer: '"><b>'}, NOW);
  assert.ok(!odd.includes('<script') && !odd.includes('<b>'), odd);
});

test('the inbox page: the entry of an open wait says the time left beside Go and Stop, and a wait with no limit says so', () => {
  const entry = (run) => ({id: `e-${run}`, kind: 'mission_waiting', title: 'A mission waits for you', body: `${run}: say Go or Stop before the step "Publish"`, at: '2026-11-11T08:50:00.000Z', link: '/#vx-panel=missions', read: false, wait: {runId: run, waitId: 'publish@2026-11-11T08:50:00.000Z'}});
  const until = new Date(Date.now() + 2 * HOUR + 30_000).toISOString();
  const limits = {timed: {until, answer: 'go'}, stops: {until, answer: 'stop'}, open: {until: null, answer: 'stop'}};
  const open = Object.assign(new Map(Object.keys(limits).map((run) => [run, 'publish@2026-11-11T08:50:00.000Z'])), {limit: (run) => limits[run] ?? null});
  const html = inboxPage({items: Object.keys(limits).map(entry), open});
  const lines = [...html.matchAll(/<span class="left mut"[^>]*data-default="(\w+)">([^<]*)<\/span>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(lines, [['go', '2 h 1 min left, then the step starts by itself.'], ['stop', '2 h 1 min left, then the run stops.'], ['stop', 'No limit: it waits until you answer.']]);
  assert.match(html, /\(function leftLive\(doc, serverNow, text\)[\s\S]+\)\(document, \d{13}, function leftText\(/, 'the page keeps the lines true by itself');
  // Their dsh is away, the wait is closed, or the entry was answered: no Go and Stop, and no time left either.
  for (const page of [inboxPage({items: [entry('timed')], open: null}), inboxPage({items: [entry('timed')], open: new Map()}), inboxPage({items: [{...entry('timed'), outcome: 'started'}], open})]) assert.ok(!page.includes('data-left data-until'), 'no line');
  // A reading that says nothing of limits (an older one): Go and Stop as before.
  const plain = inboxPage({items: [entry('timed')], open: new Map([['timed', 'publish@2026-11-11T08:50:00.000Z']])});
  assert.match(plain, /data-answer="go"/); assert.ok(!plain.includes('data-left data-until'));
  assert.ok(!html.includes(String.fromCharCode(0x2014)));
});
