import assert from 'node:assert/strict';
import test from 'node:test';
import {EVENTS, PAUSE_HOURS, allows, digest, eventsOf, hold, inQuiet, knownZone, minuteOfDay, minutesOf, pauseOf, quietAt, quietOf, setEvents, setPause, setQuiet} from './notify.mjs';

test('every kind of event is on until a person turns it off', () => {
  assert.ok(EVENTS.length >= 6);
  assert.ok(Object.values(eventsOf(undefined)).every(Boolean));
  assert.ok(Object.values(eventsOf({})).every(Boolean));
  for (const {id} of EVENTS) assert.equal(allows(undefined, id), true, id);
  assert.equal(allows({events: {answer: false}}, 'answer'), false);
  assert.equal(allows({events: {answer: false}}, 'question'), true);
  assert.equal(allows({events: {answer: false}}, 'a kind made later'), true);
});

test('only the kinds turned off are kept, and a wrong choice is refused', () => {
  const person = {};
  const view = setEvents(person, {answer: false, mission_done: false, question: true});
  assert.equal(view.answer, false);
  assert.equal(view.question, true);
  assert.deepEqual(person.events, {answer: false, mission_done: false});
  setEvents(person, {answer: true});
  assert.deepEqual(person.events, {mission_done: false});
  assert.throws(() => setEvents(person, {nope: false}), /not known/);
  assert.throws(() => setEvents(person, {answer: 'no'}), /on or off/);
  assert.throws(() => setEvents(person, [false]), /list of on and off/);
  assert.throws(() => setEvents(person, null), /list of on and off/);
  assert.deepEqual(person.events, {mission_done: false});
});

const at = (iso) => Date.parse(iso);
const night = {enabled: true, start: '22:00', end: '07:00', timeZone: 'UTC'};

test('a time of day is read strictly', () => {
  assert.equal(minutesOf('00:00'), 0);
  assert.equal(minutesOf('07:30'), 450);
  assert.equal(minutesOf('23:59'), 1439);
  for (const bad of ['24:00', '7:30', '07:60', '0730', '', null, undefined, '07:30:00', 730]) assert.equal(minutesOf(bad), null, String(bad));
  assert.equal(knownZone('Europe/Paris'), true);
  for (const bad of ['Mars/Olympus', '', null, 5, 'x'.repeat(80)]) assert.equal(knownZone(bad), false, String(bad));
});

test('the wall clock of a zone is read, across summer time', () => {
  assert.equal(minuteOfDay('UTC', at('2026-11-10T00:00:00Z')), 0);
  assert.equal(minuteOfDay('UTC', at('2026-11-10T23:59:30Z')), 1439);
  assert.equal(minuteOfDay('Europe/Paris', at('2026-01-15T21:30:00Z')), 22 * 60 + 30);
  assert.equal(minuteOfDay('Europe/Paris', at('2026-07-15T21:30:00Z')), 23 * 60 + 30);
  assert.equal(minuteOfDay('Asia/Kolkata', at('2026-11-10T18:45:00Z')), 15);
});

test('a window that crosses midnight holds on both sides of it', () => {
  assert.equal(inQuiet(night, at('2026-11-10T21:59:00Z')), false);
  assert.equal(inQuiet(night, at('2026-11-10T22:00:00Z')), true);
  assert.equal(inQuiet(night, at('2026-11-10T23:59:00Z')), true);
  assert.equal(inQuiet(night, at('2026-11-11T00:00:00Z')), true);
  assert.equal(inQuiet(night, at('2026-11-11T06:59:59Z')), true);
  assert.equal(inQuiet(night, at('2026-11-11T07:00:00Z')), false);
  assert.equal(inQuiet(night, at('2026-11-11T12:00:00Z')), false);
});

test('a window inside one day, another zone, and the cases that are never quiet', () => {
  const lunch = {enabled: true, start: '12:00', end: '14:00', timeZone: 'UTC'};
  assert.equal(inQuiet(lunch, at('2026-11-10T11:59:00Z')), false);
  assert.equal(inQuiet(lunch, at('2026-11-10T12:00:00Z')), true);
  assert.equal(inQuiet(lunch, at('2026-11-10T13:59:00Z')), true);
  assert.equal(inQuiet(lunch, at('2026-11-10T14:00:00Z')), false);
  // 22:00 to 07:00 in Paris: 21:30 UTC is 22:30 there in winter and 23:30 in summer; 05:30 UTC is 07:30 in summer.
  const paris = {...night, timeZone: 'Europe/Paris'};
  assert.equal(inQuiet(paris, at('2026-01-15T21:30:00Z')), true);
  assert.equal(inQuiet(paris, at('2026-01-15T20:30:00Z')), false);
  assert.equal(inQuiet(paris, at('2026-07-15T05:30:00Z')), false);
  assert.equal(inQuiet(paris, at('2026-01-15T05:30:00Z')), true);
  // The night summer time ends in Paris (25 October 2026): 02:30 happens twice and both are quiet.
  assert.equal(inQuiet(paris, at('2026-10-25T00:30:00Z')), true);
  assert.equal(inQuiet(paris, at('2026-10-25T01:30:00Z')), true);
  for (const never of [undefined, null, {...night, enabled: false}, {...night, start: '07:00'}, {...night, timeZone: null}, {...night, timeZone: 'Mars/Olympus'}, {...night, end: 'soon'}]) assert.equal(inQuiet(never, at('2026-11-10T23:00:00Z')), false);
});

test('quiet hours are off until saved, and a wrong value is refused', () => {
  assert.deepEqual(quietOf(undefined), {enabled: false, start: '22:00', end: '07:00', timeZone: null});
  const person = {};
  assert.throws(() => setQuiet(person, {enabled: true}), /time zone/);
  assert.deepEqual(setQuiet(person, {enabled: true, start: '23:00', end: '06:30', timeZone: 'Europe/Paris'}), {enabled: true, start: '23:00', end: '06:30', timeZone: 'Europe/Paris'});
  assert.equal(setQuiet(person, {enabled: false}).start, '23:00');
  assert.throws(() => setQuiet(person, {start: '25:00'}), /like 22:00/);
  assert.throws(() => setQuiet(person, {end: '23:00'}), /must differ/);
  assert.throws(() => setQuiet(person, {timeZone: 'Mars/Olympus'}), /not known/);
  assert.throws(() => setQuiet(person, {enabled: 'yes'}), /on or off/);
  assert.throws(() => setQuiet(person, 'night'), /start, an end/);
  assert.deepEqual(person.quiet, {enabled: false, start: '23:00', end: '06:30', timeZone: 'Europe/Paris'});
});

test('what was held becomes one summary: the count and the latest titles', () => {
  const person = {};
  assert.equal(digest(person), null);
  hold(person, {title: 'Answer ready', sessionId: 's1'}, at('2026-11-10T23:00:00Z'));
  assert.deepEqual(digest(person), {kind: 'digest', title: 'Answer ready', body: 'Held during your quiet hours.', tag: 'digest', sessionId: 's1'});
  assert.equal(person.held, undefined);
  for (let i = 1; i <= 12; i++) hold(person, {title: `Notice ${i}`, panel: 'missions'}, at('2026-11-10T23:00:00Z') + i * 60_000);
  assert.equal(person.held.count, 12);
  assert.equal(person.held.items.length, 5);
  assert.deepEqual(digest(person), {kind: 'digest', title: '12 notifications during your quiet hours', body: 'Latest: Notice 12 · Notice 11 · Notice 10, and 9 more', tag: 'digest', inbox: true});
  assert.equal(digest(person), null);
  hold(person, {title: 'A'}, 0); hold(person, {title: 'B'}, 1);
  assert.equal(digest(person).body, 'Latest: B · A');
});

test('quiet for a while: 1, 4 or 8 hours from now, never without an end, and over by itself', () => {
  const at = Date.parse('2026-11-11T10:00:00Z'), hour = 3_600_000, person = {login: 'ada'};
  assert.deepEqual(PAUSE_HOURS, [1, 4, 8]);
  assert.equal(pauseOf(person, at), null);
  assert.equal(quietAt(person, at), false);
  for (const bad of [2, 24, -1, 0.5, '4', null, undefined, Infinity, true]) assert.throws(() => setPause(person, bad, at), /Choose 1, 4 or 8 hours of quiet\./, String(bad));
  assert.equal(person.pause, undefined);
  assert.equal(setPause(person, 4, at), '2026-11-11T14:00:00.000Z');
  assert.equal(pauseOf(person, at + 4 * hour - 1), '2026-11-11T14:00:00.000Z');
  assert.equal(quietAt(person, at + hour), true);
  // Over at the minute it was set for, with nothing to turn off.
  assert.equal(pauseOf(person, at + 4 * hour), null);
  assert.equal(quietAt(person, at + 4 * hour), false);
  // Asked again: from now, not added to what was left.
  assert.equal(setPause(person, 1, at + hour), '2026-11-11T12:00:00.000Z');
  // Resume now.
  assert.equal(setPause(person, 0, at + hour), null);
  assert.equal(quietAt(person, at + hour), false);
  // A date nobody could have asked for (a file edited by hand) silences nothing.
  for (const until of ['2099-01-01T00:00:00.000Z', 'never', 7, null]) assert.equal(pauseOf({pause: {until}}, at), null, String(until));
  // The quiet hours still hold by themselves, and both may be on at once.
  const night = {quiet: {enabled: true, start: '22:00', end: '07:00', timeZone: 'UTC'}};
  assert.equal(quietAt(night, Date.parse('2026-11-11T23:00:00Z')), true);
  assert.equal(quietAt(night, at), false);
  setPause(night, 1, at);
  assert.equal(quietAt(night, at), true);
});

test('what was held while it was quiet is summed up in those words', () => {
  const at = Date.parse('2026-11-11T10:00:00Z'), person = {login: 'ada'};
  setPause(person, 1, at);
  hold(person, {title: 'Answer ready', sessionId: 's1'}, at + 60_000);
  assert.deepEqual(digest({held: structuredClone(person.held)}), {kind: 'digest', title: 'Answer ready', body: 'Held while it was quiet.', tag: 'digest', sessionId: 's1'});
  hold(person, {title: 'Mission done', panel: 'missions'}, at + 120_000);
  assert.deepEqual(digest(person), {kind: 'digest', title: '2 notifications while it was quiet', body: 'Latest: Mission done · Answer ready', tag: 'digest', inbox: true});
  assert.equal(person.held, undefined);
});

test('a summary of one held notice says which notice it stands for, and a summary of several says to open the inbox', () => {
  const person = {}, ms = Date.parse('2026-11-10T23:00:00Z');
  hold(person, {kind: 'answer', title: 'Answer ready', tag: 'turn:s1', sessionId: 's1'}, ms);
  assert.deepEqual(person.held.items[0], {title: 'Answer ready', at: '2026-11-10T23:00:00.000Z', sessionId: 's1', kind: 'answer', tag: 'turn:s1'});
  assert.deepEqual(digest(person), {kind: 'digest', title: 'Answer ready', body: 'Held during your quiet hours.', tag: 'digest', sessionId: 's1', of: {kind: 'answer', tag: 'turn:s1'}});
  // Two: no single notice to stand for.
  hold(person, {kind: 'answer', title: 'Answer ready', tag: 'turn:s1', sessionId: 's1'}, ms);
  hold(person, {kind: 'mission_done', title: 'Mission done', tag: 'run:r1', panel: 'missions'}, ms);
  const several = digest(person);
  assert.deepEqual([several.inbox, several.of, several.sessionId, several.panel], [true, undefined, undefined, undefined]);
  // What was held before this was kept (no kind, no tag), or with a tag that is not a short text: told as before, standing for nothing.
  for (const notice of [{title: 'Old one', panel: 'missions'}, {kind: 'answer', tag: 'x'.repeat(201), title: 'Old one', panel: 'missions'}, {kind: {}, tag: 7, title: 'Old one', panel: 'missions'}]) {
    hold(person, notice, ms);
    assert.deepEqual(digest(person), {kind: 'digest', title: 'Old one', body: 'Held during your quiet hours.', tag: 'digest', panel: 'missions'});
  }
});
