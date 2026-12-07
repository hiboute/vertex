/**
 * Connectors for artifact pages, as in the Claude app: a page asks
 * `await window.claude.use('mcp')` and calls `listTools(server)` and
 * `callTool(server, tool, args)` on the person's connectors (the `github`
 * connector on their own GitHub sign-in, mcp-connectors). The page never holds
 * a token: it runs sandboxed without the harness origin, and every call goes
 * through the viewer that shows it (web: postMessage to the parent frame;
 * iPhone, iPad, Mac: the `vxConnectors` script handler), which asks this Host.
 *
 * The Host answers only for an artifact the person owns, only read tools
 * (get_, list_, search_, *_read), and only once the person allowed that
 * connector for that artifact in the viewer (`grant`). Grants live at
 * `$DSH_HOME/artifacts/connector-grants.json` (0600).
 *
 * Errors carry the codes the Claude app uses, so a page written for Claude
 * works here unchanged: server_not_connected, approval_required,
 * blocked_by_policy, tool_error, response_too_large.
 */
import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { toolSchemas } from '@local/vertex-kit/tools';

/** A connector tool a page may call: one that reads. */
export const READ_TOOL = /^(?:get|list|search)_|_read$/;
/** Largest answer handed to a page. */
export const MAX_PAYLOAD_BYTES = 4 * 1024 * 1024;
const SERVER = /^[A-Za-z0-9_-]{1,32}$/;
const TOOL = /^[A-Za-z0-9_.-]{1,128}$/;
const CALL_TIMEOUT_MS = 120_000;

export class ConnectorError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/**
 * The script put at the top of every page (render.js). It defines
 * `window.claude.use('mcp')` unless the page already has one.
 */
export const RUNTIME = `(function(){
if (window.claude && typeof window.claude.use === 'function') return;
var seq = 0, waits = {};
var handler = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.vxConnectors;
function fail(code, message) { var e = new Error(message); e.code = code; return e; }
function settle(id, m) {
  var w = waits[id]; if (!w) return; delete waits[id];
  if (m && m.error) w.reject(fail(m.error.code || 'tool_error', m.error.message || 'The connector call failed.'));
  else w.resolve(m ? m.result : undefined);
}
window.addEventListener('message', function (e) {
  var m = e.data;
  if (e.source !== window.parent || !m || m.vxConnectors !== 1 || typeof m.id !== 'string') return;
  settle(m.id, m);
});
function send(op, data) {
  return new Promise(function (resolve, reject) {
    var id = 'c' + (++seq) + '-' + Date.now();
    waits[id] = {resolve: resolve, reject: reject};
    if (handler) {
      handler.postMessage({id: id, op: op, data: data}).then(function (m) { settle(id, m); }, function (err) { settle(id, {error: {code: 'tool_error', message: String(err && err.message || err)}}); });
    } else if (window.parent && window.parent !== window) {
      window.parent.postMessage({vxConnectors: 1, id: id, op: op, data: data}, '*');
    } else {
      settle(id, {error: {code: 'server_not_connected', message: 'Open this page in the harness viewer to use your connectors.'}});
    }
  });
}
var mcp = {
  listTools: function (server) { return send('listTools', {server: server}); },
  callTool: function (server, tool, args) { return send('callTool', {server: server, tool: tool, args: args || {}}); }
};
window.claude = Object.assign(window.claude || {}, {
  use: function (capability) {
    return capability === 'mcp' ? Promise.resolve(mcp) : Promise.reject(fail('unsupported', 'This harness offers "mcp" only.'));
  }
});
})();`;

/**
 * @param html - a page.
 * @returns the page with the connector runtime as its first script.
 */
export function withRuntime(html) {
  const tag = '<script>' + RUNTIME + '</script>';
  const head = /<head(?:\s[^>]*)?>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + tag + html.slice(head.index + head[0].length);
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  if (doctype) return doctype[0] + tag + html.slice(doctype[0].length);
  return tag + html;
}

/** The answer a page reads: the structured result, else the text parsed as JSON, else the text. */
export function payloadOf(value) {
  if (value && typeof value === 'object' && value.structuredContent !== undefined) return value.structuredContent;
  const text = (Array.isArray(value?.content) ? value.content : []).filter((b) => b?.type === 'text').map((b) => b.text).join('\n');
  try { return JSON.parse(text); } catch { return text; }
}

function grantsStore(home) {
  const file = join(home, 'artifacts', 'connector-grants.json');
  let cache = null;
  const load = async () => {
    if (cache) return cache;
    try { cache = JSON.parse(await readFile(file, 'utf8')); } catch { cache = {}; }
    if (!cache || typeof cache !== 'object' || Array.isArray(cache)) cache = {};
    return cache;
  };
  const save = async () => {
    await mkdir(join(home, 'artifacts'), {recursive: true, mode: 0o700});
    const tmp = `${file}.${randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify(cache, null, 2) + '\n', {mode: 0o600});
    await rename(tmp, file);
    await chmod(file, 0o600).catch(() => {});
  };
  return {
    async of(id) { return Object.keys((await load())[id] ?? {}).sort(); },
    async has(id, server) { return Boolean((await load())[id]?.[server]); },
    async set(id, server, allow) {
      const all = await load();
      if (allow) all[id] = {...(all[id] ?? {}), [server]: new Date().toISOString()};
      else if (all[id]) { delete all[id][server]; if (!Object.keys(all[id]).length) delete all[id]; }
      await save();
      return this.of(id);
    },
  };
}

/**
 * @param options.tools - () => the Host tool registry (schemas, execute), or null.
 * @param options.exists - async (artifactId) => whether the person has it (throws a 404 otherwise).
 * @param options.home - DSH_HOME.
 * @returns the bridge: answer(input), grant(input), grants(id).
 */
export function createConnectorBridge({tools, exists, home = process.env.DSH_HOME ?? join(homedir(), '.dsh')}) {
  const grants = grantsStore(home);
  const toolsOf = (server) => {
    const registry = tools();
    if (!registry) return [];
    const prefix = `mcp__${server}__`;
    let schemas = [];
    try { schemas = toolSchemas(registry); } catch { schemas = []; }
    return schemas.filter((s) => typeof s?.name === 'string' && s.name.startsWith(prefix))
      .map((s) => ({name: s.name.slice(prefix.length), description: typeof s.description === 'string' ? s.description.slice(0, 400) : '', inputSchema: s.parameters ?? s.inputSchema ?? {type: 'object'}}));
  };
  const checkServer = (server) => {
    if (typeof server !== 'string' || !SERVER.test(server)) throw new ConnectorError('server_not_connected', 'Name a connector, such as "github".');
    const list = toolsOf(server);
    if (!list.length) throw new ConnectorError('server_not_connected', `No connector named "${server}" is running. Add it in Settings, MCP connectors.`);
    return list;
  };

  async function answer(input) {
    const id = String(input?.id ?? '');
    await exists(id);
    const op = input?.op;
    const data = input?.data ?? {};
    if (op === 'listTools') {
      const server = data.server;
      const list = checkServer(server).filter((t) => READ_TOOL.test(t.name));
      return {servers: [{server, tools: list}]};
    }
    if (op !== 'callTool') throw new ConnectorError('unsupported', 'Unknown connector request.');
    const {server, tool} = data;
    const list = checkServer(server);
    if (typeof tool !== 'string' || !TOOL.test(tool) || !list.some((t) => t.name === tool)) throw new ConnectorError('tool_error', `The ${server} connector has no tool "${tool}".`);
    if (!READ_TOOL.test(tool)) throw new ConnectorError('blocked_by_policy', `A page may only read through a connector; "${tool}" would change something.`);
    if (!await grants.has(id, server)) throw new ConnectorError('approval_required', `This page needs your OK to use ${server}.`);
    const args = data.args && typeof data.args === 'object' && !Array.isArray(data.args) ? data.args : {};
    const callId = randomUUID();
    const batch = await tools().execute({calls: [{type: 'tool-call', id: callId, name: `mcp__${server}__${tool}`, arguments: JSON.stringify(args)}], signal: AbortSignal.timeout(CALL_TIMEOUT_MS)});
    const result = batch.results.find((entry) => entry.callId === callId)?.result;
    if (!result) throw new ConnectorError('tool_error', 'The connector did not answer.');
    if (result.isError) {
      const text = (result.content ?? []).filter((b) => b?.type === 'text').map((b) => b.text).join('\n') || result.error?.message || 'The connector call failed.';
      throw new ConnectorError('tool_error', text.slice(0, 2000));
    }
    const value = result.value ?? {content: result.content};
    const out = {payload: payloadOf(value), content: value.content ?? [], isError: false};
    if (Buffer.byteLength(JSON.stringify(out)) > MAX_PAYLOAD_BYTES) throw new ConnectorError('response_too_large', 'The connector sent more than a page can take; ask for fewer fields or a smaller page.');
    return out;
  }

  return {
    /** One page request, answered as {result} or {error: {code, message}}. */
    async handle(input) {
      try { return {result: await answer(input)}; } catch (error) {
        if (Number.isInteger(error?.status)) throw error;
        if (error instanceof ConnectorError) return {error: {code: error.code, message: error.message}};
        return {error: {code: 'tool_error', message: String(error?.message ?? error).slice(0, 2000)}};
      }
    },
    async grant(input) {
      const id = String(input?.id ?? '');
      await exists(id);
      const server = String(input?.server ?? '');
      if (!SERVER.test(server)) throw Object.assign(new Error('Name a connector.'), {status: 400});
      return {granted: await grants.set(id, server, input?.allow !== false)};
    },
    async grants(id) { await exists(id); return {granted: await grants.of(id)}; },
  };
}
