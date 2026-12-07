import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { createClientErrors, parseReport, REPORTER_JS, MAX_MESSAGE, MAX_DETAIL, MAX_PATH, PER_MINUTE } from './client-errors.mjs'
import { createStatus } from './status.mjs'
import { ACCOUNT_JS, statusPage, usagePage } from './pages.mjs'

test('a report is a message, with a path of this site and a short detail, all bounded', () => {
  assert.deepEqual(parseReport(JSON.stringify({ message: ' x is not a function ', path: '/missions?token=abc#top', detail: 'client.js:12', extra: { a: 1 } })), { message: 'x is not a function', detail: '/missions · client.js:12' })
  const long = parseReport(JSON.stringify({ message: 'm'.repeat(5000), path: `/${'p'.repeat(5000)}`, detail: 'd'.repeat(5000) }))
  assert.equal(long.message.length, MAX_MESSAGE)
  assert.equal(long.detail.length, MAX_PATH + 3 + MAX_DETAIL)
  // Not a path of this site, or not text: left out.
  assert.equal(parseReport(JSON.stringify({ message: 'm', path: 'https://evil.example/x', detail: 42 })).detail, '')
  assert.equal(parseReport(JSON.stringify({ message: 'm', path: '//evil.example/x' })).detail, '')
  assert.equal(parseReport(JSON.stringify({ message: 'a\nb\u0000c' })).message, 'a b c')
  for (const bad of ['', 'not json', '[]', 'null', '{}', '{"message":42}', '{"message":"   "}']) assert.throws(() => parseReport(bad), (e) => e.status === 400, bad)
})

test('one person is held to a number of reports per minute, and the limiter stays small', () => {
  let ms = 1_000_000
  const told = []
  const gate = createClientErrors({ report: (...args) => { told.push(args); return {} }, now: () => ms, maxPeople: 3 })
  for (let i = 0; i < PER_MINUTE; i++) assert.equal(gate.allow('ada'), true)
  assert.equal(gate.allow('ada'), false)
  // Someone else is not held by it.
  assert.equal(gate.allow('bob'), true)
  ms += 59_000
  assert.equal(gate.allow('ada'), false)
  ms += 1_000
  assert.equal(gate.allow('ada'), true)
  for (const login of ['c', 'd', 'e', 'f', 'g']) gate.allow(login)
  assert.ok(gate.remembered() <= 3)
  assert.deepEqual(gate.record('ada', JSON.stringify({ message: 'boom', path: '/' })), { recorded: true })
  assert.deepEqual(told, [['page', 'boom', { who: 'ada', detail: '/' }]])
})

test('what a page reports reaches the error log without its secrets', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'client-errors-'))
  try {
    const status = createStatus({ authDir: dir, env: {} })
    const gate = createClientErrors({ report: status.report })
    gate.record('ada', JSON.stringify({ message: 'fetch failed: Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345 GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789', path: '/x?api_key=sk-secretsecretsecret', detail: 'at load password=hunter2hunter2' }))
    const [group] = status.errors()
    assert.equal(group.source, 'page')
    assert.equal(group.who, 'ada')
    const kept = JSON.stringify(group)
    for (const secret of ['abcdefghijklmnopqrstuvwxyz012345', 'gh' + 'p_abcdefghijklmnopqrstuvwxyz0123456789', 'sk-secretsecretsecret', 'hunter2hunter2']) assert.ok(!kept.includes(secret), secret)
    assert.match(group.message, /fetch failed/)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

/** Runs the reporter in a stand-in page; gives its listeners and what it posted. */
function page() {
  const listeners = {}, posted = []
  const window = { addEventListener: (name, fn) => { listeners[name] = fn } }
  const context = { window, location: { pathname: '/__harness/status' }, fetch: (url, init) => { posted.push({ url, init, body: JSON.parse(init.body) }); return Promise.resolve({}) }, Set, String, JSON }
  vm.runInNewContext(REPORTER_JS, context)
  return { listeners, posted, window, context }
}

test('the page script reports errors and rejections, same origin, a few per page', () => {
  const { listeners, posted, context } = page()
  listeners.error({ message: 'x is not defined', filename: 'https://h.example/plugins/missions/client.js?v=1', lineno: 7 })
  assert.equal(posted.length, 1)
  assert.equal(posted[0].url, '/__harness/api/client-error')
  assert.equal(posted[0].init.method, 'POST')
  assert.equal(posted[0].init.headers['x-harness'], '1')
  assert.equal(posted[0].init.credentials, 'same-origin')
  assert.deepEqual(posted[0].body, { message: 'x is not defined', detail: 'missions/client.js:7', path: '/__harness/status' })
  // The same message again, and the two that say nothing: not sent.
  listeners.error({ message: 'x is not defined', filename: 'a.js', lineno: 1 })
  listeners.error({ message: 'Script error.' })
  listeners.error({ message: 'ResizeObserver loop completed with undelivered notifications.' })
  listeners.error({ message: '' })
  assert.equal(posted.length, 1)
  listeners.unhandledrejection({ reason: new Error('The model did not answer') })
  listeners.unhandledrejection({ reason: 'plain text' })
  listeners.unhandledrejection({ reason: null })
  assert.deepEqual(posted.slice(1).map((p) => p.body.message), ['The model did not answer', 'plain text'])
  for (let i = 0; i < 20; i++) listeners.error({ message: `different ${i}`.padEnd(2000, 'x') })
  assert.equal(posted.length, 5)
  assert.ok(posted.every((p) => p.body.message.length <= MAX_MESSAGE && p.init.body.length < 4096))
  // Loaded twice (the app's script and a page's own): one set of listeners.
  const before = context.window.addEventListener
  let again = 0
  context.window.addEventListener = () => { again += 1 }
  vm.runInNewContext(REPORTER_JS, context)
  assert.equal(again, 0)
  context.window.addEventListener = before
})

test('the app and the pages of the harness all carry the reporter', () => {
  assert.ok(ACCOUNT_JS.startsWith(REPORTER_JS))
  for (const html of [statusPage(), usagePage()]) assert.ok(html.includes('/__harness/api/client-error'))
  assert.ok(!REPORTER_JS.includes(String.fromCharCode(0x2014)))
})
