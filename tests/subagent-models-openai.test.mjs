/**
 * dsh host (the pinned one, or the one VERTEX_TEST_MODULES names) against a
 * local OpenAI-compatible server with two models: the chat runs on
 * `vertex-a`, the Custom subagents chip picks `vertex-b`, and the main agent's
 * `subagent` call with that route must start a sub-agent whose requests reach
 * the server as `vertex-b`. Covers both ways dsh authorizes the route: the
 * Session policy event (0.2.2) and the live Host setting (0.2.3).
 *
 *   VERTEX_TEST_MODULES=/path/to/node_modules node --test tests/subagent-models-openai.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, writeFile, symlink, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(process.env.VERTEX_TEST_ROOT ?? join(HERE, '..'));
const MODULES = resolve(process.env.VERTEX_TEST_MODULES ?? join(ROOT, 'node_modules'));
const redact = (s) => s.replace(/\x1b\[[0-9;]*m/g, '').replace(/([?&]token=)[^\s"']+/g, '$1[redacted]');
const A = { provider: 'fake', model: 'vertex-a' };
const B = { provider: 'fake', model: 'vertex-b' };

/**
 * The model server. `vertex-a` delegates once per user prompt that carries
 * DELEGATE-<n> (a `subagent` call on `vertex-b` whose task carries CHILD-<n>),
 * then answers; `vertex-b` answers. Every request is recorded.
 */
function modelServer() {
  const requests = [];
  const chunk = (model, delta, finish = null) => `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 0, model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      if (req.method === 'GET' && req.url.endsWith('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ object: 'list', data: [A.model, B.model].map((id) => ({ id, object: 'model' })) }));
        return;
      }
      let body = {};
      try { body = JSON.parse(raw); } catch { /* an unreadable body is answered as text */ }
      const text = JSON.stringify(body.messages ?? []);
      const marker = [...text.matchAll(/DELEGATE-(\d+)/g)].at(-1)?.[1];
      const toolDone = (body.messages ?? []).some((m) => m.role === 'tool' && m.tool_call_id === `call_${marker}`);
      requests.push({ model: body.model, text, tools: (body.tools ?? []).map((t) => t.function?.name) });
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      if (body.model === A.model && marker && !toolDone) {
        const args = { description: 'Probe', prompt: `Reply with one word. CHILD-${marker}`, ...B };
        res.write(chunk(body.model, { role: 'assistant', tool_calls: [{ index: 0, id: `call_${marker}`, type: 'function', function: { name: 'subagent', arguments: JSON.stringify(args) } }] }));
        res.write(chunk(body.model, {}, 'tool_calls'));
      } else {
        res.write(chunk(body.model, { role: 'assistant', content: `Done by ${body.model}.` }));
        res.write(chunk(body.model, {}, 'stop'));
      }
      res.end('data: [DONE]\n\n');
    });
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done({ server, requests, url: `http://127.0.0.1:${server.address().port}/v1` })));
}

async function createProfile(home, baseURL) {
  const profile = join(home, 'profiles/web');
  await mkdir(join(profile, 'node_modules/@local'), { recursive: true });
  const pkg = { name: 'dsh-profile-web', private: true, dependencies: {}, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } } };
  for (const [name, target] of [['@local/subagent-models', join(ROOT, 'subagent-models')], ['@local/subagent-models-test', join(HERE, 'subagent-models-fixture')]]) {
    assert.equal(JSON.parse(await readFile(join(target, 'package.json'), 'utf8')).name, name);
    await symlink(target, join(profile, 'node_modules', name));
    pkg.dependencies[name] = 'link:' + target;
    pkg.dsh.profile.bundles.push(name);
  }
  await writeFile(join(profile, 'package.json'), JSON.stringify(pkg, null, 2));
  await writeFile(join(profile, 'cordis.patch.yml'), [
    '- id: llm-pi-ai',
    '  config:',
    '    providers:',
    '      fake:',
    '        displayName: Fake models',
    '        apiKeyEnv: VERTEX_FAKE_KEY',
    '        api: openai-completions',
    `        baseURL: ${baseURL}`,
    '        compat:',
    '          supportsDeveloperRole: false',
    '          maxTokensField: max_tokens',
    '        models:',
    `          - { id: ${A.model}, name: Vertex A, contextWindow: 200000, maxTokens: 4096, input: [text] }`,
    `          - { id: ${B.model}, name: Vertex B, contextWindow: 200000, maxTokens: 4096, input: [text] }`,
    '- id: agent-default-model',
    '  config:',
    `    provider: ${A.provider}`,
    `    model: ${A.model}`,
    '',
  ].join('\n'));
}

async function startHost(home, cwd) {
  const env = { PATH: process.env.PATH, LANG: 'C.UTF-8', DSH_HOME: home, NO_COLOR: '1', VERTEX_RUNTIME_TEST: '1', VERTEX_TEST_ADAPTERS: '0', VERTEX_TEST_CWD: cwd, VERTEX_TEST_MODULES: MODULES, VERTEX_FAKE_KEY: 'fake-key' };
  const child = spawn(process.execPath, [join(MODULES, '@deepseek-ai/dsh/lib/bin.js'), 'web', '--host', '127.0.0.1', '--port', '0', '--no-open'], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (c) => { log = (log + c).slice(-200_000); });
  child.stderr.on('data', (c) => { log = (log + c).slice(-200_000); });
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill('SIGTERM');
    for (let i = 0; i < 50 && child.exitCode === null && child.signalCode === null; i++) await delay(100);
    if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await new Promise((done) => child.once('exit', done)); }
  };
  for (let i = 0; i < 600; i++) {
    if (child.exitCode !== null) break;
    const url = log.replace(/\x1b\[[0-9;]*m/g, '').match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_.~-]+/)?.[0];
    if (url) return { url, stop, log: () => redact(log) };
    await delay(100);
  }
  await stop();
  throw new Error('dsh did not start.\n' + redact(log).slice(-9000));
}

/** A cookie session on the host, as the page gets from its token link. */
async function signIn(url) {
  const response = await fetch(url, { redirect: 'manual' });
  const cookie = (response.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  const origin = new URL(url).origin;
  const token = new URL(url).searchParams.get('token');
  return async (path, body, expected = 200) => {
    const headers = { cookie, authorization: `Bearer ${token}`, origin };
    const init = body === undefined ? { headers } : { method: 'POST', headers: { ...headers, 'content-type': 'application/json', 'x-harness': '1' }, body: JSON.stringify(body) };
    const r = await fetch(origin + path, init);
    const text = await r.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    assert.equal(r.status, expected, `${path}: ${text.slice(0, 500)}`);
    return data;
  };
}

const until = async (what, fn, ms = 60_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await delay(200)) { const v = await fn(); if (v) return v; }
  throw new Error(`Timed out waiting for ${what}.`);
};

test('subagent-models with an OpenAI-compatible server: the sub-agent runs on the picked model', { timeout: 300_000 }, async (t) => {
  const temp = await mkdtemp(join(tmpdir(), 'vertex-subagent-openai-'));
  const home = join(temp, 'dsh'), cwd = join(temp, 'workspace');
  const models = await modelServer();
  let host;
  t.after(async () => { await host?.stop(); models.server.close(); await rm(temp, { recursive: true, force: true }); });
  await mkdir(cwd);
  await createProfile(home, models.url);
  const version = JSON.parse(await readFile(join(MODULES, '@deepseek-ai/dsh/package.json'), 'utf8')).version;
  try {
    host = await startHost(home, cwd);
    const api = await signIn(host.url);
    const fixture = (body) => api('/api/subagent-models-test/act', body);
    const prompt = (sessionId, text) => fixture({ action: 'session.prompt', sessionId, text });
    const events = async (sessionId) => (await fixture({ action: 'session.events', sessionId })).events;
    const toolResults = async (sessionId) => (await events(sessionId)).filter((e) => e.type === 'tool/result' || e.type === 'tool/results' || JSON.stringify(e.data ?? '').includes('call_'));
    const childRequests = (n) => models.requests.filter((r) => r.model === B.model && r.text.includes(`CHILD-${n}`));

    const { sessionId } = await fixture({ action: 'session.create' });
    const state = await api(`/api/subagent-models/state?sessionId=${sessionId}`);
    assert.deepEqual(state.parent, A);
    assert.deepEqual(state.routes.map((r) => [r.provider, r.model]), [[B.provider, B.model]]);
    assert.equal(state.choice.enabled, false);

    await t.test(`${version}: off, the call on another model is refused`, async () => {
      await prompt(sessionId, 'Please DELEGATE-1');
      await until('the refused call', async () => JSON.stringify(await toolResults(sessionId)).includes('call_1'));
      await delay(500);
      assert.deepEqual(childRequests(1).map((r) => r.model), [], 'no sub-agent ran');
    });

    await t.test(`${version}: on, the sub-agent runs on the picked model`, async () => {
      const on = await api('/api/subagent-models/act', { sessionId, enabled: true, ...B });
      assert.deepEqual(on.choice, { enabled: true, ...B });
      await prompt(sessionId, 'Please DELEGATE-2');
      const ran = await until('the sub-agent request', () => childRequests(2).find((r) => r.model === B.model)).catch(async (e) => {
        const tail = (await events(sessionId)).slice(-12).map((x) => `${x.type} ${JSON.stringify(x.data).slice(0, 400)}`).join('\n');
        throw new Error(`${e.message}\n${tail}`);
      });
      assert.equal(ran.model, B.model);
      assert(models.requests.some((r) => r.model === A.model && r.text.includes('DELEGATE-2') && r.text.includes('Sub-agents on another model are on')), 'the main agent read the note');
      await until('the result notice', async () => JSON.stringify(await events(sessionId)).includes(`Done by ${B.model}.`));
      // Exactly one authorization: the Session policy event (0.2.2), or the Host setting in the profile (0.2.3).
      const policies = (await events(sessionId)).filter((e) => e.type === 'subagent/model-selection-policy');
      const profilePatch = await readFile(join(home, 'profiles/web/cordis.patch.yml'), 'utf8');
      const setting = /subagent-model-selection-settings[\s\S]*enabled: true[\s\S]*vertex-b/.test(profilePatch);
      t.diagnostic(`authorized by ${policies.length ? 'the Session policy event' : setting ? 'the Host setting' : 'nothing'}`);
      assert.equal(policies.length + Number(setting), 1, profilePatch);
      if (policies.length) assert(policies[0].data.allowedModels.some((r) => r.model === B.model));
    });

    await t.test(`${version}: another chat with the chip off is still refused`, async () => {
      const other = (await fixture({ action: 'session.create' })).sessionId;
      await prompt(other, 'Please DELEGATE-3');
      await until('the refused call', async () => JSON.stringify(await toolResults(other)).includes('call_3'));
      await delay(500);
      assert.deepEqual(childRequests(3).map((r) => r.model), []);
      assert.match(JSON.stringify(await events(other)), /switched off for this chat/);
    });
  } catch (error) {
    throw new Error(redact(error.stack ?? String(error)) + '\nSanitized runtime diagnostics:\n' + (host?.log().slice(-9000) ?? ''));
  }
});
