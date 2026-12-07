// Seven days of history for the Status page: a few numbers of the harness,
// read every five minutes and drawn as small charts.
//
// Each sample is one short object: `t` (ms), `mem` (bytes the harness holds),
// `agents` (people whose agent runs), `active` and `queued` (model requests),
// `model` (1 when the model route answered, 0 when it did not, null when no
// route is set) and `errors` (errors recorded since the sample before).
//
// Kept in <auth dir>/status-history.json, at most `keepMs / everyMs` samples
// (2016 for seven days), so the charts survive a restart. Nothing here is a
// secret or names a person.

import fs from 'node:fs'

const FIELDS = ['mem', 'agents', 'active', 'queued', 'model', 'errors']
const whole = (v) => (Number.isFinite(v) && v >= 0 ? Math.round(v) : null)

/**
 * One sample from what the gate knows now.
 * @param raw - `{snapshot, guard, errorTotal, rss}`: the status snapshot, the
 *   guard's state, how many errors were ever counted, the gate's own memory.
 * @param previousTotal - `errorTotal` of the sample before, or null.
 */
export function toPoint(raw, t, previousTotal = null) {
  const snapshot = raw?.snapshot ?? {}
  const counts = snapshot.scheduler?.counts ?? {}
  const total = whole(raw?.errorTotal)
  return {
    t,
    // The whole container when its control group says so, else the gate alone.
    mem: whole(raw?.guard?.container?.used) ?? whole(raw?.rss),
    agents: Array.isArray(snapshot.people) ? snapshot.people.filter((p) => p?.running).length : null,
    active: snapshot.scheduler ? whole(counts.active) ?? 0 : null,
    queued: snapshot.scheduler ? whole(counts.queued) ?? 0 : null,
    model: snapshot.model?.configured ? (snapshot.model.ok ? 1 : 0) : null,
    // The total only grows while the gate runs. A lower total means the gate
    // restarted and counts again from zero: all of it is new.
    errors: total === null || previousTotal === null ? 0 : total < previousTotal ? total : total - previousTotal,
  }
}

/** A stored sample is kept only when it has a time and nothing but numbers. */
function clean(point) {
  if (!point || !Number.isFinite(point.t)) return null
  const out = { t: point.t }
  for (const key of FIELDS) out[key] = whole(point[key])
  return out
}

export function createHistory({ storagePath, read, now = Date.now, everyMs = 5 * 60_000, keepMs = 7 * 86_400_000, firstMs = 30_000, log = () => {} } = {}) {
  const max = Math.max(1, Math.ceil(keepMs / everyMs))
  let points = [], lastTotal = null, timer = null, first = null, busy = false
  if (storagePath) {
    try {
      const saved = JSON.parse(fs.readFileSync(storagePath, 'utf8'))
      if (Array.isArray(saved?.points)) points = saved.points.map(clean).filter(Boolean)
      if (Number.isFinite(saved?.errorTotal)) lastTotal = saved.errorTotal
    } catch { /* first start, or an unreadable file: start empty */ }
  }
  const prune = () => {
    const oldest = now() - keepMs
    points = points.filter((p) => p.t >= oldest && p.t <= now() + everyMs).slice(-max)
  }
  prune()
  const save = () => {
    if (!storagePath) return
    try {
      fs.writeFileSync(`${storagePath}.tmp`, JSON.stringify({ version: 1, errorTotal: lastTotal, points }), { mode: 0o600 })
      fs.renameSync(`${storagePath}.tmp`, storagePath)
    } catch (e) { log(`history: not saved: ${e.message}`) }
  }

  /** Takes one sample now. A failed read is skipped: the chart shows a gap. */
  async function tick() {
    if (busy) return null
    busy = true
    try {
      const raw = await read()
      const point = toPoint(raw, now(), lastTotal)
      if (Number.isFinite(raw?.errorTotal)) lastTotal = raw.errorTotal
      points.push(point)
      prune()
      save()
      return point
    } catch (e) {
      log(`history: no sample: ${e?.message ?? e}`)
      return null
    } finally { busy = false }
  }

  return {
    tick,
    /** `{everyMs, keepMs, points}`, oldest first. */
    list: () => { prune(); return { everyMs, keepMs, points } },
    start() {
      if (timer || everyMs <= 0) return
      // After a restart the first sample waits for the guard's first look,
      // and is skipped when the last one is still fresh.
      first = setTimeout(() => { if (!points.length || now() - points.at(-1).t >= everyMs / 2) tick() }, firstMs)
      first.unref?.()
      timer = setInterval(tick, everyMs)
      timer.unref?.()
    },
    stop() { clearTimeout(first); clearInterval(timer); timer = null; first = null },
  }
}

/**
 * One chart as an SVG string. It runs in the page (gate/status.mjs puts its
 * source there), so it uses nothing from outside itself.
 * @param points - the samples, oldest first.
 * @param key - the field to draw.
 * @param options - `{from, to, everyMs, kind, label}`; kind `line` (default)
 *   or `updown` (a strip that is red where the value was 0).
 */
export function historyChart(points, key, options) {
  const o = options || {}
  const W = 300, H = 56, pad = 3
  const to = o.to, from = o.from, span = Math.max(1, to - from)
  const step = o.everyMs || 300000
  const text = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';')
  const x = (t) => Math.round(((t - from) / span) * W * 10) / 10
  const seen = points.filter((p) => p && p.t >= from && p.t <= to && typeof p[key] === 'number')
  const open = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="' + H + '" preserveAspectRatio="none" role="img" aria-label="' + text(o.label || key) + '" style="display:block">'
  const base = '<line x1="0" y1="' + (H - 0.5) + '" x2="' + W + '" y2="' + (H - 0.5) + '" stroke="var(--line)" stroke-width="1" vector-effect="non-scaling-stroke"/>'
  if (!seen.length) return open + base + '</svg>'
  // Samples further apart than three periods are not joined: the harness was
  // down or could not measure, and a straight line across would hide that.
  const runs = []
  for (const p of seen) {
    const run = runs[runs.length - 1]
    if (run && p.t - run[run.length - 1].t <= step * 3) run.push(p)
    else runs.push([p])
  }
  let body = ''
  if (o.kind === 'updown') {
    const w = Math.max(0.6, (step / span) * W)
    for (const p of seen) body += '<rect x="' + x(p.t) + '" y="' + (p[key] ? H - 14 : pad) + '" width="' + Math.round(w * 10) / 10 + '" height="' + (p[key] ? 12 : H - pad - 2) + '" fill="' + (p[key] ? 'var(--accent,#4d6bfe)' : 'var(--danger,#e5484d)') + '"/>'
    return open + body + base + '</svg>'
  }
  const top = Math.max(1, ...seen.map((p) => p[key]))
  const y = (v) => Math.round((H - 2 - (v / top) * (H - 2 - pad)) * 10) / 10
  for (const run of runs) {
    if (run.length === 1) { body += '<circle cx="' + x(run[0].t) + '" cy="' + y(run[0][key]) + '" r="1.5" fill="var(--accent,#4d6bfe)"/>'; continue }
    const line = run.map((p) => x(p.t) + ',' + y(p[key])).join(' ')
    body += '<polygon points="' + x(run[0].t) + ',' + (H - 1) + ' ' + line + ' ' + x(run[run.length - 1].t) + ',' + (H - 1) + '" fill="var(--accent,#4d6bfe)" opacity="0.14"/>'
      + '<polyline points="' + line + '" fill="none" stroke="var(--accent,#4d6bfe)" stroke-width="1.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>'
  }
  return open + body + base + '</svg>'
}
