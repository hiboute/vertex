/**
 * The Studio presets: a ComfyUI graph (API format, graphs/*.json, built from
 * the official templates by build-graphs.mjs) and the few knobs a person sets.
 * Each preset says which node inputs a knob writes (`set`), so the graphs stay
 * exactly what the templates make and the code only fills values in.
 *
 * Knobs (all but prompt optional):
 *   prompt     what to make (edit_image: what to change)
 *   negative   what to avoid (presets with a negative prompt)
 *   aspect     square | portrait | landscape | widescreen, mapped to sizes
 *              each model likes (ignored where the input image sets the size)
 *   seconds    video length; frames follow each model's rule (LTX 8k+1 at
 *              24 fps, Wan 4k+1 at 16 fps)
 *   seed       0..2^48; random when left out
 *   quality    fast | normal | best: steps, and for FLUX.2 and Wan whether the
 *              turbo / 4-step LoRA is used
 *   steps      overrides the steps quality picks (where the model has steps)
 *   rewrite    auto | on | off: rewrite the prompt with the template's prompt
 *              enhancer first. Auto (default) rewrites only a short prompt
 *              (under REWRITE_AUTO_WORDS words): the rewriter runs on node-1
 *              alone at about 5 tokens a second (52 of the 67 s of a pair edit,
 *              timed 2026-11-22), and a detailed prompt gains little from it.
 *   enhance    the older switch: true is rewrite on, false off
 *   image      an uploaded file id (edit and image-to-video presets)
 *
 * Estimates are the times measured on node-1 (seconds, model load included),
 * scaled for video length and steps; the UI shows them as "about".
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const ASPECTS = ['square', 'portrait', 'landscape', 'widescreen'];
export const QUALITIES = ['fast', 'normal', 'best'];
const MAX_SEED = 2 ** 48;
export const REWRITES = ['auto', 'on', 'off'];
export const REWRITE_AUTO_WORDS = 25;
const words = (text) => text.split(/\s+/).filter(Boolean).length;

/** ResolutionSelector choices per aspect. */
const IMAGE_RATIO = { square: '1:1 (Square)', portrait: '2:3 (Portrait Photo)', landscape: '3:2 (Photo)', widescreen: '16:9 (Widescreen)' };
const VIDEO_RATIO = { square: '1:1 (Square)', portrait: '9:16 (Portrait Widescreen)', landscape: '4:3 (Standard)', widescreen: '16:9 (Widescreen)' };
/** Sizes where the graph takes width/height directly. */
const FLUX_SIZE = { square: [1024, 1024], portrait: [896, 1152], landscape: [1152, 896], widescreen: [1344, 768] };
const WAN_SIZE = { square: [640, 640], portrait: [480, 832], landscape: [768, 576], widescreen: [832, 480] };
// Sulphur halves the size for its first pass and upsamples x2: multiples of 64.
const SULPHUR_SIZE = { square: [768, 768], portrait: [576, 1024], landscape: [1024, 768], widescreen: [1024, 576] };

const QWEN_STEPS = { fast: 15, normal: 25, best: 40 };
/**
 * Edit renders at about this many pixels per side (aspect kept). The template's
 * 0 keeps the photo's own size: a 12 MP phone photo then took several times as
 * long as a 1 MP image and looked stuck.
 */
const EDIT_RESOLUTION = { fast: 1024, normal: 1024, best: 1536 };

/** ResolutionSelector's choices and their width/height ratio. */
const SELECTOR_RATIOS = [['1:1 (Square)', 1], ['2:3 (Portrait Photo)', 2 / 3], ['3:2 (Photo)', 3 / 2], ['3:4 (Portrait Standard)', 3 / 4], ['4:3 (Standard)', 4 / 3], ['9:16 (Portrait Widescreen)', 9 / 16], ['16:9 (Widescreen)', 16 / 9], ['21:9 (Ultrawide)', 21 / 9]];

/** The ResolutionSelector choice closest to an image's shape, or null when unknown. */
export function ratioOf({ width, height } = {}) {
	if (!width || !height) return null;
	const r = Math.log(width / height);
	return SELECTOR_RATIOS.reduce((best, c) => (Math.abs(Math.log(c[1]) - r) < Math.abs(Math.log(best[1]) - r) ? c : best))[0];
}

/** A width and height with the image's shape, about `area` pixels, multiples of 16. */
export function sizeOf({ width, height } = {}, area) {
	if (!width || !height) return null;
	const k = Math.sqrt(area / (width * height));
	const round = (v) => Math.max(256, Math.round((v * k) / 16) * 16);
	return [round(width), round(height)];
}

/**
 * LTX-2.5 makes a person talking to the camera when the prompt leaves room
 * for it. Unless the prompt asks for speech, keep that out.
 */
const LTX_NEGATIVE = 'pc game, console game, video game, cartoon, childish, ugly';
const NO_SPEECH = 'talking head, person talking to the camera, speaking, lip sync, dialogue, narration';
const ASKS_FOR_SPEECH = /\b(talk|talks|talking|speak|speaks|speaking|say|says|saying|sing|sings|singing|voice|dialogue|narrat|interview|parle|chante)/i;
export function ltxNegative(p) {
	const parts = [p.negative || LTX_NEGATIVE];
	if (!ASKS_FOR_SPEECH.test(p.prompt)) parts.push(NO_SPEECH);
	return parts.join(', ');
}

/** Write `value` into node `id` input `name`; the node and input must exist. */
/**
 * The Qwen prompt rewriter (TextGenerate) as the templates ship it can run to
 * 4096 tokens: about 3 min on one Spark, before the image even starts, and a
 * prompt far past what the text encoder reads. A rewritten prompt is a few
 * hundred tokens; the presence penalty stops it going round in circles.
 */
const REWRITE_MAX_TOKENS = 512;
const REWRITE_PRESENCE_PENALTY = 1.5;
const capRewrite = (g, id) => {
	put(g, id, 'max_length', REWRITE_MAX_TOKENS);
	put(g, id, 'sampling_mode.presence_penalty', REWRITE_PRESENCE_PENALTY);
};

function put(graph, id, name, value) {
	const node = graph[id];
	if (!node) throw new Error(`graph has no node ${id}`);
	if (!(name in node.inputs)) throw new Error(`node ${id} (${node.class_type}) has no input ${name}`);
	if (Array.isArray(node.inputs[name])) throw new Error(`node ${id} input ${name} is a link`);
	node.inputs[name] = value;
}

const qwenT2i = (unet) => ({
	graph: 'qwen_t2i',
	targets: [['459:474', 'on_false'], ['459:471', 'prompt'], ['459:452', 'negative_prompt'], ['459:458', 'seed'], ['459:471', 'sampling_mode.seed'], ['459:458', 'steps'], ['13', 'aspect_ratio'], ['459:474', 'switch'], ['459:451', 'unet_name'], ['459:471', 'max_length'], ['459:471', 'sampling_mode.presence_penalty'], ['461', 'filename_prefix']],
	apply(g, p) {
		put(g, '459:474', 'on_false', p.prompt);
		put(g, '459:471', 'prompt', p.prompt);
		put(g, '459:452', 'negative_prompt', p.negative ?? '');
		put(g, '459:458', 'seed', p.seed);
		put(g, '459:471', 'sampling_mode.seed', p.seed);
		put(g, '459:458', 'steps', p.steps ?? QWEN_STEPS[p.quality]);
		put(g, '13', 'aspect_ratio', IMAGE_RATIO[p.aspect]);
		put(g, '459:474', 'switch', p.enhance === true);
		put(g, '459:451', 'unet_name', unet);
		capRewrite(g, '459:471');
	},
	save: ['461', 'filename_prefix'],
});

const ltx = (graph, i2v) => {
	const s = i2v ? '398' : '405';
	const ratio = i2v ? '403' : '409';
	return {
		graph,
		targets: [[`${s}:376`, 'value'], [`${s}:373`, 'text'], [`${s}:339`, 'noise_seed'], [`${s}:380`, 'sampling_mode.seed'], [`${s}:362`, 'value'], [ratio, 'aspect_ratio'], [`${s}:383`, 'value'], ...(i2v ? [['395', 'image']] : []), ['75', 'filename_prefix']],
		apply(g, p) {
			put(g, `${s}:376`, 'value', p.prompt);
			put(g, `${s}:373`, 'text', ltxNegative(p));
			put(g, `${s}:339`, 'noise_seed', p.seed);
			put(g, `${s}:380`, 'sampling_mode.seed', p.seed);
			// frames = seconds * 24 + 1 (the graph's own expression): 8k+1 for whole seconds.
			put(g, `${s}:362`, 'value', p.seconds);
			put(g, ratio, 'aspect_ratio', (i2v && ratioOf(p.shape)) || VIDEO_RATIO[p.aspect]);
			put(g, `${s}:383`, 'value', p.enhance === true);
			if (i2v) put(g, '395', 'image', p.image);
		},
		save: ['75', 'filename_prefix'],
	};
};

// MiniMax H3: one subgraph per template ('140' text, '105' image). Fast turns
// on the template's 8-step turbo LoRA; normal and best run 20 and 30 steps.
const H3_STEPS = { fast: 8, normal: 20, best: 30 };
const H3_MEGAPIXELS = { fast: 0.4, normal: 0.4, best: 0.6 };
const h3 = (graph, i2v) => {
	const s = i2v ? '105' : '140';
	const n = i2v
		? { prompt: '104', seed: '15', seconds: '111', lora: '126', steps: '124', fastSteps: '125' }
		: { prompt: '131', seed: '129', seconds: '133', lora: '139', steps: '137', fastSteps: '138' };
	const id = (k) => `${s}:${n[k]}`;
	return {
		graph,
		targets: [[id('prompt'), 'prompt'], [id('seed'), 'noise_seed'], [id('seconds'), 'value'], [id('lora'), 'value'], [id('steps'), 'value'], [id('fastSteps'), 'value'], ['115', 'aspect_ratio'], ['115', 'megapixels'], ...(i2v ? [['114', 'image']] : []), ['92', 'filename_prefix']],
		apply(g, p) {
			const fast = p.quality === 'fast';
			put(g, id('prompt'), 'prompt', p.prompt);
			put(g, id('seed'), 'noise_seed', p.seed);
			// frames = the 17k+5 grid at 24 fps (the graph's own expression).
			put(g, id('seconds'), 'value', p.seconds);
			put(g, id('lora'), 'value', fast);
			put(g, fast ? id('fastSteps') : id('steps'), 'value', p.steps ?? H3_STEPS[p.quality]);
			put(g, '115', 'aspect_ratio', (i2v && ratioOf(p.shape)) || VIDEO_RATIO[p.aspect]);
			put(g, '115', 'megapixels', H3_MEGAPIXELS[p.quality]);
			if (i2v) put(g, '114', 'image', p.image);
		},
		save: ['92', 'filename_prefix'],
	};
};

const wan = (graph, i2v) => {
	const ids = i2v
		? { prompt: '129:93', negative: '129:89', seed: '129:86', size: '129:98', seconds: '129:161', lora: '129:131', fastSteps: '129:118', fullSteps: '129:128', save: '108' }
		: { prompt: '128:89', negative: '128:72', seed: '128:81', size: '128:74', seconds: '128:126', lora: '128:129', fastSteps: '128:117', fullSteps: '128:114', save: '80' };
	return {
		graph,
		targets: [[ids.prompt, 'text'], [ids.negative, 'text'], [ids.seed, 'noise_seed'], [ids.size, 'width'], [ids.size, 'height'], [ids.seconds, 'value'], [ids.lora, 'value'], [ids.fastSteps, 'value'], [ids.fullSteps, 'value'], ...(i2v ? [['97', 'image']] : []), [ids.save, 'filename_prefix']],
		apply(g, p) {
			const lightx2v = p.quality !== 'best';
			put(g, ids.prompt, 'text', p.prompt);
			if (p.negative) put(g, ids.negative, 'text', p.negative);
			put(g, ids.seed, 'noise_seed', p.seed);
			const [w, h] = (i2v && sizeOf(p.shape, 832 * 480)) || WAN_SIZE[p.aspect];
			put(g, ids.size, 'width', w);
			put(g, ids.size, 'height', h);
			// frames = floor(seconds * 16) + 1: 4k+1 for whole seconds.
			put(g, ids.seconds, 'value', p.seconds);
			put(g, ids.lora, 'value', lightx2v);
			if (p.steps) put(g, lightx2v ? ids.fastSteps : ids.fullSteps, 'value', p.steps);
			if (i2v) put(g, '97', 'image', p.image);
		},
		save: [ids.save, 'filename_prefix'],
	};
};

const sulphur = (graph, i2v) => ({
	graph,
	targets: [['29', 'value'], ['41', 'text'], ['2', 'noise_seed'], ['27', 'value'], ['47', 'steps'], ...(i2v ? [['67', 'image']] : [['40', 'value'], ['25', 'value']]), ['45', 'filename_prefix']],
	apply(g, p) {
		put(g, '29', 'value', p.prompt);
		if (p.negative) put(g, '41', 'text', p.negative);
		put(g, '2', 'noise_seed', p.seed);
		put(g, '27', 'value', p.seconds * 24 + 1); // 8k+1 at 24 fps
		if (p.steps) put(g, '47', 'steps', p.steps);
		if (i2v) put(g, '67', 'image', p.image);
		else {
			const [w, h] = SULPHUR_SIZE[p.aspect];
			put(g, '40', 'value', w);
			put(g, '25', 'value', h);
		}
	},
	save: ['45', 'filename_prefix'],
});

const flux = {
	graph: 'flux2_t2i',
	targets: [['62:6', 'text'], ['62:25', 'noise_seed'], ['62:95', 'value'], ['62:90', 'value'], ['62:92', 'value'], ['62:48', 'width'], ['62:48', 'height'], ['62:47', 'width'], ['62:47', 'height'], ['9', 'filename_prefix']],
	apply(g, p) {
		const turbo = p.quality !== 'best';
		put(g, '62:6', 'text', p.prompt);
		put(g, '62:25', 'noise_seed', p.seed);
		put(g, '62:95', 'value', turbo);
		if (p.steps) put(g, turbo ? '62:92' : '62:90', 'value', p.steps);
		const [w, h] = FLUX_SIZE[p.aspect];
		for (const id of ['62:48', '62:47']) {
			put(g, id, 'width', w);
			put(g, id, 'height', h);
		}
	},
	save: ['9', 'filename_prefix'],
};

const qwenEdit = (unet) => ({
	graph: 'qwen_edit',
	targets: [['459:484', 'on_false'], ['459:500', 'prompt'], ['459:474', 'negative_prompt'], ['459:458', 'seed'], ['459:500', 'sampling_mode.seed'], ['459:458', 'steps'], ['459:484', 'switch'], ['470', 'image'], ['459:500', 'max_length'], ['459:500', 'sampling_mode.presence_penalty'], ['459:474', 'resolution'], ['459:451', 'unet_name'], ['461', 'filename_prefix']],
	apply(g, p) {
		put(g, '459:484', 'on_false', p.prompt);
		put(g, '459:500', 'prompt', p.prompt);
		put(g, '459:474', 'negative_prompt', p.negative ?? '');
		put(g, '459:458', 'seed', p.seed);
		put(g, '459:500', 'sampling_mode.seed', p.seed);
		put(g, '459:458', 'steps', p.steps ?? QWEN_STEPS[p.quality]);
		put(g, '459:484', 'switch', p.enhance === true);
		put(g, '470', 'image', p.image);
		put(g, '459:474', 'resolution', EDIT_RESOLUTION[p.quality] ?? 1024);
		put(g, '459:451', 'unet_name', unet);
		capRewrite(g, '459:500');
	},
	save: ['461', 'filename_prefix'],
});

/**
 * id, label and description in plain words; engine; kind; knobs the UI shows;
 * estimate(params) in seconds.
 */
const DEFS = [
	{
		id: 'image_fast', label: 'Quick image', engine: 'Qwen-Image 2.1', kind: 'image',
		description: 'Good all-round pictures and readable text in images, in about half a minute.',
		knobs: { negative: true, aspect: true, quality: true, steps: [4, 60], enhance: true },
		estimate: (p) => 35 * stepScale(p, QWEN_STEPS),
		...qwenT2i('qwen_image_2.1_int8_convrot.safetensors'),
	},
	{
		id: 'image_best', label: 'Best image', engine: 'FLUX.2 dev', kind: 'image',
		description: 'The most detailed pictures. Fast and normal use the turbo LoRA (8 steps); best runs the full 20 steps.',
		knobs: { aspect: true, quality: true, steps: [4, 50] },
		estimate: (p) => (p.quality === 'best' ? 200 : 95),
		...flux,
	},
	{
		id: 'image_edit', label: 'Edit an image', engine: 'Qwen-Image 2.1 edit', kind: 'image', needsImage: true,
		description: 'Change an image you give it: say what to change. The result keeps the image\'s size.',
		knobs: { negative: true, quality: true, steps: [4, 60], enhance: true, image: true },
		estimate: (p) => 45 * stepScale(p, QWEN_STEPS),
		...qwenEdit('qwen_image_2.1_int8_convrot.safetensors'),
	},
	{
		id: 'image_edit_uncensored', label: 'Uncensored edit', engine: 'Noct-Q V4 edit (Qwen-Image 2.1 finetune)', kind: 'image', needsImage: true, uncensored: true,
		description: 'Change an image you give it, without the content filter of the base model. The result keeps the image\'s size.',
		knobs: { negative: true, quality: true, steps: [4, 60], enhance: true, image: true },
		estimate: (p) => 50 * stepScale(p, QWEN_STEPS),
		...qwenEdit('NoctQ_V4_int8_convrot.safetensors'),
	},
	{
		id: 'image_uncensored', label: 'Uncensored image', engine: 'Noct-Q V4 (Qwen-Image 2.1 finetune)', kind: 'image', uncensored: true,
		description: 'Pictures without the content filter of the base model.',
		knobs: { negative: true, aspect: true, quality: true, steps: [4, 60], enhance: true },
		estimate: (p) => 85 * stepScale(p, QWEN_STEPS),
		...qwenT2i('NoctQ_V4_int8_convrot.safetensors'),
	},
	{
		id: 'video_fast', label: 'Quick video', engine: 'LTX-2.5', kind: 'video', sound: true,
		description: 'A short clip with sound, from a description, in about two minutes.',
		knobs: { negative: true, aspect: true, seconds: [2, 10, 5], enhance: true },
		estimate: (p) => 30 + 20 * p.seconds,
		...ltx('ltx25_t2v', false),
	},
	{
		id: 'video_fast_from_image', label: 'Quick video from an image', engine: 'LTX-2.5', kind: 'video', sound: true, needsImage: true,
		description: 'Brings a picture to life: the image is the first frame. The size follows the image.',
		knobs: { negative: true, seconds: [2, 10, 5], enhance: true, image: true },
		estimate: (p) => 35 + 20 * p.seconds,
		...ltx('ltx25_i2v', true),
	},
	{
		id: 'video_uncensored', label: 'Uncensored video with sound', engine: 'Sulphur 2 (LTX-2.3 finetune)', kind: 'video', sound: true, uncensored: true,
		description: 'A clip with sound, without the content filter of the base model.',
		knobs: { negative: true, aspect: true, seconds: [2, 10, 5], steps: [4, 16] },
		estimate: (p) => 60 + 20 * p.seconds,
		...sulphur('sulphur2_t2v', false),
	},
	{
		id: 'video_uncensored_from_image', label: 'Uncensored video with sound from an image', engine: 'Sulphur 2 (LTX-2.3 finetune)', kind: 'video', sound: true, uncensored: true, needsImage: true,
		description: 'Brings a picture to life with sound, without the content filter. The size follows the image.',
		knobs: { negative: true, seconds: [2, 10, 5], steps: [4, 16], image: true },
		estimate: (p) => 65 + 20 * p.seconds,
		...sulphur('sulphur2_i2v', true),
	},
	{
		id: 'video_h3', label: 'MiniMax H3 video', engine: 'MiniMax H3', kind: 'video', sound: true,
		description: 'Up to 10 s with sound, strong motion and camera work. Fast uses the 8-step turbo LoRA. MiniMax H3 community license: personal use, not in the EU, UK, US or South Korea.',
		knobs: { aspect: true, seconds: [4, 10, 5], quality: true, steps: [4, 40] },
		estimate: (p) => (p.quality === 'fast' ? 140 : p.quality === 'best' ? 650 : 300) * (p.seconds / 5),
		...h3('h3_t2v', false),
	},
	{
		id: 'video_h3_from_image', label: 'MiniMax H3 video from an image', engine: 'MiniMax H3', kind: 'video', sound: true, needsImage: true,
		description: 'Brings a picture to life with sound (the image is the first frame). The shape follows the image. MiniMax H3 community license: personal use, not in the EU, UK, US or South Korea.',
		knobs: { seconds: [4, 10, 5], quality: true, steps: [4, 40], image: true },
		estimate: (p) => (p.quality === 'fast' ? 140 : p.quality === 'best' ? 650 : 300) * (p.seconds / 5),
		...h3('h3_i2v', true),
	},
	{
		id: 'video_cinematic', label: 'Cinematic video', engine: 'Wan 2.2 14B', kind: 'video',
		description: 'Smooth, film-like motion, no sound. Fast and normal use the 4-step LoRA; best runs 20 steps (over ten minutes).',
		knobs: { negative: true, aspect: true, seconds: [2, 8, 5], quality: true, steps: [2, 40] },
		estimate: (p) => (p.quality === 'best' ? 740 : 200) * (p.seconds / 5),
		...wan('wan22_t2v', false),
	},
	{
		id: 'video_cinematic_from_image', label: 'Cinematic video from an image', engine: 'Wan 2.2 14B', kind: 'video', needsImage: true,
		description: 'Film-like motion from a picture (the first frame), no sound. The size follows the image.',
		knobs: { negative: true, seconds: [2, 8, 5], quality: true, steps: [2, 40], image: true },
		estimate: (p) => (p.quality === 'best' ? 740 : 200) * (p.seconds / 5),
		...wan('wan22_i2v', true),
	},
];

function stepScale(p, table) {
	return p.steps ? p.steps / table.normal : table[p.quality] / table.normal;
}

const graphs = new Map();
function loadGraph(name) {
	if (!graphs.has(name)) graphs.set(name, readFileSync(join(here, 'graphs', `${name}.json`), 'utf8'));
	return JSON.parse(graphs.get(name));
}

/** Checks a request and fills defaults. Throws { status: 400 } on bad input. */
function normalizer(def) {
	return (input = {}) => {
		const bad = (message) => Object.assign(new Error(message), { status: 400 });
		const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
		if (!prompt) throw bad('prompt is required.');
		if (prompt.length > 4000) throw bad('prompt is limited to 4000 characters.');
		const out = { prompt };
		if (def.knobs.negative && typeof input.negative === 'string' && input.negative.trim()) out.negative = input.negative.trim().slice(0, 2000);
		const aspect = input.aspect ?? input.size;
		if (aspect !== undefined && aspect !== null && aspect !== '' && !ASPECTS.includes(aspect)) throw bad(`aspect must be one of ${ASPECTS.join(', ')}.`);
		out.aspect = ASPECTS.includes(aspect) ? aspect : def.kind === 'video' ? 'widescreen' : 'square';
		out.quality = QUALITIES.includes(input.quality) ? input.quality : 'normal';
		if (def.knobs.seconds) {
			const [min, max, dflt] = def.knobs.seconds;
			const s = input.seconds === undefined || input.seconds === null || input.seconds === '' ? dflt : Math.round(Number(input.seconds));
			if (!Number.isFinite(s) || s < min || s > max) throw bad(`seconds must be ${min} to ${max}.`);
			out.seconds = s;
		}
		if (input.seed !== undefined && input.seed !== null && input.seed !== '') {
			const seed = Number(input.seed);
			if (!Number.isSafeInteger(seed) || seed < 0 || seed >= MAX_SEED) throw bad('seed must be a whole number from 0.');
			out.seed = seed;
		} else {
			out.seed = Math.floor(Math.random() * 2 ** 32);
		}
		if (input.steps !== undefined && input.steps !== null && input.steps !== '' && def.knobs.steps) {
			const [min, max] = def.knobs.steps;
			const steps = Math.round(Number(input.steps));
			if (!Number.isFinite(steps) || steps < min || steps > max) throw bad(`steps must be ${min} to ${max}.`);
			out.steps = steps;
		}
		if (def.knobs.enhance) {
			// Short prompts give poor results, detailed ones only wait for the rewriter.
			const rewrite = REWRITES.includes(input.rewrite) ? input.rewrite : input.enhance === true ? 'on' : input.enhance === false ? 'off' : 'auto';
			out.rewrite = rewrite;
			out.enhance = rewrite === 'on' || (rewrite === 'auto' && words(prompt) < REWRITE_AUTO_WORDS);
		}
		if (def.knobs.image && typeof input.image === 'string' && input.image) out.image = input.image;
		return out;
	};
}

export const PRESETS = DEFS.map((def) => ({
	...def,
	needsImage: def.needsImage === true,
	normalize: normalizer(def),
	estimate: (p) => Math.round(def.estimate(p)),
}));
export const PRESET_IDS = PRESETS.map((p) => p.id);

export function getPreset(id) {
	return PRESETS.find((p) => p.id === id) ?? null;
}

/**
 * The API graph for a job: the preset's graph with the knobs written in.
 * @param preset - from getPreset
 * @param params - normalized params; image is the ComfyUI input name by now.
 */
export function buildGraph(preset, params) {
	const graph = loadGraph(preset.graph);
	preset.apply(graph, params);
	put(graph, preset.save[0], preset.save[1], `studio/${preset.id}`);
	for (const node of Object.values(graph)) delete node._meta;
	return graph;
}

/** The model files a job's graph loads (what a ComfyUI must have to run it). */
export function requiredFiles(preset, params = {}) {
	if (!preset) return [];
	const graph = buildGraph(preset, { ...params, image: params.image ? 'studio/input.png' : params.image, shape: params.shape ?? {} });
	const files = new Set();
	for (const node of Object.values(graph)) {
		for (const value of Object.values(node.inputs ?? {})) {
			if (typeof value === 'string' && /\.(safetensors|ckpt|pt|pth|bin|gguf)$/i.test(value)) files.add(value);
		}
	}
	return [...files];
}

/** The presets as the UI and the tools list them. */
export function listPresets() {
	return PRESETS.map((p) => {
		const defaults = p.normalize({ prompt: 'x', seed: 0 });
		return {
			id: p.id,
			label: p.label,
			description: p.description,
			engine: p.engine,
			kind: p.kind,
			sound: p.sound === true,
			uncensored: p.uncensored === true,
			needsImage: p.needsImage,
			estimateS: p.estimate(defaults),
			knobs: {
				negative: p.knobs.negative === true,
				aspect: p.knobs.aspect ? ASPECTS : null,
				seconds: p.knobs.seconds ? { min: p.knobs.seconds[0], max: p.knobs.seconds[1], default: p.knobs.seconds[2] } : null,
				quality: p.knobs.quality ? QUALITIES : null,
				steps: p.knobs.steps ? { min: p.knobs.steps[0], max: p.knobs.steps[1] } : null,
				enhance: p.knobs.enhance === true,
				image: p.knobs.image === true,
				seed: true,
			},
			defaults: { aspect: defaults.aspect, quality: defaults.quality, ...(defaults.seconds ? { seconds: defaults.seconds } : {}), ...(defaults.rewrite ? { rewrite: defaults.rewrite } : {}) },
		};
	});
}
