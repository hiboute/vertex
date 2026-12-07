import { isAbsolute } from 'node:path';
import { validateChecks } from '@vertex-harness/kit/acceptance';
import { LIMITS, plainNumber } from './budget.js';
import { MAX_WAIT_MINUTES, MIN_EARLY_WAIT_MINUTES, waitingStep, askedMessage } from './wait.js';
export class InputError extends Error { constructor(message, status = 400) { super(message); this.status = status; } }
export const object = (v) => v && typeof v === 'object' && !Array.isArray(v);
export function text(v, name, max = 20_000, fallback) {
  if (v === undefined && fallback !== undefined) return fallback;
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new InputError(`${name} must be nonempty text (at most ${max} characters).`);
  return v.trim();
}
export function list(v, name, max = 50) { if (!Array.isArray(v) || v.length > max) throw new InputError(`${name} must be an array with at most ${max} entries.`); return v; }
export function key(v, name = 'id') { const s = text(v, name, 100); if (!/^[a-zA-Z0-9_.-]+$/.test(s) || ['__proto__', 'constructor', 'prototype'].includes(s)) throw new InputError(`Invalid ${name}.`); return s; }
export function checks(v = []) { try { return validateChecks(v); } catch (e) { throw new InputError(e.message); } }
export function workspace(v) { const out = {}; if (v.workspaceId) out.workspaceId = text(v.workspaceId, 'workspaceId', 200); if (v.cwd) { out.cwd = text(v.cwd, 'cwd', 2000); if (!isAbsolute(out.cwd)) throw new InputError('cwd must be absolute.'); } return out; }
export function sortDependencies(items) {
  const map = new Map(items.map((x) => [x.id, x]));
  if (map.size !== items.length) throw new InputError('IDs must be unique.');
  const visiting = new Set(), visited = new Set(), result = [];
  const visit = (item) => {
    if (visited.has(item.id)) return;
    if (visiting.has(item.id)) throw new InputError('Dependencies contain a cycle.');
    visiting.add(item.id);
    for (const id of item.dependsOn ?? []) { if (!map.has(id)) throw new InputError(`Missing dependency ${id}.`); visit(map.get(id)); }
    visiting.delete(item.id); visited.add(item.id); result.push(item);
  };
  items.forEach(visit); return result;
}
/**
 * A crew: a step may have a role, which sets how its agent is told to work,
 * and a model of its own, so the one that reviews is not the one that wrote.
 */
export const ROLES = {
  planner: 'You are the planner of a small crew. Do not change any file. Read what you need, then write the plan the next agent will follow: the steps in order, the files concerned, the risks, and how the result will be checked.',
  coder: 'You are the builder of a small crew. Follow the plan given in the prior step context; where you depart from it, say why. Make the change, run what proves it, and end with what you did and what you ran.',
  reviewer: 'You are the reviewer of a small crew, on a different model from the one that did the work, so do not take its account on trust. Do not change any file. Check the work against the instructions and against each acceptance check listed below: open the files, run the tests, read the diff. End your answer with one line, exactly "VERDICT: ACCEPT" or "VERDICT: REJECT: <the reason in one sentence>".',
};
export function validateModel(input) {
  if (input === null || input === undefined || input === '') return null;
  if (!object(input)) throw new InputError('A step model is a provider and a model.');
  const provider = text(input.provider, 'model provider', 80), model = text(input.model, 'model', 200);
  if (!/^[\w.:@/-]+$/.test(provider) || !/^[\w.:@/ -]+$/.test(model)) throw new InputError('A step model is a provider and a model.');
  return { provider, model };
}
/** What a step's agent is told before its own instructions. */
export function roleText(step, acceptance = []) {
  if (!step.role || !ROLES[step.role]) return '';
  const lines = [ROLES[step.role]];
  if (step.role === 'reviewer') lines.push(acceptance.length ? `Acceptance checks of this run:\n${acceptance.slice(0, 30).map((c) => `- ${String(c.label ?? c.kind ?? c.id).slice(0, 300)}`).join('\n')}` : 'This run has no acceptance check of its own: judge the work against the instructions.');
  return lines.join('\n\n');
}
/** The reviewer's last verdict line: `{accept, reason}`, or null when there is none. */
export function verdictOf(answer) {
  const found = [...String(answer ?? '').matchAll(/^[ \t>*_`#-]*VERDICT[*_`]*\s*:\s*[*_`]*(ACCEPT|REJECT)\b[*_`]*[ \t:.,-]*(.*)$/gim)].at(-1);
  return found ? { accept: found[1].toUpperCase() === 'ACCEPT', reason: found[2].replace(/[*_`]+$/g, '').trim().slice(0, 500) } : null;
}
/** The reviewer's verdict as one more check of the step's receipt. */
export function withVerdict(receipt, answer) {
  const verdict = verdictOf(answer);
  const check = { id: 'review', kind: 'review', label: 'Reviewer verdict', status: !verdict ? 'unverified' : verdict.accept ? 'passed' : 'failed', evidence: verdict ? { verdict: verdict.accept ? 'accept' : 'reject', ...(verdict.reason ? { reason: verdict.reason } : {}) } : { reason: 'The reviewer gave no verdict line.' } };
  const checks = [...(receipt.checks ?? []), check];
  return { ...receipt, checks, status: checks.every((c) => c.status === 'passed') ? 'verified' : checks.some((c) => c.status === 'failed') ? 'failed' : 'unverified' };
}
/**
 * Three steps for a workflow editor: plan, build, review.
 * @param models - `[{provider, model}]` as the catalog lists them, the default first.
 */
export function crewSteps(models = []) {
  const other = models.find((m) => m.provider !== models[0]?.provider || m.model !== models[0]?.model) ?? null;
  const pick = (m) => (m ? { provider: m.provider, model: m.model } : null);
  return [
    { id: 'plan', title: 'Plan', role: 'planner', model: pick(other), prompt: '{{task}}', dependsOn: [], checks: [] },
    { id: 'build', title: 'Build', role: 'coder', model: null, prompt: '{{task}}', dependsOn: ['plan'], checks: [] },
    { id: 'review', title: 'Review', role: 'reviewer', model: pick(other), prompt: 'Review the work done for this task: {{task}}', dependsOn: ['build'], checks: [] },
  ];
}
/** The longest instructions of a step sent verbatim (others: 20,000). */
export const MAX_VERBATIM = 200_000;
/** The most characters of instructions, all steps together, in a workflow with a verbatim step: each one is kept in the store. */
export const MAX_VERBATIM_TOTAL = 400_000;
export function validateSteps(input) {
  const steps = list(input, 'steps', 30).map((s, i) => {
    if (!object(s)) throw new InputError('Each step must be an object.');
    // `modelOnly` (only ever true, and only with a model): the step runs on its own model or is not sent at all.
    // A verbatim step is sent as it is: no role text, no context, no trailer, so it may be longer.
    const verbatim = s.verbatim === true;
    if (verbatim && s.role) throw new InputError('A verbatim step cannot have a role: a role adds text to the instructions, and a verbatim step is sent exactly as written.');
    return { capabilityProfileId: s.capabilityProfileId ? key(s.capabilityProfileId, 'capability profile') : null, environmentId: s.environmentId ? key(s.environmentId, 'environment') : null, id: key(s.id ?? `step-${i + 1}`), title: text(s.title ?? `Step ${i + 1}`, 'step title', 160), prompt: text(s.prompt, 'step instructions', verbatim ? MAX_VERBATIM : undefined), dependsOn: list(s.dependsOn ?? [], 'dependencies').map((id) => key(id)), checks: checks(s.checks), ...(verbatim ? { verbatim: true } : {}), ...(s.role ? { role: role(s.role) } : {}), ...(validateModel(s.model) ? { model: validateModel(s.model), ...(s.modelOnly === true ? { modelOnly: true } : {}) } : {}), ...waitFields(s), ...workspace(s) };
  });
  if (!steps.length) throw new InputError('A workflow needs at least one step.');
  const total = steps.reduce((sum, s) => sum + s.prompt.length, 0);
  if (steps.some((s) => s.verbatim) && total > MAX_VERBATIM_TOTAL) throw new InputError(`A workflow with a verbatim step holds at most ${MAX_VERBATIM_TOTAL.toLocaleString('en-US')} characters of instructions in all its steps together; this one has ${total.toLocaleString('en-US')}.`);
  return sortDependencies(steps);
}
/** A step that waits for a person before it starts (see wait.js), with an optional limit in whole minutes. */
function waitFields(s) {
  if (s.waitForGo !== true) return {};
  // What happens when nobody answers in time: Stop (the run ends) unless the step says Go. Only with a limit.
  if (![undefined, null, '', 'go', 'stop'].includes(s.waitDefault)) throw new InputError('The answer when nobody answers in time is Go or Stop.');
  // How early the notice "A mission wait ends soon" comes (gate/wait-soon.mjs): only with a limit, and within the bounds of the usual rule.
  const early = [undefined, null, '', 0].includes(s.waitEarlyMinutes) ? null : plainNumber(s.waitEarlyMinutes);
  const raw = s.waitLimitMinutes; if (raw === null || raw === undefined || raw === '' || raw === 0) { if (s.waitDefault === 'go') throw new InputError('Go by default needs a limit: set the minutes after which the wait ends.'); if (early !== null) throw new InputError('The notice before the end of a wait needs a limit: set the minutes after which the wait ends.'); return { waitForGo: true }; }
  const value = plainNumber(raw);
  if (!Number.isInteger(value) || value < 1 || value > MAX_WAIT_MINUTES) throw new InputError(`The limit of a wait is a whole number of minutes from 1 to ${MAX_WAIT_MINUTES.toLocaleString('en-US')}.`);
  if (early !== null) {
    if (value < MIN_EARLY_WAIT_MINUTES) throw new InputError(`A wait shorter than ${MIN_EARLY_WAIT_MINUTES} minutes has no notice before its end: leave that field empty, or give the wait ${MIN_EARLY_WAIT_MINUTES} minutes or more.`);
    if (!Number.isInteger(early) || early < 1 || early >= value) throw new InputError(`The notice before the end of a wait comes a whole number of minutes before it, and less than the wait is long: from 1 to ${(value - 1).toLocaleString('en-US')} for this wait.`);
  }
  return { waitForGo: true, waitLimitMinutes: value, ...(s.waitDefault === 'go' ? { waitDefault: 'go' } : {}), ...(early !== null ? { waitEarlyMinutes: early } : {}) };
}
const role = (value) => { if (typeof value !== 'string' || !Object.hasOwn(ROLES, value)) throw new InputError('A step role is planner, coder or reviewer.'); return value; };
export function validateFields(input = []) {
  const fields = list(input, 'inputs', 30).map((f) => {
    if (!object(f)) throw new InputError('Each input must be an object.');
    const out = { name: key(f.name, 'input name'), type: f.type ?? 'string', label: text(f.label ?? f.name, 'input label', 160), required: f.required !== false };
    if (!['string', 'number', 'boolean'].includes(out.type)) throw new InputError('Input type must be string, number or boolean.');
    if (Object.hasOwn(f, 'default')) { if (typeof f.default !== out.type) throw new InputError('Input default has the wrong type.'); out.default = f.default; }
    return out;
  });
  if (new Set(fields.map((f) => f.name)).size !== fields.length) throw new InputError('Input names must be unique.'); return fields;
}
export function validateInputs(fields, input = {}) {
  if (!object(input)) throw new InputError('inputs must be an object.');
  const allowed = new Set(fields.map((f) => f.name));
  if (Object.keys(input).some((k) => !allowed.has(k))) throw new InputError('An unknown workflow input was supplied.');
  const out = {};
  for (const f of fields) {
    const value = Object.hasOwn(input, f.name) ? input[f.name] : f.default;
    if (value === undefined) { if (f.required) throw new InputError(`Input ${f.name} is required.`); continue; }
    if (typeof value !== f.type || (f.type === 'string' && value.length > 12_000) || (f.type === 'number' && !Number.isFinite(value))) throw new InputError(`Input ${f.name} must be a bounded ${f.type}.`);
    out[f.name] = value;
  }
  return out;
}
export function render(prompt, input) { return prompt.replace(/\{\{([a-zA-Z0-9_.-]+)\}\}/g, (_, k) => { if (!Object.hasOwn(input, k)) throw new InputError(`Input ${k} has no value.`); return String(input[k]); }); }
/**
 * A mission's budget: whole minutes of running time, whole tokens, or both.
 * Empty fields mean no limit; nothing set at all is no budget (null).
 */
export function validateBudget(input) {
  if (input === null || input === undefined) return null;
  if (!object(input)) throw new InputError('A budget is a number of minutes, a number of tokens, or both.');
  const out = {};
  for (const unit of ['minutes', 'tokens']) {
    const raw = input[unit]; if (raw === null || raw === undefined || raw === '' || raw === 0) continue;
    const value = plainNumber(raw);
    if (!Number.isInteger(value) || value < 1 || value > LIMITS[unit]) throw new InputError(`The budget in ${unit} is a whole number from 1 to ${LIMITS[unit].toLocaleString('en-US')}.`);
    out[unit] = value;
  }
  return Object.keys(out).length ? out : null;
}
export function validateMission(input) {
  if (!object(input)) throw new InputError('mission must be an object.');
  const kind = input.kind ?? 'task'; if (!['task', 'incident', 'drift'].includes(kind)) throw new InputError('Unknown mission kind.');
  const title = text(input.title, 'title', 160), objective = text(input.objective, 'objective');
  // Steps are read before they are validated one by one: a list of something else is said plainly.
  if (input.steps !== undefined && input.steps !== null && !Array.isArray(input.steps)) throw new InputError('steps must be an array with at most 30 entries.');
  if (input.steps?.some((step) => !object(step))) throw new InputError('Each step must be an object.');
  if (input.capabilityProfileId && input.steps?.some((step) => step.capabilityProfileId && step.capabilityProfileId !== input.capabilityProfileId)) throw new InputError('A mission capability profile applies to every step; remove conflicting step profiles.');
  // A quiet mission is one a module started for its own use (Foundry does): its runs
  // are listed like the others and ask for nobody's attention, whatever their end.
  return { capabilityProfileId: input.capabilityProfileId ? key(input.capabilityProfileId, 'capability profile') : null, environmentId: input.environmentId ? key(input.environmentId, 'environment') : null, title, objective, kind, budget: validateBudget(input.budget), retryOnSecond: input.retryOnSecond === true, ...(input.quiet === true ? { quiet: true } : {}), ...workspace(input), checks: checks(input.checks), steps: input.steps?.length ? validateSteps(input.steps.map((step) => ({ ...workspace(input), ...step, capabilityProfileId: step.capabilityProfileId || input.capabilityProfileId || null, environmentId: step.environmentId || input.environmentId || null }))) : [{ id: 'work', capabilityProfileId: input.capabilityProfileId ?? null, environmentId: input.environmentId ?? null, title, prompt: objective, dependsOn: [], checks: checks(input.checks), ...workspace(input) }] };
}
export function driftDiff(desired, observed, path = '') {
  if (JSON.stringify(desired) === JSON.stringify(observed)) return [];
  if (object(desired) && object(observed)) {
    return [...new Set([...Object.keys(desired), ...Object.keys(observed)])].sort().flatMap((k) => driftDiff(desired[k], observed[k], `${path}/${k.replaceAll('~', '~0').replaceAll('/', '~1')}`));
  }
  return [{ path: path || '/', kind: desired === undefined ? 'unexpected' : observed === undefined ? 'missing' : 'changed', desired: desired ?? null, observed: observed ?? null }];
}
export function attention(state) {
  const rows = state.runs.filter((r) => !r.quiet && ['failed', 'unverified', 'waiting', 'interrupted', 'uncertain', 'paused'].includes(r.status)).map((r) => ({ id: `mission-run:${r.id}`, kind: r.status, title: r.name, message: r.error ?? (waitingStep(r) ? askedMessage(waitingStep(r), r.wait) : r.status === 'unverified' ? 'Execution finished; no complete passing acceptance evidence is available.' : r.status === 'paused' ? 'Paused on budget. Add budget to continue.' : 'This workflow needs attention.'), runId: r.id, missionId: r.missionId ?? null, sessionId: r.sessionId ?? null, revision: r.revision, action: ['interrupted', 'uncertain'].includes(r.status) ? 'resolve' : 'review', updatedAt: r.updatedAt }));
  return rows.slice(-100).reverse();
}

/**
 * How a workflow has done: its runs, how many ended verified, and the last
 * five. A cancelled run and a run still going do not count in the rate.
 */
export function workflowStats(workflow, runs) {
  const own = runs.filter((r) => r.workflowId === workflow.id);
  const ended = own.filter((r) => ['verified', 'unverified', 'failed'].includes(r.status));
  const verified = ended.filter((r) => r.status === 'verified').length;
  return { runs: own.length, ended: ended.length, verified, rate: ended.length ? Math.round((100 * verified) / ended.length) : null,
    recent: own.slice(-5).reverse().map((r) => ({ id: r.id, status: r.status, version: r.version, at: r.finishedAt ?? r.createdAt ?? null })) };
}
export const WORKFLOW_FORMAT = 'vertex-workflow/1';
/**
 * A workflow version as it is shared: its name, inputs and steps. Folders,
 * environments and capability profiles belong to the person and are left out.
 */
export function workflowPackage(workflow, version) {
  return { format: WORKFLOW_FORMAT, name: workflow.name, version: version.number, inputs: version.inputs,
    steps: version.steps.map((s) => ({ id: s.id, title: s.title, prompt: s.prompt, dependsOn: s.dependsOn ?? [], checks: s.checks ?? [], ...(s.verbatim ? { verbatim: true } : {}), ...(s.waitForGo ? { waitForGo: true, ...(s.waitLimitMinutes ? { waitLimitMinutes: s.waitLimitMinutes, ...(s.waitDefault === 'go' ? { waitDefault: 'go' } : {}), ...(s.waitEarlyMinutes ? { waitEarlyMinutes: s.waitEarlyMinutes } : {}) } : {}) } : {}) })) };
}
/** Reads a shared workflow; anything it names beyond inputs and steps is ignored. */
export function readWorkflowPackage(input) {
  if (!object(input) || input.format !== WORKFLOW_FORMAT) throw new InputError('This is not a shared workflow.');
  return { name: text(input.name, 'workflow name', 160), inputs: validateFields(input.inputs),
    steps: validateSteps(list(input.steps, 'steps', 30).map((s) => (object(s) ? { id: s.id, title: s.title, prompt: s.prompt, dependsOn: s.dependsOn, checks: s.checks, verbatim: s.verbatim, waitForGo: s.waitForGo, waitLimitMinutes: s.waitLimitMinutes, waitDefault: s.waitDefault, waitEarlyMinutes: s.waitEarlyMinutes } : s))) };
}
