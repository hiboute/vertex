/**
 * Go or Stop from the notification inbox, for a mission run that waits for a
 * person before a step (missions/wait.js).
 *
 * The answer goes through the person's own dsh, as that person: the gate reads
 * the run there, checks that the wait the notice was about is still the open
 * one, and posts `run.go` or `run.stop` to the missions act route. A dsh that
 * is not running is never started for this: the answer is then `away`, and the
 * page says "Open the app to answer".
 *
 * A wait is named by its step and the time it was asked (`waitIdOf`, the same
 * id the feed gives in workbench/index.js `waitOf`), so an old notice can
 * never answer a later wait of the same run.
 *
 * An answer is safe to ask twice. The run keeps which wait was answered and how
 * (`step.go = {waitId, answer}`, missions/wait.js), so when the act was done but its reply
 * was lost on the way (the connection was cut, or timed out), the same tap again says what
 * the first one did, and not that the wait was over.
 */
export const WAIT_ID = /^[\w.:@-]{1,160}$/, RUN_ID = /^[\w.:-]{1,120}$/;
const STATE_PATH = '/api/missions/state', ACT_PATH = '/api/missions/act';

/** What the entry of the inbox says once it was answered, or could not be. */
export const WAIT_TEXT = {
  started: 'You said Go: the step started.',
  // A tap that found Go said before it (a second tap, another tab or device): it started nothing.
  already: 'Go was already said: the step started.',
  // Go was said before this tap and the runner has not looked at the step yet: nothing is known of it.
  goSaid: 'Go was already said. The step has not started yet: open the run on the Missions page to follow it.',
  // Go was said, and the run did not go on (missions/wait.js `afterGo`): the entry says why.
  paused: 'You said Go, but the run is paused on its budget: the step was not started. Add budget on the Missions page to continue.',
  cancelled: 'You said Go, but the run was cancelled: the step was not started.',
  trouble: 'You said Go, but the step ran into a problem. Open the run on the Missions page to see what it needs.',
  // Go was said and the step started; the run was read again later (`nowOf`), and it did not go on to its end.
  laterPaused: 'You said Go: the step started. Since then the run paused on its budget. Add budget on the Missions page to continue.',
  laterFailed: 'You said Go: the step started. Since then the run failed. Open the run on the Missions page to see why.',
  laterCancelled: 'You said Go: the step started. Since then the run was cancelled.',
  // The same for a run that did not get to a clear end: cut by a restart, a step whose outcome is not known, or an end with no proof.
  laterInterrupted: 'You said Go: the step started. Since then the run was interrupted by a restart. Open the run on the Missions page to continue it.',
  laterUncertain: 'You said Go: the step started. Since then the run stopped at a step whose outcome is not known. Open the run on the Missions page to check it.',
  laterUnverified: 'You said Go: the step started. Since then the run ended without passing evidence. Open the run on the Missions page to see what is missing.',
  stopped: 'You said Stop: the run ended, and the step was not started.',
  over: 'The wait was already over.',
  // Nobody answered within the limit of a wait that says Go by default (missions/wait.js): nobody said Go.
  defaultGo: 'Nobody answered in time: the step started by itself (Go by default).',
  away: 'Open the app to answer.',
  // The run was removed while an answer or An hour more was on its way (`RUN_GONE`): kept on the entry, so that it says so again later.
  gone: 'This run is gone.',
};

/** The id of the wait for Go a run has open, or null when it does not wait for Go. */
export function waitIdOf(run) {
  if (run?.status !== 'waiting' || !run.wait?.stepId) return null;
  return idOf(run.wait.stepId, run.wait.askedAt);
}

/** What came of Go, as the missions say it (`after.state`, or `go.after` kept on the step): `started` unless they say otherwise. */
export const AFTER_GO = ['paused', 'cancelled', 'trouble'];
const afterOf = (state) => (AFTER_GO.includes(state) ? state : 'started');

const idOf = (stepId, askedAt) => `${stepId}@${askedAt ?? ''}`.replace(/[^\w.:@-]/g, '_').slice(0, 160);

/**
 * What was answered to one wait of a run that no longer has it open: `started` (Go, or what came
 * of it when the run did not go on: `paused`, `cancelled`, `trouble`), `stopped`
 * (Stop), `defaultGo` (nobody answered within its limit, and the step started by itself), or null
 * when nothing kept says so (it ran out of time and stopped, it is a wait of another run, or
 * the run is gone). Read from the answer kept on the step; one kept before the id was written
 * is named by its step and the time it was asked.
 */
export function answeredOf(run, waitId) {
  if (typeof waitId !== 'string' || !waitId) return null;
  for (const step of Array.isArray(run?.steps) ? run.steps : []) {
    const go = step?.go;
    if (!go || typeof go !== 'object' || !go.answer || !step.id) continue;
    if ((typeof go.waitId === 'string' ? go.waitId : idOf(step.id, go.askedAt)) !== waitId) continue;
    // A Go whose note is not written yet (the runner has just stopped before the step): read from the run, as the missions do.
    const after = go.answer !== 'go' || AFTER_GO.includes(go.after) ? go.after : step.status === 'pending' && step.attempts === 0 && AFTER_GO.includes(run.status) ? run.status : undefined;
    // A Go by default that did not start its step did not "start by itself": nothing is said of it.
    if (go.by === 'default') return go.answer === 'go' && afterOf(after) === 'started' ? 'defaultGo' : null;
    return go.answer === 'go' ? afterOf(after) : go.answer === 'stop' ? 'stopped' : null;
  }
  return null;
}

/**
 * The steps of a run that started by themselves (Go by default: nobody answered within the limit of their wait), in the order of
 * the run: `[{waitId, asked, at, title}]`, `asked` and `at` in ms (when the wait was asked, and when its step started). For the gate, which
 * knows one wait of a run at most while nobody reads the feed (gate/push.mjs): the others that ended meanwhile are read here.
 */
export function aloneOf(run) {
  return (Array.isArray(run?.steps) ? run.steps : []).flatMap((step) => {
    const go = step?.go;
    if (!go || typeof go !== 'object' || go.by !== 'default' || go.answer !== 'go' || !step.id) return [];
    const waitId = typeof go.waitId === 'string' ? go.waitId : idOf(step.id, go.askedAt);
    const asked = Date.parse(typeof go.askedAt === 'string' ? go.askedAt : ''), at = Date.parse(typeof go.at === 'string' ? go.at : '');
    if (!WAIT_ID.test(waitId) || !Number.isFinite(asked) || !Number.isFinite(at) || answeredOf(run, waitId) !== 'defaultGo') return [];
    return [{waitId, asked, at, title: typeof step.title === 'string' ? step.title.replace(/\s+/g, ' ').trim().slice(0, 80) : ''}];
  });
}

/**
 * What an entry that said `started` can say when its run is read again: the step started, and the run then paused, failed or was
 * cancelled, was cut by a restart (`interrupted`), stopped at a step whose outcome is not known (`uncertain`), or ended without
 * passing evidence (`unverified`).
 */
export const LATER = {paused: 'laterPaused', failed: 'laterFailed', cancelled: 'laterCancelled', interrupted: 'laterInterrupted', uncertain: 'laterUncertain', unverified: 'laterUnverified'};
/**
 * What is true now of a wait that was answered: `answeredOf`, and for a Go whose step started, what the
 * run came to since (the words of `LATER`). `started` again once the run goes on
 * (budget was added, the run was continued), or once a run that ended without evidence was verified later. Null when nothing kept says so (the run is gone): the entry then keeps its word.
 */
export function nowOf(run, waitId) {
  const said = answeredOf(run, waitId);
  // A run that ended without passing evidence and was verified later (missions/index.js `markVerifiedLater`) misses nothing.
  if (said === 'started' && run.status === 'unverified' && typeof run.verifiedLater?.at === 'string') return said;
  return said === 'started' && Object.hasOwn(LATER, run.status) ? LATER[run.status] : said;
}

/**
 * Go was said to this wait, and the runner has not looked at the step yet: the run is on its way
 * to it, the step has no attempt and nothing is kept of what came of Go. What is true is known a
 * moment later (the step begins, or the run pauses, is cancelled or runs into a problem).
 */
export function goPending(run, waitId) {
  if (typeof waitId !== 'string' || !waitId || !['queued', 'running'].includes(run?.status)) return false;
  return (Array.isArray(run.steps) ? run.steps : []).some((step) => step?.id && step.go?.answer === 'go' && (typeof step.go.waitId === 'string' ? step.go.waitId : idOf(step.id, step.go.askedAt)) === waitId
    && !AFTER_GO.includes(step.go.after) && step.status === 'pending' && !(step.attempts > 0) && !step.sessionId);
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * How long a wait has left before its limit, and what happens then: "12 min left, then the step
 * starts by itself." (Go by default) or "..., then the run stops." A wait with no limit says so.
 * The page of the inbox runs this same function every second (it is written into the page as it
 * is, so it uses nothing from outside itself). The Missions page says the same (missions/client.js).
 * @param untilMs - the limit of the wait in ms, or anything that is not a number for no limit.
 * @param answer - `go` when the step starts by itself at the limit; anything else: the run stops.
 * @param away - the person's agent is not running: a limit that passed is acted on when it is back, and the line says so.
 */
export function leftText(untilMs, nowMs, answer, away) {
  var then = answer === 'go' ? 'the step starts by itself' : 'the run stops';
  if (typeof untilMs !== 'number' || !isFinite(untilMs)) return 'No limit: it waits until you answer.';
  var s = Math.ceil((untilMs - nowMs) / 1000);
  if (!(s > 0)) return 'The limit has passed: ' + then + (away ? ' once the app is open again.' : '.');
  var m = Math.ceil(s / 60), h = Math.ceil(m / 60), d = Math.floor(h / 24);
  var span = s < 60 ? s + ' s' : m < 60 ? m + ' min' : m < 1440 ? Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '') : d + (d === 1 ? ' day' : ' days') + (h % 24 ? ' ' + (h % 24) + ' h' : '');
  return span + ' left, then ' + then + '.';
}

/** What the inbox says once the limit of a wait moved by an hour, and when the wait it was asked for is no longer the open one. */
export const MORE_TEXT = 'One hour more: the limit moved by an hour. This can be asked once per wait.';
export const MORE_OVER = 'This wait is over: there is no limit to move.';
/** What an answer or An hour more says when its run was removed while it was on its way (the missions answer 404 "No such run."). */
export const RUN_GONE = WAIT_TEXT.gone;
const goneRun = (out) => out.status === 404 && typeof out.value?.error === 'string' && /^No such run\./.test(out.value.error);
/**
 * The button of the inbox page, beside Go and Stop, for a wait whose limit can still be moved (`canMoreOf`).
 * @param about - the text of its entry, already escaped for HTML: the button names it for a screen reader, as Go and Stop do.
 */
export const moreHtml = (can, about = '') => (can === true ? `<button class="ghost" type="button" data-more aria-label="${about ? `An hour more: ${about}` : 'An hour more to answer'}">An hour more</button>` : '');

/**
 * The limit of the wait a run has open: `{until, answer}` (`until` an ISO date, or null for no limit), or null when it does not wait for Go.
 * A limit that was moved by an hour (An hour more, missions/wait.js `run.wait.more`) also says when: `movedAt`, an ISO date.
 */
export function limitOf(run) {
  if (!waitIdOf(run)) return null;
  const until = Date.parse(typeof run.wait.until === 'string' ? run.wait.until : ''), moved = Date.parse(typeof run.wait.more?.at === 'string' ? run.wait.more.at : '');
  return Number.isFinite(until) ? {until: new Date(until).toISOString(), answer: run.wait.defaultAnswer === 'go' ? 'go' : 'stop', ...(Number.isFinite(moved) ? {movedAt: new Date(moved).toISOString()} : {})} : {until: null, answer: 'stop'};
}

/** Can an hour more still be asked for the wait a run has open: it has a limit, and was not given one yet. */
export function canMoreOf(run) {
  return Boolean(limitOf(run)?.until) && !run.wait.more;
}

/**
 * The line of an inbox entry that says how long its wait has left (`leftText`), as HTML, beside Go
 * and Stop. Empty when nothing is known of the limit. Only a date and one of two words are written
 * into it. `leftLive` keeps it true on the page.
 * @param away - the person's agent is not running: `limit` is what the gate kept of the wait (gate/inbox.mjs),
 *   and the line stays without Go and Stop beside it.
 */
export function leftHtml(limit, nowMs = Date.now(), away = false) {
  if (!limit || typeof limit !== 'object') return '';
  const until = Date.parse(typeof limit.until === 'string' ? limit.until : ''), answer = limit.answer === 'go' ? 'go' : 'stop';
  // When the limit was moved by an hour: the page says it in the time of the device (`leftLive`), as the run page does.
  const moved = Number.isFinite(until) ? Date.parse(typeof limit.movedAt === 'string' ? limit.movedAt : '') : NaN;
  return `<span class="left mut" style="font-size:14px" data-left data-until="${Number.isFinite(until) ? new Date(until).toISOString() : ''}" data-default="${answer}"${Number.isFinite(moved) ? ` data-moved="${new Date(moved).toISOString()}"` : ''}${away ? ' data-away' : ''}>${leftText(Number.isFinite(until) ? until : null, nowMs, answer, away)}</span>`;
}

/** What the entry of a wait says in place of a time while the person's agent is not running and the gate kept no limit for it. */
export const LEFT_UNKNOWN = 'The time left is not known until the app is open.';

/**
 * Runs on the inbox page: writes each line again every second, removes the line of an entry
 * that was answered (its Go and Stop are gone), says when a limit was moved by an hour, and removes An hour more once the limit has passed. A device whose clock is wrong by more than half a
 * minute is read against the time the gate gave with the page (`serverNow`, ms).
 */
export function leftLive(doc, serverNow, text) {
  var by = Date.now() - serverNow, skew = Math.abs(by) > 30000 ? by : 0;
  // " Moved by one hour at 14:05." for a limit that was moved (`data-moved`), in the time of this device, with the day when it is not today.
  var movedText = function (iso) {
    var at = Date.parse(iso || '');
    if (!isFinite(at)) return '';
    try {
      var d = new Date(at), time = d.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
      return ' Moved by one hour at ' + (d.toDateString() === new Date(Date.now() - skew).toDateString() ? time : time + ' on ' + d.toLocaleDateString()) + '.';
    } catch (error) { return ''; }
  };
  var draw = function () {
    var list = doc.querySelectorAll('[data-left]');
    for (var i = 0; i < list.length; i++) {
      var line = list[i], until = Date.parse(line.getAttribute('data-until') || '');
      var away = line.getAttribute('data-away') != null;
      if (!line.parentElement || !(away || line.parentElement.querySelector('button[data-answer]'))) { line.remove(); continue; }
      if (isFinite(until)) line.textContent = text(until, Date.now() - skew, line.getAttribute('data-default'), away) + movedText(line.getAttribute('data-moved'));
      // The limit has passed: there is no hour to ask for any more, and the button goes (Go and Stop stay until the wait is ended).
      var more = isFinite(until) && Date.now() - skew >= until ? line.parentElement.querySelector('button[data-more]') : null;
      // The keyboard focus that was on it goes to the entry, not to the page.
      var held = more && doc.activeElement === more, link = held && more.closest ? more.closest('li') && more.closest('li').querySelector('a') : null;
      if (more) more.remove();
      if (link) link.focus();
    }
  };
  draw(); setInterval(draw, 1000);
}

const failed = (message, status = 502) => Object.assign(new Error(message), {status});

/**
 * @param dsh - `(user) => send | null`: `send({method, path, headers, body})`
 *   asks the person's running dsh and resolves `{status, body}` (a Buffer);
 *   null when their dsh is not running. It must never start one.
 * @param off - `() => string | null`: the sentence that refuses an answer while an admin has the
 *   Missions module switched off (gate/switches.mjs), or null. Nothing is asked of a dsh then.
 * @param settleMs - how long a tap that finds Go just said waits for the runner to look at the step
 *   (`goPending`), read again every `stepMs`.
 * @returns `{open, answer, more, off}`.
 */
export function createWaits({dsh, off = () => null, settleMs = 2500, stepMs = 40}) {
  const ask = async (send, request) => {
    const out = await send(request);
    let value = {};
    try { value = JSON.parse(out.body.toString('utf8')); } catch { /* not JSON */ }
    return {status: out.status, value: value && typeof value === 'object' ? value : {}};
  };
  const runsOf = async (send) => {
    const out = await ask(send, {path: STATE_PATH});
    if (out.status !== 200 || !Array.isArray(out.value.runs)) return null;
    // The runs put in the archive are kept beside the list: one of them can hold the answer to a
    // closed wait (a stopped run can be archived before the second tap). None of them waits.
    return Object.assign(out.value.runs, {past: Array.isArray(out.value.archivedRuns) ? out.value.archivedRuns : []});
  };
  const closedOf = (runs, runId) => runs.find((run) => run?.id === runId) ?? runs.past.find((run) => run?.id === runId);
  // What a tap hears when the wait it is about is no longer the open one: what was answered to it, as
  // it is true now. Go said a moment ago is waited for until the runner looked at the step, so that a
  // second tap never says "started" of a run that then pauses. It started nothing: `already`.
  // Many taps on one wait (a finger that hammers, the page and a notification) watch the run together: the
  // agent is asked once per moment, not once per tap. Per person: nobody hears of the run of another.
  const watches = new Map();
  const closed = (user, send, runs, runId, waitId) => {
    const key = typeof user?.login === 'string' && user.login ? `${user.login}\n${runId}\n${waitId}` : null;
    if (!key || !goPending(closedOf(runs, runId), waitId)) return settled(send, runs, runId, waitId);
    if (!watches.has(key)) watches.set(key, settled(send, runs, runId, waitId).finally(() => watches.delete(key)));
    return watches.get(key);
  };
  const settled = async (send, runs, runId, waitId) => {
    const end = Date.now() + settleMs;
    while (goPending(closedOf(runs, runId), waitId)) {
      if (Date.now() >= end) return 'goSaid';
      await pause(stepMs);
      runs = await runsOf(send).catch(() => null);
      if (!runs) throw failed('The missions could not be read. Try again in a moment.');
    }
    const said = answeredOf(closedOf(runs, runId), waitId) ?? 'over';
    return said === 'started' ? 'already' : said;
  };
  return {
    /** The sentence that refuses Go and Stop now (the module is switched off), or null. */
    off: () => off() || null,
    /**
     * The waits for Go that are open now for a person: a Map of run id to wait id.
     * Null when their dsh is not running, or could not be read: nothing is known then.
     * The Map also says what was answered to a wait that is closed: `answered(runId, waitId)`.
     */
    async open(user) {
      const send = dsh(user);
      if (!send) return null;
      const runs = await runsOf(send).catch(() => null);
      if (!runs) return null;
      const open = new Map(runs.flatMap((run) => (waitIdOf(run) ? [[String(run.id), waitIdOf(run)]] : [])));
      // What was answered to a wait that is no longer open, for an entry whose own answer was never kept.
      open.answered = (runId, waitId) => answeredOf(closedOf(runs, runId), waitId);
      // The same as it is true now, for an entry that said `started` a while ago (`nowOf`).
      open.now = (runId, waitId) => nowOf(closedOf(runs, runId), waitId);
      // Go was said to it and the runner has not looked at the step yet (`goPending`): nothing is known of how it ended.
      open.pending = (runId, waitId) => goPending(closedOf(runs, runId), waitId);
      // The steps of a run that started by themselves (`aloneOf`), for those the gate never knew were waiting.
      open.alone = (runId) => aloneOf(closedOf(runs, runId));
      // The limit of the wait a run has open (`limitOf`), for the time left on its entry.
      open.limit = (runId) => limitOf(runs.find((run) => run?.id === runId));
      // Whether an hour more can still be asked for it (`canMoreOf`), for the button beside Go and Stop.
      open.more = (runId) => canMoreOf(runs.find((run) => run?.id === runId));
      return open;
    },
    /**
     * An hour more for one wait with a limit, as this person: the limit moves by 60 minutes, once per wait.
     * @returns `{limit}` (the new limit, `limitOf`), or `{away: true}` when their dsh is not running (nothing was done).
     *   Refused in words (409): a second ask, a wait with no limit, a wait that is no longer the open one (the error then has `over: true`,
     *   so that the page takes Go, Stop and An hour more away at once).
     */
    async more(user, {runId, waitId} = {}) {
      if (typeof runId !== 'string' || !RUN_ID.test(runId) || typeof waitId !== 'string' || !WAIT_ID.test(waitId)) throw failed('This notification has no wait to answer.', 404);
      if (off()) throw failed(off(), 403);
      const send = dsh(user);
      if (!send) return {away: true};
      // Twice at most, as an answer: the run can change between the reading and the ask.
      for (let attempt = 0; attempt < 2; attempt++) {
        const runs = await runsOf(send).catch(() => null);
        if (!runs) throw failed('The missions could not be read. Try again in a moment.');
        const run = runs.find((item) => item?.id === runId);
        if (!run || waitIdOf(run) !== waitId) throw Object.assign(failed(MORE_OVER, 409), {over: true});
        const out = await ask(send, {method: 'POST', path: ACT_PATH, headers: {'content-type': 'application/json'}, body: Buffer.from(JSON.stringify({action: 'run.more', id: runId, revision: run.revision}))}).catch(() => ({status: 0}));
        if (out.status >= 200 && out.status < 300) return {limit: limitOf(out.value?.run) ?? {until: typeof out.value?.more?.until === 'string' ? out.value.more.until : null, answer: 'stop'}};
        // Refused in words by the missions (asked twice, no limit, the limit had passed): said as they say it.
        // When that refusal found or left the wait ended (its limit had passed, an answer won a moment before), it is `over` too.
        if (out.status === 409 && typeof out.value?.error === 'string' && out.value.error && !/^This item changed\./.test(out.value.error)) {
          const after = await runsOf(send).catch(() => null);
          throw Object.assign(failed(out.value.error.slice(0, 300), 409), after && waitIdOf(after.find((item) => item?.id === runId)) !== waitId ? {over: true} : {});
        }
        // The run was removed between the reading and the ask: said as it is, and `over` (the entry loses its buttons).
        if (goneRun(out)) throw Object.assign(failed(RUN_GONE, 404), {over: true});
        if (out.status !== 409) throw failed('The hour more did not go through. Try again in a moment.');
      }
      throw failed('This run is busy. Try again in a moment.', 409);
    },
    /**
     * Says Go or Stop to one wait, as this person.
     * @param action - `go` or `stop`.
     * @returns `started` (this tap started the step; or `paused`, `cancelled`, `trouble`: Go was said and the run did not go on),
     *   `already` (Go was said before this tap, and the step started: nothing is started twice), `goSaid` (Go was said
     *   before this tap and the runner did not look at the step within `settleMs`), `stopped`, `over` (that wait is no longer the open one, and no answer to
     *   it is kept: timed out, or the run is gone) or `away` (their dsh is not running, and nothing
     *   was done). A wait that was answered already says that answer again, whatever is asked now:
     *   nothing is done twice. A run removed while the answer was on its way is refused in words (404 "This run is gone.", with `over: true`).
     */
    async answer(user, {runId, waitId, action} = {}) {
      if (action !== 'go' && action !== 'stop') throw failed('Say Go or Stop.', 400);
      if (typeof runId !== 'string' || !RUN_ID.test(runId) || typeof waitId !== 'string' || !WAIT_ID.test(waitId)) throw failed('This notification has no wait to answer.', 404);
      // Switched off by an admin: refused here as the proxy refuses the Missions page, for everyone.
      if (off()) throw failed(off(), 403);
      const send = dsh(user);
      if (!send) return 'away';
      // Three times at most: the run can change between the reading and the answer (its limit passes, an
      // answer comes from the Missions page), and twice when an hour more and then an answer come from
      // elsewhere at the same moment. The next reading then says what it is at.
      for (let attempt = 0; attempt < 3; attempt++) {
        // A dsh that stopped meanwhile rejects the request: the same as one that answers badly.
        const runs = await runsOf(send).catch(() => null);
        if (!runs) throw failed('The missions could not be read. Try again in a moment.');
        const run = runs.find((item) => item?.id === runId);
        // No longer the open one: what was answered to it (this tap may be the second of an answer
        // whose reply was lost), or over. Only the run named, read from this person's own dsh.
        if (!run || waitIdOf(run) !== waitId) return closed(user, send, runs, runId, waitId);
        const out = await ask(send, {method: 'POST', path: ACT_PATH, headers: {'content-type': 'application/json'}, body: Buffer.from(JSON.stringify({action: action === 'go' ? 'run.go' : 'run.stop', id: runId, revision: run.revision}))}).catch(() => ({status: 0}));
        if (out.status >= 200 && out.status < 300) return action === 'go' ? afterOf(out.value?.after?.state) : 'stopped';
        // The run was removed between the reading and the answer: said as it is, and `over` (the entry loses its buttons).
        if (goneRun(out)) throw Object.assign(failed(RUN_GONE, 404), {over: true});
        if (out.status !== 409) throw failed('The answer did not go through. Try again in a moment.');
      }
      throw failed('This run is busy. Try again in a moment.', 409);
    },
  };
}
