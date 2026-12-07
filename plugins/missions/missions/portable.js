/**
 * A mission as a file: its definition, and nothing of what happened to it.
 *
 * What travels: the title, the objective, the kind, the acceptance checks,
 * the steps with their roles and models and whether they wait for a person,
 * the budget and the retry switch.
 * What stays: runs, sessions, receipts, the timeline, pull requests, the
 * schedule, and everything that names a place on this machine (folders,
 * workspaces, environments, capability profiles). Check paths are relative to
 * the workspace by rule, so no path outside it can be written.
 *
 * A file is read as if a person had typed it: only the fields named here are
 * taken, and they go through the same validation as the form.
 */
import { redact } from '@vertex-harness/kit/redact';
import { InputError, object, validateMission } from './model.js';

export const MISSION_FORMAT = 'vertex-mission/1';
/** The largest file that is read. A full mission (30 steps of long text) fits. */
export const MAX_PACKAGE = 700_000;

// A file travels, so text that looks like a credential is removed from every string of it.
const clean = (value) => (typeof value === 'string' ? redact(value) : Array.isArray(value) ? value.map(clean) : object(value) ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clean(v)])) : value);
const stepOut = (s) => ({ id: s.id, title: s.title, prompt: s.prompt, dependsOn: s.dependsOn ?? [], checks: s.checks ?? [], ...(s.verbatim ? { verbatim: true } : {}), ...(s.role ? { role: s.role } : {}), ...(s.model ? { model: { provider: s.model.provider, model: s.model.model }, ...(s.modelOnly ? { modelOnly: true } : {}) } : {}), ...(s.waitForGo ? { waitForGo: true, ...(s.waitLimitMinutes ? { waitLimitMinutes: s.waitLimitMinutes, ...(s.waitDefault === 'go' ? { waitDefault: 'go' } : {}), ...(s.waitEarlyMinutes ? { waitEarlyMinutes: s.waitEarlyMinutes } : {}) } : {}) } : {}) });

/** The definition of a mission, ready to be written as JSON. */
export function missionPackage(mission) {
  return clean({ format: MISSION_FORMAT, title: mission.title, objective: mission.objective, kind: mission.kind ?? 'task', checks: mission.checks ?? [], budget: mission.budget ?? null, retryOnSecond: mission.retryOnSecond === true, steps: (mission.steps ?? []).map(stepOut) });
}

/** "weekly-report.mission.json": letters, digits and dashes only. */
export function missionFilename(title) {
  const slug = String(title ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
  return `${slug || 'mission'}.mission.json`;
}

/**
 * Reads a mission file.
 * @returns the fields of a mission, validated like the form's.
 * @throws InputError when it is not a mission file, is too large, or a field is wrong.
 */
export function readMissionPackage(input) {
  if (!object(input) || input.format !== MISSION_FORMAT) throw new InputError('This is not a mission file.');
  let size; try { size = JSON.stringify(input).length; } catch { throw new InputError('This is not a mission file.'); }
  if (size > MAX_PACKAGE) throw new InputError('This mission file is too large.');
  if (input.steps !== undefined && !Array.isArray(input.steps)) throw new InputError('steps must be an array with at most 30 entries.');
  // Only what a definition is made of: a file that names a folder, a session or a run is not followed there.
  const steps = (input.steps ?? []).map((s) => (object(s) ? { id: s.id, title: s.title, prompt: s.prompt, dependsOn: s.dependsOn, checks: s.checks, verbatim: s.verbatim, role: s.role, model: s.model, modelOnly: s.modelOnly, waitForGo: s.waitForGo, waitLimitMinutes: s.waitLimitMinutes, waitDefault: s.waitDefault, waitEarlyMinutes: s.waitEarlyMinutes } : s));
  return validateMission({ title: input.title, objective: input.objective, kind: input.kind, checks: input.checks ?? [], budget: input.budget, retryOnSecond: input.retryOnSecond, steps });
}
