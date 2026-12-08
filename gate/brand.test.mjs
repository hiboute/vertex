// gate/brand.mjs: the pictures and name an admin replaces in Settings > Brand.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createBrand, sniff, svgProblem, pngSize, SLOTS } from './brand.mjs'

const png = (w, h) => {
  const b = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0)
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20)
  return b
}
const svg = (inner = '<path d="M0 0h1v1z"/>') => Buffer.from(`<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1">${inner}</svg>`)
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0])
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'brand-'))

/** A fake response that records what was sent. */
function response() {
  const r = { status: 0, headers: {}, body: null, writeHead(s, h) { r.status = s; r.headers = h }, end(b) { r.body = b ?? null } }
  return r
}

test('sniff and refuse by content, never by the name', () => {
  assert.equal(sniff(png(1, 1)), 'image/png')
  assert.equal(sniff(jpeg), 'image/jpeg')
  assert.equal(sniff(svg()), 'image/svg+xml')
  assert.equal(sniff(Buffer.from('<html><svg></svg>')), null)
  assert.equal(sniff(Buffer.from('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp')
  assert.deepEqual(pngSize(png(600, 600)), { width: 600, height: 600 })
  assert.equal(svgProblem('<svg><script>alert(1)</script></svg>'), 'it has a script')
  assert.equal(svgProblem('<svg onload="x()"></svg>'), 'it has event handlers')
  assert.equal(svgProblem('<svg><image href="https://evil.example/x.png"/></svg>'), 'it loads something from another site')
  assert.equal(svgProblem('<svg><foreignObject></foreignObject></svg>'), 'it has embedded HTML')
  assert.equal(svgProblem(svg().toString()), null)
})

test('defaults until an admin uploads, then the upload, then back', () => {
  const dir = tmp()
  const brand = createBrand({ dir })
  let info = brand.info()
  assert.equal(info.name, 'Vertex')
  assert.equal(info.images.mark.custom, false)
  assert.match(info.images.mark.url, /^\/__harness\/brand\/mark\?v=/)
  assert.equal(info.images.background.url, null)
  // A dark slot without its own picture shows its light one.
  assert.equal(info.images['mark-dark'].url.split('v=')[1], info.images.mark.url.split('v=')[1])

  info = brand.put('mark', png(64, 64))
  assert.equal(info.images.mark.custom, true)
  assert.equal(info.images['mark-dark'].custom, false)
  assert.equal(info.images['mark-dark'].url.split('v=')[1], info.images.mark.url.split('v=')[1])
  assert.ok(fs.existsSync(path.join(dir, 'mark.png')))
  assert.equal(fs.statSync(path.join(dir, 'mark.png')).mode & 0o777, 0o644)
  // Another format replaces the file, not adds one.
  brand.put('mark', svg())
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('mark.')), ['mark.svg'])

  brand.remove('mark')
  assert.equal(brand.info().images.mark.custom, false)
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('mark.')), [])
})

test('refuses what a slot does not take', () => {
  const brand = createBrand({ dir: tmp() })
  assert.throws(() => brand.put('nope', png(1, 1)), { status: 404 })
  assert.throws(() => brand.put('mark', Buffer.from('hello')), { status: 415 })
  assert.throws(() => brand.put('mark', svg('<script>x</script>')), { status: 415, message: /script/ })
  assert.throws(() => brand.put('icon', png(256, 256)), { status: 415, message: /512/ })
  assert.throws(() => brand.put('icon', png(600, 512)), { status: 415 })
  assert.throws(() => brand.put('background', svg()), { status: 415 })
  assert.throws(() => brand.put('mark', Buffer.alloc(SLOTS.mark.max + 1, 0x89)), { status: 413 })
  assert.throws(() => brand.put('mark', Buffer.alloc(0)), { status: 400 })
  assert.equal(brand.put('icon', png(1024, 1024)).images.icon.custom, true)
  assert.equal(brand.put('background', jpeg).images.background.custom, true)
})

test('a file copied into the folder by hand counts, a wrong one is left out', () => {
  const dir = tmp()
  const brand = createBrand({ dir })
  assert.equal(brand.custom('logo'), false)
  fs.writeFileSync(path.join(dir, 'logo.svg'), svg())
  fs.writeFileSync(path.join(dir, 'wordmark.png'), 'not a picture')
  fs.writeFileSync(path.join(dir, 'other.png'), png(1, 1))
  // The folder's time changed: read again.
  const later = new Date(Date.now() + 5000); fs.utimesSync(dir, later, later)
  assert.equal(brand.custom('logo'), true)
  assert.equal(brand.custom('wordmark'), false)
})

test('the name', () => {
  const brand = createBrand({ dir: tmp() })
  assert.equal(brand.setName('  Acme   Code ').name, 'Acme Code')
  assert.equal(brand.info().customName, true)
  assert.throws(() => brand.setName('x'.repeat(41)), { status: 400 })
  assert.throws(() => brand.setName('<b>'), { status: 400 })
  assert.equal(brand.setName('').name, 'Vertex')
})

test('serving: sandboxed, cacheable only by hash, 304, and the root icons only when replaced', () => {
  const brand = createBrand({ dir: tmp() })
  const req = (headers = {}) => ({ method: 'GET', headers })
  const url = (p) => new URL(p, 'http://x')
  assert.equal(brand.serveReplaced(req(), response(), url('/favicon.svg')), false)
  brand.put('favicon', png(32, 32))
  const r = response()
  assert.equal(brand.serveReplaced(req(), r, url('/favicon.ico')), true)
  assert.equal(r.status, 200)
  assert.equal(r.headers['content-type'], 'image/png')
  assert.match(r.headers['content-security-policy'], /sandbox/)
  assert.equal(r.headers['x-content-type-options'], 'nosniff')
  assert.equal(r.headers['cache-control'], 'no-cache')
  // The dark favicon falls back to the replaced light one.
  assert.equal(brand.serveReplaced(req(), response(), url('/favicon-dark.svg')), true)
  const hash = brand.info().images.favicon.url.split('v=')[1]
  const cached = response()
  brand.serve(req(), cached, 'favicon', url(`/__harness/brand/favicon?v=${hash}`))
  assert.match(cached.headers['cache-control'], /immutable/)
  const again = response()
  brand.serve(req({ 'if-none-match': `"${hash}"` }), again, 'favicon', url('/'))
  assert.equal(again.status, 304)
  assert.equal(brand.serve(req(), response(), 'background', url('/')), false)
})

test('the manifest takes the name and the app icon', () => {
  const brand = createBrand({ dir: tmp() })
  const text = fs.readFileSync(new URL('../vertex-brand/brand/manifest.webmanifest', import.meta.url), 'utf8')
  assert.deepEqual(JSON.parse(brand.manifest(text)), JSON.parse(text))
  brand.setName('Acme')
  brand.put('icon', png(1024, 1024))
  const out = JSON.parse(brand.manifest(text))
  assert.equal(out.name, 'Acme')
  assert.equal(out.short_name, 'Acme')
  assert.ok(out.icons.every((icon) => icon.src.startsWith('/__harness/brand/icon?v=') && icon.sizes === '1024x1024'))
  assert.ok(out.icons.some((icon) => icon.purpose === 'maskable'))
  assert.ok(out.shortcuts.every((s) => s.icons[0].src.startsWith('/__harness/brand/icon')))
  assert.equal(out.share_target.action, '/__harness/share')
})
