/** Actual Chromium UI + real local runtime/preview processes.
 * VERTEX_TEST_NODE_PATH must contain esbuild, playwright, react and react-dom. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { once } from 'node:events';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRuntime } from './index.js';
import { createJobs } from './runner.js';

const require = createRequire(import.meta.url);
const nodePaths = (process.env.VERTEX_TEST_NODE_PATH || path.resolve('node_modules')).split(path.delimiter);
const load = (name) => require(require.resolve(name, { paths: nodePaths.map((p) => path.dirname(p)) }));
const { build } = load('esbuild'), { chromium } = load('playwright');
const root = await mkdtemp(path.join(tmpdir(), 'vertex-runtime-ui-'));
await writeFile(path.join(root, 'index.html'), '<html><head></head><body><h1>Real preview server</h1><script>try{window.top.document.body.dataset.unsafe="yes"}catch(e){document.body.dataset.isolated="yes"}</script></body></html>');
const envService = { list: async () => [{ id: 'env-test', name: 'Test workspace', kind: 'server' }], find: async () => ({ kind: 'server', folders: [{ path: root }] }), runtimeForSession: async (sessionId) => ({ sessionId, runner: { kind: 'server', root }, vars: {} }) };
const sc = { list: async () => ({ items: [{ sessionId: 'session-test', projections: { values: { title: 'UI test session' } }, cwd: root }] }) };
const ctx = { get: (key) => key === 'vertexEnvironments' ? envService : key === 'sessionController' ? sc : undefined, tools: { schemas: () => [] } };
const runtime = createRuntime(ctx, { jobs: createJobs({ root: path.join(root, 'jobs') }) });
const source = await readFile(new URL('./client.js', import.meta.url), 'utf8');
const entry = `import React from 'react';import{createRoot}from'react-dom/client';const root=createRoot(document.getElementById('app'));const ctx={uiWorkspace:{openSession:id=>window.openedSession=id},slots:{inject:(_,fn)=>fn(),register:(config,component)=>{if(config.name==='main')root.render(React.createElement(component,config.inject()));return()=>{}}}};window.__ModuleLoader__={load:m=>m.factory(n=>{if(n==='react')return React;throw Error(n)}).apply(ctx)};${source}`;
const built = await build({ stdin: { contents: entry, resolveDir: process.cwd() }, bundle: true, write: false, nodePaths, platform: 'browser', format: 'iife' });
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://fixture');
    if (url.pathname === '/') { res.setHeader('content-type', 'text/html'); return res.end('<html><head></head><body style="margin:0"><div id="app" style="height:100vh;--dsw-alias-label-primary:#172033;--dsw-alias-label-secondary:#526077;--dsw-alias-bg-base:#fff;--dsw-alias-bg-layer-1:#f5f6f8;--dsw-alias-border-l3:#d8dce3"></div><script src="/bundle.js"></script></body></html>'); }
    if (url.pathname === '/bundle.js') { res.setHeader('content-type', 'application/javascript'); return res.end(built.outputFiles[0].text); }
    if (url.pathname.startsWith('/__preview/')) {
      const match = /^\/__preview\/([^/]+)(\/.*)?$/.exec(url.pathname);
      const response = await runtime.previews.proxy(match[1], (match[2] ?? '/') + url.search, new Request(url), undefined, `http://${req.headers.host}`);
      res.writeHead(response.status, Object.fromEntries(response.headers)); return res.end(Buffer.from(await response.arrayBuffer()));
    }
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null;
    let result;
    if (url.pathname.endsWith('/state')) result = await runtime.state();
    else if (url.pathname.endsWith('/act')) result = await runtime.act(body);
    else if (url.pathname.endsWith('/log')) result = { job: await runtime.jobs.get(url.searchParams.get('id')) };
    else { res.statusCode = 404; return res.end(); }
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(result));
  } catch (error) { res.statusCode = 400; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ error: error.message })); }
});
server.listen(0, '127.0.0.1'); await once(server, 'listening');
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 1350, height: 1000 } });
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.getByRole('heading', { name: 'Runners & previews' }).waitFor();
  await page.getByLabel('Environment', { exact: true }).selectOption('env-test');
  await page.getByRole('button', { name: 'Check readiness', exact: true }).click();
  await page.getByText('python3 · ready', { exact: true }).waitFor();
  await page.getByLabel('Session workspace').first().selectOption('session-test');
  await page.getByLabel('Command', { exact: true }).fill('printf runtime-ui-verified');
  await page.getByRole('button', { name: 'Run command', exact: true }).click();
  await page.getByText('runtime-ui-verified', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Open session', exact: true }).first().click();
  assert.equal(await page.evaluate(() => window.openedSession), 'session-test');
  const socket = createTcpServer(); socket.listen(0, '127.0.0.1'); await once(socket, 'listening'); const port = socket.address().port; await new Promise((resolve) => socket.close(resolve));
  await page.getByLabel('Start command', { exact: true }).fill('python3 -m http.server "$PORT" --bind "$HOST"');
  await page.getByLabel('App port', { exact: true }).fill(String(port));
  await page.getByRole('button', { name: 'Start preview', exact: true }).click();
  await page.frameLocator('iframe').getByRole('heading', { name: 'Real preview server' }).waitFor();
  assert.equal(await page.evaluate(() => document.body.dataset.unsafe), undefined);
  assert.equal(await page.frameLocator('iframe').locator('body').getAttribute('data-isolated'), 'yes');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 390), true);
  if (process.env.VERTEX_TEST_SCREENSHOT) await page.screenshot({ path: process.env.VERTEX_TEST_SCREENSHOT, fullPage: true });
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await page.getByText('stopped', { exact: true }).first().waitFor();
  assert.deepEqual(errors, []);
  console.log('Chromium UI passed: preflight, real job output, session link, real isolated preview, mobile layout, stop.');
} finally {
  await browser.close(); await runtime.dispose(); await new Promise((resolve) => server.close(resolve)); await rm(root, { recursive: true, force: true });
}
