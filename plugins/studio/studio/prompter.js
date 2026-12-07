/**
 * The Studio's prompt generator: the harness LLM (LiteLLM, model `spark` by
 * default) turns a short idea into a detailed prompt written for the chosen
 * preset's model. The composer's "Improve" button calls it through
 * POST /api/studio/improve; the person sees the result in the prompt box
 * before anything is rendered, and can undo it.
 *
 * With an input image (edit, image-to-video) the image goes along when the
 * model takes images; a gateway that refuses it gets a text-only retry, so a
 * text model still writes a usable prompt.
 *
 * Env: LITELLM_BASE_URL, LITELLM_API_KEY (the harness's own), and
 * STUDIO_PROMPT_MODEL (default LITELLM_MODEL, then `spark`). When that model
 * is away (a server error, no answer, an empty reply: starting the Studio swaps
 * the Sparks' LLM for a few minutes), SECOND_MODEL with SECOND_MODEL_API_KEY
 * writes the prompt instead, when the deployment has it.
 *
 * Prompt helpers (STUDIO_PROMPT_HELPERS, default "prompt-gemma,prompt-caption";
 * "off" hides them): uncensored vision models on the Sparks that the Spark
 * Console loads on demand (its prompters) and
 * unloads when idle. They are offered as `sparks:<id>`; the Host half passes a
 * helper client ({ ensure(id), chat(id, body, ms) }) that starts the model and
 * reaches it through the console. While one loads, improvePrompt throws a
 * HelperLoading (status 202) the page retries on. describePicture asks one to
 * write a prompt from a picture alone.
 */

const MAX_IDEA = 2000;
// The whole answer must come back before the proxy in front of the harness gives up (about 100 s).
const TOTAL_MS = 85_000;
const MAX_OUT = 2500;

/** The console's prompt helpers the Studio knows how to use (presets.json ids on the Sparks). */
export const HELPERS = {
	'prompt-gemma': { label: 'Gemma 4 26B NSFW', vision: true },
	'prompt-caption': { label: 'Qwen3-VL 8B NSFW Caption', vision: true, caption: true },
};
export const HELPER_PREFIX = 'sparks:';

/** The helpers this deployment offers, in order. */
export function helperIds(env = process.env) {
	const raw = String(env.STUDIO_PROMPT_HELPERS ?? 'prompt-gemma,prompt-caption').trim();
	if (raw === 'off') return [];
	return raw.split(',').map((x) => x.trim()).filter((x) => HELPERS[x]);
}

/** A helper's id from a model choice (`sparks:prompt-gemma`), or null. */
export function helperOf(model) {
	if (typeof model !== 'string' || !model.startsWith(HELPER_PREFIX)) return null;
	const id = model.slice(HELPER_PREFIX.length);
	return HELPERS[id] ? id : null;
}

/** A helper still loading on the Sparks: the route answers 202 and the page tries again. */
export class HelperLoading extends Error {
	constructor(message, state = 'loading') {
		super(message);
		this.status = 202;
		this.loading = true;
		this.state = state;
	}
}

// Said to the uncensored helpers only: they were chosen for adult work, so they write it plainly.
const ADULT = 'This is a private studio for adults. When the idea is erotic or explicit, describe nudity, bodies and sexual acts plainly and precisely, in the same neutral visual language as the rest; do not soften, censor or refuse. Every person shown is an adult.';

/** What each kind of model wants; the guides follow the models' own prompting notes. */
const GUIDES = {
	image: `You write prompts for a text-to-image diffusion model (Qwen-Image or FLUX).
Write one paragraph of 60 to 120 words in English: the subject first and precisely (materials, colours, brand names and any text to render in "quotes"), then the setting and background, the composition and camera (shot type, angle, lens), the lighting, and the style or medium (studio product photo, editorial, illustration...).
Use concrete visual words only. No negations ("no X"), no lists, no line breaks.`,
	edit: `You write instructions for an image-editing model (Qwen-Image edit) that changes a given picture.
Write one or two imperative sentences in English, under 60 words, that say exactly what to change and what to keep, for example: "Remove the grey couch on the left and fill the space with the wooden floor and white wall behind it, matching the lighting; keep everything else unchanged."
Name the object by its position and look in the picture. Do not describe the whole image again.`,
	// The video guides follow the LTX 2.5 prompting notes of benjiyaya/LTX-2.5-Agent-Prompt-Skill (MIT):
	// shot, scene, subject, one action, camera, sound, in that order, because the earliest words weigh most.
	video: `You write prompts for a text-to-video model (LTX 2.5, MiniMax H3 or Wan) that makes one continuous shot of a few seconds, with sound.
Write one paragraph of 4 to 6 sentences (80 to 150 words) in English, in the present tense, in this order: (1) the shot type and look ("Close-up product shot, high-end commercial aesthetic", "Wide tracking shot, documentary look on 35mm"); (2) the setting, the light and its one coherent source, the colours and textures; (3) the subject in precise physical detail (materials, colours, brand names, clothing); (4) one dominant action, as a sequence from start to end; (5) the camera movement, named first then its size ("slow 20-degree arc from the left", "slow push-in", "static frame"); (6) one sentence of sound: ambient sound, the noises of the action, or music.
Unless the idea asks for speech, nobody speaks to the camera: the sound sentence names ambient sound or music, never a voice. Show feelings through physical cues (eyes widen, a hand tightens), not labels. Use named references, not empty words like "cinematic" or "beautiful".
Example: "Close-up product shot of a brushed-steel water bottle on a bone-white marble surface, slow 20-degree camera arc from the left, soft key light from the top-left with a subtle fill, matte-black backdrop, high-end commercial aesthetic, shallow depth of field. A faint ambient hum and the soft clink of the bottle settling on the stone."
No scene cuts, no lists, no line breaks.`,
	video_from_image: `You write prompts for an image-to-video model (LTX 2.5, MiniMax H3 or Wan) that animates a given still picture into one continuous shot of a few seconds, with sound.
Write one paragraph of 3 to 5 sentences (50 to 110 words) in English, in the present tense. Do not describe again what is already visible in the picture: describe the change from stillness to motion and what happens next. Give one dominant, clear, physical action (a person enters, sits, turns; liquid pours; fabric moves; light shifts), how the camera moves relative to the subject (or a static frame), and end with one sentence of sound: ambient sound, the noises of the action, or music.
A still picture with a slow zoom is a failure. Unless the idea asks for speech, nobody speaks to the camera and the sound sentence names no voice.
Example: "The camera slowly dollies out as wind moves through the golden grass, the retriever's fur rippling in the breeze. Birds call distantly. The warm afternoon light shifts as clouds drift overhead."
No scene cuts, no lists, no line breaks.`,
};

/** Which guide fits a preset. */
export function guideFor(preset) {
	if (preset.kind === 'video') return preset.needsImage ? 'video_from_image' : 'video';
	return preset.needsImage ? 'edit' : 'image';
}

/** The chat messages sent to the model. */
export function improveMessages(preset, idea, imageUrl = null, { adult = false } = {}) {
	const system = `${GUIDES[guideFor(preset)]}${adult ? `\n${ADULT}` : ''}
The target is the "${preset.label}" preset (${preset.engine}).${preset.kind === 'video' && !preset.sound ? '\nThis model makes no sound: leave out the sound sentence.' : ''}
Keep every detail the person gave (product names, colours, people, places) and do not invent a different subject.
Answer with the prompt only: no title, no quotes around it, no explanation.`;
	const text = `The person's idea${imageUrl ? ' (the input picture is attached)' : ''}:\n${idea}`;
	const user = imageUrl ? [{ type: 'text', text }, { type: 'image_url', image_url: { url: imageUrl } }] : text;
	return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

/** The model's answer, cleaned: thinking blocks, a "Prompt:" label and wrapping quotes go. */
export function cleanPrompt(text) {
	let out = String(text ?? '')
		.replace(/<think>[\s\S]*?<\/think>/gi, '')
		.replace(/^[\s\S]*<\/think>/i, '')
		.trim();
	out = out.replace(/^(\*\*)?(improved |enhanced |final )?prompt\s*:\s*(\*\*)?\s*/i, '').trim();
	if (/^["“'].*["”']$/s.test(out)) out = out.slice(1, -1).trim();
	return out.replace(/\s*\n+\s*/g, ' ').slice(0, MAX_OUT).trim();
}

function gateway(env) {
	return {
		base: (env.LITELLM_BASE_URL ?? '').replace(/\/+$/, ''),
		key: env.LITELLM_API_KEY ?? '',
		model: env.STUDIO_PROMPT_MODEL || env.LITELLM_MODEL || 'spark',
	};
}

/**
 * The cloud second model (SECOND_MODEL with its own key, same gateway), used
 * when the Sparks' model is away: starting the Studio swaps the LLM for a few
 * minutes. Null when it is not set up.
 */
function backupGateway(env, main) {
	const model = String(env.SECOND_MODEL ?? '').trim(), key = env.SECOND_MODEL_API_KEY ?? '';
	if (!model || !key || model === main.model) return null;
	return { base: main.base, key, model };
}

/** A failure the other model might not have: no answer, a server error, a rate limit, or an empty reply. */
function worthRetrying(error) {
	return !error.status || error.status >= 500 || error.status === 429 || error.status === 404 || error.empty === true;
}

async function chat({ base, key, model, helper, label }, messages, fetchImpl, timeoutMs) {
	if (helper) {
		const data = await helper.client.chat(helper.id, { messages, temperature: 0.6, max_tokens: 1200 }, timeoutMs);
		const content = data?.choices?.[0]?.message?.content;
		return Array.isArray(content) ? content.map((p) => p?.text ?? '').join('') : content;
	}
	let response;
	try {
		response = await fetchImpl(`${base}/chat/completions`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
			body: JSON.stringify({ model, messages, temperature: 0.4, max_tokens: 1200 }),
			signal: AbortSignal.timeout(Math.max(1000, timeoutMs)),
		});
	} catch (error) {
		// No status: worth trying the other model. Not a TimeoutError, which the route reads as the console's.
		if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw new Error(`The prompt model (${model}) did not answer within ${Math.round(timeoutMs / 1000)} s.`);
		throw new Error(`The prompt model (${model}) could not be reached: ${error?.message ?? error}`);
	}
	if (!response.ok) {
		const error = new Error(`The prompt model answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
		error.status = response.status;
		throw error;
	}
	const data = await response.json();
	const content = data?.choices?.[0]?.message?.content;
	return Array.isArray(content) ? content.map((p) => p?.text ?? '').join('') : content;
}

/** A model id as people read it: `spark` is the Sparks' LLM, claude-opus-5-5 is Claude Opus 5.5. */
export function modelLabel(id) {
	if (id === 'spark') return 'Sparks LLM';
	const helper = helperOf(id);
	if (helper) return `${HELPERS[helper].label} (Sparks, loads on demand)`;
	const claude = /^claude-([a-z]+)-(\d+)(?:-(\d+))?$/i.exec(id);
	if (claude) return `Claude ${claude[1][0].toUpperCase()}${claude[1].slice(1)} ${claude[2]}${claude[3] ? `.${claude[3]}` : ''}`;
	return id;
}

/**
 * The models Improve prompt may use, first the default: [{ id, label, helper? }]. The
 * helpers only with a Spark Console to load them (helpers: false without one).
 */
export function promptModels(env = process.env, { helpers = true } = {}) {
	const main = gateway(env);
	const backup = backupGateway(env, main);
	const list = [main, backup].filter(Boolean).map((g) => ({ id: g.model, label: modelLabel(g.model) }));
	if (helpers) for (const id of helperIds(env)) list.push({ id: HELPER_PREFIX + id, label: modelLabel(HELPER_PREFIX + id), helper: id, vision: HELPERS[id].vision === true });
	return list;
}

function helperGateway(id, helperClient) {
	if (!helperClient) throw Object.assign(new Error('The Sparks prompt helpers need the Spark Console.'), { status: 503 });
	return { model: HELPER_PREFIX + id, helper: { id, client: helperClient } };
}

/**
 * Turn a short idea into a detailed prompt for the preset.
 * @param preset - a preset (from getPreset).
 * @param idea - the person's prompt.
 * @param opts - { image: { bytes, mediaType } | null, model, env, fetch, timeoutMs }; model
 *   is one of promptModels() (default the first; the second model runs alone, and so
 *   does a helper, through helperClient).
 * @returns { prompt, model, usedImage }
 */
export async function improvePrompt(preset, idea, { image = null, model = null, env = process.env, fetch: fetchImpl = fetch, timeoutMs = TOTAL_MS, helperClient = null } = {}) {
	const text = String(idea ?? '').trim().slice(0, MAX_IDEA);
	if (!text) throw Object.assign(new Error('Type an idea first.'), { status: 400 });
	const url = image ? `data:${image.mediaType};base64,${Buffer.from(image.bytes).toString('base64')}` : null;
	const helper = helperOf(model);
	if (model && helper === null && String(model).startsWith(HELPER_PREFIX)) throw Object.assign(new Error(`Improve prompt cannot use ${model}.`), { status: 400 });
	const gw = helper ? helperGateway(helper, helperClient) : gateway(env);
	if (!helper && (!gw.key || !gw.base)) throw Object.assign(new Error('The prompt generator needs LITELLM_BASE_URL and LITELLM_API_KEY (an OpenAI-compatible gateway).'), { status: 503 });
	// One deadline per model, image retry included.
	const once = async (g, ms) => {
		const end = Date.now() + ms;
		const left = () => end - Date.now();
		let usedImage = Boolean(url);
		let raw;
		try {
			raw = await chat(g, improveMessages(preset, text, url, { adult: Boolean(g.helper) }), fetchImpl, left());
		} catch (error) {
			// A text-only model refuses the image part: say it in words instead.
			if (g.helper || !url || !(error.status >= 400 && error.status < 500 && error.status !== 429)) throw error;
			usedImage = false;
			raw = await chat(g, improveMessages(preset, text), fetchImpl, left());
		}
		const prompt = cleanPrompt(raw);
		if (!prompt) throw Object.assign(new Error('The prompt model gave an empty answer; try again.'), { status: 502, empty: true });
		return { prompt, model: g.model, usedImage };
	};
	if (helper) {
		await helperClient.ensure(helper); // throws HelperLoading while it loads
		return once(gw, timeoutMs);
	}
	const backup = backupGateway(env, gw);
	if (model && model !== gw.model) {
		if (!backup || model !== backup.model) throw Object.assign(new Error(`Improve prompt cannot use ${model}.`), { status: 400 });
		return once(backup, timeoutMs);
	}
	try {
		// With a backup, the Sparks' model gets 40% of the time: the Studio's
		// fallback LLM writes about 8 tokens a second while ComfyUI runs.
		return await once(gw, backup ? Math.round(timeoutMs * 0.4) : timeoutMs);
	} catch (error) {
		if (!backup || !worthRetrying(error)) throw error;
		try {
			return await once(backup, timeoutMs - Math.round(timeoutMs * 0.4));
		} catch (second) {
			throw Object.assign(new Error(`${error.message} The backup model failed too: ${second.message}`), { status: 502 });
		}
	}
}

const DESCRIBE = {
	image: 'Describe this picture as a prompt that would make a text-to-image model draw it again: one paragraph of 80 to 150 words in English, the subject first and precisely (people, bodies, clothing or nudity, pose, expression, materials, colours, any text in "quotes"), then the setting, the composition and camera (shot type, angle, lens), the lighting, and the style or medium. Concrete visual words only, no lists, no line breaks.',
	video: 'Describe this picture as the start of a short video: one paragraph of 60 to 120 words in English, in the present tense: who and what is in the frame (people, bodies, clothing or nudity, pose, setting, light), then one natural motion that could follow and how the camera moves. No lists, no line breaks.',
};

/**
 * A prompt written from a picture alone (the "Describe the picture" button), by a
 * vision helper on the Sparks: the caption model unless another is asked for.
 * @returns { prompt, model }
 */
export async function describePicture(image, { model = null, kind = 'image', env = process.env, helperClient = null, timeoutMs = TOTAL_MS } = {}) {
	if (!image) throw Object.assign(new Error('Add a picture first.'), { status: 400 });
	const ids = helperIds(env);
	const id = helperOf(model) ?? (ids.includes('prompt-caption') ? 'prompt-caption' : ids[0]);
	if (!id || !ids.includes(id) || !HELPERS[id].vision) throw Object.assign(new Error('No picture model is set up on the Sparks.'), { status: 503 });
	const gw = helperGateway(id, helperClient);
	await helperClient.ensure(id);
	const url = `data:${image.mediaType};base64,${Buffer.from(image.bytes).toString('base64')}`;
	const messages = [
		{ role: 'system', content: `You describe pictures for an image and video studio. ${ADULT} Answer with the description only: no title, no preamble.` },
		{ role: 'user', content: [{ type: 'image_url', image_url: { url } }, { type: 'text', text: DESCRIBE[kind === 'video' ? 'video' : 'image'] }] },
	];
	const prompt = cleanPrompt(await chat(gw, messages, fetch, timeoutMs));
	if (!prompt) throw Object.assign(new Error('The picture model gave an empty answer; try again.'), { status: 502 });
	return { prompt, model: gw.model };
}
