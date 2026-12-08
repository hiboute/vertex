// What a person's agent may reach on the network.
//
// A person's dsh, and every command its agent runs, is a process of that person's uid (gate/users.mjs:
// 1000 for the first admin's old layout, 200001 and up for everyone else). The container sits on the
// server's internal network with the rest of the stack (on Dokploy, every other service of the
// server), so without a rule any person's command reaches all of it: databases, admin pages, other
// people's tools, the cloud's metadata address. The gate, root in the container, writes one
// iptables chain, VERTEX-PEOPLE, into the container's own network namespace:
//
//   - loopback is open (each dsh and the gate's own routes there check their own key);
//   - the internet is open;
//   - private, link-local and shared ranges (10/8, 172.16/12, 192.168/16, 169.254/16, 100.64/10,
//     fc00::/7, fe80::/10) are closed to people's uids, except the addresses of
//       VERTEX_NETWORK_ALLOW         for everyone (host names, IPs or CIDRs, comma separated),
//       VOICE_BASE_URL's host        for everyone (voice calls it straight),
//       LITELLM_BASE_URL's host      for everyone, only while the gate's model route is off,
//       VERTEX_NETWORK_ALLOW_ADMINS  and the hosts of the admin-only service URLs (users.mjs
//                                    ADMIN_ENV) for admins only.
//
// The gate's own processes and the plugins' programs (their own uids, gate/services.mjs) are not
// filtered. Host names are looked up again every minute (a container that restarts gets a new
// address) and the chain is rewritten when an address or an admin changes.
//
//   VERTEX_NETWORK_POLICY   "private" as above; "off" writes no rule; unset: "private" when the gate
//                           runs as root in a container (/.dockerenv or /run/.containerenv), else off,
//                           so a gate started on a machine of its own (a test, a developer's) never
//                           writes rules into that machine's network.
//
// Writing the chain needs iptables in the image and the NET_ADMIN capability (compose `cap_add`).
// Without them, people's agents reach the whole internal network: the gate says so in its log and
// in the self-test, and goes on.

import { execFile } from 'node:child_process'
import fs from 'node:fs'
import dns from 'node:dns/promises'
import net from 'node:net'

export const CHAIN = 'VERTEX-PEOPLE'
export const BLOCKED_V4 = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16', '100.64.0.0/10']
export const BLOCKED_V6 = ['fc00::/7', 'fe80::/10']
/** The uids of people's processes: the first admin's old layout, and everyone placed by gate/users.mjs. */
export const PEOPLE_UIDS = ['1000', '200001-4294967294']

const defaultInContainer = () => process.getuid?.() === 0 && (fs.existsSync('/.dockerenv') || fs.existsSync('/run/.containerenv'))
const list = (value) => String(value ?? '').split(',').map((s) => s.trim()).filter(Boolean)
const hostOf = (value) => { try { return new URL(value).hostname.replace(/^\[|\]$/g, '') } catch { return null } }

/**
 * The names and addresses to open, before lookup: `{everyone, admins}`, each a list of host names,
 * IPs or CIDRs.
 * @param env - the gate's environment.
 * @param options.adminEnv - the names of the admin-only variables (users.mjs ADMIN_ENV).
 * @param options.modelRoute - whether the gate's model route is on (gate/model-proxy.mjs).
 */
export function wanted(env, { adminEnv = [], modelRoute = true } = {}) {
  const everyone = [...list(env.VERTEX_NETWORK_ALLOW)]
  if (env.VOICE_BASE_URL) everyone.push(hostOf(env.VOICE_BASE_URL))
  if (!modelRoute && env.LITELLM_BASE_URL) everyone.push(hostOf(env.LITELLM_BASE_URL))
  const admins = [...list(env.VERTEX_NETWORK_ALLOW_ADMINS)]
  for (const name of adminEnv) if (/^https?:\/\//i.test(String(env[name] ?? ''))) admins.push(hostOf(env[name]))
  const clean = (xs) => [...new Set(xs.filter(Boolean))]
  return { everyone: clean(everyone), admins: clean(admins) }
}

/**
 * Host names looked up; IPs and CIDRs kept. A name that does not resolve is left out (and named in
 * `missing`): its service is down, and the next lookup opens it again.
 * @returns `{v4: [cidr], v6: [cidr], missing: [name]}`.
 */
export async function resolveAll(entries, lookup = (host) => dns.lookup(host, { all: true })) {
  const v4 = new Set(), v6 = new Set(), missing = []
  for (const entry of entries) {
    const [address, bits] = entry.split('/')
    const family = net.isIP(address)
    if (family) { (family === 4 ? v4 : v6).add(bits ? entry : `${address}/${family === 4 ? 32 : 128}`); continue }
    try {
      for (const found of await lookup(entry)) (found.family === 4 ? v4 : v6).add(`${found.address}/${found.family === 4 ? 32 : 128}`)
    } catch { missing.push(entry) }
  }
  return { v4: [...v4].sort(), v6: [...v6].sort(), missing }
}

/**
 * The iptables-restore input that replaces the chain (only that chain: `--noflush`).
 * @param family - 4 or 6.
 * @param open - `{everyone: [cidr], admins: [cidr]}` of that family.
 * @param adminUids - the uids of the admins.
 */
export function chainRules(family, open, adminUids) {
  const blocked = family === 4 ? BLOCKED_V4 : BLOCKED_V6
  const reject = family === 4 ? 'icmp-admin-prohibited' : 'icmp6-adm-prohibited'
  const lines = ['*filter', `:${CHAIN} - [0:0]`, `-A ${CHAIN} -o lo -j RETURN`]
  for (const cidr of open.everyone) lines.push(`-A ${CHAIN} -d ${cidr} -j RETURN`)
  for (const uid of adminUids) for (const cidr of open.admins) lines.push(`-A ${CHAIN} -m owner --uid-owner ${uid} -d ${cidr} -j RETURN`)
  for (const uids of PEOPLE_UIDS) for (const cidr of blocked) lines.push(`-A ${CHAIN} -m owner --uid-owner ${uids} -d ${cidr} -j REJECT --reject-with ${reject}`)
  lines.push('COMMIT', '')
  return lines.join('\n')
}

const run = (file, args, input) => new Promise((resolve, reject) => {
  const child = execFile(file, args, { timeout: 15_000 }, (error, stdout, stderr) => (error ? reject(new Error(String(stderr || error.message).trim())) : resolve(stdout)))
  if (input !== undefined) child.stdin.end(input)
})

/**
 * The policy, applied now and kept current. Resolves to `{apply(), checks(), state(), stop()}`.
 * @param options.env - the gate's environment.
 * @param options.adminEnv - users.mjs ADMIN_ENV.
 * @param options.modelRoute - whether the gate's model route is on.
 * @param options.adminUids - `() => [uid]`: the uids of the admins now.
 * @param options.exec - `(file, args, input) => Promise` (tests); `options.lookup` the same for DNS.
 */
export async function createNetworkPolicy({ env = process.env, adminEnv = [], modelRoute = true, adminUids = () => [], log = () => {}, exec = run, lookup, everyMs = 60_000, inContainer = defaultInContainer } = {}) {
  const setting = String(env.VERTEX_NETWORK_POLICY ?? '').trim()
  if (setting !== '' && setting !== 'private' && setting !== 'off') throw new Error(`VERTEX_NETWORK_POLICY is "private" or "off", not "${setting}"`)
  const outside = setting === '' && !inContainer()
  const off = setting === 'off' || outside
  let state = outside ? { state: 'off', outside: true } : off ? { state: 'off' } : { state: 'pending' }
  let applied = { 4: null, 6: null }
  let timer = null

  async function writeFamily(family, rules) {
    const [restore, tool] = family === 4 ? ['iptables-restore', 'iptables'] : ['ip6tables-restore', 'ip6tables']
    if (applied[family] === rules) return
    await exec(restore, ['-w', '--noflush'], rules)
    try { await exec(tool, ['-w', '-C', 'OUTPUT', '-j', CHAIN]) } catch { await exec(tool, ['-w', '-I', 'OUTPUT', '1', '-j', CHAIN]) }
    applied[family] = rules
  }

  // One writing at a time: the minute's lookup and a change of admins may come together.
  let queue = Promise.resolve()
  const apply = () => (queue = queue.then(applyNow, applyNow))

  async function applyNow() {
    if (off) return state
    const want = wanted(env, { adminEnv, modelRoute })
    const [everyone, admins] = await Promise.all([resolveAll(want.everyone, lookup), resolveAll(want.admins, lookup)])
    const uids = [...new Set(adminUids().map(String))].sort()
    try {
      await writeFamily(4, chainRules(4, { everyone: everyone.v4, admins: admins.v4 }, uids))
    } catch (e) {
      if (state.state !== 'failed') log(`network: people's agents can reach the whole internal network: the rules could not be written (${e.message}). Give the container the NET_ADMIN capability (cap_add) and run an image with iptables, or set VERTEX_NETWORK_POLICY=off to say it is meant.`)
      state = { state: 'failed', error: e.message }
      return state
    }
    // IPv6: only where the container has it; a missing ip6tables leaves IPv4 closed.
    let v6 = 'closed'
    try { await writeFamily(6, chainRules(6, { everyone: everyone.v6, admins: admins.v6 }, uids)) } catch (e) { v6 = `not filtered (${e.message})` }
    const missing = [...everyone.missing, ...admins.missing]
    if (state.state !== 'on') log(`network: people's agents reach the internet and loopback only${everyone.v4.length ? `, and ${everyone.v4.join(' ')}` : ''}; admins also ${admins.v4.join(' ') || 'nothing more'}; IPv6 ${v6}${missing.length ? `; not found now: ${missing.join(', ')}` : ''}`)
    state = { state: 'on', v6, missing }
    return state
  }

  if (!off) {
    await apply()
    timer = setInterval(() => { apply().catch((e) => log(`network: ${e.message}`)) }, everyMs)
    timer.unref?.()
  } else log(outside ? 'network: not root in a container, so no rule is written (VERTEX_NETWORK_POLICY=private to write them anyway)' : 'network: VERTEX_NETWORK_POLICY=off, people\'s agents reach the whole internal network')

  function checks() {
    return [{
      id: 'network', name: 'Network of people\'s agents',
      run: async () => {
        const now = off ? state : await apply()
        if (now.outside) return { state: 'off', says: 'The harness does not run as root in a container, so it writes no network rule.' }
        if (now.state === 'off') return { state: 'warn', says: 'VERTEX_NETWORK_POLICY is off: every person\'s agent can reach every service on the server\'s internal network.', todo: 'Remove VERTEX_NETWORK_POLICY=off unless the server has one person only.' }
        if (now.state === 'failed') return { state: 'fail', says: 'People\'s agents can reach every service on the server\'s internal network: the network rules could not be written.', todo: 'Add `cap_add: [NET_ADMIN]` to the harness service in compose.yaml and restart it.' }
        return { state: now.missing?.length ? 'warn' : 'ok', says: `People's agents reach the internet and loopback only, plus what the settings open.${now.missing?.length ? ` Not found now: ${now.missing.join(', ')}.` : ''}`, ...(now.missing?.length ? { todo: 'Check that those services run, or remove them from the settings.' } : {}) }
      },
    }]
  }

  return { apply, checks, state: () => state, stop: () => { if (timer) clearInterval(timer) } }
}
