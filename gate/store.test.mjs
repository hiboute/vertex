// The gate's own state (gate/store.mjs): sessions that slide, end and stay
// bounded, and the signed value behind the sign-in cookie.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-store-'))
process.env.AUTH_DIR = dir
delete process.env.SESSION_DAYS
const store = await import('./store.mjs')
store.ensureAuthDir()
test.after(() => fs.rmSync(dir, { recursive: true, force: true }))

const DAY = 86_400_000
const onDisk = () => JSON.parse(fs.readFileSync(path.join(dir, 'sessions.json'), 'utf8'))

test('a session lasts a year past its last use, to the millisecond, and no longer', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-01T00:00:00Z') })
  const sid = store.createSession('alice', { via: 'github' })
  assert.equal(store.sessionMaxAgeSeconds, 365 * 86_400)
  // Used after 364 days: the year starts again from there.
  t.mock.timers.tick(364 * DAY)
  assert.equal(store.getSession(sid, 'agent one').userId, 'alice')
  t.mock.timers.tick(365 * DAY)
  assert.equal(store.getSession(sid).userId, 'alice')
  assert.deepEqual([...store.liveUserIds()], ['alice'])
  // That use counted too. One millisecond past a year without any, it is over, and gone from the file.
  t.mock.timers.tick(365 * DAY + 1)
  assert.equal(store.listUserSessions('alice').length, 0)
  assert.equal(store.getSession(sid), null)
  assert.deepEqual(onDisk(), {})
  assert.equal(store.getSession(sid), null)
})

test('a use within ten minutes is not written again, a later one is', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-02-01T00:00:00Z') })
  const sid = store.createSession('alice', { via: 'github' })
  const key = store.sessionKey(sid)
  const first = onDisk()[key].lastSeen
  t.mock.timers.tick(9 * 60_000)
  store.getSession(sid)
  assert.equal(onDisk()[key].lastSeen, first)
  t.mock.timers.tick(2 * 60_000)
  store.getSession(sid)
  assert.equal(onDisk()[key].lastSeen, first + 11 * 60_000)
  store.deleteSession(sid)
  assert.equal(store.getSession(sid), null)
  // Nothing that is not a cookie value of ours finds a session.
  for (const value of [undefined, null, '', 'x'.repeat(101), '__proto__', 'constructor', key]) assert.equal(store.getSession(value), null)
})

test('one person keeps at most fifty sign-ins: the least recently used go first', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-01T00:00:00Z') })
  const other = store.createSession('bob', { via: 'github' })
  const sids = []
  for (let i = 0; i < 50; i += 1) { sids.push(store.createSession('carol', { via: 'github' })); t.mock.timers.tick(1000) }
  assert.equal(store.listUserSessions('carol').length, 50)
  // The oldest one is used again an hour later, so the second oldest is now the least recently used.
  t.mock.timers.tick(3600_000)
  assert.equal(store.getSession(sids[0]).userId, 'carol')
  for (let i = 0; i < 200; i += 1) sids.push(store.createSession('carol', { via: 'github' }))
  assert.equal(store.listUserSessions('carol').length, 50)
  assert.equal(Object.keys(onDisk()).length, 51)
  assert.equal(store.getSession(sids[1]), null)
  assert.equal(store.getSession(sids.at(-1)).userId, 'carol')
  // Nobody else loses a session to it.
  assert.equal(store.getSession(other).userId, 'bob')
  assert.equal(store.deleteUserSessions('carol'), 50)
  assert.equal(store.deleteUserSessions('carol'), 0)
  assert.deepEqual([...store.liveUserIds()], ['bob'])
})

test('the signed sign-in state is refused when changed, cut or too old', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-04-01T00:00:00Z') })
  const signed = store.sign({ state: 's1', next: '/x' }, 15 * 60_000)
  assert.deepEqual(store.unsign(signed), { state: 's1', next: '/x' })
  const [body, mac] = signed.split('.')
  const forged = Buffer.from(JSON.stringify({ v: { state: 's1', next: '//evil.example' }, exp: Date.now() + 1e9 })).toString('base64url')
  for (const bad of [`${forged}.${mac}`, `${body}.${mac.slice(0, -2)}`, `${body}.`, body, '', null, undefined, `${body}.${'A'.repeat(43)}`]) assert.equal(store.unsign(bad), null)
  t.mock.timers.tick(15 * 60_000 - 1)
  assert.deepEqual(store.unsign(signed), { state: 's1', next: '/x' })
  t.mock.timers.tick(1)
  assert.equal(store.unsign(signed), null)
  // The key that signs is kept for the next start, readable by the gate only.
  assert.equal(fs.statSync(path.join(dir, 'secret')).mode & 0o777, 0o600)
  assert.equal(fs.statSync(path.join(dir, 'sessions.json')).mode & 0o777, 0o600)
})

test('a sign-in that ends because of the bound is told, so its connections can be closed', () => {
  const told = []
  store.onSessionEvicted((key) => told.push(key))
  const sids = []
  for (let i = 0; i < 52; i += 1) sids.push(store.createSession('evicted-person', { via: 'github' }))
  assert.equal(store.listUserSessions('evicted-person').length, 50)
  assert.equal(told.length, 2)
  for (const key of told) assert.equal(store.listUserSessions('evicted-person').some((s) => s.key === key), false)
  // A listener that throws never stops a sign-in.
  store.onSessionEvicted(() => { throw new Error('boom') })
  assert.ok(store.createSession('evicted-person', { via: 'github' }))
  store.onSessionEvicted(null)
})

test('the cookie of a browser is due again ten minutes after it was last set, for a session in use only', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-01T00:00:00Z') })
  const sid = store.createSession('carol', { via: 'github' })
  assert.equal(store.cookieDue(sid), false, 'set a moment ago, at sign-in')
  t.mock.timers.tick(10 * 60_000)
  assert.equal(store.cookieDue(sid), false)
  t.mock.timers.tick(1)
  assert.equal(store.cookieDue(sid), true)
  assert.equal(store.cookieDue(sid), false, 'once, then not for ten minutes')
  t.mock.timers.tick(10 * 60_000 + 1)
  assert.equal(store.cookieDue(sid), true)
  for (const none of ['', null, undefined, 'unknown', 'x'.repeat(200)]) assert.equal(store.cookieDue(none), false)
  // Past its year, or ended: no cookie.
  t.mock.timers.tick(365 * DAY + 1)
  assert.equal(store.cookieDue(sid), false)
  const gone = store.createSession('carol', { via: 'github' })
  t.mock.timers.tick(3_600_000)
  store.deleteSession(gone)
  assert.equal(store.cookieDue(gone), false)
  store.deleteUserSessions('carol')
})

test('hand-offs to the phone app are bounded on their own and never end a browser sign-in', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-05-01T00:00:00Z') })
  const told = []
  store.onSessionEvicted((key) => told.push(key))
  t.after(() => store.onSessionEvicted(null))
  // Fifty browser sign-ins, the bound: all are older and less recently used than any hand-off below.
  const browsers = []
  for (let i = 0; i < 50; i += 1) { browsers.push(store.createSession('dave', { via: 'github' })); t.mock.timers.tick(1000) }
  const apps = []
  for (let i = 0; i < 5; i += 1) { apps.push(store.createSession('dave', { via: 'ios-app' })); t.mock.timers.tick(1000) }
  assert.equal(store.listUserSessions('dave').length, 55)
  assert.deepEqual(told, [])
  // The oldest hand-off is used again: the second oldest is now the least recently used one.
  t.mock.timers.tick(3600_000)
  assert.equal(store.getSession(apps[0]).via, 'ios-app')
  for (let i = 0; i < 100; i += 1) { apps.push(store.createSession('dave', { via: 'ios-app' })); t.mock.timers.tick(1000) }
  const mine = store.listUserSessions('dave')
  assert.equal(mine.filter((s) => s.via === 'ios-app').length, 5, 'the five most recently used hand-offs are kept')
  assert.equal(mine.filter((s) => s.via === 'github').length, 50, 'no browser sign-in ended')
  for (const sid of browsers) assert.equal(store.getSession(sid).userId, 'dave')
  assert.equal(store.getSession(apps[1]), null)
  assert.equal(store.getSession(apps.at(-1)).userId, 'dave')
  // Each hand-off that ended was told, so its connections close; no browser session was.
  assert.equal(told.length, 100)
  assert.equal(told[0], store.sessionKey(apps[1]))
  assert.ok(!browsers.some((sid) => told.includes(store.sessionKey(sid))))
  // A browser sign-in past fifty ends the least recently used browser sign-in, not a hand-off.
  told.length = 0
  store.createSession('dave', { via: 'github' })
  assert.equal(told.length, 1)
  assert.equal(store.listUserSessions('dave').filter((s) => s.via === 'ios-app').length, 5)
  store.deleteUserSessions('dave')
})
