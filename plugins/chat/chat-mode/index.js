/**
 * chat-mode, Host half.
 *
 *   GET  /api/chat-mode/space  -> {path}   (makes nothing)
 *   POST /api/chat-mode/space  -> {workspaceId, path}
 *     The Chats space: a folder of its own ($HOME/chats, never a repository),
 *     registered as a workspace titled "Chats". Every chat is a session there.
 *
 * And the guard: a session started in the `chat` preset gets no global tool
 * (shell runners, SSH machines, connectors, harness tools). It keeps what its
 * preset brings, web search and page reading, and the read-only project tool
 * (`KEEP`). The mask (what the model is shown) follows the agent's creation,
 * every change of the global tools and of the preset, and each step; a call
 * guard refuses any other global tool at the moment it would run.
 *
 * Another bundle can let a chat keep more global tools through the
 * `vertexChatTools` service: `allow(test)` (a function of the tool name) returns
 * the function that takes it back. The Steel browser bundle keeps its Steel
 * MCP tools this way, so a chat can drive the browser its sidebar tab shows.
 */
import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { toolNames } from '@local/vertex-kit/tools';

export const inject = ['connection', 'tools'];
export const PRESET = 'chat';
export const TITLE = 'Chats';
/**
 * Tool names a chat keeps even when a deployment registers them globally: the
 * web tools, project_memory (recall, propose a memory, read a project
 * file), which a project chat needs for files over its first-turn budget, and
 * artifact (publish a page, a document or code the person keeps, as in Claude),
 * and doc (a living document the person and the chat edit together, as Claude Docs).
 */
export const KEEP = new Set(['web_search', 'web_fetch', 'project_memory', 'artifact', 'doc', 'sheet', 'slides', 'design', 'dashboard', 'whiteboard', 'design_system']);
export const REFUSED = 'A chat has only web search, page reading and the tools a plugin opens to chats. Start a Code session for this.';
const reply = (value, status = 200) => Response.json(value, { status, headers: { 'cache-control': 'no-store' } });

/**
 * The global tool names a chat leaves out: all of them but the web tools and
 * those an `allowed` test (from `vertexChatTools.allow`) keeps.
 */
export function chatDenied(names, allowed = () => false) {
  return [...new Set(names)].filter((name) => typeof name === 'string' && !KEEP.has(name) && !allowed(name)).sort();
}

export function chatsFolder(env = process.env) {
  return env.CHAT_MODE_DIR || join(env.HOME || homedir(), 'chats');
}

export function apply(ctx, config = {}) {
  const folder = config.folder || chatsFolder();

  ctx.connection.fetch.register({
    path: '/api/chat-mode/space',
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      // GET only names the folder: the space is made by the first chat (POST).
      if (request?.method === 'GET') return reply({ path: folder });
      try {
        const registry = ctx.get('workspaceRegistry');
        if (!registry || typeof registry.create !== 'function') return reply({ error: 'Workspaces are not available in this build.' }, 503);
        await mkdir(folder, { recursive: true, mode: 0o700 });
        const workspace = await registry.create(folder, TITLE);
        return reply({ workspaceId: workspace.id, path: workspace.path });
      } catch (error) {
        console.warn('chat-mode:', error?.message ?? error);
        return reply({ error: 'The Chats space could not be prepared.' }, 500);
      }
    },
  });

  const masks = new Map();
  const agents = new Map();
  // Tests other bundles registered: a tool name one of them accepts stays.
  const allows = new Set();
  const allowed = (name) => { for (const test of allows) { try { if (test(name) === true) return true; } catch { /* a broken test keeps nothing */ } } return false; };
  const kept = (name) => KEEP.has(name) || allowed(name);
  // The preset the agent runs, and the one its session logged: either one
  // saying `chat` is enough, so a read that fails on one side still masks.
  const read = (fn) => { try { return fn(); } catch { return undefined; } };
  const isChat = (agent) => !!agent && (
    read(() => ctx.get('agentPresets')?.composedPreset(agent.ctx)) === PRESET
    || read(() => ctx.get('sessionProjections')?.stateOf(agent.session, 'agentPreset')) === PRESET);
  const lift = (id) => { const mask = masks.get(id); masks.delete(id); try { mask?.lift(); } catch { /* already gone */ } };
  // Lifting or setting a mask emits tools/change, which would call the guard
  // again while it runs: such calls are folded into one more pass after it.
  let guarding = false, again = false;
  function guard(agent) {
    const id = agent?.session?.id;
    if (!id) return;
    if (guarding) { again = true; return; }
    guarding = true;
    try {
      if (!isChat(agent)) { lift(id); return; }
      const denied = chatDenied(toolNames(ctx.tools), allowed);
      const key = denied.join(',');
      if (masks.get(id)?.key === key) return;
      lift(id);
      if (denied.length) masks.set(id, { key, lift: agent.ctx.tools.restrict({ deny: denied }) });
    } finally {
      guarding = false;
      if (again) { again = false; guardAll(); }
    }
  }
  function guardAll() {
    if (guarding) { again = true; return; }
    for (const agent of agents.values()) { try { guard(agent); } catch (error) { console.warn('chat-mode:', error?.message ?? error); } }
  }
  ctx.on('agent/created', ({ agent }) => {
    if (agent?.session?.id) agents.set(agent.session.id, agent);
    try { guard(agent); } catch (error) { console.warn('chat-mode:', error?.message ?? error); }
  });
  ctx.on('agent/disposed', ({ agent }) => { agents.delete(agent?.session?.id); lift(agent?.session?.id); });
  // The mask is the list the model reads, and dsh builds a step's request
  // before agent/pre-step fires. So the mask follows every change as it
  // happens: a global tool added or removed, a blank session switched to
  // another preset.
  ctx.on('tools/change', guardAll);
  ctx.on('agent-preset/selected', (sessionId) => { const agent = agents.get(sessionId); if (agent) { try { guard(agent); } catch (error) { console.warn('chat-mode:', error?.message ?? error); } } });
  // Checked again before each step. A guard that fails refuses the step.
  ctx.on('agent/pre-step', async (payload, next) => { guard(payload.agent); return next(); }, { prepend: true });
  // And at each call, whatever the list said: a global tool registered in the
  // middle of a step is refused to a chat too. Tools the chat preset brings
  // itself are not global, so they pass.
  ctx.tools.guard?.((execution) => {
    const name = execution?.name;
    if (typeof name !== 'string' || kept(name) || !isChat(execution.agent)) return undefined;
    try { return toolNames(ctx.tools).includes(name) ? REFUSED : undefined; }
    catch { return REFUSED; }
  });
  ctx.provide?.('vertexChatTools', {
    /** Keeps the global tools `test(name)` accepts in every chat; returns the undo. */
    allow(test) {
      if (typeof test !== 'function') throw new TypeError('vertexChatTools.allow takes a function of the tool name.');
      const entry = (name) => test(name);
      allows.add(entry);
      guardAll();
      return () => { if (allows.delete(entry)) guardAll(); };
    },
    /** Whether a chat keeps this global tool. */
    kept,
  });
  ctx.effect?.(() => () => { allows.clear(); for (const id of [...masks.keys()]) lift(id); });
}
