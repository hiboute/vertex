// Automatic plugin updates (Settings > Plugins for everyone, "Automatic updates"), set by an admin.
//
// When on, the gate looks for plugin updates on a schedule (every hour, every 6 hours or once a day) and
// installs them with no one pressing Update:
//
//   1. the admin who turned it on: every plugin of their profile that has a newer version in the plugin
//      indexes their Discover lists, the same updates their Updates tab offers, in the same order and with
//      the same rules (vertex-updates/client.js `logic`, read from that file so the two never differ);
//   2. the plugins managed for everyone (gate/plugin-versions.mjs) move to the admin's new versions, and
//      every person is brought in line, as when the admin presses "Apply to everyone";
//   3. with "people's own plugins" on, every other person's plugins that nobody manages are updated the
//      same way from that person's own Discover indexes: now for a person whose Vertex is running, else
//      when it next starts (once per run).
//
// Every update goes through the person's own dsh (`pluginMarket.search`, then `pluginManager.updateBundle`
// pinned to the index's commit), so dsh's checks, its rollback to the previous version on failure and its
// live reload are the same as a press of Update.
//
// File (in the gate's AUTH_DIR): plugin-auto-update.json
//   {on, everyHours, people, by, at, last: {at, how, id, done: [{login, name, from, to}], failed: [{login, name, why}]}}

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const EVERY_HOURS = [1, 6, 24]
const HOUR = 3600_000
const MAX_LISTED = 100

const fail = (status, message) => Object.assign(new Error(message), { status })

/**
 * The Updates tab's pure rules (what is an update, the order, what a failure skips, how an answer reads),
 * loaded from vertex-updates/client.js with a stub module loader, as its own tests do.
 * @param {string} [file] the client file; next to the gate in the repository and in the image.
 */
export function loadUpdateRules(file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vertex-updates', 'client.js')) {
  const source = fs.readFileSync(file, 'utf8')
  let loaded = null
  const window = { __ModuleLoader__: { load: (module) => { loaded = module } } }
  new Function('window', source)(window)
  const react = { createElement: () => null, useState: () => [], useEffect: () => {}, useSyncExternalStore: () => undefined }
  const out = loaded?.factory((name) => { if (name === 'react') return react; throw new Error(`unexpected require ${name}`) })
  if (!out?.logic?.collectUpdates) throw new Error(`${file} has no update rules`)
  return out.logic
}

/**
 * Read every index a person's Discover lists (all pages, fetched again) and keep the updates.
 * @param {(service: string, method: string, args: object) => Promise<any>} call one dsh call, resolving with its value.
 * @param {object} rules from loadUpdateRules.
 */
export async function findUpdates(call, rules) {
  const indexes = (await call('pluginMarket', 'listIndexes', {})) || []
  const pages = []
  for (const index of indexes) {
    if (!index?.url || index.error) continue
    const entries = []
    let offset = 0
    let title = index.title
    for (let guard = 0; guard < 100; guard++) {
      const page = await call('pluginMarket', 'search', { url: index.url, query: { sort: { kind: 'index' }, offset, limit: 100, ...(offset === 0 ? { refresh: true } : {}) } })
      title = page?.title ?? title
      entries.push(...(page?.entries ?? []))
      if (page?.nextOffset === null || page?.nextOffset === undefined) break
      offset = page.nextOffset
    }
    pages.push({ url: index.url, title, entries })
  }
  return rules.runOrder(rules.collectUpdates(pages))
}

/**
 * Install updates one after another, as Update all does: a failure skips the later parts of the same plugin
 * and the plugins that need it; a previous version that could not be put back, or a lost answer, stops the run.
 * @param {Array} updates from findUpdates.
 * @param {(service: string, method: string, args: object) => Promise<any>} call
 * @param {object} rules from loadUpdateRules.
 * @returns {Promise<{done: Array<{name, from, to}>, failed: Array<{name, why}>}>}
 */
export async function installUpdates(updates, call, rules) {
  const done = [], failed = []
  const skipped = new Map()
  let stopped = null
  for (let i = 0; i < updates.length; i++) {
    const u = updates[i]
    if (stopped) { failed.push({ name: u.name, why: `not tried: the run stopped at ${stopped}` }); continue }
    if (skipped.has(u.name)) { failed.push({ name: u.name, why: `skipped: ${skipped.get(u.name)} was not updated` }); continue }
    let answer
    try { answer = { ok: true, value: await call('pluginManager', 'updateBundle', { name: u.name, version: u.to, options: { spec: u.spec } }) } } catch (e) { answer = { ok: false, error: e } }
    const outcome = rules.outcomeOf(answer)
    if (outcome.status === 'done' || outcome.status === 'restart') { done.push({ name: u.name, from: u.from, to: u.to }); continue }
    failed.push({ name: u.name, why: outcome.reason || outcome.status })
    if (outcome.status === 'failed') for (const name of rules.skippedAfter(u, updates.slice(i + 1))) if (!skipped.has(name)) skipped.set(name, u.name)
    if (outcome.status === 'broken' || outcome.status === 'lost') stopped = u.name
  }
  return { done, failed }
}

/**
 * The automatic updates setting.
 * @param {{file: string, log?: (...a: unknown[]) => void, now?: () => number}} options file: plugin-auto-update.json.
 */
export function createPluginAutoUpdate({ file, log = () => {}, now = Date.now }) {
  let cache = null

  function read() {
    if (cache) return cache
    let saved = null
    try { saved = JSON.parse(fs.readFileSync(file, 'utf8')) } catch (e) { if (e.code !== 'ENOENT') log(`plugin auto-update: ${file} unreadable, off: ${e.message}`) }
    const last = saved?.last && typeof saved.last.at === 'string' ? {
      at: saved.last.at, how: saved.last.how === 'now' ? 'now' : 'auto', id: String(saved.last.id ?? saved.last.at),
      done: Array.isArray(saved.last.done) ? saved.last.done.slice(0, MAX_LISTED) : [],
      failed: Array.isArray(saved.last.failed) ? saved.last.failed.slice(0, MAX_LISTED) : [],
    } : null
    cache = {
      on: saved?.on === true,
      everyHours: EVERY_HOURS.includes(saved?.everyHours) ? saved.everyHours : 24,
      people: saved?.people === true,
      by: typeof saved?.by === 'string' ? saved.by : '',
      at: typeof saved?.at === 'string' ? saved.at : '',
      last,
    }
    return cache
  }

  function write(record) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(record, null, 2) + '\n', { mode: 0o600 })
    fs.renameSync(tmp, file)
    cache = null
    return read()
  }

  /** The setting: {on, everyHours, people, by, at, last}. */
  const current = () => read()

  /**
   * Change the setting. Fields not given keep their value; `by` becomes the admin whose plugins lead.
   * @param {{on?: boolean, everyHours?: number, people?: boolean}} change
   * @param {string} by the admin's login.
   */
  function set(change, by) {
    if (!change || typeof change !== 'object' || Array.isArray(change)) throw fail(400, 'Say what to change')
    const was = read()
    if (change.on !== undefined && typeof change.on !== 'boolean') throw fail(400, 'on is true or false')
    if (change.people !== undefined && typeof change.people !== 'boolean') throw fail(400, 'people is true or false')
    if (change.everyHours !== undefined && !EVERY_HOURS.includes(change.everyHours)) throw fail(400, `Check every ${EVERY_HOURS.join(', ')} hours`)
    return write({
      on: change.on ?? was.on, everyHours: change.everyHours ?? was.everyHours, people: change.people ?? was.people,
      by, at: new Date(now()).toISOString(), last: was.last,
    })
  }

  /** Whether a scheduled run is due: on, and the last run (or the switch on) is at least `everyHours` old. */
  function due() {
    const s = read()
    if (!s.on || !s.by) return false
    const since = Math.max(Date.parse(s.last?.at ?? '') || 0, Date.parse(s.at) || 0)
    return now() - since >= s.everyHours * HOUR
  }

  /** Keep what a run did, for the page. */
  function finished({ how, done, failed }) {
    const s = read()
    const at = new Date(now()).toISOString()
    return write({ on: s.on, everyHours: s.everyHours, people: s.people, by: s.by, at: s.at, last: { at, how, id: at, done: done.slice(0, MAX_LISTED), failed: failed.slice(0, MAX_LISTED) } })
  }

  return { current, set, due, finished }
}
