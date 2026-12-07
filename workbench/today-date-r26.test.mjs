// Round 15 hunt: the tile "Last update" of the Today page with the dates the gate hands out since round 15
// (an empty date for an entry whose date is not one, and a date written with its time).
import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFile } from 'node:fs/promises'

test('Today, "Last update": no "Invalid Date" for an entry without a date or with a date and a time', async () => {
  let client
  const code = ((await readFile(new URL('./client.js', import.meta.url), 'utf8')) + '\n' + (await readFile(new URL('../today/client.js', import.meta.url), 'utf8')))
  vm.runInNewContext(code, { window: { __ModuleLoader__: { load: (definition) => { client = Object.assign(client ?? {}, definition.factory(() => ({ createElement: () => null }))) } } } })
  const view = (date) => client.todayView(null, { changes: [{ id: 'r15', date, title: 'Round 15', items: ['one', 'two'] }] }).update
  const plain = view('2026-11-10')
  assert.match(plain.value, /10/)
  assert.ok(!plain.muted)
  // A date with a time is the same day on the tile.
  for (const date of ['2026-11-10T10:00:00Z', '2026-11-10 10:00', '2026-11-10T23:30:00-11:00']) assert.equal(view(date).value, plain.value, date)
  // No date: said so, with the count of changes kept beside it.
  for (const date of ['', undefined, null]) {
    const none = view(date)
    assert.deepEqual([none.value, none.note, none.muted], ['No date', '2 changes', true], String(date))
  }
})
