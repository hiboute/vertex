import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm, writeFile, appendFile, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAudit } from './audit.mjs';
import { csvCell, csvRow, parseRange, exportName, csvLines, sendCsv, COLUMNS } from './audit-export.mjs';

const collect = async (lines) => { let out = ''; for await (const piece of lines) out += piece; return out; };

test('a cell is escaped as CSV, and never starts a formula', () => {
  assert.equal(csvCell('plain text'), 'plain text');
  assert.equal(csvCell('a, b'), '"a, b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('two\nlines'), '"two\nlines"');
  assert.equal(csvCell(null), '');
  assert.equal(csvCell(42), '42');
  for (const start of ['=', '+', '-', '@', '\t', '\r']) assert.ok(csvCell(`${start}cmd|' /C calc'!A0`).replace(/^"/, '').startsWith(`'${start}`), `guards ${JSON.stringify(start)}`);
  assert.equal(csvCell('=HYPERLINK("http://x","y")'), `"'=HYPERLINK(""http://x"",""y"")"`);
  assert.equal(csvCell('-1'), `'-1`);
  // Only the first character matters to a spreadsheet.
  assert.equal(csvCell('a=b'), 'a=b');
  assert.equal(csvRow(['a', '=b', 'c,d']), `a,'=b,"c,d"\r\n`);
});

test('a range is two days in UTC or two instants, and anything else is refused', () => {
  const now = Date.parse('2026-11-11T12:00:00Z');
  assert.deepEqual(parseRange({from: '2026-11-01', to: '2026-11-10'}, now), {start: Date.parse('2026-11-01T00:00:00Z'), end: Date.parse('2026-11-10T23:59:59.999Z')});
  assert.deepEqual(parseRange({}, now), {start: 0, end: now});
  assert.deepEqual(parseRange({from: '2026-11-01T08:00:00+01:00', to: '2026-11-01T09:00:00Z'}, now), {start: Date.parse('2026-11-01T07:00:00Z'), end: Date.parse('2026-11-01T09:00:00Z')});
  assert.deepEqual(parseRange({from: '2026-11-05', to: '2026-11-05'}, now).end - parseRange({from: '2026-11-05', to: '2026-11-05'}, now).start, 86_400_000 - 1);
  for (const bad of [{from: 'yesterday'}, {to: '11/11/2026'}, {from: '2026-02-31'}, {from: '2026-11-10', to: '2026-11-01'}, {from: '2026-11-01' + ' '.repeat(60)}, {from: ['2026-11-01']}, {to: '2026-11-01T10:00'}]) {
    assert.throws(() => parseRange(bad, now), (e) => e.status === 400 && !e.message.includes(String.fromCharCode(0x2014)), JSON.stringify(bad));
  }
  assert.equal(exportName({start: Date.parse('2026-11-01T00:00:00Z'), end: Date.parse('2026-11-10T23:59:59.999Z')}), 'audit-trail-2026-11-01-to-2026-11-10.csv');
  assert.equal(exportName({start: 0, end: now}), 'audit-trail-until-2026-11-11.csv');
});

async function trail(t) {
  const dir = await mkdtemp(join(tmpdir(), 'vertex-audit-export-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  let at = Date.parse('2026-11-01T09:00:00Z');
  // A small file size, so the trail is in two files as it is after months of use.
  const audit = createAudit({authDir: dir, now: () => at, maxBytes: 300});
  const day = 86_400_000;
  audit.record({who: 'ada', kind: 'sign-in', detail: 'GitHub'}); at += day;
  audit.record({who: 'ada', kind: 'admin', detail: 'Allowed @bob as member, "for a week"'}); at += day;
  audit.record({who: 'bob', kind: 'remote-command', detail: '=cmd|\' /C calc\'!A0', sessionId: 'chat-1', source: 'agent'}); at += day;
  audit.record({who: 'bob', kind: 'remote-file', detail: 'Wrote /srv/app.conf', sessionId: 'chat-1', source: 'agent'}); at += day;
  audit.record({who: '@mallory', kind: 'sign-in-denied', detail: '+1 try'});
  return {dir, audit};
}

test('the export holds the entries of the range, oldest first, across both files', async (t) => {
  const {dir, audit} = await trail(t);
  assert.equal(audit.files.length, 2);
  assert.ok(audit.files.every((file) => file.startsWith(dir)));
  const all = await collect(csvLines(audit.files));
  const rows = all.split('\r\n');
  assert.equal(rows[0], `﻿${COLUMNS.join(',')}`);
  assert.equal(rows.length, 7); // header, five entries, the end of the last line
  assert.deepEqual(rows.slice(1, 6).map((row) => row.slice(0, 10)), ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05']);
  assert.equal(rows[2], '2026-11-02T09:00:00.000Z,ada,Admin action,"Allowed @bob as member, ""for a week""",,gate');
  // The command an agent ran and the name a stranger chose stay text in a spreadsheet.
  assert.equal(rows[3], `2026-11-03T09:00:00.000Z,bob,Remote command,'=cmd|' /C calc'!A0,chat-1,agent`);
  assert.equal(rows[5], `2026-11-05T09:00:00.000Z,'@mallory,Sign-in refused,'+1 try,,gate`);

  const some = await collect(csvLines(audit.files, parseRange({from: '2026-11-02', to: '2026-11-03'})));
  assert.deepEqual(some.split('\r\n').slice(1, -1).map((row) => row.slice(0, 10)), ['2026-11-02', '2026-11-03']);
  const bob = await collect(csvLines(audit.files, {who: 'bob', kind: 'remote-file'}));
  assert.equal(bob.split('\r\n').length, 3);
  assert.equal((await collect(csvLines(audit.files, {q: 'APP.CONF'}))).split('\r\n').length, 3);
});

test('damaged lines and missing files are skipped', async (t) => {
  const {dir, audit} = await trail(t);
  await appendFile(join(dir, 'audit.jsonl'), 'not json\n"a string"\n{"at":"never","who":"x","kind":"admin"}\n\n');
  assert.equal((await collect(csvLines(audit.files))).split('\r\n').length, 7);
  assert.equal(await collect(csvLines([join(dir, 'absent.jsonl')])), `﻿${COLUMNS.join(',')}\r\n`);
});

test('the answer is a streamed download with a safe file name', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'vertex-audit-export-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  // Larger than one socket buffer, so the writer has to wait for the reader.
  const line = (i) => `${JSON.stringify({at: new Date(Date.parse('2026-11-01T00:00:00Z') + i * 1000).toISOString(), who: 'ada', kind: 'admin', detail: `entry ${i} ${'x'.repeat(300)}`, source: 'gate'})}\n`;
  await writeFile(join(dir, 'audit.jsonl'), Array.from({length: 6000}, (_, i) => line(i)).join(''));
  let sent = null;
  const server = http.createServer(async (req, res) => { sent = await sendCsv(res, csvLines([join(dir, 'audit.1.jsonl'), join(dir, 'audit.jsonl')]), 'audit "trail"\r\n/../x.csv'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const response = await fetch(`http://127.0.0.1:${server.address().port}/`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'text/csv; charset=utf-8');
  assert.equal(response.headers.get('content-disposition'), 'attachment; filename="audit__trail____.._x.csv"');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('transfer-encoding'), 'chunked');
  const body = await response.text();
  assert.equal(body.split('\r\n').length, 6002);
  assert.equal(sent, 6000);
});

test('the page offers the export with a range, to admins who are already there', async () => {
  const {AUDIT_BODY} = await import('./audit.mjs');
  assert.ok(AUDIT_BODY.includes('/__harness/api/audit/export?'));
  assert.ok(AUDIT_BODY.includes('Export CSV'));
  assert.equal(AUDIT_BODY.includes(String.fromCharCode(0x2014)), false);
});

test('a rotation during a download loses no entry', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'audit-rotate-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const older = join(dir, 'audit.1.jsonl'), current = join(dir, 'audit.jsonl');
  const line = (at, detail) => `${JSON.stringify({ at, who: 'alice', kind: 'admin', detail })}\n`;
  await writeFile(older, line('2026-11-01T00:00:00.000Z', 'older entry'));
  await writeFile(current, line('2026-11-02T00:00:00.000Z', 'current entry'));
  const seen = [];
  for await (const row of csvLines([older, current])) {
    seen.push(row);
    if (row.includes('older entry')) {
      // The trail rotates while the older file is still being read.
      await rename(current, older);
      await writeFile(current, line('2026-11-03T00:00:00.000Z', 'entry after the rotation'));
    }
  }
  assert.ok(seen.some((row) => row.includes('older entry')));
  assert.ok(seen.some((row) => row.includes('current entry')), 'the file that rotated is still read');
});

test('a slow reader leaves no listener behind for each wait, and a reader that leaves stops the export', async () => {
  const {EventEmitter} = await import('node:events');
  // A response that asks the writer to wait after every piece.
  const slow = () => Object.assign(new EventEmitter(), {
    destroyed: false, writableEnded: false, wrote: 0, most: 0,
    writeHead() {}, end() { this.writableEnded = true; },
    write() { this.wrote += 1; this.most = Math.max(this.most, this.listenerCount('close'), this.listenerCount('drain')); setImmediate(() => this.emit('drain')); return false; },
  });
  const warnings = [];
  const onWarning = (w) => warnings.push(w.name);
  process.on('warning', onWarning);
  try {
    const res = slow();
    assert.equal(await sendCsv(res, (function* () { yield 'head\r\n'; for (let i = 0; i < 40; i += 1) yield `row ${i}\r\n`; })(), 'x.csv'), 40);
    assert.equal(res.wrote, 41);
    assert.ok(res.most <= 1, `at most one waiting listener, saw ${res.most}`);
    assert.equal(res.listenerCount('close') + res.listenerCount('drain'), 0);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(warnings, []);
    // The browser goes away during a wait: the export ends there, and the source is closed.
    const gone = slow();
    let closed = false, made = 0;
    gone.write = function () { this.wrote += 1; setImmediate(() => { this.destroyed = true; this.emit('close'); }); return false; };
    const rows = await sendCsv(gone, (function* () { try { for (;;) { made += 1; yield 'row\r\n'; } } finally { closed = true; } })(), 'x.csv');
    assert.equal(gone.wrote, 1);
    assert.equal(rows, 0);
    assert.ok(made <= 2);
    assert.equal(closed, true);
    assert.equal(gone.listenerCount('close') + gone.listenerCount('drain'), 0);
  } finally { process.off('warning', onWarning); }
});
