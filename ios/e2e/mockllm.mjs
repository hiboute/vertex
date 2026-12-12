// Minimal OpenAI-compatible Chat Completions server for end-to-end tests.
import http from 'node:http'
import fs from 'node:fs'

const PORT = Number(process.env.MOCK_PORT || 9999)
const LOG = process.env.MOCK_LOG || new URL('./mockllm.log', import.meta.url).pathname
const log = (o) => fs.appendFileSync(LOG, JSON.stringify(o) + '\n')

const textOf = (c) => typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => p.text || '').join('') : ''

function pickTool(tools, re) {
  return (tools || []).map((t) => t.function?.name || t.name).find((n) => n && re.test(n))
}

function plan(body) {
  const msgs = body.messages || []
  const last = msgs[msgs.length - 1] || {}
  // The human turn is every user message since the last assistant or tool
  // message, minus the runtime-context snapshots dsh appends.
  let i = msgs.length - 1
  while (i >= 0 && msgs[i].role === 'user') i--
  const said = msgs.slice(i + 1).map((m) => textOf(m.content))
    .filter((t) => !/^(Current runtime context|Time sampled)/.test(t)).join('\n')
  if (/Generate the session title/.test(said)) return { text: 'Mock session ' + (said.match(/"text":"([^"]{0,24})/)?.[1] || 'title') }
  if (last.role === 'tool') return { text: 'Tool finished. **Done**.' }
  if (/\bSLOW\b/.test(said)) return { text: 'Counting slowly: ' + Array.from({ length: 60 }, (_, i) => i + 1).join(' ') + '.', delay: 250 }
  if (/\bBASH\b/.test(said)) {
    const name = pickTool(body.tools, /^bash$|shell|exec/i)
    if (name) return { tool: name, args: { description: 'Print a greeting', command: 'echo hi', sandbox_permissions: 'danger-full-access', justification: 'Exercise the approval card in the local test' } }
  }
  if (/\bASK\b/.test(said)) {
    const name = pickTool(body.tools, /ask|question/i)
    if (name) return { tool: name, args: { questions: [{ id: 'color', question: 'Pick a color?', header: 'Color', options: [{ label: 'Red (Recommended)', description: 'warm' }, { label: 'Blue', description: 'cool' }], multi_select: false, multiSelect: false }] } }
  }
  if (/\bTODO\b/.test(said)) {
    const name = pickTool(body.tools, /^todo_write$/i)
    if (name) return { tool: name, args: { todos: [
      { content: 'Read the session/control projections', status: 'completed' },
      { content: 'Draw the collapsible status panel', status: 'in_progress' },
      { content: 'Write unit tests for the parser', status: 'pending' }] } }
  }
  if (/\bEDIT\b/.test(said)) {
    const name = pickTool(body.tools, /^write$/i)
    if (name) return { tool: name, args: { file_path: 'notes-' + (Date.now() % 100000) + '.md', content: '# Notes\n\nWritten by the end-to-end test.\n\n- one\n- two\n' } }
  }
  return { reasoning: 'The user wants a short answer with formatting.', text: 'Here is **markdown** with code:\n\n```swift\nlet x = 1\n```\n\n- item one\n- item two\n' }
}

const chunks = (s, n = 12) => s.match(new RegExp(`[\\s\\S]{1,${n}}`, 'g')) || []
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const server = http.createServer(async (req, res) => {
  let raw = ''
  for await (const c of req) raw += c
  const body = raw ? JSON.parse(raw) : {}
  log({ at: Date.now(), method: req.method, url: req.url, body })
  if (req.url.endsWith('/models')) {
    res.writeHead(200, { 'content-type': 'application/json' })
    return res.end(JSON.stringify({ object: 'list', data: [{ id: 'spark', object: 'model', owned_by: 'mock' }] }))
  }
  if (!req.url.endsWith('/chat/completions')) { res.writeHead(404); return res.end() }
  const p = plan(body)
  const id = 'cmpl-' + Date.now()
  const base = { id, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: body.model || 'spark' }
  if (!body.stream) {
    res.writeHead(200, { 'content-type': 'application/json' })
    return res.end(JSON.stringify({ ...base, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: 'Title here' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } }))
  }
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
  const send = (delta, finish = null) => res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`)
  send({ role: 'assistant', content: '' })
  if (p.reasoning) for (const c of chunks(p.reasoning)) { send({ reasoning_content: c }); await sleep(20) }
  let finish = 'stop'
  if (p.tool) {
    send({ reasoning_content: 'I need a tool for this.' })
    const args = JSON.stringify(p.args)
    send({ tool_calls: [{ index: 0, id: 'call_' + Date.now(), type: 'function', function: { name: p.tool, arguments: '' } }] })
    for (const c of chunks(args, 40)) { send({ tool_calls: [{ index: 0, function: { arguments: c } }] }); await sleep(10) }
    finish = 'tool_calls'
  } else {
    for (const c of chunks(p.text)) { if (res.destroyed) break; send({ content: c }); await sleep(p.delay || 25) }
  }
  send({}, finish)
  res.write(`data: ${JSON.stringify({ ...base, choices: [], usage: { prompt_tokens: 1200, completion_tokens: 80, total_tokens: 1280 } })}\n\n`)
  res.end('data: [DONE]\n\n')
}).listen(PORT, '127.0.0.1', () => console.log('mockllm on', server.address().port))
