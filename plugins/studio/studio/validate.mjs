/**
 * Checks an API-format ComfyUI graph against /object_info the way ComfyUI's
 * own validation does before it queues a prompt: every class exists, every
 * required input is there (a dynamic combo's chosen option included), every
 * link points at an existing node and one of its outputs of a matching type,
 * and every combo value is one of its options (model files included: the
 * fixture's object_info lists exactly the files installed on node-1).
 * Returns a list of problems; empty means valid.
 */
import { inputSpecs, isLink } from './convert.mjs';

const DYNAMIC_COMBO = 'COMFY_DYNAMICCOMBO_V3';
const AUTOGROW = 'COMFY_AUTOGROW_V3';
const MATCHTYPE = 'COMFY_MATCHTYPE_V3';
/** Inputs checked by the node itself (VALIDATE_INPUTS), not against the combo. */
const SELF_VALIDATED = new Set(['LoadImage.image']);

function typesMatch(output, input) {
	if (output === '*' || input === '*' || input === MATCHTYPE || output === MATCHTYPE) return true;
	const outs = String(output).split(',');
	const ins = String(input).split(',');
	if (ins.includes('COMBO') && outs.includes('COMBO')) return true;
	return outs.some((o) => ins.includes(o));
}

function comboOptions(spec) {
	const [type, options = {}] = spec;
	if (Array.isArray(type)) return type;
	if (type === 'COMBO') return options.options ?? [];
	return null;
}

export function validateGraph(graph, objectInfo) {
	const problems = [];
	const check = (id, node, name, spec, value, required) => {
		const [type, options = {}] = spec;
		if (value === undefined) {
			if (required) problems.push(`${id} ${node.class_type}: required input ${name} is missing`);
			return;
		}
		if (isLink(value)) {
			const source = graph[value[0]];
			if (!source) { problems.push(`${id}.${name}: link to missing node ${value[0]}`); return; }
			const outputs = objectInfo[source.class_type]?.output ?? [];
			if (value[1] >= outputs.length) { problems.push(`${id}.${name}: ${source.class_type} has no output ${value[1]}`); return; }
			const inputType = Array.isArray(type) ? 'COMBO' : type === DYNAMIC_COMBO ? 'COMBO' : type;
			if (!typesMatch(outputs[value[1]], inputType)) problems.push(`${id}.${name}: ${outputs[value[1]]} into ${inputType}`);
			return;
		}
		const combo = comboOptions(spec);
		if (combo && !SELF_VALIDATED.has(`${node.class_type}.${name}`) && !combo.includes(value)) problems.push(`${id}.${name}: ${JSON.stringify(value)} is not one of its options`);
		if ((type === 'INT' || type === 'FLOAT') && typeof value === 'number') {
			if (options.min !== undefined && value < options.min) problems.push(`${id}.${name}: ${value} < min ${options.min}`);
			if (options.max !== undefined && value > options.max) problems.push(`${id}.${name}: ${value} > max ${options.max}`);
			if (type === 'INT' && !Number.isInteger(value)) problems.push(`${id}.${name}: ${value} is not an integer`);
		}
		if (type === 'BOOLEAN' && typeof value !== 'boolean') problems.push(`${id}.${name}: ${JSON.stringify(value)} is not a boolean`);
		if (type === 'STRING' && typeof value !== 'string') problems.push(`${id}.${name}: ${JSON.stringify(value)} is not a string`);
	};
	const walk = (id, node, specs, prefix) => {
		for (const [name, spec, group] of specs) {
			const key = prefix + name;
			const [type, options = {}] = spec;
			if (type === AUTOGROW) {
				const names = options.template?.names ?? null;
				const present = Object.keys(node.inputs).filter((k) => k.startsWith(`${key}.`));
				const min = options.template?.min ?? 0;
				if (present.length < min) problems.push(`${id} ${node.class_type}: ${key} needs at least ${min} inputs`);
				const inner = Object.values(options.template?.input?.required ?? {})[0];
				for (const k of present) {
					const sub = k.slice(key.length + 1);
					if (names && !names.includes(sub)) problems.push(`${id}.${k}: not a slot of ${key}`);
					if (inner) check(id, node, k, inner, node.inputs[k], true);
				}
				continue;
			}
			check(id, node, key, spec, node.inputs[key], group === 'required');
			if (type === DYNAMIC_COMBO && typeof node.inputs[key] === 'string') {
				const chosen = (options.options ?? []).find((o) => o.key === node.inputs[key]);
				if (!chosen) continue;
				walk(id, node, inputSpecs({ input: chosen.inputs }), `${key}.`);
			}
		}
	};
	for (const [id, node] of Object.entries(graph)) {
		const info = objectInfo[node?.class_type];
		if (!info) { problems.push(`${id}: unknown class_type ${node?.class_type}`); continue; }
		if (!node.inputs || typeof node.inputs !== 'object') { problems.push(`${id}: no inputs`); continue; }
		walk(id, node, inputSpecs(info), '');
		// Inputs the class does not have at all.
		const known = new Set();
		const collect = (specs, prefix) => {
			for (const [name, spec] of specs) {
				known.add(prefix + name);
				const [type, options = {}] = spec;
				if (type === DYNAMIC_COMBO) for (const o of options.options ?? []) collect(inputSpecs({ input: o.inputs }), `${prefix}${name}.`);
			}
		};
		collect(inputSpecs(info), '');
		for (const key of Object.keys(node.inputs)) {
			const base = key.split('.')[0];
			const spec = info.input?.required?.[base] ?? info.input?.optional?.[base];
			if (spec?.[0] === AUTOGROW) continue;
			if (!known.has(key)) problems.push(`${id} ${node.class_type}: unknown input ${key}`);
		}
	}
	if (!Object.values(graph).some((n) => objectInfo[n.class_type]?.output_node)) problems.push('no output node');
	return problems;
}
