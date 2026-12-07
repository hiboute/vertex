// The folder a plugin's own program keeps its files in.
//
// A block whose "service" says "data" (gate/declared-gate.mjs) gives its program a folder of the
// data volume: <base>/<id>, <base> being <VERTEX_PLUGINS_DATA_DIR or /data/plugins>/data. It is the
// program's alone (0700, its own user), made by the gate before each start of the program
// (gate/services.mjs) and told to it as VERTEX_SERVICE_DATA. <base> itself lets each program
// through to its own folder and lists nothing (0711), like the folder of the sockets.
//
// "data": { "adopt": "auth:<id>" } is for a plugin whose gate module kept its files in the gate's
// own folder, <auth dir>/<id>, and now ships a program: at the first start of the program the gate
// MOVES that folder to <base>/<id> and leaves a link at the old place. There is one copy at any
// time, and the module still finds its files through the link if an admin withdraws the approval.
//
// The move is a rename when both places are on one filesystem: one step, nothing in between. When
// they are not (EXDEV) it is a copy, in steps that can each be cut by a crash and taken up again:
//
//   1. copy <old> to <base>/.<id>.adopting, and compare the two, file by file (SHA-256)
//   2. write <base>/.<id>.adopted.json: "the copy is whole, and no program ran on it yet"
//   3. rename the copy to <base>/<id>
//   4. rename <old> to <old>.adopted-old, and put the link at <old>
//   5. delete <old>.adopted-old, then the mark of step 2
//
// The old folder is never deleted in place: it is renamed first, so what a crash leaves at <old> is
// the whole folder or nothing. Cut before step 4, the old place is still the truth: the copy is
// compared again, used when it is the same and made again when it is not (the program has not run
// on it: the mark is taken off before it starts). Cut after, the new place is the truth and the
// rest is tidying. A destination that already holds files, with files at the old place too and no
// mark, is refused: neither is written over, and the log says so until a person keeps one.
//
// Who owns it. The program must own its files; the module, which runs in the gate as root, reads
// and writes through the link whoever owns them, but what it writes is root's. So the owner of the
// folder itself says who had it last: when a block that adopted a folder goes off, the gate takes
// the folder back (handBack: the top folder only), and at the next start of the program the folder
// is not the program's any more, which is when everything in it is given to the program again
// (chownTree). While nothing changes hands nothing is walked.

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const DEFAULT_BASE = '/data/plugins/data'
/**
 * What the gate itself keeps under these names in its own folder (gate/store.mjs: people's GitHub
 * tokens, and the secret the sessions are signed with). No plugin takes them over, whatever its id.
 */
export const CORE_NAMES = Object.freeze(['tokens', 'secret'])
/** Where the programs' folders are: beside the plugins an admin activated (gate/plugin-store.mjs). */
export const dataBase = (env = process.env) => path.join(env.VERTEX_PLUGINS_DATA_DIR || path.dirname(DEFAULT_BASE), path.basename(DEFAULT_BASE))

const kindOf = (file) => {
  let st
  try { st = fs.lstatSync(file) } catch (e) { if (e.code === 'ENOENT') return null; throw e }
  return st.isSymbolicLink() ? 'link' : st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'other'
}
const isEmpty = (dir) => fs.readdirSync(dir).length === 0
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
// What a running process leaves in its folder and makes again: never copied, never compared.
const passing = (file) => kindOf(file) === 'other'

/** Null when the folder `b` holds what `a` holds, to the byte; otherwise the first thing that differs, in a few words. */
export function differs(a, b, rel = '') {
  const names = (dir) => fs.readdirSync(dir).filter((n) => !passing(path.join(dir, n))).sort()
  const mine = names(a), theirs = names(b)
  for (const name of theirs) if (!mine.includes(name)) return `${path.join(rel, name)} is only in the copy`
  for (const name of mine) {
    const at = path.join(rel, name), x = path.join(a, name), y = path.join(b, name)
    const kind = kindOf(x)
    if (kindOf(y) !== kind) return `${at} is missing or of another kind`
    if (kind === 'link') { if (fs.readlinkSync(x) !== fs.readlinkSync(y)) return `the link ${at} leads elsewhere` }
    else if (kind === 'dir') { const inside = differs(x, y, at); if (inside) return inside }
    else {
      const sx = fs.statSync(x), sy = fs.statSync(y)
      if (sx.size !== sy.size || (sx.mode & 0o7777) !== (sy.mode & 0o7777) || sha(x) !== sha(y)) return `${at} is not the same`
    }
  }
  return null
}

/**
 * Gives a folder and everything in it to one user. No link is followed. The folder itself changes
 * hands last: its owner is what says the walk was finished (prepareData), so a walk cut by a crash
 * or an error is made again at the next start.
 */
export function chownTree(dir, uid, gid, chown = fs.lchownSync) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) chownTree(full, uid, gid, chown)
    else chown(full, uid, gid)
  }
  chown(dir, uid, gid)
}

/**
 * Moves the folder `from` (a plugin's, in the gate's own folder) to `to` (the program's) and leaves a
 * link at `from`. Done once: called again it finds the link and changes nothing, and after a crash
 * it goes on from where it was cut (the header of this file). Throws a sentence when it must not
 * move anything. `ops`, for a test that has no second filesystem at hand or cuts the move: `rename`
 * (of the folder to its new place), `copy`, `remove`, and `step(name)`, called between two steps.
 * @returns `{moved, how}`: `how` is 'rename', 'copy', 'resumed' (a copy cut by a crash, finished now) or null.
 */
export function adoptFolder({ from, to, log = () => {}, ops = {} }) {
  const rename = ops.rename ?? fs.renameSync
  const remove = ops.remove ?? ((file) => fs.rmSync(file, { recursive: true, force: true }))
  const copy = ops.copy ?? ((a, b) => fs.cpSync(a, b, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true, errorOnExist: true, force: false, filter: (src) => !passing(src) }))
  const staging = path.join(path.dirname(to), `.${path.basename(to)}.adopting`)
  const mark = path.join(path.dirname(to), `.${path.basename(to)}.adopted.json`)
  const old = `${from}.adopted-old`
  const step = ops.step ?? (() => {})
  const link = () => { fs.mkdirSync(path.dirname(from), { recursive: true }); fs.symlinkSync(to, from) }
  /** Steps 4 and 5: the copy at `to` is whole and checked. */
  const finish = () => {
    fs.renameSync(from, old)
    step('set aside')
    link()
    step('linked')
    remove(old)
    step('removed')
    fs.rmSync(mark, { force: true })
  }

  // The old folder, renamed and not yet deleted: the new place holds it whole, unless it is gone.
  if (kindOf(old)) {
    if (kindOf(to) === 'dir' && kindOf(from) !== 'dir') { remove(old); fs.rmSync(mark, { force: true }) }
    else if (kindOf(from) === null) fs.renameSync(old, from)
    else throw new Error(`${old} and ${from} are both there: nothing is moved until a person keeps one of the two`)
  }
  const was = kindOf(from)
  if (was === 'link') {
    if (path.resolve(path.dirname(from), fs.readlinkSync(from)) !== path.resolve(to)) throw new Error(`${from} is a link that leads elsewhere than ${to}: nothing is moved`)
    remove(staging)
    fs.rmSync(mark, { force: true })
    return { moved: false, how: null }
  }
  if (was !== null && was !== 'dir') throw new Error(`${from} is not a folder: nothing is moved`)
  const there = kindOf(to)
  if (there !== null && there !== 'dir') throw new Error(`${to} is not a folder: nothing is moved`)

  if (fs.existsSync(mark)) {
    if (was === 'dir' && there === 'dir') {
      const diff = differs(from, to)
      if (!diff) {
        finish()
        log(`the files of ${from} are in ${to} now: a move cut short was finished, and a link is left at the old place`)
        return { moved: true, how: 'resumed' }
      }
      // The old place changed since the copy, and no program ran on the copy: the old place is the truth.
      log(`the copy of ${from} in ${to} is not what the folder holds now (${diff}): it is made again`)
      remove(to)
    }
    fs.rmSync(mark, { force: true })
  }
  // A copy that was never finished is worth nothing.
  remove(staging)

  if (was === null) {
    fs.mkdirSync(to, { recursive: true, mode: 0o700 })
    link()
    log(`${from} was not there: a link to ${to} is left in its place`)
    return { moved: false, how: null }
  }
  const full = kindOf(to) === 'dir' && !isEmpty(to)
  if (full) {
    if (!isEmpty(from)) throw new Error(`${to} already holds files, and so does ${from}: nothing is moved, so that neither is written over. Keep one of the two`)
    // Nothing to move: the empty folder gives way to the link.
    fs.rmdirSync(from)
    link()
    log(`${from} was empty: a link to ${to} is left in its place`)
    return { moved: false, how: null }
  }
  if (kindOf(to) === 'dir') fs.rmdirSync(to)
  fs.mkdirSync(path.dirname(to), { recursive: true })
  let how = 'rename'
  try {
    rename(from, to)
    step('renamed')
    link()
  } catch (e) {
    if (e.code !== 'EXDEV') throw e
    // Another filesystem: copied, compared, and only then taken away from the old place.
    how = 'copy'
    copy(from, staging)
    const diff = differs(from, staging)
    if (diff) {
      remove(staging)
      throw new Error(`the copy of ${from} is not what the folder holds (${diff}): nothing is moved`)
    }
    step('copied')
    fs.writeFileSync(mark, `${JSON.stringify({ from, to, at: new Date().toISOString() })}\n`, { mode: 0o600 })
    step('marked')
    fs.renameSync(staging, to)
    step('placed')
    finish()
  }
  log(`the files of ${from} were moved to ${to} (${how === 'rename' ? 'renamed' : 'copied, compared, then removed from the old place'}), and a link is left at the old place`)
  return { moved: true, how }
}

/**
 * The folder of the program of `id`, ready for a start: made, taken over from `adopt` (a folder of
 * the gate's own, or null), 0700, and its owner's. `owner`: `{uid, gid}` when the gate is root, else
 * null (everything is the gate's own user's, as the program is). Everything in it is given to the
 * owner only when the folder itself is not theirs.
 * @returns the folder.
 */
export function prepareData({ base, id, adopt = null, owner = null, log = () => {}, ops = {} }) {
  fs.mkdirSync(base, { recursive: true, mode: 0o711 })
  const mode = fs.statSync(base).mode & 0o777
  if ((mode & 0o011) !== 0o011) fs.chmodSync(base, mode | 0o011)
  const dir = path.join(base, id)
  if (adopt) adoptFolder({ from: adopt, to: dir, log, ops })
  const kind = kindOf(dir)
  if (kind !== null && kind !== 'dir') throw new Error(`${dir} is not a folder: the program is given no other`)
  if (kind === null) fs.mkdirSync(dir, { mode: 0o700 })
  if (owner) {
    const st = fs.lstatSync(dir)
    if (st.uid !== owner.uid || st.gid !== owner.gid) {
      chownTree(dir, owner.uid, owner.gid, ops.chown)
      log(`${dir} and what it holds were given to the program's user (uid ${owner.uid}); it was uid ${st.uid}'s`)
    }
  }
  fs.chmodSync(dir, 0o700)
  return dir
}

/**
 * Takes the folder itself back for the gate (`owner`, its own user) once its program is stopped for
 * good: the plugin's module may write there again, as root, and the next start of the program then
 * finds a folder that is not its own and is given everything in it again (prepareData).
 * @returns true when the folder changed hands.
 */
export function handBack({ dir, owner, log = () => {} }) {
  if (kindOf(dir) !== 'dir') return false
  const st = fs.lstatSync(dir)
  if (st.uid === owner.uid && st.gid === owner.gid) return false
  fs.chownSync(dir, owner.uid, owner.gid)
  log(`${dir} was taken back by the harness (it was uid ${st.uid}'s): its program is off`)
  return true
}
