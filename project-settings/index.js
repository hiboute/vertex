/**
 * project-settings, Host half: a project's settings as in the Claude app's
 * Project settings dialog. What project-memory already keeps (name, icon,
 * description, instructions, repository, cloud environment, archive) is
 * changed through its own act route; this bundle keeps the rest per project:
 *
 *   coordinatorModel, threadModel  {provider, model} or null (the default model)
 *   threadEffort                   a reasoning effort of the threads model, or null
 *   continueOnReset                continue threads when usage limits reset (default true)
 *   paused, pausedAt               the project's coordinator starts no thread while paused
 *   repos                          repositories every thread gets, besides the project's own
 *   computer {on, folders}         the person's computers (Vertex for Mac runners) and the
 *                                  folders threads may use there without asking
 *   debugAccess [{projectId, until}]  projects whose coordinator may read this one's chat and threads
 *
 * project-threads reads them through the `projectSettings` service when it
 * makes a project chat or a thread.
 *
 *   GET  /api/project-settings/state?projectId=   the project, its settings, the model catalog, its memory
 *   POST /api/project-settings/changes {pulls}    lines added and removed by pull requests (Usage)
 *   POST /api/project-settings/act {action, projectId, ...}
 *     settings.update {...fields}     debug.grant {link, days}     debug.revoke {readerId}
 *     memory.ask {coordinatorId, text}   sends the person's memory request to the project chat
 *
 * State: $DSH_HOME/project-settings/state.json.
 */
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createStore } from '@local/vertex-kit/store';
import { modelCatalog } from '@local/vertex-kit/models';
import { MAX_ASK, SettingsError, changeTotals, grant, memoryMarkdown, parseMemoryMarkdown, projectIdFromLink, update, view } from './model.js';

export * from './model.js';
export const inject = ['connection'];
export const BASE = '/api/project-settings';
/** Pinned memories a chat is always given (project-memory's retrieve limit): past it, Over limit. */
export const PINNED_LIMIT = 8;
/** Characters of memory a chat is given at most (project-memory's retrieve): pinned past it are cut. */
export const PINNED_CHARS = 9000;
/** An imported file, in characters. */
export const MAX_IMPORT_TEXT = 2_000_000;

const json = (data, status = 200) => new Response(JSON.stringify(data), {status, headers: {'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff'}});

export function apply(ctx, config = {}) {
  const store = createStore(config.statePath || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'project-settings', 'state.json'),
    () => ({version: 1, projects: {}}));
  const optional = (name) => { try { return ctx.get(name); } catch { return undefined; } };
  let cache = null;
  const load = async () => (cache ??= await store.read());
  const change = (fn) => store.change(async (data) => { const r = await fn(data); cache = data; return r; });

  const get = async (projectId) => view((await load()).projects?.[projectId]);
  ctx.provide?.('projectSettings', {
    /** A project's settings (defaults when it has none). */
    get,
    /** The projects whose chat and threads the coordinator of `readerId` may read now (debug access). */
    /** A deleted project (project-memory, project.remove): its settings go, and so does debug access given to it. */
    forget: (projectId) => change((data) => {
      delete data.projects?.[projectId];
      for (const s of Object.values(data.projects ?? {})) if (Array.isArray(s.debugAccess)) s.debugAccess = s.debugAccess.filter((d) => d.projectId !== projectId);
    }),
    readableBy: async (readerId) => Object.entries((await load()).projects ?? {}).filter(([, s]) => view(s).debugAccess.some((d) => d.projectId === readerId)).map(([id]) => id),
  });

  async function projectState(projectId) {
    const state = await optional('projectKnowledge')?.state?.(projectId);
    if (!state?.project) throw new SettingsError('Project not found.', 404);
    return state;
  }
  async function catalog() {
    try {
      const c = await modelCatalog({modelController: optional('modelController'), sessionController: optional('sessionController')});
      return {
        defaultModel: c?.default ?? null,
        models: (c?.groups ?? []).flatMap((g) => (g.models ?? []).map((m) => ({provider: g.id, providerName: g.name ?? g.id, model: m.id, name: m.name ?? m.id, efforts: Object.keys(m.reasoning?.efforts ?? {})}))),
      };
    } catch (error) {
      console.warn('[project-settings] model catalog:', error?.message ?? error);
      return {defaultModel: null, models: []};
    }
  }
  /** The memory part of the Memory tab: pinned memories are read by every thread, the others when they match. */
  function memoryOf(state) {
    const row = (m) => ({id: m.id, title: m.title, text: m.text, status: m.status, pinned: m.pinned === true, stale: m.stale === true, updatedAt: m.updatedAt, createdAt: m.createdAt, revision: m.revision, source: m.source});
    const memories = state.memories.filter((m) => m.status === 'accepted' || m.status === 'proposed').sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    // MEMORY.md reads in the order the notes were written, like an index; the files newest first.
    const pinned = memories.filter((m) => m.pinned).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))).map(row);
    const characters = pinned.reduce((n, m) => n + Math.min(2000, m.text.length), 0);
    return {pinned, characters, charLimit: PINNED_CHARS, overLimit: pinned.length > PINNED_LIMIT || characters > PINNED_CHARS, limit: PINNED_LIMIT, files: memories.filter((m) => !m.pinned).map(row),
      knowledge: state.artifacts.filter((a) => a.kind === 'knowledge').length, artifacts: state.artifacts.filter((a) => a.kind !== 'knowledge').length};
  }

  function route(path, methods, handler) {
    ctx.connection.fetch.register({
      path, methods, requestBody: 'buffered',
      fetch: async (request) => {
        try {
          const result = await handler(request, new URL(request.url));
          return result instanceof Response ? result : json(result);
        } catch (error) {
          if (error instanceof SettingsError || (error?.status >= 400 && error?.status < 500)) return json({error: error.message}, error.status);
          console.error('[project-settings] request failed', error?.message ?? String(error));
          return json({error: 'Project settings could not complete this operation.'}, 500);
        }
      },
    });
  }
  const idOf = (value, name = 'projectId') => {
    if (typeof value !== 'string' || !/^[\w-]{1,200}$/.test(value)) throw new SettingsError(`${name} is missing.`);
    return value;
  };
  const body = async (request) => {
    let input;
    try { input = JSON.parse(await request.text()); } catch { throw new SettingsError('Request must be valid JSON.'); }
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new SettingsError('Send a JSON object.');
    return input;
  };

  route(`${BASE}/state`, ['GET'], async (_request, url) => {
    const projectId = idOf(url.searchParams.get('projectId'));
    const state = await projectState(projectId);
    return {project: state.project, settings: await get(projectId), ...(await catalog()), memory: memoryOf(state)};
  });

  // Memory export: one Markdown file (MEMORY.md style) or the project-memory package (JSON).
  route(`${BASE}/memory/export`, ['GET'], async (_request, url) => {
    const projectId = idOf(url.searchParams.get('projectId'));
    const state = await projectState(projectId);
    const slug = String(state.project.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
    const day = new Date().toISOString().slice(0, 10);
    const json = url.searchParams.get('format') === 'json';
    const knowledge = optional('projectKnowledge');
    const body = json
      ? JSON.stringify(await knowledge.exportPackage(projectId, {artifactIds: [], memoryIds: state.memories.filter((m) => m.status === 'accepted' || m.status === 'proposed').map((m) => m.id)}), null, 2) + '\n'
      : memoryMarkdown(state.project.name, memoryOf(state));
    const name = `${slug}-memory-${day}.${json ? 'json' : 'md'}`;
    return new Response(body, {headers: {'content-type': json ? 'application/json; charset=utf-8' : 'text/markdown; charset=utf-8', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff'}});
  });
  // Memory import: a package (JSON, its memories wait for review as project-memory decides), or
  // Markdown, whose notes the person chose to bring in and are kept as accepted memories.
  route(`${BASE}/memory/import`, ['POST'], async (request) => {
    const input = await body(request);
    const projectId = idOf(input.projectId);
    const state = await projectState(projectId);
    const knowledge = optional('projectKnowledge');
    if (!knowledge?.act) throw new SettingsError('Project memory is not available in this build.', 503);
    const filename = typeof input.filename === 'string' ? input.filename.slice(0, 200) : 'memory.md';
    const text = typeof input.text === 'string' ? input.text : '';
    if (!text.trim() || text.length > MAX_IMPORT_TEXT) throw new SettingsError('The file is empty or larger than 2 MB.');
    if (/\.json$/i.test(filename) || /^\s*\{/.test(text)) {
      let pkg;
      try { pkg = JSON.parse(text); } catch { throw new SettingsError('That JSON file could not be read.'); }
      if (pkg?.format !== 'vertex-task-package') throw new SettingsError('That JSON file is not a memory export.');
      const result = await knowledge.act({action: 'package.import', projectId, revision: state.project.revision, package: {...pkg, artifacts: []}});
      return {imported: result?.imported?.memories ?? 0, review: true};
    }
    const notes = parseMemoryMarkdown(filename, text);
    if (!notes.length) throw new SettingsError('No note found in that file.');
    let imported = 0, pinned = 0;
    const failed = [];
    for (const note of notes) {
      try {
        const {memory} = await knowledge.act({action: 'memory.create', projectId, memory: {title: note.title, text: note.text, kind: 'decision', source: {type: 'note', value: `Imported from ${filename}`}}});
        imported++;
        if (note.pinned && memory) { await knowledge.act({action: 'memory.pin', projectId, id: memory.id, revision: memory.revision, pinned: true}); pinned++; }
      } catch (error) { failed.push(`${note.title}: ${error?.message ?? error}`); }
    }
    return {imported, pinned, failed: failed.slice(0, 10), review: false};
  });

  route(`${BASE}/changes`, ['POST'], async (request) => {
    const input = await body(request);
    const branches = optional('vertexBranches');
    const list = Array.isArray(input.pulls) ? input.pulls : [];
    // Each pull request once, however many threads linked it.
    const unique = [...new Map(list.map((p) => [String(p?.repo ?? '').toLowerCase() + '#' + p?.number, p])).values()];
    const stats = branches?.pullStats ? await branches.pullStats(unique) : [];
    return {pulls: stats, ...changeTotals(stats)};
  });

  route(`${BASE}/act`, ['POST'], async (request) => {
    const input = await body(request);
    const projectId = idOf(input.projectId);
    await projectState(projectId);
    switch (input.action) {
      case 'settings.update':
        return {settings: await change((d) => { (d.projects ??= {})[projectId] = update(d.projects[projectId], input); return d.projects[projectId]; })};
      case 'debug.grant': {
        const readerId = projectIdFromLink(input.link);
        if (readerId === projectId) throw new SettingsError('Paste the link of another project.');
        return {settings: await change((d) => { (d.projects ??= {})[projectId] = grant(d.projects[projectId], readerId, Number(input.days)); return d.projects[projectId]; })};
      }
      case 'debug.revoke': {
        const readerId = idOf(input.readerId, 'readerId');
        return {settings: await change((d) => { const s = view(d.projects?.[projectId]); s.debugAccess = s.debugAccess.filter((x) => x.projectId !== readerId); (d.projects ??= {})[projectId] = s; return s; })};
      }
      case 'memory.ask': {
        // "Tell Claude what to change or remove": the project chat does it, with the project's memory tool.
        const text = typeof input.text === 'string' ? input.text.trim() : '';
        if (!text || text.length > MAX_ASK) throw new SettingsError(`Write what to change, up to ${MAX_ASK} characters.`);
        const coordinatorId = idOf(input.coordinatorId, 'coordinatorId');
        const sc = optional('sessionController');
        if (!sc?.prompt) throw new SettingsError('Chats are not available in this build.', 503);
        await sc.prompt({requestId: randomUUID(), sessionId: coordinatorId, mode: 'queue', content: [{type: 'text', text: `[Project memory] From the project settings, the person asks to change the project's memory:\n\n${text}\n\nRecall the memories concerned with the project_memory tool, then propose the corrected or removed entries for the person to accept. Tell them in one or two sentences what you proposed.`}]}, AbortSignal.timeout(30_000));
        return {sent: true, coordinatorId};
      }
      default: throw new SettingsError('Unknown action.');
    }
  });
  return {get};
}
