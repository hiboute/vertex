import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSpeech, voiceConfig, audioType, multipart, waveSeconds, MAX_SPEAK_CHARS } from './speech.js';
import { startFakeLiteLLM, parseMultipart } from '../tests/fake-litellm.mjs';

test('the env names the models, with the Spark route and key by default', () => {
  assert.deepEqual(voiceConfig({ LITELLM_BASE_URL: 'http://litellm:4000/v1/', LITELLM_API_KEY: 'k' }), { base: 'http://litellm:4000/v1', key: 'k', stt: 'spark-stt', tts: 'spark-tts', voice: '', voices: ['af_heart', 'ff_siwis', 'am_michael', 'bf_emma'] });
  const own = voiceConfig({ LITELLM_BASE_URL: 'http://a/v1', LITELLM_API_KEY: 'k', VOICE_BASE_URL: 'http://b/v1', VOICE_API_KEY: 'v', VOICE_STT_MODEL: ' parakeet ', VOICE_TTS_MODEL: 'kokoro', VOICE_TTS_VOICE: 'ff_siwis', VOICE_TTS_VOICES: 'ff_siwis, bad voice!, af_heart' });
  assert.deepEqual(own, { base: 'http://b/v1', key: 'v', stt: 'parakeet', tts: 'kokoro', voice: 'ff_siwis', voices: ['ff_siwis', 'af_heart'] });
  assert.equal(voiceConfig({ VOICE_TTS_VOICE: 'a b' }).voice, '');
});

test('only audio a recorder or a person would send is accepted', () => {
  assert.deepEqual(audioType('audio/webm;codecs=opus'), { type: 'audio/webm', ext: 'webm' });
  assert.deepEqual(audioType('Audio/MP4'), { type: 'audio/mp4', ext: 'm4a' });
  assert.deepEqual(audioType('audio/wav'), { type: 'audio/wav', ext: 'wav' });
  for (const bad of ['', undefined, 'text/plain', 'application/octet-stream', 'audio/webm-evil', 'image/png']) assert.throws(() => audioType(bad), (error) => error.status === 415);
});

test('a multipart body carries the fields and the bytes of the file unchanged', () => {
  const data = Buffer.from([0, 1, 2, 13, 10, 45, 45, 255]);
  const form = multipart({ model: 'spark-stt', language: undefined, note: 'two\r\nlines' }, { name: 'rec"\r\n.webm', type: 'audio/webm', data }, 'BOUNDARY');
  assert.equal(form.contentType, 'multipart/form-data; boundary=BOUNDARY');
  const parsed = parseMultipart(form.contentType, form.body);
  assert.deepEqual(parsed.fields, { model: 'spark-stt', note: 'two lines' });
  assert.deepEqual(parsed.file, { field: 'file', name: 'rec___.webm', type: 'audio/webm', data });
  assert.ok(form.body.toString('latin1').endsWith('\r\n--BOUNDARY--\r\n'));
  assert.notEqual(multipart({}, { name: 'a', type: 'audio/wav', data }).contentType, multipart({}, { name: 'a', type: 'audio/wav', data }).contentType);
});

test('the length of a WAV recording is read from its header', () => {
  const wav = Buffer.alloc(44 + 32000 * 2);
  wav.write('RIFF', 0, 'latin1'); wav.write('WAVE', 8, 'latin1'); wav.writeUInt32LE(32000, 28);
  assert.equal(waveSeconds(wav), 2);
  assert.equal(waveSeconds(Buffer.from('not a wave file, something else entirely, long enough')), null);
});

test('capabilities follow the model list, are cached, and retry soon after a failure', async (t) => {
  const llm = await startFakeLiteLLM({ models: ['spark'] });
  t.after(() => llm.close());
  let at = 0;
  const speech = createSpeech({ env: { LITELLM_BASE_URL: llm.base, LITELLM_API_KEY: llm.key }, now: () => at });
  const count = () => llm.state.calls.filter((call) => call === 'GET /v1/models').length;
  assert.deepEqual(await speech.capabilities(), { stt: false, tts: false });
  llm.state.models = ['spark', 'spark-stt', 'spark-tts'];
  at = 60_000;
  assert.deepEqual(await speech.capabilities(), { stt: false, tts: false });
  assert.equal(count(), 1);
  // A few minutes later the models that went live are seen, with no restart.
  at = 181_000;
  assert.deepEqual(await speech.capabilities(), { stt: true, tts: true, voices: ['af_heart', 'ff_siwis', 'am_michael', 'bf_emma'] });
  llm.state.models = ['spark', 'spark-tts'];
  assert.equal((await speech.capabilities({ fresh: true })).stt, false);
  // LiteLLM down: everything off, asked again after half a minute.
  llm.state.status = 503; at += 181_000;
  assert.deepEqual(await speech.capabilities(), { stt: false, tts: false });
  const before = count();
  at += 10_000; await speech.capabilities(); assert.equal(count(), before);
  llm.state.status = 200; at += 31_000;
  assert.equal((await speech.capabilities()).tts, true);
  // Many pages asking at once share one request.
  at += 181_000; const again = count();
  await Promise.all([speech.capabilities(), speech.capabilities(), speech.capabilities()]);
  assert.equal(count(), again + 1);
});

test('without a route or with a wrong key nothing is on', async (t) => {
  assert.deepEqual(await createSpeech({ env: {}, fetchImpl: () => { throw new Error('no network expected'); } }).capabilities(), { stt: false, tts: false });
  const llm = await startFakeLiteLLM();
  t.after(() => llm.close());
  assert.deepEqual(await createSpeech({ env: { LITELLM_BASE_URL: llm.base, LITELLM_API_KEY: 'wrong' } }).capabilities(), { stt: false, tts: false });
});

test('transcribe and speak validate, time out and hide upstream text', async (t) => {
  const llm = await startFakeLiteLLM();
  t.after(() => llm.close());
  const speech = createSpeech({ env: { LITELLM_BASE_URL: llm.base, LITELLM_API_KEY: llm.key }, transcribeTimeoutMs: 1000, speakTimeoutMs: 1000 });
  assert.deepEqual(await speech.transcribe({ audio: Buffer.from('abc'), type: 'audio/ogg', language: 'auto' }), { text: 'bonjour tout le monde' });
  assert.equal(llm.state.transcriptions[0].fields.language, undefined);
  await assert.rejects(speech.transcribe({ audio: Buffer.alloc(0), type: 'audio/ogg' }), /empty/);
  await assert.rejects(speech.transcribe({ audio: Buffer.from('a'), type: 'audio/ogg', language: 'fr; x' }), /language/);
  await assert.rejects(speech.speak({ text: 'x'.repeat(MAX_SPEAK_CHARS + 1) }), (error) => error.status === 413);
  await assert.rejects(speech.speak({ text: 'Hello.', voice: 'bad voice' }), /voice/);
  await assert.rejects(speech.speak({ text: 'Hello.', format: 'exe' }), /format/);
  const audio = await speech.speak({ text: ' Hello. ', voice: 'af_heart', speed: 1.5, format: 'wav' });
  assert.equal(audio.type, 'audio/wav');
  await audio.body.cancel();
  assert.deepEqual(llm.state.speeches[0], { model: 'spark-tts', input: 'Hello.', voice: 'af_heart', response_format: 'wav', speed: 1.5 });
  llm.state.delayMs = 2500;
  await assert.rejects(speech.transcribe({ audio: Buffer.from('abc'), type: 'audio/ogg' }), (error) => error.status === 504 && /too long/.test(error.message));
  await assert.rejects(speech.speak({ text: 'Hello.' }), (error) => error.status === 504);
  llm.state.delayMs = 0; llm.state.status = 500;
  await assert.rejects(speech.transcribe({ audio: Buffer.from('abc'), type: 'audio/ogg' }), (error) => error.status === 502 && !/sk-secret|internal-host/.test(error.message));
});

test('the speak timeout bounds the first byte and a gap, never a stream that keeps arriving', async (t) => {
  const http = await import('node:http');
  // An upstream that sends its audio in pieces: `plan` is the wait before each one.
  let plan = [];
  const server = http.createServer(async (req, res) => {
    for await (const _ of req) { /* the request body */ }
    if (req.url.endsWith('/models')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'spark-tts' }] })); }
    res.writeHead(200, { 'content-type': 'audio/mpeg' }); res.flushHeaders();
    for (const [i, wait] of plan.entries()) { await new Promise((done) => setTimeout(done, wait)); if (res.destroyed) return; res.write(`piece${i};`); }
    res.end();
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => new Promise((done) => { server.closeAllConnections(); server.close(done); }));
  const speech = createSpeech({ env: { LITELLM_BASE_URL: `http://127.0.0.1:${server.address().port}/v1` }, speakTimeoutMs: 150, speakIdleMs: 150 });
  const whole = async (body) => { let text = ''; for await (const part of body) text += Buffer.from(part).toString(); return text; };
  // Eight pieces 60 ms apart: 480 ms in all, three times the timeout, and no gap near it.
  plan = Array(8).fill(60);
  assert.equal(await whole((await speech.speak({ text: 'A long answer.' })).body), 'piece0;piece1;piece2;piece3;piece4;piece5;piece6;piece7;');
  // A listener that reads slowly is not the voice model being slow.
  plan = [10, 10, 10];
  const slow = (await speech.speak({ text: 'Read slowly.' })).body.getReader();
  let read = '';
  for (;;) { const { done, value } = await slow.read(); if (done) break; read += Buffer.from(value).toString(); await new Promise((next) => setTimeout(next, 200)); }
  assert.equal(read, 'piece0;piece1;piece2;');
  // The headers came, the first byte does not: the first wait still ends it.
  plan = [600];
  const started = Date.now();
  await assert.rejects(whole((await speech.speak({ text: 'No first byte.' })).body), (error) => error.status === 504 && /stopped arriving/.test(error.message));
  assert.ok(Date.now() - started < 500, 'ended by the timeout, not by the upstream');
  // A gap in the middle ends it too, with the pieces before it delivered.
  plan = [10, 10, 600];
  const stalled = (await speech.speak({ text: 'A gap.' })).body.getReader();
  let got = '';
  await assert.rejects((async () => { for (;;) { const { done, value } = await stalled.read(); if (done) break; got += Buffer.from(value).toString(); } })(), (error) => error.status === 504);
  assert.equal(got, 'piece0;piece1;');
  // A page that leaves ends the stream as its own abort, not as a timeout.
  plan = [10, 600];
  const page = new AbortController();
  const left = (await speech.speak({ text: 'The page leaves.', signal: page.signal })).body.getReader();
  await left.read();
  setTimeout(() => page.abort(), 20);
  await assert.rejects(left.read(), (error) => error.name === 'AbortError' && !error.status);
});
