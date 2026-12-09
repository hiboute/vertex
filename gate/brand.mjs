// The server's brand: the images and the name people see, which an admin can
// replace (Settings > Brand, the harness-account bundle) without rebuilding
// the image.
//
// Each image has a slot. A slot shows, in this order: the file an admin put in
// the brand folder (`<slot>.<svg|png|jpg|webp|ico>`, by upload or by hand),
// then Vertex's own file from vertex-brand/brand/. Some slots have no default
// (the sign-in background) and show nothing until one is set; a `-dark` slot
// without its own file shows its light slot.
//
// The brand folder is VERTEX_BRAND_DIR (default /data/brand). The gate writes
// it as root with 0755 folders and 0644 files, so each person's dsh (another
// Linux user) can read the name for the agent's identity line
// (vertex-brand/index.js). A file copied in by hand is picked up on the next
// request: the folder is read again whenever its modification time changes.
//
// Addresses (answered without a sign-in, they are only pictures and a name):
//   GET /__harness/api/brand          the name and, per slot, its address and whether it is custom
//   GET /__harness/brand/<slot>       the slot's picture (`?v=<hash>` makes it cacheable)
// For admins (same origin, `x-harness: 1`; gate.mjs checks the role):
//   PUT    /__harness/api/brand/<slot>   the body is the picture
//   DELETE /__harness/api/brand/<slot>   back to Vertex's own picture
//   POST   /__harness/api/brand          {name?, colors?, fonts?}: what it names changes ('' for Vertex's)
//
// Colors and fonts: four colors (accent and primary, each with a dark-mode
// version) and two font lists (text, code), plus up to two font files of the
// admin's (`font`, `font-bold`, shown as the family "Vertex Brand"). `info().css`
// is the stylesheet that applies them over dsh's tokens (vertex-brand puts it
// in the page); the gate's own pages take the same values.

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const DEFAULT_NAME = 'Vertex'
export const NAME_MAX = 40
const DEFAULTS = new URL('../vertex-brand/brand/', import.meta.url)

const SVG = 'image/svg+xml'
const PNG = 'image/png'
const JPEG = 'image/jpeg'
const WEBP = 'image/webp'
const ICO = 'image/x-icon'
const WOFF2 = 'font/woff2'
const WOFF = 'font/woff'
const TTF = 'font/ttf'
const OTF = 'font/otf'
const FONTS = [WOFF2, WOFF, TTF, OTF]
const EXT = { [SVG]: 'svg', [PNG]: 'png', [JPEG]: 'jpg', [WEBP]: 'webp', [ICO]: 'ico', [WOFF2]: 'woff2', [WOFF]: 'woff', [TTF]: 'ttf', [OTF]: 'otf' }
const TYPE_OF_EXT = { svg: SVG, png: PNG, jpg: JPEG, jpeg: JPEG, webp: WEBP, ico: ICO, woff2: WOFF2, woff: WOFF, ttf: TTF, otf: OTF }

/** The colors an admin may set: dsh tokens each one replaces (body, and body[data-ds-dark-theme] for the dark ones). */
export const COLORS = {
  accent: { label: 'Accent', hint: 'Links, focus rings, info buttons and highlights.' },
  accentDark: { label: 'Accent, dark mode', hint: 'Leave empty to use the accent.' },
  primary: { label: 'Primary', hint: 'Main buttons and the brand text. Black in Vertex\'s light mode.' },
  primaryDark: { label: 'Primary, dark mode', hint: 'Leave empty for Vertex\'s (near white).' },
}
/** The font lists an admin may set: comma-separated family names, before dsh's own stack. */
export const FONT_LISTS = {
  text: { label: 'Text font', hint: 'Interface and chat text. A font everyone has installed, or the font file uploaded below.' },
  code: { label: 'Code font', hint: 'Code blocks and the terminal.' },
}
/** The family name of the admin's uploaded font files. */
export const FONT_FAMILY = 'Vertex Brand'
const HEX = /^#[0-9a-f]{6}$/i
const FONT_NAME = /^[\p{L}\p{N} _.-]{1,60}$/u
const TEXT_STACK = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', Roboto, 'Helvetica Neue', Helvetica, Arial, sans-serif"
const CODE_STACK = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace"
const GENERIC = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded'])

/** A font list as the admin typed it, checked: names of letters, digits, spaces, dots, dashes. */
export function fontList(value) {
  const names = String(value ?? '').split(',').map((name) => name.replace(/["']/g, '').trim()).filter(Boolean)
  if (names.length > 6) throw Object.assign(new Error('Six fonts at most'), { status: 400 })
  for (const name of names) if (!FONT_NAME.test(name)) throw Object.assign(new Error(`"${name.slice(0, 60)}" is not a font name`), { status: 400 })
  return names.join(', ')
}
/** Black or white, whichever reads better on a #rrggbb color (WCAG relative luminance). */
export function onColor(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#0f1115' : '#ffffff'
}
const cssFonts = (list) => list.split(',').map((name) => name.trim()).filter(Boolean).map((name) => GENERIC.has(name) ? name : `"${name}"`).join(', ')

/**
 * The slots, in the order Settings shows them. `types`: what an upload may be;
 * `max`: its size in bytes; `fallback`: the slot shown when this one has no
 * file of its own; `file`: Vertex's own picture in vertex-brand/brand/.
 */
export const SLOTS = {
  mark: { label: 'Logo mark', hint: 'Top of the sidebar and above "New session". Square or wide, SVG or PNG.', types: [SVG, PNG, WEBP], max: 1 << 20, file: 'mark.svg' },
  'mark-dark': { label: 'Logo mark, dark mode', hint: 'Leave empty to use the logo mark.', types: [SVG, PNG, WEBP], max: 1 << 20, fallback: 'mark' },
  wordmark: { label: 'Name in the sidebar', hint: 'Next to the logo mark. A wide picture about 5 times as wide as it is high.', types: [SVG, PNG, WEBP], max: 1 << 20, file: 'wordmark.svg' },
  'wordmark-dark': { label: 'Name in the sidebar, dark mode', hint: 'Leave empty to use the light one.', types: [SVG, PNG, WEBP], max: 1 << 20, fallback: 'wordmark' },
  logo: { label: 'Sign-in logo', hint: 'Above "Sign in" on the sign-in page.', types: [SVG, PNG, WEBP], max: 1 << 20, file: 'logo.svg' },
  'logo-dark': { label: 'Sign-in logo, dark mode', hint: 'Leave empty to use the light one.', types: [SVG, PNG, WEBP], max: 1 << 20, fallback: 'logo' },
  background: { label: 'Sign-in background', hint: 'Fills the sign-in page behind the card. JPEG, PNG or WebP, 5 MB at most.', types: [JPEG, PNG, WEBP], max: 5 << 20 },
  favicon: { label: 'Browser tab icon', hint: 'The favicon. SVG, PNG or ICO.', types: [SVG, PNG, ICO], max: 512 << 10, file: 'favicon.svg' },
  'favicon-dark': { label: 'Browser tab icon, dark mode', hint: 'Leave empty to use the light one.', types: [SVG, PNG, ICO], max: 512 << 10, file: 'favicon-dark.svg', fallback: 'favicon' },
  icon: { label: 'App icon', hint: 'Home screen and installed app. A square PNG, 512 x 512 or larger.', types: [PNG], max: 2 << 20, file: 'icon-512.png' },
  font: { label: 'Font file', hint: 'Regular weight, or a variable font. WOFF2, WOFF, TTF or OTF, 2 MB at most.', types: FONTS, max: 2 << 20, font: true },
  'font-bold': { label: 'Font file, bold', hint: 'Optional. Leave empty when the font file above is a variable font.', types: FONTS, max: 2 << 20, font: true },
}

/**
 * What a picture is, from its first bytes (never from what the browser says).
 * @param {Buffer} body
 * @returns {string|null} its content type, or null when it is none of ours.
 */
export function sniff(body) {
  if (body.length >= 8 && body.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return PNG
  if (body.length >= 3 && body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff) return JPEG
  if (body.length >= 12 && body.toString('latin1', 0, 4) === 'RIFF' && body.toString('latin1', 8, 12) === 'WEBP') return WEBP
  if (body.length >= 4 && body[0] === 0 && body[1] === 0 && body[2] === 1 && body[3] === 0) return ICO
  if (body.length >= 4 && body.toString('latin1', 0, 4) === 'wOF2') return WOFF2
  if (body.length >= 4 && body.toString('latin1', 0, 4) === 'wOFF') return WOFF
  if (body.length >= 4 && body.toString('latin1', 0, 4) === 'OTTO') return OTF
  if (body.length >= 4 && (body.readUInt32BE(0) === 0x00010000 || body.toString('latin1', 0, 4) === 'true')) return TTF
  const head = body.subarray(0, 4096).toString('utf8').replace(/^﻿/, '')
  if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*|<!DOCTYPE[^>]*>\s*)*<svg[\s>]/i.test(head)) return SVG
  return null
}

/**
 * Why an SVG is refused, or null. A picture shown with <img> never runs
 * script, but the same file opened at its own address would: anything that
 * runs or loads something is refused (and the file is served sandboxed too).
 * @param {string} text
 * @returns {string|null}
 */
export function svgProblem(text) {
  if (/<script[\s>]/i.test(text)) return 'it has a script'
  if (/<foreignObject[\s>]/i.test(text)) return 'it has embedded HTML'
  if (/\son[a-z]+\s*=/i.test(text)) return 'it has event handlers'
  if (/javascript:/i.test(text)) return 'it has a javascript: link'
  if (/(?:href|src)\s*=\s*["']\s*(?:https?:)?\/\//i.test(text)) return 'it loads something from another site'
  if (/<!ENTITY/i.test(text)) return 'it declares entities'
  return null
}

/** Width and height of a PNG (its IHDR), or null. */
export function pngSize(body) {
  if (body.length < 24 || body.toString('latin1', 12, 16) !== 'IHDR') return null
  return { width: body.readUInt32BE(16), height: body.readUInt32BE(20) }
}

const fail = (status, message) => Object.assign(new Error(message), { status })
const hashOf = (body) => crypto.createHash('sha1').update(body).digest('base64url').slice(0, 12)

/**
 * The brand store.
 * @param {{dir?: string, defaultsDir?: string|URL, log?: (...a: unknown[]) => void}} [options]
 */
export function createBrand({ dir = process.env.VERTEX_BRAND_DIR || '/data/brand', defaultsDir = DEFAULTS, log = () => {} } = {}) {
  const defaults = new Map()
  for (const [slot, def] of Object.entries(SLOTS)) {
    if (!def.file) continue
    const body = fs.readFileSync(new URL(def.file, defaultsDir))
    defaults.set(slot, { body, type: TYPE_OF_EXT[def.file.split('.').pop()], hash: hashOf(body), custom: false })
  }
  let seen = null
  let state = { name: '', colors: {}, fonts: {}, files: new Map() }

  function ensureDir() {
    fs.mkdirSync(dir, { recursive: true, mode: 0o755 })
    try { fs.chmodSync(dir, 0o755) } catch (e) { log(`brand: could not open ${dir} for reading: ${e.message}`) }
  }

  /** Read the folder again when it changed (an upload, or a file copied in by hand). */
  function load() {
    let names = []
    try { names = fs.readdirSync(dir).sort() } catch { /* no folder yet: everything is Vertex's own */ }
    // Each file's size and time count, so a file overwritten in place is read again too.
    const key = names.map((file) => {
      try { const st = fs.statSync(path.join(dir, file)); return `${file}:${st.mtimeMs}:${st.size}` } catch { return file }
    }).join('|')
    if (key === seen) return state
    seen = key
    const files = new Map()
    for (const file of names) {
      const m = /^([a-z-]+)\.([a-z0-9]+)$/.exec(file)
      if (!m || !Object.hasOwn(SLOTS, m[1]) || !TYPE_OF_EXT[m[2]]) continue
      try {
        const body = fs.readFileSync(path.join(dir, file))
        const type = sniff(body)
        if (!type || !SLOTS[m[1]].types.includes(type)) { log(`brand: ${file} is not a picture this slot takes, left out`); continue }
        if (type === SVG && svgProblem(body.toString('utf8'))) { log(`brand: ${file} refused: ${svgProblem(body.toString('utf8'))}`); continue }
        files.set(m[1], { body, type, hash: hashOf(body), custom: true, file })
      } catch (e) { log(`brand: could not read ${file}: ${e.message}`) }
    }
    let saved = {}
    try { saved = JSON.parse(fs.readFileSync(path.join(dir, 'brand.json'), 'utf8')) ?? {} } catch { /* nothing set */ }
    const name = typeof saved.name === 'string' && !/[<>]/.test(saved.name) ? saved.name.trim().slice(0, NAME_MAX) : ''
    // A value written by hand that does not pass is left out, as a refused file is.
    const colors = {}
    for (const key of Object.keys(COLORS)) if (typeof saved.colors?.[key] === 'string' && HEX.test(saved.colors[key])) colors[key] = saved.colors[key].toLowerCase()
    const fonts = {}
    for (const key of Object.keys(FONT_LISTS)) { try { const list = fontList(saved.fonts?.[key]); if (list) fonts[key] = list } catch (e) { log(`brand: font list ${key} left out: ${e.message}`) } }
    state = { name, colors, fonts, files }
    return state
  }

  /** The picture a slot shows: its own file, its fallback's, or Vertex's. */
  function picture(slot) {
    const { files } = load()
    if (files.has(slot)) return files.get(slot)
    const def = SLOTS[slot]
    if (def?.fallback && files.has(def.fallback)) return files.get(def.fallback)
    if (defaults.has(slot)) return defaults.get(slot)
    if (def?.fallback) return picture(def.fallback)
    return null
  }

  /** The product name: the admin's, else Vertex. */
  const name = () => load().name || DEFAULT_NAME

  /** What GET /__harness/api/brand answers. */
  function info() {
    const { files } = load()
    const images = {}
    for (const [slot, def] of Object.entries(SLOTS)) {
      const shown = picture(slot)
      images[slot] = {
        label: def.label, hint: def.hint, accept: def.types, max: def.max,
        custom: files.has(slot),
        url: shown ? `/__harness/brand/${slot}?v=${shown.hash}` : null,
        type: shown?.type ?? null,
      }
    }
    const { colors, fonts } = load()
    return {
      name: name(), customName: Boolean(load().name), defaultName: DEFAULT_NAME, images,
      colors: Object.fromEntries(Object.entries(COLORS).map(([key, def]) => [key, { ...def, value: colors[key] ?? '' }])),
      fonts: Object.fromEntries(Object.entries(FONT_LISTS).map(([key, def]) => [key, { ...def, value: fonts[key] ?? '' }])),
      fontFamily: FONT_FAMILY,
      css: css(),
    }
  }

  /** The admin's font files, as @font-face rules of the family "Vertex Brand". */
  function fontFaces() {
    const regular = picture('font'), bold = picture('font-bold')
    const face = (shown, slot, weight) => `@font-face{font-family:"${FONT_FAMILY}";src:url("/__harness/brand/${slot}?v=${shown.hash}") format("${{ [WOFF2]: 'woff2', [WOFF]: 'woff', [TTF]: 'truetype', [OTF]: 'opentype' }[shown.type]}");font-weight:${weight};font-style:normal;font-display:swap}`
    return [regular && face(regular, 'font', bold ? '400' : '100 900'), bold && face(bold, 'font-bold', '700')].filter(Boolean)
  }

  /** The text font list of this brand, before the stack: the uploaded family first, then the admin's names. */
  function textFonts() {
    const { fonts } = load()
    return [picture('font') || picture('font-bold') ? `"${FONT_FAMILY}"` : '', fonts.text ? cssFonts(fonts.text) : ''].filter(Boolean).join(', ')
  }

  /**
   * The stylesheet that puts this brand over dsh's tokens, or '' when nothing
   * is set. The selectors outrank dsh's own (body, body[data-ds-dark-theme],
   * :root), and the font lists replace dsh's built-in stacks only, so a font a
   * person chose in Settings > General still comes first.
   */
  function css() {
    const { colors, fonts } = load()
    const rules = [...fontFaces()]
    const text = textFonts()
    const root = []
    if (text) root.push(`--dsh-font-family-text-default:${text}, ${TEXT_STACK}`, `--dsw-font-family-brand:${text}, ${TEXT_STACK}`)
    if (fonts.code) root.push(`--dsh-font-family-code-default:${cssFonts(fonts.code)}, ${CODE_STACK}`)
    if (root.length) rules.push(`html:root{${root.join(';')}}`)
    // The serif page titles of vertex-look take the brand's text font too.
    if (text) rules.push(`html body{--vertex-look-heading-font:${text}, ${TEXT_STACK}}`)
    const tokens = (accent, primary) => [
      ...(accent ? [`--dsw-alias-state-business-primary:${accent}`, `--dsw-alias-button-info-fill:${accent}`, `--dsw-alias-brand-primary-new-colorprimary-new-color:${accent}`] : []),
      ...(primary ? [`--dsw-alias-brand-primary-invert:${onColor(primary)}`, `--dsw-alias-brand-primary:${primary}`, `--dsw-alias-button-primary-fill:${primary}`, `--dsw-alias-button-primary-hover:color-mix(in srgb, ${primary} 85%, #808080)`, `--dsw-alias-brand-text:${primary}`] : []),
    ]
    const light = tokens(colors.accent, colors.primary)
    const dark = tokens(colors.accentDark || colors.accent, colors.primaryDark)
    if (light.length) rules.push(`html body:not([data-ds-dark-theme]){${light.join(';')}}`)
    if (dark.length) rules.push(`html body[data-ds-dark-theme]{${dark.join(';')}}`)
    return rules.join('\n')
  }

  /** The same brand for the gate's own pages (their --blue, --btn and font). */
  function pageCss() {
    const { colors } = load()
    const rules = [...fontFaces()]
    const text = textFonts()
    const button = (color) => color ? [`--btn:${color}`, `--btnfg:${onColor(color)}`] : []
    const light = [colors.accent && `--blue:${colors.accent}`, ...button(colors.primary)].filter(Boolean)
    const dark = [(colors.accentDark || colors.accent) && `--blue:${colors.accentDark || colors.accent}`, ...button(colors.primaryDark)].filter(Boolean)
    if (light.length) rules.push(`@media not (prefers-color-scheme:dark){:root{${light.join(';')}}}`)
    if (dark.length) rules.push(`@media (prefers-color-scheme:dark){:root{${dark.join(';')}}}`)
    if (text) rules.push(`body{font-family:${text}, ${TEXT_STACK}}`)
    return rules.join('')
  }

  /** Is the slot showing an admin's picture (its own or its fallback's)? */
  const custom = (slot) => Boolean(picture(slot)?.custom)

  function put(slot, body) {
    const def = SLOTS[slot]
    if (!def) throw fail(404, 'No such picture')
    if (!body?.length) throw fail(400, 'The file is empty')
    if (body.length > def.max) throw fail(413, `Too large: ${def.label} takes ${Math.round(def.max / 1024)} KB at most`)
    const type = sniff(body)
    if (!type || !def.types.includes(type)) throw fail(415, `${def.label} takes ${def.types.map((t) => EXT[t].toUpperCase()).join(', ')}`)
    if (type === SVG) {
      const problem = svgProblem(body.toString('utf8'))
      if (problem) throw fail(415, `This SVG is refused: ${problem}`)
    }
    if (slot === 'icon') {
      const size = pngSize(body)
      if (!size || size.width !== size.height || size.width < 512) throw fail(415, 'The app icon must be a square PNG, 512 x 512 or larger')
    }
    ensureDir()
    const file = `${slot}.${EXT[type]}`
    const tmp = path.join(dir, `.${file}.${process.pid}.tmp`)
    fs.writeFileSync(tmp, body, { mode: 0o644 })
    fs.renameSync(tmp, path.join(dir, file))
    for (const ext of new Set(Object.values(EXT))) if (ext !== EXT[type]) fs.rmSync(path.join(dir, `${slot}.${ext}`), { force: true })
    fs.rmSync(path.join(dir, `${slot}.jpeg`), { force: true })
    seen = null
    return info()
  }

  function remove(slot) {
    if (!SLOTS[slot]) throw fail(404, 'No such picture')
    for (const ext of Object.keys(TYPE_OF_EXT)) fs.rmSync(path.join(dir, `${slot}.${ext}`), { force: true })
    seen = null
    return info()
  }

  /**
   * Change the name, colors or fonts. Only the fields given change; '' puts one back to Vertex's.
   * @param {{name?: string, colors?: Record<string, string>, fonts?: Record<string, string>}} change
   */
  function set(change = {}) {
    const now = load()
    const next = { name: now.name, colors: { ...now.colors }, fonts: { ...now.fonts } }
    if (change.name !== undefined) {
      const text = String(change.name ?? '').replace(/\s+/g, ' ').trim()
      if (text.length > NAME_MAX) throw fail(400, `The name takes ${NAME_MAX} characters at most`)
      if (/[<>]/.test(text)) throw fail(400, 'The name cannot hold < or >')
      next.name = text
    }
    for (const [key, value] of Object.entries(change.colors ?? {})) {
      if (!COLORS[key]) throw fail(400, `No color ${key}`)
      const text = String(value ?? '').trim()
      if (text && !HEX.test(text)) throw fail(400, `${COLORS[key].label}: write a color as #rrggbb`)
      if (text) next.colors[key] = text.toLowerCase()
      else delete next.colors[key]
    }
    for (const [key, value] of Object.entries(change.fonts ?? {})) {
      if (!FONT_LISTS[key]) throw fail(400, `No font ${key}`)
      let list
      try { list = fontList(value) } catch (e) { throw fail(400, `${FONT_LISTS[key].label}: ${e.message}`) }
      if (list) next.fonts[key] = list
      else delete next.fonts[key]
    }
    ensureDir()
    const file = path.join(dir, 'brand.json')
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o644 })
    fs.renameSync(tmp, file)
    seen = null
    return info()
  }
  const setName = (value) => set({ name: value })

  /**
   * Answer a picture: never sniffed, never run, cacheable when its hash is asked.
   * @returns {boolean} whether there was one to answer.
   */
  function serve(req, res, slot, url) {
    const shown = SLOTS[slot] ? picture(slot) : null
    if (!shown) return false
    const etag = `"${shown.hash}"`
    const cache = url?.searchParams.get('v') === shown.hash ? 'public, max-age=31536000, immutable' : 'no-cache'
    const headers = { 'content-type': shown.type, 'cache-control': cache, etag, 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" }
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); res.end(); return true }
    res.writeHead(200, { ...headers, 'content-length': shown.body.length })
    res.end(req.method === 'HEAD' ? undefined : shown.body)
    return true
  }

  /**
   * The icon addresses of dsh's page (vertex-brand serves Vertex's own there):
   * answered by the gate, before any sign-in, only when an admin replaced the
   * picture behind them.
   */
  const ROOT_PATHS = {
    '/favicon.svg': 'favicon', '/favicon-dark.svg': 'favicon-dark', '/favicon.ico': 'favicon',
    '/apple-touch-icon.png': 'icon', '/icon-192.png': 'icon', '/icon-512.png': 'icon', '/icon-maskable-512.png': 'icon',
    '/__harness/favicon.svg': 'favicon', '/__harness/favicon-dark.svg': 'favicon-dark',
    '/__harness/apple-touch-icon.png': 'icon', '/__harness/icon.png': 'icon', '/__harness/icon-192.png': 'icon', '/__harness/icon-512.png': 'icon', '/__harness/icon-maskable-512.png': 'icon',
  }
  function serveReplaced(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false
    const slot = ROOT_PATHS[url.pathname]
    if (!slot || !custom(slot)) return false
    return serve(req, res, slot, url)
  }

  /** The installed app's manifest with this brand's name and icon. */
  function manifest(text) {
    const value = JSON.parse(text)
    const product = name()
    if (product !== DEFAULT_NAME) { value.name = product; value.short_name = product }
    const icon = picture('icon')
    if (icon?.custom) {
      const size = pngSize(icon.body)
      const sizes = size ? `${size.width}x${size.height}` : 'any'
      const src = `/__harness/brand/icon?v=${icon.hash}`
      value.icons = [
        ...(custom('favicon') && picture('favicon').type === SVG ? [{ src: `/__harness/brand/favicon?v=${picture('favicon').hash}`, sizes: 'any', type: SVG, purpose: 'any' }] : []),
        { src, sizes, type: PNG, purpose: 'any' },
        { src, sizes, type: PNG, purpose: 'maskable' },
      ]
      for (const shortcut of value.shortcuts ?? []) shortcut.icons = [{ src, sizes, type: PNG }]
    } else if (custom('favicon') && picture('favicon').type === SVG) {
      value.icons = value.icons.map((entry) => entry.type === SVG ? { ...entry, src: `/__harness/brand/favicon?v=${picture('favicon').hash}` } : entry)
    }
    return JSON.stringify(value, null, 2)
  }

  return { info, name, picture, custom, put, remove, set, setName, serve, serveReplaced, manifest, css, pageCss, dir }
}
