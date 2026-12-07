// Round 15 hunt: the two warnings of round 15 (a date that is not one in the release notes, an odd record in a
// file kept for notifications) in the nightly run. The rule of the page: the admins get a notification when a
// check fails that did not fail the night before. A warning is not a failure: it tells nobody and the night is green.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { newKeys } from './push.mjs'
import { createStatus, notesOf } from './status.mjs'
import { SELFTEST_BODY, createSelfTest, noticeFilesCheck } from './selftest.mjs'

const DASH = String.fromCharCode(0x2014)

test('Self-test, nightly: a warning of the release notes or of the files kept for notifications tells nobody, a failure of the same check does, once, by its id', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'vertex-warn26-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  let clock = Date.parse('2026-11-11T12:00:00Z')
  const told = [], admins = [{ login: 'ada', role: 'admin' }, { login: 'eve', role: 'admin' }]
  const env = { LITELLM_BASE_URL: 'http://litellm.internal:4000/v1', LITELLM_API_KEY: 'sk-main-0000' }
  const status = createStatus({ authDir: dir, env, now: () => clock, fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ data: [{ id: 'spark' }, { id: 'spark-stt' }, { id: 'spark-tts' }] }) }) })
  status.volume = () => ({ total: 100 * 2 ** 30, free: 50 * 2 ** 30 })
  status.backup = () => ({ at: new Date(clock - 3 * 3_600_000).toISOString(), ok: true, message: '', snapshot: 'abc', verifiedAt: new Date(clock - 5 * 3_600_000).toISOString() })
  const publicKey = newKeys().publicKey
  let file = [{ id: 'r15', date: '2026-11-12', title: 'Round 15', items: ['one'] }]
  const selfTest = createSelfTest({ status, agent: async () => ({ status: 200 }), push: async () => ({ publicKey, devices: [{ id: 'a' }] }), sparks: () => ({ canAct: true, get: async () => ({ nodes: [{ node: 'gpu-1', ok: true }] }) }), authDir: dir, noticesDir: dir, notes: () => notesOf(() => JSON.stringify(file)), storagePath: join(dir, 'selftest.json'), env, now: () => clock, everyMs: 0, admins: () => admins, notify: async (user, notice) => { told.push([user.login, notice]) } })
  t.after(() => selfTest.dispose())
  const night = async () => { clock += 86_400_000; return selfTest.tick() }
  const state = (run, id) => run.checks.find((c) => c.id === id).state
  const kept = () => JSON.parse(fs.readFileSync(join(dir, 'selftest.json'), 'utf8'))

  const green = await night()
  assert.deepEqual([green.ok, state(green, 'release-notes'), state(green, 'notice-files')], [true, 'ok', 'ok'])

  // Both warnings at once: the night stays green, nobody is told, and no check is kept as failing.
  file = [{ id: 'r16', date: 'soon', title: 'Round 16', items: ['one'] }, ...file]
  fs.writeFileSync(join(dir, 'inbox.json'), JSON.stringify({ version: 1, people: { 7: { items: [{ id: 'n1' }, 'odd'] } } }))
  const warned = await night()
  assert.deepEqual([warned.ok, state(warned, 'release-notes'), state(warned, 'notice-files'), warned.nowFails], [true, 'warn', 'warn', []])
  assert.deepEqual(told, [])
  assert.deepEqual([kept().nights[0].ok, kept().nights[0].fails, kept().nights[0].failIds], [true, [], []])
  assert.deepEqual(selfTest.history().failing, [])
  // Each warning says what to do, and the page counts them as "to look at".
  for (const id of ['release-notes', 'notice-files']) assert.ok(warned.checks.find((c) => c.id === id).todo, id)
  assert.equal(warned.counts.warn, 2)

  // The release notes turn into an empty list: a failure, told once to each admin, against the green night of the warnings.
  file = []
  const failed = await night()
  assert.deepEqual([failed.ok, failed.nowFails], [false, ['release-notes']])
  assert.deepEqual(told.map(([login, notice]) => [login, notice.title]), [['ada', 'Self-test: Release notes (changes.json) now fails'], ['eve', 'Self-test: Release notes (changes.json) now fails']])
  assert.match(told[0][1].body, /^Since the last green night \(13 Nov\), now failing: Release notes \(changes\.json\)\./)
  // The check that only warns is counted with the ones that still pass, never with the failing ones.
  assert.ok(failed.since.passes.includes('Files kept for notifications') && !failed.since.fails.includes('Files kept for notifications'))
  for (const [, notice] of told) assert.ok(notice.body.length <= 300 && !notice.body.includes(DASH))
  assert.deepEqual([kept().nights[0].fails, kept().nights[0].failIds], [['Release notes (changes.json)'], ['release-notes']])

  // Still failing the night after: nobody is told again, two nights by its id. Back to a warning: green, nobody told.
  await night()
  assert.equal(told.length, 2)
  assert.deepEqual(selfTest.history().failing, [{ name: 'Release notes (changes.json)', nights: 2, since: '2026-11-14' }])
  file = [{ id: 'r16', date: '2026-11-12 (draft)', title: 'Round 16', items: ['one'] }]
  const back = await night()
  assert.deepEqual([back.ok, state(back, 'release-notes'), back.nowFails], [true, 'warn', []])
  assert.equal(told.length, 2)
})

test('Self-test: the intro of the page names Foundry, which the gate asks too', () => {
  const intro = SELFTEST_BODY.match(/<p class="mut"[^>]*>(One click asks[\s\S]*?)<\/p>/)[1]
  assert.match(intro, /Foundry/)
  assert.match(intro, /the backups, the release notes and the files kept for notifications\./)
  assert.ok(!intro.includes(DASH))
})

const gone = () => { throw Object.assign(new Error('no such file'), { code: 'ENOENT' }) }
const only = (name, data) => async (file) => { if (!file.endsWith(name)) gone(); return JSON.stringify(data) }

test('Self-test, files kept for notifications: the list round 15 added to the reminders ahead (handed) is read like the others', async () => {
  const at = '2026-11-11T09:00:00.000Z'
  // What the gate writes since round 15: the hours an In an hour became, beside the four older lists.
  const good = await noticeFilesCheck('/data/auth', only('reminders-ahead.json', { version: 1, people: { 7: { ahead: [], told: [], due: [], acts: [], handed: [{ tag: 'reminder:a:1', of: 'reminder:a:0', at }] } } }))
  assert.equal(good.state, 'ok', good.says)
  // That list as something else: the record is not what the gate writes, and the check says so.
  const odd = await noticeFilesCheck('/data/auth', only('reminders-ahead.json', { version: 1, people: { 7: { ahead: [], handed: 'reminder:a:1' } } }))
  assert.equal(odd.state, 'warn', odd.says)
  assert.match(odd.says, /the reminders ahead \(reminders-ahead\.json\): 1 of 1 record is not what the gate writes/)
  assert.match(odd.says, /in reminders-ahead\.json the list that is not one, and keeps the other lists of the record/)
})

test('Self-test, files kept for notifications: titles that are not a list are named as what is left out, the tags are kept', async () => {
  const out = await noticeFilesCheck('/data/auth', only('later.json', { version: 1, people: { 7: { tags: ['run:a'], titles: 'A mission' } } }))
  assert.equal(out.state, 'warn')
  assert.match(out.says, /in later\.json the odd tag, every tag of a record whose list of tags is missing, or the titles when their list is not one\. A record/)
  assert.ok(!out.says.includes(DASH))
})
