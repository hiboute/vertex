// Connectors for artifact pages: read tools only, after the person allowed the
// connector for that page, answered with the codes the Claude app uses.
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createConnectorBridge, payloadOf, READ_TOOL, withRuntime} from './connectors.js';
import {renderArtifact} from './render.js';

function registry(calls, {getAll = false} = {}) {
  const list = () => [
      {name: 'mcp__github__list_issues', description: 'List issues', parameters: {type: 'object'}},
      {name: 'mcp__github__issue_read', description: 'Read an issue', parameters: {type: 'object'}},
      {name: 'mcp__github__create_issue', description: 'Create an issue', parameters: {type: 'object'}},
      {name: 'bash', description: 'shell'},
    ];
  return {
    // dsh 0.2.3-alpha.2 and later: getAll() in place of schemas().
    ...(getAll ? {getAll: () => list().map((d) => ({...d, execute: async () => ({})}))} : {schemas: list}),
    execute: async ({calls: batch}) => {
      calls.push(batch[0]);
      const args = JSON.parse(batch[0].arguments);
      if (args.repo === 'broken') return {results: [{callId: batch[0].id, result: {isError: true, content: [{type: 'text', text: 'Not Found'}], error: {message: 'Not Found'}}}]};
      return {results: [{callId: batch[0].id, result: {isError: false, value: {content: [{type: 'text', text: JSON.stringify([{number: 7, title: 'Seven'}])}]}, content: []}}]};
    },
  };
}

async function world(t) {
  const home = await mkdtemp(join(tmpdir(), 'vx-art-conn-'));
  t.after(() => rm(home, {recursive: true, force: true}));
  const calls = [];
  const bridge = createConnectorBridge({home, tools: () => registry(calls), exists: async (id) => { if (id !== 'a1') throw Object.assign(new Error('No such artifact.'), {status: 404}); }});
  return {home, calls, bridge};
}

test('a page lists only read tools, and needs the person\'s OK before its first call', async (t) => {
  const w = await world(t);
  const listed = await w.bridge.handle({id: 'a1', op: 'listTools', data: {server: 'github'}});
  assert.deepEqual(listed.result.servers[0].tools.map((x) => x.name), ['list_issues', 'issue_read']);
  const before = await w.bridge.handle({id: 'a1', op: 'callTool', data: {server: 'github', tool: 'list_issues', args: {owner: 'o', repo: 'r'}}});
  assert.equal(before.error.code, 'approval_required');
  assert.equal(w.calls.length, 0);

  assert.deepEqual(await w.bridge.grant({id: 'a1', server: 'github'}), {granted: ['github']});
  const after = await w.bridge.handle({id: 'a1', op: 'callTool', data: {server: 'github', tool: 'list_issues', args: {owner: 'o', repo: 'r'}}});
  assert.deepEqual(after.result.payload, [{number: 7, title: 'Seven'}]);
  assert.equal(w.calls[0].name, 'mcp__github__list_issues');
  assert.deepEqual(JSON.parse(w.calls[0].arguments), {owner: 'o', repo: 'r'});
  assert.equal(((await stat(join(w.home, 'artifacts', 'connector-grants.json'))).mode & 0o777), 0o600);

  const failed = await w.bridge.handle({id: 'a1', op: 'callTool', data: {server: 'github', tool: 'list_issues', args: {owner: 'o', repo: 'broken'}}});
  assert.deepEqual(failed.error, {code: 'tool_error', message: 'Not Found'});

  await w.bridge.grant({id: 'a1', server: 'github', allow: false});
  assert.equal((await w.bridge.handle({id: 'a1', op: 'callTool', data: {server: 'github', tool: 'list_issues', args: {}}})).error.code, 'approval_required');
  assert.deepEqual(JSON.parse(await readFile(join(w.home, 'artifacts', 'connector-grants.json'), 'utf8')), {});
});

test('a page never writes through a connector, and names no connector that is not running', async (t) => {
  const w = await world(t);
  await w.bridge.grant({id: 'a1', server: 'github'});
  assert.equal((await w.bridge.handle({id: 'a1', op: 'callTool', data: {server: 'github', tool: 'create_issue', args: {}}})).error.code, 'blocked_by_policy');
  assert.equal((await w.bridge.handle({id: 'a1', op: 'callTool', data: {server: 'slack', tool: 'list_x', args: {}}})).error.code, 'server_not_connected');
  assert.equal((await w.bridge.handle({id: 'a1', op: 'callTool', data: {server: 'github', tool: 'bash', args: {}}})).error.code, 'tool_error');
  await assert.rejects(w.bridge.handle({id: 'nope', op: 'listTools', data: {server: 'github'}}), /No such artifact/);
  assert.equal(w.calls.length, 0);
  assert.ok(READ_TOOL.test('search_pull_requests') && READ_TOOL.test('get_me') && !READ_TOOL.test('merge_pull_request'));
});

test('every page gets the runtime first, other documents do not', () => {
  assert.match(withRuntime('<!DOCTYPE html><html><head><title>x</title></head></html>'), /^<!DOCTYPE html><html><head><script>\(function\(\)\{/);
  assert.match(withRuntime('<!doctype html><p>x</p>'), /^<!doctype html><script>/);
  const page = renderArtifact({bytes: Buffer.from('<html><head></head><body>hi</body></html>'), mime: 'text/html', filename: 'x.html', title: 'x'});
  assert.match(page.html, /window\.claude = Object\.assign/);
  const doc = renderArtifact({bytes: Buffer.from('# Hi'), mime: 'text/markdown', filename: 'x.md', title: 'x'});
  assert.doesNotMatch(doc.html, /window\.claude/);
  assert.deepEqual(payloadOf({content: [{type: 'text', text: 'plain'}]}), 'plain');
  assert.deepEqual(payloadOf({content: [], structuredContent: {a: 1}}), {a: 1});
});

test('the tools are listed on dsh without schemas(), through getAll()', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'vx-art-conn-'));
  t.after(() => rm(home, {recursive: true, force: true}));
  const bridge = createConnectorBridge({home, tools: () => registry([], {getAll: true}), exists: async () => {}});
  const listed = await bridge.handle({id: 'a1', op: 'listTools', data: {server: 'github'}});
  assert.deepEqual(listed.result.servers[0].tools.map((x) => x.name), ['list_issues', 'issue_read']);
});
