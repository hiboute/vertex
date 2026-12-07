// The Self-test and the Switches pages in a real Chromium, over the real modules
// (gate/selftest.mjs, gate/switches.mjs): the hour of the nightly run set from the
// page, and the short history of the switches.
// VERTEX_BROWSER_DEPS=/path/to/node_modules CHROMIUM_PATH=/path/to/chromium node --test gate/admin-pages.browser.test.mjs
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import test, {after} from 'node:test';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {createSelfTest} from './selftest.mjs';
import {createSwitches} from './switches.mjs';
import {ACCOUNT_JS, selftestPage, statusPage, switchesPage} from './pages.mjs';
import {liveOf, notesOf, recentOf} from './status.mjs';

const deps = process.env.VERTEX_BROWSER_DEPS;
const require = createRequire(deps ? join(deps, 'vertex-browser-test.cjs') : import.meta.url);
const {chromium} = require('playwright-core');

const root = await mkdtemp(join(tmpdir(), 'admin-pages-'));
const make = () => ({
  selfTest: createSelfTest({status: {}, agent: async () => ({status: 200}), push: async () => ({}), sparks: () => null, authDir: root, storagePath: join(root, 'selftest.json'), everyMs: 0}),
  switches: createSwitches({storagePath: join(root, 'switches.json'), everyMs: 0}),
});
// `world.gate` is replaced to play a restart of the gate: the same files, new modules.
const world = {gate: make()};
const body = async (req) => { let text = ''; for await (const chunk of req) text += chunk; return text ? JSON.parse(text) : {}; };
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const json = (status, value) => { res.writeHead(status, {'content-type': 'application/json'}); res.end(JSON.stringify(value)); };
  const page = (text) => { res.writeHead(200, {'content-type': 'text/html; charset=utf-8'}); res.end(text); };
  const {selfTest, switches} = world.gate;
  try {
    if (url.pathname === '/__harness/account.js') { res.writeHead(200, {'content-type': 'text/javascript'}); return res.end(ACCOUNT_JS); }
    if (url.pathname === '/__harness/selftest') return page(selftestPage());
    if (url.pathname === '/__harness/switches') return page(switchesPage());
    if (url.pathname === '/__harness/status') return page(statusPage());
    if (url.pathname === '/__harness/api/status') return json(200, world.status);
    if (url.pathname === '/__harness/api/status/history') return json(200, {everyMs: 300_000, keepMs: 7 * 86_400_000, points: []});
    if (url.pathname === '/__harness/api/selftest/history') return json(200, selfTest.history());
    if (url.pathname === '/__harness/api/selftest' && req.method === 'POST' && req.headers['x-harness'] === '1') return json(200, await selfTest.run({login: 'ada'}));
    if (url.pathname === '/__harness/api/selftest/night' && req.headers['x-harness'] === '1') { const out = selfTest.setNight(await body(req), 'ada'); return json(200, {changed: out.changed, night: out.night}); }
    if (url.pathname === '/__harness/api/switches' && req.method === 'GET') return json(200, {modules: switches.list(), history: switches.history()});
    if (url.pathname === '/__harness/api/switches' && req.headers['x-harness'] === '1') { const b = await body(req); const out = switches.set(b.id, b.on, 'ada', {until: b.until}); return json(200, {changed: out.changed, modules: switches.list(), history: switches.history()}); }
    return json(404, {});
  } catch (e) { return json(e.status || 500, {error: e.message}); }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://localhost:${server.address().port}`;
const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH || process.env.CHROME_BIN || undefined, args: ['--no-sandbox']});
after(async () => { await browser.close(); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); await rm(root, {recursive: true, force: true}); });
const DASH = String.fromCharCode(0x2014);

test('Self-test: an admin sets the hour and the time zone of the nightly run, and it holds across a restart', async () => {
  const page = await (await browser.newContext({timezoneId: 'Europe/Paris'})).newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/__harness/selftest`);
  await page.waitForFunction(() => document.querySelector('#night').textContent.includes('from 03:00 UTC on.'));
  assert.deepEqual([await page.inputValue('#hour'), await page.inputValue('#zone')], ['3', 'UTC']);
  assert.equal(await page.locator('#hour option').count(), 24);
  assert.ok(await page.locator('#zones option').count() > 100);
  // A zone that is none: the page says so in the gate's words, and nothing changes.
  await page.fill('#zone', 'Mars/Olympus');
  await page.click('#save');
  await page.waitForFunction(() => document.querySelector('#schedmsg').textContent === 'This is not a time zone the harness knows. Write it like Europe/Paris, or UTC.');
  assert.equal(await page.locator('#schedmsg').getAttribute('class'), 'danger');
  assert.match(await page.textContent('#night'), /from 03:00 UTC on\./);
  // "Use mine" fills in the zone of this browser; with an hour, Save keeps both.
  assert.equal(await page.textContent('#mine'), 'Use mine (Europe/Paris)');
  await page.click('#mine');
  assert.equal(await page.inputValue('#zone'), 'Europe/Paris');
  await page.selectOption('#hour', '4');
  await page.click('#save');
  await page.waitForFunction(() => document.querySelector('#schedmsg').textContent === 'Saved. The nightly run now starts from 04:00 Europe/Paris.');
  assert.match(await page.textContent('#night'), /from 04:00 Europe\/Paris on\..*The hour was set by @ada, .+\.$/);
  assert.equal(await page.isDisabled('#save'), false);
  assert.deepEqual(JSON.parse(await readFile(join(root, 'selftest.json'), 'utf8')).night.timeZone, 'Europe/Paris');
  await page.click('#save');
  await page.waitForFunction(() => document.querySelector('#schedmsg').textContent === 'Nothing to change: it already runs at that hour.');
  // The gate restarts: the page shows what was kept.
  world.gate = make();
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#night').textContent.includes('from 04:00 Europe/Paris on.'));
  assert.deepEqual([await page.inputValue('#hour'), await page.inputValue('#zone')], ['4', 'Europe/Paris']);
  assert.ok(!(await page.textContent('body')).includes(DASH));
  assert.deepEqual(errors, []);
});

test('Self-test: an hour chosen and not saved yet is still there after "Run the self-test"', async () => {
  const page = await (await browser.newContext({timezoneId: 'Europe/Paris'})).newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/__harness/selftest`);
  await page.waitForFunction(() => document.querySelector('#night').textContent.includes(' on.'));
  const kept = [await page.inputValue('#hour'), await page.inputValue('#zone')];
  // The admin picks another hour and zone, then tries the test before saving.
  await page.selectOption('#hour', '7');
  await page.fill('#zone', 'Asia/Tokyo');
  await page.click('#run');
  await page.locator('#hist [data-run]').first().waitFor();
  await page.waitForFunction(() => document.querySelector('#run').textContent === 'Run it again');
  assert.deepEqual([await page.inputValue('#hour'), await page.inputValue('#zone')], ['7', 'Asia/Tokyo'], 'the form keeps what was chosen');
  // The sentence above still says what is kept, and Save keeps what the form shows.
  assert.ok((await page.textContent('#night')).includes(`from ${kept[0].padStart(2, '0')}:00 ${kept[1]} on.`));
  await page.click('#save');
  await page.waitForFunction(() => document.querySelector('#schedmsg').textContent === 'Saved. The nightly run now starts from 07:00 Asia/Tokyo.');
  assert.deepEqual(world.gate.selfTest.history().night.timeZone, 'Asia/Tokyo');
  // Saved: from here on the form follows what the gate keeps again.
  world.gate.selfTest.setNight({hour: 5, timeZone: 'UTC'}, 'eve');
  await page.click('#run');
  await page.waitForFunction(() => document.querySelector('#night').textContent.includes('from 05:00 UTC on.'));
  assert.deepEqual([await page.inputValue('#hour'), await page.inputValue('#zone')], ['5', 'UTC']);
  assert.deepEqual(errors, []);
});

test('Switches: the last changes show as a short history, after each click and after a restart', async () => {
  const page = await (await browser.newContext()).newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto(`${origin}/__harness/switches`);
  await page.locator('[data-module="missions"]').waitFor();
  assert.equal(await page.textContent('#hist'), 'No change yet: every module is as it came.');
  const lines = () => page.locator('#hist [data-change]').evaluateAll((rows) => rows.map((row) => `${row.dataset.change} ${row.dataset.how}: ${row.lastElementChild.textContent}`));
  await page.click('button[data-set="missions"]');
  await page.locator('#hist [data-change="missions"]').waitFor();
  assert.deepEqual(await lines(), ['missions off: Missions turned off by @ada.']);
  await page.selectOption('select[data-for="voice"]', '4');
  await page.click('button[data-set="voice"]');
  await page.locator('#hist [data-change="voice"]').waitFor();
  await page.click('button[data-set="missions"]');
  await page.locator('#hist [data-change="missions"][data-how="on"]').waitFor();
  const three = await lines();
  assert.equal(three.length, 3);
  assert.equal(three[0], 'missions on: Missions turned on by @ada.');
  assert.match(three[1], /^voice off: Voice \(dictation and reading aloud\) turned off until .+ by @ada\.$/);
  assert.equal(three[2], 'missions off: Missions turned off by @ada.');
  // Each line starts with when it was.
  assert.match(await page.locator('#hist [data-change]').first().textContent(), /^\d{1,2} \w+|^\w+ \d{1,2}/);
  // The gate restarts: the same history, and the row of Missions still says who turned it on.
  world.gate = make();
  await page.reload();
  await page.locator('#hist [data-change]').first().waitFor();
  assert.deepEqual(await lines(), three);
  assert.match(await page.textContent('[data-module="missions"] [data-who]'), /^Turned on by @ada, /);
  assert.ok(!(await page.textContent('body')).includes(DASH));
  assert.deepEqual(errors, []);
});

test('Self-test: a night that was caught up says so on its line in "Last runs"', async () => {
  const run = (at, more) => ({at, ms: 900, by: 'ada', scheduled: true, checks: [{id: 'model', name: 'Model route', state: 'ok', says: 'It answers.', todo: ''}], ...more});
  const file = join(root, 'selftest.json');
  const before = await readFile(file, 'utf8');
  await writeFile(file, JSON.stringify({version: 1, lastDay: '2026-11-12', nightDone: '2026-11-12', runs: [run('2026-11-12T03:00:10.000Z'), run('2026-11-12T00:20:00.000Z', {caughtUp: '2026-11-11'})]}));
  world.gate = make();
  const page = await (await browser.newContext()).newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/__harness/selftest`);
  await page.locator('#hist [data-run]').first().waitFor();
  const lines = await page.locator('#hist [data-run]').evaluateAll((rows) => rows.map((row) => row.lastElementChild.textContent));
  assert.deepEqual(lines, ['1 check passes. Run by itself (nightly, as @ada).', '1 check passes. Run by itself (the night of 2026-11-11, missed and caught up in the morning, as @ada).']);
  assert.ok(!(await page.textContent('body')).includes(DASH));
  assert.deepEqual(errors, []);
  await writeFile(file, before);
  world.gate = make();
});

test('Self-test: after a night that failed, the page says what changed since the last green night, by the names of the checks', async () => {
  const day = (back) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
  const file = join(root, 'selftest.json');
  const before = await readFile(file, 'utf8');
  const green = {day: day(2), checks: [{id: 'model', name: 'Model route', state: 'ok'}, {id: 'backup', name: 'Backups', state: 'ok'}]};
  await writeFile(file, JSON.stringify({version: 1, lastDay: day(1), nightDone: day(1), runs: [], lastGreen: green, since: {day: day(1), green: day(2), fails: ['Backups', '<b>Voice</b>'], passes: ['Model route', 'Data volume']}, nights: [{day: day(1), ok: false, fails: ['Backups', '<b>Voice</b>']}, {day: day(2), ok: true}]}));
  world.gate = make();
  const page = await (await browser.newContext({viewport: {width: 390, height: 800}})).newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/__harness/selftest`);
  await page.locator('#since:not([hidden])').waitFor();
  const words = await page.textContent('#since');
  assert.match(words, /^The last night \(.+\) failed\. Since the last green night \(.+\), now failing: Backups, <b>Voice<\/b>\. Still passing: Model route, Data volume\.$/);
  assert.ok(!/Invalid|undefined|NaN/.test(words));
  assert.equal(await page.locator('#since b').count(), 0, 'a name is text, never markup');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  assert.ok(!(await page.textContent('body')).includes(DASH));
  // The last night was green: the line is gone.
  await writeFile(file, JSON.stringify({version: 1, lastDay: day(1), nightDone: day(1), runs: [], lastGreen: {...green, day: day(1)}, since: null, nights: [{day: day(1), ok: true}]}));
  world.gate = make();
  await page.reload();
  await page.locator('#nights li').first().waitFor();
  assert.equal(await page.locator('#since').isHidden(), true);
  assert.deepEqual(errors, []);
  await writeFile(file, before);
  world.gate = make();
});

test('Self-test: the last 14 nights show as a strip, each night with a sign and a sentence, not a colour alone', async () => {
  const day = (back) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
  const file = join(root, 'selftest.json');
  const before = await readFile(file, 'utf8');
  // Today ran, yesterday was caught up, two days ago was missed, three days ago failed, four days ago ran.
  await writeFile(file, JSON.stringify({version: 1, lastDay: day(0), nightDone: day(0), runs: [], nights: [{day: day(0), ok: true}, {day: day(1), ok: true, caughtUp: true}, {day: day(3), ok: false, fails: ['Model route', '<b>Backups</b>']}, {day: day(4), ok: true}]}));
  world.gate = make();
  const page = await (await browser.newContext({viewport: {width: 390, height: 800}})).newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/__harness/selftest`);
  await page.locator('#nights li').first().waitFor();
  const cells = await page.locator('#nights li').evaluateAll((items) => items.map((li) => ({day: li.dataset.night, state: li.dataset.state, title: li.title, label: li.getAttribute('aria-label'), sign: li.firstElementChild.textContent})));
  assert.equal(cells.length, 14);
  assert.deepEqual(cells.slice(-5).map((c) => [c.day, c.state, c.sign]), [[day(4), 'ran', '✓'], [day(3), 'failed', '✕'], [day(2), 'missed', '○'], [day(1), 'caught', '↻'], [day(0), 'ran', '✓']]);
  assert.ok(cells.slice(0, 9).every((c) => c.state === 'none'));
  assert.ok(cells.every((c) => c.title === c.label && c.title.length > 10), 'every night has its sentence');
  assert.match(cells[13].title, /: ran at its hour, no check fails\.$/);
  assert.match(cells[12].title, /: missed, then caught up the next morning\. No check fails\.$/);
  assert.match(cells[11].title, /: missed\. The harness did not run the self-test that night\.$/);
  assert.match(cells[10].title, /: ran at its hour, and 2 checks fail: Model route, <b>Backups<\/b>\.$/);
  assert.equal(await page.locator('#nights b').count(), 0, 'a name is text, never markup');
  assert.match(await page.textContent('#nightsum'), /^✓ 2 ran, ↻ 1 caught up, ○ 1 missed, ✕ 1 failed\. The oldest night is on the left\./);
  // On a phone the strip wraps: the page never scrolls sideways.
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  assert.ok(!(await page.textContent('body')).includes(DASH));
  // A run by hand changes nothing in the strip.
  await page.click('#run');
  await page.waitForFunction(() => document.querySelector('#run').textContent === 'Run it again');
  assert.deepEqual(await page.locator('#nights li').evaluateAll((items) => items.map((li) => li.dataset.state)), cells.map((c) => c.state));
  assert.deepEqual(errors, []);
  await writeFile(file, before);
  world.gate = make();
});

test('Switches: a kept date that is no date shows as "date unknown", never as "Invalid Date"', async () => {
  const file = join(root, 'switches.json');
  const before = await readFile(file, 'utf8');
  await writeFile(file, JSON.stringify({version: 1, off: {missions: {by: 'ada', at: 'last tuesday'}}, history: []}));
  world.gate = make();
  const page = await (await browser.newContext()).newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/__harness/switches`);
  await page.locator('[data-module="missions"] [data-who]').waitFor();
  assert.equal(await page.textContent('[data-module="missions"] [data-who]'), 'Turned off by @ada, date unknown');
  assert.equal(await page.textContent('[data-module="missions"] [data-state]'), 'Off');
  assert.ok(!(await page.textContent('body')).includes('Invalid Date'));
  assert.deepEqual(errors, []);
  await writeFile(file, before);
  world.gate = make();
});

test('Status: the page says what is live (the latest entry of the release notes) and since when the gate runs', async () => {
  const at = new Date().toISOString();
  const evil = '<img src=x onerror=window.broke=1>';
  world.status = {
    at, gate: {boot: 'b', startedAt: '2026-11-12T02:47:10.000Z', updating: false, live: liveOf([{id: '2026-11-12-round10-hardening', date: '2026-11-12', title: `Fixes after round 10 ${evil}`}, {id: 'older', date: '2026-11-11', title: 'Older'}])},
    model: {configured: false}, volume: null, backup: null, scheduler: null, budget: null, people: [], guard: {limits: {}, container: null, chats: [], stopped: []},
    upkeep: {enabled: false, running: false, hour: 3, timeZone: 'UTC', by: '', repo: 'x/y', runs: []}, errors: [], sentry: false,
  };
  const page = await (await browser.newContext({timezoneId: 'Europe/Paris', locale: 'en-GB', viewport: {width: 390, height: 800}})).newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/__harness/status`);
  await page.waitForFunction(() => document.querySelector('#live').textContent.startsWith('Live: '));
  // The time is the reader's own: 02:47 UTC is 03:47 in Paris.
  assert.equal(await page.textContent('#live'), `Live: Fixes after round 10 ${evil} (2026-11-12, entry 2026-11-12-round10-hardening of the release notes). The gate runs since 12 Nov 2026, 03:47.`);
  assert.equal(await page.locator('#live img').count(), 0, 'a title is text, never markup');
  assert.equal(await page.evaluate(() => window.broke), undefined);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  // An image without release notes: the page says so, and still says since when.
  world.status = {...world.status, gate: {...world.status.gate, live: null}};
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#live').textContent.startsWith('Live: '));
  assert.equal(await page.textContent('#live'), 'Live: the release notes of this image could not be read. The gate runs since 12 Nov 2026, 03:47.');
  // The newest entry cannot be read: what is live is not known, and no older release is named.
  const badFirst = notesOf(() => JSON.stringify([null, {id: 'older', date: '2026-11-11', title: 'Older', items: ['one']}]));
  world.status = {...world.status, gate: {...world.status.gate, live: liveOf(badFirst.changes, badFirst)}};
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#live').textContent.startsWith('Live: '));
  assert.equal(await page.textContent('#live'), 'Live: not known. The newest entry of the release notes cannot be read (entry 1 is null), so no release is named as live. The gate runs since 12 Nov 2026, 03:47.');
  assert.ok(!(await page.textContent('#live')).includes('Older'));
  // An empty list is said as no release notes.
  const empty = notesOf(() => '[]');
  world.status = {...world.status, gate: {...world.status.gate, live: liveOf(empty.changes, empty)}};
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#live').textContent.startsWith('Live: '));
  assert.equal(await page.textContent('#live'), 'Live: not known. This image has no release notes (changes.json is an empty list). The gate runs since 12 Nov 2026, 03:47.');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  assert.ok(!(await page.textContent('body')).includes(DASH));
  assert.deepEqual(errors, []);
});

test('Status: under what is live, the page lists the last five readable entries of the release notes', async () => {
  const evil = '<img src=x onerror=window.broke=1>';
  const entry = (n, more = {}) => ({id: `e${n}`, date: `2026-11-${String(20 - n).padStart(2, '0')}`, title: `Entry ${n}`, items: ['one'], ...more});
  const gateOf = (list) => { const notes = notesOf(() => JSON.stringify(list)); return {boot: 'b', startedAt: '2026-11-12T02:47:10.000Z', updating: false, live: liveOf(notes.changes, notes), recent: recentOf(notes.changes, notes)}; };
  world.status = {
    at: new Date().toISOString(), gate: gateOf([entry(1, {title: `Entry 1 ${evil}`}), null, entry(3), entry(4), entry(5), entry(6), entry(7)]),
    model: {configured: false}, volume: null, backup: null, scheduler: null, budget: null, people: [], guard: {limits: {}, container: null, chats: [], stopped: []},
    upkeep: {enabled: false, running: false, hour: 3, timeZone: 'UTC', by: '', repo: 'x/y', runs: []}, errors: [], sentry: false,
  };
  const page = await (await browser.newContext({timezoneId: 'Europe/Paris', locale: 'en-GB', viewport: {width: 390, height: 800}})).newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const rows = () => page.locator('#recent li').allTextContents();
  await page.goto(`${origin}/__harness/status`);
  await page.waitForFunction(() => document.querySelectorAll('#recent li').length > 0);
  assert.equal(await page.textContent('#recent div'), 'The last 5 entries of the release notes that can be read, the newest first:');
  assert.deepEqual(await rows(), [`2026-11-19: Entry 1 ${evil} (entry e1), live`, '2026-11-17: Entry 3 (entry e3)', '2026-11-16: Entry 4 (entry e4)', '2026-11-15: Entry 5 (entry e5)', '2026-11-14: Entry 6 (entry e6)']);
  assert.equal(await page.locator('#recent img').count(), 0, 'a title is text, never markup');
  assert.equal(await page.evaluate(() => window.broke), undefined);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  // The newest entry cannot be read: the older ones are still listed, none as live.
  world.status = {...world.status, gate: gateOf([null, entry(2), entry(3)])};
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll('#recent li').length === 2);
  assert.deepEqual(await rows(), ['2026-11-18: Entry 2 (entry e2)', '2026-11-17: Entry 3 (entry e3)']);
  assert.match(await page.textContent('#live'), /^Live: not known\./);
  // A date that is a text but not a date ("soon"): the entry is shown, with no date, on both lines.
  world.status = {...world.status, gate: gateOf([entry(1, {date: 'soon'}), entry(2), entry(3, {date: 'last week'})])};
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll('#recent li').length === 3);
  assert.deepEqual(await rows(), ['Entry 1 (entry e1), live', '2026-11-18: Entry 2 (entry e2)', 'Entry 3 (entry e3)']);
  assert.match(await page.textContent('#live'), /^Live: Entry 1 \(entry e1 of the release notes\)\./);
  assert.ok(!/soon|last week/.test(await page.textContent('body')));
  // Nothing readable, or a gate that gives no list: no list and no heading.
  for (const gate of [gateOf([]), {...gateOf([entry(1)]), recent: undefined}]) {
    world.status = {...world.status, gate};
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#live').textContent.startsWith('Live: '));
    assert.equal(await page.innerHTML('#recent'), '');
  }
  assert.ok(!(await page.textContent('body')).includes(DASH));
  assert.deepEqual(errors, []);
});

test('Self-test: each check that failed in the last night says how many nights in a row it has failed', async () => {
  const file = join(root, 'selftest.json');
  const before = await readFile(file, 'utf8');
  const day = (back) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
  const words = (back) => new Date(`${day(back)}T00:00:00Z`).toLocaleDateString('en-GB', {timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short'});
  // Backups failed in the last three nights that ran (one night between them was missed), Voice in the last one only.
  await writeFile(file, JSON.stringify({version: 1, lastDay: day(1), nightDone: day(1), runs: [], nights: [{day: day(1), ok: false, fails: ['Backups', '<b>Voice</b>']}, {day: day(2), ok: false, fails: ['Backups']}, {day: day(4), ok: false, fails: ['Backups', 'Model route']}, {day: day(5), ok: true}]}));
  world.gate = make();
  const page = await (await browser.newContext({timezoneId: 'UTC', locale: 'en-GB', viewport: {width: 390, height: 800}})).newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/__harness/selftest`);
  await page.locator('#streaks li').first().waitFor();
  assert.deepEqual(await page.locator('#streaks li').allTextContents(), [
    `Backups: has failed 3 nights in a row, since ${words(4)}.`,
    `<b>Voice</b>: has failed 1 night, the last one (${words(1)}).`,
  ]);
  assert.deepEqual(await page.locator('#streaks li').evaluateAll((items) => items.map((li) => li.dataset.nights)), ['3', '1']);
  assert.equal(await page.locator('#streaks b').count(), 0, 'a name is text, never markup');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  assert.ok(!(await page.textContent('body')).includes(DASH));
  // A green night: the list is gone.
  await writeFile(file, JSON.stringify({version: 1, lastDay: day(1), nightDone: day(1), runs: [], nights: [{day: day(1), ok: true}, {day: day(2), ok: false, fails: ['Backups']}]}));
  world.gate = make();
  await page.reload();
  await page.locator('#nights li').first().waitFor();
  assert.equal(await page.locator('#streaks').isHidden(), true);
  assert.equal(await page.locator('#streaks li').count(), 0);
  assert.deepEqual(errors, []);
  await writeFile(file, before);
  world.gate = make();
});
