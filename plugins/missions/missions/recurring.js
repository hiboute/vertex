/**
 * A recurring mission: one that starts by itself every day or every week, at
 * a set time in a set time zone.
 *
 * The timing rules and the next run are those of the automation tasks
 * (`automations/schedule.js`): one clock for the whole harness, with the same
 * answers on the days the clocks change. What is here is only what a mission
 * adds: which rules it accepts, and what to do when a set time has passed.
 * Everything is arithmetic on plain values, so the runner and the tests agree.
 */
import { checkRule, nextRun, describe, RuleError } from '@vertex-harness/kit/schedule';
import { InputError, object } from './model.js';

export const KINDS = ['daily', 'weekly'];
/** A run that starts this long after its set time is said to be late. */
export const LATE_MS = 5 * 60_000;
const MISSED_CAP = 400;

/**
 * Checks a schedule as the page sends it.
 * @param input - `{enabled, kind: 'daily'|'weekly', time: 'HH:MM', weekday?: 1..7, weekdays?: [1..7], timeZone}`.
 * @param previous - the mission's schedule so far: turning it off needs no rule.
 * @param nowMs - the present, for the first "next run".
 * @returns `{enabled, rule, nextRunAt}`; `nextRunAt` is null while it is off.
 */
export function validateRecurrence(input, previous = null, nowMs = Date.now()) {
  if (!object(input)) throw new InputError('A schedule is a rhythm, a time and a time zone.');
  const enabled = input.enabled === true;
  let rule = previous?.rule ?? null;
  if (input.kind !== undefined || enabled) {
    if (!KINDS.includes(input.kind)) throw new InputError('A mission repeats every day or every week.');
    // The zone is asked for: a time without one would silently mean UTC.
    if (typeof input.timeZone !== 'string' || !input.timeZone.trim() || input.timeZone.length > 80) throw new InputError('Name the time zone, like Europe/Paris.');
    const weekdays = input.kind === 'weekly' ? (Array.isArray(input.weekdays) ? input.weekdays : [input.weekday]).map(Number) : undefined;
    try { rule = checkRule({ kind: input.kind, time: input.time, timeZone: input.timeZone.trim(), ...(weekdays ? { weekdays } : {}) }); }
    catch (error) {
      if (!(error instanceof RuleError)) throw error;
      throw new InputError(/timeZone/.test(error.message) ? 'Unknown time zone. Write it like Europe/Paris.' : /weekdays/.test(error.message) ? 'Choose the day of the week.' : 'The time reads like 09:30.');
    }
  }
  if (!rule) throw new InputError('Set the rhythm, the time and the time zone first.');
  const next = enabled ? nextRun(rule, nowMs) : null;
  return { enabled, rule, nextRunAt: next === null ? null : new Date(next).toISOString() };
}

/**
 * What a set time that has passed asks for.
 * @returns null when the schedule is off or its time has not come. Otherwise
 *   `{scheduledAt, nextRunAt, late, missed}`: one run for `scheduledAt`, however
 *   many set times passed since (`missed` counts the others), and the next run
 *   after now. So a harness that was down for a week starts one run, not seven.
 */
export function dueStep(recurrence, nowMs) {
  if (!recurrence?.enabled || !recurrence.rule || !recurrence.nextRunAt) return null;
  const due = Date.parse(recurrence.nextRunAt);
  if (!Number.isFinite(due) || due > nowMs) return null;
  let missed = 0, cursor = due;
  for (; missed < MISSED_CAP; missed++) { const following = nextRun(recurrence.rule, cursor); if (following === null || following > nowMs) break; cursor = following; }
  const next = nextRun(recurrence.rule, nowMs);
  return { scheduledAt: new Date(due).toISOString(), nextRunAt: next === null ? null : new Date(next).toISOString(), late: nowMs - due > LATE_MS, missed };
}

/** "Daily at 09:00 (Europe/Paris)". */
export function describeRecurrence(recurrence) {
  return recurrence?.rule ? `${describe(recurrence.rule)} (${recurrence.rule.timeZone})` : '';
}

/** What is written in the mission's timeline when a set time starts a run. */
export function startedMessage(step) {
  if (!step.late) return 'Started by its schedule.';
  const others = step.missed ? ` ${step.missed} later set ${step.missed === 1 ? 'time' : 'times'} also passed: only this one run was started.` : '';
  return `Started late by its schedule: the harness was not running at the set time (${step.scheduledAt.slice(0, 16).replace('T', ' ')} UTC).${others}`;
}

/** What is written when a set time was being started and the start was cut. */
export function missedMessage(scheduledAt) {
  return `The set time ${String(scheduledAt).slice(0, 16).replace('T', ' ')} UTC was missed: the harness stopped or failed while starting it. No run was started for it.`;
}
