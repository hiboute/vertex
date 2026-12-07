// Round 15 (issue 147, item 7), what the gate reads of a wait: the limit of a wait that was given an hour more says when
// (`movedAt`), and the line of the Notifications page carries it for the device to write in its own time.
import assert from 'node:assert/strict';
import test from 'node:test';
import {leftHtml, limitOf} from './waits.mjs';

const NOW = Date.parse('2026-11-12T11:00:00.000Z'), H = 3_600_000, iso = (ms) => new Date(ms).toISOString();
const asked = iso(NOW);
const waiting = (wait = {}) => ({id: 'run-1', status: 'waiting', revision: 4, wait: {stepId: 'publish', askedAt: asked, until: iso(NOW + H), ...wait}, steps: [{id: 'publish', title: 'Publish', status: 'pending', attempts: 0}]});

test('the limit the gate reads of a wait given an hour more says when it was moved, and the line of the page carries the moment', () => {
  const moved = waiting({until: iso(NOW + 2 * H), more: {at: iso(NOW + 600_000), minutes: 60}});
  assert.deepEqual(limitOf(moved), {until: iso(NOW + 2 * H), answer: 'stop', movedAt: iso(NOW + 600_000)});
  assert.deepEqual(limitOf(waiting()), {until: iso(NOW + H), answer: 'stop'}, 'a wait never moved has no such field');
  for (const at of ['soon', 7, null, '<b>']) assert.deepEqual(limitOf(waiting({more: {at, minutes: 60}})), {until: iso(NOW + H), answer: 'stop'}, 'only a date is passed on');
  assert.deepEqual(limitOf(waiting({until: null, more: {at: iso(NOW), minutes: 60}})), {until: null, answer: 'stop'}, 'no limit: nothing was moved');
  assert.match(leftHtml(limitOf(moved), NOW), new RegExp(` data-moved="${iso(NOW + 600_000)}"`));
  assert.doesNotMatch(leftHtml(limitOf(waiting()), NOW), /data-moved/);
  assert.doesNotMatch(leftHtml({until: iso(NOW + H), answer: 'stop', movedAt: '"><script>'}, NOW), /data-moved|script/);
  assert.doesNotMatch(leftHtml({until: null, answer: 'stop', movedAt: iso(NOW)}, NOW), /data-moved/);
});
