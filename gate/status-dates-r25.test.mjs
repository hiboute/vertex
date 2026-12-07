// Round 15: a date of the release notes that is a text but not a date is named by the self-test and shown nowhere.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { isDay, liveOf, liveWords, notesCheck, notesOf, recentOf, recentWords } from './status.mjs'

const DASH = String.fromCharCode(0x2014)
const entry = (id, date, title = `Round ${id}`) => ({ id, date, title, items: ['One thing'] })
const read = (list) => notesOf(() => JSON.stringify(list))

test('Release notes: what counts as a date', () => {
  for (const text of ['2026-11-12', '2024-02-29', '2026-11-12T10:00:00Z', '2026-11-12 10:00']) assert.equal(isDay(text), true, text)
  for (const text of ['soon', '', ' ', '2026', '12/11/2026', 'November 12, 2026', '2026-02-31', '2026-13-01', '2026-11-12 soon', 'on 2026-11-12', 20261112, null, undefined, {}, ['2026-11-12']]) assert.equal(isDay(text), false, String(text))
})

test('Release notes: a date that is a text but not a date is named by the self-test (a warning, the entry stays) and is shown with no date', () => {
  const notes = read([entry('r15', 'soon'), entry('r14', '2026-11-11'), entry('r13', 2026), entry('r12', ''), { id: 'r11', title: 'No date', items: [] }, entry('r10', { a: 1 })])
  // The entry stays, in its place, with an empty date; a real date is kept as written.
  assert.deepEqual(notes.changes.map((c) => [c.id, c.date]), [['r15', ''], ['r14', '2026-11-11'], ['r13', ''], ['r12', ''], ['r11', '']])
  assert.deepEqual(notes.bad, [])
  assert.deepEqual(notes.odd, [{ place: 1, why: 'has a date that is not a date ("soon")' }, { place: 3, why: 'has a date that is not a date ("2026")' }, { place: 6, why: 'has a date that is an object, not a text' }])

  // The self-test: a warning that names the entries by their place, and says what people see.
  const check = notesCheck(notes)
  assert.equal(check.state, 'warn')
  assert.equal(check.says, 'The release notes (changes.json) hold 6 entries, and each one can be read. 3 entries are kept without their date, which is not a date: entry 1 has a date that is not a date ("soon"); entry 3 has a date that is not a date ("2026"); entry 6 has a date that is an object, not a text. The Status page and "what changed" show them with no date.')
  assert.equal(check.todo, 'Write the date as year-month-day (2026-11-12) in changes.json in the repository and merge: the next image has it.')
  assert.ok(!(check.says + check.todo).includes(DASH))
  const one = notesCheck(read([entry('r15', '2026-11-12'), entry('r14', 'soon')]))
  assert.deepEqual([one.state, one.says], ['warn', 'The release notes (changes.json) hold 2 entries, and each one can be read. One entry is kept without its date, which is a text but not a date: entry 2 has a date that is not a date ("soon"). The Status page and "what changed" show it with no date.'])

  // Status: the live line and the list show the title and the id, and no "soon".
  const live = liveOf(notes.changes, notes), recent = recentOf(notes.changes, notes)
  assert.deepEqual(live, { id: 'r15', title: 'Round r15', date: '' })
  assert.equal(liveWords({ live }), 'Live: Round r15 (entry r15 of the release notes).')
  assert.deepEqual(recentWords({ recent }).rows.slice(0, 3), ['Round r15 (entry r15), live', '2026-11-11: Round r14 (entry r14)', 'Round r13 (entry r13)'])
  assert.ok(!JSON.stringify([notes.changes, live, recent]).includes('soon'))
})

test('Release notes: a date that is not one beside an entry that cannot be read, a long one, many of them, and none', () => {
  // With an entry left out: both are said, and it stays a warning while an entry is kept.
  const mixed = notesCheck(read([entry('r15', 'soon'), null]))
  assert.deepEqual([mixed.state, mixed.says], ['warn', 'The release notes (changes.json) hold 2 entries, counted from the top of the file. One is left out: entry 2 is null. The other entry is kept. One entry is kept without its date, which is a text but not a date: entry 1 has a date that is not a date ("soon"). The Status page and "what changed" show it with no date.'])
  // A date of an entry that is left out is not named: the entry is not shown at all.
  const out = read([{ id: '', date: 'soon', items: [] }, entry('r14', '2026-11-11')])
  assert.deepEqual(out.odd, [])
  // A long text is cut in the sentence, and more than five are counted.
  const long = read([entry('r15', 'x'.repeat(500))])
  assert.equal(long.odd[0].why, `has a date that is not a date ("${'x'.repeat(40)}")`)
  const many = notesCheck(read(Array.from({ length: 7 }, (_, i) => entry(`r${i}`, 'soon'))))
  assert.match(many.says, /7 entries are kept without their date, .*entry 5 has a date that is not a date \("soon"\); and 2 more\. The Status page/)
  // Every date fine, or what an older caller hands over (no `odd`): as before.
  assert.deepEqual(notesCheck(read([entry('r15', '2026-11-12'), entry('r14', '')])), { state: 'ok', says: 'The release notes (changes.json) hold 2 entries, and each one can be read.' })
  assert.equal(notesCheck({ changes: [], entries: 1, bad: [], error: null }).state, 'ok')
  for (const text of ['{', '"x"']) assert.deepEqual(notesOf(() => text).odd, [])
  // This repository's own release notes: every date is one.
  const own = notesOf(() => fs.readFileSync(new URL('../changes.json', import.meta.url), 'utf8'))
  assert.deepEqual(own.odd, [])
  assert.equal(notesCheck(own).state, 'ok')
})
