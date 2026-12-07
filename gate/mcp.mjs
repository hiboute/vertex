/**
 * The harness as an MCP server: an outside agent (Claude in the app, Claude
 * Code, a script) starts a chat on the Sparks, sends it a prompt, reads where
 * it stands, lists missions and checks the harness after a deploy.
 *
 *   POST /__mcp            with `Authorization: Bearer <key>`
 *   POST /__mcp/<key>      for a client that can only be given a URL
 *
 * A key is made by a signed-in person on /__harness/connect, shown once, and
 * acts as that person: the calls go to that person's own harness, never to
 * someone else's. Only the hash of a key is stored. Every tool call is
 * written to the audit trail.
 *
 * The transport is MCP's streamable HTTP without a stream: one JSON-RPC
 * message in, one JSON answer out, no session to keep.
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createStore, bounded, InputError } from '../lib/store.js';

export const MCP_PATH = '/__mcp';
const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const MAX_KEYS = 10, MAX_BODY = 256 * 1024, PER_MINUTE = 60, MAX_WAIT = 45;
const KEY = /^vxh_[A-Za-z0-9_-]{43}$/;
const hashOf = (key) => createHash('sha256').update(key).digest('hex');
const ownerOf = (user) => String(user.id ?? user.login);
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** The path as it may be logged: a key in it is never written. */
export const redactPath = (path) => String(path).replace(/^(\/__mcp\/)[^/?]+/, '$1<key>');

const text = (type, description, more = {}) => ({type, description, ...more});
export const TOOLS = [
  {name: 'harness_status', title: 'Harness status', description: 'Whether the Vertex Harness is up: when it started, whether an update is waiting for running answers, and (for an admin key) the recent errors. Use it after a deploy.',
    inputSchema: {type: 'object', properties: {}, additionalProperties: false}, annotations: {readOnlyHint: true}},
  {name: 'list_sessions', title: 'List chats', description: 'The recent chats of this person in the harness, newest first, and the workspaces a new chat can start in.',
    inputSchema: {type: 'object', properties: {}, additionalProperties: false}, annotations: {readOnlyHint: true}},
  {name: 'start_session', title: 'Start a chat', description: 'Start a new chat in the harness with a prompt. The agent there runs on the DGX Sparks with its own tools and works on its own; read its progress with read_session. Returns the sessionId.',
    inputSchema: {type: 'object', properties: {prompt: text('string', 'What the agent should do, self-contained: it does not see this conversation.'), workspace: text('string', 'Optional: the id or title of a workspace from list_sessions. Left out, the default workspace is used.'), title: text('string', 'Optional: a short title for the chat.')}, required: ['prompt'], additionalProperties: false},
    annotations: {readOnlyHint: false, destructiveHint: false, openWorldHint: true}},
  {name: 'send_prompt', title: 'Send a prompt to a chat', description: 'Send a follow-up prompt to an existing chat. It is queued behind the turn that is running, if any.',
    inputSchema: {type: 'object', properties: {sessionId: text('string', 'The chat, from start_session or list_sessions.'), prompt: text('string', 'The message for the agent.')}, required: ['sessionId', 'prompt'], additionalProperties: false},
    annotations: {readOnlyHint: false, destructiveHint: false, openWorldHint: true}},
  {name: 'read_session', title: 'Read a chat', description: `Where a chat stands: running or not, how its last turn ended, what it asks the person, and its last answer. With wait_seconds (up to ${MAX_WAIT}) the call returns as soon as the chat stops running, or when the time is over.`,
    inputSchema: {type: 'object', properties: {sessionId: text('string', 'The chat to read.'), wait_seconds: text('integer', `Optional: wait up to this many seconds for the running turn to end (0 to ${MAX_WAIT}).`, {minimum: 0, maximum: MAX_WAIT})}, required: ['sessionId'], additionalProperties: false},
    annotations: {readOnlyHint: true}},
  {name: 'list_missions', title: 'List missions', description: 'The missions of this person, newest first: title, status, number of checks and the chats that worked on them (readable with read_session).',
    inputSchema: {type: 'object', properties: {}, additionalProperties: false}, annotations: {readOnlyHint: true}},
];

const rpcError = (id, code, message) => ({jsonrpc: '2.0', id: id ?? null, error: {code, message}});
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * @param storagePath - the JSON file the keys are kept in.
 * @param getUser - `(login) => user | null`, the person behind a key today.
 * @param callDsh - `(user, {method, path, body}) => Promise<object>`: one call to that person's harness.
 * @param status - `(user) => Promise<object>`: what harness_status answers.
 * @param audit - `({who, kind, detail})`.
 * @returns `{handle, list, create, revoke}`.
 */
export function createMcpGate({storagePath, getUser, callDsh, status, audit = () => {}, publicOrigin = '', version = '1', now = () => Date.now(), pollMs = 3000}) {
  if (!storagePath) throw new Error('MCP storagePath is required.');
  const store = createStore(storagePath, () => ({version: 1, keys: []}));
  const view = ({hash, ...rest}) => rest;
  const calls = new Map();
  let touchQueue = Promise.resolve();

  async function list(user) {
    // The uses already counted are written first: the list shows every call made before it.
    await touchQueue;
    return {keys: (await store.read()).keys.filter((key) => key.userId === ownerOf(user)).map(view), url: `${publicOrigin}${MCP_PATH}`, max: MAX_KEYS};
  }
  async function create(user, name) {
    const label = bounded(name, 'Name', 80);
    return store.change((data) => {
      if (data.keys.filter((key) => key.userId === ownerOf(user)).length >= MAX_KEYS) throw new InputError('Key limit reached: revoke one first.');
      const secret = `vxh_${randomBytes(32).toString('base64url')}`;
      const key = {id: randomUUID(), hash: hashOf(secret), userId: ownerOf(user), login: user.login, name: label, createdAt: new Date(now()).toISOString(), lastUsedAt: null, calls: 0};
      data.keys.push(key);
      // The only time the key itself is known.
      return {key: view(key), secret, url: `${publicOrigin}${MCP_PATH}`, urlWithKey: `${publicOrigin}${MCP_PATH}/${secret}`};
    });
  }
  async function revoke(user, id) {
    return store.change((data) => {
      const key = data.keys.find((item) => item.id === id && item.userId === ownerOf(user));
      if (!key) throw new InputError('Key not found.', 404);
      data.keys = data.keys.filter((item) => item !== key);
      return {revoked: key.id, name: key.name};
    });
  }

  async function keyOf(req, url) {
    const header = /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization || ''))?.[1];
    const secret = header ?? (url.pathname.startsWith(`${MCP_PATH}/`) ? decodeURIComponent(url.pathname.slice(MCP_PATH.length + 1)) : '');
    if (!KEY.test(secret)) return null;
    const hash = hashOf(secret), key = (await store.read()).keys.find((item) => same(item.hash, hash));
    if (!key) return null;
    // The person behind the key today: a login that changed hands opens nothing.
    const user = getUser(key.login);
    return user && ownerOf(user) === key.userId ? {key, user} : null;
  }
  function allowed(keyId) {
    const minute = Math.floor(now() / 60_000), entry = calls.get(keyId);
    if (!entry || entry.minute !== minute) { calls.set(keyId, {minute, count: 1}); return true; }
    return ++entry.count <= PER_MINUTE;
  }
  const touch = (keyId) => { touchQueue = touchQueue.then(() => store.change((data) => {
    const key = data.keys.find((item) => item.id === keyId);
    if (key) { key.lastUsedAt = new Date(now()).toISOString(); key.calls = (key.calls ?? 0) + 1; }
  })).catch(() => {}); };

  const remote = (user, body) => callDsh(user, {method: 'POST', path: '/api/workbench/remote', body});
  async function callTool(name, args, {user, key}) {
    if (name === 'harness_status') return status(user);
    if (name === 'list_sessions') return remote(user, {action: 'sessions.list'});
    if (name === 'start_session') return remote(user, {action: 'session.start', requestId: randomUUID(), prompt: args.prompt, workspace: args.workspace, title: args.title});
    if (name === 'send_prompt') return remote(user, {action: 'session.send', sessionId: args.sessionId, prompt: args.prompt});
    if (name === 'read_session') {
      const wait = Math.max(0, Math.min(MAX_WAIT, Number.isFinite(Number(args.wait_seconds)) ? Number(args.wait_seconds) : 0)), until = now() + wait * 1000;
      for (;;) {
        const view = await remote(user, {action: 'session.read', sessionId: args.sessionId});
        if (!view.running || now() + pollMs > until) return view;
        await sleep(pollMs);
      }
    }
    if (name === 'list_missions') {
      const state = await callDsh(user, {method: 'GET', path: '/api/missions/state'});
      return {missions: (state.missions ?? []).slice(-40).reverse().map((mission) => ({id: mission.id, title: String(mission.title ?? mission.name ?? mission.objective ?? '').slice(0, 200), status: mission.status, checks: Array.isArray(mission.checks) ? mission.checks.length : 0, sessionIds: (mission.sessionIds ?? []).slice(-5), updatedAt: mission.updatedAt}))};
    }
    throw new InputError(`Unknown tool: ${name}`);
  }

  async function answer(message, who) {
    if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0' || typeof message.method !== 'string') return rpcError(message?.id, -32600, 'Invalid request.');
    const {id, method, params = {}} = message;
    if (id === undefined) return null; // a notification: nothing to answer
    if (method === 'initialize') {
      return {jsonrpc: '2.0', id, result: {protocolVersion: VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS[0], capabilities: {tools: {listChanged: false}},
        serverInfo: {name: 'vertex-harness', title: 'Vertex Harness', version},
        instructions: 'Hand work to the agent of the Vertex Harness, which runs on the DGX Sparks: start_session with a self-contained prompt, then read_session (with wait_seconds) until it is finished. A long task takes minutes: do other work between reads. harness_status says whether the harness is up after a deploy.'}};
    }
    if (method === 'ping') return {jsonrpc: '2.0', id, result: {}};
    if (method === 'tools/list') return {jsonrpc: '2.0', id, result: {tools: TOOLS}};
    if (method === 'tools/call') {
      const tool = TOOLS.find((item) => item.name === params.name);
      if (!tool) return rpcError(id, -32602, `Unknown tool: ${String(params.name).slice(0, 80)}`);
      if (!allowed(who.key.id)) return {jsonrpc: '2.0', id, result: {isError: true, content: [{type: 'text', text: `Too many calls: at most ${PER_MINUTE} a minute for one key. Wait and try again.`}]}};
      touch(who.key.id);
      const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
      if (!tool.annotations.readOnlyHint) audit({who: who.user.login, kind: 'mcp', detail: `${tool.name} through the key "${who.key.name}"${args.sessionId ? ` on ${String(args.sessionId).slice(0, 60)}` : ''}`});
      try {
        const result = await callTool(tool.name, args, who);
        return {jsonrpc: '2.0', id, result: {content: [{type: 'text', text: JSON.stringify(result, null, 1)}]}};
      } catch (error) {
        // A failed tool is an answer the model reads, not a protocol error.
        return {jsonrpc: '2.0', id, result: {isError: true, content: [{type: 'text', text: error.status ? error.message : 'The harness could not do this now. Try again shortly.'}]}};
      }
    }
    return rpcError(id, -32601, `Unknown method: ${method.slice(0, 80)}`);
  }

  /** Answers /__mcp requests. @returns false when the path is not the door's. */
  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname !== MCP_PATH && !url.pathname.startsWith(`${MCP_PATH}/`)) return false;
    const send = (status, value, headers = {}) => {
      res.writeHead(status, {'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers});
      res.end(value === undefined ? '' : JSON.stringify(value)); return true;
    };
    const who = await keyOf(req, url);
    if (!who) return send(401, {error: 'A valid key is required. Make one in the harness, on the Connect page.'}, {'www-authenticate': 'Bearer realm="vertex-harness"'});
    // No stream is offered: a client that asks for one is told so.
    if (req.method !== 'POST') return send(405, {error: 'POST only.'}, {allow: 'POST'});
    let message;
    try {
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > MAX_BODY) return send(413, rpcError(null, -32600, 'The message is too large.')); chunks.push(chunk); }
      message = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch { return send(400, rpcError(null, -32700, 'Parse error.')); }
    if (Array.isArray(message)) {
      if (!message.length || message.length > 20) return send(400, rpcError(null, -32600, 'Invalid batch.'));
      const answers = (await Promise.all(message.map((item) => answer(item, who)))).filter(Boolean);
      return answers.length ? send(200, answers) : send(202);
    }
    const out = await answer(message, who);
    return out ? send(200, out) : send(202);
  }
  return {handle, list, create, revoke};
}
