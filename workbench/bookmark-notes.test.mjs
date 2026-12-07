/** A note on a bookmark, and all the bookmarks as one Markdown file. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {apply} from './index.js';
import {fenceLeftOpen} from '../lib/markdown.js';
import {bookmarksFilename, bookmarksMarkdown, bookmarksOf, bookmarksView, changeBookmarks, changeMarks, MARK_LIMITS} from './marks.js';
import { withSessionQuery } from '../tests/fake-session-query.mjs';

const known = new Set(['a', 'b']);
const answers = [
  {seq: 1, type: 'user/message', data: {source: {kind: 'user'}, content: [{type: 'text', text: 'Where is the report?'}]}},
  {seq: 2, type: 'assistant/message', time: '2026-11-10T09:30:00.000Z', data: {message: {id: 'm1', content: [{type: 'text', text: `The report is in **docs/report.md**.\n\nRun it with:\n\n\`\`\`sh\nexport API_TOKEN=abc123def456ghi789\nnpm run report\n\`\`\`\n\n${'More detail. '.repeat(40)}`}]}}},
  {seq: 3, type: 'assistant/message', time: '2026-11-10T09:40:00.000Z', data: {message: {id: 'm2', content: [{type: 'text', text: 'An answer that ends inside a code block:\n\n```js\nconst a = 1;'}]}}},
];
const add = (data, sessionId, messageId, at) => changeBookmarks(data, {action: 'bookmark.add', sessionId, messageId}, {known, events: answers, now: () => at});
const note = (data, sessionId, messageId, text, extra = {}) => changeBookmarks(data, {action: 'bookmark.note', sessionId, messageId, note: text}, {known, ...extra});

test('a note is written on a bookmark, changed, and taken away; the bookmark keeps its date and words', () => {
  const data = {};
  add(data, 'a', 'm1', '2026-11-11T10:00:00.000Z');
  const before = structuredClone(data.marks.bookmarks[0]);
  assert.deepEqual(note(data, 'a', 'm1', '  For the   Friday\nreview  '), {sessionId: 'a', messageId: 'm1', bookmarked: true, note: 'For the Friday review'});
  assert.deepEqual(data.marks.bookmarks, [{...before, note: 'For the Friday review'}]);
  assert.equal(bookmarksView({rows: [{id: 'a', title: 'Budget'}], bookmarks: bookmarksOf(data)}).bookmarks[0].note, 'For the Friday review');
  // Marking the answer again keeps the note; a pin set afterwards too.
  add(data, 'a', 'm1', '2026-12-01T10:00:00.000Z');
  changeMarks(data, {action: 'chat.pin', sessionId: 'a'}, {known});
  assert.equal(data.marks.bookmarks[0].note, 'For the Friday review');
  assert.equal(data.marks.bookmarks[0].at, '2026-11-11T10:00:00.000Z');
  note(data, 'a', 'm1', 'Changed');
  assert.equal(data.marks.bookmarks[0].note, 'Changed');
  // An empty note takes it away, and leaves no empty field behind.
  assert.equal(note(data, 'a', 'm1', '   ').note, '');
  assert.deepEqual(data.marks.bookmarks, [before]);
  assert.equal(bookmarksView({rows: [{id: 'a', title: 'Budget'}], bookmarks: bookmarksOf(data)}).bookmarks[0].note, '');
});

test('a note is refused when it is too long, not text, or for a bookmark that is not there', () => {
  const data = {};
  add(data, 'a', 'm1', '2026-11-11T10:00:00.000Z');
  note(data, 'a', 'm1', 'x'.repeat(MARK_LIMITS.maxBookmarkNote));
  assert.throws(() => note(data, 'a', 'm1', 'x'.repeat(MARK_LIMITS.maxBookmarkNote + 1)), (error) => error.status === 400 && /at most 280 characters/.test(error.message));
  for (const bad of [undefined, null, 5, ['a'], {}]) assert.throws(() => note(data, 'a', 'm1', bad), /A note must be text/);
  assert.throws(() => note(data, 'a', 'm2', 'none'), (error) => error.status === 404 && /no longer there/.test(error.message));
  assert.throws(() => note(data, 'other', 'm1', 'none'), (error) => error.status === 404);
  assert.throws(() => note(data, '__proto__', 'm1', 'none'), (error) => error.status === 404);
  assert.equal(data.marks.bookmarks[0].note.length, MARK_LIMITS.maxBookmarkNote, 'a refused note changes nothing');
  // A stored note of another shape is read as no note.
  assert.equal(bookmarksView({rows: [{id: 'a', title: 'T'}], bookmarks: [{sessionId: 'a', messageId: 'm1', text: 't', at: '2026-01-01T00:00:00Z', note: {x: 1}}]}).bookmarks[0].note, '');
});

test('the bookmarks as Markdown: chat title, dates, note and the whole answer, the latest first, credentials removed', () => {
  const list = [
    {sessionId: 'b', messageId: 'm2', title: '## Trip', text: 'An answer that ends inside a code block:', note: '', at: '2026-11-12T08:00:00.000Z'},
    {sessionId: 'a', messageId: 'm1', title: 'Budget', text: 'The report is in', note: 'Use with PASSWORD=hunter2hunter2 on Friday', at: '2026-11-11T10:00:00.000Z'},
    {sessionId: 'a', messageId: 'gone', title: 'Budget', text: 'First words kept ghp_abcdefghijklmnopqrstuvwxyz0123', note: '', at: 'not a date'},
  ];
  const found = new Map([['a/m1', {text: answers[1].data.message.content[0].text, time: answers[1].time}], ['b/m2', {text: answers[2].data.message.content[0].text, time: null}]]);
  const text = bookmarksMarkdown({list, answers: found, now: '2026-11-13T07:05:00.000Z'});
  assert(text.startsWith('# Bookmarks\n\n- Saved: 2026-11-13 07:05 UTC\n- 3 answers kept\n\n## Trip\n\n- Bookmarked: 2026-11-12 08:00 UTC\n\nAn answer that ends inside a code block:\n\n```js\nconst a = 1;\n```\n\n---\n\n## Budget\n\n- Bookmarked: 2026-11-11 10:00 UTC\n- Answered: 2026-11-10 09:30 UTC\n- Note: Use with PASSWORD=[removed] on Friday\n\nThe report is in **docs/report.md**.'), text.slice(0, 500));
  // The whole answer, not only its first words, with the code block as written and the token gone.
  assert(text.includes('```sh\nexport API_TOKEN=[removed]\nnpm run report\n```'));
  assert.equal(text.split('More detail.').length - 1, 40);
  assert(!/abc123def456|hunter2|ghp_/.test(text));
  // An answer that is no longer in its chat is given by the words that were kept, and says so.
  assert(text.endsWith('## Budget\n\nFirst words kept [credential removed]\n\n[The answer could not be read from its chat: these are the first words that were kept.]\n'), text.slice(-300));
  assert.equal(bookmarksMarkdown({list: [], now: '2026-11-13T07:05:00.000Z'}), '# Bookmarks\n\n- Saved: 2026-11-13 07:05 UTC\n- 0 answers kept\n\nNo bookmark yet.\n');
  assert.match(bookmarksMarkdown({list: [list[1]], answers: found}), /- 1 answer kept\n/);
  // Too long for one file: cut, with the open code block closed before the note.
  const cut = bookmarksMarkdown({list, answers: found, max: 170});
  assert(cut.endsWith('```\n\n[The rest of the bookmarks is left out: they are too long for one file.]\n'), cut);
  assert.equal(bookmarksFilename('2026-11-13T07:05:00.000Z'), 'bookmarks-2026-11-13.md');
  assert.equal(bookmarksFilename('nonsense'), 'bookmarks.md');
});

test('first words that look like a code block, a heading or a list are written as plain words in the file', () => {
  const at = '2026-11-12T08:00:00.000Z';
  // The answers are gone from their chats: the file falls back on the first words kept, one line each.
  const first = ['```js const a = 1; const b =', '~~~ and the rest', '# A heading of the answer', '> quoted', '- Note: not a fact of the file', '--- ', '1. first step', 'Plain words'];
  const list = first.map((text, index) => ({sessionId: 'a', messageId: `m${index}`, title: `Chat ${index}`, text, note: '', at}));
  const text = bookmarksMarkdown({list, now: '2026-11-13T07:05:00.000Z'});
  assert.equal(fenceLeftOpen(text), '', 'no code block is left open over the bookmarks that follow');
  const lines = text.split('\n');
  assert.deepEqual(lines.filter((line) => /^#/.test(line)), ['# Bookmarks', ...first.map((_, index) => `## Chat ${index}`)], 'the only headings are those of the file');
  assert.deepEqual(lines.filter((line) => /^\s*(?:[-*+>]|\d+[.)])\s/.test(line)), ['- Saved: 2026-11-13 07:05 UTC', '- 8 answers kept', ...first.map(() => '- Bookmarked: 2026-11-12 08:00 UTC')], 'and the only list items are its facts');
  assert.equal(lines.filter((line) => /^(?:`{3,}|~{3,})/.test(line)).length, 0);
  // The words are all there, behind a backslash that Markdown does not show.
  assert(text.includes('\n\\```js const a = 1; const b =\n') && text.includes('\n\\# A heading of the answer\n') && text.includes('\n1\\. first step\n') && text.includes('\nPlain words\n'), text);
});

test('first words that open bold or code stay as they are, and a rule or an HTML block is written as plain words', () => {
  const file = (text) => bookmarksMarkdown({list: [{sessionId: 'a', messageId: 'm', title: 'Chat', text, note: '', at: '2026-11-12T08:00:00.000Z'}], now: '2026-11-13T07:05:00.000Z'});
  for (const kept of ['**Summary**: the fix is in', '`npm test` runs all', '~~old~~ new', '-5 degrees', '1.5 times', '#tag'])
    assert(file(kept).includes(`\n${kept}\n`), kept);
  for (const kept of ['___', '* * *', '<!-- never closed', '<details> open', '-', '2) second'])
    assert(!file(kept).includes(`\n${kept}\n`) && file(kept).includes('\\'), kept);
});

test('an answer that starts with a list is not read as more facts of its bookmark', () => {
  const list = [{sessionId: 'a', messageId: 'm1', title: 'Budget', text: 'x', note: 'Mine', at: '2026-11-12T08:00:00.000Z'}];
  const file = (answer) => bookmarksMarkdown({list, answers: new Map([['a/m1', {text: answer, time: null}]]), now: '2026-11-13T07:05:00.000Z'});
  // Two lists with the same sign and a blank line between them are one list in Markdown: a comment keeps them apart.
  assert(file('- Note: not the note of the person\n- second').endsWith('- Bookmarked: 2026-11-12 08:00 UTC\n- Note: Mine\n\n<!-- -->\n\n- Note: not the note of the person\n- second\n'), file('- Note: not the note of the person\n- second'));
  // Any other answer is written as before.
  assert(file('-\n  a').includes('<!-- -->'), 'a bare dash opens a list too');
  for (const answer of ['* another sign', '1. numbered', 'Words\n- then a list', '-not a list']) assert(file(answer).endsWith(`- Note: Mine\n\n${answer}\n`), answer);
});

test('the note and the file are per person, behind the routes, and survive a restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-bookmark-notes-'));
  try {
    const row = (sessionId, title, extra = {}) => ({sessionId, updatedAt: Date.UTC(2026, 10, 11), running: false, blank: false, projections: {values: {title}}, ...extra});
    const inspected = [];
    let broken = false;
    const mount = (who, rows) => { const routes = new Map(); apply({connection: {fetch: {register: (route) => routes.set(route.path, route)}}, on: () => {}, effect: () => {},
      ...withSessionQuery({list: async () => ({items: rows}), inspect: async (id) => { inspected.push(id); if (broken) throw new Error('The log is busy.'); return {events: id === 'ada-1' ? answers : []}; }})}, {storePath: join(root, who, 'state.json'), resumeTurns: false});
      return async (path, body) => { const url = new URL(path, 'http://localhost'); const response = await routes.get(url.pathname).fetch(new Request(url, {method: body ? 'POST' : 'GET', headers: body ? {'content-type': 'application/json'} : {}, body: body ? JSON.stringify(body) : undefined})); return {status: response.status, ...await response.json()}; }; };
    const adaRows = [row('ada-1', 'Budget'), row('ada-2', 'Trip')];
    let ada = mount('ada', adaRows); const grace = mount('grace', [row('grace-1', 'Lunch')]);
    await ada('/api/workbench/act', {action: 'bookmark.add', sessionId: 'ada-1', messageId: 'm1'});
    assert.deepEqual(await ada('/api/workbench/act', {action: 'bookmark.note', sessionId: 'ada-1', messageId: 'm1', note: 'For Friday'}), {status: 200, sessionId: 'ada-1', messageId: 'm1', bookmarked: true, note: 'For Friday'});
    // Nobody writes a note on another person's bookmark, or on an answer that is not marked.
    assert.equal((await grace('/api/workbench/act', {action: 'bookmark.note', sessionId: 'ada-1', messageId: 'm1', note: 'Mine now'})).status, 404);
    assert.equal((await ada('/api/workbench/act', {action: 'bookmark.note', sessionId: 'ada-1', messageId: 'm2', note: 'Not marked'})).status, 404);
    assert.equal((await ada('/api/workbench/act', {action: 'bookmark.note', sessionId: 'ada-1', messageId: 'm1', note: 'x'.repeat(281)})).status, 400);
    ada = mount('ada', adaRows);
    const listed = await ada('/api/workbench/bookmarks');
    assert.deepEqual(listed.bookmarks.map((item) => [item.messageId, item.note]), [['m1', 'For Friday']]);
    assert.equal(listed.limits.maxBookmarkNote, 280);
    inspected.length = 0;
    const file = await ada('/api/workbench/bookmarks/export');
    assert.equal(file.status, 200); assert.equal(file.count, 1);
    assert.match(file.filename, /^bookmarks-\d{4}-\d\d-\d\d\.md$/);
    assert.match(file.markdown, /^# Bookmarks\n\n- Saved: .* UTC\n- 1 answer kept\n\n## Budget\n\n- Bookmarked: .* UTC\n- Answered: 2026-11-10 09:30 UTC\n- Note: For Friday\n\nThe report is in \*\*docs\/report\.md\*\*\./);
    assert(file.markdown.includes('API_TOKEN=[removed]') && !file.markdown.includes('abc123def456'));
    assert.deepEqual(inspected, ['ada-1'], 'only the chats that hold a bookmark are read, once each');
    const other = await grace('/api/workbench/bookmarks/export');
    assert.equal(other.count, 0); assert(!other.markdown.includes('Budget'));
    // A chat that cannot be read now still gives its bookmark, by the words that were kept.
    broken = true;
    const partial = await ada('/api/workbench/bookmarks/export');
    assert.equal(partial.status, 200);
    assert.match(partial.markdown, /- Note: For Friday\n\nThe report is in \*\*docs\/report\.md\*\*\. Run it with:.*\n\n\[The answer could not be read from its chat/);
  } finally { await rm(root, {recursive: true, force: true}); }
});
