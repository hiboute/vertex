/**
 * The voice door: dictation and reading aloud for the signed-in person.
 *
 * The browser never talks to LiteLLM and never sees its key. It sends a
 * recording here and gets text back, or sends a piece of text and gets audio
 * back. Both are off, and their buttons hidden, until LiteLLM lists the two
 * speech models (voice/lib/speech.js reads the list every few minutes).
 *
 *   GET  /__harness/api/voice             what is on, and the person's settings
 *   POST /__harness/api/voice             {action: 'set', autoRead, voice, speed}
 *   POST /__harness/api/voice/transcribe  audio body, answers {text}
 *   POST /__harness/api/voice/speak       {text}, answers audio
 */
import { createStore, InputError } from '../lib/store.js';
import { createSpeech, audioType, MAX_AUDIO_BYTES, MAX_AUDIO_SECONDS, MAX_SPEAK_CHARS } from '../voice/lib/speech.js';
import { voiceFor } from '../voice/lib/text.js';

export const PATH = '/__harness/api/voice';
const DEFAULTS = { autoRead: false, voice: 'auto', speed: 1 };

/**
 * A small limit per person: so many requests at once, so many per minute.
 * `enter(login)` gives back the function that frees the place.
 */
export function createLimiter({ concurrent, perMinute, now = Date.now }) {
  const people = new Map();
  return {
    enter(login) {
      const at = now();
      const seen = people.get(login) ?? { busy: 0, times: [] };
      seen.times = seen.times.filter((time) => at - time < 60_000);
      if (seen.busy >= concurrent) throw new InputError('Wait for the previous request to finish.', 429);
      if (seen.times.length >= perMinute) throw new InputError('Too many requests. Try again in a minute.', 429);
      seen.busy += 1; seen.times.push(at); people.set(login, seen);
      let left = false;
      return () => { if (!left) { left = true; seen.busy -= 1; if (!seen.busy && !seen.times.length) people.delete(login); } };
    },
  };
}

/** A person's settings, cleaned: unknown fields dropped, bad values refused. */
export function cleanSettings(input, voices = []) {
  const out = {};
  if (input?.autoRead !== undefined) {
    if (typeof input.autoRead !== 'boolean') throw new InputError('autoRead must be true or false.');
    out.autoRead = input.autoRead;
  }
  if (input?.voice !== undefined) {
    if (input.voice !== 'auto' && !voices.includes(input.voice)) throw new InputError('This voice is not offered.');
    out.voice = input.voice;
  }
  if (input?.speed !== undefined) {
    if (typeof input.speed !== 'number' || !(input.speed >= 0.5 && input.speed <= 2)) throw new InputError('The speed must be between 0.5 and 2.');
    out.speed = Math.round(input.speed * 20) / 20;
  }
  return out;
}

/**
 * The whole request body as bytes, refused as soon as it passes the cap. The
 * request is left open on a refusal (paused, not destroyed), so that the
 * answer can still be read by its sender (see `drain`).
 */
function readBytes(req, limit) {
  const tooLarge = () => new InputError('The recording is too large (25 MB at most).', 413);
  return new Promise((resolve, reject) => {
    if (Number(req.headers['content-length']) > limit) return reject(tooLarge());
    const parts = [];
    let size = 0;
    const stop = () => { req.off('data', onData); req.off('end', onEnd); req.off('error', onError); req.off('close', onClose); };
    const onData = (part) => { size += part.length; if (size > limit) { stop(); req.pause(); reject(tooLarge()); } else parts.push(part); };
    const onEnd = () => { stop(); resolve(Buffer.concat(parts)); };
    const onError = (error) => { stop(); reject(error); };
    // The page left before the end of its upload: not a failure of voice.
    const onClose = () => { stop(); reject(Object.assign(new Error('The upload was not finished.'), { name: 'AbortError' })); };
    req.on('data', onData); req.once('end', onEnd); req.once('error', onError); req.once('close', onClose);
  });
}

// How much more of a refused upload is read and dropped, and for how long.
const DRAIN_BYTES = 8 * 1024 * 1024, DRAIN_MS = 10_000;
/**
 * Reads and drops what is left of a refused upload, up to `maxBytes` and
 * `maxMs`. A sender reads the answer only once its upload was taken, and a
 * connection closed on it shows as a reset, without the message. Past the
 * bounds the upload is left unread and the connection is closed as before.
 */
export function drain(req, { maxBytes = DRAIN_BYTES, maxMs = DRAIN_MS } = {}) {
  if (req.complete || req.destroyed) return Promise.resolve();
  return new Promise((done) => {
    let size = 0;
    const finish = () => { clearTimeout(timer); req.off('data', onData); req.off('end', finish); req.off('close', finish); req.off('error', finish); req.pause(); done(); };
    const onData = (part) => { size += part.length; if (size > maxBytes) finish(); };
    const timer = setTimeout(finish, maxMs);
    req.on('data', onData); req.once('end', finish); req.once('close', finish); req.once('error', finish);
    req.resume();
  });
}

export function createVoiceGate({ storagePath, env = process.env, fetchImpl = fetch, now = Date.now, log = () => {}, speech = createSpeech({ env, fetchImpl, now }), drainBytes = DRAIN_BYTES, drainMs = DRAIN_MS }) {
  const store = createStore(storagePath, () => ({ version: 1, people: {} }));
  // A recording takes a while to read; a long answer asks for its pieces one
  // after the other, with the next one fetched while one plays.
  const listening = createLimiter({ concurrent: 2, perMinute: 20, now });
  const reading = createLimiter({ concurrent: 3, perMinute: 90, now });
  const settingsOf = async (login) => ({ ...DEFAULTS, ...((await store.read()).people?.[login] ?? {}) });

  async function state(me) {
    const can = await speech.capabilities();
    return { ...can, settings: await settingsOf(me.login), limits: { audioBytes: MAX_AUDIO_BYTES, audioSeconds: MAX_AUDIO_SECONDS, speakChars: MAX_SPEAK_CHARS } };
  }

  async function set(me, input) {
    const changes = cleanSettings(input, speech.config.voices);
    await store.change((data) => { data.people ??= {}; data.people[me.login] = { ...DEFAULTS, ...(data.people[me.login] ?? {}), ...changes }; });
    return state(me);
  }

  // Ends when the page is gone, also when it left before anyone listened here.
  function whenGone(res) {
    const gone = new AbortController();
    res?.on?.('close', () => gone.abort());
    if (res?.destroyed) gone.abort();
    return gone;
  }

  async function transcribe(me, req, res) {
    const kind = audioType(req.headers['content-type']);
    // The page stops a recording at five minutes and says how long it was;
    // the bytes are capped here whatever it says.
    const said = req.headers['x-audio-seconds'];
    if (said !== undefined && !(Number(said) >= 0 && Number(said) <= MAX_AUDIO_SECONDS + 5)) throw new InputError('The recording is too long (5 minutes at most).', 413);
    const language = new URL(req.url, 'http://x').searchParams.get('language') ?? '';
    if (!(await speech.capabilities()).stt) throw new InputError('Dictation is not available yet.', 503);
    const leave = listening.enter(me.login);
    // A page that left no longer waits for the words: the speech model is let go.
    const gone = whenGone(res);
    try {
      const audio = await readBytes(req, MAX_AUDIO_BYTES);
      return await speech.transcribe({ audio, type: kind.type, language, signal: gone.signal });
    } finally { leave(); }
  }

  /** Streams the audio of `{text}` into `res`. */
  async function speak(me, body, res) {
    if (typeof body?.text !== 'string') throw new InputError('text is required.');
    if (!(await speech.capabilities()).tts) throw new InputError('Reading aloud is not available yet.', 503);
    const settings = await settingsOf(me.login);
    const voice = voiceFor(body.text, { chosen: body.voice ?? settings.voice, fallback: speech.config.voice, voices: speech.config.voices });
    const leave = reading.enter(me.login);
    const gone = whenGone(res);
    try {
      const audio = await speech.speak({ text: body.text, voice, speed: body.speed ?? settings.speed, signal: gone.signal });
      res.writeHead(200, { 'content-type': audio.type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-voice': voice });
      for await (const part of audio.body) {
        // A page that left while the response was full never drains: stop there.
        if (gone.signal.aborted) break;
        if (!res.write(part)) await new Promise((next) => { const done = () => { res.off('drain', done); res.off('close', done); next(); }; res.once('drain', done); res.once('close', done); });
      }
      if (!gone.signal.aborted) res.end();
    } finally { leave(); }
  }

  /**
   * Every voice route. The gate has already checked the person and, for a
   * POST, that the request comes from one of its own pages.
   */
  async function handle(req, res, me, path, { json, readBody }) {
    try {
      if (path === PATH && req.method === 'GET') return json(res, 200, await state(me));
      if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' });
      if (path === PATH) {
        const body = await readBody(req);
        if (body.action === 'set') return json(res, 200, await set(me, body));
        return json(res, 400, { error: 'unknown action' });
      }
      if (path === `${PATH}/transcribe`) return json(res, 200, await transcribe(me, req, res));
      if (path === `${PATH}/speak`) return await speak(me, await readBody(req, 32 * 1024), res);
      return json(res, 404, { error: 'not found' });
    } catch (error) {
      // A page that left (Stop, a closed tab) is not a failure of voice.
      if (!error.status && error?.name !== 'AbortError') log(`voice: ${error?.message ?? error}`);
      if (res.headersSent) return void res.destroy();
      // An early refusal leaves the upload unread. A little more of it is taken, so that its
      // sender can read why; an upload announced as far larger is not waited for.
      // An upload refused on its announced length has not been read at all: the whole of it is
      // taken, which the test above keeps under the cap plus the bound.
      const announced = Number(req.headers['content-length']);
      if (!req.complete && !(announced > MAX_AUDIO_BYTES + drainBytes)) await drain(req, { maxBytes: Math.max(drainBytes, announced || 0), maxMs: drainMs });
      // What is still unread after that: close instead of waiting for it.
      if (!req.complete) res.setHeader('connection', 'close');
      return json(res, error.status || 500, { error: error.status ? error.message : 'Voice is unavailable.' });
    }
  }

  return { state, set, transcribe, speak, handle };
}
