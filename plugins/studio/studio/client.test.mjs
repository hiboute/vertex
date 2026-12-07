/**
 * Browser test of the Studio page (client.js) in Chromium: the real Host half
 * (index.js) against the fake Spark Console and ComfyUI (fake-console.mjs),
 * the page bundled with esbuild like workbench/client.test.mjs. The flow:
 * off -> Start and generate -> starting -> running -> gallery, the sidebar
 * mark, reuse, start image upload, feed view, delete, stop, and the console's
 * 409 shown on the waiting job as it wrote it.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, after } from 'node:test';
import { createFakeConsole, picture } from './fake-console.mjs';

const modules = process.env.DSH_TEST_MODULES || new URL('../../../node_modules', import.meta.url).pathname;
const require = createRequire(join(modules, 'test.js'));
const { build } = require('esbuild');
const { chromium } = require('playwright');

const dir = await mkdtemp(join(tmpdir(), 'studio-client-'));
const fakeConsole = await createFakeConsole({ state: 'off', startMs: 7000, stopMs: 400, jobMs: () => 1200 });
process.env.HOME = join(dir, 'home');
process.env.DSH_HOME = join(dir, 'dsh');
process.env.STUDIO_CONSOLE_URL = fakeConsole.base;
process.env.SPARK_CONSOLE_TOKEN = 'tok';
process.env.STUDIO_COMFY_URL = 'https://comfy.example.org/';
const { apply } = await import('./index.js');

const routes = new Map();
const effects = [];
await apply({
	effect: (fn) => effects.push(fn()),
	connection: { fetch: { register: (route) => routes.set(route.path, route) } },
	tools: { register: () => {} },
	get: () => undefined,
}, { pollMs: 60, stateTtlMs: 0, improve: async (preset, idea) => ({ prompt: `Detailed: ${idea} (${preset.id})`, model: 'spark', usedImage: false }) });

const client = await readFile(new URL('./client.js', import.meta.url), 'utf8');
const loader = `import React from 'react';import{createRoot}from'react-dom/client';
const dicts={};
window.__ModuleLoader__={load(def){def.factory((name)=>{if(name==='react')return React;throw Error(name)}).apply({
 effect(fn){fn()},
 locale:{register(ns,locale,dict){if(locale==='en')dicts[ns]=dict;return()=>{}},bind(ns){return(key,vars={})=>String(dicts[ns]?.[key]??key).replace(/\\{(\\w+)\\}/g,(_,k)=>vars[k]??'')}},
 slots:{inject(name,fn){return fn()},register(slot,Component){if(slot.name==='main')createRoot(document.getElementById('root')).render(React.createElement(Component,slot.inject()));return()=>{}}}})}};\n${client}`;
const bundle = (await build({ stdin: { contents: loader, resolveDir: dir }, bundle: true, write: false, format: 'iife', nodePaths: [modules], define: { 'process.env.NODE_ENV': '"production"' } })).outputFiles[0].text;

const server = createServer(async (req, res) => {
	try {
		if (req.url === '/') {
			res.setHeader('content-type', 'text/html');
			res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{--dsw-alias-label-primary:#0f1115;--dsw-alias-bg-base:#fff;--dsw-alias-label-secondary:#555;--dsw-alias-label-tertiary:#81858c;--dsw-alias-border-l2:#ddd;--dsw-alias-border-l3:#0000001f;--dsw-alias-state-business-primary:#4176e6;--dsw-alias-bg-module-platform:#f5f6f7}body{margin:0;display:flex}nav{width:240px}nav button{width:220px;display:flex}#root{height:100vh;flex:1}</style><nav aria-label="Global panels"><button aria-label="Studio">Studio</button></nav><div id="root"></div><script src="/client.js"></script>');
			return;
		}
		if (req.url === '/client.js') {
			res.setHeader('content-type', 'text/javascript');
			res.end(bundle);
			return;
		}
		const url = new URL(req.url, 'http://x');
		const route = routes.get(url.pathname);
		if (route) {
			const chunks = [];
			for await (const chunk of req) chunks.push(chunk);
			const request = new Request(new URL(req.url, 'http://127.0.0.1'), { method: req.method, headers: req.headers, body: req.method === 'POST' ? Buffer.concat(chunks) : undefined });
			const response = await route.fetch(request);
			res.writeHead(response.status, Object.fromEntries(response.headers));
			res.end(Buffer.from(await response.arrayBuffer()));
			return;
		}
		res.statusCode = 404;
		res.end('{}');
	} catch (error) {
		res.statusCode = 500;
		res.end(JSON.stringify({ error: error.message }));
	}
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

after(async () => {
	for (const dispose of effects) dispose?.();
	server.close();
	fakeConsole.close();
	await rm(dir, { recursive: true, force: true });
});

test('studio page: off, start and generate, progress, gallery, actions, stop, a refused start', async () => {
	const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox'] });
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: process.env.STUDIO_COMP_SHOT ? 2 : 1 });
		const errors = [];
		page.on('pageerror', (error) => errors.push(error.message));
		page.on('dialog', (dialog) => dialog.accept());
		await page.goto(origin);

		// Off: the card says what a start does, the row says Off.
		await page.getByText('The studio is off: the Sparks are serving chats').waitFor();
		await page.getByText(/Starts ComfyUI on node-1/).waitFor();
		await page.waitForFunction(() => document.querySelector('button[aria-label="Studio"]')?.getAttribute('data-studio-badge') === 'Off');
		// Full studio: greyed while ComfyUI is off.
		assert.equal(await page.getByRole('button', { name: 'Full studio' }).isDisabled(), true);

		// Tabs by what to make, a card per model, knobs from the chosen model.
		await page.getByRole('tab', { name: 'Video', exact: true }).click();
		await page.getByLabel('Length').waitFor();
		assert.equal(await page.locator('.sto-mc[aria-pressed=true]').getAttribute('data-preset'), 'video_fast');
		await page.locator('.sto-mc[data-preset=video_h3]').click();
		assert.equal(await page.locator('.sto-mc[aria-pressed=true]').getAttribute('data-preset'), 'video_h3');
		await page.getByRole('tab', { name: 'Image', exact: true }).click();
		assert.equal(await page.getByLabel('Length').count(), 0);
		await page.locator('.sto-mc[data-preset=image_best]').click();
		assert.equal(await page.getByLabel('Rewrite before render').count(), 0, 'FLUX has no rewriter');
		await page.locator('.sto-mc[data-preset=image_fast]').click();
		assert.equal(await page.locator('.sto-mc[data-preset=image_uncensored] .sto-badge--unc').count(), 1);
		// Prompt help: the rewriter on Auto by default, set Off for this job.
		assert.equal(await page.getByLabel('Rewrite before render').inputValue(), 'auto');
		await page.getByLabel('Rewrite before render').selectOption('off');
		// Improve prompt rewrites the box; Undo brings the idea back.
		await page.getByLabel('Prompt', { exact: true }).fill('A lighthouse at dusk');
		await page.getByRole('button', { name: 'Improve prompt' }).click();
		await page.waitForFunction(() => document.querySelector('textarea[aria-label=Prompt]').value.startsWith('Detailed'));
		assert.equal(await page.getByLabel('Prompt', { exact: true }).inputValue(), 'Detailed: A lighthouse at dusk (image_fast)');
		await page.getByRole('button', { name: 'Undo' }).click();
		assert.equal(await page.getByLabel('Prompt', { exact: true }).inputValue(), 'A lighthouse at dusk');
		await page.getByRole('button', { name: 'Start and generate' }).click();

		// Starting, then the job runs and lands in the gallery.
		await page.getByTestId('studio-starting').waitFor();
		await page.locator('[data-testid=studio-queue] [data-job]').first().waitFor();
		await page.locator('.sto-tile[data-entry]').first().waitFor({ timeout: 20_000 });
		await page.getByText('Studio ready on node-1').waitFor();
		// Full studio: the whole ComfyUI (STUDIO_COMFY_URL) in a new tab.
		const full = page.getByRole('link', { name: 'Full studio' });
		assert.equal(await full.getAttribute('href'), 'https://comfy.example.org/');
		assert.equal(await full.getAttribute('target'), '_blank');
		assert.equal(await full.getAttribute('rel'), 'noopener noreferrer');
		if (process.env.STUDIO_SHOT) await page.locator('.sto-head').screenshot({ path: process.env.STUDIO_SHOT });
		assert.equal(fakeConsole.fake.controls.filter((c) => c.action === 'studio_start').length, 1);
		await page.getByRole('tab', { name: 'Images 1' }).waitFor();
		const uiJob = await page.evaluate(async () => (await (await fetch('/api/studio/jobs')).json()).jobs[0].params);
		assert.deepEqual([uiJob.rewrite, uiJob.enhance], ['off', false], 'the rewriter choice reaches the job');
		if (process.env.STUDIO_COMP_SHOT) {
			// A picture of the composer with the pair ready (the fake console has no pair).
			await page.route('**/api/studio/state', async (route) => { const r = await route.fetch(); await route.fulfill({ response: r, json: { ...(await r.json()), pair: { state: 'ready', node: 'node-1' } } }); });
			await page.getByRole('tab', { name: 'Edit an image', exact: true }).click();
			await page.getByLabel('Rewrite before render').selectOption('auto');
			await page.getByLabel('Prompt', { exact: true }).fill('Place a birthday cake with lit candles on the table in front of the woman. Keep her, her pose and the café background unchanged.');
			await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
			await page.locator('.sto-badge--pair').first().waitFor({ timeout: 10_000 });
			await page.locator('.sto-comp').screenshot({ path: process.env.STUDIO_COMP_SHOT });
			await page.getByRole('tab', { name: 'Image', exact: true }).click();
			await page.getByRole('tab', { name: 'Video', exact: true }).click();
			await page.locator('.sto-comp').screenshot({ path: process.env.STUDIO_COMP_SHOT.replace(/\.png$/, '-video.png') });
			await page.getByRole('tab', { name: 'Image', exact: true }).click();
			await page.unroute('**/api/studio/state');
		}

		// Reuse settings fills the composer back (once the queue is gone and the gallery stops moving).
		await page.getByTestId('studio-queue').waitFor({ state: 'detached' });
		await page.getByLabel('Prompt', { exact: true }).fill('');
		await page.locator('.sto-tile[data-entry]').first().hover();
		await page.getByRole('button', { name: 'Reuse settings', exact: true }).first().click();
		await page.waitForFunction(() => document.querySelector('textarea[aria-label=Prompt]').value === 'A lighthouse at dusk', null, { timeout: 5000 });

		// A start image switches an image preset to the edit, and runs with it.
		await page.locator('input[type=file]').setInputFiles({ name: 'start.png', mimeType: 'image/png', buffer: picture('start', 64, 48) });
		await page.locator('.sto-slot--set img').waitFor();
		await page.getByRole('button', { name: /Edit an image/, pressed: true }).waitFor();
		await page.getByLabel('Prompt', { exact: true }).fill('Make it stormy');
		await page.getByRole('button', { name: 'Generate', exact: true }).click();
		await page.getByRole('tab', { name: 'Inputs 1' }).waitFor({ timeout: 20_000 });
		await page.getByRole('tab', { name: 'Images 2' }).waitFor({ timeout: 20_000 });
		// With the start image set, the Video tab means video from words: the image goes, the tab stays.
		await page.getByRole('tab', { name: 'Video from an image', exact: true }).click();
		assert.equal(await page.locator('.sto-mc[aria-pressed=true]').getAttribute('data-preset'), 'video_fast_from_image');
		await page.getByRole('tab', { name: 'Video', exact: true }).click();
		assert.equal(await page.getByRole('tab', { name: 'Video', exact: true }).getAttribute('aria-selected'), 'true');
		assert.equal(await page.locator('.sto-slot--set').count(), 0);
		assert.equal(await page.locator('.sto-mc[aria-pressed=true]').getAttribute('data-preset'), 'video_fast');

		// Feed view: each result under its prompt.
		await page.getByRole('button', { name: 'Feed' }).click();
		await page.locator('.sto-bub').filter({ hasText: 'Make it stormy' }).waitFor();
		await page.getByRole('button', { name: 'Grid' }).click();

		// Delete one result.
		await page.getByTestId('studio-queue').waitFor({ state: 'detached' });
		await page.locator('.sto-tile[data-entry]').first().hover();
		await page.getByRole('button', { name: 'Delete', exact: true }).first().click();
		await page.getByRole('tab', { name: 'Images 1' }).waitFor();

		// Stop, then a start the console refuses: its words on the waiting job.
		await page.getByRole('button', { name: 'Stop studio' }).click();
		await page.getByText('The studio is off: the Sparks are serving chats').waitFor({ timeout: 10_000 });
		fakeConsole.fake.refuseStart = { error: 'A model change is running on node-2: try again in about 4 min.' };
		await page.getByLabel('Prompt', { exact: true }).fill('Waits for the studio');
		await page.getByRole('button', { name: 'Start and generate' }).click();
		await page.getByText('A model change is running on node-2: try again in about 4 min.').waitFor({ timeout: 10_000 });
		await page.getByText('Waiting for the studio', { exact: true }).waitFor();
		await page.getByRole('button', { name: 'Cancel' }).first().click();
		await page.getByRole('button', { name: 'Retry' }).waitFor();
		await page.getByRole('button', { name: 'Clear finished' }).click();
		await page.getByTestId('studio-queue').waitFor({ state: 'detached' });

		// The test set tab: no run yet, and the button to start one.
		await page.getByRole('tab', { name: 'Test set' }).click();
		await page.getByText('No run yet.').waitFor();
		await page.getByRole('button', { name: 'Run the test set' }).waitFor();
		await page.getByRole('tab', { name: /^All/ }).click();

		// Phone width: two columns, the knobs that do not fit go under More.
		await page.setViewportSize({ width: 390, height: 844 });
		assert.equal(await page.locator('.sto-grid').evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length), 2);
		assert.deepEqual(errors, []);
	} finally {
		await browser.close();
	}
});
