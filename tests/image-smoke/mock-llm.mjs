// A stand-in for LiteLLM: /v1/models and a streaming /v1/chat/completions.
// A conversation containing the word SLOW gets a two-minute answer, so a test
// can restart the gate in the middle of a model stream.
//
// It also checks what a local engine depends on to answer fast: within a chat,
// each request must extend the one before it (same tool list, same earlier
// messages), or the engine reads the whole prompt again. GET /__mock/prefix
// reports the requests compared and the ones that broke that rule.
import http from 'node:http';

const port = Number(process.env.MOCK_LLM_PORT ?? 4099);
let count = 0;
const chats = new Map();
const prefix = {compared: 0, broken: []};
// A chat is recognised by its first two messages (system prompt, first prompt).
function checkPrefix(request) {
  if (!request.tools || !Array.isArray(request.messages) || request.messages.length < 2) return;
  const key = JSON.stringify(request.messages.slice(0, 2));
  const now = JSON.stringify(request.tools) + '\n' + request.messages.map((m) => JSON.stringify(m)).join('\n');
  const before = chats.get(key);
  chats.set(key, now);
  if (before === undefined) return;
  prefix.compared += 1;
  if (now.startsWith(before)) return;
  let at = 0;
  while (at < before.length && before[at] === now[at]) at += 1;
  prefix.broken.push({request: count, at, of: before.length, was: before.slice(Math.max(0, at - 80), at + 120), now: now.slice(Math.max(0, at - 80), at + 120)});
}

http.createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  if (req.url.startsWith('/v1/models')) {
    res.writeHead(200, {'content-type': 'application/json'});
    return res.end(JSON.stringify({data: [{id: 'spark', max_input_tokens: 262144, max_output_tokens: 32768}]}));
  }
  if (req.url.startsWith('/__mock/prefix')) {
    res.writeHead(200, {'content-type': 'application/json'});
    return res.end(JSON.stringify(prefix));
  }
  if (!req.url.startsWith('/v1/chat/completions')) {
    res.writeHead(404, {'content-type': 'application/json'});
    return res.end('{}');
  }
  const request = JSON.parse(body || '{}');
  count += 1;
  checkPrefix(request);
  const slow = Boolean(request.tools) && JSON.stringify(request.messages ?? '').includes('SLOW');
  const text = slow
    ? Array.from({length: 600}, (_, i) => `w${i}`).join(' ')
    : `Mock answer ${count}: a short reply.`;
  const usage = {prompt_tokens: 100, completion_tokens: 20, total_tokens: 120};
  if (!request.stream) {
    res.writeHead(200, {'content-type': 'application/json'});
    return res.end(JSON.stringify({id: 'mock', object: 'chat.completion', model: 'spark', choices: [{index: 0, message: {role: 'assistant', content: text}, finish_reason: 'stop'}], usage}));
  }
  res.writeHead(200, {'content-type': 'text/event-stream'});
  const send = (value) => res.write(`data: ${JSON.stringify(value)}\n\n`);
  for (const word of text.split(' ')) {
    if (res.destroyed) return;
    send({id: 'mock', object: 'chat.completion.chunk', model: 'spark', choices: [{index: 0, delta: {role: 'assistant', content: `${word} `}}]});
    await new Promise((resolve) => setTimeout(resolve, slow ? 200 : 20));
  }
  send({id: 'mock', object: 'chat.completion.chunk', model: 'spark', choices: [{index: 0, delta: {}, finish_reason: 'stop'}], usage});
  res.write('data: [DONE]\n\n');
  res.end();
}).listen(port, '0.0.0.0', () => console.log(`mock model on ${port}`));
