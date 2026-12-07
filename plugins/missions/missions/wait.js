/**
 * A step that waits for a person: "do nothing until I say go".
 *
 * A step with `waitForGo` is not started by the runner. The run stops before
 * it with the status `waiting` and a note of what it waits for:
 * `run.wait = {stepId, askedAt, until, limitMinutes}`. The person then says Go
 * (the step starts, and the run goes on) or Stop (the run ends cancelled, the
 * step is never started). With a limit in minutes, a wait nobody answered ends
 * as not approved: the same end as Stop, said differently. A step can say Go by
 * default instead (`waitDefault: 'go'`): the step then starts by itself when the limit
 * passes. The wait then says so (`run.wait.defaultAnswer` is `go`; without it, the default is Stop).
 * A step with a limit can also say how early the notice "A mission wait ends soon" comes
 * (`waitEarlyMinutes`, kept on the wait as `earlyMinutes`; without it the usual rule of gate/wait-soon.mjs).
 *
 * The answer is kept on the step for the report: `step.go = {askedAt, answer,
 * at, waitId, by}`, where `answer` is `go`, `stop` or `expired`, and `by` is `person`
 * or `default` (nobody answered in time: `expired`, or `go` by default). A step is asked about
 * once: a retry of a step that was approved is not asked about again.
 * `waitId` names the wait that was answered (`waitIdOf`), so an answer that is
 * asked a second time (the first reply was lost on the way) is recognised: the
 * gate reads it there once the wait is no longer open (gate/waits.mjs).
 *
 * A wait with a limit can be given an hour more, once (`run.more`, missions/index.js): its limit moves by 60
 * minutes, `run.wait.more = {at, minutes}` says so, and a second ask is refused in words.
 * The moment stays on the answer of the step once the wait ends (`step.go.movedAt`), so the run still says that its limit was moved, and when.
 *
 * Everything is in the store, so a run that waits is still waiting after a
 * restart. Nothing runs while it waits, so the time budget does not move: it
 * counts the time steps spend running (see budget.js).
 *
 * `waiting` is the status the harness already tells a person about ("A mission
 * waits for you"), so the notification goes the usual way.
 */
export const MAX_WAIT_MINUTES = 7 * 24 * 60;
const name = (title) => `"${String(title ?? 'a step').slice(0, 120)}"`;
const iso = (ms) => new Date(ms).toISOString();

/** "90 minutes", "1 minute". */
export const minutes = (n) => `${Number(n).toLocaleString('en-US')} ${Number(n) === 1 ? 'minute' : 'minutes'}`;

/** The step a run waits for a person on, or null when it does not. */
export function waitingStep(run) {
  if (run?.status !== 'waiting' || !run.wait?.stepId) return null;
  return (run.steps ?? []).find((s) => s.id === run.wait.stepId) ?? null;
}

/** Must the runner ask before this step? Only once per step of a run. */
export function mustAsk(step) { return step?.waitForGo === true && !step.go?.answer; }

/** A wait shorter than this has no notice before its end (gate/wait-soon.mjs). */
export const MIN_EARLY_WAIT_MINUTES = 5;
/**
 * How early a step asks its "ends soon" notice, in whole minutes, or null for the usual rule: only with a limit of
 * 5 minutes or more, and less than the wait is long.
 */
export function earlyMinutesOf(step) {
  const limit = step?.waitLimitMinutes, early = step?.waitEarlyMinutes;
  return Number.isInteger(limit) && limit >= MIN_EARLY_WAIT_MINUTES && Number.isInteger(early) && early >= 1 && early < limit ? early : null;
}

/** The note written on the run when the wait opens. */
export function openWait(step, nowMs) {
  const limit = Number.isInteger(step.waitLimitMinutes) && step.waitLimitMinutes > 0 ? step.waitLimitMinutes : null, early = earlyMinutesOf(step);
  return { stepId: step.id, askedAt: iso(nowMs), until: limit ? iso(nowMs + limit * 60_000) : null, limitMinutes: limit, ...(limit && step.waitDefault === 'go' ? { defaultAnswer: 'go' } : {}), ...(early ? { earlyMinutes: early } : {}) };
}

/** How much "An hour more" moves the limit of a wait, in minutes. It can be asked once per wait. */
export const MORE_MINUTES = 60;
/** What a second ask hears, and an ask on a wait that has no limit. */
export const MORE_TWICE = 'This wait was already given an hour more. That can be asked once per wait: say Go or Stop.';
export const MORE_NO_LIMIT = 'This wait has no limit: it waits until you answer, so there is nothing to move.';
/** What an ask hears once the wait is over (Go or Stop was said first, or the run no longer waits). The inbox says the same (gate/waits.mjs `MORE_OVER`). */
export const MORE_OVER = 'This wait is over: there is no limit to move.';
/** What the page says once the limit was moved. */
export const MORE_DONE = 'One hour more: the limit of this wait moved by an hour. This can be asked once per wait.';

/** Can this wait be given an hour more: it has a limit, and was not given one yet. */
export function canMore(wait) { return Number.isFinite(Date.parse(wait?.until ?? '')) && !wait.more; }

/**
 * The same wait with its limit an hour later, and a note that it was asked (`more: {at, minutes}`), so that it
 * is not asked twice. The id of the wait does not change: it is the same wait, and its entry and notification still answer it.
 */
export function moreWait(wait, nowMs) {
  return { ...wait, until: iso(Date.parse(wait.until) + MORE_MINUTES * 60_000), ...(Number.isInteger(wait.limitMinutes) ? { limitMinutes: wait.limitMinutes + MORE_MINUTES } : {}), more: { at: iso(nowMs), minutes: MORE_MINUTES } };
}

/** Has the limit of this wait passed? A wait without a limit never ends by itself. */
export function waitExpired(wait, nowMs) {
  const until = Date.parse(wait?.until ?? '');
  return Number.isFinite(until) && nowMs >= until;
}

/** What the step is about to do, for the notice: its instructions, cut. */
export function aboutToDo(step, max = 300) {
  const text = String(step?.prompt ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** What the attention list and the timeline say while a run waits. */
export function askedMessage(step, wait) {
  return `Waiting for you before the step ${name(step?.title)}. It is about to do this: ${aboutToDo(step)} Say Go or Stop on the Missions page.${wait?.limitMinutes ? (wait.defaultAnswer === 'go' ? ` Without an answer within ${minutes(wait.limitMinutes)}, the step starts by itself (Go by default).` : ` Without an answer within ${minutes(wait.limitMinutes)}, the wait ends as not approved.`) : ''}`;
}

/** What is written when the wait ends: `go`, `stop` or `expired`. `by` is `default` when nobody answered in time. */
export function answeredMessage(step, wait, answer, by = 'person') {
  if (answer === 'go' && by === 'default') return `Nobody answered within ${minutes(wait?.limitMinutes ?? 0)}: Go by default. The step ${name(step?.title)} starts.`;
  if (answer === 'go') return `You said Go: the step ${name(step?.title)} starts.`;
  if (answer === 'expired') return `Not approved: nobody said Go within ${minutes(wait?.limitMinutes ?? 0)} for the step ${name(step?.title)}. The step was not started, and the run ended.`;
  return `Not approved: you said Stop before the step ${name(step?.title)}. The step was not started, and the run ended.`;
}

/**
 * The id of one wait: its step and the time it was asked. The same id as the feed gives
 * (workbench/index.js `waitOf`) and as the inbox answers (gate/waits.mjs `waitIdOf`).
 */
export function waitIdOf(wait) {
  return wait?.stepId ? `${wait.stepId}@${wait.askedAt ?? ''}`.replace(/[^\w.:@-]/g, '_').slice(0, 160) : null;
}

/** The answer kept on the step, with the wait it answered and who gave it: a person, or the default when nobody answered in time. */
export function answerRecord(step, wait, answer, nowMs, by = answer === 'expired' ? 'default' : 'person') {
  const waitId = waitIdOf(wait);
  return { askedAt: step.go?.askedAt ?? wait?.askedAt ?? null, answer, at: iso(nowMs), by, ...(wait?.limitMinutes ? { limitMinutes: wait.limitMinutes } : {}), ...(waitId ? { waitId } : {}), ...(wait?.more?.at ? { movedAt: wait.more.at } : {}) };
}

/**
 * What came of Go, once the runner looked at the step: `started`, or why it did not go on.
 * `paused` (the run paused on its budget before the step), `cancelled` (the run was cancelled
 * before the step) and `trouble` (the step could not start, or stopped with a problem at once).
 * Null when Go was not the answer to this step.
 */
export function afterGo(run, stepId) {
  const step = (run?.steps ?? []).find((s) => s.id === stepId);
  if (!step || step.go?.answer !== 'go') return null;
  const begun = (step.attempts ?? 0) > 0 || !['pending', 'cancelled'].includes(step.status);
  if (begun) return ['uncertain', 'failed'].includes(step.status) ? 'trouble' : 'started';
  return run.status === 'paused' ? 'paused' : run.status === 'cancelled' ? 'cancelled' : ['queued', 'running'].includes(run.status) ? 'started' : 'trouble';
}

/** The sentence for each of them, as the Missions page says it (the inbox says the same: gate/waits.mjs). */
export const AFTER_GO = {
  started: 'You said Go: the step started.',
  paused: 'You said Go, but the run is paused on its budget: the step was not started. Add budget on the Missions page to continue.',
  cancelled: 'You said Go, but the run was cancelled: the step was not started.',
  trouble: 'You said Go, but the step ran into a problem. Open the run on the Missions page to see what it needs.',
};
