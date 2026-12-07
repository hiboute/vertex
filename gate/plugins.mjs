// Plugins: what a deployment adds to Vertex without changing it.
//
// A plugin is a folder under VERTEX_PLUGINS_DIR (the image: /opt/harness/plugins)
// with a plugin.json:
//
//   {
//     "id": "steel",                       a-z, 0-9 and '-'; unique
//     "name": "Steel browser",             what admins read (Status, switches)
//     "bundles": ["steel-browser"],        folders of dsh bundles, linked into every
//                                          person's web profile (install-roadmap.mjs)
//     "gate": "gate.mjs",                  optional: its part in the gate (below)
//     "env": {"admins": [...], "everyone": [...], "program": [...]},
//                                          deployment variables handed to each dsh,
//                                          to admins only or to everyone; "program":
//                                          variables only the plugin's own program may be
//                                          given (its block's "service".env), and no dsh
//     "secrets": [...],                    variables never shown in a self-test sentence
//     "switches": [{id, name, routes, rows, does}]
//                                          feature switches (gate/switches.mjs)
//   }
//
// The gate part is a module whose `createGatePlugin(ctx)` returns an object
// with any of these, each optional:
//
//   cookies               names of the plugin's own cookies, never passed to a dsh
//   stripHeaders          header name prefixes never passed to a dsh
//   publicRoute(req, res)                       before any sign-in; true when answered
//   harnessRoute(req, res, {access, url, me, origin})   a /__harness/ address; true when answered
//   view(req, user, access)                     another dsh this browser shows instead of
//                                               the person's: {ensure(), banner?, prepare?(req, url)} or null
//                                               ({stale}: a Set-Cookie that ends a cookie naming a dsh that
//                                               is gone; the person's own dsh answers)
//   route(req, res, {user, access, dsh, origin}) a signed-in request, before it goes to the dsh
//   env(user), revoke(user)                     more variables for a person's dsh, and their end
//   attention(login)                            items for the Inbox
//   checks                                      self-test checks ({id, name, run, failed?})
//   links(me)                                   addresses an app may open (/__harness/api/me)
//   serving                                     what each model server serves ({read()}, compute-queue/identity.js)
//   console()                                   the model server console client, or null (gate/testset.mjs)
//   start(), stop()
//
// A plugin that cannot load is left out: the log and the Status page say why,
// and the rest of the harness goes on without it.
//
// A plugin whose bundle declares its gate part as a `vertex` block (gate/declared-gate.mjs) has
// that block carried out, and its gate module not loaded at all, once an admin approved the block
// (or when it is on VERTEX_DECLARED_GATE): loadPlugins decides at each start. A block gives `route`
// (its mount, or the address of a proxy "at"), `links`, and with a "console" `serving`, `console()`
// and `checks`, from the harness's own client (gate/spark-console.mjs). A proxy "at" an address under
// /__harness gives `harnessRoute`, and "public" addresses give `publicRoute`. A program's "inbox" gives
// `attention`, its "check" one more of `checks`, and its "door" `env` and `revoke` (gate/service-doors.mjs). With a "service" it gives
// `start`, `stop` and a check: the plugin's own program, run beside the gate (gate/services.mjs).
// An "agent" gives `start`, `stop` and a check too: a dsh of the plugin's own, run by the gate as a
// person's (gate/agent.mjs); with a "view", `harnessRoute` (its page, /open and /leave), `view`,
// `cookies` and a link.

import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createDeclaredGate, readDeclared } from './declared-gate.mjs'

export const DEFAULT_DIR = '/opt/harness/plugins'
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/
const ENV_NAME = /^[A-Z][A-Z0-9_]{0,79}$/

const list = (value, what, check) => {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string' || !check(v))) throw new Error(`${what} must be a list of names`)
  return [...value]
}

/** A plugin.json as written, checked; throws a sentence that says what is wrong. */
export function readManifest(dir) {
  const file = path.join(dir, 'plugin.json')
  let raw
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')) } catch (e) { throw new Error(`plugin.json cannot be read: ${e.message}`) }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('plugin.json is not an object')
  if (typeof raw.id !== 'string' || !ID.test(raw.id)) throw new Error('plugin.json needs an "id" of lowercase letters, digits and dashes')
  const inside = (rel) => {
    const full = path.resolve(dir, rel)
    return full.startsWith(path.resolve(dir) + path.sep)
  }
  const bundles = list(raw.bundles, '"bundles"', (rel) => inside(rel))
  if (raw.gate !== undefined && (typeof raw.gate !== 'string' || !inside(raw.gate))) throw new Error('"gate" must be a file inside the plugin')
  const env = raw.env ?? {}
  const switches = raw.switches ?? []
  if (!Array.isArray(switches) || switches.some((s) => !s || typeof s.id !== 'string' || !ID.test(s.id) || typeof s.name !== 'string')) throw new Error('"switches" must be a list of {id, name, ...}')
  return {
    id: raw.id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 80) : raw.id,
    description: typeof raw.description === 'string' ? raw.description.trim().slice(0, 400) : '',
    dir,
    bundles: bundles.map((rel) => path.resolve(dir, rel)),
    gate: raw.gate ? path.resolve(dir, raw.gate) : null,
    env: {
      admins: list(env.admins, '"env.admins"', (n) => ENV_NAME.test(n)),
      everyone: list(env.everyone, '"env.everyone"', (n) => ENV_NAME.test(n)),
      // Declared, and handed to no dsh: what the plugin's own program may be given, when its block names it.
      program: list(env.program, '"env.program"', (n) => ENV_NAME.test(n)),
    },
    secrets: list(raw.secrets, '"secrets"', (n) => ENV_NAME.test(n)),
    switches: switches.map((s) => ({ ...s, routes: Array.isArray(s.routes) ? s.routes.filter((r) => typeof r === 'string') : [], rows: Array.isArray(s.rows) ? s.rows.filter((r) => typeof r === 'string') : [], plugin: raw.id })),
  }
}

/** The plugins found in `dir`, sorted by id, and the folders that are not plugins, with why. */
export function findPlugins(dir = process.env.VERTEX_PLUGINS_DIR || DEFAULT_DIR) {
  const found = [], broken = []
  let names = []
  try { names = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() || e.isSymbolicLink()).map((e) => e.name).sort() } catch (e) {
    if (e.code !== 'ENOENT') broken.push({ dir, why: e.message })
    return { found, broken }
  }
  const seen = new Set()
  for (const name of names) {
    const full = path.join(dir, name)
    if (!fs.existsSync(path.join(full, 'plugin.json'))) continue
    try {
      const manifest = readManifest(full)
      if (seen.has(manifest.id)) throw new Error(`another plugin already has the id "${manifest.id}"`)
      seen.add(manifest.id)
      found.push(manifest)
    } catch (e) { broken.push({ dir: full, why: e.message }) }
  }
  return { found, broken }
}

/** The folders plugins are found in: the image's own (VERTEX_PLUGINS_DIR), then the ones activated on the Plugins page (gate/plugin-store.mjs). */
export const ACTIVE_DIR = '/data/plugins/active'
export function pluginDirs(env = process.env, builtin = env.VERTEX_PLUGINS_DIR || DEFAULT_DIR) {
  return [builtin, env.VERTEX_PLUGINS_DATA_DIR ? path.join(env.VERTEX_PLUGINS_DATA_DIR, 'active') : ACTIVE_DIR]
}

/**
 * The plugins whose bundles a person's dsh installs as packages from the gate's own registry
 * (gate/plugin-registry.mjs) and not as links: VERTEX_NATIVE_PLUGINS, ids, comma separated. In the
 * gate's env it is the deployment's own list, to which the plugin store adds the admins' choices
 * (gate/plugin-store.mjs nativeIds); in a person's env it is the two together, as the gate hands
 * them to each dsh start. Empty, as it is by default, every bundle is linked. The gate (what the
 * registry serves) and install-roadmap.mjs (what it installs and leaves unlinked) read it here, so
 * a bundle is never shipped both ways.
 */
export function nativePluginIds(env = process.env) {
  return new Set(String(env.VERTEX_NATIVE_PLUGINS || '').split(',').map((s) => s.trim()).filter((s) => ID.test(s)))
}

/**
 * The plugins the deployment itself puts on their declared `vertex` block (gate/declared-gate.mjs):
 * VERTEX_DECLARED_GATE, ids, comma separated. Their gate module is never loaded, approved block or
 * not. Empty, as it is by default, the admins' approvals alone decide (gate/plugin-store.mjs).
 */
export function declaredGateIds(env = process.env) {
  return new Set(String(env.VERTEX_DECLARED_GATE || '').split(',').map((s) => s.trim()).filter((s) => ID.test(s)))
}

/** How the gate part of `manifest` runs at this start: `{found, forced, approved, block}`; `block`: from its declared block, and its module is not loaded. */
function declaredUse(manifest, declared) {
  if (!declared) return { found: { block: null }, forced: false, approved: false, block: false }
  const found = readDeclared(manifest)
  const forced = Boolean(declared.ids?.has(manifest.id))
  const approved = Boolean(found.spec && (declared.approved?.(manifest.id) ?? null) === found.hash)
  // A plugin that ships no module has only its block: it is the part, off until it is approved.
  return { found, forced, approved, block: forced || approved || Boolean(!manifest.gate && found.block) }
}

/**
 * The feature switches the declared blocks add at this start (`declared`: as for loadPlugins): only
 * those of a block an admin approved as it is. A block that waits for its approval (a plugin without
 * a module, or one of VERTEX_DECLARED_GATE) or whose approval is of another block gives none, so a
 * switch saved "off" never refuses routes nobody approved; its switches come with the start after
 * the approval.
 */
export function declaredSwitches(manifests, declared) {
  return manifests.flatMap((m) => { const use = declaredUse(m, declared); return use.approved ? use.found.spec.switches.map((s) => ({ ...s, plugin: m.id })) : [] })
}

/**
 * The plugins of several folders, as findPlugins: a plugin of a later folder takes the place of one
 * of an earlier folder with the same id (an activated plugin replaces the one the image still ships).
 */
export function findPluginsIn(dirs) {
  const byId = new Map(), broken = []
  for (const dir of [...new Set(dirs.filter(Boolean))]) {
    const out = findPlugins(dir)
    for (const m of out.found) byId.set(m.id, m)
    broken.push(...out.broken)
  }
  return { found: [...byId.values()].sort((a, b) => a.id.localeCompare(b.id)), broken }
}

/** Env of the deployment that a person's dsh gets from the plugins: everyone's, then the admins'. */
export function envFor(manifests, user, env = process.env) {
  const out = {}
  for (const m of manifests) {
    for (const k of [...m.env.everyone, ...(user?.role === 'admin' ? m.env.admins : [])]) if (env[k] !== undefined && env[k] !== '') out[k] = env[k]
  }
  return out
}

/**
 * Loads the gate part of each plugin. `ctx` is handed to every one of them, with
 * `plugin` (its manifest) added. Never throws: a part that fails is left out and
 * reported through `onError(manifest, error)`.
 *
 * `declared`: `{ids, approved(id), env, stripped(name), services, boot, core, doors, agents, copies, pages, secure, origin}` (`agents`:
 * the dsh of a plugin's own, gate/agent.mjs, with the gate's own `pages` for it, whether cookies are `secure`, and the
 * harness's own `origin`; `copies`: where the copies of such a dsh an admin added are kept, gate/plugin-store.mjs; `doors`: the one loopback
 * listener of the plugins' doors, gate/service-doors.mjs; `services`: the supervisor of
 * the plugins' own programs, gate/services.mjs; `boot`: the name of this start of the gate; `core`: what
 * such a program may ask the gate for, gate/service-asks.mjs). Which way each plugin goes is decided here,
 * once per start: from its declared block when an admin approved that very block (`approved(id)` is
 * the approved hash) or when it is one of `ids` (declaredGateIds), and then its gate module is never
 * imported; from its module otherwise, as before. A module that was loaded cannot be unloaded, so an
 * approval given later is used from the next start. A plugin of `ids` without a block the harness
 * accepts has no part, which is reported.
 */
export async function loadPlugins({ manifests, ctx, onError = () => {}, importer = (file) => import(pathToFileURL(file).href), declared = null }) {
  const parts = []
  const mounts = new Map()
  const linkKeys = new Map()
  const ats = new Map()
  // The variables the doors give a dsh: no two plugins' doors give the same, and none is one a plugin.json hands out.
  const doorEnvs = new Map()
  // The one plugin whose block declares a dsh of its own.
  let agentOf = null
  const handedOut = new Map(manifests.flatMap((m) => [...m.env.admins, ...m.env.everyone].map((name) => [name, m.id])))
  for (const manifest of manifests) {
    const use = declaredUse(manifest, declared)
    if (use.block) {
      const { found } = use
      let why = null
      if (found.error) why = `its declared part in the harness is refused, and is off: ${found.error}`
      else if (!found.spec && manifest.gate) why = 'it is on VERTEX_DECLARED_GATE but none of its bundles declares a vertex block: its part in the harness is off'
      else if (found.spec?.mount && mounts.has(found.spec.mount)) why = `its declared part in the harness is off: ${found.spec.mount} is already the plugin ${mounts.get(found.spec.mount)}'s`
      else if (found.spec) {
        const key = found.spec.links.map((l) => l.key).find((k) => linkKeys.has(k))
        const at = found.spec.proxy.map((p) => p.at).find((a) => a && ats.has(a))
        if (key) why = `its declared part in the harness is off: the link "${key}" is already the plugin ${linkKeys.get(key)}'s`
        else if (at) why = `its declared part in the harness is off: ${at} is already the plugin ${ats.get(at)}'s`
        const viewKey = found.spec.view?.link
        if (!why && viewKey && linkKeys.has(viewKey)) why = `its declared part in the harness is off: the link "${viewKey}" is already the plugin ${linkKeys.get(viewKey)}'s`
        // The users kept for a dsh of a plugin's own are one plugin's (gate/agent.mjs): one agent, in one copy or several.
        if (!why && found.spec.agent && agentOf) why = `its declared part in the harness is off: the harness runs one dsh of a plugin's own, and it is the plugin ${agentOf}'s`
        const given = found.spec.service?.door ? [`${found.spec.service.door.env}_URL`, `${found.spec.service.door.env}_TOKEN`] : []
        const taken = given.find((name) => doorEnvs.has(name)), set = given.find((name) => handedOut.has(name))
        if (!why && taken) why = `its declared part in the harness is off: its door gives ${taken}, which the door of the plugin ${doorEnvs.get(taken)} already gives`
        else if (!why && set) why = `its declared part in the harness is off: its door gives ${set}, which the plugin ${handedOut.get(set)} hands out as a variable of the deployment`
      }
      if (why) onError(manifest, new Error(why), 'declared gate')
      if (why || !found.spec) { parts.push({ manifest, part: {} }); continue }
      if (found.spec.mount) mounts.set(found.spec.mount, manifest.id)
      for (const l of found.spec.links) linkKeys.set(l.key, manifest.id)
      if (found.spec.view?.link) linkKeys.set(found.spec.view.link, manifest.id)
      if (found.spec.agent) agentOf = manifest.id
      for (const p of found.spec.proxy) if (p.at) ats.set(p.at, manifest.id)
      if (found.spec.service?.door) for (const suffix of ['_URL', '_TOKEN']) doorEnvs.set(`${found.spec.service.door.env}${suffix}`, manifest.id)
      // The block approved at this start goes on while the plugin has an approval at all: a newer block
      // approved meanwhile (an update waiting for its restart) does not switch this one off. A withdrawal does.
      const approved = () => { const now = declared.approved?.(manifest.id) ?? null; return now && use.approved ? found.hash : now }
      const gate = createDeclaredGate({ manifest, spec: found.spec, hash: found.hash, env: declared.env ?? ctx?.env ?? process.env, approved, stripped: declared.stripped, log: ctx?.log, services: declared.services ?? null, boot: declared.boot ?? '', core: declared.core ?? null, doors: declared.doors ?? null, agents: declared.agents ?? null, copies: declared.copies ?? null, pages: declared.pages ?? null, secure: declared.secure ?? true, origin: declared.origin ?? null, ...(declared.asked ? { asked: declared.asked } : {}) })
      // What the block declares and nothing more: a route under its mount or at its own address, links,
      // a console (`serving` is asked each time: a block that goes off stops being the source at once),
      // and its own program, started and stopped with the plugins (gate/services.mjs).
      const part = { declared: gate }
      if (found.spec.mount || found.spec.proxy.some((p) => p.at)) part.route = (req, res, info) => gate.handle(req, res, info)
      // Its addresses under /__harness, for admins, and the ones anyone may call, before any sign-in.
      if (found.spec.proxy.some((p) => p.at?.startsWith('/__harness/'))) part.harnessRoute = (req, res, info) => gate.harness(req, res, info)
      if (found.spec.public?.length) part.publicRoute = (req, res) => gate.open(req, res)
      if (found.spec.links.length || found.spec.view?.link) part.links = (me) => gate.links(me)
      // Its own dsh (gate/agent.mjs), and the switch of an admin's browser to it: the page and the
      // cookie are the gate's own.
      if (found.spec.view) {
        part.harnessRoute = (req, res, info) => gate.harness(req, res, info)
        part.view = (req, user, access) => gate.view(req, user, access)
        part.cookies = gate.cookies
      }
      if (gate.checks.length) part.checks = gate.checks
      if (found.spec.console) {
        part.console = () => gate.console()
        Object.defineProperty(part, 'serving', { enumerable: true, get: () => gate.serving })
      }
      if (found.spec.service || found.spec.agent) {
        part.start = () => gate.sync()
        part.stop = () => gate.stop()
      }
      // What the gate asks the program, and the door from the dsh of each admin to it.
      if (found.spec.service?.inbox) part.attention = (login) => gate.attention(login)
      if (found.spec.service?.door) {
        part.env = (user) => gate.doorEnv(user)
        part.revoke = (user) => gate.doorRevoke(user)
        // Open before the first dsh starts, when the block already runs.
        try { await gate.ready() } catch (e) { onError(manifest, e, 'door') }
      }
      parts.push({ manifest, part })
      continue
    }
    if (!manifest.gate) { parts.push({ manifest, part: {} }); continue }
    // Its module runs: a folder its program took over at an earlier start (a block approved then, and
    // withdrawn or changed since) goes back to the harness before the module is loaded and writes there.
    if (use.found.spec?.service?.data?.adopt && declared?.services?.release) {
      try { await declared.services.release(manifest.id) } catch (e) { onError(manifest, e, 'data folder') }
    }
    try {
      const mod = await importer(manifest.gate)
      if (typeof mod.createGatePlugin !== 'function') throw new Error(`${path.basename(manifest.gate)} exports no createGatePlugin`)
      parts.push({ manifest, module: true, part: (await mod.createGatePlugin({ ...ctx, plugin: manifest })) ?? {} })
    } catch (e) { onError(manifest, e) }
  }
  return createPluginSet(parts, { onError })
}

/** What the gate asks of all the loaded plugins together. Every call is guarded: one plugin cannot break another. */
export function createPluginSet(parts, { onError = () => {} } = {}) {
  const guard = (entry, what, fn, fallback) => {
    try {
      const out = fn()
      return out && typeof out.then === 'function' ? out.catch((e) => { onError(entry.manifest, e, what); return fallback }) : out
    } catch (e) { onError(entry.manifest, e, what); return fallback }
  }
  const has = (name) => parts.filter((p) => typeof p.part[name] === 'function')
  const firstTrue = async (name, args) => {
    for (const entry of has(name)) if (await guard(entry, name, () => entry.part[name](...args), false)) return true
    return false
  }
  return {
    manifests: parts.map((p) => p.manifest),
    ids: () => parts.map((p) => p.manifest.id),
    /** The gate parts carried out from a declared block: `{id, mount, hash, state(), sync()}` each. */
    declared: () => parts.filter((p) => p.part.declared).map((p) => p.part.declared),
    /** How each gate part runs since this start: id -> {mode: 'declared', hash} or {mode: 'code'} (a loaded module). */
    gates: () => new Map(parts.filter((p) => p.part.declared || p.module).map((p) => [p.manifest.id, p.part.declared ? { mode: 'declared', hash: p.part.declared.hash } : { mode: 'code' }])),
    cookies: () => parts.flatMap((p) => (Array.isArray(p.part.cookies) ? p.part.cookies : [])),
    stripHeaders: () => parts.flatMap((p) => (Array.isArray(p.part.stripHeaders) ? p.part.stripHeaders.map((h) => String(h).toLowerCase()) : [])),
    switches: () => parts.flatMap((p) => p.manifest.switches),
    secrets: () => parts.flatMap((p) => p.manifest.secrets),
    publicRoute: (req, res) => firstTrue('publicRoute', [req, res]),
    harnessRoute: (req, res, info) => firstTrue('harnessRoute', [req, res, info]),
    route: (req, res, info) => firstTrue('route', [req, res, info]),
    /** The first plugin that shows this browser another dsh, or null. */
    view: (req, user, access) => {
      for (const entry of has('view')) {
        const v = guard(entry, 'view', () => entry.part.view(req, user, access), null)
        if (v) return v
      }
      return null
    },
    env: (user) => Object.assign({}, envFor(parts.map((p) => p.manifest), user), ...has('env').map((entry) => guard(entry, 'env', () => entry.part.env(user), {}) ?? {})),
    revoke: (user) => { for (const entry of has('revoke')) guard(entry, 'revoke', () => entry.part.revoke(user), null) },
    attention: async (login) => (await Promise.all(has('attention').map((entry) => guard(entry, 'attention', () => entry.part.attention(login), [])))).flatMap((a) => (Array.isArray(a) ? a : [])),
    checks: () => parts.flatMap((p) => (Array.isArray(p.part.checks) ? p.part.checks : [])),
    links: (me) => Object.assign({}, ...has('links').map((entry) => guard(entry, 'links', () => entry.part.links(me), {}) ?? {})),
    /** The one source of what the model servers serve, or null (the first plugin that has one). */
    serving: () => parts.find((p) => p.part.serving && typeof p.part.serving.read === 'function')?.part.serving ?? null,
    console: () => {
      for (const entry of has('console')) {
        const c = guard(entry, 'console', () => entry.part.console(), null)
        if (c) return c
      }
      return null
    },
    start: () => { for (const entry of has('start')) guard(entry, 'start', () => entry.part.start(), null) },
    stop: async () => { await Promise.all(has('stop').map((entry) => guard(entry, 'stop', () => entry.part.stop(), null))) },
  }
}
