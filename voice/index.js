/**
 * Voice in a person's dsh: the dictation provider and the text of an answer
 * prepared for reading aloud.
 *
 * Dictation: dsh's voice input asks `ctx.speechToText` for the words of a
 * recording. This plugin registers the provider `spark`, which sends the
 * recording to the speech model behind LiteLLM, so nothing is downloaded or
 * loaded on the harness itself. The provider says "ready" only while LiteLLM
 * lists the model; until then the microphone is hidden (client.js).
 *
 * Reading aloud: `/api/voice/answer` gives one assistant message as short
 * plain pieces; the page asks the gate for the audio of each (gate/voice.mjs).
 */
import { InputError, bounded } from '@local/vertex-kit/store';
import { createSpeech, waveSeconds } from './lib/speech.js';
import { speakable, chunks, languageOf } from './lib/text.js';
import { inspectSession } from '@local/vertex-kit/session-inspect';

export const name = 'voice';
export const inject = ['connection'];
export const PROVIDER = 'spark';
// Parakeet finds the language by itself; a hint is one of its 25 languages.
export const LANGUAGES = ['auto', 'bg', 'cs', 'da', 'de', 'el', 'en', 'es', 'et', 'fi', 'fr', 'hr', 'hu', 'it', 'lt', 'lv', 'mt', 'nl', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sv', 'uk'];

/**
 * The provider dsh's voice input talks to.
 * `refresh()` reads LiteLLM's model list again and tells the listeners when
 * the answer changed, which is what shows or hides the microphone.
 */
export function createProvider({ speech, now = Date.now }) {
  const listeners = new Set();
  let state = { phase: 'checking', startedAt: now() };
  async function refresh(fresh = false) {
    const ready = (await speech.capabilities({ fresh })).stt;
    const phase = ready ? 'ready' : 'unprepared';
    if (state.phase !== phase) { state = { phase }; for (const listener of [...listeners]) listener(); }
    return ready;
  }
  return {
    refresh,
    info: { id: PROVIDER, name: 'DGX Spark', location: 'cloud', languages: LANGUAGES },
    preparation: {
      snapshot: () => state,
      subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
      // Nothing to install: "prepare" only looks again.
      prepare: () => { refresh(true).catch(() => {}); },
      cancel: async () => {},
    },
    async transcribe(input, signal) {
      const audio = Buffer.from(input.audio.buffer, input.audio.byteOffset, input.audio.byteLength);
      const started = now();
      const { text } = await speech.transcribe({ audio, type: 'audio/wav', language: input.language, signal });
      return { text, audioSeconds: waveSeconds(audio) ?? 0, inferenceSeconds: (now() - started) / 1000 };
    },
  };
}

const textOf = (event) => (event?.data?.message?.content ?? event?.data?.content ?? []).filter((part) => part?.type === 'text').map((part) => part.text).join('\n').trim();

/** The text of one assistant message, or of the last answer without an id. */
export function answerText(events, messageId) {
  const answers = (events ?? []).filter((event) => event.type === 'assistant/message' && textOf(event));
  const found = messageId ? answers.find((event) => String(event.data?.message?.id ?? event.data?.id) === messageId) : answers.at(-1);
  return found ? textOf(found) : '';
}

// The two notes a listener hears in place of what is left out, in the
// language of the answer so the voice reads them right.
const NOTES = { fr: { codeNote: 'Bloc de code omis.', cutNote: "La suite de cette réponse n'est pas lue." }, en: {} };

/** An answer as pieces to read, and the language they seem to be in. */
export function spoken(markdown) {
  const language = languageOf(speakable(markdown, { codeNote: '' }));
  return { chunks: chunks(speakable(markdown, NOTES[language]), NOTES[language]), language };
}

export function apply(ctx, config = {}) {
  const speech = config.speech ?? createSpeech({ env: process.env });

  // Only where dsh's speech service is loaded (cordis.patch.yml).
  ctx.inject(['speechToText'], (inner) => {
    const provider = createProvider({ speech });
    inner.effect(() => {
      const unregister = inner.speechToText.register(provider);
      provider.refresh().catch(() => {});
      // The models go live, or away, without a restart of this dsh.
      const timer = setInterval(() => provider.refresh().catch(() => {}), config.pollMs ?? 60_000);
      timer.unref?.();
      return async () => { clearInterval(timer); await unregister(); };
    });
  });

  ctx.inject(['sessionController'], (inner) => {
    inner.connection.fetch.register({ path: '/api/voice/answer', methods: ['GET'], requestBody: 'buffered', fetch: async (request) => {
      const reply = (value, status = 200) => Response.json(value, { status, headers: { 'cache-control': 'no-store' } });
      try {
        const query = new URL(request.url).searchParams;
        const sessionId = bounded(query.get('sessionId'), 'Session', 160);
        const messageId = bounded(query.get('messageId'), 'Message', 200, false);
        const text = answerText((await inspectSession(inner, sessionId, request.signal)).events, messageId);
        if (!text) throw new InputError('This answer has no text to read.', 404);
        return reply(spoken(text));
      } catch (error) { return reply({ error: error.status ? error.message : 'The answer could not be read.' }, error.status || 500); }
    } });
  });
}
