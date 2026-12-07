/**
 * The Studio's ComfyUI graphs against ComfyUI's own /object_info, dumped from
 * ComfyUI 423cbd2 with the pinned Manager, KJNodes and LTXVideo (the commits
 * README.md names) and the model files installed on
 * node-1 (fixtures/object_info.json; README.md says how to dump it again).
 * No network.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { GRAPHS, buildOne, loadObjectInfo, serialize } from './build-graphs.mjs';
import { mapWidgets } from './convert.mjs';
import { PRESETS, buildGraph, getPreset, listPresets, ASPECTS, QUALITIES } from './presets.js';
import { validateGraph } from './validate.mjs';

const objectInfo = loadObjectInfo();
const here = new URL('.', import.meta.url);
const readGraph = (id) => JSON.parse(readFileSync(new URL(`graphs/${id}.json`, here), 'utf8'));

/** The model files on node-1 (its ComfyUI models folder). */
const INSTALLED = {
	diffusion_models: ['qwen_image_2.1_int8_convrot.safetensors', 'NoctQ_V4_int8_convrot.safetensors', 'flux2_dev_fp8mixed.safetensors', 'ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors', 'wan2.2_t2v_high_noise_14B_fp8_scaled.safetensors', 'wan2.2_t2v_low_noise_14B_fp8_scaled.safetensors', 'wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors', 'wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors', 'minimax_h3_fl2va_pruned_int8_convrot.safetensors'],
	checkpoints: ['sulphur_dev_fp8mixed.safetensors'],
	loras: ['Flux2TurboComfyv2.safetensors', 'ltx-2.3-22b-distilled-lora-1.1_fro90_ceil72_condsafe.safetensors', 'wan2.2_t2v_lightx2v_4steps_lora_v1.1_high_noise.safetensors', 'wan2.2_t2v_lightx2v_4steps_lora_v1.1_low_noise.safetensors', 'wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors', 'wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors', 'minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors'],
	text_encoders: ['qwen3.5_9b_qwen_image_2.1_pe_t2i.int8_convrot.safetensors', 'qwen3.5_9b_qwen_image_2.1_pe_i2i.int8_convrot.safetensors', 'mistral_3_small_flux2_fp8.safetensors', 'gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors', 'umt5_xxl_fp8_e4m3fn_scaled.safetensors', 'gemma_3_12B_it_fp4_mixed.safetensors', 'qwen3vl_8b_int8_convrot.safetensors', 'gemma4_e2b_it_int8_convrot.safetensors', 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors'],
	vae: ['qwen_image_2.1_vae_bf16.safetensors', 'flux2-vae.safetensors', 'ltx-2.5-video-vae-bf16.safetensors', 'ltx-2.5-audio-vae-bf16.safetensors', 'wan_2.1_vae.safetensors', 'taeltx2_3.safetensors', 'minimax_h3_video_vae_int8_convrot.safetensors', 'minimax_h3_audio_vae_fp32.safetensors'],
	latent_upscale_models: ['ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors', 'ltx-2.3-spatial-upscaler-x2-1.1.safetensors'],
};
const ALL_FILES = new Set(Object.values(INSTALLED).flat());

/** Every model file name a graph refers to. */
function modelFiles(graph) {
	return Object.values(graph).flatMap((n) => Object.values(n.inputs)).filter((v) => typeof v === 'string' && /\.(safetensors|ckpt|pt|gguf)$/.test(v));
}

test('the committed graphs are the conversion of the templates', () => {
	for (const entry of GRAPHS) {
		const current = readFileSync(new URL(`graphs/${entry.id}.json`, here), 'utf8');
		assert.equal(current, serialize(buildOne(entry, objectInfo)), `graphs/${entry.id}.json is stale: run node studio/build-graphs.mjs`);
	}
});

test('every graph is valid for ComfyUI at the pinned commit', () => {
	for (const entry of GRAPHS) {
		const graph = readGraph(entry.id);
		assert.deepEqual(validateGraph(graph, objectInfo), [], entry.id);
		for (const file of modelFiles(graph)) assert.ok(ALL_FILES.has(file), `${entry.id}: ${file} is not installed on node-1`);
	}
});

test('the validator catches what ComfyUI would refuse', () => {
	const graph = readGraph('qwen_t2i');
	delete graph['459:458'].inputs.steps;
	graph['459:457'].inputs.vae = ['459:454', 3];
	graph['459:456'].inputs.width = ['missing', 0];
	graph['459:451'].inputs.unet_name = 'not_here.safetensors';
	graph['459:458'].inputs.sampler_name = 'no_such_sampler';
	graph['459:480'].class_type = 'NoSuchNode';
	const problems = validateGraph(graph, objectInfo).join('\n');
	for (const want of [/required input steps is missing/, /has no output 3/, /missing node missing/, /not_here.safetensors/, /no_such_sampler/, /unknown class_type NoSuchNode/]) assert.match(problems, want);
});

test('widget values map to input names (control values, dynamic combos)', () => {
	assert.deepEqual(mapWidgets(objectInfo.KSampler, [7, 'randomize', 20, 1.5, 'euler', 'simple', 1]), { seed: 7, steps: 20, cfg: 1.5, sampler_name: 'euler', scheduler: 'simple', denoise: 1 });
	assert.deepEqual(mapWidgets(objectInfo.LoadImage, ['a.png', 'image']), { image: 'a.png' });
	const tg = mapWidgets(objectInfo.TextGenerate, ['p', 4096, 'on', 1, 20, 0.95, 0, 1, 5, 1.5, true, true, 'auto']);
	assert.equal(tg['sampling_mode.top_k'], 20);
	assert.equal(tg['sampling_mode.seed'], 5);
	assert.equal(tg['sampling_mode.presence_penalty'], 1.5);
	assert.equal(tg.thinking, true);
	assert.deepEqual(mapWidgets(objectInfo.LTXVEmptyLatentAudio, [97, 25, 1]), { frames_number: 97, frame_rate: 25, batch_size: 1 });
});

test('every preset fills a valid graph for every knob value', () => {
	for (const preset of PRESETS) {
		const graph = readGraph(preset.graph);
		for (const [id, name] of preset.targets) {
			assert.ok(graph[id], `${preset.id}: node ${id}`);
			assert.ok(name in graph[id].inputs, `${preset.id}: ${id}.${name}`);
			assert.ok(!Array.isArray(graph[id].inputs[name]), `${preset.id}: ${id}.${name} is a link, not a value`);
		}
		const seconds = preset.knobs.seconds ? [preset.knobs.seconds[0], preset.knobs.seconds[1]] : [undefined];
		for (const aspect of ASPECTS) for (const quality of QUALITIES) for (const s of seconds) for (const enhance of [false, true]) {
			const params = preset.normalize({ prompt: 'a lighthouse at dusk', negative: 'blurry', aspect, quality, seconds: s, seed: 123, enhance, image: 'x.png' });
			const built = buildGraph(preset, { ...params, image: 'studio/x.png' });
			const problems = validateGraph(built, objectInfo);
			assert.deepEqual(problems, [], `${preset.id} ${aspect} ${quality} ${s}`);
			const text = JSON.stringify(built);
			assert.ok(text.includes('a lighthouse at dusk'), `${preset.id}: the prompt is in the graph`);
			assert.ok(text.includes('"studio/'), `${preset.id}: outputs are saved under studio/`);
			if (preset.needsImage) assert.ok(text.includes('studio/x.png'), `${preset.id}: the input image is in the graph`);
			for (const file of modelFiles(built)) assert.ok(ALL_FILES.has(file), `${preset.id}: ${file}`);
		}
	}
});

test('video lengths follow each model\'s frame rule', () => {
	for (const preset of PRESETS.filter((p) => p.kind === 'video')) {
		const [min, max] = preset.knobs.seconds;
		for (let s = min; s <= max; s++) {
			const g = buildGraph(preset, { ...preset.normalize({ prompt: 'x', seconds: s }), image: 'x.png' });
			let frames;
			if (preset.graph.startsWith('ltx25')) {
				const sub = preset.graph === 'ltx25_i2v' ? '398' : '405';
				assert.equal(g[`${sub}:378`].inputs.expression, 'a * b + 1');
				frames = g[`${sub}:362`].inputs.value * g[`${sub}:361`].inputs.value + 1;
				assert.equal((frames - 1) % 8, 0, `${preset.id} ${s}s: LTX frames are 8k+1`);
			} else if (preset.graph.startsWith('sulphur2')) {
				frames = g['27'].inputs.value;
				assert.equal((frames - 1) % 8, 0, `${preset.id} ${s}s: LTX frames are 8k+1`);
				assert.equal(g['26'].inputs.value, 24);
			} else if (preset.graph.startsWith('h3')) {
				const [sec, len] = preset.graph === 'h3_i2v' ? ['105:111', '105:107'] : ['140:133', '140:132'];
				assert.equal(g[len].inputs.expression, 'max(5, round(a * 24)) + (5 - (max(5, round(a * 24)) % 17)) % 17');
				const raw = Math.max(5, Math.round(g[sec].inputs.value * 24));
				frames = raw + ((5 - (raw % 17)) % 17 + 17) % 17;
				assert.equal((frames - 5) % 17, 0, `${preset.id} ${s}s: H3 frames are 17k+5`);
			} else {
				const [sec, fps] = preset.graph === 'wan22_i2v' ? ['129:161', '129:162'] : ['128:126', '128:125'];
				frames = Math.floor(g[sec].inputs.value * g[fps].inputs.value) + 1;
				assert.equal((frames - 1) % 4, 0, `${preset.id} ${s}s: Wan frames are 4k+1`);
			}
			assert.ok(frames > s * 15, `${preset.id}: ${frames} frames for ${s}s`);
		}
	}
	assert.equal(getPreset('video_fast').normalize({ prompt: 'x' }).seconds, 5);
	const ltx = buildGraph(getPreset('video_fast'), getPreset('video_fast').normalize({ prompt: 'x' }));
	assert.equal(ltx['405:362'].inputs.value * 24 + 1, 121, '5 s of LTX-2.5 is 121 frames');
});

test('knob checks', () => {
	const p = getPreset('image_fast');
	assert.throws(() => p.normalize({}), /prompt is required/);
	assert.throws(() => p.normalize({ prompt: 'x', aspect: 'round' }), /aspect must be/);
	assert.throws(() => p.normalize({ prompt: 'x', steps: 1000 }), /steps must be/);
	assert.throws(() => p.normalize({ prompt: 'x', seed: -1 }), /seed must be/);
	assert.throws(() => getPreset('video_fast').normalize({ prompt: 'x', seconds: 60 }), /seconds must be/);
	assert.equal(p.normalize({ prompt: ' x ' }).prompt, 'x');
	assert.equal(typeof p.normalize({ prompt: 'x' }).seed, 'number');
	const flux = getPreset('image_best');
	assert.equal(buildGraph(flux, flux.normalize({ prompt: 'x' }))['62:95'].inputs.value, true, 'normal FLUX.2 uses the turbo LoRA');
	assert.equal(buildGraph(flux, flux.normalize({ prompt: 'x', quality: 'best' }))['62:95'].inputs.value, false);
	const wan = getPreset('video_cinematic');
	assert.equal(buildGraph(wan, wan.normalize({ prompt: 'x' }))['128:129'].inputs.value, true, 'normal Wan uses the 4-step LoRA');
	const noct = buildGraph(getPreset('image_uncensored'), getPreset('image_uncensored').normalize({ prompt: 'x' }));
	assert.equal(noct['459:451'].inputs.unet_name, 'NoctQ_V4_int8_convrot.safetensors');
	const list = listPresets();
	assert.deepEqual(list.map((x) => x.id), ['image_fast', 'image_best', 'image_edit', 'image_edit_uncensored', 'image_uncensored', 'video_fast', 'video_fast_from_image', 'video_uncensored', 'video_uncensored_from_image', 'video_h3', 'video_h3_from_image', 'video_cinematic', 'video_cinematic_from_image']);
	for (const x of list) assert.ok(x.estimateS > 0 && x.label && x.description, x.id);
});

test('the prompt rewriter: auto rewrites only short prompts, on and off (and the older enhance) decide alone', async () => {
	const { getPreset, REWRITE_AUTO_WORDS } = await import('./presets.js');
	const long = Array.from({ length: REWRITE_AUTO_WORDS }, (_, i) => `w${i}`).join(' ');
	for (const id of ['image_fast', 'image_edit', 'video_fast', 'video_fast_from_image']) {
		const p = getPreset(id);
		assert.deepEqual([p.normalize({ prompt: 'x' }).rewrite, p.normalize({ prompt: 'x' }).enhance], ['auto', true], id);
		assert.equal(p.normalize({ prompt: long }).enhance, false, id);
		assert.equal(p.normalize({ prompt: long, rewrite: 'on' }).enhance, true, id);
		assert.equal(p.normalize({ prompt: 'x', rewrite: 'off' }).enhance, false, id);
		assert.equal(p.normalize({ prompt: 'x', enhance: false }).enhance, false, id);
		assert.equal(p.normalize({ prompt: long, enhance: true }).enhance, true, id);
	}
	assert.equal(getPreset('image_best').normalize({ prompt: 'x' }).rewrite, undefined, 'no rewriter, no knob');
});

test('the uncensored edit is the edit graph with the Noct-Q UNet', () => {
	const p = getPreset('image_edit_uncensored');
	assert.equal(p.uncensored, true);
	const g = buildGraph(p, p.normalize({ prompt: 'x', seed: 1, image: 'x.png' }));
	assert.equal(g['459:451'].inputs.unet_name, 'NoctQ_V4_int8_convrot.safetensors');
	assert.equal(g['470'].inputs.image, 'x.png');
	const plain = buildGraph(getPreset('image_edit'), getPreset('image_edit').normalize({ prompt: 'x', seed: 1, image: 'x.png' }));
	assert.equal(plain['459:451'].inputs.unet_name, 'qwen_image_2.1_int8_convrot.safetensors');
});

test('an edit renders near 1 MP, and the prompt rewriter is capped', () => {
	const edit = getPreset('image_edit');
	const g = buildGraph(edit, edit.normalize({ prompt: 'x', seed: 1, image: 'x.png' }));
	assert.equal(g['459:474'].inputs.resolution, 1024, 'not the photo\'s own size');
	assert.equal(g['459:500'].inputs.max_length, 512);
	assert.ok(g['459:500'].inputs['sampling_mode.presence_penalty'] > 0);
	const best = buildGraph(edit, edit.normalize({ prompt: 'x', seed: 1, image: 'x.png', quality: 'best' }));
	assert.equal(best['459:474'].inputs.resolution, 1536);
	const t2i = buildGraph(getPreset('image_fast'), getPreset('image_fast').normalize({ prompt: 'x', seed: 1 }));
	assert.equal(t2i['459:471'].inputs.max_length, 512);
});

test('a video from an image takes the image\'s shape', async () => {
	const { ratioOf, sizeOf } = await import('./presets.js');
	assert.equal(ratioOf({ width: 1088, height: 1440 }), '3:4 (Portrait Standard)');
	assert.equal(ratioOf({ width: 1920, height: 1080 }), '16:9 (Widescreen)');
	assert.equal(ratioOf({ width: 1024, height: 1000 }), '1:1 (Square)');
	assert.equal(ratioOf({}), null);
	assert.deepEqual(sizeOf({ width: 1088, height: 1440 }, 832 * 480), [544, 720]);
	for (const id of ['video_fast_from_image', 'video_cinematic_from_image']) assert.equal(getPreset(id).knobs.aspect, undefined, id);
	const wan = buildGraph(getPreset('video_cinematic_from_image'), { ...getPreset('video_cinematic_from_image').normalize({ prompt: 'x', seed: 1, image: 'x.png' }), shape: { width: 1088, height: 1440 } });
	assert.deepEqual([wan['129:98'].inputs.width, wan['129:98'].inputs.height], [544, 720]);
});

test('LTX keeps talking heads out unless the prompt asks for speech', async () => {
	const { ltxNegative } = await import('./presets.js');
	const graph = buildGraph(getPreset('video_fast'), getPreset('video_fast').normalize({ prompt: 'a perfume bottle packshot', seed: 1 }));
	assert.match(graph['405:373'].inputs.text, /talking head/);
	assert.match(graph['405:373'].inputs.text, /cartoon/);
	assert.doesNotMatch(ltxNegative({ prompt: 'a woman speaking to the camera' }), /talking head/);
	assert.equal(ltxNegative({ prompt: 'a woman singing', negative: 'blur' }), 'blur');
	const i2v = buildGraph(getPreset('video_fast_from_image'), { ...getPreset('video_fast_from_image').normalize({ prompt: 'someone sits on the couch', seed: 1, image: 'x.png' }), shape: { width: 1088, height: 1440 } });
	assert.match(i2v['398:373'].inputs.text, /talking head/);
	assert.equal(i2v['403'].inputs.aspect_ratio, '3:4 (Portrait Standard)');
});
