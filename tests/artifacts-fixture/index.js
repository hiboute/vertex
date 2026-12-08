/**
 * Test-only probes for tests/artifacts-runtime.test.mjs: a scripted "Spark" that
 * publishes an artifact when the person writes MAKE, edits it into a second
 * version on EDIT, and answers after each tool result. Never include this bundle
 * in a production profile. No external model request is made.
 */
import { createRequire } from 'node:module';
import { join } from 'node:path';

export const inject = ['connection', 'llm', 'sessionController'];
export const ISSUES = [{ number: 42, title: 'Live issue from the connector' }, { number: 43, title: 'Another live issue' }];

/** A page that reads GitHub issues through the person's connector, as the Claude app's do. */
export const ISSUES_PAGE = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Issue status</title><style>body{font:15px/1.5 sans-serif;margin:24px}li{margin:4px 0}#state{color:#666}</style></head><body>'
  + '<h1>Issue status</h1><p id="state">Snapshot</p><ul id="list"><li>#1 From the snapshot</li></ul><button id="refresh">Refresh</button>'
  + '<script>let mcp=null;async function load(){const s=document.getElementById("state");try{const lt=await mcp.listTools("github");const names=lt.servers[0].tools.map(t=>t.name);'
  + 'const res=await mcp.callTool("github","list_issues",{owner:"acme",repo:"infra",state:"OPEN"});document.getElementById("list").innerHTML=res.payload.map(i=>"<li>#"+i.number+" "+i.title+"</li>").join("");'
  + 's.textContent="Live from GitHub ("+names.join(", ")+")";}catch(e){s.textContent="Snapshot ("+(e.code||e.message)+")";}}'
  + 'document.getElementById("refresh").onclick=load;(async()=>{mcp=await window.claude.use("mcp");load();})();</script></body></html>';

export const PAGE = '# Kerala trip\n\nA short plan for **two days**.\n\n| Day | Where |\n|---|---|\n| 1 | Kochi |\n| 2 | Munnar |\n\n- [x] Book the boat\n- [ ] Pack\n';

export async function apply(ctx) {
  if (process.env.VERTEX_RUNTIME_TEST !== '1' || !process.env.VERTEX_TEST_MODULES) {
    throw new Error('The artifacts fixture is only available in the isolated integration test.');
  }
  const require = createRequire(join(process.env.VERTEX_TEST_MODULES, '../package.json'));
  const { LlmAdapter } = await import(require.resolve('@deepseek-ai/dsh-llm'));
  const calls = [];
  const text = (m) => (Array.isArray(m?.content) ? m.content : []).filter((p) => p?.type === 'text').map((p) => p.text).join('\n');
  let made = null;
  const adapter = new class extends LlmAdapter {
    async listModels(provider) { return [{ id: 'spark', name: 'Spark', provider }]; }
    async resolveModel(provider, model) { return { provider, id: model, name: 'Spark', context: { contextWindow: 200_000 } }; }
    async *stream(options) {
      options.signal?.throwIfAborted();
      const tools = (options.tools ?? []).map((t) => t.name);
      const messages = options.messages ?? [];
      const last = [...messages].reverse().find((m) => m.role === 'tool' || (m.role === 'user' && ['user', undefined].includes(m.source?.kind)));
      const runtime = messages.filter((m) => m.role === 'user' && m.source?.kind && m.source.kind !== 'user').map(text).join('\n');
      calls.push({ tools, last: last?.role, lastText: text(last).slice(0, 4000), openHere: /This chat is open beside the [^\n]*\(id [^)]+\)/.exec(runtime)?.[0] ?? null });
      if (tools.includes('artifact') && last?.role === 'user' && text(last).includes('MAKE')) {
        yield { type: 'tool-call-delta', index: 0, id: 'call-make-1', name: 'artifact', argumentsDelta: JSON.stringify({ action: 'publish', title: 'Kerala trip', type: 'markdown', content: PAGE, description: 'Two days in Kerala' }) };
        yield { type: 'finish', reason: { kind: 'tool-calls' } };
        return;
      }
      if (tools.includes('artifact') && last?.role === 'user' && text(last).includes('ISSUES')) {
        yield { type: 'tool-call-delta', index: 0, id: 'call-issues-1', name: 'artifact', argumentsDelta: JSON.stringify({ action: 'publish', title: 'Issue status', type: 'html', content: ISSUES_PAGE }) };
        yield { type: 'finish', reason: { kind: 'tool-calls' } };
        return;
      }
      if (tools.includes('artifact') && last?.role === 'user' && text(last).includes('EDIT') && made) {
        yield { type: 'tool-call-delta', index: 0, id: 'call-edit-1', name: 'artifact', argumentsDelta: JSON.stringify({ action: 'update', id: made, edits: [{ old: 'Munnar', new: 'Alleppey' }], label: 'Backwaters on day 2' }) };
        yield { type: 'finish', reason: { kind: 'tool-calls' } };
        return;
      }
      if (last?.role === 'tool') {
        try { made = JSON.parse(text(last)).artifact?.id ?? made; } catch { /* not JSON */ }
      }
      yield { type: 'text-delta', index: 0, text: last?.role === 'tool' ? 'Here it is.' : 'OK.' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    }
  }();
  ctx.llm.registerAdapter(['spark-fixture'], adapter);
  // A stand-in for the github connector (mcp-connectors): one read tool and one
  // that writes, registered on the Host registry under the MCP names.
  const connectorCalls = [];
  ctx.inject(['tools'], async (child) => {
    const { defineTool } = await import(require.resolve('@deepseek-ai/dsh-tools'));
    const output = { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => [{ type: 'text', text: JSON.stringify(v) }] };
    child.tools.register(defineTool({ name: 'mcp__github__list_issues', description: 'List issues', parameters: { owner: { type: 'string', required: true }, repo: { type: 'string', required: true }, state: { type: 'string' } }, output,
      execute: async (args) => { connectorCalls.push(args); return { content: [{ type: 'text', text: JSON.stringify(ISSUES) }] }; } }));
    child.tools.register(defineTool({ name: 'mcp__github__create_issue', description: 'Create an issue', parameters: { title: { type: 'string' } }, output,
      execute: async () => { connectorCalls.push({ wrote: true }); return { content: [] }; } }));
  });
  const actions = {
    async 'session.new'(body) {
      const registry = ctx.get('workspaceRegistry');
      const workspace = await registry.create(body.cwd, 'Chats');
      const sessionId = crypto.randomUUID();
      await ctx.sessionController.create({ sessionId, workspaceId: workspace.id });
      return { sessionId, workspaceId: workspace.id };
    },
    async 'session.prompt'(body) {
      await ctx.sessionController.prompt({ requestId: crypto.randomUUID(), sessionId: body.sessionId, mode: 'queue', content: [{ type: 'text', text: String(body.text) }] }, AbortSignal.timeout(10_000));
      return { ok: true };
    },
    async calls() { return { calls, made, connectorCalls }; },
  };
  ctx.connection.fetch.register({ path: '/api/artifacts-test/act', methods: ['POST'], requestBody: 'buffered', fetch: async (request) => {
    try {
      const body = JSON.parse(await request.text());
      if (!Object.hasOwn(actions, body.action)) throw new Error('Unknown test action.');
      return Response.json(await actions[body.action](body));
    } catch (error) { return Response.json({ error: error.message }, { status: 400 }); }
  } });
}
