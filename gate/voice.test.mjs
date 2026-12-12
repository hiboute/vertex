import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createVoiceGate, createLimiter, cleanSettings, PATH } from './voice.mjs';
import { startFakeLiteLLM } from '../tests/fake-litellm.mjs';

const json = (res, status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
async function readBody(req, limit = 64 * 1024) {
  const parts = [];
  let size = 0;
  for await (const part of req) { size += part.length; if (size > limit) throw Object.assign(new Error('body too large'), { status: 413 }); parts.push(part); }
  return parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) : {};
}

/** The door behind a bare HTTP server, the way gate.mjs mounts it. */
async function rig(t, { models, env = {} } = {}) {
  const llm = await startFakeLiteLLM(models ? { models } : {});
  const dir = mkdtempSync(join(tmpdir(), 'voice-gate-'));
  const gate = createVoiceGate({ storagePath: join(dir, 'voice.json'), env: { LITELLM_BASE_URL: llm.base, LITELLM_API_KEY: llm.key, ...env } });
  const server = http.createServer((req, res) => gate.handle(req, res, { login: req.headers['x-test-login'] ?? 'ada' }, new URL(req.url, 'http://x').pathname, { json, readBody }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { server.closeAllConnections(); await new Promise((done) => server.close(done)); await llm.close(); rmSync(dir, { recursive: true, force: true }); });
  return { llm, gate, origin };
}

test('the door says what LiteLLM lists, and nothing is on without the models', async (t) => {
  const on = await rig(t);
  const state = await (await fetch(on.origin + PATH)).json();
  assert.equal(state.stt, true); assert.equal(state.tts, true);
  assert.deepEqual(state.voices, ['af_heart', 'ff_siwis', 'am_michael', 'bf_emma']);
  assert.deepEqual(state.settings, { autoRead: false, voice: 'auto', speed: 1 });
  assert.equal(JSON.stringify(state).includes(on.llm.key), false);
  // The list is remembered: a second look does not ask LiteLLM again.
  await fetch(on.origin + PATH);
  assert.equal(on.llm.state.calls.filter((call) => call === 'GET /v1/models').length, 1);

  const off = await rig(t, { models: ['spark'] });
  const none = await (await fetch(off.origin + PATH)).json();
  assert.equal(none.stt, false); assert.equal(none.tts, false); assert.equal(none.voices, undefined);
  const refused = await fetch(off.origin + PATH + '/transcribe', { method: 'POST', headers: { 'content-type': 'audio/webm' }, body: Buffer.from('abc') });
  assert.equal(refused.status, 503);
  assert.equal((await fetch(off.origin + PATH + '/speak', { method: 'POST', body: JSON.stringify({ text: 'Hello.' }) })).status, 503);
  assert.equal(off.llm.state.transcriptions.length, 0);
});

test('the model names come from the env', async (t) => {
  const { origin } = await rig(t, { models: ['whisper-x', 'spark-tts'], env: { VOICE_STT_MODEL: 'whisper-x', VOICE_TTS_MODEL: 'kokoro' } });
  const state = await (await fetch(origin + PATH)).json();
  assert.equal(state.stt, true); assert.equal(state.tts, false);
});

test('a recording goes to LiteLLM as multipart and its text comes back', async (t) => {
  const { origin, llm } = await rig(t);
  const audio = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 255, 13, 10, 45, 45]);
  const response = await fetch(origin + PATH + '/transcribe?language=fr', { method: 'POST', headers: { 'content-type': 'audio/webm;codecs=opus', 'x-audio-seconds': '12' }, body: audio });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { text: 'bonjour tout le monde' });
  const [form] = llm.state.transcriptions;
  assert.deepEqual(form.fields, { model: 'spark-stt', response_format: 'json', language: 'fr' });
  assert.equal(form.file.field, 'file'); assert.equal(form.file.name, 'recording.webm'); assert.equal(form.file.type, 'audio/webm');
  assert.deepEqual(form.file.data, audio);
});

test('a recording of the wrong kind, too long, too large or empty is refused before LiteLLM', async (t) => {
  const { origin, llm } = await rig(t);
  const send = (headers, body = Buffer.from('abc'), query = '') => fetch(origin + PATH + '/transcribe' + query, { method: 'POST', headers, body });
  assert.equal((await send({ 'content-type': 'application/json' })).status, 415);
  assert.equal((await send({ 'content-type': 'text/html' })).status, 415);
  assert.equal((await send({ 'content-type': 'audio/webm', 'x-audio-seconds': '900' })).status, 413);
  assert.equal((await send({ 'content-type': 'audio/webm' }, Buffer.alloc(0))).status, 400);
  assert.equal((await send({ 'content-type': 'audio/webm' }, Buffer.from('abc'), '?language=' + encodeURIComponent('fr"\r\nx: y'))).status, 400);
  const large = await send({ 'content-type': 'audio/webm' }, Buffer.alloc(25 * 1024 * 1024 + 1)).then((r) => r.status, () => 413);
  assert.equal(large, 413);
  assert.equal(llm.state.transcriptions.length, 0);
  assert.equal((await fetch(origin + PATH + '/transcribe')).status, 405);
});

test('text comes back as audio, in the voice of its language or the one chosen', async (t) => {
  const { origin, llm } = await rig(t);
  const speak = (body, login = 'ada') => fetch(origin + PATH + '/speak', { method: 'POST', headers: { 'x-test-login': login }, body: JSON.stringify(body) });
  const french = await speak({ text: 'Bonjour, voici la réponse que vous attendiez.' });
  assert.equal(french.status, 200); assert.equal(french.headers.get('content-type'), 'audio/mpeg');
  assert.equal(Buffer.from(await french.arrayBuffer()).toString(), 'ID3 fake audio bytes');
  assert.deepEqual(llm.state.speeches[0], { model: 'spark-tts', input: 'Bonjour, voici la réponse que vous attendiez.', voice: 'ff_siwis', response_format: 'mp3', speed: 1 });
  await (await speak({ text: 'Here is the answer you were waiting for.' })).arrayBuffer();
  assert.equal(llm.state.speeches[1].voice, 'af_heart');

  // A person's own voice and speed, kept for them alone.
  const set = await fetch(origin + PATH, { method: 'POST', headers: { 'x-test-login': 'bob' }, body: JSON.stringify({ action: 'set', voice: 'bf_emma', speed: 1.25, autoRead: true }) });
  assert.deepEqual((await set.json()).settings, { autoRead: true, voice: 'bf_emma', speed: 1.25 });
  await (await speak({ text: 'Bonjour à tous.' }, 'bob')).arrayBuffer();
  assert.equal(llm.state.speeches[2].voice, 'bf_emma'); assert.equal(llm.state.speeches[2].speed, 1.25);
  assert.equal((await (await fetch(origin + PATH)).json()).settings.voice, 'auto');
  assert.equal((await fetch(origin + PATH, { method: 'POST', body: JSON.stringify({ action: 'set', voice: 'someone' }) })).status, 400);

  assert.equal((await speak({ text: 'x'.repeat(4001) })).status, 413);
  assert.equal((await speak({ text: '   ' })).status, 400);
  assert.equal((await speak({})).status, 400);
  assert.equal((await speak({ text: 'Hello.', speed: 9 })).status, 400);
  assert.equal(llm.state.speeches.length, 3);
});

test('an upstream failure is a clean error with nothing of LiteLLM in it', async (t) => {
  const { origin, llm } = await rig(t);
  await fetch(origin + PATH);
  llm.state.status = 500;
  for (const response of [
    await fetch(origin + PATH + '/transcribe', { method: 'POST', headers: { 'content-type': 'audio/mp4' }, body: Buffer.from('abc') }),
    await fetch(origin + PATH + '/speak', { method: 'POST', body: JSON.stringify({ text: 'Hello.' }) }),
  ]) {
    assert.equal(response.status, 502);
    const text = await response.text();
    assert.doesNotMatch(text, /sk-secret|internal-host|test-key/);
    assert.match(JSON.parse(text).error, /answered 500/);
  }
});

test('one person cannot ask for many things at once, and others are not held back', async (t) => {
  const { origin, llm } = await rig(t);
  await fetch(origin + PATH);
  llm.state.delayMs = 150;
  const send = (login) => fetch(origin + PATH + '/transcribe', { method: 'POST', headers: { 'content-type': 'audio/webm', 'x-test-login': login }, body: Buffer.from('abc') }).then((r) => r.status);
  const statuses = await Promise.all([send('ada'), send('ada'), send('ada'), send('bob')]);
  assert.deepEqual(statuses.slice(0, 3).sort(), [200, 200, 429]);
  assert.equal(statuses[3], 200);
});

test('the limiter counts per minute and frees a place once', () => {
  let at = 0;
  const limiter = createLimiter({ concurrent: 1, perMinute: 2, now: () => at });
  const leave = limiter.enter('ada');
  assert.throws(() => limiter.enter('ada'), /previous request/);
  leave(); leave();
  limiter.enter('ada')();
  assert.throws(() => limiter.enter('ada'), /Too many/);
  at = 61_000;
  limiter.enter('ada')();
});

test('settings keep known fields and refuse bad values', () => {
  assert.deepEqual(cleanSettings({ autoRead: true, voice: 'auto', speed: 1.04, other: 1 }, ['a']), { autoRead: true, voice: 'auto', speed: 1.05 });
  assert.throws(() => cleanSettings({ autoRead: 'yes' }), /true or false/);
  assert.throws(() => cleanSettings({ speed: 3 }), /speed/);
  assert.throws(() => cleanSettings({ voice: 'b' }, ['a']), /not offered/);
});

test('a page that leaves while the audio is held back gives its place back', async () => {
  const { EventEmitter } = await import('node:events');
  const dir = mkdtempSync(join(tmpdir(), 'voice-gate-'));
  const speech = {
    config: { voice: 'af_heart', voices: ['af_heart'] },
    capabilities: async () => ({ stt: false, tts: true }),
    speak: async () => ({ type: 'audio/mpeg', body: (async function* () { yield Buffer.from('a'); yield Buffer.from('b'); })() }),
  };
  const gate = createVoiceGate({ storagePath: join(dir, 'voice.json'), env: {}, speech });
  try {
    // More readings than one person may have at once: each must end.
    for (let i = 0; i < 5; i++) {
      const res = new EventEmitter();
      let ended = false;
      Object.assign(res, { writeHead() {}, write() { setImmediate(() => res.emit('close')); return false; }, end() { ended = true; } });
      await gate.handle({ method: 'POST', headers: {}, url: PATH + '/speak' }, res, { login: 'ada' }, PATH + '/speak', { json: (r, status, value) => { throw new Error(`answered ${status}: ${JSON.stringify(value)}`); }, readBody: async () => ({ text: 'Hello there.' }) });
      assert.equal(ended, false);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

test('a reading whose page left before the audio was asked for gives its place back', async (t) => {
  const { origin, llm } = await rig(t);
  // LiteLLM is slow to list its models: the page gives up while the door still waits for the list.
  llm.state.delayMs = 250;
  for (let i = 0; i < 3; i++) {
    const gone = new AbortController();
    const asked = fetch(origin + PATH + '/speak', { method: 'POST', body: JSON.stringify({ text: 'Hello there.' }), signal: gone.signal }).catch(() => null);
    await pause(80); gone.abort(); await asked;
  }
  await pause(900);
  llm.state.delayMs = 0;
  const next = await fetch(origin + PATH + '/speak', { method: 'POST', body: JSON.stringify({ text: 'Hello again.' }) });
  assert.equal(next.status, 200);
  await next.arrayBuffer();
});

test('a dictation whose page left stops waiting for the speech model and gives its place back', async (t) => {
  const { origin, llm } = await rig(t);
  await fetch(origin + PATH);
  llm.state.delayMs = 3000; // a speech model that hangs
  const send = (signal) => fetch(origin + PATH + '/transcribe', { method: 'POST', headers: { 'content-type': 'audio/webm' }, body: Buffer.from('abc'), signal });
  for (let i = 0; i < 2; i++) {
    const gone = new AbortController();
    const asked = send(gone.signal).catch(() => null);
    await pause(120); gone.abort(); await asked;
  }
  await pause(150);
  llm.state.delayMs = 0;
  const next = await send();
  assert.equal(next.status, 200);
  assert.deepEqual(await next.json(), { text: 'bonjour tout le monde' });
});

test('the length a page says is bounded at five minutes, with a few seconds of grace', async (t) => {
  const { origin, llm } = await rig(t);
  const send = (seconds) => fetch(origin + PATH + '/transcribe', { method: 'POST', headers: { 'content-type': 'audio/webm', ...(seconds === undefined ? {} : { 'x-audio-seconds': seconds }) }, body: Buffer.from('abc') }).then((r) => r.status);
  assert.equal(await send('0'), 200);
  assert.equal(await send('300'), 200);
  assert.equal(await send('305'), 200);
  assert.equal(await send(undefined), 200, 'a page that says nothing is held to the bytes only');
  for (const bad of ['305.5', '306', '-1', 'abc', 'Infinity', '1e9']) assert.equal(await send(bad), 413, bad);
  assert.equal(llm.state.transcriptions.length, 4);
  // A WAV says its own length: a header of ten minutes is refused whatever the page claims.
  const wav = Buffer.alloc(44 + 16000 * 2); wav.write('RIFF', 0, 'latin1'); wav.write('WAVE', 8, 'latin1'); wav.writeUInt32LE(50, 28);
  const long = await fetch(origin + PATH + '/transcribe', { method: 'POST', headers: { 'content-type': 'audio/wav', 'x-audio-seconds': '10' }, body: wav });
  assert.equal(long.status, 413); assert.match((await long.json()).error, /too long/);
  assert.equal(llm.state.transcriptions.length, 4);
});

test('a recording is bounded at 25 MB: the cap itself passes, one byte more does not, announced or not', async (t) => {
  const { origin, llm } = await rig(t);
  const cap = 25 * 1024 * 1024;
  const exact = await fetch(origin + PATH + '/transcribe', { method: 'POST', headers: { 'content-type': 'audio/webm' }, body: Buffer.alloc(cap, 7) });
  assert.equal(exact.status, 200);
  assert.equal(llm.state.transcriptions[0].file.data.length, cap);
  // Sent in pieces without a length: the door counts and stops reading at the cap.
  const outcome = await new Promise((done) => {
    const request = http.request(origin + PATH + '/transcribe', { method: 'POST', headers: { 'content-type': 'audio/webm', 'transfer-encoding': 'chunked' } });
    let sent = 0, over = false;
    const finish = (value) => { if (!over) { over = true; done({ ...value, sent }); } };
    request.on('response', (response) => { let text = ''; response.on('data', (part) => { text += part; }); response.on('end', () => finish({ status: response.statusCode, text })); response.on('error', () => finish({ status: response.statusCode, text })); });
    request.on('error', () => setTimeout(() => finish({ status: null }), 200));
    const piece = Buffer.alloc(1024 * 1024, 7);
    // Pace the sender so loopback buffers cannot take the entire body before the reply.
    const next = () => setTimeout(more, 2);
    const more = () => { if (over) return; if (sent >= 40 * piece.length) { request.end(); return; } sent += piece.length; if (request.write(piece)) next(); else request.once('drain', next); };
    more();
  });
  // The door answers 413 and closes; a sender still writing may only see the connection close.
  assert.ok(outcome.sent < 40 * 1024 * 1024, 'the upload is cut short');
  if (outcome.status !== null) { assert.equal(outcome.status, 413); assert.match(JSON.parse(outcome.text).error, /too large/); }
  assert.equal(llm.state.transcriptions.length, 1, 'nothing over the cap reaches LiteLLM');
  // The refused upload did not keep a place: the person can dictate again at once.
  const again = await fetch(origin + PATH + '/transcribe', { method: 'POST', headers: { 'content-type': 'audio/webm' }, body: Buffer.from('abc') });
  assert.equal(again.status, 200);
});

test('an upload a little over 25 MB gets its 413 as a message, not as a closed connection', async (t) => {
  const { origin, llm } = await rig(t);
  const over = Buffer.alloc(26 * 1024 * 1024, 7);
  // Announced with its length, three times: the answer is read every time.
  for (let i = 0; i < 3; i++) {
    const refused = await fetch(origin + PATH + '/transcribe', { method: 'POST', headers: { 'content-type': 'audio/webm' }, body: over });
    assert.equal(refused.status, 413);
    assert.deepEqual(await refused.json(), { error: 'The recording is too large (25 MB at most).' });
  }
  // Sent in pieces without a length: the same.
  const pieces = await fetch(origin + PATH + '/transcribe', { method: 'POST', duplex: 'half', headers: { 'content-type': 'audio/webm' }, body: new ReadableStream({ start(controller) { for (let at = 0; at < over.length; at += 1024 * 1024) controller.enqueue(over.subarray(at, at + 1024 * 1024)); controller.close(); } }) });
  assert.equal(pieces.status, 413);
  assert.match((await pieces.json()).error, /too large/);
  // A sender that writes its whole upload before it reads anything, as a plain socket does.
  const net = await import('node:net');
  const url = new URL(origin);
  for (const announced of [true, false]) {
    const heard = await new Promise((done) => {
      const socket = net.connect(Number(url.port), url.hostname);
      let text = '', failed = null, at = 0;
      socket.on('data', (part) => { text += part; });
      socket.on('error', (error) => { failed = error.code; });
      socket.on('close', () => done({ text, failed }));
      socket.write(`POST ${PATH}/transcribe HTTP/1.1\r\nhost: ${url.host}\r\ncontent-type: audio/webm\r\n${announced ? `content-length: ${over.length}` : 'transfer-encoding: chunked'}\r\n\r\n`);
      const piece = 256 * 1024;
      const more = () => {
        if (socket.destroyed) return;
        if (at >= over.length) { if (!announced) socket.write('0\r\n\r\n'); return; }
        const part = over.subarray(at, at + piece); at += part.length;
        if (!announced) socket.write(`${part.length.toString(16)}\r\n`);
        const ok = socket.write(part);
        if (!announced) socket.write('\r\n');
        if (ok) setImmediate(more); else socket.once('drain', more);
      };
      more();
    });
    assert.match(heard.text, /^HTTP\/1\.1 413 /, `${announced ? 'with' : 'without'} a length: ${heard.failed}`);
    assert.match(heard.text, /The recording is too large \(25 MB at most\)\./);
  }
  // Another early refusal with an upload behind it reads the same way.
  const wrong = await fetch(origin + PATH + '/transcribe', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: Buffer.alloc(2 * 1024 * 1024, 7) });
  assert.ok(wrong.status >= 400 && wrong.status < 500);
  assert.equal(typeof (await wrong.json()).error, 'string');
  assert.equal(llm.state.transcriptions.length, 0, 'nothing reaches LiteLLM');
  const fine = await fetch(origin + PATH + '/transcribe', { method: 'POST', headers: { 'content-type': 'audio/webm' }, body: Buffer.from('abc') });
  assert.equal(fine.status, 200, 'the refused uploads kept no place');
});

test('what is read of a refused upload is bounded in bytes and in time', async () => {
  const { PassThrough } = await import('node:stream');
  const { drain } = await import('./voice.mjs');
  const big = new PassThrough();
  let taken = 0; big.on('data', (part) => { taken += part.length; });
  const done = drain(big, { maxBytes: 1000, maxMs: 5000 });
  for (let i = 0; i < 10; i++) big.write(Buffer.alloc(400));
  await done;
  assert.ok(taken > 1000 && taken <= 1600, `stops soon after the bound (${taken})`);
  const silent = new PassThrough(), started = Date.now();
  await drain(silent, { maxBytes: 1000, maxMs: 60 });
  assert.ok(Date.now() - started < 1000, 'an upload that stalls is not waited for');
  const ended = new PassThrough(); ended.complete = true;
  await drain(ended);
});

test('a text to read is bounded: 4000 characters pass, the body of the request is small', async (t) => {
  const { origin, llm } = await rig(t);
  const speak = (body) => fetch(origin + PATH + '/speak', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) });
  const full = await speak({ text: 'a'.repeat(4000) });
  assert.equal(full.status, 200); await full.arrayBuffer();
  assert.equal(llm.state.speeches[0].input.length, 4000);
  assert.equal((await speak({ text: ` ${'a'.repeat(4000)} ` })).status, 200, 'spaces around the text do not count');
  assert.equal((await speak({ text: 'a'.repeat(4001) })).status, 413);
  assert.equal((await speak({ text: ['Hello.'] })).status, 400);
  for (const speed of [0.49, 2.01, 'fast', null]) assert.equal((await speak({ text: 'Hello.', speed })).status, speed === null ? 200 : 400, String(speed));
  assert.equal((await speak({ text: 'Hello.', voice: 'x"\r\ninjected: 1' })).status < 500, true);
  assert.equal(llm.state.speeches.every((s) => /^[A-Za-z0-9_-]+$/.test(s.voice)), true);
});

test('nothing is on while LiteLLM refuses or hangs, and both come back when it lists the models again', async (t) => {
  const llm = await startFakeLiteLLM();
  const dir = mkdtempSync(join(tmpdir(), 'voice-gate-'));
  let at = 1_000_000;
  const { createSpeech } = await import('../lib/speech.js');
  const env = { LITELLM_BASE_URL: llm.base, LITELLM_API_KEY: llm.key };
  const gate = createVoiceGate({ storagePath: join(dir, 'voice.json'), env, now: () => at, speech: createSpeech({ env, now: () => at, modelsTimeoutMs: 150 }) });
  t.after(async () => { await llm.close(); rmSync(dir, { recursive: true, force: true }); });
  const me = { login: 'ada' };
  llm.state.status = 503;
  let state = await gate.state(me);
  assert.equal(state.stt, false); assert.equal(state.tts, false); assert.equal(state.voices, undefined);
  // The failure is remembered for a short time only.
  llm.state.status = 200;
  assert.equal((await gate.state(me)).stt, false);
  at += 31_000;
  state = await gate.state(me);
  assert.equal(state.stt, true); assert.equal(state.tts, true);
  // A LiteLLM that hangs: the page gets its answer after the short wait, with nothing on.
  at += 181_000; llm.state.delayMs = 2000;
  const started = Date.now();
  state = await gate.state(me);
  assert.ok(Date.now() - started < 1500, 'the door does not wait for a LiteLLM that hangs');
  assert.equal(state.stt, false); assert.equal(state.tts, false);
});

test('a page that left is not written to the log as a voice failure, a real failure is', async (t) => {
  const llm = await startFakeLiteLLM();
  const dir = mkdtempSync(join(tmpdir(), 'voice-gate-'));
  const lines = [];
  const gate = createVoiceGate({ storagePath: join(dir, 'voice.json'), env: { LITELLM_BASE_URL: llm.base, LITELLM_API_KEY: llm.key }, log: (line) => lines.push(line) });
  const server = http.createServer((req, res) => gate.handle(req, res, { login: 'ada' }, new URL(req.url, 'http://x').pathname, { json, readBody }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { server.closeAllConnections(); await new Promise((done) => server.close(done)); await llm.close(); rmSync(dir, { recursive: true, force: true }); });
  await fetch(origin + PATH);
  llm.state.delayMs = 2000;
  for (const [path, init] of [['/speak', { body: JSON.stringify({ text: 'Hello there.' }) }], ['/transcribe', { headers: { 'content-type': 'audio/webm' }, body: Buffer.from('abc') }]]) {
    const gone = new AbortController();
    const asked = fetch(origin + PATH + path, { method: 'POST', ...init, signal: gone.signal }).catch(() => null);
    await pause(120); gone.abort(); await asked;
  }
  await pause(200);
  assert.deepEqual(lines, []);
  // Something that really broke is still written.
  llm.state.delayMs = 0;
  const broken = await fetch(origin + PATH, { method: 'POST', body: '{not json' });
  assert.equal(broken.status, 500);
  assert.equal(lines.length, 1); assert.match(lines[0], /^voice: /);
});
