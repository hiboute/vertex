// The self-test for admins: /__harness/selftest. One click asks every
// dependency of the harness, now, and says in plain words what fails and what
// to do about it.
//
// It reuses the checks the Status page already makes (gate/status.mjs: the
// model route, the data volume, the last backup) and asks the other parts the
// way the harness itself does: the admin's own agent, the push keys, the voice
// models, the Spark Console.
//
// It also runs by itself once a night (see `tick`), as the first admin of the
// list: at or after 03:00 UTC, or from the hour and in the time zone an admin
// set on the page (`setNight`, kept in the same file as the runs, no setting of
// the stack). In that nightly run, "Your agent" is tried once more after a
// short wait before it counts as failing: after a deploy the agent starts cold,
// and that alone must not alarm every admin. The last runs, by hand or by night, are kept in
// <auth dir>/selftest.json (30 at most), and the admins are told through the
// notification path when a check fails that did not fail the night before:
// once per change, not every night.
//
// Nothing here prints a secret. A check answers with sentences written in this
// file; a text that comes from elsewhere (an error message) passes `scrub`, and
// the values of the secret settings are cut out of every answer on top of it.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { notesCheck, scrub } from './status.mjs'
import { vapid } from './push.mjs'
import { voiceConfig } from '../voice/lib/speech.js'

/** ok: works. warn: works, look at it. fail: does not work. off: not set up, nothing is wrong. */
export const STATES = ['ok', 'warn', 'fail', 'off']
export const CHECK_TIMEOUT_MS = 10_000
// The settings whose value must never show, wherever a message comes from.
const SECRET_ENV = ['LITELLM_API_KEY', 'SECOND_MODEL_API_KEY', 'VOICE_API_KEY', 'SENTRY_DSN']
/** The hour (UTC) from which the nightly run is due, and how many runs are kept. */
export const NIGHT_HOUR = 3
export const KEEP_RUNS = 30
/** How many nights the strip of the page shows, and how many are kept for it. */
export const STRIP_NIGHTS = 14
const KEEP_NIGHTS = 21
/** In the nightly run, how long a check marked `again` waits before its second try. */
export const RETRY_WAIT_MS = 20_000

const formats = new Map()
/** The day (YYYY-MM-DD) and the hour (0 to 23) it is at `ms` in a time zone. */
export function localAt(ms, timeZone) {
  if (!formats.has(timeZone)) formats.set(timeZone, new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit' }))
  const part = Object.fromEntries(formats.get(timeZone).formatToParts(new Date(ms)).map((p) => [p.type, p.value]))
  return { day: `${part.year}-${part.month}-${part.day}`, hour: Number(part.hour) % 24 }
}

/**
 * The hour and the time zone of the nightly run, checked.
 * @returns `{hour, timeZone}`, the zone under the name the runtime knows it by.
 * @throws an Error with `status` 400 and a sentence for the admin.
 */
export function nightOf(value) {
  const hour = value?.hour, zone = typeof value?.timeZone === 'string' ? value.timeZone.trim() : ''
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) throw Object.assign(new Error('Choose an hour from 0 to 23.'), { status: 400 })
  const unknown = () => Object.assign(new Error('This is not a time zone the harness knows. Write it like Europe/Paris, or UTC.'), { status: 400 })
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/.test(zone)) throw unknown()
  try { return { hour, timeZone: new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone } } catch { throw unknown() }
}
const pad2 = (n) => String(n).padStart(2, '0')
/**
 * The first moment (ms) a day (YYYY-MM-DD) is at or after an hour in a time zone. An hour that the
 * clocks skip that day gives the first minute after it, and one that comes twice gives the first.
 */
export function momentOf(day, hour, timeZone) {
  const noon = Date.parse(`${day}T12:00:00Z`)
  // No zone is more than 14 hours from UTC, and none moves by less than a quarter of an hour.
  for (let ms = noon - 27 * 3600_000; ms <= noon + 27 * 3600_000; ms += 900_000) {
    const at = localAt(ms, timeZone)
    if (at.day > day || (at.day === day && at.hour >= hour)) return ms
  }
  return noon
}
const DAY = /^\d{4}-\d{2}-\d{2}$/
/** The day before a day (YYYY-MM-DD). */
export const dayBefore = (day) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
/** "04:00 Europe/Paris". */
export const nightWords = (night) => `${pad2(night.hour)}:00 ${night.timeZone}`
const GB = 1024 ** 3
const STALE_BACKUP_MS = 36 * 3600_000

const size = (bytes) => {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let n = bytes, i = 0
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i += 1 }
  return `${n >= 10 || i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`
}
const hoursAgo = (iso, nowMs) => {
  const hours = Math.round((nowMs - Date.parse(iso)) / 3600_000)
  return hours < 1 ? 'less than an hour ago' : hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`
}

/** Why the model route did not give its list, and what to do, from the answer of `modelRoute`. */
function routeTrouble(route, keyName) {
  if (route.status === 401 || route.status === 403) return { says: `LiteLLM refused the key (HTTP ${route.status}).`, todo: `Check ${keyName} in the server environment (.env), then restart it.` }
  if (route.status) return { says: `LiteLLM answered HTTP ${route.status}.`, todo: 'Look at the LiteLLM container (its log says why), then run this test again.' }
  return { says: `LiteLLM did not answer${route.error ? ` (${route.error})` : ''}.`, todo: 'Check that the LiteLLM container runs and that LITELLM_BASE_URL points to it.' }
}

/**
 * Signs one notification header with the push signing key the harness holds, the way a real push
 * is signed (gate/push.mjs, `vapid`), and checks the signature against the public key the devices
 * subscribed with. Nothing leaves the process: no push service is asked and no push is sent.
 * @param keys - `{publicKey, privateJwk}` as push.json keeps them.
 * @returns 'ok', 'none' (no key is held), 'damaged' (the key cannot sign) or 'mismatch' (it signs,
 *   but not for the public key the devices know).
 */
export function signProbe(keys, nowMs = Date.now()) {
  if (!keys || typeof keys !== 'object' || !keys.privateJwk || typeof keys.publicKey !== 'string') return 'none'
  let token, point
  try {
    token = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=/.exec(vapid({ endpoint: 'https://push.selftest.invalid/probe', keys, subject: 'https://selftest.invalid', now: nowMs }))
    point = Buffer.from(keys.publicKey, 'base64url')
  } catch { return 'damaged' }
  if (!token) return 'damaged'
  if (point.length !== 65 || point[0] !== 4) return 'mismatch'
  try {
    const key = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') }, format: 'jwk' })
    return crypto.verify('sha256', Buffer.from(`${token[1]}.${token[2]}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(token[3], 'base64url')) ? 'ok' : 'mismatch'
  } catch { return 'mismatch' }
}

/**
 * The files the gate keeps per person for notifications, beside push.json (gate/push.mjs): the
 * name of the file, the kind in plain words, what the record of one person must look like, and
 * what the gate leaves out of a record that is odd when it reads the file (`leaves`: the odd part,
 * not the whole record; see `laterOf` in gate/push.mjs, `itemsOf` in gate/inbox.mjs, `restore` of
 * the badges and gate/reminders-kept.mjs).
 */
const isRecord = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const lists = (...names) => (r) => names.every((name) => r[name] === undefined || Array.isArray(r[name]))
export const NOTICE_FILES = [
  { file: 'later.json', kind: 'what was left for later', leaves: 'the odd tag, every tag of a record whose list of tags is missing, or the titles when their list is not one', one: (r) => Array.isArray(r.tags) && r.tags.every((tag) => typeof tag === 'string') && lists('titles')(r) },
  { file: 'reminders-ahead.json', kind: 'the reminders ahead', leaves: 'the list that is not one, and keeps the other lists of the record', one: lists('ahead', 'told', 'due', 'acts', 'handed') },
  { file: 'badge.json', kind: "the number on the app's icon", leaves: 'the list that is not one, and keeps the other list of the record', one: lists('seen', 'events') },
  { file: 'inbox.json', kind: 'the notification inbox', leaves: 'the odd entry, or the record when its list of entries is missing', one: (r) => Array.isArray(r.items) && r.items.every((item) => isRecord(item) && typeof item.id === 'string') },
]

/**
 * Reads each of `NOTICE_FILES` in `dir` as the gate reads it when it starts, and says whether it
 * is what it should be: a JSON object with `people`, one record per person. A file that is not
 * there yet is fine (nothing was kept). The answer names the kind of file and how many records are
 * odd, never a person, a key or anything a file holds.
 * @param read - `async (file) => text`; it throws with `code` 'ENOENT' when the file is missing.
 * @returns `{state, says, todo?}`, as a check of the self-test.
 */
export async function noticeFilesCheck(dir, read = (file) => fs.promises.readFile(file, 'utf8')) {
  const whole = [], partly = [], left = []
  let there = 0
  for (const { file, kind, one, leaves } of NOTICE_FILES) {
    let text
    try { text = await read(path.join(dir, file)) } catch (e) {
      if (e?.code !== 'ENOENT') whole.push(`${kind} (${file}) cannot be opened (${String(e?.code || 'read error').slice(0, 40)})`)
      continue
    }
    there++
    let data
    try { data = JSON.parse(text) } catch { whole.push(`${kind} (${file}) is not JSON`); continue }
    if (!isRecord(data)) { whole.push(`${kind} (${file}) is not an object`); continue }
    if (!isRecord(data.people)) { whole.push(`${kind} (${file}) has no list of people`); continue }
    const records = Object.values(data.people)
    let odd = 0
    for (const record of records) { let fine = false; try { fine = isRecord(record) && one(record) === true } catch { /* odd */ } if (!fine) odd++ }
    if (odd) partly.push(`${kind} (${file}): ${odd} of ${records.length} ${records.length === 1 ? 'record' : 'records'} ${odd === 1 ? 'is' : 'are'} not what the gate writes`)
    if (odd) left.push(`in ${file} ${leaves}`)
  }
  const names = NOTICE_FILES.map((f) => f.file).join(', ')
  if (whole.length) return { state: 'fail', says: `The gate cannot read as it should: ${[...whole, ...partly].join('; ')}. A file the gate cannot read is begun again from nothing at its next start.`, todo: 'Nothing is lost while the gate runs: it writes the file again at the next change of that kind, and this check passes again. If it still fails tomorrow, look at the file beside push.json on the data volume, and at the errors on the Status page.' }
  if (partly.length) return { state: 'warn', says: `The files kept for notifications can be read, but not every record: ${partly.join('; ')}. The gate does not leave the whole record out, only what is odd in it: ${left.join('; ')}. A record that is not an object is left out whole.`, todo: 'Nothing to do if this goes away: a record is written again when that person is next told something. If it stays, look at the file beside push.json on the data volume.' }
  return { state: 'ok', says: there ? `The files kept for notifications (${names}) can be read as what they should be${there < NOTICE_FILES.length ? `; ${NOTICE_FILES.length - there} of the ${NOTICE_FILES.length} ${NOTICE_FILES.length - there === 1 ? 'is' : 'are'} not written yet` : ''}.` : `None of the files kept for notifications (${names}) is written yet: nothing was kept so far.` }
}

/**
 * @param deps.status - the error log's module (gate/status.mjs): `modelRoute`, `volume`, `backup`.
 * @param deps.agent - `(user) => {status}`: one request to that person's own dsh, started if it is not running.
 * @param deps.push - `(user) => {publicKey, devices}`: the push state of that person (gate/push.mjs).
 * @param deps.signing - `async (user) => {keys, devices}`: what the harness keeps for push (push.json): its signing key pair and every device. Without it there is no "Push signing key" check.
 * @param deps.notes - `() => {entries, bad, error}`: what the gate found in the release notes when it read them (gate/status.mjs, `notesOf`). Without it there is no "Release notes" check.
 * @param deps.noticesDir - the folder of the files kept per person for notifications (`NOTICE_FILES`, beside push.json). Without it there is no "Files kept for notifications" check.
 * @param deps.extraChecks - `() => [{id, name, run, failed?}]`: the checks the plugins bring (gate/plugins.mjs), after the built-in ones.
 * @param deps.secretNames - `() => [name]`: more settings whose values never show in a sentence (the plugins' secrets).
 * @param deps.dataDir - the data volume; `deps.authDir` - where the harness writes its own state.
 * @param deps.storagePath - the file with the last runs; without it nothing is kept.
 * @param deps.admins - `() => [user]`: who the nightly run tells; the first one lends "your agent" and "your devices".
 * @param deps.notify - `async (user, notice)`: sends, after the person's own choices (gate/push.mjs).
 */
export function createSelfTest({ status, agent, push, signing = null, notes = null, noticesDir = null, readNotice = undefined, extraChecks = () => [], secretNames = () => [], authDir, dataDir = path.dirname(authDir), env = process.env, now = Date.now, timeoutMs = CHECK_TIMEOUT_MS, storagePath = null, admins = () => [], notify = async () => 0, log = () => {}, everyMs = 60_000, nightHour = NIGHT_HOUR, keep = KEEP_RUNS, retryWaitMs = RETRY_WAIT_MS, wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms) }) }) {
  const secrets = () => [...SECRET_ENV, ...secretNames()].map((name) => String(env[name] ?? '')).filter((value) => value.length >= 6)
  /** A sentence that is safe to show: scrubbed, and without the value of any secret setting. */
  const safe = (text) => {
    let out = String(text ?? '')
    for (const value of secrets()) out = out.split(value).join('…')
    return scrub(out)
  }
  const main = () => env.LITELLM_MODEL || 'spark'

  const BUILT_IN = [
    {
      id: 'model', name: 'Model route (LiteLLM), default model',
      run: async () => {
        const route = await status.modelRoute({ limit: 1000 })
        if (!route.configured) return { state: 'fail', says: 'No model route is set: the harness does not know where LiteLLM is.', todo: 'Set LITELLM_BASE_URL and LITELLM_API_KEY in the server environment (.env), then restart it.' }
        if (!route.ok) return { state: 'fail', ...routeTrouble(route, 'LITELLM_API_KEY') }
        const ids = route.models.map((m) => m.id)
        if (!ids.includes(main())) return { state: 'fail', says: `LiteLLM answers in ${route.ms} ms but does not list the default model "${main()}". It lists: ${ids.slice(0, 12).join(', ') || 'nothing'}.`, todo: `Add the route "${main()}" to LiteLLM, or check on the Sparks panel that a model is serving.` }
        return { state: route.ms > 2000 ? 'warn' : 'ok', says: `LiteLLM answers in ${route.ms} ms and lists the default model "${main()}".`, ...(route.ms > 2000 ? { todo: 'The answer is slow. Look at the load of the server if chats feel slow too.' } : {}) }
      },
    },
    {
      id: 'second-model', name: 'Second model',
      run: async () => {
        const model = String(env.SECOND_MODEL ?? '').trim(), key = env.SECOND_MODEL_API_KEY
        if (!model && !key) return { state: 'off', says: 'No second model is set up. People use the default model only.' }
        if (!model || !key) return { state: 'warn', says: `Only ${model ? 'SECOND_MODEL' : 'SECOND_MODEL_API_KEY'} is set, so the second model stays off.`, todo: 'Set both SECOND_MODEL and SECOND_MODEL_API_KEY in the server environment (.env), or remove the one that is set.' }
        const route = await status.modelRoute({ key, limit: 1000 })
        if (!route.configured) return { state: 'fail', says: 'A second model is set, but no model route (LITELLM_BASE_URL).', todo: 'Set LITELLM_BASE_URL in the server environment (.env).' }
        if (!route.ok) return { state: 'fail', ...routeTrouble(route, 'SECOND_MODEL_API_KEY') }
        if (!route.models.some((m) => m.id === model)) return { state: 'fail', says: `The key of the second model works, but LiteLLM does not list "${model}" for it.`, todo: 'In LiteLLM, give this key access to that model, or correct SECOND_MODEL.' }
        return { state: 'ok', says: `LiteLLM lists "${model}" for the key of the second model (${route.ms} ms).` }
      },
    },
    {
      // Tried once more in the nightly run: an agent that starts cold after a deploy is not a failure.
      id: 'agent', name: 'Your agent (dsh)', again: true,
      run: async (user) => {
        const started = now()
        const out = await agent(user)
        if (out.status >= 200 && out.status < 300) return { state: 'ok', says: `Your agent answers (${now() - started} ms).` }
        return { state: 'fail', says: `Your agent runs but answered HTTP ${out.status} to the harness.`, todo: 'Open the app once. If it does not load, look at the errors on the Status page.' }
      },
      failed: () => ({ todo: 'Reload the app in a minute. If the agent still does not start, look at the errors on the Status page.' }),
    },
    {
      id: 'volume', name: 'Data volume',
      run: async () => {
        const probe = path.join(authDir, `.selftest-${crypto.randomBytes(6).toString('hex')}`)
        try {
          fs.writeFileSync(probe, 'selftest', { mode: 0o600 })
          if (fs.readFileSync(probe, 'utf8') !== 'selftest') throw new Error('what was written did not read back')
        } catch (e) {
          return { state: 'fail', says: `The harness cannot write on the data volume (${e.code || e.message}).`, todo: e.code === 'ENOSPC' ? 'The volume is full. Free space on the server: old chats, workspaces, caches.' : 'Check the volume of the stack on the server: mounted, writable, not full.' }
        } finally { try { fs.unlinkSync(probe) } catch { /* never written */ } }
        const space = status.volume(dataDir)
        if (!space || !space.total) return { state: 'warn', says: 'The volume is writable, but its free space could not be read.', todo: 'Check the free space on the server by hand (df -h).' }
        const share = space.free / space.total, words = `${size(space.free)} free of ${size(space.total)}`
        if (share < 0.05 || space.free < GB / 2) return { state: 'fail', says: `The volume is writable but almost full: ${words}.`, todo: 'Free space now: remove workspaces nobody uses, or grow the volume. A full volume stops chats and sign-ins.' }
        if (share < 0.1) return { state: 'warn', says: `The volume is writable, with little room left: ${words}.`, todo: 'Plan to free space or grow the volume. The People column of the Status page says who uses the most.' }
        return { state: 'ok', says: `The volume is writable: ${words}.` }
      },
    },
    {
      id: 'push', name: 'Push notifications',
      run: async (user) => {
        const state = await push(user)
        let bytes = 0
        try { bytes = Buffer.from(String(state?.publicKey ?? ''), 'base64url').length } catch { /* not a key */ }
        if (bytes !== 65) return { state: 'fail', says: 'The push keys of the harness are missing or damaged.', todo: 'Look at push.json in the auth folder of the data volume. Removing its "keys" makes new ones, and everyone turns notifications on again.' }
        const mine = state.devices?.length ?? 0
        return { state: 'ok', says: `The push keys are present. ${mine === 0 ? 'None of your devices is subscribed' : mine === 1 ? 'One of your devices is subscribed' : `${mine} of your devices are subscribed`}.`, ...(mine === 0 ? { todo: 'To try a real notification: turn notifications on in the Workbench (Today), then use "Send a test" there.' } : {}) }
      },
      failed: () => ({ todo: 'Look at push.json in the auth folder of the data volume: it must be readable JSON.' }),
    },
    // The key that signs every push: one header is signed with it and checked, in this process only.
    ...(signing ? [{
      id: 'push-signing', name: 'Push signing key',
      run: async (user) => {
        const kept = await signing(user)
        const count = Array.isArray(kept?.devices) ? kept.devices.length : 0
        const devices = count === 0 ? 'No push device is kept' : count === 1 ? 'One push device is kept' : `${count} push devices are kept`
        const found = signProbe(kept?.keys, now())
        const renew = 'Look at push.json in the auth folder of the data volume. Removing its "keys" makes new ones, and everyone turns notifications on again.'
        if (found === 'none') return { state: 'fail', says: `The harness holds no push signing key, so no notification can be signed. ${devices}.`, todo: renew }
        if (found === 'damaged') return { state: 'fail', says: `The push signing key is damaged: a notification could not be signed with it. ${devices}.`, todo: renew }
        if (found === 'mismatch') return { state: 'fail', says: `A notification was signed, but the signature does not match the public key the devices subscribed with: push services would refuse it. ${devices}.`, todo: renew }
        return { state: 'ok', says: `A notification was signed with the push signing key, and the signature was checked. Nothing was sent. ${devices}.` }
      },
      failed: () => ({ todo: 'Look at push.json in the auth folder of the data volume: it must be readable JSON.' }),
    }] : []),
    {
      id: 'voice', name: 'Voice (dictation and reading aloud)',
      run: async () => {
        const config = voiceConfig(env)
        if (!config.base) return { state: 'off', says: 'Voice has no model route, so its buttons are hidden.', todo: 'Voice uses the same LiteLLM as the model: set LITELLM_BASE_URL.' }
        const route = await status.modelRoute({ base: config.base, key: config.key, limit: 1000 })
        if (!route.ok) return { state: 'fail', ...routeTrouble(route, env.VOICE_API_KEY ? 'VOICE_API_KEY' : 'LITELLM_API_KEY') }
        const ids = new Set(route.models.map((m) => m.id))
        const missing = [[config.stt, 'dictation'], [config.tts, 'reading aloud']].filter(([id]) => !ids.has(id))
        if (!missing.length) return { state: 'ok', says: `LiteLLM lists both speech models, "${config.stt}" (dictation) and "${config.tts}" (reading aloud).` }
        const names = missing.map(([id, what]) => `"${id}" (${what})`).join(' and ')
        return { state: missing.length === 2 ? 'off' : 'warn', says: `LiteLLM does not list ${names}, so ${missing.length === 2 ? 'the voice buttons are hidden' : `${missing[0][1]} is hidden`}.`, todo: 'Start the speech model on the Sparks and add its route to LiteLLM. The buttons appear by themselves a few minutes later.' }
      },
    },
    {
      id: 'backup', name: 'Backups',
      run: async () => {
        const last = status.backup()
        if (!last) return { state: 'warn', says: 'No backup has run yet. The harness cannot see from here whether the backup service has its keys.', todo: 'The backup service waits for four values in the server environment (.env): HARNESS_BACKUP_ACCESS_KEY_ID, HARNESS_BACKUP_SECRET_ACCESS_KEY, HARNESS_BACKUP_REPOSITORY and HARNESS_BACKUP_PASSWORD. With them set, the first backup runs the next night.' }
        const when = Number.isFinite(Date.parse(last.at)) ? hoursAgo(last.at, now()) : 'at an unknown time'
        if (!last.ok) return { state: 'fail', says: `The last backup failed ${when}: ${last.message || 'no message'}.`, todo: 'Read the log of the backup service. Most often the storage keys or the repository address are wrong.' }
        if (Number.isFinite(Date.parse(last.at)) && now() - Date.parse(last.at) > STALE_BACKUP_MS) return { state: 'warn', says: `The last backup was saved ${when}: one night was missed.`, todo: 'Check that the backup service of the stack is running on the server.' }
        if (!last.verifiedAt) return { state: 'warn', says: `The last backup was saved ${when}. A restore from it was never checked.`, todo: 'Nothing now: the backup service checks a restore by itself. If this stays for a week, read its log.' }
        return { state: 'ok', says: `The last backup was saved ${when}, and a restore was checked ${hoursAgo(last.verifiedAt, now())}.` }
      },
    },
    // The release notes as the gate read them when it started: an entry that is not one is named by its place.
    ...(notes ? [{
      id: 'release-notes', name: 'Release notes (changes.json)',
      run: async () => notesCheck(notes()),
    }] : []),
    // What the gate keeps per person for notifications: each file read as the gate reads it at a start.
    ...(noticesDir ? [{
      id: 'notice-files', name: 'Files kept for notifications',
      run: async () => noticeFilesCheck(noticesDir, readNotice),
    }] : []),
  ]
  /** The checks of a run: the built-in ones, then the plugins'. */
  const CHECKS_NOW = () => [...BUILT_IN, ...extraChecks().filter((c) => c && typeof c.id === 'string' && typeof c.run === 'function')]

  async function one(check, user) {
    const started = now()
    let timer
    let out
    try {
      out = await Promise.race([
        check.run(user),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer after ${Math.round(timeoutMs / 1000)} seconds`)), timeoutMs) }),
      ])
    } catch (e) {
      out = { state: 'fail', says: `This check failed: ${e?.message || e}.`, todo: 'Look at the errors on the Status page, then run this test again.', ...(check.failed?.(e) ?? {}) }
    } finally { clearTimeout(timer) }
    const state = STATES.includes(out?.state) ? out.state : 'fail'
    return { id: check.id, name: check.name, state, says: safe(out?.says), todo: out?.todo ? safe(out.todo) : '', ms: now() - started }
  }

  /** In the nightly run: a check that fails is asked once more after a short wait, and only then counts as failing. */
  async function twice(check, user) {
    const first = await one(check, user)
    if (first.state !== 'fail') return first
    await wait(retryWaitMs)
    const second = await one(check, user)
    const apart = `${Math.round(retryWaitMs / 1000)} seconds`
    if (second.state === 'fail') return { ...second, says: `${second.says} It was tried twice, ${apart} apart.`, ms: first.ms + second.ms }
    log(`selftest: ${check.id} did not pass at first (${first.says}) and passed ${apart} later`)
    return { ...second, says: `${second.says} A first try failed, and the second one, ${apart} later, passed: most often an agent that was starting.`, ms: first.ms + second.ms }
  }

  // When the nightly run is due: the default, or what an admin set on the page (`by` and `at` say who and when).
  let night = { hour: nightHour, timeZone: 'UTC' }
  // What is kept: the day of the last nightly run, the checks that failed in it (null before the first
  // one), and the last runs of any kind, the newest first. The failing checks have their own field:
  // enough runs by hand push the last nightly run out of `runs`, and its failures would be told as new.
  // `nightAt` is when the nightly run of `lastDay` started: a day is a day of one zone, so a change of zone
  // needs the moment itself to say which day that run was in the new one.
  // `owed` is the day of a nightly run that was marked and never ended (the harness stopped in the
  // middle of it): when the next morning comes before that night is run again, it is caught up then.
  // `nights` is what each of the last nights came to, the newest first, for the strip of the page:
  // the list of runs cannot say it, enough runs by hand push the nightly ones out of it.
  // `lastGreen` is the last night in which no check failed, with the state of each check (no sentence):
  // a night that fails after it is told against it. `since` is what changed from that night to the
  // last one, null when the last night was green or no green night is known.
  let kept = { lastDay: null, nightDone: null, nightAt: null, owed: null, nightFails: null, lastGreen: null, since: null, nights: [], runs: [] }
  if (storagePath) {
    try {
      const saved = JSON.parse(fs.readFileSync(storagePath, 'utf8'))
      const runs = (Array.isArray(saved?.runs) ? saved.runs : []).map(cleanRun).filter(Boolean).slice(0, keep)
      // A file written before this field existed: the last nightly run still in the list says it.
      const fails = Array.isArray(saved?.nightFails) ? saved.nightFails.filter((id) => typeof id === 'string').slice(0, 40).map((id) => cut(id, 40)) : failedIn(runs.find((r) => r.scheduled))
      // A schedule that does not read as one is not obeyed: the default stays.
      if (saved?.night && typeof saved.night === 'object') {
        try { night = { ...nightOf(saved.night), by: cut(saved.night.by, 80) || 'unknown', at: Number.isFinite(Date.parse(saved.night.at)) ? new Date(saved.night.at).toISOString() : null } } catch { log(`selftest: the nightly hour kept in ${storagePath} is not one: the default is used`) }
      }
      const lastDay = typeof saved?.lastDay === 'string' ? saved.lastDay.slice(0, 10) : null
      // The day is marked before the run starts (see `tick`), and `nightDone` when it ends. A day that is
      // marked and not done: the harness stopped in the middle of it, so that night is still due.
      // A file written before `nightDone` existed has no such field: only then does the list of runs
      // say it, by the day of each run in the kept zone (the date of `at` is a UTC date: in a western
      // zone with a late hour it is the day after, and last night's run would pass for tonight's).
      // With the field, the list is not asked: thirty runs by hand push the nightly one out of it.
      const nightDone = typeof saved?.nightDone === 'string' ? saved.nightDone.slice(0, 10) : null
      const before = !saved || !Object.hasOwn(saved, 'nightDone')
      const done = lastDay !== null && (nightDone === lastDay || (before && runs.some((r) => r.scheduled && localAt(Date.parse(r.at), night.timeZone).day === lastDay)))
      const nightAt = done && typeof saved?.nightAt === 'string' && saved.nightAt.length <= 40 && Number.isFinite(Date.parse(saved.nightAt)) ? new Date(saved.nightAt).toISOString() : null
      const day = (value) => (typeof value === 'string' && DAY.test(value) ? value : null)
      // Only days of the calendar up to today, each once, the newest first: a night of a day to come
      // (a clock that was once ahead) or one written many times would push the real nights out.
      // A night kept before its moment was (`at`) gets one: when the last nightly run started for the
      // last day, else the nightly run of that day still in the list, else the hour of the nightly run
      // on that day. Without it a change of time zone moves the newer nights and leaves this one on
      // its old day, where the night that moves onto that day takes its place.
      const ranAt = (n) => (n.day === lastDay && nightAt) || runs.find((r) => r.scheduled && !r.caughtUp && localAt(Date.parse(r.at), night.timeZone).day === n.day)?.at || new Date(momentOf(n.day, night.hour, night.timeZone)).toISOString()
      const nights = tidyNights((Array.isArray(saved?.nights) ? saved.nights : []).filter((n) => realDay(n?.day)).map(cleanNight).map((n) => (n.at || n.caughtUp ? n : cleanNight({ ...n, at: ranAt(n) }))), localAt(now(), night.timeZone).day)
      // A file written before the last green night was kept: the newest nightly run still in the list
      // says it, when no check failed in it.
      const newest = runs.find((r) => r.scheduled)
      const lastGreen = Object.hasOwn(saved ?? {}, 'lastGreen') ? cleanGreen(saved.lastGreen) : newest?.ok ? cleanGreen({ day: newest.caughtUp ?? localAt(Date.parse(newest.at), night.timeZone).day, ...(newest.caughtUp ? {} : { at: newest.at }), checks: newest.checks }) : null
      kept = { lastDay: done ? lastDay : null, nightDone: done ? lastDay : null, nightAt, owed: done ? null : day(lastDay) ?? day(saved?.owed), nightFails: fails, lastGreen, since: cleanSince(saved?.since), nights, runs }
    } catch (e) { if (e.code !== 'ENOENT') log(`selftest: could not read ${storagePath} (${e.message}): the history starts empty`) }
  }
  const save = () => {
    if (!storagePath) return true
    try {
      fs.writeFileSync(`${storagePath}.tmp`, `${JSON.stringify({ version: 1, ...kept, ...(night.by ? { night } : {}) })}\n`, { mode: 0o600 })
      fs.renameSync(`${storagePath}.tmp`, storagePath)
      return true
    } catch (e) { log(`selftest: not saved: ${e.message}`); return false }
  }

  /**
   * An admin sets the hour and the time zone of the nightly run. It is kept with the runs, so it
   * holds across a restart. The last nightly run keeps the day it was on, counted in the new zone:
   * a day of that zone that already had its run gets no second one, and one that had none is not skipped.
   * @returns `{night, before, changed}`; `changed` is false when it was already so.
   * @throws an Error with `status` 400 for a bad hour or zone, 500 when it cannot be kept.
   */
  function setNight(value, by) {
    const next = nightOf(value), before = { hour: night.hour, timeZone: night.timeZone }
    if (next.hour === before.hour && next.timeZone === before.timeZone) return { night: history().night, before, changed: false }
    const was = { night, lastDay: kept.lastDay, nightDone: kept.nightDone, nights: kept.nights, lastGreen: kept.lastGreen, since: kept.since }
    // The day is counted in the zone: the last nightly run is of the day it was at that moment in the
    // new zone. A file from before `nightAt` was kept: the nightly run still in the list says when.
    // Only the newest one is asked: after a night that was caught up (it has no moment of its own, and
    // its run is of the morning after), an older run of the same day would move the day back, and the
    // night caught up would run a second time.
    const newest = kept.runs.find((r) => r.scheduled)
    const ran = kept.lastDay === null ? null : kept.nightAt ?? (newest && !newest.caughtUp && localAt(Date.parse(newest.at), night.timeZone).day === kept.lastDay ? newest.at : null)
    if (ran !== null) {
      // A night kept before its moment was: the last one ran at `ran`.
      kept.nights = kept.nights.map((n) => (n.day === kept.lastDay && !n.caughtUp && !n.at ? { ...n, at: new Date(ran).toISOString() } : n))
      const day = localAt(Date.parse(ran), next.timeZone).day
      if (kept.nightDone === kept.lastDay) kept.nightDone = day
      kept.lastDay = day
    } else if (kept.lastDay !== null && kept.lastDay === localAt(now(), night.timeZone).day) {
      // Nothing says when it ran: today's run is taken as today's in the new zone too.
      const today = localAt(now(), next.timeZone).day
      if (kept.nightDone === kept.lastDay) kept.nightDone = today
      kept.lastDay = today
    }
    // The nights of the strip follow: each is of the day it was, at the moment it ran, in the new zone.
    // A night caught up has no moment of its own and keeps its day.
    if (next.timeZone !== before.timeZone) kept.nights = tidyNights(kept.nights.map((n) => (n.at ? { ...n, day: localAt(Date.parse(n.at), next.timeZone).day } : n)), localAt(now(), next.timeZone).day)
    // So do the last green night and what changed since: the days they name are days of the new zone.
    if (next.timeZone !== before.timeZone) {
      const moved = (day, at) => (at ? localAt(Date.parse(at), next.timeZone).day : day)
      if (kept.lastGreen) kept.lastGreen = { ...kept.lastGreen, day: moved(kept.lastGreen.day, kept.lastGreen.at) }
      if (kept.since) kept.since = { ...kept.since, day: moved(kept.since.day, kept.since.at), green: moved(kept.since.green, kept.since.greenAt) }
    }
    night = { ...next, by: cut(by, 80), at: new Date(now()).toISOString() }
    if (!save()) {
      night = was.night; kept.lastDay = was.lastDay; kept.nightDone = was.nightDone; kept.nights = was.nights; kept.lastGreen = was.lastGreen; kept.since = was.since
      throw Object.assign(new Error('The hour could not be saved on the data volume. Nothing changed.'), { status: 500 })
    }
    return { night: history().night, before, changed: true }
  }

  let running = null
  /**
   * Runs every check, at the same time. Two admins who click together share one run.
   * @param user - the admin who asked: "your agent" and "your devices" are theirs.
   * @param scheduled - true for the nightly run: `nowFails` then names the checks that fail and did not the night before.
   * @returns `{at, ms, by, scheduled, ok, counts, checks}`; `ok` is false as soon as one check fails.
   */
  function run(user, { scheduled = false, caughtUp = null } = {}) {
    running ??= (async () => {
      const started = now()
      const checks = await Promise.all(CHECKS_NOW().map((check) => (scheduled && check.again ? twice(check, user) : one(check, user))))
      const counts = Object.fromEntries(STATES.map((state) => [state, checks.filter((c) => c.state === state).length]))
      const result = { at: new Date(started).toISOString(), ms: now() - started, by: user.login, scheduled, ok: counts.fail === 0, counts, checks, ...(scheduled && caughtUp ? { caughtUp } : {}) }
      if (scheduled) {
        result.nowFails = newFailures(kept.nightFails && { checks: kept.nightFails.map((id) => ({ id, state: 'fail' })) }, result)
        kept.nightFails = failedIn(result)
        kept.nightDone = kept.lastDay
        kept.owed = null
        // The night this run stands for: the one caught up, or the day marked when it started.
        const day = result.caughtUp ?? kept.lastDay
        // A night with no failing check is the one the next failing night is told against.
        const mine = { ...(day ? { day } : {}), ...(result.caughtUp ? {} : { at: result.at }) }
        if (result.ok) { kept.lastGreen = cleanGreen({ ...mine, checks }); kept.since = null } else {
          kept.since = kept.lastGreen ? cleanSince({ ...mine, ...changedSince(kept.lastGreen, result) }) : null
          if (kept.since) result.since = sinceOf(kept.since)
        }
        if (day) kept.nights = tidyNights([cleanNight({ day, at: result.at, ok: result.ok, caughtUp: Boolean(result.caughtUp), fails: checks.filter((c) => c.state === 'fail').map((c) => c.name), failIds: checks.filter((c) => c.state === 'fail').map((c) => c.id) }), ...kept.nights], localAt(now(), night.timeZone).day)
      }
      kept.runs = [cleanRun(result), ...kept.runs].slice(0, keep)
      save()
      return result
    })().finally(() => { running = null })
    return running
  }

  /**
   * The last nights, the oldest first, each with what it came to: 'ran' (at its hour, no check
   * fails), 'caught' (missed, caught up the next morning, no check fails), 'failed' (it ran, at its
   * hour or caught up, and a check fails: `fails` names them), 'missed' (no run stands for it), or
   * 'none' (before the first night the harness knows of). The strip ends with today once today's
   * run is done, with yesterday until then. A file from before the nights were kept: the nightly
   * runs still in the list say it.
   */
  // Every night the harness knows of, by its day: the nights kept, and before them the nightly runs still in the list.
  function knownNights() {
    const known = new Map()
    for (const r of [...kept.runs].reverse()) if (r.scheduled) known.set(r.caughtUp ?? localAt(Date.parse(r.at), night.timeZone).day, { ok: r.ok, caughtUp: Boolean(r.caughtUp), fails: r.checks.filter((c) => c.state === 'fail').map((c) => c.name), failIds: r.checks.filter((c) => c.state === 'fail').map((c) => c.id) })
    for (const n of kept.nights) known.set(n.day, n)
    return known
  }

  /**
   * For each check that failed in the last night that ran: how many nights in a row it has failed
   * (`nights`), and the first night of that row (`since`). Only nights that ran count: a night that
   * was missed says nothing about a check, so it neither adds to the row nor ends it. `atLeast` is
   * true when the row is as long as what is kept: it may be longer. Empty when the last night was green.
   * A check is the same check by its id, not by its name: one that was renamed keeps its row, and is
   * said under the name it has now. A night kept before the ids were (names only) still counts: its
   * names are read as the ids the harness knows them by (the checks of today, and the runs and the
   * last green night that are kept, which have both), and a name nobody knows counts by the name alone.
   */
  function failing() {
    const known = knownNights(), days = [...known.keys()].sort().reverse()
    const last = days.length ? known.get(days[0]) : null
    if (!last || last.ok) return []
    // Name to id, the newest word first: the checks as they are named now, then what is kept.
    const idOf = new Map()
    const learn = (c) => { if (c && typeof c.name === 'string' && typeof c.id === 'string' && c.id && !idOf.has(c.name)) idOf.set(c.name, c.id) }
    CHECKS_NOW().forEach(learn)
    for (const r of kept.runs) r.checks.forEach(learn)
    for (const c of kept.lastGreen?.checks ?? []) learn(c)
    // The checks that failed in a night, each as `{id, name}`; `id` is null when nothing says it.
    const failed = (n) => names(n.fails).map((name, i) => ({ name, id: (Array.isArray(n.failIds) && n.failIds.length === n.fails.length && n.failIds[i]) || idOf.get(name) || null }))
    const nowNamed = new Map(CHECKS_NOW().map((c) => [c.id, c.name]))
    return failed(last).map((mine) => {
      let count = 0, since = days[0]
      for (const day of days) {
        const n = known.get(day)
        if (n.ok || !failed(n).some((f) => (mine.id && f.id ? f.id === mine.id : f.name === mine.name))) break
        count += 1; since = day
      }
      return { name: (mine.id && nowNamed.get(mine.id)) || mine.name, nights: count, since, ...(count === days.length && count >= KEEP_NIGHTS ? { atLeast: true } : {}) }
    })
  }

  function nights() {
    const known = knownNights()
    const first = [...known.keys()].sort()[0] ?? null
    const today = localAt(now(), night.timeZone).day
    const out = []
    for (let day = known.has(today) ? today : dayBefore(today); out.length < STRIP_NIGHTS; day = dayBefore(day)) {
      const n = known.get(day)
      out.unshift(n ? { day, state: n.ok ? (n.caughtUp ? 'caught' : 'ran') : 'failed', ...(n.caughtUp ? { caughtUp: true } : {}), ...(n.ok ? {} : { fails: n.fails }) } : { day, state: first !== null && day > first ? 'missed' : 'none' })
    }
    return out
  }

  /** The last runs, the newest first, when the nightly one is due, and the last nights for the strip. */
  const history = () => ({ night: { hour: night.hour, timeZone: night.timeZone, ...(night.by ? { by: night.by, at: night.at } : {}) }, keep, runs: kept.runs, nights: nights(), since: kept.since ? sinceOf(kept.since) : null, failing: failing() })

  /**
   * The nightly run: once per day of the chosen time zone (UTC unless an admin
   * set one), at the first minute from the chosen hour on (so a night the
   * harness spent restarting is caught up in the morning).
   * A night that was missed whole (the harness was down from the hour until
   * after midnight of the zone, or its run was cut by a restart and midnight
   * passed) is caught up the next morning, before the hour: once, as the run of
   * that night (`caughtUp` names it), and the day's own run still comes at its hour.
   * With the hour at 00:00 nothing is before the hour: the night missed is caught
   * up at the first minute, and the day's own run comes at the minute after.
   * A harness that never ran a night has none to catch up.
   * The admins hear of it only when a check fails that did not fail in the
   * nightly run before.
   */
  async function tick() {
    const { day, hour } = localAt(now(), night.timeZone)
    if (running) return null
    // The night of yesterday was missed when the last night that ran is older, or when the run that
    // was cut is of a day before today.
    const last = kept.lastDay ?? kept.owed
    const missed = last !== null && last < (kept.lastDay === null ? day : dayBefore(day))
    // It is caught up before the hour. At 00:00 no minute of the day is before the hour: the night
    // missed is then caught up first, and the day's own run follows at the next minute.
    const early = hour < night.hour || (night.hour === 0 && missed)
    if (early ? !missed : kept.lastDay === day) return null
    const all = admins()
    if (!all.length) return null
    // Marked first: a run that fails is not tried again every minute.
    kept.lastDay = early ? dayBefore(day) : day
    // A night caught up has no moment of its own: its day is kept as it is when the zone changes.
    kept.nightAt = early ? null : new Date(now()).toISOString()
    save()
    const result = await run(all[0], { scheduled: true, ...(early ? { caughtUp: kept.lastDay } : {}) })
    const notice = failureNotice(result)
    if (notice) for (const user of all) try { await notify(user, notice) } catch (e) { log(`selftest: @${user.login}: ${e.message}`) }
    return result
  }

  let timer = null
  function start() { if (!timer && everyMs > 0) { timer = setInterval(() => tick().catch((e) => log(`selftest: ${e.message}`)), everyMs); timer.unref?.() } }

  return { run, history, setNight, tick, start, dispose() { clearInterval(timer); timer = null }, get checks() { return CHECKS_NOW().map(({ id, name }) => ({ id, name })) } }
}

const cut = (value, max) => String(value ?? '').slice(0, max)
/** The ids of the checks that fail in a run; null when there is no run. */
const failedIn = (run) => (run ? run.checks.filter((c) => c.state === 'fail').map((c) => cut(c.id, 40)) : null)

/** A day of the calendar, written YYYY-MM-DD. */
const realDay = (value) => typeof value === 'string' && DAY.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value

/**
 * One night as it is kept for the strip: its day, whether no check failed, whether it was caught up,
 * and the names of the checks that failed, with their ids beside them (`failIds`, in the same order;
 * a night kept before the ids were has names only). A night that ran at its hour also keeps the moment it ran
 * (`at`): a day is a day of one zone, and the moment says which day it was when the zone changes.
 */
const cleanNight = (n) => ({ day: n.day, ...(n.caughtUp !== true && typeof n.at === 'string' && n.at.length <= 40 && Number.isFinite(Date.parse(n.at)) ? { at: new Date(n.at).toISOString() } : {}), ok: n.ok === true, caughtUp: n.caughtUp === true, fails: (Array.isArray(n.fails) ? n.fails : []).slice(0, 40).map((name) => cut(name, 80)), ...(Array.isArray(n.failIds) && Array.isArray(n.fails) && n.failIds.length === n.fails.length && n.failIds.every((id) => typeof id === 'string') ? { failIds: n.failIds.slice(0, 40).map((id) => cut(id, 40)) } : {}) })

/** The nights to keep: up to `today`, one per day (the first of the list stands), the newest first. */
function tidyNights(list, today) {
  const seen = new Set()
  return list.filter((n) => n.day <= today && !seen.has(n.day) && seen.add(n.day)).sort((a, b) => (a.day < b.day ? 1 : -1)).slice(0, KEEP_NIGHTS)
}

const names = (list) => (Array.isArray(list) ? list : []).slice(0, 40).map((name) => cut(name, 80))
const moment = (at) => (typeof at === 'string' && at.length <= 40 && Number.isFinite(Date.parse(at)) ? new Date(at).toISOString() : null)
/** The last green night as it is kept: its day, the moment it ran (not for a night caught up), and the state of each check. Null when it is not one. */
function cleanGreen(green) {
  if (!green || !realDay(green.day) || !Array.isArray(green.checks)) return null
  const checks = green.checks.slice(0, 40).map((c) => ({ id: cut(c?.id, 40), name: cut(c?.name, 80), state: STATES.includes(c?.state) ? c.state : 'fail' }))
  if (checks.some((c) => c.state === 'fail')) return null
  return { day: green.day, ...(moment(green.at) ? { at: moment(green.at) } : {}), checks }
}
/** What changed since the last green night, as it is kept: the two days (and moments), and the names of the checks. Null when it is not that. */
function cleanSince(since) {
  if (!since || !realDay(since.day) || !realDay(since.green)) return null
  return { day: since.day, ...(moment(since.at) ? { at: moment(since.at) } : {}), green: since.green, ...(moment(since.greenAt) ? { greenAt: moment(since.greenAt) } : {}), fails: names(since.fails), passes: names(since.passes) }
}
/** The same for the page and the notice: `{day, green, fails, passes}`. */
const sinceOf = (since) => ({ day: since.day, green: since.green, fails: since.fails, passes: since.passes })

/**
 * A run against the last green night: the names of the checks that fail now (none failed then), and
 * of those that passed then and still pass. A check that is not set up, then or now, is in neither.
 */
export function changedSince(green, result) {
  const then = new Map(green.checks.map((c) => [c.id, c.state]))
  const passed = (state) => state === 'ok' || state === 'warn'
  return {
    green: green.day, ...(green.at ? { greenAt: green.at } : {}),
    fails: result.checks.filter((c) => c.state === 'fail' && then.get(c.id) !== 'fail').map((c) => c.name),
    passes: result.checks.filter((c) => passed(c.state) && passed(then.get(c.id))).map((c) => c.name),
  }
}

/**
 * What changed since the last green night, in one or two sentences. Also run in the page.
 * @param day - how a day (YYYY-MM-DD) is written for the reader.
 * @param brief - the checks that still pass are counted, not named.
 */
export function sinceWords(since, day, brief) {
  const f = since.fails || [], p = since.passes || []
  const list = (items) => items.join(items.some((name) => name.includes(',')) ? '; ' : ', ')
  return 'Since the last green night (' + day(since.green) + '), ' + (f.length ? 'now failing: ' + list(f) + '.' : 'no check newly fails.') + ' ' + (!p.length ? 'No check still passes.' : brief ? (p.length === 1 ? 'One other check still passes.' : p.length + ' other checks still pass.') : 'Still passing: ' + list(p) + '.')
}
/**
 * One failing check and how long it has failed, in one sentence. Also run in the page.
 * @param f - `{name, nights, since, atLeast}` (see `failing`).
 * @param day - how a day (YYYY-MM-DD) is written for the reader.
 */
export function streakWords(f, day) {
  if (f.nights === 1) return f.name + ': has failed 1 night, the last one (' + day(f.since) + ').'
  return f.name + ': has failed ' + (f.atLeast ? 'at least ' : '') + f.nights + ' nights in a row, since ' + day(f.since) + (f.atLeast ? ' or before' : '') + '.'
}
const shortDay = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' })

/** One run as it is kept: only the fields the page shows, each of a bounded length. */
function cleanRun(run) {
  if (!run || !Number.isFinite(Date.parse(run.at)) || !Array.isArray(run.checks)) return null
  const checks = run.checks.slice(0, 40).map((c) => ({ id: cut(c?.id, 40), name: cut(c?.name, 80), state: STATES.includes(c?.state) ? c.state : 'fail', says: cut(c?.says, 600), todo: cut(c?.todo, 600) }))
  const counts = Object.fromEntries(STATES.map((state) => [state, checks.filter((c) => c.state === state).length]))
  return { at: new Date(run.at).toISOString(), ms: Number.isFinite(run.ms) ? Math.max(0, Math.round(run.ms)) : 0, by: cut(run.by, 80), scheduled: run.scheduled === true, ok: counts.fail === 0, counts, checks, ...(Array.isArray(run.nowFails) ? { nowFails: run.nowFails.slice(0, 40).map((id) => cut(id, 40)) } : {}), ...(run.scheduled === true && typeof run.caughtUp === 'string' && DAY.test(run.caughtUp) ? { caughtUp: run.caughtUp } : {}) }
}

/**
 * The checks that fail in `result` and did not fail in the run before.
 * With no run before, every failure is new: the first night tells what it finds.
 * @returns the ids, in the order of the checks.
 */
export function newFailures(previous, result) {
  const failed = new Set((previous?.checks ?? []).filter((c) => c.state === 'fail').map((c) => c.id))
  return result.checks.filter((c) => c.state === 'fail' && !failed.has(c.id)).map((c) => c.id)
}

/**
 * What the admins read after a nightly run with new failures; null when there is none.
 * A night caught up has a tag of its own: the run of the day comes a few hours later, on the same
 * date, and a notice with the same tag would take the place of this one in the inbox and on the phone.
 */
export function failureNotice(result) {
  const fresh = (result.nowFails ?? []).map((id) => result.checks.find((c) => c.id === id)).filter(Boolean)
  if (!fresh.length) return null
  const title = fresh.length === 1 ? `Self-test: ${fresh[0].name} now fails` : `Self-test: ${fresh.length} checks now fail`
  const tail = 'The Self-test page says what to do.'
  let body = fresh.length === 1 ? fresh[0].says : fresh.map((c) => c.name).join(', ') + '.'
  // After a green night: which checks fail now that did not then, by name, and which still pass.
  // It comes first; the sentence of the check takes the room that is left.
  if (result.since && Array.isArray(result.since.fails) && DAY.test(result.since.green)) {
    const says = fresh.length === 1 ? String(fresh[0].says ?? '') : ''
    // The checks that still pass are named when all of it fits, and counted when it does not.
    let words = sinceWords(result.since, shortDay)
    if (words.length + (says ? says.length + 1 : 0) + tail.length + 1 > 300) words = sinceWords(result.since, shortDay, true)
    // So many checks fail that their names alone pass the limit: the first ones are named, the rest counted.
    const failing = result.since.fails
    for (let named = failing.length - 1; named >= 1 && words.length + tail.length + 1 > 300; named -= 1) words = sinceWords({ ...result.since, fails: [...failing.slice(0, named), `${failing.length - named} more`] }, shortDay, true)
    const room = 300 - words.length - tail.length - 2
    body = says && room >= 40 ? `${words} ${says.length > room ? `${says.slice(0, room - 1)}…` : says}` : words
  }
  return { kind: 'upkeep', title: cut(title, 120), body: cut(`${body} ${tail}`, 300), tag: typeof result.caughtUp === 'string' && DAY.test(result.caughtUp) ? `selftest:${result.caughtUp}:caught-up` : `selftest:${result.at.slice(0, 10)}` }
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

/** What the page says above the list, from one result. Also run in the page. */
export function summaryWords(result) {
  const c = result.counts, n = result.checks.length - c.off
  const parts = [c.fail ? c.fail + (c.fail === 1 ? ' check fails' : ' checks fail') : n + (n === 1 ? ' check passes' : ' checks pass')]
  if (c.fail && c.ok + c.warn) parts.push(c.ok + c.warn + ' pass')
  if (c.warn) parts.push(c.warn + ' to look at')
  if (c.off) parts.push(c.off + ' not set up')
  return parts.join(', ') + '.'
}

/** The admin page body; gate/pages.mjs wraps it in the gate's page shell. */
export const SELFTEST_BODY = `<div style="max-width:880px;margin:0 auto;padding:40px 16px">
<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:36px;gap:12px"><!--wordmark--><span class="small"><a class="mut" href="/__harness/status" style="text-decoration:none">Status</a> · <a class="mut" href="/__harness/switches" style="text-decoration:none">Switches</a> · <a class="mut" href="/__harness/audit" style="text-decoration:none">Audit trail</a> · <a class="mut" href="/" style="text-decoration:none">← Back to sessions</a></span></div>
<h1 style="font-size:24px;font-weight:600;margin:0 0 6px">Self-test</h1>
<p class="mut" style="margin:0 0 20px;line-height:1.5">One click asks everything the harness depends on, now: the model route, your own agent, the data volume, push and its signing key, voice, the Sparks panel, the backups, the release notes and the files kept for notifications. Foundry is asked too, when the gate runs it. Each line says what was found and, when something is wrong, what to do. Nothing is changed, and no key is ever shown.</p>
<p class="mut small" id="night" style="margin:0 0 20px;line-height:1.5">The harness also runs it by itself once a night. The admins get a notification when a check fails that did not fail the night before.</p>
<form id="sched" class="small" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:0 0 20px"><label for="hour">Nightly run from</label><select id="hour" style="width:auto">${Array.from({ length: 24 }, (_, h) => `<option value="${h}">${pad2(h)}:00</option>`).join('')}</select><label for="zone">in the time zone</label><input id="zone" list="zones" value="UTC" maxlength="64" autocomplete="off" spellcheck="false" style="width:200px"><datalist id="zones"></datalist><button class="ghost" id="mine" type="button" hidden></button><button class="ghost" id="save" type="submit">Save</button><span id="schedmsg" class="mut" role="status"></span></form>
<div style="display:flex;gap:12px;align-items:center;margin:0 0 20px"><button class="btn" id="run" type="button" style="height:40px">Run the self-test</button><span id="msg" class="small mut" role="status"></span></div>
<div id="out"></div>
<h2 style="font-size:16px;font-weight:600;margin:32px 0 6px">Last ${STRIP_NIGHTS} nights</h2>
<div id="nights" class="small"><p class="mut">Loading…</p></div>
<p id="since" class="small" role="status" style="margin:8px 0 0;line-height:1.5" hidden></p>
<ul id="streaks" class="small" style="margin:6px 0 0;padding-left:18px;line-height:1.5" hidden></ul>
<h2 style="font-size:16px;font-weight:600;margin:32px 0 6px">Last runs</h2>
<div id="hist" class="small"><p class="mut">Loading…</p></div>
</div>
<script>
const $=(s)=>document.querySelector(s);
const esc=${esc.toString()};
const summaryWords=${summaryWords.toString()};
const sinceWords=${sinceWords.toString()};
const streakWords=${streakWords.toString()};
const LABEL={ok:'Works',warn:'Look at it',fail:'Fails',off:'Not set up'};
const TONE={ok:'color:var(--fg)',warn:'color:var(--blue)',fail:'color:var(--danger)',off:'color:var(--mut)'};
const when=(t)=>new Date(t).toLocaleString(undefined,{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
const who=(r)=>r.scheduled?'by itself ('+(r.caughtUp?'the night of '+r.caughtUp+', missed and caught up in the morning':'nightly')+', as @'+r.by+')':'by @'+r.by;
function show(r,earlier){
  $('#msg').className='small '+(r.ok?'mut':'danger');
  $('#msg').textContent=earlier?'Last run, '+when(r.at)+', '+who(r)+': '+summaryWords(r):summaryWords(r)+' Took '+(r.ms/1000).toFixed(1)+' s, at '+new Date(r.at).toLocaleTimeString()+'.';
  $('#out').innerHTML=r.checks.map((c)=>'<div data-check="'+esc(c.id)+'" data-state="'+esc(c.state)+'" style="display:flex;gap:16px;align-items:flex-start;padding:14px 0;border-top:1px solid var(--line)"><div style="width:96px;flex:none;font-weight:600;font-size:13px;'+(TONE[c.state]||'')+'">'+esc(LABEL[c.state]||c.state)+'</div><div style="flex:1;min-width:0"><div style="font-weight:600">'+esc(c.name)+'</div><div class="small" style="line-height:1.5;margin-top:2px;overflow-wrap:anywhere">'+esc(c.says)+'</div>'+(c.todo?'<div class="small mut" style="line-height:1.5;margin-top:2px;overflow-wrap:anywhere"><b>What to do:</b> '+esc(c.todo)+'</div>':'')+'</div></div>').join('');
}
function showNight(n,keep){
  $('#night').textContent='The harness also runs it by itself once a night, from '+String(n.hour).padStart(2,'0')+':00 '+n.timeZone+' on. The admins get a notification when a check fails that did not fail the night before. The last '+keep+' runs are kept.'+(n.by?' The hour was set by @'+n.by+', '+when(n.at)+'.':'');
  if($('#hour')&&!TOUCHED){$('#hour').value=String(n.hour);$('#zone').value=n.timeZone}
}
// The last nights as a strip. Each night has a sign and a title in words: the colour alone says nothing.
const NIGHT={ran:['✓','ran','color:var(--fg)'],caught:['↻','caught up','color:var(--blue)'],missed:['○','missed','color:var(--mut);border-style:dashed'],failed:['✕','failed','color:var(--danger);border-color:var(--danger)'],none:['·','nothing kept','color:var(--mut);border-style:dotted']};
const nightDay=(d,o)=>new Date(d+'T00:00:00Z').toLocaleDateString(undefined,Object.assign({timeZone:'UTC'},o));
function nightTitle(n){
  const d=nightDay(n.day,{weekday:'short',day:'numeric',month:'short'}),late=n.caughtUp?'missed, then caught up the next morning':'ran at its hour';
  if(n.state==='ran')return d+': ran at its hour, no check fails.';
  if(n.state==='caught')return d+': missed, then caught up the next morning. No check fails.';
  if(n.state==='failed')return d+': '+late+', and '+(n.fails&&n.fails.length?(n.fails.length===1?'one check fails: ':n.fails.length+' checks fail: ')+n.fails.join(', '):'a check fails')+'.';
  if(n.state==='missed')return d+': missed. The harness did not run the self-test that night.';
  return d+': nothing is kept for this night.';
}
function showNights(list){
  if(!$('#nights')||!Array.isArray(list))return;
  const known=list.filter((n)=>NIGHT[n.state]),count=(s)=>known.filter((n)=>n.state===s).length;
  if(!known.some((n)=>n.state!=='none')){$('#nights').innerHTML='<p class="mut">No night yet. The first nightly run comes tonight.</p>';return}
  $('#nights').innerHTML='<ol style="display:flex;gap:4px;list-style:none;margin:0 0 8px;padding:0;flex-wrap:wrap">'+known.map((n)=>{const w=nightTitle(n);return '<li data-night="'+esc(n.day)+'" data-state="'+esc(n.state)+'" title="'+esc(w)+'" aria-label="'+esc(w)+'" style="width:36px;padding:4px 0;text-align:center;border:1px solid var(--line);border-radius:6px;'+NIGHT[n.state][2]+'"><div aria-hidden="true" style="font-weight:600;font-size:15px;line-height:1.2">'+NIGHT[n.state][0]+'</div><div aria-hidden="true" class="mut" style="font-size:11px">'+esc(nightDay(n.day,{day:'numeric'}))+'</div></li>'}).join('')+'</ol><p class="mut" id="nightsum" style="margin:0;line-height:1.5">'+['ran','caught','missed','failed'].map((s)=>NIGHT[s][0]+' '+count(s)+' '+NIGHT[s][1]).join(', ')+'. The oldest night is on the left. Each night is a day of the time zone above.</p>';
}
// The last night failed after a green one: what changed since, by the names of the checks.
function showSince(s){
  const el=$('#since');if(!el)return;
  const ok=s&&Array.isArray(s.fails)&&Array.isArray(s.passes)&&/^\\d{4}-\\d{2}-\\d{2}$/.test(s.day)&&/^\\d{4}-\\d{2}-\\d{2}$/.test(s.green);
  el.hidden=!ok;
  el.textContent=ok?'The last night ('+nightDay(s.day,{weekday:'short',day:'numeric',month:'short'})+') failed. '+sinceWords(s,(d)=>nightDay(d,{weekday:'short',day:'numeric',month:'short'})):'';
}
// Each check that failed in the last night: how many nights in a row it has failed (nights that ran).
function showStreaks(list){
  const el=$('#streaks');if(!el)return;
  const ok=(Array.isArray(list)?list:[]).filter((f)=>f&&typeof f.name==='string'&&Number.isInteger(f.nights)&&f.nights>0&&/^\\d{4}-\\d{2}-\\d{2}$/.test(f.since));
  el.hidden=!ok.length;
  el.innerHTML=ok.map((f)=>'<li data-streak="'+esc(f.name)+'" data-nights="'+f.nights+'">'+esc(streakWords(f,(d)=>nightDay(d,{weekday:'short',day:'numeric',month:'short'})))+'</li>').join('');
}
// An hour or a zone chosen and not saved yet: reading the last runs again does not put the kept one back.
let TOUCHED=false;
let KEEP=30;
function showHistory(h){
  KEEP=h.keep;
  if(h.night)showNight(h.night,h.keep);
  showNights(h.nights);
  showSince(h.since);
  showStreaks(h.failing);
  $('#hist').innerHTML=h.runs.length?h.runs.slice(0,14).map((r)=>{const bad=r.checks.filter((c)=>c.state==='fail').map((c)=>c.name);return '<div data-run="'+esc(r.at)+'" style="display:flex;gap:16px;align-items:baseline;padding:8px 0;border-top:1px solid var(--line)"><div style="width:130px;flex:none">'+esc(when(r.at))+'</div><div style="width:96px;flex:none;font-weight:600;'+(r.ok?'':'color:var(--danger)')+'">'+(r.ok?'Passes':'Fails')+'</div><div style="flex:1;min-width:0;overflow-wrap:anywhere">'+esc(summaryWords(r))+(bad.length?' <span class="danger">'+esc(bad.join(', '))+'</span>':'')+' <span class="mut">Run '+esc(who(r))+'.</span></div></div>'}).join(''):'<p class="mut">No run yet. The first nightly run comes tonight.</p>';
}
async function history(first){
  try{
    const r=await fetch('/__harness/api/selftest/history',{headers:{'x-harness':'1'}});
    if(!r.ok)throw new Error('HTTP '+r.status);
    const h=await r.json();showHistory(h);
    if(first&&h.runs[0])show(h.runs[0],true);
  }catch(e){$('#hist').innerHTML='<p class="danger">The last runs could not be read: '+esc(e.message)+'</p>'}
}
history(true);
if($('#sched')){
  const note=(t,bad)=>{$('#schedmsg').textContent=t;$('#schedmsg').className=bad?'danger':'mut'};
  $('#sched').oninput=()=>{TOUCHED=true};
  let here='';
  try{here=Intl.DateTimeFormat().resolvedOptions().timeZone||'';$('#zones').innerHTML=['UTC'].concat(Intl.supportedValuesOf('timeZone')).map((z)=>'<option value="'+esc(z)+'">').join('')}catch(e){}
  if(here&&here!=='UTC'){$('#mine').hidden=false;$('#mine').textContent='Use mine ('+here+')';$('#mine').onclick=()=>{$('#zone').value=here;TOUCHED=true}}
  $('#sched').onsubmit=async(e)=>{
    if(e&&e.preventDefault)e.preventDefault();
    const b=$('#save');b.disabled=true;note('Saving…');
    try{
      const r=await fetch('/__harness/api/selftest/night',{method:'POST',headers:{'x-harness':'1','content-type':'application/json'},body:JSON.stringify({hour:Number($('#hour').value),timeZone:$('#zone').value.trim()})});
      const j=await r.json().catch(()=>({}));
      if(!r.ok)throw new Error(j.error||'HTTP '+r.status);
      TOUCHED=false;showNight(j.night,KEEP);
      note(j.changed?'Saved. The nightly run now starts from '+String(j.night.hour).padStart(2,'0')+':00 '+j.night.timeZone+'.':'Nothing to change: it already runs at that hour.');
    }catch(err){note(err.message,true)}
    b.disabled=false;
  };
}
$('#run').onclick=async()=>{
  const b=$('#run');b.disabled=true;$('#msg').className='small mut';$('#msg').textContent='Checking…';
  try{
    const r=await fetch('/__harness/api/selftest',{method:'POST',headers:{'x-harness':'1','content-type':'application/json'},body:'{}'});
    const j=await r.json().catch(()=>({}));
    if(!r.ok)throw new Error(j.error||'HTTP '+r.status);
    show(j);history(false);
  }catch(e){$('#msg').className='small danger';$('#msg').textContent='The self-test could not run: '+e.message}
  b.disabled=false;b.textContent='Run it again';
};
</script>`
