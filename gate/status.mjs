// What the harness is doing and what went wrong lately, for admins:
// /__harness/status (page) and /__harness/api/status (JSON), plus the error
// log behind them.
//
// Errors come from three places: the gate itself, each person's dsh (lines of
// its error output that look like errors), and open pages (page errors and
// unhandled rejections posted by account.js). They are grouped by message and
// kept in <auth dir>/errors.json, the newest 200 groups. With SENTRY_DSN set
// each new group is also sent to Sentry, once per hour at most per group.
//
// Nothing here holds a secret: tokens and query strings are cut from messages
// before they are stored.

import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import { historyChart } from './history.mjs'
import { budgetWords } from './budget.mjs'
import { redact } from '../lib/store.js'

const MAX_GROUPS = 200
const DISK_EVERY_MS = 60 * 60 * 1000

/** Cuts what must not be stored: tokens, keys, query strings, long blobs. */
export function scrub(text) {
  return String(text ?? '')
    .replace(/\b((?:access_|api_?)?(?:token|key|code|secret|signature|state|password)=)[^&\s"']+/gi, '$1…')
    // A pair of an environment (GITHUB_TOKEN=..., OPENAI_API_KEY=...) and a JSON field ("api_key": "...").
    .replace(/\b([A-Za-z0-9_-]*(?:token|secret|password|passwd|api_?key)=)[^&\s"']+/gi, '$1…')
    .replace(/("[A-Za-z0-9_-]*(?:token|secret|password|passwd|api_?key|authorization)"\s*:\s*")[^"]+/gi, '$1…')
    .replace(/\b(Bearer|token)\s+[A-Za-z0-9._~+/=-]{12,}/gi, '$1 …')
    .replace(/\b(gh[pousr]_|github_pat_|sk-)[A-Za-z0-9_-]{8,}/g, '$1…')
    .replace(/\b[A-Fa-f0-9]{40,}\b/g, '…')
    // Then what the shared `redact` knows and the lines above do not (a private key, a flag,
    // a setting line, a Basic header, Slack, npm and AWS tokens, a password in an address),
    // before the line breaks go: it reads a setting by its line.
    .replace(/[\s\S]+/, (rest) => redact(rest).replace(/\[(?:credential |private key )?removed\]/g, '…'))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600)
}

/** The same failure with different numbers or ids is one group. */
const groupKey = (source, message) =>
  crypto.createHash('sha256').update(`${source}\n${message.replace(/\d+/g, '#').replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, '<id>').slice(0, 200)}`).digest('hex').slice(0, 16)

// How many error groups the Sentry rate limit remembers at once. Past it (a storm
// of different errors within one hour) nothing more is sent until one is forgotten.
export const SENTRY_REMEMBERED = 500
const SENTRY_EVERY_MS = 60 * 60 * 1000

export function createStatus({ authDir, env = process.env, now = Date.now, fetchImpl = fetch, log = () => {} } = {}) {
  const file = path.join(authDir, 'errors.json')
  let groups = []
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (Array.isArray(saved)) groups = saved.filter((g) => g && typeof g.message === 'string').slice(0, MAX_GROUPS)
  } catch { /* first start, or an unreadable file: start empty */ }

  let saveTimer = null
  const save = () => {
    if (saveTimer) return
    saveTimer = setTimeout(() => {
      saveTimer = null
      try {
        fs.writeFileSync(`${file}.tmp`, JSON.stringify(groups), { mode: 0o600 })
        fs.renameSync(`${file}.tmp`, file)
      } catch (e) { log(`status: could not save errors: ${e.message}`) }
    }, 2000)
    saveTimer.unref?.()
  }

  // Sentry, when a DSN is configured: one event per group, at most hourly.
  const dsn = (() => {
    try {
      const u = new URL(env.SENTRY_DSN || '')
      const project = u.pathname.replace(/^\/+/, '')
      return u.username && project ? { key: u.username, url: `${u.protocol}//${u.host}/api/${project}/envelope/`, raw: env.SENTRY_DSN } : null
    } catch { return null }
  })()
  const sentAt = new Map()
  function toSentry(group) {
    if (!dsn) return
    const last = sentAt.get(group.id) ?? 0
    if (now() - last < SENTRY_EVERY_MS) return
    // An entry older than the hour limits nothing any more: it is forgotten,
    // so the map holds the groups of the last hour only, and a bounded number.
    for (const [id, at] of sentAt) if (now() - at >= SENTRY_EVERY_MS) sentAt.delete(id)
    if (sentAt.size >= SENTRY_REMEMBERED) return
    sentAt.set(group.id, now())
    const id = crypto.randomBytes(16).toString('hex')
    const event = {
      event_id: id,
      timestamp: now() / 1000,
      platform: 'node',
      level: 'error',
      logger: group.source,
      environment: env.SENTRY_ENVIRONMENT || 'production',
      server_name: env.PUBLIC_HOST || 'harness',
      message: { formatted: group.message },
      fingerprint: [group.id],
      // Who hit it stays in the local log: no login leaves the harness.
      tags: { source: group.source },
      extra: { count: group.count, detail: group.detail ?? null },
    }
    const body = `${JSON.stringify({ event_id: id, dsn: dsn.raw, sent_at: new Date(now()).toISOString() })}\n${JSON.stringify({ type: 'event' })}\n${JSON.stringify(event)}\n`
    fetchImpl(dsn.url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-sentry-envelope', 'x-sentry-auth': `Sentry sentry_version=7, sentry_key=${dsn.key}, sentry_client=vertex-harness/1` },
      body,
      signal: AbortSignal.timeout(5000),
    }).catch(() => {})
  }

  // Every error recorded since this gate started, whatever the log still
  // holds: the groups are capped and can be cleared, this only grows.
  let reported = 0

  /**
   * Records one error. `source` is gate, agent or page, or `plugin:<id>` for what a
   * plugin's own program raises (gate/service-asks.mjs); `who` a login or
   * null; `detail` a short extra line (a stack's first frame, a URL path).
   */
  function report(source, message, { who = null, detail = null } = {}) {
    const text = scrub(message)
    if (!text) return null
    reported += 1
    const id = groupKey(source, text)
    let group = groups.find((g) => g.id === id)
    const at = new Date(now()).toISOString()
    if (group) {
      group.count += 1
      group.lastAt = at
      group.message = text
      if (who) group.who = who
      if (detail) group.detail = scrub(detail)
      groups = [group, ...groups.filter((g) => g !== group)]
    } else {
      group = { id, source, message: text, detail: detail ? scrub(detail) : null, who, count: 1, firstAt: at, lastAt: at }
      groups = [group, ...groups].slice(0, MAX_GROUPS)
    }
    save()
    toSentry(group)
    return group
  }

  /** Lines of a dsh's error output worth keeping: errors, not chatter. */
  const AGENT_ERROR = /\b(error|exception|unhandled|rejection|ECONN|ENOSPC|EACCES|failed)\b/i
  const AGENT_NOISE = /context-sync: skipped|ExperimentalWarning|DeprecationWarning|\[compute-lab\] scheduler unavailable/
  function agentLine(who, line) {
    if (!AGENT_ERROR.test(line) || AGENT_NOISE.test(line)) return
    report('agent', line.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z\s*/, ''), { who })
  }

  // Disk use per folder, measured in the background at most once an hour.
  const disk = new Map() // dir -> { bytes, at, running }
  function diskUse(dir) {
    const have = disk.get(dir) ?? { bytes: null, at: 0, running: false }
    disk.set(dir, have)
    if (!have.running && now() - have.at > DISK_EVERY_MS) {
      have.running = true
      let out = ''
      const child = spawn('du', ['-sk', '--', dir], { stdio: ['ignore', 'pipe', 'ignore'] })
      child.stdout.on('data', (c) => { out += c })
      const done = () => {
        have.running = false
        have.at = now()
        const kb = Number(out.split(/\s/)[0])
        if (Number.isFinite(kb)) have.bytes = kb * 1024
      }
      child.on('close', done)
      child.on('error', done)
    }
    return have.bytes
  }

  /**
   * Asks the model route for its list of models. The Status page asks with the
   * harness's own address and key; the self-test (gate/selftest.mjs) also asks
   * with the key of the second model and with the voice models' own.
   */
  async function modelRoute({ base = env.LITELLM_BASE_URL, key = env.LITELLM_API_KEY, limit = 20 } = {}) {
    if (!base) return { configured: false }
    const started = now()
    try {
      const r = await fetchImpl(`${base.replace(/\/+$/, '')}/models`, {
        headers: key ? { authorization: `Bearer ${key}` } : {},
        signal: AbortSignal.timeout(4000),
      })
      const data = r.ok ? await r.json().catch(() => null) : null
      return {
        configured: true,
        ok: r.ok,
        status: r.status,
        ms: now() - started,
        models: (data?.data ?? []).slice(0, limit).map((m) => ({ id: m.id, context: m.max_input_tokens ?? null })),
      }
    } catch (e) {
      return { configured: true, ok: false, status: 0, ms: now() - started, error: scrub(e?.message ?? e) }
    }
  }

  function volume(dir) {
    try {
      const s = fs.statfsSync(dir)
      return { total: s.blocks * s.bsize, free: s.bavail * s.bsize }
    } catch { return null }
  }

  /** What the backup service last wrote (backup/backup.sh), or null before its first run. */
  function backup() {
    try {
      const b = JSON.parse(fs.readFileSync(path.join(authDir, 'backup.json'), 'utf8'))
      return {
        at: String(b.at ?? ''),
        ok: b.ok === true,
        message: scrub(b.message ?? ''),
        snapshot: String(b.snapshot ?? '').slice(0, 16),
        verifiedAt: String(b.verifiedAt ?? ''),
      }
    } catch { return null }
  }

  /**
   * The whole picture. `people` is [{login, role, running, since, dirs}],
   * `scheduler` the broker's admin state, `gate` {boot, startedAt, updating, live, recent}
   * (`live`: see `liveOf`; `recent`: see `recentOf`).
   */
  async function snapshot({ gate, people, scheduler, dataDir }) {
    return {
      at: new Date(now()).toISOString(),
      gate,
      model: await modelRoute(),
      volume: volume(dataDir),
      backup: backup(),
      scheduler,
      people: people.map((p) => ({
        login: p.login,
        role: p.role,
        running: p.running,
        since: p.since,
        disk: (p.dirs ?? []).reduce((sum, dir) => {
          const bytes = diskUse(dir)
          return bytes === null || sum === null ? null : sum + bytes
        }, 0),
      })),
      errors: groups.slice(0, 50),
      sentry: Boolean(dsn),
    }
  }

  /**
   * What an admin should look at, for the Inbox: errors first seen since this
   * version started (a deploy that broke something shows here), and a backup
   * that failed. Each item carries `fix`, the first message of a chat about it.
   * @param startedAt - when the running gate started (ISO text, or milliseconds).
   */
  function attention(startedAt) {
    const at = typeof startedAt === 'number' ? startedAt : Date.parse(startedAt)
    const since = Number.isFinite(at) ? new Date(at).toISOString() : null
    const items = (since ? groups.filter((g) => g.firstAt >= since) : []).slice(0, 5).map((g) => ({
      id: `error:${g.id}`,
      kind: 'harness error',
      title: `New since the last update: ${g.message.slice(0, 90)}`,
      message: `${g.source}${g.who ? ` · @${g.who}` : ''} · ${g.count} time${g.count === 1 ? '' : 's'}${g.detail ? ` · ${g.detail}` : ''}`.slice(0, 500),
      href: '/__harness/status',
      revision: `${g.count}`,
      updatedAt: g.lastAt,
      fix: `The harness reports this error since its last update, ${g.count} time${g.count === 1 ? '' : 's'}, from the ${g.source}:\n\n${g.message}${g.detail ? `\n${g.detail}` : ''}\n\nFind where it comes from in the repository, explain the cause, and open a pull request with the fix and a test.`,
    }))
    const last = backup()
    if (last && !last.ok) items.push({
      id: 'backup', kind: 'backup failed', title: 'The nightly backup failed', message: last.message || 'See the Status page.',
      href: '/__harness/status', revision: last.at, updatedAt: last.at || null,
      fix: `The nightly backup of the harness (install/backup/backup.sh) failed with: ${last.message || 'no message'}. Find the cause and say what has to change.`,
    })
    return items
  }

  return {
    report,
    reported: () => reported,
    /** How many groups the Sentry rate limit holds now (bounded by SENTRY_REMEMBERED). */
    sentryRemembered: () => sentAt.size,
    agentLine,
    snapshot,
    // The single checks behind the snapshot, for the self-test.
    modelRoute,
    volume,
    backup,
    attention,
    errors: () => groups,
    clear() { groups = []; save() },
    /**
     * Takes off what one source raised: all of it, or the one group `message` falls in.
     * @returns how many groups went.
     */
    dismiss(source, message = null) {
      const id = message === null ? null : groupKey(source, scrub(message))
      const kept = groups.filter((g) => g.source !== source || (id !== null && g.id !== id))
      const gone = groups.length - kept.length
      if (gone) { groups = kept; save() }
      return gone
    },
  }
}

/**
 * What is live: the latest entry of the release notes the running image holds (changes.json, the
 * newest first), as `{id, title, date}`; null when the list is unreadable. It goes into
 * `gate.live` of the status, so that an admin sees that a merge reached production.
 * @param notes - what `notesOf` found in the file, when the caller has it. The newest entry is the
 *   one of this image: when it is the one that cannot be read, or when the list is empty, no older
 *   entry is named. The answer is then `{id: '', title: '', date: '', unknown, why?}`, `unknown`
 *   'newest' (with `why`: "entry 1 is null") or 'none' (an empty list).
 */
export function liveOf(list, notes = null) {
  if (notes && typeof notes === 'object' && !notes.error) {
    if (notes.entries === 0) return { id: '', title: '', date: '', unknown: 'none' }
    const first = Array.isArray(notes.bad) ? notes.bad.find((b) => b && b.place === 1) : null
    if (first) return { id: '', title: '', date: '', unknown: 'newest', why: `entry 1 ${String(first.why ?? 'cannot be read').slice(0, 80)}` }
    // Entry 1 was read: it is the first of the list and the live one, whatever its id reads (also the text "null").
    const newest = Array.isArray(list) ? list[0] : null
    if (newest && typeof newest === 'object' && String(newest.id ?? '').trim()) return { id: String(newest.id).slice(0, 120), title: String(newest.title ?? '').slice(0, 120), date: String(newest.date ?? '').slice(0, 40) }
  }
  // The gate's own copy of the list has each id as a text: one that was missing reads "undefined" or "null" there.
  const entry = Array.isArray(list) ? list.find((c) => c && typeof c === 'object' && String(c.id ?? '').trim() && !['undefined', 'null'].includes(String(c.id).trim())) : null
  return entry ? { id: String(entry.id).slice(0, 120), title: String(entry.title ?? '').slice(0, 120), date: String(entry.date ?? '').slice(0, 40) } : null
}

/**
 * The last readable entries of the release notes, the newest first, for the Status page: the ones
 * `notesOf` kept (`NOTES_KEPT` at most), each as `{id, title, date}` cut as `liveOf` cuts them, and
 * `live: true` on the one `liveOf` names as live (none when what is live is not known). It goes
 * into `gate.recent` of the status. An unreadable list gives an empty one.
 */
export function recentOf(list, notes = null) {
  const live = liveOf(list, notes), text = (v, max) => String(v ?? '').slice(0, max)
  const good = (Array.isArray(list) ? list : []).filter((c) => c && typeof c === 'object' && !Array.isArray(c) && String(c.id ?? '').trim())
  // One entry is live, the newest that carries the live id: an older entry with the same id is not.
  let marked = false
  return good.slice(0, NOTES_KEPT).map((c) => {
    const entry = { id: text(c.id, 120), title: text(c.title, 120), date: text(c.date, 40) }
    if (marked || !(live && live.id && !live.unknown && live.id === entry.id)) return entry
    marked = true
    return { ...entry, live: true }
  })
}

/**
 * The lines of the Status page under "Live": what `recentOf` gave, as `{head, rows}`. `head` is
 * the sentence above the list ('' when there is nothing to list), `rows` one text per entry.
 * Runs in the page too.
 */
export function recentWords(gate) {
  const list = gate && Array.isArray(gate.recent) ? gate.recent.filter((e) => e && typeof e === 'object' && String(e.id ?? '').trim()).slice(0, 5) : []
  if (!list.length) return { head: '', rows: [] }
  return {
    head: list.length === 1 ? 'The release notes of this image hold one entry that can be read:' : 'The last ' + list.length + ' entries of the release notes that can be read, the newest first:',
    rows: list.map((e) => (e.date ? e.date + ': ' : '') + (e.title || e.id) + ' (entry ' + e.id + ')' + (e.live === true ? ', live' : '')),
  }
}

/** How many entries of the release notes the gate keeps for the account page, and how they are cut. */
export const NOTES_KEPT = 5

/**
 * The release notes of the image (changes.json, the newest first), read entry by entry: an entry
 * that is not one (null, not an object, no id, no list of items) is left out and named, and the
 * good ones are kept. One bad entry never empties the list.
 * @param read - `() => text`: the text of the file; it may throw.
 * @returns `{changes, entries, bad, odd, error}` (`odd` names, like `bad`, each kept entry whose date is a text
 *   but not a date, or not a text at all (a list, an object, true); its date is handed out empty): `changes` is the first `NOTES_KEPT` good entries as the
 *   gate hands them out (`{id, date, title, items}`, each a text of a bounded length); `entries` is
 *   how many the file holds; `bad` names each entry left out by its place in the file, counted
 *   from 1 (`{place, why}`, `why` ends a sentence that starts with "entry 3"); `error` says why
 *   the file as a whole could not be read (null when it could).
 */
export function notesOf(read) {
  let list
  try { list = JSON.parse(read()) } catch (e) {
    return { changes: [], entries: 0, bad: [], odd: [], error: e?.code === 'ENOENT' ? 'the file is not in the image' : e instanceof SyntaxError ? 'the file is not JSON' : `the file could not be read (${String(e?.code || e?.message || e).slice(0, 80)})` }
  }
  if (!Array.isArray(list)) return { changes: [], entries: 0, bad: [], odd: [], error: 'the file is not a list of entries' }
  const good = [], bad = []
  list.forEach((c, i) => {
    const why = c === null ? 'is null'
      : Array.isArray(c) ? 'is a list, not an entry'
        : typeof c !== 'object' ? `is a ${typeof c === 'string' ? 'text' : typeof c}, not an entry`
          : (typeof c.id !== 'string' && typeof c.id !== 'number') || !String(c.id).trim() ? 'has no id'
            : !Array.isArray(c.items) ? 'has no list of items' : null
    if (why) bad.push({ place: i + 1, why })
    else good.push(c)
  })
  // A date or a title that is not a text (a list, an object, true) is left empty, never written as "[object Object]".
  const words = (v) => (typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)) ? String(v).trim() : '')
  // A date that is a text but not a date ("soon") is left empty too, and named for the self-test: the entry stays.
  const odd = []
  // A date that is not a text at all is named too, by what it is, never by its value. No date (absent, null, "") is not odd.
  const notText = (v) => (Array.isArray(v) ? 'a list' : typeof v === 'object' && v !== null ? 'an object' : typeof v === 'boolean' ? 'true or false' : '')
  list.forEach((c, i) => {
    if (!good.includes(c)) return
    if (words(c.date) && !isDay(words(c.date))) odd.push({ place: i + 1, why: `has a date that is not a date ("${words(c.date).slice(0, 40)}")` })
    else if (notText(c.date)) odd.push({ place: i + 1, why: `has a date that is ${notText(c.date)}, not a text` })
  })
  const changes = good.slice(0, NOTES_KEPT).map((c) => ({
    id: String(c.id), date: isDay(words(c.date)) ? words(c.date) : '', title: words(c.title).slice(0, 120),
    // A note of the repository runs to some 250 letters: 400 hands each one out whole (240 cut one in the middle of a word).
    items: c.items.slice(0, 8).map((i) => String(i).slice(0, 400)),
  }))
  return { changes, entries: list.length, bad, odd, error: null }
}

/**
 * Whether a text is a date as the release notes write one: it starts with a real day of the
 * calendar as year-month-day ("2026-11-12"), and what follows, if anything, is a time a clock
 * can read ("2026-11-12T10:00:00Z").
 */
export function isDay(text) {
  // Read by rule, not by the clock of the runtime, which also takes "2026-11-12 (draft)" or "2026-11-12 June".
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?: ?(?:Z|[+-](\d{2}):?(\d{2})))?)?$/.exec(typeof text === 'string' ? text : '')
  if (!m || +m[4] > 23 || +m[5] > 59 || +m[6] > 59 || +m[7] > 23 || +m[8] > 59) return false
  // setUTCFullYear, since Date.UTC reads the years 0 to 99 as 1900 to 1999.
  const day = new Date(0)
  day.setUTCFullYear(+m[1], +m[2] - 1, +m[3])
  return day.getUTCFullYear() === +m[1] && day.getUTCMonth() === +m[2] - 1 && day.getUTCDate() === +m[3]
}

/**
 * What the self-test says of the release notes, from what `notesOf` found: `{state, says, todo}`.
 * Each bad entry is named by its place in the file (the first five, the others counted).
 */
export function notesCheck(notes) {
  const todo = 'Correct changes.json in the repository and merge: the next image has it. Until then people see the entries that could be read.'
  if (!notes || notes.error) return { state: 'fail', says: `The release notes (changes.json) could not be read: ${notes?.error ?? 'nothing was read'}. People see no "what changed", and the Status page cannot say what is live.`, todo: 'Check that changes.json is a JSON list in the repository, then merge: the next image has it.' }
  const count = (n) => (n === 1 ? '1 entry' : `${n} entries`)
  // An empty list has nothing bad in it, and nothing at all: that is not fine.
  if (!notes.entries) return { state: 'fail', says: 'The release notes (changes.json) are an empty list: this image has no release notes. People see no "what changed", and the Status page cannot say what is live.', todo: 'Write the entry of this release at the top of changes.json in the repository and merge: the next image has it.' }
  // A date that is not one ("soon"): the entry stays, without its date. A warning, never a failure by itself.
  const odd = Array.isArray(notes.odd) ? notes.odd : [], oddNamed = odd.slice(0, 5).map((b) => `entry ${b.place} ${b.why}`), oddMore = odd.length - oddNamed.length
  // "A text but not a date" only when each of them is a text (or a number, written as one); a list, an object, true are not.
  const texts = odd.every((b) => String(b.why).startsWith('has a date that is not a date'))
  const dates = odd.length ? ` ${odd.length === 1 ? 'One entry is kept without its date' : `${odd.length} entries are kept without their date`}, which is ${texts ? 'a text but not a date' : 'not a date'}: ${oddNamed.join('; ')}${oddMore > 0 ? `; and ${oddMore} more` : ''}. The Status page and "what changed" show ${odd.length === 1 ? 'it' : 'them'} with no date.` : ''
  const dateTodo = 'Write the date as year-month-day (2026-11-12) in changes.json in the repository and merge: the next image has it.'
  if (!notes.bad.length) return odd.length ? { state: 'warn', says: `The release notes (changes.json) hold ${count(notes.entries)}, and each one can be read.${dates}`, todo: dateTodo } : { state: 'ok', says: `The release notes (changes.json) hold ${count(notes.entries)}, and each one can be read.` }
  const named = notes.bad.slice(0, 5).map((b) => `entry ${b.place} ${b.why}`), more = notes.bad.length - named.length
  const kept = notes.entries - notes.bad.length
  // The newest entry is the one of this image: without it, Status names no release as live.
  const newest = kept > 0 && notes.bad.some((b) => b.place === 1) ? ' Entry 1 is the newest, the one of this image: until it can be read, the Status page says that what is live is not known.' : ''
  return { state: kept === 0 ? 'fail' : 'warn', says: `The release notes (changes.json) hold ${count(notes.entries)}, counted from the top of the file. ${notes.bad.length === 1 ? 'One is left out' : `${notes.bad.length} are left out`}: ${named.join('; ')}${more > 0 ? `; and ${more} more` : ''}. ${kept === 0 ? 'No entry is kept: people see no "what changed", and the Status page cannot say what is live.' : `The other ${kept === 1 ? 'entry is' : `${kept} entries are`} kept.`}${newest}${dates}`, todo: kept === 0 ? 'Correct changes.json in the repository and merge: the next image has it.' : todo }
}

/**
 * The line of the Status page that says what is live and since when the gate runs. `when` writes
 * a moment for the reader (the page gives the browser's own date and time). Runs in the page too.
 */
export function liveWords(gate, when = (t) => t) {
  const live = gate && gate.live, started = gate && gate.startedAt && Number.isFinite(Date.parse(gate.startedAt)) ? gate.startedAt : null
  // The newest entry is the one of this image: when it is the one that cannot be read, no older release is named.
  const what = live && live.unknown === 'none' ? 'Live: not known. This image has no release notes (changes.json is an empty list).'
    : live && live.unknown ? 'Live: not known. The newest entry of the release notes cannot be read' + (live.why ? ' (' + live.why + ')' : '') + ', so no release is named as live.'
      : live && live.id ? 'Live: ' + (live.title || live.id) + ' (' + (live.date ? live.date + ', ' : '') + 'entry ' + live.id + ' of the release notes).' : 'Live: the release notes of this image could not be read.'
  return what + (started ? ' The gate runs since ' + when(started) + '.' : '')
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

/** The admin page body; gate/pages.mjs wraps it in the gate's page shell. */
export const STATUS_BODY = `<div style="max-width:980px;margin:0 auto;padding:40px 16px">
<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:36px;gap:12px"><!--wordmark--><span class="small"><a class="mut" href="/__harness/usage" style="text-decoration:none">Usage</a> · <a class="mut" href="/__harness/testset" style="text-decoration:none">Test set</a> · <a class="mut" href="/__harness/selftest" style="text-decoration:none">Self-test</a> · <a class="mut" href="/__harness/switches" style="text-decoration:none">Switches</a> · <a class="mut" href="/__harness/audit" style="text-decoration:none">Audit trail</a> · <a class="mut" href="/?settings=harness-users" style="text-decoration:none">User access</a> · <a class="mut" href="/" style="text-decoration:none">← Back to sessions</a></span></div>
<h1 style="font-size:24px;font-weight:600;margin:0 0 6px">Status</h1>
<p class="mut" id="asof" style="margin:0 0 6px;line-height:1.5">Loading…</p>
<p class="mut small" id="live" style="margin:0 0 6px;line-height:1.5;overflow-wrap:anywhere"></p>
<div class="mut small" id="recent" style="margin:0 0 24px;line-height:1.5;overflow-wrap:anywhere"></div>
<div id="tiles" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-bottom:28px"></div>
<h2 style="font-size:15px;font-weight:600;margin:0 0 8px">Last seven days</h2>
<p class="mut small" id="histnote" style="margin:0 0 8px;line-height:1.5"></p>
<div id="history" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px;margin-bottom:28px"></div>
<h2 style="font-size:15px;font-weight:600;margin:0 0 8px">People</h2>
<table style="width:100%;border-collapse:collapse;margin-bottom:28px"><tbody id="people"></tbody></table>
<h2 style="font-size:15px;font-weight:600;margin:0 0 8px">Commands running in chats</h2>
<p class="mut small" id="guardnote" style="margin:0 0 8px;line-height:1.5"></p>
<table style="width:100%;border-collapse:collapse;margin-bottom:28px"><tbody id="guard"></tbody></table>
<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin:0 0 8px"><h2 style="font-size:15px;font-weight:600;margin:0">Nightly upkeep</h2><span style="display:flex;gap:8px;align-items:center"><span class="mut small" id="upmsg"></span><button class="ghost" id="uprun" type="button">Check now</button><button class="ghost" id="uptoggle" type="button">Turn on</button></span></div>
<p class="mut small" id="upnote" style="margin:0 0 8px;line-height:1.5"></p>
<table style="width:100%;border-collapse:collapse;margin-bottom:28px"><tbody id="upruns"></tbody></table>
<!--announcements-->
<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin:0 0 8px"><h2 style="font-size:15px;font-weight:600;margin:0">Recent errors</h2><button class="ghost" id="clear" type="button">Clear</button></div>
<p class="mut small" id="errnote" style="margin:0 0 8px"></p>
<table style="width:100%;border-collapse:collapse"><tbody id="errors"></tbody></table>
</div>
<script>
const $=(s)=>document.querySelector(s);
const esc=${esc.toString()};
const size=(b)=>{if(b==null)return'measuring…';const u=['B','KB','MB','GB','TB'];let i=0;while(b>=1024&&i<u.length-1){b/=1024;i++}return (b>=10||i===0?Math.round(b):b.toFixed(1))+' '+u[i]};
const ago=(t)=>{if(!t)return'';const s=Math.round((Date.now()-Date.parse(t))/1000);if(s<90)return s+' s ago';const m=Math.round(s/60);if(m<90)return m+' min ago';const h=Math.round(m/60);if(h<48)return h+' h ago';return Math.round(h/24)+' days ago'};
const tile=(label,value,note,bad)=>'<div style="border:1px solid var(--line);border-radius:12px;padding:14px 16px"><div class="mut small">'+esc(label)+'</div><div style="font-size:20px;font-weight:600;margin:4px 0 2px'+(bad?';color:var(--danger)':'')+'">'+esc(value)+'</div><div class="mut small" style="line-height:1.4">'+esc(note||'')+'</div></div>';
const cell='padding:10px 8px;border-bottom:1px solid var(--line);vertical-align:top';
// What a Spark did not have to read again: the engine's count when it gives
// one, otherwise the share of each prompt that repeats the previous request.
const reuseTile=(u)=>{
  const pct=(a,b)=>Math.min(100,Math.round(100*a/b))+'%';
  if(u&&u.cachedTokens>0&&u.promptTokens>0)return tile('Prompt reuse',pct(u.cachedTokens,u.promptTokens)+' reused','Reported by the model'+(u.promptChars>0?' · '+pct(u.sharedChars,u.promptChars)+' of each prompt unchanged':''),false);
  if(u&&u.promptChars>0)return tile('Prompt reuse',pct(u.sharedChars,u.promptChars)+' unchanged','Of each prompt, against the request before it in the same chat. The model does not report what it reused.',u.sharedChars/u.promptChars<0.5);
  return tile('Prompt reuse','No data yet','Measured on the second request of a chat',false);
};
// The cloud second model's money, from LiteLLM (gate/budget.mjs); no tile without one.
const budgetWords=${budgetWords.toString()};
// What is live (the latest entry of the release notes in this image) and since when the gate runs.
const liveWords=${liveWords.toString()};
// The last readable entries of the release notes, not only the live one.
const recentWords=${recentWords.toString()};
const budgetTile=(b)=>{if(!b)return[];const w=budgetWords(b,Date.now());return[tile((b.name||'Second model')+' budget',w.value,w.note,w.low)]};
let up=null;
function upkeep(u){
  if(!u)return;up=u;
  $('#uptoggle').textContent=u.enabled?'Turn off':'Turn on';
  $('#uprun').disabled=u.running;
  $('#upnote').innerHTML=(u.enabled?'On: every night at <select id="uphour" style="font:inherit;padding:1px 4px">'+Array.from({length:24},(_,h)=>'<option value="'+h+'"'+(h===u.hour?' selected':'')+'>'+String(h).padStart(2,'0')+':00</option>').join('')+'</select> ('+esc(u.timeZone)+') the harness checks itself and reads the errors of the day. With something to look at, it starts a mission in the agent of @'+esc(u.by)+' on '+esc(u.repo)+', which opens a pull request for what it can fix. It never merges and never deploys.':'Off. When on, the harness checks itself every night and, with something to look at, starts a mission in your agent on '+esc(u.repo)+' that opens a pull request for what it can fix. It never merges and never deploys.');
  const hour=$('#uphour');if(hour)hour.onchange=()=>upset({action:'set',enabled:true,hour:Number(hour.value)});
  $('#upruns').innerHTML=u.runs.map((r)=>'<tr><td style="'+cell+';white-space:nowrap" class="mut small">'+ago(r.at)+(r.manual?' · by hand':'')+'</td><td style="'+cell+';overflow-wrap:anywhere" class="small">'+(r.found.length?r.found.map((f)=>esc(f.title)).join('<br>'):'<span class="mut">Nothing to look at.</span>')+(r.found.length?'<div class="mut">'+esc(r.note||'')+'</div>':'')+'</td></tr>').join('')||'<tr><td style="'+cell+'" class="mut small">No check has run yet.</td></tr>';
}
async function upset(body){
  $('#upmsg').textContent='';
  const r=await fetch('/__harness/api/upkeep',{method:'POST',headers:{'x-harness':'1','content-type':'application/json'},body:JSON.stringify(body)});
  const out=await r.json().catch(()=>({}));
  if(!r.ok){$('#upmsg').textContent=out.error||'Failed ('+r.status+').';return}
  upkeep(out);
}
$('#uptoggle').onclick=()=>upset({action:'set',enabled:!(up&&up.enabled),timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone});
$('#uprun').onclick=async()=>{$('#uprun').disabled=true;$('#upmsg').textContent='Checking…';await upset({action:'run'});if($('#upmsg').textContent==='Checking…')$('#upmsg').textContent=''};
// Seven days of samples (gate/history.mjs), one small chart per number.
const historyChart=${historyChart.toString()};
const CHARTS=[['mem','Memory held by the harness',size],['agents','Agents running',String],['active','Model requests running',String],['queued','Model requests waiting',String],['model','Model route'],['errors','New errors',String]];
async function history(){
  const r=await fetch('/__harness/api/status/history',{headers:{'x-harness':'1'}}).catch(()=>null);
  if(!r||!r.ok){$('#histnote').textContent='Could not load the history'+(r?' ('+r.status+')':'')+'.';return}
  const h=await r.json();const to=Date.now(),from=to-h.keepMs;
  $('#histnote').textContent=h.points.length?'One sample every '+Math.round(h.everyMs/60000)+' minutes. A gap means the harness was stopped or could not measure.':'No sample yet. The first one is taken shortly after the harness starts, then every '+Math.round(h.everyMs/60000)+' minutes.';
  $('#history').innerHTML=CHARTS.map(([key,label,show])=>{
    const values=h.points.filter((p)=>p.t>=from&&typeof p[key]==='number').map((p)=>p[key]);
    let note='No data';
    if(values.length){
      if(key==='model'){const up=values.filter(Boolean).length;note='Reachable in '+up+' of '+values.length+' checks'}
      else if(key==='errors')note=values.reduce((a,b)=>a+b,0)+' in all';
      else note='Now '+show(values[values.length-1])+' · most '+show(Math.max(...values));
    }
    return '<div style="border:1px solid var(--line);border-radius:12px;padding:12px 14px"><div style="display:flex;justify-content:space-between;gap:10px;align-items:baseline;margin-bottom:8px"><span class="small" style="font-weight:500">'+esc(label)+'</span><span class="mut small" style="text-align:right">'+esc(note)+'</span></div>'+historyChart(h.points,key,{from,to,everyMs:h.everyMs,kind:key==='model'?'updown':'line',label:label+', last seven days. '+note})+'<div class="mut small" style="display:flex;justify-content:space-between;margin-top:4px"><span>7 days ago</span><span>now</span></div></div>';
  }).join('');
}
async function load(){
  const r=await fetch('/__harness/api/status',{headers:{'x-harness':'1'}});
  if(!r.ok){$('#asof').textContent='Could not load the status ('+r.status+').';return}
  const s=await r.json();
  $('#asof').textContent='As of '+new Date(s.at).toLocaleTimeString()+'. Refreshes every 15 seconds.';
  $('#live').textContent=liveWords(s.gate,(t)=>new Date(t).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}));
  const rec=recentWords(s.gate);
  $('#recent').innerHTML=rec.rows.length?'<div>'+esc(rec.head)+'</div><ol style="margin:4px 0 0;padding-left:20px">'+rec.rows.map((t)=>'<li>'+esc(t)+'</li>').join('')+'</ol>':'';
  const c=s.scheduler?.counts||{};
  const used=s.volume?s.volume.total-s.volume.free:null;
  const full=s.volume?used/s.volume.total:0;
  const b=s.backup;
  const stale=b&&b.ok&&Date.now()-Date.parse(b.at)>36*3600*1000;
  $('#tiles').innerHTML=[
    tile('Harness',s.gate.updating?'Update waiting':'Running','Started '+ago(s.gate.startedAt),false),
    tile('Model route',!s.model.configured?'Not set':s.model.ok?'Reachable':'Unreachable',s.model.configured?(s.model.ok?(s.model.models.map((m)=>m.id+(m.context?' ('+Math.round(m.context/1000)+'K)':'')).join(', ')||'no models')+' · '+s.model.ms+' ms':(s.model.error||'HTTP '+s.model.status)):'',s.model.configured&&!s.model.ok),
    tile('Model requests',(c.active||0)+' of '+(s.scheduler?.capacity??'?')+' running',(c.queued||0)+' waiting'+(c.uncertain?' · '+c.uncertain+' unconfirmed':''),false),
    reuseTile(s.scheduler?.reuse),
    ...budgetTile(s.budget),
    tile('Data volume',s.volume?Math.round(full*100)+'% used':'Unknown',s.volume?size(s.volume.free)+' free of '+size(s.volume.total):'',full>0.9),
    tile('Backup',!b?'Not run yet':!b.ok?'Failed':stale?'Late':'Saved',!b?'Nightly, once its keys are set':b.ok?ago(b.at)+(b.verifiedAt?' · restore checked '+ago(b.verifiedAt):' · restore not checked yet'):b.message,Boolean(b)&&(!b.ok||stale)),
  ].join('');
  $('#people').innerHTML=s.people.map((p)=>'<tr><td style="'+cell+';font-weight:500">@'+esc(p.login)+'</td><td style="'+cell+'" class="mut small">'+esc(p.role)+'</td><td style="'+cell+'" class="small">'+(p.running?'Agent running, started '+ago(p.since):'<span class="mut">Agent stopped</span>')+'</td><td style="'+cell+';text-align:right" class="small">'+size(p.disk)+'</td></tr>').join('')||'<tr><td class="mut">Nobody yet.</td></tr>';
  const g=s.guard||{chats:[],stopped:[],limits:{}};const mem=g.container;
  $('#guardnote').textContent='One chat may use '+(g.limits.memoryBytes?size(g.limits.memoryBytes)+' of memory':'any memory')+(g.limits.processes?' and '+g.limits.processes+' processes':'')+'; its commands are stopped above that'+(g.limits.cpuSeconds?', and run at a lower priority after '+Math.round(g.limits.cpuSeconds/60)+' minutes of processor time':'')+'.'+(mem?' The harness holds '+size(mem.used)+' of its '+size(mem.limit)+'.':'');
  $('#guard').innerHTML=(g.chats.length?g.chats.map((c)=>'<tr><td style="'+cell+';font-weight:500">'+esc(c.session.slice(0,8))+'</td><td style="'+cell+'" class="mut small">'+(c.login?'@'+esc(c.login):'')+'</td><td style="'+cell+'" class="small">'+c.processes+' process'+(c.processes===1?'':'es')+' · '+size(c.memoryBytes)+' · '+c.cpuSeconds+' s of processor'+(c.slowed?' · lower priority':'')+'</td></tr>').join(''):'<tr><td colspan="3" style="'+cell+'" class="mut small">No chat is running a command.</td></tr>')+g.stopped.map((e)=>'<tr><td style="'+cell+';font-weight:500">'+esc(e.session.slice(0,8))+'</td><td style="'+cell+'" class="mut small">'+(e.login?'@'+esc(e.login):'')+'</td><td style="'+cell+';color:var(--danger)" class="small">Stopped '+ago(e.at)+': '+esc(e.reason)+'</td></tr>').join('');
  upkeep(s.upkeep);
  $('#errnote').textContent=(s.errors.length?'Grouped by message, newest first.':'No errors recorded.')+(s.sentry?' Also sent to Sentry.':'');
  $('#clear').hidden=!s.errors.length;
  $('#errors').innerHTML=s.errors.map((e)=>'<tr><td style="'+cell+';white-space:nowrap" class="mut small">'+esc(e.source)+(e.who?' · @'+esc(e.who):'')+'</td><td style="'+cell+';overflow-wrap:anywhere" class="small">'+esc(e.message)+(e.detail?'<div class="mut">'+esc(e.detail)+'</div>':'')+'</td><td style="'+cell+';white-space:nowrap;text-align:right" class="mut small">'+(e.count>1?e.count+' times · ':'')+ago(e.lastAt)+'</td></tr>').join('');
}
$('#clear').onclick=async()=>{await fetch('/__harness/api/status/errors',{method:'DELETE',headers:{'x-harness':'1'}});load()};
load();setInterval(load,15000);
history();setInterval(history,300000);
</script>`
