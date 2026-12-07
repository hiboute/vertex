/**
 * Test-only probes of the remote Files panel and terminal (runtime-tools/surfaces.js) inside a
 * real dsh. Provides a stand-in vertexEnvironments that binds the sessions it creates to a Mac
 * runner, and calls dsh's own workspaceFiles and terminalController services for them.
 * Never include this bundle in production.
 */
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';

export const inject = ['connection', 'sessionController', 'agents', 'workspaceRegistry', 'workspaceFiles', 'terminalController'];
export function apply(ctx) {
  const cwd = process.env.VERTEX_TEST_CWD, macRoot = process.env.VERTEX_TEST_MAC_ROOT;
  if (process.env.VERTEX_RUNTIME_TEST !== '1' || !cwd || !macRoot) throw new Error('The surfaces fixture is only available in the isolated integration test.');
  const remote = new Set();
  const mac = { kind: 'device', device: { id: 'probe-mac', name: 'Probe Mac' }, root: macRoot };
  ctx.provide('vertexEnvironments', {
    list: async () => [],
    runtimeForSession: async (id) => (remote.has(id) ? { runner: mac, vars: {}, sessionId: id } : { runner: { kind: 'server', root: cwd }, vars: {}, sessionId: id }),
  });
  const agentOf = async (id) => ctx.agents.get(id) ?? (await ctx.sessionController.resolveAgent(id)).agent;
  const actions = {
    async session({ remote: onMac }) {
      await ctx.workspaceRegistry.create(cwd, 'Surfaces workspace').catch(() => {});
      const { sessionId } = await ctx.sessionController.create({ sessionId: randomUUID(), cwd });
      if (onMac) remote.add(sessionId);
      return { sessionId };
    },
    async list({ sessionId }) {
      return ctx.workspaceFiles.list({ sessionId, workspaceRoot: cwd }, '.', AbortSignal.timeout(20_000));
    },
    async terminal({ sessionId }) {
      const agent = await agentOf(sessionId);
      const info = await ctx.terminalController.create(agent, { id: 'probe', cols: 80, rows: 24 }, AbortSignal.timeout(20_000));
      // dsh's own close of a server shell can report a surviving pid in a busy sandbox; the
      // routing is what this probe checks, so the close outcome is returned, not thrown.
      const closed = await ctx.terminalController.close(agent, 'probe').then(() => null, (error) => error.message);
      return { cwd: info.cwd, state: info.state, closeError: closed };
    },
  };
  // Upstream's experimental Environment bundle, when the test composes it (VERTEX_TEST_DAEMON names
  // dsh-environment's daemon.js): one environment served by a local daemon over stdio.
  let registered = false;
  const environment = () => {
    if (registered) return;
    registered = true;
    const transport = { open: async () => {
      const child = spawn(process.execPath, [process.env.VERTEX_TEST_DAEMON, 'serve', '--stdio'], { stdio: ['pipe', 'pipe', 'inherit'] });
      const ended = new Promise((resolve) => child.once('exit', (code, signal) => resolve(new Error(`daemon exited: ${code ?? signal}`))));
      return { input: child.stdout, output: child.stdin, security: { kind: 'authenticated-transport' }, ended, close: () => child.kill() };
    } };
    ctx.effect(() => ctx.get('environments').register({ handle: ctx.get('environments').handle('probe-env'), displayName: 'Probe environment' }, transport));
  };
  actions.upstream = async ({ sessionId }) => {
    const seams = { environments: ctx.get('environments') !== undefined, toolEnvironments: ctx.get('toolEnvironments') !== undefined };
    if (!seams.toolEnvironments) return { seams };
    environment();
    const agent = await agentOf(sessionId);
    await ctx.get('toolEnvironments').set(agent.session, { host: 'probe-env', cwd: macRoot });
    const selection = ctx.get('toolEnvironments').selectionOf(agent.session);
    // The tools pipeline's own dispatch hook, as a model's read call reaches it.
    const exec = { name: 'read', arguments: { file_path: 'on-the-mac.txt' }, agent, signal: AbortSignal.timeout(20_000) };
    const outcome = await ctx.waterfall(ctx.get('tools'), 'tools/execute', exec, async () => ({ isError: false, value: 'ran on the selected dsh host' }))
      .then((result) => ({ result: result.value }), (error) => ({ code: error.code ?? null, error: error.message }));
    await ctx.get('toolEnvironments').set(agent.session, undefined);
    return { seams, selection, ...outcome };
  };
  ctx.connection.fetch.register({ path: '/api/surfaces-test/act', methods: ['POST'], requestBody: 'buffered', fetch: async (request) => {
    try {
      const body = JSON.parse(await request.text());
      return Response.json(await actions[body.action](body));
    } catch (error) {
      return Response.json({ error: error.message, code: error.code ?? null }, { status: 400 });
    }
  } });
}
