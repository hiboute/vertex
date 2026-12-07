/** Round 11 hardening: the CSV file of the last 8 weeks, where the clocks change, far from UTC, and with titles a spreadsheet could misread. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CSV_MARK, numbersCache, weeksCsv, weeksFilename } from './numbers.js';
import { createStore } from './store.js';
import { createMissionService } from './index.js';

const HEAD = 'mission,week_from,runs,ended,verified,verified_percent,median_running_seconds,time_zone';
const run = (missionId, createdAt, status = 'verified', ms = 60_000) => ({ id: `r-${missionId}-${createdAt}`, missionId, createdAt, finishedAt: createdAt, status, revision: 1, steps: [{ id: 's', usage: { ms, tokens: 10, untracked: 0 } }] });
const linesOf = (csv) => csv.slice(1).split('\r\n').slice(0, -1);

test('the date in the name of the file is the day of the reader, as the weeks in it are', () => {
  // Sunday 15 November 2026 at 12:00 UTC is already Monday 16 November in Auckland: the file has a week that starts on the 16th.
  const now = Date.parse('2026-11-15T12:00:00.000Z');
  const auckland = numbersCache()([{ id: 'a', title: 'Weekly', revision: 1 }], [run('a', '2026-11-15T11:30:00.000Z')], now, 'Pacific/Auckland');
  assert.equal(linesOf(weeksCsv(auckland)).at(-1), '"Weekly","2026-11-16",1,1,1,100,60,"Pacific/Auckland"');
  assert.equal(weeksFilename(auckland), 'mission-weeks-2026-11-16.csv', 'never a day before the last week of the file');
  // Monday 16 November at 03:00 UTC is still Sunday evening in Los Angeles.
  const west = numbersCache()([{ id: 'a', title: 'Weekly', revision: 1 }], [], Date.parse('2026-11-16T03:00:00.000Z'), 'America/Los_Angeles');
  assert.equal(linesOf(weeksCsv(west)).at(-1), '"Weekly","2026-11-09",0,0,0,,,"America/Los_Angeles"');
  assert.equal(weeksFilename(west), 'mission-weeks-2026-11-15.csv');
  // UTC, a zone that is not one, and nothing known: as before.
  assert.equal(weeksFilename(numbersCache()([], [], now, 'UTC')), 'mission-weeks-2026-11-15.csv');
  assert.equal(weeksFilename({ at: '2026-11-15T12:00:00.000Z', timeZone: 'Not/AZone' }), 'mission-weeks-2026-11-15.csv');
  assert.equal(weeksFilename({ at: 'never', timeZone: 'Pacific/Auckland' }), 'mission-weeks-today.csv');
  assert.equal(weeksFilename({}), 'mission-weeks-today.csv');
});

test('a week in which the clocks change still runs from Monday to Sunday, with every run in its own week', () => {
  // New York went back one hour on Sunday 1 November 2026: that week has 169 hours.
  const now = Date.parse('2026-11-11T09:00:00.000Z'), mission = [{ id: 'a', title: 'Weekly', revision: 1 }];
  const runs = [run('a', '2026-10-26T04:00:00.000Z'), run('a', '2026-11-02T04:59:00.000Z'), run('a', '2026-11-02T05:00:00.000Z'), run('a', '2026-11-01T05:30:00.000Z')];
  const york = linesOf(weeksCsv(numbersCache()(mission, runs, now, 'America/New_York')));
  assert.deepEqual(york.slice(-3), ['"Weekly","2026-10-26",3,3,3,100,60,"America/New_York"', '"Weekly","2026-11-02",1,1,1,100,60,"America/New_York"', '"Weekly","2026-11-09",0,0,0,,,"America/New_York"']);
  // Paris went forward on Sunday 29 March 2026: Monday 30 March starts at 22:00 UTC on Sunday.
  const spring = Date.parse('2026-04-01T09:00:00.000Z');
  const paris = linesOf(weeksCsv(numbersCache()(mission, [run('a', '2026-03-29T21:59:00.000Z'), run('a', '2026-03-29T22:00:00.000Z'), run('a', '2026-03-22T23:00:00.000Z')], spring, 'Europe/Paris')));
  assert.deepEqual(paris.slice(-2), ['"Weekly","2026-03-23",2,2,2,100,60,"Europe/Paris"', '"Weekly","2026-03-30",1,1,1,100,60,"Europe/Paris"']);
  // Eight Mondays, seven days apart, whatever the zone.
  for (const lines of [york, paris]) { const days = lines.slice(1).map((line) => Date.parse(line.split('","')[1].slice(0, 10))); assert.equal(days.length, 8); for (let i = 1; i < 8; i++) assert.equal(days[i] - days[i - 1], 7 * 86_400_000); assert.equal(new Date(days[0]).getUTCDay(), 1); }
});

test('titles with quotes, separators, line breaks and the start of a formula stay one text cell on one line', () => {
  const titles = ['a;b,c\td', 'say "hi"', 'one\r\ntwo\nthree\rfour', '=1+1', '+1', '-1', '@x', '\t=1+1', '\r=1+1', '\n=1+1', ' =1+1', '"=1+1"', "'quoted", ''];
  const numbers = numbersCache()(titles.map((title, i) => ({ id: `m${i}`, title, revision: 1 })), [], Date.parse('2026-11-11T09:00:00.000Z'), 'UTC');
  const csv = weeksCsv(numbers), lines = linesOf(csv);
  assert.equal(lines.length, 1 + titles.length * 8, 'no title breaks a line');
  assert.equal(csv.slice(1).replaceAll('\r\n', '').includes('\n') || csv.slice(1).replaceAll('\r\n', '').includes('\r'), false);
  // Read back as a spreadsheet does: quoted cells, a doubled quote is one quote.
  const cells = (line) => { const out = []; let i = 0; while (i < line.length) { if (line[i] === '"') { let text = ''; i++; while (i < line.length && !(line[i] === '"' && line[i + 1] !== '"')) { if (line[i] === '"') i++; text += line[i++]; } i += 2; out.push(text); } else { const end = line.indexOf(',', i) < 0 ? line.length : line.indexOf(',', i); out.push(line.slice(i, end)); i = end + 1; } } return out; };
  const first = titles.map((_, i) => cells(lines[1 + i * 8]));
  for (const row of first) assert.equal(row.length, 8, JSON.stringify(row));
  assert.deepEqual(first.map((row) => row[0]), ['a;b,c\td', 'say "hi"', 'one two three four', "'=1+1", "'+1", "'-1", "'@x", "'\t=1+1", "' =1+1", ' =1+1', ' =1+1', '"=1+1"', "'quoted", '']);
  // No cell begins with what a spreadsheet runs.
  for (const row of first) assert.doesNotMatch(row[0], /^[=+\-@\t\r\n]/);
});

test('the service: no mission, a mission with no run, a zone that is no text, and every mission in the file', async () => {
  const root = await mkdtemp(join(tmpdir(), 'missions-weeks-csv-r18-'));
  const store = createStore(join(root, 'state.json'));
  // Sunday 15 November at 12:00 UTC.
  const service = createMissionService({ store, sc: {}, backgroundLane: async () => {}, clock: () => new Date('2026-11-15T12:00:00.000Z') });
  try {
    assert.deepEqual(await service.act({ action: 'numbers.weeksCsv', timeZone: 'Europe/Paris' }), { filename: 'mission-weeks-2026-11-15.csv', csv: `${CSV_MARK}${HEAD}\r\n` });
    const check = { id: 'ok', kind: 'file_exists', label: 'ok', path: 'ok.txt' };
    for (let i = 0; i < 40; i++) await service.act({ action: 'mission.create', mission: { title: `Mission ${i}`, objective: 'Work', cwd: root, checks: [check], steps: [{ id: 'work', title: 'Work', prompt: 'Do it.' }] } });
    const file = await service.act({ action: 'numbers.weeksCsv', timeZone: 'Pacific/Auckland' }), lines = linesOf(file.csv);
    assert.equal(file.filename, 'mission-weeks-2026-11-16.csv');
    assert.equal(lines.length, 1 + 40 * 8, 'every mission, with or without a run');
    assert.equal(lines.at(-1), '"Mission 39","2026-11-16",0,0,0,,,"Pacific/Auckland"');
    // A zone that is not a text, is empty, or is far too long is read as UTC, and the file says so.
    for (const timeZone of [undefined, null, 7, {}, ['Europe/Paris'], '', 'x'.repeat(5000), '../../etc/passwd', 'Europe/Paris\r\n=1+1']) {
      const out = await service.act({ action: 'numbers.weeksCsv', timeZone });
      assert.equal(out.filename, 'mission-weeks-2026-11-15.csv', String(timeZone).slice(0, 30));
      assert.equal(linesOf(out.csv).at(-1), '"Mission 39","2026-11-09",0,0,0,,,"UTC"');
    }
    // The name of a zone is written as the runtime writes it.
    assert.match((await service.act({ action: 'numbers.weeksCsv', timeZone: 'europe/paris' })).csv, /"Europe\/Paris"\r\n$/);
  } finally { service.dispose(); await service.idle?.(); await rm(root, { recursive: true, force: true, maxRetries: 5 }); }
});
