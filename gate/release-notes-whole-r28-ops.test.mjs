// Round 16 hunt: the release notes of this repository (changes.json) as the gate reads them when it starts.
// The self-test check "Release notes (changes.json)" passes on them with no warning, the newest entry is the
// live one, and what people read under "what changed" (the newest entries the gate hands out) is each note
// whole: none is cut in the middle of a word.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { newKeys } from './push.mjs'
import { NOTES_KEPT, createStatus, isDay, liveOf, notesCheck, notesOf, recentOf } from './status.mjs'
import { createSelfTest } from './selftest.mjs'

const FILE = new URL('../changes.json', import.meta.url)
const text = () => fs.readFileSync(FILE, 'utf8')

test('changes.json of this repository: the check of the release notes passes with no warning, and the newest entry is the live one', () => {
  const list = JSON.parse(text()), notes = notesOf(text)
  assert.deepEqual([notes.error, notes.bad, notes.odd, notes.entries], [null, [], [], list.length])
  const check = notesCheck(notes)
  assert.deepEqual(check, { state: 'ok', says: `The release notes (changes.json) hold ${list.length} entries, and each one can be read.` })
  const live = liveOf(notes.changes, notes)
  assert.deepEqual(live, { id: list[0].id, title: list[0].title, date: list[0].date })
  assert.ok(isDay(live.date), live.date)
  const recent = recentOf(notes.changes, notes)
  assert.deepEqual(recent.map((entry) => entry.id), list.slice(0, NOTES_KEPT).map((entry) => entry.id))
  assert.deepEqual(recent.map((entry) => entry.live === true), [true, false, false, false, false])
  // An id names one release: two entries with the same id would both be "seen" once one of them is.
  assert.equal(new Set(list.map((entry) => entry.id)).size, list.length)
})

test('changes.json of this repository: each entry people are shown is handed out whole, no note and no title is cut', () => {
  const list = JSON.parse(text()), notes = notesOf(text)
  assert.equal(notes.changes.length, Math.min(NOTES_KEPT, list.length))
  notes.changes.forEach((entry, i) => {
    assert.deepEqual([entry.id, entry.date, entry.title], [list[i].id, list[i].date, list[i].title], `entry ${i + 1}`)
    assert.deepEqual(entry.items, list[i].items, `entry ${i + 1} (${list[i].id}): a note is cut or left out`)
  })
})

test('Self-test on the release notes of this repository: the line "Release notes (changes.json)" is fine, with nothing to do', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'vertex-notes-r28-ops-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  const clock = Date.parse('2026-11-12T12:00:00Z')
  const env = { LITELLM_BASE_URL: 'http://litellm.internal:4000/v1', LITELLM_API_KEY: 'sk-main-0000' }
  const status = createStatus({ authDir: dir, env, now: () => clock, fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ data: [{ id: 'spark' }] }) }) })
  status.volume = () => ({ total: 100 * 2 ** 30, free: 50 * 2 ** 30 })
  status.backup = () => null
  const selfTest = createSelfTest({ status, agent: async () => ({ status: 200 }), push: async () => ({ publicKey: newKeys().publicKey, devices: [] }), sparks: () => null, authDir: dir, noticesDir: dir, notes: () => notesOf(text), env, now: () => clock, everyMs: 0 })
  t.after(() => selfTest.dispose())
  const run = await selfTest.run({ login: 'ada', role: 'admin' })
  const line = run.checks.find((check) => check.id === 'release-notes')
  assert.deepEqual([line.name, line.state, line.todo || ''], ['Release notes (changes.json)', 'ok', ''])
  assert.match(line.says, /^The release notes \(changes\.json\) hold \d+ entries, and each one can be read\.$/)
})
