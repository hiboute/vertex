// Round 15: the words of the self-test about the files kept for notifications say what is asked and what the gate really leaves out.
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createInbox } from './inbox.mjs'
import { NOTICE_FILES, SELFTEST_BODY, noticeFilesCheck } from './selftest.mjs'

const DASH = String.fromCharCode(0x2014)
const gone = () => { throw Object.assign(new Error('gone'), { code: 'ENOENT' }) }

test('Self-test: the intro of the page names the files kept for notifications among what is asked', () => {
  const intro = SELFTEST_BODY.match(/<p class="mut"[^>]*>(One click asks[\s\S]*?)<\/p>/)[1]
  assert.match(intro, /the backups, the release notes and the files kept for notifications\./)
  assert.ok(!intro.includes(DASH))
})

test('Self-test, files kept for notifications: the warning says what the gate leaves out of an odd record, not that the record is left out', async () => {
  const at = '2026-11-11T09:00:00.000Z'
  const files = {
    'inbox.json': { version: 1, people: { 7: { login: 'ada', items: [{ id: 'n1', kind: 'answer', tag: 'turn:1', title: 'One', body: '', at }, 'odd', { id: 'n2', kind: 'answer', tag: 'turn:2', title: 'Two', body: '', at }] } } },
    'later.json': { version: 1, people: { 7: { tags: ['turn:1', 7] } } },
  }
  const read = async (file) => { const name = file.split('/').pop(); if (!files[name]) gone(); return JSON.stringify(files[name]) }
  const out = await noticeFilesCheck('/data/auth', read)
  assert.equal(out.state, 'warn')
  assert.equal(out.says, 'The files kept for notifications can be read, but not every record: what was left for later (later.json): 1 of 1 record is not what the gate writes; the notification inbox (inbox.json): 1 of 1 record is not what the gate writes. The gate does not leave the whole record out, only what is odd in it: in later.json the odd tag, every tag of a record whose list of tags is missing, or the titles when their list is not one; in inbox.json the odd entry, or the record when its list of entries is missing. A record that is not an object is left out whole.')
  assert.ok(!/leaves such a record out/.test(out.says) && !out.says.includes(DASH))
  // Only the files with an odd record are spoken of.
  const one = await noticeFilesCheck('/data/auth', async (file) => { if (!file.endsWith('badge.json')) gone(); return JSON.stringify({ people: { 7: { seen: 'x', events: [] } } }) })
  assert.match(one.says, /only what is odd in it: in badge\.json the list that is not one, and keeps the other list of the record\. A record/)
  for (const f of NOTICE_FILES) assert.ok(typeof f.leaves === 'string' && f.leaves && !f.leaves.includes(DASH), f.file)

  // And it is true of the gate: the inbox module reads that very file and keeps the two good entries of the record.
  const root = await mkdtemp(join(tmpdir(), 'vertex-notices25-'))
  try {
    await writeFile(join(root, 'inbox.json'), JSON.stringify(files['inbox.json']))
    const inbox = createInbox({ storagePath: join(root, 'inbox.json'), now: () => Date.parse(at) + 60_000 })
    assert.deepEqual(inbox.list('7').map((entry) => entry.id).sort(), ['n1', 'n2'])
    await inbox.idle?.()
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }) }
})
