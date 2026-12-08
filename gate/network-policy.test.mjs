// What people's agents may reach (gate/network-policy.mjs): the rules written, what opens what, and
// what the gate says when it cannot write them.
import assert from 'node:assert/strict'
import test from 'node:test'

import { chainRules, createNetworkPolicy, resolveAll, wanted } from './network-policy.mjs'

const lookup = async (host) => {
  const known = { litellm: [{ address: '10.0.0.7', family: 4 }], coder: [{ address: '10.0.0.60', family: 4 }, { address: 'fd00::60', family: 6 }], voice: [{ address: '10.0.0.9', family: 4 }] }
  if (!known[host]) throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' })
  return known[host]
}

test('what is opened, for whom', () => {
  const env = { LITELLM_BASE_URL: 'http://litellm:4000/v1', VOICE_BASE_URL: 'http://voice:8000', CODER_URL: 'http://coder:7080', STEEL_API_URL: 'not a url', VERTEX_NETWORK_ALLOW: '192.168.1.0/24, gitea', VERTEX_NETWORK_ALLOW_ADMINS: '10.9.9.9' }
  assert.deepEqual(wanted(env, { adminEnv: ['CODER_URL', 'STEEL_API_URL', 'NOD_URL'], modelRoute: true }), { everyone: ['192.168.1.0/24', 'gitea', 'voice'], admins: ['10.9.9.9', 'coder'] })
  // Without the gate's model route, every dsh calls LiteLLM itself.
  assert.ok(wanted(env, { modelRoute: false }).everyone.includes('litellm'))
})

test('names looked up, addresses kept, a name that is down left out', async () => {
  assert.deepEqual(await resolveAll(['coder', '10.2.0.0/16', '1.2.3.4', 'gone'], lookup), { v4: ['1.2.3.4/32', '10.0.0.60/32', '10.2.0.0/16'], v6: ['fd00::60/128'], missing: ['gone'] })
})

test('the chain: loopback and the opened addresses first, then private ranges closed to people', () => {
  const rules = chainRules(4, { everyone: ['10.0.0.9/32'], admins: ['10.0.0.60/32'] }, ['200001'])
  assert.equal(rules, [
    '*filter',
    ':VERTEX-PEOPLE - [0:0]',
    '-A VERTEX-PEOPLE -o lo -j RETURN',
    '-A VERTEX-PEOPLE -d 10.0.0.9/32 -j RETURN',
    '-A VERTEX-PEOPLE -m owner --uid-owner 200001 -d 10.0.0.60/32 -j RETURN',
    ...['1000', '200001-4294967294'].flatMap((uids) => ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16', '100.64.0.0/10'].map((cidr) => `-A VERTEX-PEOPLE -m owner --uid-owner ${uids} -d ${cidr} -j REJECT --reject-with icmp-admin-prohibited`)),
    'COMMIT', '',
  ].join('\n'))
  assert.match(chainRules(6, { everyone: [], admins: [] }, []), /-d fc00::\/7 -j REJECT --reject-with icmp6-adm-prohibited/)
})

test('applied once per change, the jump added once, admins followed', async () => {
  const calls = []
  const jumps = new Set()
  const exec = async (file, args, input) => {
    calls.push([file, args.join(' '), input])
    if (args.includes('-C')) { if (!jumps.has(file)) throw new Error('no rule'); return '' }
    if (args.includes('-I')) jumps.add(file)
    return ''
  }
  let admins = []
  const policy = await createNetworkPolicy({ env: { CODER_URL: 'http://coder:7080' }, adminEnv: ['CODER_URL'], adminUids: () => admins, exec, lookup, everyMs: 1e9, inContainer: () => true })
  const v4 = calls.filter(([file]) => file === 'iptables-restore')
  assert.equal(v4.length, 1)
  assert.doesNotMatch(v4[0][2], /10\.0\.0\.60/)
  assert.ok(calls.some(([file, args]) => file === 'iptables' && args === '-w -I OUTPUT 1 -j VERTEX-PEOPLE'))
  assert.equal(policy.state().state, 'on')
  await policy.apply()
  assert.equal(calls.filter(([file]) => file === 'iptables-restore').length, 1)
  admins = [200001]
  await policy.apply()
  const last = calls.filter(([file]) => file === 'iptables-restore').at(-1)[2]
  assert.match(last, /--uid-owner 200001 -d 10\.0\.0\.60\/32 -j RETURN/)
  assert.equal(calls.filter(([, args]) => args.includes('-I OUTPUT')).length, 2) // IPv4 and IPv6, once each
  const [check] = policy.checks()
  assert.equal((await check.run()).state, 'ok')
  policy.stop()
})

test('without NET_ADMIN: said in the log and failed in the self-test, never thrown', async () => {
  const lines = []
  const policy = await createNetworkPolicy({ env: { VERTEX_NETWORK_POLICY: 'private' }, exec: async () => { throw new Error('Permission denied (you must be root)') }, lookup, log: (line) => lines.push(line), everyMs: 1e9, inContainer: () => false })
  assert.equal(policy.state().state, 'failed')
  assert.match(lines.join('\n'), /reach the whole internal network.*NET_ADMIN/)
  const result = await policy.checks()[0].run()
  assert.equal(result.state, 'fail')
  assert.match(result.todo, /NET_ADMIN/)
  policy.stop()
})

test('off: no rule written, and the self-test warns', async () => {
  const policy = await createNetworkPolicy({ env: { VERTEX_NETWORK_POLICY: 'off' }, exec: async () => assert.fail('nothing is written'), lookup })
  assert.equal((await policy.checks()[0].run()).state, 'warn')
})

test('unset: rules only as root in a container; a bad value fails at start', async () => {
  const never = async () => assert.fail('nothing is written outside a container')
  const outside = await createNetworkPolicy({ env: {}, exec: never, lookup, inContainer: () => false })
  assert.equal(outside.state().state, 'off')
  assert.equal((await outside.checks()[0].run()).state, 'off')
  await assert.rejects(createNetworkPolicy({ env: { VERTEX_NETWORK_POLICY: 'closed' }, exec: never, lookup }), /"private" or "off"/)
})
