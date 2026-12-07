/**
 * ComfyUI workflow (UI format, what the template browser opens and saves) to
 * API format (what POST /prompt takes), the way ComfyUI's frontend does it on
 * "Queue":
 *
 *   - subgraphs are flattened: an inner node gets the id `<instance>:<inner>`,
 *     links through a subgraph's input and output nodes are followed;
 *   - frontend-only nodes (notes, reroutes) are dropped, a muted node (mode 2)
 *     is dropped, a bypassed node (mode 4) passes its input of the same type on;
 *   - widget values are mapped to input names with ComfyUI's /object_info: the
 *     widget inputs in input order, plus the extra values the frontend keeps
 *     (control_after_generate after a seed, the upload button after an image
 *     combo), and a dynamic combo's chosen option followed by that option's own
 *     widgets (`<combo>.<input>`);
 *   - a subgraph input with nothing linked takes the instance's widget value
 *     (older templates keep one value per widget-typed subgraph input, in
 *     order) or, when the instance
 *     only proxies the inner widgets, the inner widget's own value.
 *
 * Used by build-graphs.mjs to write studio/graphs/*.json; the tests run it
 * again on the committed templates to prove the graphs match.
 */

const VIRTUAL = new Set(['MarkdownNote', 'Note', 'Reroute', 'PrimitiveNode', 'GetNode', 'SetNode']);
const PRIMITIVE = new Set(['INT', 'FLOAT', 'STRING', 'BOOLEAN', 'COMBO']);
const DYNAMIC_COMBO = 'COMFY_DYNAMICCOMBO_V3';

/** Is this object_info input spec drawn as a widget? */
export function isWidgetSpec(spec) {
	if (!Array.isArray(spec)) return false;
	const [type, options = {}] = spec;
	if (options.forceInput) return false;
	if (Array.isArray(type)) return true;
	// A multi-type input such as "FLOAT,INT" is drawn as the widget it names.
	if (options.widgetType) return true;
	return PRIMITIVE.has(type) || type === DYNAMIC_COMBO;
}

/** All input specs of a class, required then optional, in input order. */
export function inputSpecs(info) {
	const out = [];
	for (const group of ['required', 'optional']) {
		const specs = info?.input?.[group] ?? {};
		const order = info?.input_order?.[group] ?? Object.keys(specs);
		for (const name of order) if (specs[name] !== undefined) out.push([name, specs[name], group]);
	}
	return out;
}

/**
 * Widget slots of a node, in widgets_values order: [{ name, extra }] where an
 * extra slot holds a frontend value that is not sent (control, upload button).
 * A dynamic combo expands with the values themselves, so this walks them.
 */
export function mapWidgets(info, values, prefix = '') {
	const out = {};
	let i = 0;
	const walk = (specs, prefix) => {
		for (const [name, spec] of specs) {
			if (!isWidgetSpec(spec)) continue;
			const [type, options = {}] = spec;
			const key = prefix + name;
			if (i >= values.length) return;
			const value = values[i++];
			out[key] = value;
			if (options.control_after_generate) i++;
			if (options.image_upload || options.video_upload || options.audio_upload) i++;
			if (type === DYNAMIC_COMBO) {
				const chosen = (options.options ?? []).find((o) => o.key === value);
				if (chosen) walk(inputSpecs({ input: chosen.inputs, input_order: chosen.input_order ?? undefined }).map(([n, s]) => [n, s]), `${key}.`);
			}
		}
	};
	walk(inputSpecs(info).map(([n, s]) => [n, s]), prefix);
	return out;
}

/**
 * Convert one UI workflow.
 * @param workflow - parsed UI-format JSON.
 * @param objectInfo - ComfyUI /object_info (at least the classes used).
 * @returns { prompt, warnings }
 */
export function convertWorkflow(workflow, objectInfo) {
	const subgraphs = new Map((workflow.definitions?.subgraphs ?? []).map((s) => [s.id, s]));
	const warnings = [];
	/** Scope: one graph level. nodes by id, links by id, parent instance. */
	const scopes = [];
	const makeScope = (graph, path, instance, parent) => {
		const links = new Map();
		for (const l of graph.links ?? []) {
			const link = Array.isArray(l) ? { id: l[0], origin_id: l[1], origin_slot: l[2], target_id: l[3], target_slot: l[4], type: l[5] } : l;
			links.set(link.id, link);
		}
		const scope = { graph, path, instance, parent, nodes: new Map((graph.nodes ?? []).map((n) => [n.id, n])), links };
		scopes.push(scope);
		return scope;
	};
	const idOf = (scope, nodeId) => [...scope.path, nodeId].join(':');

	/**
	 * Where the value on input `slot` of node `nodeId` in `scope` comes from:
	 * { node, slot } (an API link), { value } (a constant), or null (nothing).
	 */
	const sourceOfLink = (scope, linkId) => {
		const link = scope.links.get(linkId);
		if (!link) return null;
		return sourceOfOutput(scope, link.origin_id, link.origin_slot, link.type);
	};
	const sourceOfOutput = (scope, nodeId, slot, type) => {
		if (nodeId === -10) {
			// The subgraph's input node: what the instance gets on that input.
			const inst = scope.instance;
			const outer = scope.parent;
			const def = subgraphs.get(inst.type);
			const name = def.inputs[slot]?.name;
			const input = (inst.inputs ?? []).find((i) => i.name === name);
			if (input && input.link != null) return sourceOfLink(outer, input.link);
			// Older instances keep one value per widget-typed subgraph input.
			const wv = inst.widgets_values;
			const widgetInputs = def.inputs.filter((i) => PRIMITIVE.has(i.type));
			const at = widgetInputs.indexOf(def.inputs[slot]);
			if (Array.isArray(wv) && wv.length > 0 && wv.length === widgetInputs.length && at >= 0) return { value: wv[at] };
			return null;
		}
		const node = scope.nodes.get(nodeId);
		if (!node) return null;
		if (node.type === 'Reroute') {
			const input = node.inputs?.[0];
			return input?.link != null ? sourceOfLink(scope, input.link) : null;
		}
		if (subgraphs.has(node.type)) {
			const def = subgraphs.get(node.type);
			const inner = scopeFor(scope, node);
			const out = def.outputs[slot];
			const linkId = out?.linkIds?.[0];
			if (linkId == null) return null;
			return sourceOfLink(inner, linkId);
		}
		if (node.mode === 4) {
			// Bypassed: the first linked input of the output's type passes through.
			const outType = node.outputs?.[slot]?.type ?? type;
			const input = (node.inputs ?? []).find((i) => i.link != null && i.type === outType)
				?? (node.inputs ?? []).find((i) => i.link != null && (i.type === '*' || outType === '*'));
			return input ? sourceOfLink(scope, input.link) : null;
		}
		if (node.mode === 2) return null;
		return { node: idOf(scope, nodeId), slot };
	};
	const inner = new Map();
	const scopeFor = (scope, instanceNode) => {
		const key = idOf(scope, instanceNode.id);
		if (!inner.has(key)) inner.set(key, makeScope(subgraphs.get(instanceNode.type), [...scope.path, instanceNode.id], instanceNode, scope));
		return inner.get(key);
	};

	const prompt = {};
	const visit = (scope) => {
		for (const node of scope.graph.nodes ?? []) {
			if (subgraphs.has(node.type)) {
				if (node.mode === 2 || node.mode === 4) continue;
				visit(scopeFor(scope, node));
				continue;
			}
			if (VIRTUAL.has(node.type) || node.mode === 2 || node.mode === 4) continue;
			const info = objectInfo[node.type];
			if (!info) {
				warnings.push(`${idOf(scope, node.id)}: ${node.type} is not in object_info`);
				continue;
			}
			const inputs = mapWidgets(info, Array.isArray(node.widgets_values) ? node.widgets_values : []);
			for (const input of node.inputs ?? []) {
				if (input.link == null) continue;
				const source = sourceOfLink(scope, input.link);
				if (source === null) continue;
				inputs[input.name] = 'value' in source ? source.value : [source.node, source.slot];
			}
			prompt[idOf(scope, node.id)] = { class_type: node.type, inputs, _meta: { title: node.title ?? info.display_name ?? node.type } };
		}
	};
	visit(makeScope(workflow, [], null, null));
	return { prompt: prune(prompt, objectInfo), warnings };
}

/** Keep only nodes an output node depends on (what ComfyUI would run). */
export function prune(prompt, objectInfo) {
	const keep = new Set();
	const need = (id) => {
		if (keep.has(id) || !prompt[id]) return;
		keep.add(id);
		for (const v of Object.values(prompt[id].inputs)) if (isLink(v)) need(v[0]);
	};
	for (const [id, node] of Object.entries(prompt)) if (objectInfo[node.class_type]?.output_node) need(id);
	return Object.fromEntries(Object.entries(prompt).filter(([id]) => keep.has(id)));
}

export function isLink(v) {
	return Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && Number.isInteger(v[1]);
}
