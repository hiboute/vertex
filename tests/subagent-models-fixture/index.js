/**
 * Test-only probes for tests/subagent-models-runtime.test.mjs: two local
 * providers (a "Spark" and a "cloud" with three models) answered by a
 * deterministic adapter, and authenticated actions to create a session, run a
 * tool call as its agent and read its log. Never include this bundle in a
 * production profile. No external model request is made.
 */
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { inspectSession } from '../../kit/session-inspect.js';

export const inject = ['connection', 'tools', 'sessionController', 'agents', 'llm', 'workspaceRegistry'];
export async function apply(ctx) {
  if (process.env.VERTEX_RUNTIME_TEST !== '1' || !process.env.VERTEX_TEST_CWD || !process.env.VERTEX_TEST_MODULES) {
    throw new Error('The subagent-models fixture is only available in the isolated integration test.');
  }
  const require = createRequire(join(process.env.VERTEX_TEST_MODULES, '../package.json'));
  const { LlmAdapter, LlmError } = await import(require.resolve('@deepseek-ai/dsh-llm'));
  await ctx.workspaceRegistry.create(process.env.VERTEX_TEST_CWD, 'Integration workspace');
  const calls = [];
  // A cloud model declines a task whose prompt carries a marker: in words
  // (REFUSE-TEXT), with no answer (REFUSE-EMPTY), or with a content-policy
  // error (REFUSE-ERROR). The Spark always answers.
  const firstUserText = (messages) => JSON.stringify(messages ?? []);
  const adapter = (models, declines) => new class extends LlmAdapter {
    async listModels(provider) { return models.map((m) => ({ ...m, provider })); }
    // A context size lets dsh switch a session between these models.
    async resolveModel(provider, model) { return { provider, id: model, name: models.find((m) => m.id === model)?.name ?? model, context: { contextWindow: 200_000 } }; }
    async *stream(options) {
      options.signal?.throwIfAborted();
      calls.push({ provider: options.provider, model: options.model });
      const prompt = declines ? firstUserText(options.messages) : '';
      if (prompt.includes('REFUSE-ERROR')) throw new LlmError('The fixture refused under its content policy', 'CONTENT_REFUSED');
      if (prompt.includes('REFUSE-EMPTY')) { yield { type: 'finish', reason: { kind: 'stop' } }; return; }
      if (prompt.includes('REFUSE-TEXT')) {
        yield { type: 'text-delta', index: 0, text: "I'm sorry, but I can't help with that request." };
        yield { type: 'finish', reason: { kind: 'stop' } };
        return;
      }
      yield { type: 'text-delta', index: 0, text: 'Done by the fixture.' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    }
  }();
  // VERTEX_TEST_ADAPTERS=0: the profile's own providers answer (an OpenAI-compatible server).
  if (process.env.VERTEX_TEST_ADAPTERS !== '0') {
    ctx.llm.registerAdapter(['spark-fixture'], adapter([{ id: 'spark', name: 'Spark' }]));
    ctx.llm.registerAdapter(['cloud-fixture'], adapter([
      { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' },
      { id: 'claude-opus-5-5', name: 'Claude Opus 5.5' },
      { id: 'gpt-6-1-sol', name: 'GPT 6.1 Sol' },
    ], true));
  }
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
      await resolve(result.sessionId);
      await ctx.sessionController.rename({ sessionId: result.sessionId, title: 'Sub-agent models session' });
      return result;
    },
    async 'session.events'(body) {
      const agent = await resolve(body.sessionId);
      return { events: agent.session.snapshotEvents().map((event) => ({ type: event.type, data: event.data })) };
    },
    async 'session.inspect'(body) {
      const live = ctx.agents.get(body.sessionId);
      const events = live ? live.session.snapshotEvents() : (await inspectSession(ctx, body.sessionId, AbortSignal.timeout(5000))).events;
      return { events: events.map((event) => ({ type: event.type, data: event.data })) };
    },
    async 'session.idle'(body) {
      const agent = await resolve(body.sessionId);
      await agent.whenIdle();
      return { ok: true };
    },
    async 'tools.execute'(body) {
      const agent = await resolve(body.sessionId);
      const callId = randomUUID();
      const batch = await ctx.tools.execute({ calls: [{ type: 'tool-call', id: callId, name: body.name, arguments: JSON.stringify(body.arguments ?? {}) }], agent, signal: AbortSignal.timeout(15_000) });
      return batch.results.find((entry) => entry.callId === callId)?.result;
    },
    async 'session.prompt'(body) {
      const agent = await resolve(body.sessionId);
      await ctx.sessionController.prompt({ requestId: randomUUID(), sessionId: body.sessionId, mode: 'queue', content: [{ type: 'text', text: typeof body.text === 'string' ? body.text : 'Say done.' }] }, AbortSignal.timeout(10_000));
      await agent.whenIdle();
      return { ok: true };
    },
    async calls() { return { calls }; },
  };
  ctx.connection.fetch.register({ path: '/api/subagent-models-test/act', methods: ['POST'], requestBody: 'buffered', fetch: async (request) => {
    try {
      const raw = await request.text();
      if (raw.length > 16_384) throw new Error('Test request too large.');
      const body = JSON.parse(raw);
      if (!Object.hasOwn(actions, body.action)) throw new Error('Unknown test action.');
      return Response.json(await actions[body.action](body));
    } catch (error) { return Response.json({ error: error.message }, { status: 400 }); }
  } });
}
