// node --test plugins/nod/nod-page/index.test.mjs: the Host half against a stand-in Nod that
// checks what the real one checks (Host, Bearer, no foreign Origin).
import assert from 'node:assert/strict'
import http from 'node:http'
import test from 'node:test'

import { apply, summarize, messageView } from './index.js'

const TOKEN = 'tok_' + 'x'.repeat(40)
const THREAD = '4bfab89d-f64c-4c6e-baf4-301a89b4eaa0'
const ASK = '6c6171f2-8f3c-4057-8035-4e414cbbd9a0'

function fakeNod() {
  const seen = []
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, host: req.headers.host, origin: req.headers.origin, auth: req.headers.authorization, body: body ? JSON.parse(body) : null })
      const send = (status, value, type = 'application/json') => { res.writeHead(status, { 'content-type': type }); res.end(type === 'application/json' ? JSON.stringify(value) : value) }
      if (req.headers.host !== 'nod.example.test') return send(403, { error: 'This host is not permitted.' })
      if (req.headers.origin) return send(403, { error: 'This origin is not permitted.' })
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { error: 'Enter your server authentication token.' })
      if (req.url === '/api/state') return send(200, {
        threadId: THREAD, turns: [{ id: 't1', status: 'running' }], activity: [{ title: 'Train', step: 'Booking', doing: 'tool', since: 'x' }],
        configuration: { model: 'spark', llmReady: true },
        messages: [
          { id: 'u1', role: 'user', text: 'Book a train', createdAt: '2026-11-29T16:00:00Z' },
          { id: ASK, role: 'assistant', text: 'Need your OK', createdAt: '2026-11-29T16:01:00Z', approval: { id: 'ap1', state: 'pending', title: 'Pay 42 EUR', app: 'SNCF', slug: 'sncf', fields: [{ label: 'Train', value: '08:04' }] } },
        ],
      })
      if (req.url === '/api/schedules') return send(200, [{ id: 's1', title: 'Morning brief', kind: 'recurring', cron: '30 7 * * *', timeZone: 'Asia/Kolkata', enabled: true, nextRun: '2026-11-30T02:00:00Z', lastRun: null, activeRun: null }])
      if (req.url === '/api/tasks') return send(200, [{ id: 'k1', title: 'Find flights', status: 'working', now: 'searching', closedAt: null }, { id: 'k2', title: 'Old', status: 'done', closedAt: 'x' }])
      if (req.url === '/api/messages' && req.method === 'POST') return send(200, { threadId: THREAD, turnId: 't2', messageId: 'm2' })
      if (req.url === '/api/thread/stop' && req.method === 'POST') return send(200, { ok: true })
      if (req.url === '/api/browser/screen') return send(200, Buffer.from([0x89, 0x50, 0x4e, 0x47]), 'image/png')
      send(404, { error: 'not found' })
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, seen, url: `http://127.0.0.1:${server.address().port}` })))
}

function host(env) {
  const routes = new Map()
  apply({ connection: { fetch: { register: (r) => routes.set(r.path, r) } } }, { env })
  const ask = (path, body) => routes.get(path.split('?')[0]).fetch(new Request(`http://dsh${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://harness.example.test' }, body: JSON.stringify(body) } : {}))
  return { routes, ask }
}

test('without NOD_URL and NOD_AUTH_TOKEN only /enabled exists, and says no', async () => {
  const { routes, ask } = host({})
  assert.deepEqual([...routes.keys()], ['/api/nod/enabled'])
  assert.deepEqual(await (await ask('/api/nod/enabled')).json(), { enabled: false, site: null, setup: ['NOD_URL', 'NOD_AUTH_TOKEN', 'NOD_PUBLIC_HOST'] }, 'a dsh of one\'s own is told what to set')
  const inVertex = host({ HARNESS_USER: 'someone' })
  assert.deepEqual(await (await inVertex.ask('/api/nod/enabled')).json(), { enabled: false, site: null }, 'inside Vertex the gate decides: no setup page')
})

test('state, send, answer, stop and screen reach Nod with its Host, the token and no Origin', async (t) => {
  const nod = await fakeNod()
  t.after(() => nod.server.close())
  const { ask } = host({ NOD_URL: nod.url, NOD_PUBLIC_HOST: 'nod.example.test', NOD_AUTH_TOKEN: TOKEN })
  assert.deepEqual(await (await ask('/api/nod/enabled')).json(), { enabled: true, site: 'https://nod.example.test/' })

  const state = await (await ask('/api/nod/state')).json()
  assert.equal(state.working, true)
  assert.equal(state.waiting, 1)
  assert.equal(state.model, 'spark')
  assert.equal(state.messages[1].approval.title, 'Pay 42 EUR')
  assert.deepEqual(state.tasks.map((k) => k.id), ['k1'])
  assert.equal(state.schedules[0].title, 'Morning brief')

  assert.equal((await ask('/api/nod/send', { text: '  hello  ' })).status, 200)
  const sent = nod.seen.findLast((r) => r.url === '/api/messages')
  assert.equal(sent.body.text, 'hello')
  assert.equal(sent.body.threadId, THREAD)
  assert.deepEqual(sent.body.attachmentIds, [])

  assert.equal((await ask('/api/nod/answer', { messageId: ASK, approvalId: 'ap1', approved: true, label: 'Pay' })).status, 200)
  const answered = nod.seen.findLast((r) => r.url === '/api/messages')
  assert.deepEqual(answered.body.approvalAnswer, { approvalId: 'ap1', approved: true })
  assert.equal(answered.body.replyToMessageId, ASK)
  assert.equal(answered.body.text, 'Pay')

  assert.equal((await ask('/api/nod/stop', {})).status, 200)
  const screen = await ask('/api/nod/screen')
  assert.equal(screen.headers.get('content-type'), 'image/png')
  assert.equal((await screen.arrayBuffer()).byteLength, 4)

  for (const r of nod.seen) {
    assert.equal(r.host, 'nod.example.test')
    assert.equal(r.origin, undefined)
    assert.equal(r.auth, `Bearer ${TOKEN}`)
  }
})

test('bad input is refused before Nod; a wrong token is named', async (t) => {
  const nod = await fakeNod()
  t.after(() => nod.server.close())
  const { ask } = host({ NOD_URL: nod.url, NOD_PUBLIC_HOST: 'nod.example.test', NOD_AUTH_TOKEN: TOKEN })
  assert.equal((await ask('/api/nod/send', { text: '   ' })).status, 400)
  assert.equal((await ask('/api/nod/answer', { messageId: 'nope', approvalId: 'a', approved: true })).status, 400)
  assert.equal((await ask('/api/nod/answer', { messageId: ASK, approvalId: 'a', approved: 'yes' })).status, 400)
  assert.equal(nod.seen.length, 0)
  const wrong = host({ NOD_URL: nod.url, NOD_PUBLIC_HOST: 'nod.example.test', NOD_AUTH_TOKEN: 'other' })
  const r = await wrong.ask('/api/nod/state')
  assert.equal(r.status, 502)
  assert.match((await r.json()).error, /NOD_AUTH_TOKEN/)
})

test('Nod out of reach is a 502 that says so', async () => {
  const { ask } = host({ NOD_URL: 'http://127.0.0.1:9', NOD_AUTH_TOKEN: TOKEN })
  const r = await ask('/api/nod/state')
  assert.equal(r.status, 502)
  assert.match((await r.json()).error, /cannot be reached/)
})

test('summarize keeps an older pending approval beyond the last 60 messages', () => {
  const messages = Array.from({ length: 70 }, (_, i) => ({ id: String(i), role: 'assistant', text: `m${i}`, ...(i === 2 ? { approval: { id: 'a', state: 'pending', title: 'Pay' } } : {}) }))
  const s = summarize({ messages, turns: [] }, [], [])
  assert.equal(s.messages.length, 61)
  assert.equal(s.messages[0].id, '2')
  assert.equal(s.waiting, 1)
})

test('summarize keeps the last 60 messages and closed tasks out', () => {
  const messages = Array.from({ length: 70 }, (_, i) => ({ id: String(i), role: 'assistant', text: `m${i}` }))
  const s = summarize({ threadId: THREAD, messages, turns: [] }, [], [{ id: 'a', title: 'x', status: 'done', closedAt: 'y' }])
  assert.equal(s.messages.length, 60)
  assert.equal(s.messages[0].text, 'm10')
  assert.equal(s.working, false)
  assert.deepEqual(s.tasks, [])
})

test('messageView passes cards, open choices, files and a user display text', () => {
  const v = messageView({ id: 'x', role: 'assistant', text: 'hi', presentation: { version: 1, type: 'items', title: 'T', sources: [], items: [{ title: 'a' }] },
    answerChoices: { multiple: false, options: [{ id: ASK, label: 'Yes' }] }, attachments: [{ id: ASK, name: 'p.png', mimeType: 'image/png' }, { id: 'bad' }] })
  assert.equal(v.presentation.type, 'items')
  assert.equal(v.choices.open, true)
  assert.equal(v.choices.options[0].label, 'Yes')
  assert.deepEqual(v.files, [{ id: ASK, name: 'p.png', type: 'image/png' }])
  assert.equal(messageView({ id: 'u', role: 'user', text: 'long', displayText: 'short' }).text, 'short')
  assert.equal(messageView({ id: 'y', role: 'assistant', text: '', answerChoices: { options: [{ id: ASK, label: 'Y' }] }, interaction: { status: 'selected', selectedOptionIds: [ASK] } }).choices.open, false)
})

test('a choice answer and a card pick reach Nod; a bad choice is refused', async (t) => {
  const nod = await fakeNod()
  t.after(() => nod.server.close())
  const { ask } = host({ NOD_URL: nod.url, NOD_PUBLIC_HOST: 'nod.example.test', NOD_AUTH_TOKEN: TOKEN })
  assert.equal((await ask('/api/nod/send', { text: 'Yes', replyToMessageId: ASK, choiceIds: [ASK] })).status, 200)
  assert.deepEqual(nod.seen.findLast((r) => r.url === '/api/messages').body.questionAnswer, { choiceIds: [ASK] })
  assert.equal((await ask('/api/nod/send', { text: 'Plan B', replyToMessageId: ASK, cardChoice: true })).status, 200)
  assert.equal(nod.seen.findLast((r) => r.url === '/api/messages').body.cardChoice, true)
  assert.equal((await ask('/api/nod/send', { text: 'Yes', choiceIds: [ASK] })).status, 400)
  assert.equal((await ask('/api/nod/file?id=nope')).status, 400)
})
