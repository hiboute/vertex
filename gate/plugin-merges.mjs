// Plugins that became one: a person who installed the separate bundles of a plugin gets the one bundle
// that replaced them, with nothing to do.
//
// The public plugins first came as one bundle per part (Projects: knowledge, project chat and threads,
// settings, tool profiles, Lean mode; Environments for new sessions and Runners & previews; Chat mode and
// Model stream retry). Each group is now one bundle with the same rows, routes and data
// (hiboute/vertex-plugins-public). The parts and the new bundle declare the same row ids, so both cannot
// be installed together: the parts are removed, then the new bundle is installed, from the index the
// person's dsh already uses, at its default version. When it cannot be installed, the parts the person had
// are put back, so nobody is left without the feature; the next start of their dsh tries again.
//
// A part's own settings are rows of the person's profile patch, keyed by row id, and the new bundle has
// the same row ids, so they carry over; the data of every part is in folders of its own, not of the bundle.
// Someone who had only some parts of a group gets the whole group: the parts are no longer offered alone.
// The bundle is installed enabled when any part the person had was.
//
// This runs through each person's own dsh (its plugin market and plugin manager, the calls Discover makes),
// once their dsh is up (gate.mjs), for admins too. An admin's "Plugins for everyone" choices for the parts
// become one choice for the new bundle once that admin's own profile has moved (gate/plugin-versions.mjs
// `adoptMerge`).

import fs from 'node:fs'
import path from 'node:path'
import { changed, specOrigin, whyFailed } from './plugin-versions.mjs'

/** Each bundle that replaced several, and the bundles it replaced, in the order they were installed. */
export const MERGES = Object.freeze([
  Object.freeze({ into: '@local/projects', from: Object.freeze(['@local/project-memory', '@local/project-threads', '@local/project-settings', '@local/capability-profiles', '@local/lean-preset']) }),
  Object.freeze({ into: '@local/runners', from: Object.freeze(['@local/environments', '@local/runtime-tools']) }),
  Object.freeze({ into: '@local/chat', from: Object.freeze(['@local/chat-mode', '@local/llm-stream-retry']) }),
])

/** Every replaced bundle name -> the bundle that replaced it. */
export const REPLACED = new Map(MERGES.flatMap((m) => m.from.map((name) => [name, m.into])))

/** The dependencies of a web profile, {} when it has no readable package.json. */
function dependenciesOf(profileDir) {
  try { return JSON.parse(fs.readFileSync(path.join(profileDir, 'package.json'), 'utf8')).dependencies ?? {} } catch { return {} }
}

/**
 * What a person's profile needs: [{into, parts: [{name, spec}], installed}], one per group with a part
 * installed from an index or a registry. `installed` says the new bundle is already there (a run that was cut
 * off after its install): only the parts are left to remove. A link (the image's own bundle) is never touched.
 * @param {string} profileDir the person's web profile.
 */
export function planFor(profileDir) {
  const deps = dependenciesOf(profileDir)
  const out = []
  for (const { into, from } of MERGES) {
    const parts = from.filter((name) => Object.hasOwn(deps, name) && specOrigin(deps[name], name)).map((name) => ({ name, spec: deps[name] }))
    if (!parts.length) continue
    const has = Object.hasOwn(deps, into) ? deps[into] : undefined
    if (typeof has === 'string' && has.startsWith('link:')) continue
    out.push({ into, parts, installed: has !== undefined })
  }
  return out
}

/** The origin (`github.com/<owner>/<repo>`) of a Git spec, without its folder, or null. */
const repoOf = (spec) => specOrigin(spec)?.origin.split('|')[0] ?? null

/**
 * The install target of a bundle from the indexes a person's dsh uses: the index that lists it from the same
 * repository as the parts comes first. Null when no index lists a version this dsh accepts.
 * @param {string} name the bundle's package name.
 * @param {string[]} partSpecs the specs the parts were installed from.
 * @param {(method: string, args: object) => Promise<any>} market one plugin market call.
 * @returns {Promise<{spec: string, version: string, index: string} | null>}
 */
export async function findTarget(name, partSpecs, market) {
  const indexes = ((await market('listIndexes', {})) || []).filter((i) => typeof i?.url === 'string' && !i.error)
  const repos = new Set(partSpecs.map(repoOf).filter(Boolean))
  const found = []
  for (const { url } of indexes) {
    let result
    try { result = await market('search', { url, query: { text: name, sort: { kind: 'index' }, offset: 0, limit: 100, refresh: true } }) } catch { continue }
    const entry = (result?.entries ?? []).find((e) => e?.name === name)
    const version = entry?.versions?.find((v) => v.version === entry.defaultVersion)
    if (!version || typeof version.install?.spec !== 'string') continue
    found.push({ spec: version.install.spec, version: version.version, index: url, same: repos.has(repoOf(version.install.spec)) })
  }
  const best = found.find((f) => f.same) ?? found[0]
  return best ? { spec: best.spec, version: best.version, index: best.index } : null
}

/**
 * Carry a plan out through a person's dsh.
 * @param {Array} plan from planFor.
 * @param {{manager: (method: string, args: object) => Promise<any>, market: (method: string, args: object) => Promise<any>}} calls
 *   one plugin manager call and one plugin market call, each resolving with its value.
 * @returns {Promise<{done: Array<{into, version, spec, parts}>, failed: Array<{into, why}>}>}
 */
export async function carryOut(plan, { manager, market }) {
  const done = [], failed = []
  if (!plan.length) return { done, failed }
  let listed = []
  try { listed = (await manager('listBundles', {})) || [] } catch { /* each part counts as enabled */ }
  const enabledOf = (name) => { const b = Array.isArray(listed) ? listed.find((x) => x?.name === name) : null; return b ? b.enabled !== false : true }
  for (const step of plan) {
    const removed = []
    try {
      let target = null
      if (!step.installed) {
        target = await findTarget(step.into, step.parts.map((p) => p.spec), market)
        if (!target) { failed.push({ into: step.into, why: 'no plugin index lists it yet' }); continue }
      }
      const enabled = step.parts.some((p) => enabledOf(p.name))
      // The parts and the bundle declare the same rows: the parts go first.
      for (const part of step.parts) {
        const result = await manager('removeBundle', { name: part.name })
        if (!changed(result)) throw new Error(`${part.name} could not be removed: ${whyFailed(result)}`)
        removed.push(part)
      }
      if (step.installed) { done.push({ into: step.into, version: '', spec: '', parts: step.parts.map((p) => p.name) }); continue }
      const result = await manager('installBundle', { spec: target.spec, options: { enabled } })
      if (!changed(result)) throw new Error(`${step.into} ${target.version} could not be installed: ${whyFailed(result)}`)
      done.push({ into: step.into, version: target.version, spec: target.spec, parts: step.parts.map((p) => p.name) })
    } catch (e) {
      // What was removed goes back, in the order it was installed.
      const lost = []
      for (const part of removed) {
        const back = await manager('installBundle', { spec: part.spec, options: { enabled: enabledOf(part.name) } }).catch((err) => ({ application: 'failed', error: { diagnostic: err.message } }))
        if (!changed(back)) lost.push(`${part.name} (${whyFailed(back)})`)
      }
      failed.push({ into: step.into, why: e.message + (lost.length ? `; could not be put back: ${lost.join(', ')}` : '') })
    }
  }
  return { done, failed }
}
