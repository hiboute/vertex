/**
 * A tiny LiteLLM for the tests: lists models, takes a recording as multipart
 * and answers text, takes text and answers audio bytes. No real model.
 */
import http from 'node:http';

/** The fields and the file of a `multipart/form-data` body. */
export function parseMultipart(contentType, body) {
  const boundary = /boundary=([^;]+)/.exec(contentType ?? '')?.[1];
  if (!boundary) return null;
  const out = { fields: {}, file: null };
  for (const part of body.toString('latin1').split(`--${boundary}`).slice(1, -1)) {
    const [head, ...rest] = part.replace(/^\r\n/, '').split('\r\n\r\n');
    const content = rest.join('\r\n\r\n').replace(/\r\n$/, '');
    const name = /name="([^"]*)"/.exec(head)?.[1];
    const filename = /filename="([^"]*)"/.exec(head)?.[1];
    if (filename !== undefined) out.file = { field: name, name: filename, type: /content-type: (.+)/i.exec(head)?.[1]?.trim(), data: Buffer.from(content, 'latin1') };
    else out.fields[name] = content;
  }
  return out;
}

export async function startFakeLiteLLM({ models = ['spark', 'spark-stt', 'spark-tts'], key = 'test-key', text = 'bonjour tout le monde', audio = Buffer.from('ID3 fake audio bytes') } = {}) {
  const state = { models, calls: [], transcriptions: [], speeches: [], status: 200, delayMs: 0 };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    state.calls.push(`${req.method} ${req.url}`);
    const reply = (status, value, type = 'application/json') => { res.writeHead(status, { 'content-type': type }); res.end(type === 'application/json' ? JSON.stringify(value) : value); };
    if (req.headers.authorization !== `Bearer ${key}`) return reply(401, { error: { message: 'Authentication Error, key sk-secret-upstream is wrong' } });
    if (state.delayMs) await new Promise((done) => setTimeout(done, state.delayMs));
    if (state.status !== 200) return reply(state.status, { error: { message: 'upstream detail http://internal-host:4000 sk-secret-upstream' } });
    if (req.method === 'GET' && req.url === '/v1/models') return reply(200, { object: 'list', data: state.models.map((id) => ({ id, object: 'model' })) });
    if (req.method === 'POST' && req.url === '/v1/audio/transcriptions') {
      const form = parseMultipart(req.headers['content-type'], body);
      state.transcriptions.push(form);
      if (!form?.file || !state.models.includes(form.fields.model)) return reply(400, { error: { message: 'bad request' } });
      return reply(200, { text });
    }
    if (req.method === 'POST' && req.url === '/v1/audio/speech') {
      const value = JSON.parse(body.toString('utf8'));
      state.speeches.push(value);
      if (!state.models.includes(value.model)) return reply(404, { error: { message: 'no such model' } });
      return reply(200, audio, 'audio/mpeg');
    }
    return reply(404, { error: { message: 'not found' } });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { state, base: `http://127.0.0.1:${server.address().port}/v1`, key, close: () => new Promise((done) => { server.closeAllConnections(); server.close(done); }) };
}
