// The platform theme: a theme plugin an admin applies to everyone on the server
// (Settings > Brand, "Theme for everyone"), whether or not each person installed it.
//
// Themes stay plugins (a private one stays in its private repository): the admin
// installs one in their own dsh from Discover, then picks it in Settings > Brand.
// The gate copies that bundle out of the admin's profile into the brand folder
// (`<VERTEX_BRAND_DIR>/theme/`, root-owned, 0755 folders and 0644 files, so every
// person's dsh can read it but nobody but the gate can change it), and
// install-roadmap.mjs links the copy into every person's web profile as one of
// their bundles, at each dsh start and at once for every profile when it changes.
// dsh reloads its bundles when the profile's package.json changes, so a running
// dsh takes the theme, or drops it, without a restart.
//
// A theme is a package whose keywords hold "theme" and that has a dsh web client.
// It may not bring dependencies or peer dependencies: the copy is the package's own
// files, nothing else, outside every profile, so Node would find neither there.
//
// Files in the theme folder:
//   theme.json           {name, version, description, folder, by, at}: what is applied
//   <folder>/            the copied bundle (`bundle-<hash>`), one at a time
//
// A person who installed the same theme themselves keeps their own copy
// (install-roadmap.mjs never replaces a package their dsh installed).

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const THEME_KEYWORD = 'theme'
const MAX_FILES = 400
const MAX_BYTES = 40 << 20
const SKIP = new Set(['node_modules', '.git'])
const NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/
const FOLDER = /^bundle-[A-Za-z0-9_-]{8,40}$/

const fail = (status, message) => Object.assign(new Error(message), { status })

/** The theme folder of a brand folder. */
export const themeDir = (brandDir = process.env.VERTEX_BRAND_DIR || '/data/brand') => path.join(brandDir, 'theme')

/** Whether a package.json describes a theme bundle: a "theme" keyword and a dsh web client. */
export function isTheme(manifest) {
  return Boolean(manifest && typeof manifest.name === 'string' && Array.isArray(manifest.keywords) && manifest.keywords.includes(THEME_KEYWORD) && manifest.dsh?.client)
}

/** Why a theme cannot be shared, or null: dependencies of its own would not come with the copy. */
export function themeProblem(manifest) {
  if (!isTheme(manifest)) return 'it is not a theme'
  if (!NAME.test(manifest.name)) return 'its name is not a package name'
  const deps = Object.keys(manifest.dependencies ?? {})
  if (deps.length) return `it depends on ${deps.slice(0, 3).join(', ')}`
  // The copy lives outside every profile: Node resolves its imports from there, where no peer is installed.
  const peers = Object.keys(manifest.peerDependencies ?? {})
  if (peers.length) return `it needs ${peers.slice(0, 3).join(', ')} installed beside it`
  return null
}

/**
 * What is applied to everyone, read from a theme folder: {name, version, description, directory, by, at}, or null.
 * Anything that does not check out (a hand-edited file, a folder that is gone) counts as nothing applied.
 * @param {string} [dir] the theme folder.
 */
export function appliedTheme(dir = themeDir()) {
  let saved
  try { saved = JSON.parse(fs.readFileSync(path.join(dir, 'theme.json'), 'utf8')) } catch { return null }
  if (!saved || typeof saved.name !== 'string' || !NAME.test(saved.name) || typeof saved.folder !== 'string' || !FOLDER.test(saved.folder)) return null
  const directory = path.join(dir, saved.folder)
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'))
    if (manifest.name !== saved.name) return null
  } catch { return null }
  return {
    name: saved.name, version: String(saved.version ?? ''), description: String(saved.description ?? ''),
    directory, by: typeof saved.by === 'string' ? saved.by : '', at: typeof saved.at === 'string' ? saved.at : '',
  }
}

/** The packages a profile holds whose package.json says they are themes: [{name, version, description, directory, problem}]. */
export function themesIn(profileDir) {
  let pkg
  try { pkg = JSON.parse(fs.readFileSync(path.join(profileDir, 'package.json'), 'utf8')) } catch { return [] }
  const out = []
  for (const name of Object.keys(pkg.dependencies ?? {}).sort()) {
    if (!NAME.test(name)) continue
    const directory = path.join(profileDir, 'node_modules', ...name.split('/'))
    let manifest
    try { manifest = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8')) } catch { continue }
    if (manifest.name !== name || !isTheme(manifest)) continue
    out.push({ name, version: String(manifest.version ?? ''), description: String(manifest.description ?? ''), directory, problem: themeProblem(manifest) })
  }
  return out
}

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
        if (out.length > MAX_FILES) throw fail(413, `The theme has more than ${MAX_FILES} files`)
        if (bytes > MAX_BYTES) throw fail(413, `The theme is larger than ${MAX_BYTES >> 20} MB`)
      }
    }
  }
  walk('')
  return out
}

/**
 * The platform theme store.
 * @param {{dir?: string, log?: (...a: unknown[]) => void}} [options] dir: the theme folder.
 */
export function createPlatformTheme({ dir = themeDir(), log = () => {} } = {}) {
  const ensureDir = (folder) => {
    fs.mkdirSync(folder, { recursive: true, mode: 0o755 })
    try { fs.chmodSync(folder, 0o755) } catch (e) { log(`theme: could not open ${folder} for reading: ${e.message}`) }
  }

  /** Every bundle folder but `keep` goes. */
  function prune(keep) {
    let names = []
    try { names = fs.readdirSync(dir) } catch { return }
    for (const name of names) if (name !== keep && (FOLDER.test(name) || /^\.bundle-/.test(name))) fs.rmSync(path.join(dir, name), { recursive: true, force: true })
  }

  /**
   * Copy a theme out of an admin's profile and apply it to everyone.
   * @param {string} profileDir the admin's web profile.
   * @param {string} name the theme's package name.
   * @param {string} by who applied it.
   */
  function apply(profileDir, name, by) {
    const found = themesIn(profileDir).find((theme) => theme.name === name)
    if (!found) throw fail(404, `${String(name).slice(0, 80)} is not a theme installed in your profile`)
    if (found.problem) throw fail(400, `${name} cannot be applied to everyone: ${found.problem}`)
    // The admin's own folder, read through once: a link inside it is left out, never followed.
    const source = fs.realpathSync(found.directory)
    const files = filesOf(source)
    const hash = crypto.createHash('sha1')
    for (const rel of files) hash.update(rel).update('\0').update(fs.readFileSync(path.join(source, rel))).update('\0')
    const folder = `bundle-${hash.digest('base64url').slice(0, 16)}`
    ensureDir(dir)
    const target = path.join(dir, folder)
    if (!fs.existsSync(path.join(target, 'package.json'))) {
      const tmp = path.join(dir, `.${folder}.${process.pid}.tmp`)
      fs.rmSync(tmp, { recursive: true, force: true })
      for (const rel of files) {
        const to = path.join(tmp, rel)
        ensureDir(path.dirname(to))
        fs.writeFileSync(to, fs.readFileSync(path.join(source, rel)), { mode: 0o644 })
        fs.chmodSync(to, 0o644)
      }
      ensureDir(tmp)
      fs.rmSync(target, { recursive: true, force: true })
      fs.renameSync(tmp, target)
    }
    const manifest = JSON.parse(fs.readFileSync(path.join(target, 'package.json'), 'utf8'))
    if (manifest.name !== name) throw fail(409, 'The theme changed while it was copied: try again')
    const record = { name, version: String(manifest.version ?? ''), description: String(manifest.description ?? ''), folder, by, at: new Date().toISOString() }
    const file = path.join(dir, 'theme.json')
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(record, null, 2) + '\n', { mode: 0o644 })
    fs.renameSync(tmp, file)
    return current()
  }

  /** Nobody gets a theme from the server any more (the copy stays until tidy()). */
  function clear() {
    fs.rmSync(path.join(dir, 'theme.json'), { force: true })
    return current()
  }

  /**
   * Remove the copies nothing is applied from. Called once every profile was linked again, so no
   * running dsh still loads from a folder that is going.
   */
  const tidy = () => prune(appliedTheme(dir) ? JSON.parse(fs.readFileSync(path.join(dir, 'theme.json'), 'utf8')).folder : null)

  /** What is applied: {name, version, description, by, at}, or null. */
  function current() {
    const applied = appliedTheme(dir)
    if (!applied) return null
    const { directory, ...shown } = applied
    return shown
  }

  return { apply, clear, current, tidy, themesIn }
}
