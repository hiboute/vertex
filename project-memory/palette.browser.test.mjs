// The knowledge rows of the Cmd+K search, end to end in a real Chromium: the
// workbench palette asks the real search route, a picked row opens the
// Knowledge page on that project and entry.
// VERTEX_BROWSER_DEPS=/path/to/node_modules CHROMIUM_PATH=/path/to/chromium node project-memory/palette.browser.test.mjs
// Test-only dependencies: React 18, react-dom 18, esbuild and playwright-core.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {createRequire} from 'node:module';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {apply, ACT_PATH, SEARCH_PATH, STATE_PATH} from './index.js';

const deps = process.env.VERTEX_BROWSER_DEPS;
const require = createRequire(deps ? join(deps, 'vertex-browser-test.cjs') : import.meta.url);
const {chromium} = require('playwright-core');
const {build} = require('esbuild');
const here = dirname(fileURLToPath(import.meta.url));
const temp = await mkdtemp(join(tmpdir(), 'vertex-knowledge-palette-'));
const routes = new Map();
apply({connection: {fetch: {register: (route) => routes.set(route.path, route)}}, on() {}, get() { return undefined; }}, {home: join(temp, '.knowledge')});
const post = async (body) => { const response = await routes.get(ACT_PATH).fetch(new Request('http://localhost' + ACT_PATH, {method: 'POST', body: JSON.stringify(body)})); const value = await response.json(); assert.equal(response.status, 200, JSON.stringify(value)); return value; };
// Two projects of the same person; what is searched for lives in the second one.
const roots = [join(temp, 'alpha'), join(temp, 'beta')];
for (const root of roots) { await mkdir(root); await writeFile(join(root, 'walrus-report.md'), '# Report\n\nAll good.\n'); }
const alpha = (await post({action: 'project.create', root: roots[0], name: 'Alpha'})).project;
const beta = (await post({action: 'project.create', root: roots[1], name: 'Beta <b>project</b>'})).project;
const note = {type: 'note', value: 'Team rule'};
for (let i = 0; i < 6; i++) await post({action: 'memory.create', projectId: alpha.id, memory: {title: `Alpha rule ${i}`, text: 'Nothing about the animal here.', kind: 'decision', source: note}});
const hostile = '<img src=x onerror="window.pwned=1"> walrus rule';
const memory = (await post({action: 'memory.create', projectId: beta.id, memory: {title: hostile, text: 'Feed the walrus on Tuesdays.', kind: 'procedure', source: note}})).memory;
const proposed = (await post({action: 'memory.propose', projectId: beta.id, memory: {title: 'Unreviewed', text: 'A narwhal was seen.', kind: 'lesson', source: note}})).memory;
const artifact = (await post({action: 'artifact.capture', projectId: beta.id, artifact: {title: 'Field notes', description: 'What was seen.', kind: 'report', path: 'walrus-report.md', source: {type: 'file', value: 'walrus-report.md'}}})).artifact;

// The two real clients in one page. A panel is put on screen when it is
// selected, as dsh does: the Knowledge page is not there before a row is picked.
const clients = (await readFile(join(here, '../workbench/client.js'), 'utf8')) + '\n' + (await readFile(join(here, 'client.js'), 'utf8'));
const shell = `import React from 'react';import{createRoot}from'react-dom/client';
const mains=new Map();let root=null;
const show=(id)=>{window.selectedPanel=id;if(root)root.unmount();root=null;const main=mains.get(id);if(!main)return;root=createRoot(document.getElementById('root'));root.render(React.createElement(main.Component,main.slot.inject()));};
const ctx={slots:{inject(name,fn){return fn()},register(slot,Component){if(slot.name==='main')mains.set(slot.key,{slot,Component});return()=>{}}},conversation:{input:{for:()=>({setDraft(){},focus(){}})}},sessions:{scope:(id)=>id},uiWorkspace:{openSession(id){window.openedSession=id},startSession(){}},layout:{selectPanel:show},shortcuts:{catalog:{getSnapshot:()=>[]},fixedCatalog:{getSnapshot:()=>[]}}};
window.__ModuleLoader__={load(def){def.factory((name)=>{if(name==='react')return React;throw Error(name)}).apply(ctx)}};window.__showPanel=show;
${clients}`;
const bundle = (await build({stdin: {contents: shell, resolveDir: temp}, bundle: true, write: false, format: 'iife', nodePaths: deps ? [deps] : [], define: {'process.env.NODE_ENV': '"production"'}})).outputFiles[0].text;
const searches = [];
let searchFails = false;
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/') { res.writeHead(200, {'content-type': 'text/html'}); res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0"><div id="root" style="height:100vh"></div><script src="/client.js"></script>'); return; }
    if (url.pathname === '/client.js') { res.writeHead(200, {'content-type': 'text/javascript'}); res.end(bundle); return; }
    if (url.pathname === SEARCH_PATH) { searches.push(url.searchParams.get('q')); if (searchFails) { res.writeHead(500, {'content-type': 'application/json'}); res.end('{"error":"down"}'); return; } }
    const route = routes.get(url.pathname);
    // The list of all projects reads every memory of every project: it is the slower answer.
    if (url.pathname === STATE_PATH && !url.searchParams.get('projectId')) await new Promise((resolve) => setTimeout(resolve, 400));
    if (route) {
      const parts = []; for await (const chunk of req) parts.push(chunk);
      const response = await route.fetch(new Request(url, {method: req.method, headers: req.headers, ...(req.method !== 'GET' ? {body: Buffer.concat(parts)} : {})}));
      res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(Buffer.from(await response.arrayBuffer())); return;
    }
    // Everything else the two clients ask at load: empty answers.
    res.writeHead(url.pathname.startsWith('/api/') || url.pathname.startsWith('/__harness/') ? 200 : 404, {'content-type': 'application/json'});
    res.end(JSON.stringify(url.pathname === '/api/workbench/search' ? {results: [], truncated: false} : {attention: [], tasks: [], items: [], sessions: []}));
  } catch (error) { res.writeHead(500); res.end(String(error)); }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch({headless: true, executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage']});
  const page = await browser.newPage({viewport: {width: 1280, height: 900}});
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('http://127.0.0.1:' + server.address().port);
  await page.waitForFunction(() => window.__vertexPalette);
  const palette = page.getByTestId('vertex-palette'), search = page.getByRole('textbox', {name: 'Search everything'});
  const rows = (kind) => palette.getByRole('option').filter({has: page.locator('span:first-child', {hasText: new RegExp(`^${kind}$`)})});
  const open = async () => { await page.evaluate(() => window.__vertexPalette.open()); await search.waitFor(); };

  // Nothing of the Knowledge page is on screen yet.
  assert.equal(await page.getByTestId('project-memory').count(), 0);
  await open();
  // One letter asks nothing.
  await search.fill('w'); await page.waitForTimeout(500);
  assert.deepEqual(searches, []); assert.equal(await rows('Knowledge').count(), 0);
  // A memory is found by its text, shown with its name and its project, as text.
  await search.fill('walrus tuesdays');
  const hit = rows('Knowledge'); await hit.waitFor();
  assert.equal(await hit.count(), 1);
  assert.deepEqual(await hit.locator('span').allTextContents(), ['Knowledge', hostile, 'Beta <b>project</b>']);
  assert.equal(await hit.locator('img,b').count(), 0); assert.equal(await page.evaluate(() => window.pwned), undefined);
  assert.equal(await rows('Artifact').count(), 0);
  // Fewer letters: the memory and the artifact found by its file name.
  await search.fill('walrus');
  await rows('Artifact').waitFor();
  assert.deepEqual(await rows('Artifact').locator('span').allTextContents(), ['Artifact', 'Field notes', 'Beta <b>project</b>']);
  assert.equal(await rows('Knowledge').count(), 1);
  // A query nothing holds takes the rows of the last one away.
  await search.fill('zebra crossing');
  await page.getByText('Nothing matches.', {exact: true}).or(page.getByText('No chat holds this text.', {exact: true})).first().waitFor();
  await page.waitForFunction(() => !document.querySelector('[data-testid=vertex-palette]')?.textContent.includes('Field notes'));
  assert.equal(await rows('Knowledge').count(), 0); assert.equal(await rows('Artifact').count(), 0);

  // A click on the row: the palette closes, the Knowledge panel opens on the
  // other project, on the Memories tab, with that card shown as found.
  await search.fill('walrus tuesdays'); await hit.waitFor(); await hit.click();
  assert.equal(await palette.count(), 0);
  assert.equal(await page.evaluate(() => window.selectedPanel), 'project-memory');
  const found = page.locator('article.vkm-found');
  await found.waitFor();
  assert.equal(await found.getAttribute('id'), 'vkm-' + memory.id);
  assert.equal(await found.locator('h3').textContent(), hostile);
  assert.equal(await found.locator('img').count(), 0); assert.equal(await page.evaluate(() => window.pwned), undefined);
  assert.equal(await page.getByLabel('Project', {exact: true}).inputValue().catch(() => beta.id), beta.id);
  assert.equal(await page.getByRole('heading', {name: 'Alpha rule 0'}).count(), 0, 'the other project is not the one shown');
  // The slower list of all projects, asked when the page opened, answers last: the project stays on screen.
  await page.waitForTimeout(900);
  assert.equal(await page.locator('#vkm-' + memory.id).count(), 1, 'the entry is still shown once every answer is in');
  assert.equal(await page.getByRole('heading', {name: 'Alpha rule 0'}).count(), 0);
  assert.equal(await page.locator('#vkm-' + memory.id).evaluate((card) => { const box = card.getBoundingClientRect(); return box.top >= 0 && box.bottom <= window.innerHeight; }), true, 'the card is in view');

  // With the page already open on another project and tab: the keyboard picks
  // the artifact row, and the page moves to it.
  await page.evaluate((target) => { window.__vxKnowledgeOpen = target; window.dispatchEvent(new Event('vx-knowledge-open')); }, {projectId: alpha.id, kind: 'memory', id: 'none'});
  await page.getByRole('heading', {name: 'Alpha rule 0'}).waitFor();
  await open(); await search.fill('walrus-report'); await rows('Artifact').waitFor();
  assert.equal(await palette.getByRole('option').count(), 1);
  assert.equal(await rows('Artifact').getAttribute('aria-selected'), 'true');
  await search.press('Enter');
  assert.equal(await palette.count(), 0);
  await page.locator('article.vkm-found').filter({hasText: 'Field notes'}).waitFor();
  assert.equal(await page.locator('article.vkm-found').getAttribute('id'), 'vkm-' + artifact.id);
  assert.equal(await page.getByRole('heading', {name: 'Alpha rule 0'}).count(), 0);

  // A memory still waiting for review is found too, and opens the same way from another panel.
  await page.evaluate(() => window.__showPanel('other'));
  assert.equal(await page.getByTestId('project-memory').count(), 0);
  await open(); await search.fill('narwhal'); await rows('Knowledge').waitFor();
  await search.press('ArrowDown'); await search.press('ArrowUp'); await search.press('Enter');
  await page.locator('#vkm-' + proposed.id + '.vkm-found').waitFor();
  await page.locator('#vkm-' + proposed.id).getByRole('button', {name: 'Accept', exact: true}).waitFor();

  // The search route down: no row, no error on the page, the rest of the palette still works.
  searchFails = true;
  await open(); await search.fill('walrus'); await page.waitForTimeout(700);
  assert.equal(await rows('Knowledge').count(), 0); assert.equal(await rows('Artifact').count(), 0);
  await search.fill('Knowledge'); await rows('Panel').filter({hasText: 'Knowledge'}).waitFor();
  await search.press('Escape'); assert.equal(await palette.count(), 0);
  assert.deepEqual(errors, []);
  console.log('Knowledge rows of the palette passed in Chromium: found by text and by file name, shown as text, opened by click and by keyboard on the right project, tab and card, cleared with the query, quiet when the search is down.');
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
  await rm(temp, {recursive: true, force: true});
}
