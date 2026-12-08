// The Spark Console, as the harness itself reads it: the client, what its two answers say of each
// Spark, and the self-test check. The scheduler, the model picker, the test set's rollback and the
// apps of admins need them (compute-queue/identity.js, gate/compute.mjs, gate/testset.mjs,
// GET /__harness/api/me `links.sparkConsole`), so they are the core's own: the gate reads the console
// with the deployment's own variables (CONSOLE_ENV, createCoreConsole) and runs no plugin code for it.
// The Sparks panel is a dsh bundle of its own (vertex-plugins plugins/sparks/spark-console), which
// talks to the console from each admin's dsh with its own settings.
//
// createConsoleSource also serves the "console" kind of a declared `vertex` block
// (gate/declared-gate.mjs), which the gate no longer reads a console from (gate.mjs).

/** Jobs shown: every running one, then the newest finished ones up to this many. */
const RECENT_JOBS = 6

/** The console client: base URL, token, optional Access service token. It reads no variable by itself. */
export function createConsole({
  base = '',
  token = '',
  accessId = '',
  accessSecret = '',
  fetchImpl = globalThis.fetch,
} = {}) {
  const root = base.replace(/\/+$/, '')
  const headers = (extra = {}) => {
    const h = { accept: 'application/json', 'user-agent': 'deepseek-harness-spark-console/1', ...extra }
    if (token) h.authorization = `Bearer ${token}`
    if (accessId && accessSecret) {
      h['cf-access-client-id'] = accessId
      h['cf-access-client-secret'] = accessSecret
    }
    return h
  }
  const read = async (response, path) => {
    const text = await response.text()
    let data
    try {
      data = JSON.parse(text)
    } catch {
      // Cloudflare Access answers a sign-in page (HTML) when the route is not admitted.
      const hint = /cloudflareaccess|<html/i.test(text) ? ': Cloudflare Access did not let the harness through' : ''
      throw new Error(`The Spark Console answered ${response.status} on ${path}${hint}.`)
    }
    return data
  }
  return {
    canAct: token !== '',
    async get(path) {
      const response = await fetchImpl(`${root}${path}`, { headers: headers(), redirect: 'manual', signal: AbortSignal.timeout(15_000) })
      const data = await read(response, path)
      if (!response.ok) throw new Error(data?.error ?? `The Spark Console answered ${response.status} on ${path}.`)
      return data
    },
    async post(body) {
      const response = await fetchImpl(`${root}/api/control`, {
        method: 'POST',
        headers: headers({ 'content-type': 'application/json' }),
        body: JSON.stringify(body),
        redirect: 'manual',
        signal: AbortSignal.timeout(60_000),
      })
      return { status: response.status, data: await read(response, '/api/control') }
    },
  }
}

/**
 * Both console answers, reduced to what the panel shows.
 * @param cluster - GET /api/cluster
 * @param control - GET /api/control
 */
export function summarize(cluster, control) {
  const names = Array.isArray(control?.nodes) && control.nodes.length > 0
    ? control.nodes
    : (cluster?.nodes ?? []).map((n) => n.node)
  const samples = new Map((cluster?.nodes ?? []).map((n) => [n.node, n]))
  const slots = control?.slots ?? {}
  const routes = Array.isArray(control?.routes?.routes) ? control.routes.routes : []
  const jobs = (Array.isArray(control?.jobs) ? control.jobs : []).map(slimJob)
  const running = jobs.filter((j) => j.state === 'running' || j.state === 'queued')
  const recent = jobs.filter((j) => !running.includes(j)).slice(0, Math.max(0, RECENT_JOBS - running.length))

  const sparks = names.map((name) => {
    const s = samples.get(name) ?? {}
    const slot = slotFor(slots, name)
    const engines = (s.vllm ?? []).filter((v) => v?.up)
    const engine = engines[0] ?? null
    const loading = (s.containers ?? []).map((c) => c?.engine?.load).find((l) => l && l.label) ?? null
    const mem = s.memory ?? {}
    return {
      name,
      ok: s.ok !== false && samples.has(name),
      controller: s.controller === true,
      memory: { used: mem.used_bytes ?? null, total: mem.total_bytes ?? null, swap: mem.swap_used_bytes ?? 0 },
      gpu: { util: s.gpu?.util_pct ?? null, temp: s.gpu?.temp_c ?? null, power: s.gpu?.power_w ?? null },
      link: s.interconnect ? { state: s.interconnect.state, rx: s.interconnect.rx_bps ?? 0, tx: s.interconnect.tx_bps ?? 0 } : null,
      slot: slot === null ? null : {
        id: slot.id ?? null,
        kind: slot.kind ?? null,
        repo: slot.repo ?? null,
        label: slot.label ?? slot.id ?? '',
        nodes: slot.nodes ?? [name],
        started: slot.started ?? null,
        shared: (slot.nodes ?? [name]).length > 1,
        // The recipe's tags (`vision`, ...) when the slot runs a known recipe.
        tags: Array.isArray(slot.tags) ? slot.tags : recipeFor(control?.presets, slot, routes.filter((r) => r.node === name).map((r) => r.name))?.tags ?? null,
        // The LoRAs the recipe's engine serves beside its model (presets.json
        // `adapters`): `model` is their LiteLLM model, `name` what people read.
        adapters: adaptersOf(recipeFor(control?.presets, slot, routes.filter((r) => r.node === name).map((r) => r.name))),
      },
      routes: routes.filter((r) => r.node === name).map((r) => r.name),
      engine: engine === null ? null : {
        model: (engine.models ?? []).map((m) => m.id).find((id) => !['spark', 'jev'].includes(id)) ?? engine.models?.[0]?.id ?? null,
        context: Math.max(0, ...(engine.models ?? []).map((m) => m.max_model_len ?? 0)) || null,
        genRate: round(engine.gen_tokens_per_s),
        promptRate: round(engine.prompt_tokens_per_s),
        running: engine.requests_running ?? 0,
        waiting: engine.requests_waiting ?? 0,
        kv: engine.kv_cache_pct ?? null,
      },
      loading: loading === null || engine !== null ? null : { label: loading.label, progress: loading.progress ?? null },
      busy: (control?.busy_nodes ?? []).includes(name),
      // A load, a stop or a recipe change running on this Spark (the console drains it first).
      switching: running.filter((j) => j.state === 'running' && ['preset', 'launch', 'stop'].includes(j.kind) && j.nodes.includes(name)).map((j) => ({ title: j.title, phase: j.phase }))[0] ?? null,
    }
  })

  const presets = (Array.isArray(control?.presets) ? control.presets : [])
    .filter((p) => !p.hidden && p.kind !== 'service')
    .map((p) => ({
      id: p.id,
      label: p.label,
      nodes: p.nodes ?? [],
      runsOn: p.runs_on ?? p.nodes ?? [],
      both: (p.nodes ?? []).length > 1,
      tags: p.tags ?? [],
      route: p.route ?? null,
      available: p.available !== false,
    }))

  const models = (Array.isArray(control?.library) ? control.library : [])
    .filter((m) => m.on && Object.values(m.on).some((o) => o && !o.partial))
    .map((m) => ({
      id: m.id,
      name: m.name,
      quant: m.quant ?? m.format ?? null,
      size: m.size ?? null,
      on: Object.entries(m.on).filter(([, o]) => o && !o.partial).map(([n]) => n),
    }))

  return {
    ts: cluster?.ts ?? Date.now() / 1000,
    head: control?.head ?? names[0] ?? null,
    busy: control?.busy === true,
    routeNames: routes.map((r) => r.name),
    sparks,
    jobs: [...running, ...recent],
    presets,
    models,
  }
}

/**
 * The recipe a slot runs. By id first (a slot started from a preset carries
 * its id); otherwise the one recipe with the slot's label, or the one recipe
 * on the same Sparks that answers on a route this Spark serves. A slot whose
 * id is not a preset id (a launch, a renamed recipe) would otherwise lose the
 * recipe's tags, and with them its `vision`.
 */
function recipeFor(presets, slot, routes) {
  const list = (Array.isArray(presets) ? presets : []).filter((p) => p && p.kind !== 'service')
  const byId = list.find((p) => p.id === slot.id)
  if (byId) return byId
  const one = (found) => (found.length === 1 ? found[0] : null)
  if (slot.label) {
    const byLabel = one(list.filter((p) => p.label === slot.label))
    if (byLabel) return byLabel
  }
  const nodes = [...(slot.nodes ?? [])].sort().join(',')
  return one(list.filter((p) => p.route && routes.includes(p.route) && [...(p.nodes ?? [])].sort().join(',') === nodes))
}

/** A recipe's adapters, cleaned: `{model, name}` each, none when unknown. */
function adaptersOf(recipe) {
  const list = Array.isArray(recipe?.adapters) ? recipe.adapters : []
  return list
    .filter((a) => a && typeof a.model === 'string' && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(a.model))
    .map((a) => ({ model: a.model, name: typeof a.name === 'string' && a.name ? a.name.slice(0, 80) : a.model }))
}

/** serving.json slots are keyed by the head Spark; a two-Spark model sits on both. */
function slotFor(slots, name) {
  if (slots[name]) return slots[name]
  return Object.values(slots).find((s) => Array.isArray(s?.nodes) && s.nodes.includes(name)) ?? null
}

function slimJob(j) {
  return {
    id: j.id,
    kind: j.kind,
    title: j.title,
    nodes: j.nodes ?? [],
    state: j.state,
    phase: j.phase ?? null,
    detail: j.detail ?? '',
    progress: typeof j.progress === 'number' ? j.progress : null,
    started: j.started ?? null,
    finished: j.finished ?? null,
    cancellable: j.cancellable === true,
    tail: Array.isArray(j.log) ? j.log.slice(-3) : [],
  }
}

function round(n) {
  return typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 10) / 10 : null
}

/**
 * The self-test check of the console. `client()` is the console client, or null when it is not
 * set up. `names`: the variables to name in a sentence (`url`, and `token`, `accessId`,
 * `accessSecret` when the deployment has them). `off()`: a sentence when the check cannot run for
 * another reason than a missing address, or null.
 */
export function consoleCheck(client, { id = 'sparks', names = {}, now = Date.now, off = () => null } = {}) {
  const url = names.url ?? 'SPARK_CONSOLE_URL'
  return {
    id, name: 'Sparks panel (Spark Console)',
    run: async () => {
      const why = off()
      if (why) return { state: 'off', says: why }
      const c = client()
      if (!c) return { state: 'off', says: 'The Sparks panel is not set up, so nobody sees it.', todo: `To turn it on, set ${url} (and its token) in the server environment (.env).` }
      const started = now()
      const cluster = await c.get('/api/cluster')
      const nodes = Array.isArray(cluster?.nodes) ? cluster.nodes : []
      const down = nodes.filter((n) => n?.ok === false).map((n) => String(n.node ?? '?').slice(0, 40))
      if (!nodes.length) return { state: 'warn', says: `The Spark Console answers (${now() - started} ms) but lists no Spark.`, todo: 'Open the Spark Console itself and check that both Sparks report to it.' }
      if (down.length) return { state: 'warn', says: `The Spark Console answers, but ${down.join(' and ')} ${down.length === 1 ? 'does' : 'do'} not report.`, todo: 'Check that this Spark is powered and on the network.' }
      return { state: c.canAct ? 'ok' : 'warn', says: `The Spark Console answers (${now() - started} ms) with ${nodes.length} Spark${nodes.length === 1 ? '' : 's'}.${c.canAct ? '' : ' The harness can read it but not switch models.'}`, ...(c.canAct || !names.token ? {} : { todo: `To switch models from the harness, set ${names.token} in the server environment (.env).` }) }
    },
    failed: () => ({ todo: `Check that the Spark Console is reachable from the server${names.accessId && names.accessSecret ? `, and its access values (${names.accessId} and ${names.accessSecret})` : ''}.` }),
  }
}

/**
 * What the harness asks of one console: `console()` (the client, or null while no address is set),
 * `serving` (`{read()}`: both answers, as the Sparks panel reads them) and `checks`. `values()`
 * gives `{base, token, accessId, accessSecret}` as they are now.
 */
export function createConsoleSource({ values, id = 'sparks', names = {}, now = Date.now, off = () => null, fetchImpl = undefined } = {}) {
  const client = () => {
    const v = values()
    return v.base ? createConsole({ base: v.base, token: v.token ?? '', accessId: v.accessId ?? '', accessSecret: v.accessSecret ?? '', ...(fetchImpl ? { fetchImpl } : {}) }) : null
  }
  return {
    console: client,
    serving: {
      async read() {
        const c = client()
        if (!c) return null
        const [cluster, control] = await Promise.all([c.get('/api/cluster'), c.get('/api/control')])
        return summarize(cluster, control)
      },
    },
    checks: [consoleCheck(client, { id, names, now, off })],
  }
}

/** The id of the self-test check of the Spark Console, the harness's own (a plugin's check with it is left out, gate.mjs). */
export const CORE_CHECK_ID = 'sparks'

/** The deployment variables the harness reads the Spark Console with (docs/server/configuration.md). */
export const CONSOLE_ENV = Object.freeze({
  url: 'SPARK_CONSOLE_URL',
  token: 'SPARK_CONSOLE_TOKEN',
  accessId: 'SPARK_CONSOLE_ACCESS_ID',
  accessSecret: 'SPARK_CONSOLE_ACCESS_SECRET',
})

/** An http or https address, trimmed, or null. */
const httpUrl = (value) => (typeof value === 'string' && /^https?:\/\//.test(value.trim()) ? value.trim() : null)

/**
 * The Spark Console of the deployment, read by the harness itself with CONSOLE_ENV from `env`, read
 * at each call. `console()` and `serving()` are null while SPARK_CONSOLE_URL is not set, so
 * everything that asks says "unavailable" as without a console. `checks()` is the self-test's
 * check (id `sparks`, CORE_CHECK_ID), listed only while SPARK_CONSOLE_URL is set: a deployment
 * without Sparks is not told about them. `secrets` are the variables never shown in a self-test
 * sentence; `link(me)` the address
 * the apps of admins open themselves, null for anyone else or without an http(s) address.
 */
export function createCoreConsole({ env = process.env, now = Date.now, fetchImpl = undefined } = {}) {
  const base = () => String(env[CONSOLE_ENV.url] ?? '').trim()
  const source = createConsoleSource({
    id: CORE_CHECK_ID,
    values: () => ({ base: base(), token: env[CONSOLE_ENV.token] ?? '', accessId: env[CONSOLE_ENV.accessId] ?? '', accessSecret: env[CONSOLE_ENV.accessSecret] ?? '' }),
    names: CONSOLE_ENV, now, fetchImpl,
  })
  return {
    console: source.console,
    serving: () => (base() ? source.serving : null),
    checks: () => (base() ? source.checks : []),
    secrets: [CONSOLE_ENV.token, CONSOLE_ENV.accessId, CONSOLE_ENV.accessSecret],
    link: (me) => (me?.role === 'admin' ? httpUrl(env[CONSOLE_ENV.url]) : null),
  }
}
