// The headings of the "Next 7 days" view of the reminders, as the page writes them (workbench/client.js).
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const code = ((await readFile(new URL('./client.js', import.meta.url), 'utf8')) + '\n' + (await readFile(new URL('../today/client.js', import.meta.url), 'utf8')));
const load = (prepare = '') => { let client; const context = vm.createContext({window: {__ModuleLoader__: {load: (definition) => { client = Object.assign(client ?? {}, definition.factory(() => ({createElement: () => null}))); }}}}); if (prepare) vm.runInContext(prepare, context); vm.runInContext(code, context); return client; };

test('the days of the week view are named in the language of the browser, English when it can not be done', () => {
  const {dayHeading} = load();
  // The day is the one the server counted in the zone of the person: only its name is written.
  assert.equal(dayHeading('2026-11-11', 0, 'Today, Wednesday 11 November', 'en-GB'), 'Today, Wednesday 11 November');
  assert.equal(dayHeading('2026-11-12', 1, 'Tomorrow, Thursday 12 November', 'en-GB'), 'Tomorrow, Thursday 12 November');
  assert.equal(dayHeading('2026-11-13', 2, 'Friday 13 November', 'en-GB'), 'Friday 13 November');
  assert.equal(dayHeading('2026-11-11', 0, 'Today, Wednesday 11 November', 'fr-FR'), 'Aujourd\u2019hui, mercredi 11 novembre');
  assert.equal(dayHeading('2026-11-12', 1, 'Tomorrow, Thursday 12 November', 'fr-FR'), 'Demain, jeudi 12 novembre');
  assert.equal(dayHeading('2026-11-13', 2, 'Friday 13 November', 'fr-FR'), 'Vendredi 13 novembre');
  assert.equal(dayHeading('2026-11-13', 2, 'Friday 13 November', 'de'), 'Freitag, 13. November');
  // The first and the last day of a year, and a leap day: the day named is the one given, never the one beside it.
  assert.equal(dayHeading('2027-01-01', 3, '', 'en-GB'), 'Friday 1 January');
  assert.equal(dayHeading('2026-12-31', 2, '', 'en-GB'), 'Thursday 31 December');
  assert.equal(dayHeading('2028-02-29', 4, '', 'en-GB'), 'Tuesday 29 February');
  // What can not be read, or a language tag nobody knows: what the server wrote.
  assert.equal(dayHeading('soon', 0, 'Today, Wednesday 11 November', 'fr-FR'), 'Today, Wednesday 11 November');
  assert.equal(dayHeading('2026-11-11', 0, 'Today, Wednesday 11 November', 'not a language'), 'Today, Wednesday 11 November');
  // A browser without Intl.RelativeTimeFormat keeps the English heading whole.
  assert.equal(load('Intl.RelativeTimeFormat = undefined;').dayHeading('2026-11-11', 0, 'Today, Wednesday 11 November', 'fr-FR'), 'Today, Wednesday 11 November');
});

test('the week view keeps every day, the empty ones too, and how far each is from today', () => {
  const {weekDays} = load();
  const item = {id: 'r1', sessionId: 's1', title: 'A chat', at: '2026-11-12T08:00:00.000Z', time: '09:00'};
  const days = weekDays({zone: 'Europe/Paris', days: [{day: '2026-11-11', label: 'Today, Wednesday 11 November', items: []}, {day: '2026-11-12', label: 'Tomorrow, Thursday 12 November', items: [item, {no: 'id'}]}, null, {day: 7, items: []}, {day: '2026-11-13', label: 'Friday 13 November', items: [item]}]});
  assert.deepEqual(JSON.parse(JSON.stringify(days)).map((day) => [day.day, day.offset, day.items.length]), [['2026-11-11', 0, 0], ['2026-11-12', 1, 1], ['2026-11-13', 4, 1]]);
  assert.deepEqual(JSON.parse(JSON.stringify(weekDays(null))), []);
});

test('a reminder added on a day starts at 09:00 of that day on the clock of the device', () => {
  const {dayDefault, fieldInstant} = load();
  const at = (...parts) => new Date(...parts).getTime();
  // A day to come: 09:00, whatever the hour now.
  assert.equal(dayDefault('2026-11-13', at(2026, 10, 11, 14, 20)), '2026-11-13T09:00');
  assert.equal(dayDefault('2027-01-01', at(2026, 11, 31, 23, 59)), '2027-01-01T09:00');
  // Today before 09:00: 09:00. After it: the next full hour, never a time that has passed.
  assert.equal(dayDefault('2026-11-11', at(2026, 10, 11, 7, 5)), '2026-11-11T09:00');
  assert.equal(dayDefault('2026-11-11', at(2026, 10, 11, 9, 0)), '2026-11-11T10:00');
  assert.equal(dayDefault('2026-11-11', at(2026, 10, 11, 14, 20)), '2026-11-11T15:00');
  // The last hour of today: ten minutes from now while that is still today, then the last minute of the day.
  assert.equal(dayDefault('2026-11-11', at(2026, 10, 11, 22, 0)), '2026-11-11T23:00');
  assert.equal(dayDefault('2026-11-11', at(2026, 10, 11, 23, 30)), '2026-11-11T23:40');
  assert.equal(dayDefault('2026-11-11', at(2026, 10, 11, 23, 55)), '2026-11-11T23:59');
  assert.equal(dayDefault('2026-11-11', at(2026, 10, 11, 23, 57)), '2026-11-11T23:59');
  // The last two minutes: nothing of today is left to offer, so ten minutes from now, on the day that comes.
  assert.equal(dayDefault('2026-11-11', at(2026, 10, 11, 23, 58)), '2026-11-12T00:08');
  assert.equal(dayDefault('2026-11-11', at(2026, 10, 11, 23, 59, 30)), '2026-11-12T00:10');
  // A page left open past midnight (the day it shows as today is over): still a time to come.
  assert.equal(dayDefault('2026-11-11', at(2026, 10, 12, 8, 0)), '2026-11-12T08:10');
  // At every minute of a day, what is offered for today is still to come.
  for (let minute = 0; minute < 1440; minute++) { const now = at(2026, 10, 11, 0, minute, 20); assert(new Date(dayDefault('2026-11-11', now)).getTime() > now, String(minute)); }
  for (let minute = 0; minute < 1440; minute += 7) { const now = Date.UTC(2026, 10, 11, 0, minute, 20); assert(Date.parse(fieldInstant(dayDefault('2026-11-11', now, true))) > now, `UTC ${minute}`); }
  assert.equal(fieldInstant(dayDefault('2026-11-11', Date.UTC(2026, 10, 11, 23, 55), true)), '2026-11-11T23:59:00.000Z');
  // A device whose zone the harness does not know sees the days of UTC clocks: the field holds what this clock shows at 09:00 UTC.
  assert.equal(fieldInstant(dayDefault('2026-11-13', Date.UTC(2026, 10, 11, 12), true)), '2026-11-13T09:00:00.000Z');
  assert.equal(fieldInstant(dayDefault('2026-11-11', Date.UTC(2026, 10, 11, 14, 20), true)), '2026-11-11T15:00:00.000Z');
  // A day nobody can read: an empty field.
  assert.equal(dayDefault('soon', at(2026, 10, 11, 7, 5)), '');
});

test('the capital of a day of the week view is the one the language writes: none in Georgian, a whole letter in Adlam', () => {
  const {dayHeading} = load();
  const name = (locale) => new Intl.DateTimeFormat(locale, {timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long'}).format(new Date(Date.UTC(2026, 10, 13, 12))), word = (locale, offset) => new Intl.RelativeTimeFormat(locale, {numeric: 'auto'}).format(offset, 'day');
  // Georgian has no capitals in running text: U+1C90 to U+1CBF are for words all in capitals, and many fonts do not have them.
  assert.equal(dayHeading('2026-11-13', 0, 'x', 'ka'), word('ka', 0) + ', ' + name('ka'));
  assert.equal(dayHeading('2026-11-13', 1, 'x', 'ka'), word('ka', 1) + ', ' + name('ka'));
  assert.equal(dayHeading('2026-11-13', 2, 'x', 'ka'), name('ka'));
  // Adlam letters take two code units: the capital is of the whole letter.
  const adlam = dayHeading('2026-11-13', 0, 'x', 'ff-Adlm');
  assert.equal(adlam.toLocaleLowerCase('ff-Adlm'), (word('ff-Adlm', 0) + ', ' + name('ff-Adlm')).toLocaleLowerCase('ff-Adlm'));
  if (/^[\u{1E922}-\u{1E943}]/u.test(word('ff-Adlm', 0))) assert.match(adlam, /^[\u{1E900}-\u{1E921}]/u);
  // Right to left: the words as the language has them.
  assert.equal(dayHeading('2026-11-13', 2, 'x', 'ar'), name('ar'));
  assert.equal(dayHeading('2026-11-13', 2, 'x', 'he'), name('he'));
  // A language the runtime does not know: its own default, never an error.
  assert.equal(dayHeading('2026-11-13', 2, 'Friday 13 November', 'xx'), name('xx'));
});

test('09:00 of a day is 09:00 on the clocks of the device: on the days the clocks change, in the farthest zones, and the server takes it', async () => {
  // The clock of a device is the zone of its process: each zone is tried in a process of its own.
  const {execFileSync} = await import('node:child_process');
  const {instantOf, wallClock, changeReminders, weekView} = await import('./reminders.js');
  const script = `import {readFile} from 'node:fs/promises';import vm from 'node:vm';
    const code = await readFile(${JSON.stringify(new URL('./client.js', import.meta.url).pathname)}, 'utf8') + '\\n' + await readFile(${JSON.stringify(new URL('../today/client.js', import.meta.url).pathname)}, 'utf8');
    let client; const context = vm.createContext({window: {__ModuleLoader__: {load: (definition) => { client = Object.assign(client ?? {}, definition.factory(() => ({createElement: () => null}))); }}}}); vm.runInContext(code, context);
    const asked = JSON.parse(process.env.ASKED);
    console.log(JSON.stringify(asked.map(([day, now]) => { const value = client.dayDefault(day, now); return [value, client.fieldInstant(value)]; })));`;
  const two = (n) => String(n).padStart(2, '0');
  // [zone, the day, the hour and minute it is on that zone's clock when Add is pressed, the day before or the same day]
  const cases = [
    ['Europe/Paris', {year: 2026, month: 3, day: 29}, {day: 28, hour: 23, minute: 30}], // 23 hours long
    ['Europe/Paris', {year: 2026, month: 3, day: 29}, {day: 29, hour: 3, minute: 30}],
    ['Europe/Paris', {year: 2026, month: 10, day: 25}, {day: 25, hour: 2, minute: 30}], // 25 hours long
    ['America/New_York', {year: 2026, month: 11, day: 1}, {day: 1, hour: 0, minute: 30}],
    ['America/St_Johns', {year: 2026, month: 3, day: 8}, {day: 7, hour: 12, minute: 0}],
    ['Australia/Lord_Howe', {year: 2026, month: 10, day: 4}, {day: 3, hour: 22, minute: 0}], // clocks move by half an hour
    ['Africa/Cairo', {year: 2026, month: 4, day: 24}, {day: 23, hour: 22, minute: 0}], // a day with no midnight
    ['Asia/Kathmandu', {year: 2026, month: 11, day: 13}, {day: 13, hour: 8, minute: 59}],
    ['Pacific/Kiritimati', {year: 2026, month: 11, day: 13}, {day: 13, hour: 0, minute: 1}], // UTC+14
    ['Pacific/Niue', {year: 2026, month: 11, day: 13}, {day: 12, hour: 23, minute: 59}], // UTC-11
    ['Asia/Tokyo', {year: 2026, month: 12, day: 31}, {day: 31, hour: 8, minute: 0}],
  ];
  for (const [zone, day, at] of cases) {
    const name = `${day.year}-${two(day.month)}-${two(day.day)}`, now = instantOf({...day, ...at}, zone), nine = instantOf({...day, hour: 9}, zone);
    assert(now < nine, `${zone}: the moment tried is before 09:00 of ${name}`);
    const [[value, instant]] = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {env: {...process.env, TZ: zone, ASKED: JSON.stringify([[name, now]])}, encoding: 'utf8'}));
    assert.equal(value, `${name}T09:00`, zone);
    assert.equal(instant, new Date(nine).toISOString(), `${zone}: the field is read back as 09:00 of that zone`);
    assert.deepEqual([wallClock(Date.parse(instant), zone).hour, wallClock(Date.parse(instant), zone).day], [9, day.day], zone);
    // The server sets it at that instant, and the week view of that zone shows it on that day at 09:00.
    const data = {};
    changeReminders(data, {action: 'reminder.set', sessionId: 's1', when: 'at', at: instant, zone}, {known: new Set(['s1']), now: () => now});
    const shown = weekView({rows: [{id: 's1', title: 'A chat'}], reminders: data.reminders, now, zone}).days.find((one) => one.day === name);
    assert.deepEqual(shown?.items.map((item) => item.time), ['09:00'], `${zone}: the day of the week view holds it at 09:00`);
  }
  // Today, late: the next full hour while it is still today, on a clock that is not on the hour of UTC (Kathmandu, UTC+5:45).
  const zone = 'Asia/Kathmandu', day = {year: 2026, month: 11, day: 13}, now = instantOf({...day, hour: 21, minute: 20}, zone);
  const [[value, instant]] = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {env: {...process.env, TZ: zone, ASKED: JSON.stringify([['2026-11-13', now]])}, encoding: 'utf8'}));
  assert.equal(value, '2026-11-13T22:00');
  assert.equal(instant, new Date(instantOf({...day, hour: 22}, zone)).toISOString());
});

test('the window that adds a reminder on a day has a title in one language: the browser\'s, or English whole', () => {
  const {dayWords} = load();
  const plain = (value) => JSON.parse(JSON.stringify(value));
  // An English browser: the sentence and the day are both English.
  assert.deepEqual(plain(dayWords('2026-11-12', 1, 'Tomorrow, Thursday 12 November', 'en-GB')), {heading: 'Tomorrow, Thursday 12 November', title: 'Add a reminder on Tomorrow, Thursday 12 November', add: 'Add a reminder on Tomorrow, Thursday 12 November'});
  // A French one: the title is the day as Intl writes it, with no English word; the button is named in English, whole.
  assert.deepEqual(plain(dayWords('2026-11-12', 1, 'Tomorrow, Thursday 12 November', 'fr-FR')), {heading: 'Demain, jeudi 12 novembre', title: 'Demain, jeudi 12 novembre', add: 'Add a reminder on Tomorrow, Thursday 12 November'});
  assert.deepEqual(plain(dayWords('2026-11-13', 2, 'Friday 13 November', 'de')), {heading: 'Freitag, 13. November', title: 'Freitag, 13. November', add: 'Add a reminder on Friday 13 November'});
  // Intl can not write it (a language nobody knows, or no RelativeTimeFormat): English, whole.
  assert.deepEqual(plain(dayWords('2026-11-11', 0, 'Today, Wednesday 11 November', 'not a language')), {heading: 'Today, Wednesday 11 November', title: 'Add a reminder on Today, Wednesday 11 November', add: 'Add a reminder on Today, Wednesday 11 November'});
  assert.equal(load('Intl.RelativeTimeFormat = undefined;').dayWords('2026-11-11', 0, 'Today, Wednesday 11 November', 'fr-FR').title, 'Add a reminder on Today, Wednesday 11 November');
  for (const locale of ['fr-FR', 'de', 'ja', 'ar']) assert.doesNotMatch(dayWords('2026-11-12', 1, 'Tomorrow, Thursday 12 November', locale).title, /Add a reminder/, locale);
});
