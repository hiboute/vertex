// The kit stands alone: no dependency, and no file of the kit reaches outside it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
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

const kitDir = dirname(fileURLToPath(import.meta.url));

/** What makes the kit more than plain ESM with no dependency: an empty list when it is fine. */
function kitProblems(dir = kitDir) {
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const problems = [];
  for (const key of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
    if (Object.keys(manifest[key] ?? {}).length) problems.push(`package.json has ${key}: the kit depends on nothing.`);
  }
  for (const file of manifest.files) {
    if (!existsSync(join(dir, file))) { problems.push(`${file} is listed and missing.`); continue; }
    for (const [, from] of readFileSync(join(dir, file), 'utf8').matchAll(/(?:^|\n)\s*(?:import|export)\b[^'"\n;]*?\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]/g).map((m) => [m[0], m[1] ?? m[2]])) {
      if (from.startsWith('node:')) continue;
      if (/^\.\/[\w.-]+\.js$/.test(from) && manifest.files.includes(from.slice(2))) continue;
      problems.push(`${file} imports ${from}: only node: modules and the kit's own listed files.`);
    }
  }
  for (const target of Object.values(manifest.exports)) {
    if (target !== './package.json' && !manifest.files.includes(target.slice(2))) problems.push(`exports names ${target}, which files does not list.`);
  }
  return problems;
}

test('the kit depends on nothing and imports only its own files', () => {
  assert.deepEqual(kitProblems(), []);
});

test('every name of the package is importable as a plugin imports it', async () => {
  for (const name of ['redact', 'markdown', 'store', 'search', 'runners', 'acceptance', 'schedule', 'json-store', 'evaluation', 'session-inspect', 'services', 'attest', 'gate', 'tools', 'models']) {
    assert.ok(Object.keys(await import(`@vertex-harness/kit/${name}`)).length, name);
  }
  assert.equal((await import('@vertex-harness/kit')).schedule.nextRun, kit.schedule.nextRun);
});

test('a replay is marked by its caller', async () => {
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
