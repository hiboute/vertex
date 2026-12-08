import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { KEEP_RUNS, NIGHT_HOUR, NOTICE_FILES, noticeFilesCheck, RETRY_WAIT_MS, SELFTEST_BODY, STATES, STRIP_NIGHTS, changedSince, createSelfTest, failureNotice, localAt, momentOf, newFailures, nightOf, nightWords, signProbe, sinceWords, streakWords, summaryWords } from './selftest.mjs'
import { createStatus, notesOf } from './status.mjs'
import { newKeys } from './push.mjs'
import { selftestPage } from './pages.mjs'

const NOW = Date.parse('2026-11-11T10:00:00Z')
const KEYS = { main: 'sk-main-key-0123456789abcdef', second: 'sk-second-key-0123456789abcdef', console: 'console-token-0123456789' }
const DASH = String.fromCharCode(0x2014)
const admin = { login: 'ada', role: 'admin' }

/** A check as a plugin brings it (gate/plugins.mjs `checks`): here, that of a made-up plugin, Tracker. */
const pluginCheck = (run) => ({
  id: 'tracker', name: 'Tracker (GitHub issues as work items)', run,
  failed: () => ({ todo: 'Open the Tracker page: its Health part says what failed. If the page does not open either, look at the errors on the Status page.' }),
})

/**
 * A harness where everything works, with real checks behind it (gate/status.mjs)
 * and a stand-in LiteLLM. `change` alters one part to make one check fail.
 */
function rig(t, change = {}) {
  const { tracker, ...more } = change.more ?? {}
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'selftest-'))
  t.after(() => { try { fs.chmodSync(path.join(dir, 'auth'), 0o700) } catch { /* gone */ } fs.rmSync(dir, { recursive: true, force: true }) })
  const authDir = change.authDir ?? path.join(dir, 'auth')
  if (!change.authDir) fs.mkdirSync(authDir)
  // `change.clock` moves the time; `change.storagePath` keeps the runs (true: in this rig's folder).
  const clock = change.clock ?? { at: NOW }
  const told = [], logged = [], agents = [], failFor = new Set()
  const env = { LITELLM_BASE_URL: 'http://litellm.internal:4000/v1', LITELLM_API_KEY: KEYS.main, SECOND_MODEL: 'cloud/big', SECOND_MODEL_API_KEY: KEYS.second, SPARK_CONSOLE_TOKEN: KEYS.console, ...(change.env ?? {}) }
  for (const [name, value] of Object.entries(env)) if (value === undefined) delete env[name]
  const lists = { [KEYS.main]: ['spark', 'spark-stt', 'spark-tts'], [KEYS.second]: ['cloud/big'], ...(change.lists ?? {}) }
  const asked = []
  const fetchImpl = change.fetchImpl ?? (async (url, init) => {
    const key = String(init.headers.authorization ?? '').replace('Bearer ', '')
    asked.push({ url: String(url), key })
    if (change.status) return { ok: false, status: change.status, json: async () => ({}) }
    return { ok: true, status: 200, json: async () => ({ data: (lists[key] ?? []).map((id) => ({ id })) }) }
  })
  if (change.backup !== null && !change.authDir) fs.writeFileSync(path.join(authDir, 'backup.json'), JSON.stringify(change.backup ?? { at: new Date(NOW - 3 * 3600_000).toISOString(), ok: true, message: '', snapshot: 'abc', verifiedAt: new Date(NOW - 30 * 3600_000).toISOString() }))
  const status = createStatus({ authDir, env, now: () => clock.at, fetchImpl })
  if (change.volume !== undefined) status.volume = () => change.volume
  const selfTest = createSelfTest({
    status, authDir, env, now: () => clock.at, timeoutMs: change.timeoutMs ?? 2000,
    storagePath: change.storagePath === true ? path.join(authDir, 'selftest.json') : change.storagePath ?? null,
    admins: () => change.admins ?? [admin], log: (line) => logged.push(line),
    notify: async (user, notice) => { if (failFor.has(user.login)) throw new Error('push is down'); told.push({ login: user.login, notice }); return 1 },
    agent: change.agent ?? (async (user) => { agents.push(user.login); return { status: 200 } }),
    push: change.push ?? (async () => ({ publicKey: newKeys().publicKey, devices: [{ id: 'a' }] })),
    // A plugin's secret (gate/plugins.mjs): its value never shows either.
    secretNames: () => ['SPARK_CONSOLE_TOKEN'],
    extraChecks: () => (tracker ? [pluginCheck(tracker)] : []),
    ...more,
  })
  const run = async () => { const result = await selfTest.run(admin); return { result, by: Object.fromEntries(result.checks.map((c) => [c.id, c])) } }
  return { dir, authDir, env, asked, selfTest, run, told, logged, agents, failFor }
}

test('Tracker is one more check when the gate has it: its own words, scrubbed, and a failure of the check itself says where to look', async (t) => {
  // Without it, the list is as before (the test below names every check).
  assert.ok(!rig(t).selfTest.checks.some((c) => c.id === 'tracker'))

  let answer = { state: 'off', says: 'Tracker has no GitHub App yet, so it does nothing.', todo: 'To use it, open Tracker in the sidebar and create its GitHub App in one click.' }
  const { selfTest, run } = rig(t, { more: { tracker: async () => { if (answer instanceof Error) throw answer; return answer } } })
  assert.deepEqual(selfTest.checks.at(-1), { id: 'tracker', name: 'Tracker (GitHub issues as work items)' })
  let { result, by } = await run()
  assert.deepEqual([by.tracker.state, by.tracker.says, by.tracker.todo], ['off', answer.says, answer.todo])
  assert.equal(result.checks.at(-1).id, 'tracker')
  // Off is not a failure: it does not count against the run.
  assert.ok(!result.checks.some((c) => c.id === 'tracker' && c.state === 'fail'))

  answer = { state: 'ok', says: 'GitHub answers as the App "Tracker (harness.test)" (41 ms). 1 project, 2 open items.' };
  ({ by } = await run())
  assert.deepEqual([by.tracker.state, by.tracker.says, by.tracker.todo], ['ok', answer.says, ''])

  answer = { state: 'fail', says: 'Tracker cannot reach acme/app as its GitHub App.', todo: 'Check on GitHub that the Tracker App is still installed on that repository.' };
  ({ by } = await run())
  assert.deepEqual([by.tracker.state, by.tracker.todo], ['fail', answer.todo])

  // A state that is none of the four counts as a failure, and a check that throws says where to look.
  answer = { state: 'fine', says: 'x' };
  ({ by } = await run())
  assert.equal(by.tracker.state, 'fail')
  answer = new Error('state.items is not a function');
  ({ by } = await run())
  assert.equal(by.tracker.state, 'fail')
  assert.match(by.tracker.says, /^This check failed: state\.items is not a function\.$/)
  assert.match(by.tracker.todo, /^Open the Tracker page: its Health part says what failed\./)
})

test('everything works: each dependency says so in one sentence, and nothing is left behind', async (t) => {
  // The room on the volume is given: the disk of the machine that runs the tests may be almost full, and that is no failure of the harness.
  const { run, asked, authDir, selfTest } = rig(t, { volume: { total: 200 * 1024 ** 3, free: 120 * 1024 ** 3 } })
  const { result, by } = await run()
  assert.deepEqual(result.checks.map((c) => c.id), ['model', 'second-model', 'agent', 'volume', 'push', 'voice', 'backup'])
  assert.deepEqual(selfTest.checks.map((c) => c.id), result.checks.map((c) => c.id))
  assert.deepEqual(result.checks.map((c) => c.state), Array(7).fill('ok'), JSON.stringify(result.checks, null, 1))
  assert.equal(result.ok, true)
  assert.deepEqual(result.counts, { ok: 7, warn: 0, fail: 0, off: 0 })
  assert.equal(result.by, 'ada')
  assert.equal(result.at, '2026-11-11T10:00:00.000Z')
  assert.equal(by.model.says, 'LiteLLM answers in 0 ms and lists the default model "spark".')
  assert.equal(by['second-model'].says, 'LiteLLM lists "cloud/big" for the key of the second model (0 ms).')
  assert.equal(by.agent.says, 'Your agent answers (0 ms).')
  assert.match(by.volume.says, /^The volume is writable: [\d.]+ [KMGT]?B free of [\d.]+ [KMGT]?B\.$/)
  assert.equal(by.push.says, 'The push keys are present. One of your devices is subscribed.')
  assert.equal(by.voice.says, 'LiteLLM lists both speech models, "spark-stt" (dictation) and "spark-tts" (reading aloud).')
  assert.equal(by.backup.says, 'The last backup was saved 3 h ago, and a restore was checked 30 h ago.')
  assert.ok(result.checks.every((c) => c.todo === ''))
  // The model route was asked with the harness's key, the second model's and the voice's (the harness's again).
  assert.deepEqual(asked.map((a) => a.key).sort(), [KEYS.main, KEYS.main, KEYS.second].sort())
  assert.ok(asked.every((a) => a.url === 'http://litellm.internal:4000/v1/models'))
  // The write test of the volume removes its file.
  assert.deepEqual(fs.readdirSync(authDir).filter((name) => name.startsWith('.selftest')), [])
})

test('no answer ever carries a key, an address with a password, or a long dash', async (t) => {
  // The worst case: every outside part fails, and puts the secrets in its error.
  const leak = `connect to http://user:${KEYS.main}@litellm.internal failed, Authorization: Bearer ${KEYS.second} api_key=${KEYS.console}`
  const { run } = rig(t, {
    fetchImpl: async () => { throw new Error(leak) },
    agent: async () => { throw new Error(leak) },
    push: async () => { throw new Error(leak) },
    backup: { at: new Date(NOW - 3600_000).toISOString(), ok: false, message: leak },
  })
  const { result } = await run()
  const text = JSON.stringify(result)
  for (const secret of Object.values(KEYS)) assert.ok(!text.includes(secret), `${secret} in ${text}`)
  assert.ok(!text.includes(DASH))
  assert.equal(result.ok, false)
  assert.deepEqual(result.checks.filter((c) => c.state === 'fail').map((c) => c.id), ['model', 'second-model', 'agent', 'push', 'voice', 'backup'])
  // Each failure still says what to do.
  assert.ok(result.checks.filter((c) => c.state === 'fail').every((c) => c.says.length > 10 && c.todo.length > 10))
  for (const html of [SELFTEST_BODY, selftestPage()]) assert.ok(!html.includes(DASH))
})

test('the model route: not set, refused, down, and a default model that is not listed', async (t) => {
  let { by } = await rig(t, { env: { LITELLM_BASE_URL: undefined } }).run()
  assert.equal(by.model.state, 'fail')
  assert.match(by.model.says, /No model route is set/)
  assert.match(by.model.todo, /LITELLM_BASE_URL and LITELLM_API_KEY/)
  assert.equal(by.voice.state, 'off');

  ({ by } = await rig(t, { status: 401 }).run())
  assert.deepEqual([by.model.state, by.model.says], ['fail', 'LiteLLM refused the key (HTTP 401).'])
  assert.match(by.model.todo, /LITELLM_API_KEY in the server environment/)
  assert.match(by['second-model'].todo, /SECOND_MODEL_API_KEY in the server environment/);

  ({ by } = await rig(t, { status: 502 }).run())
  assert.equal(by.model.says, 'LiteLLM answered HTTP 502.');

  ({ by } = await rig(t, { fetchImpl: async () => { throw new Error('connect ECONNREFUSED 10.0.0.5:4000') } }).run())
  assert.equal(by.model.says, 'LiteLLM did not answer (connect ECONNREFUSED 10.0.0.5:4000).')
  assert.match(by.model.todo, /LiteLLM container runs/);

  ({ by } = await rig(t, { lists: { [KEYS.main]: ['other', 'spark-stt', 'spark-tts'] } }).run())
  assert.equal(by.model.state, 'fail')
  assert.equal(by.model.says, 'LiteLLM answers in 0 ms but does not list the default model "spark". It lists: other, spark-stt, spark-tts.');

  // Another default model, named by the deployment.
  ({ by } = await rig(t, { env: { LITELLM_MODEL: 'other' }, lists: { [KEYS.main]: ['other', 'spark-stt', 'spark-tts'] } }).run())
  assert.equal(by.model.says, 'LiteLLM answers in 0 ms and lists the default model "other".')
})

test('the second model: off without it, half set, and a key that does not reach it', async (t) => {
  let { by, result } = await rig(t, { env: { SECOND_MODEL: undefined, SECOND_MODEL_API_KEY: undefined } }).run()
  assert.deepEqual([by['second-model'].state, by['second-model'].todo], ['off', ''])
  assert.equal(result.ok, true);

  ({ by } = await rig(t, { env: { SECOND_MODEL_API_KEY: undefined } }).run())
  assert.deepEqual([by['second-model'].state, by['second-model'].says], ['warn', 'Only SECOND_MODEL is set, so the second model stays off.']);

  ({ by } = await rig(t, { lists: { [KEYS.second]: ['cloud/small'] } }).run())
  assert.equal(by['second-model'].state, 'fail')
  assert.equal(by['second-model'].says, 'The key of the second model works, but LiteLLM does not list "cloud/big" for it.')
})

test('your agent: a bad answer, and one that never comes', async (t) => {
  let { by } = await rig(t, { agent: async () => ({ status: 500 }) }).run()
  assert.deepEqual([by.agent.state, by.agent.says], ['fail', 'Your agent runs but answered HTTP 500 to the harness.']);

  ({ by } = await rig(t, { agent: async () => { throw new Error('dsh for @ada did not start') } }).run())
  assert.equal(by.agent.says, 'This check failed: dsh for @ada did not start.')
  assert.match(by.agent.todo, /Reload the app in a minute/);

  // A part that hangs does not hold the page: the check gives up, the others are answered.
  ({ by } = await rig(t, { timeoutMs: 50, agent: () => new Promise(() => {}) }).run())
  assert.deepEqual([by.agent.state, by.agent.says], ['fail', 'This check failed: no answer after 0 seconds.'])
  assert.equal(by.model.state, 'ok')
})

test('the data volume: not writable, almost full, little room', async (t) => {
  if (process.getuid() !== 0) {
    const locked = rig(t)
    fs.chmodSync(locked.authDir, 0o500)
    const { by } = await locked.run()
    assert.equal(by.volume.state, 'fail')
    assert.equal(by.volume.says, 'The harness cannot write on the data volume (EACCES).')
    assert.match(by.volume.todo, /mounted, writable, not full/)
  }
  const missing = rig(t)
  fs.rmSync(missing.authDir, { recursive: true })
  assert.equal((await missing.run()).by.volume.says, 'The harness cannot write on the data volume (ENOENT).')

  const GB = 1024 ** 3
  let { by } = await rig(t, { volume: { total: 100 * GB, free: 2 * GB } }).run()
  assert.deepEqual([by.volume.state, by.volume.says], ['fail', 'The volume is writable but almost full: 2.0 GB free of 100 GB.'])
  assert.match(by.volume.todo, /Free space now/);

  ({ by } = await rig(t, { volume: { total: 100 * GB, free: 8 * GB } }).run())
  assert.deepEqual([by.volume.state, by.volume.says], ['warn', 'The volume is writable, with little room left: 8.0 GB free of 100 GB.']);

  // A small volume with half of it free is short of room in bytes.
  ({ by } = await rig(t, { volume: { total: GB / 2, free: GB / 4 } }).run())
  assert.equal(by.volume.state, 'fail');

  ({ by } = await rig(t, { volume: null }).run())
  assert.deepEqual([by.volume.state, by.volume.says], ['warn', 'The volume is writable, but its free space could not be read.'])
})

test('push: keys that are not keys, and nobody subscribed', async (t) => {
  let { by } = await rig(t, { push: async () => ({ publicKey: 'short', devices: [] }) }).run()
  assert.deepEqual([by.push.state, by.push.says], ['fail', 'The push keys of the harness are missing or damaged.']);

  ({ by } = await rig(t, { push: async () => ({ publicKey: newKeys().publicKey, devices: [] }) }).run())
  assert.deepEqual([by.push.state, by.push.says], ['ok', 'The push keys are present. None of your devices is subscribed.'])
  assert.match(by.push.todo, /Send a test/);

  ({ by } = await rig(t, { push: async () => ({ publicKey: newKeys().publicKey, devices: [{}, {}, {}] }) }).run())
  assert.equal(by.push.says, 'The push keys are present. 3 of your devices are subscribed.')
})

test('voice: one model missing hides one button, both missing is "not set up"', async (t) => {
  let { by, result } = await rig(t, { lists: { [KEYS.main]: ['spark', 'spark-stt'] } }).run()
  assert.deepEqual([by.voice.state, by.voice.says], ['warn', 'LiteLLM does not list "spark-tts" (reading aloud), so reading aloud is hidden.']);

  ({ by, result } = await rig(t, { lists: { [KEYS.main]: ['spark'] } }).run())
  assert.deepEqual([by.voice.state, by.voice.says], ['off', 'LiteLLM does not list "spark-stt" (dictation) and "spark-tts" (reading aloud), so the voice buttons are hidden.'])
  assert.match(by.voice.todo, /Start the speech model on the Sparks/)
  assert.equal(result.ok, true)

  // Voice models with a route and a key of their own are asked there.
  const own = rig(t, { env: { VOICE_BASE_URL: 'http://voice.internal/v1/', VOICE_API_KEY: 'voice-key-0123456789', VOICE_STT_MODEL: 'whisper' }, lists: { 'voice-key-0123456789': ['whisper', 'spark-tts'] } });
  ({ by } = await own.run())
  assert.equal(by.voice.says, 'LiteLLM lists both speech models, "whisper" (dictation) and "spark-tts" (reading aloud).')
  assert.ok(own.asked.some((a) => a.url === 'http://voice.internal/v1/models' && a.key === 'voice-key-0123456789'))
})

test('backups: never run, failed, late, saved but never checked', async (t) => {
  let { by } = await rig(t, { backup: null }).run()
  assert.equal(by.backup.state, 'warn')
  assert.match(by.backup.says, /^No backup has run yet\./)
  assert.match(by.backup.todo, /HARNESS_BACKUP_ACCESS_KEY_ID, HARNESS_BACKUP_SECRET_ACCESS_KEY, HARNESS_BACKUP_REPOSITORY and HARNESS_BACKUP_PASSWORD/);

  ({ by } = await rig(t, { backup: { at: new Date(NOW - 2 * 3600_000).toISOString(), ok: false, message: 'restic could not reach the repository' } }).run())
  assert.deepEqual([by.backup.state, by.backup.says], ['fail', 'The last backup failed 2 h ago: restic could not reach the repository.']);

  ({ by } = await rig(t, { backup: { at: new Date(NOW - 80 * 3600_000).toISOString(), ok: true, verifiedAt: new Date(NOW - 90 * 3600_000).toISOString() } }).run())
  assert.deepEqual([by.backup.state, by.backup.says], ['warn', 'The last backup was saved 3 days ago: one night was missed.']);

  ({ by } = await rig(t, { backup: { at: new Date(NOW - 5 * 3600_000).toISOString(), ok: true, verifiedAt: '' } }).run())
  assert.deepEqual([by.backup.state, by.backup.says], ['warn', 'The last backup was saved 5 h ago. A restore from it was never checked.'])
})

test('two admins who click together share one run', async (t) => {
  let asked = 0
  const { selfTest } = rig(t, { agent: async () => { asked += 1; await new Promise((r) => setTimeout(r, 20)); return { status: 200 } } })
  const [a, b] = await Promise.all([selfTest.run(admin), selfTest.run({ login: 'bob' })])
  assert.equal(a, b)
  assert.equal(asked, 1)
  await selfTest.run(admin)
  assert.equal(asked, 2)
})

test('the page: one button, a line per check, and what comes back is shown as text', async () => {
  assert.equal(summaryWords({ counts: { ok: 8, warn: 0, fail: 0, off: 0 }, checks: Array(8) }), '8 checks pass.')
  assert.equal(summaryWords({ counts: { ok: 4, warn: 1, fail: 0, off: 3 }, checks: Array(8) }), '5 checks pass, 1 to look at, 3 not set up.')
  assert.equal(summaryWords({ counts: { ok: 5, warn: 1, fail: 2, off: 0 }, checks: Array(8) }), '2 checks fail, 6 pass, 1 to look at.')
  assert.equal(summaryWords({ counts: { ok: 0, warn: 0, fail: 1, off: 0 }, checks: Array(1) }), '1 check fails.')
  assert.deepEqual(STATES, ['ok', 'warn', 'fail', 'off'])
  const html = selftestPage()
  assert.match(html, /<button class="btn" id="run" type="button"[^>]*>Run the self-test<\/button>/)
  const script = SELFTEST_BODY.match(/<script>([\s\S]*?)<\/script>/)[1]
  const nodes = { '#run': { disabled: false, textContent: '', onclick: null }, '#msg': { textContent: '', className: '' }, '#out': { innerHTML: '' }, '#night': { textContent: '' }, '#hist': { innerHTML: '' } }
  const evil = '<img src=x onerror=alert(1)>'
  let sent = null
  const answer = { at: '2026-11-11T10:00:00.000Z', ms: 1234, by: 'ada', ok: false, counts: { ok: 1, warn: 0, fail: 1, off: 0 }, checks: [
    { id: 'model', name: 'Model route', state: 'fail', says: `LiteLLM did not answer ${evil}.`, todo: `Check the container ${evil}.`, ms: 3 },
    { id: 'agent', name: 'Your agent (dsh)', state: 'ok', says: 'Your agent answers (2 ms).', todo: '', ms: 2 },
  ] }
  const context = {
    document: { querySelector: (s) => nodes[s] },
    fetch: async (url, init) => {
      if (url === '/__harness/api/selftest/history') return { ok: true, json: async () => kept }
      sent = { url, init }
      return { ok: true, json: async () => answer }
    },
    Date, String, JSON,
  }
  // What the harness kept: a nightly run that failed, then an older one by hand.
  const night = { ...answer, at: '2026-11-11T03:00:20.000Z', scheduled: true, by: 'ada', nowFails: ['model'] }
  const kept = { night: { hour: 3, timeZone: 'UTC' }, keep: 30, runs: [night, { ...answer, at: '2026-11-10T09:00:00.000Z', scheduled: false, by: `eve${evil}`, ok: true, counts: { ok: 2, warn: 0, fail: 0, off: 0 }, checks: answer.checks.map((c) => ({ ...c, state: 'ok' })) }] }
  vm.runInNewContext(script, context)
  await new Promise((r) => setImmediate(r))
  // Before any click: the last run is on the page, with who ran it, and the short history under it.
  assert.match(nodes['#msg'].textContent, /^Last run, .*, by itself \(nightly, as @ada\): 1 check fails, 1 pass\.$/)
  assert.match(nodes['#out'].innerHTML, /data-check="model" data-state="fail"/)
  assert.match(nodes['#night'].textContent, /from 03:00 UTC on\..*The last 30 runs are kept\./)
  assert.equal((nodes['#hist'].innerHTML.match(/data-run=/g) ?? []).length, 2)
  assert.match(nodes['#hist'].innerHTML, /data-run="2026-11-11T03:00:20\.000Z"[\s\S]*>Fails<[\s\S]*1 check fails, 1 pass\. <span class="danger">Model route<\/span> <span class="mut">Run by itself \(nightly, as @ada\)\.<\/span>/)
  assert.match(nodes['#hist'].innerHTML, />Passes<[\s\S]*2 checks pass\. <span class="mut">Run by @eve&lt;img/)
  // A night that was missed and caught up in the morning says so on its line.
  kept.runs.unshift({ ...night, at: '2026-11-12T00:20:00.000Z', caughtUp: '2026-11-11', nowFails: [] })
  await context.fetch('/__harness/api/selftest/history').then((r) => r.json()).then((h) => vm.runInNewContext('showHistory', context)(h))
  assert.match(nodes['#hist'].innerHTML, /data-run="2026-11-12T00:20:00\.000Z"[\s\S]*?Run by itself \(the night of 2026-11-11, missed and caught up in the morning, as @ada\)\./)
  kept.runs.shift()
  assert.ok(!nodes['#hist'].innerHTML.includes('<img'))
  await nodes['#run'].onclick()
  assert.equal(sent.url, '/__harness/api/selftest')
  assert.equal(sent.init.method, 'POST')
  assert.equal(sent.init.headers['x-harness'], '1')
  assert.ok(!nodes['#out'].innerHTML.includes('<img'))
  assert.match(nodes['#out'].innerHTML, /data-check="model" data-state="fail"[\s\S]*>Fails<[\s\S]*What to do:<\/b> Check the container/)
  assert.match(nodes['#out'].innerHTML, /data-check="agent" data-state="ok"[\s\S]*>Works</)
  assert.equal((nodes['#out'].innerHTML.match(/What to do:/g) ?? []).length, 1)
  assert.match(nodes['#msg'].textContent, /^1 check fails, 1 pass\. Took 1\.2 s, at /)
  assert.equal(nodes['#msg'].className, 'small danger')
  assert.deepEqual([nodes['#run'].disabled, nodes['#run'].textContent], [false, 'Run it again'])
  // The gate refuses: the page says why, and the button works again.
  context.fetch = async () => ({ ok: false, status: 403, json: async () => ({ error: 'admins only' }) })
  await nodes['#run'].onclick()
  assert.equal(nodes['#msg'].textContent, 'The self-test could not run: admins only')
  assert.equal(nodes['#run'].disabled, false)
})

test('each run is kept, the newest first, at most thirty, and a restart reads them back', async (t) => {
  const { selfTest, authDir, env, run } = rig(t, { storagePath: true })
  assert.deepEqual({ ...selfTest.history(), nights: undefined }, { night: { hour: NIGHT_HOUR, timeZone: 'UTC' }, keep: KEEP_RUNS, runs: [], nights: undefined, since: null, failing: [] })
  await run()
  env.SECOND_MODEL_API_KEY = 'sk-unknown-key-0123456789abcdef'
  await run()
  const file = path.join(authDir, 'selftest.json')
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal(saved.runs.length, 2)
  assert.deepEqual(saved.runs.map((r) => [r.ok, r.scheduled, r.by, r.counts.fail]), [[false, false, 'ada', 1], [true, false, 'ada', 0]])
  assert.deepEqual(Object.keys(saved.runs[0].checks[0]), ['id', 'name', 'state', 'says', 'todo'])
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  // No key is in the file, and nothing else is left beside it.
  const text = fs.readFileSync(file, 'utf8')
  for (const key of [...Object.values(KEYS), 'sk-unknown-key-0123456789abcdef']) assert.ok(!text.includes(key))
  assert.deepEqual(fs.readdirSync(authDir).filter((name) => name.includes('.tmp')), [])
  // A file with forty runs and a broken one: thirty good ones are read.
  const many = Array.from({ length: 40 }, (_, i) => ({ ...saved.runs[1], at: new Date(NOW - i * 86_400_000).toISOString() }))
  fs.writeFileSync(file, JSON.stringify({ version: 1, lastDay: '2026-11-11', runs: [{ at: 'never' }, ...many] }))
  const again = rig(t, { storagePath: file })
  assert.equal(again.selfTest.history().runs.length, KEEP_RUNS)
  assert.equal(again.selfTest.history().runs[0].at, new Date(NOW).toISOString())
  // A file that is not JSON: the history starts empty, and it is said in the log.
  fs.writeFileSync(file, '{broken')
  const broken = rig(t, { storagePath: file })
  assert.deepEqual(broken.selfTest.history().runs, [])
  assert.match(broken.logged.join('\n'), /selftest: could not read/)
})

test('the nightly run: once a day from 03:00 UTC, as the first admin, also after a restart', async (t) => {
  const clock = { at: Date.parse('2026-11-11T02:59:00Z') }
  const { selfTest, told, agents, authDir } = rig(t, { storagePath: true, clock })
  assert.equal(await selfTest.tick(), null, 'too early')
  clock.at = Date.parse('2026-11-11T03:00:10Z')
  const first = await selfTest.tick()
  assert.deepEqual([first.scheduled, first.by, first.ok, first.nowFails], [true, 'ada', true, []])
  assert.deepEqual(agents, ['ada'])
  assert.equal(await selfTest.tick(), null, 'once a day')
  clock.at = Date.parse('2026-11-11T23:59:00Z')
  assert.equal(await selfTest.tick(), null)
  assert.deepEqual(told, [])
  // The harness restarts: the day of the last run is in the file.
  const file = path.join(authDir, 'selftest.json')
  const restarted = rig(t, { storagePath: file, clock })
  assert.equal(await restarted.selfTest.tick(), null)
  // A night spent restarting is caught up later the same day.
  clock.at = Date.parse('2026-11-12T09:30:00Z')
  assert.equal((await restarted.selfTest.tick()).scheduled, true)
  assert.equal(restarted.selfTest.history().runs.length, 2)
  // With no admin there is nobody to run it as: nothing runs, and the day stays open.
  const alone = rig(t, { storagePath: true, clock, admins: [] })
  assert.equal(await alone.selfTest.tick(), null)
  assert.equal(alone.selfTest.history().runs.length, 0)
})

test('many runs by hand between two nights do not make an old failure new again', async (t) => {
  const clock = { at: Date.parse('2026-11-11T03:00:30Z') }
  const failing = { at: new Date(clock.at - 3600_000).toISOString(), ok: false, message: 'restic: wrong password' }
  const { selfTest, told, authDir } = rig(t, { storagePath: true, clock, backup: failing })
  assert.deepEqual((await selfTest.tick()).nowFails, ['backup'])
  assert.equal(told.length, 1)
  // An admin works on it and runs the test more often than runs are kept: the nightly run leaves the list.
  for (let i = 0; i < KEEP_RUNS + 2; i++) { clock.at += 60_000; await selfTest.run(admin) }
  assert.equal(selfTest.history().runs.some((r) => r.scheduled), false)
  clock.at = Date.parse('2026-11-12T03:00:30Z')
  assert.deepEqual((await selfTest.tick()).nowFails, [], 'the same failure as the night before')
  assert.equal(told.length, 1)
  // The same after a restart: what failed the night before is in the file, apart from the runs.
  const file = path.join(authDir, 'selftest.json')
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).nightFails, ['backup'])
  for (let i = 0; i < KEEP_RUNS + 2; i++) { clock.at += 60_000; await selfTest.run(admin) }
  const restarted = rig(t, { storagePath: file, clock, authDir })
  clock.at = Date.parse('2026-11-13T03:00:30Z')
  assert.deepEqual((await restarted.selfTest.tick()).nowFails, [])
  assert.deepEqual(restarted.told, [])
  // It works one night, then fails again: that is told. A night with no failure is kept as such, not as "no night yet".
  fs.writeFileSync(path.join(authDir, 'backup.json'), JSON.stringify({ at: new Date(Date.parse('2026-11-14T02:00:00Z')).toISOString(), ok: true, message: '', verifiedAt: '2026-11-14T02:00:00.000Z' }))
  clock.at = Date.parse('2026-11-14T03:00:30Z')
  assert.deepEqual((await restarted.selfTest.tick()).nowFails, [])
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).nightFails, [])
  fs.writeFileSync(path.join(authDir, 'backup.json'), JSON.stringify({ ...failing, at: '2026-11-15T02:00:00.000Z' }))
  clock.at = Date.parse('2026-11-15T03:00:30Z')
  assert.deepEqual((await restarted.selfTest.tick()).nowFails, ['backup'])
  assert.equal(restarted.told.length, 1)
  // A file from before this field: the last nightly run in its list is the night before.
  const old = JSON.parse(fs.readFileSync(file, 'utf8'))
  delete old.nightFails
  fs.writeFileSync(file, JSON.stringify(old))
  const upgraded = rig(t, { storagePath: file, clock, authDir })
  clock.at = Date.parse('2026-11-16T03:00:30Z')
  assert.deepEqual((await upgraded.selfTest.tick()).nowFails, [])
})

test('the admins are told when a check starts to fail: once per change, not every night', async (t) => {
  const clock = { at: Date.parse('2026-11-11T03:00:00Z') }
  const state = { backup: { at: new Date(clock.at - 3600_000).toISOString(), ok: true, message: '', verifiedAt: new Date(clock.at - 3600_000).toISOString() } }
  const eve = { login: 'eve', role: 'admin' }
  const { selfTest, told, authDir } = rig(t, { storagePath: true, clock, admins: [admin, eve] })
  const night = async (day, backupOk) => {
    clock.at = Date.parse(`2026-11-${day}T03:00:00Z`)
    fs.writeFileSync(path.join(authDir, 'backup.json'), JSON.stringify({ ...state.backup, at: new Date(clock.at - 3600_000).toISOString(), verifiedAt: new Date(clock.at - 3600_000).toISOString(), ok: backupOk, message: backupOk ? '' : `restic: wrong password ${KEYS.main}` }))
    told.length = 0
    return selfTest.tick()
  }
  assert.deepEqual((await night(11, true)).nowFails, [])
  assert.deepEqual(told, [])
  // The backup fails this night: each admin is told, once, in words without a key.
  assert.deepEqual((await night(12, false)).nowFails, ['backup'])
  assert.deepEqual(told.map((entry) => entry.login), ['ada', 'eve'])
  assert.deepEqual(told[0].notice, { kind: 'upkeep', title: 'Self-test: Backups now fails', body: 'Since the last green night (11 Nov), now failing: Backups. 6 other checks still pass. The last backup failed 1 h ago: restic: wrong password sk-…. The Self-test page says what to do.', tag: 'selftest:2026-11-12' })
  // It still fails the next night, and an admin ran it by hand in between: nothing is said again.
  await selfTest.run(admin)
  assert.deepEqual((await night(13, false)).nowFails, [])
  assert.deepEqual(told, [])
  // It works again, then fails again: that is a new change.
  assert.deepEqual((await night(14, true)).nowFails, [])
  assert.deepEqual(told, [])
  assert.deepEqual((await night(15, false)).nowFails, ['backup'])
  assert.equal(told.length, 2)
  // A restart between two nights changes nothing: the night before is in the file.
  const restarted = rig(t, { storagePath: path.join(authDir, 'selftest.json'), clock, admins: [admin, eve], authDir })
  clock.at = Date.parse('2026-11-16T03:00:00Z')
  fs.writeFileSync(path.join(authDir, 'backup.json'), JSON.stringify({ at: new Date(clock.at - 3600_000).toISOString(), ok: false, message: 'restic: wrong password' }))
  assert.deepEqual((await restarted.selfTest.tick()).nowFails, [])
  assert.deepEqual(restarted.told, [])
  // One admin whose notification fails does not keep the other from hearing.
  clock.at = Date.parse('2026-11-17T03:00:00Z')
  fs.writeFileSync(path.join(authDir, 'backup.json'), JSON.stringify({ at: new Date(clock.at - 3600_000).toISOString(), ok: true, message: '', verifiedAt: new Date(clock.at - 3600_000).toISOString() }))
  await restarted.selfTest.tick()
  clock.at = Date.parse('2026-11-18T03:00:00Z')
  fs.writeFileSync(path.join(authDir, 'backup.json'), JSON.stringify({ at: new Date(clock.at - 3600_000).toISOString(), ok: false, message: 'no space' }))
  restarted.failFor.add('ada')
  await restarted.selfTest.tick()
  assert.deepEqual(restarted.told.map((entry) => entry.login), ['eve'])
  assert.match(restarted.logged.join('\n'), /selftest: @ada: push is down/)
})

test('what counts as a new failure, and what the notice says', () => {
  const run = (states) => ({ at: '2026-11-12T03:00:00.000Z', checks: Object.entries(states).map(([id, state]) => ({ id, name: id.toUpperCase(), state, says: `${id} says.` })) })
  assert.deepEqual(newFailures(run({ a: 'ok', b: 'fail', c: 'warn', d: 'off' }), run({ a: 'fail', b: 'fail', c: 'fail', d: 'fail' })), ['a', 'c', 'd'])
  assert.deepEqual(newFailures(undefined, run({ a: 'fail', b: 'ok' })), ['a'], 'the first night tells what it finds')
  assert.deepEqual(newFailures(run({ a: 'fail' }), run({ a: 'warn' })), [])
  assert.equal(failureNotice({ ...run({ a: 'ok' }), nowFails: [] }), null)
  assert.equal(failureNotice(run({ a: 'fail' })), null, 'a run by hand tells nobody')
  const two = failureNotice({ ...run({ a: 'fail', b: 'fail' }), nowFails: ['a', 'b'] })
  assert.deepEqual([two.title, two.body], ['Self-test: 2 checks now fail', 'A, B. The Self-test page says what to do.'])
  assert.ok(!JSON.stringify(two).includes(DASH))
})

test('a restart in the middle of the nightly run does not lose that night', async (t) => {
  const clock = { at: Date.parse('2026-11-11T03:00:10Z') }
  let release
  // The agent of the first admin is slow to answer: the gate is stopped while the run waits for it.
  const first = rig(t, { storagePath: true, clock, timeoutMs: 60_000, agent: () => new Promise((resolve) => { release = resolve }) })
  const going = first.selfTest.tick()
  await new Promise((resolve) => setImmediate(resolve))
  const file = path.join(first.authDir, 'selftest.json')
  assert.deepEqual([JSON.parse(fs.readFileSync(file, 'utf8')).lastDay, JSON.parse(fs.readFileSync(file, 'utf8')).runs.length], ['2026-11-11', 0])
  // The new gate reads a day that is marked and has no nightly run: it runs it, once.
  clock.at = Date.parse('2026-11-11T03:02:00Z')
  const restarted = rig(t, { storagePath: file, clock })
  const again = await restarted.selfTest.tick()
  assert.deepEqual([again?.scheduled, again?.ok], [true, true])
  assert.equal(await restarted.selfTest.tick(), null)
  // And a second restart, with that run in the file, does not run it a third time.
  assert.equal(await rig(t, { storagePath: file, clock }).selfTest.tick(), null)
  // Thirty runs by hand push the nightly run out of the list: the night stays done after a restart.
  for (let i = 0; i < 30; i += 1) { clock.at += 1000; await restarted.selfTest.run(admin) }
  assert.equal(restarted.selfTest.history().runs.some((r) => r.scheduled), false)
  assert.equal(await rig(t, { storagePath: file, clock }).selfTest.tick(), null)
  release({ status: 200 })
  await going
})

test('a file that is not what the harness wrote: nothing in it is trusted, and what is shown stays bounded', async (t) => {
  const clock = { at: Date.parse('2026-11-11T02:00:00Z') }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'selftest-file-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'selftest.json')
  const read = (content) => { fs.writeFileSync(file, content); const made = rig(t, { storagePath: file, clock }); return { ...made, history: made.selfTest.history() } }
  // Not JSON, or JSON of another shape: the history is empty and the harness starts.
  for (const content of ['{"runs":[', 'null', '[]', '"text"', '{"runs":"none","lastDay":7,"nightFails":"all"}', '{"runs":[null,7,"x",{"at":"never","checks":[]},{"at":"2026-11-10T03:00:00Z"},{"at":"2026-11-10T03:00:00Z","checks":"none"}]}']) {
    assert.deepEqual(read(content).history.runs, [], content)
  }
  assert.match(read('{"runs":[').logged.join('\n'), /could not read .*the history starts empty/)
  // Far more runs and far longer texts than the harness writes: thirty runs, each line cut.
  const long = 'x'.repeat(3000)
  const check = { id: long, name: long, state: 'broken', says: long, todo: long }
  const huge = { lastDay: long, nightFails: Array(500).fill(long), runs: Array(45).fill({ at: '2026-11-10T03:00:00Z', ms: 'slow', by: long, scheduled: 'yes', ok: true, counts: { ok: 99 }, nowFails: Array(100).fill(long), checks: Array(60).fill(check) }) }
  const { history, selfTest } = read(JSON.stringify(huge))
  assert.equal(history.runs.length, KEEP_RUNS)
  const run = history.runs[0]
  assert.deepEqual([run.checks.length, run.nowFails.length, run.by.length, run.ms, run.scheduled, run.ok], [40, 40, 80, 0, false, false])
  assert.deepEqual([run.checks[0].id.length, run.checks[0].name.length, run.checks[0].state, run.checks[0].says.length, run.checks[0].todo.length], [40, 80, 'fail', 600, 600])
  assert.deepEqual(run.counts, { ok: 0, warn: 0, fail: 40, off: 0 })
  assert.ok(JSON.stringify(history).length < 2_500_000)
  // The next run by hand writes a file of the usual size again.
  clock.at = Date.parse('2026-11-11T10:00:00Z')
  await selfTest.run(admin)
  assert.ok(fs.statSync(file).size < 2_500_000)
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).lastDay, null)
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).nightFails.every((id) => id.length <= 40))
})

test('the hour and the time zone of the nightly run: checked, and a local day is a day', () => {
  assert.deepEqual(nightOf({ hour: 4, timeZone: ' Europe/Paris ' }), { hour: 4, timeZone: 'Europe/Paris' })
  assert.deepEqual(nightOf({ hour: 0, timeZone: 'UTC' }), { hour: 0, timeZone: 'UTC' })
  assert.deepEqual(nightOf({ hour: 23, timeZone: 'america/new_york', extra: 1 }), { hour: 23, timeZone: 'America/New_York' })
  for (const hour of [-1, 24, 3.5, '4', null, undefined, NaN, Infinity]) assert.throws(() => nightOf({ hour, timeZone: 'UTC' }), (e) => e.status === 400 && e.message === 'Choose an hour from 0 to 23.', String(hour))
  for (const timeZone of ['Mars/Olympus', '', '   ', 'x'.repeat(65), 'Europe/Paris<b>', '../etc', 7, null, undefined, ['UTC'], '+01:00']) assert.throws(() => nightOf({ hour: 3, timeZone }), (e) => e.status === 400 && /^This is not a time zone the harness knows\. Write it like Europe\/Paris, or UTC\.$/.test(e.message), String(timeZone))
  for (const odd of [null, undefined, 'night', 7, []]) assert.throws(() => nightOf(odd), (e) => e.status === 400)
  assert.equal(nightWords({ hour: 4, timeZone: 'Europe/Paris' }), '04:00 Europe/Paris')
  assert.deepEqual(localAt(Date.parse('2026-11-11T23:30:00Z'), 'UTC'), { day: '2026-11-11', hour: 23 })
  assert.deepEqual(localAt(Date.parse('2026-11-11T23:30:00Z'), 'Europe/Paris'), { day: '2026-11-12', hour: 0 })
  assert.deepEqual(localAt(Date.parse('2026-07-01T03:59:00Z'), 'America/New_York'), { day: '2026-06-30', hour: 23 })
})

test('an admin sets the hour and the time zone of the nightly run: kept across a restart, and the night follows it', async (t) => {
  const clock = { at: Date.parse('2026-11-11T02:00:00Z') }
  const { selfTest, authDir, logged } = rig(t, { storagePath: true, clock })
  const file = path.join(authDir, 'selftest.json')
  // A bad hour or zone changes nothing, and nothing is written.
  assert.throws(() => selfTest.setNight({ hour: 25, timeZone: 'UTC' }, 'ada'), (e) => e.status === 400)
  assert.throws(() => selfTest.setNight({ hour: 4, timeZone: 'Mars/Olympus' }, 'ada'), (e) => e.status === 400)
  assert.deepEqual(selfTest.history().night, { hour: NIGHT_HOUR, timeZone: 'UTC' })
  assert.ok(!fs.existsSync(file))
  // What it already is: no change.
  assert.deepEqual(selfTest.setNight({ hour: 3, timeZone: 'UTC' }, 'ada'), { night: { hour: 3, timeZone: 'UTC' }, before: { hour: 3, timeZone: 'UTC' }, changed: false })
  // 04:00 in Paris (UTC+1 in November) is 03:00 UTC.
  const out = selfTest.setNight({ hour: 4, timeZone: 'Europe/Paris' }, 'ada')
  assert.deepEqual(out, { night: { hour: 4, timeZone: 'Europe/Paris', by: 'ada', at: '2026-11-11T02:00:00.000Z' }, before: { hour: 3, timeZone: 'UTC' }, changed: true })
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).night, out.night)
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  clock.at = Date.parse('2026-11-11T02:59:00Z')
  assert.equal(await selfTest.tick(), null, '03:59 in Paris')
  // The gate restarts: the hour is read back, with who set it.
  const again = rig(t, { storagePath: file, clock })
  assert.deepEqual(again.selfTest.history().night, out.night)
  clock.at = Date.parse('2026-11-11T03:00:30Z')
  assert.equal((await again.selfTest.tick()).scheduled, true)
  assert.equal(await again.selfTest.tick(), null, 'once a day')
  // The day is the day of that zone: 23:30 UTC is already the 12th in Paris, but before 04:00 there.
  clock.at = Date.parse('2026-11-11T23:30:00Z')
  assert.equal(await again.selfTest.tick(), null)
  clock.at = Date.parse('2026-11-12T03:00:00Z')
  assert.equal((await again.selfTest.tick()).scheduled, true)
  // Changed after tonight's run, to an hour that has passed, in a zone where it is still the same day (Tokyo, 12:30 on the 12th): tonight's run still counts.
  clock.at = Date.parse('2026-11-12T03:30:00Z')
  assert.equal(again.selfTest.setNight({ hour: 1, timeZone: 'Asia/Tokyo' }, 'eve').changed, true)
  assert.equal(await again.selfTest.tick(), null, 'no second run the same day')
  assert.equal(again.selfTest.history().runs.length, 2)
  // 01:00 in Tokyo the next day (UTC+9) is 16:00 UTC.
  clock.at = Date.parse('2026-11-12T15:59:00Z')
  assert.equal(await again.selfTest.tick(), null)
  clock.at = Date.parse('2026-11-12T16:00:00Z')
  assert.equal((await again.selfTest.tick()).scheduled, true)
  // An earlier hour on a day whose run is not done yet: it is due at once.
  clock.at = Date.parse('2026-11-14T02:00:00Z')
  const fresh = rig(t, { storagePath: true, clock })
  assert.equal(await fresh.selfTest.tick(), null)
  fresh.selfTest.setNight({ hour: 1, timeZone: 'UTC' }, 'ada')
  assert.equal((await fresh.selfTest.tick()).scheduled, true)
  // A file whose hour is not one: the default stays, and it is said in the log. No name: still an hour somebody set.
  for (const night of [{ hour: 99, timeZone: 'UTC' }, { hour: 4, timeZone: 'Mars/Olympus' }, { hour: '4', timeZone: 'UTC' }]) {
    fs.writeFileSync(file, JSON.stringify({ version: 1, runs: [], night }))
    const odd = rig(t, { storagePath: file, clock })
    assert.deepEqual(odd.selfTest.history().night, { hour: NIGHT_HOUR, timeZone: 'UTC' })
    assert.match(odd.logged.join('\n'), /the nightly hour kept in .* is not one: the default is used/)
  }
  fs.writeFileSync(file, JSON.stringify({ version: 1, runs: [], night: { hour: 5, timeZone: 'Asia/Tokyo', by: 'x'.repeat(500), at: 'never' } }))
  assert.deepEqual(rig(t, { storagePath: file, clock }).selfTest.history().night, { hour: 5, timeZone: 'Asia/Tokyo', by: 'x'.repeat(80), at: null })
  assert.deepEqual(logged.filter((line) => /nightly hour/.test(line)), [])
  // The volume refuses: it is said, and the hour stays what it was.
  const lost = rig(t, { storagePath: path.join(authDir, 'absent', 'selftest.json'), clock })
  assert.throws(() => lost.selfTest.setNight({ hour: 6, timeZone: 'UTC' }, 'ada'), (e) => e.status === 500 && e.message === 'The hour could not be saved on the data volume. Nothing changed.')
  assert.deepEqual(lost.selfTest.history().night, { hour: NIGHT_HOUR, timeZone: 'UTC' })
})

test('the nightly run tries "Your agent" once more after a short wait before it counts as failing', async (t) => {
  assert.equal(RETRY_WAIT_MS, 20_000)
  const clock = { at: Date.parse('2026-11-11T03:00:00Z') }
  const waited = []
  let answers = []
  const calls = []
  const agent = async (user) => { calls.push(user.login); const next = answers.shift() ?? { status: 200 }; if (next instanceof Error) throw next; return next }
  const { selfTest, told, logged } = rig(t, { storagePath: true, clock, agent, timeoutMs: 60, more: { wait: async (ms) => { waited.push(ms) } } })
  const agentOf = (result) => result.checks.find((c) => c.id === 'agent')
  // Night 1, after a deploy: the agent does not start in time, then answers. No failure, nobody is told.
  answers = [new Error('dsh for @ada did not start')]
  let result = await selfTest.tick()
  assert.deepEqual([agentOf(result).state, result.ok, result.nowFails], ['ok', true, []])
  assert.match(agentOf(result).says, /^Your agent answers \(\d+ ms\)\. A first try failed, and the second one, 20 seconds later, passed: most often an agent that was starting\.$/)
  assert.deepEqual([calls.length, waited, told], [2, [RETRY_WAIT_MS], []])
  assert.match(logged.join('\n'), /selftest: agent did not pass at first \(This check failed: dsh for @ada did not start\.\) and passed 20 seconds later/)
  // Night 2: a first try that never answers counts as a failed try too.
  clock.at += 86_400_000
  let hang = true
  const slow = rig(t, { clock, timeoutMs: 40, agent: () => (hang ? (hang = false, new Promise(() => {})) : Promise.resolve({ status: 200 })), more: { wait: async (ms) => { waited.push(ms) } } })
  assert.equal(agentOf(await slow.selfTest.tick()).state, 'ok')
  assert.deepEqual(slow.told, [])
  // It fails twice: now it fails, it says it was tried twice, and the admins are told once.
  calls.length = 0; waited.length = 0
  answers = [{ status: 502 }, { status: 502 }]
  result = await selfTest.tick()
  assert.deepEqual([agentOf(result).state, agentOf(result).says, result.nowFails], ['fail', 'Your agent runs but answered HTTP 502 to the harness. It was tried twice, 20 seconds apart.', ['agent']])
  assert.deepEqual([calls.length, waited, told.map((entry) => entry.notice.title)], [2, [RETRY_WAIT_MS], ['Self-test: Your agent (dsh) now fails']])
  // A check that passes is asked once, and so are the checks that are not about a cold start.
  clock.at += 86_400_000
  calls.length = 0; waited.length = 0
  answers = []
  result = await selfTest.tick()
  assert.deepEqual([agentOf(result).state, calls.length, waited], ['ok', 1, []])
  // By hand, an admin wants the answer of now: one try, no wait.
  answers = [{ status: 500 }]
  result = await selfTest.run(admin)
  assert.deepEqual([agentOf(result).state, agentOf(result).says, calls.length, waited], ['fail', 'Your agent runs but answered HTTP 500 to the harness.', 2, []])
  // Only the agent is tried again: a backup that fails in the night fails at once.
  const other = rig(t, { clock, backup: { at: new Date(clock.at - 3600_000).toISOString(), ok: false, message: 'no space' }, more: { wait: async (ms) => { waited.push(ms) } } })
  result = await other.selfTest.tick()
  assert.deepEqual([result.nowFails, waited, other.agents], [['backup'], [], ['ada']])
  assert.ok(!JSON.stringify(selfTest.history()).includes(DASH))
})

test('the page: the hour and the time zone of the nightly run, saved from a small form', async () => {
  const html = selftestPage()
  assert.match(html, /<form id="sched"[\s\S]*<label for="hour">Nightly run from<\/label><select id="hour"[^>]*><option value="0">00:00<\/option>[\s\S]*<option value="23">23:00<\/option><\/select><label for="zone">in the time zone<\/label><input id="zone" list="zones" value="UTC"[\s\S]*<button class="ghost" id="save" type="submit">Save<\/button>/)
  assert.ok(!html.includes(DASH))
  const script = SELFTEST_BODY.match(/<script>([\s\S]*?)<\/script>/)[1]
  const nodes = { '#run': {}, '#msg': {}, '#out': {}, '#night': { textContent: '' }, '#hist': { innerHTML: '' }, '#sched': { onsubmit: null }, '#hour': { value: '0' }, '#zone': { value: '' }, '#zones': { innerHTML: '' }, '#mine': { hidden: true, textContent: '', onclick: null }, '#save': { disabled: false }, '#schedmsg': { textContent: '', className: '' } }
  const evil = '<img src=x onerror=alert(1)>'
  let sent = null, reply = null
  const context = {
    document: { querySelector: (s) => nodes[s] },
    fetch: async (url, init) => {
      if (url === '/__harness/api/selftest/history') return { ok: true, json: async () => ({ night: { hour: 4, timeZone: 'Europe/Paris', by: `ada${evil}`, at: '2026-11-10T09:00:00.000Z' }, keep: 30, runs: [] }) }
      sent = { url, init }
      return reply
    },
  }
  vm.runInNewContext(script, context)
  await new Promise((r) => setImmediate(r))
  // What is kept shows in the form and in the sentence above it, with who set it (as text: textContent).
  assert.deepEqual([nodes['#hour'].value, nodes['#zone'].value], ['4', 'Europe/Paris'])
  assert.match(nodes['#night'].textContent, /from 04:00 Europe\/Paris on\..*The last 30 runs are kept\. The hour was set by @ada<img[^,]*, .+\.$/)
  assert.match(nodes['#zones'].innerHTML, /^<option value="UTC"><option value="/)
  assert.match(nodes['#zones'].innerHTML, /<option value="Europe\/Paris">/)
  // Saving sends the hour as a number and the zone as typed, from the page of the harness.
  nodes['#hour'].value = '5'; nodes['#zone'].value = ' Asia/Tokyo '
  reply = { ok: true, json: async () => ({ changed: true, night: { hour: 5, timeZone: 'Asia/Tokyo', by: 'ada', at: '2026-11-11T10:00:00.000Z' } }) }
  let prevented = 0
  await nodes['#sched'].onsubmit({ preventDefault: () => { prevented += 1 } })
  assert.deepEqual([sent.url, sent.init.method, sent.init.headers['x-harness'], JSON.parse(sent.init.body), prevented], ['/__harness/api/selftest/night', 'POST', '1', { hour: 5, timeZone: 'Asia/Tokyo' }, 1])
  assert.deepEqual([nodes['#schedmsg'].textContent, nodes['#schedmsg'].className, nodes['#save'].disabled], ['Saved. The nightly run now starts from 05:00 Asia/Tokyo.', 'mut', false])
  assert.match(nodes['#night'].textContent, /from 05:00 Asia\/Tokyo on\./)
  assert.equal(nodes['#zone'].value, 'Asia/Tokyo')
  // The same again, then a zone the harness does not know: said in words, and the button works again.
  reply = { ok: true, json: async () => ({ changed: false, night: { hour: 5, timeZone: 'Asia/Tokyo', by: 'ada', at: '2026-11-11T10:00:00.000Z' } }) }
  await nodes['#sched'].onsubmit({})
  assert.equal(nodes['#schedmsg'].textContent, 'Nothing to change: it already runs at that hour.')
  nodes['#zone'].value = 'Mars/Olympus'
  reply = { ok: false, status: 400, json: async () => ({ error: 'This is not a time zone the harness knows. Write it like Europe/Paris, or UTC.' }) }
  await nodes['#sched'].onsubmit({})
  assert.deepEqual([nodes['#schedmsg'].textContent, nodes['#schedmsg'].className, nodes['#save'].disabled], ['This is not a time zone the harness knows. Write it like Europe/Paris, or UTC.', 'danger', false])
  assert.match(nodes['#night'].textContent, /from 05:00 Asia\/Tokyo on\./)
})

test('a change of time zone neither skips a night nor runs one twice: the last run keeps the day it was on, in the new zone', async (t) => {
  // 03:00 in Auckland (UTC+13 in November) on the 12th is 14:00 UTC on the 11th.
  const clock = { at: Date.parse('2026-11-11T13:00:00Z') }
  const first = rig(t, { storagePath: true, clock })
  const file = path.join(first.authDir, 'selftest.json')
  first.selfTest.setNight({ hour: 3, timeZone: 'Pacific/Auckland' }, 'ada')
  clock.at = Date.parse('2026-11-11T14:00:10Z')
  assert.equal((await first.selfTest.tick()).scheduled, true)
  assert.deepEqual([JSON.parse(fs.readFileSync(file, 'utf8')).lastDay, JSON.parse(fs.readFileSync(file, 'utf8')).nightAt], ['2026-11-12', '2026-11-11T14:00:10.000Z'])
  // 07:00 UTC on the 12th, back to UTC: the run was on the 11th there, so the night of the 12th is still due. It was skipped before.
  clock.at = Date.parse('2026-11-12T07:00:00Z')
  first.selfTest.setNight({ hour: 3, timeZone: 'UTC' }, 'ada')
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).lastDay, '2026-11-11')
  assert.equal((await first.selfTest.tick())?.scheduled, true, 'the night of the 12th in UTC is run')
  assert.equal(await first.selfTest.tick(), null)
  // An hour later, to Los Angeles (midnight of the 12th there; that run was at 23:00 on the 11th there): due again on the 12th at 03:00 there, not before.
  clock.at = Date.parse('2026-11-12T08:00:00Z')
  first.selfTest.setNight({ hour: 3, timeZone: 'America/Los_Angeles' }, 'ada')
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).lastDay, '2026-11-11')
  assert.equal(await first.selfTest.tick(), null)
  clock.at = Date.parse('2026-11-12T10:59:00Z')
  assert.equal(await first.selfTest.tick(), null, '02:59 in Los Angeles')
  clock.at = Date.parse('2026-11-12T11:00:30Z')
  assert.equal((await first.selfTest.tick()).scheduled, true)
  // The moment of the last run holds across a restart, also when thirty runs by hand pushed it out of the list.
  for (let i = 0; i < 30; i += 1) { clock.at += 1000; await first.selfTest.run(admin) }
  const again = rig(t, { storagePath: file, clock })
  assert.equal(again.selfTest.history().runs.some((r) => r.scheduled), false)
  // 12:00 UTC on the 12th is 01:00 on the 13th in Auckland: the run of 11:00 UTC was on the 13th there, so no second one on that day.
  clock.at = Date.parse('2026-11-12T12:00:00Z')
  again.selfTest.setNight({ hour: 0, timeZone: 'Pacific/Auckland' }, 'ada')
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).lastDay, '2026-11-13')
  assert.equal(await again.selfTest.tick(), null, 'not twice on the 13th in Auckland')
  clock.at = Date.parse('2026-11-13T11:00:10Z')
  assert.equal((await again.selfTest.tick()).scheduled, true, 'midnight of the 14th in Auckland')
  // A file from before the moment was kept: the nightly run still in the list says when it was.
  const old = JSON.parse(fs.readFileSync(file, 'utf8'))
  delete old.nightAt
  fs.writeFileSync(file, JSON.stringify(old))
  const older = rig(t, { storagePath: file, clock })
  clock.at = Date.parse('2026-11-13T12:00:00Z')
  older.selfTest.setNight({ hour: 3, timeZone: 'UTC' }, 'ada')
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).lastDay, '2026-11-13')
  assert.equal(await older.selfTest.tick(), null)
})

test('a nightly run cut by a restart is caught up in a western zone with a late hour', async (t) => {
  // 22:00 in Los Angeles (UTC-8 in November) is 06:00 UTC the day after.
  const clock = { at: Date.parse('2026-11-11T05:00:00Z') }
  let release, slow = false
  const first = rig(t, { storagePath: true, clock, timeoutMs: 60_000, agent: () => (slow ? new Promise((resolve) => { release = resolve }) : Promise.resolve({ status: 200 })) })
  const file = path.join(first.authDir, 'selftest.json')
  first.selfTest.setNight({ hour: 22, timeZone: 'America/Los_Angeles' }, 'ada')
  clock.at = Date.parse('2026-11-11T06:00:10Z')
  assert.equal((await first.selfTest.tick()).scheduled, true, 'the night of the 10th there, dated the 11th in UTC')
  // The next night starts, and the gate is stopped in the middle of it.
  clock.at = Date.parse('2026-11-12T06:00:10Z'); slow = true
  const going = first.selfTest.tick()
  await new Promise((resolve) => setImmediate(resolve))
  const kept = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.deepEqual([kept.lastDay, kept.nightDone, kept.runs.filter((r) => r.scheduled).map((r) => r.at.slice(0, 10))], ['2026-11-11', '2026-11-10', ['2026-11-11']])
  clock.at = Date.parse('2026-11-12T06:05:00Z')
  const restarted = rig(t, { storagePath: file, clock })
  assert.equal((await restarted.selfTest.tick())?.scheduled, true, 'the night of the 11th there is run after the restart')
  assert.equal(await restarted.selfTest.tick(), null)
  assert.equal(await rig(t, { storagePath: file, clock }).selfTest.tick(), null)
  release({ status: 200 }); await going
  // A file written before `nightDone` existed: the list of runs says it, by the day of each run in the kept zone.
  const night = { hour: 22, timeZone: 'America/Los_Angeles', by: 'ada', at: '2026-11-11T05:00:00.000Z' }
  const run = { ...JSON.parse(fs.readFileSync(file, 'utf8')).runs.find((r) => r.scheduled), at: '2026-11-11T06:00:10.000Z' }
  fs.writeFileSync(file, JSON.stringify({ version: 1, lastDay: '2026-11-11', runs: [run], night }))
  assert.equal((await rig(t, { storagePath: file, clock }).selfTest.tick())?.scheduled, true, 'that run was the night of the 10th there: the 11th is still due')
  fs.writeFileSync(file, JSON.stringify({ version: 1, lastDay: '2026-11-11', runs: [{ ...run, at: '2026-11-12T06:00:10.000Z' }], night }))
  assert.equal(await rig(t, { storagePath: file, clock }).selfTest.tick(), null, 'the run of the 11th there is in the list: done')
  // With the field, the list is not asked: a day marked and not done is due, whatever the list holds.
  fs.writeFileSync(file, JSON.stringify({ version: 1, lastDay: '2026-11-11', nightDone: null, runs: [{ ...run, at: '2026-11-12T06:00:10.000Z' }], night }))
  assert.equal((await rig(t, { storagePath: file, clock }).selfTest.tick())?.scheduled, true)
})

test('daylight saving: one nightly run per local day, at an hour that does not exist that night and at one that comes twice', async (t) => {
  // Europe/Paris, 02:00. On 29 March 2026 the clocks go from 02:00 to 03:00; on 25 October from 03:00 back to 02:00.
  for (const [from, days, skipped] of [['2026-03-27T12:00:00Z', ['2026-03-28', '2026-03-29', '2026-03-30'], '2026-03-29'], ['2026-10-23T12:00:00Z', ['2026-10-24', '2026-10-25', '2026-10-26'], null]]) {
    const clock = { at: Date.parse(from) }
    const { selfTest } = rig(t, { storagePath: true, clock })
    selfTest.setNight({ hour: 2, timeZone: 'Europe/Paris' }, 'ada')
    assert.equal((await selfTest.tick()).scheduled, true, 'the hour of that day is past: its run comes at once')
    const runs = []
    // Every minute for eighty hours, as the timer does.
    for (let minute = 0; minute < 80 * 60; minute += 1) {
      clock.at += 60_000
      const out = await selfTest.tick()
      if (out) runs.push(localAt(clock.at, 'Europe/Paris'))
    }
    assert.deepEqual(runs.map((r) => r.day), days)
    // The night the clocks skip 02:00, the run comes at 03:00; every other night at 02:00, and once when 02:00 comes twice.
    assert.deepEqual(runs.map((r) => r.hour), days.map((day) => (day === skipped ? 3 : 2)))
  }
})

test('the hour is changed while the nightly run is going: that run still counts for its day, and no second one starts', async (t) => {
  const clock = { at: Date.parse('2026-11-11T03:00:10Z') }
  let release
  const { selfTest, authDir } = rig(t, { storagePath: true, clock, timeoutMs: 60_000, agent: () => new Promise((resolve) => { release = resolve }) })
  const file = path.join(authDir, 'selftest.json')
  const going = selfTest.tick()
  await new Promise((resolve) => setImmediate(resolve))
  // 03:00 UTC on the 11th is 12:00 in Tokyo the same day.
  selfTest.setNight({ hour: 1, timeZone: 'Asia/Tokyo' }, 'ada')
  assert.equal(await selfTest.tick(), null, 'the run that is going is the one of today')
  release({ status: 200 })
  assert.equal((await going).scheduled, true)
  assert.equal(await selfTest.tick(), null)
  const kept = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.deepEqual([kept.lastDay, kept.nightDone, kept.runs.length], ['2026-11-11', '2026-11-11', 1])
  // A restart reads it as done, and the next one is at 01:00 in Tokyo on the 12th (16:00 UTC).
  const again = rig(t, { storagePath: file, clock })
  clock.at = Date.parse('2026-11-11T15:59:00Z')
  assert.equal(await again.selfTest.tick(), null)
  clock.at = Date.parse('2026-11-11T16:00:00Z')
  assert.equal((await again.selfTest.tick()).scheduled, true)
})

test('a night that was missed is caught up the next morning, once, and the day keeps its own run', async (t) => {
  // The night of the 10th ran. The harness is then down from before 03:00 on the 11th until after midnight.
  const clock = { at: Date.parse('2026-11-10T03:00:10Z') }
  const first = rig(t, { storagePath: true, clock })
  const file = path.join(first.authDir, 'selftest.json')
  assert.equal((await first.selfTest.tick()).caughtUp, undefined, 'a run at its hour is not a caught up one')
  clock.at = Date.parse('2026-11-12T00:20:00Z')
  const back = rig(t, { storagePath: file, clock })
  const caught = await back.selfTest.tick()
  assert.deepEqual([caught?.scheduled, caught?.caughtUp, caught?.by], [true, '2026-11-11', 'ada'])
  assert.equal(await back.selfTest.tick(), null, 'once')
  // A restart does not catch it up a second time, and nothing more comes before the hour.
  assert.equal(await rig(t, { storagePath: file, clock }).selfTest.tick(), null)
  clock.at = Date.parse('2026-11-12T02:59:00Z')
  assert.equal(await back.selfTest.tick(), null)
  // The 12th has its own run at its hour, and that one is not a caught up one.
  clock.at = Date.parse('2026-11-12T03:00:00Z')
  const own = await back.selfTest.tick()
  assert.deepEqual([own?.scheduled, own?.caughtUp], [true, undefined])
  assert.equal(await back.selfTest.tick(), null)
  // The morning after a night that ran: nothing to catch up, every minute until the hour.
  for (clock.at = Date.parse('2026-11-13T00:00:00Z'); clock.at < Date.parse('2026-11-13T03:00:00Z'); clock.at += 60_000) assert.equal(await back.selfTest.tick(), null)
  assert.equal((await back.selfTest.tick()).caughtUp, undefined)
  const runs = back.selfTest.history().runs
  assert.deepEqual(runs.map((r) => [r.at.slice(0, 13), r.caughtUp ?? null]), [['2026-11-13T03', null], ['2026-11-12T03', null], ['2026-11-12T00', '2026-11-11'], ['2026-11-10T03', null]])
  // The mark is kept across a restart, and a mark that is no day is dropped.
  assert.equal(rig(t, { storagePath: file, clock }).selfTest.history().runs[2].caughtUp, '2026-11-11')
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  saved.runs[2].caughtUp = '<b>'
  fs.writeFileSync(file, JSON.stringify(saved))
  assert.equal(Object.hasOwn(rig(t, { storagePath: file, clock }).selfTest.history().runs[2], 'caughtUp'), false)
  // Several nights missed: one run in the morning, not one per night.
  clock.at = Date.parse('2026-11-20T01:00:00Z')
  const late = rig(t, { storagePath: file, clock })
  assert.equal((await late.selfTest.tick()).caughtUp, '2026-11-19')
  assert.equal(await late.selfTest.tick(), null)
  // A harness that never ran a night has none to catch up: its first run comes at the hour.
  const fresh = rig(t, { storagePath: true, clock })
  await fresh.selfTest.run(admin)
  assert.equal(await fresh.selfTest.tick(), null)
  assert.equal(await rig(t, { storagePath: path.join(fresh.authDir, 'selftest.json'), clock }).selfTest.tick(), null)
})

test('a nightly run cut by a restart just before midnight is caught up in the morning, once', async (t) => {
  // 23:00 in Paris (UTC+1 in November). The run of the 11th starts at 23:59 there and the harness stops.
  const clock = { at: Date.parse('2026-11-11T12:00:00Z') }
  const held = []
  let slow = false
  const agent = () => (slow ? new Promise((resolve) => { held.push(resolve) }) : Promise.resolve({ status: 200 }))
  const first = rig(t, { storagePath: true, clock, timeoutMs: 60_000, agent })
  const file = path.join(first.authDir, 'selftest.json')
  first.selfTest.setNight({ hour: 23, timeZone: 'Europe/Paris' }, 'ada')
  clock.at = Date.parse('2026-11-11T22:59:30Z'); slow = true
  const going = first.selfTest.tick()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual([JSON.parse(fs.readFileSync(file, 'utf8')).lastDay, JSON.parse(fs.readFileSync(file, 'utf8')).nightDone], ['2026-11-11', null])
  // It comes back at 00:05 on the 12th there: the night of the 11th is run then, not at 23:00.
  clock.at = Date.parse('2026-11-11T23:05:00Z'); slow = false
  const back = rig(t, { storagePath: file, clock, agent })
  // A run by hand first, which writes the file: the night that is owed is not forgotten, also across one more restart.
  await back.selfTest.run(admin)
  const again = rig(t, { storagePath: file, clock, timeoutMs: 60_000, agent })
  // That catch-up run is cut too: the next start still owes it, once.
  slow = true
  const cut = again.selfTest.tick()
  await new Promise((resolve) => setImmediate(resolve))
  slow = false
  const third = rig(t, { storagePath: file, clock, agent })
  const caught = await third.selfTest.tick()
  assert.deepEqual([caught?.scheduled, caught?.caughtUp], [true, '2026-11-11'])
  assert.equal(await third.selfTest.tick(), null)
  assert.equal(await rig(t, { storagePath: file, clock, agent }).selfTest.tick(), null)
  // The 12th has its own run at 23:00 there, and the 13th has nothing to catch up.
  clock.at = Date.parse('2026-11-12T21:59:00Z')
  assert.equal(await third.selfTest.tick(), null)
  clock.at = Date.parse('2026-11-12T22:00:00Z')
  assert.deepEqual([(await third.selfTest.tick())?.caughtUp], [undefined])
  clock.at = Date.parse('2026-11-12T23:30:00Z')
  assert.equal(await third.selfTest.tick(), null)
  assert.equal(third.selfTest.history().runs.filter((r) => r.scheduled).length, 2)
  // A run cut and started again after the hour of the same day is that day's own run, not a caught up one.
  const other = rig(t, { storagePath: true, clock: { at: Date.parse('2026-11-11T03:00:10Z') }, timeoutMs: 60_000, agent: () => new Promise((resolve) => { held.push(resolve) }) })
  const stuck = other.selfTest.tick()
  await new Promise((resolve) => setImmediate(resolve))
  const same = await rig(t, { storagePath: path.join(other.authDir, 'selftest.json'), clock: { at: Date.parse('2026-11-11T03:02:00Z') } }).selfTest.tick()
  assert.deepEqual([same?.scheduled, same?.caughtUp], [true, undefined])
  for (const resolve of held) resolve({ status: 200 })
  await going; await cut; await stuck
})

test('the hour moved later on a day whose own night already ran: no second run that day, and nothing to catch up the next morning', async (t) => {
  const clock = { at: Date.parse('2026-11-11T03:00:10Z') }
  const { selfTest } = rig(t, { storagePath: true, clock })
  assert.equal((await selfTest.tick()).scheduled, true)
  selfTest.setNight({ hour: 22, timeZone: 'UTC' }, 'ada')
  for (clock.at = Date.parse('2026-11-11T03:01:00Z'); clock.at < Date.parse('2026-11-12T22:00:00Z'); clock.at += 600_000) assert.equal(await selfTest.tick(), null)
  assert.deepEqual([(await selfTest.tick())?.caughtUp], [undefined])
  assert.equal(selfTest.history().runs.length, 2)
})

test('two nights caught up in a row, then a change of time zone: the night caught up this morning is not run a second time', async (t) => {
  // The night of the 9th ran. The 10th and the 11th were both missed, and each was caught up the next morning.
  const clock = { at: Date.parse('2026-11-09T03:00:10Z') }
  const first = rig(t, { storagePath: true, clock })
  const file = path.join(first.authDir, 'selftest.json')
  await first.selfTest.tick()
  clock.at = Date.parse('2026-11-11T00:20:00Z')
  assert.equal((await rig(t, { storagePath: file, clock }).selfTest.tick())?.caughtUp, '2026-11-10')
  clock.at = Date.parse('2026-11-12T00:20:00Z')
  const back = rig(t, { storagePath: file, clock })
  assert.equal((await back.selfTest.tick())?.caughtUp, '2026-11-11')
  // An admin then moves the nightly run to New York, where it is still the 11th (19:20), an hour after 03:00.
  // The run of yesterday morning (the night of the 10th) must not pass for the last one: the 11th has its run.
  back.selfTest.setNight({ hour: 3, timeZone: 'America/New_York' }, 'ada')
  assert.equal(await back.selfTest.tick(), null, 'no second run for the night of the 11th')
  assert.equal(await rig(t, { storagePath: file, clock }).selfTest.tick(), null, 'nor after a restart')
  // The 12th of New York has its own run at 03:00 there (08:00 UTC).
  clock.at = Date.parse('2026-11-12T07:59:00Z')
  assert.equal(await back.selfTest.tick(), null)
  clock.at = Date.parse('2026-11-12T08:00:00Z')
  assert.deepEqual([(await back.selfTest.tick())?.scheduled, back.selfTest.history().runs[0].caughtUp], [true, undefined])
  // The same from a far eastern zone to a western one, before the hour of both: the same night is not caught up twice.
  const east = { at: Date.parse('2026-11-03T02:00:00Z') }
  const far = rig(t, { storagePath: true, clock: east })
  far.selfTest.setNight({ hour: 16, timeZone: 'Pacific/Kiritimati' }, 'ada')
  await far.selfTest.tick()
  east.at = Date.parse('2026-11-04T14:19:00Z')
  assert.equal((await far.selfTest.tick())?.caughtUp, '2026-11-04')
  east.at = Date.parse('2026-11-06T00:43:00Z')
  assert.equal((await far.selfTest.tick())?.caughtUp, '2026-11-05')
  far.selfTest.setNight({ hour: 16, timeZone: 'Europe/Paris' }, 'ada')
  assert.equal(await far.selfTest.tick(), null, 'the night of the 5th was caught up a moment ago')
})

test('a night caught up and the run of the same day: each has its own notice, the second does not take the place of the first', async (t) => {
  // The night of the 10th ran clean. The 11th was missed. On the 12th at 00:20 it is caught up and the backup fails.
  const clock = { at: Date.parse('2026-11-10T03:00:10Z') }
  let pushDown = false
  const push = async () => { if (pushDown) throw new Error('push.json is not JSON'); return { publicKey: newKeys().publicKey, devices: [{ id: 'a' }] } }
  const first = rig(t, { storagePath: true, clock, push })
  const file = path.join(first.authDir, 'selftest.json')
  await first.selfTest.tick()
  clock.at = Date.parse('2026-11-12T00:20:00Z')
  const back = rig(t, { storagePath: file, clock, push })
  fs.writeFileSync(path.join(back.authDir, 'backup.json'), JSON.stringify({ at: new Date(clock.at - 3600_000).toISOString(), ok: false, message: 'no room' }))
  const caught = await back.selfTest.tick()
  assert.deepEqual([caught.caughtUp, caught.nowFails], ['2026-11-11', ['backup']])
  // At 03:00 the same day the run of the 12th finds one more failure. Both notices are of the same UTC date:
  // with one tag for both, the inbox and the phone keep only the second, and nobody hears of the backup.
  clock.at = Date.parse('2026-11-12T03:00:00Z'); pushDown = true
  const own = await back.selfTest.tick()
  assert.deepEqual([own.caughtUp, own.nowFails], [undefined, ['push']])
  assert.deepEqual(back.told.map((entry) => entry.notice.title), ['Self-test: Backups now fails', 'Self-test: Push notifications now fails'])
  assert.notEqual(back.told[0].notice.tag, back.told[1].notice.tag)
  // The run of the day keeps the tag it always had, and the tag of a night caught up names that night.
  assert.deepEqual(back.told.map((entry) => entry.notice.tag), ['selftest:2026-11-11:caught-up', 'selftest:2026-11-12'])
  assert.equal(failureNotice({ at: '2026-11-12T00:20:00.000Z', caughtUp: '<b>', nowFails: ['a'], checks: [{ id: 'a', name: 'A', says: 'No.' }] }).tag, 'selftest:2026-11-12')
})

test('a kept file with an odd `owed` or an odd day does no harm: at most one run in the morning, and the run of the day at its hour', async (t) => {
  const morning = Date.parse('2026-11-12T01:00:00Z'), hour = Date.parse('2026-11-12T03:00:00Z')
  const scheduled = (r) => r.scheduled
  // [what the file holds, the night caught up in the morning (null: none)]
  const cases = [
    [{ owed: 7 }, null], [{ owed: '<b>' }, null], [{ owed: { day: '2026-11-11' } }, null], [{ owed: '2026-11-11T00:00:00Z' }, null], [{ owed: '' }, null],
    // A day to come, or today: nothing is owed before the hour.
    [{ owed: '2999-01-01' }, null], [{ owed: '9999-99-99' }, null], [{ owed: '2026-11-12' }, null],
    // A day long past, or one that never was: the night before today is caught up, once.
    [{ owed: '1999-01-01' }, '2026-11-11'], [{ owed: '0000-00-00' }, '2026-11-11'], [{ owed: '2026-11-11' }, '2026-11-11'],
    // A night that is done wins over what is owed.
    [{ lastDay: '2026-11-11', nightDone: '2026-11-11', owed: '2026-11-01' }, null],
    // Days that are no days.
    [{ lastDay: 20261111, nightDone: 20261111 }, null], [{ lastDay: 'zzzzzzzzzzzzzz', nightDone: 'zzzzzzzzzzzzzz' }, null],
    [{ lastDay: '2999-01-01', nightDone: '2999-01-01', nightAt: 'soon' }, null], [{ lastDay: '<script>', nightDone: null }, null],
  ]
  for (const [held, caught] of cases) {
    const clock = { at: morning }
    const first = rig(t, { storagePath: true, clock })
    const file = path.join(first.authDir, 'selftest.json')
    fs.writeFileSync(file, JSON.stringify({ version: 1, lastDay: null, nightDone: null, nightAt: null, nightFails: null, runs: [], ...held }))
    const { selfTest, logged } = rig(t, { storagePath: file, clock })
    const label = JSON.stringify(held)
    assert.equal((await selfTest.tick())?.caughtUp ?? null, caught, label)
    assert.equal(await selfTest.tick(), null, label)
    assert.equal(await rig(t, { storagePath: file, clock }).selfTest.tick(), null, label)
    clock.at = hour
    assert.deepEqual([(await selfTest.tick())?.scheduled, selfTest.history().runs[0].caughtUp], [true, undefined], label)
    assert.equal(await selfTest.tick(), null, label)
    assert.equal(selfTest.history().runs.filter(scheduled).length, caught ? 2 : 1, label)
    // What is written back holds days only, and the next morning owes nothing.
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
    assert.deepEqual([saved.lastDay, saved.nightDone, saved.owed], ['2026-11-12', '2026-11-12', null], label)
    clock.at = Date.parse('2026-11-13T02:00:00Z')
    assert.equal(await rig(t, { storagePath: file, clock }).selfTest.tick(), null, label)
    assert.deepEqual(logged, [], label)
  }
})

test('the first start after the deploy, with a file written before `owed` existed', async (t) => {
  const run = (at) => ({ at, ms: 900, by: 'ada', scheduled: true, checks: [{ id: 'model', name: 'Model route', state: 'ok', says: 'It answers.', todo: '' }] })
  const start = (clock, saved) => {
    const first = rig(t, { storagePath: true, clock })
    const file = path.join(first.authDir, 'selftest.json')
    fs.writeFileSync(file, JSON.stringify(saved))
    return rig(t, { storagePath: file, clock }).selfTest
  }
  // The usual file: last night ran and ended. Deployed in the afternoon, or before 03:00: no run comes from the deploy.
  const usual = { version: 1, lastDay: '2026-11-11', nightDone: '2026-11-11', nightAt: '2026-11-11T03:00:04.000Z', nightFails: [], runs: [run('2026-11-11T03:00:04.000Z')] }
  for (const at of ['2026-11-11T13:34:00Z', '2026-11-11T23:59:00Z', '2026-11-12T00:00:00Z', '2026-11-12T02:59:00Z']) assert.equal(await start({ at: Date.parse(at) }, usual).tick(), null, at)
  const clock = { at: Date.parse('2026-11-12T02:59:00Z') }
  const selfTest = start(clock, usual)
  clock.at += 60_000
  assert.deepEqual([(await selfTest.tick())?.scheduled, selfTest.history().runs[0].caughtUp], [true, undefined])
  // The same file, and the harness was down for two days before the deploy: one run for the night before, then the day's own.
  const late = { at: Date.parse('2026-11-14T01:10:00Z') }
  const down = start(late, usual)
  assert.equal((await down.tick())?.caughtUp, '2026-11-13')
  assert.equal(await down.tick(), null)
  late.at = Date.parse('2026-11-14T03:00:00Z')
  assert.equal((await down.tick())?.scheduled, true)
  assert.equal(down.history().runs.length, 3)
  // The old harness had marked last night and was stopped in the middle of it (the deploy itself, at 03:00).
  const cut = { version: 1, lastDay: '2026-11-11', nightDone: '2026-11-10', nightAt: '2026-11-11T03:00:04.000Z', nightFails: [], runs: [run('2026-11-10T03:00:04.000Z')] }
  const same = start({ at: Date.parse('2026-11-11T03:01:00Z') }, cut)
  assert.deepEqual([(await same.tick())?.scheduled, same.history().runs[0].caughtUp], [true, undefined], 'the same day after the hour: that day\'s own run')
  assert.equal(await same.tick(), null)
  const next = start({ at: Date.parse('2026-11-12T00:30:00Z') }, cut)
  assert.equal((await next.tick())?.caughtUp, '2026-11-11', 'the next morning: caught up')
  assert.equal(await next.tick(), null)
  // A file from before `nightDone` too, whose list still holds last night: it ran, nothing is owed.
  const older = { version: 1, lastDay: '2026-11-11', runs: [run('2026-11-11T03:00:04.000Z')] }
  assert.equal(await start({ at: Date.parse('2026-11-12T01:00:00Z') }, older).tick(), null)
})

test('a nightly hour of 00:00 catches up a missed night like any other hour: once, and the day keeps its own run', async (t) => {
  // The night of the 10th ran at 00:00 UTC. The harness is then down for the whole of the 11th.
  const clock = { at: Date.parse('2026-11-10T00:00:10Z') }
  const first = rig(t, { storagePath: true, clock, more: { nightHour: 0 } })
  const file = path.join(first.authDir, 'selftest.json')
  assert.equal((await first.selfTest.tick()).caughtUp, undefined, 'a run at its hour is not a caught up one')
  assert.equal(await first.selfTest.tick(), null)
  // The same day, later, and after a restart: nothing more.
  clock.at = Date.parse('2026-11-10T23:59:00Z')
  assert.equal(await rig(t, { storagePath: file, clock, more: { nightHour: 0 } }).selfTest.tick(), null)
  clock.at = Date.parse('2026-11-12T08:20:00Z')
  const back = rig(t, { storagePath: file, clock, more: { nightHour: 0 } })
  const caught = await back.selfTest.tick()
  assert.deepEqual([caught?.scheduled, caught?.caughtUp, caught?.by], [true, '2026-11-11', 'ada'])
  // The 12th then has its own run, which is not a caught up one, and nothing after it.
  clock.at += 60_000
  const own = await back.selfTest.tick()
  assert.deepEqual([own?.scheduled, own?.caughtUp], [true, undefined])
  assert.equal(await back.selfTest.tick(), null)
  assert.equal(await rig(t, { storagePath: file, clock, more: { nightHour: 0 } }).selfTest.tick(), null, 'a restart catches nothing up a second time')
  // A night that ran: the next day has one run at 00:00 and nothing to catch up.
  clock.at = Date.parse('2026-11-13T00:00:00Z')
  assert.equal((await back.selfTest.tick()).caughtUp, undefined)
  for (clock.at += 60_000; clock.at < Date.parse('2026-11-13T03:00:00Z'); clock.at += 600_000) assert.equal(await back.selfTest.tick(), null)
  assert.deepEqual(back.selfTest.history().runs.map((r) => [r.at.slice(0, 13), r.caughtUp ?? null]), [['2026-11-13T00', null], ['2026-11-12T08', null], ['2026-11-12T08', '2026-11-11'], ['2026-11-10T00', null]])
  // Several nights missed: one run for the night before, then the day's own.
  clock.at = Date.parse('2026-11-20T01:00:00Z')
  const late = rig(t, { storagePath: file, clock, more: { nightHour: 0 } })
  assert.equal((await late.selfTest.tick()).caughtUp, '2026-11-19')
  assert.equal((await late.selfTest.tick()).caughtUp, undefined)
  assert.equal(await late.selfTest.tick(), null)
  // A run cut by a restart: redone the same day as the day's own, caught up when midnight has passed.
  clock.at = Date.parse('2026-11-21T00:00:00Z')
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  fs.writeFileSync(file, JSON.stringify({ ...saved, lastDay: '2026-11-21', nightDone: '2026-11-20' }))
  clock.at = Date.parse('2026-11-21T00:05:00Z')
  const same = rig(t, { storagePath: file, clock, more: { nightHour: 0 } })
  assert.equal((await same.selfTest.tick()).caughtUp, undefined)
  assert.equal(await same.selfTest.tick(), null)
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), lastDay: '2026-11-22', nightDone: '2026-11-21' }))
  clock.at = Date.parse('2026-11-23T00:05:00Z')
  const cut = rig(t, { storagePath: file, clock, more: { nightHour: 0 } })
  assert.equal((await cut.selfTest.tick()).caughtUp, '2026-11-22')
  assert.equal((await cut.selfTest.tick()).caughtUp, undefined)
  assert.equal(await cut.selfTest.tick(), null)
  // The hour set to 00:00 in a zone by an admin: the day is the day of that zone.
  const paris = { at: Date.parse('2026-11-10T23:00:30Z') }
  const set = rig(t, { storagePath: true, clock: paris })
  set.selfTest.setNight({ hour: 0, timeZone: 'Europe/Paris' }, 'ada')
  assert.equal((await set.selfTest.tick()).caughtUp, undefined)
  paris.at = Date.parse('2026-11-12T23:30:00Z')
  const again = rig(t, { storagePath: path.join(set.authDir, 'selftest.json'), clock: paris })
  assert.equal((await again.selfTest.tick()).caughtUp, '2026-11-12')
  assert.equal((await again.selfTest.tick()).caughtUp, undefined)
  // A harness that never ran a night has none to catch up.
  const fresh = rig(t, { storagePath: true, clock, more: { nightHour: 0 } })
  assert.equal((await fresh.selfTest.tick()).caughtUp, undefined)
  assert.equal(await fresh.selfTest.tick(), null)
})

test('the last 14 nights: ran, caught up, missed and failed, kept apart from the runs by hand, across a restart', async (t) => {
  const clock = { at: Date.parse('2026-11-05T03:00:10Z') }
  const first = rig(t, { storagePath: true, clock })
  const file = path.join(first.authDir, 'selftest.json')
  // Before any night: fourteen days, none of them known, ending yesterday.
  assert.equal(STRIP_NIGHTS, 14)
  let nights = first.selfTest.history().nights
  assert.deepEqual([nights.length, nights[0].day, nights[13].day, [...new Set(nights.map((n) => n.state))]], [14, '2026-10-22', '2026-11-04', ['none']])
  // A run by hand is no night.
  await first.selfTest.run(admin)
  assert.deepEqual(first.selfTest.history().nights.map((n) => n.state), Array(14).fill('none'))
  // The 5th runs at its hour. The 6th is missed whole, and never caught up (the harness is back after the hour of the 7th).
  await first.selfTest.tick()
  nights = first.selfTest.history().nights
  assert.deepEqual(nights.slice(-2), [{ day: '2026-11-04', state: 'none' }, { day: '2026-11-05', state: 'ran' }])
  clock.at = Date.parse('2026-11-07T09:00:00Z')
  first.env.SECOND_MODEL_API_KEY = 'sk-unknown-key-0123456789abcdef'
  await first.selfTest.tick()
  // The 8th is missed and caught up on the morning of the 9th, and the 9th has its own run. The key is good again.
  clock.at = Date.parse('2026-11-09T01:00:00Z')
  first.env.SECOND_MODEL_API_KEY = KEYS.second
  assert.equal((await first.selfTest.tick()).caughtUp, '2026-11-08')
  // Before the run of the 9th the strip ends with the 8th.
  assert.equal(first.selfTest.history().nights.at(-1).day, '2026-11-08')
  clock.at = Date.parse('2026-11-09T03:00:00Z')
  await first.selfTest.tick()
  // The 10th is missed, and its catch-up on the 11th finds a check that fails.
  clock.at = Date.parse('2026-11-11T02:00:00Z')
  first.env.SECOND_MODEL_API_KEY = 'sk-unknown-key-0123456789abcdef'
  assert.equal((await first.selfTest.tick()).caughtUp, '2026-11-10')
  const expected = [
    { day: '2026-11-04', state: 'none' },
    { day: '2026-11-05', state: 'ran' },
    { day: '2026-11-06', state: 'missed' },
    { day: '2026-11-07', state: 'failed', fails: ['Second model'] },
    { day: '2026-11-08', state: 'caught', caughtUp: true },
    { day: '2026-11-09', state: 'ran' },
    { day: '2026-11-10', state: 'failed', caughtUp: true, fails: ['Second model'] },
  ]
  nights = first.selfTest.history().nights
  assert.equal(nights.length, 14)
  assert.deepEqual(nights.slice(-7), expected)
  // Thirty runs by hand push every nightly run out of the list: the strip still knows the nights, also after a restart.
  for (let i = 0; i < KEEP_RUNS; i += 1) await first.selfTest.run(admin)
  assert.equal(first.selfTest.history().runs.some((r) => r.scheduled), false)
  assert.deepEqual(first.selfTest.history().nights.slice(-7), expected)
  assert.deepEqual(rig(t, { storagePath: file, clock }).selfTest.history().nights.slice(-7), expected)
  // What is kept: one entry per night, the newest first.
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.deepEqual(saved.nights.map((n) => n.day), ['2026-11-10', '2026-11-09', '2026-11-08', '2026-11-07', '2026-11-05'])
  // A file from before the nights were kept: the nightly runs still in the list say it.
  const run = (at, more) => ({ at, ms: 5, by: 'ada', scheduled: true, checks: [{ id: 'model', name: 'Model route', state: 'ok', says: 'It answers.', todo: '' }], ...more })
  fs.writeFileSync(file, JSON.stringify({ version: 1, lastDay: '2026-11-10', nightDone: '2026-11-10', runs: [run('2026-11-10T03:00:00.000Z'), run('2026-11-09T00:30:00.000Z', { caughtUp: '2026-11-08' }), run('2026-11-07T03:00:00.000Z', { checks: [{ id: 'model', name: 'Model route', state: 'fail', says: 'No.', todo: '' }] })] }))
  assert.deepEqual(rig(t, { storagePath: file, clock }).selfTest.history().nights.slice(-5), [{ day: '2026-11-06', state: 'none' }, { day: '2026-11-07', state: 'failed', fails: ['Model route'] }, { day: '2026-11-08', state: 'caught', caughtUp: true }, { day: '2026-11-09', state: 'missed' }, { day: '2026-11-10', state: 'ran' }])
  // Nights that are not what the harness wrote: dropped or bounded, and nothing throws.
  const evil = '<img src=x onerror=alert(1)>'
  fs.writeFileSync(file, JSON.stringify({ version: 1, lastDay: '2026-11-10', nightDone: '2026-11-10', runs: [], nights: [null, 7, { day: evil, ok: true }, { day: '2026-11-10', ok: 'yes', caughtUp: 1, fails: [evil.repeat(100), 3] }, ...Array.from({ length: 60 }, () => ({ day: '2026-11-09', ok: true }))] }))
  const odd = rig(t, { storagePath: file, clock }).selfTest.history().nights
  assert.equal(odd.length, 14)
  assert.deepEqual([odd.at(-1).day, odd.at(-1).state, odd.at(-1).caughtUp, odd.at(-1).fails.map((f) => f.length)], ['2026-11-10', 'failed', undefined, [80, 1]])
  assert.ok(odd.every((n) => /^\d{4}-\d{2}-\d{2}$/.test(n.day)))
})

test('the page: the last nights as a strip, each with a sign and a title in words', async () => {
  const html = selftestPage()
  assert.match(html, /<h2[^>]*>Last 14 nights<\/h2>\n<div id="nights" class="small">/)
  const script = SELFTEST_BODY.match(/<script>([\s\S]*?)<\/script>/)[1]
  const nodes = { '#run': {}, '#msg': {}, '#out': {}, '#night': { textContent: '' }, '#hist': { innerHTML: '' }, '#nights': { innerHTML: '' } }
  const evil = '<img src=x onerror=alert(1)>'
  let nights = [
    { day: '2026-11-06', state: 'none' },
    { day: '2026-11-07', state: 'ran' },
    { day: '2026-11-08', state: 'caught', caughtUp: true },
    { day: '2026-11-09', state: 'missed' },
    { day: '2026-11-10', state: 'failed', fails: ['Model route', `Voice ${evil}`] },
    { day: '2026-11-11', state: 'failed', caughtUp: true, fails: ['Backups'] },
    { day: '2026-11-12', state: 'unheard of' },
  ]
  const context = () => ({ document: { querySelector: (s) => nodes[s] }, fetch: async () => ({ ok: true, json: async () => ({ night: { hour: 3, timeZone: 'UTC' }, keep: 30, runs: [], nights }) }) })
  vm.runInNewContext(script, context())
  await new Promise((r) => setImmediate(r))
  const strip = nodes['#nights'].innerHTML
  const cells = [...strip.matchAll(/<li data-night="([^"]+)" data-state="([^"]+)" title="([^"]*)" aria-label="([^"]*)"[^>]*><div aria-hidden="true"[^>]*>([^<]*)<\/div>/g)].map((m) => m.slice(1))
  assert.deepEqual(cells.map((c) => [c[0], c[1], c[4]]), [['2026-11-06', 'none', '·'], ['2026-11-07', 'ran', '✓'], ['2026-11-08', 'caught', '↻'], ['2026-11-09', 'missed', '○'], ['2026-11-10', 'failed', '✕'], ['2026-11-11', 'failed', '✕']])
  // Each night says in words what it came to: the title and the label are the same sentence.
  assert.ok(cells.every((c) => c[2] === c[3] && c[2].length > 10))
  assert.match(cells[0][2], /: nothing is kept for this night\.$/)
  assert.match(cells[1][2], /7.*: ran at its hour, no check fails\.$/)
  assert.match(cells[2][2], /: missed, then caught up the next morning\. No check fails\.$/)
  assert.match(cells[3][2], /: missed\. The harness did not run the self-test that night\.$/)
  assert.match(cells[4][2], /: ran at its hour, and 2 checks fail: Model route, Voice &lt;img src=x onerror=alert\(1\)&gt;\.$/)
  assert.match(cells[5][2], /: missed, then caught up the next morning, and one check fails: Backups\.$/)
  assert.ok(!strip.includes('<img'))
  // The counts are said in words under the strip, with the sign of each.
  assert.match(strip, /<p class="mut" id="nightsum"[^>]*>✓ 1 ran, ↻ 1 caught up, ○ 1 missed, ✕ 2 failed\. The oldest night is on the left\./)
  assert.ok(!strip.includes(DASH))
  // No night known yet: one sentence, no empty strip.
  nights = Array.from({ length: 14 }, (_, i) => ({ day: `2026-11-${String(i + 1).padStart(2, '0')}`, state: 'none' }))
  vm.runInNewContext(script, context())
  await new Promise((r) => setImmediate(r))
  assert.equal(nodes['#nights'].innerHTML, '<p class="mut">No night yet. The first nightly run comes tonight.</p>')
})

test('the strip after a change of time zone: a night keeps the moment it ran, and today is not shown as run before its run', async (t) => {
  // The night of the 10th runs at 03:00 UTC, the one of the 11th too.
  const clock = { at: Date.parse('2026-11-10T03:00:10Z') }
  const first = rig(t, { storagePath: true, clock })
  const file = path.join(first.authDir, 'selftest.json')
  await first.selfTest.tick()
  clock.at = Date.parse('2026-11-11T03:00:10Z')
  await first.selfTest.tick()
  assert.deepEqual(first.selfTest.history().nights.slice(-2).map((n) => [n.day, n.state]), [['2026-11-10', 'ran'], ['2026-11-11', 'ran']])
  // An admin moves the nightly run to 03:00 in Los Angeles, where it is still the evening of the 10th.
  clock.at = Date.parse('2026-11-11T04:00:00Z')
  first.selfTest.setNight({ hour: 3, timeZone: 'America/Los_Angeles' }, 'ada')
  assert.equal(await first.selfTest.tick(), null, 'the 10th of that zone had its run')
  assert.equal(first.selfTest.history().nights.at(-1).day, '2026-11-10')
  // The 11th there, before its hour: the strip ends with the 10th, the 11th has not run.
  clock.at = Date.parse('2026-11-11T09:30:00Z')
  assert.equal(await first.selfTest.tick(), null)
  const before = first.selfTest.history().nights
  assert.deepEqual([before.length, before.at(-1).day, before.at(-1).state], [14, '2026-11-10', 'ran'])
  // The same after the runs by hand pushed the nightly ones out of the list, and after a restart.
  for (let i = 0; i < KEEP_RUNS; i += 1) await first.selfTest.run(admin)
  assert.equal(first.selfTest.history().nights.at(-1).day, '2026-11-10')
  assert.equal(rig(t, { storagePath: file, clock }).selfTest.history().nights.at(-1).day, '2026-11-10')
  // At its hour the 11th runs, and the strip ends with it.
  clock.at = Date.parse('2026-11-11T11:00:30Z')
  assert.equal((await first.selfTest.tick())?.scheduled, true)
  assert.deepEqual(first.selfTest.history().nights.slice(-2).map((n) => [n.day, n.state]), [['2026-11-10', 'ran'], ['2026-11-11', 'ran']])
  assert.equal(await first.selfTest.tick(), null)
  // Back east (UTC): the run of the 11th in Los Angeles was on the 11th in UTC too, and nothing runs twice.
  first.selfTest.setNight({ hour: 3, timeZone: 'UTC' }, 'ada')
  assert.equal(await first.selfTest.tick(), null)
  assert.deepEqual(first.selfTest.history().nights.slice(-2).map((n) => [n.day, n.state]), [['2026-11-10', 'ran'], ['2026-11-11', 'ran']])
})

test('nights kept for days to come, twice, or in no order: the real nights are not pushed out', async (t) => {
  const clock = { at: Date.parse('2026-11-11T02:00:00Z') }
  const dir = rig(t, { storagePath: true, clock })
  const file = path.join(dir.authDir, 'selftest.json')
  // A clock that was once far ahead (or a hand in the file) left more nights of days to come than are kept,
  // then the same night many times, and the real nights last, the oldest first.
  const ahead = Array.from({ length: 30 }, (_, i) => ({ day: `2031-01-${String(i + 1).padStart(2, '0')}`, ok: true }))
  const real = [{ day: '2026-11-07', ok: true }, { day: '2026-11-08', ok: false, fails: ['Backups'] }, { day: '2026-11-09', ok: true }, { day: '2026-11-10', ok: true }]
  fs.writeFileSync(file, JSON.stringify({ version: 1, lastDay: '2026-11-10', nightDone: '2026-11-10', runs: [], nights: [...ahead, ...Array.from({ length: 30 }, () => ({ day: '2026-11-06', ok: true })), { day: '2026-13-45', ok: true }, ...real] }))
  const back = rig(t, { storagePath: file, clock })
  const states = (h) => h.nights.slice(-6).map((n) => [n.day.slice(8), n.state])
  const expected = [['05', 'none'], ['06', 'ran'], ['07', 'ran'], ['08', 'failed'], ['09', 'ran'], ['10', 'ran']]
  assert.deepEqual(states(back.selfTest.history()), expected)
  // The night of the 11th runs: it is kept with the others, and the days to come are gone from the file.
  clock.at = Date.parse('2026-11-11T03:00:00Z')
  await back.selfTest.tick()
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')).nights.map((n) => n.day)
  assert.deepEqual(saved, ['2026-11-11', '2026-11-10', '2026-11-09', '2026-11-08', '2026-11-07', '2026-11-06'])
  assert.deepEqual(rig(t, { storagePath: file, clock }).selfTest.history().nights.slice(-6).map((n) => [n.day.slice(8), n.state]), [...expected.slice(1), ['11', 'ran']])
})

test('00:00 in a zone: a restart between the night caught up and the day\'s own run, and a clock that skips or repeats midnight', async (t) => {
  // Havana: the clocks go from 00:00 to 01:00 on 8 March 2026 and from 01:00 back to 00:00 on 1 November 2026.
  const clock = { at: Date.parse('2026-03-06T05:00:20Z') }
  const first = rig(t, { storagePath: true, clock })
  const file = path.join(first.authDir, 'selftest.json')
  first.selfTest.setNight({ hour: 0, timeZone: 'America/Havana' }, 'ada')
  assert.equal((await first.selfTest.tick()).caughtUp, undefined)
  // The 7th is missed whole. Back on the 8th, a day with no hour 00: the 7th is caught up, then the harness restarts.
  clock.at = Date.parse('2026-03-08T05:00:30Z')
  assert.deepEqual(localAt(clock.at, 'America/Havana'), { day: '2026-03-08', hour: 1 })
  assert.equal((await rig(t, { storagePath: file, clock }).selfTest.tick()).caughtUp, '2026-03-07')
  // After the restart the day's own run comes, once, and nothing is caught up a second time.
  clock.at += 30_000
  const again = rig(t, { storagePath: file, clock })
  const own = await again.selfTest.tick()
  assert.deepEqual([own?.scheduled, own?.caughtUp], [true, undefined])
  assert.equal(await again.selfTest.tick(), null)
  assert.equal(await rig(t, { storagePath: file, clock }).selfTest.tick(), null)
  assert.deepEqual(again.selfTest.history().nights.slice(-3).map((n) => [n.day, n.state]), [['2026-03-06', 'ran'], ['2026-03-07', 'caught'], ['2026-03-08', 'ran']])
  // A restart in the middle of the night caught up: it is caught up again, once, then the day's own run.
  clock.at = Date.parse('2026-03-10T06:00:00Z')
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  fs.writeFileSync(file, JSON.stringify({ ...saved, lastDay: '2026-03-09', nightAt: null }))
  const cut = rig(t, { storagePath: file, clock })
  assert.equal((await cut.selfTest.tick()).caughtUp, '2026-03-09')
  assert.equal((await cut.selfTest.tick()).caughtUp, undefined)
  assert.equal(await cut.selfTest.tick(), null)
  // 1 November: the hour 00 comes twice. One run for that day, at each minute of both hours nothing more.
  clock.at = Date.parse('2026-10-31T04:00:10Z')
  const autumn = rig(t, { storagePath: file, clock })
  await autumn.selfTest.tick(); await autumn.selfTest.tick()
  let runs = 0
  for (clock.at = Date.parse('2026-11-01T03:50:00Z'); clock.at < Date.parse('2026-11-01T07:00:00Z'); clock.at += 300_000) if (await autumn.selfTest.tick()) runs += 1
  assert.equal(runs, 1)
  assert.deepEqual(autumn.selfTest.history().nights.slice(-2).map((n) => [n.day, n.state]), [['2026-10-31', 'ran'], ['2026-11-01', 'ran']])
})

// Nights written before the moment of a night was kept (`at`): the day, the result, nothing else.
const oldNights = (file, more = {}) => fs.writeFileSync(file, JSON.stringify({
  version: 1, lastDay: '2026-11-10', nightDone: '2026-11-10', nightAt: '2026-11-10T03:00:02.000Z', nightFails: ['backup'], runs: [],
  nights: [
    { day: '2026-11-10', ok: false, caughtUp: false, fails: ['Backups'] },
    { day: '2026-11-09', ok: true, caughtUp: false, fails: [] },
    { day: '2026-11-07', ok: true, caughtUp: true, fails: [] },
    { day: '2026-11-06', ok: false, caughtUp: false, fails: ['Voice'] },
  ],
  ...more,
}))
const lastNights = (selfTest, count) => selfTest.history().nights.slice(-count).map((n) => [n.day.slice(8), n.state, ...(n.fails ?? [])])

test('nights kept before their moment was: a change of time zone moves each to its day, and none is dropped or shown twice', async (t) => {
  const clock = { at: Date.parse('2026-11-11T03:00:10Z') }
  const dir = rig(t, { storagePath: true, clock })
  const file = path.join(dir.authDir, 'selftest.json')
  oldNights(file)
  const back = rig(t, { storagePath: file, clock })
  await back.selfTest.tick()
  const utc = [['06', 'failed', 'Voice'], ['07', 'caught'], ['08', 'missed'], ['09', 'ran'], ['10', 'failed', 'Backups'], ['11', 'ran']]
  assert.deepEqual(lastNights(back.selfTest, 6), utc)
  // 03:00 UTC is the evening before in Los Angeles: each night that ran at its hour is of the day before there.
  // The night that failed on the 10th is still shown (on the 9th), not pushed out by the one of the 11th.
  clock.at = Date.parse('2026-11-11T04:00:00Z')
  back.selfTest.setNight({ hour: 3, timeZone: 'America/Los_Angeles' }, 'ada')
  const west = [['05', 'failed', 'Voice'], ['06', 'missed'], ['07', 'caught'], ['08', 'ran'], ['09', 'failed', 'Backups'], ['10', 'ran']]
  assert.deepEqual(lastNights(back.selfTest, 6), west)
  assert.equal(await back.selfTest.tick(), null)
  // The same after a restart, and every day shown is a day.
  const again = rig(t, { storagePath: file, clock })
  assert.deepEqual(lastNights(again.selfTest, 6), west)
  assert.ok(again.selfTest.history().nights.every((n) => /^\d{4}-\d{2}-\d{2}$/.test(n.day) && Number.isFinite(Date.parse(`${n.day}T00:00:00Z`))))
  // Back to UTC: each night is on the day it was written with.
  again.selfTest.setNight({ hour: 3, timeZone: 'UTC' }, 'ada')
  assert.deepEqual(lastNights(again.selfTest, 6), utc)
  // What is kept: each night that ran at its hour now has a moment, a night caught up has none.
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')).nights
  assert.deepEqual(saved.map((n) => [n.day, n.at ?? null]), [['2026-11-11', '2026-11-11T03:00:10.000Z'], ['2026-11-10', '2026-11-10T03:00:02.000Z'], ['2026-11-09', '2026-11-09T03:00:00.000Z'], ['2026-11-07', null], ['2026-11-06', '2026-11-06T03:00:00.000Z']])
})

test('nights kept before their moment was: the run still in the list says when, and the nightly run of the list is not shown as a second night', async (t) => {
  // The hour was 03:00 UTC when the 9th and the 10th ran, and an admin moved it to 22:00 UTC since.
  const clock = { at: Date.parse('2026-11-11T10:00:00Z') }
  const dir = rig(t, { storagePath: true, clock })
  const file = path.join(dir.authDir, 'selftest.json')
  const run = (at, state) => ({ at, ms: 5, by: 'ada', scheduled: true, checks: [{ id: 'backup', name: 'Backups', state, says: 'So.', todo: '' }] })
  oldNights(file, { night: { hour: 22, timeZone: 'UTC', by: 'ada', at: '2026-11-10T09:00:00.000Z' }, runs: [run('2026-11-10T03:00:02.000Z', 'fail'), run('2026-11-09T03:00:01.000Z', 'ok')] })
  const back = rig(t, { storagePath: file, clock })
  assert.deepEqual(lastNights(back.selfTest, 2), [['09', 'ran'], ['10', 'failed', 'Backups']])
  // In Tokyo 03:00 UTC is noon of the same day: the nights stay where they are (22:00 UTC would be the day after).
  back.selfTest.setNight({ hour: 22, timeZone: 'Asia/Tokyo' }, 'ada')
  assert.deepEqual(lastNights(back.selfTest, 3), [['08', 'missed'], ['09', 'ran'], ['10', 'failed', 'Backups']])
  // In Los Angeles both are of the day before, each once.
  back.selfTest.setNight({ hour: 22, timeZone: 'America/Los_Angeles' }, 'ada')
  assert.deepEqual(lastNights(back.selfTest, 3), [['08', 'ran'], ['09', 'failed', 'Backups'], ['10', 'missed']])
  assert.equal(back.selfTest.history().nights.filter((n) => n.state === 'failed' && n.fails[0] === 'Backups').length, 1)
})

test('the moment a day reaches an hour in a zone, also when that hour does not exist or comes twice', () => {
  assert.equal(new Date(momentOf('2026-11-10', 3, 'UTC')).toISOString(), '2026-11-10T03:00:00.000Z')
  assert.equal(new Date(momentOf('2026-11-10', 3, 'America/Los_Angeles')).toISOString(), '2026-11-10T11:00:00.000Z')
  assert.equal(new Date(momentOf('2026-11-10', 0, 'Pacific/Kiritimati')).toISOString(), '2026-11-09T10:00:00.000Z')
  assert.equal(new Date(momentOf('2026-11-10', 23, 'Asia/Kolkata')).toISOString(), '2026-11-10T17:30:00.000Z')
  // 02:00 does not exist in Paris on 29 March 2026: the first minute after it. On 25 October it comes twice: the first one.
  assert.equal(new Date(momentOf('2026-03-29', 2, 'Europe/Paris')).toISOString(), '2026-03-29T01:00:00.000Z')
  assert.equal(new Date(momentOf('2026-10-25', 2, 'Europe/Paris')).toISOString(), '2026-10-25T00:00:00.000Z')
  for (const zone of ['UTC', 'America/Los_Angeles', 'Asia/Kolkata', 'Pacific/Kiritimati', 'Pacific/Niue']) for (const hour of [0, 3, 23]) assert.deepEqual(localAt(momentOf('2026-11-10', hour, zone), zone), { day: '2026-11-10', hour })
})

test('a night that fails after a green one: the notice and the page say what changed since, by the names of the checks', async (t) => {
  const clock = { at: Date.parse('2026-11-10T03:00:00Z') }
  const first = rig(t, { storagePath: true, clock, lists: { [KEYS.main]: ['spark', 'spark-tts'] } })
  const file = path.join(first.authDir, 'selftest.json')
  const night = async (rigged, day) => { clock.at = Date.parse(`2026-11-${day}T03:00:00Z`); rigged.told.length = 0; return rigged.selfTest.tick() }
  const backup = (ok) => fs.writeFileSync(path.join(first.authDir, 'backup.json'), JSON.stringify({ at: new Date(clock.at + 86_400_000 - 3600_000).toISOString(), ok, message: ok ? '' : 'restic: wrong password', verifiedAt: new Date(clock.at + 86_400_000 - 3600_000).toISOString() }))
  // The 10th fails and no green night is known: the notice is the one of before, and the page says nothing more.
  clock.at -= 86_400_000; backup(false)
  assert.equal((await night(first, 10)).ok, false)
  assert.equal(first.told[0].notice.body, 'The last backup failed 1 h ago: restic: wrong password. The Self-test page says what to do.')
  assert.equal(first.selfTest.history().since, null)
  // The 11th is green (voice has one model missing: a check to look at passes).
  backup(true)
  const green = await night(first, 11)
  assert.deepEqual([green.ok, green.since, first.selfTest.history().since, first.told.length], [true, undefined, null, 0])
  // The 12th: the backup fails. Named, with the checks that still pass. The second model is one of them.
  backup(false)
  const still = ['Model route (LiteLLM), default model', 'Second model', 'Your agent (dsh)', 'Data volume', 'Push notifications', 'Voice (dictation and reading aloud)']
  const twelfth = await night(first, 12)
  assert.deepEqual(twelfth.since, { day: '2026-11-12', green: '2026-11-11', fails: ['Backups'], passes: still })
  assert.deepEqual(first.selfTest.history().since, twelfth.since)
  assert.deepEqual([first.told[0].notice.title, first.told[0].notice.body], ['Self-test: Backups now fails', 'Since the last green night (11 Nov), now failing: Backups. 6 other checks still pass. The last backup failed 1 h ago: restic: wrong password. The Self-test page says what to do.'])
  // Runs by hand in between change nothing, and neither does a restart.
  for (let i = 0; i < KEEP_RUNS; i += 1) await first.selfTest.run(admin)
  const back = rig(t, { storagePath: file, clock, authDir: first.authDir, lists: { [KEYS.main]: ['spark', 'spark-tts'] } })
  assert.deepEqual(back.selfTest.history().since, twelfth.since)
  // The 13th: the second model fails too. The notice is about it, and says both against the green night of the 11th.
  back.env.SECOND_MODEL_API_KEY = 'sk-unknown-key-0123456789abcdef'
  const thirteenth = await night(back, 13)
  assert.deepEqual(thirteenth.nowFails, ['second-model'])
  assert.deepEqual(thirteenth.since, { day: '2026-11-13', green: '2026-11-11', fails: ['Second model', 'Backups'], passes: still.filter((name) => name !== 'Second model') })
  assert.equal(back.told[0].notice.title, 'Self-test: Second model now fails')
  assert.match(back.told[0].notice.body, /^Since the last green night \(11 Nov\), now failing: Second model, Backups\. 5 other checks still pass\. The key of the second model works, .*The Self-test page says what to do\.$/)
  assert.ok(back.told[0].notice.body.length <= 300 && !back.told[0].notice.body.includes(DASH))
  // The 14th fails the same way: nobody is told again, the page still says it, for the 14th.
  assert.equal((await night(back, 14)).nowFails.length, 0)
  assert.deepEqual([back.told.length, back.selfTest.history().since.day, back.selfTest.history().since.green], [0, '2026-11-14', '2026-11-11'])
  // The 15th is green again: nothing more to say, and it is the night the next failure is told against.
  back.env.SECOND_MODEL_API_KEY = KEYS.second
  backup(true)
  assert.equal((await night(back, 15)).ok, true)
  assert.equal(back.selfTest.history().since, null)
  backup(false)
  assert.equal((await night(back, 16)).since.green, '2026-11-15')
  // What is kept of the green night: the state of each check, no sentence. Small and bounded.
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.deepEqual([saved.lastGreen.day, saved.lastGreen.at, saved.lastGreen.checks.length, Object.keys(saved.lastGreen.checks[0])], ['2026-11-15', '2026-11-15T03:00:00.000Z', 7, ['id', 'name', 'state']])
  assert.ok(JSON.stringify(saved.lastGreen).length < 1000)
  // A change of time zone: the days named are days of the new zone (03:00 UTC is the evening before in Los Angeles).
  back.selfTest.setNight({ hour: 3, timeZone: 'America/Los_Angeles' }, 'ada')
  assert.deepEqual([back.selfTest.history().since.day, back.selfTest.history().since.green], ['2026-11-15', '2026-11-14'])
})

test('the last green night in a file that is not what the harness wrote, and in one written before it was kept', async (t) => {
  const clock = { at: Date.parse('2026-11-12T03:00:00Z') }
  const dir = rig(t, { storagePath: true, clock })
  const file = path.join(dir.authDir, 'selftest.json')
  const evil = '<img src=x onerror=alert(1)>'
  // Odd values: a green night with a failing check is no green night, names are bounded, nothing throws.
  for (const lastGreen of [7, 'yes', { day: evil, checks: [] }, { day: '2026-11-11' }, { day: '2026-11-11', checks: [{ id: 'model', name: 'Model', state: 'fail' }] }]) {
    fs.writeFileSync(file, JSON.stringify({ version: 1, lastDay: '2026-11-11', nightDone: '2026-11-11', runs: [], lastGreen, since: lastGreen }))
    const odd = rig(t, { storagePath: file, clock, backup: { at: new Date(clock.at).toISOString(), ok: false, message: 'no' } })
    assert.equal(odd.selfTest.history().since, null)
    const result = await odd.selfTest.tick()
    assert.deepEqual([result.ok, result.since], [false, undefined])
  }
  fs.writeFileSync(file, JSON.stringify({ version: 1, lastDay: '2026-11-11', nightDone: '2026-11-11', runs: [], lastGreen: { day: '2026-11-11', at: 'never', checks: Array.from({ length: 90 }, (_, i) => ({ id: `c${i}`, name: evil.repeat(40), state: i ? 'ok' : 'odd', says: 'kept by nobody' })) }, since: { day: '2026-11-11', green: '2026-11-10', fails: [evil.repeat(40), 3], passes: Array.from({ length: 90 }, () => 'x') } }))
  const bounded = rig(t, { storagePath: file, clock })
  const since = bounded.selfTest.history().since
  assert.deepEqual([since.fails.map((f) => f.length), since.passes.length], [[80, 1], 40])
  // A file from before: the newest nightly run of the list, when no check failed in it, is the green night.
  const run = (at, state, more) => ({ at, ms: 5, by: 'ada', scheduled: true, checks: [{ id: 'backup', name: 'Backups', state, says: 'So.', todo: '' }, { id: 'volume', name: 'Data volume', state: 'ok', says: 'So.', todo: '' }], ...more })
  fs.writeFileSync(file, JSON.stringify({ version: 1, lastDay: '2026-11-11', nightDone: '2026-11-11', nightFails: [], runs: [run('2026-11-11T03:00:00.000Z', 'ok'), run('2026-11-10T03:00:00.000Z', 'fail')] }))
  const before = rig(t, { storagePath: file, clock, backup: { at: new Date(clock.at).toISOString(), ok: false, message: 'no' } })
  const result = await before.selfTest.tick()
  assert.deepEqual([result.since.green, result.since.fails, result.since.passes], ['2026-11-11', ['Backups'], ['Data volume']])
  // When that newest nightly run failed, no green night is known.
  fs.writeFileSync(file, JSON.stringify({ version: 1, lastDay: '2026-11-11', nightDone: '2026-11-11', nightFails: ['backup'], runs: [run('2026-11-11T03:00:00.000Z', 'fail'), run('2026-11-10T03:00:00.000Z', 'ok')] }))
  assert.equal((await rig(t, { storagePath: file, clock, backup: { at: new Date(clock.at).toISOString(), ok: false, message: 'no' } }).selfTest.tick()).since, undefined)
})

test('what changed since the last green night, in words: for the notice and for the page', async () => {
  const green = { day: '2026-11-11', checks: [{ id: 'a', state: 'ok' }, { id: 'b', state: 'warn' }, { id: 'c', state: 'off' }, { id: 'd', state: 'ok' }, { id: 'e', state: 'ok' }] }
  const now = { checks: [{ id: 'a', name: 'A', state: 'fail' }, { id: 'b', name: 'B', state: 'ok' }, { id: 'c', name: 'C', state: 'ok' }, { id: 'd', name: 'D', state: 'off' }, { id: 'e', name: 'E, with a comma', state: 'warn' }, { id: 'f', name: 'F', state: 'fail' }] }
  // A check not set up then or now is in neither list; one that did not exist then and fails is new.
  const since = changedSince(green, now)
  assert.deepEqual(since, { green: '2026-11-11', fails: ['A', 'F'], passes: ['B', 'E, with a comma'] })
  const day = (d) => `day ${d.slice(8)}`
  assert.equal(sinceWords(since, day), 'Since the last green night (day 11), now failing: A, F. Still passing: B; E, with a comma.')
  assert.equal(sinceWords(since, day, true), 'Since the last green night (day 11), now failing: A, F. 2 other checks still pass.')
  assert.equal(sinceWords({ green: '2026-11-11', fails: ['A'], passes: ['B'] }, day, true), 'Since the last green night (day 11), now failing: A. One other check still passes.')
  assert.equal(sinceWords({ green: '2026-11-11', fails: ['A'], passes: [] }, day), 'Since the last green night (day 11), now failing: A. No check still passes.')
  // The notice names the checks that still pass when there is room, counts them when there is not, and never passes 300.
  const result = (says, passes) => ({ at: '2026-11-12T03:00:00.000Z', nowFails: ['a'], checks: [{ id: 'a', name: 'A', state: 'fail', says }], since: { day: '2026-11-12', green: '2026-11-11', fails: ['A'], passes } })
  assert.equal(failureNotice(result('A says no.', ['B', 'C'])).body, 'Since the last green night (11 Nov), now failing: A. Still passing: B, C. A says no. The Self-test page says what to do.')
  const long = failureNotice(result('x'.repeat(600), ['B', 'C'])).body
  assert.match(long, /^Since the last green night \(11 Nov\), now failing: A\. 2 other checks still pass\. x+… The Self-test page says what to do\.$/)
  assert.equal(long.length, 300)
  const many = failureNotice(result('A says no.', Array.from({ length: 30 }, (_, i) => `A check with a long name ${i}`))).body
  assert.equal(many, 'Since the last green night (11 Nov), now failing: A. 30 other checks still pass. A says no. The Self-test page says what to do.')
  // The page: one line under the strip, as text, and hidden when the last night was green.
  const script = SELFTEST_BODY.match(/<script>([\s\S]*?)<\/script>/)[1]
  const nodes = { '#run': {}, '#msg': {}, '#out': {}, '#night': {}, '#hist': {}, '#nights': {}, '#since': { hidden: true, textContent: '' } }
  let shown = { day: '2026-11-12', green: '2026-11-11', fails: ['Backups', '<b>Voice</b>'], passes: ['Data volume'] }
  const context = () => ({ document: { querySelector: (s) => nodes[s] }, fetch: async () => ({ ok: true, json: async () => ({ night: { hour: 3, timeZone: 'UTC' }, keep: 30, runs: [], nights: [], since: shown }) }) })
  vm.runInNewContext(script, context())
  await new Promise((r) => setImmediate(r))
  assert.equal(nodes['#since'].hidden, false)
  assert.match(nodes['#since'].textContent, /^The last night \(.*12.*\) failed\. Since the last green night \(.*11.*\), now failing: Backups, <b>Voice<\/b>\. Still passing: Data volume\.$/)
  assert.ok(!/Invalid/.test(nodes['#since'].textContent))
  for (const none of [null, undefined, { day: 'x', green: '2026-11-11', fails: [], passes: [] }, { day: '2026-11-12', green: '2026-11-11' }]) {
    shown = none
    vm.runInNewContext(script, context())
    await new Promise((r) => setImmediate(r))
    assert.deepEqual([nodes['#since'].hidden, nodes['#since'].textContent], [true, ''])
  }
  assert.match(selftestPage(), /<p id="since" class="small" role="status"[^>]*hidden><\/p>/)
})

test('the notice when nearly every check fails after a green night: 300 characters at most, and it still ends with where to look', async (t) => {
  // The real names, with a plugin's check (Tracker) on.
  const all = rig(t, { more: { tracker: async () => ({ state: 'ok', says: 'Fine.' }) } }).selfTest.checks
  assert.equal(all.length, 8)
  const green = { day: '2026-11-11', checks: all.map((c) => ({ ...c, state: 'ok' })) }
  for (let failing = 1; failing <= all.length; failing += 1) {
    const checks = all.map((c, i) => ({ ...c, state: i < failing ? 'fail' : 'ok', says: `${c.name} says no, in a sentence of some length.` }))
    for (const nowFails of [checks.filter((c) => c.state === 'fail').map((c) => c.id), [checks[failing - 1].id]]) {
      const result = { at: '2026-11-12T03:00:00.000Z', nowFails, checks }
      result.since = { day: '2026-11-12', ...changedSince(green, result) }
      const { body } = failureNotice(result)
      assert.ok(body.length <= 300, `${failing} failing: ${body.length} characters`)
      assert.match(body, /^Since the last green night \(11 Nov\), now failing: Model route \(LiteLLM\), default model[.;]/)
      assert.ok(body.endsWith(' The Self-test page says what to do.'), `${failing} failing: ${body}`)
      assert.ok(!body.includes(DASH))
    }
  }
  // All eight: each by name when they fit, and what still passes.
  const checks = all.map((c) => ({ ...c, state: 'fail', says: 'No.' }))
  const result = { at: '2026-11-12T03:00:00.000Z', nowFails: checks.map((c) => c.id), checks }
  result.since = { day: '2026-11-12', ...changedSince(green, result) }
  assert.equal(failureNotice(result).body, 'Since the last green night (11 Nov), now failing: Model route (LiteLLM), default model; Second model; Your agent (dsh); Data volume; Push notifications; Voice (dictation and reading aloud); Backups; Tracker (GitHub issues as work items). No check still passes. The Self-test page says what to do.')
})

test('a night caught up that fails after a green one: told against that green night, for the night that was missed, and a run by hand changes nothing', async (t) => {
  const clock = { at: Date.parse('2026-11-10T03:00:00Z') }
  const one = rig(t, { storagePath: true, clock })
  const backup = (ok) => fs.writeFileSync(path.join(one.authDir, 'backup.json'), JSON.stringify({ at: new Date(clock.at - 3600_000).toISOString(), ok, message: ok ? '' : 'restic: wrong password', verifiedAt: new Date(clock.at - 3600_000).toISOString() }))
  backup(true)
  assert.equal((await one.selfTest.tick()).ok, true)
  // The 11th is missed whole. On the 12th before the hour it is caught up, and the backup fails.
  clock.at = Date.parse('2026-11-12T01:00:00Z'); backup(false)
  const caught = await one.selfTest.tick()
  assert.deepEqual([caught.caughtUp, caught.since.day, caught.since.green, caught.since.fails], ['2026-11-11', '2026-11-11', '2026-11-10', ['Backups']])
  assert.deepEqual([one.told.length, one.told[0].notice.tag], [1, 'selftest:2026-11-11:caught-up'])
  assert.match(one.told[0].notice.body, /^Since the last green night \(10 Nov\), now failing: Backups\. 6 other checks still pass\. .* The Self-test page says what to do\.$/)
  // The run of the 12th itself fails the same way: nobody is told twice, and the page names the 12th.
  clock.at = Date.parse('2026-11-12T03:00:00Z'); backup(false)
  const own = await one.selfTest.tick()
  assert.deepEqual([own.nowFails, one.told.length, one.selfTest.history().since.day, one.selfTest.history().since.green], [[], 1, '2026-11-12', '2026-11-10'])
  // The admin repairs the backup and runs the test by hand: green, but no night. The line stays until a night is green.
  clock.at = Date.parse('2026-11-12T09:00:00Z'); backup(true)
  assert.equal((await one.selfTest.run(admin)).ok, true)
  assert.equal(one.selfTest.history().since.day, '2026-11-12')
  assert.equal(JSON.parse(fs.readFileSync(path.join(one.authDir, 'selftest.json'), 'utf8')).lastGreen.day, '2026-11-10')
  // A check that did not exist on the green night (Tracker turned on since) and fails is named; one that passes is not said to "still" pass.
  clock.at = Date.parse('2026-11-13T03:00:00Z'); backup(true)
  let tracker = { state: 'fail', says: 'GitHub refused the App.', todo: 'Look at it.' }
  const two = rig(t, { storagePath: path.join(one.authDir, 'selftest.json'), authDir: one.authDir, clock, more: { tracker: async () => tracker } })
  const third = await two.selfTest.tick()
  assert.deepEqual([third.nowFails, third.since.fails, third.since.passes.length, third.since.green], [['tracker'], ['Tracker (GitHub issues as work items)'], 7, '2026-11-10'])
  assert.equal(two.told[0].notice.title, 'Self-test: Tracker (GitHub issues as work items) now fails')
  clock.at = Date.parse('2026-11-14T03:00:00Z'); backup(false); tracker = { state: 'ok', says: 'Fine.' }
  const fourth = await two.selfTest.tick()
  assert.deepEqual([fourth.since.fails, fourth.since.passes.length, fourth.since.passes.includes('Tracker (GitHub issues as work items)')], [['Backups'], 6, false])
  // And a check that is gone (Tracker off again) is in neither list.
  clock.at = Date.parse('2026-11-15T03:00:00Z'); backup(true)
  assert.equal((await two.selfTest.tick()).ok, true)
  clock.at = Date.parse('2026-11-16T03:00:00Z'); backup(false)
  const three = rig(t, { storagePath: path.join(one.authDir, 'selftest.json'), authDir: one.authDir, clock })
  const gone = await three.selfTest.tick()
  assert.deepEqual([gone.since.green, gone.since.fails, gone.since.passes.length], ['2026-11-15', ['Backups'], 6])
  assert.ok(![...gone.since.fails, ...gone.since.passes].some((name) => /Tracker/.test(name)))
})

test('the push signing key: one notification header is signed and checked in this process, nothing is sent, and the devices kept are counted', async (t) => {
  const keys = newKeys(), other = newKeys()
  assert.equal(signProbe(keys, NOW), 'ok')
  for (const none of [null, undefined, 'keys', {}, { publicKey: keys.publicKey }, { privateJwk: keys.privateJwk }]) assert.equal(signProbe(none, NOW), 'none')
  assert.equal(signProbe({ publicKey: keys.publicKey, privateJwk: { kty: 'EC', crv: 'P-256', x: 'no', y: 'no', d: 'no' } }, NOW), 'damaged')
  assert.equal(signProbe({ publicKey: keys.publicKey, privateJwk: 'not a key' }, NOW), 'damaged')
  // A private key that is not the one of the public key the devices know: push services would refuse it.
  assert.equal(signProbe({ publicKey: other.publicKey, privateJwk: keys.privateJwk }, NOW), 'mismatch')
  assert.equal(signProbe({ publicKey: 'short', privateJwk: keys.privateJwk }, NOW), 'mismatch')

  // No request leaves for it: the only addresses asked are those of the model route.
  const calls = []
  const kept = { keys, devices: [{ id: 'a', owner: 'ada', endpoint: 'https://fcm.googleapis.com/fcm/send/dEvIcE-0123456789' }, { id: 'b', owner: 'bob' }, { id: 'c', owner: 'bob' }] }
  const good = rig(t, { more: { signing: async (user) => { calls.push(user.login); return kept } } })
  assert.deepEqual(good.selfTest.checks.map((c) => c.id), ['model', 'second-model', 'agent', 'volume', 'push', 'push-signing', 'voice', 'backup'])
  const { by, result } = await good.run()
  assert.deepEqual([by['push-signing'].name, by['push-signing'].state, by['push-signing'].says, by['push-signing'].todo], ['Push signing key', 'ok', 'A notification was signed with the push signing key, and the signature was checked. Nothing was sent. 3 push devices are kept.', ''])
  assert.deepEqual(calls, ['ada'])
  assert.ok(good.asked.every((a) => a.url.startsWith('http://litellm.internal:4000/')))
  assert.equal(result.ok, true)
  // Neither the key nor an address of a device is in what the run says.
  const text = JSON.stringify(result)
  for (const secret of [keys.privateJwk.d, keys.publicKey, 'dEvIcE-0123456789']) assert.ok(!text.includes(secret))
  assert.ok(!text.includes(DASH))

  const says = async (value) => (await rig(t, { more: { signing: typeof value === 'function' ? value : async () => value } }).run()).by['push-signing']
  assert.match((await says({ keys, devices: [] })).says, /Nothing was sent\. No push device is kept\.$/)
  assert.match((await says({ keys, devices: [{ id: 'a' }] })).says, /Nothing was sent\. One push device is kept\.$/)
  // No key, a damaged one, one that does not match: each fails in its own words, with what to do.
  const none = await says({ keys: null, devices: [{ id: 'a' }] })
  assert.deepEqual([none.state, none.says], ['fail', 'The harness holds no push signing key, so no notification can be signed. One push device is kept.'])
  assert.match(none.todo, /push\.json/)
  assert.deepEqual([(await says(null)).state, (await says(null)).says], ['fail', 'The harness holds no push signing key, so no notification can be signed. No push device is kept.'])
  const damaged = await says({ keys: { publicKey: keys.publicKey, privateJwk: { kty: 'EC', crv: 'P-256', x: 'no', y: 'no', d: 'no' } }, devices: [] })
  assert.deepEqual([damaged.state, damaged.says], ['fail', 'The push signing key is damaged: a notification could not be signed with it. No push device is kept.'])
  const mismatch = await says({ keys: { publicKey: other.publicKey, privateJwk: keys.privateJwk }, devices: [{}, {}] })
  assert.deepEqual([mismatch.state, mismatch.says], ['fail', 'A notification was signed, but the signature does not match the public key the devices subscribed with: push services would refuse it. 2 push devices are kept.'])
  // What is kept cannot be read at all.
  const unread = await says(async () => { throw new Error('push.json is not JSON') })
  assert.deepEqual([unread.state, unread.says], ['fail', 'This check failed: push.json is not JSON.'])
  assert.match(unread.todo, /push\.json/)
})

test('each failing check says how many nights in a row it has failed: nights that ran count, a missed night neither adds nor ends, a green night ends it', async (t) => {
  const clock = { at: Date.parse('2026-11-03T03:00:10Z') }
  const first = rig(t, { storagePath: true, clock })
  const file = path.join(first.authDir, 'selftest.json')
  const night = async (harness, day, hour = 3) => { clock.at = Date.parse(`${day}T${String(hour).padStart(2, '0')}:00:10Z`); return harness.selfTest.tick() }
  const failing = (harness) => harness.selfTest.history().failing
  // Before any night, and after a green one: nothing fails.
  assert.deepEqual(failing(first), [])
  await night(first, '2026-11-03')
  assert.deepEqual(failing(first), [])
  // The second model fails on the 4th and the 5th. A run by hand in between is no night.
  first.env.SECOND_MODEL_API_KEY = 'sk-unknown-key-0123456789abcdef'
  await night(first, '2026-11-04')
  assert.deepEqual(failing(first), [{ name: 'Second model', nights: 1, since: '2026-11-04' }])
  await first.selfTest.run(admin)
  await first.selfTest.run(admin)
  assert.deepEqual(failing(first), [{ name: 'Second model', nights: 1, since: '2026-11-04' }])
  await night(first, '2026-11-05')
  assert.deepEqual(failing(first), [{ name: 'Second model', nights: 2, since: '2026-11-04' }])
  // The 6th is missed whole (never caught up: the harness is back after the hour of the 7th). On the 7th the
  // agent fails too: each check has its own count, and the missed night did not end the row of the first.
  const second = rig(t, { authDir: first.authDir, storagePath: file, clock, env: { SECOND_MODEL_API_KEY: 'sk-unknown-key-0123456789abcdef' }, agent: async () => ({ status: 502 }), more: { retryWaitMs: 0, wait: async () => {} } })
  assert.deepEqual(failing(second), [{ name: 'Second model', nights: 2, since: '2026-11-04' }], 'kept across a restart')
  await night(second, '2026-11-07', 9)
  assert.equal(second.selfTest.history().nights.find((n) => n.day === '2026-11-06').state, 'missed')
  assert.deepEqual(failing(second), [{ name: 'Second model', nights: 3, since: '2026-11-04' }, { name: 'Your agent (dsh)', nights: 1, since: '2026-11-07' }])
  // The 8th: the agent is back, the second model still fails. Only what failed in the last night is listed.
  const third = rig(t, { authDir: first.authDir, storagePath: file, clock, env: { SECOND_MODEL_API_KEY: 'sk-unknown-key-0123456789abcdef' } })
  await night(third, '2026-11-08')
  assert.deepEqual(failing(third), [{ name: 'Second model', nights: 4, since: '2026-11-04' }])
  // A green night ends it, and a failure after it starts at one.
  third.env.SECOND_MODEL_API_KEY = KEYS.second
  await night(third, '2026-11-09')
  assert.deepEqual(failing(third), [])
  third.env.SECOND_MODEL_API_KEY = 'sk-unknown-key-0123456789abcdef'
  await night(third, '2026-11-10')
  assert.deepEqual(failing(third), [{ name: 'Second model', nights: 1, since: '2026-11-10' }])
  // It failed four nights before the green one: one night in a row is not "the first time".
  assert.equal(streakWords(failing(third)[0], (d) => d), 'Second model: has failed 1 night, the last one (2026-11-10).')
  // It builds on what is kept for the strip and for "since the last green night": no second list in the file.
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))).sort(), ['lastDay', 'lastGreen', 'nightAt', 'nightDone', 'nightFails', 'nights', 'owed', 'runs', 'since', 'version'])
  assert.equal(third.selfTest.history().since.green, '2026-11-09')

  // A check that failed in every night that is kept: "at least", it may be longer.
  const long = rig(t, { storagePath: true, clock })
  const day = (back) => new Date(Date.parse('2026-11-10T00:00:00Z') - back * 86_400_000).toISOString().slice(0, 10)
  fs.writeFileSync(path.join(long.authDir, 'selftest.json'), JSON.stringify({ version: 1, lastDay: day(0), nightDone: day(0), runs: [], nights: Array.from({ length: 30 }, (_, i) => ({ day: day(i), ok: false, fails: ['Backups', ...(i < 2 ? ['Voice'] : [])] })) }))
  const kept = rig(t, { authDir: long.authDir, storagePath: path.join(long.authDir, 'selftest.json'), clock })
  assert.deepEqual(failing(kept), [{ name: 'Backups', nights: 21, since: day(20), atLeast: true }, { name: 'Voice', nights: 2, since: day(1) }])
})

test('how long a check has failed, in words: for the page', () => {
  const day = (d) => `<${d}>`
  assert.equal(streakWords({ name: 'Backups', nights: 1, since: '2026-11-10' }, day), 'Backups: has failed 1 night, the last one (<2026-11-10>).')
  assert.equal(streakWords({ name: 'Backups', nights: 2, since: '2026-11-09' }, day), 'Backups: has failed 2 nights in a row, since <2026-11-09>.')
  assert.equal(streakWords({ name: 'Backups', nights: 21, since: '2026-10-21', atLeast: true }, day), 'Backups: has failed at least 21 nights in a row, since <2026-10-21> or before.')
  // The page has the place for it and the same words.
  assert.match(SELFTEST_BODY, /<ul id="streaks"[^>]* hidden><\/ul>/)
  assert.ok(SELFTEST_BODY.includes('const streakWords=function streakWords(f, day)'))
  assert.ok(!SELFTEST_BODY.includes(DASH))
})

test('the first night with the push signing check: a harness whose earlier nights did not have it is told nothing when it passes, and by name when it fails', async (t) => {
  const clock = { at: Date.parse('2026-11-03T03:00:10Z') }
  const night = async (harness, day) => { clock.at = Date.parse(`${day}T03:00:10Z`); return harness.selfTest.tick() }
  // Two green nights without the check (the gate before it existed).
  const old = rig(t, { storagePath: true, clock })
  const file = path.join(old.authDir, 'selftest.json')
  await night(old, '2026-11-03')
  await night(old, '2026-11-04')
  assert.deepEqual(old.told, [])
  assert.ok(!JSON.parse(fs.readFileSync(file, 'utf8')).lastGreen.checks.some((c) => c.id === 'push-signing'))
  // The check is there and passes: nobody is told, and the night is the new green one, with the check in it.
  const keys = newKeys()
  const fine = rig(t, { authDir: old.authDir, storagePath: file, clock, more: { signing: async () => ({ keys, devices: [] }) } })
  const passed = await night(fine, '2026-11-05')
  assert.deepEqual([passed.ok, passed.nowFails, fine.told.length], [true, [], 0])
  assert.deepEqual(fine.selfTest.history().failing, [])
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).lastGreen.checks.some((c) => c.id === 'push-signing' && c.state === 'ok'))
  // A harness that goes from the old gate straight to a failing key: told once, by name, against the last green night.
  const other = rig(t, { storagePath: true, clock })
  await night(other, '2026-11-03')
  const bad = rig(t, { authDir: other.authDir, storagePath: path.join(other.authDir, 'selftest.json'), clock, more: { signing: async () => ({ keys: null, devices: [{ id: 'a' }] }) } })
  const failed = await night(bad, '2026-11-04')
  assert.deepEqual(failed.nowFails, ['push-signing'])
  assert.equal(bad.told.length, 1)
  assert.equal(bad.told[0].notice.title, 'Self-test: Push signing key now fails')
  assert.match(bad.told[0].notice.body, /^Since the last green night \(3 Nov\), now failing: Push signing key\. /)
  assert.ok(bad.told[0].notice.body.length <= 300)
  assert.deepEqual(bad.selfTest.history().failing, [{ name: 'Push signing key', nights: 1, since: '2026-11-04' }])
  // The night after, it still fails: nobody is told again, and the row is two nights.
  await night(bad, '2026-11-05')
  assert.equal(bad.told.length, 1)
  assert.deepEqual(bad.selfTest.history().failing, [{ name: 'Push signing key', nights: 2, since: '2026-11-04' }])
  // No key ever reaches a run, the file or a notice.
  const all = JSON.stringify([passed, failed, bad.told, fine.selfTest.history()]) + fs.readFileSync(file, 'utf8')
  assert.ok(!all.includes(keys.privateJwk.d))
})

test('the release notes: a bad entry of changes.json is named by its place in the file, and the check is there only when the gate gives its notes', async (t) => {
  assert.ok(!rig(t).selfTest.checks.some((c) => c.id === 'release-notes'))
  let notes = notesOf(() => JSON.stringify([{ id: 'a', items: ['one'] }, null, { id: 'c', items: ['three'] }, { id: 'd' }]))
  const { selfTest, run, told } = rig(t, { storagePath: true, more: { notes: () => notes } })
  assert.deepEqual(selfTest.checks.find((c) => c.id === 'release-notes'), { id: 'release-notes', name: 'Release notes (changes.json)' })
  let { result, by } = await run()
  assert.deepEqual([by['release-notes'].state, by['release-notes'].says], ['warn', 'The release notes (changes.json) hold 4 entries, counted from the top of the file. 2 are left out: entry 2 is null; entry 4 has no list of items. The other 2 entries are kept.'])
  assert.match(by['release-notes'].todo, /^Correct changes\.json in the repository and merge/)
  // The good entries are kept, so nothing fails: no admin is woken for it.
  assert.equal(result.checks.filter((c) => c.state === 'fail').length, 0)
  await selfTest.tick()
  assert.deepEqual(told, [])
  // Every entry is one.
  notes = notesOf(() => JSON.stringify([{ id: 'a', items: ['one'] }]));
  ({ by } = await run())
  assert.deepEqual([by['release-notes'].state, by['release-notes'].says, by['release-notes'].todo], ['ok', 'The release notes (changes.json) hold 1 entry, and each one can be read.', ''])
  // The file as a whole is not a list: that fails.
  notes = notesOf(() => '{"id":"a"}');
  ({ by } = await run())
  assert.equal(by['release-notes'].state, 'fail')
  assert.match(by['release-notes'].says, /could not be read: the file is not a list of entries\./)
})

test('nights in a row are counted by the id of a check, not by its name: a renamed check keeps its row, and nights kept with names only still count', async (t) => {
  const clock = { at: Date.parse('2026-11-10T03:00:10Z') }
  const failingBackup = { at: '2026-11-09T22:00:00.000Z', ok: false, message: 'repository is locked' }
  const start = (kept) => {
    const made = rig(t, { storagePath: true, clock, backup: failingBackup })
    const file = path.join(made.authDir, 'selftest.json')
    fs.writeFileSync(file, JSON.stringify({ version: 1, lastDay: '2026-11-09', nightDone: '2026-11-09', runs: [], ...kept }))
    return { file, harness: rig(t, { authDir: made.authDir, storagePath: file, clock }) }
  }
  const failing = (harness) => harness.selfTest.history().failing

  // The check "backup" was called "Nightly backup" when it failed on the 7th, 8th and 9th. Tonight it
  // fails again under its name of today: four nights in a row, said under that name.
  const old = (day) => ({ day, ok: false, fails: ['Nightly backup'], failIds: ['backup'] })
  const renamed = start({ nights: [old('2026-11-09'), old('2026-11-08'), old('2026-11-07'), { day: '2026-11-06', ok: true }] })
  assert.deepEqual(failing(renamed.harness), [{ name: 'Backups', nights: 3, since: '2026-11-07' }], 'before tonight: the row of the old name, under the name of today')
  await renamed.harness.selfTest.tick()
  assert.deepEqual(failing(renamed.harness), [{ name: 'Backups', nights: 4, since: '2026-11-07' }])
  assert.equal(streakWords(failing(renamed.harness)[0], (d) => d), 'Backups: has failed 4 nights in a row, since 2026-11-07.')
  // The night is kept with the id of each failing check beside its name; the strip still shows names.
  const saved = JSON.parse(fs.readFileSync(renamed.file, 'utf8')).nights
  assert.deepEqual([saved[0].day, saved[0].fails, saved[0].failIds], ['2026-11-10', ['Backups'], ['backup']])
  assert.deepEqual(saved[1], { day: '2026-11-09', at: saved[1].at, ok: false, caughtUp: false, fails: ['Nightly backup'], failIds: ['backup'] })
  assert.deepEqual(renamed.harness.selfTest.history().nights.slice(-2), [{ day: '2026-11-09', state: 'failed', fails: ['Nightly backup'] }, { day: '2026-11-10', state: 'failed', fails: ['Backups'] }])
  // And it holds across a restart.
  assert.deepEqual(failing(rig(t, { authDir: renamed.harness.authDir, storagePath: renamed.file, clock })), [{ name: 'Backups', nights: 4, since: '2026-11-07' }])

  // Another check that has the old name of this one is another check: the id says so.
  const other = start({ nights: [{ day: '2026-11-09', ok: false, fails: ['Backups'], failIds: ['something-else'] }, { day: '2026-11-08', ok: false, fails: ['Backups'], failIds: ['backup'] }] })
  await other.harness.selfTest.tick()
  assert.deepEqual(failing(other.harness), [{ name: 'Backups', nights: 1, since: '2026-11-10' }])

  // Nights kept before the ids were, with names only, under the name of today: they count as before.
  const plain = (day, name = 'Backups') => ({ day, ok: false, fails: [name] })
  const namesOnly = start({ nights: [plain('2026-11-09'), plain('2026-11-08'), { day: '2026-11-07', ok: true }] })
  await namesOnly.harness.selfTest.tick()
  assert.deepEqual(failing(namesOnly.harness), [{ name: 'Backups', nights: 3, since: '2026-11-08' }])

  // Names only, under an older name: a run that is still kept says which check had that name.
  const oldRun = { at: '2026-11-08T03:00:10.000Z', ms: 5, by: 'eve', scheduled: true, checks: [{ id: 'backup', name: 'Nightly backup', state: 'fail', says: 'x', todo: '' }] }
  const viaRun = start({ runs: [oldRun], nights: [plain('2026-11-09', 'Nightly backup'), plain('2026-11-08', 'Nightly backup'), plain('2026-11-07', 'Something unknown')] })
  await viaRun.harness.selfTest.tick()
  assert.deepEqual(failing(viaRun.harness), [{ name: 'Backups', nights: 3, since: '2026-11-08' }])

  // Names only, under a name nothing knows: it cannot be said to be this check, and the row starts tonight.
  const unknown = start({ nights: [plain('2026-11-09', 'Nightly backup'), plain('2026-11-08', 'Nightly backup')] })
  await unknown.harness.selfTest.tick()
  assert.deepEqual(failing(unknown.harness), [{ name: 'Backups', nights: 1, since: '2026-11-10' }])
  // Before tonight, that row is still counted by its name alone.
  const before = start({ nights: [plain('2026-11-09', 'Nightly backup'), plain('2026-11-08', 'Nightly backup'), { day: '2026-11-07', ok: true }] })
  assert.deepEqual(failing(before.harness), [{ name: 'Nightly backup', nights: 2, since: '2026-11-08' }])

  // Ids that are not what the harness writes (not a list of texts, or not one per name) are not kept: the names stand.
  const odd = start({ nights: [{ day: '2026-11-09', ok: false, fails: ['Backups'], failIds: [7] }, { day: '2026-11-08', ok: false, fails: ['Backups'], failIds: ['backup', 'voice'] }, { day: '2026-11-07', ok: false, fails: ['Backups'], failIds: 'backup' }] })
  assert.deepEqual(failing(odd.harness), [{ name: 'Backups', nights: 3, since: '2026-11-07' }])
  await odd.harness.selfTest.tick()
  assert.ok(JSON.parse(fs.readFileSync(odd.file, 'utf8')).nights.slice(1).every((n) => !('failIds' in n)))
})

test('nights in a row with old kept nights: a name only the last green night knows, a change of time zone, a check the harness no longer has, and release notes that throw', async (t) => {
  const clock = { at: Date.parse('2026-11-10T03:00:10Z') }
  const failingBackup = { at: '2026-11-09T22:00:00.000Z', ok: false, message: 'repository is locked' }
  const start = (kept, more = {}) => {
    const made = rig(t, { storagePath: true, clock, backup: failingBackup })
    const file = path.join(made.authDir, 'selftest.json')
    fs.writeFileSync(file, JSON.stringify({ version: 1, lastDay: '2026-11-09', nightDone: '2026-11-09', runs: [], ...kept }))
    return { file, harness: rig(t, { authDir: made.authDir, storagePath: file, clock, more }) }
  }
  const failing = (harness) => harness.selfTest.history().failing
  const plain = (day, name) => ({ day, ok: false, fails: [name] })

  // Names only, under an older name, and no run is kept: the last green night says which check had that name.
  const green = { day: '2026-11-07', checks: [{ id: 'backup', name: 'Nightly backup', state: 'ok' }, { id: 'voice', name: 'Voice', state: 'off' }] }
  const viaGreen = start({ lastGreen: green, nights: [plain('2026-11-09', 'Nightly backup'), plain('2026-11-08', 'Nightly backup'), { day: '2026-11-07', ok: true }] })
  assert.deepEqual(failing(viaGreen.harness), [{ name: 'Backups', nights: 2, since: '2026-11-08' }])
  await viaGreen.harness.selfTest.tick()
  assert.deepEqual(failing(viaGreen.harness), [{ name: 'Backups', nights: 3, since: '2026-11-08' }])

  // The time zone of the nightly run changes: the nights move with their moment and keep their ids.
  const at = (day) => `${day}T03:00:10.000Z`
  const zoned = start({ nights: ['2026-11-09', '2026-11-08'].map((day) => ({ day, at: at(day), ok: false, fails: ['Nightly backup'], failIds: ['backup'] })) })
  await zoned.harness.selfTest.tick()
  zoned.harness.selfTest.setNight({ hour: 3, timeZone: 'America/Los_Angeles' }, 'eve')
  // 03:00 UTC is the evening before in Los Angeles: the same three nights, each a day earlier.
  assert.deepEqual(failing(zoned.harness), [{ name: 'Backups', nights: 3, since: '2026-11-07' }])
  assert.deepEqual(JSON.parse(fs.readFileSync(zoned.file, 'utf8')).nights.map((n) => [n.day, n.failIds]), [['2026-11-09', ['backup']], ['2026-11-08', ['backup']], ['2026-11-07', ['backup']]])
  assert.deepEqual(failing(rig(t, { authDir: zoned.harness.authDir, storagePath: zoned.file, clock })), [{ name: 'Backups', nights: 3, since: '2026-11-07' }])

  // A check the harness no longer has (the gate gives no release notes here) keeps its row under the name it was kept with.
  const gone = start({ nights: ['2026-11-09', '2026-11-08'].map((day) => ({ day, ok: false, fails: ['Release notes (changes.json)'], failIds: ['release-notes'] })) })
  assert.deepEqual(failing(gone.harness), [{ name: 'Release notes (changes.json)', nights: 2, since: '2026-11-08' }])

  // The gate's reading of the release notes throws: the check fails with words, the run goes on, and the night counts it by its id.
  const thrown = start({ nights: [{ day: '2026-11-09', ok: false, fails: ['Release notes'], failIds: ['release-notes'] }] }, { notes: () => { throw new Error('boom') } })
  const result = await thrown.harness.selfTest.tick()
  assert.equal(result.checks.find((c) => c.id === 'release-notes').state, 'fail')
  assert.deepEqual(failing(thrown.harness).find((f) => f.name === 'Release notes (changes.json)'), { name: 'Release notes (changes.json)', nights: 2, since: '2026-11-09' })
})

test('the files kept per person for notifications: each is read as what it should be, and the one that cannot is named by its kind, never by what it holds', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'selftest-notices-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))
  const SECRET = 'Call the notary about the house', WHO = 'grace-hopper-4242'
  const good = {
    'later.json': { version: 1, people: { [WHO]: { tags: ['reminder:s1:r1'], titles: [SECRET], at: '2026-11-11T09:00:00.000Z' } } },
    'reminders-ahead.json': { version: 1, people: { [WHO]: { login: WHO, ahead: [{ id: 'r1', sessionId: 's1', title: SECRET, dueAt: '2026-11-12T09:00:00.000Z' }], told: [], at: '2026-11-11T09:00:00.000Z' } } },
    'badge.json': { version: 1, people: { [WHO]: { seen: ['a'], events: ['b'], looked: '2026-11-11T09:00:00.000Z', at: '2026-11-11T09:00:00.000Z' } } },
    'inbox.json': { version: 1, people: { [WHO]: { login: WHO, items: [{ id: 'n1', at: '2026-11-11T09:00:00.000Z', kind: 'reminder', tag: 'reminder:s1:r1', title: SECRET, body: SECRET, read: false }] } } },
  }
  const put = (files) => { for (const f of NOTICE_FILES) { const value = files[f.file]; if (value === undefined) fs.rmSync(path.join(dir, f.file), { force: true }); else fs.writeFileSync(path.join(dir, f.file), typeof value === 'string' ? value : JSON.stringify(value)) } }
  // The four files are the ones the gate writes beside push.json (gate/push.mjs).
  assert.deepEqual(NOTICE_FILES.map((f) => f.file), ['later.json', 'reminders-ahead.json', 'badge.json', 'inbox.json'])
  const push = fs.readFileSync(new URL('./push.mjs', import.meta.url), 'utf8')
  for (const f of NOTICE_FILES) assert.ok(push.includes(`join(dirname(storagePath), '${f.file}')`), `${f.file} is where the gate keeps it`)
  assert.match(fs.readFileSync(new URL('../gate.mjs', import.meta.url), 'utf8'), /noticesDir: store\.AUTH_DIR,/)

  // It is one check of the self-test, run with the others. The disk room is a stand-in: no test reads the machine's.
  const selfTest = createSelfTest({ status: { modelRoute: async () => ({ configured: false }), volume: () => ({ total: 100 * 2 ** 30, free: 50 * 2 ** 30 }), backup: () => null }, agent: async () => ({ status: 200 }), push: async () => ({ publicKey: '', devices: [] }), authDir: dir, noticesDir: dir, env: {}, now: () => NOW, everyMs: 0 })
  assert.deepEqual(selfTest.checks.find((c) => c.id === 'notice-files'), { id: 'notice-files', name: 'Files kept for notifications' })
  const check = async (files) => { put(files); const run = await selfTest.run(admin); const mine = run.checks.find((c) => c.id === 'notice-files'); for (const text of [mine.says, mine.todo]) { assert.ok(!text.includes(SECRET) && !text.includes(WHO) && !text.includes('notary'), 'never what a file holds, nor whose it is'); assert.ok(!text.includes(DASH)) } return mine }
  // Without the folder there is no such check.
  assert.ok(!createSelfTest({ status: {}, agent: async () => ({}), push: async () => ({}), authDir: dir, everyMs: 0 }).checks.some((c) => c.id === 'notice-files'))

  // Nothing written yet, all four, and only some: fine.
  assert.deepEqual(await check({}).then(({ state, says, todo }) => ({ state, says, todo })), { state: 'ok', says: 'None of the files kept for notifications (later.json, reminders-ahead.json, badge.json, inbox.json) is written yet: nothing was kept so far.', todo: '' })
  assert.deepEqual(await check(good).then(({ state, says }) => ({ state, says })), { state: 'ok', says: 'The files kept for notifications (later.json, reminders-ahead.json, badge.json, inbox.json) can be read as what they should be.' })
  assert.match((await check({ 'inbox.json': good['inbox.json'], 'badge.json': { version: 1, people: {} } })).says, /can be read as what they should be; 2 of the 4 are not written yet\.$/)
  assert.match((await check({ ...good, 'later.json': undefined })).says, /; 1 of the 4 is not written yet\.$/)

  // Each kind that cannot be read as a whole is named by its kind and its file, and the check fails.
  const kinds = { 'later.json': 'what was left for later', 'reminders-ahead.json': 'the reminders ahead', 'badge.json': "the number on the app's icon", 'inbox.json': 'the notification inbox' }
  for (const f of NOTICE_FILES) {
    for (const [bad, why] of [[`{"people":{"${WHO}":{"title":"${SECRET}"`, 'is not JSON'], ['', 'is not JSON'], [`["${SECRET}"]`, 'is not an object'], ['null', 'is not an object'], [`"${SECRET}"`, 'is not an object'], [{ version: 1 }, 'has no list of people'], [{ people: [SECRET] }, 'has no list of people'], [{ people: SECRET }, 'has no list of people']]) {
      const out = await check({ ...good, [f.file]: bad })
      assert.equal(out.state, 'fail', `${f.file} ${why}`)
      assert.equal(out.says, `The gate cannot read as it should: ${kinds[f.file]} (${f.file}) ${why}. A file the gate cannot read is begun again from nothing at its next start.`)
      assert.match(out.todo, /writes the file again at the next change of that kind/)
      for (const other of NOTICE_FILES) if (other !== f) assert.ok(!out.says.includes(other.file), 'only the kind that cannot be read is named')
    }
  }
  // A file that is there and cannot be opened (here: a folder of that name) fails too, by the code of the error.
  put(good); fs.rmSync(path.join(dir, 'badge.json')); fs.mkdirSync(path.join(dir, 'badge.json'))
  const closed = (await selfTest.run(admin)).checks.find((c) => c.id === 'notice-files')
  assert.deepEqual([closed.state, closed.says.slice(0, 110)], ['fail', "The gate cannot read as it should: the number on the app's icon (badge.json) cannot be opened (EISDIR). A file"])
  fs.rmdirSync(path.join(dir, 'badge.json'))

  // A record that is not what the gate writes: a warning that counts the records, and names no person.
  const odd = {
    'later.json': [{ tags: SECRET }, { tags: [7] }, { titles: [SECRET] }, { tags: ['a'], titles: SECRET }, SECRET, null, [SECRET]],
    'reminders-ahead.json': [{ ahead: SECRET }, { told: {} }, { due: 3 }, { acts: SECRET }, SECRET, null],
    'badge.json': [{ seen: SECRET }, { events: { [SECRET]: 1 } }, 7, null],
    'inbox.json': [{ items: SECRET }, {}, { items: [SECRET] }, { items: [{ id: 7, title: SECRET }] }, { items: [null] }, null],
  }
  for (const f of NOTICE_FILES) {
    for (const record of odd[f.file]) {
      const out = await check({ ...good, [f.file]: { version: 1, people: { ...good[f.file].people, constructor: record } } })
      assert.equal(out.state, 'warn', `${f.file} ${JSON.stringify(record)}`)
      assert.equal(out.says, `The files kept for notifications can be read, but not every record: ${kinds[f.file]} (${f.file}): 1 of 2 records is not what the gate writes. The gate does not leave the whole record out, only what is odd in it: in ${f.file} ${f.leaves}. A record that is not an object is left out whole.`)
      assert.ok(out.todo)
    }
  }
  assert.match((await check({ 'inbox.json': { people: { a: null } } })).says, /\(inbox\.json\): 1 of 1 record is not what the gate writes\./)
  // A whole file and a record at once: the check fails and says both.
  const both = await check({ ...good, 'later.json': '{', 'inbox.json': { people: { a: {}, b: {}, c: good['inbox.json'].people[WHO] } } })
  assert.deepEqual([both.state, both.says], ['fail', 'The gate cannot read as it should: what was left for later (later.json) is not JSON; the notification inbox (inbox.json): 2 of 3 records are not what the gate writes. A file the gate cannot read is begun again from nothing at its next start.'])

  // What the gate itself writes passes: the inbox as its module keeps it, read back from the disk.
  put({})
  const { createInbox } = await import('./inbox.mjs')
  const inbox = createInbox({ storagePath: path.join(dir, 'inbox.json'), now: () => NOW })
  inbox.add('42', WHO, { kind: 'reminder', tag: 'reminder:s1:r1', title: SECRET, body: SECRET, link: '/' })
  await inbox.idle()
  assert.ok(fs.existsSync(path.join(dir, 'inbox.json')))
  assert.equal((await noticeFilesCheck(dir)).state, 'ok')
  // The reader is the one given: nothing else is opened.
  const asked = []
  await noticeFilesCheck('/nowhere', async (file) => { asked.push(file); throw Object.assign(new Error('gone'), { code: 'ENOENT' }) })
  assert.deepEqual(asked, NOTICE_FILES.map((f) => path.join('/nowhere', f.file)))
})
