// Prepares the dsh profile of a plugin's own agent, run by the gate (gate/agent.mjs) as the
// agent's Linux user right before it starts that dsh. Idempotent; runs on each start. It is the
// harness's own, as profile-setup.sh is for a person: the plugin ships no part of it.
//
// The profile is `web` inside the agent's own DSH_HOME, apart from every person's.
//
// - on a fresh profile: the LiteLLM model, as profile-setup.sh seeds it for a person
//   (profile.patch.yml), or the plugin manager's row alone without LITELLM_BASE_URL;
// - links the bundles the gate lists (VERTEX_AGENT_PLAN, from the plugin's approved block) into
//   the profile: only the dependencies and bundles lists of its package.json change. A bundle that
//   is not in this image is left out;
// - writes the row of a bundle that has settings to start with, once: a row that is there, as
//   written before or changed since in Settings, is never replaced.

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const say = (line) => console.log(`agent setup: ${line}`)
const plan = JSON.parse(process.env.VERTEX_AGENT_PLAN || '{}')
const { HOME, DSH_HOME } = process.env
if (!HOME || !DSH_HOME) throw new Error('HOME and DSH_HOME must be set')
const profile = path.join(DSH_HOME, 'profiles', 'web')
const patch = path.join(profile, 'cordis.patch.yml')

fs.mkdirSync(path.join(DSH_HOME, 'bin'), { recursive: true })
fs.mkdirSync(path.join(HOME, 'workspace'), { recursive: true })

// plugin_manager installs with pnpm, which the image ships through corepack (profile-setup.sh).
const pnpm = path.join(DSH_HOME, 'bin', 'pnpm')
if (!fs.existsSync(pnpm)) fs.writeFileSync(pnpm, '#!/bin/sh\nexec /usr/local/bin/corepack pnpm "$@"\n', { mode: 0o755 })

// First use of the profile: dsh lays it out (package.json, cordis.yml, an empty patch).
if (!fs.existsSync(patch)) {
  const r = spawnSync('dsh', ['--profile', 'web', '--dump-config'], { stdio: ['ignore', 'ignore', 'inherit'] })
  if (r.status !== 0) throw new Error(`dsh could not lay the profile out (${r.status ?? r.error?.message})`)
}
let text = ''
try { text = fs.readFileSync(patch, 'utf8') } catch { /* dsh wrote none */ }
if (!/id:/.test(text)) {
  const seed = fs.readFileSync(plan.seed, 'utf8')
  if (process.env.LITELLM_BASE_URL) {
    const model = process.env.LITELLM_MODEL || 'spark'
    text = seed.replaceAll('@BASE_URL@', process.env.LITELLM_BASE_URL).replaceAll('@MODEL@', model)
    say(`seeded ${patch} (provider litellm, model ${model})`)
  } else {
    const at = seed.search(/^- id: plugin-manager$/m)
    text = at >= 0 ? seed.slice(at) : ''
    say(`seeded ${patch} (no model provider: LITELLM_BASE_URL is unset)`)
  }
  fs.writeFileSync(patch, text)
}

const file = path.join(profile, 'package.json')
const pkg = JSON.parse(fs.readFileSync(file, 'utf8'))
pkg.dependencies ??= {}
pkg.dsh ??= {}
pkg.dsh.profile ??= {}
pkg.dsh.profile.bundles ??= []
const linked = []
// A value of a row as YAML: a quoted string, a number, or true and false.
const yaml = (value) => (typeof value === 'string' ? JSON.stringify(value) : String(value))
for (const bundle of plan.bundles ?? []) {
  let name
  try { name = JSON.parse(fs.readFileSync(path.join(bundle.dir, 'package.json'), 'utf8')).name } catch { name = null }
  if (typeof name !== 'string' || !name) { say(`${bundle.dir} is not a bundle of this image: left out`); continue }
  const link = path.join(profile, 'node_modules', name)
  fs.mkdirSync(path.dirname(link), { recursive: true })
  let current = null
  try { current = fs.readlinkSync(link) } catch { /* no link yet */ }
  if (current !== bundle.dir) { fs.rmSync(link, { force: true, recursive: true }); fs.symlinkSync(bundle.dir, link) }
  let changed = false
  if (pkg.dependencies[name] !== `link:${bundle.dir}`) { pkg.dependencies[name] = `link:${bundle.dir}`; changed = true }
  if (!pkg.dsh.profile.bundles.includes(name)) { pkg.dsh.profile.bundles.push(name); changed = true }
  if (changed) linked.push(name)
  // Its row: the one the block names, else the one named after the bundle, as dsh names it. Written once,
  // with what the block says it starts with.
  const id = typeof bundle.row === 'string' && bundle.row ? bundle.row : name
  const row = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (bundle.config && !new RegExp(`^- id: ${row}[ \\t]*$`, 'm').test(text)) {
    const lines = [`# ${name}: its first settings, from its plugin's part in the harness.`, `- id: ${id}`, '  config:', ...Object.entries(bundle.config).map(([k, v]) => `    ${k}: ${yaml(v)}`)]
    text = `${text}${text && !text.endsWith('\n') ? '\n' : ''}${lines.join('\n')}\n`
    fs.writeFileSync(patch, text)
    say(`wrote the first settings of ${name}`)
  }
}
if (linked.length) {
  fs.writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`)
  say(`linked ${linked.join(', ')}`)
}
