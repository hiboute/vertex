import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { KEEP_CHANGES, MAX_UNTIL_MS, MODULES, SWITCHES_BODY, changeOf, createSwitches, refusal } from './switches.mjs'
import { switchesPage } from './pages.mjs'

// Two switches as plugins bring them (plugin.json `switches`, gate/plugins.mjs): the rig's gate has them beside its own.
const PLUGIN_MODULES = [
  { id: 'studio', name: 'Studio (images and videos)', routes: ['/api/studio'], rows: ['Studio'], does: 'Hides Studio in the sidebar and refuses its page and new images and videos.', doesNot: 'A job already sent to the Sparks finishes there.', plugin: 'studio' },
  { id: 'sparks', name: 'Sparks panel', routes: ['/api/spark-console'], rows: ['Sparks'], does: 'Hides Sparks in the sidebar and refuses its page.', doesNot: 'The Sparks keep serving, and the test set still reads them.', plugin: 'sparks' },
]

function rig(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switches-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const clock = { ms: Date.parse('2026-11-11T10:00:00Z') }
  const file = path.join(dir, 'switches.json')
  const logs = []
  const back = []
  const make = () => createSwitches({ storagePath: file, modules: PLUGIN_MODULES, now: () => clock.ms, log: (line) => logs.push(line), onBack: (module, entry) => back.push({ id: module.id, ...entry }), everyMs: 0 })
  return { dir, file, clock, logs, back, make, gate: make() }
}

test('every module says what its switch does and does not do, and names real routes', () => {
  const ids = new Set()
  for (const m of MODULES) {
    assert.match(m.id, /^[a-z-]+$/)
    assert.ok(!ids.has(m.id)); ids.add(m.id)
    assert.ok(m.name && m.does.length > 20 && m.doesNot.length > 20, m.id)
    assert.ok(m.routes.length > 0, m.id)
    for (const route of m.routes) assert.match(route, /^\/(api|__harness\/api|__voicebox|__hooks|__foundry)(\/[a-z-]+)*$/, route)
    for (const text of [m.name, m.does, m.doesNot]) assert.ok(!text.includes(String.fromCharCode(0x2014)))
  }
  // The modules the owner named are all there.
  for (const id of ['missions', 'compare', 'voice', 'knowledge', 'journal']) assert.ok(ids.has(id), id)
  // What nobody could turn back on is not switchable: the pages of the gate itself and the core of the app.
  for (const m of MODULES) for (const route of m.routes) {
    assert.ok(!'/__harness/api/switches'.startsWith(route) && !'/__harness/switches'.startsWith(route))
    assert.notEqual(route, '/api/workbench')
    assert.notEqual(route, '/api')
  }
})

// Missions and Compare are plugins now (acme/vertex-plugins): their routes are checked there.
test('the routes named by the switches exist in the bundles they belong to', () => {
  const root = new URL('../', import.meta.url)
  const read = (name) => fs.readFileSync(new URL(name, root), 'utf8')
  assert.ok(read('project-memory/index.js').includes('/api/project-memory'))
  assert.ok(read('workbench/index.js').includes("'/api/workbench/journal'"))
  assert.ok(read('voice/index.js').includes("'/api/voice/answer'"))
  assert.ok(read('gate/voice.mjs').includes("PATH = '/__harness/api/voice'"))
  for (const [dir, route] of [['automations', '/api/automations']]) assert.ok(read(`${dir}/index.js`).includes(route), route)
  // And the sidebar rows carry the names the style hides.
  assert.ok(read('project-memory/client.js').includes("label: () => 'Knowledge'"))
  assert.ok(/'nav': 'Automations'/.test(read('automations/client.js')))
})

test('everything is on at first: nothing is refused and nothing is hidden', (t) => {
  const { gate, file } = rig(t)
  assert.ok(gate.list().every((m) => m.on && m.by === null && m.at === null))
  assert.equal(gate.blocked('/api/missions/state'), null)
  assert.equal(gate.css(), '')
  assert.equal(gate.tag(), '')
  assert.ok(!fs.existsSync(file))
})

test('a module turned off refuses its routes and hides its row, with who and when', (t) => {
  const { gate, file, clock } = rig(t)
  const out = gate.set('missions', false, 'ada')
  assert.deepEqual({ on: out.on, changed: out.changed, id: out.module.id }, { on: false, changed: true, id: 'missions' })
  for (const route of ['/api/missions', '/api/missions/state', '/api/missions/runs/abc']) assert.equal(gate.blocked(route)?.id, 'missions', route)
  // A path that only starts with the same letters is another module's.
  for (const route of ['/api/missions-other', '/api/mission', '/api/workbench/feed', '/', '/api/project-memory/state', undefined]) assert.equal(gate.blocked(route), null, String(route))
  assert.equal(gate.css(), 'nav[aria-label="Global panels"]>button[aria-label="Missions"]{display:none!important}')
  // With the style, the names of the hidden rows for the Cmd+K palette (workbench/client.js).
  assert.equal(gate.tag(), `<style data-harness-switches>${gate.css()}</style><meta name="harness-switched-off" content="[&quot;Missions&quot;]">`)
  assert.equal(refusal(out.module), 'Missions is turned off by an admin of this harness.')
  const row = gate.list().find((m) => m.id === 'missions')
  assert.deepEqual({ on: row.on, by: row.by, at: row.at }, { on: false, by: 'ada', at: '2026-11-11T10:00:00.000Z' })
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { version: 1, off: { missions: { by: 'ada', at: '2026-11-11T10:00:00.000Z' } }, history: [{ id: 'missions', on: false, by: 'ada', at: '2026-11-11T10:00:00.000Z' }] })
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  // The same again changes nothing, and keeps who did it first.
  clock.ms += 60_000
  assert.equal(gate.set('missions', false, 'bob').changed, false)
  assert.equal(gate.list().find((m) => m.id === 'missions').by, 'ada')
  // Back on: its routes answer again, and the page says who turned it on.
  assert.equal(gate.set('missions', true, 'bob').changed, true)
  assert.equal(gate.blocked('/api/missions/state'), null)
  assert.equal(gate.css(), '')
  const back = gate.list().find((m) => m.id === 'missions')
  assert.deepEqual({ on: back.on, by: back.by, at: back.at }, { on: true, by: 'bob', at: '2026-11-11T10:01:00.000Z' })
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).off, {})
})

test('what is off stays off across a restart of the gate', (t) => {
  const { gate, make } = rig(t)
  gate.set('voice', false, 'ada')
  gate.set('automations', false, 'ada')
  const again = make()
  assert.deepEqual(again.list().filter((m) => !m.on).map((m) => m.id), ['voice', 'automations'])
  assert.equal(again.blocked('/__harness/api/voice/speak')?.id, 'voice')
  assert.equal(again.blocked('/api/voice/answer')?.id, 'voice')
  assert.equal(again.blocked('/__hooks')?.id, 'automations')
  // Voice has no sidebar row; Automations has one per language.
  assert.equal(again.css(), 'nav[aria-label="Global panels"]>button[aria-label="Automations"],nav[aria-label="Global panels"]>button[aria-label="自动化"]{display:none!important}')
})

test('a bad request changes nothing, and a broken file is said, not obeyed', (t) => {
  const { gate, file, logs, make, dir } = rig(t)
  assert.throws(() => gate.set('workbench', false, 'ada'), (e) => e.status === 404)
  assert.throws(() => gate.set('__proto__', false, 'ada'), (e) => e.status === 404)
  assert.throws(() => gate.set(42, false, 'ada'), (e) => e.status === 404)
  assert.throws(() => gate.set('missions', 'off', 'ada'), (e) => e.status === 400)
  assert.throws(() => gate.set('missions', undefined, 'ada'), (e) => e.status === 400)
  assert.ok(gate.list().every((m) => m.on))
  fs.writeFileSync(file, '{ not json')
  assert.ok(make().list().every((m) => m.on))
  assert.equal(logs.length, 1)
  // A file written by hand: unknown modules and odd values are left out.
  fs.writeFileSync(file, JSON.stringify({ off: { missions: { by: 'ada', at: 'x' }, nope: { by: 'x' }, studio: 'yes', constructor: { by: 'x' } } }))
  assert.deepEqual(make().list().filter((m) => !m.on).map((m) => m.id), ['missions'])
  // The volume refuses the write: the switch says so and stays as it was.
  const lost = createSwitches({ storagePath: path.join(dir, 'absent', 'switches.json') })
  assert.throws(() => lost.set('missions', false, 'ada'), (e) => e.status === 500 && /could not be saved/.test(e.message))
  assert.equal(lost.blocked('/api/missions'), null)
})

test('the page lists each module with what its switch does, as text', async () => {
  const html = switchesPage()
  assert.ok(html.includes('Feature switches'))
  assert.ok(!html.includes(String.fromCharCode(0x2014)))
  const script = SWITCHES_BODY.match(/<script>([\s\S]*?)<\/script>/)[1]
  const rows = { innerHTML: '', addEventListener() {} }, msg = { textContent: '', className: '' }
  const evil = '<img src=x onerror=alert(1)>'
  const context = {
    document: { querySelector: (s) => (s === '#rows' ? rows : msg) },
    fetch: async () => ({ ok: true, json: async () => ({ modules: [{ id: 'missions', name: `Missions ${evil}`, does: 'Hides it.', doesNot: 'Stops nothing.', on: false, by: `ada${evil}`, at: '2026-11-11T10:00:00.000Z' }, { id: 'voice', name: 'Voice', does: 'a', doesNot: 'b', on: true, by: null, at: null }] }) }),
    confirm: () => true, Date, String, JSON,
  }
  vm.runInNewContext(script, context)
  await new Promise((r) => setTimeout(r, 10))
  assert.ok(!rows.innerHTML.includes('<img'))
  assert.match(rows.innerHTML, /data-module="missions"[\s\S]*>Off<[\s\S]*Turned off by @ada[\s\S]*data-on="1"[\s\S]*>Turn on</)
  assert.match(rows.innerHTML, /data-module="voice"[\s\S]*>On<[\s\S]*data-on="0"[\s\S]*>Turn off</)
  assert.match(rows.innerHTML, /Off does:<\/b> Hides it\.[\s\S]*Off does not:<\/b> Stops nothing\./)
})

test('Compare off refuses the start of a comparison too, and leaves the rest of Compute alone', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vx-switch-compare-'))
  const gate = createSwitches({ storagePath: `${dir}/switches.json` })
  gate.set('compare', false, 'ada')
  for (const route of ['/api/compute-lab/compare', '/api/compute-lab/compare/act']) assert.equal(gate.blocked(route)?.id, 'compare', route)
  for (const route of ['/api/compute-lab/act', '/api/compute-lab/state']) assert.equal(gate.blocked(route), null, route)
})

test('off until a time: the module comes back on by itself, once, and it is said', (t) => {
  const { gate, file, clock, back, logs } = rig(t)
  const T0 = clock.ms, until = new Date(T0 + 2 * 3600_000).toISOString()
  const out = gate.set('missions', false, 'ada', { until })
  assert.deepEqual({ on: out.on, until: out.until, changed: out.changed }, { on: false, until, changed: true })
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).off.missions, { by: 'ada', at: new Date(T0).toISOString(), until })
  const row = () => gate.list().find((m) => m.id === 'missions')
  assert.deepEqual({ on: row().on, until: row().until, auto: row().auto }, { on: false, until, auto: false })
  // Another module is off with no time: it never comes back by itself.
  gate.set('studio', false, 'ada')
  clock.ms = T0 + 2 * 3600_000 - 1
  assert.equal(gate.blocked('/api/missions/state')?.id, 'missions')
  assert.deepEqual(gate.expire(), [])
  assert.deepEqual(back, [])
  // The time comes: the first request after it already passes, with no timer.
  clock.ms = T0 + 2 * 3600_000
  assert.equal(gate.blocked('/api/missions/state'), null)
  assert.equal(gate.isOff('missions'), false)
  assert.ok(!gate.tag().includes('Missions'))
  assert.deepEqual(back, [{ id: 'missions', by: 'ada', at: new Date(T0).toISOString(), until }])
  assert.match(logs.join('\n'), /Missions is on again by itself/)
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).off), ['studio'])
  assert.deepEqual({ on: row().on, by: row().by, at: row().at, until: row().until, auto: row().auto }, { on: true, by: 'ada', at: new Date(clock.ms).toISOString(), until: null, auto: true })
  // Looking again says nothing twice, and Studio is still off a year later.
  clock.ms += 365 * 86_400_000
  assert.deepEqual(gate.expire(), [])
  assert.equal(back.length, 1)
  assert.equal(gate.isOff('studio'), true)
  assert.equal(gate.list().find((m) => m.id === 'studio').until, null)
})

test('off until a time survives a restart, also when the time passed while the gate was down', (t) => {
  const { gate, make, clock, back, file } = rig(t)
  const T0 = clock.ms
  gate.set('missions', false, 'ada', { until: new Date(T0 + 3600_000).toISOString() })
  gate.set('knowledge', false, 'ada', { until: new Date(T0 + 5 * 3600_000).toISOString() })
  clock.ms = T0 + 1800_000
  const again = make()
  assert.deepEqual(again.list().filter((m) => !m.on).map((m) => [m.id, m.until]), [['missions', new Date(T0 + 3600_000).toISOString()], ['knowledge', new Date(T0 + 5 * 3600_000).toISOString()]])
  assert.equal(again.blocked('/api/missions')?.id, 'missions')
  // Down from before the first time until after it: at the start, Missions is on and Knowledge is not.
  clock.ms = T0 + 2 * 3600_000
  const later = make()
  assert.equal(later.blocked('/api/missions'), null)
  assert.equal(later.blocked('/api/project-memory/state')?.id, 'knowledge')
  assert.deepEqual(back.map((entry) => entry.id), ['missions'])
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).off), ['knowledge'])
  // A time written by hand that is no time: the module stays off, with no time.
  fs.writeFileSync(file, JSON.stringify({ off: { studio: { by: 'ada', at: 'x', until: 'tomorrow' } } }))
  assert.deepEqual(make().list().filter((m) => !m.on).map((m) => [m.id, m.until]), [['studio', null]])
})

test('the time of "off until": checked, changed for a module that is already off, dropped by turning on', (t) => {
  const { gate, clock, back } = rig(t)
  const T0 = clock.ms, at = (ms) => new Date(T0 + ms).toISOString()
  for (const bad of ['soon', {}, [], true, at(-60_000), at(30_000), at(MAX_UNTIL_MS + 60_000), NaN]) assert.throws(() => gate.set('missions', false, 'ada', { until: bad }), (e) => e.status === 400, JSON.stringify(bad))
  assert.equal(gate.isOff('missions'), false)
  // No time, an empty one, null: off until an admin turns it on.
  assert.equal(gate.set('missions', false, 'ada', { until: '' }).until, null)
  assert.equal(gate.set('missions', false, 'ada', { until: null }).changed, false)
  // A time for what is already off, then another, then none.
  assert.deepEqual([gate.set('missions', false, 'bob', { until: at(3600_000) }).changed, gate.list()[0].until, gate.list()[0].by], [true, at(3600_000), 'bob'])
  assert.equal(gate.set('missions', false, 'ada', { until: at(3600_000) }).changed, false)
  assert.equal(gate.set('missions', false, 'ada', { until: T0 + 7200_000 }).until, at(7200_000), 'a number of ms is a time too')
  assert.equal(gate.set('missions', false, 'ada').changed, true)
  assert.equal(gate.list()[0].until, null)
  // Turned on by hand before its time: the time is gone, and nothing "comes back" later.
  gate.set('missions', false, 'ada', { until: at(3600_000) })
  assert.equal(gate.set('missions', true, 'bob', { until: at(3600_000) }).until, null)
  clock.ms = T0 + 2 * 3600_000
  assert.deepEqual(gate.expire(), [])
  assert.deepEqual(back, [])
  assert.deepEqual({ on: gate.list()[0].on, by: gate.list()[0].by, auto: gate.list()[0].auto }, { on: true, by: 'bob', auto: false })
})

test('the timer looks at the times when no request comes, and a volume that refuses does not keep a module off', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switches-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const clock = { ms: Date.parse('2026-11-11T10:00:00Z') }, back = [], logs = []
  const file = path.join(dir, 'state', 'switches.json')
  fs.mkdirSync(path.dirname(file))
  const gate = createSwitches({ storagePath: file, modules: PLUGIN_MODULES, now: () => clock.ms, onBack: (module) => back.push(module.id), log: (line) => logs.push(line), everyMs: 5 })
  t.after(() => gate.dispose())
  gate.set('sparks', false, 'ada', { until: new Date(clock.ms + 60_000).toISOString() })
  gate.start()
  gate.start()
  await new Promise((r) => setTimeout(r, 30))
  assert.deepEqual(back, [])
  // The folder is gone when the time comes: the write fails, the module is on all the same.
  fs.rmSync(path.dirname(file), { recursive: true })
  clock.ms += 60_000
  await new Promise((r) => setTimeout(r, 40))
  assert.deepEqual(back, ['sparks'])
  assert.equal(gate.isOff('sparks'), false)
  assert.match(logs.join('\n'), /switches: could not save/)
})

test('the page: off for a while or until a chosen time, and the row says when it comes back', async () => {
  const script = SWITCHES_BODY.match(/<script>([\s\S]*?)<\/script>/)[1]
  const handlers = {}, rows = { innerHTML: '', addEventListener: (type, fn) => { handlers[type] = fn } }, msg = { textContent: '', className: '' }
  const pick = { value: '', dataset: { for: 'voice' } }, at = { value: '', hidden: true, min: '' }
  const modules = [
    { id: 'missions', name: 'Missions', does: 'a', doesNot: 'b', on: false, by: 'ada', at: '2026-11-11T10:00:00.000Z', until: '2026-11-11T12:00:00.000Z', auto: false },
    { id: 'studio', name: 'Studio', does: 'a', doesNot: 'b', on: true, by: 'ada', at: '2026-11-11T09:00:00.000Z', until: null, auto: true },
    { id: 'voice', name: 'Voice', does: 'a', doesNot: 'b', on: true, by: null, at: null, until: null, auto: false },
  ]
  const sent = [], asked = []
  const context = {
    document: { querySelector: (s) => (s === '#rows' ? rows : s === '#msg' ? msg : s.startsWith('select[data-for="voice"]') ? pick : s.startsWith('input[data-at="voice"]') ? at : null) },
    fetch: async (url, init) => { if (init.method === 'POST') sent.push(JSON.parse(init.body)); return { ok: true, json: async () => ({ modules }) } },
    confirm: (text) => { asked.push(text); return true },
  }
  vm.runInNewContext(script, context)
  await new Promise((r) => setTimeout(r, 10))
  assert.match(rows.innerHTML, /data-module="missions"[\s\S]*?data-state[^>]*>Off until [^<]+<[\s\S]*?data-who[^>]*>Off until [^<]+, then on again by itself\. Turned off by @ada, /)
  assert.match(rows.innerHTML, /data-module="studio"[\s\S]*?>On<[\s\S]*?Came back on by itself, [^<]+ \(it was turned off by @ada\)\./)
  // Only a module that is on offers how long it stays off.
  assert.deepEqual([...rows.innerHTML.matchAll(/<select data-for="([^"]+)"/g)].map((m) => m[1]), ['studio', 'voice'])
  assert.match(rows.innerHTML, /<option value="">Off until I turn it back on<\/option><option value="1">Off for 1 hour<\/option><option value="4">Off for 4 hours<\/option><option value="24">Off for 24 hours<\/option><option value="at">Off until a time I choose<\/option>/)
  const click = (on) => handlers.click({ target: { closest: () => ({ dataset: { set: 'voice', on: on ? '1' : '0', name: 'Voice' }, disabled: false }) } })
  // No time chosen: as before.
  await click(false)
  assert.deepEqual(sent.pop(), { id: 'voice', on: false, until: null })
  assert.equal(asked.pop(), 'Turn Voice off for everyone?')
  // For four hours: the time is worked out in the page.
  pick.value = '4'
  const before = Date.now()
  await click(false)
  const four = Date.parse(sent.pop().until)
  assert.ok(four >= before + 4 * 3600_000 && four <= Date.now() + 4 * 3600_000)
  assert.match(asked.pop(), /^Turn Voice off for everyone, until .+\?$/)
  assert.match(msg.textContent, /^Voice is now off until .+\. It comes back on by itself\.$/)
  // A time I choose: the field shows with one hour from now in it, and an empty field is refused in words.
  pick.value = 'at'
  handlers.change({ target: { closest: () => pick } })
  assert.equal(at.hidden, false)
  assert.match(at.value, /^\d{4}-\d\d-\d\dT\d\d:\d\d$/)
  await click(false)
  assert.equal(Date.parse(sent.pop().until), new Date(at.value).getTime())
  at.value = ''
  await click(false)
  assert.equal(sent.length, 0)
  assert.deepEqual([msg.textContent, msg.className], ['Choose the date and the hour it comes back on.', 'small danger'])
  // Turning on sends no time.
  await click(true)
  assert.deepEqual(sent.pop(), { id: 'voice', on: true })
})

test('a file with odd entries: a time that is no time stays off, a module that does not exist is nobody, odd paths are not a way in', (t) => {
  const { file, make, clock, back } = rig(t)
  const at = (ms) => new Date(clock.ms + ms).toISOString()
  fs.writeFileSync(file, JSON.stringify({ version: 1, off: {
    missions: { by: 'ada', at: at(-1000), until: 'next week' }, knowledge: { by: 'ada', at: at(-1000), until: clock.ms + 3600_000 },
    studio: { by: 'x'.repeat(500), at: 'y'.repeat(500), until: at(400 * 86_400_000) }, sparks: 'off', journal: null, constructor: { by: 'eve' }, nope: { by: 'eve' },
  } }))
  const gate = make()
  // Off stays off when its time cannot be read (an admin turns it on by hand); a time far away is kept as written.
  assert.deepEqual(gate.list().filter((m) => !m.on).map((m) => [m.id, m.until]), [['missions', null], ['knowledge', null], ['studio', at(400 * 86_400_000)]])
  assert.deepEqual([gate.list().find((m) => m.id === 'studio').by.length, gate.list().find((m) => m.id === 'studio').at], [80, null])
  clock.ms += 31 * 86_400_000
  assert.deepEqual([gate.expire(), back], [[], []])
  assert.equal(gate.set('missions', true, 'bob').changed, true)
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).off), ['knowledge', 'studio'])
  for (const id of ['constructor', '__proto__', 'toString', '', 7, null]) assert.throws(() => gate.set(id, false, 'eve'), (e) => e.status === 404, String(id))
  // The gate and dsh read a path the same way (the pathname of the URL, exact or under a route).
  for (const inside of ['/api/project-memory', '/api/project-memory/', '/api/project-memory/state', '/api/project-memory//state']) assert.equal(gate.blocked(inside)?.id, 'knowledge', inside)
  for (const outside of ['/api/project-memoryx', '/api/project-memory.json', '/API/project-memory', '/api/project-memory%2Fstate', '/api//project-memory', '', undefined, null]) assert.equal(gate.blocked(outside), null, String(outside))
})

test('the last changes are kept across a restart: who turned what off or on, or that it came back by itself', (t) => {
  const { gate, make, clock, file } = rig(t)
  const start = clock.ms, iso = (ms) => new Date(ms).toISOString()
  assert.deepEqual(gate.history(), [])
  gate.set('missions', false, 'ada')
  clock.ms += 60_000
  gate.set('missions', false, 'bob')
  clock.ms += 60_000
  const until = iso(clock.ms + 3600_000)
  gate.set('studio', false, 'bob', { until })
  clock.ms += 60_000
  gate.set('missions', true, 'cleo')
  // The same again is no change, and neither is a request that is refused.
  gate.set('missions', true, 'dan')
  assert.throws(() => gate.set('nope', false, 'eve'))
  const three = [
    { id: 'missions', name: 'Missions', on: true, by: 'cleo', at: iso(start + 180_000) },
    { id: 'studio', name: 'Studio (images and videos)', on: false, by: 'bob', at: iso(start + 120_000), until },
    { id: 'missions', name: 'Missions', on: false, by: 'ada', at: iso(start) },
  ]
  assert.deepEqual(gate.history(), three)
  // The gate restarts: the history is read back, and the row of Missions still says who turned it on.
  const again = make()
  assert.deepEqual(again.history(), three)
  const row = again.list().find((m) => m.id === 'missions')
  assert.deepEqual({ on: row.on, by: row.by, at: row.at, auto: row.auto }, { on: true, by: 'cleo', at: iso(start + 180_000), auto: false })
  // The time of Studio passes while the gate is down: it comes back by itself, and the history says so, also after one more restart.
  clock.ms = Date.parse(until) + 5000
  const later = make()
  const came = { id: 'studio', name: 'Studio (images and videos)', on: true, by: 'bob', at: iso(clock.ms), until, auto: true }
  assert.deepEqual(later.history(), [came, ...three])
  const last = make()
  assert.deepEqual(last.history(), [came, ...three])
  const studio = last.list().find((m) => m.id === 'studio')
  assert.deepEqual({ on: studio.on, by: studio.by, auto: studio.auto }, { on: true, by: 'bob', auto: true })
  // A module turned off again: its row is about now, not about an older line of the history.
  last.set('missions', false, 'ada')
  assert.deepEqual([make().list().find((m) => m.id === 'missions').on, make().list().find((m) => m.id === 'missions').by], [false, 'ada'])
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).history.length, 5)
})

test('the history is bounded, and a file written by hand is not trusted', (t) => {
  const { gate, make, clock, file } = rig(t)
  for (let i = 0; i < KEEP_CHANGES + 10; i += 1) { clock.ms += 1000; gate.set('journal', i % 2 === 1, `admin${i}`) }
  assert.equal(KEEP_CHANGES, 50)
  assert.equal(gate.history().length, KEEP_CHANGES)
  assert.deepEqual([gate.history()[0].by, gate.history()[0].on, gate.history().at(-1).by], ['admin59', true, 'admin10'])
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).history.length, KEEP_CHANGES)
  assert.equal(make().history().length, KEEP_CHANGES)
  const good = { id: 'voice', on: true, by: 'ada', at: '2026-11-10T09:00:00.000Z' }
  fs.writeFileSync(file, JSON.stringify({ version: 1, off: { voice: { by: 'bob', at: '2026-11-11T09:00:00.000Z' } }, history: [
    null, 'x', { id: 'nope', on: true, by: 'eve', at: good.at }, { id: 'constructor', on: true, by: 'eve', at: good.at }, { id: 'voice', on: 'yes', by: 'eve', at: good.at }, { id: 'voice', on: true, by: 'eve', at: 'never' },
    { ...good, by: 'x'.repeat(500), until: 'soon', auto: 'yes', extra: '<b>' }, { id: 'studio', on: false, by: 'ada', at: good.at, auto: true },
    ...Array.from({ length: 80 }, () => good),
  ] }))
  const read = make().history()
  assert.equal(read.length, KEEP_CHANGES)
  assert.deepEqual(read[0], { id: 'voice', name: 'Voice (dictation and reading aloud)', on: true, by: 'x'.repeat(80), at: good.at })
  assert.deepEqual(read[1], { id: 'studio', name: 'Studio (images and videos)', on: false, by: 'ada', at: good.at })
  // Voice is off in the file: an older "turned on" of the history does not speak for its row.
  assert.deepEqual([make().list().find((m) => m.id === 'voice').on, make().list().find((m) => m.id === 'voice').by], [false, 'bob'])
  fs.writeFileSync(file, JSON.stringify({ version: 1, off: {}, history: 'all of it' }))
  assert.deepEqual(make().history(), [])
  // A file from before the history existed: it starts empty and fills from the next change.
  fs.writeFileSync(file, JSON.stringify({ version: 1, off: { voice: { by: 'bob', at: '2026-11-11T09:00:00.000Z' } } }))
  const old = make()
  assert.deepEqual(old.history(), [])
  old.set('voice', true, 'ada')
  assert.deepEqual(make().history().map((c) => [c.id, c.on, c.by]), [['voice', true, 'ada']])
})

test('the page: the last changes as a short history, as text, kept up to date after a click', async () => {
  const html = switchesPage()
  assert.match(html, /<h2[^>]*>Last changes<\/h2>/)
  assert.match(html, /The last 50 changes are kept, also across a restart of the harness\./)
  const script = SWITCHES_BODY.match(/<script>([\s\S]*?)<\/script>/)[1]
  const handlers = {}, rows = { innerHTML: '', addEventListener: (type, fn) => { handlers[type] = fn } }, msg = { textContent: '', className: '' }, hist = { innerHTML: '' }
  const evil = '<img src=x onerror=alert(1)>'
  const modules = [{ id: 'voice', name: 'Voice', does: 'a', doesNot: 'b', on: false, by: 'ada', at: '2026-11-11T10:00:00.000Z', until: null, auto: false }]
  let history = []
  const context = {
    document: { querySelector: (s) => (s === '#rows' ? rows : s === '#msg' ? msg : s === '#hist' ? hist : null) },
    fetch: async () => ({ ok: true, json: async () => ({ modules, history }) }),
    confirm: () => true,
  }
  vm.runInNewContext(script, context)
  await new Promise((r) => setTimeout(r, 10))
  assert.equal(hist.innerHTML, '<p class="mut">No change yet: every module is as it came.</p>')
  history = [
    { id: 'voice', name: 'Voice', on: true, by: 'cleo', at: '2026-11-11T12:00:00.000Z' },
    { id: 'studio', name: 'Studio', on: true, by: 'bob', at: '2026-11-11T11:00:00.000Z', until: '2026-11-11T11:00:00.000Z', auto: true },
    { id: 'studio', name: 'Studio', on: false, by: 'bob', at: '2026-11-11T10:00:00.000Z', until: '2026-11-11T11:00:00.000Z' },
    { id: 'missions', name: `Missions ${evil}`, on: false, by: `ada${evil}`, at: '2026-11-11T09:00:00.000Z' },
  ]
  await handlers.click({ target: { closest: () => ({ dataset: { set: 'voice', on: '1', name: 'Voice' }, disabled: false }) } })
  assert.deepEqual([...hist.innerHTML.matchAll(/data-change="([^"]+)" data-how="([^"]+)"/g)].map((m) => [m[1], m[2]]), [['voice', 'on'], ['studio', 'auto'], ['studio', 'off'], ['missions', 'off']])
  assert.match(hist.innerHTML, /<b>Voice<\/b> turned on by @cleo\.</)
  assert.match(hist.innerHTML, /<b>Studio<\/b> came back on by itself, as planned for [^<(]+ \(it was turned off by @bob\)\.</)
  assert.match(hist.innerHTML, /<b>Studio<\/b> turned off until [^<]+ by @bob\.</)
  assert.match(hist.innerHTML, /<b>Missions &lt;img[^<]*<\/b> turned off by @ada&lt;img/)
  assert.ok(!hist.innerHTML.includes('<img') && !hist.innerHTML.includes(String.fromCharCode(0x2014)))
})

test('a request to change a switch must be a JSON object: anything else gets a plain sentence', () => {
  for (const body of [null, [], ['missions'], 'missions', 7, true, undefined]) {
    assert.throws(() => changeOf(body), (e) => e.status === 400 && /^Send a JSON object that names the module/.test(e.message) && !e.message.includes(String.fromCharCode(0x2014)), JSON.stringify(body))
  }
  const body = { id: 'missions', on: false }
  assert.equal(changeOf(body), body)
})

test('a kept date that is no date is not shown as one: the row and the history say "date unknown"', async (t) => {
  const { file, make } = rig(t)
  fs.writeFileSync(file, JSON.stringify({ version: 1, off: { missions: { by: 'ada', at: 'last tuesday' }, voice: { by: 'bob', at: 12 }, studio: { by: 'cleo', at: '2026-11-11T09:00:00+01:00' } }, history: [] }))
  const list = make().list()
  assert.deepEqual(['missions', 'voice', 'studio'].map((id) => list.find((m) => m.id === id)).map((m) => [m.on, m.by, m.at]), [[false, 'ada', null], [false, 'bob', null], [false, 'cleo', '2026-11-11T08:00:00.000Z']])
  // The page, with what the gate answers, and with dates that came through as text all the same.
  const script = SWITCHES_BODY.match(/<script>([\s\S]*?)<\/script>/)[1]
  const rows = { innerHTML: '', addEventListener: () => {} }, hist = { innerHTML: '' }
  const history = [{ id: 'voice', name: 'Voice', on: false, by: 'bob', at: 'never' }, { id: 'studio', name: 'Studio', on: true, by: 'cleo', at: '2026-11-11T11:00:00.000Z', until: 'soon', auto: true }]
  const modules = [...list.filter((m) => !m.on), { ...list.find((m) => m.id === 'journal'), on: false, by: 'dan', at: 'Invalid Date' }]
  const context = { document: { querySelector: (s) => (s === '#rows' ? rows : s === '#hist' ? hist : s === '#msg' ? {} : null) }, fetch: async () => ({ ok: true, json: async () => ({ modules, history }) }) }
  vm.runInNewContext(script, context)
  await new Promise((r) => setTimeout(r, 10))
  assert.match(rows.innerHTML, /data-module="missions"[\s\S]*?data-who[^>]*>Turned off by @ada, date unknown</)
  assert.match(rows.innerHTML, /data-module="journal"[\s\S]*?data-who[^>]*>Turned off by @dan, date unknown</)
  assert.match(rows.innerHTML, /data-module="studio"[\s\S]*?data-who[^>]*>Turned off by @cleo, (?!date unknown)[^<]+</)
  assert.match(hist.innerHTML, /data-change="voice"[^>]*><div[^>]*>date unknown<\/div>/)
  assert.match(hist.innerHTML, /came back on by itself, as planned for date unknown \(it was turned off by @cleo\)\./)
  assert.ok(!rows.innerHTML.includes('Invalid Date') && !hist.innerHTML.includes('Invalid Date'))
})
