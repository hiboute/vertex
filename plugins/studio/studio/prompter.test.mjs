/** Tests for the Studio prompt generator (prompter.js): `node --test prompter.test.mjs`. No network. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getPreset } from './presets.js';
import { cleanPrompt, describePicture, guideFor, HelperLoading, improveMessages, improvePrompt, modelLabel, promptModels } from './prompter.js';

const env = { LITELLM_BASE_URL: 'http://gw/v1/', LITELLM_API_KEY: 'k' };

function fakeFetch(answers) {
	const calls = [];
	const fn = async (url, init) => {
		const body = JSON.parse(init.body);
		calls.push({ url, body });
		const next = answers.shift();
		if (typeof next === 'number') return new Response('nope', { status: next });
		return new Response(JSON.stringify({ choices: [{ message: { content: next } }] }), { status: 200 });
	};
	fn.calls = calls;
	return fn;
}

test('each preset gets the guide of its kind', () => {
	assert.equal(guideFor(getPreset('image_fast')), 'image');
	assert.equal(guideFor(getPreset('image_edit')), 'edit');
	assert.equal(guideFor(getPreset('video_fast')), 'video');
	assert.equal(guideFor(getPreset('video_cinematic_from_image')), 'video_from_image');
	const [system] = improveMessages(getPreset('video_fast'), 'a perfume bottle');
	assert.match(system.content, /nobody speaks to the camera/);
	assert.match(system.content, /Quick video/);
});

test('cleanPrompt drops thinking, labels, quotes and line breaks', () => {
	assert.equal(cleanPrompt('<think>hmm</think>\nPrompt: "A red bottle\non marble."'), 'A red bottle on marble.');
	assert.equal(cleanPrompt('reasoning...</think> A cat.'), 'A cat.');
	assert.equal(cleanPrompt('**Prompt:** A dog.'), 'A dog.');
});

test('improvePrompt calls the gateway with the spark model and returns the clean prompt', async () => {
	const f = fakeFetch(['  "A detailed packshot."  ']);
	const out = await improvePrompt(getPreset('image_fast'), 'packshot', { env, fetch: f });
	assert.deepEqual(out, { prompt: 'A detailed packshot.', model: 'spark', usedImage: false });
	assert.equal(f.calls[0].url, 'http://gw/v1/chat/completions');
	assert.equal(f.calls[0].body.model, 'spark');
});

test('an image goes along, and a model that refuses it gets a text-only retry', async () => {
	const image = { bytes: Buffer.from('png'), mediaType: 'image/png' };
	const f = fakeFetch([400, 'Remove the couch.']);
	const out = await improvePrompt(getPreset('image_edit'), 'remove the couch', { env, fetch: f, image });
	assert.equal(out.usedImage, false);
	assert.equal(out.prompt, 'Remove the couch.');
	assert.ok(Array.isArray(f.calls[0].body.messages[1].content));
	assert.equal(typeof f.calls[1].body.messages[1].content, 'string');

	const g = fakeFetch(['Someone sits down.']);
	assert.equal((await improvePrompt(getPreset('video_fast_from_image'), 'sit', { env: { ...env, STUDIO_PROMPT_MODEL: 'qwen' }, fetch: g, image })).usedImage, true);
	assert.equal(g.calls[0].body.model, 'qwen');
	assert.match(g.calls[0].body.messages[1].content[1].image_url.url, /^data:image\/png;base64,/);
});

test('clear errors: no idea, no key, an empty answer, a server error', async () => {
	const p = getPreset('image_fast');
	await assert.rejects(improvePrompt(p, '  ', { env, fetch: fakeFetch([]) }), /Type an idea/);
	await assert.rejects(improvePrompt(p, 'x', { env: {}, fetch: fakeFetch([]) }), /LITELLM_API_KEY/);
	await assert.rejects(improvePrompt(p, 'x', { env, fetch: fakeFetch(['<think>only</think>']) }), /empty answer/);
	await assert.rejects(improvePrompt(p, 'x', { env, fetch: fakeFetch([500]) }), /answered 500/);
});

test('the Sparks model away: the second model writes the prompt, with its own key', async () => {
	const p = getPreset('image_fast');
	const both = { ...env, SECOND_MODEL: 'claude-opus-5-5', SECOND_MODEL_API_KEY: 'k2' };
	const seen = [];
	const f = async (url, init) => {
		const body = JSON.parse(init.body);
		seen.push({ model: body.model, auth: init.headers.authorization });
		if (body.model === 'spark') return new Response('no healthy deployments', { status: 503 });
		return new Response(JSON.stringify({ choices: [{ message: { content: 'A perfume packshot.' } }] }), { status: 200 });
	};
	const out = await improvePrompt(p, 'perfume', { env: both, fetch: f });
	assert.deepEqual(out, { prompt: 'A perfume packshot.', model: 'claude-opus-5-5', usedImage: false });
	assert.deepEqual(seen, [{ model: 'spark', auth: 'Bearer k' }, { model: 'claude-opus-5-5', auth: 'Bearer k2' }]);
	// An empty answer also goes to the second model; a 400 does not.
	assert.equal((await improvePrompt(p, 'x', { env: both, fetch: fakeFetch(['<think>only</think>', 'B.']) })).model, 'claude-opus-5-5');
	await assert.rejects(improvePrompt(p, 'x', { env: both, fetch: fakeFetch([400]) }), /answered 400/);
	// Both down: one message names both failures.
	await assert.rejects(improvePrompt(p, 'x', { env: both, fetch: fakeFetch([503, 500]) }), /answered 503.*backup model failed too.*answered 500/s);
});

test('the person picks the model: the second model alone, an unknown one refused', async () => {
	const p = getPreset('image_fast');
	const both = { ...env, SECOND_MODEL: 'claude-opus-5-5', SECOND_MODEL_API_KEY: 'k2' };
	assert.deepEqual(promptModels(both, { helpers: false }), [{ id: 'spark', label: 'Sparks LLM' }, { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' }]);
	assert.deepEqual(promptModels(env, { helpers: false }), [{ id: 'spark', label: 'Sparks LLM' }]);
	assert.deepEqual(promptModels(env).map((m) => m.id), ['spark', 'sparks:prompt-gemma', 'sparks:prompt-caption']);
	assert.deepEqual(promptModels({ ...env, STUDIO_PROMPT_HELPERS: 'off' }).map((m) => m.id), ['spark']);
	assert.equal(modelLabel('claude-sonnet-5'), 'Claude Sonnet 5');
	const f = fakeFetch(['Picked.']);
	assert.equal((await improvePrompt(p, 'x', { env: both, model: 'claude-opus-5-5', fetch: f })).model, 'claude-opus-5-5');
	assert.deepEqual(f.calls.map((c) => c.body.model), ['claude-opus-5-5']);
	assert.equal((await improvePrompt(p, 'x', { env: both, model: 'spark', fetch: fakeFetch(['S.']) })).model, 'spark');
	await assert.rejects(improvePrompt(p, 'x', { env: both, model: 'gpt-6', fetch: fakeFetch([]) }), /cannot use gpt-6/);
	await assert.rejects(improvePrompt(p, 'x', { env, model: 'claude-opus-5-5', fetch: fakeFetch([]) }), /cannot use/);
});

test('a slow Sparks model: the second model answers within the deadline', async () => {
	const both = { ...env, SECOND_MODEL: 'claude-opus-5-5', SECOND_MODEL_API_KEY: 'k2' };
	const f = (url, init) => {
		const body = JSON.parse(init.body);
		if (body.model === 'claude-opus-5-5') return Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: 'Fast.' } }] }), { status: 200 }));
		// The Sparks' model never answers; only the abort ends it.
		return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
	};
	// AbortSignal.timeout's timer does not hold the event loop open; this one does.
	const hold = setInterval(() => {}, 100);
	const started = Date.now();
	const out = await improvePrompt(getPreset('image_fast'), 'perfume', { env: both, fetch: f, timeoutMs: 2500 });
	assert.equal(out.model, 'claude-opus-5-5');
	assert.ok(Date.now() - started < 2500);
	// Without a backup the wait ends in words, not as a console timeout.
	await assert.rejects(improvePrompt(getPreset('image_fast'), 'x', { env, fetch: f, timeoutMs: 1200 }), (e) => /did not answer within 1 s/.test(e.message) && e.name !== 'TimeoutError');
	clearInterval(hold);
});

test('video guides: LTX order with a sound sentence, none for a silent model, i2v describes motion only', () => {
	const ltx = improveMessages(getPreset('video_fast'), 'perfume')[0].content;
	assert.match(ltx, /shot type and look/);
	assert.match(ltx, /one sentence of sound/);
	assert.doesNotMatch(ltx, /makes no sound/);
	assert.match(improveMessages(getPreset('video_cinematic'), 'perfume')[0].content, /makes no sound: leave out the sound sentence/);
	assert.match(improveMessages(getPreset('video_fast_from_image'), 'sit')[0].content, /Do not describe again what is already visible/);
});

function fakeHelper({ loading = false } = {}) {
	const calls = [];
	return {
		calls,
		async ensure(id) {
			calls.push(['ensure', id]);
			if (loading) throw new HelperLoading(`${id} is loading`);
		},
		async chat(id, body) {
			calls.push(['chat', id, body]);
			return { choices: [{ message: { content: '<think>x</think> "An explicit, detailed prompt."' } }] };
		},
	};
}

test('a Sparks helper writes the prompt alone, with the picture and the adult note', async () => {
	const helper = fakeHelper();
	const image = { bytes: Buffer.from('img'), mediaType: 'image/png' };
	const out = await improvePrompt(getPreset('image_edit'), 'make it sexier', { env, model: 'sparks:prompt-gemma', helperClient: helper, image, fetch: fakeFetch([]) });
	assert.deepEqual(out, { prompt: 'An explicit, detailed prompt.', model: 'sparks:prompt-gemma', usedImage: true });
	const [, id, body] = helper.calls[1];
	assert.equal(id, 'prompt-gemma');
	assert.match(body.messages[0].content, /private studio for adults/);
	assert.equal(body.messages[1].content[1].type, 'image_url');
	// the plain models never get the adult note
	const f = fakeFetch(['A.']);
	await improvePrompt(getPreset('image_fast'), 'x', { env, fetch: f });
	assert.doesNotMatch(f.calls[0].body.messages[0].content, /adults/);
	await assert.rejects(improvePrompt(getPreset('image_fast'), 'x', { env, model: 'sparks:prompt-gemma', helperClient: fakeHelper({ loading: true }) }), (e) => e.status === 202 && e.loading === true);
	await assert.rejects(improvePrompt(getPreset('image_fast'), 'x', { env, model: 'sparks:nope', helperClient: helper }), /cannot use sparks:nope/);
	await assert.rejects(improvePrompt(getPreset('image_fast'), 'x', { env, model: 'sparks:prompt-gemma' }), /need the Spark Console/);
	assert.equal(modelLabel('sparks:prompt-caption'), 'Qwen3-VL 8B NSFW Caption (Sparks, loads on demand)');
});

test('describePicture asks the caption model by default', async () => {
	const helper = fakeHelper();
	const image = { bytes: Buffer.from('img'), mediaType: 'image/jpeg' };
	const out = await describePicture(image, { env, helperClient: helper });
	assert.deepEqual(out, { prompt: 'An explicit, detailed prompt.', model: 'sparks:prompt-caption' });
	assert.equal(helper.calls[1][1], 'prompt-caption');
	await describePicture(image, { env, helperClient: helper, model: 'sparks:prompt-gemma', kind: 'video' });
	assert.match(helper.calls[3][2].messages[1].content[1].text, /start of a short video/);
	await assert.rejects(describePicture(null, { env, helperClient: helper }), /Add a picture/);
	await assert.rejects(describePicture(image, { env: { ...env, STUDIO_PROMPT_HELPERS: 'off' }, helperClient: helper }), /No picture model/);
});
