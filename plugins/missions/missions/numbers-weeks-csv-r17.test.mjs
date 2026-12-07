/** Round 11: the last 8 weeks of the numbers per mission, as a CSV file that Excel reads. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CSV_MARK, numbersCache, weeksCsv, weeksFilename } from './numbers.js';
import { createStore } from './store.js';
import { createMissionService } from './index.js';

const NOW = Date.parse('2026-11-11T09:00:00.000Z');
const run = (missionId, createdAt, status = 'verified', ms = 60_000) => ({ id: `r-${missionId}-${createdAt}`, missionId, createdAt, finishedAt: createdAt, status, revision: 1, steps: ms === null ? [{ id: 's' }] : [{ id: 's', usage: { ms, tokens: 10, untracked: 0 } }] });
const missions = [{ id: 'a', title: 'Élan, "weekly"', revision: 1 }, { id: 'b', title: '=HYPERLINK("http://x")', revision: 1 }, { id: 'c', title: '-1+1\nsecond line', revision: 1 }, { id: 'd', title: '@sum', revision: 1 }, { id: 'e', title: '+plus', revision: 1 }];
const runs = [run('a', '2026-11-10T10:00:00.000Z', 'verified', 90_000), run('a', '2026-11-08T23:30:00.000Z', 'verified', 30_000), run('a', '2026-10-01T10:00:00.000Z', 'failed', 600_400), run('a', '2026-11-11T08:00:00.000Z', 'running', null)];

test('one line per mission and week, the oldest first, with the mark, CRLF and commas', () => {
  const csv = weeksCsv(numbersCache()(missions, runs, NOW, 'UTC'));
  assert.ok(csv.startsWith(CSV_MARK), 'the byte order mark comes first');
  assert.ok(csv.endsWith('\r\n')); assert.equal(csv.includes(String.fromCharCode(0x2014)), false);
  const lines = csv.slice(1).split('\r\n').slice(0, -1);
  assert.equal(lines[0], 'mission,week_from,runs,ended,verified,verified_percent,median_running_seconds,time_zone');
  assert.equal(lines.length, 1 + missions.length * 8);
  assert.deepEqual(lines.slice(1, 9), [
    '"Élan, ""weekly""","2026-09-21",0,0,0,,,"UTC"',
    '"Élan, ""weekly""","2026-09-28",1,1,0,0,600,"UTC"',
    '"Élan, ""weekly""","2026-10-05",0,0,0,,,"UTC"',
    '"Élan, ""weekly""","2026-10-12",0,0,0,,,"UTC"',
    '"Élan, ""weekly""","2026-10-19",0,0,0,,,"UTC"',
    '"Élan, ""weekly""","2026-10-26",0,0,0,,,"UTC"',
    '"Élan, ""weekly""","2026-11-02",1,1,1,100,30,"UTC"',
    '"Élan, ""weekly""","2026-11-09",2,1,1,100,90,"UTC"',
  ]);
});

test('a title a spreadsheet would run as a formula is written as text, and stays on one line', () => {
  const lines = weeksCsv(numbersCache()(missions, runs, NOW, 'UTC')).slice(1).split('\r\n');
  assert.ok(lines[9].startsWith('"\'=HYPERLINK(""http://x"")",'));
  assert.ok(lines[17].startsWith('"\'-1+1 second line",'));
  assert.ok(lines[25].startsWith('"\'@sum",'));
  assert.ok(lines[33].startsWith('"\'+plus",'));
  for (const line of lines.slice(1, -1)) assert.equal(line.split('","').length >= 2 && /^"[^=+\-@]/.test(line), true, line);
});

test('the weeks are those of the time zone asked for, and the file says which', () => {
  const paris = weeksCsv(numbersCache()(missions, runs, NOW, 'Europe/Paris')).slice(1).split('\r\n');
  // Sunday 8 November at 23:30 UTC is already Monday in Paris: this week has three runs there.
  assert.equal(paris[7], '"Élan, ""weekly""","2026-11-02",0,0,0,,,"Europe/Paris"');
  assert.equal(paris[8], '"Élan, ""weekly""","2026-11-09",3,2,2,100,60,"Europe/Paris"');
  assert.match(weeksCsv({ timeZone: 'Not/AZone', rows: [{ title: 't', weeks: { weeks: [{ from: '2026-11-09', runs: 0, ended: 0, verified: 0, rate: null, medianMs: null }] } }] }), /"UTC"\r\n$/);
  assert.equal(weeksCsv({ rows: [{ title: 'no weeks' }] }), `${CSV_MARK}mission,week_from,runs,ended,verified,verified_percent,median_running_seconds,time_zone\r\n`);
  assert.equal(weeksFilename({ at: '2026-11-11T09:00:00.000Z' }), 'mission-weeks-2026-11-11.csv');
  assert.equal(weeksFilename({}), 'mission-weeks-today.csv');
});

test('the service gives the file for the zone of the page', async () => {
  const root = await mkdtemp(join(tmpdir(), 'missions-weeks-csv-'));
  const store = createStore(join(root, 'state.json'));
  const service = createMissionService({ store, sc: {}, backgroundLane: async () => {}, clock: () => new Date(NOW) });
  try {
    const { mission } = await service.act({ action: 'mission.create', mission: { title: 'Weekly', objective: 'Do the weekly work', cwd: root, checks: [{ id: 'ok', kind: 'file_exists', label: 'ok', path: 'ok.txt' }], steps: [{ id: 'work', title: 'Work', prompt: 'Do it.' }] } });
    await store.update((data) => { data.runs.push(run(mission.id, '2026-11-08T23:30:00.000Z')); });
    const utc = await service.act({ action: 'numbers.weeksCsv' }), paris = await service.act({ action: 'numbers.weeksCsv', timeZone: 'Europe/Paris' });
    assert.equal(utc.filename, 'mission-weeks-2026-11-11.csv');
    assert.deepEqual(utc.csv.split('\r\n').slice(7, 9), ['"Weekly","2026-11-02",1,1,1,100,60,"UTC"', '"Weekly","2026-11-09",0,0,0,,,"UTC"']);
    assert.deepEqual(paris.csv.split('\r\n').slice(7, 9), ['"Weekly","2026-11-02",0,0,0,,,"Europe/Paris"', '"Weekly","2026-11-09",1,1,1,100,60,"Europe/Paris"']);
    assert.match((await service.act({ action: 'numbers.weeksCsv', timeZone: 'Nowhere/Else' })).csv, /"UTC"\r\n$/);
  } finally { service.dispose(); await service.idle?.(); await rm(root, { recursive: true, force: true, maxRetries: 5 }); }
});
