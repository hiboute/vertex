/**
 * project-threads, the pure half: what a thread looks like on a list, the
 * notice its coordinator is woken with, and the text it is started with.
 * Nothing here reads files or talks to dsh (index.js does).
 */
import { redact } from '@local/vertex-kit/redact';

/** The agent preset of every project chat (cordis.patch.yml). */
export const COORDINATOR_PRESET = 'coordinator';
/** The source kind of the notices a coordinator is woken with. */
export const REPORT_SOURCE = 'project-thread';
/** States a thread is shown in, in the order the lists group them. */
export const STATES = ['blocked', 'working', 'failed', 'idle', 'done'];
/** How many reports one project chat takes in an hour before they pause (a ping-pong guard). */
export const REPORTS_PER_HOUR = 40;

export const eventText = (event) => (event?.data?.content ?? event?.data?.message?.content ?? [])
  .filter((part) => part?.type === 'text').map((part) => part.text).join('\n').trim();
export const titleOf = (row) => {
  const value = row?.projections?.values?.title;
  const title = typeof value === 'string' ? value : value?.title;
  return typeof title === 'string' && title.trim() ? title.trim() : '';
};
export const presetOf = (row) => row?.projections?.values?.agentPreset ?? row?.projectionValues?.agentPreset ?? null;
export const clip = (value, max) => {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
};
/** One line: the first line of a text that says something, without Markdown marks. */
export function oneLine(value, max = 140) {
  const line = String(value ?? '').split('\n').map((l) => l.replace(/^[#>*\-\s\d.)]+/, '').replace(/[*_`]/g, '').trim()).find(Boolean) ?? '';
  return clip(redact(line), max);
}

/**
 * The pull requests a text names: GitHub pull request links, newest mention
 * last, without repeats. `[{repo, number, url}]`.
 */
export function pullRequestsIn(text) {
  const found = new Map();
  for (const m of String(text ?? '').matchAll(/https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d{1,7})/g)) {
    const key = `${m[1]}#${m[2]}`;
    found.delete(key);
    found.set(key, {repo: m[1], number: Number(m[2]), url: `https://github.com/${m[1]}/pull/${m[2]}`});
  }
  return [...found.values()];
}

/** The questions a session asks the person now (dsh userQuestions projection). */
export function questionsOf(row) {
  return (row?.projections?.values?.userQuestions?.active ?? row?.projectionValues?.userQuestions?.active ?? [])
    .flatMap((item) => (item?.questions ?? []).map((q) => String(q?.question ?? '').trim())).filter(Boolean);
}

/**
 * The state a thread is shown in:
 *   done     the coordinator or the person resolved it;
 *   blocked  it waits on the person (an approval, a question);
 *   working  its agent runs;
 *   failed   its last turn ended on an error;
 *   idle     anything else (it answered and waits for the next message).
 */
export function threadState({record, row, waiting = []}) {
  if (record?.resolvedAt) return 'done';
  if (waiting.length || questionsOf(row).length) return 'blocked';
  if (row?.running) return 'working';
  if (record?.lastEnd && record.lastEnd !== 'completed' && record.lastEnd !== 'aborted' && record.lastEnd !== 'interrupted') return 'failed';
  return 'idle';
}

/**
 * A thread's progress, as Claude's threads post it: a short header, a blank line, then one step per
 * line marked done, in progress or not started. Marks accepted: \u2713 / [x] / - [x] (done),
 * \u2731 / * / [~] / [-] (in progress), \u25cb / [ ] / - [ ] (not started); a line with no mark is
 * not started. Returns null when the text holds no step.
 */
export const MAX_STEPS = 20;
export function parseProgress(text) {
  const lines = String(text ?? '').replace(/\r/g, '').split('\n').map((l) => l.trim());
  let title = '';
  const steps = [];
  for (const line of lines) {
    if (!line) continue;
    const m = /^(?:[-+]\s+)?(\u2713|\u2714|\u2705|\[[xX]\]|\u2731|\u273b|\*|\[~\]|\[-\]|\u25cb|\u25ef|\[ \])\s*(.*)$/u.exec(line);
    if (!m) {
      if (!steps.length && !title) { title = clip(oneLine(line.replace(/^#+\s*/, ''), 120), 120); continue; }
      if (/^[-+]\s+/.test(line)) steps.push({text: clip(oneLine(line.replace(/^[-+]\s+/, ''), 200), 200), state: 'todo'});
      continue;
    }
    const mark = m[1];
    const state = /\u2713|\u2714|\u2705|\[[xX]\]/u.test(mark) ? 'done' : /\u25cb|\u25ef|\[ \]/u.test(mark) ? 'todo' : 'doing';
    const body = clip(oneLine(m[2], 200), 200);
    if (body) steps.push({text: redact(body), state});
    if (steps.length >= MAX_STEPS) break;
  }
  if (!steps.length) return null;
  return {title: redact(title), steps};
}
/** "3/5": steps done over all steps; the step now in progress (or the next one) for the status line. */
export function progressSummary(progress) {
  if (!progress?.steps?.length) return null;
  const done = progress.steps.filter((s) => s.state === 'done').length;
  const current = progress.steps.find((s) => s.state === 'doing') ?? progress.steps.find((s) => s.state === 'todo') ?? null;
  return {done, total: progress.steps.length, current: current?.text ?? null};
}

function progressCounts(progress) {
  const s = progressSummary(progress);
  return {done: s.done, total: s.total};
}

/** The grey line under a thread's title. */
export function statusLine({state, record, row, waiting = []}) {
  if (state === 'blocked') {
    const first = waiting[0];
    if (first?.kind === 'approval') return clip(`Waiting on you: approve ${first.tool || 'a tool call'}${first.reason ? ` (${oneLine(first.reason, 80)})` : ''}`, 140);
    const asked = first?.question || questionsOf(row)[0];
    return clip(`Waiting on you: ${oneLine(asked || 'a question', 110)}`, 140);
  }
  if (state === 'failed') return clip(`Stopped on an error${record?.error ? `: ${oneLine(record.error, 100)}` : ''}`, 140);
  // While it works, the step in progress says more than the first line of an earlier answer.
  const step = progressSummary(record?.progress);
  if (state === 'working' && step?.current) return clip(step.current, 140);
  return record?.status || step?.current || (state === 'working' ? 'Working' : '');
}

/** One thread as the lists (web, iPhone, Mac) and the coordinator's list_threads show it. */
export function threadView({sessionId, record = {}, row, waiting = [], coordinatorId, host}) {
  const state = threadState({record, row, waiting});
  const preset = presetOf(row);
  return {
    id: sessionId,
    title: clip(redact(titleOf(row) || record.title || 'Untitled thread'), 160),
    kind: record.kind ?? (preset === 'chat' ? 'chat' : 'code'),
    state,
    status: statusLine({state, record, row, waiting}),
    startedBy: record.startedBy === 'coordinator' ? 'coordinator' : 'person',
    updatedAt: new Date(Math.max(Number(row?.updatedAt ?? 0), Date.parse(record.updatedAt ?? '') || 0) || Date.now()).toISOString(),
    ...(record.repo ? {repo: record.repo} : {}),
    pullRequests: (record.pullRequests ?? []).slice(-3),
    artifacts: Number(record.artifacts ?? 0) || 0,
    ...(record.progress?.steps?.length ? {progress: {title: record.progress.title || '', steps: record.progress.steps, updatedAt: record.progress.updatedAt ?? null, ...progressCounts(record.progress)}} : {}),
    ...(record.resolvedAt ? {resolvedAt: record.resolvedAt} : {}),
    ...(record.pinnedAt ? {pinnedAt: record.pinnedAt} : {}),
    ...(record.remindAt ? {remindAt: record.remindAt} : {}),
    ...(record.scheduledTask ? {scheduledTask: record.scheduledTask} : {}),
    coordinatorId: coordinatorId ?? null,
    host: host && typeof host === 'object' ? {kind: host.kind ?? 'cloud', name: host.name ?? 'Cloud', ...(host.deviceId ? {deviceId: host.deviceId} : {}), ...(host.path ? {path: host.path} : {}), ...(host.move ? {move: host.move} : {})} : {kind: 'cloud', name: 'Cloud'},
  };
}

/** Threads sorted as the lists show them: by state group, then the newest first. */
export function sortThreads(threads) {
  return [...threads].sort((a, b) => STATES.indexOf(a.state) - STATES.indexOf(b.state) || b.updatedAt.localeCompare(a.updatedAt));
}
export function countStates(threads) {
  const counts = Object.fromEntries(STATES.map((s) => [s, 0]));
  for (const t of threads) counts[t.state] = (counts[t.state] ?? 0) + 1;
  return counts;
}

/** The first message of a thread the coordinator starts. */
export function briefText({projectName, title, brief, kind, repo, host}) {
  return [
    `You are a thread of the project "${projectName}", started by its coordinator to work on: ${title}.`,
    'Work on it until it is done or you are blocked. Your replies are read by the coordinator, who reports to the person; the person can also open this thread and talk with you here.',
    'When you need something only the coordinator knows, or you are blocked, use the message_coordinator tool. Only the person can approve anything: an approval asked in this thread waits for them.',
    'Keep your progress visible with the update_progress tool: post your steps when you start (a short header, a blank line, then one step per line starting with \u2713 done, \u2731 in progress or \u25cb not started) and post the whole list again as each step completes. The person sees it at the top of this thread and in the project\'s thread list.',
    'When you finish, end with a short summary of the result (what changed, links to pull requests or files) as your last message: it is what the coordinator reads.',
    kind === 'code' && repo ? `Repository: ${repo}.` : '',
    host && !/^cloud$/i.test(host) ? `You run on ${/^sandbox$/i.test(host) ? 'a sandbox (a Coder workspace of your own)' : `the person's computer "${host}"`}, picked by the coordinator for this work.` : '',
    '',
    'Brief from the coordinator:',
    '',
    String(brief ?? '').trim(),
  ].filter((line, i, all) => line !== '' || (all[i - 1] !== '' && i > 0)).join('\n');
}

/**
 * The notice a coordinator is woken with. `report` is one of:
 *   {kind: 'turn', thread, answer, by}        the thread ended a turn;
 *   {kind: 'blocked', thread, waiting}        it waits on the person;
 *   {kind: 'message', thread, text}           it wrote to the coordinator;
 *   {kind: 'failed', thread, error}           its turn ended on an error.
 */
export function reportText(reports) {
  const parts = reports.map((r) => {
    const name = `"${r.thread.title}" (thread ${r.thread.id}, ${r.thread.kind})`;
    switch (r.kind) {
      case 'blocked': {
        const lines = r.waiting.map((w) => (w.kind === 'approval'
          ? `- approval of ${w.tool || 'a tool call'}${w.reason ? `: ${oneLine(w.reason, 300)}` : ''}`
          : `- question: ${oneLine(w.question, 300)}`));
        return `${name} is waiting on the person:\n${lines.join('\n')}\nOnly the person can answer it, in the thread. Tell them what is needed unless you already did.`;
      }
      case 'message':
        return `${name} writes to you:\n${clip(redact(r.text), 6000)}`;
      case 'reminder':
        return `The person asked to be reminded of ${name} now. Tell them in one line where it stands (read_thread first) and what, if anything, it needs from them.`;
      case 'failed':
        return `${name} stopped on an error${r.error ? `: ${oneLine(r.error, 300)}` : ''}. Check it with read_thread and restart or nudge it with message_thread.`;
      default:
        return `${name} ended its turn${r.by === 'person' ? ' (the person was talking with it)' : ''}. Its last message:\n${clip(redact(r.answer || '(no text)'), 6000)}`;
    }
  });
  return `[Thread report]\n\n${parts.join('\n\n')}\n\nDecide what to do: answer the thread (message_thread), tell the person in this chat what they need to know or do, or nothing for routine progress. Do not repeat what you already told the person.`;
}

/** The persona's note to itself about the person's last word, from the wake's thread record. */
export function lastSpeaker(events) {
  const user = [...(events ?? [])].reverse().find((e) => e.type === 'user/message');
  const kind = user?.data?.source?.kind;
  return kind === REPORT_SOURCE || kind === 'project-coordinator' ? 'coordinator' : 'person';
}

/**
 * A thread's conversation as the Threads panel shows it: the person's and the coordinator's
 * messages, the thread's answers, and its tool calls folded into one line per run of calls.
 * Context the harness injects (time, runtime, project memory) is left out. The newest `max` entries.
 */
const SHOWN_SOURCES = new Set([undefined, null, 'user', REPORT_SOURCE, 'project-coordinator']);
export function conversationOf(events, max = 80) {
  const out = [];
  for (const e of events ?? []) {
    if (e?.type === 'user/message') {
      const kind = e.data?.source?.kind ?? e.data?.message?.source?.kind;
      if (!SHOWN_SOURCES.has(kind)) continue;
      const text = eventText(e);
      if (!text) continue;
      // The first message of a thread the coordinator started: only the brief is shown.
      const brief = /^You are a thread of the project /.test(text) ? text.split(/\nBrief from the coordinator:\s*\n/)[1] : null;
      if (brief != null) { out.push({role: 'brief', text: clip(redact(brief.trim()), 8000)}); continue; }
      const fromCoordinator = kind === 'project-coordinator' || text.startsWith('[From the project coordinator]');
      out.push({role: fromCoordinator ? 'coordinator' : 'user', text: clip(redact(text.replace(/^\[From the project coordinator\]\s*/, '')), 8000)});
    } else if (e?.type === 'assistant/message') {
      const text = eventText(e);
      if (text) out.push({role: 'assistant', text: clip(redact(text), 12000)});
    } else if (e?.type === 'tool/call') {
      const name = String(e.data?.name ?? 'tool');
      if (name === 'update_progress' || name.endsWith('__update_progress')) continue; // shown as the steps
      const last = out.at(-1);
      if (last?.role === 'tools') { last.count++; if (!last.names.includes(name) && last.names.length < 6) last.names.push(name); }
      else out.push({role: 'tools', count: 1, names: [name]});
    }
  }
  return out.slice(-max);
}

/**
 * Per turn of a project chat, the threads its events name (a start_thread result, a message_thread or
 * read_thread call, a [Thread report] notice): {turn: [{id, title, state, progress}]}, at most 4 a turn.
 */
export function turnLinks(events, threads) {
  const byId = new Map((threads ?? []).map((t) => [t.id, t]));
  const out = {};
  let turn = null;
  for (const e of events ?? []) {
    if (Number.isInteger(e?.data?.turn)) turn = e.data.turn;
    if (turn === null || !byId.size) continue;
    let text;
    try { text = JSON.stringify(e.data ?? ''); } catch { continue; }
    const named = [...byId.keys()].filter((id) => text.includes(id));
    // A list of threads (list_threads) names them all: only an event about one thread, or a report, links.
    if (named.length > 1 && e.type !== 'user/message') continue;
    for (const id of named) {
      const t = byId.get(id);
      const list = out[turn] ??= [];
      if (list.length >= 4 || list.some((x) => x.id === id)) continue;
      list.push({id, title: t.title, state: t.state, progress: t.progress ?? null});
    }
  }
  return out;
}

/** The emoji the coordinator may put under a message (react). */
export const REACTIONS = Object.freeze({'+1': '\u{1F44D}', eyes: '\u{1F440}', check: '\u2705', tada: '\u{1F389}', heart: '\u2764\uFE0F', pray: '\u{1F64F}', thinking: '\u{1F914}'});
/** The key a person's message is known by, the same on the server (its text) and in the page (the bubble's text). */
export function messageKey(text) {
  // Letters and digits only: the bubble shows Markdown rendered, the log keeps it written.
  return String(text ?? '').replace(/\]\([^)]*\)/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 80);
}
/** The person's last message in a project chat: its key, or null. */
export function lastPersonKey(events) {
  const e = [...(events ?? [])].reverse().find((x) => x?.type === 'user/message' && [undefined, null, 'user'].includes(x.data?.source?.kind) && eventText(x));
  return e ? messageKey(eventText(e)) : null;
}
