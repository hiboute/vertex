// Plugins installed once for everyone (Settings > Plugins for everyone, "Installed for everyone").
//
// A plugin an admin installs for everyone is not installed again in each person's profile: the gate copies the
// admin's installed package once into a shared folder (`<VERTEX_PLUGIN_COPIES_DIR>/shared/`, root-owned, 0755
// folders and 0644 files, so every dsh can read it and nobody but the gate can change it), and install-roadmap.mjs
// links that folder into every web profile, as it links the image's own bundles and the theme applied to everyone.
// Everyone then runs the same files; an update is one copy and one link change, which a running dsh takes at once
// (it reloads its bundles when the profile's package.json changes). A plugin from a private repository needs no
// GitHub access from anyone: the files come from the admin's own profile.
//
// Only a package that needs nothing beside it can be shared: no dependency but the kit (@local/vertex-kit) and no
// peer but the kit and dsh's own packages, which resolve from the shared folder (its node_modules holds the kit)
// and from dsh. Any other plugin is installed in each profile as before (gate/plugin-versions.mjs).
//
// When a plugin stops being shared (Stop managing, or another setting), the people who had the shared link keep the
// plugin: its folder and their links stay (`released`) until the gate has installed the admin's version in each of
// their own profiles, then the folder goes.
//
// Files in the shared folder:
//   shared.json   {plugins: {<name>: {spec, version, folder}}, released: {<name>: {spec, version, folder, pending: [login]}}}
//   <folder>/     the copied package (`<name>-<hash>`)
//   node_modules/@local/vertex-kit -> the kit, for the shared packages' imports of it

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/
const FOLDER = /^[a-z0-9._-]{1,90}-[0-9a-f]{16}$/
const KIT = '@local/vertex-kit'
const MAX_FILES = 2000
const MAX_BYTES = 80 << 20
const SKIP = new Set(['node_modules', '.git'])

/** The shared folder of a copies folder. */
export const sharedDir = (copiesDir = process.env.VERTEX_PLUGIN_COPIES_DIR || '/data/plugin-copies') => path.join(copiesDir, 'shared')

/** Why a package cannot be shared, or null. */
export function shareProblem(manifest) {
  if (!manifest || typeof manifest.name !== 'string' || !NAME.test(manifest.name)) return 'its name is not a package name'
  const deps = [...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.optionalDependencies ?? {})].filter((d) => d !== KIT)
  if (deps.length) return `it depends on ${deps.slice(0, 3).join(', ')}`
  const peers = Object.keys(manifest.peerDependencies ?? {}).filter((d) => d !== KIT && !d.startsWith('@deepseek-ai/'))
  if (peers.length) return `it needs ${peers.slice(0, 3).join(', ')} installed beside it`
  return null
}

/** The record of a shared folder, checked: {plugins, released}. Anything that does not check out is left out. */
export function readShared(dir = sharedDir()) {
  let saved = null
  try { saved = JSON.parse(fs.readFileSync(path.join(dir, 'shared.json'), 'utf8')) } catch { /* nothing shared */ }
  const plugins = {}, released = {}
  for (const [name, p] of Object.entries(saved?.plugins ?? {})) {
    if (!NAME.test(name) || typeof p?.folder !== 'string' || !FOLDER.test(p.folder) || typeof p.spec !== 'string') continue
    plugins[name] = { spec: p.spec, version: String(p.version ?? ''), folder: p.folder }
  }
  for (const [name, r] of Object.entries(saved?.released ?? {})) {
    if (!NAME.test(name) || typeof r?.spec !== 'string' || !Array.isArray(r.pending) || typeof r.folder !== 'string' || !FOLDER.test(r.folder)) continue
    released[name] = { spec: r.spec, version: String(r.version ?? ''), folder: r.folder, pending: r.pending.filter((l) => typeof l === 'string') }
  }
  return { plugins, released }
}

/** The shared packages to link into a profile: [{name, directory}], each one's folder checked. */
export function sharedPackages(dir = sharedDir()) {
  const out = []
  for (const [name, p] of Object.entries(readShared(dir).plugins)) {
    const directory = path.join(dir, p.folder)
    try { if (JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8')).name !== name) continue } catch { continue }
    out.push({ name, directory })
  }
  return out
}

/** Whether a profile's spec for a package is the link to its shared folder. */
export function isSharedLink(spec, name, profileDir, dir = sharedDir()) {
  if (typeof spec !== 'string' || !spec.startsWith('link:')) return false
  const p = readShared(dir).plugins[name]
  return Boolean(p) && path.resolve(profileDir, spec.slice('link:'.length)) === path.join(dir, p.folder)
}

/** The folders of the shared folder still in use (shared or released, not yet handed over to everyone). */
export function keptFolders(dir = sharedDir()) {
  const { plugins, released } = readShared(dir)
  return new Set([...Object.values(plugins), ...Object.values(released)].map((p) => path.join(dir, p.folder)))
}

/** Whether a profile's spec points anywhere in the shared folder. */
export const inShared = (spec, profileDir, dir = sharedDir()) => typeof spec === 'string' && spec.startsWith('link:') && (path.resolve(profileDir, spec.slice('link:'.length)) + path.sep).startsWith(path.resolve(dir) + path.sep)

/** Every regular file of a package folder, relative paths sorted; links and node_modules are left out. */
function filesOf(root) {
  const out = []
  let bytes = 0
  const walk = (rel) => {
    for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (SKIP.has(entry.name)) continue
      const relPath = rel ? path.join(rel, entry.name) : entry.name
      const st = fs.lstatSync(path.join(root, relPath))
      if (st.isDirectory()) walk(relPath)
      else if (st.isFile()) {
        bytes += st.size
        out.push(relPath)
        if (out.length > MAX_FILES || bytes > MAX_BYTES) throw new Error('the package is too large to share')
      }
    }
  }
  walk('')
  return out
}

/**
 * The shared plugins store.
 * @param {{dir?: string, kitDir: string, log?: (...a: unknown[]) => void}} options dir: the shared folder; kitDir: the kit.
 */
export function createPluginShared({ dir = sharedDir(), kitDir, log = () => {} }) {
  const open = (folder) => {
    fs.mkdirSync(folder, { recursive: true, mode: 0o755 })
    try { fs.chmodSync(folder, 0o755) } catch (e) { log(`plugin sharing: could not open ${folder} for reading: ${e.message}`) }
  }

  function write(record) {
    open(dir)
    const file = path.join(dir, 'shared.json')
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(record, null, 2) + '\n', { mode: 0o644 })
    fs.chmodSync(tmp, 0o644)
    fs.renameSync(tmp, file)
  }

  /** The kit beside the shared packages, where their imports of it resolve. */
  function linkKit() {
    if (!kitDir) return
    const dest = path.join(dir, 'node_modules', ...KIT.split('/'))
    open(path.dirname(path.dirname(dest)))
    open(path.dirname(dest))
    try { if (path.resolve(path.dirname(dest), fs.readlinkSync(dest)) === path.resolve(kitDir)) return; fs.unlinkSync(dest) } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'EINVAL') throw e }
    fs.symlinkSync(kitDir, dest)
  }

  /** Copy one installed package folder into the shared folder; returns the folder name. */
  function copy(name, source, spec) {
    const real = fs.realpathSync(source)
    const files = filesOf(real)
    // A new folder each time a copy is made: dsh does not load again a bundle folder it loaded before in the same
    // process, so a plugin shared again after a release must not come back at the same path.
    const hash = crypto.createHash('sha1').update(spec).update('\0').update(String(Date.now())).update(crypto.randomBytes(8)).update('\0')
    for (const rel of files) hash.update(rel).update('\0').update(fs.readFileSync(path.join(real, rel))).update('\0')
    const folder = `${name.replace(/^@/, '').replace(/[^a-z0-9._-]+/gi, '-').slice(0, 70)}-${hash.digest('hex').slice(0, 16)}`
    const target = path.join(dir, folder)
    open(dir)
    const tmp = path.join(dir, `.${folder}.${process.pid}.tmp`)
    fs.rmSync(tmp, { recursive: true, force: true })
    for (const rel of files) {
      const to = path.join(tmp, rel)
      open(path.dirname(to))
      // Read-only for everyone, but a script the plugin runs keeps its execute bit.
      const mode = fs.statSync(path.join(real, rel)).mode & 0o111 ? 0o755 : 0o644
      fs.writeFileSync(to, fs.readFileSync(path.join(real, rel)), { mode })
      fs.chmodSync(to, mode)
    }
    open(tmp)
    fs.rmSync(target, { recursive: true, force: true })
    fs.renameSync(tmp, target)
    return folder
  }

  /**
   * Make the shared folder hold, for each plugin installed for everyone, the admin's version.
   * @param {Record<string, {mode: string, spec: string, version: string}>} plugins what is managed (gate/plugin-versions.mjs).
   * @param {(name: string) => {spec: string, directory: string} | null} installed the admin's installed copy of a plugin.
   * @param {(a: string, b: string, name: string) => boolean} same whether two specs name the same copy.
   * @param {string[]} people every person who may hold a shared link (released plugins are installed for them).
   * @returns {{changed: boolean, shared: string[], skipped: Array<{name, why}>}}
   */
  function sync(plugins, installed, same, people) {
    const was = readShared(dir)
    const next = { plugins: {}, released: { ...was.released } }
    const skipped = []
    for (const [name, want] of Object.entries(plugins)) {
      if (want.mode !== 'everyone') continue
      const had = was.plugins[name]
      if (had && same(had.spec, want.spec, name) && fs.existsSync(path.join(dir, had.folder, 'package.json'))) { next.plugins[name] = had; continue }
      const mine = installed(name)
      if (!mine || !same(mine.spec, want.spec, name)) { skipped.push({ name, why: 'your installed version differs from the one applied' }); continue }
      let manifest
      try { manifest = JSON.parse(fs.readFileSync(path.join(mine.directory, 'package.json'), 'utf8')) } catch { skipped.push({ name, why: 'it is not installed in your profile' }); continue }
      const problem = shareProblem(manifest)
      if (problem) { skipped.push({ name, why: problem }); continue }
      try {
        next.plugins[name] = { spec: want.spec, version: String(manifest.version ?? want.version), folder: copy(name, mine.directory, want.spec) }
      } catch (e) {
        skipped.push({ name, why: e.message })
      }
    }
    for (const name of Object.keys(was.plugins)) {
      if (next.plugins[name]) { delete next.released[name]; continue }
      // No longer shared: the people who had it get the admin's version in their own profile.
      const managed = plugins[name]
      next.released[name] = { spec: managed?.spec ?? was.plugins[name].spec, version: managed?.version ?? was.plugins[name].version, folder: was.plugins[name].folder, pending: [...new Set([...(was.released[name]?.pending ?? []), ...people])] }
    }
    for (const name of Object.keys(next.plugins)) delete next.released[name]
    const changed = JSON.stringify(next) !== JSON.stringify(was)
    if (Object.keys(next.plugins).length) linkKit()
    if (changed) {
      write(next)
      for (const name of Object.keys(next.plugins)) if (!was.plugins[name] || was.plugins[name].folder !== next.plugins[name].folder) log(`plugin sharing: ${name} ${next.plugins[name].version} shared with everyone`)
    }
    return { changed, shared: Object.keys(next.plugins), skipped }
  }

  /** A released plugin was handed over to a person (or they have nothing to receive). */
  function handedOver(name, login) {
    const was = readShared(dir)
    const r = was.released[name]
    if (!r || !r.pending.includes(login)) return
    const pending = r.pending.filter((l) => l !== login)
    if (pending.length) was.released[name] = { ...r, pending }
    else delete was.released[name]
    write(was)
  }

  /** Remove the copies nothing is shared from; called once every profile was linked again. */
  function tidy() {
    const keep = new Set([...keptFolders(dir)].map((f) => path.basename(f)))
    let names = []
    try { names = fs.readdirSync(dir) } catch { return }
    for (const name of names) if ((FOLDER.test(name) && !keep.has(name)) || /^\..*\.tmp$/.test(name)) fs.rmSync(path.join(dir, name), { recursive: true, force: true })
  }

  return { dir, current: () => readShared(dir), sync, handedOver, tidy }
}
