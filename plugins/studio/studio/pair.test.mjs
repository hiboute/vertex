/**
 * pairGraph: the Studio graphs rewritten for DGX Monarch (both Sparks).
 * Run: node --test plugins/studio/studio/pair.test.mjs
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PRESETS, buildGraph, getPreset } from './presets.js';
import { pairGraph, INIT_ID } from './pair.js';

const graphOf = (id, extra = {}) => {
	const p = getPreset(id);
	const params = p.normalize({ prompt: 'a fox in the snow', seed: 7, ...extra });
	return buildGraph(p, { ...params, image: p.needsImage ? 'studio/input.png' : undefined, shape: {} });
};
const isLink = (v) => Array.isArray(v) && v.length === 2 && typeof v[1] === 'number';
const STOCK_MODEL_NODES = ['UNETLoader', 'LoraLoaderModelOnly', 'ModelSamplingSD3', 'QwenImage21Cache', 'KSampler', 'KSamplerAdvanced', 'BasicGuider', 'CFGGuider', 'BasicScheduler', 'LTXVDualCFGGuider', 'SamplerCustomAdvanced'];

test('every graph whose model path has Monarch twins converts; the rest stay on one Spark', () => {
	const pairable = PRESETS.filter((p) => pairGraph(graphOf(p.id, p.needsImage ? { image: 'x.png' } : {}))).map((p) => p.id);
	for (const id of ['image_fast', 'image_edit', 'video_fast', 'video_fast_from_image', 'video_h3', 'video_h3_from_image']) assert.ok(pairable.includes(id), id);
	// Sulphur loads a checkpoint (CheckpointLoaderSimple): no Monarch twin.
	assert.ok(!pairable.includes('video_uncensored'));
	assert.ok(!pairable.includes('video_uncensored_from_image'));
});

test('a converted graph is consistent: one Init, every link resolves, no stock node left on the model path', () => {
	for (const p of PRESETS) {
		const g = pairGraph(graphOf(p.id, p.needsImage ? { image: 'x.png' } : {}));
		if (!g) continue;
		assert.equal(Object.values(g).filter((n) => n.class_type === 'DGXMonarchInit').length, 1, p.id);
		assert.deepEqual(g[INIT_ID].inputs, { topology: 'auto', mode: 'cluster' });
		for (const [id, node] of Object.entries(g)) {
			for (const [name, v] of Object.entries(node.inputs)) {
				if (isLink(v)) assert.ok(g[String(v[0])], `${p.id} ${id}.${name} -> ${v[0]} exists`);
			}
			assert.ok(!STOCK_MODEL_NODES.includes(node.class_type), `${p.id}: ${node.class_type} left as stock`);
		}
		for (const node of Object.values(g).filter((n) => n.class_type === 'DGXMonarchUNETLoader')) assert.deepEqual(node.inputs.mesh, [INIT_ID, 0]);
	}
});

test('LTX: the dual guider with one scale becomes CFG at that scale; a split scale is not pairable', () => {
	const stock = graphOf('video_fast');
	const g = pairGraph(stock);
	const guiders = Object.values(g).filter((n) => n.class_type === 'DGXMonarchCFGGuider');
	assert.equal(guiders.length, 2);
	for (const n of guiders) assert.equal(n.inputs.cfg, 1);
	const dual = Object.values(stock).find((n) => n.class_type === 'LTXVDualCFGGuider');
	dual.inputs.audio_cfg = 2;
	assert.equal(pairGraph(stock), null);
});

test('H3: the turbo switch is resolved; with turbo the LoRA stays, without it is dropped', () => {
	const fast = pairGraph(graphOf('video_h3', { quality: 'fast' }));
	const best = pairGraph(graphOf('video_h3', { quality: 'best' }));
	const types = (g) => Object.values(g).map((n) => n.class_type);
	for (const g of [fast, best]) {
		const guider = Object.values(g).find((n) => n.class_type === 'DGXMonarchBasicGuider');
		const sched = Object.values(g).find((n) => n.class_type === 'DGXMonarchBasicScheduler');
		assert.ok(guider && sched);
		assert.ok(/^DGXMonarch(UNETLoader|LoraLoader)$/.test(g[guider.inputs.model[0]].class_type));
	}
	const stock = graphOf('video_h3', { quality: 'fast' });
	const turboOn = Object.values(stock).find((n) => n.class_type === 'PrimitiveBoolean').inputs.value;
	assert.equal(types(fast).includes('DGXMonarchLoraLoader'), turboOn);
});

test('the input graph is not changed', () => {
	const stock = graphOf('image_fast');
	const copy = structuredClone(stock);
	pairGraph(stock);
	assert.deepEqual(stock, copy);
});
