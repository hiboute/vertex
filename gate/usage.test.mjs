import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { createUsage, measure, modelsOf, dayBars, CSV_COLUMNS, USAGE_BODY } from './usage.mjs'
import { createComputeBroker } from './compute.mjs'

const DAY = 86_400_000
const request = (over = {}) => ({ status: 'done', sessionId: 's1', lane: 'interactive', model: 'spark', queuedAt: 1000, startedAt: 3000, finishedAt: 10_000, usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 900 }, ...over })

test('a request is measured: tokens read include the reused ones, waiting and model time apart', () => {
  assert.deepEqual(measure(request()), { calls: 1, failed: 0, input: 1000, output: 20, cached: 900, cacheWrite: 0, waitMs: 2000, modelMs: 7000, cloud: 0 })
  assert.deepEqual(measure({ status: 'cancelled', queuedAt: 5, finishedAt: 9 }), { calls: 1, failed: 1, input: 0, output: 0, cached: 0, cacheWrite: 0, waitMs: 4, modelMs: 0, cloud: 0 })
  assert.equal(measure(request({ usage: { inputTokens: 10, cacheWriteTokens: 50 } })).cacheWrite, 50)
  // The sub-agents' cloud models count like the second model.
  assert.equal(measure(request({ provider: 'cloud', model: 'claude-sonnet-5-5' })).cloud, 1020)
  assert.equal(measure(request({ provider: 'second' })).cloud, 1020)
})

test('totals per person, per day and per chat; a person only reads their own', () => {
  let clock = Date.parse('2026-11-10T12:00:00Z')
  const usage = createUsage({ now: () => clock })
  usage.record('alice', request({ finishedAt: clock }))
  usage.record('alice', request({ finishedAt: clock, sessionId: 's2', lane: 'background', usage: { inputTokens: 10, outputTokens: 5 } }))
  usage.record('bob', request({ finishedAt: clock - DAY, status: 'failed' }))
  usage.record('', request())
  const all = usage.report({ days: 7 })
  assert.equal(all.days.length, 7)
  assert.equal(all.to, '2026-11-10')
  assert.deepEqual(all.people.map((p) => p.login), ['alice', 'bob'])
  assert.equal(all.total.calls, 3)
  assert.equal(all.total.failed, 1)
  const alice = all.people[0]
  assert.equal(alice.total.input, 1010)
  assert.equal(alice.perDay.at(-1), 1010 + 25)
  assert.deepEqual(alice.sessions.map((s) => [s.id, s.lane, s.calls]), [['s1', 'interactive', 1], ['s2', 'background', 1]])
  assert.equal(all.people[1].perDay.at(-2), 1020)
  const own = usage.report({ days: 7, login: 'bob' })
  assert.deepEqual(own.people.map((p) => p.login), ['bob'])
  // Old days leave the file.
  clock += 200 * DAY
  usage.record('alice', request({ finishedAt: clock }))
  assert.equal(usage.report({ days: 120 }).total.calls, 1)
})

test('the count survives a restart and the broker counts each finished request once, under the login', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const usage = createUsage({ authDir: dir, saveMs: 1 })
  const broker = await createComputeBroker({ onFinish: (login, r) => usage.record(login, r) })
  t.after(() => broker.close())
  const env = broker.environmentFor({ id: 7, login: 'alice' })
  const call = async (body) => (await fetch(env.VERTEX_COMPUTE_URL, { method: 'POST', headers: { authorization: `Bearer ${env.VERTEX_COMPUTE_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()
  const lease = await call({ action: 'enqueue', lane: 'interactive', provider: 'litellm', model: 'spark', sessionId: 'chat-1' })
  assert.equal(lease.status, 'active')
  const finish = { action: 'finish', id: lease.id, status: 'done', usage: { inputTokens: 50, outputTokens: 7 } }
  await call(finish)
  await call(finish)
  const report = usage.report({ days: 1 })
  assert.equal(report.people[0].login, 'alice')
  assert.equal(report.total.calls, 1)
  assert.equal(report.total.input, 50)
  usage.close()
  assert.equal(createUsage({ authDir: dir }).report({ days: 1 }).total.output, 7)
  assert.equal(fs.statSync(path.join(dir, 'usage.json')).mode & 0o777, 0o600)
})

test('the second model has a budget per person and day, counted in tokens', async (t) => {
  const usage = createUsage({})
  const broker = await createComputeBroker({
    onFinish: (login, r) => usage.record(login, r),
    second: { model: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', route: 'spark', dailyTokens: 100, used: (login) => usage.cloudToday(login) },
  })
  t.after(() => broker.close())
  const caller = (user) => {
    const env = broker.environmentFor(user)
    return async (body) => { const r = await fetch(env.VERTEX_COMPUTE_URL, { method: 'POST', headers: { authorization: `Bearer ${env.VERTEX_COMPUTE_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) } }
  }
  const alice = caller({ id: 7, login: 'alice' }), bob = caller({ id: 8, login: 'bob' })
  const cloud = { action: 'enqueue', lane: 'interactive', provider: 'second', model: 'claude-sonnet-5-5', sessionId: 'chat-1' }
  const lease = await alice(cloud)
  assert.equal(lease.status, 'active')
  assert.deepEqual((await alice({ action: 'wait', sessionId: 'chat-1' })).second, { model: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', dailyTokens: 100, used: 0, spent: false, sparksUp: null })
  await alice({ action: 'finish', id: lease.id, status: 'done', usage: { inputTokens: 90, outputTokens: 20 } })
  assert.equal(usage.cloudToday('alice'), 110)
  // Used up: the next request to the second model is refused, the Spark is not.
  const refused = await alice(cloud)
  assert.equal(refused.status, 429)
  assert.match(refused.error, /budget for Claude Sonnet 5\.5 is used/)
  assert.equal((await alice({ ...cloud, provider: 'litellm', model: 'spark' })).status, 'active')
  assert.equal((await bob(cloud)).status, 'active')
  const idle = await alice({ action: 'wait', sessionId: 'none' })
  assert.equal(idle.second.spent, true)
  // The usage report says how much went to the cloud.
  assert.equal(usage.report({ days: 1, login: 'alice' }).total.cloud, 110)
})

test('tokens per day and per model, for one person and for everyone', () => {
  const clock = Date.parse('2026-11-10T12:00:00Z')
  const usage = createUsage({ now: () => clock })
  const tokens = (input, output) => ({ inputTokens: input, outputTokens: output })
  usage.record('alice', request({ finishedAt: clock, usage: tokens(100, 20) }))
  usage.record('alice', request({ finishedAt: clock, model: 'claude-opus-5-5', usage: tokens(40, 10) }))
  usage.record('alice', request({ finishedAt: clock - DAY, usage: tokens(7, 3) }))
  usage.record('bob', request({ finishedAt: clock - 2 * DAY, model: undefined, usage: tokens(1, 1) }))
  const all = usage.report({ days: 3 })
  assert.deepEqual(all.days, ['2026-11-08', '2026-11-09', '2026-11-10'])
  assert.deepEqual(all.perDay, [2, 10, 170])
  assert.deepEqual(all.models.map((m) => [m.model, m.input, m.output, m.calls, m.perDay]), [
    ['spark', 107, 23, 2, [0, 10, 120]],
    ['claude-opus-5-5', 40, 10, 1, [0, 0, 50]],
    ['', 1, 1, 1, [2, 0, 0]],
  ])
  const own = usage.report({ days: 3, login: 'alice' })
  assert.deepEqual(own.perDay, [0, 10, 170])
  assert.deepEqual(own.models.map((m) => m.model), ['spark', 'claude-opus-5-5'])
  assert.deepEqual(own.people[0].models.map((m) => [m.model, m.perDay]), [['spark', [0, 10, 120]], ['claude-opus-5-5', [0, 0, 50]]])
  // The per-model numbers of a day add up to that day's total.
  assert.equal(all.models.reduce((sum, m) => sum + m.input + m.output, 0), all.total.input + all.total.output)
})

test('a day stored before models were counted is split by the model of its chats', () => {
  const old = { total: { calls: 3, input: 30, output: 6 }, sessions: { a: { calls: 2, input: 20, output: 4, model: 'spark', lane: 'interactive' }, b: { calls: 1, input: 10, output: 2, model: null, lane: null } } }
  assert.deepEqual(modelsOf(old), { spark: { calls: 2, input: 20, output: 4 }, '': { calls: 1, input: 10, output: 2 } })
  // The day of the update: what was counted before has no model name.
  const mixed = { ...old, models: { spark: { calls: 1, input: 5, output: 1 } } }
  assert.deepEqual(modelsOf(mixed), { spark: { calls: 1, input: 5, output: 1 }, '': { calls: 2, input: 25, output: 5 } })
  assert.deepEqual(modelsOf(undefined), {})
  assert.deepEqual(modelsOf({ total: {}, models: { x: { input: 'many', output: -4, calls: NaN } } }), { x: { calls: 0, input: 0, output: 0 } })
})

test('many model names in one day end under one key', () => {
  const clock = Date.parse('2026-11-10T12:00:00Z')
  const usage = createUsage({ now: () => clock })
  for (let i = 0; i < 40; i++) usage.record('alice', request({ finishedAt: clock, model: `m${i}` }))
  const models = usage.report({ days: 1 }).models
  assert.equal(models.length, 21)
  assert.equal(models[0].model, '')
  assert.equal(models[0].calls, 20)
})

test('the CSV has one line per day, person and model, and a person gets only their own', () => {
  const clock = Date.parse('2026-11-10T12:00:00Z')
  const usage = createUsage({ now: () => clock })
  usage.record('alice', request({ finishedAt: clock - DAY, usage: { inputTokens: 7, outputTokens: 3 } }))
  usage.record('alice', request({ finishedAt: clock, model: '=HYPERLINK("x")', usage: { inputTokens: 1, outputTokens: 2 } }))
  usage.record('bob', request({ finishedAt: clock, model: 'a,b', usage: { inputTokens: 5, outputTokens: 5 } }))
  usage.record('bob', request({ finishedAt: clock - 40 * DAY }))
  const file = [...usage.csv({ days: 30 })].join('')
  assert.equal(file, '﻿' + [
    CSV_COLUMNS.join(','),
    '2026-11-09,alice,spark,7,3,1',
    `2026-11-10,alice,"'=HYPERLINK(""x"")",1,2,1`,
    '2026-11-10,bob,"a,b",5,5,1',
    '',
  ].join('\r\n'))
  const own = [...usage.csv({ days: 30, login: 'bob' })].join('')
  assert.ok(!own.includes('alice'))
  assert.equal(own.split('\r\n').length, 3)
  assert.equal(usage.csvName({ days: 30 }), 'usage-2026-10-12-to-2026-11-10.csv')
  assert.equal(usage.csvName({ days: 100000 }), 'usage-2026-07-14-to-2026-11-10.csv')
})

test('the day chart draws one bar per day with tokens, on a shared scale', () => {
  const svg = dayBars([0, 500, 1000], ['2026-11-08', '2026-11-09', '2026-11-10'], { label: 'spark <b>', top: 2000 })
  assert.equal(svg.match(/<rect /g).length, 2)
  assert.match(svg, /<title>2026-11-09: 500 tokens<\/title>/)
  assert.match(svg, /<title>2026-11-10: 1\.0 k tokens<\/title>/)
  assert.match(svg, /aria-label="spark &#60;b&#62;"/)
  const heights = [...svg.matchAll(/ height="([\d.]+)" rx/g)].map((m) => Number(m[1]))
  assert.deepEqual(heights, [13, 26])
  // Nothing to draw is still a chart, and bad values draw nothing.
  assert.equal(dayBars([], [], {}).match(/<rect /g), null)
  assert.equal(dayBars([NaN, -5, 'x', Infinity], ['a', 'b', 'c', 'd']).match(/<rect /g), null)
  assert.match(dayBars([3], ['"><script>'], {}), /<title>&#34;&#62;&#60;script&#62;: 3 tokens/)
  // It runs in the page from its own source.
  const inPage = vm.runInNewContext(`(${dayBars.toString()})`)
  assert.equal(inPage([1, 2], ['a', 'b'], {}), dayBars([1, 2], ['a', 'b'], {}))
})

test('the Usage page script parses, links the CSV and has no em dash', () => {
  const script = USAGE_BODY.match(/<script>([\s\S]*)<\/script>/)[1]
  assert.doesNotThrow(() => new vm.Script(script))
  assert.match(USAGE_BODY, /href="\/__harness\/api\/usage\/export\?days=30"/)
  assert.ok(!USAGE_BODY.includes(String.fromCharCode(0x2014)))
})

test('activity of the last seven days: chats and tokens per person', () => {
  const clock = Date.parse('2026-11-10T12:00:00Z')
  const usage = createUsage({ now: () => clock })
  const tokens = { inputTokens: 10, outputTokens: 5 }
  usage.record('alice', request({ finishedAt: clock, sessionId: 'a', usage: tokens }))
  usage.record('alice', request({ finishedAt: clock - DAY, sessionId: 'a', usage: tokens }))
  usage.record('alice', request({ finishedAt: clock - 6 * DAY, sessionId: 'b', usage: tokens }))
  usage.record('alice', request({ finishedAt: clock, sessionId: '', usage: tokens }))
  usage.record('alice', request({ finishedAt: clock - 7 * DAY, sessionId: 'old', usage: tokens }))
  usage.record('bob', request({ finishedAt: clock - 8 * DAY, sessionId: 'c', usage: tokens }))
  // The same chat on two days is one chat; a request outside a chat adds tokens only.
  assert.deepEqual(usage.activity({ days: 7 }), { alice: { chats: 2, tokens: 60, calls: 4 } })
  assert.deepEqual(usage.activity({ days: 30 }), { alice: { chats: 3, tokens: 75, calls: 5 }, bob: { chats: 1, tokens: 15, calls: 1 } })
  assert.deepEqual(createUsage({ now: () => clock }).activity(), {})
})

test('a span of days for one person: tokens, calls, and the chats that had a request', () => {
  let clock = Date.parse('2026-11-03T10:00:00Z')
  const usage = createUsage({ now: () => clock })
  const ask = (login, sessionId, at, tokens) => usage.record(login, { status: 'done', sessionId, finishedAt: Date.parse(at), usage: { inputTokens: tokens, outputTokens: 10 } })
  ask('ada', 's1', '2026-11-02T09:00:00Z', 100)
  ask('ada', 's1', '2026-11-03T09:00:00Z', 100)
  ask('ada', 's2', '2026-11-08T23:59:00Z', 100)
  ask('ada', undefined, '2026-11-05T09:00:00Z', 100)
  ask('ada', 's3', '2026-11-09T00:00:00Z', 5000)
  ask('bob', 's9', '2026-11-04T09:00:00Z', 7000)
  assert.deepEqual(usage.between('ada', '2026-11-02', '2026-11-08'), { tokens: 440, calls: 4, chats: 2 })
  assert.deepEqual(usage.between('ada', '2026-11-09', '2026-11-09'), { tokens: 5010, calls: 1, chats: 1 })
  assert.deepEqual(usage.between('nobody', '2026-11-02', '2026-11-08'), { tokens: 0, calls: 0, chats: 0 })
})

test('a chat id or a model name from an agent never reaches what every object inherits', () => {
  const clock = Date.parse('2026-11-10T12:00:00Z')
  const usage = createUsage({ now: () => clock })
  const clean = () => assert.deepEqual([Object.keys(Object.prototype), ({}).calls, ({}).input, Object.calls], [[], undefined, undefined, undefined])
  try {
    for (const name of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      usage.record('alice', request({ finishedAt: clock, sessionId: name, model: name }))
      clean()
    }
    const alice = usage.report({ days: 1 }).people[0]
    clean()
    // Each of them is counted as a chat and as a model of its own, like any other name.
    assert.equal(alice.total.calls, 4)
    assert.deepEqual(alice.sessions.map((s) => [s.id, s.calls]).sort(), [['__proto__', 1], ['constructor', 1], ['hasOwnProperty', 1], ['toString', 1]])
    assert.deepEqual(alice.models.map((m) => [m.model, m.calls, m.input]).sort(), [['__proto__', 1, 1000], ['constructor', 1, 1000], ['hasOwnProperty', 1, 1000], ['toString', 1, 1000]])
    assert.equal([...usage.csv({ days: 1 })].length, 5)
    assert.equal(usage.activity({ days: 1 }).alice.chats, 4)
    // A stored day read back from the file, where JSON makes `__proto__` a key like any other.
    const stored = JSON.parse('{"total":{"calls":2,"input":6,"output":2},"models":{"__proto__":{"calls":1,"input":3,"output":1},"constructor":{"calls":1,"input":3,"output":1}}}')
    assert.deepEqual(Object.entries(modelsOf(stored)), [['__proto__', { calls: 1, input: 3, output: 1 }], ['constructor', { calls: 1, input: 3, output: 1 }]])
    clean()
  } finally { for (const key of Object.keys(Object.prototype)) delete Object.prototype[key] }
})

test('a window of days is whole days ending today, whatever the address asks', () => {
  // One minute after midnight UTC: today has just started.
  const clock = Date.parse('2026-11-11T00:01:00Z')
  const usage = createUsage({ now: () => clock })
  usage.record('alice', request({ finishedAt: clock }))
  usage.record('alice', request({ finishedAt: clock - 2 * 60_000, sessionId: 's0' }))
  usage.record('alice', request({ finishedAt: clock - 7 * DAY, sessionId: 'old' }))
  for (const days of [7, 7.9, '7.5']) {
    const week = usage.report({ days })
    assert.equal(week.days.length, 7)
    assert.equal(week.from, '2026-11-05')
    assert.equal(week.to, '2026-11-11')
    // Today and the minute before midnight are two days; the day a week ago is outside.
    assert.deepEqual(week.perDay.slice(-2), [1020, 1020])
    assert.equal(week.total.calls, 2)
    assert.equal([...usage.csv({ days })].length, 3)
    assert.equal(usage.csvName({ days }), 'usage-2026-11-05-to-2026-11-11.csv')
    assert.equal(usage.activity({ days }).alice.chats, 2)
  }
  assert.equal(usage.report({ days: 8 }).total.calls, 3)
  assert.equal(usage.report({ days: 1.5 }).to, '2026-11-11')
  assert.equal(usage.report({ days: 1.5 }).total.calls, 1)
  // Nonsense reads as the default, and the window never passes what is kept.
  for (const days of [0, 0.4, 'abc', NaN, undefined]) assert.equal(usage.report({ days }).days.length, 30)
  assert.equal(usage.report({ days: Infinity }).days.length, 120)
  assert.equal(usage.report({ days: 1e9 }).days.length, 120)
  // Thirty days: the first day is 29 days before today, to the day.
  assert.equal(usage.report({ days: 30 }).from, '2026-10-13')
  // The last millisecond of a day and the first of the next are two days.
  const edge = createUsage({ now: () => Date.parse('2026-03-01T00:00:00.000Z') })
  edge.record('bob', request({ finishedAt: Date.parse('2026-02-28T23:59:59.999Z') }))
  edge.record('bob', request({ finishedAt: Date.parse('2026-03-01T00:00:00.000Z') }))
  assert.deepEqual(edge.report({ days: 2 }).days, ['2026-02-28', '2026-03-01'])
  assert.deepEqual(edge.report({ days: 2 }).perDay, [1020, 1020])
  assert.deepEqual(edge.between('bob', '2026-03-01', '2026-03-01'), { tokens: 1020, calls: 1, chats: 1 })
})

test('a usage file that holds no days starts empty instead of stopping the count', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-bad-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  for (const text of ['{"days":null}', '{"days":[1,2]}', '{"days":"x"}', 'not json', '']) {
    fs.writeFileSync(path.join(dir, 'usage.json'), text)
    const usage = createUsage({ authDir: dir, saveMs: 1e9 })
    usage.record('alice', request({ finishedAt: Date.now() }))
    assert.equal(usage.report({ days: 1 }).total.calls, 1)
    usage.close()
    assert.equal(Object.keys(JSON.parse(fs.readFileSync(path.join(dir, 'usage.json'), 'utf8')).days).length, 1)
  }
})

test('the usage CSV keeps a formula in a model name as text, and quotes what needs it', () => {
  const clock = Date.parse('2026-11-10T12:00:00Z')
  const usage = createUsage({ now: () => clock })
  const names = ['=HYPERLINK("http://x","y")', '+1+1', '-2+3', '@SUM(A1)', '\t=1', '\r=1', 'a,b', 'say "hi"', 'two\nlines', ' plain']
  for (const model of names) usage.record('alice', request({ finishedAt: clock, model }))
  const text = [...usage.csv({ days: 1 })].join('')
  const rows = text.split('2026-11-10,alice,').slice(1).map((row) => row.replace(/,1000,20,1\r\n$/, ''))
  assert.deepEqual(rows.sort(), [
    `"'=HYPERLINK(""http://x"",""y"")"`, `'+1+1`, `'-2+3`, `'@SUM(A1)`, `'\t=1`, `"'\r=1"`, `"a,b"`, `"say ""hi"""`, `"two\nlines"`, ` plain`,
  ].sort())
  // The person and the numbers are never a formula either.
  assert.doesNotMatch(text, /\r\n[=+\-@]/)
})

test('what one person can add to the usage file in a day is bounded', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-bound-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const clock = Date.parse('2026-11-10T12:00:00Z')
  const usage = createUsage({ authDir: dir, now: () => clock, saveMs: 1e9 })
  // Five thousand chats and model names, each as long as an agent can make them.
  for (let i = 0; i < 5000; i += 1) usage.record('alice', request({ finishedAt: clock, sessionId: `${i}-${'s'.repeat(400)}`, model: `${i}-${'m'.repeat(400)}`, lane: 'background' }))
  usage.close()
  const stored = JSON.parse(fs.readFileSync(path.join(dir, 'usage.json'), 'utf8')).days['2026-11-10'].alice
  // 300 chats by name and one line for the rest; 20 models by name and one for the rest.
  assert.equal(Object.keys(stored.sessions).length, 301)
  assert.equal(stored.sessions.other.calls, 4700)
  assert.equal(Object.keys(stored.models).length, 21)
  assert.equal(stored.models[''].calls, 4980)
  assert.ok(Object.keys(stored.sessions).every((id) => id.length <= 150))
  assert.ok(Object.values(stored.sessions).every((chat) => chat.model.length <= 120))
  assert.ok(Object.keys(stored.models).every((name) => name.length <= 120))
  // Nothing is lost from the totals, and the day stays small on disk.
  assert.equal(stored.total.calls, 5000)
  assert.equal(usage.report({ days: 1 }).total.input, 5000 * 1000)
  assert.ok(fs.statSync(path.join(dir, 'usage.json')).size < 200_000)
  assert.equal(usage.activity({ days: 1 }).alice.chats, 300)
  // A request without a login or without a record is not counted at all.
  for (const [login, value] of [['', request()], [null, request()], [{}, request()], ['bob', null]]) usage.record(login, value)
  assert.deepEqual(usage.report({ days: 1 }).people.map((p) => p.login), ['alice'])
})

test('a person whose login is a name every object has reads as their own use, not as what objects inherit', () => {
  const clock = Date.parse('2026-11-10T12:00:00Z')
  const usage = createUsage({ now: () => clock })
  // Someone else worked that day; the person with the odd login did nothing yet.
  usage.record('alice', request({ finishedAt: clock, sessionId: 's1', model: 'm' }))
  for (const login of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    assert.deepEqual(usage.between(login, '2026-11-01', '2026-11-30'), { tokens: 0, calls: 0, chats: 0 }, login)
    assert.equal(usage.tokensToday(login), 0, login)
    assert.equal(usage.cloudToday(login), 0, login)
  }
  // Then they work: counted like anyone.
  usage.record('constructor', request({ finishedAt: clock, sessionId: 's2', model: 'm' }))
  assert.equal(usage.between('constructor', '2026-11-01', '2026-11-30').calls, 1)
  assert.ok(usage.tokensToday('constructor') > 0)
  assert.equal(usage.between('alice', '2026-11-01', '2026-11-30').calls, 1)
})

test('a project\'s chats, totalled over every day kept, for their own person only', () => {
  let clock = Date.parse('2026-12-05T12:00:00Z')
  const usage = createUsage({ now: () => clock })
  usage.record('ana', request({ sessionId: 's1', finishedAt: clock }))
  clock += 86_400_000
  usage.record('ana', request({ sessionId: 's1', finishedAt: clock }))
  usage.record('ana', request({ sessionId: 's2', finishedAt: clock }))
  usage.record('bob', request({ sessionId: 's1', finishedAt: clock }))
  const got = usage.sessions({ login: 'ana', ids: ['s1', 'other', 'none', '__proto__'] })
  assert.deepEqual(Object.keys(got), ['s1'])
  assert.deepEqual(got.s1, { calls: 2, input: 2000, output: 40, cached: 1800, cacheWrite: 0 })
  assert.deepEqual(usage.sessions({ login: '', ids: ['s1'] }), {})
})
