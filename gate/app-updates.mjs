/**
 * Updates for the Vertex Mac app: the gate relays the app's GitHub Releases
 * (tags apps-vX.Y.Z of APP_RELEASES_REPO, which may be private) to the
 * signed-in app, which cannot read them itself without a GitHub token of its own.
 *
 *   GET /__harness/api/apps/mac/appcast.xml      Sparkle appcast, newest first
 *   GET /__harness/api/apps/mac/download/<tag>   that release's DMG, streamed
 *
 * A release made for the updater attaches, next to
 * Vertex-<version>.dmg, a small Vertex-<version>.dmg.sparkle.json: the DMG's
 * EdDSA signature and length, its build number and minimum macOS. A release
 * without one (made before the updater existed) is not offered. Pre-releases
 * go on Sparkle's "beta" channel, which the app reads only when asked to.
 *
 * GitHub is read with APP_RELEASES_TOKEN when set (a token that can read the
 * repository's contents), otherwise with the signed-in person's own GitHub
 * token, so it works for anyone who can see the repository. The DMG is
 * streamed through the gate, never redirected: the app's request carries its
 * session cookie, which must not follow a redirect to another host.
 */
import { Readable } from 'node:stream'

export const PREFIX = '/__harness/api/apps/mac'
export const TAG_PREFIX = 'apps-v'
const LIST_TTL_MS = 5 * 60_000
const MAX_ITEMS = 15
const MAX_META_BYTES = 4096
const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/

export class UpdatesError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
// CDATA cannot hold "]]>": split it across two sections.
const cdata = (s) => `<![CDATA[${String(s).replace(/]]>/g, ']]]]><![CDATA[>')}]]>`

/** The version of a release tag, or null when it is not an app release. */
export function versionOf(tag) {
  if (typeof tag !== 'string' || !tag.startsWith(TAG_PREFIX)) return null
  const v = tag.slice(TAG_PREFIX.length)
  return VERSION_RE.test(v) ? v : null
}

/** The signature file the workflow attaches, checked: null when unusable. */
export function parseMeta(text) {
  let m
  try { m = JSON.parse(text) } catch { return null }
  if (!m || typeof m !== 'object') return null
  const sig = typeof m.edSignature === 'string' && /^[A-Za-z0-9+/]{40,120}={0,2}$/.test(m.edSignature) ? m.edSignature : null
  const length = Number.isSafeInteger(m.length) && m.length > 0 ? m.length : null
  const build = typeof m.build === 'string' && /^\d{1,9}$/.test(m.build) ? m.build : Number.isSafeInteger(m.build) && m.build > 0 ? String(m.build) : null
  if (!sig || !length || !build) return null
  const os = typeof m.minimumSystemVersion === 'string' && /^\d+(\.\d+){0,2}$/.test(m.minimumSystemVersion) ? m.minimumSystemVersion : null
  return { edSignature: sig, length, build, minimumSystemVersion: os }
}

/**
 * The offered releases from GitHub's list: app tags, not drafts, with a DMG
 * and its signature file, newest first.
 */
export function pickReleases(list) {
  const out = []
  for (const r of Array.isArray(list) ? list : []) {
    const version = versionOf(r?.tag_name)
    if (!version || r.draft) continue
    const assets = Array.isArray(r.assets) ? r.assets : []
    const dmg = assets.find((a) => a?.name === `Vertex-${version}.dmg`)
    const meta = assets.find((a) => a?.name === `Vertex-${version}.dmg.sparkle.json`)
    if (!dmg || !meta) continue
    out.push({ tag: r.tag_name, version, prerelease: Boolean(r.prerelease), notes: typeof r.body === 'string' ? r.body : '', url: r.html_url, published: r.published_at || r.created_at, dmg, meta })
  }
  return out.sort((a, b) => Date.parse(b.published || 0) - Date.parse(a.published || 0))
}

/** The appcast for the releases that have their signature file read. */
export function appcastXml(items, origin) {
  const entries = items.map(({ release: r, meta: m }) => [
    '    <item>',
    `      <title>Vertex ${xml(r.version)}</title>`,
    r.published ? `      <pubDate>${xml(new Date(r.published).toUTCString())}</pubDate>` : null,
    `      <sparkle:version>${xml(m.build)}</sparkle:version>`,
    `      <sparkle:shortVersionString>${xml(r.version)}</sparkle:shortVersionString>`,
    r.prerelease ? '      <sparkle:channel>beta</sparkle:channel>' : null,
    m.minimumSystemVersion ? `      <sparkle:minimumSystemVersion>${xml(m.minimumSystemVersion)}</sparkle:minimumSystemVersion>` : null,
    r.notes.trim() ? `      <description sparkle:format="markdown">${cdata(r.notes.trim())}</description>` : null,
    `      <enclosure url="${xml(`${origin}${PREFIX}/download/${encodeURIComponent(r.tag)}`)}" length="${m.length}" type="application/octet-stream" sparkle:edSignature="${xml(m.edSignature)}"/>`,
    '    </item>',
  ].filter(Boolean).join('\n'))
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">',
    '  <channel>',
    '    <title>Vertex for Mac</title>',
    ...entries,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n')
}

/**
 * @param opts.repo     "owner/name" of the repository with the releases
 * @param opts.token    (user) => GitHub token to read it with, or null
 * @param opts.api      GitHub API base
 * @param opts.fetch    fetch, for tests
 * @param opts.now      clock, for tests
 */
export function createAppUpdates({ repo = 'hiboute/vertex', token, api = 'https://api.github.com', fetch: fetchImpl = globalThis.fetch, now = Date.now, log = () => {} } = {}) {
  let listed = null // {at, key, releases}
  const metas = new Map() // asset id -> meta (or null when unusable)

  async function gh(user, pathOrUrl, accept = 'application/vnd.github+json') {
    const t = await token(user)
    if (!t) throw new UpdatesError(503, 'No GitHub token can read the app releases: sign in with GitHub again, or set APP_RELEASES_TOKEN.')
    const url = pathOrUrl.startsWith('https://') ? pathOrUrl : `${api}${pathOrUrl}`
    // fetch drops the Authorization header on a redirect to another host
    // (GitHub sends asset downloads to a signed storage address).
    const res = await fetchImpl(url, { headers: { accept, authorization: `Bearer ${t}`, 'x-github-api-version': '2022-11-28', 'user-agent': 'vertex-harness-gate' }, redirect: 'follow', signal: AbortSignal.timeout(accept === 'application/octet-stream' ? 10 * 60_000 : 20_000) })
    if (res.ok) return res
    await res.body?.cancel?.()
    if (res.status === 401 || res.status === 403 || res.status === 404) throw new UpdatesError(502, `GitHub refused to show the releases of ${repo} (HTTP ${res.status}): the token cannot read that repository.`)
    throw new UpdatesError(502, `GitHub answered HTTP ${res.status} for the releases of ${repo}.`)
  }

  async function releases(user) {
    const key = user?.login ?? ''
    if (listed && listed.key === key && now() - listed.at < LIST_TTL_MS) return listed.releases
    const res = await gh(user, `/repos/${repo}/releases?per_page=50`)
    const list = pickReleases(await res.json()).slice(0, MAX_ITEMS)
    listed = { at: now(), key, releases: list }
    return list
  }

  async function metaOf(user, release) {
    const id = release.meta.id
    if (metas.has(id)) return metas.get(id)
    const res = await gh(user, release.meta.url, 'application/octet-stream')
    const text = Buffer.from(await res.arrayBuffer()).subarray(0, MAX_META_BYTES).toString('utf8')
    const meta = parseMeta(text)
    if (!meta) log(`app updates: ${release.meta.name} is not a usable signature file`)
    metas.set(id, meta)
    return meta
  }

  async function appcast(user, origin) {
    const items = []
    for (const release of await releases(user)) {
      const meta = await metaOf(user, release)
      if (meta) items.push({ release, meta })
    }
    return appcastXml(items, origin)
  }

  async function download(user, tag, res) {
    const release = (await releases(user)).find((r) => r.tag === tag)
    if (!release) throw new UpdatesError(404, `No app release ${tag}.`)
    const up = await gh(user, release.dmg.url, 'application/octet-stream')
    const headers = { 'content-type': 'application/x-apple-diskimage', 'content-disposition': `attachment; filename="${release.dmg.name}"`, 'cache-control': 'no-store' }
    const length = up.headers.get('content-length') ?? (Number.isSafeInteger(release.dmg.size) ? String(release.dmg.size) : null)
    if (length) headers['content-length'] = length
    res.writeHead(200, headers)
    await new Promise((resolve, reject) => {
      const body = Readable.fromWeb(up.body)
      body.on('error', (e) => { res.destroy(e); reject(e) })
      res.on('close', () => { body.destroy(); resolve() })
      body.pipe(res)
    })
  }

  /** Answers this module's routes; false for any other path. */
  async function handle(req, res, { user, origin }) {
    const url = new URL(req.url, 'http://x')
    const p = url.pathname
    if (p !== PREFIX && !p.startsWith(`${PREFIX}/`)) return false
    const send = (status, body, type) => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body) }
    const fail = (e) => {
      if (!(e instanceof UpdatesError)) { log(`app updates: ${e.stack || e.message}`); e = new UpdatesError(502, 'The app releases could not be read.') }
      if (res.headersSent) return res.destroy()
      send(e.status, JSON.stringify({ error: e.message }), 'application/json')
    }
    if (req.method !== 'GET') { send(405, JSON.stringify({ error: 'method not allowed' }), 'application/json'); return true }
    if (!user) { send(401, JSON.stringify({ error: 'signed out' }), 'application/json'); return true }
    try {
      if (p === `${PREFIX}/appcast.xml`) send(200, await appcast(user, origin), 'application/rss+xml; charset=utf-8')
      else if (p.startsWith(`${PREFIX}/download/`)) {
        let tag
        try { tag = decodeURIComponent(p.slice(`${PREFIX}/download/`.length)) } catch { tag = '' }
        if (!versionOf(tag)) throw new UpdatesError(404, 'Not an app release.')
        await download(user, tag, res)
      } else send(404, JSON.stringify({ error: 'not found' }), 'application/json')
    } catch (e) { fail(e) }
    return true
  }

  return { handle, appcast, releases }
}
