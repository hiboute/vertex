import assert from 'node:assert/strict';
import {test} from 'node:test';
import {apply} from './index.js';
import {chatMessages, createChatSearch, findTerms, searchChats, searchTerms, snippet, splitTags, SEARCH_LIMITS} from '../lib/search.js';
import { withSessionQuery } from '../tests/fake-session-query.mjs';

const user = (seq, text, extra = {}) => ({seq, type: 'user/message', time: 1_700_000_000_000 + seq * 1000, data: {content: [{type: 'text', text}], source: {kind: 'user'}, ...extra}});
const answer = (seq, text) => ({seq, type: 'assistant/message', time: 1_700_000_000_000 + seq * 1000, data: {message: {content: [{type: 'reasoning', text: 'private thought about zebras'}, {type: 'text', text}]}}});
const row = (sessionId, title, updatedAt = 1000, extra = {}) => ({sessionId, updatedAt, running: false, blank: false, projections: {values: {title}}, ...extra});
const titleOf = (item) => item.projections.values.title;
const plain = (parts) => parts.map((part) => part.text).join('');
const hits = (parts) => parts.filter((part) => part.hit).map((part) => part.text);
// One person: their chats and the texts of those chats.
function person(chats) {
  const calls = {list: 0, inspect: []};
  return {calls, search: createChatSearch({titleOf,
    list: async () => { calls.list++; return chats.map((chat) => chat.row); },
    inspect: async (id) => { calls.inspect.push(id); const chat = chats.find((chat) => chat.row.sessionId === id); if (!chat) throw new Error('not yours'); return {events: chat.events}; },
  })};
}

test('a query is trimmed, lowered, split into words and bounded', () => {
  assert.deepEqual(searchTerms('  Deploy   FAILED deploy '), ['deploy', 'failed']);
  assert.throws(() => searchTerms('a'), /at least 2/);
  assert.throws(() => searchTerms('   '), /at least 2/);
  assert.throws(() => searchTerms(undefined), /Type what/);
  assert.throws(() => searchTerms('x'.repeat(101)), /at most 100/);
  assert.equal(searchTerms('a1 b2 c3 d4 e5 f6 g7 h8').length, SEARCH_LIMITS.maxTerms);
});

test('matching ignores case, needs every word, and merges overlapping matches', () => {
  assert.deepEqual(findTerms('The Deploy failed. Deploy again.', ['deploy']), [[4, 10], [19, 25]]);
  assert.equal(findTerms('The deploy failed', ['deploy', 'missing']), null);
  assert.deepEqual(findTerms('abcabc', ['abc', 'bca']), [[0, 6]]);
  // A letter whose lower case is longer must not shift the positions.
  const text = 'İstanbul deploy';
  const [range] = findTerms(text, ['deploy']);
  assert.equal(text.slice(range[0], range[1]), 'deploy');
});

test('a snippet is a short piece around the match, with the match marked', () => {
  const text = `${'before '.repeat(40)}the needle is here ${'after '.repeat(40)}`;
  const parts = snippet(text, findTerms(text, ['needle']));
  assert.deepEqual(hits(parts), ['needle']);
  assert.ok(plain(parts).length < 200);
  assert.equal(parts[0].text, '… ');
  assert.equal(parts.at(-1).text, ' …');
  assert.match(plain(parts), /^… before .*the needle is here after .* …$/);
  // A short text is given whole, and line breaks become spaces.
  assert.deepEqual(snippet('one\n\nNeedle two', findTerms('one\n\nNeedle two', ['needle'])), [{text: 'one ', hit: false}, {text: 'Needle', hit: true}, {text: ' two', hit: false}]);
});

test('markup in a chat comes back as plain text parts, never as HTML', () => {
  const text = 'Run <script>alert("x")</script> & <img src=x onerror=alert(1)> now';
  const parts = snippet(text, findTerms(text, ['script']));
  assert.equal(plain(parts), text);
  for (const part of parts) assert.deepEqual(Object.keys(part), ['text', 'hit']);
  assert.deepEqual(hits(parts), ['script', 'script']);
});

test('only what the person wrote and what was answered is searchable, credentials removed', () => {
  const {messages, cut} = chatMessages([
    user(1, 'Deploy with MY_API_KEY=supersecretvalue123'),
    user(2, 'Injected project memory', {source: {kind: 'project-memory'}}),
    answer(3, 'Done.'),
    {seq: 4, type: 'tool/result', data: {message: {content: [{type: 'text', text: 'tool output'}]}}},
  ]);
  assert.deepEqual(messages.map((message) => [message.role, message.seq]), [['user', 1], ['assistant', 3]]);
  assert.ok(!JSON.stringify(messages).includes('supersecretvalue123'));
  assert.ok(!JSON.stringify(messages).includes('zebras'));
  assert.equal(cut, false);
  // A chat longer than the limit keeps its newest messages.
  const long = chatMessages([user(1, 'a'.repeat(60)), answer(2, 'b'.repeat(60)), user(3, 'c'.repeat(60))], 130);
  assert.deepEqual(long.messages.map((message) => message.seq), [2, 3]);
  assert.equal(long.cut, true);
});

test('one row per chat: the newest matching message, or the title alone', () => {
  const chats = [
    {sessionId: 'a', title: 'Fix the deploy', updatedAt: 3000, messages: [{role: 'user', seq: 1, time: 1000, text: 'the deploy is red'}, {role: 'assistant', seq: 2, time: 2000, text: 'The deploy is green now.'}]},
    {sessionId: 'b', title: 'Deploy notes', updatedAt: 2000, messages: [{role: 'user', seq: 1, time: 1000, text: 'nothing relevant'}]},
    {sessionId: 'c', title: 'Holiday plans', updatedAt: 1000, messages: [{role: 'user', seq: 1, time: 1000, text: 'a trip'}]},
  ];
  const {results, truncated} = searchChats({terms: ['deploy'], chats});
  assert.deepEqual(results.map((item) => [item.sessionId, item.where, item.seq]), [['a', 'message', 2], ['b', 'title', null]]);
  assert.equal(results[0].role, 'assistant');
  assert.equal(results[0].date, new Date(2000).toISOString());
  assert.deepEqual(hits(results[0].parts), ['deploy']);
  assert.deepEqual(hits(results[0].titleParts), ['deploy']);
  assert.equal(results[1].date, new Date(2000).toISOString());
  assert.deepEqual(hits(results[1].titleParts), ['Deploy']);
  assert.equal(truncated, false);
});

test('results and scanned text are bounded, and the answer says when it stopped early', () => {
  const chats = Array.from({length: 30}, (_, i) => ({sessionId: `s${i}`, title: `Chat ${i}`, updatedAt: 1000 - i, messages: [{role: 'user', seq: 1, time: 1, text: `needle ${'x'.repeat(93)}`}]}));
  const many = searchChats({terms: ['needle'], chats});
  assert.equal(many.results.length, SEARCH_LIMITS.maxResults);
  assert.equal(many.truncated, true);
  const few = searchChats({terms: ['needle'], chats, limits: {...SEARCH_LIMITS, maxBytes: 250}});
  assert.deepEqual(few.results.map((item) => item.sessionId), ['s0', 's1']);
  assert.ok(few.scanned <= 250);
  assert.equal(few.truncated, true);
});

test('a search reads the newest chats only, within its limits', async () => {
  const chats = Array.from({length: 12}, (_, i) => ({row: row(`s${i}`, `Chat ${i}`, 1000 - i), events: [user(1, `needle in chat ${i}`)]}));
  const calls = [];
  const search = createChatSearch({titleOf, limits: {...SEARCH_LIMITS, maxChats: 5, maxListed: 8},
    list: async () => chats.map((chat) => chat.row).reverse(), // any order: the search sorts by last change
    inspect: async (id) => { calls.push(id); return {events: chats.find((chat) => chat.row.sessionId === id).events}; }});
  const found = await search.search('needle');
  assert.deepEqual(calls, ['s0', 's1', 's2', 's3', 's4']);
  assert.deepEqual(found.results.map((item) => item.sessionId), ['s0', 's1', 's2', 's3', 's4']);
  assert.equal(found.truncated, true);
  assert.equal(found.chats, 8);
  assert.equal(found.read, 5);
  // A chat beyond the read limit is still found by its title.
  assert.deepEqual((await search.search('chat 6')).results.map((item) => [item.sessionId, item.where]), [['s6', 'title']]);
});

test('a search stops reading chats when its time is used', async () => {
  let clock = 0;
  const chats = Array.from({length: 6}, (_, i) => ({row: row(`s${i}`, `Chat ${i}`, 1000 - i), events: [user(1, 'needle')]}));
  const search = createChatSearch({titleOf, now: () => clock, limits: {...SEARCH_LIMITS, maxMs: 100},
    list: async () => chats.map((chat) => chat.row),
    inspect: async (id) => { clock += 60; return {events: chats.find((chat) => chat.row.sessionId === id).events}; }});
  const found = await search.search('needle');
  assert.equal(found.read, 2);
  assert.equal(found.truncated, true);
});

test('texts are kept between keystrokes and read again when a chat changes', async () => {
  const chats = [{row: row('a', 'One', 1000), events: [user(1, 'first needle')]}, {row: row('b', 'Two', 900), events: [user(1, 'second needle')]}];
  const me = person(chats);
  await me.search.search('need');
  await me.search.search('needle');
  assert.deepEqual(me.calls.inspect, ['a', 'b']);
  chats[0].row = row('a', 'One', 2000);
  chats[0].events = [user(1, 'first needle'), user(2, 'a newer haystack')];
  assert.equal((await me.search.search('haystack')).results[0].sessionId, 'a');
  assert.deepEqual(me.calls.inspect, ['a', 'b', 'a']);
  // A running chat changes without a new date: it is read every time.
  chats[1].row = row('b', 'Two', 900, {running: true});
  await me.search.search('needle');
  await me.search.search('needle');
  assert.deepEqual(me.calls.inspect.slice(3), ['b', 'b']);
  // A deleted chat leaves the cache and the results.
  chats.shift();
  const after = await me.search.search('needle');
  assert.deepEqual(after.results.map((item) => item.sessionId), ['b']);
  assert.ok(me.search.cachedBytes <= 'second needle'.length);
});

test('the cache of texts is bounded', async () => {
  const chats = Array.from({length: 10}, (_, i) => ({row: row(`s${i}`, `Chat ${i}`, 1000 - i), events: [user(1, 'needle '.repeat(20))]}));
  const search = createChatSearch({titleOf, limits: {...SEARCH_LIMITS, maxCacheBytes: 500},
    list: async () => chats.map((chat) => chat.row), inspect: async (id) => ({events: chats.find((chat) => chat.row.sessionId === id).events})});
  assert.equal((await search.search('needle')).results.length, 10);
  assert.ok(search.cachedBytes <= 500);
});

test('subagent and blank chats are left out, and an abort stops the search', async () => {
  const me = person([
    {row: row('a', 'Mine', 1000), events: [user(1, 'needle')]},
    {row: row('b', 'Child needle', 900, {origin: 'subagent'}), events: [user(1, 'needle')]},
    {row: row('c', 'Empty needle', 800, {blank: true}), events: []},
  ]);
  assert.deepEqual((await me.search.search('needle')).results.map((item) => item.sessionId), ['a']);
  const stop = new AbortController(); stop.abort();
  await assert.rejects(me.search.search('needle', stop.signal));
});

test('a chat that cannot be read is still found by its title', async () => {
  const search = createChatSearch({titleOf, list: async () => [row('a', 'Needle one'), row('b', 'Other')],
    inspect: async (id) => { if (id === 'a') throw new Error('corrupt log'); return {events: [user(1, 'a needle here')]}; }});
  const found = await search.search('needle');
  assert.deepEqual(found.results.map((item) => [item.sessionId, item.where]).sort(), [['a', 'title'], ['b', 'message']]);
  assert.equal(found.truncated, true);
});

test('a person only ever finds their own chats', async () => {
  const ada = person([{row: row('ada-1', 'Budget review'), events: [user(1, 'the salary of grace is confidential')]}]);
  const grace = person([{row: row('grace-1', 'Lunch'), events: [user(1, 'where do we eat')]}]);
  assert.deepEqual((await grace.search.search('salary')).results, []);
  assert.deepEqual((await grace.search.search('budget')).results, []);
  assert.deepEqual(grace.calls.inspect, ['grace-1']);
  assert.deepEqual((await ada.search.search('salary')).results.map((item) => item.sessionId), ['ada-1']);
  // Nothing in a request can point the search at another chat: it takes a
  // query only, and reads only what the person's own list returned.
  assert.deepEqual(ada.calls.inspect, ['ada-1']);
  assert.ok(!JSON.stringify(await grace.search.search('salary budget ada-1')).includes('confidential'));
});

test('the route answers for the dsh it runs in, and refuses a query that is too short', async () => {
  const routes = new Map();
  const mount = (chats) => { const own = new Map(); apply({connection: {fetch: {register: (route) => own.set(route.path, route)}}, on: () => {}, effect: () => {},
    ...withSessionQuery({list: async () => ({items: chats.map((chat) => chat.row)}), inspect: async (id) => ({events: chats.find((chat) => chat.row.sessionId === id).events})})}, {storePath: '/nonexistent/state.json', resumeTurns: false}); return own; };
  routes.set('ada', mount([{row: row('ada-1', 'Budget <b>review</b>'), events: [user(1, 'the <i>salary</i> table'), answer(2, 'Here is the salary table.')]}]));
  routes.set('grace', mount([{row: row('grace-1', 'Lunch'), events: [user(1, 'where do we eat')]}]));
  const get = async (who, q, extra = '') => { const response = await routes.get(who).get('/api/workbench/search').fetch(new Request(`http://localhost/api/workbench/search?q=${encodeURIComponent(q)}${extra}`)); return {status: response.status, ...await response.json()}; };
  const mine = await get('ada', 'Salary');
  assert.equal(mine.status, 200);
  assert.equal(mine.results.length, 1);
  assert.equal(mine.results[0].title, 'Budget <b>review</b>');
  assert.equal(mine.results[0].role, 'assistant');
  assert.deepEqual(hits(mine.results[0].parts), ['salary']);
  // Asking for someone else's chat by id changes nothing: the id is not read.
  assert.deepEqual((await get('grace', 'salary', '&sessionId=ada-1&user=ada')).results, []);
  assert.equal((await get('ada', 's')).status, 400);
  assert.equal((await get('ada', '')).status, 400);
});

test('tag:name words are taken apart from the text of a query', () => {
  assert.deepEqual(splitTags('tag:Work deploy  gate'), {tags: ['work'], text: 'deploy gate'});
  assert.deepEqual(splitTags('fix TAG:#home tag:work tag:work'), {tags: ['home', 'work'], text: 'fix'});
  assert.deepEqual(splitTags('tag: alone'), {tags: [], text: 'tag: alone'});
  assert.deepEqual(splitTags('  '), {tags: [], text: ''});
  assert.throws(() => splitTags(7), /Type what to look for/);
  assert.throws(() => splitTags('tag:a ' + 'x'.repeat(100)), /at most 100/);
});

test('tag:name keeps the search to the chats that carry the tag', async () => {
  const inspected = [];
  const rows = [row('new', 'Deploy the gate', 3000), row('mid', 'Notes', 2000), row('old', 'Deploy notes', 1000), row('sub', 'Tagged sub-agent', 500, {origin: 'subagent'})];
  const texts = {new: [user(1, 'ship the walrus')], mid: [user(1, 'the walrus sleeps')], old: [answer(1, 'no animal here')]};
  const marks = {new: ['work'], mid: ['work', 'home'], old: ['home'], sub: ['work'], gone: ['work']};
  const search = createChatSearch({list: async () => rows, inspect: async (id) => { inspected.push(id); return {events: texts[id]}; }, titleOf, tagsOf: async () => marks});
  // A tag alone lists its chats, newest first, without reading a message.
  const tagged = await search.search('tag:work');
  assert.deepEqual(tagged.results.map((hit) => [hit.sessionId, hit.where, plain(hit.parts)]), [['new', 'tag', '#work'], ['mid', 'tag', '#work #home']]);
  assert.deepEqual(hits(tagged.results[1].parts), ['#work']);
  assert.deepEqual(inspected, []); assert.equal(tagged.query, 'tag:work'); assert.deepEqual(tagged.tags, ['work']);
  // Two tags: both are needed. An unknown tag finds nothing.
  assert.deepEqual((await search.search('tag:work tag:home')).results.map((hit) => hit.sessionId), ['mid']);
  assert.deepEqual((await search.search('tag:nothing')).results, []);
  assert.deepEqual((await search.search('TAG:#Work')).results.map((hit) => hit.sessionId), ['new', 'mid']);
  // A tag with words: the words are looked for in the tagged chats only.
  const found = await search.search('tag:home walrus');
  assert.deepEqual(found.results.map((hit) => [hit.sessionId, hit.where]), [['mid', 'message']]);
  assert.deepEqual(inspected.sort(), ['mid', 'old']); assert.equal(found.query, 'tag:home walrus');
  assert.deepEqual((await search.search('tag:home deploy')).results.map((hit) => [hit.sessionId, hit.where]), [['old', 'title']]);
  // With a tag one letter is enough; without one it is still refused.
  assert.deepEqual((await search.search('tag:home n')).results.map((hit) => hit.sessionId), ['mid', 'old']);
  await assert.rejects(search.search('n'), /at least 2/);
  // Without a tag store, "tag:work" is only a word.
  const plainSearch = createChatSearch({list: async () => rows, inspect: async (id) => ({events: texts[id]}), titleOf});
  assert.deepEqual((await plainSearch.search('tag:work')).results, []);
});

test('a letter that changes length in lower case does not make the rest of the text case sensitive', () => {
  assert.deepEqual(findTerms('İstanbul: the DEPLOY failed', searchTerms('deploy')), [[14, 20]]);
  assert.deepEqual(findTerms('Deploy to İstanbul', searchTerms('İSTANBUL deploy')), [[0, 6], [10, 18]]);
  const found = searchChats({terms: searchTerms('deploy'), chats: [{sessionId: 'a', title: 'Trip', updatedAt: 1, messages: [{role: 'user', seq: 1, time: 1, text: 'İstanbul: the DEPLOY failed'}]}]});
  assert.deepEqual(hits(found.results[0].parts), ['DEPLOY']);
});

test('what is typed is looked for as text, never as a pattern', () => {
  const text = 'cost is $5.00 (a+b)*c [x] ^start end$ a\\b {2} | ? why.not';
  for (const word of ['$5.00', '(a+b)*c', '[x]', '^start', 'end$', 'a\\b', '{2}', '|', '?', '.*', 'why.not', '\\d+']) {
    const ranges = word.length < 2 ? findTerms(text, [word]) : findTerms(text, searchTerms(word));
    if (word === '.*' || word === '\\d+') { assert.equal(ranges, null, `${word} is not a pattern`); continue; }
    assert.equal(ranges.length, 1, word); assert.equal(text.slice(...ranges[0]), word);
  }
  assert.equal(findTerms('whyXnot', searchTerms('why.not')), null);
  assert.deepEqual(splitTags('tag:a.b tag:(x) [y]'), {tags: ['a.b', '(x)'], text: '[y]'});
});

test('a very long chat stays searchable: its newest part, and a message longer than the budget', () => {
  const big = `needle ${'x'.repeat(5000)} haystack`;
  const one = chatMessages([user(1, 'old walrus'), user(2, big)], 1000);
  assert.equal(one.messages.length, 1); assert.equal(one.cut, true); assert.equal(one.bytes, 1000); assert.equal(one.messages[0].text.length, 1000);
  assert.deepEqual(findTerms(one.messages[0].text, ['needle']), [[0, 6]]);
  // 3000 messages: the newest are kept, the count of text stays under the budget.
  const events = Array.from({length: 3000}, (_, i) => (i % 2 ? answer : user)(i + 1, `message ${i + 1} ${'y'.repeat(300)}`));
  const many = chatMessages(events, 100_000);
  assert.equal(many.cut, true); assert.equal(many.bytes <= 100_000, true); assert.equal(many.messages.at(-1).seq, 3000); assert.equal(many.messages.length > 300, true);
  const found = searchChats({terms: searchTerms('message 2999'), chats: [{sessionId: 'a', title: 'Long', updatedAt: 1, messages: many.messages}]});
  assert.equal(found.results.length, 1); assert.equal(found.results[0].seq, 2999);
  // A snippet of a text with no space at all is still short.
  const parts = snippet('z'.repeat(50_000) + 'needle' + 'z'.repeat(50_000), [[50_000, 50_006]]);
  assert.equal(plain(parts).length < 140, true); assert.deepEqual(hits(parts), ['needle']);
});
