// Voice in a real Chromium with a fake microphone: the real voice door
// (gate/voice.mjs), the real answer route (index.js) and both pages that use
// them (client.js for reading aloud, the workbench for dictation), in front of
// a small LiteLLM that can refuse or hang.
// VERTEX_BROWSER_DEPS=/path/to/node_modules CHROMIUM_PATH=/path/to/chromium node voice/browser.test.mjs
// Test-only dependencies: React 18, react-dom 18, esbuild and playwright-core.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {createRequire} from 'node:module';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {apply} from './index.js';
import {apply as applyWorkbench} from '../workbench/index.js';
import {createSpeech} from './lib/speech.js';
import {startFakeLiteLLM} from './fake-litellm.mjs';
import {createVoiceGate, PATH} from '../gate/voice.mjs';
import { withSessionQuery } from '../tests/fake-session-query.mjs';

const deps = process.env.VERTEX_BROWSER_DEPS;
const require = createRequire(deps ? join(deps, 'vertex-browser-test.cjs') : import.meta.url);
const {chromium} = require('playwright-core');
const {build} = require('esbuild');
const here = dirname(fileURLToPath(import.meta.url));
const temp = await mkdtemp(join(tmpdir(), 'vertex-voice-ui-'));

// One and a half seconds of a quiet tone as a WAV: sound a browser really plays.
const SECONDS = 1.5, RATE = 8000;
const clip = Buffer.alloc(44 + RATE * SECONDS * 2);
clip.write('RIFF', 0, 'latin1'); clip.writeUInt32LE(clip.length - 8, 4); clip.write('WAVEfmt ', 8, 'latin1'); clip.writeUInt32LE(16, 16); clip.writeUInt16LE(1, 20); clip.writeUInt16LE(1, 22);
clip.writeUInt32LE(RATE, 24); clip.writeUInt32LE(RATE * 2, 28); clip.writeUInt16LE(2, 32); clip.writeUInt16LE(16, 34); clip.write('data', 36, 'latin1'); clip.writeUInt32LE(clip.length - 44, 40);
for (let i = 0; i < RATE * SECONDS; i++) clip.writeInt16LE(Math.round(Math.sin(i / 6) * 300), 44 + i * 2);

// LiteLLM lists no speech model at first.
const llm = await startFakeLiteLLM({models: ['spark'], audio: clip});
const env = {LITELLM_BASE_URL: llm.base, LITELLM_API_KEY: llm.key};
let ahead = 0; // moves the door's clock, so it reads the model list again
const now = () => Date.now() + ahead;
const speech = createSpeech({env, now, modelsTimeoutMs: 1000, transcribeTimeoutMs: 1500, speakTimeoutMs: 4000});
const asked = []; // the signal of each request the door made to the voice model
const speak = speech.speak;
speech.speak = (input) => { asked.push(input.signal); return speak(input); };
const gate = createVoiceGate({storagePath: join(temp, 'voice.json'), env, now, speech});
const json = (res, status, value) => { res.writeHead(status, {'content-type': 'application/json'}); res.end(JSON.stringify(value)); };
async function readBody(req, limit = 64 * 1024) {
  const parts = []; let size = 0;
  for await (const part of req) { size += part.length; if (size > limit) throw Object.assign(new Error('body too large'), {status: 413}); parts.push(part); }
  return parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) : {};
}

const LONG = 'The first sentence of this answer is here to be read aloud by the voice of the harness. '
  + 'A second sentence follows it, long enough that the first piece ends before it and a second piece begins with these words. '
  + 'Then a third sentence closes the answer, so that there is something left to fetch while the first piece is playing.';
const events = [
  {type: 'user/message', data: {content: [{type: 'text', text: 'Question'}]}},
  {type: 'assistant/message', data: {message: {id: 'm1', content: [{type: 'text', text: LONG}]}}},
  {type: 'assistant/message', data: {message: {id: 'm2', content: [{type: 'text', text: 'Voici la suite de la réponse, pour vous.'}]}}},
];
const routes = new Map();
const base = {connection: {fetch: {register: (route) => routes.set(route.path, route)}}, on: () => {}, effect: () => {}};
const voiceCtx = {...base, ...withSessionQuery({inspect: async () => ({events})})};
voiceCtx.inject = (names, fn) => { if (names.every((name) => voiceCtx[name])) fn(voiceCtx); };
apply(voiceCtx, {speech});
// The workbench as its own browser test sets it up: its Capture form holds the Dictate button.
applyWorkbench({...base,
  ...withSessionQuery({list: async () => ({items: []}), inspect: async () => ({events: []}), create: async (request) => ({sessionId: request.sessionId}), rename: async () => {}, prompt: async () => {}}),
  workspaceRegistry: {list: () => [], get: () => null}, sessions: {get: () => ({deriveMessages: () => []})}, fileUploads: {uploadStream: async () => ({receiptId: 'r'})},
}, {storePath: join(temp, 'workbench.json')});

// The Today page is its own bundle (today/client.js), on top of the workbench.
const clients = (await readFile(join(here, '../workbench/client.js'), 'utf8')) + '\n' + (await readFile(join(here, '../today/client.js'), 'utf8')) + '\n' + (await readFile(join(here, 'client.js'), 'utf8'));
const shell = `import React from 'react';import{createRoot}from'react-dom/client';
const turns={running:false,listeners:new Set()};
window.__turn=(running)=>{turns.running=running;for(const listener of [...turns.listeners])listener();};
const useSessions=(pick)=>React.useSyncExternalStore((listener)=>{turns.listeners.add(listener);return()=>turns.listeners.delete(listener);},()=>pick({byId:{s1:{running:turns.running}}}));
const ctx={slots:{inject(name,fn){return fn()},register(slot,Component){
  if(slot.name==='main')createRoot(document.getElementById('root')).render(React.createElement(Component,slot.inject?slot.inject():{}));
  if(slot.id==='vertex-read-aloud')for(const id of ['m1','m2'])createRoot(document.querySelector('[data-answer='+id+']')).render(React.createElement(Component,{messageId:id,sessionId:'s1'}));
  if(slot.id==='vertex-reading-bar')createRoot(document.getElementById('dock')).render(React.createElement(Component,{sessionId:'s1',useSessions}));
  return()=>{}}},conversation:{input:{for:()=>({setDraft(){},focus(){}})}},sessions:{scope:(id)=>id},uiWorkspace:{openSession(){}},layout:{selectPanel(){}},shortcuts:{catalog:{getSnapshot:()=>[]},fixedCatalog:{getSnapshot:()=>[]}}};
window.__ModuleLoader__={load(def){def.factory((name)=>{if(name==='react')return React;throw Error(name)}).apply(ctx)}};
${clients}`;
const bundle = (await build({stdin: {contents: shell, resolveDir: temp}, bundle: true, write: false, format: 'iife', nodePaths: deps ? [deps] : [], define: {'process.env.NODE_ENV': '"production"'}})).outputFiles[0].text;
// dsh's microphone, as the rule of client.js sees it: the one that would ask for a setup, and the ready one.
const PAGE = '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0"><div id="root" style="height:60vh;overflow:auto"></div>'
  + '<div data-answer="m1"></div><div data-answer="m2"></div><div id="dock"></div>'
  + '<span class="x_triggerAnchor_1"><button id="setup-mic" aria-haspopup="dialog">mic</button></span><span class="x_triggerAnchor_2"><button id="ready-mic">mic</button></span>'
  + '<script src="/client.js"></script>';
const seen = []; // every request to the voice door
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/') { res.writeHead(200, {'content-type': 'text/html'}); res.end(PAGE); return; }
    if (url.pathname === '/client.js') { res.writeHead(200, {'content-type': 'text/javascript'}); res.end(bundle); return; }
    if (url.pathname === PATH || url.pathname.startsWith(PATH + '/')) {
      seen.push({method: req.method, path: url.pathname, harness: req.headers['x-harness'], type: req.headers['content-type']});
      // The gate lets a write in only with the header its own pages send.
      if (req.method !== 'GET' && req.headers['x-harness'] !== '1') return json(res, 403, {error: 'cross-site request refused'});
      return void await gate.handle(req, res, {login: 'ada'}, url.pathname, {json, readBody});
    }
    const route = routes.get(url.pathname);
    if (route) {
      const parts = []; for await (const chunk of req) parts.push(chunk);
      const response = await route.fetch(new Request(url, {method: req.method, headers: req.headers, ...(req.method !== 'GET' ? {body: Buffer.concat(parts)} : {})}));
      res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(Buffer.from(await response.arrayBuffer())); return;
    }
    res.writeHead(url.pathname.startsWith('/api/') || url.pathname.startsWith('/__harness/') ? 200 : 404, {'content-type': 'application/json'});
    res.end(JSON.stringify({attention: [], tasks: [], items: [], sessions: []}));
  } catch (error) { if (!res.headersSent) res.writeHead(500); res.end(String(error)); }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (check, what, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await check()) return; await pause(50); } throw new Error('Timed out: ' + what); };
const calls = (path) => seen.filter((call) => call.path === PATH + path).length;
let browser;
try {
  browser = await chromium.launch({headless: true, executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required']});
  const context = await browser.newContext({viewport: {width: 1280, height: 900}});
  // Every Audio element the page makes, to see what really plays.
  await context.addInitScript(() => { const Real = window.Audio; window.__audios = []; window.Audio = function (...args) { const audio = new Real(...args); window.__audios.push(audio); return audio; }; });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const playing = () => page.evaluate(() => window.__audios.filter((audio) => !audio.paused && !audio.ended).length);
  const read = (id) => page.locator(`[data-answer=${id}]`).getByTestId('read-aloud');
  const bar = page.getByTestId('reading-bar'), status = bar.getByRole('status');
  const capture = async () => { await page.getByRole('button', {name: 'Capture', exact: true}).click(); await page.getByLabel('Instructions', {exact: true}).waitFor(); };

  // 1. LiteLLM does not list the speech models: nothing of voice is offered.
  await page.goto(origin);
  await until(() => calls('') >= 1, 'the page asked what is on');
  await capture();
  await pause(400);
  assert.equal(await page.getByTestId('read-aloud').count(), 0, 'no Read aloud without the voice model');
  assert.equal(await bar.count(), 0);
  assert.equal(await page.locator('#setup-mic').isVisible(), false, 'the microphone that would ask for a setup stays out of sight');
  assert.equal(await page.locator('#ready-mic').isVisible(), true);
  // Chromium has a recognition of its own, so Dictate is there; it never reaches the door while the model is not listed.
  assert.equal(calls('/transcribe'), 0); assert.equal(calls('/speak'), 0);
  // Asked anyway (an old page): the door refuses, and nothing reaches LiteLLM.
  const early = await page.evaluate(async (path) => { const r = await fetch(path + '/speak', {method: 'POST', headers: {'content-type': 'application/json', 'x-harness': '1'}, body: JSON.stringify({text: 'Hello.'})}); return {status: r.status, ...(await r.json())}; }, PATH);
  assert.deepEqual(early, {status: 503, error: 'Reading aloud is not available yet.'});
  assert.equal(llm.state.speeches.length, 0);

  // 2. The models go live: the buttons appear on the next look.
  llm.state.models.push('spark-stt', 'spark-tts'); ahead += 200_000;
  await page.reload();
  await read('m1').waitFor(); await read('m2').waitFor();
  assert.equal(await read('m1').getAttribute('aria-label'), 'Read aloud');
  assert.equal(await bar.count(), 0, 'no bar until something is read');
  assert.equal(await page.locator('#setup-mic').isVisible(), false);

  // 3. Read aloud plays the pieces in order, with real sound, and ends by itself.
  await read('m1').click();
  await until(async () => /^Reading aloud, part 1 of \d$/.test(await status.textContent().catch(() => '')), 'the first piece plays');
  const total = Number((await status.textContent()).slice(-1));
  assert.ok(total >= 2, 'the answer is read in pieces');
  assert.equal(await playing(), 1);
  assert.equal(await read('m1').getAttribute('aria-pressed'), 'true'); assert.equal(await read('m1').getAttribute('aria-label'), 'Stop reading');
  assert.equal(await read('m2').getAttribute('aria-pressed'), 'false');
  await until(() => llm.state.speeches.length === 2, 'the next piece is made while the first plays');
  assert.equal(llm.state.speeches[0].input, LONG.slice(0, llm.state.speeches[0].input.length)); assert.equal(llm.state.speeches[0].voice, 'af_heart');
  await until(async () => (await status.textContent().catch(() => '')) === `Reading aloud, part 2 of ${total}`, 'the second piece plays');
  await until(async () => (await bar.count()) === 0, 'the reading ends by itself', 12_000);
  assert.equal(llm.state.speeches.length, total); assert.equal(await playing(), 0);
  assert.equal(llm.state.speeches.map((s) => s.input).join(' '), LONG, 'every word was asked for once, in order');
  assert.equal(await read('m1').getAttribute('aria-label'), 'Read aloud');
  assert.ok(seen.filter((call) => call.method === 'POST').every((call) => call.harness === '1'), 'every write carries the header of the gate');

  // 4. A second click while it plays stops it at once: no sound, nothing more asked.
  let before = llm.state.speeches.length;
  await read('m1').click();
  await until(async () => (await playing()) === 1, 'playing again');
  await read('m1').click();
  await until(async () => (await bar.count()) === 0 && (await playing()) === 0, 'stopped by the second click', 2000);
  assert.equal(await read('m1').getAttribute('aria-pressed'), 'false');
  const afterStop = llm.state.speeches.length;
  await pause(SECONDS * 1000 + 500);
  assert.equal(llm.state.speeches.length, afterStop, 'no further piece is asked for after Stop'); assert.ok(afterStop - before <= 2);
  assert.equal(await playing(), 0); assert.equal(await bar.count(), 0);
  // Two clicks in a row, faster than the voice can answer: it ends stopped, not playing.
  await read('m1').dblclick();
  await pause(1200);
  assert.equal(await playing(), 0); assert.equal(await bar.count(), 0); assert.equal(await read('m1').getAttribute('aria-label'), 'Read aloud');

  // 5. Another answer takes over; the Stop of the bar ends it.
  await read('m1').click();
  await until(async () => (await playing()) === 1, 'the first answer plays');
  await read('m2').click();
  await until(async () => (await status.textContent().catch(() => '')) === 'Reading aloud, part 1 of 1', 'the second answer took over');
  assert.equal(await playing(), 1, 'one voice at a time');
  assert.equal(await read('m1').getAttribute('aria-pressed'), 'false'); assert.equal(await read('m2').getAttribute('aria-pressed'), 'true');
  assert.equal(llm.state.speeches.at(-1).voice, 'ff_siwis', 'a French answer gets the French voice');
  await bar.getByRole('button', {name: 'Stop', exact: true}).click();
  await until(async () => (await bar.count()) === 0 && (await playing()) === 0, 'stopped from the bar', 2000);

  // 6. LiteLLM answers 503: said in plain words, nothing of LiteLLM shown, and it can be dismissed.
  llm.state.status = 503;
  await read('m2').click();
  await until(async () => (await status.textContent().catch(() => '')) === 'The voice model answered 503.', 'the refusal is said');
  assert.doesNotMatch(await bar.textContent(), /sk-secret|internal-host/);
  assert.equal(await playing(), 0); assert.equal(await read('m2').getAttribute('aria-pressed'), 'false');
  await bar.getByRole('button', {name: 'Dismiss', exact: true}).click();
  await until(async () => (await bar.count()) === 0, 'dismissed');
  llm.state.status = 200;

  // 7. LiteLLM hangs: the page says it is preparing, Stop works at once and the door lets the model go.
  llm.state.delayMs = 3000;
  before = asked.length;
  await read('m2').click();
  await until(async () => (await status.textContent().catch(() => '')) === 'Preparing the voice…', 'preparing');
  await until(() => asked.length === before + 1, 'the door asked the voice model');
  await bar.getByRole('button', {name: 'Stop', exact: true}).click();
  await until(async () => (await bar.count()) === 0, 'stopped while preparing', 1000);
  await until(() => asked.at(-1).aborted, 'the door stopped waiting for the voice model', 1500);
  // Left alone, a model that hangs ends in a plain sentence, not in a page that waits for ever.
  llm.state.delayMs = 6000;
  await read('m2').click();
  await until(async () => (await status.textContent().catch(() => '')) === 'Making the audio took too long.', 'the wait is bounded', 8000);
  await bar.getByRole('button', {name: 'Dismiss', exact: true}).click();

  // 8. The page leaves in the middle (three times, as many readings as one person may have at once): every place comes back.
  llm.state.delayMs = 3000;
  for (let i = 0; i < 3; i++) {
    before = asked.length;
    await read('m2').click();
    await until(() => asked.length === before + 1, 'the door asked the voice model');
    if (i === 0) await page.goto('about:blank'); else if (i === 1) await page.reload(); else await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await until(() => asked.at(-1).aborted, 'the door let the model go when the page left', 1500);
    if (i === 0) await page.goto(origin);
    await read('m2').waitFor();
  }
  llm.state.delayMs = 0;
  await read('m2').click();
  await until(async () => (await playing()) === 1, 'a reading after three pages that left');
  await read('m2').click();
  await until(async () => (await bar.count()) === 0, 'stopped');

  // 9. Read answers aloud automatically: the setting is kept by the door, and the end of a turn starts the voice.
  await read('m2').click(); await bar.getByRole('button', {name: 'Settings', exact: true}).click(); await bar.getByRole('button', {name: 'Stop', exact: true}).click();
  await bar.getByLabel('Read answers aloud automatically').click();
  await until(async () => (await gate.state({login: 'ada'})).settings.autoRead === true, 'the setting reached the door');
  await bar.getByLabel('Speed').selectOption('1.5');
  await until(async () => (await gate.state({login: 'ada'})).settings.speed === 1.5, 'the speed reached the door');
  assert.equal((await gate.state({login: 'bob'})).settings.autoRead, false, 'a setting is one person\'s own');
  await bar.getByRole('button', {name: 'Close settings', exact: true}).click();
  before = llm.state.speeches.length;
  await page.evaluate(() => window.__turn(true)); await pause(100); await page.evaluate(() => window.__turn(false));
  await until(async () => (await playing()) === 1, 'the last answer is read when the turn ends');
  // The reading started and stopped above can still land at the speech model after `before`
  // (at the old speed), so look for the turn's own request rather than the first one counted.
  await until(async () => llm.state.speeches.slice(before).some((s) => s.input === 'Voici la suite de la réponse, pour vous.' && s.speed === 1.5), 'the last answer is read at the chosen speed');
  await bar.getByRole('button', {name: 'Stop', exact: true}).click();
  await until(async () => (await playing()) === 0, 'stopped');

  // 10. Dictation with the fake microphone, through the real door: start, stop, the words land at the cursor.
  await capture();
  const area = page.locator('#root textarea');
  await area.fill('Before after'); await area.evaluate((element) => element.setSelectionRange(6, 6));
  await page.getByRole('button', {name: 'Dictate', exact: true}).click();
  await page.getByTestId('dictation-status').filter({hasText: /Recording 0:0\d/}).waitFor();
  await pause(1300);
  await page.getByRole('button', {name: 'Stop dictation', exact: true}).click();
  await page.getByRole('button', {name: 'Dictate', exact: true}).waitFor();
  assert.equal(await area.inputValue(), 'Before bonjour tout le monde after');
  assert.equal(llm.state.transcriptions.length, 1);
  const form = llm.state.transcriptions[0];
  assert.equal(form.fields.model, 'spark-stt'); assert.match(form.file.type, /^audio\/(webm|mp4|ogg)$/); assert.ok(form.file.data.length > 200, 'the recording of the microphone reached the speech model');
  assert.equal(await page.evaluate(async () => (await navigator.mediaDevices.enumerateDevices()).length > 0), true);
  // Start, then Escape: the recording is thrown away, nothing is sent.
  await page.getByRole('button', {name: 'Dictate', exact: true}).click();
  await page.getByTestId('dictation-status').waitFor(); await pause(600);
  await page.keyboard.press('Escape');
  await page.getByRole('button', {name: 'Dictate', exact: true}).waitFor();
  assert.equal(llm.state.transcriptions.length, 1); assert.equal(await area.inputValue(), 'Before bonjour tout le monde after');
  const dictate = async () => {
    await page.getByRole('button', {name: 'Dictate', exact: true}).click();
    await page.getByTestId('dictation-status').waitFor(); await pause(1200);
    await page.getByRole('button', {name: 'Stop dictation', exact: true}).click();
  };
  // LiteLLM answers 503: a plain sentence, the text untouched, Dictate offered again.
  llm.state.status = 503;
  await dictate();
  await page.getByRole('alert').filter({hasText: 'The speech model answered 503.'}).waitFor();
  await page.getByRole('button', {name: 'Dictate', exact: true}).waitFor();
  assert.equal(await area.inputValue(), 'Before bonjour tout le monde after');
  assert.doesNotMatch(await page.locator('#root').textContent(), /sk-secret|internal-host/);
  // LiteLLM hangs: the wait ends by itself and the form can be used again.
  llm.state.status = 200; llm.state.delayMs = 6000;
  const beforeHang = llm.state.transcriptions.length;
  await dictate();
  await page.getByText('Writing what you said…', {exact: true}).waitFor();
  await page.getByRole('alert').filter({hasText: 'The transcription took too long.'}).waitFor({timeout: 8000});
  await page.getByRole('button', {name: 'Dictate', exact: true}).waitFor();
  assert.equal(await area.inputValue(), 'Before bonjour tout le monde after');
  llm.state.delayMs = 0;
  await dictate();
  await until(async () => (await area.inputValue()).includes('bonjour tout le monde bonjour tout le monde') || (await area.inputValue()).split('bonjour').length === 3, 'dictation works again after a model that hung');
  assert.deepEqual(errors, []);
  await context.close();

  // 11. The microphone is refused: said in plain words, nothing recorded, nothing sent.
  // (A browser started without the switch that answers the permission question with yes.)
  await browser.close();
  browser = await chromium.launch({headless: true, executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-fake-device-for-media-stream']});
  const refusing = await browser.newContext({viewport: {width: 1280, height: 900}});
  const denied = await refusing.newPage();
  const deniedErrors = [];
  denied.on('pageerror', (error) => deniedErrors.push(error.message));
  await (await refusing.newCDPSession(denied)).send('Browser.setPermission', {permission: {name: 'microphone'}, setting: 'denied', origin});
  await denied.goto(origin);
  await denied.getByRole('button', {name: 'Capture', exact: true}).click();
  // The request of the model that hung (6 s) is only counted when its delay ends, which on a loaded machine can
  // be now: wait for it and the dictation after it to be counted before taking the count.
  await until(async () => llm.state.transcriptions.length >= beforeHang + 2, 'the hung transcription has ended');
  const sent = llm.state.transcriptions.length, heard = calls('/transcribe');
  await denied.getByRole('button', {name: 'Dictate', exact: true}).click();
  await denied.getByRole('alert').filter({hasText: 'The microphone is not allowed for this page. Allow it in the site settings of your browser, then try again.'}).waitFor();
  assert.equal(await denied.getByTestId('dictation-status').count(), 0);
  assert.equal(await denied.getByRole('button', {name: 'Dictate', exact: true}).isEnabled(), true, 'the person can try again');
  assert.equal(llm.state.transcriptions.length, sent); assert.equal(calls('/transcribe'), heard);
  assert.deepEqual(deniedErrors, []);
  console.log('Voice in Chromium passed: hidden without the models, Read aloud with real sound, stop by a second click, by the bar and by another answer, LiteLLM refusing and hanging, a page that leaves in the middle, automatic reading, dictation start, stop, cancel, 503, hang, and a refused microphone.');
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await llm.close();
  await rm(temp, {recursive: true, force: true});
}
