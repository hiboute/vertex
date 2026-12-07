// node voice-studio/test.mjs: the Host half's checks and Voicebox client,
// against a fake Voicebox.
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ACTIONS, passable, isOffAnswer, createVoicebox, enabled, findVoice, readLicense, generationBody, outputPath, profileBody, readState, waitFor, writeInside } from './index.js';
import { ENGINE_LANGUAGES, LANGUAGE_NAMES, cleanTranslation, translate, translateEnabled, translateInput } from './translate.js';
import { LENGTHS, cleanWritten, writeInput, writeMessages, writeText } from './write.js';
import { transcribeOnSparks, sttModel } from './stt.js';
import { DEFAULT_RECIPE, createPower, powerEnabled, powerView, recipeId } from './power.js';
import { LICENSES, catalogEnabled, cloneInput, createCatalog, registerCatalog } from './catalog.js';

let failed = 0;
const test = async (name, fn) => { try { await fn(); console.log(`ok - ${name}`); } catch (e) { failed++; console.log(`not ok - ${name}\n  ${e.stack}`); } };

const TOKEN = 'test-token-1234567890';
const seen = [];
const fake = http.createServer((req, res) => {
	let body = '';
	req.on('data', (c) => { body += c; });
	req.on('end', () => {
		seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, cookie: req.headers.cookie, type: req.headers['content-type'], body });
		if (req.headers.authorization !== `Bearer ${TOKEN}`) { res.writeHead(401); return res.end(); }
		const send = (v, s = 200) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
		if (req.url === '/profiles' && req.method === 'GET') return send([{ id: 'p1', name: 'Charles', language: 'fr', voice_type: 'cloned', default_engine: 'qwen', sample_count: 1, generation_count: 2, created_at: '2026-11-11T00:00:00Z' }]);
		if (req.url === '/profiles' && req.method === 'POST') return send({ id: 'p2', ...JSON.parse(body), sample_count: 0, created_at: 'x' });
		if (req.url.startsWith('/history?')) return send({ items: [{ id: 'g1', profile_id: 'p1', profile_name: 'Charles', text: 'Salut', language: 'fr', status: 'completed', duration: 1.5, created_at: '2026-11-22T04:39:27.689981' }], total: 1 });
		if (req.url === '/history/g1') return send({ id: 'g1', status: 'completed', duration: 1.5, engine: 'qwen' });
		if (req.url === '/history/gbad') return send({ id: 'gbad', status: 'failed', error: 'boom' });
		if (req.url === '/models/status') return send({ models: [{ model_name: 'kokoro', display_name: 'Kokoro', downloaded: true }] });
		if (req.url === '/health') return send({ status: 'healthy', gpu_available: false });
		if (req.url === '/generate' && req.method === 'POST') return send({ id: 'g1', profile_id: 'p1', text: 'x', language: 'fr', status: 'generating', created_at: 'x' });
		if (req.url === '/audio/g1') { res.writeHead(200, { 'content-type': 'audio/wav' }); return res.end('RIFFdata'); }
		if (req.url === '/') return send({ message: 'voicebox' });
		send({ detail: 'Not found' }, 404);
	});
});
await new Promise((r) => fake.listen(0, '127.0.0.1', r));
const env = { VOICEBOX_URL: `http://127.0.0.1:${fake.address().port}/`, VOICEBOX_TOKEN: TOKEN };
const vb = createVoicebox(env);

await test('enabled needs both variables', () => {
	assert.equal(enabled({}), false);
	assert.equal(enabled({ VOICEBOX_URL: 'x' }), false);
	assert.equal(enabled(env), true);
});

await test('state: voices, generations, models, device', async () => {
	const s = await readState(vb);
	assert.equal(s.voices[0].name, 'Charles');
	assert.equal(s.voices[0].samples, 1);
	assert.equal(s.generations[0].voice, 'Charles');
	assert.equal(s.generations[0].createdAt, '2026-11-22T04:39:27.689981Z', 'a zone-less Voicebox time is UTC');
	assert.equal(s.voices[0].createdAt, '2026-11-11T00:00:00Z');
	assert.equal(s.models[0].downloaded, true);
	assert.equal(s.device, 'CPU');
	assert.ok(seen.every((r) => r.auth === `Bearer ${TOKEN}`));
});

await test('a wrong token reads as a harness error, not a sign-in', async () => {
	const bad = createVoicebox({ ...env, VOICEBOX_TOKEN: 'nope' });
	await assert.rejects(bad.get('/profiles'), (e) => e.status === 502);
});

await test('generation body is validated', () => {
	assert.deepEqual(generationBody({ voice: 'p1', text: ' hi ', language: 'fr', engine: 'qwen', modelSize: '0.6B' }), { profile_id: 'p1', text: 'hi', language: 'fr', engine: 'qwen', model_size: '0.6B' });
	assert.equal(generationBody({ voice: 'p1', text: 'hi', language: 'xx' }).language, 'en');
	assert.throws(() => generationBody({ voice: '../x', text: 'hi' }));
	assert.throws(() => generationBody({ voice: 'p1', text: '   ' }));
	assert.throws(() => generationBody({ voice: 'p1', text: 'hi', engine: 'rm -rf' }));
	assert.throws(() => generationBody({ voice: 'p1', text: 'hi', modelSize: '70B' }));
});

await test('profile bodies for cloned, preset and designed voices', () => {
	assert.equal(profileBody({ name: 'A', voiceType: 'cloned', defaultEngine: 'chatterbox' }).default_engine, 'chatterbox');
	const p = profileBody({ name: 'B', voiceType: 'preset', presetEngine: 'kokoro', presetVoice: 'af_bella' });
	assert.equal(p.preset_voice_id, 'af_bella');
	assert.equal(p.default_engine, 'kokoro');
	assert.throws(() => profileBody({ name: 'C', voiceType: 'preset', presetEngine: 'qwen' }));
	assert.equal(profileBody({ name: 'D', voiceType: 'designed', designPrompt: 'warm' }).default_engine, 'qwen_voice_design');
	assert.throws(() => profileBody({ name: '', voiceType: 'cloned' }));
});

await test('actions: only the listed ones, own properties only', async () => {
	assert.equal(Object.hasOwn(ACTIONS, 'constructor'), false);
	const r = await ACTIONS['voice.create'](vb, { name: 'New', voiceType: 'cloned' });
	assert.equal(r.voice.id, 'p2');
	await assert.rejects(ACTIONS['model.download'](vb, { model: '../../etc' }));
});

await test('voices resolve by id or name, case-insensitive', () => {
	const voices = [{ id: 'p1', name: 'Charles' }];
	assert.equal(findVoice(voices, 'charles').id, 'p1');
	assert.equal(findVoice(voices, 'p1').id, 'p1');
	assert.equal(findVoice(voices, 'Bob'), null);
});

await test('generation wait: done, failed', async () => {
	assert.equal((await waitFor(vb, 'g1', { sleep: async () => {} })).status, 'completed');
	await assert.rejects(waitFor(vb, 'gbad', { sleep: async () => {} }), /failed: boom/);
});

await test('voice_generate writes inside the working directory only', () => {
	assert.match(outputPath('/w', undefined, 'Charles Henri'), /^\/w\/audio\/charles-henri-.*\.wav$/);
	assert.equal(outputPath('/w', 'notes/hello', 'x'), '/w/notes/hello.wav');
	assert.throws(() => outputPath('/w', '../etc/passwd', 'x'));
	assert.throws(() => outputPath('/w', '/etc/x.wav', 'x'));
});

await test('voice_generate does not follow a symlink out of the working directory', async () => {
	const root = mkdtempSync(join(tmpdir(), 'vbcwd-'));
	const chat = join(root, 'chat'); const other = join(root, 'other');
	mkdirSync(chat); mkdirSync(other);
	writeFileSync(join(other, 'existing.wav'), 'keep');
	symlinkSync(other, join(chat, 'audio'));
	await assert.rejects(writeInside(chat, outputPath(chat, 'audio/existing.wav', 'x'), Buffer.from('new')), /inside the working directory/);
	symlinkSync(join(other, 'existing.wav'), join(chat, 'link.wav'));
	await assert.rejects(writeInside(chat, outputPath(chat, 'link.wav', 'x'), Buffer.from('new')), /regular file/);
	assert.equal(readFileSync(join(other, 'existing.wav'), 'utf8'), 'keep');
	const ok = await writeInside(chat, outputPath(chat, 'out/a.wav', 'x'), Buffer.from('RIFF'));
	assert.equal(readFileSync(ok, 'utf8'), 'RIFF');
});

// The full studio behind Vertex Server (/__voicebox/) is a part of the server, tested there.

// Catalog: a fake Voicebox MCP (its /api/* harness routes).
const MKEY = 'harness-mcp-key-123';
const mseen = [];
const VID = 'ohItIVrXTBI80RrUECOD';
const mcp = http.createServer((req, res) => {
	let body = '';
	req.on('data', (c) => { body += c; });
	req.on('end', () => {
		mseen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body });
		const send = (v, s = 200) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
		if (req.headers.authorization !== `Bearer ${MKEY}`) return send({ error: 'unauthorized' }, 401);
		if (req.url.startsWith('/api/catalog/search?')) {
			const q = new URL(req.url, 'http://x').searchParams.get('q');
			if (q === 'boom') return send({ error: 'Search voice catalog: upstream returned HTTP 500' }, 400);
			return send({ voices: [{ voice_id: VID, name: 'Guillaume', category: 'professional', description: null, labels: { gender: 'male' }, languages: ['fr'], preview: true }], has_more: false, by_id: q === VID });
		}
		if (req.url === `/api/catalog/preview?id=${VID}`) { res.writeHead(200, { 'content-type': 'audio/mpeg' }); return res.end('ID3preview'); }
		if (req.url === '/api/clone' && req.method === 'POST') return send({ job: { job_id: 'a'.repeat(16), status: 'queued', position: 1, ahead: 1, name: JSON.parse(body).name } }, 202);
		if (req.url === '/api/clone/jobs') return send({ jobs: [{ job_id: 'a'.repeat(16), status: 'running', name: 'FR-Guillaume' }], running: 1, queued: 0 });
		if (req.url === `/api/clone/jobs/${'b'.repeat(16)}/cancel`) return send({ error: 'Only a waiting job can be cancelled; this one is running' }, 400);
		if (req.url === `/api/clone/jobs/${'a'.repeat(16)}/cancel`) return send({ job: { job_id: 'a'.repeat(16), status: 'cancelled' } });
		send({ error: 'not found' }, 404);
	});
});
await new Promise((r) => mcp.listen(0, '127.0.0.1', r));
const menv = { VOICEBOX_MCP_URL: `http://127.0.0.1:${mcp.address().port}/`, VOICEBOX_MCP_KEY: MKEY };
const routes = {};
const fakeRoute = (path, methods, handler) => { routes[`${methods[0]} ${path}`] = async (url, init = {}) => {
	const request = new Request(`http://harness${url}`, init);
	try { return await handler(request, new URL(request.url).searchParams); } catch (error) { return new Response(JSON.stringify({ error: error.message }), { status: error.status ?? 502 }); }
}; };
const jsonResponse = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
registerCatalog({ route: fakeRoute, json: jsonResponse, catalog: createCatalog(menv) });
const registerCatalogFor = (env) => {
	const own = {};
	registerCatalog({ route: (path, methods, handler) => { own[`${methods[0]} ${path}`] = handler; }, json: jsonResponse, catalog: createCatalog(env) });
	return async (url) => { const request = new Request(`http://harness${url}`); try { return await own['GET /api/voice-studio/catalog/search'](request, new URL(request.url).searchParams); } catch (error) { return new Response(JSON.stringify({ error: error.message }), { status: error.status ?? 502 }); } };
};
const CLONE = { voice_id: VID, catalog_name: 'Guillaume', name: 'FR-Guillaume', language: 'fr', reference_text: 'Ce matin, je marche au bord de la rivière et les oiseaux chantent.', license: 'unknown', confirm: true };

await test('catalog: on only with the MCP address and key', () => {
	assert.equal(catalogEnabled({}), false);
	assert.equal(catalogEnabled({ VOICEBOX_MCP_URL: 'x' }), false);
	assert.equal(catalogEnabled(menv), true);
	assert.deepEqual(LICENSES, ['unknown', 'CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'explicit-permission', 'other']);
});

await test('catalog: search by words or by id, the key on every call, errors passed on', async () => {
	const words = await (await routes['GET /api/voice-studio/catalog/search']('/api/voice-studio/catalog/search?q=Guillaume')).json();
	assert.equal(words.voices[0].voice_id, VID);
	assert.equal(words.by_id, false);
	const byId = await (await routes['GET /api/voice-studio/catalog/search'](`/api/voice-studio/catalog/search?q=${VID}&limit=99`)).json();
	assert.equal(byId.by_id, true);
	assert.match(mseen.at(-1).url, /limit=20/, 'the limit is capped');
	assert.ok(mseen.every((r) => r.auth === `Bearer ${MKEY}`));
	const empty = await routes['GET /api/voice-studio/catalog/search']('/api/voice-studio/catalog/search?q=%20');
	assert.equal(empty.status, 400);
	const boom = await routes['GET /api/voice-studio/catalog/search']('/api/voice-studio/catalog/search?q=boom');
	assert.equal(boom.status, 400);
	assert.match((await boom.json()).error, /upstream returned HTTP 500/);
	const wrongKey = registerCatalogFor({ ...menv, VOICEBOX_MCP_KEY: 'nope' });
	const refused = await wrongKey('/api/voice-studio/catalog/search?q=x');
	assert.equal(refused.status, 502);
	assert.match((await refused.json()).error, /VOICEBOX_MCP_KEY/);
	const away = registerCatalogFor({ VOICEBOX_MCP_URL: 'http://127.0.0.1:9', VOICEBOX_MCP_KEY: 'k' });
	assert.match((await (await away('/api/voice-studio/catalog/search?q=x')).json()).error, /not answering/);
});

await test('catalog: the preview streams as audio', async () => {
	const r = await routes['GET /api/voice-studio/catalog/preview'](`/api/voice-studio/catalog/preview?id=${VID}`);
	assert.equal(r.status, 200);
	assert.equal(r.headers.get('content-type'), 'audio/mpeg');
	assert.equal(await r.text(), 'ID3preview');
	assert.equal((await routes['GET /api/voice-studio/catalog/preview']('/api/voice-studio/catalog/preview?id=../x')).status, 400);
});

await test('catalog: a clone needs a confirmation, a license and a reference when the license is not unknown', async () => {
	assert.throws(() => cloneInput({ ...CLONE, confirm: false }), /Confirm/);
	assert.throws(() => cloneInput({ ...CLONE, confirm: 'yes' }), /Confirm/);
	assert.throws(() => cloneInput({ ...CLONE, license: undefined }), /license/);
	assert.throws(() => cloneInput({ ...CLONE, license: 'CC-BY-4.0' }), /link or a reference/);
	assert.throws(() => cloneInput({ ...CLONE, reference_text: 'Bonjour.' }), /40 to 500/);
	assert.throws(() => cloneInput({ ...CLONE, voice_id: 'short' }), /catalog voice/);
	assert.throws(() => cloneInput({ ...CLONE, name: ' ' }), /name/);
	assert.throws(() => cloneInput({ ...CLONE, language: 'french' }), /language/);
	assert.deepEqual(cloneInput({ ...CLONE, license: 'CC-BY-4.0', license_reference: ' https://example.org ', extra: 1 }), { voice_id: VID, name: 'FR-Guillaume', language: 'fr', reference_text: CLONE.reference_text, license: 'CC-BY-4.0', license_reference: 'https://example.org', confirm: true, catalog_name: 'Guillaume' });
	const before = mseen.length;
	const refused = await routes['POST /api/voice-studio/catalog/clone']('/api/voice-studio/catalog/clone', { method: 'POST', body: JSON.stringify({ ...CLONE, confirm: false }) });
	assert.equal(refused.status, 400);
	assert.equal(mseen.length, before, 'nothing reaches the MCP without a confirmation');
	const queued = await routes['POST /api/voice-studio/catalog/clone']('/api/voice-studio/catalog/clone', { method: 'POST', body: JSON.stringify(CLONE) });
	assert.equal(queued.status, 202);
	assert.deepEqual((await queued.json()).job, { job_id: 'a'.repeat(16), status: 'queued', position: 1, ahead: 1, name: 'FR-Guillaume' });
	assert.deepEqual(JSON.parse(mseen.at(-1).body).confirm, true);
});

await test('catalog: the queue and cancelling a waiting job', async () => {
	const jobs = await (await routes['GET /api/voice-studio/catalog/jobs']('/api/voice-studio/catalog/jobs')).json();
	assert.equal(jobs.running, 1);
	const ok = await routes['POST /api/voice-studio/catalog/cancel']('/api/voice-studio/catalog/cancel', { method: 'POST', body: JSON.stringify({ job: 'a'.repeat(16) }) });
	assert.equal((await ok.json()).job.status, 'cancelled');
	const running = await routes['POST /api/voice-studio/catalog/cancel']('/api/voice-studio/catalog/cancel', { method: 'POST', body: JSON.stringify({ job: 'b'.repeat(16) }) });
	assert.equal(running.status, 400);
	assert.match((await running.json()).error, /Only a waiting job/);
	assert.equal((await routes['POST /api/voice-studio/catalog/cancel']('/api/voice-studio/catalog/cancel', { method: 'POST', body: JSON.stringify({ job: '../x' }) })).status, 400);
});

await test('a voice cloned through the MCP shows its declared license, not the raw description', () => {
	assert.deepEqual(readLicense('Voicebox MCP license declaration: {"license": "CC-BY-4.0", "license_reference": "https://x"}'), { license: 'CC-BY-4.0', licenseReference: 'https://x' });
	assert.deepEqual(readLicense('Voicebox MCP license declaration: {"license": null, "license_reference": null}'), { license: 'unknown', licenseReference: null });
	assert.equal(readLicense('My own voice'), null);
	assert.equal(readLicense('Voicebox MCP license declaration: {broken'), null);
});

await test('translate: checks the input, sends the Sparks model the text and target, cleans the answer', async () => {
	assert.equal(translateEnabled({}), false);
	assert.equal(translateEnabled({ LITELLM_API_KEY: 'k' }), false, 'no default gateway');
	assert.equal(translateEnabled({ LITELLM_API_KEY: 'k', LITELLM_BASE_URL: 'http://llm/v1' }), true);
	assert.throws(() => translateInput({ text: ' ', to: 'en' }), /Type the text/);
	assert.throws(() => translateInput({ text: 'x', to: 'xx' }), /spoken language/);
	assert.throws(() => translateInput({ text: 'x', to: 'en', from: 'klingon' }), /source language/);
	assert.throws(() => translateInput({ text: 'x'.repeat(6001), to: 'en' }), /6000/);
	assert.deepEqual(translateInput({ text: ' Salut ', to: 'de' }), { text: 'Salut', from: 'auto', to: 'de' });
	const calls = [];
	const fetchImpl = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return new Response(JSON.stringify({ choices: [{ message: { content: '<think>fr to en</think>Translation: "Hello everyone."' } }] }), { status: 200 }); };
	const r = await translate({ text: 'Salut tout le monde.', from: 'fr', to: 'en' }, { env: { LITELLM_API_KEY: 'k', LITELLM_BASE_URL: 'http://llm/v1/' }, fetch: fetchImpl });
	assert.deepEqual(r, { text: 'Hello everyone.', model: 'spark', from: 'fr', to: 'en' });
	assert.equal(calls[0].url, 'http://llm/v1/chat/completions');
	assert.equal(calls[0].init.headers.authorization, 'Bearer k');
	assert.equal(calls[0].body.model, 'spark', 'the Sparks model, never a cloud one');
	assert.equal(calls[0].body.reasoning_effort, 'low');
	const picky = [];
	const refusesEffort = async (_u, init) => { const b = JSON.parse(init.body); picky.push(b); return b.reasoning_effort ? new Response('unknown field', { status: 400 }) : new Response(JSON.stringify({ choices: [{ message: { content: 'Hallo.' } }] }), { status: 200 }); };
	assert.equal((await translate({ text: 'Salut.', to: 'de' }, { env: { LITELLM_API_KEY: 'k', LITELLM_BASE_URL: 'http://llm/v1' }, fetch: refusesEffort })).text, 'Hallo.');
	assert.deepEqual(picky.map((b) => b.reasoning_effort ?? null), ['low', null], 'a gateway that refuses the effort gets the plain request');
	assert.match(calls[0].body.messages[0].content, /from French into English/);
	assert.equal(calls[0].body.messages[1].content, 'Salut tout le monde.');
	await assert.rejects(translate({ text: 'x', to: 'en' }, { env: {} }), /LITELLM_API_KEY/);
	const away = async () => new Response('down', { status: 503 });
	await assert.rejects(translate({ text: 'x', to: 'en' }, { env: { LITELLM_API_KEY: 'k', LITELLM_BASE_URL: 'http://llm/v1' }, fetch: away }), (e) => e.status === 503 && /not loaded right now/.test(e.message));
	const empty = async () => new Response(JSON.stringify({ choices: [{ message: { content: '<think>…</think>' } }] }), { status: 200 });
	await assert.rejects(translate({ text: 'x', to: 'en' }, { env: { LITELLM_API_KEY: 'k', LITELLM_BASE_URL: 'http://llm/v1' }, fetch: empty }), /empty translation/);
	assert.equal(cleanTranslation('Bonjour.\n\n\n\nÇa va ?'), 'Bonjour.\n\nÇa va ?', 'paragraphs stay');
	assert.equal(cleanTranslation('<think>still thinking about'), '', 'an unclosed thinking block is never speakable');
	const cut = async () => new Response(JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: 'Hello every' } }] }), { status: 200 });
	await assert.rejects(translate({ text: 'Salut tout le monde', to: 'en' }, { env: { LITELLM_API_KEY: 'k', LITELLM_BASE_URL: 'http://llm/v1' }, fetch: cut }), /cut short/);
	assert.equal(cleanTranslation('« Il a dit « oui » hier »'), '« Il a dit « oui » hier »', 'inner quotes keep the outer ones');
	for (const [engine, langs] of Object.entries(ENGINE_LANGUAGES)) for (const l of langs) assert.ok(LANGUAGE_NAMES[l], `${engine}: ${l} has a name`);
	assert.equal(ENGINE_LANGUAGES.reverb, undefined);
});

await test('transcribe: Parakeet on the Sparks (LiteLLM spark-stt), not Voicebox', async () => {
	const calls = [];
	const fetchImpl = async (url, init) => {
		const form = init.body;
		const file = form.get('file');
		calls.push({ url, auth: init.headers.authorization, model: form.get('model'), language: form.get('language'), format: form.get('response_format'), name: file.name, type: file.type, size: file.size });
		return new Response(JSON.stringify({ text: ' Ce matin, je marche. ' }), { status: 200 });
	};
	const wav = Buffer.from('RIFF....WAVEfmt ');
	const r = await transcribeOnSparks({ audio: wav, type: 'audio/wav', name: 'sample.wav', language: 'fr' }, { env: { LITELLM_API_KEY: 'k', LITELLM_BASE_URL: 'http://llm/v1/' }, fetch: fetchImpl });
	assert.deepEqual(r, { text: 'Ce matin, je marche.', model: 'spark-stt' });
	assert.deepEqual(calls[0], { url: 'http://llm/v1/audio/transcriptions', auth: 'Bearer k', model: 'spark-stt', language: 'fr', format: 'json', name: 'sample.wav', type: 'audio/wav', size: wav.length });
	assert.equal(sttModel({ VOICE_STT_MODEL: 'spark-stt-qwen' }), 'spark-stt-qwen');
	await assert.rejects(transcribeOnSparks({ audio: wav }, { env: {} }), /LITELLM_API_KEY/);
	const away = async () => new Response('down', { status: 503 });
	await assert.rejects(transcribeOnSparks({ audio: wav }, { env: { LITELLM_API_KEY: 'k', LITELLM_BASE_URL: 'http://llm/v1' }, fetch: away }), /not answering right now/);
});

await test('write: a text to speak by the Sparks, in the spoken language and at the length asked', async () => {
	assert.throws(() => writeInput({ prompt: ' ', language: 'fr' }), /what the text should be about/);
	assert.throws(() => writeInput({ prompt: 'x', language: 'xx' }), /spoken language/);
	assert.throws(() => writeInput({ prompt: 'x', language: 'fr', length: 'epic' }), /short, medium or long/);
	assert.throws(() => writeInput({ prompt: 'x'.repeat(2001), language: 'fr' }), /2000/);
	assert.deepEqual(writeInput({ prompt: ' A welcome ', language: 'de' }), { prompt: 'A welcome', language: 'de', length: 'short', voice: '', text: '' });
	const m = writeMessages({ prompt: 'Un accueil chaleureux', language: 'de', length: 'medium', voice: 'Chr2', text: '' });
	assert.match(m[0].content, /Write in German/);
	assert.match(m[0].content, /about 120 words/);
	assert.match(m[0].content, /voice called Chr2/);
	assert.equal(m[1].content, 'Un accueil chaleureux');
	assert.match(writeMessages({ prompt: 'plus court', language: 'fr', length: 'short', voice: '', text: 'Bonjour à tous.' })[1].content, /Rewrite this text as follows: plus court[\s\S]*Bonjour à tous\./);
	const calls = [];
	const fetchImpl = async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return new Response(JSON.stringify({ choices: [{ message: { content: '<think>plan</think>Voici le texte :\n"Willkommen bei **uns**."' } }] }), { status: 200 }); };
	const r = await writeText({ prompt: 'welcome', language: 'de', length: 'long' }, { env: { LITELLM_API_KEY: 'k', LITELLM_BASE_URL: 'http://llm/v1' }, fetch: fetchImpl });
	assert.deepEqual(r, { text: 'Willkommen bei uns.', model: 'spark', language: 'de', length: 'long' });
	assert.equal(calls[0].url, 'http://llm/v1/chat/completions');
	assert.equal(calls[0].body.model, 'spark', 'the Sparks model, never a cloud one');
	assert.ok(calls[0].body.max_tokens >= 3000 + LENGTHS.long.words * 4);
	assert.equal(cleanWritten('# Title\n\nHallo.'), 'Hallo.');
	const away = async () => new Response('<html>502 Bad Gateway</html>', { status: 502 });
	await assert.rejects(writeText({ prompt: 'x', language: 'en' }, { env: { LITELLM_API_KEY: 'k', LITELLM_BASE_URL: 'http://llm/v1' }, fetch: away }), (e) => e.status === 503 && /not loaded right now/.test(e.message));
	const empty = async () => new Response(JSON.stringify({ choices: [{ message: { content: '<think>…' } }] }), { status: 200 });
	await assert.rejects(writeText({ prompt: 'x', language: 'en' }, { env: { LITELLM_API_KEY: 'k', LITELLM_BASE_URL: 'http://llm/v1' }, fetch: empty }), /empty text/);
});

await test('routes never answer 502 or 504, which Cloudflare swaps for its own page', async () => {
	assert.equal(passable(502), 503);
	assert.equal(passable(504), 503);
	assert.equal(passable(503), 503);
	assert.equal(passable(400), 400);
	assert.equal(passable(200), 200);
});

await test('a Voicebox that is off (an HTML page, a gateway error) is told apart from its own errors', async () => {
	assert.equal(isOffAnswer(502, '<!DOCTYPE html> <!--[if lt IE 7]> <html class="no-js ie6 oldie" lang="en-US">'), true);
	assert.equal(isOffAnswer(530, 'error code: 1033'), true);
	assert.equal(isOffAnswer(502, ''), true);
	assert.equal(isOffAnswer(503, '{"detail":"Model is loading"}'), false, 'Voicebox\'s own 503 is JSON');
	assert.equal(isOffAnswer(404, '{"detail":"Not found"}'), false);
	const html = http.createServer((_q, r) => { r.writeHead(502, { 'content-type': 'text/html' }); r.end('<!DOCTYPE html><html><body>Bad gateway</body></html>'); });
	await new Promise((r) => html.listen(0, '127.0.0.1', r));
	const off = createVoicebox({ VOICEBOX_URL: `http://127.0.0.1:${html.address().port}`, VOICEBOX_TOKEN: TOKEN });
	await assert.rejects(readState(off), (e) => e.off === true && e.status === 503 && /voice service is off/.test(e.message) && !/DOCTYPE/.test(e.message));
	html.close();
	const gone = createVoicebox({ VOICEBOX_URL: 'http://127.0.0.1:1', VOICEBOX_TOKEN: TOKEN });
	await assert.rejects(gone.get('/profiles'), (e) => e.off === true);
});

const CONTROL = {
	enabled: true,
	presets: [
		{ id: 'voice-voicebox', kind: 'service', state: 'off' },
		{ id: 'voice-parakeet', kind: 'service', state: 'ready' },
		{ id: 'voice-qwen4', label: 'Voice: Voicebox and Parakeet with Qwen4 35B-A3B FP8, node-2 (Voice page)', nodes: ['node-2'], route: 'spark', available: true, missing: [] },
	],
	jobs: [
		{ id: 'old', kind: 'preset', state: 'failed', ref: { preset: 'voice-qwen4' }, title: 'Start', detail: 'boom', started: 10, finished: 20 },
		{ id: 'j1', kind: 'preset', state: 'running', ref: { preset: 'voice-qwen4', node: 'node-2' }, title: 'Start Voice', detail: 'Loading weights', progress: 0.4, started: 100, nodes: ['node-2'] },
		{ id: 'dl', kind: 'download', state: 'running', nodes: ['node-2'], title: 'Download' },
	],
	routes: { routes: [{ name: 'spark', node: 'node-1', label: 'Qwen3.8 Flash Next FP4, both Sparks', live: true }] },
};

await test('power: the console\'s state as the Voice page shows it', () => {
	const v = powerView(CONTROL, 'voice-qwen4');
	assert.equal(v.canStart, true);
	assert.equal(v.voicebox, 'off');
	assert.equal(v.parakeet, 'ready');
	assert.deepEqual(v.job, { id: 'j1', state: 'running', title: 'Start Voice', detail: 'Loading weights', progress: 0.4, started: 100, finished: null });
	assert.equal(v.busy, null, 'a download does not hold the Spark');
	assert.equal(v.llm.label, 'Qwen3.8 Flash Next FP4, both Sparks');
	const busy = powerView({ ...CONTROL, jobs: [{ id: 's', kind: 'preset', state: 'running', nodes: ['node-1', 'node-2'], title: 'Switch planner', ref: { preset: 'dsv41' } }] }, 'voice-qwen4');
	assert.equal(busy.busy.title, 'Switch planner');
	const none = powerView({ presets: [] }, 'voice-qwen4');
	assert.equal(none.canStart, false);
	assert.equal(none.voicebox, 'unknown');
	assert.equal(recipeId({}), DEFAULT_RECIPE);
	assert.equal(recipeId({ VOICE_RECIPE: 'voice-other' }), 'voice-other');
	assert.equal(recipeId({ VOICE_RECIPE: 'bad id;' }), DEFAULT_RECIPE);
	assert.equal(powerEnabled({ SPARK_CONSOLE_URL: 'x' }), false);
	assert.equal(powerEnabled({ SPARK_CONSOLE_URL: 'x', SPARK_CONSOLE_TOKEN: 't' }), true);
});

await test('power: Start sends the recipe to the console with the token, never a browser\'s', async () => {
	const calls = [];
	const fetchImpl = async (url, init) => {
		calls.push({ url, method: init.method ?? 'GET', auth: init.headers.authorization, cf: init.headers['cf-access-client-id'], body: init.body });
		if ((init.method ?? 'GET') === 'GET') return new Response(JSON.stringify(CONTROL), { status: 200 });
		return new Response(JSON.stringify({ ok: true, job: 'j2' }), { status: 202 });
	};
	const power = createPower({ env: { SPARK_CONSOLE_URL: 'https://console.example/', SPARK_CONSOLE_TOKEN: 'sw', SPARK_CONSOLE_ACCESS_ID: 'id', SPARK_CONSOLE_ACCESS_SECRET: 'sec' }, fetchImpl });
	assert.equal((await power.state()).job.id, 'j1');
	assert.deepEqual(await power.start(), { status: 202, data: { ok: true, job: 'j2' } });
	assert.deepEqual(calls.map((c) => [c.url, c.method, c.auth, c.cf]), [['https://console.example/api/control', 'GET', 'Bearer sw', 'id'], ['https://console.example/api/control', 'POST', 'Bearer sw', 'id']]);
	assert.deepEqual(JSON.parse(calls[1].body), { action: 'preset', preset: 'voice-qwen4' });
	const access = createPower({ env: { SPARK_CONSOLE_URL: 'https://c', SPARK_CONSOLE_TOKEN: 'sw' }, fetchImpl: async () => new Response('<html>cloudflareaccess login</html>', { status: 302 }) });
	await assert.rejects(access.state(), /Cloudflare Access did not let the harness through/);
});

mcp.close();
fake.close();
if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log('all passed');
