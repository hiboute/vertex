import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { apply, createProvider, answerText, spoken, PROVIDER } from './index.js';
import { createSpeech } from './lib/speech.js';
import { startFakeLiteLLM } from './fake-litellm.mjs';
import { withSessionQuery } from '../tests/fake-session-query.mjs';

const wave = (seconds) => { const b = Buffer.alloc(44 + 32000 * seconds); b.write('RIFF', 0, 'latin1'); b.write('WAVE', 8, 'latin1'); b.writeUInt32LE(32000, 28); return b; };

test('the provider is ready only while LiteLLM lists the model, and says when that changes', async (t) => {
  const llm = await startFakeLiteLLM({ models: ['spark'] });
  t.after(() => llm.close());
  const provider = createProvider({ speech: createSpeech({ env: { LITELLM_BASE_URL: llm.base, LITELLM_API_KEY: llm.key } }) });
  assert.equal(provider.info.id, PROVIDER); assert.equal(provider.info.location, 'cloud'); assert.ok(provider.info.languages.includes('auto'));
  let changes = 0;
  const stop = provider.preparation.subscribe(() => { changes += 1; });
  assert.equal(provider.preparation.snapshot().phase, 'checking');
  assert.equal(await provider.refresh(), false);
  assert.deepEqual(provider.preparation.snapshot(), { phase: 'unprepared' });
  llm.state.models.push('spark-stt');
  assert.equal(await provider.refresh(true), true);
  assert.deepEqual(provider.preparation.snapshot(), { phase: 'ready' });
  await provider.refresh(true);
  assert.equal(changes, 2);
  stop();

  // dsh hands over a 16 kHz mono WAV; it goes on as a wav file.
  const bytes = wave(3);
  const result = await provider.transcribe({ audio: new Uint8Array(bytes), language: 'fr' }, new AbortController().signal);
  assert.equal(result.text, 'bonjour tout le monde'); assert.equal(result.audioSeconds, 3); assert.ok(result.inferenceSeconds >= 0);
  const form = llm.state.transcriptions[0];
  assert.deepEqual(form.fields, { model: 'spark-stt', response_format: 'json', language: 'fr' });
  assert.equal(form.file.name, 'recording.wav'); assert.equal(form.file.data.length, bytes.length);
  const gone = new AbortController(); gone.abort();
  await assert.rejects(provider.transcribe({ audio: new Uint8Array(bytes), language: 'auto' }, gone.signal));
});

const events = [
  { type: 'user/message', data: { content: [{ type: 'text', text: 'Question' }] } },
  { type: 'assistant/message', data: { message: { id: 'm1', content: [{ type: 'reasoning', text: 'private' }, { type: 'text', text: 'First **answer**.' }] } } },
  { type: 'assistant/message', data: { message: { id: 'm2', content: [{ type: 'tool-call' }] } } },
  { type: 'assistant/message', data: { message: { id: 'm3', content: [{ type: 'text', text: 'Voici la suite :\n```sh\nls\n```\nC\'est tout.' }] } } },
];

test('an answer is found by its message id, or is the last one with text', () => {
  assert.equal(answerText(events, 'm1'), 'First **answer**.');
  assert.equal(answerText(events, 'm2'), '');
  assert.equal(answerText(events, 'nope'), '');
  assert.match(answerText(events, ''), /^Voici la suite/);
  assert.equal(answerText([], ''), '');
  assert.deepEqual(spoken(answerText(events, 'm3')), { chunks: ["Voici la suite : Bloc de code omis. C'est tout."], language: 'fr' });
});

test('the plugin registers the provider and the answer route', async (t) => {
  const llm = await startFakeLiteLLM();
  t.after(() => llm.close());
  const routes = new Map(), registered = [], disposers = [];
  const ctx = {
    connection: { fetch: { register: (route) => routes.set(route.path, route) } },
    speechToText: { register: (provider) => { registered.push(provider); return async () => { registered.pop(); }; } },
    ...withSessionQuery({ inspect: async (sessionId) => { if (sessionId !== 's1') throw new Error('secret detail'); return { events }; } }),
    effect: (fn) => { disposers.push(fn()); },
    inject: (_names, fn) => fn(ctx),
  };
  apply(ctx, { speech: createSpeech({ env: { LITELLM_BASE_URL: llm.base, LITELLM_API_KEY: llm.key } }) });
  assert.equal(registered[0].info.id, 'spark');
  const ask = async (query) => { const response = await routes.get('/api/voice/answer').fetch(new Request('http://x/api/voice/answer' + query)); return { status: response.status, ...(await response.json()) }; };
  assert.deepEqual(await ask('?sessionId=s1&messageId=m1'), { status: 200, chunks: ['First answer.'], language: 'en' });
  assert.equal((await ask('?sessionId=s1')).language, 'fr');
  assert.equal((await ask('?sessionId=s1&messageId=m2')).status, 404);
  assert.equal((await ask('')).status, 400);
  const failed = await ask('?sessionId=other');
  assert.equal(failed.status, 500); assert.doesNotMatch(failed.error, /secret/);
  for (const dispose of disposers) await dispose();
  assert.equal(registered.length, 0);
});

test('the profile rows use the spark provider and never the local recognizer', () => {
  const patch = readFileSync(new URL('./cordis.patch.yml', import.meta.url), 'utf8').replace(/^#.*$/gm, '');
  assert.match(patch, /defaultProvider: spark/);
  assert.doesNotMatch(patch, /sensevoice/);
  for (const row of ['dsh-experimental-speech-to-text', 'dsh-experimental-api-speech-to-text', 'dsh-experimental-client-ui-voice-input', '@local/voice']) assert.ok(patch.includes(row), row);
});

async function loadClient() {
  const vm = await import('node:vm');
  let client;
  vm.runInNewContext(readFileSync(new URL('./client.js', import.meta.url), 'utf8'), { window: { __ModuleLoader__: { load: (definition) => { client = definition.factory(() => ({ createElement: () => null })); } } }, AbortController, Promise, Map, Set, Error });
  return client;
}
const tick = () => new Promise((done) => setTimeout(done, 5));

test('the player reads the pieces in order and fetches one piece ahead', async () => {
  const { createPlayer } = await loadClient();
  const fetched = [], played = [], finish = [];
  const player = createPlayer({
    fetchChunks: async () => ['one', 'two', 'three', 'four'],
    fetchAudio: async (text) => { fetched.push(text); return `audio:${text}`; },
    play: (source, done) => { played.push(source); finish.push(done); return () => {}; },
  });
  player.start('s/m', { sessionId: 's', messageId: 'm' });
  assert.equal(player.state.get().status, 'loading');
  await tick();
  assert.deepEqual(played, ['audio:one']);
  assert.deepEqual(fetched, ['one', 'two'], 'the next piece is made while the first plays');
  assert.deepEqual({ ...player.state.get() }, { key: 's/m', status: 'playing', index: 1, total: 4, error: '' });
  finish[0](); await tick();
  assert.deepEqual(played, ['audio:one', 'audio:two']); assert.deepEqual(fetched, ['one', 'two', 'three']);
  finish[1](); await tick(); finish[2](); await tick();
  assert.equal(player.state.get().index, 4);
  finish[3](); await tick();
  assert.deepEqual({ ...player.state.get() }, { key: null, status: 'idle', index: 0, total: 0, error: '' });
  assert.deepEqual(fetched, ['one', 'two', 'three', 'four']);
});

test('stop ends the reading at once, and a second press on the same answer is stop', async () => {
  const { createPlayer } = await loadClient();
  const played = [], halted = [], signals = [];
  const player = createPlayer({
    fetchChunks: async (_request, signal) => { signals.push(signal); return ['one', 'two', 'three']; },
    fetchAudio: async (text) => text,
    play: (source) => { played.push(source); return () => halted.push(source); },
  });
  player.toggle('a', {}); await tick();
  player.toggle('a', {}); await tick();
  assert.deepEqual(played, ['one']); assert.deepEqual(halted, ['one']);
  assert.equal(signals[0].aborted, true); assert.equal(player.state.get().status, 'idle');
  // Another answer takes over from the one being read.
  player.toggle('a', {}); await tick(); player.toggle('b', {}); await tick();
  assert.equal(player.state.get().key, 'b'); assert.deepEqual(halted, ['one', 'one']);
  player.stop();
});

test('the piece made ahead is freed when the reading stops, and a played piece is left to play', async () => {
  const { createPlayer } = await loadClient();
  const freed = [], played = [], finish = [], arrive = [];
  const make = (extra = {}) => createPlayer({
    fetchChunks: async () => ['one', 'two', 'three'],
    fetchAudio: async (text) => `audio:${text}`,
    play: (source, done) => { played.push(source); finish.push(done); return () => {}; },
    release: (source) => freed.push(source),
    ...extra,
  });
  // Stop while the first piece plays: the second was made ahead and is freed, the first is play's own.
  const player = make();
  player.start('a', {}); await tick();
  assert.deepEqual(played, ['audio:one']);
  player.stop(); await tick();
  assert.deepEqual(freed, ['audio:two']);
  // Another answer taking over frees it the same way.
  freed.length = 0; played.length = 0;
  player.start('a', {}); await tick(); player.start('b', {}); await tick();
  assert.deepEqual(freed, ['audio:two']);
  player.stop(); await tick();
  assert.deepEqual(freed, ['audio:two', 'audio:two']);
  // A piece that arrives after the stop is freed when it arrives.
  freed.length = 0; played.length = 0;
  const slow = make({ fetchAudio: (text) => (text === 'one' ? Promise.resolve('audio:one') : new Promise((done) => arrive.push(() => done(`audio:${text}`)))) });
  slow.start('a', {}); await tick();
  slow.stop(); await tick();
  assert.deepEqual(freed, []);
  arrive[0](); await tick();
  assert.deepEqual(freed, ['audio:two']);
  // Read to the end: every piece was played, none is freed here.
  freed.length = 0; played.length = 0; finish.length = 0;
  const whole = make();
  whole.start('a', {}); await tick();
  for (let i = 0; i < 3; i++) { finish[i](); await tick(); }
  assert.deepEqual(played, ['audio:one', 'audio:two', 'audio:three']);
  assert.equal(whole.state.get().status, 'idle');
  assert.deepEqual(freed, []);
  // A piece that fails to be made frees the one made before it that was never played.
  const failing = make({ fetchAudio: async (text) => { if (text === 'three') throw new Error('Reading aloud failed.'); return `audio:${text}`; } });
  finish.length = 0; played.length = 0;
  failing.start('a', {}); await tick();
  finish[0](); await tick();
  assert.deepEqual(played, ['audio:one', 'audio:two']);
  assert.deepEqual(freed, []);
  finish[1](); await tick();
  assert.match(failing.state.get().error, /Reading aloud failed/);
});

test('a failure stops the reading and says why in plain words', async () => {
  const { createPlayer } = await loadClient();
  const failing = createPlayer({ fetchChunks: async () => ['one'], fetchAudio: async () => { throw new Error('Reading aloud is not available yet.'); }, play: () => () => {} });
  failing.start('a', {}); await tick();
  assert.deepEqual({ ...failing.state.get() }, { key: null, status: 'idle', index: 0, total: 0, error: 'Reading aloud is not available yet.' });
  const empty = createPlayer({ fetchChunks: async () => [], fetchAudio: async () => '', play: () => () => {} });
  empty.start('a', {}); await tick();
  assert.match(empty.state.get().error, /nothing to read/);
  const blocked = createPlayer({ fetchChunks: async () => ['one'], fetchAudio: async () => 'x', play: (_s, _done, fail) => { fail(Object.assign(new Error('play() failed'), { name: 'NotAllowedError' })); return () => {}; } });
  blocked.start('a', {}); await tick();
  assert.match(blocked.state.get().error, /browser blocked the sound/);
});

test('the microphone that asks for a setup is hidden by a rule of its own', async () => {
  const { HIDE_MIC } = await loadClient();
  assert.match(HIDE_MIC, /_triggerAnchor.*aria-haspopup="dialog".*display:none/);
});
