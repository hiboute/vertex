// The first admin's setup of GitHub sign-in on a fresh server, on the real gate
// (gate.mjs) in front of a fake GitHub API: the sign-in page links to the setup
// page with no key, and the app GitHub creates is kept only when its owner is
// one of VERTEX_ADMINS (or the one-time key from the log vouched for the page).

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const GATE = fileURLToPath(new URL('../gate.mjs', import.meta.url))
const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)) })
  s.on('error', reject)
})

// GitHub's manifest conversion: the code names the owner of the app it "created".
async function fakeGitHub(t) {
  const port = await freePort()
  const server = http.createServer((req, res) => {
    const m = req.url.match(/^\/app-manifests\/([^/]+)\/conversions$/)
    if (req.method !== 'POST' || !m) { res.writeHead(404); return res.end('{}') }
    const owner = decodeURIComponent(m[1]).split('-')[0]
    res.writeHead(201, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ id: 7, slug: `vertex-${owner}`, name: 'Vertex (test)', owner: { login: owner }, client_id: 'Iv1.x', client_secret: 's', pem: 'k', webhook_secret: null }))
  })
  await new Promise((r) => server.listen(port, '127.0.0.1', r))
  t.after(() => server.close())
  return `http://127.0.0.1:${port}`
}

async function startGate(t, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-first-setup-'))
  const auth = path.join(dir, 'auth'), bin = path.join(dir, 'bin')
  fs.mkdirSync(auth, { recursive: true })
  fs.mkdirSync(bin)
  fs.writeFileSync(path.join(bin, 'dsh'), `#!/bin/sh\nsleep 600\n`, { mode: 0o755 })
  fs.writeFileSync(path.join(dir, 'setup.sh'), 'exit 0\n')
  const port = await freePort()
  const api = await fakeGitHub(t)
  // No GATE_INSECURE_NO_ACCESS: the setup is checked as a real server runs it.
  const env = {
    PATH: `${bin}:${process.env.PATH}`, AUTH_DIR: auth, GATE_PORT: String(port), VERTEX_NETWORK_POLICY: 'off', PUBLIC_HOST: '127.0.0.1',
    VERTEX_ADMINS: 'Alice', VERTEX_LEGACY_USER: 'alice', VERTEX_LEGACY_UID: String(process.getuid()),
    VERTEX_LEGACY_HOME: path.join(dir, 'home'), VERTEX_LEGACY_DSH_HOME: path.join(dir, 'dsh'), HARNESS_USERS_DIR: path.join(dir, 'users'),
    DSH_PORT: String(await freePort()), HARNESS_PROFILE_SETUP: path.join(dir, 'setup.sh'), HARNESS_CONTEXT_SYNC: path.join(dir, 'absent.mjs'),
    DRAIN_MAX_MS: '0', TESTSET_EVERY_MS: '0', GITHUB_API_URL: api, GITHUB_URL: 'https://github.example', ...extra,
  }
  const child = spawn(process.execPath, [GATE], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', (c) => { output += c })
  child.stderr.on('data', (c) => { output += c })
  t.after(async () => {
    child.kill('SIGKILL')
    await new Promise((r) => (child.exitCode !== null || child.signalCode ? r() : child.once('exit', r)))
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const get = (route, cookie = '') => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: route, headers: { cookie, 'user-agent': 'test' } }, (res) => {
      let text = ''
      res.on('data', (c) => { text += c })
      res.on('end', () => resolve({ status: res.statusCode, text, headers: res.headers }))
    })
    req.on('error', reject)
    req.end()
  })
  for (let end = Date.now() + 15000; !/listening on/.test(output); await new Promise((r) => setTimeout(r, 50))) {
    if (Date.now() > end || child.exitCode !== null) throw new Error(`gate did not start:\n${output}`)
  }
  const key = output.match(/\/__harness\/setup\?key=([A-Za-z0-9_-]+)/)?.[1]
  return { get, key, appFile: path.join(auth, 'github-app.json'), output: () => output }
}

/** Opens the setup page and returns the state on its form and the cookie it set. */
async function openSetup(gate, query = '') {
  const page = await gate.get(`/__harness/setup${query}`)
  assert.equal(page.status, 200, page.text)
  assert.match(page.text, /Create the GitHub App/)
  const state = page.text.match(/settings\/apps\/new\?state=([A-Za-z0-9_-]+)/)[1]
  const cookie = String(page.headers['set-cookie']).split(';')[0]
  return { page, state, cookie }
}

test('a fresh server offers the setup on its sign-in page, and keeps the app an admin creates', async (t) => {
  const gate = await startGate(t)
  const login = await gate.get('/__harness/login')
  assert.equal(login.status, 200)
  assert.match(login.text, /not set up yet/)
  assert.match(login.text, /href="\/__harness\/setup"/)
  assert.match(login.text, /Set up GitHub sign-in/)

  // No key: the page opens for anyone, and says who must create the app.
  const { page, state, cookie } = await openSetup(gate)
  assert.match(page.text, /keeps it only if that account is one of its admins/)
  // The owner's login is matched without regard to case (VERTEX_ADMINS is "Alice").
  const done = await gate.get(`/__harness/setup/done?code=alice-1&state=${state}`, cookie)
  assert.equal(done.status, 302)
  assert.equal(done.headers.location, '/__harness/auth/start?next=%2F')
  assert.equal(JSON.parse(fs.readFileSync(gate.appFile, 'utf8')).owner, 'alice')
  // Once set up, the page only says so, and sign-in is offered.
  assert.match((await gate.get('/__harness/setup')).text, /Already set up/)
  assert.match((await gate.get('/__harness/login')).text, /Continue with GitHub/)
})

test('an app created on an account that is not an admin is not kept', async (t) => {
  const gate = await startGate(t)
  const { state, cookie } = await openSetup(gate)
  const done = await gate.get(`/__harness/setup/done?code=mallory-1&state=${state}`, cookie)
  assert.equal(done.status, 403)
  assert.match(done.text, /@mallory/)
  assert.match(done.text, /did not keep it/)
  assert.equal(fs.existsSync(gate.appFile), false)
  assert.match(gate.output(), /refused the sign-in GitHub App vertex-mallory/)
  // The server is still unclaimed: the admin can set it up after.
  assert.match((await gate.get('/__harness/login')).text, /Set up GitHub sign-in/)
  const again = await openSetup(gate)
  assert.equal((await gate.get(`/__harness/setup/done?code=alice-2&state=${again.state}`, again.cookie)).status, 302)
  assert.equal(JSON.parse(fs.readFileSync(gate.appFile, 'utf8')).slug, 'vertex-alice')
})

test('the done step needs the state of a setup page this browser opened', async (t) => {
  const gate = await startGate(t)
  const { state } = await openSetup(gate)
  const forged = await gate.get(`/__harness/setup/done?code=alice-1&state=${state}`)
  assert.equal(forged.status, 302)
  assert.equal(forged.headers.location, '/__harness/setup')
  assert.equal(fs.existsSync(gate.appFile), false)
})

test('the one-time key from the log still vouches for an app on any account', async (t) => {
  const gate = await startGate(t)
  assert.ok(gate.key, 'the gate logs the setup key')
  const { page, state, cookie } = await openSetup(gate, `?key=${gate.key}`)
  assert.doesNotMatch(page.text, /keeps it only if/)
  const done = await gate.get(`/__harness/setup/done?code=botaccount-1&state=${state}`, cookie)
  assert.equal(done.status, 302)
  assert.equal(JSON.parse(fs.readFileSync(gate.appFile, 'utf8')).owner, 'botaccount')
})

test('with no admin set, the first to set up keeps the app and becomes the admin', async (t) => {
  const gate = await startGate(t, { VERTEX_ADMINS: '', HARNESS_LEGACY_USER: '' })
  assert.match(gate.output(), /VERTEX_ADMINS is not set/)
  const { page, state, cookie } = await openSetup(gate)
  assert.match(page.text, /with no admin set, that account becomes the admin/)
  const done = await gate.get(`/__harness/setup/done?code=zoe-1&state=${state}`, cookie)
  assert.equal(done.status, 302)
  assert.equal(JSON.parse(fs.readFileSync(gate.appFile, 'utf8')).owner, 'zoe')
  const people = JSON.parse(fs.readFileSync(path.join(path.dirname(gate.appFile), 'users.json'), 'utf8')).users
  assert.equal(people.zoe.role, 'admin')
  assert.equal(people.zoe.addedBy, 'first setup')
  assert.match(gate.output(), /@zoe is the admin: first to set up/)
})
