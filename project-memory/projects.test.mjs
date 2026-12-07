// Projects like the Claude apps: a project of its own (folder, workspace),
// custom instructions and uploaded files given to the project's chats.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp, mkdir, readdir, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {apply, projectNote, memoryTool, ACT_PATH, CONTEXT_PATH, FILES_PATH, OVERVIEW_PATH, PROJECTS_PATH} from './index.js';
import {createKnowledge, slugOf, textOf} from './store.js';

const b64 = (text) => Buffer.from(text).toString('base64');
async function world(t, options = {}) {
  const temp = await mkdtemp(join(tmpdir(), 'vertex-projects-'));
  t.after(() => rm(temp, {recursive: true, force: true}));
  const routes = new Map(), hooks = new Map(), created = [];
  let cwd = null;
  const sessions = [];
  const repos = new Map();
  const archived = [];
  const registry = {list: () => created.map((w) => ({...w})), create: async (path, title) => { const w = {id: 'w' + (created.length + 1), path, title}; created.push(w); return w; },
    delete: async (id) => { const i = created.findIndex((w) => w.id === id); if (i < 0) return false; created.splice(i, 1); return true; },
    archiveSession: async (id, options) => { assert.deepEqual(options, {stopActivity: true}); archived.push(id); }};
  const {services = {}, ...config} = options;
  const ctx = {
    connection: {fetch: {register: (route) => routes.set(route.path, route)}},
    on: (name, handler) => hooks.set(name, handler),
    get: (name) => services[name] ?? (name === 'workingDirectory' ? {get: () => cwd} : name === 'workspaceRegistry' ? registry : name === 'sessionController' ? {list: async () => ({items: sessions})} : name === 'vertexEnvironments' ? {repoOfSession: async (id) => repos.get(id) ?? null} : undefined),
  };
  apply(ctx, {home: join(temp, 'state'), projectsHome: join(temp, 'home', 'projects'), ...config});
  const call = async (path, input) => {
    const url = new URL(path, 'http://localhost');
    const response = await routes.get(url.pathname).fetch(new Request(url, input ? {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(input)} : {}));
    return {status: response.status, body: await response.json()};
  };
  const turn = async (sessionId, text, step = 1) => {
    const messages = [{id: 'u', role: 'user', source: {kind: 'user'}, content: [{type: 'text', text}]}];
    const decision = await hooks.get('agent/pre-step')({agent: {session: {header: {id: sessionId, cwd}}}, step, signal: new AbortController().signal}, async () => ({kind: 'continue', messages}));
    return decision.messages.slice(1).map((m) => m.content[0].text).join('\n');
  };
  return {temp, call, turn, created, sessions, repos, archived, setCwd: (value) => { cwd = value; }};
}

test('New project makes its own folder and workspace, with icon, colour, description and instructions', async (t) => {
  const w = await world(t);
  const {status, body} = await w.call(ACT_PATH, {action: 'project.new', name: 'Trip to Kérala!', description: 'Bookings', icon: '✈️', instructions: 'Answer in French.'});
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.project.root, join(w.temp, 'home', 'projects', 'trip-to-kerala'));
  assert.ok((await stat(body.project.root)).isDirectory());
  assert.equal(body.project.icon, '✈️'); assert.equal(body.project.instructions, 'Answer in French.'); assert.equal(body.project.owned, true);
  assert.ok(body.project.color.startsWith('#'));
  assert.equal(body.workspaceId, 'w1'); assert.equal(w.created[0].title, 'Trip to Kérala!');
  // The same name again gets a folder of its own.
  const again = await w.call(ACT_PATH, {action: 'project.new', name: 'Trip to Kerala'});
  assert.equal(again.body.project.root, join(w.temp, 'home', 'projects', 'trip-to-kerala-2'));
  assert.notEqual(again.body.project.id, body.project.id);
  // Bad details are refused with a message.
  for (const bad of [{repo: '../x'}, {repo: 'a/..'}, {repo: 'a/.'}, {repo: 'just-a-name'}, {repo: 'a/b/c'}, {icon: 'two words'}, {color: 'red'}, {instructions: 'token: ghp_' + 'a'.repeat(30)}, {name: 'two\nlines'}]) {
    const refused = await w.call(ACT_PATH, {action: 'project.update', projectId: body.project.id, revision: body.project.revision, ...bad});
    assert.equal(refused.status, 400, JSON.stringify(bad));
  }
  const updated = await w.call(ACT_PATH, {action: 'project.update', projectId: body.project.id, revision: body.project.revision, name: 'Kerala', description: 'Two weeks', icon: '🌴', color: '#e3f6ee', instructions: 'Short answers.'});
  assert.equal(updated.body.project.name, 'Kerala'); assert.equal(updated.body.project.icon, '🌴'); assert.equal(updated.body.project.instructions, 'Short answers.');
  assert.equal(slugOf('***'), 'project');
  // A linked repository: owner/name, from an address too; empty unlinks; shown in the list.
  assert.equal(updated.body.project.repo, '');
  const linked = await w.call(ACT_PATH, {action: 'project.update', projectId: body.project.id, revision: updated.body.project.revision, repo: 'https://github.com/acme/infra.git'});
  assert.equal(linked.body.project.repo, 'acme/infra');
  assert.equal((await w.call(PROJECTS_PATH)).body.projects.find((p) => p.id === body.project.id).repo, 'acme/infra');
  const unlinked = await w.call(ACT_PATH, {action: 'project.update', projectId: body.project.id, revision: linked.body.project.revision, repo: ''});
  assert.equal(unlinked.body.project.repo, '');
  for (const name of ['example/.github', 'example/_tools']) {
    const p = (await w.call(ACT_PATH, {action: 'project.new', name: 'R ' + name.slice(8), repo: name})).body.project;
    assert.equal(p?.repo, name);
  }
  const made = await w.call(ACT_PATH, {action: 'project.new', name: 'Quiz', repo: 'acme/live-quiz'});
  assert.equal(made.body.project.repo, 'acme/live-quiz');
});

test('the Projects list counts chats, files and the last activity, newest first', async (t) => {
  const w = await world(t);
  const a = (await w.call(ACT_PATH, {action: 'project.new', name: 'Alpha'})).body;
  const b = (await w.call(ACT_PATH, {action: 'project.new', name: 'Beta'})).body;
  w.sessions.push({sessionId: 's1', cwd: a.project.root, blank: false, projections: {values: {agentPreset: 'chat'}}, updatedAt: Date.parse('2030-01-02T00:00:00Z')}, {sessionId: 's2', cwd: a.project.root, blank: false, updatedAt: Date.parse('2030-01-01T00:00:00Z')}, {sessionId: 's3', cwd: a.project.root, blank: true, updatedAt: Date.parse('2031-01-01T00:00:00Z')});
  await w.call(ACT_PATH, {action: 'knowledge.upload', projectId: b.project.id, file: {name: 'notes.md', data: b64('# Notes\n')}});
  const {body} = await w.call(PROJECTS_PATH);
  assert.deepEqual(body.projects.map((p) => p.name), ['Alpha', 'Beta']);
  assert.equal(body.projects[0].chatCount, 1); assert.equal(body.projects[0].sessionCount, 2); assert.equal(body.projects[0].lastActiveAt, '2030-01-02T00:00:00.000Z');
  assert.equal(body.projects[0].workspaceId, a.workspaceId);
  // The apps group sessions under their project by these ids (blank ones left out).
  assert.deepEqual(body.projects[0].sessionIds.sort(), ['s1', 's2']); assert.deepEqual(body.projects[1].sessionIds, []);
  assert.equal(body.projects[1].fileCount, 1);
});

test('a code session started from a project in a sandbox is linked: listed, counted and given the project', async (t) => {
  const w = await world(t);
  const {project} = (await w.call(ACT_PATH, {action: 'project.new', name: 'Infra', instructions: 'Use the infra conventions.', repo: 'acme/infra'})).body;
  await w.call(ACT_PATH, {action: 'knowledge.upload', projectId: project.id, file: {name: 'hosts.md', data: b64('gpu1 and gpu2')}});
  const sandbox = join(w.temp, 'sandbox', 'infra');
  await mkdir(sandbox, {recursive: true});
  w.sessions.push({sessionId: 'sbx-1', cwd: sandbox, blank: false, updatedAt: Date.parse('2030-01-02T00:00:00Z'), projections: {values: {title: 'Fix the tunnel'}}});
  // Before the link, the sandbox's folder is not the project's.
  assert.equal((await w.call(OVERVIEW_PATH + '?projectId=' + project.id)).body.chats.length, 0);
  const link = await w.call(ACT_PATH, {action: 'session.link', projectId: project.id, sessionId: 'sbx-1'});
  assert.equal(link.status, 200, JSON.stringify(link.body));
  const view = (await w.call(OVERVIEW_PATH + '?projectId=' + project.id)).body;
  assert.deepEqual(view.chats.map((c) => [c.id, c.code, c.linked]), [['sbx-1', true, true]]);
  assert.ok(!view.roots.includes(sandbox), 'a sandbox is not a folder of the project');
  assert.equal((await w.call(PROJECTS_PATH)).body.projects[0].sessionCount, 1);
  assert.equal((await w.call(CONTEXT_PATH + '?sessionId=sbx-1')).body.projectId, project.id);
  w.setCwd(sandbox);
  const first = await w.turn('sbx-1', 'Which hosts?');
  assert.match(first, /Use the infra conventions\./);
  assert.match(first, /gpu1 and gpu2/);
  // Another session in the same folder is not linked.
  assert.equal(await w.turn('sbx-2', 'Which hosts?'), '');
  // Bad ids and unknown projects are refused; unlink and project removal drop the link.
  assert.equal((await w.call(ACT_PATH, {action: 'session.link', projectId: project.id, sessionId: 'a b'})).status, 400);
  assert.equal((await w.call(ACT_PATH, {action: 'session.link', projectId: 'nope', sessionId: 'sbx-3'})).status, 404);
  assert.equal((await w.call(ACT_PATH, {action: 'session.unlink', sessionId: 'sbx-1'})).status, 200);
  assert.equal((await w.call(OVERVIEW_PATH + '?projectId=' + project.id)).body.chats.length, 0);
  await w.call(ACT_PATH, {action: 'session.link', projectId: project.id, sessionId: 'sbx-9'});
  assert.equal((await w.call(CONTEXT_PATH + '?sessionId=sbx-9')).body.projectId, project.id);
  await w.call(ACT_PATH, {action: 'project.remove', projectId: project.id, revision: project.revision});
  assert.equal((await w.call(CONTEXT_PATH + '?sessionId=sbx-9')).body.projectId, null);
});

test('a session on the project\'s repository is not the project\'s unless the project started or linked it', async (t) => {
  const threads = new Map();
  const w = await world(t, {services: {projectThreads: {projectOfSession: async (id) => threads.has(id) ? threads.get(id) : null}}});
  const {project} = (await w.call(ACT_PATH, {action: 'project.new', name: 'Infra', instructions: 'Use the infra conventions.', repo: 'acme/infra'})).body;
  const clone = join(w.temp, 'repos', 'acme', 'infra');
  await mkdir(clone, {recursive: true});
  execFileSync('git', ['init', '-q', clone]);
  execFileSync('git', ['-C', clone, 'remote', 'add', 'origin', 'https://github.com/acme/Infra.git']);
  const sandbox = join(w.temp, 'control', 'abc');
  await mkdir(sandbox, {recursive: true});
  w.repos.set('sbx', 'acme/infra');
  w.sessions.push(
    {sessionId: 'clone', cwd: clone, blank: false, updatedAt: 4},
    {sessionId: 'sbx', cwd: sandbox, blank: false, updatedAt: 3},
    {sessionId: 'thread', cwd: clone, blank: false, updatedAt: 2},
    {sessionId: 'linked', cwd: sandbox, blank: false, updatedAt: 1},
  );
  // A standalone session on the repository (a clone, a sandbox) stays outside the project.
  threads.set('thread', project.id);
  await w.call(ACT_PATH, {action: 'session.link', projectId: project.id, sessionId: 'linked'});
  const view = (await w.call(OVERVIEW_PATH + '?projectId=' + project.id)).body;
  assert.deepEqual(view.chats.map((c) => c.id).sort(), ['linked', 'thread']);
  assert.equal((await w.call(PROJECTS_PATH)).body.projects[0].sessionCount, 2);
  w.setCwd(clone);
  assert.equal(await w.turn('clone', 'Hello'), '');
  w.setCwd(sandbox);
  assert.equal(await w.turn('sbx', 'Hello'), '');
  w.setCwd(clone);
  assert.match(await w.turn('thread', 'Hello'), /infra conventions/, 'a thread the project started is the project\'s wherever it runs');
  // Taken out of the project: no project's, even in the project's own folder.
  threads.set('gone', false);
  w.setCwd(project.root);
  assert.equal(await w.turn('gone', 'Hello'), '');
  assert.match(await w.turn('own', 'Hello'), /infra conventions/, 'a chat in the project\'s folder is the project\'s');
});

test('a quiet code thread of the project is read for memories, one request is enough', async (t) => {
  const {createProposer} = await import('./extract.js');
  const temp = await mkdtemp(join(tmpdir(), 'vertex-propose-'));
  t.after(() => rm(temp, {recursive: true, force: true}));
  const knowledge = createKnowledge({home: join(temp, 'state'), projectsHome: join(temp, 'projects')});
  const {project} = await knowledge.act({action: 'project.new', name: 'Infra', repo: 'acme/infra'});
  const sandbox = join(temp, 'control');
  await mkdir(sandbox);
  const clock = Date.parse('2026-12-06T12:00:00Z');
  const say = (seq, type, text, kind) => ({seq, type, data: {content: [{type: 'text', text}], ...(kind ? {source: {kind}} : {})}});
  const events = [say(1, 'user/message', 'Move the tunnel to http2: QUIC is blocked at home, we always use http2 for cloudflared. ' + 'Check every host. '.repeat(40), 'user'), say(2, 'assistant/message', 'Done, every cloudflared runs with --protocol http2.'), {seq: 3, type: 'turn/end', data: {reason: {kind: 'completed'}}}];
  const rows = [{sessionId: 'sbx', running: false, blank: false, cwd: sandbox, updatedAt: clock - 2 * 24 * 3_600_000, projections: {values: {modelSelection: {lastUsed: {provider: 'litellm', model: 'spark'}}}}}];
  const proposer = createProposer({
    knowledge, file: join(temp, 'proposals.json'), now: () => clock, log: () => {},
    whereOf: async (sessionId, cwd) => ({sessionId, cwd, ...(sessionId === 'sbx' ? {thread: project.id} : {})}),
    sc: {list: async () => ({items: rows}), inspect: async () => ({events})},
    llm: {stream: async function* () { yield {type: 'text-delta', text: '[{"title":"Cloudflared uses http2","text":"QUIC is blocked at home, so every cloudflared runs with --protocol http2.","kind":"constraint"}]'}; yield {type: 'finish', reason: {kind: 'stop'}}; }},
  });
  assert.deepEqual(await proposer.sweep(), {sessionId: 'sbx', projectId: project.id, proposed: 1});
  const state = await knowledge.state(project.id);
  assert.deepEqual(state.memories.map((m) => [m.title, m.status]), [['Cloudflared uses http2', 'proposed']]);
});

test('uploaded files reach the first turn of every chat of the project, once, with the instructions', async (t) => {
  const w = await world(t);
  const {project} = (await w.call(ACT_PATH, {action: 'project.new', name: 'Wine', instructions: 'Always give the vintage.'})).body;
  const up = await w.call(ACT_PATH, {action: 'knowledge.upload', projectId: project.id, file: {name: 'cellar.csv', mime: 'text/csv', data: b64('wine,year\nMargaux,2015\n')}});
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.equal(up.body.artifact.kind, 'knowledge'); assert.equal(up.body.artifact.inContext, true);
  const image = await w.call(ACT_PATH, {action: 'knowledge.upload', projectId: project.id, file: {name: 'label.png', data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1]).toString('base64')}});
  assert.equal(image.body.artifact.inContext, false, 'a picture has no text to give');
  w.setCwd(project.root);
  const first = await w.turn('chat-1', 'What do we have?');
  assert.match(first, /Always give the vintage\./);
  assert.match(first, /<project_file name="cellar.csv"[^>]*>\nwine,year\nMargaux,2015/);
  assert.doesNotMatch(first, /label\.png/);
  assert.equal(await w.turn('chat-1', 'And now?'), '', 'given once per chat');
  assert.match(await w.turn('chat-2', 'Hello'), /Margaux/, 'every chat of the project');
  // Turned off, a file is no longer given to new chats.
  const off = await w.call(ACT_PATH, {action: 'knowledge.context', projectId: project.id, id: up.body.artifact.id, revision: up.body.artifact.revision, inContext: false});
  assert.equal(off.status, 200);
  assert.doesNotMatch(await w.turn('chat-3', 'Hello'), /Margaux/);
  const refused = await w.call(ACT_PATH, {action: 'knowledge.context', projectId: project.id, id: image.body.artifact.id, revision: image.body.artifact.revision, inContext: true});
  assert.equal(refused.status, 400);
  // A chat outside any project gets nothing.
  w.setCwd(w.temp);
  assert.equal(await w.turn('chat-4', 'Hello'), '');
  // Credentials and oversize files are refused.
  assert.equal((await w.call(ACT_PATH, {action: 'knowledge.upload', projectId: project.id, file: {name: 'env.txt', data: b64('api_key=abcdefgh12345678')}})).status, 400);
  assert.equal((await w.call(ACT_PATH, {action: 'knowledge.upload', projectId: project.id, file: {name: 'x.txt', data: 'not base64!'}})).status, 400);
});

test('files over the budget are named and read with read_file', async (t) => {
  const w = await world(t, {filesBudget: 100});
  const {project} = (await w.call(ACT_PATH, {action: 'project.new', name: 'Big'})).body;
  await w.call(ACT_PATH, {action: 'knowledge.upload', projectId: project.id, file: {name: 'small.md', data: b64('tiny fact about turbines')}});
  await w.call(ACT_PATH, {action: 'knowledge.upload', projectId: project.id, file: {name: 'manual.txt', data: b64('x'.repeat(500) + ' the end')}});
  w.setCwd(project.root);
  const note = await w.turn('chat-1', 'turbines?');
  assert.match(note, /tiny fact about turbines/);
  assert.match(note, /"manual\.txt" \(508 characters\)/);
  assert.match(note, /read_file/);
  const knowledge = createKnowledge({home: join(w.temp, 'state'), projectsHome: join(w.temp, 'home', 'projects')});
  const tool = memoryTool(knowledge, (name) => name === 'workingDirectory' ? {get: () => project.root} : undefined);
  const read = await tool.execute({action: 'read_file', name: 'manual.txt', offset: 400}, {agent: {session: {header: {id: 'chat-1', cwd: project.root}}}});
  assert.equal(read.offset, 400); assert.match(read.text, /the end$/); assert.equal(read.more, false);
  await assert.rejects(tool.execute({action: 'read_file', name: 'nothing.pdf'}, {agent: {session: {header: {id: 'chat-1', cwd: project.root}}}}), /No project file/);
});

test('the files list spans every project; removing a project keeps its folder and its chats', async (t) => {
  const w = await world(t);
  const a = (await w.call(ACT_PATH, {action: 'project.new', name: 'A'})).body.project;
  const b = (await w.call(ACT_PATH, {action: 'project.new', name: 'B'})).body.project;
  await w.call(ACT_PATH, {action: 'knowledge.upload', projectId: a.id, file: {name: 'one.md', data: b64('first file')}});
  await w.call(ACT_PATH, {action: 'knowledge.upload', projectId: b.id, file: {name: 'two.md', data: b64('second file')}});
  let files = (await w.call(FILES_PATH)).body.files;
  assert.deepEqual(files.map((f) => f.filename).sort(), ['one.md', 'two.md']);
  assert.equal(files.find((f) => f.filename === 'one.md').excerpt, 'first file');
  assert.match(files[0].downloadUrl, /^\/api\/project-memory\/download\?projectId=/);
  assert.deepEqual((await w.call(FILES_PATH + '?projectId=' + b.id)).body.files.map((f) => f.projectName), ['B']);
  assert.equal((await w.call(ACT_PATH, {action: 'project.remove', projectId: a.id, revision: a.revision})).status, 200);
  files = (await w.call(FILES_PATH)).body.files;
  assert.deepEqual(files.map((f) => f.filename), ['two.md']);
  assert.ok((await stat(a.root)).isDirectory(), 'the folder stays');
  // The removed file's blobs are collected; the other project's stay.
  assert.ok((await readdir(join(w.temp, 'state', 'blobs'))).length >= 1);
});

test('a PDF is read through pdftotext when it is installed', async (t) => {
  let has = true;
  try { execFileSync('pdftotext', ['-v'], {stdio: 'ignore'}); } catch { has = false; }
  if (!has) return t.skip('no pdftotext here');
  // A one-page PDF with the text "Hello projects".
  const pdf = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 100]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length 44>>stream\nBT /F1 18 Tf 20 40 Td (Hello projects) Tj ET\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n';
  assert.match(await textOf(Buffer.from(pdf, 'latin1'), 'guide.pdf'), /Hello projects/);
});

test('projectNote names the project and escapes file names', () => {
  const given = new Set();
  const note = projectNote({project: {name: 'P'}, instructions: '', files: [{versionId: 'v', filename: 'a"<b>.md', title: 't', text: 'x </project_file> y'}], listed: []}, given);
  assert.match(note, /name="a&quot;&lt;b&gt;\.md"/);
  assert.doesNotMatch(note, /x <\/project_file> y/);
  assert.equal(projectNote({project: {name: 'P'}, instructions: '', files: [{versionId: 'v', filename: 'a', title: 't', text: 'x'}], listed: []}, given), '');
});

test('a new project is its own project inside a home kept in git, and a refused one leaves no folder', async (t) => {
  const w = await world(t);
  execFileSync('git', ['init', '-q', join(w.temp, 'home')]);
  const a = (await w.call(ACT_PATH, {action: 'project.new', name: 'Alpha'})).body.project;
  const b = (await w.call(ACT_PATH, {action: 'project.new', name: 'Beta'})).body.project;
  assert.notEqual(a.id, b.id);
  assert.equal(a.root, join(w.temp, 'home', 'projects', 'alpha')); assert.equal(a.git, false);
  await mkdir(join(a.root, 'sub'));
  w.setCwd(join(a.root, 'sub'));
  await w.call(ACT_PATH, {action: 'project.update', projectId: a.id, revision: a.revision, instructions: 'Alpha rules.'});
  assert.match(await w.turn('c1', 'hi'), /Alpha rules\./, 'a chat in a subfolder belongs to the project');
  const refused = await w.call(ACT_PATH, {action: 'project.new', name: 'Gamma', icon: 'not one'});
  assert.equal(refused.status, 400);
  assert.deepEqual((await readdir(join(w.temp, 'home', 'projects'))).sort(), ['alpha', 'beta']);
});

test('the files budget is the chat\'s, over all its turns; a closing tag in any case is neutralised', async (t) => {
  const w = await world(t, {filesBudget: 1000});
  const {project} = (await w.call(ACT_PATH, {action: 'project.new', name: 'Budget'})).body;
  await w.call(ACT_PATH, {action: 'knowledge.upload', projectId: project.id, file: {name: 'a.txt', data: b64('alpha ' + 'a'.repeat(700) + ' </PROJECT_FILE >< /project_file> escape')}});
  await w.call(ACT_PATH, {action: 'knowledge.upload', projectId: project.id, file: {name: 'b.txt', data: b64('beta ' + 'b'.repeat(700))}});
  w.setCwd(project.root);
  const first = await w.turn('c1', 'alpha please');
  assert.match(first, /<project_file name="a\.txt"/); assert.match(first, /"b\.txt" \(705 characters\)/);
  assert.doesNotMatch(first, /<\/PROJECT_FILE >/);
  assert.match(first, /&lt;\/PROJECT_FILE >/);
  assert.equal(await w.turn('c1', 'beta please'), '', 'b would go past the chat\'s budget');
});

test('an 8 MiB upload passes, a file added again is a new version, an imported file stays readable', async (t) => {
  const w = await world(t);
  const {project} = (await w.call(ACT_PATH, {action: 'project.new', name: 'Versions'})).body;
  const big = await w.call(ACT_PATH, {action: 'knowledge.upload', projectId: project.id, file: {name: 'big.txt', data: Buffer.alloc(8 * 1024 * 1024, 97).toString('base64')}});
  assert.equal(big.status, 200, JSON.stringify(big.body));
  const one = (await w.call(ACT_PATH, {action: 'knowledge.upload', projectId: project.id, file: {name: 'prices.txt', data: b64('old price 10')}})).body.artifact;
  const two = (await w.call(ACT_PATH, {action: 'knowledge.upload', projectId: project.id, file: {name: 'prices.txt', data: b64('new price 12')}})).body.artifact;
  assert.equal(two.id, one.id); assert.equal(two.versions.length, 2);
  w.setCwd(project.root);
  const knowledge = createKnowledge({home: join(w.temp, 'state'), projectsHome: join(w.temp, 'home', 'projects')});
  assert.equal((await knowledge.readFileText(project.root, 'prices.txt')).text, 'new price 12');
  // Exported with its bytes and imported elsewhere, it is still read by the model.
  const pkg = await knowledge.exportPackage(project.id, {artifactIds: [one.id], memoryIds: [], includeData: true, confirmReviewed: true});
  const other = (await w.call(ACT_PATH, {action: 'project.new', name: 'Other'})).body.project;
  assert.equal((await w.call(ACT_PATH, {action: 'package.import', projectId: other.id, package: pkg})).status, 200);
  const fresh = createKnowledge({home: join(w.temp, 'state'), projectsHome: join(w.temp, 'home', 'projects')});
  const imported = (await fresh.files(other.id))[0];
  assert.equal(imported.readable, true); assert.equal(imported.inContext, true);
  assert.equal((await fresh.readFileText(other.root, 'prices.txt')).text, 'new price 12');
});

test('a project is pinned and unpinned for the apps\' sidebars, without changing its revision', async (t) => {
  const w = await world(t);
  const {project} = (await w.call(ACT_PATH, {action: 'project.new', name: 'Infra'})).body;
  const pinned = await w.call(ACT_PATH, {action: 'project.pin', projectId: project.id, pinned: true});
  assert.equal(pinned.status, 200, JSON.stringify(pinned.body));
  assert.ok(pinned.body.project.pinnedAt);
  assert.equal(pinned.body.project.revision, project.revision);
  const listed = (await w.call(PROJECTS_PATH)).body.projects[0];
  assert.equal(listed.pinnedAt, pinned.body.project.pinnedAt);
  assert.equal((await w.call(ACT_PATH, {action: 'project.pin', projectId: project.id, pinned: 'yes'})).status, 400);
  assert.equal((await w.call(ACT_PATH, {action: 'project.pin', projectId: project.id, pinned: false})).body.project.pinnedAt, null);
  assert.equal((await w.call(PROJECTS_PATH)).body.projects[0].pinnedAt, null);
});

test('Delete project: what goes, what stays, chats kept or archived, its folder only on asking', async (t) => {
  const forgotten = [], settingsGone = [];
  const w = await world(t, {services: {
    projectThreads: {forget: async (id) => { forgotten.push(id); return {coordinatorIds: ['coord-1'], threadIds: ['thread-1']}; }},
    projectSettings: {forget: async (id) => { settingsGone.push(id); }},
  }});
  const keep = (await w.call(ACT_PATH, {action: 'project.new', name: 'Keep'})).body;
  w.sessions.push({sessionId: 'k1', cwd: keep.project.root, blank: false, updatedAt: Date.now()});
  await writeFile(join(keep.project.root, 'notes.md'), 'mine');
  // A stale revision or a bad option changes nothing.
  assert.equal((await w.call(ACT_PATH, {action: 'project.remove', projectId: keep.project.id, revision: keep.project.revision + 1})).status, 409);
  assert.equal((await w.call(ACT_PATH, {action: 'project.remove', projectId: keep.project.id, revision: keep.project.revision, chats: 'burn'})).status, 400);
  assert.deepEqual(forgotten, []);
  // Default: chats stay as ordinary chats, the folder and its workspace stay; the project chat is archived.
  const kept = await w.call(ACT_PATH, {action: 'project.remove', projectId: keep.project.id, revision: keep.project.revision});
  assert.equal(kept.status, 200, JSON.stringify(kept.body));
  assert.equal(kept.body.folderDeleted, false); assert.equal(kept.body.chats, 'keep');
  assert.deepEqual(w.archived, ['coord-1']);
  assert.ok((await stat(join(keep.project.root, 'notes.md'))).isFile());
  assert.ok(w.created.some((x) => x.path === keep.project.root));
  assert.deepEqual(forgotten, [keep.project.id]); assert.deepEqual(settingsGone, [keep.project.id]);
  assert.equal((await w.call(PROJECTS_PATH)).body.projects.length, 0);
  // Archive the chats: its sessions, threads and project chat are archived; its workspace goes, its folder stays.
  w.archived.length = 0;
  const arch = (await w.call(ACT_PATH, {action: 'project.new', name: 'Arch'})).body;
  w.sessions.push({sessionId: 'a1', cwd: arch.project.root, blank: false, updatedAt: Date.now()});
  await w.call(ACT_PATH, {action: 'session.link', projectId: arch.project.id, sessionId: 'sbx-a'});
  const gone = await w.call(ACT_PATH, {action: 'project.remove', projectId: arch.project.id, revision: arch.project.revision, chats: 'archive'});
  assert.equal(gone.status, 200, JSON.stringify(gone.body));
  assert.deepEqual(w.archived.sort(), ['a1', 'coord-1', 'sbx-a', 'thread-1']);
  assert.ok((await stat(arch.project.root)).isDirectory());
  assert.ok(!w.created.some((x) => x.path === arch.project.root));
  // Its folder, on asking: deleted with everything in it.
  const del = (await w.call(ACT_PATH, {action: 'project.new', name: 'Del'})).body;
  await writeFile(join(del.project.root, 'a.txt'), 'x');
  const wiped = await w.call(ACT_PATH, {action: 'project.remove', projectId: del.project.id, revision: del.project.revision, folder: true});
  assert.equal(wiped.status, 200, JSON.stringify(wiped.body));
  assert.equal(wiped.body.folderDeleted, true);
  await assert.rejects(stat(del.project.root), {code: 'ENOENT'});
  assert.ok(!w.created.some((x) => x.path === del.project.root));
  // A folder the person added (a repository) is never deleted.
  const repo = join(w.temp, 'mine', 'repo');
  await mkdir(repo, {recursive: true});
  execFileSync('git', ['init', '-q', repo]);
  const added = (await w.call(ACT_PATH, {action: 'project.create', root: repo})).body;
  const refused = await w.call(ACT_PATH, {action: 'project.remove', projectId: added.project.id, revision: added.project.revision, folder: true});
  assert.equal(refused.status, 409);
  assert.ok((await stat(repo)).isDirectory());
  assert.equal((await w.call(ACT_PATH, {action: 'project.remove', projectId: added.project.id, revision: added.project.revision})).status, 200);
  assert.ok((await stat(repo)).isDirectory());
});
