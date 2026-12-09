// GET /__harness/api/server: what the iPhone and Mac apps read before anyone signs in, to check that
// the address a person typed is a Vertex server and how it signs people in.

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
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

async function startGate(extra) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-server-info-'))
  const port = await freePort()
  const child = spawn(process.execPath, [GATE], {
    env: { PATH: process.env.PATH, AUTH_DIR: dir, GATE_PORT: String(port), VERTEX_NETWORK_POLICY: 'off', GATE_INSECURE_NO_ACCESS: '1', HARNESS_ADMINS: 'alice', ...extra },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let out = ''
  child.stdout.on('data', (d) => { out += d })
  child.stderr.on('data', (d) => { out += d })
  const end = Date.now() + 8000
  while (!out.includes('listening on')) {
    if (Date.now() > end) throw new Error(`gate did not start:\n${out}`)
    await new Promise((r) => setTimeout(r, 40))
  }
  return { url: `http://127.0.0.1:${port}`, log: () => out, stop: () => { child.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }) } }
}

test('the server route answers without a sign-in: product, name, host and GitHub sign-in, nothing else', async (t) => {
  const gate = await startGate({ PUBLIC_HOST: 'https://vertex.example.com/', HARNESS_NAME: 'Team Vertex', SPARK_CONSOLE_URL: 'https://console.internal', STEEL_VIEWER_URL: 'https://steel.internal/' })
  t.after(gate.stop)
  const res = await fetch(`${gate.url}/__harness/api/server`)
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.deepEqual(body, {
    product: 'vertex-harness', api: 1, name: 'Team Vertex', host: 'vertex.example.com',
    signIn: { method: 'github', ready: false, login: '/__harness/login', app: '/__app/auth' },
  })
  assert.ok(!JSON.stringify(body).includes('internal'), 'no internal address before sign-in')
  // Everything else still wants a sign-in.
  assert.equal((await fetch(`${gate.url}/__harness/api/me`)).status, 401)
})

test('without PUBLIC_HOST the gate starts on localhost and says what to set', async (t) => {
  const gate = await startGate({})
  t.after(gate.stop)
  assert.equal((await (await fetch(`${gate.url}/__harness/api/server`)).json()).host, 'localhost')
  assert.match(gate.log(), /PUBLIC_HOST is not set/)
})
