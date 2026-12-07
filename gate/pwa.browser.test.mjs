// The installed app in a real Chromium, against the real routes of gate/pwa.mjs:
// a share posted as a browser posts it lands in the Capture form and becomes a session.
// VERTEX_BROWSER_DEPS=/path/to/node_modules CHROMIUM_PATH=/path/to/chromium node --test gate/pwa.browser.test.mjs
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import test, {after} from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {createInbox, inboxPage} from './inbox.mjs';
import {createPwa} from './pwa.mjs';
import {createWaits, waitIdOf} from './waits.mjs';
import {ACCOUNT_JS} from './pages.mjs';

const deps = process.env.VERTEX_BROWSER_DEPS;
const require = createRequire(deps ? join(deps, 'vertex-browser-test.cjs') : import.meta.url);
const {chromium} = require('playwright-core');

// A gate in small: the sign-in is a cookie, everything under /__harness/ goes to the real handler.
const captured = [];
const world = {away: false};
// An inbox as gate/push.mjs gives it, over the real one, for the one person of this small gate.
const inboxRoot = await mkdtemp(join(tmpdir(), 'pwa-inbox-'));
const kept = createInbox({storagePath: join(inboxRoot, 'inbox.json')});
// "Quiet for a while" as gate/push.mjs gives it: until when, and the hours that can be asked for.
const quiet = {until: null, asked: []};
// Done and In an hour on a notification, as gate/push.mjs answers them (`reminderAct`): `no` (her agent runs, or the gate
// does not know the notice), `yes` (taken by the gate), `fail` (the gate answers with an error) or `slow` (no answer until `release`).
const gateActs = {mode: 'no', asked: [], release: null};
const inbox = {reminderAct: async (user, which) => {
    gateActs.asked.push(which);
    if (gateActs.mode === 'fail') throw Object.assign(new Error('Too many requests.'), {status: 429});
    if (gateActs.mode === 'slow') await new Promise((resolve) => { gateActs.release = resolve; });
    return {kept: gateActs.mode === 'yes'};
  }, list: () => kept.list('ada'), read: (user, which) => kept.read('ada', which), readAll: (user, ids) => kept.readAll('ada', ids), get: (user, id) => kept.get('ada', id), settle: (user, id, outcome) => kept.settle('ada', id, outcome),
  quiet: async () => ({until: quiet.until, hours: [1, 4, 8]}),
  // Quiet ends at the half of a minute: the page takes the gate's time from the Date header of an answer (whole
  // seconds, plus the latency), so an end in the last second of a minute showed the next minute to a test that reads minutes.
  setQuiet: async (user, hours) => { quiet.asked.push(hours); if (quiet.fail) throw new Error('disk'); quiet.until = hours ? new Date(Math.floor((Date.now() + hours * 3_600_000) / 60_000) * 60_000 + 30_000).toISOString() : null; return {until: quiet.until, hours: [1, 4, 8]}; }};
// Her missions in small, as gate/waits.mjs sees them through her dsh: which waits are open, and what was answered.
// `off` is the sentence of the switch while an admin has Missions turned off (gate/switches.mjs).
const missions = {running: true, open: new Map(), answered: [], fail: false, off: null};
// One run, `lost`, goes through the real gate/waits.mjs and a dsh in small that does the act and then
// drops its answer (`cut`): what a connection cut on the way back looks like.
const lost = {run: null, cut: 0, acts: 0};
const lostWaits = createWaits({dsh: () => async ({method = 'GET', body}) => {
  if (method === 'GET') return {status: 200, body: Buffer.from(JSON.stringify({runs: lost.run ? [lost.run] : []}))};
  const answer = JSON.parse(body.toString('utf8')).action === 'run.go' ? 'go' : 'stop', run = lost.run;
  run.steps[0].go = {askedAt: run.wait.askedAt, answer, waitId: waitIdOf(run)}; run.wait = null; run.status = answer === 'go' ? 'queued' : 'cancelled'; lost.acts++;
  if (lost.cut-- > 0) throw new Error('socket hang up');
  return {status: 200, body: Buffer.from('{}')};
}});
const waits = {
  off: () => missions.off,
  open: async (user) => {
    if (!missions.running) return null;
    const real = lost.run ? await lostWaits.open(user) : null;
    return Object.assign(new Map([...missions.open, ...(real ?? [])]), {answered: real?.answered, ...(missions.limits ? {limit: (runId) => missions.limits.get(runId) ?? null} : {})});
  },
  answer: async (user, {runId, waitId, action}) => {
    if (runId === 'lost') return lostWaits.answer(user, {runId, waitId, action});
    if (missions.off) throw Object.assign(new Error(missions.off), {status: 403});
    if (!missions.running) return 'away';
    if (missions.fail) throw Object.assign(new Error('The answer did not go through. Try again in a moment.'), {status: 502});
    // Go was said elsewhere a moment ago and the runner has not looked at the step: nothing is known yet.
    if (missions.pending?.has(runId)) return 'goSaid';
    if (missions.open.get(runId) !== waitId) return 'over';
    missions.open.delete(runId); missions.answered.push([user.login, runId, action]);
    return action === 'go' ? 'started' : 'stopped';
  },
};
const reminders = {due: [], acts: [], asked: 0};
const pwa = createPwa({inbox, waits, capture: async (user, body) => { captured.push({login: user.login, ...body}); return {status: 200, value: {capture: {sessionId: 'sess-42'}}}; }});
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (world.away) { res.writeHead(502, {'content-type': 'text/plain'}); return res.end('Bad Gateway'); }
  const me = /(?:^|;\s*)who=ada/.test(req.headers.cookie ?? '') ? {login: 'ada'} : null;
  if (url.pathname.startsWith('/__harness/')) {
    if (url.pathname === '/__harness/account.js') { res.writeHead(200, {'content-type': 'text/javascript'}); return res.end(ACCOUNT_JS); }
    if (url.pathname === '/__harness/login') { res.writeHead(302, {'set-cookie': 'who=ada; Path=/', location: url.searchParams.get('next') || '/'}); return res.end(); }
    if (await pwa.handle(req, res, {me, url, trusted: req.headers['x-harness'] === '1'})) return;
    res.writeHead(404, {'content-type': 'application/json'}); return res.end('{}');
  }
  if (url.pathname === '/__probe') { res.writeHead(404); return res.end(); }
  // Her reminders in small, as the two routes of her workbench the Today page uses: what is due, and Done or Later on one.
  if (url.pathname === '/api/workbench/reminders' || url.pathname === '/api/workbench/act') {
    if (!me || req.headers['x-harness'] !== '1') { res.writeHead(401, {'content-type': 'application/json'}); return res.end('{"error":"signed out"}'); }
    res.setHeader('content-type', 'application/json'); reminders.asked++;
    if (req.method === 'GET') { res.writeHead(200); return res.end(JSON.stringify({due: reminders.due})); }
    let text = ''; for await (const chunk of req) text += chunk;
    const body = JSON.parse(text), at = reminders.due.findIndex((item) => item.id === body.id);
    if (at < 0) { res.writeHead(404); return res.end('{"error":"That reminder is no longer there."}'); }
    reminders.acts.push(body); reminders.due.splice(at, 1);
    res.writeHead(200); return res.end('{"reminder":{}}');
  }
  if (url.pathname === '/api/workbench/state') { res.writeHead(200, {'content-type': 'application/json'}); return res.end(JSON.stringify({options: {workspaces: [{id: 'w1', title: 'Website'}, {id: 'w2', title: 'Thesis'}]}})); }
  if (url.pathname === '/outside') { res.writeHead(200, {'content-type': 'text/html'}); return res.end('<!doctype html><title>Another app</title><form id="f" method="post" enctype="multipart/form-data" action="/__harness/share"><input name="title" value="A page"><input name="text" value="https://example.com/post"><input name="url" value=""><input id="files" name="files" type="file" multiple><button>Share</button></form>'); }
  res.writeHead(200, {'content-type': 'text/html'});
  res.end(`<!doctype html><title>Vertex Harness</title><main id="app">${me ? 'app of ada' : 'signed out'}</main><script src="/__harness/account.js"></script>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://localhost:${server.address().port}`;
const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH || process.env.CHROME_BIN || undefined, args: ['--no-sandbox']});
after(async () => { await browser.close(); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); await kept.idle(); await rm(inboxRoot, {recursive: true, force: true, maxRetries: 5}); });

test('a share with a file fills the Capture form, and Create session opens the new session', async () => {
  const context = await browser.newContext();
  await context.addCookies([{name: 'who', value: 'ada', url: origin}]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/outside`);
  await page.setInputFiles('#files', [{name: 'photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('JPEGDATA')}, {name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello')}]);
  await page.click('button');
  await page.waitForURL(/\/__harness\/share\?id=[0-9a-f-]{36}$/);
  assert.equal(await page.inputValue('#title'), 'A page');
  assert.equal(await page.inputValue('#url'), 'https://example.com/post', 'the address Android puts in the text is the link');
  assert.equal(await page.inputValue('#text'), '');
  assert.deepEqual(await page.locator('.files li span:first-child').allTextContents(), ['photo.jpg', 'notes.txt']);
  // Her workspaces come from her own harness.
  await page.waitForFunction(() => document.querySelectorAll('#workspace option').length === 3);
  await page.selectOption('#workspace', 'w2');
  await page.fill('#text', 'Sum this up');
  await page.click('#send');
  await page.waitForURL(`${origin}/#vx-open=sess-42`);
  assert.equal(captured.length, 1);
  assert.deepEqual({...captured[0], requestId: undefined}, {login: 'ada', requestId: undefined, title: 'A page', text: 'Sum this up', url: 'https://example.com/post', workspaceId: 'w2', files: [{name: 'photo.jpg', data: Buffer.from('JPEGDATA').toString('base64')}, {name: 'notes.txt', data: Buffer.from('hello').toString('base64')}]});
  assert.match(captured[0].requestId, /^[0-9a-f-]{36}$/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('shared while signed out: the text comes back after sign-in, in the Capture form', async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${origin}/outside`);
  await page.click('button');
  await page.waitForURL(/\/__harness\/share\?title=A\+page/);
  assert.match(await page.textContent('h1'), /Sign in to capture this/);
  // Sign-in returns to the app with what was shared in the address; the page moves on to the form.
  await page.click('a.btn');
  await page.waitForURL(/\/__harness\/share\?title=A\+page&url=/);
  assert.equal(await page.inputValue('#title'), 'A page');
  assert.equal(await page.inputValue('#url'), 'https://example.com/post');
  // Cancel goes back to the app.
  await page.click('#cancel');
  await page.waitForURL(`${origin}/`);
  await context.close();
});

test('a shortcut on the icon opens its place, and goes through sign-in first when signed out', async () => {
  const manifest = await (await fetch(`${origin}/__harness/manifest.webmanifest`)).json();
  const url = (name) => origin + manifest.shortcuts.find((shortcut) => shortcut.name === name).url;
  const signedIn = await browser.newContext();
  await signedIn.addCookies([{name: 'who', value: 'ada', url: origin}]);
  const page = await signedIn.newPage();
  await page.goto(url('Missions'));
  await page.waitForURL(`${origin}/#vx-panel=missions`);
  assert.equal(await page.textContent('#app'), 'app of ada');
  await page.goto(url('Today'));
  await page.waitForURL(`${origin}/#vx-panel=workbench`);
  await page.goto(url('New chat'));
  await page.waitForURL(`${origin}/#vx-new=1`);
  await page.goto(url('Capture'));
  await page.waitForURL(`${origin}/__harness/share`);
  assert.equal(await page.textContent('h1'), 'Capture a task');
  await signedIn.close();

  // Signed out: sign-in comes first, then the same place.
  const signedOut = await browser.newContext();
  const fresh = await signedOut.newPage();
  await fresh.goto(url('Missions'));
  await fresh.waitForURL(`${origin}/#vx-panel=missions`);
  assert.equal(await fresh.textContent('#app'), 'app of ada');
  await signedOut.clearCookies();
  await fresh.goto(url('Capture'));
  await fresh.waitForURL(`${origin}/__harness/share?new=1`);
  assert.equal(await fresh.textContent('h1'), 'Capture a task');
  assert.equal(await fresh.inputValue('#title'), '');
  await signedOut.close();
});

test('the inbox page: what was told, opening one marks it read, and Mark all read', async () => {
  kept.add('ada', 'ada', {kind: 'mission_done', title: 'Mission done', body: 'Nightly', tag: 'run:r1', panel: 'missions'});
  kept.add('ada', 'ada', {kind: 'answer', title: 'Answer ready', body: 'Write the report', tag: 'turn:s3', sessionId: 's3'});
  kept.add('ada', 'ada', {kind: 'question', title: 'Question: <img src=x onerror="window.pwned=1">', body: 'Which one?', tag: 'question:s2:c1', sessionId: 's2'});
  const context = await browser.newContext({timezoneId: 'Europe/Paris', locale: 'en-GB'});
  // Signed out: sign-in first.
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/__harness/inbox`);
  await page.waitForURL(`${origin}/`);
  await page.goto(`${origin}/__harness/inbox`);
  assert.equal(await page.textContent('h1'), 'Notifications');
  const rows = page.locator('ul[aria-label="Notifications"] li');
  assert.deepEqual(await rows.locator('b').allTextContents(), ['Question: <img src=x onerror="window.pwned=1">', 'Answer ready', 'Mission done'], 'the newest first, as text');
  assert.equal(await page.evaluate(() => window.pwned), undefined);
  assert.deepEqual(await rows.locator('.state').allTextContents(), ['Unread', 'Unread', 'Unread']);
  assert.deepEqual(await rows.locator('.text').allTextContents(), ['Which one?', 'Write the report', 'Nightly']);
  assert.equal((await page.textContent('#count')).trim(), '3 unread.');
  // The time is written on the person's own clock, not as the UTC text the page came with.
  const time = await rows.nth(0).locator('time').textContent();
  assert.doesNotMatch(time, /UTC/);
  assert.match(time, /\d{1,2}:\d{2}/);

  // Opening one marks it read and goes to what it is about.
  await rows.nth(1).locator('a').click();
  await page.waitForURL(`${origin}/#vx-open=s3`);
  assert.deepEqual(kept.list('ada').map((entry) => entry.read), [false, true, false]);
  await page.goto(`${origin}/__harness/inbox`);
  assert.deepEqual(await rows.locator('.state').allTextContents(), ['Unread', 'Read', 'Unread']);
  assert.equal((await page.textContent('#count')).trim(), '2 unread.');
  assert.equal(await rows.nth(1).getAttribute('class'), 'read');

  // Mark all read: the page says so at once, and the gate keeps it.
  await page.click('#all');
  await page.waitForFunction(() => document.querySelectorAll('li.unread').length === 0);
  assert.deepEqual(await rows.locator('.state').allTextContents(), ['Read', 'Read', 'Read']);
  assert.equal(await page.isVisible('#all'), false);
  assert.equal((await page.textContent('#count')).trim(), '');
  assert.deepEqual(kept.list('ada').map((entry) => entry.read), [true, true, true]);
  // A read one still opens its place.
  await rows.nth(2).locator('a').click();
  await page.waitForURL(`${origin}/#vx-panel=missions`);

  // A phone: nothing is wider than the screen.
  await page.setViewportSize({width: 360, height: 700});
  await page.goto(`${origin}/__harness/inbox`);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll on a phone');
  assert.deepEqual(errors, []);
  await context.close();
});

test('the inbox page: chips by kind and a search box, kept in the address, and an empty result says so', async () => {
  kept.add('ada', 'ada', {kind: 'reminder', title: 'Call the bank', body: 'Before noon', tag: 'reminder:s5:1', sessionId: 's5'});
  kept.add('ada', 'ada', {kind: 'upkeep', title: 'The harness needs attention', body: 'The disk is nearly full', tag: 'upkeep:disk'});
  kept.add('ada', 'ada', {kind: 'approval', title: 'Approval needed: bash', body: 'rm old-report.txt', tag: 'approval:s6:c1', sessionId: 's6'});
  kept.add('ada', 'ada', {kind: 'mission_waiting', title: 'A mission waits for you', body: 'Release </script><b>notes</b>', tag: 'run:r2', panel: 'missions'});
  const context = await browser.newContext();
  await context.addCookies([{name: 'who', value: 'ada', url: origin}]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/__harness/inbox`);
  const shown = () => page.locator('ul[aria-label="Notifications"] li:visible b').allTextContents();
  const pressed = () => page.locator('.filter [aria-pressed="true"]').allTextContents();
  const all = ['A mission waits for you', 'Approval needed: bash', 'The harness needs attention', 'Call the bank', 'Question: <img src=x onerror="window.pwned=1">', 'Answer ready', 'Mission done'];
  assert.deepEqual(await page.locator('.filter button').allTextContents(), ['All', 'Answers', 'Approvals and questions', 'Missions', 'Reminders', 'The harness']);
  assert.deepEqual([await shown(), await pressed()], [all, ['All']]);
  // One chip at a time.
  const chip = (name) => page.getByRole('button', {name, exact: true}).click();
  await chip('Answers');
  assert.deepEqual([await shown(), await pressed(), page.url()], [['Answer ready'], ['Answers'], `${origin}/__harness/inbox?kind=answers`]);
  await chip('Approvals and questions');
  assert.deepEqual(await shown(), ['Approval needed: bash', 'Question: <img src=x onerror="window.pwned=1">']);
  await chip('Missions');
  assert.deepEqual(await shown(), ['A mission waits for you', 'Mission done']);
  await chip('Reminders');
  assert.deepEqual(await shown(), ['Call the bank']);
  await chip('The harness');
  assert.deepEqual([await shown(), page.url()], [['The harness needs attention'], `${origin}/__harness/inbox?kind=harness`]);
  await chip('All');
  assert.deepEqual([await shown(), page.url()], [all, `${origin}/__harness/inbox`]);

  // The search looks in titles and in texts, whatever the case.
  await page.fill('#q', 'REPORT');
  assert.deepEqual([await shown(), page.url()], [['Approval needed: bash', 'Answer ready'], `${origin}/__harness/inbox?q=REPORT`]);
  await chip('Approvals and questions');
  assert.deepEqual([await shown(), page.url()], [['Approval needed: bash'], `${origin}/__harness/inbox?kind=asks&q=REPORT`]);
  // A reload shows the same view.
  await page.reload();
  assert.deepEqual([await shown(), await pressed(), await page.inputValue('#q')], [['Approval needed: bash'], ['Approvals and questions'], 'REPORT']);
  // Nothing matches: the page says so, and one button shows everything again.
  assert.equal(await page.isVisible('#none'), false);
  await page.fill('#q', 'nothing like this');
  assert.deepEqual(await shown(), []);
  assert.match(await page.textContent('#none'), /^Nothing matches\./);
  assert.equal(await page.isVisible('ul[aria-label="Notifications"]'), false);
  await page.click('#clear');
  assert.deepEqual([await shown(), await pressed(), await page.inputValue('#q'), page.url()], [all, ['All'], '', `${origin}/__harness/inbox`]);
  assert.equal(await page.isVisible('#none'), false);
  // A kind nobody knows in the address shows everything; a text in it is only ever a text.
  await page.goto(`${origin}/__harness/inbox?kind=nope&q=${encodeURIComponent('<b>notes')}`);
  assert.deepEqual([await shown(), await pressed()], [['A mission waits for you'], ['All']]);
  assert.equal(await page.evaluate(() => window.pwned), undefined);
  // An entry opened from a filtered view is marked read as from the whole list.
  await page.goto(`${origin}/__harness/inbox?kind=reminders`);
  await page.locator('ul[aria-label="Notifications"] li:visible a').click();
  await page.waitForURL(`${origin}/#vx-open=s5`);
  assert.equal(kept.list('ada').find((entry) => entry.title === 'Call the bank').read, true);
  // A phone: the chips wrap, nothing is wider than the screen.
  await page.setViewportSize({width: 360, height: 700});
  await page.goto(`${origin}/__harness/inbox`);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll on a phone');
  assert.deepEqual(errors, []);
  await context.close();
});

test('the inbox page: day headings (Today, Yesterday, then the date) in the zone of the device, kept right under a chip or a search', async (t) => {
  const entry = (id, kind, title, at) => ({id, kind, title, body: `text of ${id}`, at, link: '/', read: true});
  const items = [
    entry('a', 'answer', 'Answer ready', '2026-11-11T10:05:00.000Z'),
    entry('b', 'reminder', 'Call the bank', '2026-11-10T23:30:00.000Z'),
    entry('c', 'mission_done', 'Mission done', '2026-11-10T09:00:00.000Z'),
    entry('d', 'approval', 'Approval needed: bash', '2026-11-07T09:00:00.000Z'),
    entry('e', 'answer', 'Answer of last year', '2025-12-30T09:00:00.000Z'),
  ];
  // The page alone, with entries of known days: the inbox of the gate only holds what was told just now.
  const small = createServer((req, res) => { res.writeHead(200, {'content-type': 'text/html; charset=utf-8'}); res.end(inboxPage({items})); });
  await new Promise((resolve) => small.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { small.closeAllConnections(); small.close(resolve); }));
  const at = `http://localhost:${small.address().port}/__harness/inbox`;
  const open = async (timezoneId, locale) => {
    const context = await browser.newContext({timezoneId, locale});
    const page = await context.newPage();
    page.errors = [];
    page.on('pageerror', (error) => page.errors.push(error.message));
    await page.clock.setFixedTime(new Date('2026-11-11T12:00:00.000Z'));
    await page.goto(at);
    return page;
  };
  // Each entry that is shown, with the heading above it when it has one.
  const drawn = (page) => page.evaluate(() => [...document.querySelectorAll('ul[aria-label="Notifications"] li')].filter((row) => !row.hidden).map((row) => [row.querySelector('h2.day')?.textContent ?? null, row.querySelector('b').textContent]));

  const paris = await open('Europe/Paris', 'en-GB');
  assert.deepEqual(await drawn(paris), [['Today', 'Answer ready'], [null, 'Call the bank'], ['Yesterday', 'Mission done'], ['Saturday 7 November', 'Approval needed: bash'], ['Tuesday, 30 December 2025', 'Answer of last year']]);
  assert.equal(await paris.locator('h2.day').first().isVisible(), true);
  // A chip or a search: the heading stays above the first entry of its day that is left.
  await paris.getByRole('button', {name: 'Reminders', exact: true}).click();
  assert.deepEqual(await drawn(paris), [['Today', 'Call the bank']]);
  await paris.getByRole('button', {name: 'Answers', exact: true}).click();
  assert.deepEqual(await drawn(paris), [['Today', 'Answer ready'], ['Tuesday, 30 December 2025', 'Answer of last year']]);
  await paris.getByRole('button', {name: 'All', exact: true}).click();
  await paris.fill('#q', 'text of c');
  assert.deepEqual(await drawn(paris), [['Yesterday', 'Mission done']]);
  await paris.fill('#q', '');
  assert.equal((await drawn(paris)).filter(([day]) => day).length, 4, 'one heading a day again');
  assert.equal(await paris.locator('h2.day').count(), 4);
  // A phone: nothing is wider than the screen.
  await paris.setViewportSize({width: 360, height: 700});
  assert.ok(await paris.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll on a phone');
  assert.deepEqual(paris.errors, []);
  await paris.context().close();

  // The same entries on a device in Los Angeles: half past midnight in Paris was the evening before there.
  const west = await open('America/Los_Angeles', 'en-US');
  assert.deepEqual(await drawn(west), [['Today', 'Answer ready'], ['Yesterday', 'Call the bank'], [null, 'Mission done'], ['Saturday, November 7', 'Approval needed: bash'], ['Tuesday, December 30, 2025', 'Answer of last year']]);
  assert.deepEqual(west.errors, []);
  await west.context().close();

  // A browser in French: the words of the headings are French, the days are still those of the zone of the device.
  const french = await open('America/Los_Angeles', 'fr-FR');
  assert.deepEqual(await drawn(french), [['Aujourd\u2019hui', 'Answer ready'], ['Hier', 'Call the bank'], [null, 'Mission done'], ['Samedi 7 novembre', 'Approval needed: bash'], ['Mardi 30 décembre 2025', 'Answer of last year']]);
  assert.deepEqual(french.errors, []);
  await french.context().close();
});

test('the inbox page: one Today heading on a device whose clock runs late, and the headings follow the day when midnight passes', async (t) => {
  const entry = (id, title, at) => ({id, kind: 'answer', title, body: `text of ${id}`, at, link: '/', read: true});
  const items = [entry('a', 'Told after this clock', '2026-11-11T10:05:00.000Z'), entry('b', 'Told this evening', '2026-11-10T21:40:00.000Z'), entry('c', 'Told this morning', '2026-11-10T09:00:00.000Z'), entry('d', 'Told the day before', '2026-11-09T09:00:00.000Z')];
  const small = createServer((req, res) => { res.writeHead(200, {'content-type': 'text/html; charset=utf-8'}); res.end(inboxPage({items})); });
  await new Promise((resolve) => small.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { small.closeAllConnections(); small.close(resolve); }));
  const context = await browser.newContext({timezoneId: 'Europe/Paris', locale: 'en-GB'});
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // 23:58 in Paris on the 10th, on a device that is half a day behind the gate.
  await page.clock.install({time: new Date('2026-11-10T22:58:00.000Z')});
  await page.goto(`http://localhost:${small.address().port}/__harness/inbox`);
  const drawn = () => page.evaluate(() => [...document.querySelectorAll('ul[aria-label="Notifications"] li')].filter((row) => !row.hidden).map((row) => [row.querySelector('h2.day')?.textContent ?? null, row.querySelector('b').textContent]));
  assert.deepEqual(await drawn(), [['Today', 'Told after this clock'], [null, 'Told this evening'], [null, 'Told this morning'], ['Yesterday', 'Told the day before']]);
  // The page stays open over midnight: what was today is yesterday, with no reload.
  await page.clock.fastForward('05:00');
  assert.deepEqual(await drawn(), [['Today', 'Told after this clock'], ['Yesterday', 'Told this evening'], [null, 'Told this morning'], ['Monday 9 November', 'Told the day before']]);
  // A search that is on stays on.
  await page.fill('#q', 'evening');
  await page.clock.fastForward('24:00:00');
  assert.deepEqual(await drawn(), [['Tuesday 10 November', 'Told this evening']]);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the inbox page: quiet for 1, 4 or 8 hours, until when it is quiet, Resume now, and over by itself', async () => {
  const context = await browser.newContext({timezoneId: 'Europe/Paris', locale: 'en-GB'});
  await context.addCookies([{name: 'who', value: 'ada', url: origin}]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/__harness/inbox`);
  assert.deepEqual(await page.locator('#quiet-off button').allTextContents(), ['1 hour', '4 hours', '8 hours']);
  assert.match(await page.textContent('#quiet-off'), /^Quiet for .*Nothing is pushed to your devices meanwhile\. Everything still shows here and counts on the icon\.$/);
  assert.equal(await page.isVisible('#quiet-on'), false);
  await page.getByRole('button', {name: '4 hours'}).click();
  await page.waitForSelector('#quiet-on:visible');
  assert.deepEqual(quiet.asked, [4]);
  assert.equal(await page.isVisible('#quiet-off'), false);
  // Until when, on the person's own clock.
  const until = new Date(quiet.until).toLocaleTimeString('en-GB', {timeZone: 'Europe/Paris', timeStyle: 'short'});
  assert.equal((await page.textContent('#quiet-on')).replace(/\s+/g, ' '), `Quiet until ${until}. Nothing is pushed to your devices. Everything still shows here, and one summary comes when it is over. Resume now`);
  // A reload still says so.
  await page.reload();
  assert.equal(await page.isVisible('#quiet-on'), true);
  assert.equal(await page.textContent('#quiet-until'), until);
  // The gate cannot keep it: the page says so and stays as it was.
  quiet.fail = true;
  await page.click('#resume');
  await page.waitForSelector('#error:visible');
  assert.equal(await page.textContent('#error'), 'Notifications could not be resumed. Try again in a moment.');
  assert.equal(await page.isVisible('#quiet-on'), true);
  quiet.fail = false;
  await page.click('#resume');
  await page.waitForSelector('#quiet-off:visible');
  assert.equal(quiet.until, null);
  assert.equal(await page.isVisible('#error'), false);
  assert.equal(await page.isVisible('#quiet-on'), false);
  // The time is over while the page is open: it offers quiet again, with no reload.
  quiet.until = new Date(Date.now() + 1500).toISOString();
  await page.reload();
  assert.equal(await page.isVisible('#quiet-on'), true);
  await page.waitForSelector('#quiet-off:visible', {timeout: 10_000});
  quiet.until = null;
  assert.ok(!(await page.textContent('main')).includes(String.fromCharCode(0x2014)));
  assert.deepEqual(errors, []);
  await context.close();
});

// A device whose clock is wrong by `ms` (a computer set by hand, or one that keeps local time where UTC is expected).
const wrongClock = (ms) => `(() => { const Real = Date, off = ${ms}; window.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + off); } static now() { return Real.now() + off; } }; })()`;

test('the inbox page: quiet is shown right on a device whose clock is wrong, ahead or behind', async () => {
  quiet.until = null; quiet.asked.length = 0;
  // Two hours ahead: one hour of quiet would look over before it began.
  const ahead = await browser.newContext({timezoneId: 'Europe/Paris', locale: 'en-GB'});
  await ahead.addCookies([{name: 'who', value: 'ada', url: origin}]);
  await ahead.addInitScript(wrongClock(2 * 3_600_000));
  let page = await ahead.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/__harness/inbox`);
  await page.getByRole('button', {name: '1 hour'}).click();
  await page.waitForSelector('#quiet-on:visible', {timeout: 5000});
  assert.equal(await page.isVisible('#quiet-off'), false);
  // Until when, as the clock of this device will show it at that moment.
  const there = (ms) => new Date(Date.parse(quiet.until) + ms).toLocaleTimeString('en-GB', {timeZone: 'Europe/Paris', timeStyle: 'short'});
  assert.equal(await page.textContent('#quiet-until'), there(2 * 3_600_000));
  // A reload still says so, and Resume now is there to press.
  await page.reload();
  assert.equal(await page.isVisible('#quiet-on'), true);
  assert.equal(await page.textContent('#quiet-until'), there(2 * 3_600_000));
  await page.click('#resume');
  await page.waitForSelector('#quiet-off:visible');
  assert.equal(quiet.until, null);
  await ahead.close();

  // Two hours behind: quiet that is over must not be shown for two more hours.
  const behind = await browser.newContext({timezoneId: 'Europe/Paris', locale: 'en-GB'});
  await behind.addCookies([{name: 'who', value: 'ada', url: origin}]);
  await behind.addInitScript(wrongClock(-2 * 3_600_000));
  page = await behind.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/__harness/inbox`);
  assert.equal(await page.isVisible('#quiet-off'), true, 'not quiet: the buttons are offered');
  quiet.until = new Date(Date.now() + 1500).toISOString();
  await page.reload();
  assert.equal(await page.isVisible('#quiet-on'), true);
  await page.waitForSelector('#quiet-off:visible', {timeout: 10_000});
  await page.getByRole('button', {name: '4 hours'}).click();
  await page.waitForSelector('#quiet-on:visible');
  assert.equal(await page.textContent('#quiet-until'), there(-2 * 3_600_000));
  quiet.until = null;
  assert.deepEqual(errors, []);
  await behind.close();
});

test('the inbox page: Go and Stop on a mission that waits, and the entry says what happened', async () => {
  for (const entry of kept.list('ada')) kept.read('ada', {id: entry.id});
  const wait = (run, step) => kept.add('ada', 'ada', {kind: 'mission_waiting', title: 'A mission waits for you', body: `${run}: say Go or Stop before the step "${step}"`, tag: `run:${run}`, panel: 'missions', waitId: `${step}@2026-11-11T10:00:00.000Z`});
  wait('release', 'publish'); wait('cleanup', 'delete'); wait('old', 'ship'); wait('flaky', 'deploy');
  missions.open = new Map([['release', 'publish@2026-11-11T10:00:00.000Z'], ['cleanup', 'delete@2026-11-11T10:00:00.000Z'], ['old', 'ship@2026-11-11T11:11:11.000Z'], ['flaky', 'deploy@2026-11-11T10:00:00.000Z']]);
  const context = await browser.newContext();
  await context.addCookies([{name: 'who', value: 'ada', url: origin}]);
  const page = await context.newPage();
  const errors = [], posts = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => { if (request.method() === 'POST') posts.push([new URL(request.url()).pathname, request.headers()['x-harness'], request.postDataJSON()?.action]); });
  await page.goto(`${origin}/__harness/inbox`);
  const row = (run) => page.locator('ul[aria-label="Notifications"] li').filter({hasText: `${run}: say Go`});
  // Go and Stop only where that wait is still the open one: the run "old" waits for something later.
  assert.deepEqual(await page.getByRole('button', {name: /^Go: /}).evaluateAll((list) => list.map((button) => button.getAttribute('aria-label'))), ['Go: flaky: say Go or Stop before the step "deploy"', 'Go: cleanup: say Go or Stop before the step "delete"', 'Go: release: say Go or Stop before the step "publish"']);
  assert.equal((await row('old').locator('.said').textContent()).trim(), 'The wait was already over.');
  assert.equal(await row('old').getByRole('button').count(), 0);
  assert.equal((await page.textContent('#count')).trim(), '4 unread.');

  // Go: asked from this page, as her; the entry says what happened, is read, and has no button left.
  await row('release').getByRole('button', {name: /^Go: /}).click();
  await row('release').getByText('You said Go: the step started.').waitFor();
  assert.deepEqual(missions.answered, [['ada', 'release', 'go']]);
  assert.deepEqual(posts.at(-1), ['/__harness/api/inbox', '1', 'go']);
  assert.equal(await row('release').getByRole('button').count(), 0);
  assert.equal(await row('release').getAttribute('class'), 'read');
  assert.equal((await page.textContent('#count')).trim(), '3 unread.');
  assert.equal(page.url(), `${origin}/__harness/inbox`, 'answering does not leave the page');
  // Stop on another one.
  await row('cleanup').getByRole('button', {name: /^Stop: /}).click();
  await row('cleanup').getByText('You said Stop: the run ended, and the step was not started.').waitFor();
  assert.deepEqual(missions.answered.at(-1), ['ada', 'cleanup', 'stop']);
  // An answer that did not go through says so, and the buttons are there to try again.
  missions.fail = true;
  await row('flaky').getByRole('button', {name: /^Go: /}).click();
  await page.locator('#error:not([hidden])').waitFor();
  assert.equal(await page.textContent('#error'), 'The answer did not go through. Try again in a moment.');
  assert.equal(await row('flaky').getByRole('button', {name: /^Go: /}).isEnabled(), true);
  assert.equal(await row('flaky').getAttribute('class'), 'unread');
  // Meanwhile it was answered on the Missions page: the tap finds the wait over, and nothing is answered twice.
  missions.fail = false; missions.open.delete('flaky');
  await row('flaky').getByRole('button', {name: /^Go: /}).click();
  await row('flaky').getByText('The wait was already over.').waitFor();
  assert.equal(await page.isVisible('#error'), false);
  assert.equal(missions.answered.length, 2);

  // The page again: what happened is kept on each entry, with no button.
  await page.reload();
  assert.deepEqual((await page.locator('.answer .said').allTextContents()).map((text) => text.trim()), ['The wait was already over.', 'The wait was already over.', 'You said Stop: the run ended, and the step was not started.', 'You said Go: the step started.']);
  assert.equal(await page.locator('.answer button').count(), 0);

  // Her harness is not running: it is not started for this. The page says where to answer, and the entry still opens Missions.
  wait('night', 'send'); missions.open.set('night', 'send@2026-11-11T10:00:00.000Z'); missions.running = false;
  await page.setViewportSize({width: 360, height: 700});
  await page.reload();
  assert.equal((await row('night').locator('.said').textContent()).trim(), 'Open the app to answer.');
  assert.equal(await page.locator('.answer button').count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll on a phone');
  // It stopped after the page was drawn: the tap does nothing there, and says the same.
  missions.running = true; await page.reload(); missions.running = false;
  await row('night').getByRole('button', {name: /^Stop: /}).click();
  await row('night').getByText('Open the app to answer.').waitFor();
  assert.equal(await row('night').getAttribute('class'), 'unread'); assert.equal(missions.answered.length, 2);
  await row('night').locator('a').click();
  await page.waitForURL(`${origin}/#vx-panel=missions`);
  missions.running = true;
  // An admin turns Missions off while the page shows Go and Stop: the tap is refused with the sentence of the switch, and nothing is answered.
  await page.goto(`${origin}/__harness/inbox`);
  await row('night').getByRole('button', {name: /^Go: /}).waitFor();
  missions.off = 'Missions is turned off by an admin of this harness.';
  await row('night').getByRole('button', {name: /^Go: /}).click();
  await page.locator('#error:not([hidden])').waitFor();
  assert.equal(await page.textContent('#error'), 'Missions is turned off by an admin of this harness.');
  assert.equal(missions.answered.length, 2); assert.equal(await row('night').getByRole('button', {name: /^Go: /}).isEnabled(), true);
  // The page again: the sentence in place of the buttons. What was answered before keeps its own sentence.
  await page.reload();
  assert.equal((await row('night').locator('.said').textContent()).trim(), 'Missions is turned off by an admin of this harness.');
  assert.equal(await page.locator('.answer button').count(), 0);
  assert.equal((await row('release').locator('.said').textContent()).trim(), 'You said Go: the step started.');
  // Turned on again: Go and Stop are back.
  missions.off = null;
  await page.reload();
  assert.equal(await row('night').getByRole('button').count(), 2);

  // Go is done by her harness, and its answer is lost on the way: the page says to try again. The same tap
  // again says what the first one did, not that the wait was over, and nothing is done twice.
  wait('lost', 'ship');
  lost.run = {id: 'lost', status: 'waiting', revision: 1, wait: {stepId: 'ship', askedAt: '2026-11-11T10:00:00.000Z'}, steps: [{id: 'ship'}]}; lost.cut = 1;
  await page.reload();
  await row('lost').getByRole('button', {name: /^Go: /}).click();
  await page.locator('#error:not([hidden])').waitFor();
  assert.equal(await page.textContent('#error'), 'The answer did not go through. Try again in a moment.');
  assert.deepEqual([lost.acts, lost.run.status, await row('lost').getAttribute('class')], [1, 'queued', 'unread']);
  await row('lost').getByRole('button', {name: /^Go: /}).click();
  await row('lost').getByText('Go was already said: the step started.').waitFor();
  assert.equal(await page.isVisible('#error'), false);
  assert.deepEqual([lost.acts, await row('lost').getByRole('button').count(), await row('lost').getAttribute('class')], [1, 0, 'read']);
  // Stop, lost the same way, and the page read again before the second tap: the entry says what was done, with no button.
  wait('lost', 'ship2');
  lost.run = {id: 'lost', status: 'waiting', revision: 2, wait: {stepId: 'ship2', askedAt: '2026-11-11T10:00:00.000Z'}, steps: [{id: 'ship2'}]}; lost.cut = 1;
  await page.reload();
  const again = page.locator('ul[aria-label="Notifications"] li').filter({hasText: 'before the step "ship2"'});
  await again.getByRole('button', {name: /^Stop: /}).click();
  await page.locator('#error:not([hidden])').waitFor();
  await page.reload();
  assert.equal((await again.locator('.said').textContent()).trim(), 'You said Stop: the run ended, and the step was not started.');
  assert.deepEqual([lost.acts, await again.getByRole('button').count()], [2, 0]);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the inbox page: a wait for Go says the time left before its limit and what happens then, live', async () => {
  for (const entry of kept.list('ada')) kept.read('ada', {id: entry.id});
  const wait = (run) => kept.add('ada', 'ada', {kind: 'mission_waiting', title: 'A mission waits for you', body: `${run}: say Go or Stop before the step "send"`, tag: `run:${run}`, panel: 'missions', waitId: 'send@2026-11-12T10:00:00.000Z'});
  for (const run of ['soon', 'hours', 'free', 'ends']) wait(run);
  const before = missions.open, soon = (ms) => new Date(Date.now() + ms).toISOString();
  missions.open = new Map(['soon', 'hours', 'free', 'ends'].map((run) => [run, 'send@2026-11-12T10:00:00.000Z']));
  missions.limits = new Map([['soon', {until: soon(50_000), answer: 'go'}], ['hours', {until: soon(3 * 3_600_000), answer: 'stop'}], ['free', {until: null, answer: 'stop'}], ['ends', {until: soon(2500), answer: 'stop'}]]);
  const context = await browser.newContext();
  await context.addCookies([{name: 'who', value: 'ada', url: origin}]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.goto(`${origin}/__harness/inbox`);
    const row = (run) => page.locator('ul[aria-label="Notifications"] li').filter({hasText: `${run}: say Go`});
    const left = async (run) => (await row(run).locator('[data-left]').textContent()).trim();
    assert.equal(await left('hours'), '3 h left, then the run stops.');
    assert.equal(await left('free'), 'No limit: it waits until you answer.');
    // Live: the seconds go down by themselves, and at the limit the entry says what happens.
    const first = await left('soon');
    assert.match(first, /^\d+ s left, then the step starts by itself\.$/);
    await page.waitForFunction((was) => { const line = [...document.querySelectorAll('li')].find((li) => li.textContent.includes('soon: say Go'))?.querySelector('[data-left]'); return line && line.textContent !== was && /^\d+ s left, then the step starts by itself\.$/.test(line.textContent); }, first, {timeout: 10_000});
    assert.ok(Number.parseInt(await left('soon'), 10) < Number.parseInt(first, 10));
    await row('ends').getByText('The limit has passed: the run stops.', {exact: true}).waitFor({timeout: 10_000});
    // Answered: the entry says what happened, and no longer how long was left.
    await row('free').getByRole('button', {name: /^Go: /}).click();
    await row('free').getByText('You said Go: the step started.').waitFor();
    await row('free').locator('[data-left]').waitFor({state: 'detached', timeout: 5000});
    assert.equal(await row('hours').locator('[data-left]').count(), 1);
    // A device whose clock is two hours ahead: three hours are still three hours.
    const ahead = await browser.newContext();
    await ahead.addCookies([{name: 'who', value: 'ada', url: origin}]);
    await ahead.addInitScript(wrongClock(2 * 3_600_000));
    const other = await ahead.newPage(); other.on('pageerror', (error) => errors.push(error.message));
    missions.limits.set('hours', {until: soon(3 * 3_600_000), answer: 'stop'});
    await other.goto(`${origin}/__harness/inbox`);
    await other.waitForTimeout(1200);
    assert.equal((await other.locator('li').filter({hasText: 'hours: say Go'}).locator('[data-left]').textContent()).trim(), '3 h left, then the run stops.');
    await ahead.close();
    assert.deepEqual(errors, []);
  } finally { missions.open = before; delete missions.limits; await context.close(); }
});

test('the inbox page: with her agent not running, a wait says the time left from what the gate kept, live, and says so when it cannot know', async () => {
  for (const entry of kept.list('ada')) kept.read('ada', {id: entry.id});
  const waitId = 'send@2026-11-12T10:00:00.000Z', soon = (ms) => new Date(Date.now() + ms).toISOString();
  const wait = (run) => kept.add('ada', 'ada', {kind: 'mission_waiting', title: 'A mission waits for you', body: `${run}: say Go or Stop before the step "send"`, tag: `run:${run}`, panel: 'missions', waitId});
  for (const run of ['kept', 'passes', 'free', 'shut']) wait(run);
  // The last reading of her feed, before her agent stopped: three waits open with their limits, and one that was no longer open.
  const open = (id, more) => ({id, status: 'waiting', waitId, ...more});
  kept.waitsSeen('ada', [open('kept', {waitUntil: soon(50_000), waitDefault: 'go'}), open('passes', {waitUntil: soon(2500), waitDefault: 'stop'}), open('free'), {id: 'shut', status: 'running'}]);
  // An entry no reading said anything of (kept before the gate kept limits).
  wait('old');
  const before = missions.running;
  missions.running = false;
  const context = await browser.newContext();
  await context.addCookies([{name: 'who', value: 'ada', url: origin}]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.goto(`${origin}/__harness/inbox`);
    const row = (run) => page.locator('ul[aria-label="Notifications"] li').filter({hasText: `${run}: say Go`});
    const said = async (run) => (await row(run).locator('.answer').textContent()).replace(/\s+/g, ' ').trim();
    // No Go or Stop: nothing can be answered from here. The time left is said all the same.
    for (const run of ['kept', 'passes', 'free', 'shut', 'old']) assert.equal(await row(run).getByRole('button').count(), 0, run);
    const first = (await row('kept').locator('[data-left]').textContent()).trim();
    assert.match(first, /^\d+ s left, then the step starts by itself\.$/);
    assert.match(await said('kept'), /^Open the app to answer\.\d+ s left, then the step starts by itself\.$/);
    assert.equal(await said('free'), 'Open the app to answer.No limit: it waits until you answer.');
    // Live, without the buttons beside it.
    await page.waitForFunction((was) => { const line = [...document.querySelectorAll('li')].find((li) => li.textContent.includes('kept: say Go'))?.querySelector('[data-left]'); return line && line.textContent !== was && /^\d+ s left, then the step starts by itself\.$/.test(line.textContent); }, first, {timeout: 10_000});
    // At the limit nothing happens while her agent is away, and the line says when it will.
    await row('passes').getByText('The limit has passed: the run stops once the app is open again.', {exact: true}).waitFor({timeout: 10_000});
    // Nothing kept of the limit: said in plain words, and no time at all.
    assert.equal(await said('old'), 'Open the app to answer.The time left is not known until the app is open.');
    assert.equal(await row('old').locator('[data-left]').count(), 0);
    // A wait the last reading saw closed: over, and no time.
    assert.equal(await said('shut'), 'The wait was already over.');
    assert.equal(await row('shut').locator('[data-left]').count(), 0);
    assert.doesNotMatch(await page.locator('ul[aria-label="Notifications"]').textContent(), /\u2014|NaN|undefined/);
    // Her agent runs again: the run itself is asked, as before.
    missions.running = true;
    missions.open = new Map([['kept', waitId]]);
    missions.limits = new Map([['kept', {until: soon(3 * 3_600_000), answer: 'go'}]]);
    await page.reload();
    assert.equal((await row('kept').locator('[data-left]').textContent()).trim(), '3 h left, then the step starts by itself.');
    assert.equal(await row('kept').getByRole('button').count(), 2);
    assert.deepEqual(errors, []);
  } finally { missions.running = before; missions.open = new Map(); delete missions.limits; await context.close(); }
});

test('the inbox page: in a language written from the right, the day headings and the rows start on the right', async (t) => {
  for (const entry of kept.list('ada')) kept.read('ada', {id: entry.id});
  kept.add('ada', 'ada', {kind: 'answer', title: 'Answer ready', body: 'A chat about the launch.', tag: 'turn:rtl-1', sessionId: 'rtl-1'});
  kept.add('ada', 'ada', {kind: 'mission_waiting', title: 'A mission waits for you', body: 'rtl: say Go or Stop before the step "send".', tag: 'run:rtl', panel: 'missions', waitId: 'send@1'});
  const errors = [];
  // Where the things of the page are: each edge is how far the ink is from the side of its row.
  const read = async (locale) => {
    const context = await browser.newContext({timezoneId: 'Europe/Paris', locale, viewport: {width: 900, height: 700}});
    t.after(() => context.close());
    await context.addCookies([{name: 'who', value: 'ada', url: origin}]);
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${origin}/__harness/inbox`);
    await page.locator('h2.day').first().waitFor();
    return page.evaluate(() => {
      const list = document.querySelector('ul[aria-label="Notifications"]'), row = [...list.querySelectorAll('li.unread')].find((li) => li.textContent.includes('A chat about the launch.'));
      const ink = (node) => { const range = document.createRange(); range.selectNodeContents(node); return range.getBoundingClientRect(); };
      const box = row.getBoundingClientRect(), side = (rect) => ({left: Math.round(rect.left - box.left), right: Math.round(box.right - rect.right)});
      const head = document.querySelector('h2.day'), dot = getComputedStyle(row.querySelector('a'), '::before'), wait = [...list.querySelectorAll('li')].find((li) => li.textContent.includes('rtl: say Go')).querySelector('.answer .said');
      return {dir: list.dir, heading: side(ink(head)), headingText: head.textContent, title: side(ink(row.querySelector('.what b'))), text: side(ink(row.querySelector('.text'))), meta: side(ink(row.querySelector('.meta'))), dot: {left: dot.left, right: dot.right},
        said: side(ink(wait)), body: row.querySelector('.text').textContent, page: getComputedStyle(document.querySelector('.inbox h1')).direction, wide: document.documentElement.scrollWidth <= document.documentElement.clientWidth};
    });
  };
  // English, French: as before, everything starts on the left.
  for (const locale of ['en-GB', 'fr-FR']) {
    const at = await read(locale);
    assert.equal(at.dir, '', locale);
    assert.ok(at.heading.left < 12 && at.heading.right > 200, `${locale}: the heading is on the left (${JSON.stringify(at.heading)})`);
    assert.ok(at.title.left < 30 && at.text.left < 30 && at.meta.right < 12 && at.said.left < 30, `${locale}: ${JSON.stringify(at)}`);
    assert.equal(at.dot.left, '4px');
  }
  // Arabic, Hebrew, Persian, Urdu: the heading (in that language), the title, the text and the answer start on the
  // right, the time is on the left, and the dot of an unread entry is on the right.
  const english = (await read('en-GB')).headingText;
  for (const locale of ['ar', 'he-IL', 'fa-IR', 'ur-PK']) {
    const at = await read(locale);
    assert.equal(at.dir, 'rtl', locale);
    assert.notEqual(at.headingText, english, `${locale}: the heading is in that language`);
    assert.ok(at.heading.right < 12 && at.heading.left > 200, `${locale}: the heading is on the right (${JSON.stringify(at.heading)})`);
    assert.ok(at.title.right < 30 && at.title.left > 200, `${locale}: the title (${JSON.stringify(at.title)})`);
    assert.ok(at.text.right < 30 && at.text.left > 200, `${locale}: the text (${JSON.stringify(at.text)})`);
    assert.ok(at.said.right < 30 && at.said.left > 200, `${locale}: the answer (${JSON.stringify(at.said)})`);
    assert.ok(at.meta.left < 12 && at.meta.right > 200, `${locale}: the time (${JSON.stringify(at.meta)})`);
    assert.equal(at.dot.right, '4px', `${locale}: the dot`);
    // The words of the harness are English: they are not turned around, and the page around the list stays as it is.
    assert.equal(at.body, 'A chat about the launch.');
    assert.equal(at.page, 'ltr');
    assert.ok(at.wide, `${locale}: nothing wider than the page`);
  }
  assert.deepEqual(errors, []);
});

test('the harness goes away: a calm page, nothing of the app kept, and back where the person was', async () => {
  const context = await browser.newContext();
  await context.addCookies([{name: 'who', value: 'ada', url: origin}]);
  const page = await context.newPage();
  const at = `${origin}/?session=s7#vx-here`;
  await page.goto(at);
  // The page registered the worker for the whole site; it takes the page over at once.
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.ready).scope), `${origin}/`);
  await page.evaluate(() => fetch('/api/workbench/state').then((r) => r.json()));
  const kept = () => page.evaluate(async () => { const out = []; for (const name of await caches.keys()) for (const request of await (await caches.open(name)).keys()) out.push(new URL(request.url).pathname); return out; });
  assert.deepEqual(await kept(), ['/__harness/offline'], 'only the calm page is kept: no page of the app, no API answer');

  // A proxy answers 502 for everything, as while the gate restarts.
  world.away = true;
  await page.reload();
  await page.waitForSelector('h1:has-text("Not connected")');
  assert.equal(page.url(), at);
  assert.equal(await page.textContent('#why'), 'The harness is not answering. It may be restarting.');
  assert.match(await page.textContent('#status'), /^Trying again in \d+ s\.$/);
  assert.equal(await page.locator('#app').count(), 0);
  await page.click('#now');
  await page.waitForFunction(() => /^Trying again in/.test(document.getElementById('status').textContent));
  assert.equal(await page.locator('h1').textContent(), 'Not connected', 'still away: it stays');

  // It is back: the page returns by itself, at the same address.
  world.away = false;
  await page.waitForSelector('#app', {timeout: 15_000});
  assert.equal(await page.textContent('#app'), 'app of ada');
  assert.equal(page.url(), at);
  assert.deepEqual(await kept(), ['/__harness/offline']);

  // No network at all on the device.
  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector('h1:has-text("Not connected")');
  assert.equal(await page.textContent('#why'), 'This device is offline.');
  await context.setOffline(false);
  await page.waitForSelector('#app', {timeout: 15_000});
  assert.equal(page.url(), at);
  await context.close();
});

test('the real worker, a summary tapped: of one held notice, its entry is read; of several, nothing is read', async () => {
  const context = await browser.newContext();
  await context.addCookies([{name: 'who', value: 'ada', url: origin}]);
  await context.grantPermissions(['notifications'], {origin});
  const page = await context.newPage();
  await page.goto(origin);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  kept.readAll('ada');
  for (const n of [1, 2, 3]) kept.add('ada', 'ada', {kind: 'answer', title: `Held answer ${n}`, body: '', tag: `turn:h${n}`, sessionId: `h${n}`});
  const unread = () => kept.list('ada').filter((entry) => !entry.read).map((entry) => entry.title).sort();
  // The push as the gate sends it, shown by the worker, then tapped: what the tap asks of the gate is seen on the wire.
  const tap = async (notice) => {
    const asked = [], listen = (request) => { if (request.method() === 'POST' && new URL(request.url()).pathname === '/__harness/api/inbox') asked.push(request.postDataJSON()); };
    context.on('request', listen);
    const data = await worker.evaluate(async (pushed) => {
      const done = [];
      self.dispatchEvent(Object.assign(new ExtendableEvent('push'), {data: {json: () => pushed}, waitUntil: (promise) => done.push(promise)}));
      await Promise.all(done);
      const [shown] = await self.registration.getNotifications({tag: 'digest'});
      // Opening a window needs a real tap, which a test has not: the wait for it may fail, the reading must not.
      const waits = [];
      self.dispatchEvent(Object.assign(new ExtendableEvent('notificationclick'), {notification: shown, waitUntil: (promise) => waits.push(promise)}));
      await Promise.allSettled(waits);
      return shown.data;
    }, notice);
    context.off('request', listen);
    return {data, asked};
  };
  const one = await tap({kind: 'digest', title: 'Held answer 2', body: 'Held while it was quiet.', tag: 'digest', sessionId: 'h2', of: {kind: 'answer', tag: 'turn:h2'}});
  assert.deepEqual(one.asked, [{action: 'read', kind: 'answer', tag: 'turn:h2'}]);
  assert.deepEqual(unread(), ['Held answer 1', 'Held answer 3']);
  const several = await tap({kind: 'digest', title: '2 notifications while it was quiet', body: 'Latest: Held answer 3 · Held answer 1', tag: 'digest', inbox: true});
  assert.equal(several.data.inbox, true);
  assert.deepEqual(several.asked, []);
  assert.deepEqual(unread(), ['Held answer 1', 'Held answer 3'], 'a summary of several marks nothing');
  await context.close();
});

test('the real worker, the buttons of a notification: Done on a reminder, Go on a step that waits, each once', async () => {
  const context = await browser.newContext();
  await context.addCookies([{name: 'who', value: 'ada', url: origin}]);
  await context.grantPermissions(['notifications'], {origin});
  const page = await context.newPage();
  await page.goto(origin);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  // The push as the gate sends it, shown by the real worker; then one of its buttons is pressed (or none: a plain tap).
  const show = (notice) => worker.evaluate(async (pushed) => {
    const done = [];
    self.dispatchEvent(Object.assign(new ExtendableEvent('push'), {data: {json: () => pushed}, waitUntil: (promise) => done.push(promise)}));
    await Promise.all(done);
    const [shown] = await self.registration.getNotifications({tag: pushed.tag});
    return {actions: shown.actions.map((item) => [item.action, item.title]), max: Notification.maxActions};
  }, notice);
  const press = (tag, action) => worker.evaluate(async ([tag, action]) => {
    // A notification that was closed by an earlier press is no longer listed: its data is what the press reads.
    const [shown] = await self.registration.getNotifications({tag});
    const waits = [], opened = [], open = self.clients.openWindow.bind(self.clients);
    // Opening a window needs a real tap, which a test has not: what would open is noted.
    self.clients.openWindow = async (url) => { opened.push(url); return null; };
    self.dispatchEvent(Object.assign(new ExtendableEvent('notificationclick'), {action, notification: shown ?? {close() {}, data: self.__last}, waitUntil: (promise) => waits.push(promise)}));
    if (shown) self.__last = shown.data;
    await Promise.allSettled(waits);
    self.clients.openWindow = open;
    return opened;
  }, [tag, action]);

  // A reminder that is due, as workbench/reminders.js names it: its id and the minute it was due.
  const due = '2026-11-12T09:00:30.000Z', tag = `reminder:abc123def456:${Math.floor(Date.parse(due) / 60_000).toString(36)}`;
  reminders.due = [{id: 'abc123def456', sessionId: 's1', title: 'Fix the build', dueAt: due}]; reminders.acts = [];
  kept.add('ada', 'ada', {kind: 'reminder', title: 'Reminder: Fix the build', body: '', tag, sessionId: 's1'});
  const shown = await show({kind: 'reminder', title: 'Reminder: Fix the build', body: 'You asked to be reminded of this chat.', tag, sessionId: 's1'});
  assert.ok(shown.max >= 2, 'this Chromium shows buttons on notifications');
  assert.deepEqual(shown.actions, [['done', 'Done'], ['later', 'In an hour']]);
  assert.deepEqual(await press(tag, 'done'), []);
  assert.deepEqual(reminders.acts, [{action: 'reminder.done', id: 'abc123def456', dueAt: due}]);
  assert.equal(kept.list('ada').find((entry) => entry.kind === 'reminder').read, true, 'its entry of the inbox is read');
  // Pressed again, either button: nothing more is done, nothing opens.
  assert.deepEqual(await press(tag, 'done'), []);
  assert.deepEqual(await press(tag, 'later'), []);
  assert.equal(reminders.acts.length, 1);

  // A step that waits: Go is said through the inbox of the real gate/pwa.mjs, as this person.
  const waitId = 'deploy@2026-11-12T09:00:00.000Z';
  missions.running = true; missions.open.set('r15', waitId); missions.answered.length = 0;
  kept.add('ada', 'ada', {kind: 'mission_waiting', title: 'A mission waits for you', body: 'Ship: say Go or Stop before the step "Deploy".', tag: 'run:r15', panel: 'missions', waitId});
  const asks = await show({kind: 'mission_waiting', title: 'A mission waits for you', body: 'Ship: say Go or Stop before the step "Deploy".', tag: 'run:r15', panel: 'missions', waitId});
  assert.deepEqual(asks.actions, [['go', 'Go'], ['stop', 'Stop']]);
  assert.deepEqual(await press('run:r15', 'go'), []);
  assert.deepEqual(missions.answered, [['ada', 'r15', 'go']]);
  const entry = kept.list('ada').find((item) => item.kind === 'mission_waiting' && item.wait?.runId === 'r15');
  assert.deepEqual([entry.outcome, entry.read], ['started', true]);
  // Go again: answered once. Stop after Go: it did not stop, and the inbox says what happened.
  assert.deepEqual(await press('run:r15', 'go'), []);
  assert.deepEqual(await press('run:r15', 'stop'), ['/__harness/inbox']);
  assert.deepEqual(missions.answered, [['ada', 'r15', 'go']]);

  // Signed out: the button does nothing by itself, and the app opens (which asks to sign in).
  missions.open.set('r16', waitId);
  kept.add('ada', 'ada', {kind: 'mission_waiting', title: 'A mission waits for you', body: 'Ship', tag: 'run:r16', panel: 'missions', waitId});
  await show({kind: 'mission_waiting', title: 'A mission waits for you', body: 'Ship', tag: 'run:r16', panel: 'missions', waitId});
  await context.clearCookies();
  // A page of the app is open here: it is brought to the front and told where to go, as for a plain tap.
  await page.evaluate(() => { window.__told = []; navigator.serviceWorker.addEventListener('message', (event) => window.__told.push(event.data)); });
  assert.deepEqual(await press('run:r16', 'stop'), []);
  await page.waitForFunction(() => window.__told.length > 0);
  assert.deepEqual(await page.evaluate(() => window.__told), [{type: 'vx-open', sessionId: null, panel: 'missions'}]);
  assert.deepEqual(missions.answered, [['ada', 'r15', 'go']]);
  assert.equal(missions.open.has('r16'), true);
  missions.open.clear();
  await context.close();
});

test('the inbox page: a step that started by itself has its own entry, with no Go or Stop, and opens Missions', async () => {
  for (const entry of kept.list('ada')) kept.read('ada', {id: entry.id});
  // As gate/push.mjs keeps them: the wait, then what ended it (its own tag), which reads the entry of the wait.
  kept.add('ada', 'ada', {kind: 'mission_waiting', title: 'A mission waits for you', body: 'Nightly: say Go or Stop before the step "Publish".', tag: 'run:alone', panel: 'missions', waitId: 'publish@2026-11-12T08:00:00.000Z'});
  kept.add('ada', 'ada', {kind: 'mission_waiting', title: 'A mission step started by itself', body: 'Nightly: nobody answered in time, so the step "Publish" started (Go by default).', tag: 'went:alone', panel: 'missions', closes: 'run:alone'});
  kept.read('ada', {kind: 'mission_waiting', tag: 'run:alone'});
  missions.running = true; missions.open = new Map();
  const context = await browser.newContext();
  await context.addCookies([{name: 'who', value: 'ada', url: origin}]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/__harness/inbox`);
  const row = page.locator('ul[aria-label="Notifications"] li').filter({hasText: 'A mission step started by itself'});
  assert.equal(await row.count(), 1);
  assert.match(await row.textContent(), /Nightly: nobody answered in time, so the step "Publish" started \(Go by default\)\./);
  assert.equal(await row.getByRole('button', {name: /^(Go|Stop): /}).count(), 0);
  assert.equal(await row.locator('a[href="/#vx-panel=missions"]').count(), 1);
  assert.equal((await page.textContent('#count')).trim(), '1 unread.');
  assert.deepEqual(errors, []);
  await context.close();
});

test('the inbox page: with a chip or a search on, the button marks only what is shown and says so', async () => {
  kept.readAll('ada');
  kept.add('ada', 'ada', {kind: 'answer', title: 'Answer ready', body: 'Draft alpha', tag: 'turn:m1', sessionId: 'm1'});
  kept.add('ada', 'ada', {kind: 'answer', title: 'Answer ready', body: 'Draft beta', tag: 'turn:m2', sessionId: 'm2'});
  kept.add('ada', 'ada', {kind: 'reminder', title: 'Water the plants', body: 'Draft of a note', tag: 'reminder:m3:1', sessionId: 'm3'});
  kept.add('ada', 'ada', {kind: 'upkeep', title: 'The harness needs attention', body: 'A certificate ends soon', tag: 'upkeep:cert'});
  const unread = () => kept.list('ada').filter((entry) => !entry.read).map((entry) => entry.body).sort();
  const context = await browser.newContext();
  await context.addCookies([{name: 'who', value: 'ada', url: origin}]);
  const page = await context.newPage();
  const errors = [], asked = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => { if (request.method() === 'POST' && new URL(request.url()).pathname === '/__harness/api/inbox') asked.push(request.postDataJSON()); });
  await page.goto(`${origin}/__harness/inbox`);
  assert.equal(await page.textContent('#all'), 'Mark all read');
  assert.equal((await page.textContent('#count')).trim(), '4 unread.');

  // A chip: the button names what it will do, and the entries of the other kinds stay unread.
  await page.getByRole('button', {name: 'Answers', exact: true}).click();
  assert.equal(await page.textContent('#all'), 'Mark these read');
  await page.click('#all');
  await page.waitForFunction(() => document.getElementById('count').textContent.trim() === '2 unread.');
  assert.deepEqual(unread(), ['A certificate ends soon', 'Draft of a note']);
  assert.deepEqual(Object.keys(asked.at(-1)).sort(), ['action', 'ids']);
  assert.equal(asked.at(-1).ids.length, 2);
  assert.equal(await page.isVisible('#all'), false, 'nothing unread is shown under this chip');
  // Back to everything: the button is there again for what is left, under its usual name.
  await page.getByRole('button', {name: 'All', exact: true}).click();
  assert.equal(await page.isVisible('#all'), true);
  assert.equal(await page.textContent('#all'), 'Mark all read');
  assert.deepEqual(await page.locator('li.unread:visible b').allTextContents(), ['The harness needs attention', 'Water the plants']);

  // A search: the same, on what it shows.
  await page.fill('#q', 'draft');
  assert.equal(await page.textContent('#all'), 'Mark these read');
  await page.click('#all');
  await page.waitForFunction(() => document.getElementById('count').textContent.trim() === '1 unread.');
  assert.deepEqual(unread(), ['A certificate ends soon']);
  assert.equal(asked.at(-1).ids.length, 1);
  // A search that shows nothing unread: no button.
  await page.fill('#q', 'nothing like this');
  assert.equal(await page.isVisible('#all'), false);
  // A reload with the view in the address keeps the name of the button; without a view, everything the page has is marked.
  kept.add('ada', 'ada', {kind: 'answer', title: 'Answer ready', body: 'Draft gamma', tag: 'turn:m4', sessionId: 'm4'});
  await page.goto(`${origin}/__harness/inbox?kind=answers`);
  assert.equal(await page.textContent('#all'), 'Mark these read');
  await page.goto(`${origin}/__harness/inbox`);
  assert.equal(await page.textContent('#all'), 'Mark all read');
  await page.click('#all');
  await page.waitForFunction(() => document.getElementById('count').textContent.trim() === '');
  assert.deepEqual(unread(), []);
  assert.deepEqual([asked.at(-1).action, asked.at(-1).ids.length], ['readAll', 2], 'the two unread entries of the page are named');
  assert.deepEqual(errors, []);
  await context.close();
});

test('the inbox page: Mark all read leaves unread what was told after the page was drawn', async () => {
  kept.readAll('ada');
  kept.add('ada', 'ada', {kind: 'answer', title: 'Answer ready', body: 'Seen one', tag: 'turn:n1', sessionId: 'n1'});
  kept.add('ada', 'ada', {kind: 'reminder', title: 'Call back', body: 'Seen two', tag: 'reminder:n2:1', sessionId: 'n2'});
  const unread = () => kept.list('ada').filter((entry) => !entry.read).map((entry) => entry.body).sort();
  const context = await browser.newContext();
  await context.addCookies([{name: 'who', value: 'ada', url: origin}]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/__harness/inbox`);
  assert.equal((await page.textContent('#count')).trim(), '2 unread.');
  // An approval is asked while the page is open: the page does not show it, the person never saw it.
  kept.add('ada', 'ada', {kind: 'approval', title: 'Approval needed', body: 'Never shown', tag: 'approval:n3', sessionId: 'n3'});
  assert.equal(await page.textContent('#all'), 'Mark all read');
  await page.click('#all');
  await page.waitForFunction(() => document.getElementById('count').textContent.trim() === '' && !document.getElementById('all').disabled);
  assert.deepEqual(unread(), ['Never shown']);
  // After a reload it is there, unread, with the button for it.
  await page.reload();
  assert.equal((await page.textContent('#count')).trim(), '1 unread.');
  assert.deepEqual(await page.locator('li.unread b').allTextContents(), ['Approval needed']);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the inbox page: Go on a run whose Go was just said elsewhere says that nothing is known yet, and the entry stays unread as the gate keeps it', async () => {
  for (const entry of kept.list('ada')) kept.read('ada', {id: entry.id});
  kept.add('ada', 'ada', {kind: 'mission_waiting', title: 'A mission waits for you', body: 'twice: say Go or Stop before the step "send"', tag: 'run:twice', panel: 'missions', waitId: 'send@2026-11-11T10:00:00.000Z'});
  const before = missions.open;
  missions.open = new Map([['twice', 'send@2026-11-11T10:00:00.000Z']]); missions.pending = new Set(['twice']);
  const context = await browser.newContext();
  await context.addCookies([{name: 'who', value: 'ada', url: origin}]);
  const page = await context.newPage();
  try {
    await page.goto(`${origin}/__harness/inbox`);
    const row = page.locator('ul[aria-label="Notifications"] li').filter({hasText: 'twice: say Go'});
    assert.equal((await page.textContent('#count')).trim(), '1 unread.');
    const answered = page.waitForResponse((response) => response.url().endsWith('/__harness/api/inbox') && response.request().method() === 'POST');
    await row.getByRole('button', {name: /^Go: /}).click();
    const said = await (await answered).json();
    await row.getByText('Go was already said. The step has not started yet: open the run on the Missions page to follow it.').waitFor();
    assert.equal(await row.getByRole('button').count(), 0);
    // Nothing was kept of this answer: the gate still counts the entry unread, and so does the page.
    assert.deepEqual([said.outcome, said.unread], ['goSaid', 1]);
    assert.equal(kept.list('ada').find((entry) => entry.wait?.runId === 'twice').read, false);
    assert.equal(await row.getAttribute('class'), 'unread');
    assert.equal((await page.textContent('#count')).trim(), '1 unread.');
  } finally { missions.open = before; delete missions.pending; await context.close(); }
});

test('the inbox page: from the right, a title, an answer or a time left that wraps keeps every line on the right, in a mixed list', async (t) => {
  for (const entry of kept.list('ada')) kept.read('ada', {id: entry.id});
  const waitId = 'send@2026-11-12T10:00:00.000Z', soon = (ms) => new Date(Date.now() + ms).toISOString();
  // A mixed list: a reminder whose chat is named in Arabic, an early notice with Go and Stop, one whose limit passed
  // while her agent is away, and an answered wait whose sentence is long.
  kept.add('ada', 'ada', {kind: 'reminder', title: 'تذكير: مراجعة الخطة', body: 'You asked to be reminded of this chat.', tag: 'reminder:wraprtl:1', sessionId: 'wrap-1'});
  const early = (run) => kept.add('ada', 'ada', {kind: 'mission_waiting', title: 'A mission wait ends soon', body: `${run}: About 10 minutes left to answer before the step "Publish". Then the step starts by itself (Go by default). You can still say Go or Stop.`, tag: `run:${run}`, panel: 'missions', waitId});
  early('wrapopen'); early('wrappast');
  const said = kept.add('ada', 'ada', {kind: 'mission_waiting', title: 'A mission waits for you', body: 'wrapsaid: say Go or Stop before the step "Publish".', tag: 'run:wrapsaid', panel: 'missions', waitId});
  kept.settle('ada', said.id, 'started'); kept.reread('ada', said.id, 'laterPaused');
  kept.waitsSeen('ada', [{id: 'wrapopen', status: 'waiting', waitId, waitUntil: soon(3 * 86_400_000 + 5 * 3_600_000), waitDefault: 'go'}, {id: 'wrappast', status: 'waiting', waitId, waitUntil: soon(-60_000), waitDefault: 'go'}]);
  const before = missions.running, errors = [];
  t.after(() => { missions.running = before; missions.open = new Map(); delete missions.limits; });
  // Each line of ink of a thing of a row: how far it is from the two sides of the row.
  const read = async (locale, running) => {
    missions.running = running; missions.open = new Map([['wrapopen', waitId]]); missions.limits = new Map([['wrapopen', {until: soon(3 * 86_400_000 + 5 * 3_600_000), answer: 'go'}]]);
    const context = await browser.newContext({locale, viewport: {width: 390, height: 900}});
    t.after(() => context.close());
    await context.addCookies([{name: 'who', value: 'ada', url: origin}]);
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${origin}/__harness/inbox`);
    await page.locator('h2.day').first().waitFor();
    return page.evaluate(() => {
      const row = (words) => [...document.querySelectorAll('li[data-id]')].find((li) => li.textContent.includes(words));
      const lines = (node) => {
        const range = document.createRange(); range.selectNodeContents(node);
        const box = node.closest('li').getBoundingClientRect(), tops = new Map();
        // One entry per line of text: the ink of a line from its first letter to its last.
        for (const rect of range.getClientRects()) { if (!rect.width) continue; const key = Math.round(rect.top / 4), line = tops.get(key) ?? {left: Infinity, right: Infinity}; line.left = Math.min(line.left, Math.round(rect.left - box.left)); line.right = Math.min(line.right, Math.round(box.right - rect.right)); tops.set(key, line); }
        return [...tops.values()];
      };
      const of = (words, selector) => { const node = row(words)?.querySelector(selector); return node ? {text: node.textContent.trim(), lines: lines(node)} : null; };
      return {dir: document.querySelector('ul[aria-label="Notifications"]').dir, wide: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        title: of('wrapopen:', '.what b'), body: of('wrapopen:', '.text'), go: of('wrapopen:', 'button.go'), left: of('wrapopen:', '.left'), past: of('wrappast:', '.left'), away: of('wrappast:', '.said'), said: of('wrapsaid:', '.said'), arabic: of('You asked to be reminded', '.what b')};
    });
  };
  const wraps = (thing) => thing.lines.length >= 2;
  for (const running of [true, false]) {
    // English: every line starts on the left, as before.
    const en = await read('en-GB', running);
    assert.equal(en.dir, '');
    for (const name of ['title', 'body', 'said', 'past']) { const thing = en[name]; if (name === 'past' && running) continue; assert.ok(wraps(thing), `en ${name} wraps at this width (${JSON.stringify(thing)})`); assert.ok(thing.lines.every((line) => line.left <= 24), `en ${name}: ${JSON.stringify(thing.lines)}`); }
    // Arabic: every line of each of them ends on the right, also the second one.
    const ar = await read('ar', running);
    assert.equal(ar.dir, 'rtl');
    assert.equal(ar.said.text, 'You said Go: the step started. Since then the run paused on its budget. Add budget on the Missions page to continue.');
    for (const name of ['title', 'body', 'said', 'past']) {
      const thing = ar[name];
      if (name === 'past' && running) continue;
      assert.ok(wraps(thing), `ar ${name} wraps at this width (${JSON.stringify(thing)})`);
      assert.ok(thing.lines.every((line) => line.right <= 24), `ar, agent ${running ? 'running' : 'away'}, ${name}: every line is on the right (${JSON.stringify(thing.lines)})`);
    }
    if (running) {
      // Go and Stop come first from the right, the time left after them.
      assert.ok(ar.go.lines[0].right <= 40, JSON.stringify(ar.go)); assert.match(ar.left.text, /^3 days 5 h left, then the step starts by itself\.$/);
      assert.ok(ar.left.lines.every((line) => line.right <= 24), JSON.stringify(ar.left));
    } else {
      assert.equal(ar.past.text, 'The limit has passed: the step starts by itself once the app is open again.');
      assert.equal(ar.away.text, 'Open the app to answer.'); assert.ok(ar.away.lines[0].right <= 24, JSON.stringify(ar.away));
    }
    // A title in Arabic reads from the right, and nothing is wider than the page.
    assert.ok(ar.arabic.lines[0].right <= 24, JSON.stringify(ar.arabic));
    assert.ok(ar.wide && en.wide);
  }
  assert.deepEqual(errors, []);
});

test('the real worker, Done and In an hour ask the gate first: taken there, refused there, a gate that is slow, a device with no network', async (t) => {
  const context = await browser.newContext();
  t.after(async () => { gateActs.mode = 'no'; gateActs.release?.(); await context.close(); });
  await context.addCookies([{name: 'who', value: 'ada', url: origin}]);
  await context.grantPermissions(['notifications'], {origin});
  const page = await context.newPage();
  await page.goto(origin);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  await page.evaluate(() => { window.__told = []; navigator.serviceWorker.addEventListener('message', (event) => window.__told.push(event.data)); });
  const show = (notice) => worker.evaluate(async (pushed) => {
    const done = [];
    self.dispatchEvent(Object.assign(new ExtendableEvent('push'), {data: {json: () => pushed}, waitUntil: (promise) => done.push(promise)}));
    await Promise.all(done);
    const [shown] = await self.registration.getNotifications({tag: pushed.tag});
    return shown.actions.map((item) => item.action);
  }, notice);
  // One press of a button: what would open in a new window, and how long the worker was busy with it.
  const press = (tag, action) => worker.evaluate(async ([tag, action]) => {
    const [shown] = await self.registration.getNotifications({tag});
    const waits = [], opened = [], open = self.clients.openWindow.bind(self.clients), from = Date.now();
    self.clients.openWindow = async (url) => { opened.push(url); return null; };
    self.dispatchEvent(Object.assign(new ExtendableEvent('notificationclick'), {action, notification: shown, waitUntil: (promise) => waits.push(promise)}));
    await Promise.allSettled(waits);
    self.clients.openWindow = open;
    return {opened, ms: Date.now() - from};
  }, [tag, action]);
  const told = async () => { const list = await page.evaluate(() => window.__told.splice(0)); return list; };
  // A message the worker posts reaches the page a moment after the press ends (later on a loaded machine): wait for it.
  const toldOnce = async () => { await page.waitForFunction(() => window.__told.length > 0, null, {timeout: 5000}).catch(() => {}); return told(); };
  let n = 0;
  const remind = async () => {
    const id = `gatefirst${++n}`, due = '2026-11-12T09:00:30.000Z', tag = `reminder:${id}:${Math.floor(Date.parse(due) / 60_000).toString(36)}`;
    reminders.due = [{id, sessionId: `s-${id}`, title: 'Fix the build', dueAt: due}]; reminders.acts = []; reminders.asked = 0; gateActs.asked = [];
    kept.add('ada', 'ada', {kind: 'reminder', title: 'Reminder: Fix the build', body: '', tag, sessionId: `s-${id}`});
    assert.deepEqual(await show({kind: 'reminder', title: 'Reminder: Fix the build', body: 'You asked to be reminded of this chat.', tag, sessionId: `s-${id}`}), ['done', 'later']);
    return {id, tag, due, entry: () => kept.list('ada').find((entry) => entry.kind === 'reminder' && entry.link.endsWith(`s-${id}`))};
  };

  // Her agent is not running and the gate takes it: the agent is never asked (so never started), and nothing opens.
  gateActs.mode = 'yes';
  let one = await remind();
  assert.deepEqual((await press(one.tag, 'later')).opened, []);
  assert.deepEqual(gateActs.asked, [{act: 'later', tag: one.tag}]);
  assert.equal(reminders.asked, 0, 'the agent was not asked');
  assert.deepEqual(await told(), []);
  assert.equal(one.entry().read, true, 'its entry of the inbox is read');

  // The gate refuses the question (too many requests): the agent is asked, as before the gate took anything.
  gateActs.mode = 'fail';
  one = await remind();
  assert.deepEqual((await press(one.tag, 'done')).opened, []);
  assert.equal(gateActs.asked.length, 1);
  assert.deepEqual(reminders.acts, [{action: 'reminder.done', id: one.id, dueAt: one.due}]);
  assert.deepEqual(await told(), []);

  // The gate says it did not take it (her agent runs): In an hour goes to the agent.
  gateActs.mode = 'no';
  one = await remind();
  assert.deepEqual((await press(one.tag, 'later')).opened, []);
  assert.deepEqual(reminders.acts, [{action: 'reminder.later', id: one.id, when: 'hour'}]);

  // A gate that does not answer: after a few seconds the app is brought to the chat, as for a plain tap. The agent was not asked meanwhile.
  gateActs.mode = 'slow';
  one = await remind();
  const slow = await press(one.tag, 'done');
  assert.deepEqual(slow.opened, []);
  assert.ok(slow.ms >= 5000 && slow.ms < 20_000, `the worker gave up after a few seconds (${slow.ms} ms)`);
  assert.deepEqual(await toldOnce(), [{type: 'vx-open', sessionId: `s-${one.id}`, panel: null}]);
  assert.equal(reminders.asked, 0);
  assert.equal(one.entry().read, true);
  // The gate answers at last: what the worker still does with it (it may ask the agent) is let through before the next press.
  gateActs.mode = 'no'; gateActs.release();
  for (const end = Date.now() + 5000; reminders.acts.length === 0 && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(reminders.acts, [{action: 'reminder.done', id: one.id, dueAt: one.due}], 'Done is not lost: it reaches the agent once the gate answers');

  // No network at all: nothing is done, and the app is brought to the chat at once.
  one = await remind();
  await context.setOffline(true);
  try {
    const off = await press(one.tag, 'done');
    assert.deepEqual(off.opened, []);
    assert.ok(off.ms < 5000, `no wait for a network that is not there (${off.ms} ms)`);
    assert.deepEqual(await toldOnce(), [{type: 'vx-open', sessionId: `s-${one.id}`, panel: null}]);
    assert.deepEqual([gateActs.asked.length, reminders.asked], [0, 0]);
  } finally { await context.setOffline(false); }

  // Go and Stop do not ask about reminders: the early notice of a wait has both, and Go answers the wait once.
  const waitId = 'deploy@2026-11-12T09:00:00.000Z';
  missions.running = true; missions.open.set('gatefirst', waitId); missions.answered.length = 0; gateActs.asked = [];
  t.after(() => missions.open.delete('gatefirst'));
  kept.add('ada', 'ada', {kind: 'mission_waiting', title: 'A mission waits for you', body: 'Ship: say Go or Stop before the step "Deploy".', tag: 'run:gatefirst', panel: 'missions', waitId});
  const early = {kind: 'mission_waiting', title: 'A mission wait ends soon', body: 'Ship: About 10 minutes left to answer before the step "Deploy". Then the run ends, as nobody said Go. You can still say Go or Stop.', tag: 'run:gatefirst', panel: 'missions', waitId};
  kept.add('ada', 'ada', early);
  assert.deepEqual(await show(early), ['go', 'stop']);
  assert.deepEqual((await press('run:gatefirst', 'go')).opened, []);
  assert.deepEqual(missions.answered, [['ada', 'gatefirst', 'go']]);
  assert.deepEqual(gateActs.asked, []);
  const entry = kept.list('ada').find((item) => item.wait?.runId === 'gatefirst');
  assert.deepEqual([entry.title, entry.outcome, entry.read], ['A mission wait ends soon', 'started', true]);
});

test('the inbox page: Go on a page drawn before the early notice of the wait still answers it', async () => {
  for (const entry of kept.list('ada')) kept.read('ada', {id: entry.id});
  const waitId = 'publish@2026-11-12T10:00:00.000Z';
  missions.running = true; missions.open.set('drawn', waitId); missions.answered.length = 0;
  kept.add('ada', 'ada', {kind: 'mission_waiting', title: 'A mission waits for you', body: 'drawn: say Go or Stop before the step "Publish".', tag: 'run:drawn', panel: 'missions', waitId});
  const context = await browser.newContext();
  await context.addCookies([{name: 'who', value: 'ada', url: origin}]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.goto(`${origin}/__harness/inbox`);
    const row = page.locator('ul[aria-label="Notifications"] li').filter({hasText: 'drawn: say Go'});
    await row.getByRole('button', {name: /^Go/}).waitFor();
    // Shortly before the limit the gate tells the wait once more: its entry is a new one, in place of the one on this page.
    kept.add('ada', 'ada', {kind: 'mission_waiting', title: 'A mission wait ends soon', body: 'drawn: About 10 minutes left to answer before the step "Publish". Then the run ends, as nobody said Go. You can still say Go or Stop.', tag: 'run:drawn', panel: 'missions', waitId});
    await row.getByRole('button', {name: /^Go/}).click();
    await row.getByText('You said Go: the step started.', {exact: true}).waitFor();
    assert.equal(await page.locator('#error').isHidden(), true);
    assert.equal(await row.getByRole('button').count(), 0);
    assert.deepEqual(missions.answered, [['ada', 'drawn', 'go']]);
    // A reload shows the one entry of that wait, answered and read.
    await page.reload();
    const now = page.locator('ul[aria-label="Notifications"] li').filter({hasText: 'drawn: About 10 minutes'});
    assert.equal(await now.count(), 1);
    assert.equal(await page.locator('ul[aria-label="Notifications"] li').filter({hasText: 'drawn: say Go'}).count(), 0);
    assert.equal((await now.locator('.answer').textContent()).trim(), 'You said Go: the step started.');
    assert.equal(await now.getAttribute('class'), 'read');
    assert.deepEqual(errors, []);
  } finally { missions.open.delete('drawn'); await context.close(); }
});
