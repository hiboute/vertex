/**
 * Regression for authenticated previews inside an opaque-origin browser frame.
 *
 * VERTEX_TEST_ROOT=/checkout/with/runtime-tools
 * VERTEX_TEST_NODE_PATH=/path/to/node_modules
 * node tests/preview-gate.browser.test.mjs
 *
 * Uses real Chromium, HTTP cookies, gate handlers, preview proxy, and a spawned
 * app process. Only the outer login/user registry and dsh Connection are fixtures.
 */
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {createServer as createTcpServer} from 'node:net';
import {createRequire} from 'node:module';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const checkout = process.env.VERTEX_TEST_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const moduleFor = (name) => import(pathToFileURL(path.join(checkout, 'runtime-tools', name)).href);
const [{createRuntimeGate}, {createPreviews}, {createJobs, quote}] = await Promise.all([
  moduleFor('gate.mjs'), moduleFor('previews.js'), moduleFor('runner.js'),
]);
const require = createRequire(import.meta.url);
const dependencyRoots = (process.env.VERTEX_TEST_NODE_PATH || path.join(checkout, 'node_modules')).split(path.delimiter).map((p) => path.dirname(p));
let chromium;
try { ({chromium} = require(require.resolve('playwright', {paths: dependencyRoots}))); }
catch { ({chromium} = require(require.resolve('playwright-core', {paths: dependencyRoots}))); }

const temp = await mkdtemp(path.join(tmpdir(), 'vertex-preview-auth-'));
const publicRequests = [], dshRequests = [], secretRequests = [], browserErrors = [];
const fixtureSecrets = {login: 'fixture-harness-login', dsh: 'fixture-dsh-login', body: 'fixture-private-harness-value'};
let fixtureNow = Date.now();
let currentUser = {id: 101, uid: 10001, login: 'preview-tester'};
let active = true;
let currentGeneration = 'fixture-start:1234';
let browser, gate, preview, origin;
const jobs = createJobs({root: path.join(temp, '.jobs')});
const previews = createPreviews({jobs});
const cookiePresent = (cookies, name, value) => String(cookies || '').split(';').some((part) => part.trim() === name + '=' + value);
const respond = (res, status, text, headers = {}) => {res.writeHead(status, {'content-type': 'text/plain', 'cache-control': 'no-store', ...headers}); res.end(text);};
const listen = async (server) => {server.listen(0, '127.0.0.1'); await once(server, 'listening'); return server.address().port;};
const freePort = async () => {const server = createTcpServer(); const port = await listen(server); await new Promise((r) => server.close(r)); return port;};
const close = async (server) => {if (!server?.listening) return; server.closeAllConnections?.(); await new Promise((r) => server.close(r));};

const dshServer = createServer(async (req, res) => {
  try {
    dshRequests.push({url: req.url, cookie: req.headers.cookie});
    if (!cookiePresent(req.headers.cookie, 'dsh-auth', fixtureSecrets.dsh)) return respond(res, 401, 'dsh authentication required');
    const url = new URL(req.url, 'http://fixture-dsh');
    if (url.pathname !== '/api/runtime-tools/preview') return respond(res, 404, 'not found');
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const request = new Request(url, {method: req.method, headers: req.headers, ...(req.method !== 'GET' && req.method !== 'HEAD' ? {body: Buffer.concat(chunks)} : {})});
    const response = await previews.proxy(url.searchParams.get('id'), url.searchParams.get('path') || '/', request, url.searchParams.get('base') || undefined, url.searchParams.get('origin') || undefined);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(req.method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
  } catch (error) {respond(res, 500, String(error));}
});
const gateServer = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, origin || 'http://fixture-gate');
    publicRequests.push({path: url.pathname, method: req.method, origin: req.headers.origin, cookie: req.headers.cookie, site: req.headers['sec-fetch-site']});
    // This ordering is the production contract: scoped capabilities are checked
    // before the native login, without relaxing that login's cookie policy.
    if (await gate.handleCapability(req, res)) return;
    if (url.pathname === '/login') {
      res.writeHead(302, {'set-cookie': [
        'harness-session=' + fixtureSecrets.login + '; HttpOnly; SameSite=Lax; Path=/',
        'dsh-auth=' + fixtureSecrets.dsh + '; HttpOnly; SameSite=Lax; Path=/',
      ], location: '/', 'cache-control': 'no-store'});
      res.end(); return;
    }
    const signedIn = active && cookiePresent(req.headers.cookie, 'harness-session', fixtureSecrets.login);
    if (!signedIn) return respond(res, 401, 'native login required');
    const dsh = {port: dshServer.address().port, generation: currentGeneration};
    if (await gate.handle(req, res, {user: currentUser, dsh, origin})) return;
    if (url.pathname === '/api/harness-secret') {
      secretRequests.push({cookie: req.headers.cookie});
      return respond(res, 200, fixtureSecrets.body);
    }
    if (url.pathname === '/') {
      const html = '<!doctype html><html><head></head><body><h1>Signed-in harness fixture</h1><iframe id="initial-preview" name="initial-preview" sandbox="allow-scripts allow-forms allow-modals allow-downloads" src="' + preview.url + '"></iframe></body></html>';
      return respond(res, 200, html, {'content-type': 'text/html'});
    }
    respond(res, 404, 'not found');
  } catch (error) {respond(res, 500, String(error));}
});

try {
  await writeFile(path.join(temp, 'index.html'), '<!doctype html><html><head><link rel="stylesheet" href="styles.css"></head><body><h1 id="app-title">Authenticated preview app</h1><img id="pixel" src="pixel.svg" alt="Fixture pixel"><pre id="result">Waiting for real app script</pre><script src="app.js"></script></body></html>');
  await writeFile(path.join(temp, 'styles.css'), '#app-title { color: rgb(12, 34, 56); }');
  await writeFile(path.join(temp, 'pixel.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="7" height="5"><rect width="7" height="5" fill="green"/></svg>');
  await writeFile(path.join(temp, 'app.js'), [
    '(async function () {',
    'const results={origin:self.origin};',
    'try { results.cookie=document.cookie; } catch { results.cookieBlocked=true; }',
    'try { results.parentTitle=window.top.document.title; } catch { results.parentBlocked=true; }',
    'results.data=await (await fetch("data.json",{credentials:"include"})).json();',
    'results.rootData=await (await fetch("/root-data.json",{credentials:"include"})).json();',
    'results.headers=await (await fetch("headers",{credentials:"include"})).json();',
    'results.post=await (await fetch("submit",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({value:"posted-from-opaque-frame"})})).json();',
    'try { const r=await fetch(new Request(location.origin+"/api/harness-secret"),{credentials:"include"});results.secretResponse=await r.text(); } catch { results.secretBlocked=true; }',
    'try { await fetch("headers",{headers:{"authorization":"Bearer fixture-never-forward"},credentials:"include"});results.authorizationAllowed=true; } catch { results.authorizationBlocked=true; }',
    'const image=document.getElementById("pixel");if(!image.complete)await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=reject});',
    'results.imageWidth=image.naturalWidth;results.color=getComputedStyle(document.getElementById("app-title")).color;',
    'document.getElementById("result").textContent=JSON.stringify(results);document.body.dataset.ready="yes";',
    '})().catch(error=>{document.getElementById("result").textContent=String(error);document.body.dataset.failed="yes"});',
  ].join('\n'));
  await writeFile(path.join(temp, 'app-server.cjs'), [
    'const http=require("node:http"),fs=require("node:fs"),path=require("node:path");',
    'const files={"/":"index.html","/app.js":"app.js","/styles.css":"styles.css","/pixel.svg":"pixel.svg"};',
    'const types={".html":"text/html",".js":"application/javascript",".css":"text/css",".svg":"image/svg+xml"};',
    'http.createServer(async(q,s)=>{',
    'if(q.url==="/headers"){s.setHeader("content-type","application/json");s.end(JSON.stringify(q.headers));return}',
    'if(q.url==="/data.json"||q.url==="/root-data.json"){s.setHeader("content-type","application/json");s.end(JSON.stringify({path:q.url,ok:true}));return}',
    'if(q.url==="/submit"){const chunks=[];for await(const c of q)chunks.push(c);s.setHeader("content-type","application/json");s.end(JSON.stringify({body:JSON.parse(Buffer.concat(chunks)),cookie:q.headers.cookie||null,authorization:q.headers.authorization||null}));return}',
    'const file=files[q.url];if(!file){s.writeHead(404);s.end("app route not found");return}',
    's.setHeader("content-type",types[path.extname(file)]);s.setHeader("set-cookie","app-session=must-not-be-forwarded; Path=/");s.end(fs.readFileSync(path.join(__dirname,file)));',
    '}).listen(Number(process.env.PORT),"127.0.0.1");',
  ].join('\n'));
  preview = await previews.start({runner: {kind: 'server', root: temp}, sessionId: 'fixture-session', command: quote(process.execPath) + ' ' + quote(path.join(temp, 'app-server.cjs')), port: await freePort(), timeoutMs: 120000});
  assert.equal(preview.status, 'ready');
  const dshPort = await listen(dshServer);
  gate = createRuntimeGate({
    cookieForDsh: (cookie) => cookiePresent(cookie, 'dsh-auth', fixtureSecrets.dsh) ? 'dsh-auth=' + fixtureSecrets.dsh : '',
    now: () => fixtureNow, ttlMs: 1000,
    resolveDshForUser: async (owner) => active && owner.id === currentUser.id && owner.uid === currentUser.uid && owner.login === currentUser.login ? {port: dshPort, generation: currentGeneration} : null,
  });
  origin = 'http://127.0.0.1:' + await listen(gateServer);
  browser = await chromium.launch({executablePath: process.env.CHROME_BIN || '/usr/bin/chromium', headless: true, args: ['--no-sandbox']});
  const page = await browser.newPage();
  page.on('pageerror', (error) => browserErrors.push(error.message));
  await page.goto(origin + '/login');
  await page.getByRole('heading', {name: 'Signed-in harness fixture'}).waitFor();
  const initialLocator = page.frameLocator('#initial-preview');
  await initialLocator.locator('body[data-ready="yes"]').waitFor({timeout: 15000});
  const initial = page.frames().find((frame) => frame.name() === 'initial-preview');
  const results = JSON.parse(await initialLocator.locator('#result').textContent());
  assert.equal(results.origin, 'null');
  assert.equal(results.cookieBlocked, true);
  assert.equal(results.parentBlocked, true);
  assert.deepEqual(results.data, {path: '/data.json', ok: true});
  assert.deepEqual(results.rootData, {path: '/root-data.json', ok: true});
  assert.equal(results.post.body.value, 'posted-from-opaque-frame');
  assert.equal(results.post.cookie, null);
  assert.equal(results.post.authorization, null);
  assert.equal(results.headers.cookie, undefined);
  assert.equal(results.headers.authorization, undefined);
  assert.equal(results.imageWidth, 7);
  assert.equal(results.color, 'rgb(12, 34, 56)');
  assert.equal(results.secretBlocked, true);
  assert.equal(results.authorizationBlocked, true);
  assert.equal(results.secretResponse, undefined);
  assert.equal(secretRequests.length, 0, 'Opaque preview must not reach the root harness API.');
  assert.equal((await page.context().cookies()).some((cookie) => cookie.name === 'app-session'), false, 'Preview Set-Cookie must never overwrite harness cookies.');
  assert.ok(dshRequests.every((request) => request.cookie === 'dsh-auth=' + fixtureSecrets.dsh), 'Private dsh authentication stays inside the root proxy.');

  const capabilityUrl = initial.url();
  const capPath = new URL(capabilityUrl).pathname;
  assert.match(capPath, new RegExp('^/__preview/' + preview.id + '~[A-Za-z0-9_-]{43}/$'));
  for (const asset of ['app.js', 'styles.css', 'pixel.svg', 'data.json', 'root-data.json', 'headers', 'submit']) {
    const request = publicRequests.find((entry) => entry.path === capPath + asset && entry.method !== 'OPTIONS');
    assert.ok(request, 'Browser requested scoped asset ' + asset);
    assert.equal(request.cookie, undefined, 'Opaque asset requests cannot depend on SameSite cookies: ' + asset);
    assert.equal(request.site, 'cross-site');
  }
  assert.ok(publicRequests.some((entry) => entry.path === capPath + 'submit' && entry.method === 'OPTIONS' && entry.origin === 'null'), 'JSON POST uses an actual opaque-origin CORS preflight.');
  assert.ok(publicRequests.some((entry) => entry.path === preview.url && entry.cookie?.includes('harness-session=')), 'Initial naked navigation needs the real harness cookie.');

  // These requests execute in the actual outer Chromium page, omitting login
  // cookies to prove the capability path is the only authority being tested.
  const status = (url) => page.evaluate(async (target) => (await fetch(target, {credentials: 'omit', redirect: 'manual'})).status, url);
  assert.equal(await status(origin + preview.url), 401);
  assert.equal(await status(capabilityUrl + 'data.json'), 200);
  assert.equal(await status(origin + '/__preview/' + preview.id + '~' + 'A'.repeat(43) + '/'), 404);
  assert.equal(await status(origin + '/__preview/' + preview.id + '~bad/'), 404);
  assert.equal(await status(capabilityUrl.replace(preview.id, 'different-preview')), 404);
  assert.equal(await status(origin + '/api/harness-secret'), 401);

  let frameNumber = 0;
  const reopen = async () => {
    const id = 'reopened-preview-' + ++frameNumber;
    await page.evaluate(({id, url}) => {
      const frame = document.createElement('iframe');
      frame.id = id; frame.name = id;
      frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-modals allow-downloads');
      frame.src = url; document.body.append(frame);
    }, {id, url: preview.url});
    await page.frameLocator('#' + id).locator('body[data-ready="yes"]').waitFor({timeout: 15000});
    return page.frames().find((frame) => frame.name() === id).url();
  };
  currentGeneration = 'fixture-restart:5678';
  assert.equal(await status(capabilityUrl + 'data.json'), 404, 'Runtime generation changes revoke old capabilities.');
  const afterRestart = await reopen();
  assert.equal(await status(afterRestart + 'data.json'), 200);
  fixtureNow += 1001;
  assert.equal(await status(afterRestart + 'data.json'), 404, 'Expired capabilities must not renew themselves.');
  const afterExpiry = await reopen();
  assert.equal(await status(afterExpiry + 'data.json'), 200);
  active = false;
  assert.equal(await status(afterExpiry + 'data.json'), 404, 'Removing the current owner revokes the capability.');
  active = true;
  const afterReturn = await reopen();
  currentUser = {...currentUser, uid: currentUser.uid + 1};
  assert.equal(await status(afterReturn + 'data.json'), 404, 'A recycled login with a different uid cannot inherit a capability.');
  assert.deepEqual(browserErrors, []);
  console.log('Preview gate Chromium regression passed: real Lax cookies, opaque app/assets/fetch/JSON POST, no harness/API credential exposure, forged tokens, generation changes, expiry and owner revocation.');
} finally {
  await browser?.close();
  gate?.dispose();
  await previews.dispose();
  await jobs.dispose();
  await close(gateServer);
  await close(dshServer);
  await rm(temp, {recursive: true, force: true});
}
