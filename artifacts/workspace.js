/**
 * artifacts/workspace.js: what every editable artifact shares around its editor, as the Claude
 * app's Docs, Slides, Sheets, Design, Data and Whiteboard do:
 *
 *   POST /api/artifacts/chat            {id} -> {sessionId}: the artifact's chat, made when it has none (it opens on the left)
 *   GET  /api/artifacts/chat-status     ?id= -> {sessionId, running}: whether the agent is working on it (the "Working" pill)
 *   POST /api/artifacts/chat-stop       {id}: stop the agent's turn (the Ask bar's stop button)
 *   GET  /api/artifacts/of-session      ?sessionId= -> {artifact}: the artifact a chat works on (its start screen in the chat)
 *   POST /api/artifacts/start           {id, filename, base64} "Start from a file": the file goes to the chat's folder, the agent builds from it
 *   POST /api/artifacts/ask             {id, text, context?} the inline "Describe a change" box, for every kind
 *   GET  /api/artifacts/meta            ?id= -> {meta: {designSystem}, designSystem: summary}; POST {id, designSystem}
 *   /api/artifacts/design-systems*      design systems (design-systems.js): folders of guidelines, tokens, components, assets
 *
 * and the agent tool `design_system` (design-systems.js; its `use` action sets an artifact's system here).
 */
import { createDesignSystems } from './design-systems.js';
import { readXlsx, xmlText } from './xlsx.js';
import { readZip } from './zip.js';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

export const EDITABLE = ['doc', 'slides', 'sheet', 'design', 'data', 'whiteboard'];
const KIND_NAMES = {doc: 'doc', slides: 'slide deck', sheet: 'spreadsheet', design: 'design', data: 'data dashboard', whiteboard: 'whiteboard'};
const KIND_TOOLS = {doc: 'doc', slides: 'slides', sheet: 'sheet', design: 'design', data: 'dashboard', whiteboard: 'whiteboard'};

const bad = (message, status = 400) => Object.assign(new Error(message), {status});
const oneLine = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
function jsonFile(home, name, empty) {
  const dir = join(home, 'artifacts');
  const file = join(dir, name);
  let queue = Promise.resolve();
  const load = async () => { try { return JSON.parse(await readFile(file, 'utf8')); } catch { return empty(); } };
  const change = (fn) => {
    const run = queue.then(async () => {
      const data = await load();
      const out = await fn(data);
      await mkdir(dir, {recursive: true, mode: 0o700});
      const tmp = file + '.' + process.pid + '.tmp';
      await writeFile(tmp, JSON.stringify(data, null, 1), {mode: 0o600});
      await rename(tmp, file);
      return out;
    });
    queue = run.catch(() => {});
    return run;
  };
  return {load, change};
}

const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|html?|xml|ya?ml|rtf|log|tex|js|ts|py|sql)$/i;
const MAX_START_TEXT = 80_000;

/**
 * The text of a file the person starts an artifact from, for the chat's prompt: chats have no
 * file tools, so the content goes in the message. Text files as they are, Excel sheets as
 * tab-separated rows (formulas as their last computed values), Word documents as paragraphs.
 */
export function textOfStartFile(name, bytes) {
  const ext = (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '').toLowerCase();
  let text;
  if (ext === 'xlsx' || ext === 'xlsm') {
    text = readXlsx(bytes, {values: true}).map((t) => '## ' + t.name + '\n' + t.rows.map((r) => r.map((c) => c === null || c === undefined ? '' : String(c).replace(/[\t\n]+/g, ' ')).join('\t')).join('\n')).join('\n\n');
  } else if (ext === 'docx') {
    const doc = readZip(bytes, {maxEntries: 5000, maxBytes: 200 * 1024 * 1024}).find((f) => f.name === 'word/document.xml');
    if (!doc) throw bad('This Word file has no document.');
    text = doc.data.toString('utf8').replace(/<w:tab\/>/g, '\t').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '');
    text = xmlText(text).replace(/\n{3,}/g, '\n\n').trim();
  } else if (TEXT_EXT.test(name) || !bytes.subarray(0, 4096).includes(0)) {
    text = bytes.toString('utf8').replace(/^\ufeff/, '');
  } else {
    throw bad('This file type cannot be read yet: use text, Markdown, CSV, Excel (.xlsx) or Word (.docx).', 415);
  }
  if (!text.trim()) throw bad('The file has no text.');
  return text.length > MAX_START_TEXT ? text.slice(0, MAX_START_TEXT) + '\n[... the rest of the file was cut]' : text;
}

export function createWorkspace({service, optional, docs, home = process.env.DSH_HOME ?? join(homedir(), '.dsh')}) {
  const ds = createDesignSystems({home, optional, workspaceFor: (projectId) => docs.workspaceFor(projectId)});
  const meta = jsonFile(home, 'artifact-meta.json', () => ({}));
  const store = () => {
    const s = service();
    if (!s?.artifacts) throw bad('Artifacts are not available on this harness.', 503);
    return s.artifacts;
  };
  const editable = async (id) => {
    const view = await store().item(String(id ?? ''));
    if (!EDITABLE.includes(view.type)) throw bad('This artifact has no editor.', 409);
    return view;
  };

  const metaOf = async (id) => (await meta.load())[id] ?? {};
  async function setMeta(id, patch) {
    if (patch.designSystem && !(await ds.exists(patch.designSystem))) throw bad('No such design system.', 404);
    return meta.change((data) => { const m = {...(data[id] ?? {}), ...patch}; if (!m.designSystem) delete m.designSystem; data[id] = m; return m; });
  }
  /** The design system an artifact uses (or null), for the kinds and the agent. */
  async function designSystemOf(id) { const m = await metaOf(id); return m.designSystem ? ds.summaryOf(m.designSystem) : null; }
  const systemLine = (sys) => sys ? ' Use its design system "' + sys.name + '" (design_system get ' + sys.id + ', and read its README.md and components): colours ' + Object.entries(sys.colors).map(([k, v]) => k + ' ' + v).join(', ') + '; fonts ' + sys.fonts.heading + ' / ' + sys.fonts.body + '; corner radius ' + sys.radius + '.' : '';
  const intro = (view) => 'the ' + KIND_NAMES[view.type] + ' "' + oneLine(view.title, 120) + '" (id ' + view.id + ', edit it with the ' + KIND_TOOLS[view.type] + ' tool)';

  async function runningOf(sessionId) {
    const sc = optional('sessionController');
    if (!sc?.list || !sessionId) return false;
    try { return Boolean((((await sc.list({}, AbortSignal.timeout(10_000)))?.items) ?? []).find((r) => r.sessionId === sessionId)?.running); } catch { return false; }
  }
  async function ofSession(sessionId) {
    if (!sessionId) return null;
    const bound = (await docs.comments.sessionsAll?.()) ?? {};
    let id = Object.entries(bound).find(([, s]) => s === sessionId)?.[0] ?? null;
    if (!id) {
      try { id = (await store().list({sessionId})).find((a) => EDITABLE.includes(a.type))?.id ?? null; } catch { id = null; }
    }
    if (!id) return null;
    try { const v = await store().item(id); return {id: v.id, type: v.type, title: v.title, projectId: v.projectId || ''}; } catch { return null; }
  }

  function routes(route, body) {
    route('/api/artifacts/chat', ['POST'], async (request) => {
      const view = await editable((await body(request)).id);
      const {sessionId, made} = await docs.chatOf(view);
      return {sessionId, made};
    });
    route('/api/artifacts/chat-status', ['GET'], async (_r, url) => {
      const id = url.searchParams.get('id') ?? '';
      const sessionId = (await docs.comments.sessionOf(id)) ?? null;
      return {sessionId, running: await runningOf(sessionId)};
    });
    route('/api/artifacts/chat-stop', ['POST'], async (request) => {
      const view = await editable((await body(request)).id);
      const sessionId = await docs.comments.sessionOf(view.id);
      const sc = optional('sessionController');
      if (!sessionId || !sc?.cancel) return {stopped: false};
      await sc.cancel({sessionId});
      return {stopped: true};
    });
    route('/api/artifacts/of-session', ['GET'], async (_r, url) => ({artifact: await ofSession(url.searchParams.get('sessionId') ?? '')}));
    route('/api/artifacts/ask', ['POST'], async (request) => {
      const input = await body(request);
      const view = await editable(input.id);
      const text = String(input.text ?? '').trim().slice(0, 8000);
      if (!text) throw bad('Write what to change.');
      const where = input.context ? ' The person is looking at: ' + oneLine(input.context, 600) + '.' : '';
      const asked = await docs.ask(view, '[' + (KIND_NAMES[view.type] ?? 'artifact') + ' request] The person asks you to change ' + intro(view) + '.' + where + systemLine(await designSystemOf(view.id)) + ' Read it first, then make the change with its tool. Their words: ' + text);
      return {asked: true, sessionId: asked.sessionId};
    });
    route('/api/artifacts/start', ['POST'], async (request) => {
      const input = await body(request);
      const view = await editable(input.id);
      const name = basename(String(input.filename ?? 'file')).replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'file';
      const bytes = Buffer.from(String(input.base64 ?? ''), 'base64');
      if (!bytes.length) throw bad('The file is empty.');
      if (bytes.length > 20 * 1024 * 1024) throw bad('Files up to 20 MB.', 413);
      const content = textOfStartFile(name, bytes);
      const workspace = await docs.workspaceFor(view.projectId);
      const dir = join(workspace.path, 'artifact-files', view.id);
      await mkdir(dir, {recursive: true, mode: 0o700});
      const path = join(dir, name);
      await writeFile(path, bytes, {mode: 0o600});
      const extra = String(input.text ?? '').trim().slice(0, 4000);
      const asked = await docs.ask(view, '[Start from a file] The person started ' + intro(view) + ' from the file "' + name + '". Build the ' + KIND_NAMES[view.type] + ' from its content, below.' + systemLine(await designSystemOf(view.id)) + (extra ? ' They add: ' + extra : '') + '\n\n--- ' + name + ' ---\n' + content + '\n--- end of ' + name + ' ---');
      return {asked: true, sessionId: asked.sessionId, path};
    });
    ds.routes(route, body);
    route('/api/artifacts/meta', ['GET', 'POST'], async (request, url) => {
      if (request.method === 'GET') {
        const id = url.searchParams.get('id') ?? '';
        const m = await metaOf(id);
        return {meta: m, designSystem: m.designSystem ? await ds.summaryOf(m.designSystem) : null};
      }
      const input = await body(request);
      const view = await editable(input.id);
      const m = await setMeta(view.id, {designSystem: input.designSystem ? String(input.designSystem) : ''});
      return {meta: m, designSystem: m.designSystem ? await ds.summaryOf(m.designSystem) : null};
    });
  }

  /** The agent tool `design_system`; its `use` action sets an artifact's design system. */
  function tool() {
    return ds.tool({useFor: async (artifact, id) => { const view = await editable(artifact); return setMeta(view.id, {designSystem: id}); }});
  }

  return {routes, tool, designSystemOf, designSystems: ds, ofSession};
}
