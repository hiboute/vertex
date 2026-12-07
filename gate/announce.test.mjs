import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {ADMIN_HTML, BANNER_JS, MAX_ACTIVE, MAX_KEPT, createAnnouncements, isActive, parseAnnouncement, prune, visibleTo} from './announce.mjs';

const NOW = Date.parse('2026-11-11T10:00:00Z');
const admin = {login: 'ada'};

async function rig() {
  const dir = await mkdtemp(join(tmpdir(), 'announce-'));
  const clock = {ms: NOW};
  const file = join(dir, 'announcements.json');
  return {dir, clock, file, gate: createAnnouncements({storagePath: file, now: () => clock.ms}), done: () => rm(dir, {recursive: true, force: true})};
}

test('an announcement is one bounded line, with a level and an optional end in the future', () => {
  assert.deepEqual(parseAnnouncement({text: '  Maintenance\n tonight \u0007 at 22:00 '}, NOW), {text: 'Maintenance tonight at 22:00', level: 'info', until: null});
  assert.deepEqual(parseAnnouncement({text: 'Slow model', level: 'warning', until: '2026-11-11T12:00:00Z'}, NOW), {text: 'Slow model', level: 'warning', until: '2026-11-11T12:00:00.000Z'});
  assert.throws(() => parseAnnouncement(null, NOW), /text, a level/);
  assert.throws(() => parseAnnouncement({text: '   '}, NOW), /Write the text/);
  assert.throws(() => parseAnnouncement({text: 42}, NOW), /Write the text/);
  assert.throws(() => parseAnnouncement({text: 'x'.repeat(281)}, NOW), /under 280/);
  assert.throws(() => parseAnnouncement({text: 'x', level: 'critical'}, NOW), /info or warning/);
  assert.throws(() => parseAnnouncement({text: 'x', until: 'soon'}, NOW), /date and a time/);
  assert.throws(() => parseAnnouncement({text: 'x', until: '2026-11-11T09:00:00Z'}, NOW), /in the future/);
  assert.throws(() => parseAnnouncement({text: 'x', until: '2029-01-01T00:00:00Z'}, NOW), /within a year/);
  assert.throws(() => parseAnnouncement({text: 'x', until: 12345}, NOW), /date and a time/);
});

test('a person sees the active ones they did not dismiss, warnings first', () => {
  const data = {items: [
    {id: 'a', text: 'Old news', level: 'info', until: null, createdAt: '2026-11-01T00:00:00.000Z'},
    {id: 'b', text: 'Over', level: 'warning', until: '2026-11-11T09:00:00.000Z', createdAt: '2026-11-02T00:00:00.000Z'},
    {id: 'c', text: 'Careful', level: 'warning', until: '2026-11-12T00:00:00.000Z', createdAt: '2026-11-03T00:00:00.000Z'},
    {id: 'd', text: 'New news', level: 'info', until: null, createdAt: '2026-11-04T00:00:00.000Z', by: 'ada'},
  ], dismissed: {bob: ['a']}};
  assert.deepEqual(visibleTo(data, 'ada', NOW).map((item) => item.id), ['c', 'd', 'a']);
  assert.deepEqual(visibleTo(data, 'bob', NOW).map((item) => item.id), ['c', 'd']);
  assert.equal('by' in visibleTo(data, 'ada', NOW)[1], false, 'who wrote it is for the admin only');
  assert.equal(isActive(data.items[1], NOW), false);
  assert.equal(isActive(data.items[2], Date.parse('2026-11-12T00:00:00Z')), false, 'the end time itself is outside');
});

test('what ended a week ago is dropped, with its dismissals', () => {
  const data = prune({items: [
    {id: 'old', until: '2026-11-01T00:00:00.000Z'}, {id: 'recent', until: '2026-11-10T00:00:00.000Z'}, {id: 'open', until: null},
  ], dismissed: {bob: ['old', 'open'], cy: ['old']}}, NOW);
  assert.deepEqual(data.items.map((item) => item.id), ['recent', 'open']);
  assert.deepEqual(data.dismissed, {bob: ['open']});
});

test('an admin posts, everyone sees, one person dismisses, and it is remembered in the file', async () => {
  const {gate, file, clock, done} = await rig();
  try {
    assert.deepEqual(await gate.forPerson('bob'), []);
    const first = await gate.add(admin, {text: 'Maintenance at 22:00', level: 'warning', until: '2026-11-11T23:00:00Z'});
    assert.equal(first.by, 'ada');
    const second = await gate.add(admin, {text: 'A new Studio page'});
    assert.deepEqual((await gate.forPerson('bob')).map((item) => item.text), ['Maintenance at 22:00', 'A new Studio page']);

    assert.deepEqual(await gate.dismiss('bob', first.id), {dismissed: first.id});
    await gate.dismiss('bob', first.id);
    assert.deepEqual((await gate.forPerson('bob')).map((item) => item.id), [second.id]);
    assert.equal((await gate.forPerson('cy')).length, 2, 'a dismissal is one person\'s own');

    // A new gate over the same file: a restart forgets nothing.
    const again = createAnnouncements({storagePath: file, now: () => clock.ms});
    assert.deepEqual((await again.forPerson('bob')).map((item) => item.id), [second.id]);
    const all = await again.all();
    assert.deepEqual(all.map((item) => [item.text, item.active, item.dismissedBy]), [['A new Studio page', true, 0], ['Maintenance at 22:00', true, 1]]);

    // Past its end time it shows to nobody, and the admin sees it as ended.
    clock.ms = Date.parse('2026-11-12T00:00:00Z');
    assert.deepEqual((await gate.forPerson('cy')).map((item) => item.id), [second.id]);
    assert.equal((await gate.all()).find((item) => item.id === first.id).active, false);

    assert.equal((await gate.remove(second.id)).text, 'A new Studio page');
    assert.deepEqual(await gate.forPerson('cy'), []);
  } finally { await done(); }
});

test('unknown ids are refused, and so is a wall of banners', async () => {
  const {gate, done} = await rig();
  try {
    await assert.rejects(async () => gate.dismiss('bob', '../../etc'), (error) => error.status === 404);
    await assert.rejects(async () => gate.dismiss('bob', '00000000-0000-4000-8000-000000000000'), (error) => error.status === 404);
    await assert.rejects(async () => gate.remove('00000000-0000-4000-8000-000000000000'), (error) => error.status === 404);
    await assert.rejects(async () => gate.remove({}), (error) => error.status === 404);
    for (let i = 0; i < MAX_ACTIVE; i += 1) await gate.add(admin, {text: `News ${i}`});
    await assert.rejects(async () => gate.add(admin, {text: 'One too many'}), (error) => error.status === 409 && /Remove one first/.test(error.message));
    await assert.rejects(async () => gate.add(admin, {text: ''}), (error) => error.status === 400);
  } finally { await done(); }
});

test('the page scripts parse, put the text in as text, and send the header the gate asks for', () => {
  assert.doesNotThrow(() => new Function(BANNER_JS));
  const script = /<script>([\s\S]*)<\/script>/.exec(ADMIN_HTML)[1];
  assert.doesNotThrow(() => new Function(script));
  for (const source of [BANNER_JS, script]) {
    assert.match(source, /'x-harness': '1'/);
    assert.doesNotMatch(source, /innerHTML/);
  }
  assert.doesNotMatch(BANNER_JS + ADMIN_HTML, /\u2014/);
});

test('many short announcements never push out one that still shows', async () => {
  const {gate, clock, done} = await rig();
  try {
    const lasting = await gate.add(admin, {text: 'The harness moves on Friday'});
    // More short ones in a week than are kept: each has ended before the next is posted.
    for (let i = 0; i < MAX_KEPT + 3; i += 1) {
      await gate.add(admin, {text: `Restart ${i}`, until: new Date(clock.ms + 60_000).toISOString()});
      clock.ms += 120_000;
    }
    assert.deepEqual((await gate.forPerson('bob')).map((item) => item.id), [lasting.id]);
    const all = await gate.all();
    assert.ok(all.length <= MAX_KEPT + 1, 'the file stays bounded');
    assert.equal(all[0].text, `Restart ${MAX_KEPT + 2}`, 'the newest ended ones are the ones kept');
    assert.equal(all.at(-1).id, lasting.id);
  } finally { await done(); }
});

test('the end time is the first instant it no longer shows, for everyone at once', async () => {
  const {gate, clock, done} = await rig();
  try {
    const end = Date.parse('2026-11-11T22:00:00Z');
    // The admin page sends an instant; one written with an offset is the same instant.
    const item = await gate.add(admin, {text: 'Maintenance until 23:00 in Paris', until: '2026-11-11T23:00:00+01:00'});
    assert.equal(item.until, '2026-11-11T22:00:00.000Z');
    clock.ms = end - 1;
    assert.equal((await gate.forPerson('bob')).length, 1);
    assert.equal((await gate.forPerson('cy')).length, 1);
    clock.ms = end;
    assert.deepEqual(await gate.forPerson('bob'), []);
    assert.deepEqual(await gate.forPerson('cy'), []);
    assert.equal((await gate.all())[0].active, false);
    // An ended one no longer counts against the few that may show at once.
    for (let i = 0; i < MAX_ACTIVE; i += 1) await gate.add(admin, {text: `News ${i}`});
    assert.equal((await gate.forPerson('bob')).length, MAX_ACTIVE);
    // A week after its end it is gone from the file, on the next change.
    clock.ms = end + 7 * 86_400_000;
    await gate.remove((await gate.forPerson('bob'))[0].id);
    assert.ok(!(await gate.all()).some((entry) => entry.id === item.id));
  } finally { await done(); }
});

test('a dismissal is kept per person and per announcement, and goes when the announcement goes', async () => {
  const {gate, file, clock, done} = await rig();
  try {
    const one = await gate.add(admin, {text: 'One'}), two = await gate.add(admin, {text: 'Two', level: 'warning'});
    await gate.dismiss('bob', one.id);
    await gate.dismiss('cy', two.id);
    assert.deepEqual((await gate.forPerson('bob')).map((item) => item.text), ['Two']);
    assert.deepEqual((await gate.forPerson('cy')).map((item) => item.text), ['One']);
    assert.deepEqual((await gate.forPerson('dee')).map((item) => item.text), ['Two', 'One']);
    // The same text posted again is a new announcement: Bob sees it.
    await gate.remove(one.id);
    const again = await gate.add(admin, {text: 'One'});
    assert.deepEqual((await gate.forPerson('bob')).map((item) => item.id), [two.id, again.id]);
    const kept = JSON.parse(await readFile(file, 'utf8'));
    assert.deepEqual(kept.dismissed, {cy: [two.id]}, 'the dismissal of a removed announcement is not kept');
    // One that ended can still be dismissed by a page that showed it a moment ago.
    const short = await gate.add(admin, {text: 'Short', until: new Date(clock.ms + 1000).toISOString()});
    clock.ms += 5000;
    assert.deepEqual(await gate.dismiss('bob', short.id), {dismissed: short.id});
    // A login that is also the name of something every object carries is a person like any other.
    assert.equal((await gate.forPerson('constructor')).length, 2);
    await gate.dismiss('constructor', two.id);
    assert.deepEqual((await gate.forPerson('constructor')).map((item) => item.id), [again.id]);
    assert.equal((await gate.forPerson('dee')).length, 2);
  } finally { await done(); }
});
