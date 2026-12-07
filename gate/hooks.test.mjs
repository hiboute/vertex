import assert from 'node:assert/strict'
import http from 'node:http'
import test from 'node:test'
import { dshRequest, handle } from './hooks.mjs'

// A stand-in for one person's dsh: it gives its cookie for the launch token, answers /api/fast, and never answers /api/slow.
async function dsh(t) {
  const seen = [], closed = []
  let onClosed = () => {}
  const server = http.createServer((req, res) => {
    seen.push(req.url)
    if (req.url.startsWith('/?token=')) { res.writeHead(200, { 'set-cookie': 'dsh-auth-1=abc; Path=/' }); res.end('ok'); return }
    if (req.url === '/api/fast') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); return }
    // Left without an answer: the test sees when the gate closes it.
    res.on('close', () => { closed.push(req.url); onClosed() })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve) }))
  const closedOnce = (count) => new Promise((resolve) => { const look = () => { if (closed.length >= count) resolve() }; onClosed = look; look() })
  return { port: server.address().port, seen, closed, closedOnce }
}

test('a request to dsh that the caller gives up is closed, not left open until dsh answers', async (t) => {
  const agent = await dsh(t)
  const target = { port: agent.port, token: `token-${agent.port}-a` }
  // Without a signal, and with one that is never aborted, a request is answered as before.
  const plain = await dshRequest(target, 'harness.test', { path: '/api/fast' })
  assert.deepEqual([plain.status, plain.body.toString('utf8')], [200, '{"ok":true}'])
  const kept = new AbortController()
  assert.equal((await dshRequest(target, 'harness.test', { path: '/api/fast', signal: kept.signal })).status, 200)

  // A question dsh does not answer: once the signal is aborted the request rejects, and dsh sees it closed.
  const stop = new AbortController()
  const asking = dshRequest(target, 'harness.test', { path: '/api/slow', signal: stop.signal })
  const outcome = asking.then(() => 'answered', (error) => error.name)
  for (const until = Date.now() + 20_000; !agent.seen.includes('/api/slow') && Date.now() < until;) await new Promise((resolve) => setTimeout(resolve, 5))
  assert.ok(agent.seen.includes('/api/slow'))
  assert.deepEqual(agent.closed, [])
  stop.abort()
  assert.equal(await outcome, 'AbortError')
  await agent.closedOnce(1)
  assert.deepEqual(agent.closed, ['/api/slow'])

  // A signal that was aborted before the request: nothing is asked of dsh at all, not even its cookie.
  const other = await dsh(t)
  const gone = new AbortController()
  gone.abort()
  await assert.rejects(dshRequest({ port: other.port, token: `token-${other.port}-b` }, 'harness.test', { path: '/api/fast', signal: gone.signal }), { name: 'AbortError' })
  assert.deepEqual(other.seen, [])
})

test('a dsh that stops in the middle of its answer: the request rejects, with or without a signal, and is not left waiting for ever', async (t) => {
  // A stand-in that starts an answer and then goes away (dsh stopped, or was replaced by an update), with a length and without one.
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/?token=')) { res.writeHead(200, { 'set-cookie': 'dsh-auth-1=abc; Path=/' }); res.end('ok'); return }
    if (req.url === '/api/whole') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); return }
    res.writeHead(200, { 'content-type': 'application/json', ...(req.url === '/api/length' ? { 'content-length': '100' } : {}) })
    res.write('{"ok":', () => setTimeout(() => req.socket.destroy(), 20))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve) }))
  const target = { port: server.address().port, token: `token-${server.address().port}-c` }
  const unhandled = []
  const onUnhandled = (error) => unhandled.push(error)
  process.on('unhandledRejection', onUnhandled)
  t.after(() => process.off('unhandledRejection', onUnhandled))
  // What became of a request, or 'still waiting' when nothing did for a long while.
  const fate = (asking) => { let timer; return Promise.race([asking.then(() => 'answered', () => 'rejected'), new Promise((resolve) => { timer = setTimeout(() => resolve('still waiting'), 20_000) })]).finally(() => clearTimeout(timer)) }
  assert.equal(await fate(dshRequest(target, 'harness.test', { path: '/api/length' })), 'rejected')
  assert.equal(await fate(dshRequest(target, 'harness.test', { path: '/api/chunks' })), 'rejected')
  assert.equal(await fate(dshRequest(target, 'harness.test', { path: '/api/chunks', signal: new AbortController().signal })), 'rejected')
  // Half an answer is never handed on as a whole one, and the next request is answered as before.
  const next = await dshRequest(target, 'harness.test', { path: '/api/whole' })
  assert.deepEqual([next.status, next.body.toString('utf8')], [200, '{"ok":true}'])
  // A signal aborted in the middle of the answer: rejected once, and nothing is left unhandled.
  const stop = new AbortController()
  const slow = http.createServer((req, res) => {
    if (req.url.startsWith('/?token=')) { res.writeHead(200, { 'set-cookie': 'dsh-auth-1=abc; Path=/' }); res.end('ok'); return }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.write('{"ok":', () => stop.abort())
  })
  await new Promise((resolve) => slow.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => { slow.closeAllConnections(); slow.close(resolve) }))
  await assert.rejects(dshRequest({ port: slow.address().port, token: `token-${slow.address().port}-d` }, 'harness.test', { path: '/api/half', signal: stop.signal }), { name: 'AbortError' })
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.deepEqual(unhandled, [])
})

test('the public hook door with a dsh that stops in the middle of its answer: the caller is told 502, not left without an answer', async (t) => {
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/?token=')) { res.writeHead(200, { 'set-cookie': 'dsh-auth-1=abc; Path=/' }); res.end('ok'); return }
    req.resume()
    res.writeHead(200, { 'content-type': 'application/json' })
    res.write('{"ok":', () => setTimeout(() => req.socket.destroy(), 20))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve) }))
  const logged = []
  // The door itself, as gate.mjs serves it.
  const door = http.createServer((req, res) => handle(req, res, { getUser: (login) => (login === 'ada' ? { login } : null), ensureDsh: async () => ({ port: server.address().port, token: `token-${server.address().port}-door` }), host: 'harness.test', log: (line) => logged.push(line) }))
  await new Promise((resolve) => door.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => { door.closeAllConnections(); door.close(resolve) }))
  const answer = await fetch(`http://127.0.0.1:${door.address().port}/__hooks/ada/00000000-0000-4000-8000-000000000000`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(20_000) })
  assert.equal(answer.status, 502)
  assert.deepEqual(await answer.json(), { error: 'upstream error' })
  assert.equal(logged.length, 1)
})
