// The Spark Console as the harness reads it (gate/spark-console.mjs): what its two answers say of
// each Spark, in the shape the scheduler and the model picker read (compute-queue/identity.js), and
// the client's own words when the console cannot be read. The client and the check in front of a
// stand-in console: gate/declared-gate.test.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { modelIdentity, placementFor } from '../compute-queue/identity.js'
import http from 'node:http'
import { CONSOLE_ENV, CORE_CHECK_ID, consoleCheck, createConsole, createConsoleSource, createCoreConsole, summarize } from './spark-console.mjs'

const cluster = {
  ts: 1_800_000_000,
  nodes: [
    {
      node: 'gpu-1', ok: true, controller: true,
      gpu: { util_pct: 96, temp_c: 63, power_w: 50.4 },
      memory: { total_bytes: 130e9, used_bytes: 109e9, swap_used_bytes: 7e9 },
      containers: [{ name: 'vllm-eugr', role: 'vllm', engine: { load: null } }],
      vllm: [
        { up: true, models: [{ id: 'spark', max_model_len: 131072 }, { id: 'autotrust/JEV-27B-VL', max_model_len: 131072 }], gen_tokens_per_s: 41.47, prompt_tokens_per_s: 478.97, requests_running: 1, requests_waiting: 0 },
        { up: false },
      ],
    },
    {
      node: 'gpu-2', ok: true,
      gpu: { util_pct: 0 }, memory: { total_bytes: 130e9, used_bytes: 20e9 },
      containers: [{ name: 'vllm-x', role: 'vllm', engine: { load: { label: 'Loading weights', progress: 0.4 } } }],
      vllm: [{ up: false }],
    },
  ],
}
const control = {
  head: 'gpu-1', nodes: ['gpu-1', 'gpu-2'], busy: false, busy_nodes: ['gpu-2'],
  slots: { 'gpu-1': { kind: 'preset', id: 'jev-27b-vl', repo: 'autotrust/JEV-27B-VL', label: 'JEV', nodes: ['gpu-1'], started: 1 } },
  routes: { routes: [{ name: 'spark', node: 'gpu-2' }, { name: 'jev', node: 'gpu-1' }] },
  presets: [
    { id: 'jev-27b-vl', label: 'JEV', nodes: ['gpu-1'], runs_on: ['gpu-1', 'gpu-2'], tags: ['vision'], adapters: [{ model: 'spark-adapter', name: 'Harness adapter', repo: 'org/lora' }, { model: 'Not A Model' }], kind: 'model', available: true, route: 'jev', hidden: false },
    { id: 'dsv41', label: 'DeepSeek', nodes: ['gpu-1', 'gpu-2'], tags: ['redteam'], kind: 'model', route: 'spark' },
    { id: 'secret', label: 'Hidden', nodes: ['gpu-1'], kind: 'model', hidden: true },
    { id: 'stt', label: 'Speech', nodes: ['gpu-1'], kind: 'service' },
  ],
  library: [{ id: 'm1', name: 'Qwen3-8B', quant: 'BF16', size: 16e9, on: { 'gpu-1': {}, 'gpu-2': { partial: true } } }, { id: 'm2', name: 'Half', on: { 'gpu-2': { partial: true } } }],
  jobs: [{ id: 'old1', title: 'Old', nodes: ['gpu-1'], state: 'done', log: ['a', 'b', 'c', 'd'] }, { id: 'run1', kind: 'preset', title: 'Load DeepSeek', nodes: ['gpu-2'], state: 'running', phase: 'drain', progress: 0.4, cancellable: true }],
}

test('both answers of the console, reduced: each Spark with its slot, routes, engine, load and switch', () => {
  const s = summarize(cluster, control)
  assert.deepEqual([s.ts, s.head, s.busy, s.routeNames], [1_800_000_000, 'gpu-1', false, ['spark', 'jev']])
  const [one, two] = s.sparks
  assert.deepEqual([one.name, one.ok, one.controller, one.routes, one.busy, one.loading, one.switching], ['gpu-1', true, true, ['jev'], false, null, null])
  assert.deepEqual(one.slot, { id: 'jev-27b-vl', kind: 'preset', repo: 'autotrust/JEV-27B-VL', label: 'JEV', nodes: ['gpu-1'], started: 1, shared: false, tags: ['vision'], adapters: [{ model: 'spark-adapter', name: 'Harness adapter' }] })
  assert.deepEqual(one.engine, { model: 'autotrust/JEV-27B-VL', context: 131072, genRate: 41.5, promptRate: 479, running: 1, waiting: 0, kv: null })
  assert.deepEqual([two.name, two.engine, two.slot, two.routes, two.busy], ['gpu-2', null, null, ['spark'], true])
  assert.deepEqual([two.loading, two.switching], [{ label: 'Loading weights', progress: 0.4 }, { title: 'Load DeepSeek', phase: 'drain' }])
  assert.deepEqual(s.presets.map((p) => [p.id, p.both]), [['jev-27b-vl', false], ['dsv41', true]])
  assert.deepEqual(s.models, [{ id: 'm1', name: 'Qwen3-8B', quant: 'BF16', size: 16e9, on: ['gpu-1'] }])
  assert.deepEqual(s.jobs.map((j) => [j.id, j.tail]), [['run1', []], ['old1', ['b', 'c', 'd']]])
  // A two-Spark slot shows on both; a slot whose id is no recipe's finds its tags by the route it answers on.
  const shared = summarize(cluster, { ...control, slots: { 'gpu-1': { id: 'x/launched', label: 'other', nodes: ['gpu-2', 'gpu-1'] } } })
  assert.deepEqual(shared.sparks.map((x) => [x.slot.shared, x.slot.tags, x.slot.adapters]), [[true, null, []], [true, ['redteam'], []]])
  // Nothing known is nothing listed, never a throw.
  assert.deepEqual(summarize(null, null).sparks, [])
  assert.deepEqual(summarize({ nodes: [{ node: 'gpu-1', ok: false }] }, {}).sparks.map((x) => [x.name, x.ok, x.engine]), [['gpu-1', false, null]])
})

test('a source feeds the scheduler and the model picker: what serves a route, and the Spark that is switching', async () => {
  const answers = { '/api/cluster': cluster, '/api/control': control }
  const asked = []
  const fetchImpl = async (url, init) => { asked.push([init.method ?? 'GET', url, init.headers.authorization, init.headers['cf-access-client-id']]); return Response.json(answers[new URL(url).pathname]) }
  let base = 'https://console.example/'
  const source = createConsoleSource({ values: () => ({ base, token: 'tok', accessId: 'id', accessSecret: '' }), fetchImpl })
  const identity = modelIdentity({}, { source: () => source.serving })
  const serving = await identity.serving()
  assert.deepEqual(asked.sort(), [['GET', 'https://console.example/api/cluster', 'Bearer tok', undefined], ['GET', 'https://console.example/api/control', 'Bearer tok', undefined]])
  assert.deepEqual(serving.map((x) => [x.name, x.model, x.routes, x.label, x.vision, x.context]), [['gpu-1', 'autotrust/JEV-27B-VL', ['jev'], 'JEV', true, 131072], ['gpu-2', null, ['spark'], null, null, null]])
  // The recipe's adapters reach the model picker (context-sync.mjs) and the Adapter chip.
  assert.deepEqual(serving.map((x) => x.adapters), [[{ model: 'spark-adapter', name: 'Harness adapter' }], []])
  assert.deepEqual(placementFor(serving, { provider: 'litellm', model: 'jev' }), { key: 'gpu-1', paused: false })
  assert.deepEqual(placementFor(serving, { provider: 'litellm', model: 'spark' }), { key: 'gpu-2', paused: true, reason: 'Waiting for gpu-2 to finish switching models (Load DeepSeek)' })
  const { identityObservedAt, ...known } = await identity({ provider: 'litellm', model: 'jev' })
  assert.deepEqual(known, { actualModel: 'autotrust/JEV-27B-VL', recipe: 'jev-27b-vl', identitySource: 'spark-console' })
  assert.equal(typeof identityObservedAt, 'number')
  // The adapter is the Spark of its recipe, and a cloud model of the same LiteLLM is no Spark's:
  // a chat switched to it never reads "gpu-2 is loading the model" nor waits for that switch.
  assert.equal((await identity({ provider: 'litellm', model: 'spark-adapter' })).actualModel, 'autotrust/JEV-27B-VL')
  assert.equal((await identity.live({ provider: 'litellm', model: 'spark' })).loading.label, 'Loading weights')
  assert.equal(await identity.live({ provider: 'litellm', model: 'claude-platform/claude-sonnet-5-5' }), null)
  assert.deepEqual(placementFor(serving, { provider: 'litellm', model: 'claude-platform/claude-sonnet-5-5' }), { key: 'cloud', paused: false })
  // Without an address there is no client, and a read knows nothing.
  base = ''
  assert.deepEqual([source.console(), await source.serving.read()], [null, null])
  assert.deepEqual(await source.checks[0].run(), { state: 'off', says: 'The Sparks panel is not set up, so nobody sees it.', todo: 'To turn it on, set SPARK_CONSOLE_URL (and its token) in the server environment (.env).' })
})

test('the client reads no variable by itself, and says what stands between the harness and the console', async () => {
  const saved = process.env.SPARK_CONSOLE_URL
  process.env.SPARK_CONSOLE_URL = 'https://from-env.example'
  const seen = []
  try {
    const none = createConsole({ fetchImpl: async (url) => { seen.push(url); return Response.json({}) } })
    await none.get('/api/cluster')
    assert.deepEqual([seen, none.canAct], [['/api/cluster'], false])
  } finally { if (saved === undefined) delete process.env.SPARK_CONSOLE_URL; else process.env.SPARK_CONSOLE_URL = saved }
  const page = createConsole({ base: 'https://c.example', fetchImpl: async () => new Response('<html>x.cloudflareaccess.com</html>', { status: 200 }) })
  await assert.rejects(page.get('/api/cluster'), /answered 200 on \/api\/cluster: Cloudflare Access did not let the harness through\./)
  const refusing = createConsole({ base: 'https://c.example', token: 't', fetchImpl: async () => Response.json({ error: 'not allowed' }, { status: 403 }) })
  await assert.rejects(refusing.get('/api/control'), /^Error: not allowed$/)
  assert.deepEqual(await refusing.post({ action: 'refresh' }), { status: 403, data: { error: 'not allowed' } })
  const check = consoleCheck(() => null, { id: 'p', names: { url: 'X_URL' }, off: () => 'Off for a reason of its own.' })
  assert.deepEqual([check.id, await check.run()], ['p', { state: 'off', says: 'Off for a reason of its own.' }])
})

test('the harness reads the console with its own variables: what serves, the rollback client, the check, the admins\' link', async (t) => {
  const seen = []
  const server = http.createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, authorization: req.headers.authorization, id: req.headers['cf-access-client-id'], secret: req.headers['cf-access-client-secret'] })
    const send = (v, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)) }
    if (req.url === '/api/cluster') return send(cluster)
    if (req.url === '/api/control' && req.method === 'GET') return send(control)
    if (req.url === '/api/control') return send({ ok: true, job: 'j1' }, 202)
    send({ error: 'nothing here' }, 404)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const url = `http://127.0.0.1:${server.address().port}`
  const env = {}
  const core = createCoreConsole({ env })
  assert.deepEqual(CONSOLE_ENV, { url: 'SPARK_CONSOLE_URL', token: 'SPARK_CONSOLE_TOKEN', accessId: 'SPARK_CONSOLE_ACCESS_ID', accessSecret: 'SPARK_CONSOLE_ACCESS_SECRET' })
  assert.deepEqual(core.secrets, ['SPARK_CONSOLE_TOKEN', 'SPARK_CONSOLE_ACCESS_ID', 'SPARK_CONSOLE_ACCESS_SECRET'])
  // Not set up: nothing to ask, no link, the check says off, and the console sees nothing.
  assert.deepEqual([core.console(), core.serving(), core.link({ role: 'admin' })], [null, null, null])
  assert.deepEqual(core.checks(), [])
  const unknown = modelIdentity({}, { source: () => core.serving() })
  assert.deepEqual(await unknown({ provider: 'litellm', model: 'spark' }), { actualModel: null, recipe: null, identitySource: 'unavailable' })
  // Set up, read at each call: the variables of the deployment, trimmed, and the Access token sent whole.
  Object.assign(env, { SPARK_CONSOLE_URL: ` ${url}/ `, SPARK_CONSOLE_TOKEN: 'tok', SPARK_CONSOLE_ACCESS_ID: 'id-1', SPARK_CONSOLE_ACCESS_SECRET: 'secret-1' })
  const state = await core.serving().read()
  assert.deepEqual(state, summarize(cluster, control))
  const identity = modelIdentity(env, { source: () => core.serving() })
  assert.equal((await identity({ provider: 'litellm', model: 'spark' })).identitySource, 'spark-console')
  assert.deepEqual(await core.console().post({ action: 'update_rollback', repo: 'a/b', revision: 'r' }), { status: 202, data: { ok: true, job: 'j1' } })
  assert.equal(core.console().canAct, true)
  assert.deepEqual(seen.map((s) => [s.method, s.url, s.authorization, s.id, s.secret]).slice(0, 2).sort(), [['GET', '/api/cluster', 'Bearer tok', 'id-1', 'secret-1'], ['GET', '/api/control', 'Bearer tok', 'id-1', 'secret-1']])
  assert.deepEqual([CORE_CHECK_ID, core.checks()[0].id, (await core.checks()[0].run()).state], ['sparks', 'sparks', 'ok'])
  // The link: admins only, an http(s) address only.
  assert.deepEqual([core.link({ role: 'admin' }), core.link({ role: 'member' }), core.link(null)], [`${url}/`, null, null])
  env.SPARK_CONSOLE_URL = 'javascript:alert(1)'
  assert.equal(core.link({ role: 'admin' }), null)
  // Without its token the harness reads and cannot roll back.
  env.SPARK_CONSOLE_URL = url
  env.SPARK_CONSOLE_TOKEN = ''
  assert.equal(core.console().canAct, false)
  assert.equal((await core.checks()[0].run()).todo, 'To switch models from the harness, set SPARK_CONSOLE_TOKEN in the server environment (.env).')
})
