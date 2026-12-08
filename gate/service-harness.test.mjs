// What a plugin's own program answers beside /api/<bundle> (gate/declared-gate.mjs): addresses of the
// harness's own, /__harness/api/<id> and /__harness/setup/<id>, with pages that run no script, and
// addresses anyone may call without sign-in. The block is checked and said in sentences, then a
// plugin folder is loaded as the gate loads it, in front of a stand-in program (a real process) that
// verifies the gate's word with the kit.

import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { CORE_HARNESS, blockHash, describeBlock, validateBlock } from './declared-gate.mjs'
import { loadPlugins, readManifest } from './plugins.mjs'
import { createServices } from './services.mjs'

const KIT_ATTEST = fileURLToPath(new URL('../kit/attest.js', import.meta.url))
const ORIGIN = 'https://harness.example'
const SECRET = 'webhook-secret-of-the-test'
const OWN = { declaredEnv: ['FORGE_URL'], bundles: ['forge-panel'], id: 'forge' }
const BLOCK = () => ({
  schema: 1, mount: '/__forge', audience: 'admins',
  service: { name: 'Forge worker', entry: 'service.mjs', env: [] },
  proxy: [
    { at: '/__harness/api/forge', name: 'Forge worker', target: { service: true }, attest: { claims: ['login', 'role'] }, maxBody: 64, idleTimeout: 0 },
    { at: '/__harness/setup/forge', html: true, forms: ['https://github.com'], name: 'Forge setup', target: { service: true }, attest: { claims: ['login', 'role'] }, maxBody: 64, idleTimeout: 0 },
  ],
  public: [{ path: '/hook', methods: ['POST'], headers: ['x-hub-signature-256', 'x-github-event', 'x-github-delivery'], maxBody: 256, concurrent: 2, bodyTimeout: 1 }],
})
const change = (edit) => { const b = BLOCK(); edit(b); return b }

test('a block may answer addresses of the harness under its own id, pages among them, and addresses anyone may call', () => {
  const spec = validateBlock(BLOCK(), OWN)
  assert.deepEqual(spec.proxy.map((p) => [p.at, p.html, p.forms, p.except]), [['/__harness/api/forge', undefined, undefined, []], ['/__harness/setup/forge', true, ['https://github.com'], []]])
  // Each new key is in the checked block only when written.
  assert.equal('html' in spec.proxy[0], false)
  assert.equal('forms' in spec.proxy[0], false)
  assert.deepEqual(spec.public, [{ path: '/hook', methods: ['POST'], headers: ['x-hub-signature-256', 'x-github-event', 'x-github-delivery'], maxBody: 256, concurrent: 2, bodyTimeout: 1 }])
  const plain = validateBlock(change((b) => { delete b.public; delete b.mount }), OWN)
  assert.equal('public' in plain, false)
  // A page without a site to post to; a public address with nothing passed on, for GET too.
  assert.equal('forms' in validateBlock(change((b) => { delete b.proxy[1].forms }), OWN).proxy[1], false)
  assert.deepEqual(validateBlock(change((b) => { b.public[0] = { path: '/ping', methods: ['GET', 'POST'], maxBody: 1, concurrent: 32, bodyTimeout: 30 } }), OWN).public[0].headers, [])
  // A program with a public address alone has a way in: no proxy is needed.
  assert.equal(validateBlock(change((b) => { b.proxy = [] }), OWN).proxy.length, 0)
  // One of its own switches may refuse its addresses under /__harness, as it may its mount.
  assert.deepEqual(validateBlock(change((b) => { b.switches = [{ id: 'forge', name: 'Forge', routes: ['/__harness/api/forge', '/__harness/setup/forge/done', '/__forge'] }] }), OWN).switches[0].routes.length, 3)
  // The hash is of the block as written: any of these keys changed is another block to approve.
  assert.notEqual(blockHash(BLOCK()), blockHash(change((b) => { b.proxy[1].forms = ['https://github.com', 'https://example.com'] })))
  assert.notEqual(blockHash(BLOCK()), blockHash(change((b) => { b.public[0].headers.pop() })))
  assert.notEqual(blockHash(BLOCK()), blockHash(change((b) => { delete b.proxy[1].html; delete b.proxy[1].forms })))
})

test('every way the addresses of the harness and the public ones can be wrong is refused with a sentence', () => {
  const refused = [
    // Under /__harness: the plugin's own id, under api or setup, and nothing else.
    ...['/__harness/api/steel', '/__harness/setup/other'].map((at) => [(b) => { b.proxy[0].at = at }, /^proxy 1\.at is \/__harness\/(?:api\/steel|setup\/other), which is not this plugin's: under \/__harness it may only answer \/__harness\/api\/forge and \/__harness\/setup\/forge$/]),
    ...['/__harness', '/__harness/', '/__harness/api', '/__harness/api/', '/__harness/api/forge/', '/__harness/api/forge/state', '/__harness/login', '/__harness/forge', '/__harness/plugins/forge', '/__harness/api/Forge', '/__harness/api/forge?x=1', '/__harness/api/../forge', '/__harness/api/%66orge', '/__HARNESS/api/forge', '//__harness/api/forge', '/__harness//api/forge'].map((at) => [(b) => { b.proxy[0].at = at }, /^proxy 1\.at must be \/api\/ and the name of one of the plugin's own bundles, like \/api\/steel-browser, or \/__harness\/api\/forge or \/__harness\/setup\/forge$/]),
    [(b) => { b.proxy[0].at = '/__harness/setup/forge' }, /^proxy 2\.at is \/__harness\/setup\/forge, which another entry already answers$/],
    [(b) => { b.proxy[0].except = ['/x'] }, /^proxy 1\.except goes with an address under \/api\/: nothing under \/__harness is a person's dsh's$/],
    [(b) => { delete b.proxy[0].attest }, /^proxy 1 sends requests to the plugin's own program: it needs "attest"/],
    [(b) => { delete b.proxy[0].maxBody }, /^proxy 1\.maxBody must be a whole number of bytes from 1 to 1048576/],
    [(b) => { b.proxy[0].target = { env: 'FORGE_URL' }; b.requires = ['FORGE_URL'] }, /^proxy 1\.at goes with a target that is the plugin's own program/],
    // Pages, and where their forms may post.
    ...[false, 1, 'yes', null].map((html) => [(b) => { b.proxy[1].html = html }, /^proxy 2\.html can only be true$/]),
    [(b) => { b.proxy[0].forms = ['https://github.com'] }, /^proxy 1\.forms goes with "html": true: where a form of the program's pages may post$/],
    ...[[], 'https://github.com', ['https://a.example', 'https://b.example', 'https://c.example', 'https://d.example', 'https://e.example']].map((forms) => [(b) => { b.proxy[1].forms = forms }, /^proxy 2\.forms must be a list of 1 to 4 addresses$/]),
    ...['http://github.com', 'https://github.com/', 'https://github.com/settings', 'https://GitHub.com', 'https://user@github.com', 'https://github.com?x=1', 'https://github.com#x', 'https://github.com:443', 'https://*.github.com', '//github.com', 'github.com', 'https://', 7, null, "https://github.com 'unsafe-inline'", 'https://github.com; script-src *'].map((origin) => [(b) => { b.proxy[1].forms = [origin] }, /^proxy 2\.forms must list https sites by their address alone, like https:\/\/github\.com \(no path, no "\/" at the end, lowercase\), or the word "github" for the GitHub of the harness$/]),
    [(b) => { b.proxy[1].forms = ['https://github.com', 'https://github.com'] }, /^proxy 2\.forms names an address twice$/],
    // Neither key anywhere but on an address of the harness.
    [(b) => { b.proxy.push({ at: '/api/forge-panel', html: true, name: 'x', target: { service: true }, attest: { claims: ['role'] }, maxBody: 1 }) }, /^proxy 3\.html goes with an address of the harness's own: "at": \/__harness\/api\/<the plugin's id> or \/__harness\/setup\/<the plugin's id>$/],
    [(b) => { b.proxy.push({ path: '/x', forms: ['https://github.com'], name: 'x', target: { service: true }, attest: { claims: ['role'] }, maxBody: 1 }) }, /^proxy 3\.forms goes with an address of the harness's own/],
    // A switch may refuse the block's own addresses under /__harness, and no other there.
    [(b) => { b.switches = [{ id: 'forge', name: 'Forge', routes: ['/__harness/api/users'] }] }, /^switch 1\.routes may only name the mount \/__forge and addresses under \/api\/, not \/__harness\/api\/users$/],
    // Public addresses: under a mount, to a program, one plain path each.
    [(b) => { delete b.mount }, /^"public" needs a "mount": the address its paths are under$/],
    [(b) => { delete b.service; b.proxy = []; b.links = [{ key: 'forge', target: { url: 'https://forge.example' } }] }, /^"public" sends what anyone may call to the plugin's own program, which the block does not declare \("service"\)$/],
    [(b) => { b.public = {} }, /^"public" must be a list of at most 4$/],
    [(b) => { b.public = [1, 2, 3, 4, 5].map((n) => ({ ...b.public[0], path: `/hook${n}` })) }, /^"public" must be a list of at most 4$/],
    [(b) => { b.public[0].name = 'Hook' }, /^public 1 has a key this harness does not know: "name"$/],
    [(b) => { b.public[0].path = '/' }, /^public 1\.path must be a plain path below the mount, like \/hook: not the mount itself$/],
    ...[undefined, 'hook', '/hook/', '/hook?x=1', '/../hook', '/hook/..', '/%68ook', '/a//b', '/__forge/hook'].map((p) => [(b) => { b.public[0].path = p }, /^public 1\.path must be "\/" or a plain path like \/api, below the mount$/]),
    [(b) => { b.public.push({ ...b.public[0] }) }, /^public 2\.path is \/hook, which another entry already answers$/],
    [(b) => { b.static = [{ path: '/hook', name: 'Files', dir: 'web' }] }, /^public 1\.path is \/hook, which another entry already answers$/],
    ...[undefined, [], 'POST', ['PUT'], ['POST', 'DELETE'], ['post'], ['HEAD'], ['POST', 'POST']].map((methods) => [(b) => { b.public[0].methods = methods }, /^public 1\.methods must list what may be asked, among POST and GET, each once$/]),
    [(b) => { b.public[0].headers = 'x-a' }, /^public 1\.headers must be a list of at most 8$/],
    [(b) => { b.public[0].headers = Array.from({ length: 9 }, (_, i) => `x-a${i}`) }, /^public 1\.headers must be a list of at most 8$/],
    ...['X-Hub-Signature-256', 'x hub', 'x_hub', '', '-x', 'x-hub:1', 'x-hub\r\nhost', 7, `x-${'a'.repeat(64)}`].map((name) => [(b) => { b.public[0].headers = [name] }, /^public 1\.headers must list plain lowercase header names, like x-hub-signature-256$/]),
    ...['cookie', 'authorization', 'host', 'x-harness', 'x-harness-verified-email', 'x-vertex-attest', 'x-vertex-anything', 'cf-access-jwt-assertion', 'cf-connecting-ip', 'proxy-authorization', 'x-forwarded-for', 'set-cookie', 'connection', 'transfer-encoding', 'content-length', 'upgrade', 'origin', 'sec-fetch-site'].map((name) => [(b) => { b.public[0].headers = [name] }, new RegExp(`^public 1\\.headers cannot pass on ${name}: a public address is given no cookie, sign-in or header of the harness, and a few plain ones by itself$`)]),
    [(b) => { b.public[0].headers = ['x-a', 'x-a'] }, /^public 1\.headers names a header twice$/],
    ...[undefined, 0, -1, 1.5, '1024', 1048577].map((maxBody) => [(b) => { b.public[0].maxBody = maxBody }, /^public 1\.maxBody must be a whole number of bytes from 1 to 1048576$/]),
    ...[undefined, 0, 33, 1.5, '8'].map((n) => [(b) => { b.public[0].concurrent = n }, /^public 1\.concurrent must be a whole number from 1 to 32: how many bodies are read at once$/]),
    ...[undefined, 0, 31, 0.5, '10'].map((n) => [(b) => { b.public[0].bodyTimeout = n }, /^public 1\.bodyTimeout must be a whole number of seconds from 1 to 30$/]),
  ]
  for (const [edit, why] of refused) assert.throws(() => validateBlock(change(edit), OWN), (e) => why.test(e.message), `${edit}\n${why}`)
  // The names the gate answers itself are never a plugin's, whatever its id.
  for (const [kind, names] of Object.entries(CORE_HARNESS)) {
    for (const name of names) {
      const block = { schema: 1, audience: 'admins', service: { name: 'X', entry: 'service.mjs', env: [] }, proxy: [{ at: `/__harness/${kind}/${name}`, name: 'X', target: { service: true }, attest: { claims: ['role'] }, maxBody: 1 }] }
      assert.throws(() => validateBlock(block, { id: name }), (e) => e.message === `proxy 1.at cannot be /__harness/${kind}/${name}, an address of the harness itself`, name)
      assert.throws(() => validateBlock(block), (e) => e.message === `proxy 1.at cannot be /__harness/${kind}/${name}, an address of the harness itself`, name)
    }
  }
})

// The workbench plugin's page (hiboute/vertex-plugins) calls the gate's own addresses too (rooms, shares,
// push...): they are the gate's, so they are found here.
test('the names under /__harness/api/ and /__harness/setup/ that are the core\'s cover what the gate answers itself', () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const sources = ['gate.mjs', ...fs.readdirSync(path.join(root, 'gate')).filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs')).map((f) => `gate/${f}`)]
  const found = { api: new Set(), setup: new Set() }
  for (const file of sources) for (const [, kind, name] of fs.readFileSync(path.join(root, file), 'utf8').matchAll(/\/__harness\/(api|setup)\/([a-z0-9][a-z0-9-]*)/g)) found[kind].add(name)
  // What a comment gives as an example of a plugin's own address is not the gate's.
  for (const example of ['tracker', 'hello']) { found.api.delete(example); found.setup.delete(example) }
  assert.ok(found.api.size > 15 && found.setup.has('done'))
  for (const kind of ['api', 'setup']) assert.deepEqual([...found[kind]].filter((name) => !CORE_HARNESS[kind].has(name)), [], `under /__harness/${kind}/`)
})

test('what the addresses of the harness and the public ones ask is said in sentences', () => {
  const said = describeBlock(validateBlock(BLOCK(), OWN))
  assert.deepEqual(said, [
    'Starts the plugin\'s own program service.mjs as a process of its own, beside the harness and not inside it, as an unprivileged user. It is given no variable and nothing else of the deployment. If it stops, the harness starts it again.',
    'It can reach the network like the harness itself.',
    'Answers /__harness/api/forge/... itself, for admins only, and sends it to that program with the harness\'s word for who asks (login, role), signed per request. No cookie or sign-in reaches it. A write must come from the harness\'s own pages and is at most 64 bytes.',
    'Answers /__harness/setup/forge/... itself, for admins only, with pages of its own that run no script and may post a form to github.com only. It sends these requests to that program with the harness\'s word for who asks (login, role), signed per request. No cookie or sign-in reaches it. A write must come from the harness\'s own pages and is at most 64 bytes. An answer may send the browser on to github.com.',
    'Answers POST /__forge/hook for anyone, without sign-in: at most 256 bytes, 2 at once. It passes on the headers x-hub-signature-256, x-github-event and x-github-delivery, and tells the program nobody is signed in.',
  ])
  // The sentences of the brief, for Tracker's own block.
  const tracker = describeBlock(validateBlock({
    schema: 1, mount: '/__tracker', audience: 'admins', service: { name: 'Tracker', entry: 'service.mjs', env: [] },
    proxy: [{ at: '/__harness/setup/tracker', html: true, forms: ['https://github.com'], name: 'Tracker', target: { service: true }, attest: { claims: ['login'] }, maxBody: 16384 }],
    public: [{ path: '/hook', methods: ['POST'], headers: ['x-hub-signature-256', 'x-github-event', 'x-github-delivery'], maxBody: 1048576, concurrent: 8, bodyTimeout: 10 }],
  }, { id: 'tracker' }))
  assert.ok(tracker[2].startsWith('Answers /__harness/setup/tracker/... itself, for admins only, with pages of its own that run no script and may post a form to github.com only.'), tracker[2])
  assert.equal(tracker[3], 'Answers POST /__tracker/hook for anyone, without sign-in: at most 1 MB, 8 at once. It passes on the headers x-hub-signature-256, x-github-event and x-github-delivery, and tells the program nobody is signed in.')
  // A mount that holds only public addresses is not said to be for admins; one that also holds files is.
  assert.equal(said.some((line) => line.includes('for admins only: everyone else gets "not found"')), false)
  assert.equal(describeBlock(validateBlock(change((b) => { b.static = [{ path: '/', name: 'Files', dir: 'web' }] }), OWN))[0], 'Answers /__forge and what is below it, for admins only: everyone else gets "not found".')
  // Pages with no site to post to, two sites, and a public address that passes nothing on.
  const none = describeBlock(validateBlock(change((b) => { delete b.proxy[1].forms; b.public[0] = { path: '/ping', methods: ['POST', 'GET'], headers: ['x-one'], maxBody: 2048, concurrent: 1, bodyTimeout: 5 }; b.public.push({ path: '/bare', methods: ['GET'], maxBody: 1, concurrent: 1, bodyTimeout: 1 }) }), OWN))
  assert.ok(none[3].startsWith('Answers /__harness/setup/forge/... itself, for admins only, with pages of its own that run no script and may post a form to the harness only. It sends these requests'), none[3])
  assert.equal(none[3].includes('send the browser on'), false)
  assert.equal(none[4], 'Answers POST and GET /__forge/ping for anyone, without sign-in: at most 2 KB, 1 at once. It passes on the header x-one, and tells the program nobody is signed in.')
  assert.equal(none[5], 'Answers GET /__forge/bare for anyone, without sign-in: at most 1 bytes, 1 at once. It passes on no header but the content type, and tells the program nobody is signed in.')
  assert.match(describeBlock(validateBlock(change((b) => { b.proxy[1].forms = ['https://github.com', 'https://ghe.example:8443'] }), OWN))[3], /may post a form to github\.com and ghe\.example:8443 only\..* An answer may send the browser on to github\.com and ghe\.example:8443\.$/)
})

// The stand-in program: it believes the gate's word and nothing else, and says what reached it.
const PROGRAM = `
import crypto from 'node:crypto'
import http from 'node:http'
import { replayCache, verifyAttest } from './attest.js'
const seen = replayCache()
http.createServer((req, res) => {
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    const body = Buffer.concat(chunks)
    const url = new URL(req.url, 'http://x')
    const p = url.pathname
    let who
    try {
      // A person's word everywhere but at the hook, which takes the word that says nobody is signed in, and no other.
      who = verifyAttest(process.env.VERTEX_ATTEST_KEY, req.headers['x-vertex-attest'], { aud: process.env.VERTEX_SERVICE_ID, method: req.method, path: req.url, body, seen, ...(p === '/hook' || p === '/as-person' ? { via: p === '/hook' ? 'public' : 'person' } : {}) })
    } catch (e) {
      res.writeHead(p === '/as-person' ? 418 : 401, { 'content-type': 'application/json' })
      return void res.end(JSON.stringify({ reason: e.reason }))
    }
    const html = { 'content-type': 'text/html; charset=utf-8' }
    if (p === '/setup') { res.writeHead(200, { ...html, 'content-security-policy': "default-src *; script-src 'unsafe-inline'", 'content-security-policy-report-only': 'default-src *', 'x-content-type-options': 'sniff', refresh: '0;url=https://evil.example', 'set-cookie': 'forge=1', 'x-program': 'yes' }); return void res.end('<!doctype html><form method="post" action="https://github.com/settings/apps/new"><button>Create</button></form><script>alert(1)</script>') }
    if (p === '/setup/go' || p === '/api/go') { res.writeHead(Number(url.searchParams.get('code') ?? 302), { location: url.searchParams.get('to') }); return void res.end() }
    if (p === '/api/page') { res.writeHead(200, { 'content-type': url.searchParams.get('type') ?? 'text/html' }); return void res.end('<script>alert(1)</script>') }
    if (p === '/setup/svg') { res.writeHead(200, { 'content-type': 'image/svg+xml' }); return void res.end('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>') }
    if (p === '/api/notype') { res.writeHead(200); return void res.end('<script>alert(1)</script>') }
    if (p === '/api/unchanged') { res.writeHead(304, { etag: '"v1"' }); return void res.end() }
    if (p === '/hook' && url.searchParams.has('page')) { res.writeHead(200, html); return void res.end('<p>hello</p>') }
    if (p === '/hook' && url.searchParams.has('away')) { res.writeHead(302, { location: '/__harness/login' }); return void res.end() }
    const signed = 'sha256=' + crypto.createHmac('sha256', ${JSON.stringify(SECRET)}).update(body).digest('hex')
    res.writeHead(p === '/hook' ? 202 : 200, { 'content-type': 'application/json', 'set-cookie': 'forge=1', 'x-program': 'yes' })
    res.end(JSON.stringify({ who, method: req.method, url: req.url, headers: req.headers, body: body.toString('base64'), proven: req.headers['x-hub-signature-256'] === signed, pid: process.pid }))
  })
}).listen(process.env.VERTEX_SERVICE_SOCKET)
`

const PEOPLE = { admin: { id: 4242, login: 'ada', role: 'admin' }, member: { id: 7, login: 'bob', role: 'member' } }

/** A plugin as installed, the gate's plugins in front of it, and an HTTP server that asks them in the order gate.mjs does. */
async function world(t, { block = BLOCK(), approved = true, facts = undefined } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vsh-'))
  fs.chmodSync(root, 0o755)
  const dir = path.join(root, 'forge')
  fs.mkdirSync(path.join(dir, 'forge-panel'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ id: 'forge', name: 'Forge', bundles: ['forge-panel'], switches: [{ id: 'forge', name: 'Forge', routes: ['/api/forge-panel'] }, { id: 'forge-hook', name: 'Forge webhook', routes: ['/__forge'] }] }))
  fs.writeFileSync(path.join(dir, 'forge-panel', 'package.json'), JSON.stringify({ name: '@local/forge-panel', vertex: block }))
  fs.writeFileSync(path.join(dir, 'service.mjs'), PROGRAM)
  fs.copyFileSync(KIT_ATTEST, path.join(dir, 'attest.js'))
  const w = { approved: approved ? blockHash(block) : null, logged: [], errors: [], off: new Set(), dsh: 0 }
  const manifest = readManifest(dir)
  const env = { PATH: process.env.PATH }
  w.services = createServices({ env, dir: path.join(root, 'run'), log: (l) => w.logged.push(l), backoff: { min: 150, max: 300, stable: 60_000 }, ...(facts ? { facts } : {}) })
  // The gate's switches, as gate/switches.mjs answers: by id, and by the routes of the ones that are off.
  const switches = { isOff: (id) => w.off.has(id), blocked: (pathname) => manifest.switches.find((sw) => w.off.has(sw.id) && sw.routes.some((r) => pathname === r || pathname.startsWith(`${r}/`))) ?? null }
  w.set = await loadPlugins({
    manifests: [manifest], ctx: { log: (l) => w.logged.push(l) }, onError: (m, e, what) => w.errors.push(`${m.id} (${what}): ${e.message}`),
    declared: { ids: new Set(), approved: () => w.approved, env, services: w.services, boot: 'boot-test', stripped: (name) => name.startsWith('x-secret-'), core: { switches } },
  })
  const server = http.createServer(async (req, res) => {
    const as = req.headers['x-test-as'] ?? 'admin'
    // As gate.mjs: the public addresses before any sign-in, then /__harness with whoever is signed in, then the person's dsh.
    if (await w.set.publicRoute(req, res)) return
    const url = new URL(req.url, 'http://x')
    const me = PEOPLE[as] ?? null
    if (url.pathname.startsWith('/__harness/')) {
      if (await w.set.harnessRoute(req, res, { access: as === 'token' ? { ok: true, service: true } : { ok: true }, url, me: as === 'token' ? PEOPLE.admin : me, origin: ORIGIN })) return
      res.writeHead(404, { 'x-from': 'gate' })
      return void res.end('the gate knows no such address')
    }
    if (!me) { res.writeHead(401, { 'x-from': 'sign-in' }); return void res.end('sign in') }
    if (await w.set.route(req, res, { user: me, access: { ok: true }, origin: ORIGIN })) return
    w.dsh++
    res.writeHead(200, { 'x-from': 'dsh' })
    res.end(`dsh ${req.url}`)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  w.port = server.address().port
  t.after(async () => {
    server.closeAllConnections()
    server.close()
    await w.services.stopAll()
    fs.rmSync(root, { recursive: true, force: true })
  })
  /** One request: `{status, headers, text, json}`. */
  w.ask = (url, { method = 'GET', headers = {}, body, as } = {}) => new Promise((resolve, reject) => {
    const write = method !== 'GET' && method !== 'HEAD'
    const own = write && url.startsWith('/__harness/') ? { origin: ORIGIN, 'x-harness': '1' } : {}
    const req = http.request({ host: '127.0.0.1', port: w.port, path: url, method, agent: false, headers: { ...own, ...(body !== undefined ? { 'content-length': Buffer.byteLength(body) } : {}), ...(as ? { 'x-test-as': as } : {}), ...headers } }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); let json = null; try { json = JSON.parse(text) } catch { /* not JSON */ } resolve({ status: res.statusCode, headers: res.headers, text, json }) })
      res.on('error', reject)
    })
    req.on('error', reject)
    req.end(body)
  })
  w.up = async () => {
    const end = Date.now() + 15_000
    for (;;) {
      const out = await w.ask('/__harness/api/forge/hello')
      if (out.status === 200) return out
      assert.equal(out.status, 503, out.text)
      if (Date.now() > end) throw new Error(`the program did not come up: ${w.logged.join('\n')}`)
      await new Promise((r) => setTimeout(r, 30))
    }
  }
  return w
}
const sign = (body) => `sha256=${crypto.createHmac('sha256', SECRET).update(body).digest('hex')}`
const NOT_FOUND = { error: 'not found' }

test('an address of the harness reaches the program for an admin, with the signed word, and nobody\'s dsh is asked', async (t) => {
  const w = await world(t)
  assert.deepEqual(w.errors, [])
  w.set.start()
  const got = await w.up()
  // The program is told which kind of address was asked, and by whom: a person, with the claims the block lists.
  assert.deepEqual([got.json.url, got.json.who.via, got.json.who.sub, got.json.who.login, got.json.who.role, got.json.who.id, got.json.who.aud, got.json.who.p], ['/api/hello', 'person', '4242', 'ada', 'admin', undefined, 'forge', '/api/hello'])
  assert.deepEqual((await w.ask('/__harness/api/forge')).json.url, '/api')
  assert.deepEqual((await w.ask('/__harness/api/forge/state?repo=a%2Fb')).json.url, '/api/state?repo=a%2Fb')
  assert.deepEqual((await w.ask('/__harness/setup/forge/done?code=1&state=2')).json.url, '/setup/done?code=1&state=2')
  // What reaches the program of the request: a few plain headers and the word. No cookie, no sign-in, nothing of the harness's.
  const sent = await w.ask('/__harness/api/forge/x', { headers: { cookie: 'harness_session=secret', authorization: 'Bearer secret', 'x-harness': '1', 'x-vertex-attest': 'v1.forged.word', 'cf-access-jwt-assertion': 'jwt', accept: 'application/json' } })
  assert.deepEqual(Object.keys(sent.json.headers).sort(), ['accept', 'connection', 'host', 'x-vertex-attest'])
  assert.notEqual(sent.json.headers['x-vertex-attest'], 'v1.forged.word')
  // Its answer comes back without its cookie, as data nothing in which runs.
  assert.deepEqual([sent.headers['set-cookie'], sent.headers['x-program'], sent.headers['x-content-type-options'], sent.headers['content-security-policy']], [undefined, 'yes', 'nosniff', "default-src 'none'; frame-ancestors 'none'; sandbox"])

  // A write: from the harness's own pages, within the block's limit, with its body bound to the word.
  const post = await w.ask('/__harness/api/forge/act', { method: 'POST', body: '{"action":"watch"}', headers: { 'content-type': 'application/json' } })
  assert.deepEqual([post.status, Buffer.from(post.json.body, 'base64').toString(), post.json.who.m, post.json.who.b], [200, '{"action":"watch"}', 'POST', crypto.createHash('sha256').update('{"action":"watch"}').digest('hex')])
  assert.equal((await w.ask('/__harness/api/forge/act', { method: 'POST', body: '{}', headers: { 'x-harness': '' } })).status, 403)
  assert.equal((await w.ask('/__harness/api/forge/act', { method: 'POST', body: '{}', headers: { origin: 'https://evil.example' } })).status, 403)
  const large = await w.ask('/__harness/api/forge/act', { method: 'POST', body: 'x'.repeat(65) })
  assert.deepEqual([large.status, large.json], [413, { error: 'Forge worker takes at most 64 bytes per request.' }])

  // Anyone else gets "not found": a member, nobody, a service token; and a path that climbs is refused.
  for (const as of ['member', 'nobody', 'token']) {
    for (const url of ['/__harness/api/forge/state', '/__harness/setup/forge']) {
      const out = await w.ask(url, { as })
      assert.deepEqual([out.status, out.json], [404, NOT_FOUND], `${as} ${url}`)
    }
  }
  assert.equal((await w.ask('/__harness/api/forge/%252e%252e/users')).status, 400)
  assert.equal((await w.ask('/__harness/api/forge/%2e%2e/users')).headers['x-from'], 'gate')
  // A page opened signed out goes through the sign-in and back; an API call does not.
  const out = await w.ask('/__harness/setup/forge/done?code=1&state=2', { as: 'nobody', headers: { accept: 'text/html,*/*' } })
  assert.deepEqual([out.status, out.headers.location], [302, '/__harness/login?next=%2F__harness%2Fsetup%2Fforge%2Fdone%3Fcode%3D1%26state%3D2'])
  assert.equal((await w.ask('/__harness/api/forge/state', { as: 'nobody', headers: { accept: 'text/html' } })).status, 404)
  assert.equal((await w.ask('/__harness/setup/forge', { as: 'member', headers: { accept: 'text/html' } })).status, 404)
  // Only its own two addresses: anything else under /__harness stays the gate's.
  for (const url of ['/__harness/api/forgery', '/__harness/api/users', '/__harness/setup', '/__harness/setup/forgeX', '/__harness/forge']) assert.equal((await w.ask(url)).headers['x-from'], 'gate', url)
  // None of this asked for a dsh.
  assert.equal(w.dsh, 0)
})

test('a page: only where the block says "html", under the harness\'s own rule for it, and a redirect only where the block lets it lead', async (t) => {
  const w = await world(t)
  w.set.start()
  await w.up()
  const page = await w.ask('/__harness/setup/forge')
  assert.equal(page.status, 200)
  assert.equal(page.headers['content-type'], 'text/html; charset=utf-8')
  assert.match(page.text, /<form method="post" action="https:\/\/github\.com\/settings\/apps\/new">/)
  // The harness's rule and no other: what the program said of its own policy is dropped, with its cookie and its refresh.
  assert.equal(page.headers['content-security-policy'], "default-src 'none'; style-src 'unsafe-inline'; img-src data: 'self'; form-action 'self' https://github.com; frame-ancestors 'none'; base-uri 'none'")
  assert.deepEqual([page.headers['content-security-policy-report-only'], page.headers['x-content-type-options'], page.headers.refresh, page.headers['set-cookie'], page.headers['x-program']], [undefined, 'nosniff', undefined, undefined, 'yes'])
  // No script source at all in it: default-src 'none' is all a script has.
  assert.doesNotMatch(page.headers['content-security-policy'], /script-src|unsafe-eval|\*/)
  // Even there, a page is text/html: an image that runs script is not one.
  const svg = await w.ask('/__harness/setup/forge/svg')
  assert.deepEqual([svg.status, svg.json], [502, { error: 'Forge setup answered a page (image/svg+xml), which its part in the harness does not let it answer here.' }])

  // A form of such a page posts back to the program: it sets no header, so the browser's own word that it
  // came from the harness's address is what lets it in. Every other write still needs the harness's header.
  const FORM = 'application/x-www-form-urlencoded'
  const post = (at, headers, method = 'POST') => w.ask(`/__harness/${at}/forge/save`, { method, body: 'name=x', headers: { 'x-harness': '', ...headers } })
  for (const headers of [{ origin: ORIGIN, 'content-type': FORM }, { origin: ORIGIN, 'content-type': `${FORM}; charset=UTF-8` }, { origin: ORIGIN, 'content-type': 'multipart/form-data; boundary=x' }, { origin: ORIGIN, 'content-type': FORM, 'sec-fetch-site': 'same-origin' }]) {
    const out = await post('setup', headers)
    assert.deepEqual([out.status, out.json.method, Buffer.from(out.json.body, 'base64').toString(), out.json.who.login], [200, 'POST', 'name=x', 'ada'], JSON.stringify(headers))
  }
  for (const [headers, why, method] of [
    [{ origin: 'https://evil.example', 'content-type': FORM }, 'another site\'s form'],
    [{ origin: 'null', 'content-type': FORM }, 'a form of a page with no origin'],
    [{ origin: '', 'content-type': FORM }, 'no origin said'],
    [{ origin: `${ORIGIN}.evil.example`, 'content-type': FORM }, 'an origin that only begins like the harness\'s'],
    [{ origin: ORIGIN, 'content-type': FORM, 'sec-fetch-site': 'cross-site' }, 'the browser says another site'],
    [{ origin: ORIGIN, 'content-type': FORM, 'sec-fetch-site': 'same-site' }, 'the browser says a neighbour'],
    [{ origin: ORIGIN, 'content-type': 'text/plain' }, 'not a form'],
    [{ origin: ORIGIN, 'content-type': 'application/json' }, 'JSON without the harness\'s header'],
    [{ origin: ORIGIN, 'content-type': `text/plain; x=${FORM}` }, 'a type that only names a form'],
    [{ origin: ORIGIN }, 'no type'],
    [{ origin: ORIGIN, 'content-type': FORM }, 'not a POST', 'DELETE'],
    [{ origin: ORIGIN, 'content-type': FORM }, 'not a POST', 'PUT'],
  ]) {
    const out = await post('setup', headers, method)
    assert.deepEqual([out.status, out.json], [403, { error: 'Cross-site request refused.' }], why)
  }
  // Only where the block says "html": the other address takes no form without the header.
  assert.equal((await post('api', { origin: ORIGIN, 'content-type': FORM })).status, 403)
  assert.equal((await post('api', { origin: ORIGIN, 'content-type': FORM, 'x-harness': '1' })).status, 200)

  // Without "html": a page is refused, whatever it is called; and an answer that says no type is bytes.
  for (const type of ['text/html', 'text/html; charset=utf-8', 'TEXT/HTML', 'application/xhtml+xml', 'image/svg+xml', 'text/xml', 'application/xml', 'application/rss+xml']) {
    const out = await w.ask(`/__harness/api/forge/page?type=${encodeURIComponent(type)}`)
    assert.deepEqual([out.status, out.text.includes('<script>')], [502, false], type)
    assert.match(out.json.error, /^Forge worker answered a page \(/)
  }
  const bytes = await w.ask('/__harness/api/forge/notype')
  assert.deepEqual([bytes.status, bytes.headers['content-type'], bytes.headers['x-content-type-options'], bytes.headers['content-security-policy']], [200, 'application/octet-stream', 'nosniff', "default-src 'none'; frame-ancestors 'none'; sandbox"])
  assert.equal((await w.ask('/__harness/api/forge/page?type=text%2Fplain')).status, 200)

  // A redirect: to a site of "forms", to the block's own addresses, or to the app itself.
  const lead = async (to, at = 'setup', code = 302) => { const out = await w.ask(`/__harness/${at}/forge/go?code=${code}&to=${encodeURIComponent(to)}`); return out.status === code ? out.headers.location : out.status }
  for (const to of ['https://github.com/settings/apps/new?state=abc', 'https://github.com', '/__harness/setup/forge', '/__harness/setup/forge/done?x=1#top', '/__harness/api/forge/state', '/']) assert.equal(await lead(to), to, to)
  for (const code of [301, 303, 307, 308]) assert.equal(await lead('/__harness/setup/forge', 'setup', code), '/__harness/setup/forge')
  for (const to of [
    'https://evil.example', 'http://github.com/x', 'https://github.com.evil.example', 'https://github.com@evil.example/', 'https://user:pw@github.com/', 'https://api.github.com', 'https://github.com:8443/',
    '//evil.example', '/\\evil.example', '/__harness/login?next=https://evil.example', '/__harness/admin', '/__harness/setup/forgery', '/__harness/setup/forge/../../admin', '/__harness/setup/forge/%2e%2e/%2e%2e/admin', '/api/workbench', '/x', 'javascript:alert(1)', 'data:text/html,x', 'relative/path', '',
  ]) {
    const out = await w.ask(`/__harness/setup/forge/go?to=${encodeURIComponent(to)}`)
    assert.deepEqual([out.status, out.headers.location, out.json], [502, undefined, { error: 'Forge setup answered a redirect to an address its part in the harness does not list.' }], to)
  }
  // An address without "forms" leads to no other site, and still to the block's own addresses.
  assert.equal(await lead('https://github.com/x', 'api'), 502)
  assert.equal(await lead('/__harness/setup/forge', 'api'), '/__harness/setup/forge')
  // A status that is no redirect is passed on as it is.
  assert.equal((await w.ask('/__harness/api/forge/unchanged')).status, 304)
})

test('the word "github" in "forms" is the GitHub of the harness, wherever its deployment says it is', async (t) => {
  const block = change((b) => { b.proxy[1].forms = ['github'] })
  assert.deepEqual(validateBlock(block, OWN).proxy[1].forms, ['github'])
  assert.match(describeBlock(validateBlock(block, OWN)).find((l) => l.includes('/__harness/setup/forge')), /may post a form to the GitHub of this harness only\..* An answer may send the browser on to the GitHub of this harness\.$/)
  for (const forms of [['Github'], ['github', 'github'], ['gitlab'], ['github.com']]) assert.throws(() => validateBlock(change((b) => { b.proxy[1].forms = forms }), OWN), /^Error: proxy 2\.forms (?:must list https sites|names an address twice)/, String(forms))
  const rule = (sites) => `default-src 'none'; style-src 'unsafe-inline'; img-src data: 'self'; form-action 'self'${sites}; frame-ancestors 'none'; base-uri 'none'`
  const lead = async (w, to) => { const out = await w.ask(`/__harness/setup/forge/go?to=${encodeURIComponent(to)}`); return out.status === 302 ? out.headers.location : out.status }

  // A GitHub of the deployment's own: its address is the one a form may post to, and github.com is not.
  const own = await world(t, { block, facts: { githubUrl: 'https://github.corp.example/', githubApiUrl: 'https://github.corp.example/api/v3', model: 'spark' } })
  own.set.start()
  await own.up()
  assert.equal((await own.ask('/__harness/setup/forge')).headers['content-security-policy'], rule(' https://github.corp.example'))
  assert.equal(await lead(own, 'https://github.corp.example/settings/apps/new?state=a'), 'https://github.corp.example/settings/apps/new?state=a')
  for (const to of ['https://github.com/settings/apps/new', 'https://github.corp.example.evil.example/', 'https://x@github.corp.example/', 'http://github.corp.example/']) assert.equal(await lead(own, to), 502, to)

  // The usual one.
  const usual = await world(t, { block, facts: { githubUrl: 'https://github.com' } })
  usual.set.start()
  await usual.up()
  assert.equal((await usual.ask('/__harness/setup/forge')).headers['content-security-policy'], rule(' https://github.com'))
  assert.equal(await lead(usual, 'https://github.com/x'), 'https://github.com/x')

  // A harness that tells its programs of no GitHub (or of one whose address could carry a key): the word is no site at all.
  for (const facts of [undefined, { githubUrl: 'https://user:key@github.corp.example' }, { githubUrl: 'javascript:alert(1)' }]) {
    const none = await world(t, { block, facts })
    none.set.start()
    await none.up()
    assert.equal((await none.ask('/__harness/setup/forge')).headers['content-security-policy'], rule(''), JSON.stringify(facts))
    assert.equal(await lead(none, 'https://github.com/x'), 502)
    assert.equal(await lead(none, 'https://github.corp.example/x'), 502)
  }
})

test('a public address: the exact bytes and the listed headers reach the program without sign-in, with a word that names nobody', async (t) => {
  const w = await world(t)
  w.set.start()
  await w.up()
  // Bytes that are no text, and JSON with its spaces: what was signed by the sender is what the program hashes.
  for (const body of [Buffer.from([0, 255, 13, 10, 200, 128, 0]), Buffer.from('{ "action" : "opened",\r\n  "n": 1 }\n')]) {
    const out = await w.ask('/__forge/hook?x=1', {
      method: 'POST', body, as: 'nobody',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(body), 'x-github-event': 'issues', 'x-github-delivery': 'd-12345678', 'x-other': 'no', 'x-secret-thing': 'no', cookie: 'harness_session=secret', authorization: 'Bearer secret', 'x-harness': '1', 'x-vertex-attest': 'v1.forged.word', 'cf-connecting-ip': '1.2.3.4', 'user-agent': 'GitHub-Hookshot/1' },
    })
    assert.equal(out.status, 202, out.text)
    assert.deepEqual([out.json.proven, Buffer.from(out.json.body, 'base64').equals(body), out.json.url, out.json.method], [true, true, '/hook?x=1', 'POST'])
    assert.deepEqual(Object.keys(out.json.headers).sort(), ['connection', 'content-length', 'content-type', 'host', 'x-github-delivery', 'x-github-event', 'x-hub-signature-256', 'x-vertex-attest'])
    // The word: nobody is signed in, and nothing in it could pass for a person. It binds the method, the path and the bytes.
    const { who } = out.json
    assert.deepEqual(Object.keys(who).sort(), ['aud', 'b', 'boot', 'iat', 'iss', 'jti', 'm', 'p', 'via'])
    assert.deepEqual([who.via, who.aud, who.m, who.p, who.b, who.sub, who.role, who.login], ['public', 'forge', 'POST', '/hook?x=1', crypto.createHash('sha256').update(body).digest('hex'), undefined, undefined, undefined])
    assert.deepEqual([out.headers['set-cookie'], out.headers['x-program'], out.headers['x-content-type-options']], [undefined, 'yes', 'nosniff'])
  }
  // The same for whoever is signed in: no person is named either way.
  assert.equal((await w.ask('/__forge/hook', { method: 'POST', body: '{}', as: 'admin' })).json.who.via, 'public')
  // A program that takes a person's word only refuses a word that came through a public address.
  // (kit/attest.test.mjs tries every such word against the kit; here the gate's own.)
  assert.equal((await w.ask('/__harness/api/forge/x')).json.who.via, 'person')

  // What it does not pass on is "not found", whoever asks: another method, another path under the mount for
  // nobody signed in, a body the sender says is too large, one that is, and what the program must not answer there.
  assert.deepEqual([(await w.ask('/__forge/hook', { as: 'nobody' })).status, (await w.ask('/__forge/hook', { as: 'nobody' })).json], [404, NOT_FOUND])
  for (const method of ['PUT', 'DELETE', 'PATCH', 'HEAD']) assert.equal((await w.ask('/__forge/hook', { method, as: 'nobody' })).status, 404, method)
  for (const url of ['/__forge/hook/x', '/__forge/hook/', '/__forge/other', '/__forge']) assert.equal((await w.ask(url, { method: 'POST', body: '{}', as: 'nobody' })).headers['x-from'], 'sign-in', url)
  assert.equal((await w.ask('/__forge/other', { as: 'admin' })).status, 404)
  const exact = 'x'.repeat(256)
  assert.equal((await w.ask('/__forge/hook', { method: 'POST', body: exact, as: 'nobody' })).status, 202)
  assert.deepEqual([(await w.ask('/__forge/hook', { method: 'POST', body: `${exact}x`, as: 'nobody' })).status], [404])
  const chunked = await new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: w.port, path: '/__forge/hook', method: 'POST', agent: false }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)) })
    req.on('error', reject)
    req.write('x'.repeat(200)); req.write('x'.repeat(200)); req.end()
  })
  assert.equal(chunked, 404)
  assert.deepEqual([(await w.ask('/__forge/hook?page', { method: 'POST', body: '{}', as: 'nobody' })).json, (await w.ask('/__forge/hook?away', { method: 'POST', body: '{}', as: 'nobody' })).json], [NOT_FOUND, NOT_FOUND])
  assert.equal(w.dsh, 0)
})

test('a public address reads a few bodies at once and gives each a short time to arrive', async (t) => {
  const w = await world(t)
  w.set.start()
  await w.up()
  // A body that starts and never ends, on a connection of its own.
  const slow = () => new Promise((resolve) => {
    const socket = net.connect(w.port, '127.0.0.1', () => { socket.write('POST /__forge/hook HTTP/1.1\r\nhost: x\r\ncontent-length: 100\r\n\r\nstart'); resolve(socket) })
    socket.answer = ''
    socket.on('data', (c) => { socket.answer += c })
    socket.on('error', () => {})
    socket.gone = new Promise((done) => socket.on('close', () => done(Date.now())))
  })
  const began = Date.now()
  const held = [await slow(), await slow()]
  await new Promise((r) => setTimeout(r, 100))
  // Two are being read: a third is not read at all, and is answered at once as though nothing were there.
  const third = await w.ask('/__forge/hook', { method: 'POST', body: '{}', as: 'nobody' })
  assert.deepEqual([third.status, third.json], [404, NOT_FOUND])
  assert.ok(Date.now() - began < 900, 'answered without waiting for the slow ones')
  // The slow ones are dropped after the block's second, with no answer; then there is room again.
  for (const socket of held) {
    const at = await socket.gone
    assert.ok(at - began >= 900 && at - began < 4000, `dropped after ${at - began} ms`)
    assert.equal(socket.answer, '')
  }
  assert.equal((await w.ask('/__forge/hook', { method: 'POST', body: '{}', as: 'nobody' })).status, 202)
  // A sender that goes away mid-body takes its place back at once.
  const gone = [await slow(), await slow()]
  for (const socket of gone) socket.destroy()
  await new Promise((r) => setTimeout(r, 100))
  assert.equal((await w.ask('/__forge/hook', { method: 'POST', body: '{}', as: 'nobody' })).status, 202)
})

test('while the block is off, or switched off, its addresses answer nothing of the program', async (t) => {
  const w = await world(t, { approved: false })
  w.set.start()
  // Not approved: the public address is "not found", the addresses of the harness stay the gate's, and no program runs.
  const closed = await w.ask('/__forge/hook', { method: 'POST', body: '{}', as: 'nobody' })
  assert.deepEqual([closed.status, closed.json], [404, NOT_FOUND])
  for (const url of ['/__harness/api/forge/state', '/__harness/setup/forge']) assert.equal((await w.ask(url)).headers['x-from'], 'gate', url)
  assert.equal(w.services.status('forge').state, 'stopped')
  assert.equal(w.logged.some((l) => /service forge: started/.test(l)), false)

  // Approved: in use at once.
  w.approved = blockHash(BLOCK())
  await w.up()
  assert.equal((await w.ask('/__forge/hook', { method: 'POST', body: '{}', as: 'nobody' })).status, 202)

  // A switch whose routes cover the address (gate/switches.mjs): the webhook door closes, the rest goes on.
  w.off.add('forge-hook')
  assert.deepEqual((await w.ask('/__forge/hook', { method: 'POST', body: '{}', as: 'nobody' })).json, NOT_FOUND)
  assert.equal((await w.ask('/__harness/api/forge/state')).status, 200)
  w.off.clear()
  // The plugin's own switch, the one named after it, whatever its routes: everything it answers is refused, in the
  // gate's own words for an admin, and as "not found" for anyone else and for the public address.
  w.off.add('forge')
  assert.deepEqual((await w.ask('/__forge/hook', { method: 'POST', body: '{}', as: 'nobody' })).json, NOT_FOUND)
  for (const url of ['/__harness/api/forge/state', '/__harness/setup/forge']) {
    const out = await w.ask(url)
    assert.deepEqual([out.status, out.json], [403, { error: 'Forge is turned off by an admin of this harness.', switchedOff: 'forge' }], url)
    assert.equal((await w.ask(url, { as: 'member' })).status, 404)
  }
  w.off.clear()
  assert.equal((await w.ask('/__harness/api/forge/state')).status, 200)

  // Withdrawn: as before the approval, and the program is stopped.
  w.approved = null
  assert.deepEqual((await w.ask('/__forge/hook', { method: 'POST', body: '{}', as: 'nobody' })).json, NOT_FOUND)
  assert.equal((await w.ask('/__harness/api/forge/state')).headers['x-from'], 'gate')
  await w.services.stop('forge')
  assert.equal(w.services.status('forge').state, 'stopped')
  assert.equal(w.dsh, 0)
})
