// The kit is one source and stands alone: the core's old paths export the
// kit's own functions, and no file of the kit reaches outside it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { kitProblems } from '../scripts/pack-kit.mjs';
import * as kit from './index.js';
import { redact } from './redact.js';
import * as markdown from './markdown.js';
import { markdownFilename } from './markdown.js';
import * as store from './store.js';
import * as search from './search.js';
import * as runners from './runners.js';
import * as acceptance from './acceptance.js';
import * as schedule from './schedule.js';
import * as jsonStore from './json-store.js';
import * as evaluation from './evaluation.js';
import * as sessionInspect from './session-inspect.js';
import { service, COMPUTE } from './services.js';
import { toolSchemas, toolNames, canListTools } from './tools.js';

test('the kit depends on nothing and imports only its own files', () => {
  assert.deepEqual(kitProblems(), []);
});

test('the core exports the kit under its old paths: one source', async () => {
  const same = async (path, mod, except = []) => {
    const old = await import(path);
    for (const name of Object.keys(mod)) if (!except.includes(name)) assert.equal(old[name], mod[name], `${path} ${name}`);
  };
  assert.equal((await import('../lib/store.js')).redact, redact);
  await same('../lib/store.js', store);
  await same('../lib/search.js', search);
  await same('../lib/markdown.js', markdown);
  assert.equal((await import('../lib/markdown.js')).markdownFilename, markdownFilename);
  await same('../runtime-tools/runner.js', runners);
  await same('../lib/reminders.js', await import('./reminders.js'));
  await same('../lib/speech.js', await import('./speech.js'));
  await same('../lib/voice-text.js', await import('./voice-text.js'));
  await same('../compute-queue/store.js', jsonStore);
  // The core's runCase is the kit's, with the queue's background mark set.
  await same('../compute-queue/evaluation.js', evaluation, ['runCase']);
});

test('every name of the package is importable as a plugin imports it', async () => {
  for (const name of ['redact', 'markdown', 'store', 'search', 'runners', 'acceptance', 'schedule', 'json-store', 'evaluation', 'session-inspect', 'services', 'attest', 'gate', 'tools', 'models', 'reminders', 'speech', 'voice-text']) {
    assert.ok(Object.keys(await import(`@local/vertex-kit/${name}`)).length, name);
  }
  assert.equal((await import('@local/vertex-kit')).schedule.nextRun, kit.schedule.nextRun);
});

test('a replay is marked by its caller, and by the core under its old path', async () => {
  const sample = evaluation.fixture({ name: 'f', prompt: 'p', checks: [{ kind: 'contains', value: 'yes' }] });
  const variant = evaluation.candidate({ name: 'c', provider: 'x', model: 'm' });
  const seen = [];
  const llm = { async *stream(request) { seen.push(request); yield { type: 'text-delta', text: 'yes' }; yield { type: 'finish', reason: { kind: 'stop' } }; } };
  const marked = [];
  const result = await evaluation.runCase({ llm, fixture: sample, candidate: variant, mark: (request) => { marked.push(request); return request; } });
  assert.equal(result.status, 'verified');
  assert.equal(marked[0], seen[0]);
  // Without a mark the request goes out as it is.
  assert.equal((await evaluation.runCase({ llm, fixture: sample, candidate: variant })).status, 'verified');
  // The core's own path marks it for the queue: the stream admission sees it as background.
  const core = await import('../compute-queue/evaluation.js');
  const { scheduledStream } = await import('../compute-queue/scheduler-client.js');
  const calls = [];
  const client = { call: async (input) => { calls.push(input); return { id: 'l', status: 'active' }; } };
  const admit = scheduledStream({ client, home: '/nonexistent' });
  const queued = { async *stream(request) { yield* admit(request, () => llm.stream(request)); } };
  assert.equal((await core.runCase({ llm: queued, fixture: sample, candidate: variant })).status, 'verified');
  assert.equal(calls.find((c) => c.action === 'enqueue').lane, 'background');
});

test('a service that no bundle provides is undefined, not an error', () => {
  assert.equal(service({ get() { throw new Error('no such service'); } }, COMPUTE), undefined);
  assert.equal(service({}, COMPUTE), undefined);
  const compute = {};
  assert.equal(service({ get: (name) => (name === COMPUTE ? compute : null) }, COMPUTE), compute);
});

test('the tool list reads schemas() up to 0.2.3-alpha.1 and getAll() after', () => {
  const agent = { id: 'a' };
  const seen = [];
  const old = { schemas: (scope) => { seen.push(['schemas', scope]); return [{ name: 'read', description: 'Read a file', parameters: { type: 'object' } }]; } };
  const execute = async () => 'ran';
  const current = { getAll: (scope) => { seen.push(['getAll', scope]); return [{ name: 'read', description: 'Read a file', parameters: { type: 'object' }, execute }, { name: 'bare' }]; } };
  assert.deepEqual(toolSchemas(old), [{ name: 'read', description: 'Read a file', parameters: { type: 'object' } }]);
  assert.deepEqual(toolSchemas(current, agent), [{ name: 'read', description: 'Read a file', parameters: { type: 'object' } }, { name: 'bare', description: '' }]);
  assert.deepEqual(toolNames(old, agent), ['read']);
  // Omitted scope stays omitted: dsh reads the unscoped view.
  assert.deepEqual(seen, [['schemas', undefined], ['getAll', agent], ['schemas', agent]]);
  // The definitions themselves never leave: no execute.
  assert.equal('execute' in toolSchemas(current)[0], false);
  // Both present (a test double): getAll wins.
  assert.deepEqual(toolNames({ getAll: () => [{ name: 'new' }], schemas: () => [{ name: 'old' }] }), ['new']);
  assert.deepEqual(toolSchemas(undefined), []);
  assert.equal(canListTools(current) && canListTools(old), true);
  assert.equal(canListTools({}) || canListTools(null), false);
  assert.throws(() => toolSchemas({}), TypeError);
  const unavailable = Object.assign(new Error('no root'), { code: 'TOOL_REGISTRY_UNAVAILABLE' });
  assert.throws(() => toolSchemas({ getAll: () => { throw unavailable; } }), (e) => e === unavailable);
});

test('the model catalog comes from modelController on dsh 0.2.3 and from sessionController before', async () => {
  const { modelCatalog } = await import('./models.js');
  const answer = { default: { provider: 'p', model: 'm' }, routableProviders: ['p'], groups: [], failures: [] };
  assert.equal(await modelCatalog({ modelController: { catalog: async () => answer }, sessionController: {} }), answer);
  assert.equal(await modelCatalog({ sessionController: { modelCatalog: async () => answer } }), answer);
  assert.equal(await modelCatalog({}), undefined);
  await assert.rejects(modelCatalog({ sessionController: {} }), TypeError);
});
