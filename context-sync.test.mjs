import test from 'node:test';
import assert from 'node:assert/strict';
import YAML from 'yaml';
import { STANDARD_PROVIDER, applyRoute, applyServing, applySizes, readSizes, servedName } from './context-sync.mjs';

const BASE = 'http://litellm:4000/v1';
const patch = () => YAML.parseDocument(`# the profile
- id: llm-pi-ai
  config:
    providers:
      litellm:
        displayName: DGX Spark (LiteLLM)
        baseURL: ${BASE}
        models:
          - id: spark
            name: DGX Spark
            contextWindow: 262144
            maxTokens: 32768
            input: [text, image]
            reasoningEfforts:
              off:
              low: low
      other:
        baseURL: https://example.invalid/v1
        models:
          - id: spark
            name: Untouched
- id: agent-default-model
  config:
    provider: litellm
    model: spark
`);
const models = (doc, provider = 'litellm') => doc.toJS().find((row) => row.id === 'llm-pi-ai').config.providers[provider].models;
const nemotron = { name: 'gpu-2', model: 'nvidia/Nemotron-3.5-Super-VL', label: 'Nemotron 3.5 Super VL NVFP4', routes: ['spark'], context: 131072, vision: true, loading: null };
const jev = { name: 'gpu-1', model: 'autotrust/JEV-27B-VL', label: null, routes: ['jev'], context: 131072, vision: null, loading: null };
const sizes = readSizes({ data: [{ id: 'spark', max_input_tokens: 131072, max_output_tokens: 32768 }, { id: 'jev', max_input_tokens: 65536 }] });

test('a served route is named after its recipe and Spark, and follows its vision', () => {
  const doc = patch();
  const first = applyServing(doc, BASE, [nemotron], { sizes });
  assert.equal(models(doc)[0].name, 'Nemotron 3.5 Super VL NVFP4 · gpu-2');
  assert.deepEqual(models(doc)[0].input, ['text', 'image']);
  assert.equal(first.changes.length, 1);
  assert.deepEqual(applyServing(doc, BASE, [nemotron], { sizes }).changes, [], 'a second pass writes nothing');
  // A text-only recipe: the composer must refuse images.
  applyServing(doc, BASE, [{ ...nemotron, label: 'Qwen3.8 FP4', vision: false }], { sizes });
  assert.deepEqual(models(doc)[0].input, ['text']);
  assert.equal(models(doc, 'other')[0].name, 'Untouched');
  assert.match(doc.toString(), /^# the profile/, 'comments stay');
  assert.equal(servedName(jev), 'JEV-27B-VL · gpu-1');
});

test('an unknown recipe restores image input left off by an earlier text-only one', () => {
  const doc = patch();
  applyServing(doc, BASE, [{ ...nemotron, label: 'Qwen3.8 FP4', vision: false }], { sizes });
  assert.deepEqual(models(doc)[0].input, ['text']);
  // A vision recipe whose tags the console does not tie to the slot.
  applyServing(doc, BASE, [{ ...nemotron, label: 'GLM-5.3 Flash', vision: null }], { sizes });
  assert.deepEqual(models(doc)[0].input, ['text', 'image']);
  // A profile seeded before `input` existed gets it too.
  const old = patch();
  old.contents.items[0].getIn(['config', 'providers', 'litellm', 'models']).items[0].delete('input');
  applyServing(old, BASE, [nemotron], { sizes });
  assert.deepEqual(models(old)[0].input, ['text', 'image']);
});

test('a second route is added while served and listed, then removed; nothing moves without the console', () => {
  const doc = patch();
  let state = applyServing(doc, BASE, [nemotron, jev], { sizes });
  assert.deepEqual(state.added, ['jev']);
  const added = models(doc)[1];
  assert.equal(added.id, 'jev');
  assert.equal(added.name, 'JEV-27B-VL · gpu-1');
  assert.equal(added.contextWindow, 65536);
  assert.deepEqual(added.reasoningEfforts, models(doc)[0].reasoningEfforts);
  // Console unknown: no change at all.
  for (const unknown of [[], null]) {
    const idle = applyServing(doc, BASE, unknown, { sizes, added: state.added });
    assert.deepEqual(idle, { changes: [], added: ['jev'] });
  }
  // gpu-1 stops serving: its route goes, the seeded one stays.
  state = applyServing(doc, BASE, [nemotron, { ...jev, model: null, routes: [] }], { sizes, added: state.added });
  assert.deepEqual(state.added, []);
  assert.deepEqual(models(doc).map((m) => m.id), ['spark']);
  // A route this key may not call is not offered.
  assert.deepEqual(applyServing(patch(), BASE, [nemotron, jev], { sizes: readSizes({ data: [{ id: 'spark', max_input_tokens: 1000 }] }) }).added, []);
  // A model someone added by hand under a served route's name is theirs: named, never removed.
  const manual = patch();
  manual.contents.items[0].getIn(['config', 'providers', 'litellm', 'models']).items.push(manual.createNode({ id: 'jev', name: 'Mine' }));
  applyServing(manual, BASE, [nemotron, jev], { sizes });
  assert.deepEqual(applyServing(manual, BASE, [nemotron], { sizes }).changes, []);
  assert.equal(models(manual).length, 2);
});

test('the seeded model says when nothing is loaded or what is loading', () => {
  const doc = patch();
  applyServing(doc, BASE, [{ name: 'gpu-2', model: null, label: 'GLM 5.3 Flash', routes: ['spark'], loading: { label: 'Loading weights', progress: 0.4 } }], { sizes });
  assert.equal(models(doc)[0].name, 'DGX Spark (loading GLM 5.3 Flash)');
  applyServing(doc, BASE, [{ name: 'gpu-2', model: null, routes: [], loading: null }], { sizes });
  assert.equal(models(doc)[0].name, 'DGX Spark (nothing loaded)');
  applyServing(doc, BASE, [nemotron], { sizes });
  assert.equal(models(doc)[0].name, 'Nemotron 3.5 Super VL NVFP4 · gpu-2');
});

test('sizes still follow LiteLLM', () => {
  const doc = patch();
  assert.equal(applySizes(doc, BASE, sizes).length, 1);
  assert.equal(models(doc)[0].contextWindow, 131072);
});

test('only the standard provider is kept: rows added by hand, and the old second and cloud rows, stay as they are', () => {
  const doc = YAML.parseDocument(`- id: llm-pi-ai
  config:
    providers:
      litellm:
        baseURL: ${BASE}
        models:
          - id: spark
            name: DGX Spark
            contextWindow: 262144
      second:
        displayName: Second model (cloud)
        apiKeyEnv: SECOND_MODEL_API_KEY
        baseURL: ${BASE}
        models:
          - id: claude-opus-5-5
            name: Claude Opus 5.5 · cloud
            contextWindow: 200000
            maxTokens: 16384
      cloud:
        displayName: Cloud models (LiteLLM)
        apiKeyEnv: LITELLM_API_KEY
        baseURL: ${BASE}
        models:
          - id: spark
            name: Mine
            contextWindow: 7
      mine:
        baseURL: ${BASE}
        models:
          - id: jev
            name: By hand
            contextWindow: 5
`);
  const before = doc.toJS()[0].config.providers;
  const listed = new Map([['spark', { contextWindow: 131072, maxOutput: 32768 }], ['claude-opus-5-5', { contextWindow: 1 }], ['jev', { contextWindow: 65536 }]]);
  applySizes(doc, BASE, listed, { streamIdleTimeoutMs: 1800000 });
  applyServing(doc, BASE, [nemotron, jev], { sizes: listed });
  const after = doc.toJS()[0].config.providers;
  assert.equal(after.litellm.models[0].contextWindow, 131072);
  assert.equal(after.litellm.streamIdleTimeoutMs, 1800000);
  assert.ok(after.litellm.models.some((m) => m.id === 'jev'), 'a second Spark route goes to the standard provider');
  for (const name of ['second', 'cloud', 'mine']) assert.deepEqual(after[name], before[name], `${name} untouched`);
  assert.equal(STANDARD_PROVIDER, 'litellm');
});

test("a recipe's adapter is added beside its route while the recipe is served, then removed", () => {
  const qwen = { name: 'gpu-1', model: 'Qwen/Qwen3.8-27B', label: 'Qwen3.8 27B', routes: ['spark'], context: 131072, vision: true, loading: null, adapters: [{ model: 'spark-adapter', name: 'Harness adapter' }] };
  const listed = readSizes({ data: [{ id: 'spark', max_input_tokens: 131072, max_output_tokens: 32768 }, { id: 'spark-adapter', max_input_tokens: 131072, max_output_tokens: 32768 }] });
  const doc = patch();
  let state = applyServing(doc, BASE, [qwen], { sizes: listed });
  assert.deepEqual(state.added, ['spark-adapter']);
  assert.deepEqual(models(doc).map((m) => [m.id, m.name]), [['spark', 'Qwen3.8 27B · gpu-1'], ['spark-adapter', 'Qwen3.8 27B + Harness adapter · gpu-1']]);
  assert.deepEqual(models(doc)[1].input, ['text', 'image']);
  assert.deepEqual(applyServing(doc, BASE, [qwen], { sizes: listed, added: state.added }).changes, [], 'a second pass writes nothing');
  // Another recipe, without the adapter: it goes.
  state = applyServing(doc, BASE, [{ ...nemotron, name: 'gpu-1' }], { sizes: listed, added: state.added });
  assert.deepEqual([state.added, models(doc).map((m) => m.id)], [[], ['spark']]);
  // A key that may not call it, or a recipe not serving yet: not offered.
  assert.deepEqual(applyServing(patch(), BASE, [qwen], { sizes }).added, []);
  assert.deepEqual(applyServing(patch(), BASE, [{ ...qwen, model: null, routes: [] }], { sizes: listed }).added, []);
});

test('rows whose key became a route token move to the route, whatever their name; others stay', () => {
  const doc = YAML.parseDocument(`- id: llm-pi-ai
  config:
    providers:
      litellm:
        apiKeyEnv: LITELLM_API_KEY
        baseURL: http://litellm:4000/v1
      second:
        apiKeyEnv: SECOND_MODEL_API_KEY
        baseURL: https://llm.example/v1/
      cloud:
        apiKeyEnv: SUBAGENT_API_KEY
        baseURL: http://litellm:4000/v1
      mine:
        apiKeyEnv: OPENAI_API_KEY
        baseURL: http://litellm:4000/v1
      elsewhere:
        apiKeyEnv: LITELLM_API_KEY
        baseURL: https://api.other.example/v1
`);
  const route = 'http://127.0.0.1:3090/v1';
  const changes = applyRoute(doc, route, {
    legacyBaseURLs: ['https://llm.example/v1', 'http://litellm:4000/v1'],
    routedKeys: ['LITELLM_API_KEY', 'SECOND_MODEL_API_KEY'],
  });
  const base = (name) => doc.getIn([0, 'config', 'providers', name, 'baseURL']);
  assert.equal(base('litellm'), route);
  assert.equal(base('second'), route);
  assert.equal(base('cloud'), 'http://litellm:4000/v1', 'its key was not replaced for this person');
  assert.equal(base('mine'), 'http://litellm:4000/v1', 'a key of their own');
  assert.equal(base('elsewhere'), 'https://api.other.example/v1', 'not a LiteLLM address');
  assert.equal(changes.length, 2);
  assert.deepEqual(applyRoute(doc, route, { legacyBaseURLs: ['http://litellm:4000/v1'], routedKeys: [] }), []);
});
