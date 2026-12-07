import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createJournal, dayIn, dayKey, dayMarkdown, dayName, journalDays, journalWeeks, offsetOf, runState, turnEnds, turnState, weekStart} from './journal.js';

const at = (iso) => Date.parse(iso);
const NOW = at('2026-11-11T15:00:00Z'); // a Wednesday
const end = (iso, kind = 'completed') => ({seq: 1, type: 'turn/end', time: at(iso), data: {reason: {kind}}});

test('days follow the person\'s own clock', () => {
  assert.equal(dayKey(at('2026-11-10T23:30:00Z'), 0), '2026-11-10');
  assert.equal(dayKey(at('2026-11-10T23:30:00Z'), 60), '2026-11-11');
  assert.equal(dayKey(at('2026-11-11T02:00:00Z'), -300), '2026-11-10');
  assert.equal(offsetOf('60'), 60); assert.equal(offsetOf('-720'), -720);
  for (const odd of ['abc', '9999', '1.5', null, undefined, '']) assert.equal(offsetOf(odd), 0);
  assert.equal(dayName('2026-11-11'), 'Wednesday 11 November 2026');
  assert.equal(weekStart('2026-11-11'), '2026-11-09'); assert.equal(weekStart('2026-11-15'), '2026-11-09'); assert.equal(weekStart('2026-11-09'), '2026-11-09');
});

test('only the end of each turn is kept from a chat, never its text', () => {
  const events = [
    {seq: 1, type: 'user/message', time: NOW, data: {content: [{type: 'text', text: 'SECRET PLAN'}]}},
    {seq: 2, type: 'assistant/message', time: NOW, data: {message: {content: [{type: 'text', text: 'SECRET ANSWER'}]}}},
    {seq: 3, type: 'turn/end', time: NOW, data: {reason: {kind: 'error', error: {message: 'SECRET ERROR'}}}},
    {seq: 4, type: 'turn/end', data: {reason: {kind: 'completed'}}},
    {seq: 5, type: 'turn/end', time: new Date(NOW + 1000).toISOString(), data: {}},
  ];
  const ends = turnEnds(events);
  assert.deepEqual(ends, [{time: NOW, kind: 'error'}, {time: NOW + 1000, kind: 'unknown'}]);
  assert.doesNotMatch(JSON.stringify(ends), /SECRET/);
  assert.deepEqual(turnEnds(null), []);
  assert.deepEqual(['completed', 'aborted', 'error', 'interrupted', 'running', 'odd'].map(turnState), ['finished', 'stopped by you', 'failed', 'cut by a restart', 'running', 'stopped']);
  assert.equal(runState('unverified'), 'done, not verified'); assert.equal(runState('tonight'), 'waiting for the night'); assert.equal(runState('needs_review'), 'needs review'); assert.equal(runState(undefined), 'unknown');
});

test('a chat is on every day a turn ended, with the last state of that day', () => {
  const chats = [
    {id: 'a', title: 'Fix the gate', running: false, ends: [{time: at('2026-11-10T09:00:00Z'), kind: 'error'}, {time: at('2026-11-10T11:00:00Z'), kind: 'completed'}, {time: at('2026-11-11T08:00:00Z'), kind: 'aborted'}]},
    {id: 'b', title: '  Write\nthe docs  ', running: true, ends: [{time: at('2026-11-11T07:00:00Z'), kind: 'completed'}]},
    {id: 'c', title: '', running: true, ends: []},
    {id: 'old', title: 'Long ago', running: false, ends: [{time: at('2026-10-28T12:00:00Z'), kind: 'completed'}, {time: at('2026-10-29T12:00:00Z'), kind: 'completed'}]},
    {id: 'future', title: 'Clock skew', running: false, ends: [{time: at('2026-11-12T12:00:00Z'), kind: 'completed'}]},
  ];
  const runs = [
    {id: 'r1', name: 'Nightly upgrade', status: 'verified', steps: [{}, {}], createdAt: '2026-11-09T22:00:00Z', finishedAt: '2026-11-10T01:00:00Z'},
    {id: 'r2', name: 'Running one', status: 'running', steps: [{}], createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-02T00:00:00Z'},
    {id: 'r3', name: 'Paused one', status: 'paused', steps: [], createdAt: '2026-11-08T00:00:00Z', updatedAt: '2026-11-09T12:00:00Z'},
    {id: 'r4', name: 'Too old', status: 'failed', createdAt: '2026-09-01T00:00:00Z', finishedAt: '2026-09-01T01:00:00Z'},
    {id: 'r5', name: 'No date', status: 'failed'},
  ];
  const days = journalDays({chats, runs, now: NOW});
  assert.deepEqual(days.map((day) => day.date), ['2026-11-11', '2026-11-10', '2026-11-09', '2026-10-29']);
  assert.deepEqual(days[0].chats.map((chat) => [chat.id, chat.title, chat.state, chat.turns]), [['b', 'Write the docs', 'running', 1], ['c', 'Untitled chat', 'running', 0], ['a', 'Fix the gate', 'stopped by you', 1]]);
  assert.deepEqual(days[0].runs.map((run) => [run.id, run.state, run.steps]), [['r2', 'running', 1]]);
  assert.deepEqual(days[1].chats.map((chat) => [chat.id, chat.state, chat.turns]), [['a', 'finished', 2]]);
  assert.deepEqual(days[1].runs.map((run) => [run.name, run.state]), [['Nightly upgrade', 'verified']]);
  assert.deepEqual(days[2].runs.map((run) => run.state), ['paused']);
  // Fourteen days: 29 October is the first one, 28 October is out.
  assert.deepEqual(days[3].chats.map((chat) => chat.id), ['old']);
  // The same moments for someone ten hours east: the evening turn is the next day.
  const east = journalDays({chats: [{id: 'a', title: 'Late', ends: [{time: at('2026-11-10T20:00:00Z'), kind: 'completed'}]}], now: NOW, offset: 600});
  assert.deepEqual(east.map((day) => day.date), ['2026-11-11']);
  const capped = journalDays({chats: Array.from({length: 5}, (_, i) => ({id: `x${i}`, title: `T${i}`, ends: [{time: NOW - i * 1000, kind: 'completed'}]})), now: NOW, limits: {days: 14, maxPerDay: 3}});
  assert.equal(capped[0].chats.length, 3); assert.equal(capped[0].more, 2);
});

test('a day and a week are written as Markdown, with titles kept as plain text', () => {
  const days = journalDays({now: NOW,
    chats: [{id: 'a', title: '# Not a heading [link](x) <b>', ends: [{time: at('2026-11-11T08:00:00Z'), kind: 'completed'}, {time: at('2026-11-11T09:00:00Z'), kind: 'completed'}, {time: at('2026-11-08T09:00:00Z'), kind: 'error'}]}],
    runs: [{id: 'r', name: 'Upgrade', status: 'failed', steps: [{}], finishedAt: '2026-11-11T10:00:00Z'}]});
  assert.equal(dayMarkdown(days[0]), '## Wednesday 11 November 2026\n\nChats:\n- \\# Not a heading \\[link\\](x) \\<b\\>: finished (2 turns)\n\nMission runs:\n- Upgrade: failed (1 step)\n');
  assert.equal(dayMarkdown({name: 'Monday 9 November 2026', chats: [], runs: []}), '## Monday 9 November 2026\n\nNothing recorded.\n');
  const weeks = journalWeeks(days);
  assert.deepEqual(weeks.map((week) => [week.from, week.to, week.days]), [['2026-11-09', '2026-11-15', 1], ['2026-11-02', '2026-11-08', 1]]);
  assert.ok(weeks[0].markdown.startsWith('# Week of Monday 9 November 2026\n\n## Wednesday 11 November 2026\n'));
  assert.match(weeks[1].markdown, /## Sunday 8 November 2026\n\nChats:\n- .*: failed\n$/);
  assert.deepEqual(journalWeeks([]), []);
});

test('the journal reads recent chats once, leaves mission chats to their run, and says when it is partial', async () => {
  let clock = NOW; const inspected = [];
  const rows = [
    {sessionId: 'mine', updatedAt: NOW - 1000, running: false, title: 'Mine'},
    {sessionId: 'step', updatedAt: NOW - 1000, running: false, title: 'A mission step'},
    {sessionId: 'sub', updatedAt: NOW - 1000, origin: 'subagent', title: 'Sub'},
    {sessionId: 'child', updatedAt: NOW - 1000, parentSessionId: 'mine', title: 'Child'},
    {sessionId: 'blank', updatedAt: NOW - 1000, blank: true, title: 'Blank'},
    {sessionId: 'stale', updatedAt: at('2026-09-01T00:00:00Z'), title: 'Stale'},
    {sessionId: 'broken', updatedAt: NOW - 2000, title: 'Broken'},
  ];
  const journal = createJournal({now: () => clock, list: async () => rows, titleOf: (row) => row.title,
    inspect: async (id) => { inspected.push(id); if (id === 'broken') throw new Error('unreadable'); return {events: [{type: 'user/message', time: NOW, data: {content: [{type: 'text', text: 'PRIVATE WORDS'}]}}, end('2026-11-11T10:00:00Z')]}; },
    missionRuns: async () => [{id: 'run', name: 'Ship', status: 'verified', finishedAt: '2026-11-11T09:00:00Z', steps: [{sessionId: 'step'}]}]});
  const first = await journal.read('0');
  assert.deepEqual(inspected, ['mine', 'broken']);
  assert.equal(first.partial, true); assert.equal(first.today, '2026-11-11'); assert.equal(first.since, '2026-10-29');
  assert.deepEqual(first.days.map((day) => [day.date, day.chats.map((chat) => chat.title), day.runs.map((run) => run.name)]), [['2026-11-11', ['Mine'], ['Ship']]]);
  assert.match(first.days[0].markdown, /^## Wednesday 11 November 2026\n\nChats:\n- Mine: finished\n\nMission runs:\n- Ship: verified \(1 step\)\n$/);
  assert.equal(first.weeks.length, 1);
  assert.doesNotMatch(JSON.stringify(first), /PRIVATE WORDS/);
  // An unchanged chat is not read a second time.
  rows.pop(); await journal.read('0'); assert.deepEqual(inspected, ['mine', 'broken']);
  rows[0].updatedAt = NOW; const again = await journal.read('0'); assert.deepEqual(inspected, ['mine', 'broken', 'mine']); assert.equal(again.partial, false);
  // Missions that cannot answer leave a journal of chats.
  const alone = createJournal({now: () => NOW, list: async () => [rows[0]], titleOf: (row) => row.title, inspect: async () => ({events: [end('2026-11-11T10:00:00Z')]}), missionRuns: async () => { throw new Error('missions are off'); }});
  assert.deepEqual((await alone.read()).days[0].runs, []);
  // Out of time: what was read is returned, marked partial.
  const slow = createJournal({now: () => (clock += 3000), list: async () => [rows[0], {sessionId: 'two', updatedAt: NOW, title: 'Two'}, {sessionId: 'three', updatedAt: NOW, title: 'Three'}], titleOf: (row) => row.title, inspect: async () => ({events: [end('2026-11-11T10:00:00Z')]})});
  const cut = await slow.read('0'); assert.equal(cut.partial, true); assert.ok(cut.days[0].chats.length < 3);
});

test('a turn is on the day it ended for the person, on each side of midnight and in far time zones', () => {
  const chat = (id, ...ends) => ({id, title: id, ends: ends.map(([iso, kind = 'completed']) => ({time: at(iso), kind}))});
  const days = (offset, now = NOW) => journalDays({chats: [chat('late', ['2026-11-10T22:59:59Z']), chat('early', ['2026-11-10T23:00:00Z'])], now, offset}).map((day) => `${day.date}:${day.chats.map((row) => row.id).join('+')}`);
  // Paris in winter is one hour east: 23:00 UTC is midnight there.
  assert.deepEqual(days(60), ['2026-11-11:early', '2026-11-10:late']);
  assert.deepEqual(days(0), ['2026-11-10:early+late']);
  // Kiritimati (+14 h) is already on the 12th at 15:00 UTC; Baker Island (-12 h) is still on the 11th at 03:00.
  assert.deepEqual(days(14 * 60), ['2026-11-11:early+late']);
  assert.equal(dayKey(NOW, 14 * 60), '2026-11-12'); assert.equal(dayKey(NOW, -12 * 60), '2026-11-11');
  // India is 5 h 30 east: 18:30 UTC is midnight there.
  assert.equal(dayKey(at('2026-11-10T18:29:59Z'), 330), '2026-11-10'); assert.equal(dayKey(at('2026-11-10T18:30:00Z'), 330), '2026-11-11');
  // One chat with a turn on each side of midnight is on both days, each with its own state and count.
  const both = journalDays({chats: [chat('work', ['2026-11-10T22:10:00Z'], ['2026-11-10T22:50:00Z', 'error'], ['2026-11-10T23:05:00Z', 'aborted'])], now: NOW, offset: 60});
  assert.deepEqual(both.map((day) => [day.date, day.chats[0].state, day.chats[0].turns]), [['2026-11-11', 'stopped by you', 1], ['2026-11-10', 'failed', 2]]);
});

test('the journal covers exactly fourteen of the person\'s days, across a month and a year', () => {
  const now = at('2027-01-03T00:30:00Z'); // 3 January 01:30 in Paris, a Sunday
  const chat = (id, iso) => ({id, title: id, ends: [{time: at(iso), kind: 'completed'}]});
  const days = journalDays({chats: [
    chat('first-day', '2026-12-20T23:00:00Z'), // 21 December 00:00 in Paris: the oldest day kept
    chat('too-old', '2026-12-20T22:59:59Z'), // 20 December 23:59 in Paris
    chat('new-year', '2026-12-31T23:30:00Z'), // 1 January 00:30 in Paris
    chat('old-year', '2026-12-31T22:30:00Z'),
    chat('tomorrow', '2027-01-03T23:30:00Z'), // a clock that runs ahead puts nothing on a day to come
  ], now, offset: 60});
  assert.deepEqual(days.map((day) => `${day.date}:${day.chats.map((row) => row.id).join('+')}`), ['2027-01-01:new-year', '2026-12-31:old-year', '2026-12-21:first-day']);
  assert.equal(days[0].name, 'Friday 1 January 2027');
  // The weeks run Monday to Sunday: 1 January 2027 belongs to the week of 28 December 2026.
  const weeks = journalWeeks(days);
  assert.deepEqual(weeks.map((week) => [week.from, week.to, week.days]), [['2026-12-28', '2027-01-03', 2], ['2026-12-21', '2026-12-27', 1]]);
  assert.match(weeks[0].markdown, /^# Week of Monday 28 December 2026\n\n## Thursday 31 December 2026\n\nChats:\n- old-year: finished\n\n## Friday 1 January 2027\n/);
  assert.equal(weekStart('2027-01-03'), '2026-12-28'); assert.equal(weekStart('2027-01-04'), '2027-01-04'); assert.equal(weekStart('2024-03-03'), '2024-02-26');
});

test('a running chat and an active run are on today, whatever the time zone', async () => {
  const now = at('2026-11-11T23:30:00Z'); // already the 12th in Paris
  const days = journalDays({chats: [{id: 'c', title: 'Busy', running: true, ends: [{time: at('2026-11-11T10:00:00Z'), kind: 'completed'}]}], runs: [{id: 'r', name: 'Night', status: 'running', updatedAt: '2026-11-09T10:00:00Z'}, {id: 'd', name: 'Done', status: 'verified', finishedAt: '2026-11-11T23:10:00Z', steps: [{}]}], now, offset: 60});
  assert.deepEqual(days.map((day) => [day.date, day.chats.map((row) => `${row.title}:${row.state}:${row.turns}`), day.runs.map((run) => `${run.name}:${run.state}`)]), [
    ['2026-11-12', ['Busy:running:0'], ['Night:running', 'Done:verified']],
    ['2026-11-11', ['Busy:finished:1'], []],
  ]);
  // The route's reader: the offset the page sends decides the days, and an odd one is UTC.
  const journal = createJournal({list: async () => [{sessionId: 'a', updatedAt: at('2026-11-10T23:30:00Z'), blank: false}], inspect: async () => ({events: [end('2026-11-10T23:30:00Z')]}), titleOf: () => 'Late work', now: () => NOW});
  assert.deepEqual([(await journal.read('60')).days[0].date, (await journal.read('-300')).days[0].date, (await journal.read('nonsense')).days[0].date], ['2026-11-11', '2026-11-10', '2026-11-10']);
  assert.deepEqual([(await journal.read('60')).today, (await journal.read('840')).today, (await journal.read('840')).since], ['2026-11-11', '2026-11-12', '2026-10-30']);
});

test('days before a clock change are still the person\'s own days', async () => {
  // New York went back one hour on 1 November 2026 at 06:00 UTC. On the 5th the page is 5 h west of UTC,
  // but a turn that ended on 1 November at 00:30 there was 4 h west: 04:30 UTC.
  const now = at('2026-11-05T15:00:00Z'), chats = [{id: 'a', title: 'Night work', ends: [{time: at('2026-11-01T04:30:00Z'), kind: 'completed'}, {time: at('2026-11-01T03:30:00Z'), kind: 'completed'}]}];
  assert.deepEqual(journalDays({chats, now, offset: -300, zone: 'America/New_York'}).map((day) => [day.date, day.chats[0].turns]), [['2026-11-01', 1], ['2026-10-31', 1]]);
  // Paris went back on 25 October 2026 at 01:00 UTC: 24 October 23:30 there was 21:30 UTC.
  assert.equal(dayIn('Europe/Paris', 60)(at('2026-10-24T22:30:00Z')), '2026-10-25'); assert.equal(dayIn('Europe/Paris', 60)(at('2026-10-24T21:30:00Z')), '2026-10-24');
  assert.equal(dayIn('Europe/Paris', 60)(at('2026-11-10T23:00:00Z')), '2026-11-11');
  // An unknown or odd zone falls back on the distance the page sent.
  for (const odd of ['Mars/Olympus', '', null, 42, 'x'.repeat(65), '../etc']) assert.equal(dayIn(odd, 60)(at('2026-11-10T23:30:00Z')), '2026-11-11', String(odd));
  // The window is fourteen days of the calendar, also when one of them had 25 hours.
  const journal = createJournal({list: async () => [{sessionId: 'a', updatedAt: now, blank: false}], inspect: async () => ({events: [end('2026-11-01T04:30:00Z')]}), titleOf: () => 'Night work', now: () => now});
  const read = await journal.read('-300', undefined, 'America/New_York');
  assert.deepEqual([read.today, read.since, read.days.map((day) => day.date)], ['2026-11-05', '2026-10-23', ['2026-11-01']]);
  assert.deepEqual((await journal.read('-300')).days.map((day) => day.date), ['2026-10-31'], 'without a zone the fixed distance decides, as before');
});
