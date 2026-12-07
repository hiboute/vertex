import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {byChat, createGuard, decide, limitsFrom, parseStat, readProcesses, sessionOf, unknown} from './guard.mjs';

const MB = 1024 * 1024;
const statLine = ({pid, name = 'node', ppid = 1, utime = 0, stime = 0, cutime = 0, cstime = 0, nice = 5, start = 100 + pid, rssPages = 0}) =>
  `${pid} (${name}) S ${ppid} ${pid} ${pid} 0 -1 4194304 10 0 0 0 ${utime} ${stime} ${cutime} ${cstime} 20 ${nice} 1 0 ${start} 1000000 ${rssPages} 18446744073709551615 0 0 0 0 0 0 0 0 0 0 0 0 17 3 0 0 0 0 0\n`;
async function fakeProc(root, processes) {
  await rm(root, {recursive: true, force: true});
  for (const process of processes) {
    await mkdir(join(root, String(process.pid)), {recursive: true});
    await writeFile(join(root, String(process.pid), 'stat'), statLine(process));
    await writeFile(join(root, String(process.pid), 'environ'), Object.entries(process.env ?? {}).map(([key, value]) => `${key}=${value}`).join('\0'));
  }
  await mkdir(join(root, 'self'), {recursive: true});
}
const limits = {memoryBytes: 2048 * MB, processes: 4, pressurePercent: 90, cpuSeconds: 600, everyMs: 0};

test('a stat line is read whatever the name of the program', () => {
  assert.deepEqual(parseStat(statLine({pid: 42, name: 'my (odd) tool', ppid: 7, utime: 150, stime: 50, cutime: 20, cstime: 5, nice: 15, start: 999, rssPages: 256})),
    {pid: 42, name: 'my (odd) tool', ppid: 7, ticks: 225, nice: 15, start: '999', rss: 256 * 4096});
  assert.equal(parseStat('garbage'), null);
  assert.equal(sessionOf('PATH=/bin\0DSH_SESSION_ID=session-abc\0HOME=/x'), 'session-abc');
  assert.equal(sessionOf('NOT_DSH_SESSION_ID=nope\0HOME=/x'), null);
  assert.equal(sessionOf('DSH_SESSION_ID=a b;rm'), null);
});

test('limits come from the environment and 0 turns one off', () => {
  assert.deepEqual(limitsFrom({}), {memoryBytes: 2048 * MB, processes: 256, pressurePercent: 90, cpuSeconds: 600, everyMs: 5000});
  assert.deepEqual(limitsFrom({SESSION_MEMORY_MB: '0', SESSION_MAX_PROCESSES: '50', SESSION_CPU_MINUTES: 'x', SESSION_GUARD_SECONDS: '0'}), {memoryBytes: 0, processes: 50, pressurePercent: 90, cpuSeconds: 600, everyMs: 0});
});

// What the person's dsh answers: the chat id in each process environment.
const answer = (root, log = []) => async ({pids = [], slow = []}) => {
  log.push({pids, slow});
  const sessions = {};
  for (const pid of pids) { const id = sessionOf(await readFile(join(root, String(pid), 'environ'), 'latin1').catch(() => '')); if (id) sessions[pid] = id; }
  return {sessions};
};

test('processes are counted per chat once their person\'s dsh said which chat they belong to', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-guard-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  await fakeProc(root, [
    {pid: 1, name: 'node', ppid: 0, rssPages: 50_000},
    {pid: 10, name: 'dsh', ppid: 1, rssPages: 80_000},
    {pid: 20, name: 'bash', ppid: 10, env: {DSH_SESSION_ID: 'chat-a'}, rssPages: 1000, utime: 100},
    {pid: 21, name: 'make', ppid: 20, env: {DSH_SESSION_ID: 'chat-a'}, rssPages: 2000, cutime: 300},
    {pid: 22, name: 'env -i child', ppid: 21, rssPages: 3000},
    {pid: 30, name: 'bash', ppid: 10, env: {DSH_SESSION_ID: 'chat-b'}, rssPages: 500},
  ]);
  const cache = new Map(), processes = await readProcesses(root, cache), uid = processes[0].uid;
  assert.equal(byChat(processes).size, 0);
  assert.deepEqual(unknown(processes, new Set([uid])).map((process) => process.pid).sort((a, b) => a - b), [1, 10, 20, 21, 22, 30]);
  assert.deepEqual(unknown(processes, new Set([uid + 1])), []);
  for (const process of processes) process.session = sessionOf(await readFile(join(root, String(process.pid), 'environ'), 'latin1'));
  assert.deepEqual(unknown(processes, new Set([uid])), []);
  const chats = byChat(processes);
  assert.deepEqual([...chats.keys()].sort(), ['chat-a', 'chat-b']);
  assert.deepEqual(chats.get('chat-a').processes.map((process) => process.pid).sort(), [20, 21, 22]);
  assert.equal(chats.get('chat-a').rss, 6000 * 4096);
  assert.equal(chats.get('chat-a').ticks, 400);
  assert.equal(chats.get('chat-b').processes.length, 1);
  // A child of a known command is not asked about.
  processes.find((process) => process.pid === 22).session = undefined;
  assert.deepEqual(unknown(processes, new Set([uid])), []);
});

test('what is decided: over memory, too many processes, a container under pressure, a long build', () => {
  const chat = (session, rssMb, count = 1, ticks = 0, nice = 5) => [session, {session, uid: 1000, rss: rssMb * MB, ticks, processes: Array.from({length: count}, (_, i) => ({pid: i + 1, nice}))}];
  assert.deepEqual(decide(new Map([chat('a', 100), chat('b', 300)]), limits, {used: 1000 * MB, limit: 4096 * MB}), []);
  const over = decide(new Map([chat('a', 2500), chat('b', 300, 5)]), limits, null);
  assert.deepEqual(over.map(({action, session}) => [action, session]), [['stop', 'a'], ['stop', 'b']]);
  assert.match(over[0].reason, /held 2\.4 GB of memory, more than the 2\.0 GB/);
  assert.match(over[1].reason, /5 processes running, more than the 4/);
  const pressure = decide(new Map([chat('a', 900), chat('b', 1500), chat('c', 20)]), limits, {used: 3900 * MB, limit: 4096 * MB});
  assert.deepEqual(pressure.map(({action, session}) => [action, session]), [['stop', 'b']]);
  assert.match(pressure[0].reason, /almost out of memory/);
  assert.deepEqual(decide(new Map([chat('c', 20)]), limits, {used: 3900 * MB, limit: 4096 * MB}), []);
  assert.deepEqual(decide(new Map([chat('a', 100, 1, 70_000), chat('b', 100, 1, 70_000, 15), chat('c', 100, 1, 1000)]), limits, null).map(({action, session}) => [action, session]), [['slow', 'a']]);
  assert.deepEqual(decide(new Map([chat('a', 5000, 9, 99_999)]), {...limits, memoryBytes: 0, processes: 0, cpuSeconds: 0}, null), []);
});

test('the guard stops only the commands of the chat over its limit, and tells its person', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-guard-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const cgroup = join(root, 'cgroup'), proc = join(root, 'proc');
  await mkdir(cgroup, {recursive: true});
  await writeFile(join(cgroup, 'memory.current'), `${1500 * MB}\n`); await writeFile(join(cgroup, 'memory.max'), `${4096 * MB}\n`);
  const tree = [
    {pid: 1, name: 'node gate', ppid: 0, rssPages: 30_000},
    {pid: 10, name: 'dsh', ppid: 1, rssPages: 90_000},
    {pid: 20, name: 'bash', ppid: 10, env: {DSH_SESSION_ID: 'chat-big'}, rssPages: 1000},
    {pid: 21, name: 'webpack', ppid: 20, env: {DSH_SESSION_ID: 'chat-big'}, rssPages: 600_000},
    {pid: 30, name: 'bash', ppid: 10, env: {DSH_SESSION_ID: 'chat-ok'}, rssPages: 500},
    {pid: 40, name: 'cargo', ppid: 10, env: {DSH_SESSION_ID: 'chat-long'}, rssPages: 500, utime: 70_000},
  ];
  await fakeProc(proc, tree);
  const signals = [], asks = [], told = [];
  const uid = (await readProcesses(proc))[0].uid;
  const guard = createGuard({limits, procRoot: proc, cgroupRoot: cgroup, people: () => [{uid, login: 'ada', ask: answer(proc, asks)}], now: () => Date.parse('2026-11-10T12:00:00Z'), wait: async () => { await fakeProc(proc, tree.filter((process) => process.pid !== 20)); },
    signal: (pid, name) => signals.push([pid, name]), onEvent: (event) => told.push(event)});
  const {actions} = await guard.tick();
  assert.deepEqual(actions.map(({action, session}) => [action, session]), [['stop', 'chat-big'], ['slow', 'chat-long']]);
  assert.deepEqual(signals, [[20, 'SIGTERM'], [21, 'SIGTERM'], [21, 'SIGKILL']]);
  assert.deepEqual(asks, [{pids: [1, 10, 20, 21, 30, 40], slow: []}, {pids: [], slow: [40]}]);
  assert.equal(told.length, 1);
  const [item] = guard.attention('ada');
  assert.equal(item.sessionId, 'chat-big');
  assert.match(item.message, /held 2\.3 GB of memory/);
  assert.deepEqual(guard.attention('bob'), []);
  const state = guard.state();
  assert.equal(state.stopped.length, 1);
  assert.deepEqual(state.container, {used: 1500 * MB, limit: 4096 * MB});
  assert.equal(state.chats[0].session, 'chat-big');
  assert.deepEqual(state.chats.map((chat) => chat.session).sort(), ['chat-big', 'chat-long', 'chat-ok']);
  assert.ok(state.chats.every((chat) => chat.login === 'ada'));
  // The next reading asks again only about what answered "none" once.
  asks.length = 0;
  await guard.tick();
  assert.deepEqual(asks[0], {pids: [1, 10], slow: []});
  asks.length = 0;
  await guard.tick();
  assert.deepEqual(asks.filter((ask) => ask.pids.length), []);
});
