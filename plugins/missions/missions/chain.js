/**
 * Chained missions: "start this mission when that one ends well".
 *
 * A link is kept on the mission that follows: `chain = {afterId, since,
 * handled, last, claimed?}`. Only a run of the first mission that ended
 * `verified` counts, or one that was verified later (see `verifiedAt`). A run that failed, was cancelled, is uncertain, waits, or
 * ended without passing evidence never starts anything.
 *
 * Two guards, both on plain values so the runner and the tests agree:
 * - no loop: a link is refused when following the links from the first mission
 *   leads back to the one that follows;
 * - one start per run: the runs already answered are kept in `handled`, and
 *   they are written there before anything is started (see `chainTick` in
 *   index.js, which claims and records like the recurring missions do).
 */
import { InputError, object } from './model.js';

/** The runs remembered as answered. The store keeps at most 1,000 runs, so none is forgotten. */
export const MAX_HANDLED = 1000;
const MAX_HOPS = 400;
const name = (title) => `"${String(title ?? 'a mission').slice(0, 120)}"`;

/** Does following the links from `afterId` lead back to `id`? */
export function chainLoop(missions, id, afterId) {
  const seen = new Set();
  for (let cursor = afterId, hops = 0; cursor; hops++) {
    if (cursor === id) return true;
    // A loop that is already in the store, or a chain too long to follow, is not added to.
    if (seen.has(cursor) || hops > MAX_HOPS) return true;
    seen.add(cursor);
    cursor = missions.find((m) => m.id === cursor)?.chain?.afterId ?? null;
  }
  return false;
}

/**
 * Checks a link as the page sends it.
 * @param input - `{afterId}`; null or empty turns the link off.
 * @returns the id of the mission to start after, or null for no link.
 */
export function validateChain(input, missions, id) {
  if (!object(input)) throw new InputError('Choose the mission to start after.');
  const afterId = input.afterId;
  if (afterId === null || afterId === undefined || afterId === '') return null;
  if (typeof afterId !== 'string' || afterId.length > 100) throw new InputError('Choose the mission to start after.');
  if (afterId === id) throw new InputError('A mission cannot start after itself: it would never stop.');
  if (!missions.some((m) => m.id === afterId)) throw new InputError('No such mission to start after.', 404);
  if (chainLoop(missions, id, afterId)) throw new InputError('This would make a loop: that mission already starts, directly or through others, after this one.');
  return afterId;
}

/**
 * When a run counts as ended verified, in milliseconds, or NaN when it does not.
 * A run that ended verified counts at its end. A run that ended without passing
 * evidence counts later, at the moment its mission was verified after it (a
 * mission made from an issue, when its pull request is merged): `verifiedLater`
 * is written on that run only (see `issueTick` in index.js). A failed, cancelled
 * or uncertain run never counts, whatever is written on it.
 */
export function verifiedAt(run) {
  if (run?.status === 'verified') return Date.parse(run.finishedAt ?? '');
  if (run?.status === 'unverified' && run.finishedAt && run.verifiedLater?.at) return Date.parse(run.verifiedLater.at);
  return NaN;
}

/**
 * The verified runs of the first mission that this link has not answered yet.
 * @returns null when there is none, or `{run, ids, late}`: one start for the
 *   latest of them, all of their ids to mark as answered, and whether that run
 *   was verified after its end.
 */
export function dueChain(chain, runs) {
  if (!chain?.afterId) return null;
  const handled = new Set(chain.handled ?? []), since = Date.parse(chain.since ?? '') || 0;
  const fresh = runs.filter((r) => r.missionId === chain.afterId && verifiedAt(r) >= since && !handled.has(r.id));
  if (!fresh.length) return null;
  const run = fresh.reduce((latest, r) => (verifiedAt(r) >= verifiedAt(latest) ? r : latest));
  return { run, ids: fresh.map((r) => r.id), late: run.status !== 'verified' };
}

/** What both timelines say when a verified end starts the next mission. */
export function startedMessages(firstTitle, followerTitle, count = 1, late = false, why = 'issue') {
  const others = count > 1 ? ` ${count - 1} earlier verified ${count === 2 ? 'run' : 'runs'} of it had not been answered: only this one run was started.` : '';
  if (late) return { follower: `Started because ${name(firstTitle)} was verified after its run ended (${why === 'issue' ? 'its pull request was merged' : 'its checks passed when run again'}).${others}`, first: `Its verification, after the run ended, started ${name(followerTitle)}.` };
  return { follower: `Started because ${name(firstTitle)} ended verified.${others}`, first: `Its verified end started ${name(followerTitle)}.` };
}

/** What both timelines say when a verified end started nothing. */
export function skippedMessages(firstTitle, followerTitle, reason, late = false) {
  if (late) return { follower: `${name(firstTitle)} was verified after its run ended, but no run was started: ${reason}`, first: `Its verification, after the run ended, did not start ${name(followerTitle)}: ${reason}` };
  return { follower: `${name(firstTitle)} ended verified, but no run was started: ${reason}`, first: `Its verified end did not start ${name(followerTitle)}: ${reason}` };
}

/** What is written when a start was cut before its result was recorded. */
export function cutMessage(firstTitle) {
  return `${name(firstTitle)} ended verified, and the start that followed was cut: the harness stopped or failed while starting it. No run was started for it.`;
}

/** "Starts when "X" ends verified." */
export function describeChain(firstTitle) { return `Starts when ${name(firstTitle)} ends verified`; }
