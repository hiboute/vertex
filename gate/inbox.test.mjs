import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm, stat, writeFile} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {INBOX_DAYS, INBOX_FILTERS, INBOX_MAX, createInbox, dayLabel, inboxPage, linkOf} from './inbox.mjs';

const DAY = 86_400_000;

test('the inbox keeps what a person was told, newest first, per person, across a restart', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5}));
  const file = join(root, 'auth', 'inbox.json');
  let clock = Date.parse('2026-11-11T10:00:00Z');
  const make = () => createInbox({storagePath: file, now: () => clock});
  const inbox = make();
  assert.deepEqual(inbox.list('1'), []);
  const first = inbox.add('1', 'ada', {kind: 'approval', title: 'Approval needed: bash', body: 'npm publish', tag: 'approval:s1:c2', sessionId: 's1'});
  assert.deepEqual({...first, id: null}, {id: null, kind: 'approval', title: 'Approval needed: bash', body: 'npm publish', at: '2026-11-11T10:00:00.000Z', link: '/#vx-open=s1', read: false});
  clock += 60_000;
  inbox.add('1', 'ada', {kind: 'mission_done', title: 'Mission done', body: 'Nightly', tag: 'run:r1', panel: 'missions'});
  inbox.add('2', 'bob', {kind: 'weekly', title: 'Your week on the harness', body: '5 chats', tag: 'weekly:2026-11-09', panel: 'workbench'});
  inbox.add('constructor', 'constructor', {kind: 'budget', title: 'You used 80% of your tokens for today', body: '800 of 1,000 tokens.', tag: 'limit:80'});
  assert.deepEqual(inbox.list('1').map((entry) => [entry.title, entry.link, entry.read]), [['Mission done', '/#vx-panel=missions', false], ['Approval needed: bash', '/#vx-open=s1', false]]);
  assert.deepEqual(inbox.list('2').map((entry) => entry.link), ['/#vx-panel=workbench']);
  assert.deepEqual(inbox.list('constructor').map((entry) => entry.link), ['/'], 'nothing to open: the app itself');
  assert.deepEqual(inbox.list('toString'), []);
  assert.deepEqual(inbox.unread('1'), [{kind: 'approval', tag: 'approval:s1:c2'}, {kind: 'mission_done', tag: 'run:r1'}]);

  // Read: one by its id, one by what its notice was, and never someone else's.
  assert.equal(inbox.read('2', {id: first.id}), 0);
  assert.equal(inbox.read('1', {id: first.id}), 1);
  assert.equal(inbox.read('1', {id: first.id}), 0, 'already read');
  assert.equal(inbox.read('1', {kind: 'mission_done', tag: 'run:nope'}), 0);
  assert.equal(inbox.read('1', {}), 0);
  assert.equal(inbox.read('1'), 0);
  assert.deepEqual(inbox.unread('1'), [{kind: 'mission_done', tag: 'run:r1'}]);
  assert.equal(inbox.read('1', {kind: 'mission_done', tag: 'run:r1'}), 1);
  assert.deepEqual(inbox.unread('1'), []);
  assert.equal(inbox.unread('2').length, 1);
  // "Was this told already" is answered for read and unread alike, and only for the person asked about.
  assert.deepEqual([inbox.has('1', {kind: 'mission_done', tag: 'run:r1'}), inbox.has('2', {kind: 'weekly', tag: 'weekly:2026-11-09'})], [true, true]);
  assert.deepEqual([inbox.has('2', {kind: 'mission_done', tag: 'run:r1'}), inbox.has('1', {kind: 'answer', tag: 'run:r1'}), inbox.has('1', {kind: 'mission_done', tag: ''}), inbox.has('1'), inbox.has('toString', {kind: 'weekly', tag: 'x'})], [false, false, false, false, false]);

  // On the volume: whole, for its owner only, and what a restart reads back.
  await inbox.idle();
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.deepEqual(await readdir(join(root, 'auth')), ['inbox.json'], 'no temporary file is left');
  const again = make();
  assert.deepEqual(again.list('1'), inbox.list('1'));
  assert.deepEqual(again.list('1').map((entry) => entry.read), [true, true]);
  assert.equal(again.readAll('2'), 1);
  assert.equal(again.readAll('2'), 0);
  await again.idle();
  assert.deepEqual(make().unread('2'), []);
});

test('the inbox is bounded in count and in age, and the same thing told again takes its earlier place', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5}));
  const file = join(root, 'inbox.json');
  let clock = Date.parse('2026-11-01T00:00:00Z');
  const inbox = createInbox({storagePath: file, now: () => clock});
  assert.deepEqual([INBOX_MAX, INBOX_DAYS], [50, 14]);
  for (let i = 0; i < 60; i++) { clock += 1000; inbox.add('1', 'ada', {kind: 'answer', title: 'Answer ready', body: `Chat ${i}`, tag: `turn:s${i}`, sessionId: `s${i}`}); }
  assert.equal(inbox.list('1').length, 50);
  assert.deepEqual([inbox.list('1')[0].body, inbox.list('1').at(-1).body], ['Chat 59', 'Chat 10']);

  // Told again: one entry, at the top, unread again.
  const top = inbox.list('1')[0];
  inbox.read('1', {id: inbox.list('1').at(-1).id});
  clock += 1000;
  inbox.add('1', 'ada', {kind: 'answer', title: 'Answer ready', body: 'Chat 10, again', tag: 'turn:s10', sessionId: 's10'});
  assert.equal(inbox.list('1').length, 50);
  assert.deepEqual([inbox.list('1')[0].body, inbox.list('1')[0].read, inbox.list('1')[1].id], ['Chat 10, again', false, top.id]);
  // The same tag under another kind is another thing; without a tag nothing is taken for the same.
  inbox.add('2', 'bob', {kind: 'mission_waiting', title: 'A mission waits for you', tag: 'run:r1'});
  inbox.add('2', 'bob', {kind: 'mission_done', title: 'Mission done', tag: 'run:r1'});
  inbox.add('2', 'bob', {kind: 'upkeep', title: 'One'});
  inbox.add('2', 'bob', {kind: 'upkeep', title: 'Two'});
  assert.equal(inbox.list('2').length, 4);

  // Fourteen days: older entries are gone, from the page and from the file.
  clock = Date.parse('2026-11-01T00:00:30Z') + 14 * DAY;
  assert.deepEqual(inbox.list('1').length, 31);
  clock += 14 * DAY;
  assert.deepEqual([inbox.list('1'), inbox.unread('2')], [[], []]);
  await inbox.idle();
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), {version: 1, people: {}});

  // A file that cannot be read starts again, and says so.
  await writeFile(file, 'not json');
  const logged = [];
  assert.deepEqual(createInbox({storagePath: file, log: (line) => logged.push(line)}).list('1'), []);
  assert.match(logged.join('\n'), /could not be read/);
  await writeFile(file, JSON.stringify({version: 1, people: {1: {items: 'nope'}, 2: {items: [null, {id: 7}, {id: 'ok', kind: 'answer', tag: 't', title: 'Kept', body: '', at: new Date(clock).toISOString()}]}}}));
  const odd = createInbox({storagePath: file, now: () => clock});
  assert.deepEqual([odd.list('1'), odd.list('2').map((entry) => entry.title)], [[], ['Kept']]);
  assert.throws(() => createInbox({}), /storagePath/);
  await odd.idle();
});

test('an entry holds no secret: the texts are redacted and cut, and only what a page needs is kept', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5}));
  const file = join(root, 'inbox.json');
  const inbox = createInbox({storagePath: file});
  const entry = inbox.add('1', 'ada', {
    kind: 'approval', title: 'Approval needed:\n bash   GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789', body: `curl --password hunter2secret9 https://example.com ${'x'.repeat(400)}`, tag: 'approval:s1:c1',
    sessionId: 's1', panel: 'missions', badge: 4, endpoint: 'https://fcm.googleapis.com/send/abc', p256dh: 'KEY', auth: 'AUTH', secret: 'whsec_123',
  });
  assert.doesNotMatch(JSON.stringify(entry), /ghp_|hunter2secret9/);
  assert.match(entry.title, /^Approval needed: bash GITHUB_TOKEN=/);
  assert.ok(entry.body.length <= 300 && entry.body.endsWith('…'));
  await inbox.idle();
  const text = await readFile(file, 'utf8'), kept = JSON.parse(text).people[1];
  assert.doesNotMatch(text, /ghp_|hunter2secret9|fcm\.googleapis|whsec_|KEY|AUTH/);
  assert.deepEqual(Object.keys(kept), ['login', 'items']);
  assert.deepEqual(Object.keys(kept.items[0]).sort(), ['at', 'body', 'id', 'kind', 'panel', 'sessionId', 'tag', 'title']);

  // What it is about is an id of ours or nothing: never an address someone wrote.
  const sly = inbox.add('1', 'ada', {kind: 'answer', title: 'x', tag: 't', sessionId: 'a b"><script>', panel: '//evil.example'});
  assert.equal(sly.link, '/');
  assert.equal(linkOf({sessionId: 'javascript:alert(1)//'}), '/');
  assert.equal(linkOf({panel: 'Missions/../x'}), '/');
  assert.equal(linkOf({sessionId: 's1:c.2-x'}), '/#vx-open=s1%3Ac.2-x');
  assert.equal(linkOf(null), '/');
  await inbox.idle();
});

test('the page lists each entry with its title, text, time, link and state, and escapes what it shows', () => {
  const items = [
    {id: 'b', kind: 'question', title: 'Question: <img src=x onerror=alert(1)>', body: 'Which "one" & why?', at: '2026-11-11T10:05:00.000Z', link: '/#vx-open=s2', read: false},
    {id: 'a', kind: 'mission_done', title: 'Mission done', body: '', at: '2026-11-10T08:00:00.000Z', link: '/#vx-panel=missions', read: true},
  ];
  const html = inboxPage({items});
  assert.match(html, /<title>Notifications · Vertex Harness<\/title>/);
  assert.match(html, /<li class="unread" data-id="b"><a href="\/#vx-open=s2">/);
  assert.match(html, /<li class="read" data-id="a"><a href="\/#vx-panel=missions">/);
  assert.match(html, /Question: &lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /Which &quot;one&quot; &amp; why\?/);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /<time datetime="2026-11-11T10:05:00.000Z">2026-11-11 10:05 UTC<\/time>/);
  assert.match(html, /<span class="state">Unread<\/span>/);
  assert.match(html, /<span class="state">Read<\/span>/);
  assert.match(html, /<button id="all"[^>]*>Mark all read<\/button>/);
  assert.doesNotMatch(html, /<button id="all"[^>]* hidden>/);
  assert.match(html, /1 unread\./);
  assert.match(html, /<a href="\/">Back to the harness<\/a>/);
  assert.doesNotMatch(html, /\u2014/);
  const script = /<script>([\s\S]+)<\/script>/.exec(html)[1];
  assert.doesNotThrow(() => new Function(script));

  const empty = inboxPage({items: []});
  assert.match(empty, /Nothing yet\./);
  assert.match(empty, /<button id="all"[^>]* hidden>/);
  assert.doesNotMatch(inboxPage({items: [items[1]]}), /\d unread\./);
});

test('the account page links to the inbox', () => {
  const client = readFileSync(new URL('../harness-account/client.js', import.meta.url), 'utf8');
  assert.match(client, /location\.href = '\/__harness\/inbox'/);
  assert.match(client, /notifications: 'Notifications'/);
  assert.match(client, /fetch\('\/__harness\/api\/inbox'/);
  assert.doesNotMatch(client, /\u2014/);
});

test('an old unread entry stays unread and leaves the count for the icon after a day', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'inbox-day-'));
  let at = Date.parse('2026-11-11T08:00:00Z');
  const inbox = createInbox({storagePath: join(dir, 'inbox.json'), now: () => at});
  inbox.add('1', 'ada', {kind: 'done', tag: 's1', title: 'Done', body: 'x'});
  assert.equal(inbox.unread('1', 86_400_000).length, 1);
  // With the time of the person's last look: only what was told after it.
  assert.deepEqual([inbox.unread('1', 86_400_000, at - 1).length, inbox.unread('1', 86_400_000, at).length, inbox.unread('1', Infinity, at + 1).length], [1, 0, 0]);
  at += 86_400_000 + 1;
  assert.equal(inbox.unread('1', 86_400_000).length, 0);
  assert.equal(inbox.unread('1').length, 1);
  await inbox.idle();
  await rm(dir, {recursive: true, force: true, maxRetries: 5});
});

test('what is older than fourteen days leaves the file also when its person never comes back', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5}));
  const file = join(root, 'inbox.json'), onDisk = async () => JSON.parse(await readFile(file, 'utf8')).people;
  let clock = Date.parse('2026-10-01T09:00:00Z');
  const make = () => createInbox({storagePath: file, now: () => clock});
  const inbox = make();
  // Someone who was told a few things, then left the harness: nobody opens their inbox again.
  inbox.add('7', 'gone', {kind: 'approval', title: 'Approval needed: bash', body: 'rm -rf build', tag: 'approval:s1:c1', sessionId: 's1'});
  clock += 10 * DAY;
  inbox.add('7', 'gone', {kind: 'answer', title: 'Answer ready', body: 'Budget', tag: 'turn:s2', sessionId: 's2'});
  clock += 5 * DAY;
  // The others go on being told: the old entry of the one who left goes, the recent one stays.
  inbox.add('1', 'ada', {kind: 'answer', title: 'Answer ready', body: 'Plan', tag: 'turn:s3', sessionId: 's3'});
  await inbox.idle();
  assert.deepEqual(Object.fromEntries(Object.entries(await onDisk()).map(([key, person]) => [key, person.items.map((entry) => entry.body)])), {1: ['Plan'], 7: ['Budget']});
  clock += 10 * DAY;
  inbox.add('1', 'ada', {kind: 'answer', title: 'Answer ready', body: 'Plan, again', tag: 'turn:s3', sessionId: 's3'});
  await inbox.idle();
  assert.deepEqual(Object.keys(await onDisk()), ['1'], 'nothing of the one who left is kept');

  // The same when the gate starts: a file that sat there is cleaned as it is read.
  clock += 20 * DAY;
  const again = make();
  await again.idle();
  assert.deepEqual(await onDisk(), {});
  // A record that does not look like one is left alone and breaks nothing.
  await writeFile(file, JSON.stringify({version: 1, people: {odd: {items: 'nope'}, nil: null, 3: {login: 'cy', items: [{id: 'a', kind: 'answer', tag: 't', title: 'Old', body: '', at: '2026-01-01T00:00:00.000Z'}]}}}));
  const odd = make();
  odd.add('1', 'ada', {kind: 'answer', title: 'Answer ready', body: 'Fresh', tag: 'turn:s4'});
  await odd.idle();
  assert.deepEqual(Object.keys(await onDisk()).sort(), ['1', 'nil', 'odd']);
});

test('every kind of event has its chip on the page, and a kind nobody listed falls under The harness', async () => {
  const {EVENTS} = await import('./notify.mjs');
  const known = new Set(EVENTS.map((event) => event.id)), grouped = INBOX_FILTERS.flatMap((filter) => filter.kinds ?? []);
  assert.deepEqual(INBOX_FILTERS.map((filter) => filter.id), ['all', 'answers', 'asks', 'missions', 'reminders', 'harness']);
  assert.equal(new Set(grouped).size, grouped.length, 'a kind is under one chip only');
  for (const kind of grouped) assert.ok(known.has(kind), `${kind} is a kind the gate tells`);
  assert.deepEqual([...known].filter((kind) => !grouped.includes(kind)).sort(), ['budget', 'upkeep', 'weekly'], 'what the harness itself says');
  // The page gives its script the kind of each entry and the chips, as data that cannot end its own tag or name a property of every object.
  const items = [{id: 'a', kind: '</script><script>window.pwned=1</script>', title: 'One', body: '', at: '2026-11-11T10:00:00.000Z', link: '/', read: false}, {id: '__proto__', kind: 'constructor', title: 'Two', body: '', at: '2026-11-11T10:00:00.000Z', link: '/', read: true}];
  const html = inboxPage({items});
  const told = JSON.parse(/<script id="kinds" type="application\/json">(.*?)<\/script>/s.exec(html)[1]);
  assert.equal(told.kinds.a, '</script><script>window.pwned=1</script>');
  assert.deepEqual(told.groups, {answers: ['answer'], asks: ['approval', 'question'], missions: ['mission_waiting', 'mission_done', 'mission_failed', 'night'], reminders: ['reminder']});
  assert.equal(html.split('</script>').length, 3, 'two scripts: the data and the page script');
  assert.doesNotMatch(html, /<script>window\.pwned/);
  // The address is never written into the page by the gate: the filter and the search are read by the script.
  assert.doesNotMatch(html, /location\.search[^;]*innerHTML|innerHTML|document\.write|insertAdjacentHTML/);
});

test('day headings: Today, Yesterday, then the date, on the calendar of the zone', () => {
  const now = '2026-11-11T12:00:00.000Z';
  assert.deepEqual(dayLabel('2026-11-11T10:05:00.000Z', now, 'Europe/Paris', 'en-GB'), {key: '2026-11-11', label: 'Today'});
  // Half past midnight in Paris is still the evening before in Los Angeles.
  assert.deepEqual(dayLabel('2026-11-10T23:30:00.000Z', now, 'Europe/Paris', 'en-GB'), {key: '2026-11-11', label: 'Today'});
  assert.deepEqual(dayLabel('2026-11-10T23:30:00.000Z', now, 'America/Los_Angeles', 'en-GB'), {key: '2026-11-10', label: 'Yesterday'});
  assert.deepEqual(dayLabel('2026-11-10T09:00:00.000Z', now, 'Europe/Paris', 'en-GB'), {key: '2026-11-10', label: 'Yesterday'});
  assert.deepEqual(dayLabel('2026-11-07T09:00:00.000Z', now, 'Europe/Paris', 'en-GB'), {key: '2026-11-07', label: 'Saturday 7 November'});
  assert.deepEqual(dayLabel('2026-11-07T09:00:00.000Z', now, 'Europe/Paris', 'en-US'), {key: '2026-11-07', label: 'Saturday, November 7'});
  // Another year is named.
  assert.deepEqual(dayLabel('2025-12-30T09:00:00.000Z', now, 'Europe/Paris', 'en-GB'), {key: '2025-12-30', label: 'Tuesday, 30 December 2025'});
  // Yesterday across a month and a year, and across the hour that changes in spring.
  assert.equal(dayLabel('2026-12-31T22:00:00.000Z', '2027-01-01T08:00:00.000Z', 'Europe/Paris', 'en-GB').label, 'Yesterday');
  assert.equal(dayLabel('2026-03-28T22:30:00.000Z', '2026-03-29T21:30:00.000Z', 'Europe/Paris', 'en-GB').label, 'Yesterday');
  // A device that runs late sees a time a little ahead of it: still today. A time nobody can read has no heading.
  assert.equal(dayLabel('2026-11-12T00:30:00.000Z', now, 'UTC', 'en-GB').label, 'Today');
  assert.equal(dayLabel('not a time', now, 'UTC', 'en-GB'), null);
  // The page runs this same function, on the entries it has.
  const html = inboxPage({items: [{id: 'a', kind: 'answer', title: 'One', body: '', at: now, link: '/', read: false}]});
  assert.ok(html.includes(`const dayLabel = ${dayLabel};`));
  assert.doesNotMatch(html, /\u2014/);
});

test('day headings: entries a late clock sees as tomorrow share the one Today heading', () => {
  // The device runs half a day late: the gate told two things "tomorrow" and one today.
  const now = '2026-11-10T20:00:00.000Z';
  const ahead = dayLabel('2026-11-11T10:05:00.000Z', now, 'UTC', 'en-GB'), late = dayLabel('2026-11-11T00:10:00.000Z', now, 'UTC', 'en-GB'), today = dayLabel('2026-11-10T19:00:00.000Z', now, 'UTC', 'en-GB');
  assert.deepEqual([ahead.label, late.label, today.label], ['Today', 'Today', 'Today']);
  // The page writes a heading where the key changes: one key, one heading.
  assert.equal(ahead.key, today.key);
  assert.equal(late.key, today.key);
  assert.equal(today.key, '2026-11-10');
  assert.equal(dayLabel('2026-11-09T19:00:00.000Z', now, 'UTC', 'en-GB').key, '2026-11-09');
});

test('readAll with ids marks only those entries, of this person only', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-ids-'));
  const read = [];
  const inbox = createInbox({storagePath: join(root, 'inbox.json'), onRead: (login, which) => read.push([login, which.tag])});
  t.after(async () => { await inbox.idle(); await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  const a = inbox.add('1', 'ada', {kind: 'answer', title: 'A', tag: 'a'}), b = inbox.add('1', 'ada', {kind: 'answer', title: 'B', tag: 'b'}), c = inbox.add('1', 'ada', {kind: 'reminder', title: 'C', tag: 'c'});
  const other = inbox.add('2', 'bob', {kind: 'answer', title: 'D', tag: 'd'});
  assert.equal(inbox.readAll('1', [a.id, c.id, other.id, 'nope', 7, '']), 2);
  assert.deepEqual(inbox.list('1').map((entry) => [entry.title, entry.read]), [['C', true], ['B', false], ['A', true]]);
  assert.deepEqual(inbox.list('2').map((entry) => entry.read), [false], 'never the entry of someone else');
  assert.deepEqual(read, [['ada', 'a'], ['ada', 'c']]);
  // A list with nothing in it marks nothing (it is not "everything"), and so does anything that is no list.
  assert.equal(inbox.readAll('1', []), 0);
  assert.equal(inbox.readAll('1', null), 0);
  assert.equal(inbox.readAll('1', 'all'), 0);
  assert.equal(inbox.list('1').find((entry) => entry.id === b.id).read, false);
  // No list at all: everything, as before.
  assert.equal(inbox.readAll('1'), 1);
});

test('day headings follow the language asked for, and stay English where the runtime has no words for it', () => {
  const now = '2026-11-11T12:00:00.000Z', labels = (locale, zone = 'Europe/Paris') => ['2026-11-11T10:05:00.000Z', '2026-11-10T09:00:00.000Z', '2026-11-07T09:00:00.000Z'].map((at) => dayLabel(at, now, zone, locale).label);
  assert.deepEqual(labels('fr-FR'), ['Aujourd\u2019hui', 'Hier', 'Samedi 7 novembre']);
  assert.deepEqual(labels('de'), ['Heute', 'Gestern', 'Samstag, 7. November']);
  assert.deepEqual(labels('en-GB'), ['Today', 'Yesterday', 'Saturday 7 November']);
  // Still the calendar of the zone, whatever the language: half past midnight in Paris was the evening before in Los Angeles.
  assert.deepEqual([dayLabel('2026-11-10T23:30:00.000Z', now, 'Europe/Paris', 'fr-FR'), dayLabel('2026-11-10T23:30:00.000Z', now, 'America/Los_Angeles', 'fr-FR')], [{key: '2026-11-11', label: 'Aujourd\u2019hui'}, {key: '2026-11-10', label: 'Hier'}]);
  // A browser without Intl.RelativeTimeFormat: the English words, and the date as before.
  const real = Intl.RelativeTimeFormat;
  try {
    Intl.RelativeTimeFormat = undefined;
    assert.deepEqual(labels('fr-FR'), ['Today', 'Yesterday', 'Samedi 7 novembre']);
  } finally { Intl.RelativeTimeFormat = real; }
});

test('the capital of a day heading is the one the language writes: none in Georgian, a whole letter in Adlam, and a tag nobody can read falls back to English', () => {
  const now = '2026-11-11T12:00:00.000Z', labels = (locale) => ['2026-11-11T10:05:00.000Z', '2026-11-10T09:00:00.000Z', '2026-11-07T09:00:00.000Z'].map((at) => dayLabel(at, now, 'UTC', locale).label);
  const plain = (locale) => [new Intl.RelativeTimeFormat(locale, {numeric: 'auto'}).format(0, 'day'), new Intl.RelativeTimeFormat(locale, {numeric: 'auto'}).format(-1, 'day'), new Intl.DateTimeFormat(locale, {timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long'}).format(new Date('2026-11-07T09:00:00.000Z'))];
  // Georgian has no capitals in running text: the letters JavaScript gives for "upper case" (U+1C90 to U+1CBF) are for words all in capitals, and many fonts do not have them.
  assert.deepEqual(labels('ka'), plain('ka'));
  for (const label of labels('ka')) assert.doesNotMatch(label, /[Ა-Ჿ]/);
  // Adlam letters are written with two code units: the capital is of the whole letter, and nothing is cut in half.
  const adlam = labels('ff-Adlm');
  assert.deepEqual(adlam.map((label) => label.toLocaleLowerCase('ff-Adlm')), plain('ff-Adlm').map((label) => label.toLocaleLowerCase('ff-Adlm')));
  if (/^[\u{1E922}-\u{1E943}]/u.test(plain('ff-Adlm')[0])) assert.match(adlam[0], /^[\u{1E900}-\u{1E921}]/u);
  // Right to left: nothing is added, nothing is turned around.
  assert.deepEqual(labels('ar'), plain('ar'));
  assert.deepEqual(labels('he'), plain('he'));
  // Turkish and Greek keep their own capitals.
  assert.equal(dayLabel('2026-11-11T10:05:00.000Z', now, 'UTC', 'tr').label, 'Bugün');
  assert.equal(dayLabel('2026-11-11T10:05:00.000Z', now, 'UTC', 'el').label, 'Σήμερα');
  // A language the runtime does not know is written in its own default; a tag that is no tag at all, in English, and nothing throws.
  assert.deepEqual(labels('xx'), ['Today', 'Yesterday', 'Saturday, November 7']);
  assert.deepEqual(labels('not a language'), ['Today', 'Yesterday', 'Saturday, November 7']);
});

test('day headings on the days the clocks change, and in the zones farthest from UTC', () => {
  // Paris, the night the clocks go back (25 October 2026, a day of 25 hours) and forward (29 March 2026, 23 hours).
  assert.deepEqual(dayLabel('2026-10-24T21:59:00.000Z', '2026-10-25T22:59:00.000Z', 'Europe/Paris', 'en-GB'), {key: '2026-10-24', label: 'Yesterday'});
  assert.deepEqual(dayLabel('2026-10-24T22:00:00.000Z', '2026-10-25T22:59:00.000Z', 'Europe/Paris', 'en-GB'), {key: '2026-10-25', label: 'Today'});
  assert.deepEqual(dayLabel('2026-10-25T22:59:00.000Z', '2026-10-25T23:00:00.000Z', 'Europe/Paris', 'en-GB'), {key: '2026-10-25', label: 'Yesterday'});
  assert.deepEqual(dayLabel('2026-03-28T22:59:00.000Z', '2026-03-29T21:59:00.000Z', 'Europe/Paris', 'en-GB'), {key: '2026-03-28', label: 'Yesterday'});
  assert.deepEqual(dayLabel('2026-03-28T23:00:00.000Z', '2026-03-29T21:59:00.000Z', 'Europe/Paris', 'en-GB'), {key: '2026-03-29', label: 'Today'});
  // Kiritimati (UTC+14) and Niue (UTC-11) at the same moment are two calendar days apart.
  const at = '2026-11-11T10:30:00.000Z';
  assert.deepEqual(dayLabel(at, at, 'Pacific/Kiritimati', 'en-GB'), {key: '2026-11-12', label: 'Today'});
  assert.deepEqual(dayLabel(at, at, 'Pacific/Niue', 'en-GB'), {key: '2026-11-10', label: 'Today'});
  assert.deepEqual(dayLabel('2026-11-10T09:59:00.000Z', at, 'Pacific/Kiritimati', 'en-GB'), {key: '2026-11-10', label: 'Tuesday 10 November'});
  assert.deepEqual(dayLabel('2026-11-10T10:00:00.000Z', at, 'Pacific/Kiritimati', 'en-GB'), {key: '2026-11-11', label: 'Yesterday'});
  // The turn of a year: the date then carries its year.
  assert.deepEqual(dayLabel('2025-12-30T12:00:00.000Z', '2026-01-01T12:00:00.000Z', 'UTC', 'en-GB'), {key: '2025-12-30', label: 'Tuesday, 30 December 2025'});
});
