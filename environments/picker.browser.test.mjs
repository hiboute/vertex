// The new-session picker in Chromium with real React: the place chip, the
// Folder | Git switch, the repository and branch chips, the line under the
// composer, what start and bind are sent, and what is kept per place.
// The server is a stand-in that answers the contract of the build spec
// (modes, recentRepos, branches?repo=, git on start and bind).
// VERTEX_BROWSER_DEPS=/path/to/node_modules CHROMIUM_PATH=/path/to/chromium node --test environments/picker.browser.test.mjs
// PICKER_SHOTS=<dir> also saves screenshots.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

const here = dirname(fileURLToPath(import.meta.url));

test('Picker: Folder | Git, repository and branch chips, start and bind with git, kept per place', async () => {
  const deps = process.env.VERTEX_BROWSER_DEPS;
  const require = createRequire(deps ? join(deps, 'vertex-browser-test.cjs') : import.meta.url);
  const {chromium} = require('playwright-core');
  const {build} = require('esbuild');

  // dsh's New Session row, as the picker finds it: a composer seat, the row with dsh's folder chip, the input bar.
  const shell = `import React from 'react';import * as ReactDOM from 'react-dom';import{createRoot}from'react-dom/client';
const dicts={};let Picker=null,inject=null,Dock=null,dockInject=null;
const ctx={effect(fn){fn()},locale:{register(ns,l,d){dicts[l]=d;return()=>{}},bind:()=>(k,v={})=>String(dicts.en[k]??k).replace(/\\{(\\w+)\\}/g,(_,n)=>v[n])},
slots:{inject(name,fn){return fn()},register(slot,C){if(slot.name==='conversation.hero.options'){Picker=C;inject=slot.inject}if(slot.name==='conversation.input.dock'){Dock=C;dockInject=slot.inject}return()=>{}}},
uiWorkspace:{openWorkspace:async(id)=>{window.opened.push(id)}}};
window.opened=[];
window.__ModuleLoader__={load(def){def.factory((n)=>{if(n==='react')return React;if(n==='react-dom')return ReactDOM;throw Error(n)}).apply(ctx)}};
window.__mount=()=>{const sessions={byId:{s1:{blank:true,cwd:'/data/home/GIT/infra'}}};const useSessions=(sel)=>sel(sessions);
createRoot(document.getElementById('slot')).render(React.createElement(Picker,{sessionId:'s1',useSessions,...inject()}))};
window.__mountDock=()=>{const sessions={byId:{s2:{blank:false}}};const useSessions=(sel)=>sel(sessions);const el=document.createElement('div');el.style.cssText='position:fixed;left:40px;top:520px;width:720px';document.body.appendChild(el);
createRoot(el).render(React.createElement(Dock,{sessionId:'s2',useSessions,...dockInject()}))};
`;
  const client = await readFile(join(here, 'client.js'), 'utf8');
  const bundle = (await build({stdin: {contents: shell + client + '\nwindow.__mount();', resolveDir: here}, bundle: true, write: false, format: 'iife', nodePaths: deps ? [deps] : [], define: {'process.env.NODE_ENV': '"production"'}})).outputFiles[0].text;
  const html = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{--dsw-alias-bg-base:#fff;--dsw-alias-bg-layer-1:#f3f3f4;--dsw-alias-label-primary:#1f1f22;--dsw-alias-label-secondary:#55565c;--dsw-alias-label-tertiary:#8a8b91;--dsw-alias-border-l2:#d9d9de;--dsw-alias-border-l3:#e6e6ea;--dsw-alias-interactive-bg-hover:#efeff1;--dsw-alias-state-business-primary:#3964fe}</style><body style="margin:0;font-family:system-ui,sans-serif;background:#fff">
<div data-composer-seat style="padding:120px 40px"><div class="composerStack" style="display:flex;flex-direction:column;gap:8px;width:720px">
<div class="ConversationRoot_heroWorkspaceRow_x" style="display:flex;align-items:center;gap:2px"><button type="button" aria-haspopup="menu" data-testid="dsh-folder">infra ~/GIT</button><div class="heroOptions" style="margin-left:auto"><div id="slot"></div></div></div>
<div class="inputbar"><textarea placeholder="Describe a task" style="box-sizing:border-box;width:100%;height:88px;border-radius:14px;border:1px solid #ddd;padding:12px"></textarea></div></div></div><script src="/client.js"></script>`;

  // The stand-in server.
  const environments = [
    {id: 'mac', kind: 'device', name: 'Mac mini', device: {id: 'd1', name: 'Mac mini', root: '/Users/me/GIT'}, folders: [], repos: [], controlPath: '/data/env/control/mac'},
    {id: 'coder', kind: 'ssh', name: 'Coder dev box', managed: {by: 'coder', label: 'Coder'}, ssh: {user: 'coder', host: 'box', root: '/home/coder'}, folders: [], repos: [], modes: ['git'], controlPath: '/data/env/control/coder'},
  ];
  const state = {environments, options: {home: '/data/home'}, recentRepos: [{repo: 'acme/vertex-harness', branch: 'main', at: '2026-12-01T10:00:00Z'}], defaultModes: ['folder', 'git']};
  const starts = [], binds = [], acts = [];
  const devices = [{id: 'd1', name: 'Mac mini', online: true, roots: ['/Users/me'], folders: ['/Users/me/GIT']}];
  let binding = null;
  const prepQueue = [];
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const parts = []; for await (const chunk of req) parts.push(chunk);
      const body = parts.length ? JSON.parse(Buffer.concat(parts).toString()) : null;
      const json = (status, value) => { res.writeHead(status, {'content-type': 'application/json'}); res.end(JSON.stringify(value)); };
      if (url.pathname === '/') { res.writeHead(200, {'content-type': 'text/html'}); res.end(html); return; }
      if (url.pathname === '/client.js') { res.writeHead(200, {'content-type': 'text/javascript'}); res.end(bundle); return; }
      if (url.pathname === '/api/environments/state') return json(200, state);
      if (url.pathname === '/api/environments/session') return json(200, url.searchParams.get('sessionId') === 's2' ? {binding: null, preparing: prepQueue.length > 1 ? prepQueue.shift() : prepQueue[0] ?? null} : {binding});
      if (url.pathname === '/api/environments/start') {
        starts.push(body);
        const env = environments.find((e) => e.id === body.id) ?? null;
        return json(200, {environment: env, workspaceId: env?.managed ? null : `ws-${starts.length}`, path: '/x', worktree: true, cloned: []});
      }
      if (url.pathname === '/api/environments/bind') {
        binds.push(body);
        const env = environments.find((e) => e.id === body.id);
        binding = env ? {envId: env.id, name: env.name, kind: env.kind, sandbox: false, started: false, setup: null} : null;
        return json(200, {binding});
      }
      if (url.pathname === '/api/git-workspace/repos') return json(200, {repos: [{fullName: 'acme/vertex-harness', description: 'Harness'}, {fullName: 'acme/infra', description: 'Infra'}]});
      if (url.pathname === '/api/git-pr-status/branches') {
        if (url.searchParams.get('repo') !== 'acme/vertex-harness') return json(404, {error: 'Not found'});
        return json(200, {repo: 'acme/vertex-harness', defaultBranch: 'main', branches: [{name: 'main', at: null, pr: null}, {name: 'feat/x', at: '2026-12-01T00:00:00Z', pr: {number: 12, state: 'open'}}]});
      }
      if (url.pathname === '/api/runtime-tools/devices') return json(200, {devices});
      if (url.pathname === '/api/environments/act' && body?.action === 'device') {
        acts.push(body);
        let env = environments.find((e) => e.kind === 'device' && e.device.id === body.device.id && e.device.root === body.device.root);
        if (!env) { env = {id: `mac-${environments.length}`, kind: 'device', name: `${body.device.root.split('/').pop()} (Mac mini)`, device: body.device, folders: [], repos: [], controlPath: `/data/env/control/mac-${environments.length}`}; environments.push(env); }
        return json(200, {environment: env});
      }
      return json(404, {error: 'no route'});
    } catch (error) { res.writeHead(500); res.end(String(error)); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({headless: true, executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage']});
    const page = await browser.newPage({viewport: {width: 1280, height: 900}});
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const id = (v) => page.getByTestId(v);
    const line = page.locator('[data-environments="line"]');
    const shot = (name) => (process.env.PICKER_SHOTS ? page.screenshot({path: join(process.env.PICKER_SHOTS, `${name}.png`), clip: {x: 0, y: 60, width: 900, height: 620}}) : null);
    const settleBinds = async (n) => { for (let i = 0; i < 50 && binds.length < n; i++) await page.waitForTimeout(50); assert.equal(binds.length, n); await page.waitForTimeout(100); };
    const settle = async (n) => { for (let i = 0; i < 50 && starts.length < n; i++) await page.waitForTimeout(50); assert.equal(starts.length, n); await page.waitForTimeout(100); };

    // Folder by default: dsh's folder chip, the line about the folder as it is.
    await id('env-chip').waitFor();
    assert.equal(await id('env-chip').textContent(), 'Default');
    assert.equal(await id('env-mode-folder').getAttribute('aria-checked'), 'true');
    assert.ok(await id('dsh-folder').isVisible());
    assert.equal(await line.textContent(), 'Works in this folder as it is on the server: your files, your branch, uncommitted changes included.');
    // The chips sit before dsh's folder chip, in the same row.
    assert.equal(await page.evaluate(() => document.querySelector('[data-environments="chip"]').nextElementSibling.dataset.testid), 'dsh-folder');

    // Git: the repository chip takes the folder chip's place; nothing starts before a repository is picked.
    await id('env-mode-git').click();
    assert.equal(await id('env-mode-git').getAttribute('aria-checked'), 'true');
    assert.equal(await id('dsh-folder').isVisible(), false);
    assert.equal(await id('env-repo-chip').textContent(), 'Choose repository');
    assert.equal(await line.textContent(), 'Pick a repository: it is cloned on the server for this session.');
    assert.equal(starts.length, 0);
    await settleBinds(1);
    assert.deepEqual(binds.at(-1), {sessionId: 's1', id: null}, 'the place as it is, without git, until a repository is picked');

    // The repository menu: Recent, then all repositories (no repeat); a pasted URL is offered as owner/repo.
    await id('env-repo-chip').click();
    const menu = id('env-repo-menu');
    await menu.waitFor();
    assert.deepEqual(await menu.locator('.env-group').allTextContents(), ['Recent', 'All repositories']);
    assert.deepEqual(await menu.getByTestId('env-repo-row').locator('.env-row-name').allTextContents(), ['acme/vertex-harness', 'acme/infra']);
    await id('env-repo-search').fill('https://github.com/acme/new-thing.git');
    assert.equal(await id('env-repo-use').textContent(), 'Use acme/new-thing');
    await id('env-repo-search').fill('https://github.com/acme/infra');
    assert.equal(await id('env-repo-use').count(), 0, 'a known repository is not offered twice');
    assert.deepEqual(await menu.getByTestId('env-repo-row').locator('.env-row-name').allTextContents(), ['acme/infra']);
    await id('env-repo-search').fill('');
    await shot('2-repo-menu');
    await menu.getByTestId('env-repo-row').first().click();
    await settle(1);
    assert.deepEqual(starts[0], {id: null, git: {repo: 'acme/vertex-harness', newBranch: true}});
    assert.deepEqual(binds.at(-1), {sessionId: 's1', id: null, git: {repo: 'acme/vertex-harness', newBranch: true}});
    assert.deepEqual(await page.evaluate(() => window.opened), ['ws-1']);
    assert.equal(await id('env-repo-chip').textContent(), 'vertex-harness');
    await page.waitForFunction(() => document.querySelector('[data-testid=env-branch-chip]')?.textContent === 'main');
    assert.equal(await line.textContent(), 'Clones acme/vertex-harness on the server and works on a new branch from main.');

    // The branch menu: the repository's branches, its PR, the new-branch box checked with its hint.
    await id('env-branch-chip').click();
    const branches = id('env-branch-menu');
    await branches.waitFor();
    assert.deepEqual(await branches.getByTestId('env-branch-row').locator('.env-row-name').allTextContents(), ['main', 'feat/x']);
    assert.equal(await branches.locator('.env-pr').textContent(), '#12');
    assert.equal(await id('env-new-branch').locator('input').isChecked(), true);
    assert.equal(await id('env-new-branch').locator('.env-row-sub').textContent(), 'vertex/<title>, made from main');
    await shot('3-branch-menu');
    // A branch or the box: the pick changes, the same session is bound again; nothing new starts or opens.
    const bound = binds.length;
    await branches.getByTestId('env-branch-row').nth(1).click();
    await settleBinds(bound + 1);
    assert.deepEqual(binds.at(-1), {sessionId: 's1', id: null, git: {repo: 'acme/vertex-harness', branch: 'feat/x', newBranch: true}});
    await id('env-branch-chip').click();
    await id('env-new-branch').locator('input').uncheck();
    await settleBinds(bound + 2);
    assert.deepEqual(binds.at(-1).git, {repo: 'acme/vertex-harness', branch: 'feat/x', newBranch: false});
    assert.equal(starts.length, 1, 'no start for a branch or the box');
    assert.deepEqual(await page.evaluate(() => window.opened), ['ws-1'], 'one session opened for the pick');
    assert.equal(await id('env-new-branch').locator('.env-row-sub').textContent(), 'Commits go to feat/x itself');
    await page.keyboard.press('Escape');
    assert.equal(await line.textContent(), 'Clones acme/vertex-harness on the server and works on feat/x.');
    const kept = JSON.parse(await page.evaluate(() => localStorage.getItem('vertex.environments.source')));
    assert.deepEqual(kept.default, {mode: 'git', repo: 'acme/vertex-harness', branch: 'feat/x', newBranch: false});

    // The place menu tags each place; the Coder dev box is Git only.
    await id('env-chip').click();
    await id('env-menu').waitFor();
    await shot('4-place-menu');
    const tagOf = (row) => row.getByTestId('env-tag').textContent();
    assert.equal(await tagOf(id('env-default')), 'Folder · Git');
    const rows = id('env-menu').getByTestId('env-row');
    const rowNamed = (name) => rows.filter({has: page.locator('.env-row-name', {hasText: name})});
    const macRow = id('env-menu').getByTestId('env-device-row').filter({hasText: 'Mac mini'});
    assert.equal(await macRow.count(), 1, 'one row per Mac, its folders are not places');
    assert.equal(await tagOf(macRow), 'Folder · Git');
    assert.equal(await id('env-menu').getByTestId('env-device-folder').count(), 0, 'no folder field in the place menu');
    assert.equal(await rowNamed('Mac mini').count(), 0);
    assert.equal(await tagOf(rowNamed('Coder dev box')), 'Git');
    await rowNamed('Coder dev box').click();
    await settle(2);
    // A place not seen before keeps the repository picked; the dev box starts with its first command.
    assert.deepEqual(starts[1], {id: 'coder', git: {repo: 'acme/vertex-harness', branch: 'feat/x', newBranch: false}, defer: true});
    assert.deepEqual(binds.at(-1), {sessionId: 's1', id: 'coder', git: {repo: 'acme/vertex-harness', branch: 'feat/x', newBranch: false}});
    assert.equal(await id('env-chip').textContent(), 'Coder dev box');
    assert.equal(await id('env-mode-folder').getAttribute('aria-disabled'), 'true');
    assert.equal(await id('env-mode-folder').getAttribute('title'), 'Git only on Coder dev box: it keeps no folder of yours');
    await id('env-mode-folder').click({force: true});
    await page.waitForTimeout(150);
    assert.equal(starts.length, 2, 'Folder cannot be picked there');
    assert.equal(await id('env-mode-git').getAttribute('aria-checked'), 'true');

    // A repository the server cannot list branches for: `main` alone.
    await id('env-repo-chip').click();
    await id('env-repo-menu').getByTestId('env-repo-row').filter({hasText: 'acme/infra'}).click();
    await settle(3);
    assert.deepEqual(starts[2], {id: 'coder', git: {repo: 'acme/infra', newBranch: false}, defer: true});
    await page.waitForFunction(() => document.querySelector('[data-testid=env-branch-chip]')?.textContent === 'main');
    await id('env-branch-chip').click();
    await page.waitForFunction(() => !document.querySelector('[data-testid=env-branch-menu]')?.textContent.includes('Loading'));
    assert.deepEqual(await id('env-branch-menu').getByTestId('env-branch-row').locator('.env-row-name').allTextContents(), ['main']);
    await page.keyboard.press('Escape');
    assert.equal(await line.textContent(), 'Clones acme/infra on Coder dev box and works on main.');

    // The Mac: Git first (kept from what is picked), then Folder, its folder as it is.
    // Git picked first: the machine row alone, the repository cloned there (in its first root).
    await id('env-chip').click();
    await id('env-menu').getByTestId('env-device-row').filter({hasText: 'Mac mini'}).click();
    await settle(4);
    assert.deepEqual(acts.at(-1).device, {id: 'd1', name: 'Mac mini', root: '/Users/me'});
    const gitMac = environments.find((e) => e.device?.root === '/Users/me');
    assert.deepEqual(starts[3], {id: gitMac.id, git: {repo: 'acme/infra', newBranch: false}});
    assert.equal(await id('env-chip').textContent(), 'Mac mini');
    assert.equal(await id('env-mac-folder-chip').count(), 0, 'Git: no folder chip');
    // Then Folder: the folder chip next to the machine, dsh's own folder chip hidden.
    await id('env-mode-folder').click();
    await settle(5);
    assert.deepEqual(starts[4], {id: gitMac.id});
    assert.equal(binds.at(-1).git, undefined);
    assert.equal(await id('dsh-folder').isVisible(), false);
    assert.ok(await id('env-mac-folder-chip').isVisible());
    // Its folder menu: the folders used there, and a path to type.
    await id('env-mac-folder-chip').click();
    await id('env-mac-folder-menu').waitFor();
    await shot('2-mac-folder');
    assert.deepEqual(await id('env-mac-folder-menu').getByTestId('env-mac-folder-row').locator('.env-row-name').allTextContents(), ['GIT', 'me']);
    await id('env-mac-folder-menu').getByTestId('env-mac-folder-row').filter({hasText: 'GIT'}).click();
    await settle(6);
    assert.deepEqual(acts.at(-1).device.root, '/Users/me/GIT');
    assert.deepEqual(starts[5], {id: 'mac'});
    assert.equal(await id('env-mac-folder-chip').locator('span').first().textContent(), 'GIT');
    assert.equal(await id('env-chip').textContent(), 'Mac mini');
    assert.equal(await line.textContent(), 'Works in this folder as it is on Mac mini: your files, your branch, uncommitted changes included.');
    // A typed path makes that folder the session's.
    await id('env-mac-folder-chip').click();
    await id('env-device-folder').fill('/Users/me/GIT/app');
    await page.keyboard.press('Enter');
    await settle(7);
    assert.equal(acts.at(-1).device.root, '/Users/me/GIT/app');
    // The place menu still lists the Mac once, checked, with the folder as its subtitle.
    await id('env-chip').click();
    const macRow2 = id('env-menu').getByTestId('env-device-row');
    assert.equal(await macRow2.count(), 1);
    assert.equal(await macRow2.getAttribute('aria-checked'), 'true');
    await shot('3-place-menu-mac');
    await id('env-chip').click();
    await id('env-mac-folder-chip').click();
    await id('env-mac-folder-row').filter({hasText: 'GIT'}).first().click();
    await settle(8);
    assert.deepEqual(starts[7], {id: 'mac'});
    await shot('1-folder');

    // A reload: the session's Mac binding comes back in Folder mode; Default gets its own Git pick back.
    await page.reload();
    await id('env-chip').waitFor();
    await page.waitForFunction(() => document.querySelector('[data-testid=env-chip]')?.textContent === 'Mac mini');
    assert.equal(await id('env-mode-folder').getAttribute('aria-checked'), 'true');
    assert.equal(starts.length, 8, 'a bound session starts nothing by itself');
    assert.ok(await id('env-mac-folder-chip').isVisible());
    await id('env-chip').click();
    await id('env-default').click();
    await settle(9);
    assert.deepEqual(starts[8], {id: null, git: {repo: 'acme/vertex-harness', branch: 'feat/x', newBranch: false}});
    assert.equal(await id('env-mode-git').getAttribute('aria-checked'), 'true');
    assert.equal(await id('env-branch-chip').textContent(), 'feat/x');

    // After sending: "Setting up environment" while the first message waits for the clone, then every step checked.
    prepQueue.push({step: 'waiting', repo: 'acme/infra', place: 'Mac mini', error: null}, {step: 'clone', repo: 'acme/infra', place: 'Mac mini', error: null}, null);
    await page.evaluate(() => window.__mountDock());
    await id('env-prep').waitFor();
    assert.equal(await id('env-prep').locator('.env-prep-head').textContent(), 'Setting up environment');
    assert.equal(await id('env-step-clone').getAttribute('data-state'), 'run');
    assert.equal(await id('env-step-clone').textContent(), 'Cloning acme/infra');
    assert.equal(await id('env-step-place').textContent(), 'Reached Mac mini');
    await shot('5-setting-up');
    await page.waitForFunction(() => document.querySelector('[data-testid=env-prep] .env-prep-head')?.textContent === 'Initialized session', null, {timeout: 8000});
    assert.equal(await id('env-step-clone').textContent(), 'Cloned acme/infra');
    assert.equal(await id('env-step-start').getAttribute('data-state'), 'done');
    await shot('6-initialized');

    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    server.close();
  }
});
