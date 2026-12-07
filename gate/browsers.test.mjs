import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { createBrowsers, describeAgent, shortId, BROWSERS_BODY } from './browsers.mjs'

const UA = {
  chromeMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
  safariPhone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1',
  safariMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15',
  edgeWin: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0',
  firefoxLinux: 'Mozilla/5.0 (X11; Linux x86_64; rv:144.0) Gecko/20100101 Firefox/144.0',
  chromeAndroid: 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36',
}

test('a User-Agent header reads as a browser and a system', () => {
  assert.deepEqual(describeAgent(UA.chromeMac), { browser: 'Chrome 142', system: 'macOS' })
  assert.deepEqual(describeAgent(UA.safariPhone), { browser: 'Safari 19', system: 'iPhone' })
  assert.deepEqual(describeAgent(UA.safariMac), { browser: 'Safari 19', system: 'macOS' })
  assert.deepEqual(describeAgent(UA.edgeWin), { browser: 'Edge 141', system: 'Windows' })
  assert.deepEqual(describeAgent(UA.firefoxLinux), { browser: 'Firefox 144', system: 'Linux' })
  assert.deepEqual(describeAgent(UA.chromeAndroid), { browser: 'Chrome 142', system: 'Android' })
  assert.deepEqual(describeAgent('curl/8.5.0'), { browser: 'Unknown browser', system: '' })
  assert.deepEqual(describeAgent(undefined), { browser: 'Unknown browser', system: '' })
  assert.deepEqual(describeAgent({ toString: () => UA.chromeMac }), { browser: 'Unknown browser', system: '' })
  assert.deepEqual(describeAgent('Harness/3 CFNetwork/1500 Darwin/25', 'ios-app'), { browser: 'Harness app', system: 'iPhone' })
})

/** A stand-in for gate/store.mjs with three sessions of two people. */
function fakeSessions() {
  const rows = new Map([
    ['key-a', { userId: 'alice', createdAt: 1_000, lastSeen: 9_000, via: 'github', agent: UA.chromeMac }],
    ['key-b', { userId: 'alice', createdAt: 2_000, lastSeen: 5_000, via: 'ios-app', agent: '' }],
    ['key-c', { userId: 'bob', createdAt: 3_000, lastSeen: 6_000, via: 'github', agent: UA.firefoxLinux }],
  ])
  return {
    rows,
    listUserSessions: (login) => [...rows].filter(([, s]) => s.userId === login).map(([key, s]) => ({ key, ...s })),
    deleteSessionKey: (key) => rows.delete(key),
    deleteUserSessions: (login) => { let n = 0; for (const [key, s] of rows) if (s.userId === login) { rows.delete(key); n += 1 } return n },
  }
}

test('a person sees their own browsers, without any key or header', () => {
  const sessions = fakeSessions()
  const browsers = createBrowsers({ sessions })
  const list = browsers.list('alice', 'key-b')
  assert.deepEqual(list.map((b) => [b.browser, b.system, b.current]), [['Harness app', 'iPhone', true], ['Chrome 142', 'macOS', false]])
  assert.equal(list[1].firstSeen, new Date(1_000).toISOString())
  assert.equal(list[1].lastSeen, new Date(9_000).toISOString())
  const text = JSON.stringify(list)
  for (const secret of ['key-a', 'key-b', 'Mozilla', 'AppleWebKit']) assert.ok(!text.includes(secret), secret)
  assert.match(list[0].id, /^[0-9a-f]{12}$/)
  assert.equal(list[1].id, shortId('key-a'))
  assert.deepEqual(Object.keys(list[0]).sort(), ['browser', 'current', 'firstSeen', 'id', 'lastSeen', 'system'])
})

test('signing one browser out ends that session only, and is audited', () => {
  const sessions = fakeSessions(), trail = []
  const browsers = createBrowsers({ sessions, audit: (entry) => trail.push(entry) })
  const out = browsers.signOut('alice', shortId('key-a'), 'key-b')
  assert.deepEqual(out, { id: shortId('key-a'), current: false, label: 'Chrome 142 on macOS' })
  assert.deepEqual([...sessions.rows.keys()], ['key-b', 'key-c'])
  assert.deepEqual(trail, [{ who: 'alice', kind: 'sign-out', detail: `Signed out Chrome 142 on macOS (browser ${shortId('key-a')})` }])
  assert.equal(browsers.signOut('alice', shortId('key-b'), 'key-b').current, true)
})

test('nobody signs out a browser that is not theirs, by id or by key', () => {
  const sessions = fakeSessions(), trail = []
  const browsers = createBrowsers({ sessions, audit: (entry) => trail.push(entry) })
  assert.throws(() => browsers.signOut('alice', shortId('key-c')), { status: 404 })
  for (const bad of ['key-c', '', null, 42, 'ABCDEF012345', '../../x', shortId('key-a') + '0']) assert.throws(() => browsers.signOut('alice', bad), { status: 400 })
  assert.equal(sessions.rows.size, 3)
  assert.equal(trail.length, 0)
})

test('everywhere else keeps the asking browser; an admin ends them all', () => {
  const sessions = fakeSessions(), trail = []
  const browsers = createBrowsers({ sessions, audit: (entry) => trail.push(entry) })
  assert.deepEqual(browsers.signOutOthers('alice', 'key-a'), { count: 1 })
  assert.deepEqual([...sessions.rows.keys()], ['key-a', 'key-c'])
  assert.deepEqual(browsers.signOutOthers('alice', 'key-a'), { count: 0 })
  assert.equal(trail.length, 1)
  assert.deepEqual(browsers.signOutEverywhere('alice', 'root'), { login: 'alice', count: 1 })
  assert.deepEqual([...sessions.rows.keys()], ['key-c'])
  assert.deepEqual(trail.at(-1), { who: 'root', kind: 'admin', detail: 'Signed @alice out everywhere (1 browser)' })
})

test('a sign-out closes the connections opened with that session', () => {
  const sessions = fakeSessions()
  const browsers = createBrowsers({ sessions })
  const socket = (name) => Object.assign(new EventEmitter(), { name, destroyed: false, destroy() { this.destroyed = true; this.emit('close') } })
  const a = socket('a'), a2 = socket('a2'), b = socket('b'), c = socket('c')
  browsers.hold('key-a', a); browsers.hold('key-a', a2); browsers.hold('key-b', b); browsers.hold('key-c', c)
  browsers.hold(null, socket('none'))
  a2.emit('close') // closed by itself: forgotten, not destroyed later
  browsers.signOut('alice', shortId('key-a'))
  assert.deepEqual([a.destroyed, a2.destroyed, b.destroyed, c.destroyed], [true, false, false, false])
  browsers.signOutEverywhere('alice', 'root')
  assert.deepEqual([b.destroyed, c.destroyed], [true, false])
})

test('the session store keeps the agent, lists by person and ends by key', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'browsers-'))
  process.env.AUTH_DIR = dir
  const store = await import('./store.mjs')
  store.ensureAuthDir()
  const sid = store.createSession('alice', { via: 'github' })
  store.createSession('bob', { via: 'github' })
  assert.equal(store.getSession(sid, `${UA.chromeMac}${'x'.repeat(500)}`).agent.length, 300)
  store.getSession(sid, UA.firefoxLinux)
  const mine = store.listUserSessions('alice')
  assert.equal(mine.length, 1)
  assert.equal(mine[0].agent, UA.firefoxLinux)
  assert.equal(mine[0].key, store.sessionKey(sid))
  assert.notEqual(mine[0].key, sid)
  // The first agent is on disk at once; the cookie value never is.
  const saved = fs.readFileSync(path.join(dir, 'sessions.json'), 'utf8')
  assert.ok(saved.includes('Chrome/142') && !saved.includes(sid))
  assert.equal(store.deleteSessionKey('__proto__'), false)
  assert.equal(store.deleteSessionKey(mine[0].key), true)
  assert.equal(store.getSession(sid), null)
  assert.equal(store.listUserSessions('bob').length, 1)
  assert.equal(store.sessionKey('x'.repeat(101)), null)
})

test('the page script parses and the text has no em dash', () => {
  const script = BROWSERS_BODY.match(/<script>([\s\S]*)<\/script>/)[1]
  assert.doesNotThrow(() => new vm.Script(script))
  assert.ok(!BROWSERS_BODY.includes(String.fromCharCode(0x2014)))
})

test('Signed-in browsers page: signing out this browser takes its push device with it, another browser keeps this one\'s', async () => {
  /** The page's script over stand-ins: `click(row)` plays a confirmed click on the Sign out of a row; `calls` is what was sent, in order. */
  const open = (serviceWorker) => {
    const calls = [], listeners = [], location = {}
    const context = {
      document: { querySelector: () => ({ innerHTML: '', textContent: '', hidden: false, className: '' }), addEventListener: (kind, listener) => { if (kind === 'click') listeners.push(listener) } },
      fetch: async (url, how = {}) => {
        const body = how.body ? JSON.parse(how.body) : null
        calls.push([url, body, how.headers?.['x-harness']])
        return { ok: true, status: 200, json: async () => (body?.action === 'signout' ? { current: body.id === 'this', label: 'Chrome' } : { browsers: [] }) }
      },
      navigator: serviceWorker ? { serviceWorker } : {},
      // The longest the page waits for the browser is played in a few milliseconds.
      location, confirm: () => true, Date, Math, JSON, Promise, String, setTimeout: (run, ms) => setTimeout(run, Math.min(ms, 30)),
    }
    vm.runInNewContext(BROWSERS_BODY.match(/<script>([\s\S]*?)<\/script>/)[1], context)
    const click = async (id, current) => {
      const button = { dataset: { out: id, name: 'Chrome', current: current ? '1' : '' } }
      await listeners[0]({ target: { closest: (what) => (what === '[data-out]' ? button : null) } })
    }
    return { calls, click, location }
  }
  const said = { unsubscribed: 0, closed: 0 }
  const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/this-browser', unsubscribe: async () => { said.unsubscribed++; return true } }
  const worker = { getRegistrations: async () => [
    { getNotifications: async () => [{ close: () => { said.closed++ } }], pushManager: { getSubscription: async () => subscription } },
    { getNotifications: async () => { throw new Error('none here') }, pushManager: { getSubscription: async () => null } },
  ] }
  const sent = (page) => page.calls.filter(([, body]) => body)

  // This browser: the gate is told the address first, the browser unsubscribes, then the session ends.
  const here = open(worker)
  await here.click('this', true)
  assert.deepEqual(sent(here), [
    ['/__harness/api/push', { action: 'unsubscribe', endpoint: subscription.endpoint }, '1'],
    ['/__harness/api/browsers', { action: 'signout', id: 'this' }, '1'],
  ])
  assert.deepEqual(said, { unsubscribed: 1, closed: 1 })
  assert.equal(here.location.href, '/__harness/login?stay=1')

  // Another browser of the person is signed out from here: this one keeps its notifications.
  const other = open(worker)
  await other.click('that', false)
  assert.deepEqual(sent(other), [['/__harness/api/browsers', { action: 'signout', id: 'that' }, '1']])
  assert.equal(said.unsubscribed, 1)

  // No worker at all, or one that never answers or refuses: the sign-out goes on.
  for (const odd of [null, { getRegistrations: () => new Promise(() => {}) }, { getRegistrations: async () => { throw new Error('refused') } }, {}]) {
    const page = open(odd)
    await page.click('this', true)
    assert.deepEqual(sent(page), [['/__harness/api/browsers', { action: 'signout', id: 'this' }, '1']])
    assert.equal(page.location.href, '/__harness/login?stay=1')
  }
})
