import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { adminPage, auditPage, browsersPage, connectPage, deniedPage, loginPage, messagePage, statusPage, usagePage } from './pages.mjs'

// The page's own script is the first one; the announcement banner's comes after it.
const scriptOf = (page) => page.match(/<script>([\s\S]*?)<\/script>/)[1]

/** Runs a page's script against stand-in elements and one canned answer. */
async function run(page, answer) {
  const nodes = new Map()
  const node = (id) => nodes.get(id) ?? nodes.set(id, { id, innerHTML: '', textContent: '', hidden: false, className: '', children: [], dataset: {}, addEventListener() {} }).get(id)
  const context = {
    document: { querySelector: node, addEventListener() {} },
    fetch: async () => ({ ok: true, status: 200, json: async () => answer }),
    location: {}, confirm: () => false, URLSearchParams, Date, Math, Number, String, Boolean, JSON, Promise, setTimeout,
  }
  vm.runInNewContext(scriptOf(page), context)
  await new Promise((resolve) => setTimeout(resolve, 20))
  return node
}

test('People page: each person has last seen, the last seven days and a sign-out everywhere', async () => {
  const person = (over) => ({ login: 'bob', name: 'Bob', avatar: null, role: 'member', lastSeen: '2026-11-10T09:30:00.000Z', protected: false, ...over })
  const node = await run(adminPage({ login: 'root' }), { requests: [], users: [
    person({ login: 'root', role: 'admin', activity: { chats: 1, tokens: 900, calls: 3 } }),
    person({ activity: { chats: 12, tokens: 1_250_000, calls: 80 } }),
    person({ login: 'eve<img>', lastSeen: null, activity: { chats: 0, tokens: 0, calls: 0 } }),
  ] })
  const rows = node('#rows').innerHTML
  assert.match(rows, /Last seen [^<]*10[^<]* · 12 chats and 1\.3 M tokens in the last seven days/)
  assert.match(rows, /1 chat and 900 tokens in the last seven days/)
  assert.match(rows, /Never signed in · nothing asked of a model in the last seven days/)
  assert.match(rows, /data-signout="bob">Sign out everywhere</)
  // Nobody signs themselves out everywhere from this page, and a login is text.
  assert.ok(!rows.includes('data-signout="root"'))
  assert.ok(!rows.includes('<img>'))
})

test('Signed-in browsers page: rows carry a short id and mark this one', async () => {
  const node = await run(browsersPage(), { browsers: [
    { id: 'aaaaaaaaaaaa', browser: 'Chrome 142', system: 'macOS', firstSeen: '2026-11-01T08:00:00.000Z', lastSeen: new Date().toISOString(), current: true },
    { id: 'bbbbbbbbbbbb', browser: 'Safari <19>', system: '', firstSeen: '2026-10-01T08:00:00.000Z', lastSeen: '2026-11-01T08:00:00.000Z', current: false },
  ] })
  const rows = node('#rows').innerHTML
  assert.match(rows, /Chrome 142 on macOS <span[^>]*>This one<\/span>/)
  assert.match(rows, /last seen active now/)
  assert.match(rows, /Safari &lt;19&gt;<\/div>/)
  assert.match(rows, /data-out="bbbbbbbbbbbb"/)
  assert.equal(node('#more').hidden, false)
})

test('Usage page: charts for all models and each model, and the CSV link follows the choice', async () => {
  const zero = { calls: 2, failed: 0, input: 30, output: 12, cached: 0, waitMs: 0, modelMs: 0, cloud: 0 }
  const node = await run(usagePage(), {
    admin: true, budget: null, from: '2026-11-09', to: '2026-11-10', days: ['2026-11-09', '2026-11-10'], total: zero, perDay: [2, 40],
    models: [{ model: 'spark', calls: 1, input: 30, output: 10, perDay: [0, 40] }, { model: '', calls: 1, input: 0, output: 2, perDay: [2, 0] }],
    people: [{ login: 'alice', total: zero, perDay: [2, 40], models: [], sessions: [] }],
  })
  const charts = node('#charts').innerHTML
  assert.equal(charts.match(/<svg /g).length, 3)
  assert.match(charts, /All models<\/span>.*42 tokens · 2 calls/)
  assert.match(charts, /Model not recorded/)
  assert.match(charts, /<title>2026-11-10: 40 tokens<\/title>/)
  assert.equal(node('#chartsHead').hidden, false)
  assert.equal(node('#csv').href, '/__harness/api/usage/export?days=30')
  assert.match(node('#scopes').innerHTML, /Everyone<\/button>.*Only me<\/button>/)
})

test('no page of this batch has an em dash', () => {
  for (const page of [adminPage({ login: 'root' }), browsersPage(), usagePage()]) assert.ok(!page.includes(String.fromCharCode(0x2014)))
})

// Text that a person, an agent or another service chose, as hostile as it gets.
const EVIL = `"><img src=x onerror=alert(1)>'<script>alert(2)</script>`
/** Every script of a page that draws from an answer, run with one answer per address. */
async function draw(page, answer, { only = () => true } = {}) {
  const nodes = new Map()
  const node = (id) => nodes.get(id) ?? nodes.set(id, { id, innerHTML: '', textContent: '', value: '', hidden: false, className: '', children: [], dataset: {}, style: {}, addEventListener() {}, append() {} }).get(id)
  const context = {
    document: { querySelector: node, addEventListener() {}, createElement: () => node(`made:${nodes.size}`), hidden: false },
    fetch: async (url) => ({ ok: true, status: 200, json: async () => (typeof answer === 'function' ? answer(String(url)) : answer) }),
    location: { origin: 'https://harness.example' }, confirm: () => false, setTimeout, setInterval() {}, window: {}, URLSearchParams,
  }
  for (const [, script] of page.matchAll(/<script>([\s\S]*?)<\/script>/g)) if (only(script)) vm.runInNewContext(script, context)
  await new Promise((resolve) => setTimeout(resolve, 30))
  return [...nodes.values()]
}
/** No markup of ours may come out of EVIL: not a tag, not an attribute that ends early. */
function assertInert(nodes, where) {
  const html = nodes.map((n) => n.innerHTML).join('\n')
  assert.ok(html.includes('&lt;img src=x') || html.includes('&#60;img src=x'), `${where}: the text is shown, escaped`)
  for (const raw of ['<img src=x', '<script>alert', `>'<`]) assert.ok(!html.includes(raw), `${where}: ${raw} reached the page as markup`)
  // Every attribute value that carries the text is still one value.
  for (const [, value] of html.matchAll(/="([^"]*)"/g)) assert.ok(!/[<>]/.test(value), `${where}: an attribute holds raw markup: ${value.slice(0, 60)}`)
}

test('People page: a name, a login or an avatar address from GitHub is never markup', async () => {
  const person = { login: EVIL, name: EVIL, avatar: `https://x.example/a.png${EVIL}`, role: 'member', lastSeen: '2026-11-10T09:30:00.000Z', protected: false, activity: { chats: 2, tokens: 10, calls: 1 },
    limits: { own: { concurrent: null, dailyTokens: null }, concurrent: { limit: 2, own: false, running: 0 }, daily: { limit: null, own: false, exempt: false, used: 5 } } }
  const nodes = await draw(adminPage({ login: 'root' }), { users: [person, { ...person, avatar: null }], requests: [{ id: 7, login: EVIL, name: EVIL, avatar: null, lastAt: '2026-11-10T09:30:00.000Z', count: 3 }], limitDefaults: { capacity: 3, concurrent: 2, dailyTokens: 0 } }, { only: (s) => s.includes('/__harness/api/users') })
  assertInert(nodes, 'People')
  // The admin's own login sits in the page's script as data, where it cannot end the script.
  assert.match(adminPage({ login: 'root' }), /const ME="root";/)
})

test('Signed-in browsers page: a browser or system name is never markup', async () => {
  const nodes = await draw(browsersPage(), { browsers: [{ id: EVIL, browser: EVIL, system: EVIL, firstSeen: '2026-11-01T08:00:00.000Z', lastSeen: '2026-11-01T08:00:00.000Z', current: false }] }, { only: (s) => s.includes('/__harness/api/browsers') })
  assertInert(nodes, 'Signed-in browsers')
})

test('Usage page: a login, a chat id, a model name and a budget name are never markup', async () => {
  const total = { calls: 2, failed: 1, input: 30, output: 12, cached: 3, waitMs: 5, modelMs: 9, cloud: 4 }
  const nodes = await draw(usagePage(), {
    admin: true, budget: { name: EVIL, spend: 1, max: 5, left: 4, resetAt: null }, from: EVIL, to: EVIL, days: [EVIL, EVIL], total, perDay: [2, 40],
    models: [{ model: EVIL, calls: 1, input: 30, output: 10, perDay: [0, 40] }],
    people: [{ login: EVIL, total, perDay: [2, 40], models: [], sessions: [{ id: EVIL, lane: 'background', model: EVIL, lastDay: EVIL, ...total }] }],
  }, { only: (s) => s.includes('/__harness/api/usage') })
  assertInert(nodes, 'Usage')
})

test('Status page: logins, error text, chat ids, model ids and upkeep findings are never markup', async () => {
  const now = Date.now()
  const status = {
    at: new Date(now).toISOString(), gate: { boot: 'b', startedAt: new Date(now).toISOString(), updating: false },
    model: { configured: true, ok: true, status: 200, ms: 3, models: [{ id: EVIL, context: 8000 }] },
    volume: { total: 100, free: 50 }, backup: { at: new Date(now).toISOString(), ok: false, message: EVIL, snapshot: '', verifiedAt: '' },
    scheduler: { counts: { active: 1, queued: 0 }, capacity: 3, reuse: null }, budget: { name: EVIL, spend: 1, max: 5, left: 4, resetAt: null },
    people: [{ login: EVIL, role: EVIL, running: true, since: new Date(now).toISOString(), disk: 10 }],
    guard: { limits: { memoryBytes: 1, processes: 2, cpuSeconds: 60 }, container: null, chats: [{ session: EVIL, login: EVIL, processes: 1, memoryBytes: 2, cpuSeconds: 3, slowed: false }], stopped: [{ session: EVIL, login: EVIL, at: new Date(now).toISOString(), reason: EVIL }] },
    upkeep: { enabled: true, running: false, hour: 3, timeZone: EVIL, by: EVIL, repo: EVIL, runs: [{ at: new Date(now).toISOString(), manual: true, found: [{ title: EVIL }], note: EVIL }] },
    errors: [{ id: 'e', source: EVIL, who: EVIL, message: EVIL, detail: EVIL, count: 2, firstAt: new Date(now).toISOString(), lastAt: new Date(now).toISOString() }], sentry: false,
  }
  const history = { everyMs: 300_000, keepMs: 7 * 86_400_000, points: [{ t: now - 1000, mem: 5, agents: 1, active: 0, queued: 0, model: 1, errors: 0 }] }
  const nodes = await draw(statusPage(), (url) => (url.includes('/history') ? history : status), { only: (s) => s.includes('/__harness/api/status') })
  assertInert(nodes, 'Status')
})

test('Audit trail and Connect pages: who, what and a key name are never markup', async () => {
  const entry = { at: '2026-11-10T09:30:00.000Z', who: EVIL, kind: EVIL, detail: EVIL, sessionId: EVIL, source: 'agent' }
  assertInert(await draw(auditPage(), { limit: 300, entries: [entry] }, { only: (s) => s.includes('/__harness/api/audit') }), 'Audit trail')
  assertInert(await draw(connectPage(), { keys: [{ id: EVIL, name: EVIL, createdAt: '2026-11-10T09:30:00.000Z', lastUsedAt: null, calls: 2 }] }, { only: (s) => s.includes('/__harness/api/mcp') }), 'Connect')
})

test('the pages built on the server escape what they are given', () => {
  for (const [where, html] of [
    ['Not allowed', deniedPage(EVIL)],
    ['A message', messagePage(EVIL, EVIL, `/x${EVIL}`)],
    ['Sign in', loginPage({ next: `/x${EVIL}`, error: EVIL })],
  ]) assertInert([{ innerHTML: html.replace(/<svg[\s\S]*?<\/svg>/g, '') }], where)
})

