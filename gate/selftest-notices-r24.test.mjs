// Round 14 hunt: the self-test check "Files kept for notifications" against what the gate really writes.
import assert from 'node:assert/strict'
import { createECDH, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createPushGate, newKeys } from './push.mjs'
import { createStatus } from './status.mjs'
import { NOTICE_FILES, createSelfTest, failureNotice, noticeFilesCheck } from './selftest.mjs'

const DASH = String.fromCharCode(0x2014)
const subscription = () => { const ecdh = createECDH('prime256v1'); ecdh.generateKeys(); return { endpoint: `https://fcm.googleapis.com/send/${randomBytes(8).toString('hex')}`, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') } } }
const SECRET = 'Call the notary about the house', WHO = 'adalovelace'

/** A real push gate for one person, with a feed the test changes. */
async function world(t) {
  const root = await mkdtemp(join(tmpdir(), 'vertex-notices24-'))
  const ada = { id: 7, login: WHO }
  const state = { clock: Date.parse('2026-11-11T10:00:00Z'), running: true, feed: { pending: [], running: [], runs: [] } }
  const make = () => createPushGate({ storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => state.clock, everyMs: 0, known: () => true, send: async () => 201,
    people: () => (state.running ? [{ user: ada, feed: async () => ({ ...state.feed, at: new Date(state.clock).toISOString() }) }] : []) })
  let gate = make()
  t.after(async () => { await gate.idle(); gate.dispose(); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }) })
  await gate.subscribe(ada, subscription(), 'Phone')
  return { root, ada, state, gate: () => gate, tick: async (ms = 20_000) => { state.clock += ms; await gate.tick(); await gate.idle() }, restart: async () => { await gate.idle(); gate.dispose(); gate = make() } }
}

const minutes = (ms) => Math.floor(ms / 60_000).toString(36)

test('Self-test, files kept for notifications: each of the four files, as the real gate writes it today, passes, and no sentence names a person or a text', async (t) => {
  const w = await world(t)
  await w.tick()
  // Seven approvals wait: five are told (inbox, badge), two are left for later (later.json). One reminder is due, one is to come.
  const due = w.state.clock - 60_000, soon = w.state.clock + 3_600_000
  w.state.feed = { ...w.state.feed,
    pending: [1, 2, 3, 4, 5, 6, 7].map((n) => ({ id: `approval:s${n}:c1`, kind: 'approval', title: `${SECRET} ${n}`, message: SECRET, sessionId: `s${n}` })),
    reminders: [{ id: `reminder:aaaaaaaaaaaa:${minutes(due)}`, kind: 'reminder', sessionId: 's1', title: SECRET, message: SECRET, dueAt: new Date(due).toISOString() }],
    ahead: [{ id: `reminder:bbbbbbbbbbbb:${minutes(soon)}`, sessionId: 's2', title: SECRET, dueAt: new Date(soon).toISOString() }] }
  await w.tick()
  // The person looks (the badge keeps when), reads one notice, and their agent stops: In an hour pressed on the notification is kept by the gate.
  await w.gate().seen(w.ada)
  w.state.running = false
  const taken = await w.gate().inbox.reminderAct(w.ada, { act: 'later', tag: `reminder:aaaaaaaaaaaa:${minutes(due)}` })
  assert.equal(taken.kept, true, 'the gate took In an hour: it is kept in acts')
  await w.gate().idle()
  const there = NOTICE_FILES.filter((f) => fs.existsSync(join(w.root, f.file))).map((f) => f.file)
  assert.deepEqual(there, NOTICE_FILES.map((f) => f.file), 'the scenario wrote all four files')
  for (const f of NOTICE_FILES) assert.ok(Object.keys(JSON.parse(await readFile(join(w.root, f.file), 'utf8')).people).length > 0, `${f.file} holds a record`)
  const out = await noticeFilesCheck(w.root)
  assert.deepEqual([out.state, out.says], ['ok', 'The files kept for notifications (later.json, reminders-ahead.json, badge.json, inbox.json) can be read as what they should be.'])
  // After a restart the gate reads them back and writes them again: still fine.
  await w.restart(); await w.tick(); await w.tick(3_700_000)
  assert.equal((await noticeFilesCheck(w.root)).state, 'ok')
  for (const text of [out.says, out.todo ?? '']) assert.ok(!text.includes(SECRET) && !text.includes(WHO) && !text.includes(DASH))
})


test('Self-test, files kept for notifications: the nightly run tells the admins once when the check starts to fail, counts its nights by its id, and says nothing of what a file holds', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'vertex-notices24-night-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  let clock = Date.parse('2026-11-11T12:00:00Z')
  const told = [], admins = [{ login: 'ada', role: 'admin' }, { login: 'eve', role: 'admin' }]
  // Everything else works (a stand-in model route, a backup of this night), so that this check alone changes.
  const env = { LITELLM_BASE_URL: 'http://litellm.internal:4000/v1', LITELLM_API_KEY: 'sk-main-0000' }
  const status = createStatus({ authDir: dir, env, now: () => clock, fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ data: [{ id: 'spark' }, { id: 'spark-stt' }, { id: 'spark-tts' }] }) }) })
  status.volume = () => ({ total: 100 * 2 ** 30, free: 50 * 2 ** 30 })
  status.backup = () => ({ at: new Date(clock - 3 * 3_600_000).toISOString(), ok: true, message: '', snapshot: 'abc', verifiedAt: new Date(clock - 5 * 3_600_000).toISOString() })
  const publicKey = newKeys().publicKey
  const selfTest = createSelfTest({ status, agent: async () => ({ status: 200 }), push: async () => ({ publicKey, devices: [{ id: 'a' }] }), sparks: () => ({ canAct: true, get: async () => ({ nodes: [{ node: 'gpu-1', ok: true }] }) }), authDir: dir, noticesDir: dir, storagePath: join(dir, 'selftest.json'), env, now: () => clock, everyMs: 0, admins: () => admins, notify: async (user, notice) => { told.push([user.login, notice]) } })
  const night = async () => { clock += 86_400_000; return selfTest.tick() }
  // A green night first, with the four files as the gate keeps them.
  fs.writeFileSync(join(dir, 'inbox.json'), JSON.stringify({ version: 1, people: { 7: { login: WHO, items: [{ id: 'n1', title: SECRET }] } } }))
  const green = await night()
  assert.deepEqual(green.checks.filter((c) => c.state === 'fail').map((c) => [c.id, c.says]), [])
  assert.equal(green.checks.find((c) => c.id === 'notice-files').state, 'ok')
  assert.deepEqual(told, [])
  // The inbox file is cut in the middle: the check fails, and each admin is told once.
  fs.writeFileSync(join(dir, 'inbox.json'), `{"version":1,"people":{"7":{"login":"${WHO}","items":[{"id":"n1","title":"${SECRET}`)
  const first = await night()
  assert.deepEqual(first.nowFails, ['notice-files'])
  assert.deepEqual(told.map(([login, notice]) => [login, notice.title, notice.kind]), [['ada', 'Self-test: Files kept for notifications now fails', 'upkeep'], ['eve', 'Self-test: Files kept for notifications now fails', 'upkeep']])
  const body = told[0][1].body
  assert.match(body, /^Since the last green night \(12 Nov\), now failing: Files kept for notifications\./)
  assert.match(body, /the notification inbox \(inbox\.json\) is not JSON/)
  assert.ok(body.endsWith('The Self-test page says what to do.') && body.length <= 300)
  for (const [, notice] of told) for (const text of [notice.title, notice.body, notice.tag]) assert.ok(!text.includes(SECRET) && !text.includes(WHO) && !text.includes(DASH), text)
  // The night after it still fails: nobody is told again, and the page counts two nights for this check, by its id.
  const second = await night()
  assert.deepEqual([second.ok, second.nowFails], [false, []])
  assert.equal(told.length, 2)
  const history = selfTest.history()
  assert.deepEqual(history.failing, [{ name: 'Files kept for notifications', nights: 2, since: '2026-11-13' }])
  const kept = JSON.parse(fs.readFileSync(join(dir, 'selftest.json'), 'utf8'))
  assert.deepEqual(kept.nights.slice(0, 2).map((n) => [n.day, n.fails, n.failIds]), [['2026-11-14', ['Files kept for notifications'], ['notice-files']], ['2026-11-13', ['Files kept for notifications'], ['notice-files']]])
  assert.ok(!JSON.stringify(kept).includes(SECRET) && !JSON.stringify(kept).includes(WHO), 'nothing of the file is kept with the runs')
  // The gate writes the file again: green, and a later failure is told anew.
  fs.writeFileSync(join(dir, 'inbox.json'), JSON.stringify({ version: 1, people: {} }))
  assert.equal((await night()).ok, true)
  fs.writeFileSync(join(dir, 'badge.json'), '[]')
  await night()
  assert.equal(told.length, 4)
  assert.match(told[3][1].body, /the number on the app's icon \(badge\.json\) is not an object/)
  selfTest.dispose()
})

test('Self-test, files kept for notifications: read while the gate writes them again and again, a file is always whole', async (t) => {
  const w = await world(t)
  await w.tick()
  let writing = true
  const states = new Set()
  // The gate tells one thing after the other (each one writes the inbox and the badge again) while the check reads.
  const writer = (async () => { for (let n = 0; n < 150; n++) { await w.gate().notify(w.ada, { kind: 'upkeep', tag: `t${n % 60}`, title: `${SECRET} ${n}`, body: 'x'.repeat(250) }); if (n % 10 === 0) await new Promise((resolve) => { setImmediate(resolve) }) } writing = false })()
  while (writing) { const out = await noticeFilesCheck(w.root); states.add(out.state); if (out.state !== 'ok') assert.fail(out.says) }
  await writer
  await w.gate().idle()
  assert.deepEqual([...states], ['ok'])
  // No temporary file is taken for one of the four, and none is left.
  assert.deepEqual(fs.readdirSync(w.root).filter((name) => name.endsWith('.tmp')), [])
})

test('Self-test, files kept for notifications: a very large inbox is read, and an odd record in it is counted, not shown', async () => {
  const people = {}
  for (let p = 0; p < 2000; p++) people[`login${p}`] = { login: `login${p}`, items: Array.from({ length: 50 }, (_, i) => ({ id: `n${p}-${i}`, kind: 'answer', tag: `turn:${i}`, title: SECRET, body: 'b'.repeat(300), at: '2026-11-11T09:00:00.000Z' })) }
  const text = JSON.stringify({ version: 1, people })
  assert.ok(text.length > 40 * 2 ** 20 / 2, 'tens of megabytes')
  const read = async (file) => { if (file.endsWith('inbox.json')) return text; throw Object.assign(new Error('gone'), { code: 'ENOENT' }) }
  const fine = await noticeFilesCheck('/data/auth', read)
  assert.deepEqual([fine.state, fine.says], ['ok', 'The files kept for notifications (later.json, reminders-ahead.json, badge.json, inbox.json) can be read as what they should be; 3 of the 4 are not written yet.'])
  people.login7.items.push(SECRET); people.login9.items = SECRET
  const odd = await noticeFilesCheck('/data/auth', async (file) => { if (file.endsWith('inbox.json')) return JSON.stringify({ version: 1, people }); throw Object.assign(new Error('gone'), { code: 'ENOENT' }) })
  assert.deepEqual([odd.state, odd.says], ['warn', 'The files kept for notifications can be read, but not every record: the notification inbox (inbox.json): 2 of 2000 records are not what the gate writes. The gate does not leave the whole record out, only what is odd in it: in inbox.json the odd entry, or the record when its list of entries is missing. A record that is not an object is left out whole.'])
  // A reader that fails with words of its own (a path, a login): only a short code is said, never the message.
  const closed = await noticeFilesCheck('/data/auth', async (file) => { throw Object.assign(new Error(`EACCES: permission denied, open '${file}' of ${WHO}`), { code: file.endsWith('later.json') ? 'EACCES' : undefined }) })
  assert.equal(closed.state, 'fail')
  assert.match(closed.says, /what was left for later \(later\.json\) cannot be opened \(EACCES\); the reminders ahead \(reminders-ahead\.json\) cannot be opened \(read error\)/)
  assert.ok(!closed.says.includes(WHO) && !closed.says.includes('/data/auth') && !closed.says.includes('permission denied'))
})
