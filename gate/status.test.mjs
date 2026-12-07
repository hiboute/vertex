import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readFileSync} from 'node:fs';
import {NOTES_KEPT, SENTRY_REMEMBERED, createStatus, liveOf, liveWords, notesCheck, notesOf, recentOf, recentWords, scrub} from './status.mjs';

test('stored error text never carries a token, a key or a query secret', () => {
  assert.equal(scrub('GET /?token=abcdef1234567890&x=1 failed'), 'GET /?token=…&x=1 failed');
  assert.equal(scrub('auth Bearer abcdefghijklmnop.qrstuv'), 'auth Bearer …');
  assert.equal(scrub('clone with ghp_abcdefghijklmnop1234 failed'), 'clone with ghp_… failed');
  assert.equal(scrub(`id ${'a1'.repeat(32)} gone`), 'id … gone');
  assert.equal(scrub('password=hunter2 rejected'), 'password=… rejected');
  assert.equal(scrub('x'.repeat(2000)).length, 600);
});

test('errors are grouped, counted, kept across a restart and sent to Sentry once per hour', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'vertex-status-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  let clock = Date.parse('2026-11-10T12:00:00Z');
  const sent = [];
  const make = () => createStatus({
    authDir: dir,
    env: {SENTRY_DSN: 'https://publickey@sentry.example/42', LITELLM_BASE_URL: 'http://model.example/v1', LITELLM_API_KEY: 'k'},
    now: () => clock,
    fetchImpl: async (url, init) => {
      if (String(url).includes('/envelope/')) { sent.push({url: String(url), body: init.body}); return {ok: true}; }
      return {ok: true, status: 200, json: async () => ({data: [{id: 'spark', max_input_tokens: 1000}]})};
    },
  });
  const status = make();
  status.report('page', 'TypeError: x is undefined (request 17)', {who: 'alice', detail: '/ · client.js:12'});
  clock += 1000;
  status.report('page', 'TypeError: x is undefined (request 42)', {who: 'bob'});
  status.report('gate', 'proxy failed', {detail: 'GET /api/x'});
  status.agentLine('alice', 'context-sync: skipped: fetch failed');
  status.agentLine('alice', 'just a note');
  status.agentLine('alice', '2026-11-10T12:00:00.000Z Unhandled rejection: ENOSPC');
  const errors = status.errors();
  assert.deepEqual(errors.map((e) => [e.source, e.count]), [['agent', 1], ['gate', 1], ['page', 2]]);
  assert.equal(errors[2].who, 'bob');
  assert.equal(errors[0].message, 'Unhandled rejection: ENOSPC');
  assert.equal(sent.length, 3, 'one Sentry event per group, not per occurrence');
  assert.equal(sent[0].url, 'https://sentry.example/api/42/envelope/');
  clock += 61 * 60 * 1000;
  status.report('gate', 'proxy failed');
  assert.equal(sent.length, 4);

  const snapshot = await status.snapshot({
    gate: {boot: 'b', startedAt: new Date(clock).toISOString(), updating: false},
    scheduler: {capacity: 3, counts: {active: 0, queued: 0, uncertain: 0}},
    dataDir: dir,
    people: [{login: 'alice', role: 'admin', running: true, since: null, dirs: [dir]}],
  });
  assert.equal(snapshot.model.ok, true);
  assert.deepEqual(snapshot.model.models, [{id: 'spark', context: 1000}]);
  assert.ok(snapshot.volume.total > 0);
  assert.equal(snapshot.backup, null, 'no backup has run yet');
  assert.equal(snapshot.people[0].disk, null, 'disk use is measured in the background');
  assert.equal(snapshot.sentry, true);

  await new Promise((resolve) => setTimeout(resolve, 2300));
  assert.deepEqual(make().errors().map((e) => e.source), ['gate', 'agent', 'page']);
});

test('attention lists the errors first seen since this version started, and a failed backup', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'vertex-attention-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  let clock = Date.parse('2026-11-10T12:00:00Z');
  const status = createStatus({authDir: dir, env: {}, now: () => clock, fetchImpl: async () => ({ok: true})});
  status.report('gate', 'old failure', {detail: 'GET /api/old'});
  clock += 60_000;
  const startedAt = new Date(clock).toISOString();
  assert.deepEqual(status.attention(startedAt), []);
  clock += 1000;
  status.report('page', 'TypeError: y is undefined', {who: 'alice', detail: 'client.js:9'});
  status.report('page', 'TypeError: y is undefined', {who: 'alice'});
  status.report('gate', 'old failure');
  const items = status.attention(startedAt);
  assert.equal(items.length, 1);
  assert.match(items[0].id, /^error:/);
  assert.equal(items[0].title, 'New since the last update: TypeError: y is undefined');
  assert.equal(items[0].revision, '2');
  assert.match(items[0].message, /page · @alice · 2 times/);
  assert.match(items[0].fix, /TypeError: y is undefined/);
  await writeFile(join(dir, 'backup.json'), JSON.stringify({at: '2026-11-10T03:00:00Z', ok: false, message: 'repository locked, password=hunter2'}));
  const withBackup = status.attention(startedAt);
  assert.deepEqual(withBackup.map((item) => item.kind), ['harness error', 'backup failed']);
  assert.doesNotMatch(withBackup[1].fix, /hunter2/);
  await writeFile(join(dir, 'backup.json'), JSON.stringify({at: '2026-11-11T03:00:00Z', ok: true}));
  assert.equal(status.attention(startedAt).length, 1);
});

test('the count of reported errors keeps growing when the log is full or cleared', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'status-reported-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const status = createStatus({authDir: dir, env: {}, fetchImpl: async () => ({ok: true})});
  const word = (i) => [...String(i).padStart(3, '0')].map((d) => 'abcdefghij'[d]).join('');
  for (let i = 0; i < 220; i += 1) status.report('gate', `failure in module ${word(i)}`);
  const kept = status.errors().reduce((sum, g) => sum + g.count, 0);
  assert.ok(kept < 220, 'the log holds a capped number of groups');
  assert.equal(status.reported(), 220);
  status.report('gate', `failure in module ${word(219)}`);
  assert.equal(status.reported(), 221);
});

test('a secret in an environment pair or in JSON is cut, and ordinary text is kept', () => {
  assert.equal(scrub('spawn failed: GITHUB_TOKEN=abc123def OPENAI_API_KEY=zz99 DB_PASSWORD=hunter2 x'), 'spawn failed: GITHUB_TOKEN=… OPENAI_API_KEY=… DB_PASSWORD=… x');
  assert.equal(scrub('API_KEY=zz99 apikey=zz98 client_secret=zz97'), 'API_KEY=… apikey=… client_secret=…');
  assert.equal(scrub('request {"api_key": "zz99", "model":"spark","password":"hunter2","refresh_token" : "r1"} refused'), 'request {"api_key": "…", "model":"spark","password":"…","refresh_token" : "…"} refused');
  assert.equal(scrub('headers {"Authorization":"Basic dXNlcjpwYXNz"}'), 'headers {"Authorization":"…"}');
  // What says what went wrong stays readable.
  for (const text of ['exit_code=1 after 3 tries', 'Unexpected token } in JSON at position 4', '{"code":"ENOENT","tokens":12,"max_tokens":"8000"}', 'monkey=banana', 'the token: was refused']) assert.equal(scrub(text), text);
});

test('attention takes the start of the gate as a time in milliseconds too', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'vertex-attention-ms-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  let clock = Date.parse('2026-11-10T12:00:00Z');
  const status = createStatus({authDir: dir, env: {}, now: () => clock, fetchImpl: async () => ({ok: true})});
  status.report('gate', 'old failure');
  clock += 60_000;
  const startedAt = clock;
  clock += 1000;
  status.report('gate', 'new failure');
  // The harness as an MCP server (gate.mjs) asks with the number, the Inbox with the text.
  assert.deepEqual(status.attention(startedAt).map((item) => item.title), ['New since the last update: new failure']);
  assert.deepEqual(status.attention(new Date(startedAt).toISOString()).map((item) => item.title), ['New since the last update: new failure']);
  assert.deepEqual(status.attention('not a time'), []);
});

test('what is remembered for the Sentry rate limit stays bounded, whatever the number of different errors', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'vertex-status-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  let clock = Date.parse('2026-11-10T12:00:00Z');
  const sent = [];
  const status = createStatus({authDir: dir, env: {SENTRY_DSN: 'https://publickey@sentry.example/42'}, now: () => clock,
    fetchImpl: async (url, init) => { sent.push(JSON.parse(init.body.split('\n')[2]).message.formatted); return {ok: true}; }});
  const word = (i) => `failure ${[...String(i)].map((d) => 'abcdefghij'[d]).join('')}`;
  // A storm of different errors within one hour: Sentry gets a bounded number of them.
  for (let i = 0; i < SENTRY_REMEMBERED + 300; i += 1) { status.report('gate', word(i)); clock += 100; }
  assert.equal(sent.length, SENTRY_REMEMBERED);
  assert.equal(status.sentryRemembered(), SENTRY_REMEMBERED);
  // One of them again within the hour: still held back.
  status.report('gate', word(0));
  assert.equal(sent.length, SENTRY_REMEMBERED);
  // An hour later the old entries are forgotten: a new error is sent, and an old one is sent again.
  clock += 61 * 60 * 1000;
  status.report('gate', 'something new');
  assert.equal(status.sentryRemembered(), 1);
  status.report('gate', word(0));
  assert.deepEqual(sent.slice(-2), ['something new', word(0)]);
  assert.equal(status.sentryRemembered(), 2);
});

test('what the shared redaction knows is cut from stored error text too', () => {
  assert.equal(scrub('mysql --password hunter2 failed'), 'mysql --password … failed');
  assert.equal(scrub('mysql --password=hunter2 failed'), 'mysql --password=… failed');
  assert.equal(scrub('config:\n  password: hunter2\n  port: 1'), 'config: password: … port: 1');
  assert.equal(scrub('header Authorization: Basic dXNlcjpodW50ZXIy sent'), 'header Authorization: Basic … sent');
  assert.equal(scrub('slack xoxb-1234567890-abcdefABCDEF npm npm_abcdefghijklmnopqrstuvwxyz0123456789 aws AKIAABCDEFGHIJKLMNOP'), 'slack … npm … aws …');
  assert.equal(scrub('connect postgres://ada:hunter2@db:5432/app refused'), 'connect postgres://ada:…@db:5432/app refused');
  assert.equal(scrub('key -----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmU\n-----END OPENSSH PRIVATE KEY----- read'), 'key … read');
  const once = scrub('GITHUB_TOKEN=abc123def --token=zz99 password: x');
  assert.equal(scrub(once), once);
});

test('what is live: the latest entry of the release notes of the image, and since when the gate runs', async (t) => {
  const notes = [{id: '2026-11-12-b', date: '2026-11-12', title: 'Fixes after round 10', items: ['one']}, {id: '2026-11-12-a', date: '2026-11-12', title: 'Round 10'}];
  assert.deepEqual(liveOf(notes), {id: '2026-11-12-b', title: 'Fixes after round 10', date: '2026-11-12'});
  // No list, an empty one, or entries without an id: nothing is said to be live.
  for (const none of [null, undefined, 'x', [], [null, {title: 'no id'}, {id: '  '}]]) assert.equal(liveOf(none), null);
  assert.deepEqual(liveOf([null, {id: 7}]), {id: '7', title: '', date: ''});
  assert.equal(liveOf([{id: 'x'.repeat(500), title: 'y'.repeat(500), date: 'z'.repeat(500)}]).title.length, 120);
  // The gate hands over its own copy of the list, where each id was made a text: an entry that had no id
  // reads "undefined" there (gate.mjs, CHANGES). It is still an entry without an id, never "entry undefined".
  const asGateKeeps = (list) => list.map((c) => ({id: String(c.id), date: String(c.date ?? ''), title: String(c.title ?? '').slice(0, 120)}));
  assert.equal(liveOf(asGateKeeps([{title: 'no id'}, {id: null, title: 'null id'}])), null);
  assert.deepEqual(liveOf(asGateKeeps([{title: 'no id'}, {id: 'b', title: 'B', date: '2026-11-12'}])), {id: 'b', title: 'B', date: '2026-11-12'});
  // The release notes of this repository have one: the Status page of a running image can name it.
  const real = JSON.parse(readFileSync(new URL('../changes.json', import.meta.url), 'utf8'));
  assert.deepEqual(liveOf(real), {id: real[0].id, title: real[0].title.slice(0, 120), date: real[0].date});

  // The state the page reads carries it as it was given.
  const dir = await mkdtemp(join(tmpdir(), 'vertex-live-'));
  t.after(() => rm(dir, {recursive: true, force: true, maxRetries: 5}));
  const status = createStatus({authDir: dir, env: {}, fetchImpl: async () => ({ok: true})});
  const gate = {boot: 'b', startedAt: '2026-11-12T02:47:10.000Z', updating: false, live: liveOf(notes)};
  assert.deepEqual((await status.snapshot({gate, scheduler: null, dataDir: dir, people: []})).gate, gate);

  // The line of the page, in plain words.
  const when = (t) => `<${t.slice(0, 16)}>`;
  assert.equal(liveWords(gate, when), 'Live: Fixes after round 10 (2026-11-12, entry 2026-11-12-b of the release notes). The gate runs since <2026-11-12T02:47>.');
  assert.equal(liveWords({...gate, live: null}, when), 'Live: the release notes of this image could not be read. The gate runs since <2026-11-12T02:47>.');
  assert.equal(liveWords({live: {id: 'only-id', title: '', date: ''}, startedAt: 'never'}, when), 'Live: only-id (entry only-id of the release notes).');
  assert.equal(liveWords(undefined), 'Live: the release notes of this image could not be read.');
  assert.ok(!liveWords(gate).includes(String.fromCharCode(0x2014)));
});

test('the release notes with a bad entry: the good entries are kept, and the bad one is named by its place in the file', () => {
  const entry = (n) => ({id: `e${n}`, date: '2026-11-12', title: `Entry ${n}`, items: [`item ${n}`]});
  const read = (list) => notesOf(() => (typeof list === 'string' ? list : JSON.stringify(list)));
  // Every entry is one: the first ones are kept as they were, each field a text.
  const fine = read([entry(1), entry(2)]);
  assert.deepEqual(fine, {changes: [{id: 'e1', date: '2026-11-12', title: 'Entry 1', items: ['item 1']}, {id: 'e2', date: '2026-11-12', title: 'Entry 2', items: ['item 2']}], entries: 2, bad: [], odd: [], error: null});
  assert.deepEqual(notesCheck(fine), {state: 'ok', says: 'The release notes (changes.json) hold 2 entries, and each one can be read.'});

  // One of each kind of bad entry, between good ones: none of them empties the list.
  const mixed = read([entry(1), null, entry(3), 'text', 7, [entry(6)], {date: '2026-11-01', title: 'No id', items: []}, {id: 'e8', title: 'No items'}, {id: 'e9', items: 'not a list'}, {id: '  ', items: []}, entry(11)]);
  assert.deepEqual(mixed.changes.map((c) => c.id), ['e1', 'e3', 'e11']);
  assert.equal(mixed.entries, 11);
  assert.deepEqual(mixed.bad, [
    {place: 2, why: 'is null'}, {place: 4, why: 'is a text, not an entry'}, {place: 5, why: 'is a number, not an entry'}, {place: 6, why: 'is a list, not an entry'},
    {place: 7, why: 'has no id'}, {place: 8, why: 'has no list of items'}, {place: 9, why: 'has no list of items'}, {place: 10, why: 'has no id'},
  ]);
  // The self-test names the bad ones by their place.
  const one = notesCheck(read([entry(1), entry(2), null, entry(4)]));
  assert.deepEqual([one.state, one.says], ['warn', 'The release notes (changes.json) hold 4 entries, counted from the top of the file. One is left out: entry 3 is null. The other 3 entries are kept.']);
  assert.match(one.todo, /^Correct changes\.json in the repository and merge/);
  const many = notesCheck(mixed);
  assert.equal(many.state, 'warn');
  assert.equal(many.says, 'The release notes (changes.json) hold 11 entries, counted from the top of the file. 8 are left out: entry 2 is null; entry 4 is a text, not an entry; entry 5 is a number, not an entry; entry 6 is a list, not an entry; entry 7 has no id; and 3 more. The other 3 entries are kept.');
  assert.equal(notesCheck(read([null, entry(2)])).says, 'The release notes (changes.json) hold 2 entries, counted from the top of the file. One is left out: entry 1 is null. The other entry is kept. Entry 1 is the newest, the one of this image: until it can be read, the Status page says that what is live is not known.');

  // Only the first good ones are kept for the account page, each cut; a bad entry further down is still named.
  const long = read([null, ...Array.from({length: 9}, (_, i) => entry(i + 2)), 5, {id: 77, title: 't'.repeat(500), items: Array.from({length: 20}, () => 'i'.repeat(500))}]);
  assert.deepEqual([long.changes.length, long.changes[0].id, long.entries], [NOTES_KEPT, 'e2', 12]);
  assert.deepEqual(long.bad.map((b) => b.place), [1, 11]);
  const cut = read([{id: 77, title: 't'.repeat(500), items: Array.from({length: 20}, () => 'i'.repeat(500))}]).changes[0];
  assert.deepEqual([cut.id, cut.date, cut.title.length, cut.items.length, cut.items[0].length], ['77', '', 120, 8, 400]);

  // The file as a whole cannot be read: nothing is kept, and the check fails with the reason.
  for (const [given, error] of [['{not json', 'the file is not JSON'], ['{"id":"a"}', 'the file is not a list of entries'], ['null', 'the file is not a list of entries'], ['"text"', 'the file is not a list of entries']]) {
    const none = read(given);
    assert.deepEqual(none, {changes: [], entries: 0, bad: [], odd: [], error});
    assert.deepEqual([notesCheck(none).state, notesCheck(none).says.startsWith(`The release notes (changes.json) could not be read: ${error}.`)], ['fail', true]);
  }
  const gone = notesOf(() => { throw Object.assign(new Error('ENOENT: no such file'), {code: 'ENOENT'}); });
  assert.deepEqual([gone.error, gone.changes], ['the file is not in the image', []]);
  assert.equal(notesCheck(null).state, 'fail');
  // An empty list is a list, and the file could be read.
  assert.deepEqual([read([]).error, read([]).entries], [null, 0]);
  for (const out of [one, many, notesCheck(read('x')), notesCheck(fine)]) assert.ok(!JSON.stringify(out).includes('\u2014'));

  // The release notes of this repository: every entry is one.
  const real = notesOf(() => readFileSync(new URL('../changes.json', import.meta.url), 'utf8'));
  assert.deepEqual([real.error, real.bad, real.changes.length], [null, [], NOTES_KEPT]);
});

test('the release notes where no entry can be read: the check fails and says that nothing is kept, not that "the other 0 entries are kept"', () => {
  const read = (list) => notesOf(() => JSON.stringify(list));
  const none = read([null, {title: 'no id', items: []}]);
  assert.deepEqual([none.changes, none.entries, none.bad.length, liveOf(none.changes)], [[], 2, 2, null]);
  const check = notesCheck(none);
  // People see no "what changed" and Status cannot say what is live, as with a file that cannot be read: that is a failure.
  assert.equal(check.state, 'fail');
  assert.equal(check.says, 'The release notes (changes.json) hold 2 entries, counted from the top of the file. 2 are left out: entry 1 is null; entry 2 has no id. No entry is kept: people see no "what changed", and the Status page cannot say what is live.');
  assert.match(check.todo, /^Correct changes\.json in the repository and merge/);
  assert.equal(notesCheck(read([7])).says, 'The release notes (changes.json) hold 1 entry, counted from the top of the file. One is left out: entry 1 is a number, not an entry. No entry is kept: people see no "what changed", and the Status page cannot say what is live.');
  // One good entry is enough for a warning.
  assert.equal(notesCheck(read([7, {id: 'a', items: []}])).state, 'warn');
});

test('the newest entry of the release notes cannot be read: Status says that what is live is not known, and names no older release', () => {
  const entry = (n) => ({id: `e${n}`, date: '2026-11-12', title: `Entry ${n}`, items: [`item ${n}`]});
  const read = (list) => notesOf(() => (typeof list === 'string' ? list : JSON.stringify(list)));
  const when = (t) => `<${t.slice(0, 16)}>`;
  const words = (notes) => liveWords({startedAt: '2026-11-12T02:47:10.000Z', live: liveOf(notes.changes, notes)}, when);
  // Entry 1 is the one of this image. The older entries are still shown to people, and none is said to be live.
  for (const [first, why] of [[null, 'is null'], [{title: 'No id', items: []}, 'has no id'], [{id: 'e1', title: 'No items'}, 'has no list of items'], ['text', 'is a text, not an entry']]) {
    const notes = read([first, entry(2), entry(3)]);
    assert.deepEqual(notes.changes.map((c) => c.id), ['e2', 'e3']);
    assert.deepEqual(liveOf(notes.changes, notes), {id: '', title: '', date: '', unknown: 'newest', why: `entry 1 ${why}`});
    const line = words(notes);
    assert.equal(line, `Live: not known. The newest entry of the release notes cannot be read (entry 1 ${why}), so no release is named as live. The gate runs since <2026-11-12T02:47>.`);
    assert.ok(!/Entry 2|e2|e3/.test(line));
    // The self-test says it too, in the line that names the entry.
    const check = notesCheck(notes);
    assert.equal(check.state, 'warn');
    assert.ok(check.says.endsWith('The other 2 entries are kept. Entry 1 is the newest, the one of this image: until it can be read, the Status page says that what is live is not known.'), check.says);
  }
  // A bad entry further down changes nothing: the newest one is read, and it is the one that is live.
  const lower = read([entry(1), null, entry(3)]);
  assert.deepEqual(liveOf(lower.changes, lower), {id: 'e1', title: 'Entry 1', date: '2026-11-12'});
  assert.ok(!notesCheck(lower).says.includes('newest'));
  const fine = read([entry(1), entry(2)]);
  assert.equal(words(fine), 'Live: Entry 1 (2026-11-12, entry e1 of the release notes). The gate runs since <2026-11-12T02:47>.');

  // An empty list: "no release notes", on Status and in the self-test, where it is not fine.
  const empty = read([]);
  assert.deepEqual(liveOf(empty.changes, empty), {id: '', title: '', date: '', unknown: 'none'});
  assert.equal(words(empty), 'Live: not known. This image has no release notes (changes.json is an empty list). The gate runs since <2026-11-12T02:47>.');
  const check = notesCheck(empty);
  assert.deepEqual([check.state, check.says], ['fail', 'The release notes (changes.json) are an empty list: this image has no release notes. People see no "what changed", and the Status page cannot say what is live.']);
  assert.match(check.todo, /^Write the entry of this release at the top of changes\.json/);

  // No entry can be read, or the file cannot: as before, with the reason of each.
  const none = read([null, 7]);
  assert.equal(words(none), 'Live: not known. The newest entry of the release notes cannot be read (entry 1 is null), so no release is named as live. The gate runs since <2026-11-12T02:47>.');
  const broken = read('{not json');
  assert.equal(liveOf(broken.changes, broken), null);
  assert.equal(words(broken), 'Live: the release notes of this image could not be read. The gate runs since <2026-11-12T02:47>.');
  // Notes that are no notes change nothing, and a line of the page from an older gate still reads.
  assert.deepEqual(liveOf([entry(1)], 'x'), {id: 'e1', title: 'Entry 1', date: '2026-11-12'});
  assert.equal(liveWords({live: {id: '', unknown: 'newest'}}), 'Live: not known. The newest entry of the release notes cannot be read, so no release is named as live.');
  for (const line of [words(none), words(empty), check.says, check.todo]) assert.ok(!line.includes(String.fromCharCode(0x2014)));
  // The release notes of this repository: the newest entry is the one named.
  const real = notesOf(() => readFileSync(new URL('../changes.json', import.meta.url), 'utf8'));
  assert.equal(liveOf(real.changes, real).id, real.changes[0].id);
  // The gate gives the Status page what it found in the file, not the kept list alone.
  assert.match(readFileSync(new URL('../gate.mjs', import.meta.url), 'utf8'), /live: liveOf\(CHANGES, NOTES\)/);
});

test('the newest entry is the live one whatever its id reads: an id that is the text "null" or "undefined" does not make an older release live', () => {
  const entry = (n) => ({id: `e${n}`, date: '2026-11-12', title: `Entry ${n}`, items: [`item ${n}`]});
  const read = (list) => notesOf(() => JSON.stringify(list));
  for (const id of ['null', 'undefined', ' null ']) {
    // The self-test finds nothing wrong with the entry (it has an id and a list of items), so Status must not disagree.
    const notes = read([{id, date: '2026-11-13', title: 'The newest', items: ['one']}, entry(2)]);
    assert.equal(notesCheck(notes).state, 'ok');
    assert.equal(notes.changes[0].title, 'The newest');
    assert.deepEqual(liveOf(notes.changes, notes), {id, title: 'The newest', date: '2026-11-13'});
    const line = liveWords({live: liveOf(notes.changes, notes)});
    assert.equal(line, `Live: The newest (2026-11-13, entry ${id} of the release notes).`);
    // Alone in the file, it is still read: not "could not be read".
    const alone = read([{id, title: 'Only one', items: []}]);
    assert.deepEqual(liveOf(alone.changes, alone), {id, title: 'Only one', date: ''});
  }
  // Without what `notesOf` found (an older caller), a list whose ids were made texts keeps its rule.
  assert.deepEqual(liveOf([{id: 'undefined', title: 'x'}, {id: 'e2', title: 'Entry 2', date: 'd'}]), {id: 'e2', title: 'Entry 2', date: 'd'});
});

test('Status: the last five readable entries of the release notes, not only the live one', async (t) => {
  const entry = (n, more = {}) => ({id: `e${n}`, date: `2026-11-${String(20 - n).padStart(2, '0')}`, title: `Entry ${n}`, items: ['one'], ...more});
  const of = (list) => { const notes = notesOf(() => JSON.stringify(list)); return recentOf(notes.changes, notes); };
  const seven = of([1, 2, 3, 4, 5, 6, 7].map((n) => entry(n)));
  assert.equal(NOTES_KEPT, 5);
  assert.deepEqual(seven, [
    {id: 'e1', title: 'Entry 1', date: '2026-11-19', live: true},
    {id: 'e2', title: 'Entry 2', date: '2026-11-18'},
    {id: 'e3', title: 'Entry 3', date: '2026-11-17'},
    {id: 'e4', title: 'Entry 4', date: '2026-11-16'},
    {id: 'e5', title: 'Entry 5', date: '2026-11-15'},
  ]);
  assert.ok(seven.every((e) => !('items' in e)), 'id, title and date only');
  // An entry that cannot be read is left out, and the next readable ones fill the five.
  assert.deepEqual(of([entry(1), null, entry(3), 'x', entry(5), {title: 'no id'}, entry(7), entry(8), entry(9)]).map((e) => e.id), ['e1', 'e3', 'e5', 'e7', 'e8']);
  // The newest cannot be read: the older ones are listed, and none is named as live (as `liveOf` says).
  const badFirst = of([null, entry(2), entry(3)]);
  assert.deepEqual(badFirst, [{id: 'e2', title: 'Entry 2', date: '2026-11-18'}, {id: 'e3', title: 'Entry 3', date: '2026-11-17'}]);
  // Two entries with the id of the live one: both are listed, and the newest alone is marked (one release is live).
  assert.deepEqual(of([entry(1), entry(1, {title: 'Twice'})]).map((e) => e.live), [true, undefined]);
  // Nothing readable, an empty list, a file that is no JSON: an empty list, never a throw.
  for (const text of ['[]', '[null, 3]', '{', '"x"']) { const notes = notesOf(() => text); assert.deepEqual(recentOf(notes.changes, notes), []); }
  for (const none of [null, undefined, 'x', {}, [null, [], 'x', {title: 'no id'}]]) assert.deepEqual(recentOf(none), []);
  // Each text is bounded as the live one is.
  const long = recentOf([{id: 'x'.repeat(500), title: 'y'.repeat(500), date: 'z'.repeat(500), items: []}])[0];
  assert.deepEqual([long.id.length, long.title.length, long.date.length], [120, 120, 40]);
  // Without what `notesOf` found, the older rule of `liveOf` holds: the first entry with an id is live.
  assert.deepEqual(recentOf([{id: 'a', title: 'A', date: 'd'}, {id: 'b'}]), [{id: 'a', title: 'A', date: 'd', live: true}, {id: 'b', title: '', date: ''}]);

  // The words of the page.
  assert.deepEqual(recentWords({recent: seven}), {head: 'The last 5 entries of the release notes that can be read, the newest first:', rows: [
    '2026-11-19: Entry 1 (entry e1), live', '2026-11-18: Entry 2 (entry e2)', '2026-11-17: Entry 3 (entry e3)', '2026-11-16: Entry 4 (entry e4)', '2026-11-15: Entry 5 (entry e5)']});
  assert.deepEqual(recentWords({recent: [{id: 'only', title: '', date: ''}]}), {head: 'The release notes of this image hold one entry that can be read:', rows: ['only (entry only)']});
  for (const none of [undefined, null, {}, {recent: null}, {recent: 'x'}, {recent: []}, {recent: [null, 3, {title: 'no id'}]}]) assert.deepEqual(recentWords(none), {head: '', rows: []});
  assert.equal(recentWords({recent: Array.from({length: 9}, (_, n) => ({id: `i${n}`}))}).rows.length, 5);
  assert.ok(!JSON.stringify(recentWords({recent: seven})).includes(String.fromCharCode(0x2014)));

  // The state the page and `/__harness/api/status` read carries the list as it was given, and the gate gives it.
  const dir = await mkdtemp(join(tmpdir(), 'vertex-recent-'));
  t.after(() => rm(dir, {recursive: true, force: true, maxRetries: 5}));
  const status = createStatus({authDir: dir, env: {}, fetchImpl: async () => ({ok: true})});
  const gate = {boot: 'b', startedAt: '2026-11-12T02:47:10.000Z', updating: false, live: {id: 'e1', title: 'Entry 1', date: '2026-11-19'}, recent: seven};
  assert.deepEqual((await status.snapshot({gate, scheduler: null, dataDir: dir, people: []})).gate.recent, seven);
  assert.match(readFileSync(new URL('../gate.mjs', import.meta.url), 'utf8'), /live: liveOf\(CHANGES, NOTES\), recent: recentOf\(CHANGES, NOTES\)/);
  // The release notes of this repository: the live one first, five at most.
  const real = notesOf(() => readFileSync(new URL('../changes.json', import.meta.url), 'utf8'));
  const mine = recentOf(real.changes, real);
  assert.equal(mine.length, Math.min(5, real.entries - real.bad.length));
  assert.deepEqual([mine[0].id, mine[0].live], [real.changes[0].id, true]);
});
