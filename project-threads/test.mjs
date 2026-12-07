import test from 'node:test';
import assert from 'node:assert/strict';
import { briefText, countStates, lastSpeaker, oneLine, pullRequestsIn, reportText, sortThreads, statusLine, threadState, threadView, parseProgress, progressSummary, conversationOf, turnLinks, messageKey, lastPersonKey } from './model.js';

test('a thread state follows done, waiting, running, error, idle', () => {
  assert.equal(threadState({record: {resolvedAt: '2026-12-06T00:00:00Z'}, row: {running: true}}), 'done');
  assert.equal(threadState({record: {}, row: {running: true}, waiting: [{kind: 'approval'}]}), 'blocked');
  assert.equal(threadState({record: {}, row: {projections: {values: {userQuestions: {active: [{questions: [{question: 'Which one?'}]}]}}}}}), 'blocked');
  assert.equal(threadState({record: {}, row: {running: true}}), 'working');
  assert.equal(threadState({record: {lastEnd: 'error'}, row: {}}), 'failed');
  // A turn the person stopped is no failure.
  assert.equal(threadState({record: {lastEnd: 'aborted'}, row: {}}), 'idle');
  assert.equal(threadState({record: {lastEnd: 'completed'}, row: {}}), 'idle');
});

test('the status line says what the person must do first', () => {
  assert.equal(statusLine({state: 'blocked', waiting: [{kind: 'approval', tool: 'op_edit_item', reason: 'Write the new key'}]}), 'Waiting on you: approve op_edit_item (Write the new key)');
  assert.equal(statusLine({state: 'blocked', waiting: [{kind: 'question', question: 'Which branch?'}]}), 'Waiting on you: Which branch?');
  assert.equal(statusLine({state: 'failed', record: {error: 'Model unavailable'}}), 'Stopped on an error: Model unavailable');
  assert.equal(statusLine({state: 'idle', record: {status: 'Built option A'}}), 'Built option A');
  assert.equal(statusLine({state: 'working', record: {}}), 'Working');
});

test('one line drops Markdown and keeps it short', () => {
  assert.equal(oneLine('\n\n## **Done**: merged\nmore'), 'Done: merged');
  assert.equal(oneLine('- item one'), 'item one');
  assert.equal(oneLine('x'.repeat(300), 20).length, 20);
});

test('pull requests are read from GitHub links, newest last, once each', () => {
  const prs = pullRequestsIn('See https://github.com/acme/infra/pull/882 and https://github.com/acme/vertex-harness/pull/12, again https://github.com/acme/infra/pull/882');
  assert.deepEqual(prs.map((p) => `${p.repo}#${p.number}`), ['acme/vertex-harness#12', 'acme/infra#882']);
  assert.deepEqual(pullRequestsIn('https://github.com/acme/infra/issues/3'), []);
});

test('views sort by state group then newest, and count', () => {
  const at = (m) => new Date(Date.UTC(2026, 11, 6, 12, m)).getTime();
  const views = [
    threadView({sessionId: 'a', record: {title: 'Idle one'}, row: {updatedAt: at(1)}}),
    threadView({sessionId: 'b', record: {}, row: {running: true, updatedAt: at(2), projections: {values: {title: 'Running', agentPreset: 'chat'}}}}),
    threadView({sessionId: 'c', record: {}, row: {updatedAt: at(3)}, waiting: [{kind: 'question', question: 'Go?'}]}),
    threadView({sessionId: 'd', record: {title: 'Idle two'}, row: {updatedAt: at(4)}}),
  ];
  assert.deepEqual(sortThreads(views).map((v) => v.id), ['c', 'b', 'd', 'a']);
  assert.equal(views[1].title, 'Running');
  assert.equal(views[1].kind, 'chat');
  assert.equal(views[0].kind, 'code');
  assert.equal(views[0].startedBy, 'person');
  assert.deepEqual(countStates(views), {blocked: 1, working: 1, failed: 0, idle: 2, done: 0});
});

test('the brief and the report say who does what', () => {
  const brief = briefText({projectName: 'Infra', title: 'Rotate the key', brief: 'Rotate it.', kind: 'code', repo: 'acme/infra'});
  assert.match(brief, /thread of the project "Infra", started by its coordinator/);
  assert.match(brief, /message_coordinator/);
  assert.match(brief, /Repository: acme\/infra\./);
  assert.match(brief, /Brief from the coordinator:\n\nRotate it\.$/);
  assert.doesNotMatch(brief, /You run on/, 'the cloud is the default and goes unsaid');
  assert.match(briefText({projectName: 'Infra', title: 'Sort photos', brief: 'Sort them.', kind: 'code', host: 'Mac mini'}), /You run on the person's computer "Mac mini"/);
  assert.match(briefText({projectName: 'Infra', title: 'Build image', brief: 'Build.', kind: 'code', host: 'sandbox'}), /You run on a sandbox/);
  const thread = {id: 't1', title: 'Rotate the key', kind: 'code'};
  const text = reportText([
    {kind: 'turn', thread, answer: 'Done, API_KEY=abc123secret', by: 'person'},
    {kind: 'blocked', thread, waiting: [{kind: 'approval', tool: 'op_edit_item', reason: 'Write'}]},
  ]);
  assert.match(text, /^\[Thread report\]/);
  assert.match(text, /the person was talking with it/);
  assert.match(text, /is waiting on the person:\n- approval of op_edit_item: Write/);
  assert.doesNotMatch(text, /abc123secret/, 'secrets are redacted');
  assert.equal(lastSpeaker([{type: 'user/message', data: {source: {kind: 'user'}}}]), 'person');
  assert.equal(lastSpeaker([{type: 'user/message', data: {source: {kind: 'project-thread'}}}]), 'coordinator');
});

test('a thread progress reads as Claude posts it, and drives the status line while it works', () => {
  const p = parseProgress('Build the panel\n\n✓ Server\n[x] iOS\n✱ Web panel\n○ Tests\n- [ ] Pull request');
  assert.equal(p.title, 'Build the panel');
  assert.deepEqual(p.steps.map((s) => s.state), ['done', 'done', 'doing', 'todo', 'todo']);
  assert.deepEqual(progressSummary(p), {done: 2, total: 5, current: 'Web panel'});
  assert.equal(parseProgress('no steps in this text'), null);
  assert.equal(statusLine({state: 'working', record: {progress: p, status: 'old answer'}}), 'Web panel');
  assert.equal(statusLine({state: 'idle', record: {progress: p, status: 'Answered'}}), 'Answered');
  const view = threadView({sessionId: 's1', record: {progress: p}, row: {running: true}});
  assert.equal(view.progress.done, 2);
  assert.equal(view.progress.total, 5);
  assert.equal(parseProgress('x\n\n✓ API_KEY=abc123secret').steps[0].text.includes('abc123secret'), false, 'steps are redacted');
});

test('a thread conversation keeps the people and the answers, folds tool calls, drops injected context', () => {
  const user = (text, kind) => ({type: 'user/message', data: {content: [{type: 'text', text}], source: kind ? {kind} : undefined}});
  const list = conversationOf([
    user('time is 12:00', 'time-context'),
    user('You are a thread of the project "H", started by its coordinator to work on: R.\nmore\nBrief from the coordinator:\n\nReview the proxy.'),
    {type: 'tool/call', data: {name: 'update_progress'}},
    user('Do the review'),
    {type: 'tool/call', data: {name: 'terminal'}},
    {type: 'tool/call', data: {name: 'read'}},
    {type: 'assistant/message', data: {message: {content: [{type: 'text', text: 'Found 2 issues, API_KEY=abc123secret'}]}}},
    user('[From the project coordinator] check the proxy too'),
  ]);
  assert.deepEqual(list.map((m) => m.role), ['brief', 'user', 'tools', 'assistant', 'coordinator']);
  assert.equal(list[0].text, 'Review the proxy.');
  assert.equal(list[2].count, 2);
  assert.deepEqual(list[2].names, ['terminal', 'read']);
  assert.equal(list[4].text, 'check the proxy too');
  assert.doesNotMatch(list[3].text, /abc123secret/);
});

test('a turn links the threads it is about, not every thread a list named', () => {
  const a = {id: 'aaaaaaaa-1111', title: 'A', state: 'working'}, b = {id: 'bbbbbbbb-2222', title: 'B', state: 'idle', progress: {done: 1, total: 2, steps: []}};
  const links = turnLinks([
    {type: 'turn/start', data: {turn: 1}},
    {type: 'tool/result', data: {value: {sessionId: a.id}}},
    {type: 'turn/start', data: {turn: 2}},
    {type: 'tool/result', data: {value: {threads: [{id: a.id}, {id: b.id}]}}},
    {type: 'turn/start', data: {turn: 3}},
    {type: 'user/message', data: {content: [{type: 'text', text: `[Thread report] ${a.id} and ${b.id}`}]}},
  ], [a, b]);
  assert.deepEqual(links[1].map((x) => x.id), [a.id]);
  assert.equal(links[2], undefined, 'list_threads names them all: no link');
  assert.deepEqual(links[3].map((x) => x.id), [a.id, b.id]);
  assert.equal(links[3][1].progress.total, 2);
});

test('a message key ignores Markdown, so the page and the log agree', () => {
  assert.equal(messageKey('**Do** a [review](https://x.y/z) of `infra`!'), messageKey('Do a review of infra'));
  const user = (text, kind) => ({type: 'user/message', data: {content: [{type: 'text', text}], source: kind ? {kind} : undefined}});
  assert.equal(lastPersonKey([user('first'), user('[Thread report] x', 'project-thread'), user('second one')]), 'second one');
  assert.equal(lastPersonKey([user('[Thread report] x', 'project-thread')]), null);
});

test('a thread says where it runs: the cloud unless its host says otherwise', () => {
  assert.deepEqual(threadView({sessionId: 'a', record: {}, row: {}}).host, {kind: 'cloud', name: 'Cloud'});
  assert.deepEqual(threadView({sessionId: 'a', record: {}, row: {}, host: {kind: 'device', name: 'Mac mini', deviceId: 'm1', path: '/Users/ada/Photos', extra: 1}}).host,
    {kind: 'device', name: 'Mac mini', deviceId: 'm1', path: '/Users/ada/Photos'});
  // A failed move stays on the row with what failed.
  const failed = {state: 'failed', error: 'Mac mini is offline: open Vertex on it, then move the session.'};
  assert.deepEqual(threadView({sessionId: 'a', record: {}, row: {}, host: {kind: 'device', name: 'Mac mini', move: failed}}).host.move, failed);
});
