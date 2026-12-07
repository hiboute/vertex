/**
 * Test-only probes for tests/project-threads-runtime.test.mjs: a scripted
 * "Spark" that plays a coordinator (it starts a thread when the person writes
 * START, and acknowledges a [Thread report]) and a thread (it answers with a
 * pull request link), and actions to read a session's log. Never include this
 * bundle in a production profile. No external model request is made.
 */
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { inspectSession } from '../../kit/session-inspect.js';

export const inject = ['connection', 'agents', 'llm', 'sessionController'];
export async function apply(ctx) {
  if (process.env.VERTEX_RUNTIME_TEST !== '1' || !process.env.VERTEX_TEST_MODULES) {
    throw new Error('The project-threads fixture is only available in the isolated integration test.');
  }
  const require = createRequire(join(process.env.VERTEX_TEST_MODULES, '../package.json'));
  const { LlmAdapter } = await import(require.resolve('@deepseek-ai/dsh-llm'));
  const calls = [];
  const text = (m) => (Array.isArray(m?.content) ? m.content : []).filter((p) => p?.type === 'text').map((p) => p.text).join('\n');
  const adapter = new class extends LlmAdapter {
    async listModels(provider) { return provider === 'cloud-fixture' ? [{ id: 'claude-sonnet-5-5', name: 'Sonnet', provider }] : [{ id: 'spark', name: 'Spark', provider }]; }
    async resolveModel(provider, model) { return { provider, id: model, name: 'Spark', context: { contextWindow: 200_000 }, ...(provider === 'cloud-fixture' ? { reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }], defaultEffort: 'low' } } : {}) }; }
    async *stream(options) {
      options.signal?.throwIfAborted();
      const tools = (options.tools ?? []).map((t) => t.name);
      const messages = options.messages ?? [];
      const last = [...messages].reverse().find((m) => m.role === 'tool' || (m.role === 'user' && ['user', 'project-thread', undefined].includes(m.source?.kind)));
      calls.push({ tools, last: last?.role, lastText: text(last).slice(0, 4000), source: last?.source?.kind ?? null, provider: options.provider ?? null, model: options.model ?? null });
      const coordinator = tools.includes('start_thread');
      if (coordinator && last?.role === 'user' && last.source?.kind !== 'project-thread' && text(last).includes('START')) {
        // Eyes under the person's message first, as Claude's coordinator, then the thread.
        yield { type: 'tool-call-delta', index: 0, id: 'call-react-1', name: 'react', argumentsDelta: JSON.stringify({ emoji: 'eyes' }) };
        yield { type: 'tool-call-delta', index: 1, id: 'call-start-1', name: 'start_thread', argumentsDelta: JSON.stringify({ title: 'Probe the fixture', brief: 'Answer PROBE-DONE.', kind: 'code' }) };
        yield { type: 'finish', reason: { kind: 'tool-calls' } };
        return;
      }
      // A thread posts its progress once, on its brief, then answers.
      if (!coordinator && tools.includes('update_progress') && last?.role === 'user' && text(last).includes('Answer PROBE-DONE')) {
        yield { type: 'tool-call-delta', index: 0, id: 'call-progress-1', name: 'update_progress', argumentsDelta: JSON.stringify({ text: 'Probe\n\n\u2713 Read the brief\n\u2731 Answer\n\u25cb Report' }) };
        yield { type: 'finish', reason: { kind: 'tool-calls' } };
        return;
      }
      const reply = coordinator
        ? (text(last).includes('[Thread report]') ? 'REPORT-SEEN' : 'Started the thread.')
        : 'PROBE-DONE, see https://github.com/acme/vertex-harness/pull/999';
      yield { type: 'text-delta', index: 0, text: reply };
      yield { type: 'finish', reason: { kind: 'stop' } };
    }
  }();
  ctx.llm.registerAdapter(['spark-fixture', 'cloud-fixture'], adapter);
  // The project-settings bundle stands here: the models a project's coordinator and threads run on.
  const settings = new Map();
  // Only where the real project-settings bundle is not in the profile (it provides the same service).
  if (process.env.VERTEX_TEST_SETTINGS_STUB === '1') ctx.provide?.('projectSettings', { get: async (projectId) => settings.get(projectId) ?? {} });
  const actions = {
    async 'session.events'(body) {
      const live = ctx.agents.get(body.sessionId);
      const events = live ? live.session.snapshotEvents() : (await inspectSession(ctx, body.sessionId, AbortSignal.timeout(5000))).events;
      return { events: events.map((event) => ({ type: event.type, data: event.data })) };
    },
    async 'session.prompt'(body) {
      await ctx.sessionController.prompt({ requestId: crypto.randomUUID(), sessionId: body.sessionId, mode: 'queue', content: [{ type: 'text', text: String(body.text) }] }, AbortSignal.timeout(10_000));
      return { ok: true };
    },
    async calls() { return { calls }; },
    async 'settings.set'(body) { settings.set(String(body.projectId), body.settings ?? {}); return { ok: true }; },
    async 'default.model'() { let selection = null; try { selection = ctx.get('agentDefaultModel')?.currentSelection?.() ?? null; } catch { /* none */ } return { selection: selection ? { provider: selection.provider, model: selection.model } : null }; },
  };
  ctx.connection.fetch.register({ path: '/api/project-threads-test/act', methods: ['POST'], requestBody: 'buffered', fetch: async (request) => {
    try {
      const body = JSON.parse(await request.text());
      if (!Object.hasOwn(actions, body.action)) throw new Error('Unknown test action.');
      return Response.json(await actions[body.action](body));
    } catch (error) { return Response.json({ error: error.message }, { status: 400 }); }
  } });
}
