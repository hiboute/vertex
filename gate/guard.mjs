/**
 * Limits per chat. Every shell command the agent runs carries the id of its
 * chat (DSH_SESSION_ID, which dsh gives each shell call), so the processes of
 * the container can be counted per chat. The gate, the only root process,
 * reads /proc every few seconds and:
 *
 *   - stops the commands of a chat that hold more memory or more processes
 *     than one chat may;
 *   - when the container itself is close to its memory limit, stops the
 *     commands of the chat that holds the most, before the kernel picks a
 *     victim of its own (which may be the gate or somebody's dsh);
 *   - lowers the priority of a chat's commands once they have used a lot of
 *     processor time, so a long build gives way to short commands.
 *
 * Root in this container may signal any process but may not read another
 * user's environment nor change its priority (no SYS_PTRACE, no SYS_NICE).
 * So the gate asks the person's own dsh, which runs as the same user as the
 * commands, which chat a new process belongs to and to lower a priority
 * (`/api/workbench/processes`); a process started by one that is already
 * known belongs to the same chat and is not asked about.
 *
 * It never touches a dsh or the gate: only processes that carry a chat id.
 * This is not a container per chat: a command still sees its person's files
 * and the network.
 */
import { readdir, readFile, stat } from 'node:fs/promises';

const PAGE = 4096;
const number = (value, fallback) => { const n = Number(value); return value !== undefined && value !== '' && Number.isFinite(n) && n >= 0 ? n : fallback; };

/** Limits from the environment; 0 turns one off. */
export function limitsFrom(env = process.env) {
  return {
    memoryBytes: number(env.SESSION_MEMORY_MB, 2048) * 1024 * 1024,
    processes: number(env.SESSION_MAX_PROCESSES, 256),
    pressurePercent: number(env.SESSION_PRESSURE_PERCENT, 90),
    cpuSeconds: number(env.SESSION_CPU_MINUTES, 10) * 60,
    everyMs: number(env.SESSION_GUARD_SECONDS, 5) * 1000,
  };
}

/**
 * The fields of /proc/<pid>/stat the guard uses (the name may hold spaces).
 * `ticks` counts the process and the children it has already waited for.
 */
export function parseStat(text) {
  const open = text.indexOf('('), close = text.lastIndexOf(')');
  if (open < 0 || close < open) return null;
  const rest = text.slice(close + 2).trim().split(/\s+/);
  if (rest.length < 22) return null;
  return {pid: Number(text.slice(0, open)), name: text.slice(open + 1, close), ppid: Number(rest[1]), ticks: Number(rest[11]) + Number(rest[12]) + Number(rest[13]) + Number(rest[14]), nice: Number(rest[16]), start: rest[19], rss: Number(rest[21]) * PAGE};
}

/** The chat id in a process environment (the text of /proc/<pid>/environ), or null. */
export const sessionOf = (environ) => /(?:^|\0)DSH_SESSION_ID=([A-Za-z0-9_.:-]{1,120})(?:\0|$)/.exec(environ)?.[1] ?? null;

/**
 * Every process of the container: `{pid, ppid, uid, ticks, nice, start, rss,
 * name, session}`. `session` is a chat id, null (asked, none) or undefined
 * (not asked yet); `cache` keeps it for as long as the process lives.
 */
export async function readProcesses(root = '/proc', cache = new Map()) {
  const out = [], alive = new Set();
  for (const entry of await readdir(root).catch(() => [])) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const info = parseStat(await readFile(`${root}/${entry}/stat`, 'utf8'));
      if (!info) continue;
      const key = `${info.pid}:${info.start}`;
      alive.add(key);
      let known = cache.get(key);
      if (!known) { known = {uid: (await stat(`${root}/${entry}`)).uid, session: undefined}; cache.set(key, known); }
      out.push({...info, uid: known.uid, session: known.session, key});
    } catch { /* gone while it was read */ }
  }
  for (const key of cache.keys()) if (!alive.has(key)) cache.delete(key);
  return out;
}

/**
 * The processes nobody was asked about yet and whose parent does not already
 * place them in a chat: a command started by dsh itself.
 */
export function unknown(processes, uids) {
  const map = new Map(processes.map((process) => [process.pid, process]));
  return processes.filter((process) => uids.has(process.uid) && process.session === undefined && !(map.get(process.ppid)?.uid === process.uid && typeof map.get(process.ppid)?.session === 'string'));
}

/**
 * The processes of each chat. A process without an id of its own belongs to
 * the chat of the nearest parent that has one.
 */
export function byChat(processes) {
  const map = new Map(processes.map((process) => [process.pid, process]));
  const chatOf = (process, depth = 0) => (typeof process.session === 'string' ? process.session : depth < 40 && map.get(process.ppid)?.uid === process.uid ? chatOf(map.get(process.ppid), depth + 1) : null);
  const chats = new Map();
  for (const process of processes) {
    const session = chatOf(process);
    if (!session) continue;
    const chat = chats.get(session) ?? {session, uid: process.uid, processes: [], rss: 0, ticks: 0};
    chat.processes.push(process); chat.rss += process.rss; chat.ticks += process.ticks;
    chats.set(session, chat);
  }
  return chats;
}

const size = (bytes) => (bytes < 1024 ** 3 ? `${Math.round(bytes / 1024 / 1024)} MB` : `${(bytes / 1024 ** 3).toFixed(1)} GB`);

/**
 * What to do about one reading.
 * @param container - `{used, limit}` in bytes, or null when it is unknown.
 * @returns `[{action: 'stop' | 'slow', session, reason}]`.
 */
export function decide(chats, limits, container = null, ticksPerSecond = 100) {
  const actions = [], stopped = new Set();
  const stop = (chat, reason) => { if (!stopped.has(chat.session)) { stopped.add(chat.session); actions.push({action: 'stop', session: chat.session, reason}); } };
  for (const chat of chats.values()) {
    if (limits.memoryBytes && chat.rss > limits.memoryBytes) stop(chat, `its commands held ${size(chat.rss)} of memory, more than the ${size(limits.memoryBytes)} one chat may use`);
    else if (limits.processes && chat.processes.length > limits.processes) stop(chat, `its commands had ${chat.processes.length} processes running, more than the ${limits.processes} one chat may have`);
  }
  if (container?.limit && limits.pressurePercent && container.used > container.limit * limits.pressurePercent / 100) {
    const largest = [...chats.values()].filter((chat) => !stopped.has(chat.session)).sort((a, b) => b.rss - a.rss)[0];
    if (largest && largest.rss > 64 * 1024 * 1024) stop(largest, `the harness was almost out of memory (${size(container.used)} of ${size(container.limit)}) and its commands held the most, ${size(largest.rss)}`);
  }
  for (const chat of chats.values()) {
    if (stopped.has(chat.session) || !limits.cpuSeconds || chat.ticks / ticksPerSecond <= limits.cpuSeconds) continue;
    if (chat.processes.some((process) => process.nice < 15)) actions.push({action: 'slow', session: chat.session, reason: `its commands used more than ${Math.round(limits.cpuSeconds / 60)} minutes of processor time`});
  }
  return actions;
}

/** Memory of the container from its control group, or null outside one. */
export async function containerMemory(root = '/sys/fs/cgroup') {
  try {
    const [used, limit] = await Promise.all([readFile(`${root}/memory.current`, 'utf8'), readFile(`${root}/memory.max`, 'utf8')]);
    return limit.trim() === 'max' ? null : {used: Number(used), limit: Number(limit)};
  } catch { return null; }
}

/**
 * @param people - a function returning `[{uid, login, ask}]` for the people
 *   whose dsh is running; `ask({pids, slow})` posts to that dsh's
 *   `/api/workbench/processes` and answers `{sessions: {pid: chat id}}`.
 * @param signal - replaced in the tests.
 * @returns `{tick, state, attention, start, dispose}`.
 */
export function createGuard({limits = limitsFrom(), people = () => [], procRoot = '/proc', cgroupRoot = '/sys/fs/cgroup', now = () => Date.now(), log = () => {},
  signal = (pid, name) => process.kill(pid, name), wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), onEvent = () => {}}) {
  const cache = new Map(), events = [];
  let latest = {at: null, chats: [], container: null}, timer = null, busy = false;

  async function stopChat(chat) {
    const mine = (process) => chat.processes.some((p) => p.key === process.key);
    for (const process of chat.processes) try { signal(process.pid, 'SIGTERM'); } catch { /* already gone */ }
    await wait(2000);
    // Only what is still the same process: a pid may have been given again.
    for (const process of (await readProcesses(procRoot, cache)).filter(mine)) try { signal(process.pid, 'SIGKILL'); } catch { /* already gone */ }
  }

  async function tick() {
    if (busy) return {skipped: 'busy'};
    busy = true;
    try {
      const running = new Map((await people()).map((person) => [person.uid, person]));
      const processes = await readProcesses(procRoot, cache);
      // Which chat the new commands belong to, asked from their person's dsh.
      const asked = new Map();
      for (const process of unknown(processes, new Set(running.keys()))) asked.set(process.uid, [...(asked.get(process.uid) ?? []), process]);
      for (const [uid, list] of asked) {
        let sessions = null;
        try { sessions = (await running.get(uid).ask({pids: list.slice(0, 400).map((process) => process.pid)}))?.sessions ?? {}; } catch { /* asked again at the next reading */ }
        if (!sessions) continue;
        for (const process of list.slice(0, 400)) {
          const session = typeof sessions[process.pid] === 'string' && /^[A-Za-z0-9_.:-]{1,120}$/.test(sessions[process.pid]) ? sessions[process.pid] : null;
          // A process caught before it started its program shows no id yet:
          // "none" is believed the second time.
          const known = cache.get(process.key);
          if (session === null && known && !known.asked) { known.asked = true; continue; }
          process.session = session;
          if (known) known.session = session;
        }
      }
      const chats = byChat(processes), container = await containerMemory(cgroupRoot);
      const actions = decide(chats, limits, container);
      for (const {action, session, reason} of actions) {
        const chat = chats.get(session), person = running.get(chat.uid);
        if (action === 'slow') { await person?.ask({slow: chat.processes.filter((process) => process.nice < 15).slice(0, 400).map((process) => process.pid)}).catch(() => {}); continue; }
        await stopChat(chat);
        const event = {id: `guard:${session}:${now()}`, at: new Date(now()).toISOString(), session, login: person?.login ?? null, reason};
        events.unshift(event); events.length = Math.min(events.length, 100);
        log(`guard: stopped the commands of chat ${session.slice(0, 8)}${event.login ? ` of @${event.login}` : ''}: ${reason}`);
        onEvent(event);
      }
      latest = {at: new Date(now()).toISOString(), container, chats: [...chats.values()].map((chat) => ({session: chat.session, login: running.get(chat.uid)?.login ?? null, processes: chat.processes.length, memoryBytes: chat.rss, cpuSeconds: Math.round(chat.ticks / 100), slowed: chat.processes.every((process) => process.nice >= 15)})).sort((a, b) => b.memoryBytes - a.memoryBytes)};
      return {actions};
    } finally { busy = false; }
  }

  /** What the Status page shows (admins only). */
  const state = () => ({at: latest.at, limits: {memoryBytes: limits.memoryBytes, processes: limits.processes, cpuSeconds: limits.cpuSeconds, pressurePercent: limits.pressurePercent}, container: latest.container, chats: latest.chats, stopped: events.slice(0, 20)});

  /** Inbox items for the person whose commands were stopped, for a day. */
  const attention = (login) => events.filter((event) => event.login === login && now() - Date.parse(event.at) < 24 * 3_600_000).slice(0, 5).map((event) => ({
    id: event.id, kind: 'commands stopped', title: 'The commands of a chat were stopped', message: `Chat ${event.session.slice(0, 8)}: ${event.reason}.`.slice(0, 500),
    sessionId: event.session, action: 'open-session', revision: event.at, updatedAt: event.at,
  }));

  function start() { if (!timer && limits.everyMs > 0) { timer = setInterval(() => tick().catch((error) => log(`guard: ${error.message}`)), limits.everyMs); timer.unref?.(); } }
  return {tick, state, attention, start, dispose() { clearInterval(timer); timer = null; }};
}
