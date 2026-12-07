// Round 15 hunt: `isDay` on the forms a person really writes in changes.json.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

import { isDay, liveOf, notesCheck, notesOf, recentOf, recentWords } from './status.mjs'

test('a date is a day of the calendar, alone or followed by a time a clock can read', () => {
  for (const good of ['2026-11-12', '2024-02-29', '2000-02-29', '9999-12-31', '2026-11-12T10:00', '2026-11-12 10:00', '2026-11-12T10:00:00Z', '2026-11-12T10:00:00.000Z',
    '2026-11-12T10:00:00+02:00', '2026-11-12T10:00+0200', '2026-11-12 10:00 +02:00', '2026-11-12T23:59:59-11:30']) assert.equal(isDay(good), true, good)
  for (const bad of ['2026-02-29', '2100-02-29', '2026-13-01', '2026-00-10', '2026-11-00', '2026-11-31', '2026-11-12T25:00', '2026-11-12T10:60', '2026-11-12T10:00:61', '2026-11-12T10:00:00+25:00',
    '2026-11-12T', '2026-11-12 10', '2026-11-123', '2026-11-12x', '2026-11-12 soon', ' 2026-11-12', '12/11/2026', '2026', 'soon', '', null, 20261112]) assert.equal(isDay(bad), false, String(bad))
})

test('what follows the day is a time, never other words the clock of the gate happens to accept', () => {
  // The runtime reads "2026-11-12 (draft)" as that day, "2026-11-12 June" as a day of June and "2026-11-12 PST" as a zone.
  for (const bad of ['2026-11-12 (draft)', '2026-11-12 June', '2026-11-12 PST', '2026-11-12 10:00 pm', '2026-11-12 (soon)']) assert.equal(isDay(bad), false, bad)
  const notes = notesOf(() => JSON.stringify([{ id: 'a', date: '2026-11-12 (draft)', title: 'A', items: ['one'] }, { id: 'b', date: '2026-11-10', title: 'B', items: ['two'] }]))
  assert.deepEqual(notes.changes.map((c) => c.date), ['', '2026-11-10'])
  assert.deepEqual(notes.odd, [{ place: 1, why: 'has a date that is not a date ("2026-11-12 (draft)")' }])
  assert.equal(notesCheck(notes).state, 'warn')
  assert.equal(liveOf(notes.changes, notes).date, '')
  const rows = recentWords({ recent: recentOf(notes.changes, notes) }).rows
  assert.deepEqual(rows, ['A (entry a), live', '2026-11-10: B (entry b)'])
})

test('the first years of the calendar are days like the others', () => {
  // Year 0099 and year 0100 are told apart by nothing a person wrote.
  assert.equal(isDay('0099-12-31'), isDay('0100-01-01'))
  assert.equal(isDay('0001-01-01'), true)
  assert.equal(isDay('0000-02-29'), true) // year 0000 is a leap year of this calendar
  assert.equal(isDay('0001-02-29'), false)
})

test('the release notes of this repository: every entry has a date, and the check says all is well', () => {
  const text = fs.readFileSync(new URL('../changes.json', import.meta.url), 'utf8')
  const notes = notesOf(() => text)
  assert.equal(notes.error, null)
  assert.deepEqual(notes.bad, [])
  assert.deepEqual(notes.odd, [])
  const check = notesCheck(notes)
  assert.equal(check.state, 'ok', check.says)
  // Each entry of the file, not only the five the gate hands out.
  for (const entry of JSON.parse(text)) assert.equal(isDay(entry.date), true, `${entry.id}: ${entry.date}`)
  for (const entry of notes.changes) assert.equal(isDay(entry.date), true)
})
