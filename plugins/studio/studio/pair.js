/**
 * One job on both Sparks: the same API graph with its diffusion model moved to
 * DGX Monarch (github.com/Deen-Media/dgx-monarch), which splits each sampling
 * step over the two Sparks (Ulysses sequence parallel over ConnectX). Text
 * encoders, VAE and everything else stay stock nodes in the driver ComfyUI.
 *
 * The conversion is node for node, as the node pack's own example workflows do
 * it: the UNETLoader becomes DGXMonarchUNETLoader fed by one DGXMonarchInit,
 * and every node the model flows through takes its Monarch twin. A graph with
 * anything else in the model's path (a checkpoint loader, a node with no twin,
 * a dual CFG guider with two different scales) is not pairable: pairGraph
 * answers null and the job runs on one Spark as before.
 */

/** Stock node -> Monarch node with the same inputs (the model input now a DGXM_MODEL). */
const MODEL_NODES = {
	LoraLoaderModelOnly: 'DGXMonarchLoraLoader',
	ModelSamplingSD3: 'DGXMonarchModelSamplingSD3',
	QwenImage21Cache: 'DGXMonarchQwenImage21Cache',
};
const SAMPLER_NODES = {
	KSampler: 'DGXMonarchKSampler',
	KSamplerAdvanced: 'DGXMonarchKSamplerAdvanced',
	BasicScheduler: 'DGXMonarchBasicScheduler',
};
const GUIDER_NODES = {
	BasicGuider: 'DGXMonarchBasicGuider',
	CFGGuider: 'DGXMonarchCFGGuider',
};
export const INIT_ID = 'dgxm:init';

const isLink = (v) => Array.isArray(v) && v.length === 2 && typeof v[1] === 'number';
const links = (graph, from) => {
	const out = [];
	for (const [id, node] of Object.entries(graph)) {
		for (const [name, v] of Object.entries(node.inputs ?? {})) {
			if (isLink(v) && String(v[0]) === String(from)) out.push({ id, node, name, slot: v[1] });
		}
	}
	return out;
};

/** A switch's value when the graph fixes it (a literal or a PrimitiveBoolean), else null. */
function switchValue(graph, node) {
	const v = node.inputs?.switch;
	if (typeof v === 'boolean') return v;
	if (isLink(v)) {
		const src = graph[String(v[0])];
		if (src?.class_type === 'PrimitiveBoolean' && typeof src.inputs?.value === 'boolean') return src.inputs.value;
	}
	return null;
}

/** Drop nodes nothing reads any more (a LoRA the switch left out), output nodes kept. */
function prune(graph, keep) {
	for (;;) {
		const read = new Set();
		for (const node of Object.values(graph)) {
			for (const v of Object.values(node.inputs ?? {})) if (isLink(v)) read.add(String(v[0]));
		}
		const dead = Object.keys(graph).filter((id) => !read.has(id) && !keep.has(id));
		if (dead.length === 0) return;
		for (const id of dead) delete graph[id];
	}
}

/**
 * The graph rewritten for both Sparks, or null when it cannot be.
 * @param graph - an API graph from buildGraph (not changed)
 * @param opts.mode - DGXMonarchInit mode: 'cluster' (default) needs the cluster.toml
 */
export function pairGraph(graph, { mode = 'cluster' } = {}) {
	const g = structuredClone(graph);
	const loaders = Object.keys(g).filter((id) => g[id].class_type === 'UNETLoader');
	if (loaders.length === 0) return null;
	if (Object.values(g).some((n) => /^(CheckpointLoader|DGXMonarch)/.test(n.class_type))) return null;
	// Nodes that read nothing and that nothing must lose: the outputs ComfyUI runs from.
	const outputs = new Set(Object.keys(g).filter((id) => links(g, id).length === 0));

	g[INIT_ID] = { class_type: 'DGXMonarchInit', inputs: { topology: 'auto', mode } };
	const kind = new Map(); // node id -> 'model' | 'guider'
	const queue = [];
	for (const id of loaders) {
		const node = g[id];
		g[id] = { class_type: 'DGXMonarchUNETLoader', inputs: { mesh: [INIT_ID, 0], unet_name: node.inputs.unet_name, weight_dtype: node.inputs.weight_dtype ?? 'default' } };
		kind.set(id, 'model');
		queue.push(id);
	}
	while (queue.length) {
		const from = queue.shift();
		for (const use of links(g, from)) {
			const { id, node, name } = use;
			const was = node.class_type;
			if (kind.get(from) === 'guider') {
				if (was === 'SamplerCustomAdvanced' && name === 'guider') { node.class_type = 'DGXMonarchSamplerCustom'; continue; }
				if (was === 'DGXMonarchSamplerCustom' && name === 'guider') continue;
				return null;
			}
			// A model flows into this input.
			if (was === 'ComfySwitchNode' && (name === 'on_true' || name === 'on_false')) {
				const on = switchValue(g, node);
				if (on === null) return null;
				const chosen = node.inputs[on ? 'on_true' : 'on_false'];
				if (!isLink(chosen)) return null;
				for (const after of links(g, id)) after.node.inputs[after.name] = [chosen[0], chosen[1]];
				delete g[id];
				// The switch's readers now read the chosen model: walk them from there.
				if (kind.get(String(chosen[0])) === 'model') queue.push(String(chosen[0]));
				else if (!kind.has(String(chosen[0]))) return null;
				continue;
			}
			if (name !== 'model') return null;
			if (kind.has(id)) continue; // reached already through another path
			if (MODEL_NODES[was]) {
				node.class_type = MODEL_NODES[was];
				kind.set(id, 'model');
				queue.push(id);
			} else if (SAMPLER_NODES[was]) {
				node.class_type = SAMPLER_NODES[was];
				kind.set(id, 'sampler');
			} else if (GUIDER_NODES[was]) {
				node.class_type = GUIDER_NODES[was];
				kind.set(id, 'guider');
				queue.push(id);
			} else if (was === 'LTXVDualCFGGuider' && node.inputs.video_cfg === node.inputs.audio_cfg && typeof node.inputs.video_cfg === 'number') {
				// One scale for video and audio is plain CFG (the node pack's LTX examples).
				g[id] = { class_type: 'DGXMonarchCFGGuider', inputs: { model: node.inputs.model, positive: node.inputs.positive, negative: node.inputs.negative, cfg: node.inputs.video_cfg } };
				kind.set(id, 'guider');
				queue.push(id);
			} else {
				return null;
			}
		}
	}
	prune(g, new Set([...outputs, INIT_ID]));
	return g;
}

/** Whether a preset's graph can run on both Sparks. */
export function pairable(graph) {
	try {
		return pairGraph(graph) !== null;
	} catch {
		return false;
	}
}
