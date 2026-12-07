// Round 14 hunt: the last readable entries of the release notes on the Status page (`recentOf`, `gate.recent`).
import assert from 'node:assert/strict'
import test from 'node:test'
import { NOTES_KEPT, liveOf, liveWords, notesOf, recentOf, recentWords } from './status.mjs'

const DASH = String.fromCharCode(0x2014)
const read = (list) => notesOf(() => JSON.stringify(list))
const recent = (list) => { const notes = read(list); return recentOf(notes.changes, notes) }
const entry = (id, more = {}) => ({ id, date: '2026-11-19', title: `Round ${id}`, items: ['One thing.'], ...more })

test('Status, the last entries: the same id twice in the release notes marks one entry as live, the newest', () => {
  const list = recent([entry('r14'), entry('r13'), entry('r14', { title: 'An older entry with the id of the newest', date: '2026-10-01' })])
  assert.deepEqual(list.map((e) => [e.id, e.live === true]), [['r14', true], ['r13', false], ['r14', false]])
  assert.deepEqual(recentWords({ recent: list }).rows.filter((row) => row.endsWith(', live')), ['2026-11-19: Round r14 (entry r14), live'])
  // Two ids that only differ after the place where an id is cut: one is live.
  const long = 'x'.repeat(130)
  assert.deepEqual(recent([entry(`${long}a`), entry(`${long}b`)]).map((e) => e.live === true), [true, false])
  // The newest cannot be read: nothing is live, also when an older entry is there twice.
  assert.deepEqual(recent([null, entry('r13'), entry('r13')]).map((e) => 'live' in e), [false, false])
})

test('Status, the last entries: a date or a title that is not a text is left out, never written as "[object Object]"', () => {
  const list = recent([entry('r14', { date: { year: 2026 }, title: ['Round', 14] }), entry('r13', { date: true, title: { en: 'Round 13' } }), entry('r12', { date: 20261101, title: 12 }), entry('r11', { date: '  2026-10-01 ', title: '   ' }), entry('r10', { date: null, title: null })])
  assert.deepEqual(list, [{ id: 'r14', title: '', date: '', live: true }, { id: 'r13', title: '', date: '' }, { id: 'r12', title: '12', date: '' }, { id: 'r11', title: '', date: '2026-10-01' }, { id: 'r10', title: '', date: '' }])
  const words = recentWords({ recent: list })
  assert.deepEqual(words.rows, ['r14 (entry r14), live', 'r13 (entry r13)', '12 (entry r12)', '2026-10-01: r11 (entry r11)', 'r10 (entry r10)'])
  const notes = read([entry('r14', { date: { year: 2026 }, title: ['Round', 14] })])
  assert.equal(liveWords({ live: liveOf(notes.changes, notes) }), 'Live: r14 (entry r14 of the release notes).')
  for (const text of [words.head, ...words.rows]) assert.ok(!/object Object|undefined|null|NaN/.test(text) && !text.includes(DASH), text)
})

test('Status, the last entries: fewer than five, more than five, long titles and what the page is given', () => {
  assert.equal(NOTES_KEPT, 5)
  assert.deepEqual(recentWords({ recent: recent([]) }), { head: '', rows: [] })
  assert.equal(recentWords({ recent: recent([entry('r1')]) }).head, 'The release notes of this image hold one entry that can be read:')
  for (const n of [2, 3, 4]) {
    const words = recentWords({ recent: recent(Array.from({ length: n }, (_, i) => entry(`r${n - i}`))) })
    assert.equal(words.head, `The last ${n} entries of the release notes that can be read, the newest first:`)
    assert.equal(words.rows.length, n)
  }
  // Nine entries, two of them not entries: the five newest that can be read, in the order of the file.
  const nine = recent([entry('r9'), 7, entry('r8'), entry('r7'), { id: 'r6' }, entry('r5'), entry('r4'), entry('r3'), entry('r2')])
  assert.deepEqual(nine.map((e) => e.id), ['r9', 'r8', 'r7', 'r5', 'r4'])
  assert.deepEqual(nine.filter((e) => e.live).map((e) => e.id), ['r9'])
  // (A date that is not a date, also a number, is left empty since round 15: gate/status-dates-r25.test.mjs.)
  // A very long title, id and date are cut, and the answer holds nothing else of an entry (no items).
  const [big] = recent([entry('i'.repeat(500), { title: 'T'.repeat(5000), date: `2026-11-12T10:00:00.${'0'.repeat(480)}Z`, items: ['secret item'], extra: 'more' })])
  assert.deepEqual([big.id.length, big.title.length, big.date.length, Object.keys(big).sort()], [120, 120, 40, ['date', 'id', 'live', 'title']])
  // The page never lists more than five, whatever it is given, and skips what is not an entry.
  const words = recentWords({ recent: [null, 'x', { id: ' ' }, ...Array.from({ length: 9 }, (_, i) => ({ id: `e${i}`, title: '', date: '' }))] })
  assert.equal(words.rows.length, 5)
  assert.equal(words.head, 'The last 5 entries of the release notes that can be read, the newest first:')
  for (const bad of [null, undefined, {}, { recent: 'r14' }, { recent: { id: 'r14' } }]) assert.deepEqual(recentWords(bad), { head: '', rows: [] })
  // An unreadable file: nothing to list.
  const none = notesOf(() => '{')
  assert.deepEqual(recentOf(none.changes, none), [])
})
