// The files a plugin bundle ships: what pnpm or npm packs of its folder, by the rules of its
// package.json `files`, with rules npm does not have: only regular files below the bundle folder,
// never through a link, and never an .env file, an .npmrc, a .git or a node_modules folder, listed
// in `files` or not. The plugins repository (hiboute/vertex-plugins plugins/native-install.test.mjs)
// checks with it that each bundle works from that copy alone, as a person's dsh installs it from a
// plugin index.

import fs from 'node:fs'
import path from 'node:path'

const MAX_FILES = 5000
const MAX_BYTES = 64 * 1024 * 1024

// Never packed, whatever `files` says: where secrets and other people's code usually are.
const never = (name) => name === 'node_modules' || name === '.git' || name === '.npmrc' || name.startsWith('.env')

/** One entry of a package.json `files` list as npm reads it: a path or a glob from the package's root, a folder with all it holds. */
function filesRule(entry) {
  const negated = entry.startsWith('!')
  const clean = (negated ? entry.slice(1) : entry).replace(/^(?:\.?\/)+/, '').replace(/\/+$/, '')
  if (!clean || clean.split('/').some((part) => part === '..' || part === '.')) return null
  const source = clean.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/|\*\*|\*|\?/g, (m) => (m === '*' ? '[^/]*' : m === '?' ? '[^/]' : m === '**' ? '.*' : '(?:.*/)?'))
  return { negated, test: new RegExp(`^${source}(?:/.*)?$`) }
}

/**
 * The files an archive of the package in `dir` holds, sorted: [{rel, full, mode, size}]. Only
 * regular files below `dir` itself: a link is never followed nor packed.
 */
export function packList(dir) {
  const root = fs.realpathSync(dir)
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const rules = Array.isArray(manifest.files) ? manifest.files.filter((f) => typeof f === 'string').map(filesRule).filter(Boolean) : null
  const always = (rel) => rel === 'package.json' || /^(?:readme|licen[cs]e)(?:\.[^/]*)?$/i.test(rel) || (typeof manifest.main === 'string' && rel === path.posix.normalize(manifest.main))
  const wanted = (rel) => always(rel) || !rules || (rules.some((r) => !r.negated && r.test.test(rel)) && !rules.some((r) => r.negated && r.test.test(rel)))
  const out = []
  let bytes = 0
  const walk = (folder, prefix) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      if (never(entry.name)) continue
      const full = path.join(folder, entry.name), rel = prefix + entry.name
      if (entry.isDirectory()) { walk(full, rel + '/'); continue }
      if (!entry.isFile() || !wanted(rel)) continue
      const st = fs.lstatSync(full)
      if (!st.isFile()) continue
      bytes += st.size
      if (out.push({ rel, full, mode: st.mode & 0o111 ? 0o755 : 0o644, size: st.size }) > MAX_FILES || bytes > MAX_BYTES) throw new Error('the package is larger than a plugin bundle may be')
    }
  }
  walk(root, '')
  return out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))
}
