// Disk space per person.
//
// Everyone's files are on one data volume, which on a single server is often the server's own disk:
// one person's agent that fills it stops every chat, every sign-in and, there, every other service of
// the server. The gate measures each person's folders (their dsh home and HOME, gate/users.mjs) every
// few minutes, at the lowest priority, and refuses a person's next model request, with a sentence
// that says why, while
//
//   - their folders hold more than their share: PERSON_DISK_GB (default 20; 0 for none). Admins are
//     not held by it, so the default never locks out the people who can free space;
//   - or the volume has less than 5% (and less than 2 GB) free: members only, for the same reason.
//
// A request already running finishes. Nothing is deleted: the person, or an admin, frees space.

import { spawn } from 'node:child_process'
import fs from 'node:fs'

const GB = 1024 ** 3

/** How full the volume may get before members are refused: below both, refused. */
export const LOW_SHARE = 0.05
export const LOW_BYTES = 2 * GB

/** The size of a folder in bytes, measured by `du` at the lowest priority, or null. */
export function measure(dir) {
  return new Promise((resolve) => {
    let out = ''
    const child = spawn('nice', ['-n', '19', 'du', '-sk', '-x', '--', dir], { stdio: ['ignore', 'pipe', 'ignore'] })
    child.stdout.on('data', (chunk) => { out += chunk })
    child.on('error', () => resolve(null))
    child.on('close', () => {
      const kb = Number(out.split(/\s/)[0])
      resolve(out && Number.isFinite(kb) ? kb * 1024 : null)
    })
  })
}

const words = (bytes) => `${(bytes / GB).toFixed(1)} GB`

/**
 * The guard. `people()` lists `{login, role, dirs}`; `volume()` is `{free, total}` of the data volume
 * or null. Returns `{check(login), bytes(login), tick(), stop()}`; `check` answers like gate/limits.mjs
 * (`{allowed}` or `{allowed: false, message}`).
 * @param options.env - reads PERSON_DISK_GB.
 */
export function createDiskGuard({ people, volume, env = process.env, du = measure, everyMs = 10 * 60_000, log = () => {} }) {
  const setting = String(env.PERSON_DISK_GB ?? '').trim()
  const gb = setting === '' ? 20 : Number(setting)
  if (!Number.isFinite(gb) || gb < 0) throw new Error(`PERSON_DISK_GB is not a number of GB: ${setting}`)
  const limit = gb > 0 ? gb * GB : null
  const sizes = new Map() // login -> bytes
  const over = new Set()
  let running = null

  async function measureAll() {
    for (const person of people()) {
      let total = 0
      for (const dir of person.dirs) {
        const bytes = await du(dir)
        if (bytes !== null) total += bytes
      }
      sizes.set(person.login, total)
      const isOver = limit !== null && person.role !== 'admin' && total > limit
      if (isOver && !over.has(person.login)) log(`disk: @${person.login} holds ${words(total)}, over ${words(limit)} (PERSON_DISK_GB): their new model requests are refused until they free space`)
      if (!isOver && over.delete(person.login)) log(`disk: @${person.login} is back under ${words(limit)}`)
      if (isOver) over.add(person.login)
    }
  }
  const tick = () => (running ??= measureAll().catch((e) => log(`disk: ${e.message}`)).finally(() => { running = null }))
  const timer = setInterval(tick, everyMs)
  timer.unref?.()
  setTimeout(tick, 30_000).unref?.()

  function check(login) {
    const person = people().find((p) => p.login === login)
    if (!person || person.role === 'admin') return { allowed: true }
    const bytes = sizes.get(login)
    if (limit !== null && bytes > limit) return { allowed: false, message: `Your files on this harness take ${words(bytes)}, over the ${words(limit)} each person may keep. Delete what you no longer need (old workspaces, build outputs, caches), then try again. An admin can raise the limit.` }
    const space = volume()
    if (space?.total && space.free < LOW_BYTES && space.free / space.total < LOW_SHARE) return { allowed: false, message: `The harness's disk is almost full (${words(space.free)} free), so new work is paused for everyone but the admins. Delete what you no longer need, or ask an admin.` }
    return { allowed: true }
  }

  return { check, bytes: (login) => sizes.get(login) ?? null, tick, stop: () => clearInterval(timer), limit }
}

/** `{total, free}` of the volume that holds `dir`, or null. */
export function volumeOf(dir) {
  try {
    const s = fs.statfsSync(dir)
    return { total: s.blocks * s.bsize, free: s.bavail * s.bsize }
  } catch { return null }
}
