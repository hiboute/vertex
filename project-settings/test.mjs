import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, defaults, grant, memoryMarkdown, parseMemoryMarkdown, projectIdFromLink, short, update, view } from './index.js';

test('settings start from the defaults and change field by field', () => {
  assert.deepEqual(view(undefined), defaults());
  const s = update(undefined, {threadModel: {provider: 'litellm', model: 'spark'}, threadEffort: 'medium', repos: ['https://github.com/acme/infra.git', 'acme/infra'], paused: true}, Date.parse('2026-12-06T10:00:00Z'));
  assert.deepEqual(s.threadModel, {provider: 'litellm', model: 'spark'});
  assert.deepEqual(s.repos, ['acme/infra']);
  assert.equal(s.pausedAt, '2026-12-06T10:00:00.000Z');
  assert.equal(s.continueOnReset, true);
  assert.equal(update(s, {paused: false}).pausedAt, null);
  assert.equal(update(s, {threadModel: null}).threadModel, null);
  assert.throws(() => update(s, {repos: ['not a repo']}), /owner\/name/);
  assert.throws(() => update(s, {folders: [{deviceId: 'mac', path: '../etc'}]}), /absolute path/);
  assert.deepEqual(update(s, {folders: [{deviceId: 'mac-1', path: '~/GIT/infra'}, {deviceId: 'mac-1', path: '~/GIT/infra'}]}).computer.folders, [{deviceId: 'mac-1', path: '~/GIT/infra'}]);
});

test('debug access takes a project link and expires', () => {
  assert.equal(projectIdFromLink('https://harness.example/?panel=projects&project=abc-123-def'), 'abc-123-def');
  assert.equal(projectIdFromLink('abc-123-def'), 'abc-123-def');
  assert.throws(() => projectIdFromLink(''), /project link/);
  const now = Date.parse('2026-12-06T10:00:00Z');
  const s = grant(undefined, 'reader-1', 7, now);
  assert.equal(s.debugAccess[0].until, '2026-12-13T10:00:00.000Z');
  assert.equal(view(s, now + 8 * 86_400_000).debugAccess.length, 0);
  assert.throws(() => grant(undefined, 'reader-1', 3, now), /Pick/);
});

test('memory goes out as Markdown and comes back the same', () => {
  const md = memoryMarkdown('Infra', {pinned: [{title: 'Sparks', text: 'AI runs on the Sparks'}], files: [{title: 'Coder', text: 'coder.example.com\nsecond line', source: {type: 'note', value: 'thread'}}]});
  assert.match(md, /## Read every thread\n\n- \*\*Sparks\*\*: AI runs on the Sparks/);
  assert.deepEqual(parseMemoryMarkdown('infra-memory.md', md), [{title: 'Sparks', text: 'AI runs on the Sparks', pinned: true}, {title: 'Coder', text: 'coder.example.com\nsecond line', pinned: false}]);
  // A Claude memory folder: MEMORY.md is read by every thread, one bullet per note; another file is one note.
  const headed = memoryMarkdown('Infra', {pinned: [], files: [{title: 'Deploy', text: 'Overview\n\n## Deployment\nNever deploy before CI passes.\n\n### Steps\nOne.'}, {title: 'Other', text: 'Two.'}]});
  assert.deepEqual(parseMemoryMarkdown('infra-memory.md', headed), [{title: 'Deploy', text: 'Overview\n\n## Deployment\nNever deploy before CI passes.\n\n### Steps\nOne.', pinned: false}, {title: 'Other', text: 'Two.', pinned: false}]);
  assert.equal(parseMemoryMarkdown('MEMORY.md', '- one note\n- two\n  continued').every((n) => n.pinned), true);
  assert.deepEqual(parseMemoryMarkdown('coder.md', '---\nname: coder\ndescription: x\n---\nThe body.'), [{title: 'coder', text: 'The body.', pinned: false}]);
  // Longer than a memory holds: split in parts.
  assert.equal(parseMemoryMarkdown('long.md', 'x'.repeat(17000)).length, 3);
});

test('numbers read like the Claude app', () => {
  assert.equal(short(13_700_000_000), '13.7B');
  assert.equal(short(51_700_000), '51.7M');
  assert.equal(short(718), '718');
  assert.equal(short(273_900_000), '274M');
});

test('the routes keep settings per project and send memory requests to the project chat', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'pset-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const routes = new Map(), services = new Map(), prompts = [], acts = [];
  const project = {id: 'p1', name: 'Infra', revision: 3};
  const memories = [{id: 'm1', title: 'Sparks', text: 'GPUs', status: 'accepted', pinned: true, updatedAt: '2026-12-06T09:00:00Z'}, {id: 'm2', title: 'Coder', text: 'coder', status: 'accepted', pinned: false, updatedAt: '2026-12-05T09:00:00Z'}];
  services.set('projectKnowledge', {
    state: async (id) => (id === 'p1' ? {project, memories, artifacts: [{kind: 'knowledge'}, {kind: 'file'}]} : {project: null}),
    act: async (input) => { acts.push(input); return input.action === 'memory.create' ? {memory: {id: 'new-' + acts.length, revision: 1}} : {}; },
    exportPackage: async () => ({format: 'vertex-task-package', version: 1, memories: []}),
  });
  services.set('sessionController', {
    modelCatalog: async () => ({default: {provider: 'litellm', model: 'spark'}, groups: [{id: 'litellm', name: 'DGX Spark', models: [{id: 'spark', name: 'DGX Spark', reasoning: {efforts: {low: 'low', medium: 'medium'}}}]}]}),
    prompt: async (input) => { prompts.push(input); },
  });
  const ctx = {
    get: (name) => { if (!services.has(name)) throw new Error('missing'); return services.get(name); },
    provide: (name, value) => services.set(name, value),
    connection: {fetch: {register: ({path, fetch}) => routes.set(path, fetch)}},
  };
  apply(ctx, {statePath: join(dir, 'state.json')});
  const call = async (path, input) => {
    const response = await routes.get(path.split('?')[0])(new Request('http://x' + path, input ? {method: 'POST', body: JSON.stringify(input)} : {}));
    return {status: response.status, body: response.headers.get('content-type')?.includes('json') ? await response.json() : await response.text()};
  };
  const state = await call('/api/project-settings/state?projectId=p1');
  assert.equal(state.status, 200);
  assert.deepEqual(state.body.models[0].efforts, ['low', 'medium']);
  assert.deepEqual(state.body.memory.pinned.map((m) => m.id), ['m1']);
  assert.equal(state.body.memory.overLimit, false);
  assert.equal((await call('/api/project-settings/state?projectId=nope')).status, 404);

  const changed = await call('/api/project-settings/act', {action: 'settings.update', projectId: 'p1', coordinatorModel: {provider: 'litellm', model: 'spark'}, continueOnReset: false});
  assert.equal(changed.status, 200);
  assert.deepEqual((await services.get('projectSettings').get('p1')).coordinatorModel, {provider: 'litellm', model: 'spark'});
  assert.equal((await services.get('projectSettings').get('p2')).continueOnReset, true);

  await call('/api/project-settings/act', {action: 'debug.grant', projectId: 'p1', link: 'https://h/?project=reader-9', days: 7});
  assert.deepEqual(await services.get('projectSettings').readableBy('reader-9'), ['p1']);

  const asked = await call('/api/project-settings/act', {action: 'memory.ask', projectId: 'p1', coordinatorId: 'coord-1', text: 'Forget the Airtel note'});
  assert.equal(asked.status, 200);
  assert.equal(prompts[0].sessionId, 'coord-1');
  assert.match(prompts[0].content[0].text, /Forget the Airtel note/);

  const md = await call('/api/project-settings/memory/export?projectId=p1');
  assert.match(md.body, /## Read every thread/);
  const imported = await call('/api/project-settings/memory/import', {projectId: 'p1', filename: 'MEMORY.md', text: '- first note\n- second note'});
  assert.deepEqual([imported.body.imported, imported.body.pinned], [2, 2]);
  assert.deepEqual(acts.map((a) => a.action), ['memory.create', 'memory.pin', 'memory.create', 'memory.pin']);
});
