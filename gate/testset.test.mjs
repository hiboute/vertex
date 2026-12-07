import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createTestSet, readStream, servesUpdate, worse } from './testset.mjs'
import { createComputeBroker } from './compute.mjs'

const temp = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'testset-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir }
const sse = (text, { finish = 'stop', usage = { total_tokens: 42 } } = {}) => new Response([
  ...text.match(/.{1,4}/gs).map((part) => `data: ${JSON.stringify({ choices: [{ delta: { content: part } }] })}\n\n`),
  `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: finish }] })}\n\n`,
  `data: ${JSON.stringify({ choices: [], usage })}\n\n`, 'data: [DONE]\n\n',
].join(''), { headers: { 'content-type': 'text/event-stream' } })
const env = { LITELLM_BASE_URL: 'http://litellm.test/v1', LITELLM_API_KEY: 'k' }
const spark = (over = {}) => ({ name: 'gpu-2', model: 'nemotron-3.5-super-vl', label: 'Nemotron 3.5 Super VL', routes: ['spark'], slot: { id: 'nemotron35-super-vl', kind: 'preset', repo: null }, loading: null, switching: null, ...over })
const cases = [
  { name: 'Says ok', prompt: 'Answer ok', checks: [{ kind: 'contains', value: 'ok' }] },
  { name: 'Gives JSON', prompt: 'Answer in JSON', system: 'Be exact.', checks: [{ kind: 'json-value', path: 'a', value: 1 }] },
]

test('a stream is read to its text, usage and finish; a route error is an error', async () => {
  assert.deepEqual(await readStream(sse('hello there')), { text: 'hello there', usage: { total_tokens: 42 }, finish: 'stop' })
  assert.equal((await readStream(sse('cut', { finish: 'length' }))).finish, 'length')
  await assert.rejects(readStream(new Response('data: {"error":{"message":"overloaded"}}\n\n')), /overloaded/)
})

test('cases need a name, a prompt and a check; a run scores each case and keeps what served it', async (t) => {
  const asked = []
  const set = createTestSet({
    authDir: temp(t), env, serving: async () => [spark()],
    fetchImpl: async (url, init) => { const body = JSON.parse(init.body); asked.push({ url, body, auth: init.headers.authorization }); return body.messages.at(-1).content.includes('JSON') ? sse('{"a":2}') : sse('ok then') },
  })
  assert.throws(() => set.add({ name: 'x', prompt: 'y', checks: [] }), /at least one check/)
  assert.throws(() => set.add({ name: '', prompt: 'y', checks: cases[0].checks }), /name/)
  assert.throws(() => set.start('a'), /empty/)
  for (const entry of cases) set.add(entry, 'alice')
  const score = await set.runOnce({ trigger: 'manual', who: 'alice' })
  assert.equal(asked[0].url, 'http://litellm.test/v1/chat/completions'); assert.equal(asked[0].auth, 'Bearer k'); assert.equal(asked[0].body.model, 'spark'); assert.equal(asked[0].body.tools, undefined)
  assert.deepEqual(asked[1].body.messages.map((m) => m.role), ['system', 'user'])
  assert.equal(score.total, 2); assert.equal(score.passed, 1); assert.equal(score.failed, 1); assert.equal(score.recipe, 'Nemotron 3.5 Super VL'); assert.equal(score.actualModel, 'nemotron-3.5-super-vl'); assert.equal(score.tokens, 84)
  assert.match(score.results[1].failed[0], /json-value a/)
  const view = set.view()
  assert.equal(view.cases.length, 2); assert.equal(view.cases[0].addedBy, 'alice'); assert.equal(view.scores[0].results[0].output, undefined)
  assert.equal(set.result(score.id, score.results[0].caseId).output, 'ok then')
  set.remove(view.cases[0].id); assert.equal(set.view().cases.length, 1); assert.throws(() => set.remove('nope'), /No such case/)
})

test('a failing route or a cut answer is "not judged", not a failure of the model', async (t) => {
  let n = 0
  const set = createTestSet({ authDir: temp(t), env, fetchImpl: async () => (n++ ? sse('ok', { finish: 'length' }) : new Response('down', { status: 502 })) })
  set.add(cases[0]); set.add({ ...cases[0], name: 'Again' })
  const score = await set.runOnce()
  assert.equal(score.unverified, 2); assert.equal(score.passed, 0); assert.equal(score.failed, 0); assert.match(score.results[0].error, /502/)
})

test('which Spark serves an update: by repo, by library id, by name; never while it switches', () => {
  const item = { repo: 'nvidia/Nemotron-3.5-Super-VL', model: 'abc123', to: 'f'.repeat(40) }
  assert.equal(servesUpdate(spark(), item), true)
  assert.equal(servesUpdate(spark({ model: 'other', label: 'Other', slot: { id: 'abc123', kind: 'model' } }), item), true)
  assert.equal(servesUpdate(spark({ model: 'x', label: 'y', slot: { id: 'z', kind: 'model', repo: 'nvidia/Nemotron-3.5-Super-VL' } }), item), true)
  assert.equal(servesUpdate(spark({ model: 'qwen', label: 'Qwen', slot: { id: 'qwen', kind: 'preset' } }), item), false)
  assert.equal(servesUpdate(spark({ switching: { title: 'Load' } }), item), false)
  assert.equal(servesUpdate(spark({ model: null }), item), false)
  assert.equal(worse({ passed: 6, total: 10 }, { passed: 7, total: 10 }), true); assert.equal(worse({ passed: 7, total: 10 }, { passed: 7, total: 10 }), false); assert.equal(worse({ passed: 1, total: 2 }, { passed: 5, total: 10 }), false)
})

function world(t, { answers, inside = true, canAct = true }) {
  const posts = [], events = []
  const state = { serving: [spark()], busy: 0, inside, items: [], answer: answers }
  const consoleClient = {
    canAct,
    get: async (p) => { assert.equal(p, '/api/updates'); return { window: { inside: state.inside }, items: state.items } },
    post: async (body) => {
      posts.push(body)
      if (body.action === 'stop_serving') state.serving = [spark({ model: null, label: null, routes: [], slot: null })]
      if (body.action === 'au_rollback') state.items = []
      if (body.action === 'preset') state.serving = [spark()]
      return { status: 200, data: { ok: true } }
    },
  }
  const set = createTestSet({
    authDir: temp(t), env, consoleClient, settleMs: 1, settleTries: 5, onEvent: (e) => events.push(e),
    serving: async () => state.serving, busy: async () => state.busy,
    fetchImpl: async () => sse(state.answer()),
  })
  for (let i = 0; i < 4; i++) set.add({ ...cases[0], name: `Case ${i}` })
  return { set, posts, events, state }
}
const update = { repo: 'nvidia/Nemotron-3.5-Super-VL', name: 'Nemotron 3.5 Super VL', model: 'abc', state: 'applied', to: 'a1b2c3d' + '0'.repeat(33) }

test('an update that scores worse twice is rolled back in the window: stop, put the revision back, load the recipe again', async (t) => {
  let good = true
  const w = world(t, { answers: () => (good ? 'ok' : 'no') })
  // No update yet: the weekly reference is taken in the window, once.
  assert.equal(await w.set.tick(), null); assert.equal(w.set.view().scores.length, 1); assert.equal(w.set.view().scores[0].trigger, 'baseline'); assert.equal(w.set.view().scores[0].passed, 4)
  await w.set.tick(); assert.equal(w.set.view().scores.length, 1)
  // The update is in place but people are using the harness: nothing runs.
  w.state.items = [update]; good = false; w.state.busy = 1
  assert.equal(await w.set.tick(), null); assert.equal(w.set.view().scores.length, 1)
  // Idle, outside the window: judged (two runs), rollback waits.
  w.state.busy = 0; w.state.inside = false
  const verdict = await w.set.tick()
  assert.equal(verdict.worse, true); assert.equal(w.set.view().scores.length, 3); assert.equal(w.set.view().scores[0].verdict, 'worse'); assert.equal(w.set.view().scores[0].revision, update.to)
  assert.equal(w.set.view().rollback.state, 'waiting'); assert.equal(w.posts.length, 0); assert.match(w.events[0], /scores worse[\s\S]*0 of 4[\s\S]*4 of 4 before/)
  // In the window and idle: rolled back, and the recipe is loaded again.
  w.state.inside = true; good = true
  await w.set.tick()
  assert.deepEqual(w.posts.map((b) => b.action), ['stop_serving', 'au_rollback', 'preset']); assert.equal(w.posts[1].repo, update.repo); assert.equal(w.posts[2].preset, 'nemotron35-super-vl'); assert.equal(w.posts[0].node, 'gpu-2')
  assert.equal(w.set.view().rollback.state, 'done'); assert.equal(w.set.view().scores.find((s) => s.verdict === 'worse').rollback.state, 'done')
  // Judged once: the same revision is not tested again.
  w.state.items = [update]; const before = w.set.view().scores.length; await w.set.tick(); assert.equal(w.set.view().scores.length, before)
})

test('an update that scores as well is kept; one bad run is asked again; rollback off only shows the verdict', async (t) => {
  let n = 0
  // After the reference (4 calls), the first run on the update fails every case, the second passes.
  const w = world(t, { answers: () => { n++; return n > 4 && n <= 8 ? 'no' : 'ok' } })
  await w.set.tick(); w.state.items = [update]
  const verdict = await w.set.tick()
  assert.equal(verdict.worse, false); assert.equal(w.set.view().scores[0].verdict, 'kept'); assert.equal(w.set.view().rollback, null); assert.equal(w.posts.length, 0)

  const off = world(t, { answers: () => (off.state.items.length ? 'no' : 'ok') })
  await off.set.tick(); off.set.configure({ rollback: false }); off.state.items = [update]
  assert.equal((await off.set.tick()).worse, true); await off.set.tick()
  assert.equal(off.posts.length, 0); assert.equal(off.set.view().scores[0].rollback.state, 'off')
  off.set.configure({ check: false }); assert.equal(off.set.view().settings.check, false)

  // A model started by hand has no recipe to come back to: it is never stopped.
  const hand = world(t, { answers: () => (hand.state.items.length ? 'no' : 'ok') })
  hand.state.serving = [spark({ slot: { id: 'abc', kind: 'model', repo: update.repo } })]
  await hand.set.tick(); hand.state.items = [update]; await hand.set.tick(); await hand.set.tick()
  assert.equal(hand.posts.length, 0); assert.equal(hand.set.view().rollback.state, 'waiting'); assert.match(hand.set.view().rollback.detail, /started by hand/)
  hand.state.serving = [spark({ model: null, label: null, routes: [], slot: null })]; await hand.set.tick()
  assert.deepEqual(hand.posts.map((b) => b.action), ['au_rollback']); assert.equal(hand.set.view().rollback.state, 'done')
})

test('the gate lends the test set a background slot, behind a chat, and admins add cases from their panel', async (t) => {
  const dir = temp(t), added = []
  const broker = await createComputeBroker({ storagePath: path.join(dir, 'compute.json'), capacity: 1, maxPerUser: 1, testset: { add: (entry, who) => { added.push({ entry, who }); return { id: '1', name: entry.name } } } })
  t.after(() => broker.close())
  const give = await broker.lease('spark')
  assert.equal(await broker.busy(), 1)
  await give(); assert.equal(await broker.busy(), 0)
  const call = async (user, input) => { const { VERTEX_COMPUTE_URL: url, VERTEX_COMPUTE_TOKEN: token } = broker.environmentFor(user); const r = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(input) }); return { status: r.status, data: await r.json() } }
  assert.equal((await call({ id: 2, uid: 2002, login: 'bob', role: 'member' }, { action: 'testset.add', case: cases[0] })).status, 403)
  const ok = await call({ id: 1, uid: 2001, login: 'alice', role: 'admin' }, { action: 'testset.add', case: { ...cases[0], prompt: 'p'.repeat(50_000) } })
  assert.equal(ok.status, 200); assert.equal(added[0].who, 'alice'); assert.equal(added[0].entry.prompt.length, 50_000)
})
