import assert from 'node:assert/strict'
import http from 'node:http'
import test from 'node:test'
import { handle, matches } from './artifact-links.mjs'

const TOKEN = 'A'.repeat(32)

// The public door: one person's dsh stand-in answers its token, anything else is a 404.
async function door(t, dshAnswer) {
  const asked = []
  const server = http.createServer((req, res) => handle(req, res, {
    getUser: (login) => (login === 'acme' ? { login } : null),
    ensureDsh: async () => ({ port: 1, token: 't' }),
    dshRequest: async (_dsh, r) => { asked.push(r.path); return dshAnswer(r) },
    log: () => {},
  }))
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve) }))
  const get = async (path, method = 'GET') => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method })
    return { status: r.status, headers: r.headers, text: await r.text() }
  }
  return { get, asked }
}

test('the door hands a shared link to its owner\'s dsh and passes back only the page', async (t) => {
  const page = { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "sandbox allow-scripts; frame-ancestors 'none'", 'set-cookie': 'dsh-auth-1=secret', 'x-other': '1' }, body: Buffer.from('<h1>Shared</h1>') }
  const d = await door(t, (r) => (r.path === `/api/artifacts/shared?token=${TOKEN}` ? page : { status: 404, headers: {}, body: Buffer.from('') }))
  assert.equal(matches(`/s/acme/${TOKEN}`), true)
  assert.equal(matches('/s/acme/short'), false)
  const ok = await d.get(`/s/acme/${TOKEN}`)
  assert.equal(ok.status, 200)
  assert.equal(ok.text, '<h1>Shared</h1>')
  assert.match(ok.headers.get('content-security-policy'), /^sandbox /)
  assert.equal(ok.headers.get('set-cookie'), null, 'no dsh cookie leaves')
  assert.equal(ok.headers.get('x-other'), null)
  assert.equal(ok.headers.get('cache-control'), 'no-store')
  // Unknown person, bad token, revoked token: the same 404, and no dsh is asked for the first two.
  for (const path of [`/s/someone/${TOKEN}`, '/s/acme/bad', `/s/acme/${'B'.repeat(32)}`]) assert.equal((await d.get(path)).status, 404, path)
  assert.deepEqual(d.asked, [`/api/artifacts/shared?token=${TOKEN}`, `/api/artifacts/shared?token=${'B'.repeat(32)}`])
  assert.equal((await d.get(`/s/acme/${TOKEN}`, 'POST')).status, 405)
})

test('a page dsh sent without a policy still gets a sandbox', async (t) => {
  const d = await door(t, () => ({ status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from('x') }))
  const r = await d.get(`/s/acme/${TOKEN}`)
  assert.match(r.headers.get('content-security-policy'), /^sandbox;/)
})
