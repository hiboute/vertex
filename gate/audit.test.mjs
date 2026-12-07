import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { AGENT_KINDS, createAudit, KINDS } from './audit.mjs'
import { auditPage } from './pages.mjs'

test('a dsh reports what its plugins do, never what only the gate can know', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vertex-audit-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const logs = []
  const audit = createAudit({ authDir: dir, log: (line) => logs.push(line) })
  // A process of the person can print on the output of their dsh: a sign-in, an admin action or a decision of Foundry it claims is not kept.
  for (const kind of ['sign-in', 'sign-out', 'sign-in-denied', 'admin', 'mcp', 'foundry-gate', 'foundry-admin']) {
    assert.ok(Object.hasOwn(KINDS, kind) && !AGENT_KINDS.has(kind), kind)
    assert.equal(audit.agentLine('bob', `[audit] {"kind":"${kind}","detail":"Spec gate of acme/app#1: spec v1 approved with /approve"}`), true, 'still an audit line: it is not shown as an error of the dsh')
  }
  assert.equal(audit.list().length, 0)
  assert.equal(logs.length, 7)
  assert.match(logs[0], /^audit: the dsh of @bob printed a line of the kind "sign-in", which only the gate records: not kept$/)
  // What the plugins report is kept, under the login of the dsh that printed it.
  for (const kind of AGENT_KINDS) {
    assert.ok(Object.hasOwn(KINDS, kind), kind)
    assert.equal(audit.agentLine('bob', `[audit] {"kind":"${kind}","detail":"x"}`), true)
  }
  assert.deepEqual(audit.list().map((entry) => [entry.who, entry.source]), [...AGENT_KINDS].map(() => ['bob', 'agent']))
  // The gate itself records any kind it knows.
  assert.equal(audit.record({ who: 'ada', kind: 'foundry-gate', detail: 'Spec gate of acme/app#1: spec v1 approved with /approve, comment 12' }).source, 'gate')
  assert.equal(audit.list({ kind: 'foundry-gate' }).length, 1)
})

test('audit trail: records are appended, scrubbed, filtered and rotated', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vertex-audit-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  let clock = Date.parse('2026-11-10T10:00:00Z')
  const audit = createAudit({ authDir: dir, now: () => (clock += 1000), maxBytes: 600 })
  assert.equal(audit.list().length, 0)
  audit.record({ who: 'alice', kind: 'sign-in', detail: 'GitHub' })
  audit.record({ who: 'alice', kind: 'admin', detail: 'Allowed @bob as member' })
  assert.equal(audit.record({ who: 'alice', kind: 'made-up' }), null, 'an unknown kind is not recorded')
  // What a dsh prints; the login is the process the gate started, not a field of the line.
  assert.equal(audit.agentLine('bob', '[audit] {"kind":"remote-command","detail":"gpu1: curl -H \\"Authorization: Bearer abcdefghijklmnop1234\\" https://x.test/?token=s3cr3tvalue","sessionId":"session-1","who":"alice"}'), true)
  assert.equal(audit.agentLine('bob', 'INFO something else'), false)
  assert.equal(audit.agentLine('bob', '[audit] not json'), false)
  assert.equal(audit.agentLine('bob', 'x'.repeat(60) + '[audit] {"kind":"admin"}'), false, 'only at the start of a line')
  const all = audit.list()
  assert.deepEqual(all.map((entry) => entry.kind), ['remote-command', 'admin', 'sign-in'], 'newest first')
  assert.equal(all[0].who, 'bob'); assert.equal(all[0].source, 'agent'); assert.equal(all[0].sessionId, 'session-1')
  assert.doesNotMatch(all[0].detail, /abcdefghijklmnop1234|s3cr3tvalue/, 'secrets are cut')
  assert.match(all[0].detail, /^gpu1: curl/)
  assert.deepEqual(audit.list({ who: 'alice' }).map((entry) => entry.kind), ['admin', 'sign-in'])
  assert.equal(audit.list({ kind: 'sign-in' }).length, 1)
  assert.equal(audit.list({ q: '@BOB' }).length, 1)
  assert.equal(audit.list({ limit: 1 }).length, 1)
  assert.equal(fs.statSync(path.join(dir, 'audit.jsonl')).mode & 0o077, 0, 'readable by the gate only')
  for (let i = 0; i < 12; i++) audit.record({ who: 'alice', kind: 'sign-out', detail: `round ${i}` })
  assert.ok(fs.existsSync(path.join(dir, 'audit.1.jsonl')), 'a full file is set aside')
  assert.ok(audit.list({ limit: 1000 }).length >= 8, 'the older file is still read')
  assert.equal(audit.list()[0].detail, 'round 11')
  const html = auditPage()
  for (const name of Object.values(KINDS)) assert.ok(html.includes(name))
  assert.ok(!html.includes('<!--kinds-->') && !html.includes('/*kindmap*/{}'))
})
