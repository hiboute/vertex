#!/usr/bin/env node
/**
 * Writes studio/graphs/<preset graph>.json (ComfyUI API format) from the UI
 * templates in studio/templates/, with studio/fixtures/object_info.json.
 *
 *   node studio/build-graphs.mjs            write the graphs
 *   node studio/build-graphs.mjs --check    fail when a graph is out of date
 *
 * Templates (see README.md, "Graphs"): the official ones are copied from the
 * pip package comfyui-workflow-templates-json 0.1.126, the version ComfyUI
 * 423cbd2 pins;
 * sulphur2_i2v.json is the "Sulphur 2 (uncensored LTX-2.3) - image to video"
 * workflow, saved from ComfyUI.
 *
 * Each graph is the faithful conversion of its template plus the few patches
 * below, done on the UI workflow (so the converter sees what ComfyUI's
 * frontend would): keep one input image, drop display-only nodes, and the
 * text-to-video variant of Sulphur. Knob values (prompt, size, seed, steps,
 * length) are not patched here: presets.js sets them on each job.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertWorkflow } from './convert.mjs';

const here = dirname(fileURLToPath(import.meta.url));

/** A node of the top graph by id. */
function node(workflow, id) {
	const found = workflow.nodes.find((n) => n.id === id);
	if (!found) throw new Error(`node ${id} not found`);
	return found;
}
const innerNode = (workflow, id) => {
	for (const s of workflow.definitions?.subgraphs ?? []) {
		const found = s.nodes.find((n) => n.id === id);
		if (found) return found;
	}
	throw new Error(`inner node ${id} not found`);
};
/** Cut the link into a node's named input, so its own widget value is used. */
const unlink = (n, name) => {
	const input = n.inputs.find((i) => i.name === name);
	if (!input) throw new Error(`${n.type} has no input ${name}`);
	input.link = null;
};

export const GRAPHS = [
	{ id: 'qwen_t2i', template: 'image_qwen_image_2_1_t2i.json' },
	{
		id: 'qwen_edit', template: 'image_qwen_image_2_1_image_edit.json',
		// One input image: mute the second reference (475) and the display-only compare node.
		ui: (w) => { node(w, 475).mode = 2; node(w, 472).mode = 2; },
	},
	{
		id: 'flux2_t2i', template: 'image_flux2_fp8.json',
		// The template edits two reference images. Text to image: bypass the two
		// ReferenceLatent nodes and size the latent and the scheduler from their
		// own width/height instead of the reference image.
		ui: (w) => {
			innerNode(w, 39).mode = 4;
			innerNode(w, 43).mode = 4;
			unlink(innerNode(w, 48), 'width');
			unlink(innerNode(w, 48), 'height');
			unlink(innerNode(w, 47), 'width');
			unlink(innerNode(w, 47), 'height');
		},
	},
	{ id: 'ltx25_t2v', template: 'video_ltx2_5_t2v.json' },
	{ id: 'ltx25_i2v', template: 'video_ltx2_5_i2v.json' },
	{ id: 'wan22_t2v', template: 'video_wan2_2_14B_t2v.json' },
	{ id: 'wan22_i2v', template: 'video_wan2_2_14B_i2v.json' },
	{ id: 'h3_t2v', template: 'video_minimax_h3_t2v.json' },
	{ id: 'h3_i2v', template: 'video_minimax_h3_i2v.json' },
	{ id: 'sulphur2_i2v', template: 'sulphur2_i2v.json' },
	{
		id: 'sulphur2_t2v', template: 'sulphur2_i2v.json',
		// Text to video from the image-to-video graph: bypass both image
		// injections (LTXVImgToVideoInplace 14 and 22, so the latent passes
		// through) and take width/height from their own values, not the image.
		ui: (w) => {
			node(w, 14).mode = 4;
			node(w, 22).mode = 4;
			unlink(node(w, 40), 'value');
			unlink(node(w, 25), 'value');
			node(w, 40).widgets_values = [1024, 'fixed'];
			node(w, 25).widgets_values = [576, 'fixed'];
		},
	},
];

export function loadObjectInfo() {
	return JSON.parse(readFileSync(join(here, 'fixtures', 'object_info.json'), 'utf8'));
}

/** Convert one graph entry; returns the API prompt. */
export function buildOne(entry, objectInfo = loadObjectInfo()) {
	const workflow = JSON.parse(readFileSync(join(here, 'templates', entry.template), 'utf8'));
	entry.ui?.(workflow);
	const { prompt, warnings } = convertWorkflow(workflow, objectInfo);
	if (warnings.length) throw new Error(`${entry.id}: ${warnings.join('; ')}`);
	return prompt;
}

export const serialize = (prompt) => `${JSON.stringify(prompt, null, '\t')}\n`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const check = process.argv.includes('--check');
	const objectInfo = loadObjectInfo();
	mkdirSync(join(here, 'graphs'), { recursive: true });
	let stale = 0;
	for (const entry of GRAPHS) {
		const text = serialize(buildOne(entry, objectInfo));
		const file = join(here, 'graphs', `${entry.id}.json`);
		if (check) {
			let current = '';
			try { current = readFileSync(file, 'utf8'); } catch { /* missing */ }
			if (current !== text) { stale++; console.error(`stale: graphs/${entry.id}.json`); }
		} else {
			writeFileSync(file, text);
			console.log(`wrote graphs/${entry.id}.json (${Object.keys(JSON.parse(text)).length} nodes)`);
		}
	}
	if (stale) process.exit(1);
}
