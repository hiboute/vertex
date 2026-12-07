/** Chromium render test of the Voice page against a fake /api/voice-studio.
 * Needs esbuild, react, react-dom and puppeteer-core (repo node_modules, or
 * VOICE_TEST_NODE_PATH); CHROME_BIN defaults to /usr/bin/chromium.
 * SHOT_DIR=<dir> also saves screenshots. */
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const nodePaths = (process.env.VOICE_TEST_NODE_PATH || path.resolve('node_modules')).split(path.delimiter);
const load = (name) => require(require.resolve(name, { paths: nodePaths.map((dir) => path.dirname(dir)) }));
const { build } = load('esbuild');
const puppeteer = load('puppeteer-core');
const source = await fs.readFile(new URL('./client.js', import.meta.url), 'utf8');
const entry = `import React from 'react';import{createRoot}from'react-dom/client';
const root=createRoot(document.getElementById('app'));window.rows=[];
const ctx={slots:{inject:(_n,fn)=>fn(),register:(config,component)=>{if(config.name==='sidebar.panellist')window.rows.push(config.label());if(config.name==='main')root.render(React.createElement(component,{}));return()=>{};}}};
window.__ModuleLoader__={load:module=>module.factory(name=>{if(name==='react')return React;throw Error(name);}).apply(ctx)};
${source}`;
const built = await build({ stdin: { contents: entry, resolveDir: process.cwd() }, bundle: true, write: false, nodePaths, platform: 'browser', format: 'iife', define: { 'process.env.NODE_ENV': '"development"' } });

const now = new Date().toISOString();
const state = {
	voices: [
		{ id: 'p1', name: 'Charles-Henri', language: 'fr', type: 'cloned', engine: 'qwen', samples: 3, generations: 4, description: null, createdAt: now },
		{ id: 'p2', name: 'Bella', language: 'en', type: 'preset', engine: 'kokoro', samples: 0, generations: 1, description: 'Kokoro preset voice', createdAt: now },
		{ id: 'p3', name: 'Victoria', language: 'fr', type: 'cloned', engine: 'qwen', samples: 1, generations: 0, description: null, license: 'CC0-1.0', licenseReference: null, createdAt: now },
	],
	generations: [
		{ id: 'g0', voiceId: 'p1', voice: 'Charles-Henri', text: 'Le déploiement est en cours.', language: 'fr', engine: 'qwen', modelSize: '0.6B', status: 'generating', duration: null, createdAt: now },
		{ id: 'g1', voiceId: 'p1', voice: 'Charles-Henri', text: 'Salut, le déploiement est terminé.', language: 'fr', engine: 'qwen', modelSize: '0.6B', status: 'completed', duration: 7.2, createdAt: now },
		{ id: 'g2', voiceId: 'p2', voice: 'Bella', text: 'Tests passing. Ready to merge.', language: 'en', engine: 'kokoro', status: 'failed', error: 'model not downloaded', createdAt: now },
	],
	models: [{ name: 'kokoro', label: 'Kokoro 82M', downloaded: true, loaded: true, sizeMb: 330 }, { name: 'qwen-tts-0.6B', label: 'Qwen3-TTS 0.6B', downloaded: false, sizeMb: 1800 }],
	device: 'CPU',
	engines: ['qwen', 'kokoro', 'chatterbox'],
	languages: ['en', 'fr', 'de'],
	engineLanguages: { qwen: ['en', 'fr'], kokoro: ['en'], chatterbox: ['en', 'fr', 'de'] },
};
const translations = [];
const acts = [];
const samples = [];
let sampleFails = false;
let deleteFails = false;
const SCRIPT_FR = "Ce matin, je marche au bord de la rivière. Le soleil se lève et les oiseaux chantent dans les arbres. Je fais une pause près du pont pour écouter le bruit de l'eau. Tout est calme, et je prends le temps de profiter de ce moment.";
let heardText = 'Bonjour, ceci est ma voix.';
const transcribes = [];
let enabledAnswer = { enabled: true };
let voiceOff = false;
let powerReads = 0;
const powerCalls = [];
const power = { canStart: true, recipe: { id: 'voice-qwen4', node: 'node-2', label: 'Voice: Voicebox and Parakeet with Qwen4 35B-A3B FP8, node-2 (Voice page)', available: true, missing: [] }, voicebox: 'off', parakeet: 'ready', llm: { route: 'spark', node: 'node-1', label: 'Qwen3.8 Flash Next FP4, both Sparks', live: true }, job: null, busy: null };
const writes = [];
let writeAway = false;
const nowS = Date.now() / 1000;
const catalogCalls = [];
const catalogJobs = { jobs: [
	{ job_id: 'a'.repeat(16), kind: 'catalog', status: 'running', name: 'FR-Guillaume', catalog_name: 'Guillaume', language: 'fr', license: null, created_at: nowS - 40 },
	{ job_id: 'b'.repeat(16), kind: 'catalog', status: 'queued', name: 'EN-Narrator', catalog_name: 'Narrator', language: 'en', license: 'CC0-1.0', created_at: nowS - 20, position: 1, ahead: 1 },
	{ job_id: 'c'.repeat(16), kind: 'sample', status: 'done', name: 'Victoria', language: 'fr', license: 'CC0-1.0', created_at: nowS - 3600, finished_at: nowS - 3500, result: { profile_id: 'p1' } },
	{ job_id: 'd'.repeat(16), kind: 'catalog', status: 'failed', name: 'Jacques', language: 'fr', license: null, created_at: nowS - 7200, finished_at: nowS - 7100, error: 'Reference synthesis requires a paid API plan or available credits for this voice (HTTP 402)' },
	{ job_id: 'e'.repeat(16), kind: 'catalog', status: 'done', name: 'Old voice', language: 'fr', license: null, created_at: nowS - 3 * 86400, finished_at: nowS - 3 * 86400 },
], running: 1, queued: 1 };
const catalogVoices = [
	{ voice_id: 'ohItIVrXTBI80RrUECOD', name: 'Guillaume', category: 'professional', description: 'A warm French narrator', labels: { gender: 'male', accent: 'parisian', age: 'middle_aged' }, languages: ['fr'], preview: true },
	{ voice_id: 'b'.repeat(20), name: 'Narrator', category: 'premade', description: null, labels: { gender: 'female' }, languages: ['en', 'fr'], preview: false },
];
const server = http.createServer((req, res) => {
	const send = (v, s = 200) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
	if (req.url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(`<!doctype html><body style="margin:0;height:100vh"><div id=app style="height:100%"></div><script>${built.outputFiles[0].text}</script>`); }
	if (req.url === '/api/voice-studio/enabled') return send(enabledAnswer);
	if (req.url === '/api/voice-studio/write') { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { const body = JSON.parse(b); writes.push({ body, harness: req.headers['x-harness'] }); if (writeAway) send({ error: 'The Sparks\' language model is not loaded right now (LiteLLM answered 502): it is probably switching models. Try again in a few minutes.' }, 503); else send({ text: body.text ? 'Guten Abend und herzlich willkommen.' : 'Willkommen zu unserem Weinpodcast.', model: 'spark', language: body.language, length: body.length }); }); return; }
	if (req.url === '/api/voice-studio/translate') { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { const body = JSON.parse(b); translations.push({ body, harness: req.headers['x-harness'] }); send({ text: body.to === 'en' ? 'Hello everyone, here is my voice.' : 'Hallo zusammen.', model: 'spark', from: body.from, to: body.to }); }); return; }
	if (req.url.startsWith('/api/voice-studio/catalog/search?')) { const q = new URL(req.url, 'http://x').searchParams.get('q'); catalogCalls.push({ path: 'search', q }); return send(q === catalogVoices[0].voice_id ? { voices: [catalogVoices[0]], has_more: false, by_id: true } : { voices: catalogVoices, has_more: true, by_id: false }); }
	if (req.url.startsWith('/api/voice-studio/catalog/preview')) { res.writeHead(200, { 'content-type': 'audio/mpeg' }); return res.end(); }
	if (req.url === '/api/voice-studio/catalog/jobs') return send(catalogJobs);
	if (req.url === '/api/voice-studio/catalog/clone' || req.url === '/api/voice-studio/catalog/cancel') { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { const body = JSON.parse(b); catalogCalls.push({ path: req.url.split('/').pop(), body, harness: req.headers['x-harness'] }); send({ job: { job_id: 'f'.repeat(16), status: 'queued', name: body.name ?? '' } }, req.url.endsWith('clone') ? 202 : 200); }); return; }
	if (req.url === '/api/voice-studio/state') return voiceOff ? send({ error: 'The voice service is off on the Sparks. Voicebox is not answering (502).', off: true }, 503) : send(state);
	if (req.url === '/api/voice-studio/power') {
		if (req.method === 'POST') { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { powerCalls.push({ body: JSON.parse(b), harness: req.headers['x-harness'] }); power.job = { id: 'j1', state: 'running', title: 'Start Voice', detail: 'Starting media-voicebox on node-2', progress: null, started: Date.now() / 1000 - 5 }; send({ ok: true, job: 'j1' }, 202); }); return; }
		powerReads += 1;
		return send(power);
	}
	if (req.url.startsWith('/api/voice-studio/presets')) return send([{ voice_id: 'af_bella', name: 'Bella', language: 'en' }]);
	if (req.url === '/api/voice-studio/act') { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { const body = JSON.parse(b); acts.push({ body, harness: req.headers['x-harness'] }); if (deleteFails && body.action === 'voice.delete') send({ error: 'busy' }, 500); else send({ ok: true, voice: { id: 'p9' } }); }); return; }
	if (req.url.startsWith('/api/voice-studio/audio')) { res.writeHead(200, { 'content-type': 'audio/wav' }); return res.end(); }
	if (req.url.startsWith('/api/voice-studio/transcribe?')) { const parts = []; req.on('data', (c) => parts.push(c)); req.on('end', () => { const body = Buffer.concat(parts); transcribes.push({ url: req.url, type: req.headers['content-type'], head: body.subarray(0, 4).toString('latin1'), harness: req.headers['x-harness'] }); send({ text: heardText, duration: 2 }); }); return; }
	if (req.url.startsWith('/api/voice-studio/sample?')) { const parts = []; req.on('data', (c) => parts.push(c)); req.on('end', () => { const body = Buffer.concat(parts); samples.push({ url: req.url, type: req.headers['content-type'], head: body.subarray(0, 4).toString('latin1'), size: body.length }); if (sampleFails) send({ error: 'Format not recognised.' }, 502); else send({ sample: { id: 's1', text: 'x' } }); }); return; }
	send({ error: 'nope' }, 404);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/chromium', args: ['--no-sandbox', '--headless=new'] });
try {
	const page = await browser.newPage();
	await page.setViewport({ width: 1240, height: 860, deviceScaleFactor: process.env.SHOT_DIR ? 2 : 1 });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	await page.goto(`http://127.0.0.1:${server.address().port}/`);
	await page.waitForSelector('[data-testid="voice-studio-page"] .vvs-voice');
	assert.deepEqual(await page.evaluate(() => window.rows), ['Voice']);
	const text = await page.$eval('[data-testid="voice-studio-page"]', (el) => el.textContent);
	for (const want of ['Charles-Henri', 'Speak as Charles-Henri', 'Generating…', 'model not downloaded', 'Full studio']) assert.ok(text.includes(want), `page shows ${want}`);
	assert.equal(await page.$$eval('audio', (a) => a.length), 1);
	if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'voice-page.png') });
	await page.type('textarea[aria-label="Text to speak"]', 'Bonjour à tous');
	await page.$$eval('button', (bs) => bs.find((b) => b.textContent === 'Generate').click());
	await page.waitForFunction(() => true);
	await new Promise((r) => setTimeout(r, 300));
	const gen = acts.find((a) => a.body.action === 'generate');
	assert.equal(gen.body.voice, 'p1');
	assert.equal(gen.body.text, 'Bonjour à tous');
	assert.equal(gen.body.language, 'fr');
	assert.equal(gen.body.modelSize, '0.6B');
	assert.equal(gen.harness, '1');
	await page.$$eval('button', (bs) => bs.find((b) => b.textContent === '+ New voice').click());
	await page.waitForSelector('[role="dialog"]');
	if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'voice-new.png') });
	// A browser recording (webm/opus) goes to Voicebox as a WAV; a refused sample leaves no voice behind.
	const webm = new URL('./fixtures/recording.webm', import.meta.url).pathname; // 2 s of a 220 Hz tone, Opus in WebM
	await page.type('[role="dialog"] input:not([type])', 'CHR');
	await (await page.$('[role="dialog"] input[type="file"]')).uploadFile(webm);
	await page.waitForSelector('[role="dialog"] audio');
	// The text to read is shown; Parakeet runs by itself once the sample is ready, and words
	// that do not match the text read are flagged and kept as heard, for the person to fix.
	assert.equal(await page.$eval('[role="dialog"] [data-test="script"]', (el) => el.textContent), SCRIPT_FR);
	await page.waitForSelector('[role="dialog"] [data-test="mismatch"]');
	assert.match(await page.$eval('[role="dialog"] [data-test="mismatch"]', (el) => el.textContent), /2 % match\). Not heard: ce, matin, je, marche, au\./);
	assert.equal(await page.$eval('[role="dialog"] textarea', (el) => el.value), 'Bonjour, ceci est ma voix.');
	assert.deepEqual([transcribes[0].type, transcribes[0].head, transcribes[0].harness], ['audio/wav', 'RIFF', '1'], 'Parakeet gets the WAV');
	assert.match(transcribes[0].url, /language=fr/);
	sampleFails = true;
	await page.$$eval('[role="dialog"] button', (bs) => bs.find((b) => b.textContent === 'Clone voice').click());
	await page.waitForFunction(() => document.querySelector('[role="dialog"]').textContent.includes('the voice was not kept'));
	assert.equal(samples.length, 1);
	assert.deepEqual([samples[0].type, samples[0].head], ['audio/wav', 'RIFF'], 'the webm sample is sent as WAV');
	assert.ok(samples[0].size > 2 * 48000, 'two seconds of 16-bit mono');
	assert.match(samples[0].url, /name=recording\.wav/);
	assert.deepEqual(acts.filter((a) => ['voice.create', 'voice.delete'].includes(a.body.action)).map((a) => [a.body.action, a.body.voice ?? a.body.name]), [['voice.create', 'CHR'], ['voice.delete', 'p9']], 'the voice made before the refused sample is deleted');
	// If the empty voice cannot be removed, the dialog says so and the next try reuses it.
	deleteFails = true;
	await page.$$eval('[role="dialog"] button', (bs) => bs.find((b) => b.textContent === 'Clone voice').click());
	await page.waitForFunction(() => document.querySelector('[role="dialog"]').textContent.includes('could not be removed'));
	sampleFails = false; deleteFails = false;
	// Read as written (the model's own spelling and one misheard word): a match, and the text
	// read itself goes with the sample.
	heardText = SCRIPT_FR.replace('soleil', 'sole').replace(/,/g, '').toLowerCase();
	await page.$$eval('[role="dialog"] button', (bs) => bs.find((b) => b.textContent === 'Transcribe again').click());
	await page.waitForSelector('[role="dialog"] [data-test="match"]');
	assert.match(await page.$eval('[role="dialog"] [data-test="match"]', (el) => el.textContent), /98 % match/);
	assert.equal(await page.$eval('[role="dialog"] textarea', (el) => el.value), SCRIPT_FR);
	if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'voice-record-check.png') });
	await page.$$eval('[role="dialog"] button', (bs) => bs.find((b) => b.textContent === 'Clone voice').click());
	await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
	assert.equal(samples.length, 3);
	assert.equal(new URL(samples[2].url, 'http://x').searchParams.get('text'), SCRIPT_FR, 'the checked text goes with the sample');
	assert.equal(acts.filter((a) => a.body.action === 'voice.create').length, 2, 'the voice left by a failed cleanup is reused, not made again');
	await page.$$eval('button', (bs) => bs.find((b) => b.textContent === '+ New voice').click());
	await page.waitForSelector('[role="dialog"]');
	await page.$$eval('[role="dialog"] button', (bs) => bs.find((b) => b.textContent === 'Close').click());
	await page.$$eval('button', (bs) => bs.find((b) => b.textContent === 'Models').click());
	await page.waitForFunction(() => document.getElementById('app').textContent.includes('Qwen3-TTS 0.6B'));
	await page.setViewport({ width: 390, height: 844, deviceScaleFactor: process.env.SHOT_DIR ? 3 : 1 });
	if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'voice-phone.png') });
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, 'no horizontal scroll on a phone');
	assert.deepEqual(errors, []);
	console.log('ok - voice page renders, generates, opens the new-voice dialog and the models list');

	// The voice catalog: search (by id here), preview, an explicit license and a confirmation, then the queue.
	enabledAnswer = { enabled: true, voicebox: true, catalog: true };
	await page.setViewport({ width: 1240, height: 900, deviceScaleFactor: process.env.SHOT_DIR ? 2 : 1 });
	await page.goto(`http://127.0.0.1:${server.address().port}/`);
	await page.waitForSelector('[data-testid="voice-queue"]');
	const qtext = await page.$eval('[data-testid="voice-queue"]', (el) => el.textContent);
	for (const want of ['Voice creation queue', 'FR-Guillaume', 'Creating…', 'Waiting, 1 ahead of it', 'Created', 'Failed: Reference synthesis requires a paid API plan', 'from Guillaume']) assert.ok(qtext.includes(want), `queue shows ${want}`);
	assert.ok(!qtext.includes('Old voice'), 'jobs finished over a day ago are not listed');
	const vtext = await page.$eval('[data-testid="voice-studio-page"]', (el) => el.textContent);
	assert.ok(vtext.includes('License: CC0 1.0'), 'a voice shows its declared license');
	assert.ok(!vtext.includes('license declaration'), 'never the raw declaration');
	if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'voice-catalog-page.png') });
	await page.$$eval('[data-testid="voice-queue"] button', (bs) => bs.find((b) => b.textContent === 'Cancel').click());
	await page.waitForFunction(() => true);
	await new Promise((r) => setTimeout(r, 200));
	assert.deepEqual(catalogCalls.filter((c) => c.path === 'cancel').map((c) => [c.body.job, c.harness]), [['b'.repeat(16), '1']]);
	await page.$$eval('button', (bs) => bs.find((b) => b.textContent === 'Find a voice').click());
	await page.waitForSelector('[role="dialog"][aria-label="Find a voice"]');
	await page.type('input[aria-label="Search the catalog"]', 'guillaume');
	await page.keyboard.press('Enter');
	await page.waitForSelector('[data-testid="catalog-results"] .vvs-card');
	const results = await page.$eval('[data-testid="catalog-results"]', (el) => el.textContent);
	for (const want of ['Guillaume', 'professional', 'male', 'parisian', 'Français', 'ohItIVrXTBI80RrUECOD', 'Narrator', 'More voices match']) assert.ok(results.includes(want), `results show ${want}`);
	assert.equal(await page.$$eval('[data-testid="catalog-results"] audio', (a) => a.map((x) => x.getAttribute('src'))).then((s) => s[0]), '/api/voice-studio/catalog/preview?id=ohItIVrXTBI80RrUECOD');
	if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'voice-catalog-search.png') });
	await page.$eval('input[aria-label="Search the catalog"]', (el) => { el.select(); });
	await page.keyboard.type('ohItIVrXTBI80RrUECOD');
	assert.ok((await page.$eval('[role="dialog"]', (el) => el.textContent)).includes('Looks like a voice ID'));
	await page.keyboard.press('Enter');
	await page.waitForFunction(() => document.querySelectorAll('[data-testid="catalog-results"] .vvs-card').length === 1);
	assert.equal(catalogCalls.filter((c) => c.path.startsWith('search')).at(-1).q, 'ohItIVrXTBI80RrUECOD');
	await page.$$eval('[data-testid="catalog-results"] button', (bs) => bs.find((b) => b.textContent === 'Choose').click());
	await page.waitForSelector('select[aria-label="License"]');
	const create = () => page.$$eval('[role="dialog"] button', (bs) => bs.find((b) => b.textContent === 'Create voice').disabled);
	assert.equal(await create(), true, 'no license chosen: nothing to create');
	assert.equal(await page.$eval('select[aria-label="License"]', (el) => el.value), '', 'no license is preselected');
	assert.ok((await page.$eval('[role="dialog"] textarea', (el) => el.value)).startsWith('Ce matin'), 'a French script for a French voice');
	await page.select('select[aria-label="License"]', 'CC-BY-4.0');
	await page.click('[role="dialog"] .vvs-check input');
	assert.equal(await create(), true, 'CC BY needs a reference');
	await page.type('[role="dialog"] input[placeholder="https://…"]', 'https://example.org/terms');
	assert.equal(await create(), false);
	if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'voice-catalog-create.png') });
	await page.click('[role="dialog"] .vvs-check input');
	assert.equal(await create(), true, 'unconfirmed: nothing to create');
	await page.click('[role="dialog"] .vvs-check input');
	await page.$$eval('[role="dialog"] button', (bs) => bs.find((b) => b.textContent === 'Create voice').click());
	await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
	const clone = catalogCalls.find((c) => c.path === 'clone');
	assert.deepEqual(clone.body, { voice_id: 'ohItIVrXTBI80RrUECOD', catalog_name: 'Guillaume', name: 'Guillaume', language: 'fr', reference_text: clone.body.reference_text, license: 'CC-BY-4.0', license_reference: 'https://example.org/terms', confirm: true });
	assert.ok(clone.body.reference_text.length >= 40);
	assert.equal(clone.harness, '1');
	await page.setViewport({ width: 390, height: 844, deviceScaleFactor: process.env.SHOT_DIR ? 3 : 1 });
	await page.$$eval('button', (bs) => bs.find((b) => b.textContent === 'Find a voice').click());
	await page.waitForSelector('[role="dialog"][aria-label="Find a voice"]');
	await page.type('input[aria-label="Search the catalog"]', 'guillaume');
	await page.keyboard.press('Enter');
	await page.waitForSelector('[data-testid="catalog-results"] .vvs-card');
	if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'voice-catalog-phone.png') });
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, 'catalog: no horizontal scroll on a phone');
	assert.deepEqual(errors, []);
	console.log('ok - catalog: queue with cancel, search by words and by id, license and confirmation before a queued creation');

	// Translation: write in French, pick English, check the translation, then speak it.
	enabledAnswer = { enabled: true, voicebox: true, translate: true };
	await page.evaluate(() => { window.localStorage.removeItem('vvs.translate'); });
	await page.setViewport({ width: 1240, height: 900, deviceScaleFactor: process.env.SHOT_DIR ? 2 : 1 });
	await page.goto(`http://127.0.0.1:${server.address().port}/`);
	await page.waitForSelector('[data-testid="voice-translate"] input[type="checkbox"]');
	await page.click('[data-testid="voice-translate"] input[type="checkbox"]');
	await page.select('select[aria-label="Engine"]', 'chatterbox');
	await page.select('select[aria-label="Language"]', 'en');
	await page.type('textarea[aria-label="Text to speak"]', 'Salut à tous, voici ma voix.');
	const primary = () => page.evaluate(() => [...document.querySelectorAll('.vvs-card button.vvs-p')].map((b) => b.textContent).join('|'));
	assert.equal(await primary(), 'Translate to English', 'Generate becomes Translate while the text is not translated');
	const before = acts.length;
	await page.$$eval('.vvs-card button.vvs-p', (bs) => bs[0].click());
	await page.waitForSelector('textarea[aria-label="Translated text"]');
	assert.equal(acts.length, before, 'nothing is spoken before the translation is seen');
	assert.deepEqual(translations.at(-1).body, { text: 'Salut à tous, voici ma voix.', from: 'auto', to: 'en' });
	assert.equal(translations.at(-1).harness, '1');
	await page.$eval('textarea[aria-label="Translated text"]', (el) => el.focus());
	await page.keyboard.press('End');
	await page.keyboard.type(' Enjoy!');
	if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'voice-translate.png') });
	assert.equal(await primary(), 'Generate');
	await page.$$eval('.vvs-card button.vvs-p', (bs) => bs[0].click());
	await new Promise((r) => setTimeout(r, 300));
	const spoken = acts.at(-1);
	assert.deepEqual([spoken.body.action, spoken.body.text, spoken.body.language, spoken.body.engine], ['generate', 'Hello everyone, here is my voice. Enjoy!', 'en', 'chatterbox']);
	// Changing the spoken language asks for a new translation.
	await page.select('select[aria-label="Language"]', 'de');
	assert.equal(await primary(), 'Translate to Deutsch');
	assert.ok((await page.$eval('[data-testid="voice-translate"]', (el) => el.textContent)).includes('Language changed'));
	await page.setViewport({ width: 390, height: 844, deviceScaleFactor: process.env.SHOT_DIR ? 3 : 1 });
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, 'translate: no horizontal scroll on a phone');
	// The language list follows the engine.
	await page.setViewport({ width: 1240, height: 900, deviceScaleFactor: 1 });
	await page.select('select[aria-label="Engine"]', 'kokoro');
	assert.deepEqual(await page.$$eval('select[aria-label="Language"] option', (o) => o.map((x) => x.value)), ['en'], 'kokoro here speaks English only');
	assert.ok(!(await page.$('[role="tab"]')), 'one engine: no engine tabs');
	assert.ok(!(await page.evaluate(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Find a voice'))), 'no catalog: no Find a voice');
	assert.deepEqual(errors, []);
	console.log('ok - translation: translate first, edit, speak the translation; languages follow the engine');

	// Writer: a few words, the Sparks write the text in the spoken language into Text to speak.
	enabledAnswer = { enabled: true, voicebox: true, translate: true, write: true };
	await page.evaluate(() => { window.localStorage.setItem('vvs.translate', '1'); window.localStorage.removeItem('vvs.length'); });
	await page.goto(`http://127.0.0.1:${server.address().port}/`);
	await page.waitForSelector('[data-testid="voice-write"] button');
	await page.select('select[aria-label="Engine"]', 'chatterbox');
	await page.select('select[aria-label="Language"]', 'de');
	await page.$eval('[data-testid="voice-write"] button', (b) => b.click());
	await page.type('input[aria-label="What the text is about"]', 'Un accueil pour mon podcast sur le vin');
	await page.select('select[aria-label="Length"]', 'medium');
	writeAway = true;
	await page.$$eval('[data-testid="voice-write"] button', (bs) => bs.find((b) => b.textContent === 'Write').click());
	await page.waitForSelector('[data-testid="voice-write"] [role="alert"]');
	assert.match(await page.$eval('[data-testid="voice-write"] [role="alert"]', (el) => el.textContent), /not loaded right now/, 'the reason shows, not a raw proxy page');
	writeAway = false;
	await page.$$eval('[data-testid="voice-write"] button', (bs) => bs.find((b) => b.textContent === 'Write').click());
	await page.waitForFunction(() => document.querySelector('textarea[aria-label="Text to speak"]').value.length > 0);
	assert.equal(await page.$eval('textarea[aria-label="Text to speak"]', (el) => el.value), 'Willkommen zu unserem Weinpodcast.');
	assert.deepEqual(writes.at(-1).body, { prompt: 'Un accueil pour mon podcast sur le vin', language: 'de', length: 'medium', voice: 'Charles-Henri' });
	assert.equal(writes.at(-1).harness, '1');
	assert.equal(await primary(), 'Write a new text|Generate', 'written in the spoken language: nothing to translate');
	assert.equal(await page.$eval('textarea[aria-label="Translated text"]', (el) => el.value), 'Willkommen zu unserem Weinpodcast.');
	await page.$$eval('[data-testid="voice-write"] button', (bs) => bs.find((b) => b.textContent === 'Rewrite my text').click());
	await page.waitForFunction(() => document.querySelector('textarea[aria-label="Text to speak"]').value.startsWith('Guten Abend'));
	assert.equal(writes.at(-1).body.text, 'Willkommen zu unserem Weinpodcast.', 'a rewrite sends the current text');
	if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'voice-write.png') });
	const n = acts.length;
	await page.$$eval('.vvs-card button.vvs-p', (bs) => bs.find((b) => b.textContent === 'Generate').click());
	await new Promise((r) => setTimeout(r, 300));
	assert.equal(acts.length, n + 1);
	assert.deepEqual([acts.at(-1).body.text, acts.at(-1).body.language], ['Guten Abend und herzlich willkommen.', 'de']);
	await page.setViewport({ width: 390, height: 844, deviceScaleFactor: process.env.SHOT_DIR ? 3 : 1 });
	if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'voice-write-phone.png') });
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, 'writer: no horizontal scroll on a phone');
	assert.deepEqual(errors, []);
	console.log('ok - writer: writes in the spoken language into Text to speak, rewrites, says why when the Sparks are away');
	// Voicebox off (after a Switch planner drain): no raw proxy page, the Start card instead; Start
	// sends the voice recipe once, shows its progress, and the page opens by itself when Voicebox answers.
	voiceOff = true;
	enabledAnswer = { enabled: true, power: true };
	const offPage = await browser.newPage();
	await offPage.setViewport({ width: 1240, height: 860, deviceScaleFactor: process.env.SHOT_DIR ? 2 : 1 });
	offPage.on('pageerror', (e) => errors.push(e.message));
	await offPage.goto(`http://127.0.0.1:${server.address().port}/`);
	await offPage.waitForSelector('[data-testid="voice-start"]');
	const offText = await offPage.$eval('[data-testid="voice-studio-page"]', (el) => el.textContent);
	assert.ok(offText.includes('The voice service is off'));
	assert.ok(offText.includes('Loads Qwen4 35B-A3B FP8 on node-2 as route spark'));
	assert.ok(!/DOCTYPE|Voicebox is not answering \(502\)/.test(offText), 'no raw error');
	assert.equal(await offPage.$('[role="alert"]'), null);
	if (process.env.SHOT_DIR) await offPage.screenshot({ path: path.join(process.env.SHOT_DIR, 'voice-off.png') });
	await offPage.click('[data-testid="voice-start"]');
	await offPage.waitForFunction(() => document.getElementById('app').textContent.includes('Starting the voice service'));
	assert.deepEqual(powerCalls, [{ body: { action: 'start' }, harness: '1' }]);
	assert.equal(await offPage.$('[data-testid="voice-start"]'), null, 'no second Start while it starts');
	if (process.env.SHOT_DIR) await offPage.screenshot({ path: path.join(process.env.SHOT_DIR, 'voice-starting.png') });
	power.voicebox = 'ready';
	voiceOff = false;
	await offPage.waitForSelector('[data-testid="voice-studio-page"] .vvs-voice', { timeout: 15000 });
	assert.equal(await offPage.$('[data-testid="voice-off"]'), null);
	assert.ok(powerReads >= 2);
	await offPage.close();
	assert.deepEqual(errors, []);
	console.log('ok - voice service off: a Start card, not the proxy page; Start sends the recipe and the page opens when Voicebox answers');
} finally {
	await browser.close();
	server.close();
}
