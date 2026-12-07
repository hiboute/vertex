// VERTEX_BROWSER_DEPS=/path/to/node_modules node project-memory/browser.test.mjs
// Test-only dependencies: React 18, react-dom 18 and playwright-core.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {access, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {createRequire} from 'node:module';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {apply} from './index.js';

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
const temp = await mkdtemp(join(tmpdir(), 'vertex-knowledge-ui-'));
await writeFile(join(temp, 'report.md'), '# Checks\n\nEverything passed.\n');
const routes = new Map();
let ahead = 0; // how far the store's clock runs ahead, to age a memory
apply({
  connection: {fetch: {register: (route) => routes.set(route.path, route)}},
  on() {},
  get(name) {return name === 'workspaceRegistry' ? {list: () => [{id: 'demo', title: 'Demo project', path: temp}]} : undefined;},
}, {home: join(temp, '.knowledge'), now: () => Date.now() + ahead});

const html = '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0"><div id="root"></div><script src="/react.js"></script><script src="/react-dom.js"></script><script>window.__ModuleLoader__={load(entry){const plugin=entry.factory((name)=>{if(name==="react")return React;throw new Error(name)});plugin.apply({uiWorkspace:{openSession(id){window.openedSession=id}},slots:{inject(name,fn){fn()},register(meta,component){if(meta.name==="main"&&meta.key==="project-memory"){ReactDOM.createRoot(document.getElementById("root")).render(React.createElement(component,meta.inject()))}return ()=>{}}}})}}</script><script src="/client.js"></script></body></html>';
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const files = {'/react.js': join(reactRoot, 'umd/react.development.js'), '/react-dom.js': join(domRoot, 'umd/react-dom.development.js'), '/client.js': join(here, 'client.js')};
    if (files[url.pathname]) {
      res.writeHead(200, {'content-type': 'text/javascript'});
      res.end(modernReact && url.pathname === '/react.js' ? modernReact : modernReact && url.pathname === '/react-dom.js' ? '' : await readFile(files[url.pathname]));
      return;
    }
    if (url.pathname === '/') {res.writeHead(200, {'content-type': 'text/html'}); res.end(html); return;}
    const route = routes.get(url.pathname);
    if (!route) {res.writeHead(404); res.end(); return;}
    const parts = []; for await (const chunk of req) parts.push(chunk);
    const response = await route.fetch(new Request(url, {method: req.method, headers: req.headers, ...(req.method !== 'GET' ? {body: Buffer.concat(parts)} : {})}));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {res.writeHead(500); res.end(String(error));}
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch({headless: true, executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage']});
  const page = await browser.newPage({viewport: {width: 1280, height: 900}});
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('http://127.0.0.1:' + server.address().port);
  await page.getByRole('heading', {name: 'Keep what you learn'}).waitFor();
  await page.getByRole('button', {name: 'Add project', exact: true}).click();
  await page.getByRole('button', {name: 'Demo project'}).click();
  await page.getByRole('button', {name: 'Add project', exact: true}).last().click();
  // The project opens on its overview: folders, defaults of a new chat, chats, missions.
  await page.getByRole('heading', {name: 'Folders', exact: true}).waitFor();
  await page.getByRole('heading', {name: 'A new chat starts with', exact: true}).waitFor();
  await page.getByLabel('Environment', {exact: true}).waitFor();
  await page.getByRole('button', {name: 'Memories', exact: true}).click();
  await page.getByRole('button', {name: 'Add memory', exact: true}).waitFor();
  await page.getByRole('button', {name: 'Add memory', exact: true}).click();
  await page.getByLabel('Title', {exact: true}).fill('Deploy after verification');
  await page.getByLabel('Decision, constraint, procedure, question or lesson').fill('Deploy only after all acceptance checks pass.');
  await page.getByLabel('Source or citation').fill('Team decision on the deployment workflow');
  await page.getByRole('button', {name: 'Propose memory', exact: true}).click();
  await page.getByRole('heading', {name: 'Deploy after verification'}).waitFor();
  await page.getByRole('button', {name: 'Accept', exact: true}).click();
  await page.getByRole('button', {name: 'Reverify', exact: true}).waitFor();
  await page.getByRole('button', {name: 'Pin', exact: true}).click();
  await page.getByRole('button', {name: 'Unpin', exact: true}).waitFor();
  await page.getByRole('button', {name: 'Correct', exact: true}).click();
  await page.getByLabel('Decision, constraint, procedure, question or lesson').fill('Deploy only after checks and a release review.');
  await page.getByRole('button', {name: 'Save correction', exact: true}).click();
  await page.getByRole('button', {name: 'Accept', exact: true}).waitFor();
  await page.getByRole('button', {name: 'Accept', exact: true}).click();
  await page.getByRole('button', {name: 'Reverify', exact: true}).waitFor();
  await page.getByRole('button', {name: 'Artifacts', exact: true}).click();
  await page.getByRole('button', {name: 'Capture artifact', exact: true}).click();
  await page.getByLabel('Title', {exact: true}).fill('Acceptance checks');
  await page.getByLabel('File relative to project').fill('report.md');
  await page.getByLabel('What this evidence establishes').fill('The checks ran successfully.');
  await page.getByRole('button', {name: 'Capture evidence', exact: true}).click();
  await page.getByRole('heading', {name: 'Acceptance checks'}).waitFor();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('link', {name: 'Download', exact: true}).click();
  const download = await downloaded;
  assert.equal(download.suggestedFilename(), 'report.md');
  assert.match(await readFile(await download.path(), 'utf8'), /Everything passed/);
  await page.getByRole('button', {name: 'Project brief', exact: true}).click();
  await page.getByRole('heading', {name: 'Decisions and constraints'}).waitFor();
  await page.getByRole('heading', {name: 'Deploy after verification'}).waitFor();
  const briefDownload = page.waitForEvent('download');
  await page.getByRole('button', {name: 'Download brief'}).click();
  assert.match(await readFile(await (await briefDownload).path(), 'utf8'), /release review/);
  // Everything the project knows as one Markdown file.
  const allDownload = page.waitForEvent('download');
  await page.getByRole('link', {name: 'Download all knowledge (.md)'}).click();
  const all = await allDownload;
  assert.match(all.suggestedFilename(), /^demo-project-knowledge-\d{4}-\d\d-\d\d\.md$/);
  const allText = await readFile(await all.path(), 'utf8');
  assert.match(allText, /### Decisions\n\n- \*\*Deploy after verification\*\* \(accepted, pinned\)/);
  assert.match(allText, /## Artifacts\n\n- \*\*Acceptance checks\*\*/);
  // A memory nobody confirmed for longer than the project's setting is asked about.
  ahead = 61 * 24 * 60 * 60 * 1000;
  await page.getByRole('button', {name: 'Memories', exact: true}).click();
  await page.getByText('Possibly out of date', {exact: true}).waitFor();
  await page.getByText(/Not confirmed for 61 days/).waitFor();
  await page.getByRole('button', {name: 'Edit', exact: true}).waitFor();
  await page.getByRole('button', {name: 'Remove', exact: true}).waitFor();
  await page.getByRole('button', {name: 'Overview', exact: true}).click();
  await page.getByLabel('Ask if a memory is still true after').selectOption('90');
  await page.getByRole('status').filter({hasText: 'Saved.'}).waitFor();
  await page.getByRole('button', {name: 'Memories', exact: true}).click();
  await page.getByRole('button', {name: 'Reverify', exact: true}).waitFor();
  await page.getByRole('button', {name: 'Overview', exact: true}).click();
  await page.getByLabel('Ask if a memory is still true after').selectOption('60');
  await page.getByRole('status').filter({hasText: 'Saved.'}).waitFor();
  await page.getByRole('button', {name: 'Memories', exact: true}).click();
  await page.getByRole('button', {name: 'Still true', exact: true}).click();
  await page.getByRole('status').filter({hasText: 'Saved.'}).waitFor();
  ahead = 0;
  await page.getByRole('button', {name: 'Overview', exact: true}).click();
  await page.getByRole('button', {name: 'Memories', exact: true}).click();
  await page.getByRole('button', {name: 'Reverify', exact: true}).waitFor();
  // The Cmd+K search finds it and opens the project at that entry.
  const hit = await page.evaluate(() => fetch('/api/project-memory/search?q=release+review').then((r) => r.json()));
  assert.equal(hit.results.length, 1); assert.equal(hit.results[0].kind, 'memory');
  const named = await page.evaluate(() => fetch('/api/project-memory/search?q=report.md').then((r) => r.json()));
  assert.equal(named.results[0].kind, 'artifact');
  await page.getByRole('button', {name: 'Project brief', exact: true}).click();
  await page.evaluate((target) => { window.__vxKnowledgeOpen = target; window.dispatchEvent(new Event('vx-knowledge-open')); }, {projectId: named.results[0].projectId, kind: 'artifact', id: named.results[0].id});
  await page.locator('article.vkm-found').filter({hasText: 'Acceptance checks'}).waitFor();
  await page.evaluate((target) => { window.__vxKnowledgeOpen = target; window.dispatchEvent(new Event('vx-knowledge-open')); }, {projectId: hit.results[0].projectId, kind: 'memory', id: hit.results[0].id});
  await page.locator('article.vkm-found').filter({hasText: 'Deploy after verification'}).waitFor();
  await page.getByRole('button', {name: 'Import / export', exact: true}).click();
  const pkgDownload = page.waitForEvent('download');
  await page.getByRole('button', {name: 'Download package', exact: true}).click();
  const pkgFile = await (await pkgDownload).path();
  const pkg = JSON.parse(await readFile(pkgFile, 'utf8'));
  assert.equal(pkg.memories.length, 1);
  assert.equal(pkg.artifacts[0].versions[0].data, undefined);
  await page.getByLabel('Choose a Vertex JSON package').setInputFiles(pkgFile);
  await page.getByRole('button', {name: 'Import as proposals', exact: true}).click();
  await page.getByRole('status').filter({hasText: 'Imported 1 memory proposals and 1 artifacts.'}).waitFor();
  await page.setViewportSize({width: 390, height: 844});
  await page.getByRole('button', {name: 'Memories', exact: true}).click();
  await page.getByLabel('Memory filter').selectOption('review');
  assert.equal(await page.getByRole('heading', {name: 'Deploy after verification'}).count(), 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  assert.deepEqual(errors, []);
  console.log('Project knowledge browser flow passed: project, memory review/correction, artifact download, brief, one Markdown file, a memory asked about after 60 days, opening at a searched entry, export/import, mobile layout.');
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
  await rm(temp, {recursive: true, force: true});
}
