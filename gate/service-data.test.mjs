// The folder a plugin's own program keeps its files in (gate/service-data.mjs, gate/services.mjs):
// made for it and its user's, taken over from the gate's own folder by a move that a crash can cut
// anywhere, handed back when the block goes off and given again when it comes back. First the move
// alone, step by step, then a real program, as a user of its own when the tests run as root.

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { blockHash, createDeclaredGate, validateBlock } from './declared-gate.mjs'
import { loadPlugins } from './plugins.mjs'
import { DEFAULT_BASE, adoptFolder, chownTree, dataBase, differs, handBack, prepareData } from './service-data.mjs'
import { HEAP_MB, MEMORY, RESERVED_UIDS, createServices, serviceUid } from './services.mjs'

const ROOT = process.getuid() === 0
const temp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vdata-'))
  // As root the program runs as another user: it must be able to reach its folder, as in the image.
  fs.chmodSync(dir, 0o755)
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}
const until = async (what, fn, ms = 10_000) => {
  const end = Date.now() + ms
  for (;;) {
    const out = await fn()
    if (out) return out
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 20))
  }
}
const kind = (file) => { try { const st = fs.lstatSync(file); return st.isSymbolicLink() ? 'link' : st.isDirectory() ? 'dir' : 'file' } catch { return null } }
/** Everything under a folder, as `{relative path: content, or "-> target" for a link, or "/" for a folder}`. */
function tree(dir, rel = '', out = {}) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const at = path.join(rel, entry.name), full = path.join(dir, entry.name)
    if (entry.isSymbolicLink()) out[at] = `-> ${fs.readlinkSync(full)}`
    else if (entry.isDirectory()) { out[`${at}/`] = '/'; tree(full, at, out) } else out[at] = fs.readFileSync(full, 'utf8')
  }
  return out
}
/** A folder as a plugin's module kept it in the gate's own: a key that exists nowhere else, state, a folder, a link. */
function oldFolder(auth, id = 'tracker') {
  const dir = path.join(auth, id)
  fs.mkdirSync(path.join(dir, 'items', 'deep'), { recursive: true, mode: 0o700 })
  fs.writeFileSync(path.join(dir, 'app.json'), '{"key":"the only copy"}', { mode: 0o600 })
  fs.writeFileSync(path.join(dir, 'items', 'one.json'), '{"n":1}', { mode: 0o600 })
  fs.writeFileSync(path.join(dir, 'items', 'deep', 'big.bin'), 'x'.repeat(70_000), { mode: 0o640 })
  fs.writeFileSync(path.join(dir, 'empty'), '')
  fs.symlinkSync('items/one.json', path.join(dir, 'latest'))
  return dir
}
const HELD = { 'app.json': '{"key":"the only copy"}', empty: '', 'items/': '/', 'items/deep/': '/', 'items/deep/big.bin': 'x'.repeat(70_000), 'items/one.json': '{"n":1}', latest: '-> items/one.json' }
/** Two places for a move: `auth` (the gate's own) and `base` (the programs'). */
function places(t) {
  const root = temp(t)
  const auth = path.join(root, 'auth'), base = path.join(root, 'plugins', 'data')
  fs.mkdirSync(auth, { mode: 0o700 })
  fs.mkdirSync(base, { recursive: true })
  return { root, auth, base, from: path.join(auth, 'tracker'), to: path.join(base, 'tracker') }
}
// A second filesystem is not at hand in a test: the rename of the folder says what the kernel would.
const exdev = () => { throw Object.assign(new Error('EXDEV: cross-device link not permitted'), { code: 'EXDEV' }) }
const leftovers = (p) => fs.readdirSync(p.base).filter((n) => n.startsWith('.')).concat(fs.readdirSync(p.auth).filter((n) => n !== 'tracker'))

test('the programs\' folders are beside the plugins an admin activated, wherever the deployment keeps those', () => {
  assert.equal(DEFAULT_BASE, '/data/plugins/data')
  assert.equal(dataBase({}), '/data/plugins/data')
  assert.equal(dataBase({ VERTEX_PLUGINS_DATA_DIR: '/tmp/x/plugins' }), '/tmp/x/plugins/data')
})

test('a folder is taken over by a rename: one copy at any time, a link at the old place, and done once', (t) => {
  const p = places(t)
  oldFolder(p.auth)
  const logged = []
  assert.deepEqual(adoptFolder({ from: p.from, to: p.to, log: (l) => logged.push(l) }), { moved: true, how: 'rename' })
  assert.deepEqual(tree(p.to), HELD)
  // The old place is a link to the new one: what the module reads there is the one copy.
  assert.equal(kind(p.from), 'link')
  assert.equal(fs.readlinkSync(p.from), p.to)
  assert.equal(fs.readFileSync(path.join(p.from, 'app.json'), 'utf8'), '{"key":"the only copy"}')
  assert.deepEqual(leftovers(p), [])
  assert.deepEqual(logged, [`the files of ${p.from} were moved to ${p.to} (renamed), and a link is left at the old place`])
  // Again, and again after the program wrote: nothing moves, nothing is said.
  fs.writeFileSync(path.join(p.to, 'new.json'), '{}')
  assert.deepEqual(adoptFolder({ from: p.from, to: p.to, log: (l) => logged.push(l) }), { moved: false, how: null })
  assert.deepEqual(adoptFolder({ from: p.from, to: p.to, log: (l) => logged.push(l) }), { moved: false, how: null })
  assert.deepEqual(tree(p.to), { ...HELD, 'new.json': '{}' })
  assert.equal(logged.length, 1)
  // A destination made before, empty, gives way.
  const q = places(t)
  oldFolder(q.auth)
  fs.mkdirSync(q.to)
  assert.equal(adoptFolder({ from: q.from, to: q.to }).how, 'rename')
  assert.deepEqual(tree(q.to), HELD)
})

test('nothing at the old place: the program starts with an empty folder, and the link is left for the module all the same', (t) => {
  const p = places(t)
  const logged = []
  assert.deepEqual(adoptFolder({ from: p.from, to: p.to, log: (l) => logged.push(l) }), { moved: false, how: null })
  assert.deepEqual([kind(p.to), kind(p.from), fs.readlinkSync(p.from)], ['dir', 'link', p.to])
  assert.deepEqual(tree(p.to), {})
  assert.match(logged[0], /was not there: a link to .* is left in its place$/)
  // The program's folder already there, with files: kept as it is.
  const q = places(t)
  fs.mkdirSync(q.to)
  fs.writeFileSync(path.join(q.to, 'kept'), 'yes')
  adoptFolder({ from: q.from, to: q.to })
  assert.deepEqual([tree(q.to), fs.readlinkSync(q.from)], [{ kept: 'yes' }, q.to])
  // An empty folder at the old place holds nothing to lose: it gives way to the link.
  const r = places(t)
  fs.mkdirSync(r.from)
  fs.mkdirSync(r.to)
  fs.writeFileSync(path.join(r.to, 'kept'), 'yes')
  assert.deepEqual(adoptFolder({ from: r.from, to: r.to }), { moved: false, how: null })
  assert.deepEqual([tree(r.to), kind(r.from)], [{ kept: 'yes' }, 'link'])
})

test('what must not be moved is refused with a sentence, and both places are left as they were', (t) => {
  // Files at both places: neither is written over.
  const p = places(t)
  oldFolder(p.auth)
  fs.mkdirSync(p.to)
  fs.writeFileSync(path.join(p.to, 'app.json'), '{"key":"another"}')
  for (let i = 0; i < 2; i++) assert.throws(() => adoptFolder({ from: p.from, to: p.to }), new RegExp(`^Error: ${p.to} already holds files, and so does ${p.from}: nothing is moved, so that neither is written over\\. Keep one of the two$`))
  assert.deepEqual([tree(p.from), tree(p.to)], [HELD, { 'app.json': '{"key":"another"}' }])
  assert.deepEqual(leftovers(p), [])
  // A link that leads elsewhere is not followed and not replaced.
  const q = places(t)
  const elsewhere = path.join(q.root, 'elsewhere')
  fs.mkdirSync(elsewhere)
  fs.writeFileSync(path.join(elsewhere, 'theirs'), 'x')
  fs.symlinkSync(elsewhere, q.from)
  assert.throws(() => adoptFolder({ from: q.from, to: q.to }), /is a link that leads elsewhere than .*: nothing is moved$/)
  assert.deepEqual([fs.readlinkSync(q.from), tree(elsewhere), kind(q.to)], [elsewhere, { theirs: 'x' }, null])
  // A file where a folder is expected, at either place.
  const r = places(t)
  fs.writeFileSync(r.from, 'not a folder')
  assert.throws(() => adoptFolder({ from: r.from, to: r.to }), /is not a folder: nothing is moved$/)
  fs.rmSync(r.from)
  oldFolder(r.auth)
  fs.writeFileSync(r.to, 'not a folder')
  assert.throws(() => adoptFolder({ from: r.from, to: r.to }), /is not a folder: nothing is moved$/)
  assert.deepEqual([tree(r.from), fs.readFileSync(r.to, 'utf8')], [HELD, 'not a folder'])
  // A rename that fails for another reason than a second filesystem is not followed by a copy.
  const s = places(t)
  oldFolder(s.auth)
  assert.throws(() => adoptFolder({ from: s.from, to: s.to, ops: { rename: () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }) } } }), /EACCES/)
  assert.deepEqual([tree(s.from), kind(s.to), leftovers(s)], [HELD, null, []])
})

test('across two filesystems the folder is copied, compared to the byte, and only then taken from the old place', (t) => {
  const p = places(t)
  oldFolder(p.auth)
  // What a process left behind and makes again is not carried over: a socket.
  const server = http.createServer(() => {}).listen(path.join(p.from, 'door.sock'))
  t.after(() => server.close())
  const logged = []
  assert.deepEqual(adoptFolder({ from: p.from, to: p.to, log: (l) => logged.push(l), ops: { rename: exdev } }), { moved: true, how: 'copy' })
  assert.deepEqual(tree(p.to), HELD)
  assert.deepEqual([kind(p.from), fs.readlinkSync(p.from)], ['link', p.to])
  assert.deepEqual(leftovers(p), [], 'no half copy, no mark, no old folder')
  // Modes are the old ones: a key stays readable by its owner alone.
  assert.equal(fs.statSync(path.join(p.to, 'app.json')).mode & 0o777, 0o600)
  assert.equal(fs.statSync(path.join(p.to, 'items', 'deep', 'big.bin')).mode & 0o777, 0o640)
  assert.equal(fs.statSync(path.join(p.to, 'items')).mode & 0o777, 0o700)
  assert.deepEqual(logged, [`the files of ${p.from} were moved to ${p.to} (copied, compared, then removed from the old place), and a link is left at the old place`])
  assert.deepEqual(adoptFolder({ from: p.from, to: p.to, ops: { rename: exdev } }), { moved: false, how: null })

  // A copy that is not what the folder holds (a file cut short, one missing, one too many, another mode) is thrown away: nothing is moved.
  const spoil = [
    (copy) => fs.writeFileSync(path.join(copy, 'app.json'), '{"key":"the only cop"}'),
    (copy) => fs.writeFileSync(path.join(copy, 'items', 'deep', 'big.bin'), `${'x'.repeat(69_999)}y`),
    (copy) => fs.rmSync(path.join(copy, 'items', 'one.json')),
    (copy) => fs.writeFileSync(path.join(copy, 'extra'), ''),
    (copy) => fs.chmodSync(path.join(copy, 'app.json'), 0o644),
    (copy) => { fs.rmSync(path.join(copy, 'latest')); fs.symlinkSync('app.json', path.join(copy, 'latest')) },
    (copy) => { fs.rmSync(path.join(copy, 'empty')); fs.mkdirSync(path.join(copy, 'empty')) },
  ]
  for (const bad of spoil) {
    const q = places(t)
    oldFolder(q.auth)
    assert.throws(() => adoptFolder({ from: q.from, to: q.to, ops: { rename: exdev, copy: (a, b) => { fs.cpSync(a, b, { recursive: true, verbatimSymlinks: true }); bad(b) } } }), /^Error: the copy of .* is not what the folder holds \(.+\): nothing is moved$/, bad.toString())
    assert.deepEqual([tree(q.from), kind(q.to), leftovers(q)], [HELD, null, []], bad.toString())
  }
  assert.equal(differs(p.to, p.to), null)
})

test('a crash at any step of a move by copy leaves one whole copy, and the next start finishes the move', (t) => {
  class Crash extends Error {}
  // Each place the gate can die at, with what is on disk then: where the files are whole, and what is left over.
  const cuts = [
    { at: 'copy', whole: 'from', resumed: 'copy' },
    { at: 'copied', whole: 'from', resumed: 'copy' },
    { at: 'marked', whole: 'from', resumed: 'copy' },
    { at: 'placed', whole: 'both', resumed: 'resumed' },
    { at: 'set aside', whole: 'to', resumed: null },
    { at: 'linked', whole: 'to', resumed: null },
    { at: 'removing', whole: 'to', resumed: null },
    { at: 'removed', whole: 'to', resumed: null },
  ]
  for (const cut of cuts) {
    const p = places(t)
    oldFolder(p.auth)
    const ops = {
      rename: exdev,
      step: (name) => { if (name === cut.at) throw new Crash(name) },
      // Half a copy, then nothing more.
      ...(cut.at === 'copy' ? { copy: (a, b) => { fs.mkdirSync(b); fs.writeFileSync(path.join(b, 'app.json'), '{"key":"the on'); throw new Crash('copy') } } : {}),
      // Half the old folder deleted, then nothing more.
      ...(cut.at === 'removing' ? { remove: (file) => { if (file.endsWith('.adopted-old')) { fs.rmSync(path.join(file, 'app.json')); throw new Crash('removing') } fs.rmSync(file, { recursive: true, force: true }) } } : {}),
    }
    assert.throws(() => adoptFolder({ from: p.from, to: p.to, ops }), Crash, cut.at)
    // Wherever it was cut, the files are whole in at least one place, and the old place is never half a folder.
    if (cut.whole !== 'to') assert.deepEqual(tree(p.from), HELD, cut.at)
    if (cut.whole !== 'from') assert.deepEqual(tree(p.to), HELD, cut.at)
    if (cut.whole === 'from') assert.equal(kind(p.to), null, `${cut.at}: nothing a program could start on`)
    if (cut.whole === 'to') assert.notEqual(kind(p.from), 'dir', `${cut.at}: the old place is the link, or nothing`)
    // The gate starts again: the move goes on, and ends as an uncut one does.
    const logged = []
    assert.deepEqual(adoptFolder({ from: p.from, to: p.to, log: (l) => logged.push(l), ops: { rename: exdev } }), { moved: cut.resumed !== null, how: cut.resumed }, cut.at)
    assert.deepEqual(tree(p.to), HELD, cut.at)
    assert.deepEqual([kind(p.from), fs.readlinkSync(p.from)], ['link', p.to], cut.at)
    assert.deepEqual(leftovers(p), [], `${cut.at}: no half copy, no mark, no old folder`)
    if (cut.resumed === 'resumed') assert.match(logged[0], /a move cut short was finished, and a link is left at the old place$/)
    assert.deepEqual(adoptFolder({ from: p.from, to: p.to }), { moved: false, how: null })
  }
})

test('cut after the copy, with the old place written since: the old place is the truth, and the copy is made again', (t) => {
  const p = places(t)
  oldFolder(p.auth)
  assert.throws(() => adoptFolder({ from: p.from, to: p.to, ops: { rename: exdev, step: (name) => { if (name === 'placed') throw new Error('cut') } } }), /cut/)
  assert.deepEqual([tree(p.from), tree(p.to)], [HELD, HELD])
  // The gate came back with the approval withdrawn, and the module wrote at the old place; then the block was approved again.
  fs.writeFileSync(path.join(p.from, 'app.json'), '{"key":"a newer one"}', { mode: 0o600 })
  fs.writeFileSync(path.join(p.from, 'items', 'two.json'), '{"n":2}')
  const logged = []
  assert.deepEqual(adoptFolder({ from: p.from, to: p.to, log: (l) => logged.push(l), ops: { rename: exdev } }), { moved: true, how: 'copy' })
  assert.deepEqual(tree(p.to), { ...HELD, 'app.json': '{"key":"a newer one"}', 'items/two.json': '{"n":2}' })
  assert.match(logged[0], /^the copy of .* is not what the folder holds now \(app\.json is not the same\): it is made again$/)
  assert.deepEqual([kind(p.from), leftovers(p)], ['link', []])
  // The old folder set aside and a folder at the old place again: two that may both hold something. A person decides.
  const q = places(t)
  oldFolder(q.auth)
  assert.throws(() => adoptFolder({ from: q.from, to: q.to, ops: { rename: exdev, step: (name) => { if (name === 'set aside') throw new Error('cut') } } }), /cut/)
  fs.mkdirSync(q.from)
  fs.writeFileSync(path.join(q.from, 'written-since'), 'x')
  assert.throws(() => adoptFolder({ from: q.from, to: q.to, ops: { rename: exdev } }), /\.adopted-old and .* are both there: nothing is moved until a person keeps one of the two$/)
  assert.deepEqual([tree(q.to), tree(q.from), tree(`${q.from}.adopted-old`)], [HELD, { 'written-since': 'x' }, HELD])
})

test('the folder is made 0700 for its owner, and what it holds changes hands only when the folder itself did', { skip: !ROOT && 'needs root: it gives files to another user' }, (t) => {
  const p = places(t)
  const owner = { uid: serviceUid('tracker'), gid: serviceUid('tracker') }
  const logged = []
  const log = (l) => logged.push(l)
  const dir = prepareData({ base: p.base, id: 'tracker', owner, log })
  assert.equal(dir, p.to)
  const st = fs.statSync(dir)
  assert.deepEqual([st.mode & 0o777, st.uid, st.gid], [0o700, owner.uid, owner.gid])
  // The folder above lets a program through to its own and lists nothing to it.
  assert.equal(fs.statSync(p.base).mode & 0o011, 0o011)
  assert.match(logged[0], new RegExp(`^${dir} and what it holds were given to the program's user \\(uid ${owner.uid}\\); it was uid 0's$`))
  // Its owner's already: nothing in it is touched, whoever's it is (a walk of everything at each start is not paid).
  fs.writeFileSync(path.join(dir, 'roots'), 'x')
  fs.chmodSync(dir, 0o755)
  prepareData({ base: p.base, id: 'tracker', owner, log })
  assert.equal(fs.statSync(path.join(dir, 'roots')).uid, 0)
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700, 'its mode is put right each time')
  assert.equal(logged.length, 1)
  // Taken back by the harness: the folder alone. Then everything is the program's again at its next start.
  fs.mkdirSync(path.join(dir, 'sub'))
  fs.writeFileSync(path.join(dir, 'sub', 'deep'), 'x', { mode: 0o600 })
  fs.symlinkSync('/etc/hostname', path.join(dir, 'out'))
  assert.equal(handBack({ dir, owner: { uid: 0, gid: 0 }, log }), true)
  assert.equal(handBack({ dir, owner: { uid: 0, gid: 0 }, log }), false, 'once')
  assert.deepEqual([fs.statSync(dir).uid, logged.length], [0, 2])
  assert.match(logged[1], /was taken back by the server \(it was uid \d+'s\): its program is off$/)
  prepareData({ base: p.base, id: 'tracker', owner, log })
  for (const name of ['', 'roots', 'sub', 'sub/deep']) assert.equal(fs.lstatSync(path.join(dir, name)).uid, owner.uid, name)
  // A link is given as a link: where it leads is not touched.
  assert.equal(fs.lstatSync(path.join(dir, 'out')).uid, owner.uid)
  assert.equal(fs.statSync('/etc/hostname').uid, 0)
  assert.equal(logged.length, 3)
  // Nothing there, or a link where the folder should be: nothing is taken, and no program is given what the link leads to.
  assert.equal(handBack({ dir: path.join(p.base, 'absent'), owner: { uid: 0, gid: 0 } }), false)
  fs.symlinkSync(p.auth, path.join(p.base, 'sly'))
  assert.equal(handBack({ dir: path.join(p.base, 'sly'), owner }), false)
  assert.throws(() => prepareData({ base: p.base, id: 'sly', owner }), /is not a folder: the program is given no other$/)
  assert.equal(fs.statSync(p.auth).uid, 0)
  chownTree(dir, 0, 0)
  assert.equal(fs.lstatSync(path.join(dir, 'sub', 'deep')).uid, 0)
})

test('the folder itself changes hands last, so a walk cut short is made again at the next start', (t) => {
  const p = places(t)
  const dir = path.join(p.base, 'tracker')
  fs.mkdirSync(path.join(dir, 'sub'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'app.json'), '{}', { mode: 0o600 })
  fs.writeFileSync(path.join(dir, 'sub', 'deep'), 'x', { mode: 0o600 })
  const order = []
  chownTree(dir, 1, 1, (file) => order.push(path.relative(dir, file)))
  assert.equal(order.at(-1), '', 'the folder is the last to change hands')
  assert.deepEqual([...order].sort(), ['', 'app.json', 'sub', 'sub/deep'])
  assert.ok(order.indexOf('sub/deep') < order.indexOf('sub'), 'and so is each folder within it')
  if (!ROOT) return
  // Cut at the first file: the folder is still the harness's, which is what makes the next start walk it again.
  const owner = { uid: serviceUid('tracker'), gid: serviceUid('tracker') }
  let cut = true
  const chown = (file, uid, gid) => { if (cut) { cut = false; throw Object.assign(new Error('EIO: cut'), { code: 'EIO' }) } fs.lchownSync(file, uid, gid) }
  assert.throws(() => prepareData({ base: p.base, id: 'tracker', owner, ops: { chown } }), /EIO: cut/)
  assert.equal(fs.statSync(dir).uid, 0, 'not the program\'s yet')
  prepareData({ base: p.base, id: 'tracker', owner })
  for (const name of ['', 'app.json', 'sub', 'sub/deep']) assert.equal(fs.lstatSync(path.join(dir, name)).uid, owner.uid, name)
})

/** A spawn that starts nothing: each call is kept. */
function fakeSpawn() {
  const calls = []
  const spawn = (cmd, args, opts) => {
    const child = Object.assign(new EventEmitter(), { pid: 1000 + calls.length, stdout: new EventEmitter(), stderr: new EventEmitter(), killed: [], kill(sig) { this.killed.push(sig); return true } })
    calls.push({ cmd, args, opts, child })
    return child
  }
  return { spawn, calls, last: () => calls.at(-1) }
}

test('a service never runs under the number of another account: 199000 is kept for a former account, and an id that falls on it gets another, always the same', (t) => {
  assert.deepEqual([...RESERVED_UIDS], [199_000])
  // An id whose own number is the reserved one, found by trying: the first hash of its id gives 199000.
  let unlucky = null
  for (let i = 0; unlucky === null; i++) {
    const id = `p${i}`
    if (190_000 + (crypto.createHash('sha256').update(id).digest().readUInt32BE(0) % 10_000) === 199_000) unlucky = id
  }
  const uid = serviceUid(unlucky)
  assert.notEqual(uid, 199_000)
  assert.ok(uid >= 190_000 && uid <= 199_999, String(uid))
  assert.equal(serviceUid(unlucky), uid, 'the same each time')
  // Over many ids: always in the range, below every person's (200001 and up), and never the reserved one.
  for (let i = 0; i < 30_000; i++) {
    const n = serviceUid(`plugin-${i}`)
    if (n < 190_000 || n > 199_999 || RESERVED_UIDS.has(n)) assert.fail(`plugin-${i} gives ${n}`)
  }
  // The ids in use keep the numbers they had.
  assert.deepEqual([serviceUid('steel'), serviceUid('tracker')].map((n) => n >= 190_000 && n <= 199_999 && n !== 199_000), [true, true])
  // An account handed in from outside is held to the same: never that number, as uid or as gid.
  const dir = temp(t)
  const { spawn, calls } = fakeSpawn()
  for (const bad of [{ uid: 199_000, gid: 199_000 }, { uid: 199_000, gid: 5 }, { uid: 5, gid: 199_000 }]) {
    assert.throws(() => createServices({ spawn, env: {}, dir, isRoot: true, account: () => bad }).start('x', { entry: 'service.mjs', cwd: '/p' }), /^Error: The service of x would run under uid \d+, which is another account's: it is not started$/)
  }
  assert.equal(calls.length, 0)
})

test('memory, the folder and the public address: what the supervisor is asked is what it runs, and anything else is refused before a start', (t) => {
  const root = temp(t)
  const dir = path.join(root, 'run'), dataDir = path.join(root, 'plugins', 'data'), authDir = path.join(root, 'auth')
  const { spawn, calls, last } = fakeSpawn()
  const services = createServices({ spawn, env: { PATH: '/usr/bin' }, dir, dataDir, authDir, isRoot: false, publicOrigin: 'https://harness.example' })
  const ok = { entry: 'service.mjs', cwd: '/p' }
  assert.deepEqual([MEMORY, HEAP_MB], [{ min: 64, max: 2048 }, 256])
  // Left out: 256 MB, no folder, as before; the public address is told to every program.
  services.start('plain', ok)
  assert.deepEqual(last().args, ['--disable-sigusr1', '--max-old-space-size=256', '/p/service.mjs'])
  assert.deepEqual(Object.keys(last().opts.env).sort(), ['PATH', 'VERTEX_ATTEST_KEY', 'VERTEX_PUBLIC_ORIGIN', 'VERTEX_SERVICE_ID', 'VERTEX_SERVICE_SOCKET'])
  assert.equal(last().opts.env.VERTEX_PUBLIC_ORIGIN, 'https://harness.example')
  assert.equal(fs.existsSync(dataDir), false, 'no folder for a program that asked for none')
  for (const memory of [64, 512, 2048]) {
    services.start(`m${memory}`, { ...ok, memory })
    assert.equal(last().args[1], `--max-old-space-size=${memory}`)
  }
  for (const memory of [63, 2049, 0, -1, 512.5, '512', null, NaN, Infinity]) assert.throws(() => services.start('bad', { ...ok, memory }), /^Error: The service of bad may have from 64 to 2048 MB of memory, a whole number$/, String(memory))
  // A folder of its own: under the data folder, by its id, told to it.
  services.start('keeper', { ...ok, data: true })
  assert.equal(last().opts.env.VERTEX_SERVICE_DATA, path.join(dataDir, 'keeper'))
  assert.equal(fs.statSync(path.join(dataDir, 'keeper')).mode & 0o777, 0o700)
  assert.equal(fs.existsSync(authDir), false, 'nothing of the gate\'s own is touched')
  // Taking over: its own name only, and only where the gate said where its own folders are.
  services.start('tracker', { ...ok, data: { adopt: 'tracker' } })
  assert.equal(last().opts.env.VERTEX_SERVICE_DATA, path.join(dataDir, 'tracker'))
  assert.equal(fs.readlinkSync(path.join(authDir, 'tracker')), path.join(dataDir, 'tracker'))
  for (const data of [{ adopt: 'tracker' }, { adopt: '../auth' }, { adopt: 'tokens' }, { adopt: '' }, { adopt: null }, {}, { dir: '/etc' }, { adopt: 'thief', dir: '/etc' }, 'yes', 1, []]) {
    assert.throws(() => services.start('thief', { ...ok, data }), /^Error: The service of thief may have a folder of its own \(true\), or take over the one of its own name \(\{ adopt: "thief" \}\)$/, JSON.stringify(data))
  }
  // A program named like a folder of the harness's own: its name does not make people's tokens its own.
  fs.mkdirSync(path.join(authDir, 'tokens'))
  fs.writeFileSync(path.join(authDir, 'tokens', 'alice'), 'a token')
  fs.writeFileSync(path.join(authDir, 'secret'), 's')
  const before = calls.length
  for (const name of ['tokens', 'secret']) assert.throws(() => services.start(name, { ...ok, data: { adopt: name } }), new RegExp(`^Error: The service of ${name} cannot take over ${name}: that is the server's own$`))
  assert.equal(calls.length, before, 'nothing is started')
  assert.equal(fs.lstatSync(path.join(authDir, 'tokens')).isDirectory(), true, 'the folder of the tokens is where it was')
  assert.equal(fs.readFileSync(path.join(authDir, 'tokens', 'alice'), 'utf8'), 'a token')
  assert.equal(fs.existsSync(path.join(dataDir, 'tokens')), false)
  assert.throws(() => createServices({ spawn, env: {}, dir, dataDir, isRoot: false }).start('tracker', { ...ok, data: { adopt: 'tracker' } }), /cannot take over a folder: this server did not say where its own are$/)
  assert.throws(() => createServices({ spawn, env: {}, dir, dataDir: 'relative', isRoot: false }).start('keeper', { ...ok, data: true }), /has nowhere to keep its files$/)
  assert.equal(calls.length, 6)
  assert.equal(services.status('thief').state, 'stopped')
  // No public address known: none is made up.
  const bare = fakeSpawn()
  createServices({ spawn: bare.spawn, env: {}, dir, isRoot: false }).start('bare', ok)
  assert.equal('VERTEX_PUBLIC_ORIGIN' in bare.calls[0].opts.env, false)
  // A folder that cannot be made ready is like a program that cannot start: tried again, and never started without it.
  fs.mkdirSync(path.join(authDir, 'stuck'))
  fs.writeFileSync(path.join(authDir, 'stuck', 'a'), '1')
  fs.mkdirSync(path.join(dataDir, 'stuck'))
  fs.writeFileSync(path.join(dataDir, 'stuck', 'a'), '2')
  const logged = []
  const stuck = fakeSpawn()
  const st = createServices({ spawn: stuck.spawn, env: {}, dir, dataDir, authDir, isRoot: false, log: (l) => logged.push(l), setTimer: () => null }).start('stuck', { ...ok, data: { adopt: 'stuck' } })
  assert.equal(st.state, 'waiting')
  assert.equal(stuck.calls.length, 0)
  assert.match(logged.at(-1), /^service stuck: could not run: .* already holds files, and so does .*: nothing is moved, so that neither is written over\. Keep one of the two; started again in 1 s$/)
})

// The program a plugin would ship, small: it says what it was given, and reads and writes where it is asked.
const PROGRAM = `
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
const data = process.env.VERTEX_SERVICE_DATA
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x')
  const out = (value) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(value)) }
  try {
    if (url.pathname === '/write') { fs.mkdirSync(path.dirname(path.join(data, url.searchParams.get('name'))), { recursive: true }); fs.writeFileSync(path.join(data, url.searchParams.get('name')), url.searchParams.get('text'), { mode: 0o600 }); return out({ ok: true }) }
    if (url.pathname === '/read') return out({ text: fs.readFileSync(url.searchParams.get('file') ?? path.join(data, url.searchParams.get('name')), 'utf8') })
    if (url.pathname === '/list') return out({ names: fs.readdirSync(url.searchParams.get('dir') ?? data).sort() })
    const st = data ? fs.statSync(data) : null
    out({ env: process.env, uid: process.getuid(), execArgv: process.execArgv, pid: process.pid, data: st && { mode: st.mode & 0o777, uid: st.uid, gid: st.gid } })
  } catch (e) { res.statusCode = 500; out({ error: e.code || e.message }) }
}).listen(process.env.VERTEX_SERVICE_SOCKET)
`
const ask = (socketPath, url = '/') => new Promise((resolve, reject) => {
  const req = http.request({ socketPath, path: url }, (res) => { let body = ''; res.on('data', (c) => { body += c }); res.on('end', () => resolve(JSON.parse(body))) })
  req.on('error', reject)
  req.end()
})
/** What another user of the machine gets when it tries `code` (node, as that uid): its output, trimmed. */
const asUid = (uid, code) => spawnSync(process.execPath, ['-e', code], { uid, gid: uid, encoding: 'utf8', env: { PATH: process.env.PATH } }).stdout.trim()
const tryRead = (file) => `try { require('node:fs').readFileSync(${JSON.stringify(file)}); console.log('read') } catch (e) { console.log(e.code) }`
const tryList = (dir) => `try { require('node:fs').readdirSync(${JSON.stringify(dir)}); console.log('listed') } catch (e) { console.log(e.code) }`

/** A plugin folder with the program, and a supervisor over temp folders: `{services, plugin, auth, data, run, logged, up(id)}`. */
function world(t, more = {}) {
  const root = temp(t)
  const plugin = path.join(root, 'plugin')
  fs.mkdirSync(plugin, { mode: 0o755 })
  fs.writeFileSync(path.join(plugin, 'service.mjs'), PROGRAM, { mode: 0o644 })
  const auth = path.join(root, 'auth'), data = path.join(root, 'plugins', 'data'), run = path.join(root, 'run')
  // As in the image: the gate's own folder is root's alone, the plugins' folder is open to read.
  fs.mkdirSync(auth, { mode: 0o700 })
  fs.mkdirSync(path.dirname(data), { mode: 0o755 })
  const logged = []
  const services = createServices({ env: { PATH: process.env.PATH, TZ: 'UTC' }, dir: run, dataDir: data, authDir: auth, publicOrigin: 'https://harness.example', log: (l) => logged.push(l), backoff: { min: 50, max: 200, stable: 60_000 }, ...more })
  t.after(() => services.stopAll())
  const up = async (id) => { const at = await until(`the socket of ${id}`, () => { const e = services.endpoint(id); return e && fs.existsSync(e.socketPath) ? e : null }); return at.socketPath }
  return { root, plugin, auth, data, run, logged, services, up }
}

test('a real program with a folder of its own: 0700 and its user\'s, told where it is, kept across a restart, closed to every other user; and its memory is what was asked', async (t) => {
  const w = world(t)
  w.services.start('keeper', { entry: 'service.mjs', cwd: w.plugin, data: true, memory: 512 })
  const socket = await w.up('keeper')
  const said = await ask(socket)
  const dir = path.join(w.data, 'keeper')
  const uid = ROOT ? serviceUid('keeper') : process.getuid()
  assert.equal(said.env.VERTEX_SERVICE_DATA, dir)
  assert.equal(said.env.VERTEX_PUBLIC_ORIGIN, 'https://harness.example')
  // macOS adds its text encoding to the child environment at launch.
  assert.deepEqual(Object.keys(said.env).sort(), ['PATH', 'TZ', 'VERTEX_ATTEST_KEY', 'VERTEX_PUBLIC_ORIGIN', 'VERTEX_SERVICE_DATA', 'VERTEX_SERVICE_ID', 'VERTEX_SERVICE_SOCKET', ...(process.platform === 'darwin' && process.env.__CF_USER_TEXT_ENCODING ? ['__CF_USER_TEXT_ENCODING'] : [])])
  assert.deepEqual(said.execArgv, ['--disable-sigusr1', '--max-old-space-size=512'])
  assert.equal(said.uid, uid)
  // On macOS new directories inherit the parent directory's group.
  const gid = process.platform === 'darwin' ? fs.statSync(w.data).gid : process.getgid()
  assert.deepEqual(said.data, { mode: 0o700, uid, gid: ROOT ? uid : gid })
  assert.equal(fs.statSync(w.data).mode & 0o011, 0o011)
  // It writes there and reads it back; the file is its own.
  assert.deepEqual(await ask(socket, '/write?name=state/app.json&text=mine'), { ok: true })
  assert.deepEqual(await ask(socket, '/read?name=state/app.json'), { text: 'mine' })
  assert.equal(fs.statSync(path.join(dir, 'state', 'app.json')).uid, uid)
  if (ROOT) {
    // Nothing of the gate's own is open to it, and nobody else's folder is: it cannot even list where the folders are.
    fs.writeFileSync(path.join(w.auth, 'secret'), 'the signing key', { mode: 0o600 })
    assert.deepEqual(await ask(socket, `/read?file=${encodeURIComponent(path.join(w.auth, 'secret'))}`), { error: 'EACCES' })
    assert.deepEqual(await ask(socket, `/list?dir=${encodeURIComponent(w.data)}`), { error: 'EACCES' })
    assert.deepEqual(await ask(socket, `/list?dir=${encodeURIComponent(w.run)}`), { error: 'EACCES' })
    // Another program, and a person's dsh, are other users: the folder and what it holds are closed to them.
    for (const other of [serviceUid('another'), 200_001, 1000]) {
      assert.equal(asUid(other, tryList(dir)), 'EACCES', String(other))
      assert.equal(asUid(other, tryRead(path.join(dir, 'state', 'app.json'))), 'EACCES', String(other))
    }
    // A second program with a folder has its own, and cannot open the first one's.
    w.services.start('another', { entry: 'service.mjs', cwd: w.plugin, data: true })
    const second = await w.up('another')
    assert.equal((await ask(second)).env.VERTEX_SERVICE_DATA, path.join(w.data, 'another'))
    assert.deepEqual(await ask(second, `/read?file=${encodeURIComponent(path.join(dir, 'state', 'app.json'))}`), { error: 'EACCES' })
    assert.deepEqual(await ask(second, `/list?dir=${encodeURIComponent(dir)}`), { error: 'EACCES' })
    assert.deepEqual(await ask(socket, `/list?dir=${encodeURIComponent(path.join(w.data, 'another'))}`), { error: 'EACCES' })
  }
  // Stopped and started again: the folder and the file are there, and nothing was walked (it was its own already).
  await w.services.stop('keeper')
  assert.equal(fs.readFileSync(path.join(dir, 'state', 'app.json'), 'utf8'), 'mine')
  w.services.start('keeper', { entry: 'service.mjs', cwd: w.plugin, data: true })
  const again = await w.up('keeper')
  assert.deepEqual(await ask(again, '/read?name=state/app.json'), { text: 'mine' })
  assert.deepEqual((await ask(again)).execArgv, ['--disable-sigusr1', '--max-old-space-size=256'], 'the default when none is asked')
  assert.equal(w.logged.filter((l) => /were given to the program's user/.test(l)).length, ROOT ? 2 : 0, 'once per folder, at its first start')
})

test('taking a folder over, a withdrawal and a new approval: the program owns its files, the module finds them through the link and writes as root, and the program owns them again', async (t) => {
  const w = world(t)
  const old = oldFolder(w.auth)
  const dir = path.join(w.data, 'tracker')
  const uid = ROOT ? serviceUid('tracker') : process.getuid()
  const start = () => w.services.start('tracker', { entry: 'service.mjs', cwd: w.plugin, data: { adopt: 'tracker' } })
  start()
  let socket = await w.up('tracker')
  // Moved, not copied: the old place is a link, and the one copy is the program's, every file of it.
  assert.deepEqual([kind(old), fs.readlinkSync(old)], ['link', dir])
  assert.deepEqual(await ask(socket, '/read?name=app.json'), { text: '{"key":"the only copy"}' })
  assert.deepEqual(await ask(socket, '/list'), { names: ['app.json', 'empty', 'items', 'latest'] })
  for (const name of ['', 'app.json', 'items', 'items/one.json', 'items/deep/big.bin', 'latest']) assert.equal(fs.lstatSync(path.join(dir, name)).uid, uid, name)
  assert.equal(fs.statSync(path.join(dir, 'app.json')).mode & 0o777, 0o600, 'a key stays its owner\'s alone')
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700)
  assert.ok(w.logged.some((l) => l === `service tracker: the files of ${old} were moved to ${dir} (renamed), and a link is left at the old place`), w.logged.join('\n'))
  assert.deepEqual(await ask(socket, '/write?name=items/two.json&text=by-the-program'), { ok: true })
  if (ROOT) for (const other of [serviceUid('another'), 200_001]) assert.equal(asUid(other, tryRead(path.join(dir, 'app.json'))), 'EACCES')

  // The approval is withdrawn: the program ends, and the folder itself goes back to the harness.
  await w.services.release('tracker')
  assert.equal(w.services.status('tracker').state, 'stopped')
  if (ROOT) {
    assert.equal(fs.statSync(dir).uid, 0)
    assert.equal(fs.statSync(path.join(dir, 'app.json')).uid, uid, 'the folder alone: nothing in it is walked')
    assert.ok(w.logged.some((l) => /^service tracker: .* was taken back by the server/.test(l)))
  }
  await w.services.release('tracker')
  assert.equal(w.logged.filter((l) => /was taken back by the server/.test(l)).length, ROOT ? 1 : 0, 'asked again, nothing more is done')
  // The plugin's module, in the gate (root there), at the old address: it finds everything, the program's writes too, and writes its own.
  assert.equal(fs.readFileSync(path.join(old, 'app.json'), 'utf8'), '{"key":"the only copy"}')
  assert.equal(fs.readFileSync(path.join(old, 'items', 'two.json'), 'utf8'), 'by-the-program')
  fs.mkdirSync(path.join(old, 'runs'), { mode: 0o700 })
  fs.writeFileSync(path.join(old, 'runs', 'r1.json'), 'by-the-module', { mode: 0o600 })
  fs.writeFileSync(path.join(old, 'app.json'), '{"key":"rotated by the module"}', { mode: 0o600 })
  assert.equal(kind(old), 'link', 'still one copy')
  assert.equal(fs.readFileSync(path.join(dir, 'runs', 'r1.json'), 'utf8'), 'by-the-module')

  // Approved again: nothing is moved a second time, and the program owns everything, what the module wrote as root included.
  start()
  socket = await w.up('tracker')
  assert.deepEqual(await ask(socket, '/read?name=runs/r1.json'), { text: 'by-the-module' })
  assert.deepEqual(await ask(socket, '/read?name=app.json'), { text: '{"key":"rotated by the module"}' })
  assert.deepEqual(await ask(socket, '/read?name=items/two.json'), { text: 'by-the-program' })
  assert.deepEqual(await ask(socket, '/write?name=runs/r1.json&text=by-the-program-again'), { ok: true })
  for (const name of ['', 'app.json', 'runs', 'runs/r1.json', 'items/two.json']) assert.equal(fs.lstatSync(path.join(dir, name)).uid, uid, name)
  assert.equal(w.logged.filter((l) => /were moved to/.test(l)).length, 1)
  assert.equal(w.logged.filter((l) => /were given to the program's user/.test(l)).length, ROOT ? 2 : 0, 'at the first start and after the folder came back, not in between')
  assert.equal(kind(old), 'link')
  // A plain stop (the gate going down) is no withdrawal: the folder stays the program's, and the next start walks nothing.
  await w.services.stop('tracker')
  assert.equal(fs.statSync(dir).uid, uid)
  start()
  await w.up('tracker')
  assert.equal(w.logged.filter((l) => /were given to the program's user/.test(l)).length, ROOT ? 2 : 0)
  // Released while a new start already runs: the folder is not taken from under the program.
  const gone = w.services.release('tracker')
  start()
  await gone
  await w.up('tracker')
  assert.equal(fs.statSync(dir).uid, uid)
})

test('a move cut by a crash is finished by the next start of the program, which never starts on half a folder', async (t) => {
  const w = world(t)
  const old = oldFolder(w.auth)
  const dir = path.join(w.data, 'tracker')
  // The gate died after the copy was made, compared and put in place, before the old folder was taken away.
  assert.throws(() => adoptFolder({ from: old, to: dir, ops: { rename: exdev, step: (name) => { if (name === 'placed') throw new Error('the gate died') } } }), /the gate died/)
  assert.deepEqual([kind(old), kind(dir)], ['dir', 'dir'])
  w.services.start('tracker', { entry: 'service.mjs', cwd: w.plugin, data: { adopt: 'tracker' } })
  const socket = await w.up('tracker')
  assert.deepEqual(await ask(socket, '/read?name=app.json'), { text: '{"key":"the only copy"}' })
  assert.deepEqual([kind(old), fs.readlinkSync(old)], ['link', dir])
  assert.deepEqual(fs.readdirSync(w.auth), ['tracker'])
  assert.deepEqual(fs.readdirSync(w.data), ['tracker'])
  assert.deepEqual(tree(dir), HELD)
  assert.ok(w.logged.some((l) => /^service tracker: .* a move cut short was finished/.test(l)))
  if (ROOT) assert.equal(fs.statSync(path.join(dir, 'app.json')).uid, serviceUid('tracker'))
})

/** A plugin folder whose one bundle declares `block`, with the program; optionally a gate module. */
function pluginOf(root, id, block, { module = null } = {}) {
  const dir = path.join(root, id)
  fs.mkdirSync(path.join(dir, 'bundle'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ id, name: id, bundles: ['bundle'], ...(module ? { gate: 'gate.mjs' } : {}) }))
  fs.writeFileSync(path.join(dir, 'bundle', 'package.json'), JSON.stringify({ name: `@local/${id}-page`, vertex: block }))
  fs.writeFileSync(path.join(dir, 'service.mjs'), PROGRAM)
  if (module) fs.writeFileSync(path.join(dir, 'gate.mjs'), module)
  return { id, name: id, dir, bundles: [path.join(dir, 'bundle')], gate: module ? path.join(dir, 'gate.mjs') : null, env: { admins: [], everyone: [] }, secrets: [], switches: [] }
}
const blockOf = (id, service = {}) => ({ schema: 1, audience: 'admins', service: { name: 'Program', entry: 'service.mjs', ...service }, proxy: [{ at: `/api/${id}-page`, name: 'Program', target: { service: true }, attest: { claims: ['login'] }, maxBody: 1024 }] })

test('the block decides: its memory and its folder are what the program is started with, and going off hands an adopted folder back', async (t) => {
  const root = temp(t)
  const started = [], released = [], stopped = []
  const services = { status: () => ({ state: 'stopped' }), start: (id, { gate, ...how }) => { assert.equal(typeof gate, 'function'); started.push([id, how]) }, stop: (id) => { stopped.push(id); return Promise.resolve() }, release: (id) => { released.push(id); return Promise.resolve() }, endpoint: () => null }
  const gateOf = (id, service) => {
    const block = blockOf(id, service)
    const manifest = pluginOf(root, id, block)
    let approved = blockHash(block)
    const gate = createDeclaredGate({ manifest, spec: validateBlock(block, { bundles: [`${id}-page`], id }), hash: blockHash(block), env: {}, approved: () => approved, services })
    return { gate, withdraw: () => { approved = null } }
  }
  const cwd = (id) => fs.realpathSync(path.join(root, id))
  // Nothing asked: started exactly as before these keys.
  gateOf('plain').gate.sync()
  assert.deepEqual(started.pop(), ['plain', { entry: 'service.mjs', cwd: cwd('plain'), env: [] }])
  gateOf('big', { memory: 1536 }).gate.sync()
  assert.deepEqual(started.pop(), ['big', { entry: 'service.mjs', cwd: cwd('big'), env: [], memory: 1536 }])
  const keeper = gateOf('keeper', { data: true })
  keeper.gate.sync()
  assert.deepEqual(started.pop(), ['keeper', { entry: 'service.mjs', cwd: cwd('keeper'), env: [], data: true }])
  const tracker = gateOf('tracker', { data: { adopt: 'auth:tracker' }, memory: 1024 })
  tracker.gate.sync()
  assert.deepEqual(started.pop(), ['tracker', { entry: 'service.mjs', cwd: cwd('tracker'), env: [], memory: 1024, data: { adopt: 'tracker' } }])
  // Withdrawn: a program that only had a folder of its own is stopped; one that took a folder over hands it back.
  keeper.withdraw()
  keeper.gate.sync()
  assert.deepEqual([stopped, released], [['keeper'], []])
  tracker.withdraw()
  tracker.gate.sync()
  assert.deepEqual([stopped, released], [['keeper'], ['tracker']])
})

test('a plugin back on its module: the folder its program took over is the server\'s again before the module is loaded', async (t) => {
  const root = temp(t)
  const order = []
  const services = { status: () => ({ state: 'stopped' }), start: () => {}, stop: () => Promise.resolve(), endpoint: () => null, release: async (id) => { await new Promise((r) => setTimeout(r, 20)); order.push(`released ${id}`) } }
  const module = 'export function createGatePlugin() { return {} }\n'
  const adopting = pluginOf(root, 'tracker', blockOf('tracker', { data: { adopt: 'auth:tracker' } }), { module })
  const keeping = pluginOf(root, 'keeper', blockOf('keeper', { data: true }), { module })
  const plain = pluginOf(root, 'plain', blockOf('plain'), { module })
  const importer = async (file) => { order.push(`loaded ${path.basename(path.dirname(file))}`); return { createGatePlugin: () => ({}) } }
  const errors = []
  // No block is approved: every one of them runs its module.
  const set = await loadPlugins({ manifests: [adopting, keeping, plain], ctx: {}, importer, onError: (m, e, what) => errors.push(`${m.id} (${what}): ${e.message}`), declared: { ids: new Set(), approved: () => null, env: {}, services } })
  assert.deepEqual(order, ['released tracker', 'loaded tracker', 'loaded keeper', 'loaded plain'])
  assert.deepEqual([errors, [...set.gates().values()].map((g) => g.mode)], [[], ['code', 'code', 'code']])
  // Approved as it is: the block runs, the module is not loaded, and nothing is handed back.
  order.length = 0
  await loadPlugins({ manifests: [adopting], ctx: {}, importer, declared: { ids: new Set(), approved: () => blockHash(blockOf('tracker', { data: { adopt: 'auth:tracker' } })), env: {}, services } })
  assert.deepEqual(order, [])
  // A hand-back that fails is said, and the module is loaded all the same: the harness goes on.
  const failing = { ...services, release: async () => { throw new Error('EROFS') } }
  await loadPlugins({ manifests: [adopting], ctx: {}, importer, onError: (m, e, what) => errors.push(`${m.id} (${what}): ${e.message}`), declared: { ids: new Set(), approved: () => null, env: {}, services: failing } })
  assert.deepEqual([errors, order], [['tracker (data folder): EROFS'], ['loaded tracker']])
})
