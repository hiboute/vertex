/**
 * Speech to text for the Voice page (a recorded voice sample, checked against the text
 * read before it is cloned): Parakeet TDT 0.6B v3 on the Sparks, LiteLLM model
 * `spark-stt`, the same model as the harness's dictation.
 * Not Voicebox's own Whisper.
 *
 * Env: LITELLM_BASE_URL, LITELLM_API_KEY (the harness's own) and VOICE_STT_MODEL
 * (default `spark-stt`).
 */

const TOTAL_MS = 85_000; // the proxy in front of the harness ends a request at about 100 s
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

export function sttModel(env = process.env) {
	return env.VOICE_STT_MODEL || 'spark-stt';
}

/** The words in `audio` (a Buffer of `type`, named `name`), as { text, model }. */
export async function transcribeOnSparks({ audio, type, name, language }, { env = process.env, fetch: fetchImpl = fetch, timeoutMs = TOTAL_MS } = {}) {
	const key = env.LITELLM_API_KEY ?? '';
	const base = (env.LITELLM_BASE_URL ?? '').replace(/\/+$/, '');
	if (!key || !base) throw fail('Transcription needs LITELLM_BASE_URL and LITELLM_API_KEY (an OpenAI-compatible gateway with a speech model).', 503);
	const model = sttModel(env);
	const form = new FormData();
	form.set('model', model);
	form.set('response_format', 'json');
	if (language) form.set('language', language);
	form.set('file', new Blob([audio], { type: type || 'audio/wav' }), name || 'sample.wav');
	let response;
	try {
		response = await fetchImpl(`${base}/audio/transcriptions`, {
			method: 'POST', headers: { authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(timeoutMs),
		});
	} catch (error) {
		if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw fail(`Parakeet did not finish within ${Math.round(timeoutMs / 1000)} s.`, 503);
		throw fail(`The Sparks' speech model could not be reached: ${error?.message ?? error}`, 503);
	}
	if (!response.ok) {
		const detail = (await response.text()).slice(0, 300);
		throw fail(response.status >= 500 || response.status === 404 ? `The Sparks' speech model is not answering right now (${response.status}); try again in a minute.` : `The speech model answered ${response.status}: ${detail}`, 503);
	}
	const data = await response.json().catch(() => ({}));
	return { text: typeof data?.text === 'string' ? data.text.trim() : '', model };
}
