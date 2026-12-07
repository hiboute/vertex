import assert from 'node:assert/strict'
import http from 'node:http'
import test from 'node:test'
import { PREFIX, appcastXml, createAppUpdates, parseMeta, pickReleases, versionOf } from './app-updates.mjs'

const SIG = 'a'.repeat(86) + '=='
const meta = (o = {}) => JSON.stringify({ edSignature: SIG, length: 1234, build: '57', minimumSystemVersion: '14.0', ...o })

function release(tag, { prerelease = false, draft = false, withMeta = true, published = '2026-11-27T10:00:00Z', body = '## Changes\n- one' } = {}) {
  const v = tag.replace(/^apps-v/, '')
  const assets = [{ id: `${tag}-dmg`, name: `Vertex-${v}.dmg`, url: `https://api.test/assets/${tag}-dmg`, size: 1234 }, { id: `${tag}-sha`, name: `Vertex-${v}.dmg.sha256`, url: 'https://api.test/x' }]
  if (withMeta) assets.push({ id: `${tag}-meta`, name: `Vertex-${v}.dmg.sparkle.json`, url: `https://api.test/assets/${tag}-meta` })
  return { tag_name: tag, draft, prerelease, body, html_url: `https://github.com/o/r/releases/tag/${tag}`, published_at: published, assets }
}

/** A fake GitHub: releases list, assets by URL, and every request kept. */
function fakeGitHub({ list, assets = {}, status = 200 } = {}) {
  const calls = []
  const fetch = async (url, init) => {
    calls.push({ url, init })
    if (status !== 200) return new Response('no', { status })
    if (url.endsWith('/releases?per_page=50')) return Response.json(list)
    if (url in assets) return new Response(assets[url], { headers: { 'content-length': String(Buffer.byteLength(assets[url])) } })
    return new Response('missing', { status: 404 })
  }
  return { fetch, calls }
}

async function serve(updates, user = { login: 'ada' }) {
  const server = http.createServer((req, res) => updates.handle(req, res, { user, origin: 'https://harness.test' }).then((done) => { if (!done) { res.writeHead(418); res.end() } }))
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}`
  return { base, close: () => new Promise((r) => server.close(r)) }
}

test('only apps-vX.Y.Z tags are app releases (v* tags publish the server image)', () => {
  assert.equal(versionOf('apps-v0.2.0'), '0.2.0')
  assert.equal(versionOf('apps-v0.2.0-rc.1'), '0.2.0-rc.1')
  assert.equal(versionOf('v0.2.0'), null)
  assert.equal(versionOf('apps-v0.2'), null)
  assert.equal(versionOf('apps-v0.2.0/../x'), null)
  assert.equal(versionOf(undefined), null)
})

test('the signature file is checked before it reaches the appcast', () => {
  assert.deepEqual(parseMeta(meta()), { edSignature: SIG, length: 1234, build: '57', minimumSystemVersion: '14.0' })
  assert.equal(parseMeta(meta({ build: 57 })).build, '57')
  assert.equal(parseMeta(meta({ minimumSystemVersion: '14"><x' })).minimumSystemVersion, null)
  assert.equal(parseMeta(meta({ edSignature: 'x"/><evil' })), null)
  assert.equal(parseMeta(meta({ length: -1 })), null)
  assert.equal(parseMeta(meta({ build: '1.2' })), null)
  assert.equal(parseMeta('not json'), null)
})

test('releases: app tags with a DMG and a signature file, no drafts, newest first', () => {
  const got = pickReleases([
    release('apps-v0.1.0', { published: '2026-11-20T00:00:00Z' }),
    release('v9.9.9'),
    release('apps-v0.3.0', { draft: true }),
    release('apps-v0.1.0-rc.1', { withMeta: false }),
    release('apps-v0.2.0-rc.1', { prerelease: true, published: '2026-11-27T00:00:00Z' }),
  ])
  assert.deepEqual(got.map((r) => [r.tag, r.prerelease]), [['apps-v0.2.0-rc.1', true], ['apps-v0.1.0', false]])
})

test('the appcast has Sparkle versions, the beta channel for pre-releases, markdown notes and the relayed download', () => {
  const [beta, stable] = pickReleases([release('apps-v0.2.0-rc.1', { prerelease: true, published: '2026-11-27T00:00:00Z', body: 'fix ]]> here & <b>' }), release('apps-v0.1.0', { published: '2026-11-20T00:00:00Z' })])
  const out = appcastXml([{ release: beta, meta: parseMeta(meta({ build: '60' })) }, { release: stable, meta: parseMeta(meta()) }], 'https://harness.test')
  assert.match(out, /^<\?xml version="1.0" encoding="utf-8"\?>\n<rss version="2.0" xmlns:sparkle="http:\/\/www.andymatuschak.org\/xml-namespaces\/sparkle">/)
  assert.match(out, /<sparkle:version>60<\/sparkle:version>\n\s*<sparkle:shortVersionString>0.2.0-rc.1<\/sparkle:shortVersionString>\n\s*<sparkle:channel>beta<\/sparkle:channel>/)
  assert.equal(out.match(/<sparkle:channel>/g).length, 1, 'the stable release is on the default channel')
  assert.match(out, /<description sparkle:format="markdown"><!\[CDATA\[fix ]]]]><!\[CDATA\[> here & <b>]]><\/description>/)
  assert.match(out, /<enclosure url="https:\/\/harness.test\/__harness\/api\/apps\/mac\/download\/apps-v0.2.0-rc.1" length="1234" type="application\/octet-stream" sparkle:edSignature="a+=="\/>/)
  assert.match(out, /<sparkle:minimumSystemVersion>14.0<\/sparkle:minimumSystemVersion>/)
  assert.match(out, /<pubDate>Fri, 27 Nov 2026 00:00:00 GMT<\/pubDate>/)
})

test('the gate serves the appcast and streams the DMG, reading GitHub with the token it is given', async () => {
  const gh = fakeGitHub({
    list: [release('apps-v0.2.0'), release('apps-v0.1.0-rc.1', { withMeta: false })],
    assets: { 'https://api.test/assets/apps-v0.2.0-meta': meta(), 'https://api.test/assets/apps-v0.2.0-dmg': 'DMG-BYTES' },
  })
  const tokens = []
  const updates = createAppUpdates({ repo: 'o/r', api: 'https://api.test', fetch: gh.fetch, token: async (u) => { tokens.push(u.login); return 'tok' } })
  const s = await serve(updates)
  try {
    const feed = await fetch(`${s.base}${PREFIX}/appcast.xml`)
    assert.equal(feed.status, 200)
    assert.match(feed.headers.get('content-type'), /rss\+xml/)
    const body = await feed.text()
    assert.equal(body.match(/<item>/g).length, 1)
    assert.match(body, /download\/apps-v0.2.0"/)
    const dmg = await fetch(`${s.base}${PREFIX}/download/apps-v0.2.0`)
    assert.equal(dmg.status, 200)
    assert.equal(dmg.headers.get('content-type'), 'application/x-apple-diskimage')
    assert.equal(dmg.headers.get('content-length'), '9')
    assert.equal(dmg.headers.get('location'), null, 'streamed, never redirected')
    assert.equal(await dmg.text(), 'DMG-BYTES')
    assert.equal((await fetch(`${s.base}${PREFIX}/download/apps-v0.1.0-rc.1`)).status, 404, 'a release the appcast does not offer')
    assert.equal((await fetch(`${s.base}${PREFIX}/download/v1.0.0`)).status, 404)
    assert.equal((await fetch(`${s.base}${PREFIX}/download/apps-v0.2.0`, { method: 'POST' })).status, 405)
    assert.equal((await fetch(`${s.base}/__harness/api/other`)).status, 418, 'other paths are left to the gate')
    // GitHub's list is read once per 5 minutes, the signature file once.
    assert.equal(gh.calls.filter((c) => c.url.includes('/releases?')).length, 1)
    assert.equal(gh.calls.filter((c) => c.url.endsWith('-meta')).length, 1)
    for (const c of gh.calls) assert.equal(c.init.headers.authorization, 'Bearer tok')
    assert.equal(gh.calls.find((c) => c.url.endsWith('-dmg')).init.headers.accept, 'application/octet-stream')
    assert.ok(tokens.every((t) => t === 'ada'))
  } finally { await s.close() }
})

test('signed out, no token or a token GitHub refuses: a clear error, no appcast', async () => {
  const off = await serve(createAppUpdates({ fetch: fakeGitHub({ list: [] }).fetch, token: async () => 'tok' }), null)
  try { assert.equal((await fetch(`${off.base}${PREFIX}/appcast.xml`)).status, 401) } finally { await off.close() }

  const none = await serve(createAppUpdates({ fetch: fakeGitHub({ list: [] }).fetch, token: async () => null }))
  try {
    const r = await fetch(`${none.base}${PREFIX}/appcast.xml`)
    assert.equal(r.status, 503)
    assert.match((await r.json()).error, /APP_RELEASES_TOKEN/)
  } finally { await none.close() }

  const refused = await serve(createAppUpdates({ repo: 'o/r', fetch: fakeGitHub({ status: 404 }).fetch, token: async () => 'tok' }))
  try {
    const r = await fetch(`${refused.base}${PREFIX}/appcast.xml`)
    assert.equal(r.status, 502)
    assert.match((await r.json()).error, /cannot read that repository/)
  } finally { await refused.close() }
})
