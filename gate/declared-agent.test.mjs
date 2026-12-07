// A dsh of a plugin's own in its declared block (gate/declared-gate.mjs): "agent", run by the gate as a
// person's is (gate/agent.mjs), and "view", the switch of an admin's browser to it. What is checked
// here is the block, its sentences, and what the gate answers and adds for it: the page, the cookie,
// the bar and the key are the gate's, in front of a stand-in for the agents' supervisor. Then "copies":
// the same dsh once per name an admin adds, in front of the real supervisor and the real store.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { createAgents } from './agent.mjs'
import { VIEW_COOKIE, blockHash, createDeclaredGate, describeBlock, validateBlock } from './declared-gate.mjs'
import { createPluginStore } from './plugin-store.mjs'
import { loadPlugins, readManifest } from './plugins.mjs'

const ORIGIN = 'https://harness.example'
// A block as the Superagent plugin's: its own dsh, and the switch to it, at the addresses its gate module answered.
const BLOCK = () => ({
  schema: 1, audience: 'admins',
  agent: {
    name: 'Superagent', port: 3090, on: { env: 'SUPERAGENT' },
    folders: [{ name: 'state', env: 'SUPERAGENT_STATE_DIR' }, { name: 'gh', env: 'SUPERAGENT_GH_CONFIG_DIR' }],
    bundles: [{ dir: 'superagent/bundle', config: { stateDir: { folder: 'state' } } }, { dir: 'agent' }, { core: 'llm-stream-retry' }],
    env: ['SUPERAGENT_REPOSITORY'],
    key: { env: 'SUPERAGENT_API_KEY', header: 'x-superagent-key', paths: ['/orchestrator/api'] },
    admins: true, boot: 'gh/hosts.yml',
  },
  view: { hours: 2, link: 'superagent', says: 'It answers @mentions in one repository.' },
})
const change = (edit) => { const b = BLOCK(); edit(b); return b }
// The sentence a block is refused with, or null when it is taken.
const why = (block, own) => { try { validateBlock(block, own); return null } catch (e) { return e.message } }
const OWN = { declaredEnv: ['SUPERAGENT', 'SUPERAGENT_REPOSITORY', 'SUPERAGENT_TOKEN'], bundles: ['superagent-agent'], id: 'superagent' }

test('a block may declare a dsh of the plugin\'s own and the switch of an admin\'s browser to it', () => {
  const spec = validateBlock(BLOCK(), OWN)
  assert.deepEqual(spec.agent, {
    name: 'Superagent', port: 3090,
    folders: [{ name: 'state', env: 'SUPERAGENT_STATE_DIR' }, { name: 'gh', env: 'SUPERAGENT_GH_CONFIG_DIR' }],
    bundles: [{ dir: 'superagent/bundle', config: { stateDir: { folder: 'state' } } }, { dir: 'agent' }, { core: 'llm-stream-retry' }],
    env: ['SUPERAGENT_REPOSITORY'], on: { env: 'SUPERAGENT' },
    key: { env: 'SUPERAGENT_API_KEY', header: 'x-superagent-key', paths: ['/orchestrator/api'] },
    admins: true, boot: 'gh/hosts.yml',
  })
  assert.deepEqual(spec.view, { hours: 2, page: '/__harness/superagent', link: 'superagent', says: 'It answers @mentions in one repository.' })
  // The smallest agent: a name, a port and a bundle. Nothing else is in the checked block unless written.
  const small = validateBlock({ schema: 1, audience: 'admins', agent: { name: 'A', port: 3081, bundles: [{ dir: 'agent' }] } }, OWN)
  assert.deepEqual(small.agent, { name: 'A', port: 3081, folders: [], bundles: [{ dir: 'agent' }], env: [] })
  assert.equal('view' in small, false)
  // A block without these keys reads as before, to the letter.
  const before = validateBlock({ schema: 1, mount: '/__x', audience: 'admins' })
  assert.equal('agent' in before, false)
  assert.equal('view' in before, false)
  // Settings a row starts with: sentences, numbers, true and false, and a folder of its own.
  assert.deepEqual(validateBlock(change((b) => { b.agent.bundles[1].config = { mode: 'observe', workers: 1, quiet: false, gh: { folder: 'gh' } } }), OWN).agent.bundles[1].config, { mode: 'observe', workers: 1, quiet: false, gh: { folder: 'gh' } })
  assert.equal(validateBlock(change((b) => { b.agent.boot = true }), OWN).agent.boot, true)
  // A bundle whose row of the profile is not named after its package says which row its settings go to.
  assert.deepEqual(validateBlock(change((b) => { b.agent.bundles[2] = { core: 'llm-stream-retry', row: 'llm-stream-retry', config: { maxRetries: 0 } } }), OWN).agent.bundles[2], { core: 'llm-stream-retry', row: 'llm-stream-retry', config: { maxRetries: 0 } })
  for (const port of [3081, 3100]) assert.equal(validateBlock(change((b) => { b.agent.port = port }), OWN).agent.port, port)
  for (const hours of [1, 24]) assert.equal(validateBlock(change((b) => { b.view.hours = hours }), OWN).view.hours, hours)
  // Without the plugin's id (a caller that only checks the form) the page is not named.
  assert.equal(validateBlock(BLOCK()).view.page, null)
  // The hash is of the block as written: any of these keys changed is another block to approve.
  for (const edit of [(b) => { b.agent.port = 3091 }, (b) => { b.agent.bundles.pop() }, (b) => { b.agent.key.paths.push('/x') }, (b) => { delete b.agent.on }, (b) => { b.view.hours = 3 }, (b) => { delete b.view }]) assert.notEqual(blockHash(BLOCK()), blockHash(change(edit)))
})

test('every way an agent or a view can be wrong is refused with a sentence', () => {
  const refused = [
    [(b) => { b.agent.uid = 0 }, /^"agent" has a key this harness does not know: "uid"$/],
    [(b) => { b.agent.setup = 'setup.sh' }, /^"agent" has a key this harness does not know: "setup"$/],
    [(b) => { b.agent.home = '/data/auth' }, /^"agent" has a key this harness does not know: "home"$/],
    [(b) => { b.view.cookie = 'harness_session' }, /^"view" has a key this harness does not know: "cookie"$/],
    [(b) => { b.view.open = '/__harness/login' }, /^"view" has a key this harness does not know: "open"$/],
    ...['', ' ', 7, null, 'x'.repeat(61), 'a\nb'].map((name) => [(b) => { b.agent.name = name }, /^"agent"\.name must be a sentence of at most 60 characters$/]),
    // A port of this machine that is nobody's: not the first admin's, not a person's, not the gate's.
    ...[3080, 3101, 8080, 80, 0, -1, 3090.5, '3090', null, 65536].map((port) => [(b) => { b.agent.port = port }, /^"agent"\.port must be a whole number from 3081 to 3100/]),
    [(b) => { b.agent.on = { env: 'HARNESS_ADMINS' } }, /^"agent"\.on\.env names HARNESS_ADMINS, a variable of the harness itself$/],
    [(b) => { b.agent.on = { env: 'OTHER' } }, /^"agent"\.on\.env names OTHER, which the plugin's plugin\.json does not declare/],
    [(b) => { b.agent.on = { env: 'SUPERAGENT', value: 'x' } }, /^"agent"\.on has a key this harness does not know: "value"$/],
    // The variables it is given of the deployment: declared by plugin.json, never the harness's own.
    [(b) => { b.agent.env = ['GITHUB_APP_KEY'] }, /^a name in "agent"\.env names GITHUB_APP_KEY, a variable of the harness itself$/],
    [(b) => { b.agent.env = ['SESSION_SECRET'] }, /a variable of the harness itself$/],
    [(b) => { b.agent.env = ['NOT_DECLARED'] }, /^a name in "agent"\.env names NOT_DECLARED, which the plugin's plugin\.json does not declare/],
    [(b) => { b.agent.env = ['SUPERAGENT_REPOSITORY', 'SUPERAGENT_REPOSITORY'] }, /^"agent"\.env names a variable twice$/],
    // Its folders: plain names beside its home, and a variable the harness makes for each.
    ...['State', '../auth', 'a/b', '', '.gh', 7, null, 'x'.repeat(41)].map((name) => [(b) => { b.agent.folders[0].name = name }, /^folder 1 of "agent"\.name must be lowercase letters, digits and dashes, like state$/]),
    ...['home', 'dsh'].map((name) => [(b) => { b.agent.folders[1].name = name }, new RegExp(`^folder 2 of "agent"\\.name is ${name}, which every agent has`)]),
    [(b) => { b.agent.folders[1].name = 'state' }, /^"agent"\.folders names state twice$/],
    [(b) => { b.agent.folders[0].path = '/data/auth' }, /^folder 1 of "agent" has a key this harness does not know: "path"$/],
    ...['HOME', 'PATH', 'DSH_HOME', 'LITELLM_API_KEY', 'HARNESS_USER', 'NODE_OPTIONS'].map((name) => [(b) => { b.agent.folders[0].env = name }, /a variable of the harness itself$/]),
    ...['BASH_ENV', 'LOGNAME', 'VOICE_API_URL', 'COMPUTE_TOKEN', 'TZ'].map((name) => [(b) => { b.agent.folders[0].env = name }, /a variable the harness gives every dsh itself$/]),
    [(b) => { b.agent.folders[0].env = 'SUPERAGENT_TOKEN' }, /^folder 1 of "agent"\.env names SUPERAGENT_TOKEN, which the plugin's plugin\.json declares as a variable of the deployment: the harness makes this one itself$/],
    [(b) => { b.agent.folders[1].env = 'SUPERAGENT_STATE_DIR' }, /^folder 2 of "agent"\.env names SUPERAGENT_STATE_DIR, which the block already has the harness make$/],
    [(b) => { b.agent.key.env = 'SUPERAGENT_STATE_DIR' }, /^"agent"\.key\.env names SUPERAGENT_STATE_DIR, which the block already has the harness make$/],
    // Its bundles: folders inside the plugin, or the few of the harness an agent may load.
    ...[undefined, [], 'agent', Array.from({ length: 9 }, (_, i) => ({ dir: `b${i}` }))].map((bundles) => [(b) => { b.agent.bundles = bundles }, /^"agent"\.bundles must be a list of 1 to 8 bundles/]),
    ...['../other', '/opt/harness/gate', 'a/../../b', './agent', 'agent/', '', 7].map((dir) => [(b) => { b.agent.bundles[1].dir = dir }, /^bundle 2 of "agent"\.dir must be a folder inside the plugin, like agent$/]),
    ...['harness-account', 'git-workspace', 'gate', '../kit', 'workbench'].map((core) => [(b) => { b.agent.bundles[2].core = core }, /^bundle 3 of "agent"\.core must be one of llm-stream-retry, compute-queue/]),
    [(b) => { b.agent.bundles[1] = { dir: 'agent', core: 'llm-stream-retry' } }, /^bundle 2 of "agent" must be \{ "dir": a folder inside the plugin \} or \{ "core": a bundle of the harness \}, one of the two$/],
    [(b) => { b.agent.bundles[1] = {} }, /one of the two$/],
    [(b) => { b.agent.bundles[1] = { dir: 'superagent/bundle' } }, /^"agent"\.bundles names superagent\/bundle twice$/],
    [(b) => { b.agent.bundles[1].entry = 'x.mjs' }, /^bundle 2 of "agent" has a key this harness does not know: "entry"$/],
    [(b) => { b.agent.bundles[0].config = { stateDir: { folder: 'auth' } } }, /^bundle 1 of "agent"\.config\.stateDir names a folder "agent"\.folders does not list$/],
    [(b) => { b.agent.bundles[0].config = { stateDir: { path: '/data/auth' } } }, /^bundle 1 of "agent"\.config\.stateDir has a key this harness does not know: "path"$/],
    [(b) => { b.agent.bundles[0].config = { 'a: b\n- id': 'x' } }, /^bundle 1 of "agent"\.config has a setting whose name is not plain letters and digits/],
    [(b) => { b.agent.bundles[0].config = { stateDir: 'a\n- id: llm' } }, /^bundle 1 of "agent"\.config\.stateDir must be a sentence of at most 200 characters$/],
    ...[null, ['x'], NaN].map((v) => [(b) => { b.agent.bundles[0].config = { stateDir: v } }, /^bundle 1 of "agent"\.config\.stateDir must be a sentence, a number, true, false, or \{ "folder": one of "agent"\.folders \}$/]),
    ...[{}, [], 'x'].map((config) => [(b) => { b.agent.bundles[0].config = config }, /^bundle 1 of "agent"\.config must be an object of 1 to 16 settings$/]),
    ...['', 'a b', '-x', 7].map((row) => [(b) => { b.agent.bundles[0].row = row }, /^bundle 1 of "agent"\.row must be the id of its row in the profile, like llm-stream-retry$/]),
    [(b) => { b.agent.bundles[1] = { dir: 'agent', row: 'agent' } }, /^bundle 2 of "agent"\.row names a row and no "config" to write there$/],
    // The key: a header of the plugin's own, on plain paths of that dsh.
    ...['cookie', 'authorization', 'x-harness', 'x-harness-verified-email', 'x-vertex-attest', 'cf-access-jwt-assertion', 'x-forwarded-for', 'host', 'origin', 'X-Key', 'key', 7].map((header) => [(b) => { b.agent.key.header = header }, /^"agent"\.key\.header must be a plain lowercase header name of the plugin's own that starts with x-/]),
    ...[undefined, [], 'x', Array.from({ length: 9 }, (_, i) => `/p${i}`)].map((paths) => [(b) => { b.agent.key.paths = paths }, /^"agent"\.key\.paths must be a list of 1 to 8 paths$/]),
    ...['/', '/a/', '/a/../b', '/a?x=1', 'a', '/__harness/api', '/__mcp', '/%61', 7].map((prefix) => [(b) => { b.agent.key.paths = [prefix] }, /^"agent"\.key\.paths must list plain paths of that dsh, like \/orchestrator\/api/]),
    [(b) => { b.agent.key.paths = ['/a', '/a'] }, /^"agent"\.key\.paths names a path twice$/],
    [(b) => { b.agent.key.value = 'secret' }, /^"agent"\.key has a key this harness does not know: "value"$/],
    ...[false, 1, 'yes', ['a']].map((admins) => [(b) => { b.agent.admins = admins }, /^"agent"\.admins can only be true$/]),
    // When it starts with the harness: always, or once a file of its own folders exists.
    ...[false, 'hosts.yml', 'home/x', '../auth/users.json', 'gh/../../auth/users.json', '/data/auth/users.json', 'auth/users.json', 'gh/', 7].map((boot) => [(b) => { b.agent.boot = boot }, /^"agent"\.boot must be true \(it starts with the harness\), or a file of one of "agent"\.folders, like gh\/hosts\.yml/]),
    // The view: of the block's own agent, for a time the harness bounds.
    [(b) => { delete b.agent }, /^"view" shows the plugin's own dsh, which the block does not declare \("agent"\)$/],
    ...[0, 25, 2.5, '2', null, undefined].map((hours) => [(b) => { b.view.hours = hours }, /^"view"\.hours must be a whole number of hours from 1 to 24/]),
    ...['Superagent', 'super-agent', '', 7].map((link) => [(b) => { b.view.link = link }, /^"view"\.link must be a name like superagent/]),
    [(b) => { b.requires = ['SUPERAGENT']; b.links = [{ key: 'superagent', target: { env: 'SUPERAGENT' } }] }, /^"view"\.link is superagent, which "links" already has$/],
    ...['', 'x'.repeat(401), 7].map((says) => [(b) => { b.view.says = says }, /^"view"\.says must be a sentence of at most 400 characters$/]),
    [(b) => { b.service = { name: 'P', entry: 'p.mjs' }; b.proxy = [{ at: '/__harness/api/superagent', name: 'P', target: { service: true }, attest: { claims: ['role'] }, maxBody: 1 }] }, /^"view" answers \/__harness\/api\/<the plugin's id> itself, with whether that dsh runs: no proxy may be "at" that address$/],
  ]
  for (const [edit, sentence] of refused) assert.match(String(why(change(edit), OWN)), sentence)
  // A plugin named like a page or a folder of the harness has no view and no agent there.
  for (const id of ['login', 'status', 'admin', 'api', 'setup']) assert.match(String(why(BLOCK(), { ...OWN, id })), new RegExp(`^"view" would answer /__harness/${id} and /__harness/api/${id}, addresses of the harness itself`))
  for (const id of ['users', 'me']) assert.match(String(why(BLOCK(), { ...OWN, id })), /addresses of the harness itself|which is the harness's own/)
  for (const id of ['auth', 'users', 'home', 'dsh', 'plugins']) assert.match(String(why(change((b) => { delete b.view }), { ...OWN, id })), new RegExp(`^"agent" would keep its files in the folder ${id} of the data volume, which is the harness's own`))
})

test('what an agent and a view ask for is said in sentences an admin reads before approving', () => {
  const said = describeBlock(validateBlock(BLOCK(), OWN))
  assert.deepEqual(said, [
    'Has the harness run a dsh of the plugin\'s own, "Superagent", as it runs a person\'s: under a Linux user of its own (uid 199000), never root and nobody else\'s, on port 3090 of this machine only. The harness makes that account, starts that dsh and stops it: no code of the plugin runs in the harness for it.',
    'Keeps its home and its sessions, and its own folders state and gh, in a folder of the data volume named after the plugin, which only it and the harness can open.',
    'Loads in that dsh, and in nobody else\'s, the plugin\'s own superagent/bundle and agent, and the harness\'s llm-stream-retry: code that runs there as that user, with what that dsh is given.',
    'That dsh is given the model route as every dsh is, with requests that wait their turn with everyone\'s and are counted apart from any person\'s, and SUPERAGENT_REPOSITORY of the deployment besides.',
    'It can reach the network like the harness itself, and its agent runs commands as that user.',
    'It runs only while SUPERAGENT says on.',
    'It is told the logins of the admins, as they are when it starts.',
    'The harness makes a key at each start, gives it to that dsh as SUPERAGENT_API_KEY, and adds it as the header x-superagent-key to the requests of an admin who looks at that dsh, under /orchestrator/api: nothing else on this machine is given it.',
    'It starts with the harness once gh/hosts.yml exists in its folders, and when an admin opens it. If it stops by itself, the harness starts it again.',
    'Lets an admin, and nobody else, switch a browser to that dsh, from a page of the harness\'s own at /__harness/superagent (with /__harness/superagent/open and /__harness/superagent/leave): for 2 hours, or until they go back, what that browser opens here is that dsh and not their own, live connections included, with a bar to go back.',
    'The cookie harness_view keeps that choice, and never reaches a dsh. Each opening is written in the audit trail.',
    'Answers /__harness/api/superagent itself, for admins only, with whether that dsh runs.',
    'Gives the apps of admins, and nobody else\'s, the address of that page, as "superagent".',
  ])
  const small = describeBlock(validateBlock({ schema: 1, audience: 'admins', agent: { name: 'A', port: 3081, bundles: [{ core: 'compute-queue' }], boot: true }, view: { hours: 1 } }, OWN))
  assert.equal(small[1], 'Keeps its home and its sessions in a folder of the data volume named after the plugin, which only it and the harness can open.')
  assert.equal(small[2], 'Loads in that dsh, and in nobody else\'s, the harness\'s compute-queue: code that runs there as that user, with what that dsh is given.')
  assert.match(small[3], /and no variable of the deployment besides\.$/)
  assert.equal(small[5], 'It starts with the harness. If it stops by itself, the harness starts it again.')
  assert.match(small[6], /for 1 hour, or until they go back/)
  assert.equal(small.some((s) => /key|logins|only while|as "/.test(s)), false)
  // An agent nobody can look at says no page; one that starts on its own says so.
  const blind = describeBlock(validateBlock({ schema: 1, audience: 'admins', agent: { name: 'A', port: 3081, bundles: [{ dir: 'agent' }] } }, OWN))
  assert.equal(blind[0], 'Answers no address of its own.')
  assert.equal(blind.at(-1), 'It starts when an admin opens it. If it stops by itself, the harness starts it again.')
})

// A stand-in for gate/agent.mjs: what the gate asked of it.
function fakeAgents({ enabled = true } = {}) {
  const log = []
  let plan = null
  return {
    log, plan: () => plan,
    known: () => Boolean(plan), enabled: () => Boolean(plan) && enabled,
    set(id, p) { plan = p; log.push(['set', id]) },
    remove(id) { if (plan) log.push(['remove', id]); plan = null },
    ensure(id, options) { log.push(['ensure', id, options ?? null]); return Promise.resolve({ port: plan.port, token: 't', generation: 'g' }) },
    key: () => 'the-key-of-this-start',
    status: () => ({ enabled, running: false, starting: true, startedAt: null, restartsAt: null }),
  }
}
function gateOf({ approved = true, agents = fakeAgents(), origin = ORIGIN, secure = true, switches = null, block = BLOCK() } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'declared-agent-'))
  const audit = []
  const spec = validateBlock(block, OWN)
  const hash = blockHash(block)
  let ok = approved
  const gate = createDeclaredGate({
    manifest: { id: 'superagent', name: 'Superagent', dir, switches: [] }, spec, hash, env: { SUPERAGENT: 'on' },
    approved: () => (ok ? hash : null), agents, secure, origin,
    core: { audit: { record: (entry) => audit.push(entry) }, ...(switches ? { switches } : {}) },
    pages: { agent: (info) => `PAGE ${JSON.stringify(info)}`, message: (title, words, link) => `MESSAGE ${title} | ${words} | ${link}` },
  })
  return { gate, agents, audit, dir, withdraw: () => { ok = false } }
}
const ADMIN = { login: 'ada', role: 'admin', id: 1 }
const MEMBER = { login: 'bob', role: 'member', id: 2 }
function ask(gate, method, pathname, { me = ADMIN, headers = {}, access = {} } = {}) {
  const res = { status: null, headers: {}, body: '', headersSent: false, writeHead(status, h = {}) { this.status = status; this.headers = h; this.headersSent = true }, end(body = '') { this.body = String(body) } }
  const req = { method, url: pathname, headers }
  const answered = gate.harness(req, res, { access, url: new URL(pathname, 'http://x'), me, origin: ORIGIN })
  return Promise.resolve(answered).then((yes) => ({ answered: yes, ...res }))
}

test('the gate itself answers the page of the agent, its status, and the switch in and out', async () => {
  const { gate, agents, audit } = gateOf()
  // The page is the harness's own, with what the block says and nothing else of the plugin.
  const page = await ask(gate, 'GET', '/__harness/superagent', { headers: { accept: 'text/html' } })
  assert.equal(page.status, 200)
  assert.equal(page.headers['content-type'], 'text/html; charset=utf-8')
  assert.equal(page.headers['x-frame-options'], 'DENY')
  assert.deepEqual(JSON.parse(page.body.slice(5)), { name: 'Superagent', says: 'It answers @mentions in one repository.', page: '/__harness/superagent', api: '/__harness/api/superagent', hours: 2, plugin: 'Superagent' })
  const status = await ask(gate, 'GET', '/__harness/api/superagent')
  assert.deepEqual(JSON.parse(status.body), { name: 'Superagent', enabled: true, running: false, starting: true, startedAt: null, restartsAt: null })
  assert.equal((await ask(gate, 'POST', '/__harness/api/superagent', { headers: { origin: ORIGIN } })).status, 405)
  // Open: a POST from the harness's own pages. It starts the agent now, is audited, and sets the cookie for the time the block says.
  const open = await ask(gate, 'POST', '/__harness/superagent/open', { headers: { origin: ORIGIN } })
  assert.equal(open.status, 302)
  assert.equal(open.headers.location, '/')
  assert.equal(open.headers['set-cookie'], 'harness_view=superagent; Path=/; HttpOnly; SameSite=Lax; Max-Age=7200; Secure')
  assert.deepEqual(agents.log.at(-1), ['ensure', 'superagent', { force: true }])
  assert.deepEqual(audit, [{ who: 'ada', kind: 'admin', detail: 'Opened the Superagent' }])
  // Not a link, and not another site's form.
  for (const [method, headers] of [['GET', { accept: 'text/html' }], ['POST', { origin: 'https://evil.example' }], ['POST', { 'sec-fetch-site': 'cross-site' }]]) {
    const no = await ask(gate, method, '/__harness/superagent/open', { headers })
    assert.equal(no.status, 405, `${method} ${JSON.stringify(headers)}`)
    assert.equal(no.headers['set-cookie'], undefined)
  }
  assert.equal(audit.length, 1)
  // Leave: the cookie ends, for anyone signed in (a person who is no longer an admin still gets out).
  for (const me of [ADMIN, MEMBER]) {
    const leave = await ask(gate, 'GET', '/__harness/superagent/leave', { me })
    assert.equal(leave.status, 302)
    assert.equal(leave.headers['set-cookie'], 'harness_view=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure')
  }
  // Everyone else: "not found", as for the rest of the block; signed out, through the sign-in.
  for (const at of ['/__harness/superagent', '/__harness/api/superagent', '/__harness/superagent/open']) {
    assert.equal((await ask(gate, at.endsWith('open') ? 'POST' : 'GET', at, { me: MEMBER, headers: { origin: ORIGIN } })).status, 404, at)
    assert.equal((await ask(gate, 'GET', at, { me: ADMIN, access: { service: true } })).status, 401, at)
    assert.equal((await ask(gate, 'GET', at, { me: null })).status, 401, at)
  }
  const out = await ask(gate, 'GET', '/__harness/superagent', { me: null, headers: { accept: 'text/html' } })
  assert.equal(out.status, 302)
  assert.equal(out.headers.location, '/__harness/login?next=%2F__harness%2Fsuperagent')
  assert.equal((await ask(gate, 'GET', '/__harness/superagent/other')).status, 404)
  // No other address of the harness is the block's.
  for (const at of ['/__harness/superagents', '/__harness/api/superagent/signin', '/__harness/api/users', '/__harness/login']) assert.equal((await ask(gate, 'GET', at)).answered, false, at)
  // Without Secure where the harness runs without https (a local run).
  const plain = gateOf({ secure: false, origin: null })
  assert.equal((await ask(plain.gate, 'POST', '/__harness/superagent/open')).headers['set-cookie'], 'harness_view=superagent; Path=/; HttpOnly; SameSite=Lax; Max-Age=7200')
})

test('an agent that is off on the deployment is not opened, and a block that is not approved answers nothing', async () => {
  const off = gateOf({ agents: fakeAgents({ enabled: false }) })
  const open = await ask(off.gate, 'POST', '/__harness/superagent/open', { headers: { origin: ORIGIN } })
  assert.equal(open.status, 409)
  assert.equal(open.body, 'MESSAGE Superagent off | SUPERAGENT is not on for this deployment. | /__harness/superagent')
  assert.equal(open.headers['set-cookie'], undefined)
  assert.equal(off.audit.length, 0)
  assert.equal(off.gate.view({ headers: { cookie: 'harness_view=superagent' } }, ADMIN, {}), null)

  const waiting = gateOf({ approved: false })
  for (const [method, at] of [['GET', '/__harness/superagent'], ['POST', '/__harness/superagent/open'], ['GET', '/__harness/superagent/leave'], ['GET', '/__harness/api/superagent']]) assert.equal((await ask(waiting.gate, method, at, { headers: { origin: ORIGIN } })).answered, false, at)
  assert.equal(waiting.gate.view({ headers: { cookie: 'harness_view=superagent' } }, ADMIN, {}), null)
  assert.deepEqual(waiting.gate.links(ADMIN), {})
  waiting.gate.sync()
  assert.deepEqual(waiting.agents.log, [])

  // An approval withdrawn: the agent is stopped at the next look, and the browser is back on the admin's own.
  const { gate, agents, withdraw } = gateOf()
  gate.sync()
  assert.deepEqual(agents.log, [['set', 'superagent']])
  assert.equal(agents.plan().port, 3090)
  assert.ok(gate.view({ headers: { cookie: 'harness_view=superagent' } }, ADMIN, {}))
  withdraw()
  assert.equal(gate.view({ headers: { cookie: 'harness_view=superagent' } }, ADMIN, {}), null)
  gate.sync()
  assert.deepEqual(agents.log.at(-1), ['remove', 'superagent'])
  // The plugin's own switch, off: no view, and its addresses say why.
  const sw = { id: 'superagent', name: 'Superagent', routes: [], rows: [] }
  const switched = gateOf({ block: change((b) => { b.switches = [sw] }), switches: { isOff: (id) => id === 'superagent', blocked: () => null } })
  assert.equal(switched.gate.view({ headers: { cookie: 'harness_view=superagent' } }, ADMIN, {}), null)
  assert.equal((await ask(switched.gate, 'GET', '/__harness/superagent')).status, 403)
})

test('only an admin whose browser was switched is shown the agent, and the gate alone adds its key', async () => {
  const { gate, agents } = gateOf()
  const viewing = (cookie, user = ADMIN, access = {}) => gate.view({ headers: cookie === null ? {} : { cookie } }, user, access)
  assert.equal(viewing(null), null)
  assert.equal(viewing('harness_view='), null)
  assert.equal(viewing('harness_view=other'), null)
  assert.equal(viewing('harness_session=superagent'), null)
  assert.equal(viewing('harness_view=superagent', MEMBER), null)
  assert.equal(viewing('harness_view=superagent', ADMIN, { service: true }), null)
  const view = viewing('a=b; harness_view=superagent; c=d')
  assert.ok(view)
  assert.deepEqual(await view.ensure(), { port: 3090, token: 't', generation: 'g' })
  // A page load never forces a start that waits its turn.
  assert.deepEqual(agents.log.at(-1), ['ensure', 'superagent', null])
  assert.equal(view.starting, 'The Superagent is starting, retry in a few seconds (or go back: /__harness/superagent/leave)\n')
  assert.match(view.banner(), /<span>You are in the Superagent's harness<\/span><a href="\/__harness\/superagent\/leave"[^>]*>Back to mine<\/a>/)

  const prepared = (method, pathname, headers = {}) => { const r = { method, headers: { host: 'harness.example', ...headers } }; return { refused: view.prepare(r, new URL(pathname, 'http://x')), headers: r.headers } }
  // Under the paths the block lists: a loopback Host, the harness's own Origin made that dsh's, and the key.
  const api = prepared('PUT', '/orchestrator/api/settings/policy', { origin: ORIGIN, 'x-superagent-key': 'what-a-page-sent' })
  assert.equal(api.refused, null)
  assert.deepEqual(api.headers, { host: '127.0.0.1:3090', origin: 'http://127.0.0.1:3090', 'x-superagent-key': 'the-key-of-this-start' })
  assert.equal(prepared('GET', '/orchestrator/api').headers['x-superagent-key'], 'the-key-of-this-start')
  // Anywhere else nothing is added, and a key a page sent itself does not pass.
  for (const at of ['/', '/api/chat', '/orchestrator', '/orchestrator/apiary', '/orchestrator/panel.js']) {
    const other = prepared('GET', at, { 'x-superagent-key': 'what-a-page-sent' })
    assert.equal(other.refused, null)
    assert.deepEqual(other.headers, { host: 'harness.example' }, at)
  }
  // A write that another site's page sent is refused, wherever it goes.
  assert.equal(prepared('POST', '/orchestrator/api/tickets', { origin: 'https://evil.example' }).refused, 'cross-site request')
  assert.equal(prepared('POST', '/api/chat', { 'sec-fetch-site': 'cross-site' }).refused, 'cross-site request')
  assert.equal(prepared('GET', '/orchestrator/api/state', { origin: 'https://evil.example' }).headers.origin, 'https://evil.example')
  assert.equal(prepared('POST', '/api/chat', { origin: ORIGIN }).refused, null)
  // Its page among the links of the apps, for admins; its cookie is never a dsh's; a self-test line.
  assert.deepEqual(gate.links(ADMIN), { superagent: '/__harness/superagent' })
  assert.deepEqual(gate.links(MEMBER), { superagent: null })
  assert.deepEqual(gate.cookies, [VIEW_COOKIE])
  const check = gate.checks.find((c) => c.id === 'superagent-agent')
  assert.deepEqual(await check.run(), { state: 'ok', says: 'Superagent is starting.' })
  // Stopped with the plugins.
  await gate.stop()
  assert.deepEqual(agents.log.at(-1), ['remove', 'superagent'])
})

function pluginIn(root, id, block, more = {}) {
  const dir = path.join(root, id)
  fs.mkdirSync(path.join(dir, 'panel'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ id, name: id, bundles: ['panel'], env: { program: ['SUPERAGENT', 'SUPERAGENT_REPOSITORY', 'SUPERAGENT_TOKEN'] }, ...more }))
  fs.writeFileSync(path.join(dir, 'panel', 'package.json'), JSON.stringify({ name: `@local/${id}-panel`, vertex: block }))
  return readManifest(dir)
}

test('a plugin loaded from its folder gives the gate a view, a cookie, a page and a link, and no module of it is imported', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'declared-agent-plugins-'))
  const manifest = pluginIn(root, 'superagent', BLOCK(), { gate: 'gate.mjs' })
  const other = pluginIn(root, 'twin', change((b) => { delete b.view.link }))
  const agents = fakeAgents()
  const errors = [], imported = []
  const approved = { superagent: blockHash(BLOCK()), twin: blockHash(change((b) => { delete b.view.link })) }
  const set = await loadPlugins({
    manifests: [manifest, other], ctx: { log: () => {} }, onError: (m, e) => errors.push([m.id, e.message]), importer: async (file) => { imported.push(file); return {} },
    declared: { ids: new Set(), approved: (id) => approved[id] ?? null, env: { SUPERAGENT: 'on' }, agents, origin: ORIGIN, core: { audit: { record: () => {} } } },
  })
  assert.deepEqual(imported, [])
  // One user for an agent, so one agent: the second plugin's part is off, and says whose it is.
  assert.deepEqual(errors, [['twin', 'its declared part in the harness is off: the harness runs one dsh of a plugin\'s own, and it is the plugin superagent\'s']])
  assert.deepEqual(set.cookies(), ['harness_view'])
  assert.deepEqual(set.links(ADMIN), { superagent: '/__harness/superagent' })
  const req = { method: 'GET', headers: { cookie: 'harness_view=superagent' } }
  assert.ok(set.view(req, ADMIN, {}))
  assert.equal(set.view(req, MEMBER, {}), null)
  const res = { writeHead(status, h) { this.status = status; this.headers = h }, end() {} }
  assert.equal(await set.harnessRoute({ method: 'GET', url: '/__harness/superagent/leave', headers: {} }, res, { access: {}, url: new URL('http://x/__harness/superagent/leave'), me: MEMBER, origin: ORIGIN }), true)
  assert.equal(res.status, 302)
  set.start()
  assert.deepEqual(agents.log.filter(([what]) => what === 'set'), [['set', 'superagent']])
  assert.equal(agents.plan().pluginDir, path.resolve(manifest.dir))
  assert.ok(set.checks().some((c) => c.id === 'superagent-agent'))
  await set.stop()
  assert.deepEqual(agents.log.at(-1), ['remove', 'superagent'])

  // Not approved, the plugin's module runs as before: nothing of the block is carried out.
  const before = await loadPlugins({
    manifests: [manifest], ctx: {}, importer: async () => ({ createGatePlugin: () => ({ cookies: ['harness_view'], view: () => ({ module: true }) }) }),
    declared: { ids: new Set(), approved: () => null, env: {}, agents: fakeAgents() },
  })
  assert.deepEqual(before.view(req, ADMIN, {}), { module: true })
  assert.deepEqual([...before.gates()], [['superagent', { mode: 'code' }]])
})

// The Superagent's block with "copies": one copy per repository, added by an admin.
const MANY = (copies = { max: 3, noun: 'repository' }) => change((b) => { b.agent.copies = copies })

test('a block may ask for several copies of its dsh, and every way to ask wrong is refused with a sentence', () => {
  const spec = validateBlock(MANY(), OWN)
  assert.deepEqual(spec.agent.copies, { max: 3, noun: 'repository' })
  assert.deepEqual({ ...spec.agent, copies: undefined }, { ...validateBlock(BLOCK(), OWN).agent, copies: undefined })
  assert.deepEqual(validateBlock(MANY({ max: 1 }), OWN).agent.copies, { max: 1 })
  assert.deepEqual(validateBlock(MANY({ max: 2, noun: 'pull request' }), OWN).agent.copies, { max: 2, noun: 'pull request' })
  // A block without the key reads as before, to the letter, and is another block to approve.
  assert.equal('copies' in validateBlock(BLOCK(), OWN).agent, false)
  assert.notEqual(blockHash(BLOCK()), blockHash(MANY()))
  assert.notEqual(blockHash(MANY()), blockHash(MANY({ max: 4, noun: 'repository' })))
  // As many as there are ports from the block's own up, and sixteen at most.
  assert.equal(validateBlock(change((b) => { b.agent.port = 3081; b.agent.copies = { max: 16 } }), OWN).agent.copies.max, 16)
  assert.equal(validateBlock(change((b) => { b.agent.port = 3100; b.agent.copies = { max: 1 } }), OWN).agent.copies.max, 1)
  for (const [edit, sentence] of [
    [(b) => { b.agent.copies = { max: 12 } }, /^"agent"\.copies\.max must be a whole number from 1 to 11: each copy listens on a port of its own, from "port" \(3090\) up to 3100$/],
    [(b) => { b.agent.port = 3081; b.agent.copies = { max: 17 } }, /^"agent"\.copies\.max must be a whole number from 1 to 16:/],
    [(b) => { b.agent.copies = { max: 0 } }, /^"agent"\.copies\.max must be a whole number from 1 to 11/],
    [(b) => { b.agent.copies = { max: 2.5 } }, /^"agent"\.copies\.max must be a whole number/],
    [(b) => { b.agent.copies = { max: '3' } }, /^"agent"\.copies\.max must be a whole number/],
    [(b) => { b.agent.copies = {} }, /^"agent"\.copies\.max must be a whole number/],
    [(b) => { b.agent.copies = 3 }, /"agent"\.copies/],
    [(b) => { b.agent.copies = { max: 3, uid: 0 } }, /^"agent"\.copies has a key this harness does not know: "uid"$/],
    [(b) => { b.agent.copies = { max: 3, keys: ['a'] } }, /^"agent"\.copies has a key this harness does not know: "keys"$/],
    [(b) => { b.agent.copies = { max: 3, noun: 'Repository' } }, /^"agent"\.copies\.noun must be a word or two in lowercase letters, like repository: what the page calls a copy$/],
    [(b) => { b.agent.copies = { max: 3, noun: '<b>x</b>' } }, /^"agent"\.copies\.noun must be a word or two/],
    [(b) => { b.agent.copies = { max: 3, noun: '' } }, /^"agent"\.copies\.noun must be a word or two/],
    [(b) => { b.agent.copies = { max: 3, noun: 'repository ' } }, /^"agent"\.copies\.noun must be a word or two/],
    [(b) => { b.agent.copies = { max: 3, noun: 'x'.repeat(31) } }, /^"agent"\.copies\.noun must be a word or two/],
    // Copies are added on the page: without one there would never be a copy.
    [(b) => { b.agent.copies = { max: 3 }; delete b.view }, /^"agent"\.copies needs a "view": an admin adds each copy on its page$/],
  ]) assert.match(String(why(change(edit), OWN)), sentence)
})

test('what several copies ask for is said in plain words: up to how many, each a separate program with its own folder, port and user', () => {
  const said = describeBlock(validateBlock(MANY(), OWN))
  assert.deepEqual(said, [
    'Has the harness run a dsh of the plugin\'s own, "Superagent", as it runs a person\'s, in up to 3 copies: an admin adds each one under a name they choose (one per repository), and none runs until one is added. Each copy is a separate program, under a Linux user of its own (uid 189001 to 189031), never root, nobody else\'s and no other copy\'s, on a port of its own of this machine only (3090 to 3092). The harness makes those accounts, starts those programs and stops them: no code of the plugin runs in the harness for them.',
    'Each copy keeps its home and its sessions, and its own folders state and gh, in a folder of its own, named after it, inside the folder of the data volume named after the plugin: only that copy and the harness can open it, no other copy. Removing a copy stops it and keeps its folder.',
    'Loads in each of those dsh, and in nobody else\'s, the plugin\'s own superagent/bundle and agent, and the harness\'s llm-stream-retry: code that runs there as that copy\'s user, with what that copy is given.',
    'Each copy is given the model route as every dsh is, with requests that wait their turn with everyone\'s and are counted apart from any person\'s and from the other copies\', its own name (VERTEX_AGENT_COPY), and SUPERAGENT_REPOSITORY of the deployment besides.',
    'Each can reach the network like the harness itself, and its agent runs commands as that copy\'s user.',
    'They run only while SUPERAGENT says on.',
    'Each is told the logins of the admins, as they are when it starts.',
    'The harness makes a key per copy at each start, gives it to that copy as SUPERAGENT_API_KEY, and adds it as the header x-superagent-key to the requests of an admin who looks at that copy, under /orchestrator/api: nothing else on this machine is given it, no other copy either.',
    'A copy starts with the harness once gh/hosts.yml exists in its own folders, and when an admin opens it. If one stops by itself, the harness starts it again.',
    'Lets an admin, and nobody else, add and remove copies and switch a browser to one of them, from a page of the harness\'s own at /__harness/superagent (with /__harness/superagent/<a copy\'s name>/open and /leave): for 2 hours, or until they go back, what that browser opens here is that copy\'s dsh and not their own, live connections included, with a bar that names the copy and leads back.',
    'The cookie harness_view keeps that choice, and never reaches a dsh. Each opening, each copy added and each copy removed is written in the audit trail.',
    'Answers /__harness/api/superagent itself, for admins only, with the copies and whether each runs, and takes there the adding and the removing of a copy.',
    'Gives the apps of admins, and nobody else\'s, the address of that page, as "superagent".',
  ])
  const one = describeBlock(validateBlock({ schema: 1, audience: 'admins', agent: { name: 'A', port: 3100, bundles: [{ core: 'compute-queue' }], boot: true, copies: { max: 1 } }, view: { hours: 1 } }, OWN))
  assert.match(one[0], /in up to 1 copy: an admin adds each one under a name they choose \(one per copy\).* on a port of its own of this machine only \(3100\)\./)
  assert.equal(one[1], 'Each copy keeps its home and its sessions in a folder of its own, named after it, inside the folder of the data volume named after the plugin: only that copy and the harness can open it, no other copy. Removing a copy stops it and keeps its folder.')
  assert.equal(one[5], 'Each copy starts with the harness. If one stops by itself, the harness starts it again.')
  // Without "copies" not a word changes (the test above holds them all).
  assert.equal(describeBlock(validateBlock(BLOCK(), OWN)).some((s) => /cop(y|ies)/.test(s)), false)
})

/** The real supervisor (gate/agent.mjs) in front of stand-in processes, and the real store of the copies (gate/plugin-store.mjs). */
function manyGate({ block = MANY(), origin = ORIGIN, pages = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'declared-copies-'))
  const spawned = [], audit = [], lines = []
  const spawn = (cmd, args, options) => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, killed: [], pid: 1000 + spawned.length, cmd, args, options, kill(sig) { this.killed.push(sig); if (this.exitCode === null) { this.exitCode = 0; this.emit('exit', null, sig) } } })
    spawned.push(child)
    if (cmd !== 'dsh') setImmediate(() => { child.exitCode = 0; child.emit('exit', 0, null) })
    // A dsh says its token as soon as it is started.
    else setImmediate(() => child.stdout.write(`dsh: http://127.0.0.1:${args[6]}/?token=tok_${args[6]}\n`))
    return child
  }
  const agents = createAgents({ env: { SUPERAGENT: 'on' }, base: path.join(dir, 'data'), setup: '/the/setup.mjs', ship: '/ship', contextSync: null, isRoot: false, spawn, log: (line) => lines.push(line) })
  const store = createPluginStore({ env: {}, authDir: path.join(dir, 'auth'), dataDir: path.join(dir, 'plugins') })
  const spec = validateBlock(block, OWN)
  const hash = blockHash(block)
  let ok = true
  const gate = createDeclaredGate({
    manifest: { id: 'superagent', name: 'Superagent', dir, switches: [] }, spec, hash, env: { SUPERAGENT: 'on' }, approved: () => (ok ? hash : null), agents, origin,
    copies: { list: (id) => store.copiesOf(id), add: (...a) => store.addCopy(...a), remove: (...a) => store.removeCopy(...a) },
    core: { audit: { record: (entry) => audit.push(entry) } }, log: (line) => lines.push(line),
    ...(pages ? { pages: { agent: () => 'THE PAGE OF ONE', agentCopies: (info) => `COPIES ${JSON.stringify(info)}`, message: (title, words, link) => `MESSAGE ${title} | ${words} | ${link}` } } : {}),
  })
  const dsh = () => spawned.filter((c) => c.cmd === 'dsh')
  return { gate, agents, store, audit, lines, dir, dsh, withdraw: () => { ok = false }, state: () => JSON.parse(fs.readFileSync(path.join(dir, 'auth', 'plugins.json'), 'utf8')) }
}
/** A request with a body, as an admin's page sends one. */
function post(gate, pathname, body, { me = ADMIN, headers = { origin: ORIGIN, 'x-harness': '1' }, access = {} } = {}) {
  const res = { status: null, headers: {}, body: '', headersSent: false, writeHead(status, h = {}) { this.status = status; this.headers = h; this.headersSent = true }, end(text = '') { this.body = String(text) } }
  const req = { method: 'POST', url: pathname, headers, async* [Symbol.asyncIterator]() { if (body !== undefined) yield Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)) } }
  return Promise.resolve(gate.harness(req, res, { access, url: new URL(pathname, 'http://x'), me, origin: ORIGIN })).then((answered) => ({ answered, ...res, json: (() => { try { return JSON.parse(res.body) } catch { return null } })() }))
}
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms))
// Waits (up to 3 s) for a copy's process to be started, rather than a fixed delay a loaded CI runner can outlast.
const until = async (check) => { for (let i = 0; i < 100 && !check(); i++) await settle() }

test('an admin adds and removes copies on the gate\'s own page: each gets its own port and user, kept across restarts, and one audit line', async (t) => {
  const w = manyGate()
  t.after(() => w.agents.stopAll())
  // The page is the harness's own, with what the block says; no copy exists until one is added.
  const page = await ask(w.gate, 'GET', '/__harness/superagent', { headers: { accept: 'text/html' } })
  assert.equal(page.status, 200)
  assert.deepEqual(JSON.parse(page.body.slice(7)), { name: 'Superagent', says: 'It answers @mentions in one repository.', page: '/__harness/superagent', api: '/__harness/api/superagent', hours: 2, plugin: 'Superagent', id: 'superagent', max: 3, noun: 'repository' })
  assert.deepEqual(JSON.parse((await ask(w.gate, 'GET', '/__harness/api/superagent')).body), { name: 'Superagent', enabled: true, max: 3, noun: 'repository', copies: [] })
  assert.equal(w.dsh().length, 0)
  assert.equal(fs.existsSync(path.join(w.dir, 'data')), false)

  const first = await post(w.gate, '/__harness/api/superagent', { action: 'add', key: 'vertex-harness' })
  assert.equal(first.status, 200, first.body)
  assert.deepEqual(first.json.copies.map((c) => [c.key, c.port, c.uid, c.addedBy, c.running]), [['vertex-harness', 3090, 189001, 'ada', false]])
  const second = await post(w.gate, '/__harness/api/superagent', { action: 'add', key: 'infra' })
  assert.deepEqual(second.json.copies.map((c) => [c.key, c.port, c.uid]), [['vertex-harness', 3090, 189001], ['infra', 3091, 189002]])
  assert.deepEqual(w.audit, [
    { who: 'ada', kind: 'admin', detail: 'Added the repository vertex-harness to the Superagent' },
    { who: 'ada', kind: 'admin', detail: 'Added the repository infra to the Superagent' },
  ])
  // Kept with the approvals, in the gate's own state.
  const kept = w.state().copies.superagent
  assert.deepEqual(kept.list.map((c) => [c.key, c.port, c.uid, c.by]), [['vertex-harness', 3090, 189001, 'ada'], ['infra', 3091, 189002, 'ada']])
  assert.deepEqual(kept.uids, { 'vertex-harness': 189001, infra: 189002 })
  assert.deepEqual(w.agents.copies('superagent'), ['vertex-harness', 'infra'])
  // "boot" names a file no copy has yet: nothing was started by the adding.
  assert.equal(w.dsh().length, 0)

  // What is refused, each with a sentence, and nothing is written for it.
  for (const [body, status, sentence] of [
    [{ action: 'add', key: 'infra' }, 409, /^infra is there already\.$/],
    [{ action: 'add', key: 'Infra' }, 400, /^A name is 1 to 31 lowercase letters, digits and dashes, and starts with a letter or a digit\.$/],
    [{ action: 'add', key: '../auth' }, 400, /^A name is/],
    [{ action: 'add', key: '-x' }, 400, /^A name is/],
    [{ action: 'add', key: 'x'.repeat(32) }, 400, /^A name is/],
    [{ action: 'add', key: '' }, 400, /^A name is/],
    [{ action: 'add' }, 400, /^A name is/],
    [{ action: 'add', key: ['a'] }, 400, /^A name is/],
    // The folders the one dsh of a block without "copies" kept right in the plugin's folder.
    [{ action: 'add', key: 'home' }, 400, /^home is a folder name this plugin's dsh uses itself: choose another name\.$/],
    [{ action: 'add', key: 'dsh' }, 400, /^dsh is a folder name/],
    [{ action: 'add', key: 'state' }, 400, /^state is a folder name/],
    [{ action: 'add', key: 'gh' }, 400, /^gh is a folder name/],
    [{ action: 'remove', key: 'nobody' }, 404, /^There is no nobody here\.$/],
    [{ action: 'rename', key: 'infra' }, 400, /^Say what to do/],
    ['not json', 400, /^Say what to do/],
    [[1], 400, /^Say what to do/],
    [`{"action":"add","key":"${'x'.repeat(5000)}"}`, 400, /^Say what to do/],
  ]) {
    const no = await post(w.gate, '/__harness/api/superagent', body)
    assert.equal(no.status, status, JSON.stringify(body).slice(0, 80))
    assert.match(no.json.error, sentence, JSON.stringify(body).slice(0, 80))
  }
  // Only an admin's own page: the harness's origin and its header, as its other writes.
  for (const headers of [{ origin: 'https://evil.example', 'x-harness': '1' }, { 'sec-fetch-site': 'cross-site', 'x-harness': '1' }, { origin: ORIGIN }, {}]) {
    const no = await post(w.gate, '/__harness/api/superagent', { action: 'add', key: 'sneaky' }, { headers })
    assert.deepEqual([no.status, no.json], [403, { error: 'Cross-site request refused.' }], JSON.stringify(headers))
  }
  assert.equal((await post(w.gate, '/__harness/api/superagent', { action: 'add', key: 'sneaky' }, { me: MEMBER })).status, 404)
  assert.equal((await post(w.gate, '/__harness/api/superagent', { action: 'add', key: 'sneaky' }, { me: null })).status, 401)
  assert.equal((await post(w.gate, '/__harness/api/superagent', { action: 'add', key: 'sneaky' }, { access: { service: true } })).status, 401)
  assert.equal((await ask(w.gate, 'PUT', '/__harness/api/superagent', { headers: { origin: ORIGIN, 'x-harness': '1' } })).status, 405)
  assert.equal(w.audit.length, 2)
  assert.equal(w.state().copies.superagent.list.length, 2)

  // As many as the block says, and no more.
  assert.equal((await post(w.gate, '/__harness/api/superagent', { action: 'add', key: 'third' })).status, 200)
  const full = await post(w.gate, '/__harness/api/superagent', { action: 'add', key: 'fourth' })
  assert.deepEqual([full.status, full.json.error], [409, 'There are 3 already, and that is the most this plugin\'s declaration allows.'])

  // Removed: forgotten here and stopped, with its folder kept. Its port goes to the next one added, its user to nobody else.
  const opened = await post(w.gate, '/__harness/superagent/infra/open', undefined, { headers: { origin: ORIGIN } })
  assert.equal(opened.status, 302)
  await until(() => w.agents.running('superagent', 'infra'))
  assert.equal(w.agents.running('superagent', 'infra').port, 3091)
  const folder = path.join(w.dir, 'data', 'superagent', 'infra')
  fs.writeFileSync(path.join(folder, 'state', 'tickets.json'), '[]')
  const gone = await post(w.gate, '/__harness/api/superagent', { action: 'remove', key: 'infra' })
  assert.equal(gone.status, 200)
  assert.deepEqual(gone.json.copies.map((c) => c.key), ['vertex-harness', 'third'])
  assert.deepEqual(w.dsh().map((c) => c.killed), [['SIGTERM']])
  assert.equal(w.agents.running('superagent', 'infra'), null)
  assert.equal(fs.readFileSync(path.join(folder, 'state', 'tickets.json'), 'utf8'), '[]')
  assert.deepEqual(w.audit.at(-1), { who: 'ada', kind: 'admin', detail: 'Removed the repository infra from the Superagent: its folder is kept' })
  assert.equal((await post(w.gate, '/__harness/superagent/infra/open', undefined, { headers: { origin: ORIGIN } })).status, 404)
  const next = await post(w.gate, '/__harness/api/superagent', { action: 'add', key: 'another' })
  assert.deepEqual(next.json.copies.map((c) => [c.key, c.port, c.uid]), [['vertex-harness', 3090, 189001], ['third', 3092, 189003], ['another', 3091, 189004]])
  // The same name again: the user it had, so the folder it left is its own, and a free port.
  await post(w.gate, '/__harness/api/superagent', { action: 'remove', key: 'third' })
  // A name that is also a word every object answers to is a name like another: it gets a user of its own and is kept.
  const odd = await post(w.gate, '/__harness/api/superagent', { action: 'add', key: 'constructor' })
  assert.deepEqual([odd.status, odd.json.copies?.map((c) => [c.key, c.uid]).at(-1), odd.json.error], [200, ['constructor', 189005], undefined])
  assert.deepEqual(w.state().copies.superagent.list.map((c) => [c.key, c.uid]), [['vertex-harness', 189001], ['another', 189004], ['constructor', 189005]])
  assert.equal((await post(w.gate, '/__harness/api/superagent', { action: 'remove', key: 'constructor' })).status, 200)
  assert.equal((await post(w.gate, '/__harness/api/superagent', { action: 'remove', key: 'tostring' })).status, 404)
  const again = await post(w.gate, '/__harness/api/superagent', { action: 'add', key: 'infra' })
  assert.deepEqual(again.json.copies.map((c) => [c.key, c.port, c.uid]), [['vertex-harness', 3090, 189001], ['another', 3091, 189004], ['infra', 3092, 189002]])
  assert.deepEqual(w.state().copies.superagent.uids, { 'vertex-harness': 189001, infra: 189002, third: 189003, another: 189004, constructor: 189005 })
  assert.deepEqual(w.state().history.map((h) => [h.action, h.key]), [['add-copy', 'vertex-harness'], ['add-copy', 'infra'], ['add-copy', 'third'], ['remove-copy', 'infra'], ['add-copy', 'another'], ['remove-copy', 'third'], ['add-copy', 'constructor'], ['remove-copy', 'constructor'], ['add-copy', 'infra']])

  // A restart: another gate over the same state knows the same copies, at the same ports and users.
  const later = createPluginStore({ env: {}, authDir: path.join(w.dir, 'auth'), dataDir: path.join(w.dir, 'plugins') })
  assert.deepEqual(later.copiesOf('superagent').map((c) => [c.key, c.port, c.uid]), [['vertex-harness', 3090, 189001], ['another', 3091, 189004], ['infra', 3092, 189002]])
  assert.deepEqual(later.copiesOf('other'), [])
  // The self-test names the copies.
  const check = w.gate.checks.find((c) => c.id === 'superagent-agent')
  assert.deepEqual(await check.run(), { state: 'ok', says: 'Superagent has 3 copies (one per repository), each a dsh of its own: none runs now. One that is not running starts when an admin opens it.' })
  // The approval withdrawn: every copy is stopped, and the copies an admin added are kept for the next approval.
  await post(w.gate, '/__harness/superagent/another/open', undefined, { headers: { origin: ORIGIN } })
  await until(() => w.agents.running('superagent', 'another'))
  assert.ok(w.agents.running('superagent', 'another'))
  w.withdraw()
  w.gate.sync()
  assert.equal(w.agents.known('superagent'), false)
  assert.deepEqual(w.dsh().at(-1).killed, ['SIGTERM'])
  assert.equal(later.copiesOf('superagent').length, 3)
  assert.equal((await post(w.gate, '/__harness/api/superagent', { action: 'add', key: 'late' })).answered, false)
})

test('the state of the copies is read strictly: only a name, a port and a user a copy can have, none of them twice', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'declared-copies-state-'))
  fs.mkdirSync(path.join(dir, 'auth'))
  const store = () => createPluginStore({ env: {}, authDir: path.join(dir, 'auth'), dataDir: path.join(dir, 'plugins') })
  fs.writeFileSync(path.join(dir, 'auth', 'plugins.json'), JSON.stringify({ version: 1, wanted: {}, history: [], copies: {
    superagent: {
      uids: { good: 189001, root: 0, person: 200001, one: 199000, twin: 189001, '../x': 189005, late: 189006, far: 189007 },
      list: [
        { key: 'good', port: 3090, uid: 189001 }, { key: 'good', port: 3091, uid: 189001 }, { key: 'root', port: 3092, uid: 0 }, { key: 'person', port: 3093, uid: 200001 },
        { key: 'one', port: 3094, uid: 199000 }, { key: 'twin', port: 3095, uid: 189001 }, { key: '../x', port: 3096, uid: 189005 }, { key: 'late', port: 3090, uid: 189006 },
        { key: 'far', port: 3080, uid: 189007 }, { key: 'unknown', port: 3097, uid: 189008 }, null, 'x',
      ],
    },
    '../bad': { uids: { a: 189010 }, list: [{ key: 'a', port: 3099, uid: 189010 }] },
  } }))
  assert.deepEqual(store().copiesOf('superagent'), [{ key: 'good', port: 3090, uid: 189001, at: null, by: null }])
  // The users run out after as many names as there are users, removed ones counted: said, and nothing is given twice.
  fs.writeFileSync(path.join(dir, 'auth', 'plugins.json'), JSON.stringify({ version: 1, wanted: {}, history: [] }))
  const full = store()
  for (let i = 1; i <= 31; i++) { full.addCopy('superagent', `r${i}`, 'ada', { max: 16, port: 3081 }); full.removeCopy('superagent', `r${i}`, 'ada') }
  assert.throws(() => full.addCopy('superagent', 'one-more', 'ada', { max: 16, port: 3081 }), /^Error: Every Linux user kept for copies \(31\) belongs to a name that was added here, the removed ones too: add one of those names again\.$/)
  assert.deepEqual(full.addCopy('superagent', 'r7', 'ada', { max: 16, port: 3081 }), { key: 'r7', port: 3081, uid: 189007, at: full.copiesOf('superagent')[0].at, by: 'ada' })
  // A port is looked for from the block's own up, and never below it.
  assert.equal(full.addCopy('superagent', 'r8', 'ada', { max: 16, port: 3100 }).port, 3100)
  assert.throws(() => full.addCopy('superagent', 'r9', 'ada', { max: 16, port: 3100 }), /^Error: No port is free for one more\.$/)
  assert.deepEqual(full.copiesOf('superagent').map((c) => c.key), ['r7', 'r8'])
})

test('the cookie names the copy: the admin is shown that copy and no other, with its own key, and a copy that is gone ends the cookie', async (t) => {
  const w = manyGate({ block: change((b) => { b.agent.copies = { max: 3, noun: 'repository' }; delete b.agent.boot }) })
  t.after(() => w.agents.stopAll())
  await post(w.gate, '/__harness/api/superagent', { action: 'add', key: 'vertex-harness' })
  await post(w.gate, '/__harness/api/superagent', { action: 'add', key: 'infra' })
  const viewing = (cookie, user = ADMIN, access = {}) => w.gate.view({ headers: cookie === null ? {} : { cookie } }, user, access)
  // Open: a POST from the harness's own pages, at the copy's own address. It starts that copy and no other.
  const open = await post(w.gate, '/__harness/superagent/infra/open', undefined, { headers: { origin: ORIGIN } })
  assert.deepEqual([open.status, open.headers.location, open.headers['set-cookie']], [302, '/', 'harness_view=superagent:infra; Path=/; HttpOnly; SameSite=Lax; Max-Age=7200; Secure'])
  assert.deepEqual(w.audit.at(-1), { who: 'ada', kind: 'admin', detail: 'Opened the Superagent of the repository infra' })
  await settle()
  assert.deepEqual(w.dsh().map((c) => c.args[6]), ['3091'])
  for (const [method, at, headers] of [['GET', '/__harness/superagent/infra/open', { accept: 'text/html' }], ['POST', '/__harness/superagent/infra/open', { origin: 'https://evil.example' }], ['POST', '/__harness/superagent/infra/open', { 'sec-fetch-site': 'cross-site' }]]) {
    const no = method === 'GET' ? await ask(w.gate, method, at, { headers }) : await post(w.gate, at, undefined, { headers })
    assert.equal(no.status, 405)
    assert.equal(no.headers['set-cookie'], undefined)
  }
  // The address of the one dsh of a block without "copies" opens nothing here, and a name nobody added neither.
  for (const at of ['/__harness/superagent/open', '/__harness/superagent/nobody/open', '/__harness/superagent/infra/open/x', '/__harness/superagent/..%2Fauth/open', '/__harness/superagent/infra/other']) {
    const no = await post(w.gate, at, undefined, { headers: { origin: ORIGIN } })
    assert.equal(no.status, 404, at)
    assert.equal(no.headers['set-cookie'], undefined, at)
  }
  assert.equal((await post(w.gate, '/__harness/superagent/infra/open', undefined, { me: MEMBER, headers: { origin: ORIGIN } })).status, 404)
  // Leave, at the copy's address or the plugin's: the cookie ends, for anyone signed in.
  for (const at of ['/__harness/superagent/infra/leave', '/__harness/superagent/leave', '/__harness/superagent/gone-since/leave']) for (const me of [ADMIN, MEMBER]) {
    const leave = await ask(w.gate, 'GET', at, { me })
    assert.deepEqual([leave.status, leave.headers.location, leave.headers['set-cookie']], [302, '/', 'harness_view=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure'], at)
  }

  // The cookie routes to the copy it names, at that copy's port, with that copy's key.
  const home = viewing('a=b; harness_view=superagent:infra; c=d'), vertex = viewing('harness_view=superagent:vertex-harness')
  assert.deepEqual([(await home.ensure()).port, (await home.ensure()).token], [3091, 'tok_3091'])
  const started = vertex.ensure()
  assert.deepEqual([(await started).port, (await started).token], [3090, 'tok_3090'])
  assert.equal(home.starting, 'The Superagent is starting, retry in a few seconds (or go back: /__harness/superagent/infra/leave)\n')
  // The bar names the copy.
  assert.match(home.banner(), /<span>You are in the Superagent's harness for <b>infra<\/b><\/span><a href="\/__harness\/superagent\/infra\/leave"[^>]*>Back to mine<\/a>/)
  assert.match(vertex.banner(), /for <b>vertex-harness<\/b><\/span><a href="\/__harness\/superagent\/vertex-harness\/leave"/)
  const prepared = (view, pathname, headers = {}) => { const r = { method: 'GET', headers: { host: 'harness.example', ...headers } }; view.prepare(r, new URL(pathname, 'http://x')); return r.headers }
  const keyHome = w.agents.key('superagent', 'infra'), keyVertex = w.agents.key('superagent', 'vertex-harness')
  assert.notEqual(keyHome, keyVertex)
  assert.deepEqual(prepared(home, '/orchestrator/api/state', { 'x-superagent-key': keyVertex }), { host: '127.0.0.1:3091', 'x-superagent-key': keyHome })
  assert.deepEqual(prepared(vertex, '/orchestrator/api/state', { origin: ORIGIN }), { host: '127.0.0.1:3090', origin: 'http://127.0.0.1:3090', 'x-superagent-key': keyVertex })
  assert.deepEqual(prepared(home, '/api/chat', { 'x-superagent-key': keyVertex }), { host: 'harness.example' })
  // What each dsh was given: its own key, its own name, its own folders.
  const [dshHome, dshVertex] = w.dsh()
  assert.deepEqual([dshHome.options.env.VERTEX_AGENT_COPY, dshHome.options.env.SUPERAGENT_API_KEY, dshHome.options.env.SUPERAGENT_STATE_DIR], ['infra', keyHome, path.join(w.dir, 'data', 'superagent', 'infra', 'state')])
  assert.deepEqual([dshVertex.options.env.VERTEX_AGENT_COPY, dshVertex.options.env.SUPERAGENT_API_KEY, dshVertex.options.env.SUPERAGENT_STATE_DIR], ['vertex-harness', keyVertex, path.join(w.dir, 'data', 'superagent', 'vertex-harness', 'state')])

  // Nobody else is shown a copy, and another cookie is not this block's to end.
  assert.equal(viewing(null), null)
  assert.equal(viewing('harness_view='), null)
  assert.equal(viewing('harness_view=other'), null)
  assert.equal(viewing('harness_view=other:infra'), null)
  assert.equal(viewing('harness_view=superagents:infra'), null)
  assert.equal(viewing('harness_session=superagent:infra'), null)
  assert.equal(viewing('harness_view=superagent:infra', MEMBER), null)
  assert.equal(viewing('harness_view=superagent:infra', ADMIN, { service: true }), null)
  // A copy nobody added, the cookie of a block without "copies", a name that is not one: ended, and the admin's own dsh answers.
  const ended = { stale: 'harness_view=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure' }
  for (const value of ['superagent:nobody', 'superagent', 'superagent:', 'superagent:infra:x', 'superagent:../auth', 'superagent:INFRA']) assert.deepEqual(viewing(`harness_view=${value}`), ended, value)
  // Removed while a browser was on it: the next request ends the cookie.
  await post(w.gate, '/__harness/api/superagent', { action: 'remove', key: 'infra' })
  assert.deepEqual(viewing('harness_view=superagent:infra'), ended)
  assert.ok(viewing('harness_view=superagent:vertex-harness').ensure)
  const check = w.gate.checks.find((c) => c.id === 'superagent-agent')
  assert.deepEqual(await check.run(), { state: 'ok', says: 'Superagent has 1 copy (one per repository), each a dsh of its own: vertex-harness (uid 189001, port 3090) runs. One that is not running starts when an admin opens it.' })
  // Stopped with the plugins.
  await w.gate.stop()
  assert.equal(w.agents.known('superagent'), false)
  assert.deepEqual(w.dsh().map((c) => c.killed), [['SIGTERM'], ['SIGTERM']])
})

test('without the gate\'s pages the copies\' page still lists each copy with its own Open, and a block without "copies" answers as before', async (t) => {
  const w = manyGate({ pages: false })
  t.after(() => w.agents.stopAll())
  await post(w.gate, '/__harness/api/superagent', { action: 'add', key: 'infra' })
  const page = await ask(w.gate, 'GET', '/__harness/superagent', { headers: { accept: 'text/html' } })
  assert.match(page.body, /<li>infra <form method="post" action="\/__harness\/superagent\/infra\/open">/)
  // The one dsh of a block without "copies": the same addresses, the same cookie, and no copy can be added to it.
  const one = manyGate({ block: BLOCK() })
  t.after(() => one.agents.stopAll())
  assert.equal((await ask(one.gate, 'GET', '/__harness/superagent', { headers: { accept: 'text/html' } })).body, 'THE PAGE OF ONE')
  assert.deepEqual(JSON.parse((await ask(one.gate, 'GET', '/__harness/api/superagent')).body), { name: 'Superagent', enabled: true, running: false, starting: false, startedAt: null, restartsAt: null })
  assert.equal((await post(one.gate, '/__harness/api/superagent', { action: 'add', key: 'infra' })).status, 405)
  assert.equal(fs.existsSync(path.join(one.dir, 'auth', 'plugins.json')), false)
  assert.equal((await post(one.gate, '/__harness/superagent/infra/open', undefined, { headers: { origin: ORIGIN } })).status, 404)
  const open = await post(one.gate, '/__harness/superagent/open', undefined, { headers: { origin: ORIGIN } })
  assert.equal(open.headers['set-cookie'], 'harness_view=superagent; Path=/; HttpOnly; SameSite=Lax; Max-Age=7200; Secure')
  assert.equal(one.gate.view({ headers: { cookie: 'harness_view=superagent:infra' } }, ADMIN, {}), null)
  assert.ok(one.gate.view({ headers: { cookie: 'harness_view=superagent' } }, ADMIN, {}))
  await settle()
  assert.equal(one.dsh()[0].options.env.VERTEX_AGENT_COPY, undefined)
  assert.equal(one.dsh()[0].options.cwd, path.join(one.dir, 'data', 'superagent', 'home', 'workspace'))
})
