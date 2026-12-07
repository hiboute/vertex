/**
 * The speech models behind LiteLLM, OpenAI style: `POST /audio/transcriptions`
 * (multipart `file`, `model`) and `POST /audio/speech` (JSON, audio bytes
 * back). One client for the gate's voice door and for the dictation provider
 * in each person's dsh, so both ask the same way.
 *
 * Nothing here is on until LiteLLM lists the two models: `capabilities()`
 * reads `/models` and remembers the answer for a few minutes.
 */
import { randomBytes } from 'node:crypto';
import { InputError } from '@local/vertex-kit/store';

export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
export const MAX_AUDIO_SECONDS = 300;
export const MAX_SPEAK_CHARS = 4000;
export const DEFAULT_VOICES = ['af_heart', 'ff_siwis', 'am_michael', 'bf_emma'];
export const FORMATS = { mp3: 'audio/mpeg', wav: 'audio/wav', opus: 'audio/ogg', flac: 'audio/flac' };

// What a browser's recorder produces (webm in Chrome and Firefox, mp4 in
// Safari) and what a person may attach; nothing else is forwarded.
const AUDIO_TYPES = {
  'audio/webm': 'webm', 'video/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/m4a': 'm4a', 'audio/x-m4a': 'm4a',
  'audio/aac': 'aac', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/flac': 'flac',
};

/** `{type, ext}` of an allowed audio content type (parameters dropped). */
export function audioType(header) {
  const type = String(header ?? '').split(';')[0].trim().toLowerCase();
  const ext = AUDIO_TYPES[type];
  if (!ext) throw new InputError('This kind of recording is not accepted. Send webm, ogg, mp4, mp3, wav or flac audio.', 415);
  return { type, ext };
}

const VOICE_NAME = /^[A-Za-z0-9_-]{1,40}$/;
const clean = (value, max = 200) => String(value ?? '').trim().slice(0, max);

/** Where the speech models are and what they are called, from the env. */
export function voiceConfig(env = process.env) {
  const voices = clean(env.VOICE_TTS_VOICES, 600).split(',').map((v) => v.trim()).filter((v) => VOICE_NAME.test(v));
  return {
    // The same internal LiteLLM and key as the Spark model, unless the
    // deployment gives the voice models a key of their own.
    base: clean(env.VOICE_BASE_URL || env.LITELLM_BASE_URL, 500).replace(/\/+$/, ''),
    key: clean(env.VOICE_API_KEY || env.LITELLM_API_KEY, 500),
    stt: clean(env.VOICE_STT_MODEL) || 'spark-stt',
    tts: clean(env.VOICE_TTS_MODEL) || 'spark-tts',
    voice: VOICE_NAME.test(clean(env.VOICE_TTS_VOICE)) ? clean(env.VOICE_TTS_VOICE) : '',
    voices: voices.length ? voices : DEFAULT_VOICES,
  };
}

/** Seconds of a canonical PCM WAV, or null when the bytes are something else. */
export function waveSeconds(audio) {
  if (audio.length < 44 || audio.toString('latin1', 0, 4) !== 'RIFF' || audio.toString('latin1', 8, 12) !== 'WAVE') return null;
  const rate = audio.readUInt32LE(28);
  return rate ? Math.max(0, audio.length - 44) / rate : null;
}

const quoted = (value) => String(value).replace(/[\r\n"\\]/g, '_');

/**
 * A `multipart/form-data` body: text fields, then one file.
 * @returns `{contentType, body}`; the boundary never occurs in the fields.
 */
export function multipart(fields, file, boundary = `----harness-voice-${randomBytes(12).toString('hex')}`) {
  const parts = [];
  for (const [name, value] of Object.entries(fields)) {
    if (value === undefined || value === null || value === '') continue;
    parts.push(Buffer.from(`--${boundary}\r\ncontent-disposition: form-data; name="${quoted(name)}"\r\n\r\n${String(value).replace(/\r?\n/g, ' ')}\r\n`));
  }
  parts.push(Buffer.from(`--${boundary}\r\ncontent-disposition: form-data; name="${quoted(file.field ?? 'file')}"; filename="${quoted(file.name)}"\r\ncontent-type: ${quoted(file.type)}\r\n\r\n`));
  parts.push(file.data, Buffer.from(`\r\n--${boundary}--\r\n`));
  return { contentType: `multipart/form-data; boundary=${boundary}`, body: Buffer.concat(parts) };
}

const LANGUAGE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;
const upstream = (message, status = 502) => Object.assign(new Error(message), { status });

/**
 * @param env - `LITELLM_BASE_URL`, `LITELLM_API_KEY` and the `VOICE_*` names.
 * @param fetchImpl - injected so the tests need no network.
 */
export function createSpeech({ env = process.env, fetchImpl = fetch, now = Date.now, cacheMs = 180_000, failMs = 30_000, modelsTimeoutMs = 4000, transcribeTimeoutMs = 120_000, speakTimeoutMs = 60_000, speakIdleMs = 30_000 } = {}) {
  const config = voiceConfig(env);
  const auth = () => (config.key ? { authorization: `Bearer ${config.key}` } : {});
  let known = null, asking = null;

  async function read() {
    if (!config.base) return { stt: false, tts: false };
    try {
      const response = await fetchImpl(`${config.base}/models`, { headers: auth(), signal: AbortSignal.timeout(modelsTimeoutMs) });
      if (!response.ok) return { stt: false, tts: false, failed: true };
      const ids = new Set(((await response.json())?.data ?? []).map((model) => model?.id));
      return { stt: ids.has(config.stt), tts: ids.has(config.tts) };
    } catch { return { stt: false, tts: false, failed: true }; }
  }

  /** `{stt, tts, voices?}`: which of the two models LiteLLM lists right now. */
  async function capabilities({ fresh = false } = {}) {
    // A failed reading is kept for a short time only, so the buttons appear
    // soon after the models go live, without asking LiteLLM on every page.
    if (!fresh && known && now() - known.at < (known.value.failed ? failMs : cacheMs)) return view(known.value);
    asking ??= read().then((value) => { known = { at: now(), value }; return value; }).finally(() => { asking = null; });
    return view(await asking);
  }
  const view = (value) => ({ stt: value.stt, tts: value.tts, ...(value.tts ? { voices: config.voices } : {}) });

  /** The words of one recording. */
  async function transcribe({ audio, type, language, signal }) {
    const kind = audioType(type);
    if (!audio?.length) throw new InputError('The recording is empty.');
    if (audio.length > MAX_AUDIO_BYTES) throw new InputError('The recording is too large (25 MB at most).', 413);
    const seconds = waveSeconds(audio);
    if (seconds !== null && seconds > MAX_AUDIO_SECONDS + 5) throw new InputError('The recording is too long (5 minutes at most).', 413);
    if (language && language !== 'auto' && !LANGUAGE.test(language)) throw new InputError('The language must be a code such as fr or en.');
    if (!config.base) throw upstream('Dictation is not set up.', 503);
    const form = multipart({ model: config.stt, response_format: 'json', language: language && language !== 'auto' ? language : undefined }, { name: `recording.${kind.ext}`, type: kind.type, data: audio });
    let response;
    try {
      response = await fetchImpl(`${config.base}/audio/transcriptions`, {
        method: 'POST', headers: { ...auth(), 'content-type': form.contentType }, body: form.body,
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(transcribeTimeoutMs)]) : AbortSignal.timeout(transcribeTimeoutMs),
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw upstream(error?.name === 'TimeoutError' ? 'The transcription took too long.' : 'The speech model did not answer.', error?.name === 'TimeoutError' ? 504 : 502);
    }
    // The upstream error text is not passed on: it can name hosts and keys.
    if (!response.ok) throw upstream(response.status === 404 || response.status === 400 ? 'The speech model refused this recording.' : `The speech model answered ${response.status}.`);
    const raw = await response.text();
    let text = raw;
    try { const value = JSON.parse(raw); text = typeof value === 'string' ? value : value?.text; } catch { /* response_format text */ }
    if (typeof text !== 'string') throw upstream('The speech model sent no text.');
    return { text: text.trim().slice(0, 50_000) };
  }

  /** Audio for one piece of text: the upstream response, to stream on. */
  async function speak({ text, voice, speed = 1, format = 'mp3', signal }) {
    const input = typeof text === 'string' ? text.trim() : '';
    if (!input) throw new InputError('There is no text to read.');
    if (input.length > MAX_SPEAK_CHARS) throw new InputError(`The text is too long to read in one request (${MAX_SPEAK_CHARS} characters at most).`, 413);
    if (!FORMATS[format]) throw new InputError('The audio format must be mp3, wav, opus or flac.');
    if (voice && !VOICE_NAME.test(voice)) throw new InputError('This voice name is not valid.');
    const rate = Number(speed);
    if (!Number.isFinite(rate) || rate < 0.5 || rate > 2) throw new InputError('The speed must be between 0.5 and 2.');
    if (!config.base) throw upstream('Reading aloud is not set up.', 503);
    // Two waits are bounded, and nothing else: the first byte of the audio
    // (`speakTimeoutMs`), then each gap between two pieces of it (`speakIdleMs`).
    // A long answer that keeps arriving is never cut, however long it is, and
    // the time a slow listener takes to read it is not counted.
    const guard = new AbortController();
    let late = false, timer = null;
    const arm = (ms) => { clearTimeout(timer); timer = setTimeout(() => { late = true; guard.abort(new DOMException('The voice model is too slow.', 'TimeoutError')); }, ms); };
    const leave = () => guard.abort(signal.reason);
    if (signal?.aborted) leave(); else signal?.addEventListener('abort', leave, { once: true });
    const settle = () => { clearTimeout(timer); timer = null; signal?.removeEventListener('abort', leave); };
    arm(speakTimeoutMs);
    let response;
    try {
      response = await fetchImpl(`${config.base}/audio/speech`, {
        method: 'POST', headers: { ...auth(), 'content-type': 'application/json' },
        body: JSON.stringify({ model: config.tts, input, ...(voice ? { voice } : {}), response_format: format, speed: rate }),
        signal: guard.signal,
      });
    } catch (error) {
      settle();
      if (signal?.aborted) throw error;
      throw upstream(late || error?.name === 'TimeoutError' ? 'Making the audio took too long.' : 'The voice model did not answer.', late || error?.name === 'TimeoutError' ? 504 : 502);
    }
    if (!response.ok || !response.body) { settle(); await response.body?.cancel().catch(() => {}); throw upstream(`The voice model answered ${response.status}.`); }
    const reader = response.body.getReader();
    let first = true;
    const body = new ReadableStream({
      async pull(controller) {
        // The wait for the first piece is still the one that began with the request.
        if (!first) arm(speakIdleMs);
        try {
          const { done, value } = await reader.read();
          first = false;
          clearTimeout(timer);
          if (done) { settle(); controller.close(); } else controller.enqueue(value);
        } catch (error) {
          settle();
          controller.error(signal?.aborted ? error : upstream(late ? 'The audio stopped arriving.' : 'The voice model stopped answering.', late ? 504 : 502));
        }
      },
      cancel(reason) { settle(); return reader.cancel(reason).catch(() => {}); },
    });
    return { type: FORMATS[format], body };
  }

  return { config: { stt: config.stt, tts: config.tts, voice: config.voice, voices: config.voices, configured: Boolean(config.base) }, capabilities, transcribe, speak };
}
