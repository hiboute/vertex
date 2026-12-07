import assert from 'node:assert/strict'
import test from 'node:test'
import { SUMMARY_TIMEOUT_MS, LIGHT_TIMEOUT_MS, HOUR_MS, MAX_FILE_BYTES, MAX_PART_BYTES, MAX_PER_HOUR, NEVER, WAIT_MS, createMyData, leftOut, leftOutWords, localTime, safeCopy, withLocalTimes, zoneOf } from './mydata.mjs'

const NOW = Date.parse('2026-11-11T10:00:00Z')
const DASH = String.fromCharCode(0x2014)
const ada = { login: 'ada', id: 7, role: 'member' }
// Things that must never reach the file, each planted somewhere below.
const SECRETS = {
  github: 'gh' + 'p_0123456789abcdefghijABCDEFGHIJ012345', model: 'sk-live-0123456789abcdefghij', hash: 'a3f5c1d2e4b6a7980f1e2d3c4b5a69788796a5b4c3d2e1f00112233445566778',
  webhook: 'wh' + 'sec_Zm9vYmFyYmF6cXV4MDEyMzQ1Njc4OWFiY2RlZg', push: 'https://fcm.googleapis.com/fcm/send/dEvIcE-0123456789', password: 'hunter2-very-long-password', cookie: 'vxh-session-0123456789abcdef',
}

/** A harness with something in every part; `change` replaces a reader or what the agent answers. */
function rig(change = {}) {
  const asked = [], logged = []
  const routes = {
    '/api/workbench/chats': { chats: [{ id: 's1', title: 'Walrus report', pinned: true, tags: ['work'], draft: true }, { id: 's2', title: 'Other', pinned: false, tags: [], draft: false }, { id: 's3', title: 'Empty draft', pinned: false, tags: [], draft: true }], tags: [{ name: 'work', count: 1 }], limits: { maxPins: 12 } },
    '/api/workbench/bookmarks': { bookmarks: [{ sessionId: 's1', messageId: 'm1', title: 'Walrus report', text: `Run it with GITHUB_TOKEN=${SECRETS.github} set.`, at: '2026-11-10T09:00:00.000Z' }], limits: { maxBookmarks: 200 } },
    '/api/workbench/draft?sessionId=s1': { draft: { text: `curl -H "Authorization: Bearer ${SECRETS.model}" https://example.test`, updatedAt: '2026-11-11T09:00:00.000Z' } },
    '/api/workbench/draft?sessionId=s3': { draft: null },
    '/api/missions/state': { missions: [{ id: 'mi1', title: 'Ship it', objective: `Deploy with this setting.\npassword: ${SECRETS.password}`, status: 'verified' }], runs: [{ id: 'r1', missionId: 'mi1' }], workflows: [], attention: [{ id: 'x', title: 'Needs you' }] },
    '/api/project-memory/state': { projects: [{ id: 'p1', name: 'Harness', memoryCount: 1 }], project: null, memories: [] },
    '/api/project-memory/state?projectId=p1': { project: { id: 'p1', name: 'Harness' }, memories: [{ id: 'k1', title: 'Deploys', text: 'A merge to main deploys.', apiKey: SECRETS.model }], artifacts: [{ id: 'a1', name: 'plan.md' }], attention: [], brief: 'not kept' },
    ...(change.routes ?? {}),
  }
  const ask = async (route) => {
    asked.push(route)
    if (!Object.hasOwn(routes, route) || routes[route] instanceof Error) throw routes[route] ?? new Error(`${route} answered 404`)
    return structuredClone(routes[route])
  }
  const data = createMyData({
    now: () => NOW, log: (line) => logged.push(line), ...(change.maxPartBytes ? { maxPartBytes: change.maxPartBytes } : {}), ...(change.maxFileBytes ? { maxFileBytes: change.maxFileBytes } : {}),
    account: (user) => ({ login: user.login, id: 7, name: 'Ada', avatar: 'https://avatars.example/7', role: 'member', addedBy: 'eve', addedAt: '2026-01-01T00:00:00.000Z', lastSeen: '2026-11-11T09:00:00.000Z', limits: { daily: { limit: 1000, used: 10 } } }),
    browsers: (user, { currentKey }) => [{ id: 'abcdef012345', browser: 'Chrome 140', system: 'macOS', firstSeen: '2026-11-01T00:00:00.000Z', lastSeen: '2026-11-11T09:00:00.000Z', current: currentKey === 'this' }],
    usage: () => ({ from: '2026-07-15', to: '2026-11-11', login: 'ada', total: { input: 1200, output: 300, calls: 4 }, perDay: [0, 1500], models: [{ model: 'spark', input: 1200, output: 300, calls: 4 }], sessions: [], days: ['2026-11-10', '2026-11-11'] }),
    notifications: () => ({ publicKey: 'BPublicKeyOfTheHarness', maxDevices: 8, kinds: [{ id: 'answer', label: 'A chat finished its answer' }], devices: [{ id: 'd1', label: 'iPhone', createdAt: '2026-11-01T00:00:00.000Z', lastSentAt: null, endpoint: SECRETS.push }], events: { answer: true, weekly: false }, quiet: { enabled: true, start: '22:00', end: '07:00', timeZone: 'Europe/Paris' }, quietNow: false, held: 0, webhook: { address: 'https://hooks.example/…abcd', createdAt: '2026-11-01T00:00:00.000Z', paused: false, secret: SECRETS.webhook } }),
    voice: () => ({ autoRead: false, voice: 'auto', speed: 1 }),
    keys: () => [{ id: 'k1', userId: '7', login: 'ada', name: 'Laptop', createdAt: '2026-11-01T00:00:00.000Z', lastUsedAt: null, calls: 3, hash: SECRETS.hash }],
    links: () => [{ id: 'l1', title: 'Notes', kind: 'note', createdAt: '2026-11-10T00:00:00.000Z', expiresAt: '2026-11-17T00:00:00.000Z', characters: 120 }],
    audit: (user) => [{ at: '2026-11-11T08:00:00.000Z', who: user.login, kind: 'sign-in', detail: 'Signed in', cookie: SECRETS.cookie, source: 'gate' }],
    agent: async () => ask,
    // The agent when it already runs (the summary never starts it).
    running: async () => ask,
    ...(change.lightTimeoutMs ? { lightTimeoutMs: change.lightTimeoutMs } : {}),
    ...(change.summaryTimeoutMs ? { summaryTimeoutMs: change.summaryTimeoutMs } : {}),
    ...(change.wholeTimeoutMs ? { wholeTimeoutMs: change.wholeTimeoutMs } : {}),
    ...(change.readers ?? {}),
  })
  return { data, asked, logged }
}

test('the file: "about" first, then every part the harness keeps about the person', async () => {
  const { data, asked } = rig()
  const file = await data.build(ada, { currentKey: 'this' })
  assert.deepEqual(Object.keys(file), ['about', 'account', 'browsers', 'usage', 'notifications', 'voice', 'outsideAgentKeys', 'links', 'auditTrail', 'chats', 'bookmarks', 'drafts', 'missions', 'knowledge'])
  assert.deepEqual(Object.keys(file.about), ['file', 'person', 'madeAt', 'included', 'notIncluded', 'secrets'])
  assert.deepEqual([file.about.person, file.about.madeAt], ['@ada', '2026-11-11T10:00:00.000Z'])
  // Each part is named with what it is, and what is never there is said in the file itself.
  assert.deepEqual(file.about.included.map((line) => line.split(':')[0]), Object.keys(file).slice(1))
  assert.deepEqual(file.about.notIncluded, NEVER)
  assert.match(file.about.notIncluded.join(' '), /The chats themselves.*The files of your workspaces.*Secrets:.*Rooms:/)
  assert.equal(file.account.name, 'Ada')
  assert.equal(file.account.limits.daily.limit, 1000)
  assert.equal(file.browsers[0].current, true)
  assert.deepEqual(file.usage.total, { input: 1200, output: 300, calls: 4 })
  // The notification settings are the person's choices, not the page's lists or the harness's own key.
  assert.deepEqual(Object.keys(file.notifications), ['devices', 'events', 'quiet', 'held', 'webhook'])
  assert.deepEqual(file.notifications.quiet, { enabled: true, start: '22:00', end: '07:00', timeZone: 'Europe/Paris' })
  assert.deepEqual(file.voice, { autoRead: false, voice: 'auto', speed: 1 })
  assert.deepEqual([file.outsideAgentKeys[0].name, file.outsideAgentKeys[0].calls], ['Laptop', 3])
  assert.equal(file.links[0].title, 'Notes')
  assert.equal(file.auditTrail[0].kind, 'sign-in')
  // From the agent: pins and tags, bookmarks, the drafts that hold something, missions, each project's memories.
  assert.deepEqual(file.chats.chats.map((chat) => [chat.title, chat.pinned, chat.tags]), [['Walrus report', true, ['work']], ['Other', false, []], ['Empty draft', false, []]])
  assert.equal(file.bookmarks.length, 1)
  assert.deepEqual(file.drafts.map((draft) => [draft.sessionId, draft.title]), [['s1', 'Walrus report']])
  assert.deepEqual([file.missions.missions[0].title, file.missions.runs.length, 'attention' in file.missions], ['Ship it', 1, false])
  assert.deepEqual(file.knowledge.map((entry) => [entry.project.name, entry.memories[0].text, entry.artifacts[0].name]), [['Harness', 'A merge to main deploys.', 'plan.md']])
  assert.ok(!('brief' in file.knowledge[0]))
  assert.ok(asked.includes('/api/project-memory/state?projectId=p1'))
  assert.equal(data.fileName(ada), 'vertex-harness-ada-2026-11-11.json')
  assert.equal(data.fileName({ login: '../etc"x' }), 'vertex-harness-___etc_x-2026-11-11.json')
  assert.ok(!JSON.stringify(file).includes(DASH))
})

test('no secret is in the file, wherever it was', async () => {
  const { data } = rig()
  const text = JSON.stringify(await data.build(ada))
  for (const [name, value] of Object.entries(SECRETS)) assert.ok(!text.includes(value), `${name} is in the file`)
  const file = JSON.parse(text)
  // A value under a secret name is replaced; a secret inside a text is cut out of it, and the text stays.
  assert.equal(file.outsideAgentKeys[0].hash, '[removed]')
  assert.equal(file.notifications.webhook.secret, '[removed]')
  assert.equal(file.notifications.devices[0].endpoint, '[removed]')
  assert.equal(file.knowledge[0].memories[0].apiKey, '[removed]')
  assert.match(file.bookmarks[0].text, /^Run it with GITHUB_TOKEN=\[removed\].* set\.$/)
  assert.match(file.drafts[0].draft.text, /^curl -H "Authorization: Bearer \[credential removed\]" https:\/\/example\.test$/)
  assert.equal(file.missions.missions[0].objective, 'Deploy with this setting.\npassword: [removed]')
  assert.deepEqual([file.auditTrail[0].detail, file.auditTrail[0].cookie], ['Signed in', '[removed]'])
  // The file is honest about the limit of that check.
  assert.match(file.about.secrets, /No secret of the harness is written here.*A password you wrote in plain words inside a text can still be there: read the file before you pass it on\.$/)
})

test('safeCopy: texts are redacted, secret names are replaced, numbers pass, odd values do no harm', () => {
  const loop = { name: 'loop' }
  loop.self = loop
  const copy = safeCopy({ tokens: 1200, tokenBudget: 0, token: 'abc', refreshToken: '', password: null, nested: [{ api_key: 'x', note: 'fine' }], when: undefined, run() {}, ['__proto__']: 'kept as a name', loop })
  assert.deepEqual([copy.tokens, copy.tokenBudget, copy.token, copy.refreshToken, copy.password], [1200, 0, '[removed]', '', null])
  assert.deepEqual(copy.nested, [{ api_key: '[removed]', note: 'fine' }])
  assert.ok(!('when' in copy) && !('run' in copy))
  assert.equal(Object.getPrototypeOf(copy), Object.prototype)
  assert.equal(Object.getOwnPropertyDescriptor(copy, '__proto__').value, 'kept as a name')
  assert.doesNotThrow(() => JSON.stringify(copy))
  assert.equal(safeCopy('postgres://app:s3cretpass@db.internal/harness'), 'postgres://app:[removed]@db.internal/harness')
  assert.equal(safeCopy(Symbol('x')), null)
})

test('a part that cannot be read is left out and named, and the file is made all the same', async () => {
  const { data, logged } = rig({
    readers: { usage: () => { throw new Error(`disk error near sk-live-0123456789abcdefghij`) }, links: async () => { throw new Error('shares.json is not JSON') } },
    routes: { '/api/missions/state': new Error('/api/missions/state answered 403') },
  })
  const file = await data.build(ada)
  assert.deepEqual(Object.keys(file), ['about', 'account', 'browsers', 'notifications', 'voice', 'outsideAgentKeys', 'auditTrail', 'chats', 'bookmarks', 'drafts', 'knowledge'])
  const missing = file.about.notIncluded.slice(0, -NEVER.length)
  assert.equal(missing.length, 3)
  assert.match(missing[0], /^Your usage: .* It could not be read this time \(disk error near \[credential removed\]\)\. Download again later\.$/)
  assert.match(missing[1], /^The read-only links you made/)
  assert.match(missing[2], /^Your missions, their runs and your own workflows\. Your agent did not give it this time \(\/api\/missions\/state answered 403\)\.$/)
  assert.ok(!file.about.included.some((line) => /^(usage|links|missions):/.test(line)))
  assert.equal(logged.length, 3)
  assert.ok(!JSON.stringify(file).includes('sk-live-0123456789abcdefghij'))
})

test('an agent that does not start: the parts of the gate are there, and the file says what is missing', async () => {
  const { data } = rig({ readers: { agent: async () => { throw new Error('dsh did not start') } } })
  const file = await data.build(ada)
  assert.deepEqual(Object.keys(file), ['about', 'account', 'browsers', 'usage', 'notifications', 'voice', 'outsideAgentKeys', 'links', 'auditTrail'])
  assert.equal(file.about.notIncluded[0], 'Everything your agent keeps (chats, bookmarks, drafts, missions, knowledge): your agent did not start (dsh did not start). Open the app, then download again.')
})

test('a part that is too large is left out, and said', async () => {
  assert.equal(MAX_PART_BYTES, 8 * 1024 * 1024)
  const { data } = rig({ maxPartBytes: 2000, routes: { '/api/missions/state': { missions: [{ id: 'big', log: 'x'.repeat(3 * 1024 * 1024) }] } } })
  const file = await data.build(ada)
  assert.ok(!('missions' in file))
  assert.equal(file.about.notIncluded[0], 'Your missions, their runs and your own workflows. This part is too large for this file (3.0 MB, and one part can be 2.0 KB at most), so it was left out.')
  assert.ok('knowledge' in file)
})

test('safeCopy: everything under a secret name is replaced, also inside an object, and the keys of a push device', () => {
  const copy = safeCopy({
    token: { value: 'plain-words-of-a-token', expiresAt: 1790000000, fresh: true },
    credentials: [{ user: 'ada', pass: 'plain-words' }],
    subscription: { endpoint: SECRETS.push, keys: { p256dh: 'BPublicPart', auth: 'aUtHsEcReT0123' } },
    tokens: { input: 1200, output: 300 }, author: 'ada', authType: 'github',
  })
  assert.deepEqual(copy.token, { value: '[removed]', expiresAt: 1790000000, fresh: true })
  assert.deepEqual(copy.credentials, [{ user: '[removed]', pass: '[removed]' }])
  assert.deepEqual(copy.subscription, { endpoint: '[removed]', keys: { p256dh: '[removed]', auth: '[removed]' } })
  // Counts under such a name, and names that only look alike, stay.
  assert.deepEqual([copy.tokens, copy.author, copy.authType], [{ input: 1200, output: 300 }, 'ada', 'github'])
})

test('the whole file has a size limit too: the parts that no longer fit are left out, and said', async () => {
  assert.equal(MAX_FILE_BYTES, 32 * 1024 * 1024)
  const big = (name) => ({ list: [{ id: name, text: 'x'.repeat(3000) }] })
  const { data } = rig({ maxPartBytes: 4000, maxFileBytes: 9500, readers: { usage: () => big('usage'), links: () => big('links'), audit: () => big('audit') } })
  const file = await data.build(ada)
  // Each of the three fits by itself: the first two are in, the third would pass the limit.
  assert.ok('usage' in file && 'links' in file && !('auditTrail' in file))
  assert.match(file.about.notIncluded.join('\n'), /The lines of the audit trail that are about what you did, the newest first\. The file would be too large with this part \(3\.0 KB, and the whole file can be 9\.3 KB at most\), so it was left out\./)
  // What comes after and is small is still there.
  assert.ok('chats' in file && 'bookmarks' in file)
  assert.ok(!file.about.included.some((line) => line.startsWith('auditTrail')))
  assert.ok(Buffer.byteLength(JSON.stringify(file)) < 9500 + 6000)
  assert.ok(!JSON.stringify(file).includes(DASH))
})

test('one file at a time per person, and a short wait between two', async () => {
  assert.equal(WAIT_MS, 60_000)
  const clock = { at: NOW }
  let release, builds = 0
  const held = new Promise((resolve) => { release = resolve })
  const { data } = rig({ readers: { now: () => clock.at, voice: async () => { builds += 1; if (builds === 1) await held; return { autoRead: false } } } })
  const refused = async (user) => { try { await data.take(user); return null } catch (e) { return e } }
  const first = data.take(ada, { currentKey: 'this' })
  await new Promise((r) => setImmediate(r))
  // While hers is being made: a second request of hers is refused in plain words, another person is not.
  const busy = await refused(ada)
  assert.deepEqual([busy.status, busy.reason, busy.message], [429, 'busy', 'A file with your data is already being made. Wait until it is saved, then ask again.'])
  assert.ok(busy.retryAfter > 0)
  const bob = await data.take({ login: 'bob', id: 8, role: 'member' })
  assert.equal(bob.about.person, '@bob')
  release()
  const file = await first
  assert.equal(file.about.person, '@ada')
  assert.deepEqual(file.browsers.map((b) => b.current), [true])
  assert.equal(builds, 2, 'the refused request read nothing')
  // Done: the next one waits a minute, counted from when the file was made, and the sentence says how long.
  clock.at += 15_000
  const wait = await refused(ada)
  assert.deepEqual([wait.status, wait.reason, wait.retryAfter, wait.message], [429, 'wait', 45, 'You downloaded your data a moment ago. Wait 45 seconds, then ask again.'])
  clock.at += 44_500
  assert.deepEqual([(await refused(ada)).retryAfter, (await refused(ada)).message], [1, 'You downloaded your data a moment ago. Wait 1 second, then ask again.'])
  assert.ok(![busy.message, wait.message].join(' ').includes(DASH))
  assert.equal(builds, 2)
  clock.at += 500
  assert.equal((await data.take(ada)).about.person, '@ada')
  // `build` itself, which the tests above use, has no turn.
  assert.equal((await data.build(ada)).about.person, '@ada')
})

test('a file that could not be made at all does not make the person wait', async () => {
  let fail = true
  const { data } = rig({ readers: { waitMs: 60_000, log: () => { if (fail) throw new Error('the log is away') }, voice: () => { throw new Error('no voice') } } })
  await assert.rejects(data.take(ada), /the log is away/)
  fail = false
  assert.equal((await data.take(ada)).about.person, '@ada')
  await assert.rejects(data.take(ada), (e) => e.status === 429 && e.reason === 'wait')
})

test('a file that never reached the person (they left before it was ready) does not make them wait', async () => {
  const clock = { at: NOW }
  let release, builds = 0
  const held = new Promise((resolve) => { release = resolve })
  const { data } = rig({ readers: { now: () => clock.at, voice: async () => { builds += 1; if (builds === 1) await held; return { autoRead: false } } } })
  const refused = async (user) => { try { await data.take(user); return null } catch (e) { return e } }
  const first = data.take(ada)
  await new Promise((r) => setImmediate(r))
  // While it is being made nothing is given back: still one at a time.
  data.forget(ada)
  assert.equal((await refused(ada)).reason, 'busy')
  release()
  await first
  assert.equal((await refused(ada)).reason, 'wait')
  // The gate saw that the browser was gone: the next request is served at once.
  data.forget(ada)
  assert.equal((await data.take(ada)).about.person, '@ada')
  // Somebody who has no turn, and a name that is no login: nothing happens.
  data.forget({ login: 'nobody' })
  data.forget({ login: '__proto__' })
  assert.equal((await refused(ada)).reason, 'wait')
})

test('a clock that is set back does not make the wait longer than a minute', async () => {
  const clock = { at: NOW }
  const { data } = rig({ readers: { now: () => clock.at } })
  const refused = async (user) => { try { await data.take(user); return null } catch (e) { return e } }
  await data.take(ada)
  // The clock of the server is corrected by two hours: the wait is counted from now, not from a time to come.
  clock.at -= 2 * 3600_000
  const wait = await refused(ada)
  assert.deepEqual([wait.reason, wait.retryAfter, wait.message], ['wait', 60, 'You downloaded your data a moment ago. Wait 60 seconds, then ask again.'])
  clock.at += 30_000
  assert.equal((await refused(ada)).retryAfter, 30)
  clock.at += 30_000
  assert.equal((await data.take(ada)).about.person, '@ada')
})

test('at most six files are made per person per hour, whether or not they arrived', async () => {
  assert.deepEqual([MAX_PER_HOUR, HOUR_MS], [6, 3_600_000])
  const clock = { at: NOW }
  let builds = 0
  const { data } = rig({ readers: { now: () => clock.at, voice: async () => { builds += 1; return { autoRead: false } } } })
  const refused = async (user) => { try { await data.take(user); return null } catch (e) { return e } }
  // Six files that never reach her, one after the other with no wait: each is made.
  for (let i = 0; i < 6; i += 1) {
    assert.equal((await data.take(ada)).about.person, '@ada')
    data.forget(ada)
    clock.at += 60_000
  }
  assert.equal(builds, 6)
  // The seventh is refused in words, with how long to wait, and nothing is read for it.
  const limit = await refused(ada)
  assert.deepEqual([limit.status, limit.reason, limit.retryAfter, limit.message], [429, 'limit', 3240, 'Your data was asked for 6 times in the last hour, which is the most. Wait 54 minutes, then ask again.'])
  assert.ok(!limit.message.includes(DASH))
  assert.equal(builds, 6)
  // Another person is not held back.
  assert.equal((await data.take({ login: 'bob', id: 8, role: 'member' })).about.person, '@bob')
  // The wait gets shorter, down to seconds, and ends when the first file is an hour old.
  clock.at += 53 * 60_000
  assert.equal((await refused(ada)).message, 'Your data was asked for 6 times in the last hour, which is the most. Wait 1 minute, then ask again.')
  clock.at += 15_000
  assert.deepEqual([(await refused(ada)).retryAfter, (await refused(ada)).message], [45, 'Your data was asked for 6 times in the last hour, which is the most. Wait 45 seconds, then ask again.'])
  clock.at += 44_500
  assert.match((await refused(ada)).message, /Wait 1 second, then ask again\.$/)
  clock.at += 500
  assert.equal((await data.take(ada)).about.person, '@ada')
  assert.equal(builds, 8)
  // That one arrived: the minute after a delivered file still counts (one place of the hour is free).
  assert.equal((await refused(ada)).reason, 'wait')
  clock.at += 60_000
  // One place came free a minute after the first: the next is the one made a minute later.
  assert.equal((await data.take(ada)).about.person, '@ada')
  data.forget(ada)
  assert.equal((await refused(ada)).reason, 'limit')
})

test('the limit of the hour: files that arrived count too, one being made stays the only one, and a clock set back does not lengthen it', async () => {
  const clock = { at: NOW }
  let release, slow = false
  const { data } = rig({ readers: { now: () => clock.at, maxPerHour: 2, voice: async () => { if (slow) await new Promise((resolve) => { release = resolve }); return {} } } })
  const refused = async (user) => { try { await data.take(user); return null } catch (e) { return e } }
  await data.take(ada)
  clock.at += 60_000
  // The second is being made: a request in the meantime is "busy", not the limit.
  slow = true
  const second = data.take(ada)
  await new Promise((r) => setImmediate(r))
  assert.equal((await refused(ada)).reason, 'busy')
  release(); await second; slow = false
  // Both arrived, and they were the two of the hour: the limit is said at once, it is the longer wait.
  assert.deepEqual([(await refused(ada)).reason, (await refused(ada)).retryAfter], ['limit', 3540])
  clock.at += 60_000
  const limit = await refused(ada)
  assert.deepEqual([limit.reason, limit.retryAfter], ['limit', 3480])
  // The clock of the server is corrected by two hours: the wait is never longer than an hour.
  clock.at -= 2 * 3600_000
  assert.deepEqual([(await refused(ada)).reason, (await refused(ada)).retryAfter], ['limit', 3600])
  clock.at += 3600_000
  assert.equal((await data.take(ada)).about.person, '@ada')
  // A file that could not be made at all is not one of the hour.
  let fail = true
  const broken = rig({ readers: { maxPerHour: 1, log: () => { if (fail) throw new Error('the log is away') }, voice: () => { throw new Error('no voice') } } })
  await assert.rejects(broken.data.take(ada), /the log is away/)
  fail = false
  assert.equal((await broken.data.take(ada)).about.person, '@ada')
  broken.data.forget(ada)
  await assert.rejects(broken.data.take(ada), (e) => e.status === 429 && e.reason === 'limit')
})

test('the minute and the limit of the hour together: the person is told the longer wait, once, not a minute and then an hour', async () => {
  const clock = { at: NOW }
  const { data } = rig({ readers: { now: () => clock.at, maxPerHour: 2 } })
  const refused = async (user) => { try { await data.take(user); return null } catch (e) { return e } }
  await data.take(ada)
  clock.at += 60_000
  await data.take(ada)
  // The second file just arrived: it was also the last of the hour. Waiting a minute would not be enough.
  const first = await refused(ada)
  assert.deepEqual([first.reason, first.retryAfter, first.message], ['limit', 3540, 'Your data was asked for 2 times in the last hour, which is the most. Wait 59 minutes, then ask again.'])
  // Whoever waits what was said is not refused a second time.
  clock.at += first.retryAfter * 1000
  assert.equal((await data.take(ada)).about.person, '@ada')
  // The limit ends in 15 seconds and the minute in 30: the minute is the longer one, and it is said.
  const other = rig({ readers: { now: () => clock.at, maxPerHour: 1, hourMs: 45_000 } })
  const again = async () => { try { await other.data.take(ada); return null } catch (e) { return e } }
  await other.data.take(ada)
  clock.at += 30_000
  assert.deepEqual([(await again()).reason, (await again()).retryAfter], ['wait', 30])
  clock.at += 30_000
  assert.equal((await again()), null)
  // A file being made is still said first, whatever the count.
  let release
  const slow = rig({ readers: { now: () => clock.at, maxPerHour: 1, voice: () => new Promise((resolve) => { release = resolve }) } })
  const going = slow.data.take(ada)
  await new Promise((r) => setImmediate(r))
  await assert.rejects(slow.data.take(ada), (e) => e.reason === 'busy')
  release({}); await going
  await assert.rejects(slow.data.take(ada), (e) => e.reason === 'limit')
})

test('the limit of the hour with many people and a clock that jumps: each person has their own count, and whoever waits what was said gets a file', async () => {
  const clock = { at: NOW }
  const { data } = rig({ readers: { now: () => clock.at, maxPerHour: 3 } })
  const refused = async (user) => { try { await data.take(user); return null } catch (e) { return e } }
  const people = Array.from({ length: 300 }, (_, i) => ({ login: `p${i}`, id: 100 + i, role: 'member' }))
  // Everyone takes three files that never arrive, then everyone is at the limit, with their own wait.
  for (let n = 0; n < 3; n += 1) {
    for (const person of people) { assert.equal((await data.take(person)).about.person, `@${person.login}`); data.forget(person); clock.at += 10 }
    clock.at += 60_000
  }
  const waits = []
  for (const person of people) { const no = await refused(person); assert.equal(no.reason, 'limit', person.login); waits.push(no.retryAfter) }
  assert.ok(waits.every((seconds) => seconds > 3400 && seconds <= 3600))
  // Whatever was said is enough, for the first and for the last.
  for (const person of [people[0], people[299]]) {
    const no = await refused(person)
    const at = clock.at
    clock.at += no.retryAfter * 1000
    assert.equal((await data.take(person)).about.person, `@${person.login}`)
    data.forget(person)
    clock.at = at
  }
  // The clock of the server jumps a day ahead: nothing of the hour is left, for anyone.
  clock.at += 86_400_000
  for (const person of people.slice(0, 5)) { assert.equal(await refused(person), null); data.forget(person) }
  // And back by a day: the files made "tomorrow" count as made now, an hour at most.
  clock.at -= 86_400_000
  for (let n = 0; n < 2; n += 1) { await data.take(people[0]); data.forget(people[0]) }
  const back = await refused(people[0])
  assert.deepEqual([back.reason, back.retryAfter], ['limit', 3600])
})

test('times in the person\'s time zone: each UTC time has the local one right after it, and the UTC one stays', async () => {
  const plain = await rig().data.build(ada, { currentKey: 'this' })
  const file = await rig().data.build(ada, { currentKey: 'this', timeZone: 'Asia/Kolkata' })
  // The file says which zone, and how to read the two times.
  assert.deepEqual(Object.keys(file.about), ['file', 'person', 'madeAt', 'madeAtLocal', 'timeZone', 'times', 'included', 'notIncluded', 'secrets'])
  assert.deepEqual([file.about.madeAt, file.about.madeAtLocal, file.about.timeZone], ['2026-11-11T10:00:00.000Z', '2026-11-11T15:30:00+05:30', 'Asia/Kolkata'])
  assert.match(file.about.times, /^Each time is written in UTC .* in your time zone, Asia\/Kolkata, under the same name with "Local" at the end/)
  // In every part, from the gate and from the agent, at any depth: the local time comes right after the UTC one.
  assert.deepEqual(Object.keys(file.account).slice(5, 9), ['addedBy', 'addedAt', 'addedAtLocal', 'lastSeen'])
  assert.deepEqual([file.account.addedAt, file.account.addedAtLocal, file.account.lastSeenLocal], ['2026-01-01T00:00:00.000Z', '2026-01-01T05:30:00+05:30', '2026-11-11T14:30:00+05:30'])
  assert.deepEqual([file.browsers[0].firstSeenLocal, file.notifications.devices[0].createdAtLocal, file.outsideAgentKeys[0].createdAtLocal], Array(3).fill('2026-11-01T05:30:00+05:30'))
  assert.deepEqual([file.links[0].expiresAt, file.links[0].expiresAtLocal], ['2026-11-17T00:00:00.000Z', '2026-11-17T05:30:00+05:30'])
  assert.deepEqual([file.auditTrail[0].at, file.auditTrail[0].atLocal], ['2026-11-11T08:00:00.000Z', '2026-11-11T13:30:00+05:30'])
  assert.equal(file.bookmarks[0].atLocal, '2026-11-10T14:30:00+05:30')
  assert.equal(file.drafts[0].draft.updatedAtLocal, '2026-11-11T14:30:00+05:30')
  // What is no moment stays alone: a day, a time that is null, an hour of the quiet hours.
  assert.deepEqual([file.usage.from, 'fromLocal' in file.usage, file.usage.days], ['2026-07-15', false, ['2026-11-10', '2026-11-11']])
  assert.ok(!('lastUsedAtLocal' in file.outsideAgentKeys[0]) && !('startLocal' in file.notifications.quiet))
  // Nothing is taken away or changed: without the added names, the file is the UTC one.
  const strip = (value) => (Array.isArray(value) ? value.map(strip) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([key]) => !/Local$/.test(key)).map(([key, item]) => [key, strip(item)])) : value)
  const { timeZone, times, ...about } = strip(file.about)
  assert.deepEqual({ ...strip(file), about }, plain)
  // The secrets stay out with a zone too.
  const text = JSON.stringify(file)
  for (const secret of Object.values(SECRETS)) assert.ok(!text.includes(secret))
  assert.ok(!text.includes(DASH))
  // No zone, or one the runtime does not know: the file of today, UTC only.
  for (const timeZone of [undefined, null, '', 'Mars/Olympus', '<script>', 'Europe/Paris, UTC', 7, ['UTC'], 'x'.repeat(300)]) {
    assert.deepEqual(await rig().data.build(ada, { currentKey: 'this', timeZone }), plain, String(timeZone))
  }
  // `take` passes the zone on, and UTC asked for is a zone like the others.
  const taken = await rig().data.take(ada, { timeZone: 'utc' })
  assert.deepEqual([taken.about.timeZone, taken.about.madeAtLocal, taken.auditTrail[0].atLocal], ['UTC', '2026-11-11T10:00:00+00:00', '2026-11-11T08:00:00+00:00'])
})

test('zoneOf, localTime and withLocalTimes: summer and winter, west of UTC, odd values', () => {
  assert.deepEqual([zoneOf('europe/paris'), zoneOf(' Asia/Tokyo '), zoneOf('Asia/Kolkata'), zoneOf('Nowhere/None'), zoneOf(''), zoneOf(undefined), zoneOf({})], ['Europe/Paris', 'Asia/Tokyo', 'Asia/Kolkata', null, null, null, null])
  assert.equal(localTime('2026-07-01T12:00:00.000Z', 'Europe/Paris'), '2026-07-01T14:00:00+02:00')
  assert.equal(localTime('2026-12-01T12:00:00Z', 'Europe/Paris'), '2026-12-01T13:00:00+01:00')
  assert.equal(localTime('2026-11-11T02:15:30.999Z', 'America/New_York'), '2026-11-10T21:15:30-05:00')
  assert.equal(localTime('2026-11-11T23:50:00.000Z', 'Asia/Kathmandu'), '2026-11-12T05:35:00+05:45')
  assert.equal(localTime('2026-11-11T00:00:00.000Z', 'America/St_Johns'), '2026-11-10T20:30:00-03:30')
  assert.equal(localTime('2026-11-11T18:30:00.000Z', 'Asia/Kolkata'), '2026-11-12T00:00:00+05:30', 'midnight reads 00, not 24')
  assert.equal(localTime('not a time', 'UTC'), null)
  // Each local time parses back to the same second.
  for (const iso of ['2026-03-29T00:59:59.000Z', '2026-03-29T01:00:00.000Z', '2026-10-25T00:30:00.000Z', '2026-10-25T01:30:00.000Z']) assert.equal(Date.parse(localTime(iso, 'Europe/Paris')), Date.parse(iso))
  // A name that is taken is left as it is, a text that only looks like a time is not one, a list of times stays as it is.
  const value = { at: '2026-11-11T08:00:00.000Z', atLocal: 'mine', note: 'at 2026-11-11T08:00:00.000Z', day: '2026-11-11', when: '2026-13-45T99:00:00Z', times: ['2026-11-11T08:00:00.000Z'], n: 5, none: null, deep: [{ doneAt: '2026-11-11T08:00:00Z' }] }
  assert.deepEqual(withLocalTimes(value, 'Europe/Paris'), { ...value, deep: [{ doneAt: '2026-11-11T08:00:00Z', doneAtLocal: '2026-11-11T09:00:00+01:00' }] })
  // A name such as "__proto__" stays an own name, and a value that holds itself ends.
  const odd = withLocalTimes(JSON.parse('{"__proto__":"2026-11-11T08:00:00.000Z"}'), 'UTC')
  assert.deepEqual(Object.keys(odd), ['__proto__', '__proto__Local'])
  assert.equal(Object.getPrototypeOf(odd), Object.prototype)
  const loop = { at: '2026-11-11T08:00:00.000Z' }
  loop.self = loop
  assert.equal(withLocalTimes(loop, 'UTC').atLocal, '2026-11-11T08:00:00+00:00')
})

test('a time the zone cannot show as written gets no local twin: far years, a clock with seconds in its offset, a date that is none', () => {
  // Every twin that is written reads back as the same second, and looks like a time.
  const SHAPE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/
  for (const [iso, zone] of [['0001-01-01T00:00:00Z', 'UTC'], ['0000-01-01T00:00:00Z', 'UTC'], ['0999-06-01T00:00:00Z', 'Europe/Paris'], ['9999-12-31T23:59:59Z', 'Asia/Tokyo'], ['1900-01-01T00:00:00Z', 'Europe/Paris'], ['1970-01-01T00:00:00Z', 'Africa/Monrovia'], ['0050-03-01T12:00:00Z', 'Etc/GMT+5'], ['1969-12-31T23:59:59.500Z', 'America/New_York'], ['2026-04-04T15:30:00Z', 'Australia/Lord_Howe']]) {
    const local = localTime(iso, zone)
    if (local === null) continue
    assert.match(local, SHAPE, `${iso} in ${zone}`)
    assert.equal(Date.parse(local), Math.floor(Date.parse(iso) / 1000) * 1000, `${iso} in ${zone}`)
  }
  // The first years are written with four digits, in a zone a whole number of minutes from UTC.
  assert.equal(localTime('0001-01-01T00:00:00Z', 'UTC'), '0001-01-01T00:00:00+00:00')
  assert.equal(localTime('0050-03-01T12:00:00Z', 'Etc/GMT+5'), '0050-03-01T07:00:00-05:00')
  assert.equal(localTime('2026-04-04T15:30:00Z', 'Australia/Lord_Howe'), '2026-04-05T02:00:00+10:30')
  // A clock that was seconds away from UTC (before the zone had whole minutes) cannot be written this way: the UTC time stays alone.
  assert.equal(localTime('1900-01-01T00:00:00Z', 'Europe/Paris'), null)
  assert.equal(localTime('9999-12-31T23:59:59Z', 'Asia/Tokyo'), null)
  // A date the calendar does not have is no moment, even when the runtime reads it as a later day.
  assert.equal(localTime('2026-02-30T00:00:00Z', 'UTC'), null)
  assert.equal(localTime('2026-11-11T24:00:00Z', 'UTC'), null)
  const value = { zero: '0001-01-01T00:00:00Z', old: '1900-01-01T00:00:00Z', none: '2026-02-30T00:00:00Z', at: '2026-03-29T01:00:00.000Z' }
  assert.deepEqual(withLocalTimes(value, 'Europe/Paris'), { ...value, atLocal: '2026-03-29T03:00:00+02:00' })
})

test('the size limits count the file as it is sent, with its line breaks and indents', async () => {
  // Many short values: sent with one value per line, this part is several times its size in one line.
  const numbers = { perDay: Array.from({ length: 1500 }, (_, i) => i % 10) }
  assert.ok(Buffer.byteLength(JSON.stringify(numbers)) < 4000 && Buffer.byteLength(JSON.stringify(numbers, null, 2)) > 10_000)
  const { data } = rig({ maxPartBytes: 4000, readers: { usage: () => numbers } })
  const file = await data.build(ada)
  assert.ok(!('usage' in file), 'a part larger than the limit once written is left out')
  assert.match(file.about.notIncluded[0], /^Your usage: .* This part is too large for this file/)
  // And all the parts together: what is sent stays under the limit of the file, "about" aside.
  const whole = rig({ maxPartBytes: 20_000, maxFileBytes: 30_000, readers: { usage: () => numbers, links: () => numbers, audit: () => numbers } })
  const { about, ...parts } = await whole.data.build(ada)
  assert.ok(Buffer.byteLength(JSON.stringify(parts, null, 2)) <= 30_000, `${Buffer.byteLength(JSON.stringify(parts, null, 2))} bytes sent`)
  assert.ok(about.notIncluded.some((line) => /The file would be too large with this part \(.*\), so it was left out\.$/.test(line)))
})

test('the summary before the download: a count and a size per kind, the total, and what is left of the hour', async () => {
  const { data, asked } = rig({ readers: { running: null } })
  // `running` gives the agent only when it already runs. Here it does: its lists are asked, and each draft and each project once.
  const { data: awake, asked: light } = rig()
  const out = await awake.summary(ada, { currentKey: 'this' })
  assert.deepEqual(out.kinds.map((k) => k.name), ['account', 'browsers', 'usage', 'notifications', 'voice', 'outsideAgentKeys', 'links', 'auditTrail', 'chats', 'bookmarks', 'drafts', 'missions', 'knowledge'])
  const by = Object.fromEntries(out.kinds.map((k) => [k.name, k]))
  assert.deepEqual(Object.fromEntries(out.kinds.map((k) => [k.name, k.count])), { account: null, browsers: 1, usage: 2, notifications: 1, voice: null, outsideAgentKeys: 1, links: 1, auditTrail: 1, chats: 3, bookmarks: 1, drafts: 1, missions: 1, knowledge: 1 })
  // One question per list, one per draft and one per project, each asked once: the file itself is not made.
  assert.deepEqual([...light].sort(), ['/api/missions/state', '/api/project-memory/state', '/api/project-memory/state?projectId=p1', '/api/workbench/bookmarks', '/api/workbench/chats', '/api/workbench/draft?sessionId=s1', '/api/workbench/draft?sessionId=s3'])
  // The size of a kind that was read whole is its size in the file, as it is sent.
  const file = await awake.build(ada, { currentKey: 'this' })
  const inFile = (name) => Buffer.byteLength(JSON.stringify({ [name]: file[name] }, null, 2))
  // Drafts and project knowledge too: their texts are read the way the file reads them.
  for (const name of ['account', 'browsers', 'usage', 'notifications', 'voice', 'outsideAgentKeys', 'links', 'auditTrail', 'chats', 'bookmarks', 'drafts', 'missions', 'knowledge']) assert.deepEqual([name, by[name].bytes, by[name].state, by[name].exact], [name, inFile(name), 'ok', true])
  assert.deepEqual([out.total.bytes, out.total.exact], [out.kinds.reduce((sum, k) => sum + k.bytes, 0), true])
  assert.deepEqual(out.limit, { perHour: MAX_PER_HOUR, left: MAX_PER_HOUR, wait: 0, reason: null })
  // No secret in it, and nothing but names and numbers.
  const text = JSON.stringify(out)
  for (const secret of Object.values(SECRETS)) assert.ok(!text.includes(secret))
  assert.ok(text.length < 2000 && !text.includes(DASH))
  // An agent that is not running is not started for a summary: its kinds wait for the file.
  const asleep = await data.summary(ada, {})
  assert.deepEqual(asked, [])
  assert.deepEqual(asleep.kinds.slice(8).map((k) => [k.name, k.state, k.count, k.bytes]), ['chats', 'bookmarks', 'drafts', 'missions', 'knowledge'].map((name) => [name, 'later', null, null]))
  assert.deepEqual([asleep.kinds.slice(0, 8).every((k) => k.state === 'ok'), asleep.total.exact, asleep.total.bytes > 0], [true, false, true])
})

test('the summary: a kind that cannot be read is said, the person\'s zone counts in the size, and it is not asked for again at once', async () => {
  let reads = 0
  const { data, asked, logged } = rig({ routes: { '/api/missions/state': new Error('missions are away') }, readers: { links: () => { reads += 1; throw new Error(`no links ${SECRETS.model}`) } } })
  const out = await data.summary(ada, {})
  const by = Object.fromEntries(out.kinds.map((k) => [k.name, k]))
  assert.deepEqual([by.links, by.missions], [{ name: 'links', count: null, bytes: null, exact: false, state: 'unread' }, { name: 'missions', count: null, bytes: null, exact: false, state: 'unread' }])
  assert.equal(out.total.exact, false)
  assert.ok(logged.some((line) => /my data: @ada: summary: links/.test(line)))
  // Each time is written twice in the file when the page says the zone: the sizes follow.
  const local = await data.summary(ada, { timeZone: 'Europe/Paris' })
  assert.ok(local.kinds.find((k) => k.name === 'browsers').bytes > by.browsers.bytes)
  // The same summary within a few seconds is the one kept: nothing is read twice.
  const before = [reads, asked.length]
  assert.deepEqual((await data.summary(ada, { timeZone: 'Europe/Paris' })).kinds, local.kinds)
  assert.deepEqual([reads, asked.length], before)
  // An agent that never answers does not hold the summary.
  const held = await rig({ lightTimeoutMs: 20, readers: { running: async () => async () => new Promise(() => {}) } }).data.summary(ada, {})
  assert.deepEqual(held.kinds.slice(8).map((k) => k.state), ['unread', 'unread', 'unread', 'unread', 'unread'])
})

test('the summary says what is left of the hour, and why a download would wait, without using any of it', async () => {
  let at = NOW
  const { data } = rig({ readers: { now: () => at } })
  const limit = async () => (await data.summary(ada, {})).limit
  for (let i = 0; i < 20; i += 1) assert.equal((await limit()).left, MAX_PER_HOUR, 'a summary is no download')
  await data.take(ada)
  assert.deepEqual(await limit(), { perHour: MAX_PER_HOUR, left: MAX_PER_HOUR - 1, wait: WAIT_MS / 1000, reason: 'wait' })
  at += WAIT_MS
  assert.deepEqual(await limit(), { perHour: MAX_PER_HOUR, left: MAX_PER_HOUR - 1, wait: 0, reason: null })
  for (let i = 1; i < MAX_PER_HOUR; i += 1) { await data.take(ada); at += WAIT_MS }
  // Six were made: none is left, and the wait is the one a download would be told.
  const none = await limit()
  assert.deepEqual([none.left, none.reason], [0, 'limit'])
  await assert.rejects(data.take(ada), (e) => e.reason === 'limit' && e.retryAfter === none.wait)
  at = NOW + HOUR_MS
  assert.deepEqual(await limit(), { perHour: MAX_PER_HOUR, left: 1, wait: 0, reason: null })
  // While a file is being made, the summary says so.
  let release
  const busy = rig({ readers: { account: () => new Promise((resolve) => { release = resolve }) } })
  const taking = busy.data.take(ada)
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual([busy.data.allowance(ada).reason, busy.data.allowance(ada).left], ['busy', MAX_PER_HOUR])
  release({ login: 'ada' })
  await taking
  // Someone else has their own count.
  assert.equal((await data.summary({ login: 'eve', id: 8, role: 'member' }, {})).limit.left, MAX_PER_HOUR)
})

test('the summary with an agent that answers junk: each kind is counted or said unread, nothing throws, and the file agrees', async () => {
  const junk = [null, 7, 'text', [], [1, 2], { chats: 'many', bookmarks: 5, missions: { a: 1 }, projects: 'abc' }, { chats: { length: 3 }, bookmarks: {}, missions: null, projects: {} }, { chats: [null, 5, { draft: 1 }, 'x'], bookmarks: [null], missions: [null], projects: [null, 5] }]
  for (const answer of junk) {
    const { data, logged } = rig({ routes: Object.fromEntries(['/api/workbench/chats', '/api/workbench/bookmarks', '/api/missions/state', '/api/project-memory/state'].map((route) => [route, answer])) })
    const out = await data.summary(ada, {})
    const text = JSON.stringify(answer)
    assert.equal(out.kinds.length, 13, text)
    for (const kind of out.kinds) {
      assert.ok(['ok', 'unread'].includes(kind.state), `${text}: ${kind.name} ${kind.state}`)
      assert.ok(kind.count === null || (Number.isInteger(kind.count) && kind.count >= 0), `${text}: ${kind.name} count ${kind.count}`)
      assert.ok(kind.bytes === null || (Number.isInteger(kind.bytes) && kind.bytes > 0), `${text}: ${kind.name} bytes ${kind.bytes}`)
      if (kind.state === 'unread') assert.deepEqual([kind.count, kind.bytes, kind.exact], [null, null, false])
    }
    // What the gate holds itself is counted whatever the agent says.
    assert.ok(out.kinds.slice(0, 8).every((kind) => kind.state === 'ok'), text)
    assert.ok(Number.isInteger(out.total.bytes) && out.total.exact === out.kinds.every((kind) => kind.exact))
    assert.ok(!logged.join('\n').includes(DASH))
    // A kind the summary could read whole has the size it has in the file made from the same answers.
    const file = await data.build(ada, {})
    for (const kind of out.kinds.filter((k) => k.state === 'ok' && k.exact)) assert.equal(kind.bytes, Buffer.byteLength(JSON.stringify({ [kind.name]: file[kind.name] }, null, 2)), `${text}: ${kind.name}`)
  }
})

test('the summary kept for a few seconds is kept per person and per zone, and goes after its time and after a download', async () => {
  let at = NOW
  const keys = { ada: [{ id: 'k1', name: 'Laptop' }, { id: 'k2', name: 'Phone' }], eve: [] }
  const reads = []
  const { data, asked } = rig({ readers: { now: () => at, keys: (user) => { reads.push(user.login); return keys[user.login] } } })
  const eve = { login: 'eve', id: 8, role: 'member' }
  const count = async (user, context = {}) => (await data.summary(user, context)).kinds.find((k) => k.name === 'outsideAgentKeys').count
  // Two people ask at the same moment and one right after the other: each gets their own.
  assert.deepEqual(await Promise.all([count(ada), count(eve), count(ada), count(eve)]), [2, 0, 2, 0])
  assert.deepEqual([await count(eve), await count(ada), await count(eve)], [0, 2, 0])
  // A login that only looks like another one is another person.
  assert.equal(await count({ login: 'Ada', id: 9, role: 'member' }), null)
  assert.equal(await count(ada), 2)
  // Within the time it is not read again; with another zone it is; after the time it is.
  const before = [reads.length, asked.length]
  at += 14_000
  assert.equal(await count(ada), 2)
  assert.deepEqual([reads.length, asked.length], before)
  await count(ada, { timeZone: 'Asia/Tokyo' })
  assert.equal(reads.length, before[0] + 1)
  keys.ada.push({ id: 'k3', name: 'Tablet' })
  at += 15_000
  assert.equal(await count(ada, { timeZone: 'Asia/Tokyo' }), 3)
  // A download drops it: what is said after is read again, and the limit is always the one of now.
  keys.ada.pop()
  assert.equal(await count(ada, { timeZone: 'Asia/Tokyo' }), 3)
  await data.take(ada)
  const after = await data.summary(ada, { timeZone: 'Asia/Tokyo' })
  assert.deepEqual([after.kinds.find((k) => k.name === 'outsideAgentKeys').count, after.limit.left, after.limit.reason], [2, MAX_PER_HOUR - 1, 'wait'])
  at += 5000
  assert.equal((await data.summary(ada, { timeZone: 'Asia/Tokyo' })).limit.wait, WAIT_MS / 1000 - 5)
})

test('the summary with an agent that is slow: each list waits its own short time, late answers and late failures are let go, and the gate\'s own kinds are there', async () => {
  const late = []
  const slow = (ms, fail) => async (route) => new Promise((resolve, reject) => { setTimeout(() => { late.push(route); fail ? reject(new Error('too late')) : resolve({ chats: [], bookmarks: [], missions: [], projects: [] }) }, ms) })
  const refused = []
  const onRefused = (reason) => refused.push(reason)
  process.on('unhandledRejection', onRefused)
  try {
    for (const fail of [false, true]) {
      const started = Date.now()
      const out = await rig({ lightTimeoutMs: 30, readers: { running: async () => slow(150, fail) } }).data.summary(ada, {})
      assert.deepEqual(out.kinds.slice(8).map((k) => k.state), Array(5).fill('unread'))
      assert.ok(out.kinds.slice(0, 8).every((k) => k.state === 'ok') && out.total.bytes > 0)
      // Four lists, one wait each (the drafts are read from the list of chats).
      assert.ok(Date.now() - started < 60_000)
    }
    // Every late answer has come by now (waited for, however slow the machine), and none was left unheard.
    for (const until = Date.now() + 20_000; late.length < 8 && Date.now() < until;) await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(late.length, 8)
    await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(refused, [])
  } finally { process.off('unhandledRejection', onRefused) }
  // An agent that cannot be asked at all (it runs, the gate cannot reach it): unread, not "later".
  const away = await rig({ readers: { running: async () => { throw new Error('ECONNREFUSED') } } }).data.summary(ada, {})
  assert.deepEqual(away.kinds.slice(8).map((k) => k.state), Array(5).fill('unread'))
  // No way to ask a running agent (an older gate wiring): its kinds wait for the file.
  const none = await rig({ readers: { running: undefined } }).data.summary(ada, {})
  assert.deepEqual(none.kinds.slice(8).map((k) => k.state), Array(5).fill('later'))
})

test('the summary says which kinds the file leaves out for their size, with the size and the limit, and the file says the same', async () => {
  // One part larger than a part may be, and three that each fit but not all together.
  const big = (name) => ({ list: [{ id: name, text: 'x'.repeat(3000) }] })
  const make = () => rig({ maxPartBytes: 4000, maxFileBytes: 9500, readers: { usage: () => big('usage'), links: () => big('links'), audit: () => big('audit') }, routes: { '/api/missions/state': { missions: [{ id: 'big', log: 'x'.repeat(6000) }] } } })
  const out = await make().data.summary(ada, {})
  const by = Object.fromEntries(out.kinds.map((k) => [k.name, k]))
  assert.deepEqual([by.missions.state, by.missions.why, by.missions.limit, by.missions.count, by.missions.bytes > 6000], ['left', 'part', 4000, 1, true])
  assert.deepEqual([by.auditTrail.state, by.auditTrail.why, by.auditTrail.limit, by.auditTrail.bytes > 3000], ['left', 'file', 9500, true])
  assert.deepEqual([by.usage.state, by.links.state, by.usage.why], ['ok', 'ok', undefined])
  // The total is what the file holds: a kind that is left out is not in it.
  const inside = out.kinds.filter((k) => k.state !== 'left')
  assert.equal(out.total.bytes, inside.reduce((sum, k) => sum + (k.bytes ?? 0), 0))
  assert.ok(out.total.bytes <= 9500 && out.total.bytes < out.kinds.reduce((sum, k) => sum + (k.bytes ?? 0), 0))
  // The file made from the same things leaves out those kinds whose size the summary read whole, and says the same size and limit.
  const file = await make().data.build(ada)
  for (const kind of out.kinds.filter((k) => k.exact)) assert.equal(kind.name in file, kind.state !== 'left', kind.name)
  for (const name of ['missions', 'auditTrail']) {
    const words = leftOutWords(by[name], by[name].bytes)
    assert.ok(file.about.notIncluded.some((line) => line.endsWith(` ${words}`)), `${name}: ${words}`)
  }
  assert.match(leftOutWords(by.missions, by.missions.bytes), /^This part is too large for this file \(6\.\d KB, and one part can be 3\.9 KB at most\), so it was left out\.$/)
  assert.ok(!file.about.notIncluded.join('').includes(DASH))
  // One rule for both: at a limit a part is in, one byte over it is out.
  assert.deepEqual([leftOut(4000, 0, 4000, 9500), leftOut(4001, 0, 4000, 9500), leftOut(4000, 5500, 4000, 9500), leftOut(4000, 5501, 4000, 9500)], [null, { why: 'part', limit: 4000 }, null, { why: 'file', limit: 9500 }])
  // Nothing is too large: no kind is left out, and the total is every size that is known.
  const plain = await rig().data.summary(ada, {})
  assert.ok(plain.kinds.every((k) => k.state === 'ok' && k.why === undefined && k.limit === undefined))
})

test('a part just over a limit is never said with the same figure as the limit', () => {
  // One byte over 8 MB rounds to "8.0 MB", the limit itself: "8.0 MB, and one part can be 8.0 MB at most" explains nothing.
  const over = leftOutWords({ why: 'part', limit: MAX_PART_BYTES }, MAX_PART_BYTES + 1)
  assert.equal(over, 'This part is too large for this file (a little over 8.0 MB, and one part can be 8.0 MB at most), so it was left out.')
  assert.equal(leftOutWords({ why: 'part', limit: 4000 }, 4001), 'This part is too large for this file (a little over 3.9 KB, and one part can be 3.9 KB at most), so it was left out.')
  // A size that reads differently from the limit is said as it is.
  assert.equal(leftOutWords({ why: 'part', limit: MAX_PART_BYTES }, 9 * 1024 * 1024), 'This part is too large for this file (9.0 MB, and one part can be 8.0 MB at most), so it was left out.')
  assert.equal(leftOutWords({ why: 'file', limit: MAX_FILE_BYTES }, 3 * 1024 * 1024), 'The file would be too large with this part (3.0 MB, and the whole file can be 32 MB at most), so it was left out.')
})

test('the summary and the file agree on several kinds that pass the file limit together, on a kind exactly at a limit, and each person has their own', async () => {
  const sized = (name, value, zone) => Buffer.byteLength(JSON.stringify({ [name]: value }, null, 2))
  const usage = { days: ['2026-11-10'], pad: 'u'.repeat(2000) }, links = [{ id: 'l1', title: 'l'.repeat(2000) }], audit = [{ at: '2026-11-11T08:00:00.000Z', detail: 'a'.repeat(2000) }]
  // The part limit is the size of the usage part exactly: at the limit it is in.
  const make = (more = {}) => rig({ maxPartBytes: sized('usage', usage), maxFileBytes: 6000, readers: { usage: () => usage, links: () => links, audit: () => audit, ...more } })
  const out = await make().data.summary(ada, {}), file = await make().data.build(ada)
  const by = Object.fromEntries(out.kinds.map((k) => [k.name, k]))
  assert.equal(by.usage.bytes, sized('usage', usage))
  assert.equal(by.usage.state, 'ok')
  // Every kind whose size the summary read whole is in the file exactly when the summary says so, in the same order.
  const left = out.kinds.filter((k) => k.state === 'left')
  assert.ok(left.length >= 2, 'several kinds are left out')
  for (const kind of out.kinds.filter((k) => k.exact)) assert.equal(kind.name in file, kind.state !== 'left', kind.name)
  assert.deepEqual(file.about.notIncluded.slice(0, -NEVER.length).filter((line) => line.endsWith('so it was left out.')).length >= left.filter((k) => k.exact).length, true)
  for (const kind of left.filter((k) => k.exact)) assert.ok(file.about.notIncluded.some((line) => line.endsWith(` ${leftOutWords(kind, kind.bytes)}`)), kind.name)
  assert.ok(out.total.bytes <= 6000)
  // What another person keeps is never counted: each reader is asked for the person who asks, and a summary kept for one is not given to another.
  const seen = []
  const shared = make({ links: (user) => { seen.push(user.login); return user.login === 'ada' ? links : [] } })
  const hers = await shared.data.summary(ada, {}), his = await shared.data.summary({ login: 'bob', id: 8, role: 'member' }, {})
  assert.deepEqual(seen, ['ada', 'bob'])
  assert.ok(his.kinds.find((k) => k.name === 'links').bytes < hers.kinds.find((k) => k.name === 'links').bytes)
})

test('project knowledge whose lower bound alone is too large is left out in the summary, and stays a lower bound', async () => {
  const projects = Array.from({ length: 3 }, (_, i) => ({ id: `p${i}`, name: 'n'.repeat(1500) }))
  const states = Object.fromEntries(projects.map((p) => [`/api/project-memory/state?projectId=${p.id}`, { project: p, memories: [], artifacts: [] }]))
  // One project cannot be read: the summary has the list alone, a lower bound.
  const make = (change = {}) => rig({ maxPartBytes: 4000, routes: { '/api/project-memory/state': { projects }, ...states, ...change } })
  const kind = (await make({ '/api/project-memory/state?projectId=p1': new Error('HTTP 500') }).data.summary(ada, {})).kinds.find((k) => k.name === 'knowledge')
  assert.deepEqual([kind.state, kind.why, kind.exact, kind.bytes > 4000], ['left', 'part', false, true])
  // Every project can be read: the size is the one of the file, and it is left out all the same.
  const read = (await make().data.summary(ada, {})).kinds.find((k) => k.name === 'knowledge')
  assert.deepEqual([read.state, read.why, read.exact, read.bytes > kind.bytes], ['left', 'part', true, true])
  const file = await make().data.build(ada)
  assert.ok(!('knowledge' in file))
})

test('the summary: drafts have the size they have in the file, and project knowledge is exact when every project can be read', async () => {
  const chats = Array.from({ length: 4 }, (_, i) => ({ id: `c${i}`, title: `Chat ${i}`, draft: true }))
  const projects = [{ id: 'p1', name: 'Harness' }, { id: 'p2', name: 'Notes' }]
  const routes = {
    '/api/workbench/chats': { chats, tags: [] },
    ...Object.fromEntries(chats.map((c, i) => [`/api/workbench/draft?sessionId=${c.id}`, { draft: i === 3 ? null : { text: 'd'.repeat(500 * (i + 1)), updatedAt: '2026-11-11T09:00:00.000Z' } }])),
    '/api/project-memory/state': { projects },
    ...Object.fromEntries(projects.map((p) => [`/api/project-memory/state?projectId=${p.id}`, { project: p, memories: [{ id: 'm', text: 'k'.repeat(2000) }], artifacts: [{ id: 'a', name: 'plan.md' }] }])),
  }
  const kindsOf = async (made, context = {}) => Object.fromEntries((await made.data.summary(ada, context)).kinds.map((k) => [k.name, k]))
  const inFile = (file, name) => Buffer.byteLength(JSON.stringify({ [name]: file[name] }, null, 2))
  const all = rig({ routes })
  const by = await kindsOf(all), file = await all.data.build(ada)
  // A chat marked as having a draft that has none is not counted: three drafts, as in the file.
  assert.deepEqual([by.drafts.count, by.drafts.bytes, by.drafts.exact, by.drafts.state], [3, inFile(file, 'drafts'), true, 'ok'])
  assert.ok(by.drafts.bytes > 3000)
  assert.deepEqual([by.knowledge.count, by.knowledge.bytes, by.knowledge.exact, by.knowledge.state], [2, inFile(file, 'knowledge'), true, 'ok'])
  // Each draft and each project was asked once for the summary, and the list of chats once for chats and drafts together.
  const summaryAsks = all.asked.slice(0, all.asked.length / 2)
  assert.equal(new Set(summaryAsks).size, summaryAsks.length)
  const whole = await all.data.summary(ada, {})
  assert.equal(whole.total.exact, true)
  // In the person's time zone the times are written twice, and the size follows, as in the file.
  const local = rig({ routes })
  assert.equal((await kindsOf(local, { timeZone: 'Europe/Paris' })).drafts.bytes, inFile(await local.data.build(ada, { timeZone: 'Europe/Paris' }), 'drafts'))

  // A draft that cannot be read: drafts are counted from the list and have no size. Nothing else changes.
  const noDraft = rig({ routes: { ...routes, '/api/workbench/draft?sessionId=c1': new Error('HTTP 500') } })
  const without = await kindsOf(noDraft)
  assert.deepEqual([without.drafts.count, without.drafts.bytes, without.drafts.exact, without.drafts.state], [4, null, false, 'ok'])
  assert.deepEqual([without.knowledge.bytes, without.knowledge.exact], [by.knowledge.bytes, true])
  assert.ok(noDraft.logged.some((line) => /my data: @ada: summary: drafts: not read whole/.test(line)))
  // A project that cannot be read: project knowledge is a lower bound (the list alone), said as one.
  const noProject = rig({ routes: { ...routes, '/api/project-memory/state?projectId=p2': new Error('HTTP 500') } })
  const lower = await kindsOf(noProject), sum = await noProject.data.summary(ada, {})
  assert.deepEqual([lower.knowledge.count, lower.knowledge.exact, lower.knowledge.state, lower.knowledge.bytes > 0 && lower.knowledge.bytes < by.knowledge.bytes], [2, false, 'ok', true])
  assert.deepEqual([lower.drafts.bytes, lower.drafts.exact, sum.total.exact], [by.drafts.bytes, true, false])
})

test('the summary: drafts that take too long to read are given up, and the agent is asked nothing more for them', async () => {
  const chats = Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, title: `Chat ${i}`, draft: true }))
  const asked = []
  let release
  const held = new Promise((resolve) => { release = resolve })
  const ask = async (route) => {
    asked.push(route)
    if (route === '/api/workbench/chats') return { chats, tags: [] }
    // The first draft answers only when the test lets it: each question alone is within its own time.
    if (route.startsWith('/api/workbench/draft')) { await held; return { draft: { text: 'late' } } }
    return { bookmarks: [], missions: [], projects: [] }
  }
  const { data } = rig({ lightTimeoutMs: 60_000, wholeTimeoutMs: 40, readers: { running: async () => ask } })
  const out = await data.summary(ada, {})
  const drafts = out.kinds.find((k) => k.name === 'drafts')
  assert.deepEqual([drafts.count, drafts.bytes, drafts.exact, drafts.state], [6, null, false, 'ok'])
  // The late answer comes: the reading that was given up does not go on to the next draft.
  release()
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.deepEqual(asked.filter((route) => route.startsWith('/api/workbench/draft')), ['/api/workbench/draft?sessionId=c0'])
})

test('the summary asked twice at the same moment by one person is gathered once: the agent is not asked everything twice', async () => {
  let release
  const held = new Promise((resolve) => { release = resolve })
  const reads = []
  const { data, asked } = rig({ readers: { keys: async (user) => { reads.push(user.login); await held; return [] } } })
  const eve = { login: 'eve', id: 8, role: 'member' }
  // Two pages of the same person (two tabs, or the page opened twice), and another person.
  const all = [data.summary(ada, {}), data.summary(ada, {}), data.summary(eve, {}), data.summary(ada, { timeZone: 'Asia/Tokyo' })]
  await new Promise((resolve) => setTimeout(resolve, 20))
  release()
  const [first, second, other, zoned] = await Promise.all(all)
  assert.deepEqual(second.kinds, first.kinds)
  // Ada in UTC once, eve once, and ada once more for the sizes of another zone.
  assert.deepEqual(reads.sort(), ['ada', 'ada', 'eve'])
  assert.equal(asked.filter((route) => route === '/api/workbench/draft?sessionId=s1').length, 3)
  assert.equal(other.kinds.length, first.kinds.length)
  assert.ok(zoned.kinds.find((k) => k.name === 'account').bytes > first.kinds.find((k) => k.name === 'account').bytes)
  // A gathering that fails is not kept: the next question gathers again.
  const broken = rig({ readers: { running: async () => { throw new Error('agent away') } } })
  assert.equal((await broken.data.summary(ada, {})).kinds.find((k) => k.name === 'chats').state, 'unread')
})

test('a summary that was being gathered while a file was made is not kept: what is said after the download is read again', async () => {
  let release, slow = true
  const held = new Promise((resolve) => { release = resolve })
  const keys = [{ id: 'k1', name: 'Laptop' }]
  const { data } = rig({ readers: { keys: async () => { const mine = [...keys]; if (slow) { slow = false; await held } return mine } } })
  const count = (out) => out.kinds.find((k) => k.name === 'outsideAgentKeys').count
  // The page asks what is inside, and the person presses Download before the answer is there.
  const early = data.summary(ada, {})
  await new Promise((resolve) => setTimeout(resolve, 20))
  keys.push({ id: 'k2', name: 'Phone' })
  const file = await data.take(ada)
  assert.equal(file.outsideAgentKeys.length, 2)
  // The page asks again after the download (harness-account/client.js), while the first answer is still on its way.
  assert.equal(count(await data.summary(ada, {})), 2)
  release()
  assert.equal(count(await early), 1)
  // And the one kept for the next seconds is the one read after the download.
  assert.equal(count(await data.summary(ada, {})), 2)
})

test('the summary with more drafts and projects than the file takes, and an agent that stops in the middle: it agrees with the file, then falls back, and nothing is left hanging', async () => {
  const chats = Array.from({ length: 130 }, (_, i) => ({ id: `c${i}`, title: `Chat ${i}`, draft: true }))
  const projects = Array.from({ length: 120 }, (_, i) => ({ id: `p${i}`, name: `Project ${i}` }))
  let stopAfter = Infinity, stopped = false
  const asked = []
  const ask = async (route) => {
    asked.push(route)
    // The agent stops for good once this many drafts were asked for.
    if (asked.filter((one) => one.startsWith('/api/workbench/draft')).length > stopAfter) stopped = true
    if (stopped) throw new Error('connect ECONNREFUSED 127.0.0.1:4100')
    if (route === '/api/workbench/chats') return { chats, tags: [] }
    if (route.startsWith('/api/workbench/draft')) return { draft: { text: `draft of ${route.split('=')[1]}` } }
    if (route === '/api/project-memory/state') return { projects }
    if (route.startsWith('/api/project-memory/state?')) return { project: { id: route.split('=')[1] }, memories: [{ id: 'k', text: 'm'.repeat(50) }], artifacts: [] }
    if (route === '/api/workbench/bookmarks') return { bookmarks: [] }
    return { missions: [] }
  }
  const unhandled = []
  const onUnhandled = (error) => unhandled.push(error)
  process.on('unhandledRejection', onUnhandled)
  try {
    const { data } = rig({ readers: { running: async () => ask, agent: async () => ask } })
    const out = await data.summary(ada, { timeZone: 'Europe/Paris' })
    const kind = (summary, name) => summary.kinds.find((k) => k.name === name)
    // The file takes the first hundred of each, and so does the summary: one question each, no more.
    assert.deepEqual([kind(out, 'drafts').count, kind(out, 'drafts').exact, kind(out, 'knowledge').count, kind(out, 'knowledge').exact, out.total.exact], [100, true, 100, true, true])
    assert.equal(asked.filter((route) => route.startsWith('/api/workbench/draft')).length, 100)
    assert.equal(asked.filter((route) => route.startsWith('/api/project-memory/state?')).length, 100)
    assert.equal(new Set(asked).size, asked.length)
    const file = await data.take(ada, { timeZone: 'Europe/Paris' })
    const { about, ...parts } = file
    for (const [name, value] of Object.entries(parts)) assert.equal(kind(out, name).bytes, Buffer.byteLength(JSON.stringify({ [name]: value }, null, 2)), name)
    assert.deepEqual([file.drafts.length, file.knowledge.length], [100, 100])

    // The agent stops while the drafts are read (its port no longer answers): drafts fall back on the
    // list (no size). The lists were asked side by side at the start, so they are there; project
    // knowledge, read beside the drafts, falls back on its list (a lower bound). Nothing throws.
    asked.length = 0
    stopAfter = 38
    const other = rig({ readers: { running: async () => ask } })
    const cut = await other.data.summary(ada, {})
    assert.deepEqual([kind(cut, 'chats').state, kind(cut, 'bookmarks').state, kind(cut, 'missions').state], ['ok', 'ok', 'ok'])
    assert.deepEqual([kind(cut, 'drafts').count, kind(cut, 'drafts').bytes, kind(cut, 'drafts').exact, kind(cut, 'drafts').state], [100, null, false, 'ok'])
    assert.deepEqual([kind(cut, 'knowledge').count, kind(cut, 'knowledge').exact, kind(cut, 'knowledge').state, cut.total.exact], [100, false, 'ok', false])
    // Each reading ended at its first question that failed: 38 drafts and the one that failed, and far from every project.
    assert.equal(asked.filter((route) => route.startsWith('/api/workbench/draft')).length, 39)
    assert.ok(asked.filter((route) => route.startsWith('/api/project-memory/state?')).length < 100)
    assert.equal(new Set(asked).size, asked.length)
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.deepEqual(unhandled, [])
  } finally { process.off('unhandledRejection', onUnhandled) }
})

test('the summary reads its kinds side by side: no kind waits for the one before it, and what it says is what the file holds', async () => {
  const answers = {
    '/api/workbench/chats': { chats: [{ id: 's1', title: 'One', draft: true }, { id: 's2', title: 'Two', draft: true }], tags: [] },
    '/api/workbench/bookmarks': { bookmarks: [{ sessionId: 's1', text: 'kept', at: '2026-11-10T09:00:00.000Z' }] },
    '/api/workbench/draft?sessionId=s1': { draft: { text: 'first', updatedAt: '2026-11-11T09:00:00.000Z' } },
    '/api/workbench/draft?sessionId=s2': { draft: { text: 'second' } },
    '/api/missions/state': { missions: [{ id: 'm1', title: 'Ship it' }], runs: [], attention: [] },
    '/api/project-memory/state': { projects: [{ id: 'p1', name: 'Harness' }] },
    '/api/project-memory/state?projectId=p1': { project: { id: 'p1', name: 'Harness' }, memories: [{ id: 'k1', text: 'A merge to main deploys.' }], artifacts: [] },
  }
  const plain = async (route) => structuredClone(answers[route])
  // An agent that answers a list only once every list was asked for, and gate readers that each wait
  // until all eight were called: read one after another, the first would never be answered.
  const lists = ['/api/workbench/chats', '/api/workbench/bookmarks', '/api/missions/state', '/api/project-memory/state']
  const waiting = new Set(), called = new Set(), asked = []
  let open, openGate
  const all = new Promise((resolve) => { open = resolve }), allGate = new Promise((resolve) => { openGate = resolve })
  const held = async (route) => {
    asked.push(route)
    if (lists.includes(route)) { waiting.add(route); if (waiting.size === lists.length) open(); await all }
    return plain(route)
  }
  let hold = true
  const gated = (name, value) => async () => { if (hold) { called.add(name); if (called.size === 8) openGate(); await allGate } return value }
  const { data } = rig({
    lightTimeoutMs: 5000,
    readers: {
      account: gated('account', { login: 'ada', lastSeen: '2026-11-11T09:00:00.000Z' }), browsers: gated('browsers', [{ id: 'b1' }]), usage: gated('usage', { days: ['2026-11-10'] }), notifications: gated('notifications', { devices: [{ id: 'd1' }] }),
      voice: gated('voice', { speed: 1 }), keys: gated('keys', [{ id: 'k1' }]), links: gated('links', [{ id: 'l1' }]), audit: gated('audit', [{ at: '2026-11-11T08:00:00.000Z' }]),
      running: async () => held, agent: async () => plain,
    },
  })
  const out = await data.summary(ada, { timeZone: 'Europe/Paris' })
  // In the order of the file, each read, each question asked once.
  assert.deepEqual(out.kinds.map((k) => k.name), ['account', 'browsers', 'usage', 'notifications', 'voice', 'outsideAgentKeys', 'links', 'auditTrail', 'chats', 'bookmarks', 'drafts', 'missions', 'knowledge'])
  assert.deepEqual(out.kinds.map((k) => [k.state, k.exact]), Array(13).fill(['ok', true]))
  assert.deepEqual([out.kinds[10].count, out.kinds[12].count, out.total.exact], [2, 1, true])
  assert.equal(new Set(asked).size, asked.length)
  assert.equal(asked.length, 7)
  // Each kind has the size of that part in the file made from the same things.
  hold = false
  const { about, ...parts } = await data.take(ada, { timeZone: 'Europe/Paris' })
  assert.deepEqual(Object.keys(parts), out.kinds.map((k) => k.name))
  for (const kind of out.kinds) assert.equal(kind.bytes, Buffer.byteLength(JSON.stringify({ [kind.name]: parts[kind.name] }, null, 2)), kind.name)
  assert.equal(out.total.bytes, out.kinds.reduce((sum, k) => sum + k.bytes, 0))
})

test('the summary has one bound for the whole: a kind that is not read by then is said unread, the others stay, and nothing more is asked', async () => {
  assert.equal(SUMMARY_TIMEOUT_MS, 10_000)
  const chats = Array.from({ length: 5 }, (_, i) => ({ id: `c${i}`, title: `Chat ${i}`, draft: true }))
  const asked = []
  let release
  const never = new Promise((resolve) => { release = resolve })
  const ask = async (route) => {
    asked.push(route)
    if (route === '/api/workbench/chats') return { chats, tags: [] }
    if (route === '/api/workbench/bookmarks') return { bookmarks: [] }
    // The first draft, the missions and the projects answer only when the test lets them.
    await never
    return { draft: { text: 'late' }, missions: [], projects: [] }
  }
  const unhandled = []
  const onUnhandled = (error) => unhandled.push(error)
  process.on('unhandledRejection', onUnhandled)
  try {
    // Each question alone and each kind alone would wait a minute: the bound of the whole is the one that ends it.
    const { data, logged } = rig({ summaryTimeoutMs: 80, lightTimeoutMs: 60_000, wholeTimeoutMs: 60_000, readers: { running: async () => ask, links: async () => { await never; return [] } } })
    const out = await data.summary(ada, {})
    const by = Object.fromEntries(out.kinds.map((k) => [k.name, k]))
    assert.deepEqual(out.kinds.map((k) => k.state), ['ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'unread', 'ok', 'ok', 'ok', 'unread', 'unread', 'unread'])
    assert.deepEqual([by.links.bytes, by.drafts.bytes, by.missions.count, out.total.exact], [null, null, null, false])
    assert.equal(out.total.bytes, out.kinds.reduce((sum, k) => sum + (k.bytes ?? 0), 0))
    assert.ok(logged.some((line) => /my data: @ada: summary: missions: the summary took too long/.test(line)))
    // The late answers come: the reading of the drafts that was cut does not go on to the next draft.
    const before = asked.length
    release()
    await new Promise((resolve) => setTimeout(resolve, 30))
    assert.equal(asked.length, before)
    assert.deepEqual(asked.filter((route) => route.startsWith('/api/workbench/draft')), ['/api/workbench/draft?sessionId=c0'])
    assert.deepEqual(unhandled, [])
    // An agent that cannot even be asked for within the bound: its kinds are unread, the gate's own are there.
    const stuck = await rig({ summaryTimeoutMs: 40, readers: { running: () => new Promise(() => {}) } }).data.summary(ada, {})
    assert.deepEqual(stuck.kinds.map((k) => k.state), [...Array(8).fill('ok'), ...Array(5).fill('unread')])
  } finally { process.off('unhandledRejection', onUnhandled) }
})

test('the summary read side by side keeps the order rule of the file: a kind that answers first does not take the room of one before it', async () => {
  // Three parts that each fit but not all together, and the first of them answers last.
  const big = (name) => ({ list: [{ id: name, text: 'x'.repeat(3000) }] })
  const order = []
  const after = (ms, name, value) => async () => { await new Promise((resolve) => setTimeout(resolve, ms)); order.push(name); return value }
  const make = (slow) => rig({ maxPartBytes: 4000, maxFileBytes: 9500, readers: { usage: slow ? after(60, 'usage', big('usage')) : () => big('usage'), links: slow ? after(30, 'links', big('links')) : () => big('links'), audit: slow ? after(0, 'audit', big('audit')) : () => big('audit') } })
  const out = await make(true).data.summary(ada, {})
  assert.deepEqual(order, ['audit', 'links', 'usage'])
  const by = Object.fromEntries(out.kinds.map((k) => [k.name, k]))
  // The audit trail came first and is still the one left out: it is the last of the three in the file.
  assert.deepEqual([by.usage.state, by.links.state, by.auditTrail.state, by.auditTrail.why, by.auditTrail.limit], ['ok', 'ok', 'left', 'file', 9500])
  const file = await make(false).data.build(ada)
  for (const kind of out.kinds.filter((k) => k.exact)) assert.equal(kind.name in file, kind.state !== 'left', kind.name)
  assert.ok(file.about.notIncluded.some((line) => line.endsWith(` ${leftOutWords(by.auditTrail, by.auditTrail.bytes)}`)))
  assert.deepEqual(out.kinds.map((k) => k.name).slice(0, 8), ['account', 'browsers', 'usage', 'notifications', 'voice', 'outsideAgentKeys', 'links', 'auditTrail'])
})

test('a question of the summary that is given up is cancelled: its signal is aborted, and one that was answered is not', async () => {
  // An agent as the gate asks it: each question comes with a signal, and a question that is aborted ends at once.
  const agentOf = (answer) => {
    const signals = new Map()
    const ask = (route, { signal } = {}) => {
      signals.set(route, signal)
      return new Promise((resolve, reject) => {
        signal?.addEventListener('abort', () => reject(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })))
        Promise.resolve(answer(route)).then((value) => { if (value !== undefined) resolve(value) })
      })
    }
    const aborted = () => [...signals].filter(([, signal]) => signal?.aborted).map(([route]) => route).sort()
    return { ask, signals, aborted }
  }
  const chats = { chats: [{ id: 'c0', title: 'Chat 0', draft: true }, { id: 'c1', title: 'Chat 1', draft: true }], tags: [] }
  const lists = { '/api/workbench/chats': chats, '/api/workbench/bookmarks': { bookmarks: [] }, '/api/missions/state': { missions: [] }, '/api/project-memory/state': { projects: [{ id: 'p1' }] }, '/api/project-memory/state?projectId=p1': { project: { id: 'p1' }, memories: [], artifacts: [] } }
  const unhandled = []
  const onUnhandled = (error) => unhandled.push(error)
  process.on('unhandledRejection', onUnhandled)
  try {
    // Everything answers: every question had a signal, and none was aborted, also after the summary is done.
    const fine = agentOf((route) => lists[route] ?? { draft: { text: 'kept' } })
    const all = await rig({ readers: { running: async () => fine.ask } }).data.summary(ada, {})
    assert.ok(all.kinds.every((k) => k.state === 'ok' && k.exact))
    assert.equal(fine.signals.size, 7)
    assert.ok([...fine.signals.values()].every((signal) => signal instanceof AbortSignal))
    assert.deepEqual(fine.aborted(), [])

    // One list never answers: after its own short time the question is cancelled, and only that one.
    const slow = agentOf((route) => (route === '/api/missions/state' ? undefined : lists[route] ?? { draft: { text: 'kept' } }))
    const one = await rig({ lightTimeoutMs: 40, readers: { running: async () => slow.ask } }).data.summary(ada, {})
    assert.deepEqual(one.kinds.filter((k) => k.state !== 'ok').map((k) => k.name), ['missions'])
    assert.deepEqual(slow.aborted(), ['/api/missions/state'])

    // The drafts are given up as a kind (each question alone would wait a minute): the draft that was
    // being asked for is cancelled. The list of chats was answered, and the chats kind keeps it.
    const stuck = agentOf((route) => (route.startsWith('/api/workbench/draft') ? undefined : lists[route]))
    const cut = await rig({ lightTimeoutMs: 60_000, wholeTimeoutMs: 40, readers: { running: async () => stuck.ask } }).data.summary(ada, {})
    const drafts = cut.kinds.find((k) => k.name === 'drafts')
    assert.deepEqual([drafts.count, drafts.bytes, drafts.exact, drafts.state], [2, null, false, 'ok'])
    assert.deepEqual(stuck.aborted(), ['/api/workbench/draft?sessionId=c0'])
    assert.ok(!stuck.signals.has('/api/workbench/draft?sessionId=c1'))

    // The whole summary passes its bound: every question still open is cancelled, the answered ones are not.
    const late = agentOf((route) => (route === '/api/workbench/chats' || route === '/api/workbench/bookmarks' ? lists[route] : undefined))
    const whole = await rig({ summaryTimeoutMs: 60, lightTimeoutMs: 60_000, wholeTimeoutMs: 60_000, readers: { running: async () => late.ask } }).data.summary(ada, {})
    assert.deepEqual(whole.kinds.slice(8).map((k) => k.state), ['ok', 'ok', 'unread', 'unread', 'unread'])
    assert.deepEqual(late.aborted(), ['/api/missions/state', '/api/project-memory/state', '/api/workbench/draft?sessionId=c0'])
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.deepEqual(unhandled, [])
  } finally { process.off('unhandledRejection', onUnhandled) }
  // The gate hands the signal down to the request to the agent (gate/hooks.test.mjs shows that the request is then closed).
  const { readFileSync } = await import('node:fs')
  assert.match(readFileSync(new URL('../gate.mjs', import.meta.url), 'utf8'), /const askDsh = \(dsh\) => async \(route, \{ signal \} = \{\}\) => \{\n  const out = await hooks\.dshRequest\(dsh, PUBLIC_HOST, \{ path: route, signal \}\)/)
})

test('the summary through the gate\'s own request to the agent: a question given up closes its connection, nothing is left unhandled, and what was read is what the file holds', async (t) => {
  const http = await import('node:http')
  const { dshRequest } = await import('./hooks.mjs')
  const chats = { chats: [{ id: 'c0', title: 'Chat 0', draft: true }, { id: 'c1', title: 'Chat 1', draft: true }], tags: [{ name: 'work', count: 1 }] }
  const answers = {
    '/api/workbench/chats': chats, '/api/workbench/bookmarks': { bookmarks: [{ sessionId: 'c0', messageId: 'm1', text: 'Kept', at: '2026-11-10T09:00:00.000Z' }] },
    '/api/workbench/draft?sessionId=c0': { draft: { text: 'First', updatedAt: '2026-11-11T09:00:00.000Z' } }, '/api/workbench/draft?sessionId=c1': { draft: { text: 'Second', updatedAt: '2026-11-11T09:30:00.000Z' } },
    '/api/missions/state': { missions: [{ id: 'mi1', title: 'Ship it' }], runs: [], workflows: [], attention: [] },
    '/api/project-memory/state': { projects: [{ id: 'p1', name: 'Harness' }] }, '/api/project-memory/state?projectId=p1': { project: { id: 'p1', name: 'Harness' }, memories: [{ id: 'k1', text: 'A merge to main deploys.' }], artifacts: [] },
  }
  // A stand-in for the person's dsh. The routes in `silent` get no answer: the test sees when the gate closes them.
  const silent = new Set(), seen = [], closed = [], open = new Set()
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/?token=')) { res.writeHead(200, { 'set-cookie': 'dsh-auth-1=abc; Path=/' }); res.end('ok'); return }
    seen.push(req.url)
    if (silent.has(req.url)) { res.on('close', () => closed.push(req.url)); return }
    if (!Object.hasOwn(answers, req.url)) { res.writeHead(404); res.end('{}'); return }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(answers[req.url]))
  })
  // Every connection the gate opens, and whether a request is being answered on it.
  server.on('connection', (socket) => { open.add(socket); socket.on('close', () => open.delete(socket)) })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve) }))
  const dsh = { port: server.address().port, token: `token-${server.address().port}-summary` }
  // As gate.mjs asks: the signal goes down to the request.
  const ask = async (route, { signal } = {}) => {
    const out = await dshRequest(dsh, 'harness.test', { path: route, signal })
    if (out.status !== 200) throw new Error(`${route.split('?')[0]} answered ${out.status}`)
    return JSON.parse(out.body.toString('utf8'))
  }
  const unhandled = []
  const onUnhandled = (error) => unhandled.push(error)
  process.on('unhandledRejection', onUnhandled)
  t.after(() => process.off('unhandledRejection', onUnhandled))
  const until = async (what) => { for (const end = Date.now() + 20_000; !what() && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 5)); assert.ok(what()) }
  const zone = 'Europe/Paris'
  const sizes = (file) => Object.fromEntries(Object.keys(file).slice(1).map((name) => [name, Buffer.byteLength(JSON.stringify({ [name]: file[name] }, null, 2))]))

  // Everything answers: each size is the one of the part in the file, read the same way.
  const fine = rig({ readers: { running: async () => ask, agent: async () => ask } }).data
  const all = await fine.summary(ada, { timeZone: zone })
  assert.ok(all.kinds.every((k) => k.state === 'ok' && k.exact))
  const file = await fine.build(ada, { timeZone: zone })
  assert.deepEqual(Object.fromEntries(all.kinds.map((k) => [k.name, k.bytes])), sizes(file))
  assert.equal(all.total.bytes, Object.values(sizes(file)).reduce((sum, bytes) => sum + bytes, 0))

  // The missions and the second draft get no answer. Two pages of the same person ask at the same moment and
  // share one gathering: each question is asked once, the two given up are closed at the agent, and both pages are told the same.
  silent.add('/api/missions/state').add('/api/workbench/draft?sessionId=c1')
  seen.length = 0
  const slow = rig({ lightTimeoutMs: 2000, readers: { running: async () => ask, agent: async () => ask } }).data
  const [first, second] = await Promise.all([slow.summary(ada, { timeZone: zone }), slow.summary(ada, { timeZone: zone, currentKey: 'this' })])
  assert.deepEqual(first, second)
  assert.deepEqual([...seen].sort(), [...new Set(seen)].sort())
  const told = Object.fromEntries(first.kinds.map((k) => [k.name, k]))
  assert.equal(told.missions.state, 'unread')
  assert.deepEqual([told.drafts.count, told.drafts.bytes, told.drafts.exact, told.drafts.state], [2, null, false, 'ok'])
  await until(() => closed.length === 2)
  assert.deepEqual([...closed].sort(), ['/api/missions/state', '/api/workbench/draft?sessionId=c1'])
  // The kinds that were read are still the size they have in the file.
  for (const name of ['chats', 'bookmarks', 'knowledge', 'account', 'usage', 'auditTrail']) assert.equal(told[name].bytes, sizes(file)[name], name)

  // The whole summary passes its bound while questions are open: they are closed too, and nothing waits at the agent.
  closed.length = 0
  silent.add('/api/project-memory/state?projectId=p1')
  // The bound leaves the answering kinds time to be read on a loaded machine; the silent ones never answer.
  const bound = await rig({ summaryTimeoutMs: 3000, lightTimeoutMs: 60_000, wholeTimeoutMs: 60_000, readers: { running: async () => ask, agent: async () => ask } }).data.summary(ada, { timeZone: zone })
  assert.deepEqual(bound.kinds.slice(8).map((k) => k.state), ['ok', 'ok', 'unread', 'unread', 'unread'])
  await until(() => closed.length === 3)
  assert.deepEqual([...closed].sort(), ['/api/missions/state', '/api/project-memory/state?projectId=p1', '/api/workbench/draft?sessionId=c1'])
  // No request is in flight any more: what is left open is at most connections kept for the next question.
  const busy = () => new Promise((resolve) => server.getConnections((error, count) => resolve(count)))
  server.closeIdleConnections()
  await until(() => open.size === 0)
  assert.equal(await busy(), 0)
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.deepEqual(unhandled, [])
})

test('two pages in different time zones at the same moment: each is told the sizes of its own file, and a third page joins the gathering of its zone', async () => {
  const gates = []
  const hold = () => new Promise((resolve) => gates.push(resolve))
  let asks = 0
  const slow = rig({ readers: { running: async () => { asks += 1; await hold(); return null } } })
  // The agent is asleep here: only the gate's own kinds are sized, which is where the zone counts.
  const paris = slow.data.summary(ada, { timeZone: 'Europe/Paris' })
  const tokyo = slow.data.summary(ada, { timeZone: 'Asia/Tokyo' })
  const again = slow.data.summary(ada, { timeZone: 'Asia/Tokyo' })
  for (const until = Date.now() + 20_000; gates.length < 2 && Date.now() < until;) await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(asks, 2)
  for (const open of gates) open()
  const [inParis, inTokyo, inTokyoAgain] = await Promise.all([paris, tokyo, again])
  assert.deepEqual(inTokyo, inTokyoAgain)
  for (const [told, zone] of [[inParis, 'Europe/Paris'], [inTokyo, 'Asia/Tokyo']]) {
    const file = await slow.data.build(ada, { timeZone: zone })
    for (const kind of told.kinds.slice(0, 8)) assert.equal(kind.bytes, Buffer.byteLength(JSON.stringify({ [kind.name]: file[kind.name] }, null, 2)), `${zone} ${kind.name}`)
    assert.deepEqual(told.kinds.slice(8).map((k) => k.state), ['later', 'later', 'later', 'later', 'later'])
  }
})

test('the summary names the kinds it could not read in time: why "time" on each, and how long the whole may take', async () => {
  const chats = [{ id: 'c0', title: 'Chat 0', draft: true }]
  let release
  const never = new Promise((resolve) => { release = resolve })
  try {
    // The bound of the whole summary ends it: a kind of the gate and three of the agent are not read in time.
    const ask = async (route) => {
      if (route === '/api/workbench/chats') return { chats, tags: [] }
      if (route === '/api/workbench/bookmarks') return { bookmarks: [] }
      await never
      return {}
    }
    const whole = await rig({ summaryTimeoutMs: 80, lightTimeoutMs: 60_000, wholeTimeoutMs: 60_000, readers: { running: async () => ask, links: async () => { await never; return [] } } }).data.summary(ada, {})
    assert.equal(whole.timeoutMs, 80)
    const late = whole.kinds.filter((k) => k.state === 'unread')
    assert.deepEqual(late.map((k) => k.name), ['links', 'drafts', 'missions', 'knowledge'])
    // Each carries the bound that ended it (`waitMs`): here the one of the whole list.
    for (const kind of late) assert.deepEqual(kind, { name: kind.name, count: null, bytes: null, exact: false, state: 'unread', why: 'time', waitMs: 80 })
    assert.ok(whole.kinds.filter((k) => k.state === 'ok').every((k) => !('why' in k)))

    // One question of the agent gets no answer in its own time, long before the bound of the whole: that kind says "time" too.
    const slow = async (route) => {
      if (route === '/api/workbench/chats') return { chats: [], tags: [] }
      if (route === '/api/workbench/bookmarks') return { bookmarks: [] }
      if (route.startsWith('/api/missions')) { await never; return {} }
      throw new Error(`${route} answered 500`)
    }
    const one = await rig({ summaryTimeoutMs: 60_000, lightTimeoutMs: 40, wholeTimeoutMs: 40, readers: { running: async () => slow } }).data.summary(ada, {})
    const by = Object.fromEntries(one.kinds.map((k) => [k.name, k]))
    // Its bound is the time of one question, not the one of the whole list.
    assert.deepEqual(by.missions, { name: 'missions', count: null, bytes: null, exact: false, state: 'unread', why: 'time', waitMs: 40 })
    assert.ok(!('waitMs' in by.knowledge))
    // A kind that failed for another reason is unread without it: the page keeps "could not be read now".
    assert.deepEqual(by.knowledge, { name: 'knowledge', count: null, bytes: null, exact: false, state: 'unread' })
    assert.equal(one.timeoutMs, 60_000)

    // A reader of the gate that throws: unread, and not for time.
    const broken = await rig({ readers: { links: async () => { throw new Error('disk') } } }).data.summary(ada, {})
    assert.deepEqual(broken.kinds.find((k) => k.name === 'links'), { name: 'links', count: null, bytes: null, exact: false, state: 'unread' })
    assert.equal(broken.timeoutMs, SUMMARY_TIMEOUT_MS)

    // An agent that cannot be asked for within the bound: each of its kinds was not read in time. One that refuses: not for time.
    const stuck = await rig({ summaryTimeoutMs: 40, readers: { running: () => new Promise(() => {}) } }).data.summary(ada, {})
    assert.deepEqual(stuck.kinds.slice(8).map((k) => [k.state, k.why, k.waitMs]), Array(5).fill(['unread', 'time', 40]))
    const refused = await rig({ readers: { running: async () => { throw new Error('no agent') } } }).data.summary(ada, {})
    assert.deepEqual(refused.kinds.slice(8).map((k) => [k.state, k.why]), Array(5).fill(['unread', undefined]))
    // An agent that is not running is "later", as before.
    const asleep = await rig({ readers: { running: async () => null } }).data.summary(ada, {})
    assert.deepEqual(asleep.kinds.slice(8).map((k) => [k.state, k.why]), Array(5).fill(['later', undefined]))
  } finally { release() }
})

// Round 15.
test('the summary says which bound ended each kind not read in time: the time of one question, or the time of the whole list', async () => {
  let release
  const never = new Promise((resolve) => { release = resolve })
  try {
    // The missions get no answer to their question (its own time, short); the read-only links of the gate hang until the whole list is over.
    const ask = async (route) => {
      if (route === '/api/workbench/chats') return { chats: [], tags: [] }
      if (route === '/api/workbench/bookmarks') return { bookmarks: [] }
      if (route.startsWith('/api/missions')) { await never; return {} }
      throw new Error(`${route} answered 500`)
    }
    const both = await rig({ summaryTimeoutMs: 400, lightTimeoutMs: 30, wholeTimeoutMs: 60_000, readers: { running: async () => ask, links: async () => { await never; return [] } } }).data.summary(ada, {})
    const by = Object.fromEntries(both.kinds.map((k) => [k.name, k]))
    assert.deepEqual([by.missions.why, by.missions.waitMs], ['time', 30])
    assert.deepEqual([by.links.why, by.links.waitMs], ['time', 400])
    assert.equal(both.timeoutMs, 400)
    // Nothing else carries a bound: a kind that was read, and one that failed for another reason.
    assert.deepEqual(both.kinds.filter((k) => 'waitMs' in k).map((k) => k.name).sort(), ['links', 'missions'])
    // The real bounds a person is told: 4 seconds for one question, 10 for the list.
    assert.deepEqual([LIGHT_TIMEOUT_MS, SUMMARY_TIMEOUT_MS], [4000, 10_000])
  } finally { release() }
})

// Round 14 hunt.
test('the summary with one kind given up for time beside kinds that fail for another reason: each says its own, and two pages that ask together share it', async () => {
  let release
  const never = new Promise((resolve) => { release = resolve })
  try {
    // The list of chats gets no answer (chats and drafts read it), the missions answer an error, a reader of the gate throws.
    const asked = []
    const ask = async (route) => {
      asked.push(route)
      if (route === '/api/workbench/chats') { await never; return {} }
      if (route === '/api/workbench/bookmarks') return { bookmarks: [] }
      if (route === '/api/project-memory/state') return { projects: [] }
      throw new Error(`${route} answered 500`)
    }
    const { data } = rig({ summaryTimeoutMs: 60_000, lightTimeoutMs: 60, wholeTimeoutMs: 30, readers: { running: async () => ask, links: async () => { throw new Error('disk') } } })
    const [one, two] = await Promise.all([data.summary(ada, {}), data.summary(ada, {})])
    const states = (out) => Object.fromEntries(out.kinds.filter((k) => k.state !== 'ok').map((k) => [k.name, [k.state, k.why]]))
    assert.deepEqual(states(one), { links: ['unread', undefined], chats: ['unread', 'time'], drafts: ['unread', 'time'], missions: ['unread', undefined] })
    // The second page waited for the first: the same answer, and the agent was asked each thing once.
    assert.deepEqual(two.kinds, one.kinds)
    assert.deepEqual([one.timeoutMs, two.timeoutMs], [60_000, 60_000])
    assert.deepEqual(asked.slice().sort(), ['/api/missions/state', '/api/project-memory/state', '/api/workbench/bookmarks', '/api/workbench/chats'])
    assert.ok(one.kinds.filter((k) => k.state === 'ok').every((k) => !('why' in k)))
  } finally { release() }
})

test('the summary that could not read a kind in time is not the one kept: asked again in a moment, it reads again', async () => {
  let release, slow = true
  const never = new Promise((resolve) => { release = resolve })
  try {
    const asked = []
    const ask = async (route) => {
      asked.push(route)
      if (route === '/api/missions/state') { if (slow) await never; return { missions: [{ id: 'mi1', title: 'Ship it' }], runs: [], workflows: [] } }
      if (route === '/api/workbench/chats') return { chats: [], tags: [] }
      if (route === '/api/workbench/bookmarks') return { bookmarks: [] }
      return { projects: [] }
    }
    const { data } = rig({ summaryTimeoutMs: 60_000, lightTimeoutMs: 40, readers: { running: async () => ask } })
    const missions = async () => (await data.summary(ada, {})).kinds.find((k) => k.name === 'missions')
    assert.deepEqual([(await missions()).state, (await missions()).why], ['unread', 'time'])
    // "Try again in a moment": the agent answers now, and the page that asks again is told so.
    slow = false
    const again = await missions()
    assert.deepEqual([again.state, again.count], ['ok', 1])
    // That one, with every kind read, is kept for its few seconds as before.
    const before = asked.length
    assert.equal((await missions()).count, 1)
    assert.equal(asked.length, before)
  } finally { release() }
})

// Round 15 hunt.
test('the summary with a kind ended by its question, one ended by the whole list and one that fails for another reason: a second page that asks while it is gathered is told the same bounds', async () => {
  let release
  const never = new Promise((resolve) => { release = resolve })
  try {
    const asked = []
    // The list of chats gets no answer (chats and drafts read it: the time of one question), the read-only links
    // of the gate hang (the time of the whole list), the missions answer an error (no bound: not for time).
    const ask = async (route) => {
      asked.push(route)
      if (route === '/api/workbench/chats') { await never; return {} }
      if (route === '/api/workbench/bookmarks') return { bookmarks: [] }
      if (route === '/api/project-memory/state') return { projects: [] }
      throw new Error(`${route} answered 500`)
    }
    const { data } = rig({ summaryTimeoutMs: 2500, lightTimeoutMs: 40, wholeTimeoutMs: 60_000, readers: { running: async () => ask, links: async () => { await never; return [] } } })
    const first = data.summary(ada, {})
    // The second page asks when the questions were already given up, and before the list is over.
    await new Promise((resolve) => setTimeout(resolve, 100))
    const [one, two] = await Promise.all([first, data.summary(ada, {})])
    const told = (out) => Object.fromEntries(out.kinds.filter((k) => k.state !== 'ok').map((k) => [k.name, [k.state, k.why, k.waitMs]]))
    assert.deepEqual(told(one), { links: ['unread', 'time', 2500], chats: ['unread', 'time', 40], drafts: ['unread', 'time', 40], missions: ['unread', undefined, undefined] })
    assert.deepEqual(two, one)
    assert.equal(one.timeoutMs, 2500)
    // Each thing was asked of the agent once for the two pages.
    assert.deepEqual(asked.slice().sort(), ['/api/missions/state', '/api/project-memory/state', '/api/workbench/bookmarks', '/api/workbench/chats'])
    // It is not kept (a kind was not read in time): a page that asks again reads again, and is told its own bounds.
    const again = await data.summary(ada, {})
    assert.deepEqual(told(again), told(one))
    assert.equal(asked.filter((route) => route === '/api/workbench/chats').length, 2)
  } finally { release() }
})
