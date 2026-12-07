// The Projects page in Chromium with real React and the real route handlers:
// New project, instructions, a file added and given to chats, a new chat,
// the list, and a phone layout. PROJECTS_SHOTS=<dir> also saves screenshots.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {access, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {createRequire} from 'node:module';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {apply} from './index.js';

test('Projects page: new project, instructions, a file, a chat, list and phone', async () => {
  const deps = process.env.VERTEX_BROWSER_DEPS;
  const require = createRequire(deps ? join(deps, 'vertex-browser-test.cjs') : import.meta.url);
  const {chromium} = require('playwright-core');
  const reactRoot = dirname(require.resolve('react/package.json'));
  const domRoot = dirname(require.resolve('react-dom/package.json'));
  let modernReact = null;
  try { await access(join(reactRoot, 'umd/react.development.js')); }
  catch {
    const {build} = require('esbuild');
    modernReact = (await build({stdin: {contents: 'import React from "react";import {createRoot} from "react-dom/client";window.React=React;window.ReactDOM={createRoot};', resolveDir: deps ? dirname(deps) : process.cwd()}, bundle: true, write: false, format: 'iife', nodePaths: deps ? [deps] : [], define: {'process.env.NODE_ENV': '"development"'}})).outputFiles[0].text;
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const temp = await mkdtemp(join(tmpdir(), 'vertex-projects-ui-'));
  const shots = process.env.PROJECTS_SHOTS;
  if (shots) await mkdir(shots, {recursive: true});
  const routes = new Map(), workspaces = [], sessions = [], archived = [];
  apply({
    connection: {fetch: {register: (route) => routes.set(route.path, route)}},
    on() {},
    get(name) {
      if (name === 'workspaceRegistry') return {list: () => workspaces, create: async (path, title) => { const w = {id: 'ws-' + (workspaces.length + 1), path, title}; workspaces.push(w); return w; },
        delete: async (id) => { const i = workspaces.findIndex((w) => w.id === id); if (i >= 0) workspaces.splice(i, 1); return i >= 0; }, archiveSession: async (id) => { archived.push(id); }};
      if (name === 'sessionController') return {list: async () => ({items: sessions})};
      return undefined;
    },
  }, {home: join(temp, 'state'), projectsHome: join(temp, 'home', 'projects')});
  const html = '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;font-family:system-ui,sans-serif"><div id="root" style="height:100vh"></div><script src="/react.js"></script><script src="/react-dom.js"></script><script>window.started=[];window.__ModuleLoader__={load(entry){const plugin=entry.factory((name)=>{if(name==="react")return React;if(name==="react-dom/client")return {createRoot:ReactDOM.createRoot};throw new Error(name)});plugin.apply({uiWorkspace:{openSession(id){window.openedSession=id},startSession(workspaceId,options){window.started.push({workspaceId,options})}},layout:{selectPanel(id){window.panel=id}},slots:{inject(name,fn){fn()},register(meta,component){if(meta.name==="main"&&meta.key==="projects"){ReactDOM.createRoot(document.getElementById("root")).render(React.createElement(component,meta.inject()))}return ()=>{}}}})}}</script><script src="/client.js"></script></body></html>';
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const files = {'/react.js': join(reactRoot, 'umd/react.development.js'), '/react-dom.js': join(domRoot, 'umd/react-dom.development.js'), '/client.js': join(here, 'client.js')};
      if (files[url.pathname]) {
        res.writeHead(200, {'content-type': 'text/javascript'});
        res.end(modernReact && url.pathname === '/react.js' ? modernReact : modernReact && url.pathname === '/react-dom.js' ? '' : await readFile(files[url.pathname]));
        return;
      }
      if (url.pathname === '/') { res.writeHead(200, {'content-type': 'text/html'}); res.end(html); return; }
      const route = routes.get(url.pathname);
      if (!route) { res.writeHead(404); res.end(); return; }
      const parts = []; for await (const chunk of req) parts.push(chunk);
      const response = await route.fetch(new Request(url, {method: req.method, headers: req.headers, ...(req.method !== 'GET' ? {body: Buffer.concat(parts)} : {})}));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) { res.writeHead(500); res.end(String(error)); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({headless: true, executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage']});
    const page = await browser.newPage({viewport: {width: 1280, height: 860}, deviceScaleFactor: shots ? 2 : 1});
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const base = 'http://127.0.0.1:' + server.address().port;
    await page.goto(base);
    await page.getByRole('heading', {name: 'No project yet'}).waitFor();
    // A first project, through the dialog.
    await page.getByRole('button', {name: '+ New project'}).click();
    await page.getByLabel('Name').fill('Infra');
    await page.getByLabel('What it is about (optional)').fill('Server, GPUs and DNS');
    await page.getByRole('button', {name: '🛠️'}).click();
    await page.getByLabel('Instructions (optional)').fill('Answer in English. Never put secrets in git.');
    if (shots) await page.screenshot({path: join(shots, 'new-project-dialog.png')});
    await page.getByRole('button', {name: 'Create project'}).click();
    // It opens on its page, with its instructions and an empty file list.
    await page.getByRole('heading', {name: 'Infra', level: 1}).waitFor();
    await page.getByText('Answer in English. Never put secrets in git.').waitFor();
    await page.getByText('Instructions on').waitFor();
    assert.equal(workspaces.length, 1, 'its folder became a workspace');
    // A file added is given to the chats.
    const notes = join(temp, 'network-map.md');
    await writeFile(notes, '# Network\n\nServer behind a proxy, GPUs on 192.0.2.15.\n');
    await page.locator('input[type=file]').setInputFiles(notes);
    await page.getByText('1 file in context').waitFor();
    await page.getByRole('checkbox', {name: 'Give network-map.md to the chats'}).waitFor();
    // Instructions edited in place.
    await page.getByRole('button', {name: 'Edit', exact: true}).click();
    await page.getByRole('textbox', {name: 'Instructions'}).fill('Answer in English. Prefer pull requests.');
    await page.getByRole('button', {name: 'Save', exact: true}).click();
    await page.getByText('Answer in English. Prefer pull requests.').waitFor();
    // A chat started from the project opens in its workspace as a chat (plugins/chat) with the message ready.
    await page.getByLabel('First message').fill('What is the IP of the Sparks?');
    await page.getByRole('button', {name: 'New chat'}).click();
    const started = await page.evaluate(() => window.started);
    assert.deepEqual(started, [{workspaceId: 'ws-1', options: {agentPreset: 'chat', prompt: 'What is the IP of the Sparks?', whenDraftExists: 'replace'}}]);
    sessions.push({sessionId: 's1', cwd: workspaces[0].path, blank: false, updatedAt: Date.now() - 3600_000, projections: {values: {title: 'Spark IP addresses', agentPreset: 'chat'}}});
    sessions.push({sessionId: 's0', cwd: workspaces[0].path, blank: false, updatedAt: Date.now() - 7200_000, projections: {values: {title: 'Old coding session'}}});
    await page.reload();
    // A second project, so the list has more than one card.
    await page.getByRole('button', {name: '+ New project'}).click();
    await page.getByLabel('Name').fill('Trip to Kerala');
    await page.getByRole('button', {name: '✈️'}).click();
    await page.getByRole('button', {name: 'Create project'}).click();
    await page.getByRole('heading', {name: 'Trip to Kerala', level: 1}).waitFor();
    await page.getByRole('button', {name: '← All projects'}).click();
    await page.getByRole('button', {name: /^Infra/}).waitFor();
    await page.getByText('1 chat · 1 file').waitFor();
    // Pin from the list: the card's pin button, without opening the project.
    const card = page.locator('.vpj-cardbox', {hasText: 'Infra'});
    await card.getByRole('button', {name: 'Pin to the sidebar'}).click();
    await card.getByRole('button', {name: 'Unpin from the sidebar', pressed: true}).waitFor();
    assert.equal(await page.getByRole('heading', {name: 'Projects', level: 1}).count(), 1, 'pinning leaves the list open');
    if (shots) await page.screenshot({path: join(shots, 'list-desktop.png')});
    await page.getByRole('button', {name: /^Infra/}).click();
    await page.getByRole('button', {name: /Spark IP addresses/}).click();
    assert.equal(await page.getByRole('button', {name: /Old coding session/}).count(), 0, 'a session without the chat preset is not a project chat');
    assert.equal(await page.evaluate(() => window.openedSession), 's1');
    if (shots) await page.screenshot({path: join(shots, 'project-desktop.png')});
    // Phone: a list, and no sideways scrolling on the project page either.
    await page.setViewportSize({width: 390, height: 844});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    if (shots) await page.screenshot({path: join(shots, 'project-phone.png')});
    await page.getByRole('button', {name: '← All projects'}).click();
    await page.getByRole('button', {name: /^Trip to Kerala/}).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    if (shots) await page.screenshot({path: join(shots, 'list-phone.png')});
    // Delete project from a card's menu, as the Claude app's: what goes and what stays, the name typed to confirm.
    await page.locator('.vpj-cardbox', {hasText: 'Trip to Kerala'}).getByRole('button', {name: 'Project actions for Trip to Kerala'}).click();
    await page.getByRole('menuitem', {name: 'Delete project'}).waitFor();
    if (shots) await page.screenshot({path: join(shots, 'card-menu-phone.png')});
    await page.keyboard.press('Escape');
    await page.setViewportSize({width: 1280, height: 860});
    const infra = page.locator('.vpj-cardbox', {hasText: 'Infra'});
    await infra.hover();
    await infra.getByRole('button', {name: 'Project actions for Infra'}).click();
    for (const name of ['Unpin from the sidebar', 'Edit details', 'Archive', 'Delete project']) await page.getByRole('menuitem', {name, exact: true}).waitFor();
    if (shots) await page.screenshot({path: join(shots, 'card-menu-desktop.png')});
    await page.getByRole('menuitem', {name: 'Delete project'}).click();
    const dialog = page.getByRole('alertdialog', {name: 'Delete project'});
    await dialog.getByText('Its instructions, 1 file and 0 memories').waitFor();
    await dialog.getByText('Its 2 chats and threads').waitFor();
    assert.equal(await dialog.getByRole('radio', {name: /Keep them as ordinary chats/}).isChecked(), true, 'chats are kept unless asked');
    assert.equal(await dialog.getByRole('checkbox', {name: /Also delete its folder/}).isChecked(), false, 'the folder stays unless asked');
    const confirm = dialog.getByRole('button', {name: 'Delete project'});
    assert.equal(await confirm.isDisabled(), true, 'nothing goes before the name is typed');
    await dialog.getByLabel('Project name to confirm').fill('infra');
    assert.equal(await confirm.isDisabled(), true, 'the name must match');
    await dialog.getByLabel('Project name to confirm').fill('Infra');
    await dialog.getByRole('radio', {name: /Archive them too/}).check();
    if (shots) await page.screenshot({path: join(shots, 'delete-dialog.png')});
    await confirm.click();
    await dialog.waitFor({state: 'detached'});
    await page.locator('.vpj-cardbox', {hasText: 'Infra'}).waitFor({state: 'detached'});
    assert.deepEqual(archived.sort(), ['s0', 's1']);
    assert.equal(workspaces.some((w) => w.title === 'Infra'), false, 'its workspace went with its chats');
    await access(sessions[0].cwd); // the folder stays
    if (shots) await page.screenshot({path: join(shots, 'after-delete.png')});
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
    await rm(temp, {recursive: true, force: true});
  }
});
