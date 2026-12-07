// Round 16: a date of the release notes that is not a text at all (a list, an object, true) is named by the
// self-test too, by what it is and never by its value.
import assert from 'node:assert/strict'
import test from 'node:test'
import { liveOf, liveWords, notesCheck, notesOf, recentOf } from './status.mjs'

const DASH = String.fromCharCode(0x2014)
const entry = (id, date, title = `Round ${id}`) => ({ id, date, title, items: ['One thing'] })
const read = (list) => notesOf(() => JSON.stringify(list))

test('Release notes: a date that is a list, an object or true is named by the self-test, and its value is not printed', () => {
  const secret = 'walrus-9431'
  const notes = read([entry('r16', [secret, '2026-11-12']), entry('r15', { day: secret }), entry('r14', true), entry('r13', false), entry('r12', '2026-11-08'), entry('r11', [])])
  // Each entry stays, in its place, with an empty date (the gate hands out the first five).
  assert.deepEqual(notes.changes.map((c) => [c.id, c.date]), [['r16', ''], ['r15', ''], ['r14', ''], ['r13', ''], ['r12', '2026-11-08']])
  assert.deepEqual(notes.bad, [])
  assert.deepEqual(notes.odd, [
    { place: 1, why: 'has a date that is a list, not a text' },
    { place: 2, why: 'has a date that is an object, not a text' },
    { place: 3, why: 'has a date that is true or false, not a text' },
    { place: 4, why: 'has a date that is true or false, not a text' },
    { place: 6, why: 'has a date that is a list, not a text' },
  ])
  const check = notesCheck(notes)
  assert.equal(check.state, 'warn')
  assert.equal(check.says, 'The release notes (changes.json) hold 6 entries, and each one can be read. 5 entries are kept without their date, which is not a date: entry 1 has a date that is a list, not a text; entry 2 has a date that is an object, not a text; entry 3 has a date that is true or false, not a text; entry 4 has a date that is true or false, not a text; entry 6 has a date that is a list, not a text. The Status page and "what changed" show them with no date.')
  assert.equal(check.todo, 'Write the date as year-month-day (2026-11-12) in changes.json in the repository and merge: the next image has it.')
  // Nothing of the value: not the text inside, not "[object Object]", not "true".
  const said = JSON.stringify([notes.odd, check, notes.changes, liveOf(notes.changes, notes), recentOf(notes.changes, notes)])
  for (const word of [secret, 'object Object', '2026-11-12,', '"true"', '(true)']) assert.ok(!said.includes(word), word)
  assert.ok(!said.includes(DASH))
  assert.equal(liveWords({ live: liveOf(notes.changes, notes) }), 'Live: Round r16 (entry r16 of the release notes).')
})

test('Release notes: one such date alone, beside a text that is not a date, beside an entry left out, and no date at all', () => {
  const one = notesCheck(read([entry('r16', '2026-11-12'), entry('r15', ['soon'])]))
  assert.deepEqual([one.state, one.says], ['warn', 'The release notes (changes.json) hold 2 entries, and each one can be read. One entry is kept without its date, which is not a date: entry 2 has a date that is a list, not a text. The Status page and "what changed" show it with no date.'])
  // Only texts (and a number, read as its digits, as before): the words of round 15 stand.
  const texts = notesCheck(read([entry('r16', 'soon'), entry('r15', 20261112)]))
  assert.equal(texts.says, 'The release notes (changes.json) hold 2 entries, and each one can be read. 2 entries are kept without their date, which is a text but not a date: entry 1 has a date that is not a date ("soon"); entry 2 has a date that is not a date ("20261112"). The Status page and "what changed" show them with no date.')
  // Both kinds: neither is called a text.
  const both = notesCheck(read([entry('r16', 'soon'), entry('r15', {})]))
  assert.equal(both.says, 'The release notes (changes.json) hold 2 entries, and each one can be read. 2 entries are kept without their date, which is not a date: entry 1 has a date that is not a date ("soon"); entry 2 has a date that is an object, not a text. The Status page and "what changed" show them with no date.')
  // Beside an entry that cannot be read; the date of an entry left out is not named.
  const mixed = notesCheck(read([entry('r16', true), null, { id: '', date: [1], items: [] }]))
  assert.deepEqual([mixed.state, mixed.says], ['warn', 'The release notes (changes.json) hold 3 entries, counted from the top of the file. 2 are left out: entry 2 is null; entry 3 has no id. The other entry is kept. One entry is kept without its date, which is not a date: entry 1 has a date that is true or false, not a text. The Status page and "what changed" show it with no date.'])
  // No date is not an odd date: absent, null, an empty text, spaces.
  const none = read([{ id: 'r16', title: 'A', items: [] }, entry('r15', null), entry('r14', ''), entry('r13', '  ')])
  assert.deepEqual(none.odd, [])
  assert.deepEqual(notesCheck(none), { state: 'ok', says: 'The release notes (changes.json) hold 4 entries, and each one can be read.' })
  // More than five: the first five named, the others counted.
  const many = notesCheck(read(Array.from({ length: 7 }, (_, i) => entry(`r${i}`, [i]))))
  assert.match(many.says, /7 entries are kept without their date, which is not a date: .*entry 5 has a date that is a list, not a text; and 2 more\. The Status page/)
})
