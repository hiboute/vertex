import assert from 'node:assert/strict';
import {test} from 'node:test';
import {apply} from './index.js';
import {attachmentNames, chatMarkdown, closeFence, cutWithNote, fenceLeftOpen, markdownFilename, modelsOf, toolLine} from '../lib/markdown.js';
import { withSessionQuery } from '../tests/fake-session-query.mjs';

const T = Date.UTC(2026, 10, 11, 9, 30);
const header = (seq, provider, model) => ({seq, type: 'request/header', time: T, data: {header: {config: {provider, model}, tools: []}}});
const user = (seq, content, source = {kind: 'user'}) => ({seq, type: 'user/message', time: T + seq, data: {content: typeof content === 'string' ? [{type: 'text', text: content}] : content, source}});
const answer = (seq, content) => ({seq, type: 'assistant/message', time: T + seq, data: {message: {content: typeof content === 'string' ? [{type: 'text', text: content}] : content}}});
const call = (seq, callId, name, args) => ({seq, type: 'tool/call', time: T + seq, data: {callId, name, arguments: JSON.stringify(args)}});
const result = (seq, toolCallId, error) => ({seq, type: 'tool/result', time: T + seq, data: {message: {toolCallId, content: [{type: 'text', text: 'SECRET TOOL OUTPUT'}]}, ...(error ? {error} : {})}});

test('a file name is made of letters, digits and dashes, with the day', () => {
  assert.equal(markdownFilename('Fix the déploy: step #2!', T), 'fix-the-deploy-step-2-2026-11-11.md');
  assert.equal(markdownFilename('../../etc/passwd', T), 'etc-passwd-2026-11-11.md');
  assert.equal(markdownFilename('  ', T), 'chat-2026-11-11.md');
  assert.equal(markdownFilename('日本語', T), 'chat-2026-11-11.md');
  assert.equal(markdownFilename('CON\u0000 <a href="x">\r\n', 'not a date'), 'con-a-href-x.md');
  const long = markdownFilename('word '.repeat(60), T);
  assert.match(long, /^[a-z0-9-]{1,60}-2026-11-11\.md$/);
  assert.ok(!long.includes('--'));
});

test('a tool call is one line: its name and what it was pointed at', () => {
  assert.equal(toolLine({name: 'bash', args: '{"command":"npm test\\n  --watch","timeout":5}'}), '> Tool `bash`: `npm test --watch`');
  assert.equal(toolLine({name: 'read', args: {path: '/src/a.js'}, failed: true}), '> Tool `read`: `/src/a.js` (failed)');
  assert.equal(toolLine({name: 'todo', args: '{}'}), '> Tool `todo`');
  assert.equal(toolLine({name: 'odd', args: '{"n":3}'}), '> Tool `odd`: `{"n":3}`');
  assert.equal(toolLine({name: 'raw', args: 'not json `x`'}), "> Tool `raw`: `not json 'x'`");
  const long = toolLine({name: 'bash', args: {command: 'x'.repeat(500)}});
  assert.ok(long.length < 160 && long.endsWith('…`') && !long.includes('\n'));
  assert.ok(!toolLine({name: 'bash', args: {command: 'curl -H "Authorization: Bearer abcdefghijklmnop1234"'}}).includes('abcdefghijklmnop1234'));
});

test('attachments are listed by name', () => {
  assert.deepEqual(attachmentNames([{type: 'text', text: 'x'}, {type: 'file', attachment: {name: 'plan.pdf', bytes: 3}}, {type: 'image', attachment: {mediaType: 'image/png'}}, {type: 'file', attachment: {}}]), ['plan.pdf', 'image (image/png)', 'file']);
  assert.deepEqual(attachmentNames(undefined), []);
});

test('the models that answered are named once each, in order', () => {
  assert.deepEqual(modelsOf([header(1, 'litellm', 'spark'), header(5, 'litellm', 'spark'), {type: 'request/context', data: {provider: 'second', model: 'claude-opus-5-5'}}]), ['litellm/spark', 'second/claude-opus-5-5']);
  assert.deepEqual(modelsOf([]), []);
});

test('a chat becomes a clean Markdown file', () => {
  const code = 'Here it is:\n\n```js\nconst a = `x`;\n## not a heading\n```\n\nDone.';
  const text = chatMarkdown({title: '  Fix the\n deploy ', sessionId: 'session-1', updatedAt: T, events: [
    header(1, 'litellm', 'spark'),
    {seq: 2, type: 'system/message', data: {message: {content: [{type: 'text', text: 'SYSTEM PROMPT'}]}}},
    user(3, [{type: 'text', text: 'Please fix the deploy.'}, {type: 'file', attachment: {name: 'log.txt'}}, {type: 'image', attachment: {mediaType: 'image/png'}}]),
    user(4, 'INJECTED MEMORY', {kind: 'project-memory'}),
    answer(5, [{type: 'reasoning', text: 'PRIVATE REASONING'}, {type: 'text', text: 'I will look.'}, {type: 'tool-call', id: 'c1', name: 'bash', arguments: '{"command":"git status"}'}, {type: 'tool-call', id: 'c2', name: 'read', arguments: '{"path":"deploy.yml"}'}]),
    call(6, 'c1', 'bash', {command: 'git status'}), result(7, 'c1'),
    call(8, 'c2', 'read', {path: 'deploy.yml'}), result(9, 'c2', {name: 'ToolError', code: 'ENOENT'}),
    answer(10, code),
    user(11, 'Thanks. GITHUB_TOKEN=abcdef123456 is the key.'),
    call(12, 'c3', 'todo', {}),
    answer(13, 'Noted.'),
  ]});
  assert.equal(text, [
    '# Fix the deploy',
    '',
    '- Date: 2026-11-11 09:30 UTC',
    '- Model: litellm/spark',
    '- Chat: session-1',
    '',
    '## You',
    '',
    'Please fix the deploy.',
    '',
    'Attachments: log.txt, image (image/png)',
    '',
    '## Assistant',
    '',
    'I will look.',
    '',
    '> Tool `bash`: `git status`',
    '> Tool `read`: `deploy.yml` (failed)',
    '',
    code,
    '',
    '## You',
    '',
    'Thanks. GITHUB_TOKEN=[removed] is the key.',
    '',
    '## Assistant',
    '',
    '> Tool `todo`',
    '',
    'Noted.',
    '',
  ].join('\n'));
  for (const hidden of ['SYSTEM PROMPT', 'INJECTED MEMORY', 'PRIVATE REASONING', 'SECRET TOOL OUTPUT', 'abcdef123456']) assert.ok(!text.includes(hidden), hidden);
  assert.ok(!text.includes(String.fromCharCode(0x2014)));
});

test('a tool call known only from its own event, or only from the message, is written once', () => {
  const only = chatMarkdown({title: 'T', events: [user(1, 'go'), call(2, 'c1', 'bash', {command: 'ls'}), answer(3, [{type: 'tool-call', id: 'c2', name: 'read', arguments: '{"path":"a"}'}])]});
  assert.equal(only.match(/> Tool /g).length, 2);
  assert.match(only, /> Tool `bash`: `ls`\n> Tool `read`: `a`/);
});

test('an empty chat, a missing date and a very long chat are handled', () => {
  const empty = chatMarkdown({title: '', events: []});
  assert.equal(empty, '# Chat\n\n- Model: not recorded\n\nThis chat has no messages yet.\n');
  const title = chatMarkdown({title: '## Heading\ninjection', events: [], updatedAt: T});
  assert.ok(title.startsWith('# Heading injection\n\n- Date: 2026-11-11 09:30 UTC\n'));
  const long = chatMarkdown({title: 'Long', events: [user(1, 'x'.repeat(5000))], max: 1000});
  assert.ok(long.length < 1100);
  assert.match(long, /\[The rest of this chat is left out: it is too long for one file\.\]\n$/);
});

test('the route gives the file of one of the person\'s own chats, and of no other', async () => {
  const routes = new Map();
  const rows = [{sessionId: 'mine', updatedAt: T, running: false, blank: false, projections: {values: {title: 'Quarterly plan / Q4'}}}, {sessionId: 'new', updatedAt: T, running: false, blank: true, projections: {values: {}}}];
  const inspected = [];
  apply({connection: {fetch: {register: (route) => routes.set(route.path, route)}}, on: () => {}, effect: () => {},
    ...withSessionQuery({list: async () => ({items: rows}), inspect: async (id) => { inspected.push(id); return {events: [header(1, 'litellm', 'spark'), user(2, 'Write the plan.'), answer(3, 'The plan.')]}; }})}, {storePath: '/nonexistent/state.json', resumeTurns: false});
  const get = async (query) => { const response = await routes.get('/api/workbench/export').fetch(new Request(`http://localhost/api/workbench/export${query}`)); return {status: response.status, cache: response.headers.get('cache-control'), ...await response.json()}; };
  const file = await get('?sessionId=mine');
  assert.equal(file.status, 200);
  assert.equal(file.cache, 'no-store');
  assert.equal(file.filename, 'quarterly-plan-q4-2026-11-11.md');
  assert.match(file.markdown, /^# Quarterly plan \/ Q4\n\n- Date: 2026-11-11 09:30 UTC\n- Model: litellm\/spark\n- Chat: mine\n\n## You\n\nWrite the plan\.\n\n## Assistant\n\nThe plan\.\n$/);
  assert.equal((await get('?sessionId=someone-else')).status, 404);
  assert.equal((await get('')).status, 400);
  assert.deepEqual(inspected, ['mine']);
  const blank = await get('?sessionId=new');
  assert.match(blank.markdown, /This chat has no messages yet\./);
  assert.deepEqual(inspected, ['mine']);
});

test('credentials are removed in every form they are usually written', () => {
  const lines = {
    'PASSWORD=hunter2': 'PASSWORD=[removed]',
    'TOKEN: abcdef': 'TOKEN=[removed]',
    'API_KEY=abc123': 'API_KEY=[removed]',
    'DB_PASSWORD="correct horse battery" next': 'DB_PASSWORD=[removed] next',
    "MY_SECRET='a b' next": 'MY_SECRET=[removed] next',
    '{"GITHUB_TOKEN":"abcdef123456","n":1}': '{"GITHUB_TOKEN":"[removed]","n":1}',
    '{"env":{"MY_SECRET": "abc def"}}': '{"env":{"MY_SECRET": "[removed]"}}',
    'postgres://app:s3cretpass@db.internal:5432/main': 'postgres://app:[removed]@db.internal:5432/main',
    'curl -H "Authorization: Bearer abcdefghijklmnop" https://example.com/a:b@c': 'curl -H "Authorization: Bearer [removed]" https://example.com/a:b@c',
    'key ghp_abcdefghijklmnopqrstuvwxyz and sk-abcdefghijklmnopqrstuv and AKIAABCDEFGHIJKLMNOP': 'key [credential removed] and [credential removed] and [credential removed]',
    '-----BEGIN OPENSSH PRIVATE KEY-----\nabc\ndef\n-----END OPENSSH PRIVATE KEY----- after': '[private key removed] after',
    'The password reset page, and a token: of thanks.': 'The password reset page, and a token: of thanks.',
  };
  for (const [written, kept] of Object.entries(lines)) {
    const text = chatMarkdown({title: written, events: [user(1, written), answer(2, [{type: 'text', text: written}, {type: 'tool-call', id: 'c1', name: 'bash', arguments: JSON.stringify({command: written})}])]});
    assert.equal(text.split('\n')[0], `# ${kept.replace(/\n/g, ' ')}`.replace(/\s+/g, ' '));
    assert.equal(text.split(kept).length - 1 >= 2, true, `${written}: in the question and in the answer`);
    for (const secret of ['hunter2', 'abcdef', 'abc123', 'horse', 'battery', "'a b'", 'abc def', 's3cretpass', 'ghp_', 'sk-abc', 'AKIAABC', 'OPENSSH']) if (written.includes(secret)) assert.equal(text.includes(secret), false, `${secret} is left in: ${text}`);
  }
  // A tool call whose arguments are an object with no telling key is written as JSON.
  assert.equal(toolLine({name: 'run', args: {env: {GITHUB_TOKEN: 'abcdef123456'}}}), '> Tool `run`: `{"env":{"GITHUB_TOKEN":"[removed]"}}`');
});

test('a cut that falls inside a code block closes it before the note', () => {
  const code = 'Here it is:\n\n```js\n' + 'const a = 1;\n'.repeat(400) + '```\n\nDone.';
  const long = chatMarkdown({title: 'Long', events: [user(1, 'Show me'), answer(2, code)], max: 1000});
  assert.ok(long.endsWith('\n```\n\n[The rest of this chat is left out: it is too long for one file.]\n'), long.slice(-120));
  assert.equal(fenceLeftOpen(long), '', 'the note is outside the code block');
  // A cut outside a code block adds no fence.
  const prose = chatMarkdown({title: 'Long', events: [user(1, 'x'.repeat(5000))], max: 1000});
  assert.ok(!prose.includes('```'));
  // A longer fence, tildes, and a fence that is indented are closed with their own mark.
  assert.equal(cutWithNote('a\n\n````md\n```\ninner\n```\nmore text here', 30, '[note]'), 'a\n\n````md\n```\ninner\n```\nmore t\n````\n\n[note]\n');
  assert.equal(cutWithNote('  ~~~\ncode code code', 12, '[note]'), '  ~~~\ncode c\n  ~~~\n\n[note]\n');
  assert.equal(cutWithNote('short', 12, '[note]'), 'short');
});

test('a fence is read as Markdown reads it', () => {
  assert.equal(fenceLeftOpen('```\ncode\n```'), '');
  assert.equal(fenceLeftOpen('```\ncode'), '```');
  assert.equal(fenceLeftOpen('```js\ncode\n``` not a close\nmore'), '```');
  assert.equal(fenceLeftOpen('```\n~~~\n```\n~~~\ncode'), '~~~');
  assert.equal(fenceLeftOpen('````\n```\n'), '````', 'a shorter fence does not close a longer one');
  assert.equal(fenceLeftOpen('text with ``` inline ``` marks\nand `code`'), '');
  assert.equal(fenceLeftOpen('``` a `b`\ntext'), '', 'backticks after the mark make it inline code');
  assert.equal(fenceLeftOpen('    ```\nindented code, not a fence'), '');
  assert.equal(fenceLeftOpen('    ```\nunder a list item', 5), '    ```');
  assert.equal(fenceLeftOpen('```\r\ncode\r\n```\r\n'), '');
  assert.equal(closeFence('```\ncode\n\n'), '```\ncode\n```');
  assert.equal(closeFence('plain'), 'plain');
});

test('a message that leaves a code block open does not take the next heading with it', () => {
  const text = chatMarkdown({title: 'Open', events: [user(1, 'Look:\n```\nnpm test'), answer(2, 'It passed.')]});
  assert.match(text, /## You\n\nLook:\n```\nnpm test\n```\n\n## Assistant\n\nIt passed\.\n$/);
});
