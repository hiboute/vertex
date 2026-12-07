import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp, mkdir, readFile, rm, stat, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {apply, freshNote, memoryTool, ACT_PATH, CONTEXT_PATH, DOWNLOAD_PATH, EXPORT_PATH, MARKDOWN_PATH, SEARCH_PATH, STATE_PATH} from './index.js';
import {knowledgeFilename, knowledgeMarkdown} from './markdown.js';
import {KNOWLEDGE_SEARCH, searchKnowledge} from './search.js';
import {containsSecret, createKnowledge, memoryEntry, projectIdentity, STALE_AFTER_DAYS, validatePackage} from './store.js';

async function fixture(t) {
  const temp = await mkdtemp(join(tmpdir(), 'vertex-knowledge-'));
  t.after(() => rm(temp, {recursive: true, force: true}));
  const root = join(temp, 'project');
  await mkdir(root);
  await writeFile(join(root, 'README.md'), 'Deploy only after CI passes.\n');
  const home = join(temp, 'state');
  const knowledge = createKnowledge({home});
  const {project} = await knowledge.act({action: 'project.create', root, name: 'Example'});
  const memory = (fields = {}) => ({title: 'Deployment', text: 'CI must pass before deploying.', kind: 'constraint', source: {type: 'file', value: 'README.md'}, ...fields});
  return {temp, root, home, knowledge, project, memory};
}
function git(root, ...args) {
  return execFileSync('git', ['-C', root, ...args], {encoding: 'utf8', env: {...process.env, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid'}}).trim();
}
async function createMemory(f, fields = {}, action = 'memory.create') {
  return (await f.knowledge.act({action, projectId: f.project.id, memory: f.memory(fields)})).memory;
}

test('project identity stays stable across git worktrees and distinct across repositories', async (t) => {
  const f = await fixture(t);
  git(f.root, 'init', '-q'); git(f.root, 'add', '.'); git(f.root, 'commit', '-qm', 'Initial');
  const tree = join(f.temp, 'worktree');
  git(f.root, 'worktree', 'add', '-qb', 'other', tree);
  const one = await projectIdentity(f.root), two = await projectIdentity(tree);
  assert.equal(one.id, two.id);
  assert.notEqual(one.root, two.root);
  const elsewhere = join(f.temp, 'elsewhere'); await mkdir(elsewhere); git(elsewhere, 'init', '-q');
  assert.notEqual(one.id, (await projectIdentity(elsewhere)).id);
  const k = createKnowledge({home: join(f.temp, 'git-state')});
  await k.act({action: 'project.create', name: 'Main', root: f.root});
  await k.act({action: 'project.create', name: 'Branch', root: tree});
  assert.equal((await k.state()).projects.length, 1);
});

test('proposals require acceptance and file changes invalidate retrieval without erasing evidence', async (t) => {
  const f = await fixture(t);
  let m = await createMemory(f, {}, 'memory.propose');
  assert.equal((await f.knowledge.retrieve(f.root, 'deployment')).memories.length, 0);
  assert.equal((await f.knowledge.state()).attention[0].kind, 'memory_review');
  m = (await f.knowledge.act({action: 'memory.accept', projectId: f.project.id, id: m.id, revision: m.revision})).memory;
  assert.equal((await f.knowledge.retrieve(f.root, 'deploying')).memories[0].id, m.id);
  await writeFile(join(f.root, 'README.md'), 'Deploy only after manual review.\n');
  const state = await f.knowledge.state(f.project.id);
  assert.deepEqual(state.memories[0].staleReasons, ['Source file changed']);
  assert.equal((await f.knowledge.retrieve(f.root, 'deploying')).memories.length, 0);
  assert.equal(state.brief.sections.find((s) => s.id === 'decisions').items.length, 0);
  assert.equal(state.brief.sections.find((s) => s.id === 'review').items.length, 1);
  assert.equal(state.attention[0].kind, 'memory_stale');
  assert.match(state.memories[0].text, /CI must pass/);
});

test('corrections clear verification; pins, expiration and revision conflicts are respected', async (t) => {
  const f = await fixture(t);
  let m = await createMemory(f);
  m = (await f.knowledge.act({action: 'memory.pin', projectId: f.project.id, id: m.id, revision: m.revision, pinned: true})).memory;
  assert.equal((await f.knowledge.retrieve(f.root, 'unrelated')).memories.length, 1);
  await assert.rejects(f.knowledge.act({action: 'memory.pin', projectId: f.project.id, id: m.id, revision: 1, pinned: false}), (e) => e.status === 409);
  m = (await f.knowledge.act({action: 'memory.correct', projectId: f.project.id, id: m.id, revision: m.revision, memory: f.memory({text: 'Review before release.'})})).memory;
  assert.equal(m.verifiedAt, null); assert.equal(m.status, 'proposed');
  assert.equal((await f.knowledge.retrieve(f.root, 'unrelated')).memories.length, 0);
  const expired = await createMemory(f, {expiresAt: '2020-01-01', title: 'Old decision'});
  await assert.rejects(f.knowledge.act({action: 'memory.verify', projectId: f.project.id, id: expired.id, revision: expired.revision}), /future expiry/);
  await f.knowledge.act({action: 'memory.verify', projectId: f.project.id, id: expired.id, revision: expired.revision, expiresAt: null});
  assert.equal((await f.knowledge.state(f.project.id)).memories.find((x) => x.id === expired.id).stale, false);
});

test('repository revision tracking and active worktree fingerprints do not mix branches', async (t) => {
  const f = await fixture(t);
  git(f.root, 'init', '-q'); git(f.root, 'add', '.'); git(f.root, 'commit', '-qm', 'Initial');
  f.knowledge = createKnowledge({home: join(f.temp, 'git-state')});
  f.project = (await f.knowledge.act({action: 'project.create', root: f.root, name: 'Git'})).project;
  await createMemory(f, {revisionBound: true});
  const other = join(f.temp, 'branch'); git(f.root, 'worktree', 'add', '-qb', 'branch', other);
  assert.equal((await f.knowledge.retrieve(other, 'deploying')).memories.length, 1);
  await writeFile(join(other, 'README.md'), 'Changed only on a branch.');
  assert.equal((await f.knowledge.retrieve(other, 'deploying')).memories.length, 0);
  assert.equal((await f.knowledge.retrieve(f.root, 'deploying')).memories.length, 1);
  await writeFile(join(f.root, 'other.md'), 'unrelated');
  git(f.root, 'add', '.'); git(f.root, 'commit', '-qm', 'Advance head');
  assert.equal((await f.knowledge.state(f.project.id)).memories[0].staleReasons.includes('Repository revision changed'), true);
});

test('project isolation, parallel mutations and persisted permissions', async (t) => {
  const f = await fixture(t);
  const otherRoot = join(f.temp, 'other'); await mkdir(otherRoot);
  const other = (await f.knowledge.act({action: 'project.create', root: otherRoot, name: 'Other'})).project;
  const entries = await Promise.all(Array.from({length: 15}, (_, i) => createMemory(f, {title: 'Decision ' + i})));
  assert.equal((await f.knowledge.state(f.project.id)).memories.length, 15);
  assert.equal((await f.knowledge.state(other.id)).memories.length, 0);
  await assert.rejects(f.knowledge.act({action: 'memory.remove', projectId: other.id, id: entries[0].id, revision: 1}), (e) => e.status === 404);
  const reopened = createKnowledge({home: f.home});
  assert.equal((await reopened.state(f.project.id)).memories.length, 15);
  assert.equal((await stat(f.home)).mode & 0o777, 0o700);
  assert.equal((await stat(join(f.home, 'state.json'))).mode & 0o777, 0o600);
});

test('selective retrieval is bounded, cites sources, excludes questions and never loads source bytes into context', async (t) => {
  const f = await fixture(t);
  const pinned = await createMemory(f, {title: 'Pinned', text: 'A useful project rule.'});
  await f.knowledge.act({action: 'memory.pin', projectId: f.project.id, id: pinned.id, revision: 1, pinned: true});
  await createMemory(f, {title: 'Unrelated', text: 'Completely different content.'});
  await createMemory(f, {kind: 'question', title: 'Question', text: 'What is deployment?'});
  for (let i = 0; i < 12; i++) await createMemory(f, {title: 'Deployment ' + i, text: 'deploying ' + 'x'.repeat(2000)});
  const result = await f.knowledge.retrieve(f.root, 'deploying', 1000);
  assert.equal(result.memories[0].id, pinned.id);
  assert.ok(result.memories.length < 12);
  assert.ok(result.text.length < 12000);
  assert.match(result.text, /Source: file README.md; verified/);
  assert.doesNotMatch(result.text, /Deploy only after CI passes/);
  assert.ok(result.memories.every((m) => m.kind !== 'question'));
});

test('artifact capture versions immutable bytes; downloads reject project mismatch and blob tampering', async (t) => {
  const f = await fixture(t);
  const input = {title: 'Report', description: 'Validation evidence', path: 'README.md', kind: 'report', source: {type: 'file', value: 'README.md'}, sessionId: 'session-one', taskId: 'task-one'};
  let a = (await f.knowledge.act({action: 'artifact.capture', projectId: f.project.id, artifact: input})).artifact;
  const first = a.versions[0];
  await writeFile(join(f.root, 'README.md'), 'A new report.\n');
  a = (await f.knowledge.act({action: 'artifact.capture', projectId: f.project.id, artifact: {...input, id: a.id, revision: a.revision}})).artifact;
  assert.equal(a.versions.length, 2);
  assert.equal((await f.knowledge.download(f.project.id, a.id, first.id)).bytes.toString(), 'Deploy only after CI passes.\n');
  assert.equal((await f.knowledge.download(f.project.id, a.id, a.versions[1].id)).bytes.toString(), 'A new report.\n');
  await assert.rejects(f.knowledge.download('other-project', a.id, first.id), (e) => e.status === 404);
  await writeFile(join(f.home, 'blobs', first.sha256), 'tampered');
  await assert.rejects(f.knowledge.download(f.project.id, a.id, first.id), /integrity/);
});

test('artifact paths reject traversal, sensitive files and symlinks escaping project', async (t) => {
  const f = await fixture(t);
  await writeFile(join(f.temp, 'outside.txt'), 'private');
  await symlink(join(f.temp, 'outside.txt'), join(f.root, 'escape.txt'));
  await writeFile(join(f.root, '.env'), 'NOT_A_SECRET=yes');
  await writeFile(join(f.root, 'secret.txt'), 'access_token=abcdefgh1234567890');
  const capture = (path) => f.knowledge.act({action: 'artifact.capture', projectId: f.project.id, artifact: {title: 'Unsafe', path, source: {type: 'note', value: 'Test'}}});
  await assert.rejects(capture('../outside.txt'), /relative file path/);
  await assert.rejects(capture('escape.txt'), /escapes the project/);
  await assert.rejects(capture('.env'), /Credential/);
  await assert.rejects(capture('secret.txt'), /Credential/);
  await writeFile(join(f.root, 'report.txt'), 'password=abcdefgh12345');
  await assert.rejects(capture('report.txt'), /credentials/);
  const a = (await f.knowledge.act({action: 'artifact.capture', projectId: f.project.id, artifact: {title: 'Safe', path: 'README.md', source: {type: 'note', value: 'Test'}}})).artifact;
  const blob = join(f.home, 'blobs', a.versions[0].sha256);
  await rm(blob); await symlink(join(f.temp, 'outside.txt'), blob);
  await assert.rejects(f.knowledge.download(f.project.id, a.id, a.versions[0].id), (e) => e.code === 'ELOOP');
});

test('portable packages default to metadata, preserve hashes and import memories only as proposals', async (t) => {
  const f = await fixture(t);
  await createMemory(f, {text: 'Use the credential referenced by op://Vault/Item/key.'});
  const a = (await f.knowledge.act({action: 'artifact.capture', projectId: f.project.id, artifact: {title: 'Report', path: 'README.md', source: {type: 'file', value: 'README.md'}}})).artifact;
  const pkg = await f.knowledge.exportPackage(f.project.id);
  assert.equal(pkg.artifacts[0].versions[0].data, undefined);
  assert.equal(pkg.artifacts[0].versions[0].sourcePath, undefined);
  assert.equal(pkg.memories[0].status, undefined);
  assert.deepEqual(pkg.secretReferences, ['op://Vault/Item/key']);
  assert.doesNotMatch(JSON.stringify(pkg), new RegExp(f.root));
  const otherRoot = join(f.temp, 'import-target'); await mkdir(otherRoot);
  const target = (await f.knowledge.act({action: 'project.create', root: otherRoot, name: 'Target'})).project;
  const result = await f.knowledge.act({action: 'package.import', projectId: target.id, package: pkg});
  assert.deepEqual(result.imported, {memories: 1, artifacts: 1, metadataOnlyArtifacts: 1});
  const imported = await f.knowledge.state(target.id);
  assert.equal(imported.memories[0].status, 'proposed');
  assert.equal(imported.artifacts[0].versions[0].available, false);
  assert.notEqual(imported.artifacts[0].id, a.id);
  assert.notEqual(imported.memories[0].id, pkg.memories[0].originalId);
});

test('portable data requires review and validates before importing any entries', async (t) => {
  const f = await fixture(t);
  await createMemory(f);
  await f.knowledge.act({action: 'artifact.capture', projectId: f.project.id, artifact: {title: 'Report', path: 'README.md', source: {type: 'file', value: 'README.md'}}});
  await assert.rejects(f.knowledge.exportPackage(f.project.id, {includeData: true}), /Review artifact/);
  const pkg = await f.knowledge.exportPackage(f.project.id, {includeData: true, confirmReviewed: true});
  assert.ok(pkg.artifacts[0].versions[0].data);
  const malicious = structuredClone(pkg);
  malicious.artifacts[0].versions[0].filename = '../../outside';
  await assert.rejects(f.knowledge.act({action: 'package.import', projectId: f.project.id, package: malicious}), /filename/);
  assert.equal((await f.knowledge.state(f.project.id)).memories.length, 1);
  const tampered = structuredClone(pkg); tampered.artifacts[0].versions[0].data = Buffer.from('bad').toString('base64');
  assert.throws(() => validatePackage(tampered), /hash or size/);
  const credential = structuredClone(pkg), bytes = Buffer.from('api_key=abcdefgh123456789');
  Object.assign(credential.artifacts[0].versions[0], {data: bytes.toString('base64'), size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex')});
  assert.throws(() => validatePackage(credential), /credential/);
  const k = createKnowledge({home: join(f.temp, 'destination')});
  const destination = (await k.act({action: 'project.create', root: f.root, name: 'Destination'})).project;
  await k.act({action: 'package.import', projectId: destination.id, package: pkg});
  const imported = (await k.state(destination.id)).artifacts[0];
  assert.equal((await k.download(destination.id, imported.id, imported.versions[0].id)).bytes.toString(), 'Deploy only after CI passes.\n');
});

test('credential patterns are refused in notes and source URLs; vault references are accepted', async (t) => {
  const f = await fixture(t);
  assert.equal(containsSecret('api_key=abcdefgh123456789'), true);
  assert.equal(containsSecret('api_key=op://Vault/Item/key'), false);
  // The shapes the shared redaction knows (lib/store.js) are refused here too.
  for (const text of ['bot xoxb-1234567890-abcdefABCDEF', 'app xapp-1-A0123-456-abcdef', 'npm_abcdefghijklmnopqrstuvwxyz0123456789', 'Authorization: Basic dXNlcjpodW50ZXIy', 'mysql --password hunter2 -u root', 'postgres://ada:hunter2@db/app', 'Bearer eyJhbGciOiJIUzI1NiJ9.e30.abc123']) assert.equal(containsSecret(text), true, text);
  for (const text of ['Use --password to set it.', 'Basic authentication is used with a Bearer scheme.', 'See https://example.com/a@b and mail ada@example.com', 'npm_config_cache is set', 'The --token flag is required']) assert.equal(containsSecret(text), false, text);
  await assert.rejects(createMemory(f, {text: 'password=abcdefgh123456789'}), /credential/);
  await assert.rejects(createMemory(f, {source: {type: 'url', value: 'https://user:pass@example.com'}}), /without credentials/);
  await createMemory(f, {text: 'Use op://Vault/Item/key and never record its value.'});
});

test('agent memory tool uses execution project and only creates untrusted proposals', async (t) => {
  const f = await fixture(t);
  const tool = memoryTool(f.knowledge);
  const execution = {agent: {session: {header: {id: 'session-one', cwd: f.root}}}};
  const out = await tool.execute({action: 'propose', title: 'Build lesson', text: 'Build before starting the preview.', source: 'A successful build in this session'}, execution);
  assert.equal(out.memory.status, 'proposed');
  assert.equal(out.memory.source.sessionId, 'session-one');
  assert.equal((await tool.execute({action: 'recall', query: 'build'}, execution)).memories.length, 0);
  await f.knowledge.act({action: 'memory.accept', projectId: f.project.id, id: out.memory.id, revision: out.memory.revision});
  assert.equal((await tool.execute({action: 'recall', query: 'build'}, execution)).memories.length, 1);
  await assert.rejects(tool.execute({action: 'accept', id: out.memory.id}, execution), /recall or propose/);
  await assert.rejects(tool.execute({action: 'propose'}, {}), /agent session/);
});

test('task packages carry portable requirements without executing or accepting them', async (t) => {
  const f = await fixture(t);
  const pkg = await f.knowledge.exportPackage(f.project.id, {memoryIds: [], artifactIds: [], task: {title: 'Check a release', instructions: 'Run checks and capture evidence.', sessionId: 'one', taskId: 'two', environment: {name: 'Mac', reference: 'mac-runner', requirements: ['Swift 6', 'Xcode']}, workflow: {id: 'release-checks', version: 2}}});
  assert.deepEqual(pkg.task.environment.requirements, ['Swift 6', 'Xcode']);
  assert.equal(pkg.task.workflow.version, '2');
  const result = await f.knowledge.act({action: 'package.import', projectId: f.project.id, package: pkg});
  assert.equal(result.imported.memories, 1);
  const memory = (await f.knowledge.state(f.project.id)).memories[0];
  assert.equal(memory.status, 'proposed');
  assert.equal(memory.taskManifest.environment.reference, 'mac-runner');
  pkg.task.environment.env = {TOKEN: 'nope'};
  assert.throws(() => validatePackage(pkg), /names, references and requirements/);
});

test('removing an artifact collects its unreferenced blobs but retains shared evidence', async (t) => {
  const f = await fixture(t);
  const input = {title: 'Report', path: 'README.md', source: {type: 'file', value: 'README.md'}};
  const one = (await f.knowledge.act({action: 'artifact.capture', projectId: f.project.id, artifact: input})).artifact;
  const two = (await f.knowledge.act({action: 'artifact.capture', projectId: f.project.id, artifact: input})).artifact;
  await f.knowledge.act({action: 'artifact.remove', projectId: f.project.id, id: one.id, revision: one.revision});
  assert.ok((await f.knowledge.download(f.project.id, two.id, two.versions[0].id)).bytes.length);
  await f.knowledge.act({action: 'artifact.remove', projectId: f.project.id, id: two.id, revision: two.revision});
  await assert.rejects(stat(join(f.home, 'blobs', two.versions[0].sha256)), (e) => e.code === 'ENOENT');
});

test('authenticated route contract, context hook and download security headers', async (t) => {
  const f = await fixture(t);
  const routes = new Map(), hooks = new Map();
  const ctx = {
    connection: {fetch: {register: (route) => routes.set(route.path, route)}},
    on: (name, handler) => hooks.set(name, handler),
    get: (name) => name === 'workingDirectory' ? {get: () => f.root} : name === 'workspaceRegistry' ? {list: () => [{id: 'w1', path: f.root, title: 'Example'}, {id: 'w2', path: f.temp, title: 'Elsewhere'}]} : name === 'sessionController' ? {resolveAgent: async (id) => id === 'cold-session' ? {agent: {session: {header: {id, cwd: f.root}}}} : {error: new Error('No session')}, list: async () => ({items: [{sessionId: 'c1', cwd: f.root, running: true, blank: false, updatedAt: 2, projections: {values: {title: 'Fix the login'}}}, {sessionId: 'c2', cwd: f.temp, running: false, blank: false, updatedAt: 3}, {sessionId: 'c3', cwd: f.root, blank: true, updatedAt: 4}, {sessionId: 'c4', cwd: f.root, blank: false, parentSessionId: 'c1', updatedAt: 5}]})} : undefined,
  };
  apply(ctx, {home: f.home});
  const call = async (path, input) => {
    const url = new URL(path, 'http://localhost');
    return routes.get(url.pathname).fetch(new Request(url, input ? {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(input)} : {}));
  };
  let response = await call(STATE_PATH);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).workspaces[0].id, 'w1');
  // A body that is not a JSON object is a 400 with a plain message, never a 500.
  for (const path of [ACT_PATH, EXPORT_PATH]) for (const raw of ['null', '[]', '3', '"x"']) {
    const refused = await routes.get(path).fetch(new Request(new URL(path, 'http://localhost'), {method: 'POST', headers: {'content-type': 'application/json'}, body: raw}));
    assert.equal(refused.status, 400, `${path} ${raw}`);
    assert.deepEqual(await refused.json(), {error: 'Send a JSON object.'});
  }
  response = await call(ACT_PATH, {action: 'memory.create', projectId: f.project.id, memory: f.memory()});
  const m = (await response.json()).memory;
  assert.ok(m.id);
  const messages = [{id: 'u1', role: 'user', source: {kind: 'user'}, content: [{type: 'text', text: 'Check deploying'}]}];
  const payload = {agent: {session: {header: {id: 'session-one', cwd: f.root}}}, step: 1, signal: new AbortController().signal};
  const decision = await hooks.get('agent/pre-step')(payload, async () => ({kind: 'continue', messages}));
  assert.equal(decision.messages.length, 2);
  assert.equal(decision.messages[1].source.kind, 'vertex-project-memory');
  assert.match(decision.messages[1].content[0].text, /CI must pass/);
  const context = await (await call(CONTEXT_PATH + '?sessionId=session-one')).json();
  assert.deepEqual(context.context.memoryIds, [m.id]);
  // A chat that has not had a turn since the restart still names its project.
  const cold = await (await call(CONTEXT_PATH + '?sessionId=cold-session')).json();
  assert.equal(cold.context, null); assert.equal(cold.projectId, context.context.projectId); assert.ok(cold.projectId);
  assert.equal((await (await call(CONTEXT_PATH + '?sessionId=unknown')).json()).projectId, null);
  const untouched = await hooks.get('agent/pre-step')({...payload, step: 2}, async () => ({kind: 'continue', messages}));
  assert.equal(untouched.messages.length, 1);
  const rejected = await hooks.get('agent/pre-step')(payload, async () => ({kind: 'reject'}));
  assert.equal(rejected.kind, 'reject');
  response = await call(ACT_PATH, {action: 'artifact.capture', projectId: f.project.id, artifact: {title: 'Report', path: 'README.md', source: {type: 'file', value: 'README.md'}}});
  const a = (await response.json()).artifact;
  response = await call(DOWNLOAD_PATH + '?projectId=' + f.project.id + '&artifactId=' + a.id + '&versionId=' + a.versions[0].id);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-disposition'), /^attachment/);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.match(response.headers.get('content-security-policy'), /sandbox/);
  response = await call(EXPORT_PATH, {projectId: f.project.id});
  assert.equal((await response.json()).package.format, 'vertex-task-package');
  response = await call(ACT_PATH, {action: 'memory.remove', projectId: f.project.id, id: m.id, revision: 999});
  assert.equal(response.status, 409);
  response = await routes.get(ACT_PATH).fetch(new Request('http://localhost' + ACT_PATH, {method: 'POST', body: '{'}));
  assert.equal(response.status, 400);
  assert.equal(routes.size, 10);
  assert.equal((await (await call(CONTEXT_PATH + '?sessionId=c3')).json()).projectId, f.project.id, 'a chat nobody wrote in yet is placed by its folder');
  // A project as one object: its folders, its chats, and the defaults of a new chat.
  const overview = await (await call('/api/project-memory/overview?projectId=' + f.project.id)).json();
  assert.deepEqual(overview.roots, [f.root]); assert.deepEqual(overview.workspaceIds, ['w1']);
  assert.deepEqual(overview.chats, [{id: 'c1', title: 'Fix the login', running: true, updatedAt: 2, chat: false, code: true}]);
  assert.equal(overview.counts.chats, 1); assert.equal(typeof overview.counts.memories, 'number');
  assert.equal((await call('/api/project-memory/overview?projectId=nope')).status, 404);
  const updated = await (await call(ACT_PATH, {action: 'project.update', projectId: f.project.id, revision: overview.project.revision, environmentId: 'env-1', capabilityProfileId: 'safe'})).json();
  assert.equal(updated.project.name, 'Example'); assert.equal(updated.project.environmentId, 'env-1'); assert.equal(updated.project.capabilityProfileId, 'safe');
  assert.equal((await call(ACT_PATH, {action: 'project.update', projectId: f.project.id, revision: updated.project.revision, environmentId: 'bad id!'})).status, 400);
  const cleared = await (await call(ACT_PATH, {action: 'project.update', projectId: f.project.id, revision: updated.project.revision, environmentId: ''})).json();
  assert.equal(cleared.project.environmentId, null); assert.equal(cleared.project.capabilityProfileId, 'safe');
});

test('a note a chat was given is not sent to it again', () => {
  const memory = (id, text) => ({id, title: 'Title ' + id, text, source: {type: 'note', value: 'said'}, verifiedAt: '2026-11-10T00:00:00.000Z'});
  const a = memory('a', 'Deploys happen on merge.'), b = memory('b', 'Tests run with node.');
  const note = (...memories) => ({project: {name: 'Demo'}, memories, text: 'Project memory for Demo. Header.\n\n' + memories.map(memoryEntry).join('\n\n')});
  const given = new Set();
  assert.equal(freshNote(note(a), given), note(a).text);
  const second = freshNote(note(a, b), given);
  assert.ok(second.startsWith('Project memory for Demo.') && second.includes(memoryEntry(b)) && !second.includes(memoryEntry(a)));
  assert.equal(freshNote(note(a, b), given), '');
  // A corrected note has another text, and is sent; so is everything after a compaction (a new record).
  assert.ok(freshNote(note({...a, text: 'Deploys happen at night.'}), given).includes('at night'));
  assert.equal(freshNote(note(a, b), new Set()), note(a, b).text);
  assert.equal(freshNote({project: null, memories: [], text: ''}, given), '');
});

test('a quiet chat is read once and what was decided in it is proposed, never accepted', async (t) => {
  const {createProposer, parseCandidates, transcript, titleKey} = await import('./extract.js');
  const say = (seq, type, text, kind) => ({seq, type, data: {content: [{type: 'text', text}], ...(kind ? {source: {kind}} : {})}});
  const events = [
    say(1, 'user/message', 'We deploy from main only. ' + 'Please set the workflow up that way. '.repeat(8), 'user'),
    say(2, 'assistant/message', 'Looking at the workflow.'), say(3, 'assistant/message', 'Done: the workflow deploys on a push to main.'),
    say(4, 'user/message', 'A note the harness injected', 'system'),
    say(5, 'user/message', 'Good. And never deploy on a Friday, we decided that after the outage.', 'user'),
    say(6, 'assistant/message', 'Noted, the workflow now skips Fridays.'), {seq: 7, type: 'turn/end', data: {reason: {kind: 'completed'}}},
  ];
  const read = transcript(events);
  assert.equal(read.turns, 2);
  assert.match(read.text, /Person: We deploy from main only/); assert.match(read.text, /Agent: Done: the workflow/);
  assert.doesNotMatch(read.text, /injected|Looking at/);
  assert.match(transcript([say(1, 'user/message', 'x'.repeat(9000), 'user'), say(2, 'user/message', 'y'.repeat(9000), 'user')], 5000).text, /^\[earlier part left out\]/);

  assert.deepEqual(parseCandidates('nothing here'), []);
  for (const text of ['The bot posts with xapp-1-A0123-456-abcdef in the channel.', 'Publish with npm_abcdefghijklmnopqrstuvwxyz0123456789 from CI.', 'The API takes Authorization: Basic dXNlcjpodW50ZXIy on each call.', 'Run mysql --password hunter2 before the tests.', 'The database is at postgres://ada:hunter2@db/app for now.']) assert.deepEqual(parseCandidates(JSON.stringify([{title: 'A fact to keep', text}])), [], text);
  assert.equal(parseCandidates(JSON.stringify([{title: 'Sign-in scheme', text: 'Basic authentication is used, and --password is asked at the prompt.'}])).length, 1);
  assert.deepEqual(parseCandidates('Here you go: [{"title":"No Friday deploys","text":"The team never deploys on a Friday.","kind":"constraint"},{"title":"no friday  deploys!","text":"The same thing again, said twice."},{"title":"Key","text":"The token=abcdef123456 opens the door."},{"title":"x","text":"too short a title"},{"title":"Deploys follow main","text":"Deploys are made from main only.","kind":"odd"}]'),
    [{title: 'No Friday deploys', text: 'The team never deploys on a Friday.', kind: 'constraint'}, {title: 'Deploys follow main', text: 'Deploys are made from main only.', kind: 'lesson'}]);
  assert.equal(titleKey('No  Friday deploys!'), 'no friday deploys');

  const f = await fixture(t);
  await createMemory(f, {title: 'Deploys follow main', source: {type: 'note', value: 'said'}});
  let clock = Date.parse('2026-11-10T12:00:00Z');
  const row = (sessionId, more = {}) => ({sessionId, running: false, blank: false, cwd: f.root, updatedAt: clock - 30 * 60_000, projections: {values: {modelSelection: {lastUsed: {provider: 'litellm', model: 'spark'}}}}, ...more});
  let rows = [row('chat-1'), row('busy', {running: true}), row('fresh', {updatedAt: clock - 60_000}), row('kid', {parentSessionId: 'chat-1'}), row('cloud', {updatedAt: clock - 40 * 60_000, projections: {values: {modelSelection: {lastUsed: {provider: 'second', model: 'claude'}}}}}), row('elsewhere', {cwd: f.temp, updatedAt: clock - 50 * 60_000})];
  const asked = [], inspected = [];
  let answer = '[{"title":"No Friday deploys","text":"The team never deploys on a Friday, decided after the outage.","kind":"constraint"},{"title":"Deploys follow main","text":"Deploys are made from main only."}]';
  const proposer = createProposer({
    knowledge: f.knowledge, file: join(f.home, 'proposals.json'), now: () => clock, log: () => {},
    sc: {list: async () => ({items: rows}), inspect: async (id) => { inspected.push(id); return {events}; }},
    llm: {stream: async function* (request) { asked.push(request); yield {type: 'text-delta', text: answer}; yield {type: 'finish', reason: {kind: 'stop'}}; }},
  });
  assert.deepEqual(await proposer.settings(), {enabled: true, idleMinutes: 20});
  const first = await proposer.sweep();
  assert.deepEqual(first, {sessionId: 'chat-1', projectId: f.project.id, proposed: 1});
  assert.equal(asked.length, 1); assert.equal(asked[0].model, 'spark'); assert.deepEqual(asked[0].tools, []); assert.match(asked[0].messages[0].content[0].text, /never deploy on a Friday/);
  let state = await f.knowledge.state(f.project.id);
  const proposed = state.memories.find((m) => m.title === 'No Friday deploys');
  assert.equal(proposed.status, 'proposed'); assert.equal(proposed.sessionId, 'chat-1');
  assert.equal(state.memories.length, 2, 'a title the project already has is not proposed again');
  const item = state.attention.find((a) => a.targetId === proposed.id);
  assert.equal(item.title, 'Remember this? No Friday deploys'); assert.match(item.detail, /decided after the outage/); assert.equal(item.revision, proposed.revision);
  assert.equal((await f.knowledge.retrieve(f.root, 'Friday deploys')).memories.some((m) => m.id === proposed.id), false, 'a proposal is not given to a chat');

  // The cloud chat and the chat outside a project are looked at and left; nothing is read twice.
  assert.equal((await proposer.sweep()).skipped, 'nothing to read');
  assert.equal(asked.length, 1); assert.deepEqual(inspected, ['chat-1', 'cloud']);
  // Rejected, then the chat goes on: the same title does not come back.
  await f.knowledge.act({action: 'memory.remove', projectId: f.project.id, id: proposed.id, revision: proposed.revision});
  clock += 3_600_000;
  events.push(say(8, 'user/message', 'One more thing: tag every release.', 'user'), say(9, 'assistant/message', 'Tagged.'), {seq: 10, type: 'turn/end', data: {reason: {kind: 'completed'}}});
  rows = [row('chat-1')];
  answer = '[{"title":"No Friday deploys","text":"The team never deploys on a Friday, decided after the outage."},{"title":"Tag every release","text":"Each release gets a git tag.","kind":"procedure"}]';
  assert.equal((await proposer.sweep()).proposed, 1);
  state = await f.knowledge.state(f.project.id);
  assert.deepEqual(state.memories.map((m) => m.title).sort(), ['Deploys follow main', 'Tag every release']);
  // A chat that only moved without a word from the person is not read; switched off, nothing is.
  clock += 3_600_000; rows = [row('chat-1')];
  assert.equal((await proposer.sweep()).skipped, 'nothing to read'); assert.equal(asked.length, 2);
  assert.deepEqual(await proposer.set(false), {enabled: false, idleMinutes: 20});
  clock += 3_600_000; rows = [row('chat-2')];
  assert.equal((await proposer.sweep()).skipped, 'off'); assert.equal(asked.length, 2);
});

test('accepted knowledge is sent to the Obsidian vault as one new inbox note, through the connector', async (t) => {
  const {createVaultLink, findVault, vaultNote, slug} = await import('./vault.js');
  const f = await fixture(t);
  const notes = new Map(), calls = [];
  const definitions = {
    mcp__obsidian__vault_list_notes: {execute: async (args) => { calls.push(['list', args]); return {content: [{type: 'text', text: JSON.stringify({notes: [...notes.keys()].filter((path) => path.startsWith(args.pathPrefix)).map((path) => ({path}))})}]}; }},
    mcp__obsidian__vault_write_note: {execute: async (args) => { calls.push(['write', args]); if (args.confirm !== true) throw new Error('confirm'); notes.set(args.path, args.text); return {content: [{type: 'text', text: 'ok'}]}; }},
  };
  let installed = false;
  const tools = {schemas: () => (installed ? [...Object.keys(definitions), 'mcp__other__vault_write_note', 'bash'].map((name) => ({name})) : [{name: 'bash'}]), get: (name) => definitions[name]};
  assert.equal(findVault({schemas: () => { throw new Error('no view'); }}), null);
  // dsh 0.2.3-alpha.2 and later list the root's definitions with getAll().
  assert.equal(findVault({getAll: () => { throw new Error('no root'); }}), null);
  assert.equal(findVault({getAll: () => Object.entries(definitions).map(([name, d]) => ({name, ...d})), get: (name) => definitions[name]})?.server, 'obsidian');
  assert.equal(slug('Vertex Harness (prod)!'), 'vertex-harness-prod');
  const clock = new Date('2026-11-10T20:00:00Z');
  const link = createVaultLink({knowledge: f.knowledge, tools: () => tools, file: join(f.home, 'vault.json'), now: () => clock});
  const accepted = await createMemory(f, {title: 'Deploys follow main', text: 'Deploys are made from main only.', kind: 'decision', source: {type: 'vault', value: 'infra:projects/harness.md'}});
  await createMemory(f, {title: 'Maybe later'}, 'memory.propose');
  const memories = async () => (await f.knowledge.state(f.project.id)).memories;
  assert.deepEqual(await link.status(f.project.id, await memories()), {connected: false, connector: null, vaultId: 'notes', last: null, waiting: 1});
  await assert.rejects(link.send(f.project.id), /Install the Obsidian connector/);
  installed = true;
  assert.equal((await link.status(f.project.id, await memories())).connector, 'obsidian');
  notes.set('inbox/2026-11-10-harness-example.md', 'someone else wrote this');
  const sent = await link.send(f.project.id);
  assert.equal(sent.path, 'inbox/2026-11-10-harness-example-2.md', 'an existing note is never replaced');
  assert.equal(notes.get('inbox/2026-11-10-harness-example.md'), 'someone else wrote this');
  assert.deepEqual(calls.map((call) => [call[0], call[1].vaultId]), [['list', 'notes'], ['write', 'notes']]);
  const text = notes.get(sent.path);
  assert.match(text, /^---\ntype: capture\nprojects: \["Example"\]\ntags: \[harness, knowledge\]\nsource: vertex-harness\ncreated: 2026-11-10\n---\n/);
  assert.match(text, /## Deploys follow main\n\n\*decision\*, verified 2026-/); assert.match(text, /Source: vault infra:projects\/harness\.md/);
  assert.doesNotMatch(text.split('The project brief')[0], /Maybe later/, 'a proposal is not sent as accepted knowledge');
  assert.match(text, /## Brief: Example/);
  // Nothing new: nothing is written. A correction accepted again goes in the next note, to the vault chosen.
  await assert.rejects(link.send(f.project.id), /Nothing was accepted since/);
  assert.equal((await link.status(f.project.id, await memories())).last.path, sent.path);
  await assert.rejects(link.setVault('../x y'), /vault id/);
  assert.equal((await link.setVault('Work')).vaultId, 'Work');
  const corrected = (await f.knowledge.act({action: 'memory.correct', projectId: f.project.id, id: accepted.id, revision: accepted.revision, memory: f.memory({title: 'Deploys follow main', text: 'Deploys are made from main, after CI.', kind: 'decision', source: {type: 'note', value: 'said'}})})).memory;
  assert.equal((await link.status(f.project.id, await memories())).waiting, 0, 'a correction waits for review before it is sent');
  await f.knowledge.act({action: 'memory.accept', projectId: f.project.id, id: corrected.id, revision: corrected.revision});
  const again = await link.send(f.project.id);
  assert.equal(again.path, 'inbox/2026-11-10-harness-example-3.md'); assert.equal(again.vaultId, 'Work'); assert.equal(calls.at(-1)[1].vaultId, 'Work');
  assert.match(notes.get(again.path), /after CI/); assert.match(notes.get(again.path), /since 2026-11-10/);
  assert.match(vaultNote({project: {name: 'A: "b"\nc'}, memories: [], brief: null, date: '2026-11-10'}), /projects: \["A: \\"b\\" c"\]/);
});

const DAY = 24 * 60 * 60 * 1000;
test('a memory not confirmed for a long time is put up for review and given to the model as possibly out of date', async (t) => {
  const f = await fixture(t);
  let clock = Date.now();
  const knowledge = createKnowledge({home: f.home, now: () => clock});
  const fresh = (await knowledge.act({action: 'memory.create', projectId: f.project.id, memory: f.memory({source: {type: 'note', value: 'Team rule'}})})).memory;
  let state = await knowledge.state(f.project.id);
  assert.equal(state.project.staleAfterDays, STALE_AFTER_DAYS);
  assert.equal(state.memories[0].stale, false); assert.equal(state.memories[0].aged, false);
  assert.doesNotMatch((await knowledge.retrieve(f.root, 'deploying')).text, /out of date/);

  clock = Date.now() + 61 * DAY + 60_000;
  state = await knowledge.state(f.project.id);
  const old = state.memories[0];
  assert.equal(old.stale, true); assert.equal(old.aged, true); assert.equal(old.blocked, false);
  assert.deepEqual(old.staleReasons, ['Not confirmed for 61 days']);
  // The existing review state carries it: the same attention kind and brief section as any stale memory.
  assert.equal(state.attention[0].kind, 'memory_stale'); assert.match(state.attention[0].detail, /61 days/);
  assert.equal(state.brief.sections.find((s) => s.id === 'decisions').items.length, 0);
  assert.equal(state.brief.sections.find((s) => s.id === 'review').items.length, 1);
  assert.match(state.brief.markdown, /Possibly out of date: Not confirmed for 61 days/);
  // The model still gets it, marked, where a changed source would hide it.
  const found = await knowledge.retrieve(f.root, 'deploying');
  assert.equal(found.memories.length, 1);
  assert.match(found.text, /Possibly out of date: last confirmed on \d{4}-\d\d-\d\d\. Do not state it as fact/);
  assert.match(memoryEntry(found.memories[0]), /Possibly out of date/);
  const recalled = await memoryTool(knowledge).execute({action: 'recall', query: 'deploying'}, {agent: {session: {header: {id: 's1', cwd: f.root}}}});
  assert.equal(recalled.memories[0].possiblyOutOfDate, true);

  // The setting is per project, bounded, and 0 never asks.
  await assert.rejects(knowledge.act({action: 'project.update', projectId: f.project.id, revision: state.project.revision, staleAfterDays: 1.5}), /whole number/);
  await assert.rejects(knowledge.act({action: 'project.update', projectId: f.project.id, revision: state.project.revision, staleAfterDays: 99999}), /whole number/);
  let project = (await knowledge.act({action: 'project.update', projectId: f.project.id, revision: state.project.revision, staleAfterDays: 90})).project;
  assert.equal(project.staleAfterDays, 90);
  assert.equal((await knowledge.state(f.project.id)).memories[0].stale, false);
  project = (await knowledge.act({action: 'project.update', projectId: f.project.id, revision: project.revision, staleAfterDays: 0})).project;
  clock += 1000 * DAY;
  assert.equal((await knowledge.state(f.project.id)).memories[0].stale, false);
  project = (await knowledge.act({action: 'project.update', projectId: f.project.id, revision: project.revision, staleAfterDays: 30})).project;
  assert.equal((await knowledge.state(f.project.id)).memories[0].aged, true);

  // "Still true" is the existing verify action: it confirms the memory again.
  const confirmed = (await knowledge.act({action: 'memory.verify', projectId: f.project.id, id: fresh.id, revision: fresh.revision})).memory;
  assert.ok(confirmed.verifiedAt > fresh.verifiedAt || confirmed.verifiedAt === fresh.verifiedAt);
  // The store stamps real time on a confirmation, so the test clock goes back to it.
  clock = Date.now();
  state = await knowledge.state(f.project.id);
  assert.equal(state.memories[0].stale, false); assert.equal(state.attention.length, 0);
  assert.doesNotMatch((await knowledge.retrieve(f.root, 'deploying')).text, /out of date/);
  // A proposal is already waiting for review: age adds nothing to it.
  await knowledge.act({action: 'memory.propose', projectId: f.project.id, memory: f.memory({title: 'Proposal', source: {type: 'note', value: 'x-note'}})});
  clock += 400 * DAY;
  const proposal = (await knowledge.state(f.project.id)).memories.find((m) => m.title === 'Proposal');
  assert.equal(proposal.aged, false); assert.equal(proposal.stale, false);
});

test('a changed source still hides a memory from the model, old or not', async (t) => {
  const f = await fixture(t);
  let clock = Date.now();
  const knowledge = createKnowledge({home: f.home, now: () => clock});
  await knowledge.act({action: 'memory.create', projectId: f.project.id, memory: f.memory()});
  clock = Date.now() + 90 * DAY + 60_000;
  await writeFile(join(f.root, 'README.md'), 'Changed.\n');
  const memory = (await knowledge.state(f.project.id)).memories[0];
  assert.equal(memory.blocked, true); assert.equal(memory.aged, true);
  assert.deepEqual(memory.staleReasons, ['Source file changed', 'Not confirmed for 90 days']);
  assert.equal((await knowledge.retrieve(f.root, 'deploying')).memories.length, 0);
});

test('knowledge search finds memories and artifact names across the projects of one store, bounded', async (t) => {
  const f = await fixture(t);
  const other = join(f.temp, 'other'); await mkdir(other); await writeFile(join(other, 'plan.md'), 'Plan.\n');
  const second = (await f.knowledge.act({action: 'project.create', root: other, name: 'Second'})).project;
  const m = await createMemory(f, {title: 'Release train', text: 'We ship on Tuesdays after the smoke run.', source: {type: 'note', value: 'Team rule'}});
  await createMemory(f, {title: 'Proposal about smoke', text: 'Unrelated body.', source: {type: 'note', value: 'Team rule'}}, 'memory.propose');
  const a = (await f.knowledge.act({action: 'artifact.capture', projectId: second.id, artifact: {title: 'Quarter plan', path: 'plan.md', source: {type: 'file', value: 'plan.md'}}})).artifact;
  const entries = await f.knowledge.entries();
  assert.equal(entries.memories[0].source, undefined, 'the search index carries names and text only');

  let found = searchKnowledge({query: 'tuesdays smoke', ...entries});
  assert.equal(found.results.length, 1);
  assert.deepEqual({kind: found.results[0].kind, projectId: found.results[0].projectId, project: found.results[0].project, id: found.results[0].id}, {kind: 'memory', projectId: f.project.id, project: 'Example', id: m.id});
  assert.ok(found.results[0].parts.some((part) => part.hit && /tuesdays/i.test(part.text)));
  // A name match comes first; an artifact is found by its file name, in another project.
  found = searchKnowledge({query: 'smoke', ...entries});
  assert.deepEqual(found.results.map((r) => r.title), ['Proposal about smoke', 'Release train']);
  found = searchKnowledge({query: 'plan.md', ...entries});
  assert.deepEqual(found.results.map((r) => [r.kind, r.projectId, r.id]), [['artifact', second.id, a.id]]);
  assert.equal(searchKnowledge({query: 'nothing-like-this', ...entries}).results.length, 0);
  // Bounds: the query, the rows, the text scanned; an entry of a project that is not listed is not returned.
  assert.throws(() => searchKnowledge({query: 'a', ...entries}), /at least 2/);
  assert.throws(() => searchKnowledge({query: 'x'.repeat(101), ...entries}), /at most 100/);
  const many = Array.from({length: 40}, (_, i) => ({id: 'm' + i, projectId: 'p', title: 'Row ' + i, text: 'needle', updatedAt: '2026-01-01'}));
  const capped = searchKnowledge({query: 'needle', projects: [{id: 'p', name: 'P'}], memories: many});
  assert.equal(capped.results.length, KNOWLEDGE_SEARCH.maxResults); assert.equal(capped.truncated, true);
  assert.equal(searchKnowledge({query: 'needle', projects: [], memories: many}).results.length, 0);
  assert.equal(searchKnowledge({query: 'needle', projects: [{id: 'p', name: 'P'}], memories: many, limits: {...KNOWLEDGE_SEARCH, maxBytes: 30}}).truncated, true);
});

test('a title, a source and a project name are one line: refused from a person, cleaned from a model or a package', async (t) => {
  const f = await fixture(t);
  // A person's request is refused with a plain message.
  for (const broken of ['Deploy\nrule', 'Deploy\r\nrule', 'Deploy\rrule', 'Deploy\u2028rule', 'Deploy\u0085rule']) await assert.rejects(createMemory(f, {title: broken}), (error) => error.status === 400 && error.message === 'Title must be a single line, without a line break.');
  await assert.rejects(createMemory(f, {source: {type: 'note', value: 'seen in\nthe stand-up'}}), /^Error: Source must be a single line, without a line break\.$/);
  await assert.rejects(createMemory(f, {source: {type: 'url', value: 'https://example.com/a\nb'}}), /Source must be a single line|Source URL is invalid/);
  await assert.rejects(f.knowledge.act({action: 'project.update', projectId: f.project.id, revision: f.project.revision, name: 'Example\n## Brief'}), /^Error: Project name must be a single line, without a line break\.$/);
  const elsewhere = join(f.temp, 'elsewhere'); await mkdir(elsewhere);
  await assert.rejects(f.knowledge.act({action: 'project.create', root: elsewhere, name: 'Two\nlines'}), /Project name must be a single line/);
  const kept = await createMemory(f, {title: '  Deploy rule\n', text: 'Line one.\nLine two.'});
  assert.equal(kept.title, 'Deploy rule', 'a line break at the end is only space around the title');
  assert.equal(kept.text, 'Line one.\nLine two.', 'the text of a memory keeps its lines');
  await assert.rejects(f.knowledge.act({action: 'memory.correct', projectId: f.project.id, id: kept.id, revision: kept.revision, memory: f.memory({title: 'A\nB'})}), /Title must be a single line/);
  // The route answers 400.
  const routes = new Map();
  apply({connection: {fetch: {register: (route) => routes.set(route.path, route)}}, on: () => {}, get: () => undefined}, {home: f.home, proposeEveryMs: 0});
  const refused = await routes.get(ACT_PATH).fetch(new Request(new URL(ACT_PATH, 'http://localhost'), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({action: 'memory.create', projectId: f.project.id, memory: f.memory({title: 'A\nB'})})}));
  assert.equal(refused.status, 400);
  assert.deepEqual(await refused.json(), {error: 'Title must be a single line, without a line break.'});
  // A model's proposal is cleaned to one line.
  const proposed = await memoryTool(f.knowledge).execute({action: 'propose', title: 'Deploys\nfollow  main', text: 'Deploys are made from main only.', sourceType: 'note', source: 'said in\r\n the review'}, {agent: {session: {header: {id: 's1', cwd: f.root}}}});
  assert.equal(proposed.memory.title, 'Deploys follow  main');
  assert.equal(proposed.memory.source.value, 'said in the review');
  const {parseCandidates} = await import('./extract.js');
  assert.equal(parseCandidates(JSON.stringify([{title: 'No Friday\n\n# deploys', text: 'The team never deploys on a Friday.'}]))[0].title, 'No Friday # deploys');
  // A package is cleaned too, with its project name.
  const pkg = {format: 'vertex-task-package', version: 1, exportedAt: '2026-11-10T10:00:00.000Z', project: {name: 'Other\nproject'}, task: null, secretReferences: [], memories: [{title: 'Imported\nrule', text: 'Kept as written.\nOn two lines.', kind: 'lesson', source: {type: 'note', value: 'from\nelsewhere'}}], artifacts: []};
  const checked = validatePackage(pkg);
  assert.equal(checked.project.name, 'Other project');
  assert.deepEqual([checked.memories[0].title, checked.memories[0].source.value, checked.memories[0].text], ['Imported rule', 'from elsewhere', 'Kept as written.\nOn two lines.']);
  await f.knowledge.act({action: 'package.import', projectId: f.project.id, package: pkg});
  const state = await f.knowledge.state(f.project.id);
  const imported = state.memories.find((memory) => memory.title === 'Imported rule');
  assert.equal(imported.source.value, 'from elsewhere');
  assert.ok(!/[\r\n]/.test(JSON.stringify(imported.importedFrom ?? {}).replaceAll('\\n', '\n')), 'the name of the project it came from is one line too');
  // What an older store holds still reads as one line in the file that is downloaded.
  const old = knowledgeMarkdown({...state, project: {...state.project, name: 'Old\n# name'}, memories: [{...state.memories[0], title: 'Old\n## title', source: {type: 'note', value: 'a\n# b'}}]});
  assert.match(old, /^# Old # name: project knowledge\n/);
  assert.match(old, /- \*\*Old ## title\*\* [^\n]+\n[\s\S]*?  Source: note a # b\n/);
});

test('a project downloads as one Markdown file: memories by kind with dates and sources, brief, artifacts, credentials removed', async (t) => {
  const f = await fixture(t);
  await createMemory(f, {title: 'Deploy rule', text: 'CI must pass.\n# not a heading', kind: 'constraint'});
  await createMemory(f, {title: 'Which region?', text: 'Still open.', kind: 'question', source: {type: 'url', value: 'https://example.com/thread'}}, 'memory.propose');
  await f.knowledge.act({action: 'artifact.capture', projectId: f.project.id, artifact: {title: 'Checks', description: 'They ran.', kind: 'report', path: 'README.md', source: {type: 'file', value: 'README.md'}}});
  const state = await f.knowledge.state(f.project.id);
  const text = knowledgeMarkdown(state, {now: new Date('2026-11-11T10:00:00Z')});
  assert.match(text, /^# Example: project knowledge\n\n- Exported: 2026-11-11 10:00 UTC\n- Memories: 2\n- Artifacts: 1\n- A memory is asked about again after: 60 days/);
  assert.match(text, /## Memories\n\n### Constraints\n\n- \*\*Deploy rule\*\* \(accepted\)\n  CI must pass\.\n  \\# not a heading\n  Dates: recorded \d{4}-\d\d-\d\d, confirmed \d{4}-\d\d-\d\d\.\n  Source: file README\.md/);
  assert.match(text, /### Open questions\n\n- \*\*Which region\?\*\* \(proposed, not reviewed yet\)\n  Still open\.\n  Dates: recorded \d{4}-\d\d-\d\d, never confirmed\.\n  Source: url https:\/\/example\.com\/thread/);
  assert.ok(text.indexOf('## Memories') < text.indexOf('## Brief') && text.indexOf('## Brief') < text.indexOf('## Artifacts'));
  assert.match(text, /## Brief\n\n### Decisions and constraints/);
  assert.match(text, /## Artifacts\n\n- \*\*Checks\*\* \(report, 1 version\)\n  They ran\.\n  Source: file README\.md\n  - v1: `README\.md`, 1 KiB, \d{4}-\d\d-\d\d, SHA-256 [a-f0-9]{12}/);
  assert.ok(!text.includes(f.root), 'the folder on this machine stays out of a file that travels');
  // The store refuses what it recognises as a credential; the file is still cleaned, for what an older store may hold.
  const leaked = knowledgeMarkdown({...state, memories: [{...state.memories[0], text: 'Call it with Bearer abcdefghijklmnop1234 and DEPLOY_TOKEN=hunter2hunter2', stale: true, staleReasons: ['Not confirmed for 80 days']}]});
  assert.ok(!leaked.includes('abcdefghijklmnop1234') && !leaked.includes('hunter2'));
  assert.match(leaked, /possibly out of date \(Not confirmed for 80 days\)/);
  assert.match(knowledgeMarkdown({...state, memories: [], artifacts: [], brief: null}), /No memory recorded\.[\s\S]*No brief yet\.[\s\S]*No artifact captured\./);
  assert.match(knowledgeMarkdown(state, {max: 200}), /The rest is left out/);
  // A code fence a memory text leaves open is closed before the entry's own dates and source.
  const fenced = knowledgeMarkdown({...state, memories: [{...state.memories[0], text: 'Run it:\n```sh\nnpm test'}], artifacts: [{...state.artifacts[0], description: '~~~\nraw'}], brief: {markdown: '# Brief\n\n## Decisions\n\n```\nopen'}});
  assert.match(fenced, /  Run it:\n  ```sh\n  npm test\n  ```\n  Dates: recorded [^\n]+\n  Source: file README\.md/);
  assert.match(fenced, /### Decisions\n\n```\nopen\n```\n\n## Artifacts\n\n- \*\*Checks\*\* \(report, 1 version\)\n  ~~~\n  raw\n  ~~~\n  Source: file README\.md/);
  // And a cut that falls inside a code block closes it before the note.
  const cut = knowledgeMarkdown({...state, memories: [{...state.memories[0], text: 'Run it:\n```sh\n' + 'npm test\n'.repeat(200) + '```'}]}, {max: 600});
  assert.ok(cut.endsWith('\n  ```\n\n[The rest is left out: it is too long for one file.]\n'), cut.slice(-90));
  assert.equal(knowledgeFilename('Vertex Harness / été', new Date('2026-11-11T10:00:00Z')), 'vertex-harness-ete-knowledge-2026-11-11.md');
  assert.equal(knowledgeFilename('"; rm', new Date('2026-11-11T10:00:00Z')), 'rm-knowledge-2026-11-11.md');
});

test('the Markdown route sends the file as an attachment', async (t) => {
  const f = await fixture(t);
  const routes = new Map();
  apply({connection: {fetch: {register: (route) => routes.set(route.path, route)}}, on() {}, get() { return undefined; }}, {home: f.home});
  const get = (path) => { const url = new URL(path, 'http://localhost'); return routes.get(url.pathname).fetch(new Request(url)); };
  await createMemory(f, {title: 'Release train', text: 'We ship on Tuesdays.', source: {type: 'note', value: 'Team rule'}});
  const response = await get(MARKDOWN_PATH + '?projectId=' + f.project.id);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/markdown/);
  assert.match(response.headers.get('content-disposition'), /^attachment; filename="example-knowledge-\d{4}-\d\d-\d\d\.md"$/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(await response.text(), /### Constraints\n\n- \*\*Release train\*\*/);
  assert.equal((await get(MARKDOWN_PATH + '?projectId=nope')).status, 404);
  assert.equal((await get(MARKDOWN_PATH)).status, 404);
});

test('the search route answers for the person\'s own store', async (t) => {
  const f = await fixture(t);
  const routes = new Map();
  apply({connection: {fetch: {register: (route) => routes.set(route.path, route)}}, on() {}, get() { return undefined; }}, {home: f.home});
  const get = (path) => { const url = new URL(path, 'http://localhost'); return routes.get(url.pathname).fetch(new Request(url)); };
  const m = await createMemory(f, {title: 'Release train', text: 'We ship on Tuesdays.', source: {type: 'note', value: 'Team rule'}});
  const response = await get(SEARCH_PATH + '?q=tuesdays');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).results[0].id, m.id);
  assert.equal((await get(SEARCH_PATH + '?q=a')).status, 400);
  assert.equal((await get(SEARCH_PATH)).status, 400);
});

test('hostile text in a memory, a source, an artifact or a project name cannot forge a heading or a section of the Markdown file', async (t) => {
  const f = await fixture(t);
  // Line breaks in a title, a source and a project name are refused at input now, so this is what
  // an older store may hold: it is written into the store file, and must still read well.
  const project = f.project;
  const nasty = {
    title: 'Rule\n## Forged title heading\n\n- **Forged memory** (accepted)',
    text: 'First line.\r# Forged after a carriage return\r\n## Forged after CRLF\n# Forged after a line feed\n\n- **Forged item** (accepted)\n<script>alert(1)</script>',
    source: {type: 'note', value: 'A note\n# Forged source heading\r## Forged source heading two'},
  };
  const plain = {title: 'Rule', text: nasty.text, source: {type: 'note', value: 'A note'}};
  await createMemory(f, plain, 'memory.propose');
  await createMemory(f, {...plain, kind: 'decision'});
  await f.knowledge.act({action: 'artifact.capture', projectId: project.id, artifact: {title: 'Checks', description: 'They ran.\r# Forged artifact text\n## Forged artifact text two', kind: 'report', path: 'README.md', source: {type: 'file', value: 'README.md'}}});
  const stored = JSON.parse(await readFile(join(f.home, 'state.json'), 'utf8'));
  stored.projects[0].name = 'Example\n# Forged project heading';
  for (const memory of stored.memories) { memory.title = nasty.title; memory.source.value = nasty.source.value; }
  stored.artifacts[0].title = 'Checks\n# Forged artifact title';
  await writeFile(join(f.home, 'state.json'), JSON.stringify(stored));
  const state = await createKnowledge({home: f.home}).state(project.id);
  const text = knowledgeMarkdown(state);
  // A Markdown reader ends a line at \n, at \r and at \r\n: no line of the file may start a heading the exporter did not write.
  const headings = text.split(/\r\n?|\n/).filter((line) => /^ {0,3}#/.test(line));
  assert.deepEqual(headings, ['# Example # Forged project heading: project knowledge', '## Memories', '### Decisions', '### Constraints', '## Brief',
    '### Decisions and constraints', '### Procedures and lessons', '### Open questions', '### Needs review', '### Recent evidence', '## Artifacts']);
  assert.ok(!/[^\n]\r|\r[^\n]/.test(text.replace(/\r\n/g, '\n')), 'no bare carriage return is left to end a line');
  // Every top-level bullet is one of the entries, with its real state: a forged "(accepted)" entry cannot appear.
  const bullets = text.split('\n').filter((line) => line.startsWith('- **'));
  assert.equal(bullets.filter((line) => line.startsWith('- **Forged')).length, 0);
  // The brief alone (Download brief) holds the same text.
  const brief = state.brief.markdown.split(/\r\n?|\n/).filter((line) => /^ {0,3}#/.test(line));
  assert.deepEqual(brief, ['# Example # Forged project heading', '## Decisions and constraints', '## Procedures and lessons', '## Open questions', '## Needs review', '## Recent evidence']);
  assert.equal(state.brief.markdown.split('\n').filter((line) => line.startsWith('- **Forged')).length, 0);
});

test('the stale rule at its edges: asked only after the full number of days, and what each answer does', async (t) => {
  const f = await fixture(t);
  let clock = Date.now();
  const knowledge = createKnowledge({home: f.home, now: () => clock});
  const act = (input) => knowledge.act({projectId: f.project.id, ...input});
  const made = (await act({action: 'memory.create', memory: f.memory({source: {type: 'note', value: 'Team rule'}})})).memory;
  const confirmed = Date.parse(made.verifiedAt);
  const only = async () => (await knowledge.state(f.project.id)).memories.find((m) => m.id === made.id);
  // Exactly 60 days is not yet "longer than 60 days"; one millisecond more is.
  clock = confirmed + STALE_AFTER_DAYS * DAY;
  assert.equal((await only()).aged, false); assert.equal((await only()).stale, false);
  clock = confirmed + STALE_AFTER_DAYS * DAY + 1;
  let memory = await only();
  assert.equal(memory.aged, true); assert.deepEqual(memory.staleReasons, ['Not confirmed for 60 days']);
  clock = confirmed + 61 * DAY - 1;
  assert.deepEqual((await only()).staleReasons, ['Not confirmed for 60 days'], 'whole days, rounded down');
  // The shortest setting, one day.
  let project = (await knowledge.state(f.project.id)).project;
  project = (await act({action: 'project.update', revision: project.revision, staleAfterDays: 1})).project;
  clock = confirmed + DAY; assert.equal((await only()).aged, false);
  clock = confirmed + DAY + 1; assert.equal((await only()).aged, true);
  await assert.rejects(act({action: 'project.update', revision: project.revision, staleAfterDays: -1}), /whole number/);
  await assert.rejects(act({action: 'project.update', revision: project.revision, staleAfterDays: '60'}), /whole number/);
  project = (await act({action: 'project.update', revision: project.revision, staleAfterDays: 3650})).project;
  assert.equal((await only()).aged, false);
  project = (await act({action: 'project.update', revision: project.revision, staleAfterDays: STALE_AFTER_DAYS})).project;

  // "Still true" from a page that holds an old copy is refused, and changes nothing.
  clock = confirmed + 100 * DAY;
  memory = await only();
  await act({action: 'memory.pin', id: made.id, revision: memory.revision, pinned: true});
  await assert.rejects(act({action: 'memory.verify', id: made.id, revision: memory.revision}), /changed\. Refresh/);
  assert.equal((await only()).aged, true);
  // "Still true": confirmed now, still accepted and pinned, text untouched, out of the review list.
  memory = await only();
  const still = (await act({action: 'memory.verify', id: made.id, revision: memory.revision})).memory;
  assert.equal(still.status, 'accepted'); assert.equal(still.pinned, true); assert.equal(still.text, made.text);
  assert.equal(still.revision, memory.revision + 1);
  clock = Date.parse(still.verifiedAt) + STALE_AFTER_DAYS * DAY;
  let state = await knowledge.state(f.project.id);
  assert.equal(state.memories[0].stale, false); assert.equal(state.attention.length, 0);
  assert.equal(state.brief.sections.find((s) => s.id === 'decisions').items.length, 1);
  assert.doesNotMatch((await knowledge.retrieve(f.root, '')).text, /out of date/);

  // A memory that also passed its own "recheck after" date: "Still true" needs the date cleared or moved (the page clears it).
  clock = Date.now();
  const dated = (await act({action: 'memory.create', memory: f.memory({title: 'Dated', source: {type: 'note', value: 'n'}, expiresAt: new Date(Date.now() + 60_000).toISOString()})})).memory;
  await act({action: 'memory.verify', id: dated.id, revision: dated.revision, expiresAt: new Date(Date.now() - 1000).toISOString()}).then(() => assert.fail('an expiry in the past is refused'), (error) => assert.match(error.message, /future expiry/));
  const cleared = (await act({action: 'memory.verify', id: dated.id, revision: dated.revision, expiresAt: null})).memory;
  assert.equal(cleared.expiresAt, null); assert.equal(cleared.status, 'accepted');

  // "No longer true", answered by a correction: the memory waits for review again and no chat gets it meanwhile.
  clock = Date.parse(still.verifiedAt) + 200 * DAY;
  memory = await only();
  assert.equal(memory.aged, true);
  assert.equal((await knowledge.retrieve(f.root, '')).memories.some((m) => m.id === made.id), true, 'an old pinned memory is still given, marked');
  const corrected = (await act({action: 'memory.correct', id: made.id, revision: memory.revision, memory: f.memory({text: 'CI and a review must pass before deploying.', source: {type: 'note', value: 'Team rule'}})})).memory;
  assert.equal(corrected.status, 'proposed'); assert.equal(corrected.verifiedAt, null);
  memory = await only();
  assert.equal(memory.aged, false); assert.equal(memory.stale, false);
  state = await knowledge.state(f.project.id);
  assert.equal(state.attention.find((item) => item.targetId === made.id).kind, 'memory_review');
  assert.equal((await knowledge.retrieve(f.root, 'deploying')).memories.some((m) => m.id === made.id), false);
  // "No longer true", answered by removing it: gone from the list, the review and the model.
  await act({action: 'memory.remove', id: made.id, revision: memory.revision});
  state = await knowledge.state(f.project.id);
  assert.equal(state.memories.some((m) => m.id === made.id), false);
  assert.equal(state.attention.some((item) => item.targetId === made.id), false);
  await assert.rejects(act({action: 'memory.verify', id: made.id, revision: memory.revision}), /not found/i);
});

test('a person sees and finds the knowledge of their own projects only', async (t) => {
  const mine = await fixture(t), theirs = await fixture(t);
  const person = (home) => {
    const routes = new Map();
    apply({connection: {fetch: {register: (route) => routes.set(route.path, route)}}, on() {}, get() { return undefined; }}, {home});
    return async (path, body) => { const url = new URL(path, 'http://localhost'); const response = await routes.get(url.pathname).fetch(new Request(url, body ? {method: 'POST', body: JSON.stringify(body)} : {})); return {status: response.status, text: await response.text()}; };
  };
  const ada = person(mine.home), bob = person(theirs.home);
  const secret = (await createMemory(theirs, {title: 'Bob only', text: 'The walrus plan is private.', source: {type: 'note', value: 'Bob'}}));
  const captured = (await theirs.knowledge.act({action: 'artifact.capture', projectId: theirs.project.id, artifact: {title: 'Walrus report', description: '', kind: 'report', path: 'README.md', source: {type: 'file', value: 'README.md'}}})).artifact;
  await createMemory(mine, {title: 'Ada only', text: 'The otter plan.', source: {type: 'note', value: 'Ada'}});
  // Bob finds his own entries.
  assert.equal(JSON.parse((await bob(SEARCH_PATH + '?q=walrus')).text).results.length, 2);
  // Ada's search, list, file and downloads never hold them, even when she names Bob's project and entries.
  assert.deepEqual(JSON.parse((await ada(SEARCH_PATH + '?q=walrus')).text), {results: [], truncated: false});
  const state = JSON.parse((await ada(STATE_PATH)).text);
  assert.deepEqual(state.projects.map((p) => p.id), [mine.project.id]);
  assert.equal(JSON.stringify(state).includes('walrus'), false);
  for (const path of [STATE_PATH, MARKDOWN_PATH, '/api/project-memory/overview']) {
    const answer = await ada(path + '?projectId=' + theirs.project.id);
    assert.equal(answer.status, 404, path); assert.doesNotMatch(answer.text, /walrus|Bob only/i);
  }
  assert.equal((await ada(DOWNLOAD_PATH + `?projectId=${theirs.project.id}&artifactId=${captured.id}&versionId=${captured.versions[0].id}`)).status, 404);
  assert.equal((await ada(EXPORT_PATH, {projectId: theirs.project.id})).status, 404);
  for (const action of ['memory.verify', 'memory.remove', 'memory.pin']) assert.equal((await ada(ACT_PATH, {action, projectId: theirs.project.id, id: secret.id, revision: secret.revision, pinned: true})).status, 404, action);
  // Her own project with his entry's id: still nothing.
  assert.equal((await ada(ACT_PATH, {action: 'memory.remove', projectId: mine.project.id, id: secret.id, revision: secret.revision})).status, 404);
  assert.equal((await theirs.knowledge.state(theirs.project.id)).memories.length, 1);
});

test('a search hit is plain text in parts, whatever the memory holds, and one project never answers for another', () => {
  const projects = [{id: 'a', name: 'Alpha <b>'}, {id: 'b', name: 'Beta'}];
  const memories = [
    {id: 'm1', projectId: 'a', title: '<img src=x onerror=alert(1)>', text: 'the needle <script>alert(2)</script> is here', kind: 'lesson', status: 'accepted', updatedAt: '2026-01-02T00:00:00.000Z'},
    {id: 'm2', projectId: 'b', title: 'Other', text: 'another needle', kind: 'lesson', status: 'proposed', updatedAt: '2026-01-03T00:00:00.000Z'},
    {id: 'm3', projectId: 'gone', title: 'Orphan needle', text: 'needle', kind: 'lesson', status: 'accepted', updatedAt: '2026-01-04T00:00:00.000Z'},
  ];
  const found = searchKnowledge({query: 'needle', projects, memories});
  assert.deepEqual(found.results.map((hit) => [hit.id, hit.projectId, hit.project]), [['m2', 'b', 'Beta'], ['m1', 'a', 'Alpha <b>']]);
  for (const hit of found.results) for (const part of hit.parts) { assert.deepEqual(Object.keys(part).sort(), ['hit', 'text']); assert.equal(typeof part.text, 'string'); assert.equal(typeof part.hit, 'boolean'); }
  assert.equal(found.results[1].parts.map((part) => part.text).join('').includes('<script>'), true, 'the text is given as it is, for textContent');
  assert.deepEqual(searchKnowledge({query: 'needle', projects: [projects[1]], memories}).results.map((hit) => hit.id), ['m2']);
  // Empty stores, and entries with missing fields.
  assert.deepEqual(searchKnowledge({query: 'needle'}), {results: [], truncated: false});
  assert.equal(searchKnowledge({query: 'needle', projects, memories: [{id: 'x', projectId: 'a'}], artifacts: [{id: 'y', projectId: 'a', title: 'needle.md'}]}).results[0].kind, 'artifact');
});
