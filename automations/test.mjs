// node automations/test.mjs: schedule math, task checks and hook verification.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { checkRule, nextRun, zonedToUtc } from './schedule.js';
import { checkHook, checkTask, hasTrigger, runPrompt } from './index.js';

const at = (iso) => Date.parse(iso);
const iso = (ms) => new Date(ms).toISOString();

// Daily in Paris: 09:00 CET is 08:00Z in winter.
assert.equal(iso(nextRun(checkRule({ kind: 'daily', time: '09:00', timeZone: 'Europe/Paris' }), at('2026-11-08T07:00:00Z'))), '2026-11-08T08:00:00.000Z');
assert.equal(iso(nextRun(checkRule({ kind: 'daily', time: '09:00', timeZone: 'Europe/Paris' }), at('2026-11-08T08:00:00Z'))), '2026-11-09T08:00:00.000Z');
// Weekdays skip the weekend (8 Nov 2026 is a Sunday).
assert.equal(iso(nextRun(checkRule({ kind: 'weekdays', time: '08:30', timeZone: 'UTC' }), at('2026-11-07T09:00:00Z'))), '2026-11-09T08:30:00.000Z');
// Weekly on Wednesday.
assert.equal(iso(nextRun(checkRule({ kind: 'weekly', time: '12:00', weekdays: [3], timeZone: 'UTC' }), at('2026-11-08T00:00:00Z'))), '2026-11-11T12:00:00.000Z');
// Monthly on the 31st lands on the last day of a short month.
assert.equal(iso(nextRun(checkRule({ kind: 'monthly', time: '10:00', day: 31, timeZone: 'UTC' }), at('2026-11-08T00:00:00Z'))), '2026-11-30T10:00:00.000Z');
// Hourly at :15.
assert.equal(iso(nextRun(checkRule({ kind: 'hourly', minute: 15, timeZone: 'UTC' }), at('2026-11-08T10:20:00Z'))), '2026-11-08T11:15:00.000Z');
// Once: in the future, then nothing.
const once = checkRule({ kind: 'once', date: '2026-12-01', time: '07:00', timeZone: 'Europe/Paris' });
assert.equal(iso(nextRun(once, at('2026-11-08T00:00:00Z'))), '2026-12-01T06:00:00.000Z');
assert.equal(nextRun(once, at('2026-12-02T00:00:00Z')), null);
// DST: 02:30 does not exist in Paris on 29 Mar 2026; it runs at 03:30 CEST (01:30Z).
assert.equal(iso(zonedToUtc(2026, 3, 29, 2, 30, 'Europe/Paris')), '2026-03-29T01:30:00.000Z');
// 02:30 happens twice on 25 Oct 2026; the earlier one (CEST, 00:30Z) wins.
assert.equal(iso(zonedToUtc(2026, 10, 25, 2, 30, 'Europe/Paris')), '2026-10-25T00:30:00.000Z');
assert.throws(() => checkRule({ kind: 'weekly', time: '09:00', weekdays: [], timeZone: 'UTC' }));
assert.throws(() => checkRule({ kind: 'daily', time: '9am', timeZone: 'UTC' }));
assert.throws(() => checkRule({ kind: 'daily', time: '09:00', timeZone: 'Mars/Base' }));

// Task checks.
assert.throws(() => checkTask({ name: '', prompt: 'x' }));
assert.throws(() => checkTask({ name: 'a', prompt: 'b', github: { events: ['nope'] } }));
assert.throws(() => checkTask({ name: 'a', prompt: 'b', notify: { mode: 'always', url: '' } }));
const fields = checkTask({ name: ' a ', prompt: 'b', github: { events: ['push'], repo: 'o/r', actions: 'opened, closed' }, api: true });
assert.deepEqual(fields.github, { events: ['push'], repo: 'o/r', actions: ['opened', 'closed'] });
assert.equal(fields.name, 'a');
assert.equal(hasTrigger({ schedule: null, github: null, api: false }), false);
assert.match(runPrompt({ prompt: 'Do it', connectors: ['gh'] }, 'Input'), /Do it\n\nInput\n\n.*use only: gh/);

// Hooks.
const task = { secret: 's3cret', github: { events: ['pull_request'], repo: 'o/r', actions: ['opened'] }, api: true };
const headers = (h) => new Headers(h);
const body = Buffer.from(JSON.stringify({ action: 'opened', repository: { full_name: 'o/r' }, pull_request: { title: 'T', html_url: 'https://x' } }));
const sig = `sha256=${createHmac('sha256', 's3cret').update(body).digest('hex')}`;
const ok = checkHook(task, headers({ 'x-github-event': 'pull_request', 'x-hub-signature-256': sig }), body);
assert.equal(ok.ok, true);
assert.match(ok.input, /pull_request.*opened.*o\/r/s);
assert.equal(checkHook(task, headers({ 'x-github-event': 'pull_request', 'x-hub-signature-256': 'sha256=00' }), body).ok, false);
assert.ok(checkHook(task, headers({ 'x-github-event': 'push', 'x-hub-signature-256': `sha256=${createHmac('sha256', 's3cret').update('{}').digest('hex')}` }), Buffer.from('{}')).ignored);
assert.equal(checkHook(task, headers({ authorization: 'Bearer s3cret' }), Buffer.from('{"input":"hi"}')).input, 'Input from the API call:\nhi');
assert.equal(checkHook(task, headers({ authorization: 'Bearer nope' }), Buffer.from('')).ok, false);
assert.equal(checkHook({ ...task, api: false }, headers({ authorization: 'Bearer s3cret' }), Buffer.from('')).ok, false);

console.log('automations: all tests passed');

// A task can belong to a project (project-threads: a project's scheduled tasks).
assert.equal(checkTask({ name: 'Daily check', prompt: 'Look', projectId: 'p-1' }).projectId, 'p-1');
assert.equal(checkTask({ name: 'x', prompt: 'y', projectId: null }).projectId, null);
assert.throws(() => checkTask({ name: 'x', prompt: 'y', projectId: '../etc' }), /projectId/);
