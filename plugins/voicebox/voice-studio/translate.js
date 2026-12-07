/**
 * Translation for the Voice page: the person writes in French or English, picks
 * the spoken language, and the Sparks' LLM (LiteLLM model `spark`) translates
 * the text before a voice speaks it. The page shows the translation in an
 * editable box, so nothing is spoken before the person has seen it.
 *
 *   POST /api/voice-studio/translate   { text, from: 'auto'|'fr'|'en'|..., to }  ->  { text, model, from, to }
 *
 * AI compute runs on the Sparks: there is no cloud fallback here. When the
 * Sparks' model is away (the Studio swaps it for a few minutes) the route says
 * so and the person tries again.
 *
 * Env: LITELLM_BASE_URL, LITELLM_API_KEY (the harness's own, `spark` only) and
 * VOICE_TRANSLATE_MODEL (default `spark`).
 */

export const MAX_TRANSLATE = 6000;
const TOTAL_MS = 85_000; // the proxy in front of the harness ends a request at about 100 s

/** Names the model reads, in English, for every language the engines speak. */
export const LANGUAGE_NAMES = {
	en: 'English', fr: 'French', de: 'German', es: 'Spanish', it: 'Italian', pt: 'Portuguese', pl: 'Polish',
	nl: 'Dutch', ja: 'Japanese', zh: 'Chinese (Mandarin, simplified characters)', ko: 'Korean', ru: 'Russian',
	ar: 'Arabic', hi: 'Hindi', he: 'Hebrew', da: 'Danish', el: 'Greek', fi: 'Finnish', ms: 'Malay',
	no: 'Norwegian (Bokmål)', sv: 'Swedish', sw: 'Swahili', tr: 'Turkish',
};

/**
 * The languages each engine speaks (Voicebox backends/__init__.py at the pinned
 * VOICEBOX_REF). TADA depends on the size: 1B is English only.
 */
const QWEN = ['zh', 'en', 'ja', 'ko', 'de', 'fr', 'ru', 'pt', 'es', 'it'];
const ALL23 = ['zh', 'en', 'ja', 'ko', 'de', 'fr', 'ru', 'pt', 'es', 'it', 'he', 'ar', 'da', 'el', 'fi', 'hi', 'ms', 'nl', 'no', 'pl', 'sv', 'sw', 'tr'];
export const ENGINE_LANGUAGES = {
	qwen: QWEN,
	qwen_custom_voice: QWEN,
	qwen_voice_design: QWEN,
	luxtts: ['en'],
	chatterbox: ALL23,
	chatterbox_turbo: ['en'],
	tada: ['en', 'ar', 'zh', 'de', 'es', 'fr', 'it', 'ja', 'pl', 'pt'],
	'tada:1B': ['en'],
	kokoro: ['en', 'es', 'fr', 'hi', 'it', 'pt', 'ja', 'zh'],
	omnivoice: ALL23,
};

export function translateEnabled(env = process.env) {
	return Boolean(env.LITELLM_API_KEY && env.LITELLM_BASE_URL);
}

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

/** The chat messages sent to the model. */
export function translateMessages(text, from, to) {
	const target = LANGUAGE_NAMES[to];
	const source = from && from !== 'auto' ? LANGUAGE_NAMES[from] : null;
	const system = `You translate text that a text-to-speech voice will read aloud.
Translate the person's text ${source ? `from ${source} ` : ''}into ${target}.
Keep the meaning, the tone and the register (tu/vous, formal or casual), the names, and the paragraph breaks. Write it the way a native ${target} speaker would say it out loud: natural spoken sentences, numbers and units as a native reader expects them.
If the text is already in ${target}, return it unchanged.
Answer with the translation only: no notes, no quotes around it, no explanation.`;
	return [{ role: 'system', content: system }, { role: 'user', content: text }];
}

/** The model's answer, cleaned: thinking blocks, a "Translation:" label and wrapping quotes go; paragraphs stay. */
export function cleanTranslation(raw) {
	let out = String(raw ?? '')
		.replace(/<think>[\s\S]*?<\/think>/gi, '')
		.replace(/^[\s\S]*<\/think>/i, '')
		.replace(/<think>[\s\S]*$/i, '')
		.trim();
	out = out.replace(/^(\*\*)?(translation|traduction)\s*(\([^)]*\))?\s*:\s*(\*\*)?\s*/i, '').trim();
	if (/^["“«].*["”»]$/s.test(out) && !/["“«]/.test(out.slice(1, -1))) out = out.slice(1, -1).trim();
	return out.replace(/\n{3,}/g, '\n\n');
}

/** Check the fields of a translate request. */
export function translateInput(body) {
	if (typeof body?.text !== 'string' || !body.text.trim()) throw fail('Type the text to translate.');
	const text = body.text.trim();
	if (text.length > MAX_TRANSLATE) throw fail(`Translate at most ${MAX_TRANSLATE} characters at a time.`);
	if (!LANGUAGE_NAMES[body.to]) throw fail('Choose the spoken language.');
	const from = body.from === undefined || body.from === '' || body.from === 'auto' ? 'auto' : body.from;
	if (from !== 'auto' && !LANGUAGE_NAMES[from]) throw fail('Unknown source language.');
	return { text, from, to: body.to };
}

/**
 * The status a route answers for a Sparks failure. Never 502 or 504: Cloudflare,
 * in front of the harness, swaps an origin's 502 and 504 for its own error page,
 * so the app showed Cloudflare's "Bad gateway" JSON instead of the reason (5 Dec
 * 2026, the Sparks' model unloaded while it switched models). 503 passes through.
 */
export const AWAY = 503;

/**
 * One chat completion on the Sparks (LiteLLM). Returns { content, model }.
 * `what` names the job in the errors ("translation", "text").
 */
export async function sparkChat(messages, { env = process.env, fetch: fetchImpl = fetch, timeoutMs = TOTAL_MS, maxTokens = 4000, temperature = 0.2, what = 'answer', model: wanted } = {}) {
	const key = env.LITELLM_API_KEY ?? '';
	const base = (env.LITELLM_BASE_URL ?? '').replace(/\/+$/, '');
	if (!key || !base) throw fail(`The ${what} needs LITELLM_BASE_URL and LITELLM_API_KEY (an OpenAI-compatible gateway).`, AWAY);
	const model = wanted || env.VOICE_TRANSLATE_MODEL || 'spark';
	const end = Date.now() + timeoutMs;
	// Low reasoning effort: a translation needs little thought, and it halves the wait
	// on the Sparks' thinking model (15 s to 7 s measured). A gateway that refuses the
	// field gets the request again without it.
	const send = (effort) => fetchImpl(`${base}/chat/completions`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
		body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens, ...(effort ? { reasoning_effort: effort } : {}) }),
		signal: AbortSignal.timeout(Math.max(1000, end - Date.now())),
	});
	let response;
	try {
		response = await send('low');
		if (response.status === 400 || response.status === 422) response = await send(null);
	} catch (error) {
		if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw fail(`The Sparks did not finish the ${what} within ${Math.round(timeoutMs / 1000)} s; try a shorter text.`, AWAY);
		throw fail(`The Sparks' language model could not be reached: ${error?.message ?? error}`, AWAY);
	}
	if (!response.ok) {
		const detail = (await response.text()).slice(0, 300);
		// LiteLLM answers 502 (vLLM behind it is down), 503 or 404 while the Sparks load another model.
		const away = response.status >= 500 || response.status === 404;
		throw fail(away ? `The Sparks' language model is not loaded right now (LiteLLM answered ${response.status}): it is probably switching models. Try again in a few minutes.` : `The Sparks' language model answered ${response.status}: ${detail}`, AWAY);
	}
	const data = await response.json();
	// A cut answer would drop the end of the text (or leave the model's reasoning in it).
	if (data?.choices?.[0]?.finish_reason === 'length') throw fail(`The ${what} was cut short by the model's length limit; ask for a shorter text.`, AWAY);
	const content = data?.choices?.[0]?.message?.content;
	return { content: Array.isArray(content) ? content.map((p) => p?.text ?? '').join('') : content, model };
}

/** Translate on the Sparks. Returns { text, model, from, to }. */
export async function translate(body, options = {}) {
	const { text, from, to } = translateInput(body);
	// Room for a thinking model's reasoning plus about three tokens a character of output.
	const { content, model } = await sparkChat(translateMessages(text, from, to), { ...options, maxTokens: Math.min(16000, 2000 + text.length * 3), what: 'translation' });
	const out = cleanTranslation(content);
	if (!out) throw fail('The Sparks gave an empty translation; try again.', AWAY);
	return { text: out, model, from, to };
}
