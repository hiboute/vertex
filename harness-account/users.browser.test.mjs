// Settings, User access in a real Chromium, over the gate's real people store (gate/users.mjs, teams
// included) and its limits (gate/limits.mjs): what an admin sees of each person, allowing and removing
// people, teams, limits, and the way there from Account and from the gate's old /__harness/admin address.
// DSH_TEST_MODULES points at test-only React, react-dom, esbuild and playwright modules.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import test, {after} from 'node:test';

const modules = process.env.DSH_TEST_MODULES || process.env.VERTEX_BROWSER_DEPS || '/workspace/vertex-dev/node_modules';
const require = createRequire(join(modules, 'test.js'));
const {build} = require('esbuild'), {chromium} = require('playwright');

const dir = mkdtempSync(join(tmpdir(), 'user-access-'));
process.env.AUTH_DIR = join(dir, 'auth');
process.env.HARNESS_USERS_DIR = join(dir, 'users');
process.env.HARNESS_ADMINS = 'ada';
delete process.env.HARNESS_LEGACY_USER;
const store = await import('../gate/store.mjs');
store.ensureAuthDir();
const users = await import('../gate/users.mjs');
const {createLimits, parseLimits} = await import('../gate/limits.mjs');
const DEFAULTS = {concurrent: 2, dailyTokens: 500_000, capacity: 4};
const limits = createLimits({getUser: users.getUser, tokensToday: (login) => (login === 'bob' ? 600_000 : 1200), defaults: DEFAULTS});
const HOUR = 3_600_000;
users.addUser({login: 'bob', id: 2, name: 'Bob Builder', avatar: null}, 'member', 'ada');
users.addUser({login: 'carol', id: 3, name: 'Carol', avatar: null}, 'admin', 'ada');
users.addUser({login: 'dave', id: 4, name: 'Dave', avatar: null}, 'member', 'ada');
users.getUser('bob').lastSeen = new Date(Date.now() - 3 * HOUR).toISOString();
users.getUser('ada').lastSeen = new Date().toISOString();
users.recordRequest({id: 77, login: 'Grace', name: 'Grace Hopper', avatar: null});
users.recordRequest({id: 78, login: 'mallory', name: 'Mallory', avatar: null});

const client = await readFile(new URL('./client.js', import.meta.url), 'utf8');
// A shell in small: User access is drawn into #root, Account into #account, Brand into #brand, and the launcher's openSettings is recorded.
const bundle = (await build({stdin: {contents: `import React from 'react';import{createRoot}from'react-dom/client';
const dictionaries={};const places={'harness-users':'root','harness-account':'account','harness-brand':'brand','harness-plugin-versions':'versions'};
window.__opened=[];
window.__ModuleLoader__={load(def){def.factory((name)=>{if(name==='react')return React;throw Error(name)}).apply({
 effect(run){run()},
 locale:{register(ns,locale,dict){dictionaries[ns+':'+locale]=dict;return()=>{}},bind:(ns)=>(key)=>(dictionaries[ns+':'+(new URLSearchParams(location.search).get('lang')||'en')]||{})[key]??key},
 slots:{inject(name,fn){return fn()},register(slot,Component){
  if(slot.name==='settings.section'){window.__sections=[...(window.__sections||[]),{id:slot.id,order:slot.order,label:slot.label()}];createRoot(document.getElementById(places[slot.id])).render(React.createElement(Component))}
  if(slot.name==='settings.launcher')createRoot(document.getElementById('launcher')).render(React.createElement(Component,{wide:true,openSettings:(id)=>window.__opened.push(id??null)}));
  return()=>{}}}})}};
${client}`, resolveDir: tmpdir()}, bundle: true, write: false, format: 'iife', nodePaths: [modules], define: {'process.env.NODE_ENV': '"production"'}})).outputFiles[0].text;

const world = {role: 'admin', asked: [], removed: [], signedOut: [], versionsAsked: [], autoAsked: [], auto: {on: false, everyHours: 24, people: false, by: '', at: '', last: null}, versions: {
  managed: [{name: '@local/coder', mode: 'everyone', version: '2.0.0', spec: 'github:o/r#y', description: ''}, {name: '@local/old', mode: 'same', version: '0.1.0', spec: 'github:o/r#z', description: ''}],
  installed: [{name: '@local/coder', version: '2.1.0', description: 'Coder dev boxes', mode: 'everyone'}, {name: '@local/sidebar-more', version: '1.0.1', description: '', mode: null}],
  by: 'carol', at: '2026-12-09T12:00:00Z'}};
const body = async (req) => { let text = ''; for await (const chunk of req) text += chunk; return text ? JSON.parse(text) : {}; };
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const json = (status, value) => { res.writeHead(status, {'content-type': 'application/json'}); res.end(JSON.stringify(value)); };
  const parts = url.pathname.split('/').filter(Boolean).slice(2).map(decodeURIComponent);
  try {
    if (url.pathname === '/__harness/api/me') return json(200, {login: 'ada', name: 'Ada', avatar: null, role: world.role});
    if (url.pathname.startsWith('/__harness/api/')) {
      if (world.role !== 'admin') return json(403, {error: 'admins only'});
      if (req.method !== 'GET' && req.headers['x-harness'] !== '1') return json(403, {error: 'cross-site request refused'});
      if (req.method !== 'GET') world.asked.push(req.method + ' ' + url.pathname + url.search);
    }
    if (url.pathname === '/__harness/api/users' && req.method === 'GET') {
      return json(200, {users: users.listUsers().map((u) => ({...u, limits: limits.view(u.login, u.login === 'bob' ? 1 : 0), activity: u.login === 'bob' ? {chats: 12, tokens: 1_250_000, calls: 80} : u.login === 'carol' ? {chats: 1, tokens: 900, calls: 3} : {chats: 0, tokens: 0, calls: 0}})), requests: users.listRequests(), teams: users.listTeams(), limitDefaults: DEFAULTS});
    }
    if (url.pathname === '/__harness/api/users' && req.method === 'POST') {
      const login = String((await body(req)).login || '');
      if (login === 'nobody') return json(404, {error: 'GitHub has no user @nobody.'});
      return json(201, users.addUser({login, id: 100 + login.length, name: login, avatar: null}, 'member', 'ada'));
    }
    if (parts[0] === 'users' && parts[1] === 'requests') {
      if (req.method === 'POST') return json(201, users.allowRequest(parts[2], 'member', 'ada'));
      users.dismissRequest(parts[2]);
      return json(200, {dismissed: Number(parts[2])});
    }
    if (parts[0] === 'users' && parts[2] === 'role') return json(200, users.setRole(parts[1], (await body(req)).role));
    if (parts[0] === 'users' && parts[2] === 'limits') return json(200, users.setLimits(parts[1], parseLimits(await body(req), {capacity: DEFAULTS.capacity})));
    if (parts[0] === 'users' && parts[2] === 'signout') { world.signedOut.push(parts[1]); return json(200, {login: parts[1], count: 2}); }
    if (parts[0] === 'users' && parts.length === 2 && req.method === 'DELETE') {
      const gone = await users.removeUser(parts[1], {deleteData: url.searchParams.get('deleteData') === '1'});
      world.removed.push({login: gone.login, deleteData: url.searchParams.get('deleteData') === '1'});
      return json(200, {removed: gone.login, deletedData: url.searchParams.get('deleteData') === '1'});
    }
    if (parts[0] === 'teams') {
      if (parts.length === 1) return json(201, users.createTeam((await body(req)).name, 'ada'));
      if (parts.length === 2 && req.method === 'POST') { const {before, ...team} = users.renameTeam(parts[1], (await body(req)).name); return json(200, team); }
      if (parts.length === 2 && req.method === 'DELETE') return json(200, {deleted: users.deleteTeam(parts[1]).id});
      if (parts[2] === 'members' && req.method === 'POST') return json(200, users.addToTeam(parts[1], (await body(req)).login));
      if (parts[2] === 'members' && req.method === 'DELETE') return json(200, users.removeFromTeam(parts[1], parts[3]));
    }
    if (url.pathname === '/__harness/api/plugin-auto-update') {
      if (req.method === 'PUT') { const asked = await body(req); world.autoAsked.push(asked); Object.assign(world.auto, asked, {by: 'ada'}); }
      if (req.method === 'POST') { world.autoAsked.push('now'); await new Promise((r) => setTimeout(r, 400)); world.auto.last = {at: '2026-12-10T03:00:00Z', how: 'now', id: 'x', done: [{login: 'ada', name: '@local/sidebar-more', from: '1.0.0', to: '1.0.1'}, {login: 'bob', name: '@local/subagent-models', from: '1.0.0', to: '1.0.1'}], failed: [{login: 'dave', name: '@local/coder', why: 'repository not found'}, {login: 'dave', name: '@local/voice', why: 'repository not found'}]}; }
      return json(200, {...world.auto, running: false});
    }
    if (url.pathname === '/__harness/api/plugin-versions') {
      if (req.method === 'POST') {
        const asked = (await body(req)).plugins;
        world.versionsAsked.push(asked);
        world.versions.managed = Object.entries(asked).filter(([, mode]) => mode).map(([name, mode]) => ({name, mode, version: world.versions.installed.find((p) => p.name === name).version, spec: 'github:o/r#x', description: ''}));
        world.versions.installed = world.versions.installed.map((p) => ({...p, mode: asked[p.name] ?? null}));
        return json(200, {...world.versions, by: 'ada', people: {done: [{login: 'bob', plugins: [{name: '@local/sidebar-more', version: '1.0.1'}]}], failed: [{login: 'dave', name: '@local/coder', why: 'their GitHub account cannot read hiboute/vertex-plugins'}, {login: 'dave', name: '@local/voice-studio', why: 'their GitHub account cannot read hiboute/vertex-plugins'}, {login: 'eve', name: '@local/coder', why: 'the server could not reach GitHub'}]}});
      }
      return json(200, world.versions);
    }
    if (url.pathname === '/bundle.js') { res.writeHead(200, {'content-type': 'text/javascript'}); return res.end(bundle); }
    if (url.pathname.startsWith('/__harness/')) return json(404, {error: 'not found'});
    res.writeHead(200, {'content-type': 'text/html'});
    res.end('<!doctype html><title>Settings</title><div id="launcher"></div><div id="root"></div><div id="account"></div><div id="brand"></div><div id="versions"></div><script src="/bundle.js"></script>');
  } catch (e) { return json(e.status || 500, {error: e.message}); }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://localhost:${server.address().port}`;
const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH || process.env.CHROME_BIN || undefined, args: ['--no-sandbox']});
after(async () => { await browser.close(); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); rmSync(dir, {recursive: true, force: true}); });
const DASH = String.fromCharCode(0x2014);
const open = async (path = '/') => {
  const page = await (await browser.newContext({viewport: {width: 640, height: 900}})).newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin + path);
  return {page, errors};
};
const note = (page) => page.locator('#root [data-note]');

test('User access: each person with badge, last seen and seven days, and allowing people by username or from their request', async () => {
  const {page, errors} = await open();
  const section = page.locator('#root [data-harness-users]');
  await section.waitFor();
  assert.deepEqual(await page.evaluate(() => window.__sections), [{id: 'harness-account', order: 1, label: 'Account'}, {id: 'harness-users', order: 2, label: 'User access'}, {id: 'harness-brand', order: 3, label: 'Brand'}, {id: 'harness-plugin-versions', order: 4, label: 'Plugins for everyone'}]);
  for (const {label} of await page.evaluate(() => window.__sections)) await page.getByRole('heading', {name: label, exact: true, level: 2}).waitFor();
  const person = (login) => page.locator(`#root [data-person="${login}"]`);
  assert.deepEqual(await page.locator('#root [data-person]').evaluateAll((rows) => rows.map((row) => row.dataset.person)), ['ada', 'carol', 'bob', 'dave']);
  assert.match(await person('ada').textContent(), /^AadaAdmin@adaYouActive now/);
  assert.match(await person('bob').textContent(), /Bob BuilderMember@bob.*Last seen 3 h ago · 12 chats and 1\.3 M tokens in the last seven days/);
  assert.match(await person('carol').textContent(), /Never signed in · 1 chat and 900 tokens in the last seven days/);
  assert.match(await person('dave').textContent(), /Nothing asked of a model in the last seven days/);
  // Nobody signs themselves out, demotes or removes themselves here.
  assert.deepEqual(await person('ada').locator('button').allTextContents(), ['Limits']);
  assert.deepEqual(await person('bob').locator('button').allTextContents(), ['Sign out everywhere', 'Make admin', 'Remove', 'Limits']);
  // Limits as the gate counts them: Bob is over the default daily limit.
  assert.match(await person('bob').locator('[data-limits]').textContent(), /Answers at once: 1 running, limit 2 \(default\) · 600 k of 500 k tokens today \(default\) · Stopped until midnight UTC/);
  assert.match(await person('carol').locator('[data-limits]').textContent(), /no daily limit \(admins are not held by the default\)/);
  assert.match(await section.textContent(), /The default: 2 answers at once, 500 k tokens per day\./);
  // Waiting for access: Grace is allowed from her request, Mallory's is dismissed.
  const requests = page.locator('#root [data-requests]');
  assert.match(await requests.textContent(), /^Waiting for accessThese GitHub accounts tried to sign in but are not on the list\./);
  assert.match(await requests.locator('[data-request="grace"]').textContent(), /Grace Hopper@graceJust now/);
  assert.match(await requests.locator('[data-request="mallory"]').textContent(), /Mallory@malloryJust now/);
  await requests.locator('[data-request="grace"]').getByRole('button', {name: 'Allow'}).click();
  await page.waitForFunction(() => document.querySelector('#root [data-note]').textContent === '@grace can now sign in.');
  await person('grace').waitFor();
  await requests.locator('[data-request="mallory"]').getByRole('button', {name: 'Dismiss'}).click();
  await page.waitForFunction(() => !document.querySelector('#root [data-requests]'));
  assert.equal(await note(page).textContent(), 'Request from @mallory dismissed.');
  // A GitHub username: allowed, or the gate's reason.
  const login = page.getByRole('textbox', {name: 'GitHub username'});
  await login.fill('@nobody');
  await page.getByRole('button', {name: 'Allow', exact: true}).click();
  await page.locator('#root [data-note][role=alert]').waitFor();
  assert.equal(await note(page).textContent(), 'GitHub has no user @nobody.');
  assert.equal(await login.inputValue(), '@nobody');
  await login.fill('erin');
  await page.getByRole('button', {name: 'Allow', exact: true}).click();
  await person('erin').waitFor();
  assert.equal(await note(page).textContent(), '@erin can now sign in.');
  assert.equal(await login.inputValue(), '');
  assert.equal(users.getUser('erin').role, 'member');
  assert.ok(!(await section.textContent()).includes(DASH));
  assert.deepEqual(errors, []);
});

test('User access: teams are created, renamed and deleted, people go in and out of them, and the list shows one team', async () => {
  const {page, errors} = await open();
  await page.locator('#root [data-harness-users]').waitFor();
  const teams = page.locator('#root [data-teams]');
  assert.match(await teams.textContent(), /TeamsTeams group people.*No team yet\./);
  // No team: no filter either.
  assert.equal(await page.locator('#root [data-filter]').count(), 0);
  const name = page.getByRole('textbox', {name: 'New team name'});
  for (const team of ['Design', 'Ops']) {
    await name.fill(team);
    await page.getByRole('button', {name: 'Create team'}).click();
    await page.waitForFunction((team) => document.querySelector('#root [data-note]').textContent === `Team ${team} created.`, team);
  }
  await name.fill('  design ');
  await page.getByRole('button', {name: 'Create team'}).click();
  await page.locator('#root [data-note][role=alert]').waitFor();
  assert.equal(await note(page).textContent(), 'There is already a team called Design.');
  const [design, ops] = users.listTeams();
  assert.deepEqual([design.name, ops.name], ['Design', 'Ops']);
  assert.match(await teams.locator(`[data-team-row="${design.id}"]`).textContent(), /DesignNobody yet/);
  // Bob into Design and Ops, Dave into Ops: each from the person's own row.
  const add = (login) => page.getByRole('combobox', {name: `Add @${login} to a team`});
  await add('bob').selectOption({label: 'Design'});
  await page.locator(`#root [data-person="bob"] [data-team="${design.id}"]`).waitFor();
  await add('bob').selectOption({label: 'Ops'});
  await page.locator(`#root [data-person="bob"] [data-team="${ops.id}"]`).waitFor();
  // In every team: nothing left to add to.
  assert.equal(await add('bob').count(), 0);
  await add('dave').selectOption({label: 'Ops'});
  await page.locator(`#root [data-person="dave"] [data-team="${ops.id}"]`).waitFor();
  assert.deepEqual(users.teamsOf('bob'), [design.id, ops.id]);
  assert.match(await teams.locator(`[data-team-row="${ops.id}"]`).textContent(), /Ops2 people/);
  // The list by team.
  const filter = page.locator('#root [data-filter]');
  assert.deepEqual(await filter.locator('option').allTextContents(), ['Everyone (6)', 'Design (1)', 'Ops (2)', 'In no team (4)']);
  const shown = () => page.locator('#root [data-person]').evaluateAll((rows) => rows.map((row) => row.dataset.person));
  await filter.selectOption({label: 'Ops (2)'});
  assert.deepEqual(await shown(), ['bob', 'dave']);
  await filter.selectOption({label: 'In no team (4)'});
  assert.deepEqual(await shown(), ['ada', 'carol', 'erin', 'grace']);
  await filter.selectOption({label: 'Everyone (6)'});
  // Bob out of Design.
  await page.getByRole('button', {name: 'Take @bob out of Design'}).click();
  await page.waitForFunction((id) => !document.querySelector(`#root [data-person="bob"] [data-team="${id}"]`), design.id);
  assert.deepEqual(users.teamsOf('bob'), [ops.id]);
  // Rename Ops, then delete it: its people stay on the list.
  const opsRow = teams.locator(`[data-team-row="${ops.id}"]`);
  await opsRow.getByRole('button', {name: 'Rename'}).click();
  await opsRow.getByRole('textbox', {name: 'Team name'}).fill('Operations');
  await opsRow.getByRole('button', {name: 'Save'}).click();
  await page.waitForFunction(() => document.querySelector('#root [data-note]').textContent === 'Team renamed to Operations.');
  assert.match(await page.locator(`#root [data-person="dave"] [data-team="${ops.id}"]`).textContent(), /^Operations/);
  await filter.selectOption({label: 'Operations (2)'});
  await opsRow.getByRole('button', {name: 'Delete'}).click();
  assert.equal(await opsRow.locator('[data-ask="delete-team"]').textContent(), 'Delete the team Operations? The people in it stay on the list.DeleteCancel');
  await opsRow.locator('[data-ask]').getByRole('button', {name: 'Delete'}).click();
  await page.waitForFunction(() => document.querySelector('#root [data-note]').textContent === 'Team Operations deleted. The people in it stay on the list.');
  assert.deepEqual(users.listTeams().map((team) => team.name), ['Design']);
  assert.deepEqual(users.teamsOf('dave'), []);
  // The list it showed is gone: everyone again, a render after the note.
  await page.waitForFunction(() => document.querySelectorAll('#root [data-person]').length === 6);
  assert.ok(!(await page.locator('#root').textContent()).includes(DASH));
  assert.deepEqual(errors, []);
});

test('User access: limits, roles, signing out everywhere and removing someone with or without their files', async () => {
  const {page, errors} = await open();
  await page.locator('#root [data-harness-users]').waitFor();
  const person = (login) => page.locator(`#root [data-person="${login}"]`);
  users.addToTeam(users.listTeams()[0].id, 'dave');
  await page.reload();
  await person('dave').waitFor();
  // Limits: a value out of range is the gate's reason, a good one is kept, empty is the default.
  await person('dave').getByRole('button', {name: 'Limits'}).click();
  const form = person('dave').locator('[data-limits-form]');
  assert.match(await form.textContent(), /Answers at once \(1 to 4\)Tokens per day/);
  await form.locator('[name=concurrent]').fill('9');
  await form.getByRole('button', {name: 'Save'}).click();
  await page.locator('#root [data-note][role=alert]').waitFor();
  assert.match(await note(page).textContent(), /^Answers at once is a whole number from 1 to 4/);
  await form.locator('[name=concurrent]').fill('3');
  await form.locator('[name=dailyTokens]').fill('2000000');
  await form.getByRole('button', {name: 'Save'}).click();
  await page.waitForFunction(() => document.querySelector('#root [data-note]').textContent === 'Limits of @dave saved.');
  assert.deepEqual(users.getUser('dave').limits, {concurrent: 3, dailyTokens: 2_000_000});
  assert.match(await person('dave').locator('[data-limits]').textContent(), /limit 3 \(own limit\) · 1\.2 k of 2\.0 M tokens today \(own limit\)/);
  // Make admin, then member again.
  await person('dave').getByRole('button', {name: 'Make admin'}).click();
  await person('dave').getByRole('button', {name: 'Make member'}).waitFor();
  assert.equal(users.getUser('dave').role, 'admin');
  await person('dave').getByRole('button', {name: 'Make member'}).click();
  await person('dave').getByRole('button', {name: 'Make admin'}).waitFor();
  // Sign out everywhere asks first; Cancel does nothing.
  await person('bob').getByRole('button', {name: 'Sign out everywhere'}).click();
  const ask = person('bob').locator('[data-ask="signout"]');
  assert.match(await ask.textContent(), /^Sign @bob out of every browser\? They sign in with GitHub again\. Their agent keeps running\./);
  await ask.getByRole('button', {name: 'Cancel'}).click();
  assert.deepEqual(world.signedOut, []);
  await person('bob').getByRole('button', {name: 'Sign out everywhere'}).click();
  await ask.getByRole('button', {name: 'Sign out everywhere'}).click();
  await page.waitForFunction(() => document.querySelector('#root [data-note]').textContent === '@bob is signed out everywhere (2 browsers).');
  assert.deepEqual(world.signedOut, ['bob']);
  // Remove keeps the files unless the box is ticked.
  await person('erin').getByRole('button', {name: 'Remove'}).click();
  assert.match(await person('erin').locator('[data-ask="remove"]').textContent(), /Remove @erin\? They are signed out and their agent stops\.Also delete their files \(sessions, repositories, workspace\)\. This cannot be undone\./);
  await person('erin').locator('[data-ask]').getByRole('button', {name: 'Remove'}).click();
  await page.waitForFunction(() => !document.querySelector('#root [data-person="erin"]'));
  assert.equal(await note(page).textContent(), '@erin removed; their files are kept.');
  await person('dave').getByRole('button', {name: 'Remove'}).click();
  await person('dave').getByRole('checkbox').check();
  await person('dave').locator('[data-ask]').getByRole('button', {name: 'Remove'}).click();
  await page.waitForFunction(() => !document.querySelector('#root [data-person="dave"]'));
  assert.equal(await note(page).textContent(), '@dave removed and their files deleted.');
  assert.deepEqual(world.removed, [{login: 'erin', deleteData: false}, {login: 'dave', deleteData: true}]);
  // Removed people leave their teams too.
  assert.deepEqual(users.listTeams()[0].members, []);
  assert.ok(JSON.parse(readFileSync(join(process.env.AUTH_DIR, 'teams.json'), 'utf8')).teams[users.listTeams()[0].id].members.every((login) => login !== 'dave'));
  // Every change carried the gate's header.
  assert.ok(world.asked.length > 0);
  assert.deepEqual(errors, []);
});

test('User access: the old address lands on it, Account has no button for it, and a member has neither', async () => {
  const {page, errors} = await open('/?settings=harness-users&x=1#here');
  await page.locator('#root [data-harness-users]').waitFor();
  await page.waitForFunction(() => window.__opened.length === 1);
  assert.deepEqual(await page.evaluate(() => window.__opened), ['harness-users']);
  // The address no longer asks: a reload does not open Settings again.
  assert.equal(new URL(page.url()).search + new URL(page.url()).hash, '?x=1#here');
  assert.equal(await page.locator('[data-testid=account-users]').count(), 0);
  assert.deepEqual(errors, []);
  world.role = 'member';
  try {
    const member = await open('/?settings=harness-users');
    await member.page.locator('#account [data-testid=account-inbox]').waitFor();
    await member.page.waitForTimeout(200);
    assert.equal(await member.page.locator('#root').textContent(), '');
    assert.deepEqual(await member.page.evaluate(() => window.__sections.map((s) => s.id)), ['harness-account']);
    assert.equal(await member.page.locator('[data-testid=account-users]').count(), 0);
    assert.deepEqual(member.errors, []);
  } finally { world.role = 'admin'; }
});

test('User access: the section speaks Chinese too', async () => {
  const {page, errors} = await open('/?lang=zh');
  await page.locator('#root [data-harness-users]').waitFor();
  assert.deepEqual(await page.evaluate(() => window.__sections.map((s) => s.label)), ['账户', '用户访问', '品牌', '所有人的插件']);
  assert.match(await page.locator('#root [data-teams]').textContent(), /^团队/);
  assert.deepEqual(errors, []);
});

test('Plugins for everyone: each plugin with its setting and versions, applied for everyone with what happened per person', async () => {
  const {page, errors} = await open();
  const section = page.locator('#versions [data-plugin-versions]');
  await section.waitFor();
  const row = (name) => section.locator(`[data-plugin="${name}"]`);
  assert.equal(await row('@local/coder').locator('[data-plugin-state]').textContent(), 'Everyone is on 2.0.0; you have 2.1.0. Apply to update everyone.');
  assert.equal(await row('@local/coder').locator('select').inputValue(), 'everyone');
  assert.equal(await row('@local/sidebar-more').locator('[data-plugin-state]').textContent(), 'Your version 1.0.1');
  assert.deepEqual(await row('@local/sidebar-more').locator('option').allTextContents(), ['Each person chooses', 'Your version, for people who have it', 'Installed for everyone, your version']);
  assert.match(await row('@local/old').textContent(), /Managed at 0\.1\.0, but no longer installed in your profile\.Stop managing/);
  assert.match(await section.textContent(), /Last applied by @carol\./);
  await row('@local/sidebar-more').locator('select').selectOption('same');
  await section.locator('[data-plugin-versions-apply]').click();
  await section.locator('[data-plugin-versions-note]').filter({hasText: 'Applied.'}).waitFor();
  assert.deepEqual(world.versionsAsked.at(-1), {'@local/coder': 'everyone', '@local/sidebar-more': 'same'});
  assert.equal(await section.locator('[data-plugin-versions-note]').textContent(), 'Applied. Changed for @bob (Sidebar more 1.0.1). Not done for @dave (Coder, Voice studio): their GitHub account cannot read hiboute/vertex-plugins. Not done for @eve (Coder): the server could not reach GitHub. They keep what they had until the next try.');
  assert.equal(await section.locator('[data-plugin-versions-note]').getAttribute('role'), 'alert');
  assert.equal(await row('@local/sidebar-more').locator('[data-plugin-state]').textContent(), 'Everyone is on 1.0.1');
  assert.deepEqual(errors, []);
});

test('Plugins for everyone: automatic updates are switched on with a schedule, and Check now shows what each person got', async () => {
  const {page, errors} = await open();
  const block = page.locator('#versions [data-plugin-auto-update]');
  await block.waitFor();
  assert.equal(await block.locator('[data-auto-last]').textContent(), 'No check yet.');
  assert.equal(await block.locator('[data-auto-every]').isDisabled(), true);
  assert.equal(await block.locator('[data-auto-save]').isDisabled(), true);
  await block.locator('[data-auto-on]').check();
  assert.deepEqual(await block.locator('[data-auto-every] option').allTextContents(), ['Every hour', 'Every 6 hours', 'Once a day']);
  await block.locator('[data-auto-every]').selectOption('6');
  await block.locator('[data-auto-people]').check();
  assert.match(await block.textContent(), /get their updates when it next starts/);
  assert.equal(await block.locator('[data-auto-now]').isDisabled(), true);
  await block.locator('[data-auto-save]').click();
  await block.locator('[data-auto-note]').filter({hasText: 'Saved.'}).waitFor();
  assert.deepEqual(world.autoAsked.at(-1), {on: true, everyHours: 6, people: true});
  assert.match(await block.textContent(), /Updates follow the plugins of @ada\./);
  await block.locator('[data-auto-now]').click();
  await block.locator('[data-auto-last]').filter({hasText: 'A check is running.'}).waitFor();
  await block.locator('[data-auto-last]').filter({hasText: 'Last check'}).waitFor();
  assert.equal(world.autoAsked.at(-1), 'now');
  assert.match(await block.locator('[data-auto-last]').textContent(), /: 2 updated \(@ada Sidebar more 1\.0\.1, @bob Subagent models 1\.0\.1\); 2 not updated \(@dave Coder, Voice: repository not found\)$/);
  assert.deepEqual(errors, []);
});
