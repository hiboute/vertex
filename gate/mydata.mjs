// "Download my data": everything the harness keeps about one person, as one
// JSON file they get from their account page (Settings, Account).
//
// The gate gathers what it holds itself (the account, the signed-in browsers,
// the usage, the notification choices, the voice settings, the keys for
// outside agents, the links, the person's lines of the audit trail) and asks
// the person's own agent for what the plugins keep (pinned chats and tags,
// bookmarks, drafts, missions, project knowledge).
//
// No secret goes into the file:
//   - each part is read through the view its own module shows to the person,
//     which already leaves out key hashes, webhook secrets and push keys;
//   - on top of it, every text passes `redact` (lib/store.js), and a
//     text under a name that says "token", "secret", "password", "key hash",
//     "cookie" or a push address is replaced, whatever it holds.
// The first field of the file, `about`, says what is in it and what is not.
//
// Before the download the page shows what is inside (`summary`): how many of each kind, how large,
// and what is left of the hour. It reads what the gate holds, asks an agent that already runs, and
// starts nothing: the file itself is not made for it. Most lists take one question. Drafts and
// project knowledge take one more per draft or project, the way the file reads them, so that their
// size is the one the file will have; when that does not end in time, drafts have no size and
// project knowledge has a lower bound (`exact` false), and the page says so. The kinds are read
// side by side, within one bound for the whole (`SUMMARY_TIMEOUT_MS`); the file reads them one
// after another, and both write them in the same order.
//
// Times are written in UTC. When the page says which time zone the person is in
// (the header `x-time-zone`, or `?zone=`), each time is written once more beside
// it, in that zone, under the same name with "Local" at the end. The UTC time
// stays as it is. With no zone, or one the runtime does not know, the file is
// the UTC one, unchanged.

import { redact } from '../lib/store.js'

/** A part of the file larger than this is left out, and `about` says so. */
export const MAX_PART_BYTES = 8 * 1024 * 1024
/** All the parts together stay under this: a part that no longer fits is left out too. */
export const MAX_FILE_BYTES = 32 * 1024 * 1024
/** After a file was made, the same person waits this long before the next one. */
export const WAIT_MS = 60_000
/**
 * At most this many files are made for one person in `HOUR_MS`, whether or not they reached them:
 * a file that never arrived does not start the minute to wait (`forget`), and this is what bounds it.
 */
export const MAX_PER_HOUR = 6
export const HOUR_MS = 3_600_000
/** The same summary is not gathered twice for one person within this long. */
export const SUMMARY_KEEP_MS = 15_000
/** How long the summary as a whole may take: its kinds are read side by side, and what is not read by then is said unread. */
export const SUMMARY_TIMEOUT_MS = 10_000
/** In the summary, how long one question to the agent may take. */
export const LIGHT_TIMEOUT_MS = 4000
/** In the summary, how long the whole reading of one kind (drafts, project knowledge) may take. */
export const WHOLE_TIMEOUT_MS = 8000
const MAX_DRAFTS = 100, MAX_PROJECTS = 100
const REMOVED = '[removed]'
// A text under one of these names is never written, whatever it holds.
const SECRET_NAME = /token|secret|passw|api[_-]?key|authorization|cookie|hash|p256dh|endpoint|credential|privatekey|^auth$/i

/** What is never in the file, said in its first field. */
export const NEVER = [
  'The chats themselves (what you and the agent wrote). Download a chat as Markdown from its menu in the sidebar, or from the Cmd+K palette.',
  'The files of your workspaces and repositories. They are on the data volume, and in git where you pushed them.',
  'Secrets: your GitHub tokens, the keys for outside agents (only their names and dates are here), the secret of your webhook, the addresses and keys of your push devices, sign-in cookies.',
  'Rooms: they are shared with other people.',
  'Your reminders on chats, with their notes: Today lists them. What the harness told you in the last 14 days: Settings, Account, Notifications lists it.',
  'The content of shared links (only their titles and dates are here), and lines of the audit trail and of the error log that are about other people or older than what the harness keeps.',
]

/**
 * A copy of `value` that is safe to hand out: each text redacted, and a text
 * under a secret-looking name replaced. Numbers, booleans and null pass.
 * @param depth - guards against a value that holds itself.
 */
export function safeCopy(value, name = '', depth = 0) {
  if (typeof value === 'string') return SECRET_NAME.test(name) && value ? REMOVED : redact(value)
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value
  if (typeof value !== 'object' || depth > 40) return null
  if (Array.isArray(value)) return value.map((item) => safeCopy(item, name, depth + 1))
  const out = {}
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined || typeof item === 'function') continue
    // A property set this way stays an own property, also for a name such as "__proto__".
    // Inside a secret-looking name every text goes, whatever its own name: {token: {value: '...'}}.
    Object.defineProperty(out, redact(key), { value: safeCopy(item, SECRET_NAME.test(name) ? name : key, depth + 1), enumerable: true, writable: true, configurable: true })
  }
  return out
}

/**
 * The time zone a page sent, when the runtime knows it; null when it is none.
 * UTC is a zone like the others: asked for, it is written beside too.
 */
export function zoneOf(value) {
  const zone = typeof value === 'string' ? value.trim() : ''
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/.test(zone)) return null
  try {
    // Another name of the same zone (Asia/Kolkata, which some runtimes call Asia/Calcutta) is kept as the page wrote it.
    const known = new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone
    return known.toLowerCase() === zone.toLowerCase() ? known : zone
  } catch { return null }
}

// A moment as the harness writes it: an ISO time in UTC. A day alone ("2026-11-11") is no moment.
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/
const clocks = new Map()
/**
 * A UTC moment as the clock of a time zone shows it, with how far that clock is from UTC:
 * "2026-11-11T11:00:00+01:00". Null when `iso` is no moment, or when that clock cannot be written this way.
 */
export function localTime(iso, timeZone) {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return null
  // A date the calendar does not have ("02-30", "24:00") is read by the runtime as a later one: it is no moment.
  if (typeof iso === 'string' && INSTANT.test(iso) && new Date(ms).toISOString().slice(0, 19) !== iso.slice(0, 19)) return null
  if (!clocks.has(timeZone)) clocks.set(timeZone, new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }))
  const part = Object.fromEntries(clocks.get(timeZone).formatToParts(new Date(ms)).map((p) => [p.type, p.value]))
  const hour = String(Number(part.hour) % 24).padStart(2, '0'), year = String(Number(part.year)).padStart(4, '0')
  // Date.UTC reads the years 0 to 99 as 1900 to 1999: the year is set by itself.
  const clock = new Date(0)
  clock.setUTCFullYear(Number(part.year), Number(part.month) - 1, Number(part.day))
  clock.setUTCHours(Number(hour), Number(part.minute), Number(part.second), 0)
  const second = Math.floor(ms / 1000) * 1000
  const minutes = Math.round((clock.getTime() - second) / 60_000), two = (n) => String(n).padStart(2, '0')
  const local = `${year}-${part.month}-${part.day}T${hour}:${part.minute}:${part.second}${minutes < 0 ? '-' : '+'}${two(Math.floor(Math.abs(minutes) / 60))}:${two(Math.abs(minutes) % 60)}`
  // Written only when it reads back as the same second: not a year outside 0001 to 9999, and not a
  // clock that was seconds away from UTC (a zone before it had whole minutes).
  return Date.parse(local) === second ? local : null
}

/**
 * A copy of `value` where each UTC moment under a name has the same moment in `timeZone` right
 * after it, under that name with "Local" at the end. Nothing is taken away or changed; a name
 * that is already there is left as it is. A moment in a list of texts has no name and stays alone.
 */
export function withLocalTimes(value, timeZone, depth = 0) {
  if (value === null || typeof value !== 'object' || depth > 40) return value
  if (Array.isArray(value)) return value.map((item) => withLocalTimes(item, timeZone, depth + 1))
  const out = {}
  const set = (key, item) => Object.defineProperty(out, key, { value: item, enumerable: true, writable: true, configurable: true })
  for (const [key, item] of Object.entries(value)) {
    set(key, withLocalTimes(item, timeZone, depth + 1))
    if (typeof item !== 'string' || !INSTANT.test(item) || Object.hasOwn(value, `${key}Local`)) continue
    const local = localTime(item, timeZone)
    if (local) set(`${key}Local`, local)
  }
  return out
}

/** A size in the words the account page uses: "412 B", "2.0 KB", "12 MB". */
export function sizeWords(bytes) {
  const units = ['B', 'KB', 'MB', 'GB']
  let n = Math.max(0, Number(bytes) || 0), i = 0
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i += 1 }
  return `${n >= 10 || i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`
}

/**
 * Whether a part of `bytes` goes into a file that already holds `total`: null when it does, or why
 * not, `{why, limit}`: 'part' (larger than one part may be) or 'file' (the whole file would be too
 * large with it). The file (`build`) and the summary before it ask the same question here.
 */
export function leftOut(bytes, total, maxPartBytes = MAX_PART_BYTES, maxFileBytes = MAX_FILE_BYTES) {
  if (bytes > maxPartBytes) return { why: 'part', limit: maxPartBytes }
  if (total + bytes > maxFileBytes) return { why: 'file', limit: maxFileBytes }
  return null
}

/**
 * The size of a part beside the limit it passes: a size just over the limit rounds to the same
 * figure ("8.0 MB" against "8.0 MB"), and is then said as "a little over" it.
 */
export const overWords = (bytes, limit) => (bytes > limit && sizeWords(bytes) === sizeWords(limit) ? `a little over ${sizeWords(limit)}` : sizeWords(bytes))

/** Why a part was left out, as the file says it in `about.notIncluded` after the name of the part. */
export const leftOutWords = (out, bytes) => (out.why === 'part'
  ? `This part is too large for this file (${overWords(bytes, out.limit)}, and one part can be ${sizeWords(out.limit)} at most), so it was left out.`
  : `The file would be too large with this part (${sizeWords(bytes)}, and the whole file can be ${sizeWords(out.limit)} at most), so it was left out.`)

/** How many there are in a list; null when it is no list. */
const many = (value) => (Array.isArray(value) ? value.length : null)
const own = (object, keys) => Object.fromEntries(keys.filter((key) => object && Object.hasOwn(object, key)).map((key) => [key, object[key]]))

/**
 * The parts the gate holds itself. Each reader gets the person (`user`, as
 * the gate knows them) and answers with a value, or throws.
 * @param agent - `async (user) => ask`, with `ask(path)` the parsed JSON a GET
 *   of the person's own agent answers; it throws when the agent or the route
 *   does not answer. The summary calls `ask(path, {signal})`: when it gives a question up, it
 *   aborts the signal, so that the request to the agent is closed and not left open.
 * @param running - `async (user) => ask | null`: the same, only when the agent already runs
 *   (null otherwise). The summary uses it and never starts an agent. Without it the summary
 *   leaves the agent's kinds for the file.
 */
export function createMyData({ account, browsers, usage, notifications, voice, keys, links, audit, agent, running = null, summaryKeepMs = SUMMARY_KEEP_MS, summaryTimeoutMs = SUMMARY_TIMEOUT_MS, lightTimeoutMs = LIGHT_TIMEOUT_MS, wholeTimeoutMs = WHOLE_TIMEOUT_MS, now = Date.now, log = () => {}, maxPartBytes = MAX_PART_BYTES, maxFileBytes = MAX_FILE_BYTES, waitMs = WAIT_MS, maxPerHour = MAX_PER_HOUR, hourMs = HOUR_MS }) {
  // What each part of the file is, in the words `about.included` shows.
  const GATE_PARTS = [
    ['account', 'Your account: who you are for the harness, your role, and your limits.', (user) => account(user), () => null],
    ['browsers', 'The browsers and apps where you are signed in (no cookie, no address).', (user, context) => browsers(user, context), (value) => many(value)],
    ['usage', 'Your usage: tokens and model calls per day, model and chat, for as long as the harness keeps them.', (user) => usage(user), (value) => many(value?.days)],
    ['notifications', 'Your notification settings: devices by name, the kinds of events, quiet hours, and your webhook without its secret.', async (user) => {
      const state = await notifications(user)
      return { devices: state?.devices ?? [], ...own(state, ['events', 'quiet', 'held', 'webhook']) }
    }, (value) => many(value?.devices)],
    ['voice', 'Your voice settings.', (user) => voice(user), () => null],
    ['outsideAgentKeys', 'Your keys for outside agents (MCP): names, dates and how often each was used. Never the keys.', (user) => keys(user), (value) => many(value)],
    ['links', 'The read-only links you made that still work: titles and dates, not their text.', (user) => links(user), (value) => many(value)],
    ['auditTrail', 'The lines of the audit trail that are about what you did, the newest first.', (user) => audit(user), (value) => many(value)],
  ]

  /**
   * The parts the plugins keep, read from the person's own agent. The last entry is how the
   * summary reads it, with one question at most: `{value, count, exact}`. `exact` is false when
   * the texts were not read (`value` is then what was, or null). A fifth entry, for a kind whose
   * light reading has no exact size: how many there are in what the file's own reader gives. The
   * summary then reads the kind whole, as the file does, and falls back on the light reading only
   * when that fails or takes too long.
   */
  const AGENT_PARTS = [
    ['chats', 'Your pinned chats and their tags, by title (not what the chats say).', async (ask) => own(await ask('/api/workbench/chats'), ['chats', 'tags']), async (ask) => { const value = own(await ask('/api/workbench/chats'), ['chats', 'tags']); return { value, count: many(value.chats), exact: true } }],
    ['bookmarks', 'The answers you bookmarked.', async (ask) => (await ask('/api/workbench/bookmarks')).bookmarks ?? [], async (ask) => { const value = (await ask('/api/workbench/bookmarks')).bookmarks ?? []; return { value, count: many(value), exact: true } }],
    ['drafts', 'What you typed in a chat and did not send.', async (ask) => {
      const chats = ((await ask('/api/workbench/chats')).chats ?? []).filter((chat) => chat?.draft).slice(0, MAX_DRAFTS)
      const out = []
      for (const chat of chats) {
        const draft = (await ask(`/api/workbench/draft?sessionId=${encodeURIComponent(chat.id)}`)).draft
        if (draft) out.push({ sessionId: chat.id, title: chat.title, draft })
      }
      return out
    }, async (ask) => ({ value: null, count: Math.min(MAX_DRAFTS, ((await ask('/api/workbench/chats')).chats ?? []).filter((chat) => chat?.draft).length), exact: false }), (value) => many(value)],
    ['missions', 'Your missions, their runs and your own workflows.', async (ask) => {
      const { attention, ...rest } = await ask('/api/missions/state')
      return rest
    }, async (ask) => { const { attention, ...value } = await ask('/api/missions/state'); return { value, count: many(value.missions), exact: true } }],
    ['knowledge', 'Project knowledge: your projects with their memories and the list of their artifacts.', async (ask) => {
      const projects = ((await ask('/api/project-memory/state')).projects ?? []).slice(0, MAX_PROJECTS)
      const out = []
      for (const project of projects) {
        const state = await ask(`/api/project-memory/state?projectId=${encodeURIComponent(project.id)}`)
        out.push({ project: state.project ?? project, memories: state.memories ?? [], artifacts: state.artifacts ?? [] })
      }
      return out
    }, async (ask) => { const value = ((await ask('/api/project-memory/state')).projects ?? []).slice(0, MAX_PROJECTS); return { value, count: many(value), exact: false } }, (value) => many(value)],
  ]

  // How one part is written and how large it is in the file, as it is sent (gate.mjs writes the
  // file with line breaks and indents: many short values take several times their size in one line).
  const written = (name, value, zone) => {
    const safe = zone ? withLocalTimes(safeCopy(value), zone) : safeCopy(value)
    return { safe, bytes: Buffer.byteLength(JSON.stringify({ [name]: safe }, null, 2) ?? 'null') }
  }

  const why = (error) => redact(String(error?.message ?? error)).replace(/\s+/g, ' ').slice(0, 160)

  /**
   * The whole file for one person, as an object whose first field is `about`.
   * A part that cannot be read is left out and named in `about.notIncluded`:
   * the file is never refused because one part is away.
   * @param context - `{currentKey}`: the browser that asks, marked in `browsers`.
   *   `{timeZone}`: what the page sent as the person's time zone; each time is then written in it too.
   */
  async function build(user, context = {}) {
    const parts = {}, included = [], missing = []
    const zone = zoneOf(context.timeZone)
    let total = 0
    const add = (name, label, value) => {
      const { safe, bytes } = written(name, value, zone)
      const out = leftOut(bytes, total, maxPartBytes, maxFileBytes)
      if (out) { missing.push(`${label} ${leftOutWords(out, bytes)}`); return }
      total += bytes
      parts[name] = safe
      included.push(`${name}: ${label}`)
    }
    for (const [name, label, read] of GATE_PARTS) {
      try { add(name, label, await read(user, context)) } catch (error) {
        log(`my data: @${user.login}: ${name}: ${error?.message ?? error}`)
        missing.push(`${label} It could not be read this time (${why(error)}). Download again later.`)
      }
    }
    let ask = null
    try { ask = await agent(user) } catch (error) {
      log(`my data: @${user.login}: agent: ${error?.message ?? error}`)
      missing.push(`Everything your agent keeps (${AGENT_PARTS.map(([name]) => name).join(', ')}): your agent did not start (${why(error)}). Open the app, then download again.`)
    }
    if (ask) for (const [name, label, read] of AGENT_PARTS) {
      try { add(name, label, await read(ask)) } catch (error) {
        log(`my data: @${user.login}: ${name}: ${error?.message ?? error}`)
        missing.push(`${label} Your agent did not give it this time (${why(error)}).`)
      }
    }
    const madeAt = new Date(now()).toISOString()
    return {
      about: {
        file: 'What Vertex Harness keeps about you, as far as the harness itself can read it. Made for you alone, at your request.',
        person: `@${user.login}`,
        madeAt,
        ...(zone ? { madeAtLocal: localTime(madeAt, zone), timeZone: zone, times: `Each time is written in UTC (it ends with "Z"), and once more right after it in your time zone, ${zone}, under the same name with "Local" at the end: there it ends with how far that clock is from UTC.` } : {}),
        included,
        notIncluded: [...missing, ...NEVER],
        secrets: `No secret of the harness is written here. Each part is the view the harness shows you on its own pages, and every text was checked once more: what looks like a token, a key or a password setting reads "${REMOVED}" or "[credential removed]". A password you wrote in plain words inside a text can still be there: read the file before you pass it on.`,
      },
      ...parts,
    }
  }

  /**
   * What a download would be told now, without using any of it: how many files are left of the
   * hour, and how long to wait (`reason` 'busy', 'wait' or 'limit', as `take` says it; null and 0
   * when a file can be made now).
   */
  function allowance(user) {
    const times = (made.get(user.login) ?? []).map((at) => Math.min(at, now())).filter((at) => now() - at < hourMs)
    const left = Math.max(0, maxPerHour - times.length)
    const turn = turns.get(user.login)
    if (turn?.building) return { perHour: maxPerHour, left, wait: 10, reason: 'busy' }
    const since = turn ? now() - Math.min(turn.doneAt, now()) : waitMs
    const minute = since < waitMs ? Math.max(1, Math.ceil((waitMs - since) / 1000)) : 0
    const hour = times.length >= maxPerHour ? Math.max(1, Math.ceil((hourMs - (now() - times[times.length - maxPerHour])) / 1000)) : 0
    return { perHour: maxPerHour, left, wait: Math.max(minute, hour), reason: hour > minute ? 'limit' : minute ? 'wait' : null }
  }

  // login -> { at, zone, kinds }: the last summary of each person, kept for a few seconds.
  const summaries = new Map()
  // login -> { zone, kinds }: the summary being gathered now for each person (`kinds` is a promise).
  const gathering = new Map()
  /**
   * What the file would hold, before it is made: for each kind its `count` (null when it is one
   * thing, not a list), its `bytes` in the file, and `state`: 'ok', 'unread' (it could not be read
   * now; with `why: 'time'` when it was not read in time, and then `waitMs`, the bound that ended it:
   * the time of one question to the agent or the time of the whole list, which the answer also
   * gives in `timeoutMs`), 'later' (the agent keeps it and is not running: it is counted when the file is made) or
   * 'left' (too large: the file leaves it out; `why` and `limit` say which limit, and the total
   * does not count it).
   * `exact` is false when the size is a lower bound (project knowledge whose texts could not be
   * read) or unknown (`bytes` null: drafts that could not be read). The total adds what is known.
   * Nothing is started and no file is made, so it uses nothing of the hour (`limit` says what is left).
   * @param context - as for `build`.
   */
  async function summary(user, context = {}) {
    const zone = zoneOf(context.timeZone)
    for (const [login, kept] of summaries) if (now() - kept.at >= summaryKeepMs || kept.at > now()) summaries.delete(login)
    let kinds = summaries.get(user.login)?.zone === zone ? summaries.get(user.login).kinds : null
    // Gathered once for one person and zone, also when two pages ask at the same moment: the second waits for the first.
    const gather = async () => {
      // A kind that was not read because time ran out (its question, or the bound of the whole) says so: `why: 'time'`.
      // With the bound that ended it in `waitMs`: the time of one question, or the time of the whole list.
      const unread = (name, error) => { log(`my data: @${user.login}: summary: ${name}: ${why(error)}`); return { name, count: null, bytes: null, exact: false, state: 'unread', ...(error?.late === true ? { why: 'time', waitMs: error.waitMs === lightTimeoutMs ? lightTimeoutMs : summaryTimeoutMs } : {}) } }
      // One bound for the whole summary: a kind that is not read by then is said unread, and nothing more is asked.
      let done = false, bound
      const late = new Promise((_, reject) => { bound = setTimeout(() => reject(Object.assign(new Error('the summary took too long'), { late: true })), summaryTimeoutMs) })
      late.catch(() => {})
      const within = (reading) => Promise.race([reading, late])
      // One question per route, also when two kinds read the same list, and none waits for long.
      let ask = null
      const answers = new Map()
      // A question that is given up (its own time, its kind, or the whole summary) is cancelled: the
      // agent's request is aborted through `signal`, not left open until the agent answers.
      const once = (route) => {
        if (done) return Promise.reject(new Error('given up'))
        let entry = answers.get(route)
        if (!entry) {
          const stop = new AbortController()
          let timer, refuse
          const asking = (async () => ask(route, { signal: stop.signal }))()
          entry = { askers: 0, open: true, give: (reason) => { if (!entry.open) return; entry.open = false; clearTimeout(timer); refuse(Object.assign(new Error(reason), reason === 'no answer in time' ? { late: true, waitMs: lightTimeoutMs } : { late: false })); stop.abort() } }
          asking.then(() => { entry.open = false; clearTimeout(timer) }, () => { entry.open = false; clearTimeout(timer) })
          entry.answer = Promise.race([asking, new Promise((_, reject) => { refuse = reject; timer = setTimeout(() => entry.give('no answer in time'), lightTimeoutMs) })])
          entry.answer.catch(() => {})
          answers.set(route, entry)
        }
        entry.askers += 1
        return entry.answer
      }
      // A kind read whole, the way the file reads it, within `wholeTimeoutMs`; null when it failed or
      // took too long. Once it is given up, it asks the agent nothing more.
      const whole = async (name, read) => {
        let over = false, timer, last = null
        const reading = read((route) => { if (over) return Promise.reject(new Error('given up')); last = route; return once(route) })
        reading.catch(() => {})
        try {
          return { value: await Promise.race([reading, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('no answer in time')), wholeTimeoutMs) })]) }
        } catch (error) { log(`my data: @${user.login}: summary: ${name}: not read whole (${why(error)})`); return null } finally {
          over = true
          clearTimeout(timer)
          // The question it was waiting for, when no other kind asked the same one.
          const open = answers.get(last)
          if (open?.askers === 1) open.give('given up')
        }
      }
      // The kinds are read side by side, and written in the order of the file whatever the order they answer in.
      const ofGate = GATE_PARTS.map(async ([name, , read, count]) => {
        try {
          const value = await within((async () => read(user, context))())
          return { name, count: count(value), bytes: written(name, value, zone).bytes, exact: true, state: 'ok' }
        } catch (error) { return unread(name, error) }
      })
      const ofAgent = (async () => {
        let asleep = true, lateAgent = false
        try { ask = running ? await within((async () => running(user))()) : null } catch (error) { asleep = false; lateAgent = error?.late === true; log(`my data: @${user.login}: summary: agent: ${why(error)}`) }
        return Promise.all(AGENT_PARTS.map(async ([name, , read, light, counted]) => {
          if (!ask) return { name, count: null, bytes: null, exact: false, state: asleep ? 'later' : 'unread', ...(!asleep && lateAgent ? { why: 'time', waitMs: summaryTimeoutMs } : {}) }
          try {
            return await within((async () => {
              const all = counted ? await whole(name, read) : null
              const { value, count, exact } = all ? { value: all.value, count: counted(all.value), exact: true } : await light(once)
              return { name, count, bytes: value === null ? null : written(name, value, zone).bytes, exact, state: 'ok' }
            })())
          } catch (error) { return unread(name, error) }
        }))
      })()
      let kinds
      try { kinds = [...await Promise.all(ofGate), ...await ofAgent] } finally {
        done = true
        clearTimeout(bound)
        for (const entry of answers.values()) entry.give('given up')
      }
      // A kind the file would leave out is said so here, by the same rule and in the same order as
      // `build`: state 'left', with its size, `why` ('part' or 'file') and the `limit` it passes.
      // A size that is a lower bound and already too large is left out too.
      let inside = 0
      for (const kind of kinds) {
        if (kind.state !== 'ok' || kind.bytes === null) continue
        const out = leftOut(kind.bytes, inside, maxPartBytes, maxFileBytes)
        if (out) Object.assign(kind, { state: 'left', why: out.why, limit: out.limit })
        else inside += kind.bytes
      }
      return kinds
    }
    if (!kinds) {
      let mine = gathering.get(user.login)
      if (mine?.zone !== zone) {
        mine = { zone, kinds: gather() }
        gathering.set(user.login, mine)
        // Kept only when it is still the last one asked for: a file made in the meantime (`take`) drops it.
        // One that could not read a kind in time is not kept: the page says "Try again in a moment", and the next asking reads again.
        const mark = mine
        mark.kinds.then((read) => { if (gathering.get(user.login) === mark && !read.some((kind) => kind.state === 'unread' && kind.why === 'time')) summaries.set(user.login, { at: now(), zone, kinds: read }) }, () => {}).finally(() => { if (gathering.get(user.login) === mark) gathering.delete(user.login) })
      }
      kinds = await mine.kinds
    }
    const inside = kinds.filter((kind) => kind.state !== 'left')
    return { kinds, total: { bytes: inside.reduce((sum, kind) => sum + (kind.bytes ?? 0), 0), exact: inside.every((kind) => kind.exact) }, limit: allowance(user), timeoutMs: summaryTimeoutMs }
  }

  // login -> { building, doneAt }: who has a file being made now, and when their last one was done.
  const turns = new Map()
  // login -> when each of their last files was made, the oldest first. `forget` never touches it.
  const made = new Map()
  const refuse = (reason, seconds, message) => Object.assign(new Error(message), { status: 429, reason, retryAfter: seconds })
  /**
   * The file for one person, one at a time: making it reads every part and asks the agent many
   * times, so a second request while one runs is refused, and so is one less than `waitMs` after
   * the last file was done. And at most `maxPerHour` files are made for one person in an hour,
   * also when none of them reached the person.
   * @throws an Error with `status` 429, `reason` ('busy', 'wait' or 'limit') and `retryAfter` (seconds).
   */
  async function take(user, context = {}) {
    for (const [login, turn] of turns) if (!turn.building && now() - turn.doneAt >= waitMs) turns.delete(login)
    const turn = turns.get(user.login)
    if (turn?.building) throw refuse('busy', 10, 'A file with your data is already being made. Wait until it is saved, then ask again.')
    for (const [login, times] of made) {
      // A clock that was set back: no file was made at a time to come.
      const left = times.map((at) => Math.min(at, now())).filter((at) => now() - at < hourMs)
      if (left.length) made.set(login, left)
      else made.delete(login)
    }
    // The minute after a file that arrived, and the limit of the hour: when both hold, the longer wait
    // is the one said, so that nobody waits a minute to be told to wait an hour.
    let minute = 0, hour = 0
    if (turn) {
      // A clock that was set back: the wait is counted from now, never from a time to come.
      if (turn.doneAt > now()) turn.doneAt = now()
      minute = Math.max(1, Math.ceil((waitMs - (now() - turn.doneAt)) / 1000))
    }
    const times = made.get(user.login) ?? []
    if (times.length >= maxPerHour) hour = Math.max(1, Math.ceil((hourMs - (now() - times[times.length - maxPerHour])) / 1000))
    if (hour > minute) {
      const seconds = hour, minutes = Math.ceil(seconds / 60)
      throw refuse('limit', seconds, `Your data was asked for ${maxPerHour} times in the last hour, which is the most. Wait ${seconds < 60 ? (seconds === 1 ? '1 second' : `${seconds} seconds`) : minutes === 1 ? '1 minute' : `${minutes} minutes`}, then ask again.`)
    }
    if (minute) {
      const seconds = minute
      throw refuse('wait', seconds, `You downloaded your data a moment ago. Wait ${seconds === 1 ? '1 second' : `${seconds} seconds`}, then ask again.`)
    }
    turns.set(user.login, { building: true, doneAt: 0 })
    try {
      const file = await build(user, context)
      made.set(user.login, [...(made.get(user.login) ?? []), now()])
      turns.set(user.login, { building: false, doneAt: now() })
      summaries.delete(user.login)
      gathering.delete(user.login)
      return file
    } catch (error) {
      // Nothing was handed out: the person may ask again at once.
      turns.delete(user.login)
      throw error
    }
  }

  /**
   * The file was made and never reached the person (their browser was gone before it was ready):
   * the next request is not made to wait. A file that is still being made stays the only one.
   * The file still counts among those of the hour (see `take`).
   */
  function forget(user) {
    if (turns.get(user.login)?.building === false) turns.delete(user.login)
  }

  /** The name of the file: who and which day (UTC). */
  const fileName = (user) => `vertex-harness-${String(user.login).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 60)}-${new Date(now()).toISOString().slice(0, 10)}.json`

  return { build, take, forget, fileName, summary, allowance }
}
