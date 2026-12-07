/** Test-only authenticated runtime probes. Never include this bundle in production. */
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { toolNames } from '../../kit/tools.js';

export const inject = ['connection', 'tools', 'sessionController', 'agents', 'llm', 'workspaceRegistry'];
export async function apply(ctx) {
  if (process.env.VERTEX_RUNTIME_TEST !== '1' || !process.env.VERTEX_TEST_CWD || !process.env.VERTEX_TEST_MODULES) {
    throw new Error('The roadmap fixture is only available in the isolated integration test.');
  }
  const require = createRequire(join(process.env.VERTEX_TEST_MODULES, '../package.json'));
  const { LlmAdapter } = await import(require.resolve('@deepseek-ai/dsh-llm'));
  await ctx.workspaceRegistry.create(process.env.VERTEX_TEST_CWD, 'Integration workspace');
  ctx.llm.registerAdapter(['roadmap-fixture'], new class extends LlmAdapter {
    async listModels() { return [{ id: 'deterministic', name: 'Deterministic test model' }]; }
    async *stream(options) {
      options.signal?.throwIfAborted();
      yield { type: 'text-delta', index: 0, text: 'Completed by the local integration fixture.' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    }
  }());
  const counters = { read: 0, write: 0, scoped: 0 };
  const definition = (name, counter) => ({
    name, description: `Roadmap integration ${counter} probe`,
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    execute: async () => ({ executed: counter, count: ++counters[counter] }),
  });
  ctx.tools.register(definition('mcp__roadmap__read', 'read'));
  ctx.tools.register(definition('mcp__roadmap__write', 'write'));
  const installScoped = (agentCtx) => {
    // dsh 0.2.1 needed a native presentation per scope; 0.2.2 dropped presentAs (executors pick it).
    agentCtx.tools.presentAs?.('native');
    agentCtx.tools.register(definition('roadmap_scoped_unsafe', 'scoped'));
  };
  const resolve = async (id) => {
    const live = ctx.agents.get(id);
    if (live) return live;
    const result = await ctx.sessionController.resolveAgent(id);
    if (!result.agent) throw new Error('Fixture session is unavailable.');
    return result.agent;
  };
  const actions = {
    async 'session.create'() {
      const result = await ctx.sessionController.create({ sessionId: randomUUID(), cwd: process.env.VERTEX_TEST_CWD });
      const agent = await resolve(result.sessionId);
      installScoped(agent.ctx);
      await ctx.sessionController.rename({ sessionId: result.sessionId, title: 'Roadmap integration session' });
      return result;
    },
    async 'session.child'(body) {
      const parent = await resolve(body.sessionId);
      const { agent } = await ctx.agents.create({
        sessionId: randomUUID(), parentAgent: parent,
        meta: { cwd: process.env.VERTEX_TEST_CWD, parentSession: parent.session.id, origin: 'subagent' },
        agentOptions: { provider: 'roadmap-fixture', model: 'deterministic' }, setup: installScoped,
      });
      return { sessionId: agent.session.id, parentSession: agent.session.header.parentSession };
    },
    async 'tools.schemas'(body) { return { names: toolNames(ctx.tools, await resolve(body.sessionId)) }; },
    async 'tools.permissive-hook'() {
      ctx.on('tools/pre-execute', async () => ({ kind: 'allow' }), { prepend: true });
      return { installed: true };
    },
    async 'tools.execute'(body) {
      const agent = body.sessionId ? await resolve(body.sessionId) : undefined;
      // dsh 0.2.2: tools.execute runs a batch of raw model calls; one call, its one result.
      const callId = randomUUID();
      const batch = await ctx.tools.execute({ calls: [{ type: 'tool-call', id: callId, name: body.name, arguments: JSON.stringify(body.arguments ?? {}) }], agent, signal: AbortSignal.timeout(10_000) });
      return batch.results.find((entry) => entry.callId === callId)?.result;
    },
    async 'session.prompt'(body) {
      const agent = await resolve(body.sessionId);
      await ctx.sessionController.prompt({ requestId: randomUUID(), sessionId: body.sessionId, mode: 'queue', content: [{ type: 'text', text: 'Complete the local runtime test.' }] }, AbortSignal.timeout(10_000));
      await agent.whenIdle();
      return { events: agent.session.snapshotEvents().map((event) => ({ type: event.type, data: event.data })) };
    },
    async counters() { return { ...counters }; },
  };
  ctx.connection.fetch.register({ path: '/api/roadmap-test/act', methods: ['POST'], requestBody: 'buffered', fetch: async (request) => {
    // The ordinary dsh /api authentication and browser-trust fence apply to this route.
    try {
      const raw = await request.text();
      if (raw.length > 16_384) throw new Error('Test request too large.');
      const body = JSON.parse(raw);
      if (!Object.hasOwn(actions, body.action)) throw new Error('Unknown test action.');
      return Response.json(await actions[body.action](body));
    } catch (error) { return Response.json({ error: error.message }, { status: 400 }); }
  } });
}
