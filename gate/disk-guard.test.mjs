// Disk space per person (gate/disk-guard.mjs): a member over their share, or any member while the
// volume is almost full, gets a refusal that says why; admins never.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { createDiskGuard, measure } from './disk-guard.mjs'

const GB = 1024 ** 3

test('over their share: refused until under it again; admins never', async (t) => {
  const sizes = { '/a': 15 * GB, '/a2': 6 * GB, '/b': 1 * GB, '/r': 900 * GB }
  const lines = []
  const guard = createDiskGuard({
    people: () => [{ login: 'alice', role: 'member', dirs: ['/a', '/a2'] }, { login: 'bob', role: 'member', dirs: ['/b'] }, { login: 'root', role: 'admin', dirs: ['/r'] }],
    volume: () => ({ total: 1000 * GB, free: 500 * GB }),
    env: {}, du: async (dir) => sizes[dir], log: (line) => lines.push(line), everyMs: 1e9,
  })
  t.after(guard.stop)
  assert.equal(guard.check('alice').allowed, true) // nothing measured yet
  await guard.tick()
  assert.equal(guard.bytes('alice'), 21 * GB)
  const refused = guard.check('alice')
  assert.equal(refused.allowed, false)
  assert.match(refused.message, /21\.0 GB, over the 20\.0 GB/)
  assert.equal(guard.check('bob').allowed, true)
  assert.equal(guard.check('root').allowed, true)
  assert.equal(guard.check('stranger').allowed, true)
  assert.match(lines.join('\n'), /@alice holds 21\.0 GB/)
  sizes['/a2'] = 1 * GB
  await guard.tick()
  assert.equal(guard.check('alice').allowed, true)
  assert.match(lines.at(-1), /@alice is back under/)
})

test('volume almost full: members wait, admins go on', async (t) => {
  let free = 1.5 * GB
  const guard = createDiskGuard({
    people: () => [{ login: 'bob', role: 'member', dirs: [] }, { login: 'root', role: 'admin', dirs: [] }],
    volume: () => ({ total: 100 * GB, free }), env: { PERSON_DISK_GB: '0' }, du: async () => 0, everyMs: 1e9,
  })
  t.after(guard.stop)
  assert.equal(guard.limit, null)
  assert.match(guard.check('bob').message, /almost full/)
  assert.equal(guard.check('root').allowed, true)
  free = 10 * GB
  assert.equal(guard.check('bob').allowed, true)
})

test('a bad setting fails at start', () => {
  assert.throws(() => createDiskGuard({ people: () => [], volume: () => null, env: { PERSON_DISK_GB: 'lots' } }), /PERSON_DISK_GB/)
})

test('measure: the bytes of a real folder', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'disk-guard-'))
  fs.writeFileSync(path.join(dir, 'f'), Buffer.alloc(200_000))
  try {
    const bytes = await measure(dir)
    assert.ok(bytes >= 200_000, String(bytes))
    assert.equal(await measure(path.join(dir, 'missing')), null)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
