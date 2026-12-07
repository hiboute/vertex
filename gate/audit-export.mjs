// The audit trail as a CSV file, for admins: /__harness/api/audit/export.
//
// The trail (gate/audit.mjs) is read line by line and written to the answer as
// it goes, oldest first, so the gate never holds the whole file in memory.
//
// What is in the trail was typed by people and agents, and the file will be
// opened in a spreadsheet. So every cell is escaped as CSV, and a cell that a
// spreadsheet would run as a formula (it starts with = + - @, a tab or a
// return) gets a leading apostrophe, which makes it plain text.

import fs from 'node:fs'
import readline from 'node:readline'
import { kindName } from './audit.mjs'

export const COLUMNS = ['Time (UTC)', 'Who', 'Kind', 'Detail', 'Chat', 'Recorded by']

class RangeError400 extends Error { constructor(message) { super(message); this.status = 400 } }

/** One value as a CSV cell. */
export function csvCell(value) {
  let text = String(value ?? '')
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}
export const csvRow = (cells) => `${cells.map(csvCell).join(',')}\r\n`

const DAY = /^\d{4}-\d{2}-\d{2}$/
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/
function instant(text, endOfDay) {
  if (typeof text !== 'string' || text.length > 40) return NaN
  if (DAY.test(text)) {
    const at = Date.parse(`${text}T00:00:00.000Z`)
    // A day that does not exist (2026-02-31) is refused, not moved to March.
    if (!Number.isFinite(at) || new Date(at).toISOString().slice(0, 10) !== text) return NaN
    return endOfDay ? at + 86_400_000 - 1 : at
  }
  return INSTANT.test(text) ? Date.parse(text) : NaN
}

/**
 * The asked range as two instants (ms), both included.
 * `from` and `to` are a day (`2026-11-01`, counted in UTC, `to` to its last
 * millisecond) or a full instant; an empty `from` is the start of the trail,
 * an empty `to` is now. Throws an error with `status` 400 on anything else.
 */
export function parseRange({ from = '', to = '' } = {}, now = Date.now()) {
  const start = from ? instant(from, false) : 0
  const end = to ? instant(to, true) : now
  if (!Number.isFinite(start)) throw new RangeError400('The first day is not a date. Write it as 2026-11-01.')
  if (!Number.isFinite(end)) throw new RangeError400('The last day is not a date. Write it as 2026-11-30.')
  if (start > end) throw new RangeError400('The first day is after the last day.')
  return { start, end }
}

/** A file name that says what the file holds. */
export function exportName({ start, end }) {
  const day = (ms) => new Date(ms).toISOString().slice(0, 10)
  return start > 0 ? `audit-trail-${day(start)}-to-${day(end)}.csv` : `audit-trail-until-${day(end)}.csv`
}

/**
 * The CSV, piece by piece: a header line, then one line per entry in the
 * range, oldest first.
 * @param files - the trail's files, oldest first (`audit.files`).
 * @param filter - `{start, end, who, kind, q}`, as the page's filters.
 */
export async function* csvLines(files, { start = 0, end = Infinity, who = '', kind = '', q = '' } = {}) {
  // The mark tells a spreadsheet that the file is UTF-8.
  yield `﻿${csvRow(COLUMNS)}`
  const needle = String(q).toLowerCase()
  // Both files are opened before anything is read: a rotation during a slow
  // download renames them, and a file opened late would be the wrong one.
  const opened = []
  for (const name of files) {
    try { opened.push(await fs.promises.open(name, 'r')) } catch { /* absent: the trail is younger than its first rotation */ }
  }
  try {
  for (const handle of opened) {
    const input = handle.createReadStream({ encoding: 'utf8', autoClose: false })
    try {
      for await (const line of readline.createInterface({ input, crlfDelay: Infinity })) {
        if (!line) continue
        let entry
        try { entry = JSON.parse(line) } catch { continue }
        if (!entry || typeof entry !== 'object') continue
        const at = Date.parse(entry.at)
        if (!Number.isFinite(at) || at < start || at > end) continue
        if (who && entry.who !== who) continue
        if (kind && entry.kind !== kind) continue
        if (needle && !`${entry.detail} ${entry.who}`.toLowerCase().includes(needle)) continue
        yield csvRow([new Date(at).toISOString(), entry.who, kindName(entry.kind, entry.plugin), entry.detail, entry.sessionId ?? '', entry.source === 'agent' ? 'agent' : entry.source === 'plugin' ? `plugin ${entry.plugin ?? ''}`.trim() : 'gate'])
      }
    } finally { input.destroy() }
  }
  } finally { await Promise.all(opened.map((handle) => handle.close().catch(() => {}))) }
}

/**
 * Sends the CSV as a download. It waits when the browser reads slowly, and
 * stops reading the trail when the browser goes away.
 * @returns the number of entries sent.
 */
export async function sendCsv(res, lines, name) {
  res.writeHead(200, {
    'content-type': 'text/csv; charset=utf-8',
    'content-disposition': `attachment; filename="${String(name).replace(/[^A-Za-z0-9._-]/g, '_')}"`,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  let rows = -1 // the header line is not an entry
  try {
    for await (const piece of lines) {
      if (res.destroyed || res.writableEnded) break
      rows += 1
      if (!res.write(piece)) {
        // Whichever comes first ends the wait, and takes the other listener away with it.
        await new Promise((resolve) => {
          const done = () => { res.off('drain', done); res.off('close', done); resolve() }
          res.once('drain', done)
          res.once('close', done)
        })
      }
    }
  } finally { res.end() }
  return Math.max(0, rows)
}
