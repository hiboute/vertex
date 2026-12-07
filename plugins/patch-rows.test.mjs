// Every dsh package a bundle's patch names (`name: '@deepseek-ai/...'`, subpaths included) must
// resolve in the core's dsh: a row that does not resolve makes its preset fail to load
// ("never started") while the rest of the profile boots.
import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const modules = process.env.VERTEX_TEST_MODULES || path.join(here, '..', 'node_modules')
const require = createRequire(path.join(modules, 'resolve-from-here.js'))

for (const plugin of fs.readdirSync(here, { withFileTypes: true }).filter((e) => e.isDirectory())) {
  for (const bundle of fs.readdirSync(path.join(here, plugin.name), { withFileTypes: true }).filter((e) => e.isDirectory())) {
    const patch = path.join(here, plugin.name, bundle.name, 'cordis.patch.yml')
    if (!fs.existsSync(patch)) continue
    test(`${plugin.name}/${bundle.name}: every dsh row of the patch resolves`, () => {
      const missing = [...fs.readFileSync(patch, 'utf8').matchAll(/name:\s*['"]?(@deepseek-ai\/[^'"\s]+)/g)]
        .map((m) => m[1])
        .filter((name) => { try { require.resolve(name); return false } catch { return true } })
      assert.deepEqual(missing, [])
    })
  }
}
