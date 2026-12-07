// Claude-style artifacts: the `artifact` tool publishes and updates with versions,
// the viewer routes render them sandboxed, a chat of no project keeps its own.
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {apply as applyMemory, ACT_PATH, FILES_PATH} from '../project-memory/index.js';
import {apply, artifactTool, DESCRIPTION} from './index.js';
import {markdownHtml, renderArtifact, VIEW_CSP} from './render.js';

async function world(t) {
  const temp = await mkdtemp(join(tmpdir(), 'vertex-artifacts-'));
  t.after(() => rm(temp, {recursive: true, force: true}));
  const routes = new Map();
  const services = new Map();
  let cwd = join(temp, 'chats');
  await mkdir(cwd, {recursive: true});
  const ctx = {
    connection: {fetch: {register: (route) => routes.set(route.path, route)}},
    on: () => {},
    provide: (name, value) => services.set(name, value),
    get: (name) => services.get(name) ?? (name === 'workingDirectory' ? {get: () => cwd} : name === 'workspaceRegistry' ? {create: async (path, title) => ({id: 'w1', path, title})} : undefined),
  };
  applyMemory(ctx, {home: join(temp, 'state'), projectsHome: join(temp, 'projects')});
  apply(ctx);
  const call = async (path, input) => {
    const url = new URL(path, 'http://localhost');
    const response = await routes.get(url.pathname).fetch(new Request(url, input ? {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(input)} : {}));
    const type = response.headers.get('content-type') ?? '';
    return {status: response.status, headers: response.headers, body: type.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer())};
  };
  const where = async (session) => ({sessionId: session.header.id, cwd, projectId: await services.get('projectKnowledge').projectOfSession(session.header.id, cwd)});
  const tool = artifactTool(() => services.get('projectKnowledge'), where);
  const run = (sessionId, args) => tool.execute(args, {agent: {session: {header: {id: sessionId, cwd}}}});
  return {temp, call, run, setCwd: (value) => { cwd = value; }};
}

test('a chat of no project publishes a document, edits it into version 2 and reads it back', async (t) => {
  const w = await world(t);
  const made = await w.run('s1', {action: 'publish', title: 'Trip plan', type: 'markdown', content: '# Trip\n\n- Day 1: Kochi\n- Day 2: Munnar\n', description: 'Two days in Kerala'});
  assert.equal(made.artifact.title, 'Trip plan');
  assert.equal(made.artifact.version, 1);
  assert.equal(made.artifact.type, 'markdown');
  assert.equal(made.artifact.projectName, null);
  const edited = await w.run('s1', {action: 'update', id: made.artifact.id, edits: [{old: 'Munnar', new: 'Alleppey'}], label: 'Backwaters on day 2'});
  assert.equal(edited.artifact.version, 2);
  assert.equal(edited.artifact.label, 'Backwaters on day 2');
  const read = await w.run('s1', {action: 'read', id: made.artifact.id});
  assert.match(read.text, /Day 2: Alleppey/);
  const first = await w.run('s1', {action: 'read', id: made.artifact.id, version: 1});
  assert.match(first.text, /Day 2: Munnar/);
  // An edit whose old text is not there, or is there twice, is refused with a reason.
  await assert.rejects(w.run('s1', {action: 'update', id: made.artifact.id, edits: [{old: 'Paris', new: 'x'}]}), /not in the artifact/);
  await assert.rejects(w.run('s1', {action: 'update', id: made.artifact.id, edits: [{old: 'Day', new: 'x'}]}), /more than once/);
  // A credential is not kept.
  await assert.rejects(w.run('s1', {action: 'publish', title: 'Keys', content: 'token ghp_' + 'a'.repeat(30)}), /credential/);
  const list = await w.run('s1', {action: 'list'});
  assert.deepEqual(list.artifacts.map((a) => [a.title, a.version, a.fromThisChat]), [['Trip plan', 2, true]]);

  // The apps: all artifacts, one with its versions, the render of each version.
  const all = await w.call('/api/artifacts/list');
  assert.equal(all.body.artifacts.length, 1);
  assert.equal(all.body.artifacts[0].projectId, '');
  assert.match(all.body.artifacts[0].excerpt, /^# Trip/);
  const none = await w.call('/api/artifacts/list?projectId=none');
  assert.equal(none.body.artifacts.length, 1);
  const item = await w.call('/api/artifacts/item?id=' + made.artifact.id);
  assert.deepEqual(item.body.artifact.versions.map((v) => [v.number, v.label]), [[1, ''], [2, 'Backwaters on day 2']]);
  const rendered = await w.call('/api/artifacts/render?id=' + made.artifact.id + '&version=1');
  assert.equal(rendered.body.kind, 'html');
  assert.match(rendered.body.html, /<li>Day 2: Munnar<\/li>/);
  const files = await w.call(FILES_PATH);
  assert.equal(files.body.files[0].versionCount, 2);
  assert.equal(files.body.files[0].sessionId, 's1');
  assert.match(files.body.files[0].viewUrl, /^\/api\/artifacts\/view\?id=/);
  // Rename and remove.
  const renamed = await w.call('/api/artifacts/act', {action: 'rename', id: made.artifact.id, title: 'Kerala plan'});
  assert.equal(renamed.body.artifact.title, 'Kerala plan');
  const removed = await w.call('/api/artifacts/act', {action: 'remove', id: made.artifact.id});
  assert.equal(removed.body.deleted, made.artifact.id);
  assert.equal((await w.call('/api/artifacts/item?id=' + made.artifact.id)).status, 404);
});

test('an artifact of a project chat belongs to the project; a file is published by its path', async (t) => {
  const w = await world(t);
  const project = await w.call(ACT_PATH, {action: 'project.new', name: 'Launch'});
  assert.equal(project.status, 200, JSON.stringify(project.body));
  w.setCwd(project.body.project.root);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await writeFile(join(project.body.project.root, 'chart.png'), png);
  const page = await w.run('s2', {action: 'publish', title: 'Launch page', type: 'html', content: '<!DOCTYPE html><h1>Hello</h1><script>document.title="x"</script>'});
  assert.equal(page.artifact.projectName, 'Launch');
  const image = await w.run('s2', {action: 'publish', title: 'Chart', path: 'chart.png'});
  assert.equal(image.artifact.type, 'file');
  await assert.rejects(w.run('s2', {action: 'publish', title: 'Escape', path: '../x.png'}), /relative file path|escapes/);
  const list = await w.call('/api/artifacts/list?projectId=' + project.body.project.id);
  assert.deepEqual(list.body.artifacts.map((a) => a.title).sort(), ['Chart', 'Launch page']);
  const html = list.body.artifacts.find((a) => a.type === 'html');
  assert.equal(html.excerpt, 'Hello');
  // The page on its own tab runs sandboxed, without the harness origin.
  const view = await w.call('/api/artifacts/view?id=' + page.artifact.id);
  assert.equal(view.headers.get('content-security-policy'), VIEW_CSP);
  assert.match(view.headers.get('content-security-policy'), /^sandbox /);
  assert.doesNotMatch(VIEW_CSP, /allow-same-origin/);
  // Raw HTML is a download, never a page of the harness; an image is shown inline.
  const raw = await w.call('/api/artifacts/raw?id=' + page.artifact.id);
  assert.equal(raw.headers.get('content-type'), 'application/octet-stream');
  assert.match(raw.headers.get('content-disposition'), /^attachment/);
  const rawImage = await w.call('/api/artifacts/raw?id=' + image.artifact.id);
  assert.equal(rawImage.headers.get('content-type'), 'image/png');
  assert.deepEqual(rawImage.body, png);
  const shown = await w.call('/api/artifacts/render?id=' + image.artifact.id);
  assert.equal(shown.body.kind, 'image');
  // A page published by its path and rewritten as content stays a page.
  await writeFile(join(project.body.project.root, 'page.html'), '<!DOCTYPE html><p>one</p>');
  const file = await w.run('s2', {action: 'publish', title: 'Page file', path: 'page.html'});
  await w.run('s2', {action: 'update', id: file.artifact.id, content: '<!DOCTYPE html><p>two</p>'});
  const rewritten = await w.call('/api/artifacts/item?id=' + file.artifact.id);
  assert.deepEqual(rewritten.body.artifact.versions.map((v) => [v.mime, v.filename]), [['text/html', 'page.html'], ['text/html', 'page.html']]);
  // A text longer than the search's extracted text is read whole, part by part.
  const long = 'a'.repeat(400_010) + 'END';
  const big = await w.run('s2', {action: 'publish', title: 'Long', type: 'text', content: long});
  let read = '', offset = 0, part;
  do { part = await w.run('s2', {action: 'read', id: big.artifact.id, offset}); read += part.text; offset = part.end; } while (part.more);
  assert.equal(part.characters, long.length);
  assert.equal(read, long);
});

test('dsh accepts the tool definition', async () => {
  const {defineTool} = await import('@deepseek-ai/dsh-tools');
  const tool = defineTool(artifactTool(() => null, async () => ({})));
  assert.equal(tool.name, 'artifact');
});

test('the renderer escapes what it does not format and keeps only safe links', () => {
  const html = markdownHtml('Hi <script>alert(1)</script> [x](javascript:alert(1)) [ok](https://a.example/?q=1&r=2) **b** `<i>`');
  assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(html, /href="javascript/);
  assert.match(html, /href="https:\/\/a\.example\/\?q=1&amp;r=2"/);
  assert.match(html, /<strong>b<\/strong>/);
  assert.match(html, /<code>&lt;i&gt;<\/code>/);
  const svg = renderArtifact({bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>x()</script></svg>'), mime: 'image/svg+xml', filename: 'a.svg', title: 'A'});
  // An SVG is drawn as an image: its script never runs.
  assert.match(svg.html, /<img alt="A" src="data:image\/svg\+xml;base64,/);
  const code = renderArtifact({bytes: Buffer.from('a < b\nc'), mime: 'text/plain', filename: 'x.py', title: 'X'});
  assert.match(code.html, /a &lt; b/);
  assert.equal(renderArtifact({bytes: Buffer.from([0, 1, 2]), mime: 'application/octet-stream', filename: 'x.bin', title: 'X'}).kind, 'binary');
  assert.match(DESCRIPTION, /private to the person/);
});
