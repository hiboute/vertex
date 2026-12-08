// Keeps the harness's context window for the LiteLLM models equal to what
// LiteLLM reports, so the composer's "of context used" gauge and dsh's
// overflow and compaction logic follow the model the Spark Console loaded.
//
// dsh only knows a model's contextWindow from its profile patch
// ($DSH_HOME/profiles/web/cordis.patch.yml, the file Settings -> Models
// writes). LiteLLM's spark_model.py keeps `spark`'s max_input_tokens equal to
// the engine's served context (the gateway's config), and LiteLLM's own /v1/models
// lists it for any key. So every CONTEXT_SYNC_SECONDS this reads that listing
// and, for each model of the `litellm` provider whose baseURL is LiteLLM's, writes
// max_input_tokens into contextWindow and max_output_tokens into maxTokens
// (LiteLLM lowers that one when a small context is loaded). dsh watches the patch file and applies the change live: no restart,
// open sessions included.
//
// - Only those two fields of those models change; the rest of the file
//   (comments, other providers, what the Settings page wrote) stays as is.
// - Nothing is written when the values already match, when LiteLLM is
//   unreachable, or when it lists no size for the model.
// - CONTEXT_WINDOW_CAP (tokens; install/compose.yaml sets 0, no cap) caps what is written: dsh
//   compacts at about min(80%, window - output - 64K) of the window it knows,
//   so following a 524K Spark straight would let a conversation reach ~420K
//   before compacting. Every turn re-sends the whole conversation, and after a
//   prompt-cache drop the Spark reads it again from scratch at about 1.8k
//   tokens/s: ~165K (the trigger at the cap) is a minute and a half, 420K is
//   four minutes. The cap keeps the trigger at ~165K; a smaller loaded context
//   still wins. 0 turns the cap off.
// - Providers still on LiteLLM's public URL (LITELLM_PUBLIC_BASE_URL, the
//   seed before the harness talked to LiteLLM over the internal network) are moved to
//   LITELLM_BASE_URL: through Cloudflare, a request whose first token takes
//   more than 120 s (a long prompt read from scratch) ends in a 524.
// - STREAM_IDLE_TIMEOUT_MS (e.g. 1800000 to match a LiteLLM gateway's
//   stream_timeout) is the least streamIdleTimeoutMs and timeoutMs each of
//   those providers gets. dsh's own default is 300 s of silence, and LiteLLM sends nothing
//   while the Spark reads a long prompt or queues it behind other requests
//   (several sub-agents at once): past 5 min dsh gave up with "pi-ai stream
//   idle timeout after 300000ms" and sent the whole prompt again. A larger
//   value set in Settings stays; 0 turns this off.
// - The model picker says what is loaded. The gate reads the Spark Console
//   (compute-queue/identity.js) and answers `serving` on the person's
//   scheduling endpoint (VERTEX_COMPUTE_URL): per Spark, the routes it serves,
//   the recipe's label, and whether the recipe takes images. A model whose id
//   is a served route is named after the recipe and its Spark, and its `input`
//   follows the recipe (text only for a model without vision, so the composer
//   refuses an image instead of the provider failing; text and image when the
//   recipe is unknown, so a stale text-only entry never outlives its recipe). A second route LiteLLM
//   lists for this key (two models at once) is added to the provider while it
//   is served, and removed after; the ids added are remembered beside the
//   patch (context-sync.json), never guessed. A recipe's adapters (LoRAs its
//   engine serves beside the model, `serving[].adapters`) are added the same
//   way, named after the recipe plus the adapter, while the recipe is loaded
//   and the key may call them: the Adapter chip (vertex-plugins) switches a
//   chat between the two. Nothing changes while the console cannot be read.
// - Only the standard provider `litellm` (the DGX Spark, seeded by
//   profile-setup.sh) is kept. Providers a person adds in Settings -> Models
//   are theirs: never resized, renamed or removed, even on the same gateway.
// - The model route (gate/model-proxy.mjs): every provider row, the person's own included, whose
//   apiKeyEnv is a key the gate replaced by a route token (VERTEX_MODEL_ROUTE_KEYS) and whose
//   baseURL is one of LiteLLM's own addresses (LITELLM_PUBLIC_BASE_URL) moves to the route
//   (LITELLM_BASE_URL): with the token that row works nowhere else. This runs also when
//   CONTEXT_SYNC_SECONDS=0, and also while LiteLLM cannot be read.
// - CONTEXT_SYNC_SECONDS=0 turns the rest off.
//
// gate.mjs runs this file once per person, as that person, so it writes their
// own profile ($DSH_HOME of that process). Uses the `yaml` package that dsh itself ships, so the
// image needs no extra dependency.

import { readFile, rename, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const env = process.env
const log = (...a) => console.log(new Date().toISOString(), 'context-sync:', ...a)

/**
 * Load dsh's own copy of `yaml` (comment-preserving documents), from the
 * node_modules folder that holds dsh: DSH_NODE_MODULES (set by the image,
 * whether dsh came from npm or from the fork's tarballs), else `npm root -g`.
 */
function loadYaml() {
  const root = env.DSH_NODE_MODULES || execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim()
  const req = createRequire(path.join(root, '@deepseek-ai/dsh/package.json'))
  return req('yaml')
}

const trimSlash = (s) => String(s || '').replace(/\/+$/, '')
const positive = (v) => (Number.isInteger(v) && v > 0 ? v : Number.isFinite(v) && v > 0 ? Math.floor(v) : undefined)

/**
 * Apply LiteLLM's sizes to a parsed patch document.
 * @param doc - yaml Document of cordis.patch.yml.
 * @param baseURL - LiteLLM's OpenAI base URL, as providers name it.
 * @param sizes - Map of model id to { contextWindow, maxOutput? }.
 * @returns a list of "provider/model: old -> new" changes (empty if none).
 */
export function applySizes(doc, baseURL, sizes, { cap = 0, legacyBaseURLs = [], streamIdleTimeoutMs = 0 } = {}) {
  const changes = []
  const items = doc.contents?.items ?? []
  const legacy = new Set(legacyBaseURLs.filter(Boolean).map(trimSlash))
  legacy.delete(trimSlash(baseURL))
  for (const item of items) {
    if (item.get?.('id') !== 'llm-pi-ai') continue
    const providers = item.getIn?.(['config', 'providers'])
    for (const pair of providers?.items ?? []) {
      const name = String(pair.key?.value ?? pair.key)
      if (name !== STANDARD_PROVIDER) continue // a provider added by hand is theirs
      const provider = pair.value
      const current = trimSlash(provider?.get?.('baseURL'))
      if (legacy.has(current)) {
        provider.set('baseURL', baseURL)
        changes.push(`${name} baseURL ${current} -> ${baseURL}`)
      } else if (current !== trimSlash(baseURL)) continue
      // The request timeout (OpenAI SDK, 600 s by default, counted until the
      // response headers) gets the same floor: LiteLLM sends its headers
      // with the first token.
      for (const key of ['streamIdleTimeoutMs', 'timeoutMs']) {
        const current = provider.get(key)
        if (streamIdleTimeoutMs > 0 && !(Number.isFinite(current) && current >= streamIdleTimeoutMs)) {
          provider.set(key, streamIdleTimeoutMs)
          changes.push(`${name} ${key} ${current} -> ${streamIdleTimeoutMs}`)
        }
      }
      for (const model of provider.get('models')?.items ?? []) {
        const id = model.get?.('id')
        const size = sizes.get(id)
        if (!size?.contextWindow) continue
        const contextWindow = cap > 0 ? Math.min(size.contextWindow, cap) : size.contextWindow
        const oldCtx = model.get('contextWindow')
        if (oldCtx !== contextWindow) {
          model.set('contextWindow', contextWindow)
          changes.push(`${name}/${id} contextWindow ${oldCtx} -> ${contextWindow}` + (contextWindow < size.contextWindow ? ` (served ${size.contextWindow})` : ''))
        }
        const oldMax = model.get('maxTokens')
        const newMax = Math.min(size.maxOutput ?? (Number.isInteger(oldMax) ? oldMax : Infinity), contextWindow)
        if (Number.isFinite(newMax) && oldMax !== newMax) {
          model.set('maxTokens', newMax)
          changes.push(`${name}/${id} maxTokens ${oldMax} -> ${newMax}`)
        }
      }
    }
  }
  return changes
}

/** How a served model is named in the picker; an adapter adds its own name. */
export function servedName(spark, adapter = null) {
  const model = spark.label || String(spark.model || '').split('/').pop() || 'model'
  return adapter ? `${model} + ${adapter.name || adapter.model} · ${spark.name}` : `${model} · ${spark.name}`
}

/**
 * Make the LiteLLM provider's models say what the Sparks serve.
 * @param doc - yaml Document of cordis.patch.yml.
 * @param baseURL - LiteLLM's OpenAI base URL, as providers name it.
 * @param serving - the gate's `serving` answer; empty when the console is unknown.
 * @param options.sizes - Map of model id to sizes: the ids LiteLLM lists for this key.
 * @param options.added - ids this function added earlier (it alone removes them).
 * @param options.defaultModel - the route the profile was seeded with (`spark`).
 * @returns {{changes: string[], added: string[]}}
 */
export function applyServing(doc, baseURL, serving, { sizes = new Map(), added = [], defaultModel = 'spark', cap = 0 } = {}) {
  const changes = []
  const mine = new Set(added)
  if (!Array.isArray(serving) || serving.length === 0) return { changes, added: [...mine] }
  const byRoute = new Map()
  for (const spark of serving) if (spark?.model) for (const route of spark.routes ?? []) if (!byRoute.has(route)) byRoute.set(route, spark)
  // A recipe's adapters (a LoRA its engine serves beside the model, under its
  // own LiteLLM model name) are served while one of its routes is.
  const adapterOf = new Map()
  for (const spark of serving) {
    if (!spark?.model || !(spark.routes ?? []).length) continue
    for (const adapter of Array.isArray(spark.adapters) ? spark.adapters : []) {
      if (!adapter?.model || byRoute.has(adapter.model)) continue
      byRoute.set(adapter.model, spark)
      adapterOf.set(adapter.model, adapter)
    }
  }
  const loading = serving.filter((spark) => spark?.loading)
  const idle = loading.length === 1 ? `DGX Spark (loading ${loading[0].label || 'a model'})` : 'DGX Spark (nothing loaded)'
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  for (const item of doc.contents?.items ?? []) {
    if (item.get?.('id') !== 'llm-pi-ai') continue
    for (const pair of item.getIn?.(['config', 'providers'])?.items ?? []) {
      const provider = pair.value
      if (trimSlash(provider?.get?.('baseURL')) !== trimSlash(baseURL)) continue
      const name = String(pair.key?.value ?? pair.key)
      if (name !== STANDARD_PROVIDER) continue // a provider added by hand is theirs
      const models = provider.get('models')
      if (!models?.items) continue
      for (const model of [...models.items]) {
        const id = model.get?.('id')
        const spark = byRoute.get(id)
        if (!spark) {
          if (mine.has(id)) {
            models.items.splice(models.items.indexOf(model), 1)
            mine.delete(id)
            changes.push(`${name}/${id} removed (no longer served)`)
          } else if (id === defaultModel && model.get('name') !== idle) {
            changes.push(`${name}/${id} name ${model.get('name')} -> ${idle}`)
            model.set('name', idle)
          }
          continue
        }
        const wanted = servedName(spark, adapterOf.get(id))
        if (model.get('name') !== wanted) {
          changes.push(`${name}/${id} name ${model.get('name')} -> ${wanted}`)
          model.set('name', wanted)
        }
        // Unknown (the console does not say which recipe runs): the seeded
        // default, images allowed, never what an earlier text-only recipe
        // left. A text-only model then fails at the provider, which says why;
        // a vision model refused by the harness cannot be worked around.
        const input = spark.vision === false ? ['text'] : ['text', 'image']
        const current = model.get('input')?.toJSON?.() ?? model.get('input')
        if (!same(current, input)) {
          changes.push(`${name}/${id} input ${JSON.stringify(current)} -> ${JSON.stringify(input)}`)
          model.set('input', doc.createNode(input, { flow: true }))
        }
      }
      // A second route (two models at once) or an adapter, when this key may call it.
      const template = models.items.find((m) => m.get?.('id') === defaultModel) ?? models.items[0]
      for (const [route, spark] of byRoute) {
        if (!template || !sizes.has(route) || models.items.some((m) => m.get?.('id') === route)) continue
        const size = sizes.get(route)
        const contextWindow = cap > 0 ? Math.min(size.contextWindow, cap) : size.contextWindow
        const entry = { ...template.toJSON(), id: route, name: servedName(spark, adapterOf.get(route)), contextWindow }
        if (size.maxOutput) entry.maxTokens = Math.min(size.maxOutput, contextWindow)
        entry.input = spark.vision === false ? ['text'] : ['text', 'image']
        models.items.push(doc.createNode(entry))
        mine.add(route)
        changes.push(`${name}/${route} added (${entry.name})`)
      }
    }
  }
  return { changes, added: [...mine].sort() }
}

/**
 * The one provider context-sync keeps: the DGX Spark behind LiteLLM, seeded by
 * profile-setup.sh. Every other provider (one a person added in Settings ->
 * Models, even on the same gateway, and the `second` and `cloud` rows older
 * images wrote) belongs to that person and is never touched.
 */
export const STANDARD_PROVIDER = 'litellm'

/**
 * Move the provider rows whose key the gate replaced by a route token to the route.
 * @param doc - yaml Document of cordis.patch.yml.
 * @param routeURL - the route (LITELLM_BASE_URL of this process).
 * @param options - `legacyBaseURLs`: LiteLLM's own addresses; `routedKeys`: apiKeyEnv names now holding route tokens.
 * @returns a list of "provider baseURL old -> new" changes (empty if none).
 */
export function applyRoute(doc, routeURL, { legacyBaseURLs = [], routedKeys = [] } = {}) {
  const changes = []
  const legacy = new Set(legacyBaseURLs.filter(Boolean).map(trimSlash))
  legacy.delete(trimSlash(routeURL))
  const keys = new Set(routedKeys.filter(Boolean))
  if (!routeURL || legacy.size === 0 || keys.size === 0) return changes
  for (const item of doc.contents?.items ?? []) {
    if (item.get?.('id') !== 'llm-pi-ai') continue
    for (const pair of item.getIn?.(['config', 'providers'])?.items ?? []) {
      const provider = pair.value
      if (!keys.has(String(provider?.get?.('apiKeyEnv') ?? ''))) continue
      const current = trimSlash(provider.get('baseURL'))
      if (!legacy.has(current)) continue
      provider.set('baseURL', routeURL)
      changes.push(`${String(pair.key?.value ?? pair.key)} baseURL ${current} -> ${routeURL}`)
    }
  }
  return changes
}

/** The gate's view of what each Spark serves; null when it cannot be asked. */
export async function readServing(url, token) {
  if (!url || !token) return null
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'serving' }),
      signal: AbortSignal.timeout(8_000),
    })
    if (!res.ok) return null
    const serving = (await res.json())?.serving
    return Array.isArray(serving) ? serving : null
  } catch {
    return null
  }
}

/** Read LiteLLM's /models listing into a Map of id -> sizes. */
export function readSizes(body) {
  const sizes = new Map()
  for (const m of body?.data ?? []) {
    const contextWindow = positive(m?.max_input_tokens)
    if (m?.id && contextWindow) sizes.set(m.id, { contextWindow, maxOutput: positive(m?.max_output_tokens) })
  }
  return sizes
}

async function routeOnce(YAML, file, routeURL, options) {
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch {
    return // no profile yet
  }
  const doc = YAML.parseDocument(text)
  if (doc.errors.length > 0) return // half-written by the Settings page; next round
  const changes = applyRoute(doc, routeURL, options)
  if (changes.length === 0) return
  const tmp = `${file}.context-sync.tmp`
  const mode = (await stat(file)).mode & 0o777
  await writeFile(tmp, doc.toString(), { mode })
  await rename(tmp, file)
  log(changes.join('; '))
}

async function syncOnce(YAML, file, baseURL, key, options) {
  const res = await fetch(`${trimSlash(baseURL)}/models`, {
    headers: key ? { authorization: `Bearer ${key}` } : {},
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) throw new Error(`${baseURL}/models answered ${res.status}`)
  const sizes = readSizes(await res.json())
  if (sizes.size === 0) return
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch {
    return // no profile yet: entrypoint.sh seeds it before dsh starts
  }
  const doc = YAML.parseDocument(text)
  if (doc.errors.length > 0) return // half-written by the Settings page; next round
  const changes = applySizes(doc, baseURL, sizes, options)
  // What the Sparks serve, after the sizes so that an added route has its own.
  const memo = `${path.dirname(file)}/context-sync.json`
  let added = []
  try {
    added = JSON.parse(await readFile(memo, 'utf8')).added ?? []
  } catch { /* nothing added yet */ }
  const served = applyServing(doc, baseURL, await readServing(env.VERTEX_COMPUTE_URL, env.VERTEX_COMPUTE_TOKEN), {
    sizes,
    added,
    defaultModel: env.LITELLM_MODEL || 'spark',
    cap: options.cap,
  })
  changes.push(...served.changes)
  if (JSON.stringify(served.added) !== JSON.stringify([...added].sort())) {
    await writeFile(memo, JSON.stringify({ added: served.added }) + '\n')
  }
  if (changes.length === 0) return
  const tmp = `${file}.context-sync.tmp`
  const mode = (await stat(file)).mode & 0o777
  await writeFile(tmp, doc.toString(), { mode })
  await rename(tmp, file)
  log(changes.join('; '))
}

export function startContextSync() {
  const seconds = Number(env.CONTEXT_SYNC_SECONDS ?? 30)
  const baseURL = env.LITELLM_BASE_URL
  const routedKeys = (env.VERTEX_MODEL_ROUTE_KEYS ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  const syncing = seconds > 0 && Boolean(baseURL)
  const routing = routedKeys.length > 0 && Boolean(baseURL)
  if (!syncing && !routing) return
  const file = path.join(env.DSH_HOME || '/data/dsh', 'profiles/web/cordis.patch.yml')
  let YAML
  try {
    YAML = loadYaml()
  } catch (error) {
    log('disabled, cannot load dsh\'s yaml package:', error.message)
    return
  }
  const options = {
    cap: Number(env.CONTEXT_WINDOW_CAP ?? 262144) || 0,
    legacyBaseURLs: (env.LITELLM_PUBLIC_BASE_URL ?? '').split(',').filter(Boolean),
    streamIdleTimeoutMs: Number(env.STREAM_IDLE_TIMEOUT_MS ?? 1_800_000) || 0,
    routedKeys,
  }
  let lastError = ''
  const tick = async () => {
    try {
      if (routing) await routeOnce(YAML, file, baseURL, options)
      if (syncing) await syncOnce(YAML, file, baseURL, env.LITELLM_API_KEY, options)
      lastError = ''
    } catch (error) {
      if (error.message !== lastError) log('skipped:', error.message)
      lastError = error.message
    }
  }
  setTimeout(tick, 5_000).unref()
  setInterval(tick, (syncing ? seconds : 30) * 1000).unref()
  if (syncing) log(`following ${baseURL}/models every ${seconds} s into ${file}` + (options.cap > 0 ? `, context capped at ${options.cap}` : ''))
  else log(`keeping rows of ${routedKeys.join(', ')} on the model route in ${file}`)
}

// Run directly (gate.mjs starts one per person's dsh): follow this process's
// $DSH_HOME until stopped.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startContextSync()
  setInterval(() => {}, 1 << 30)
}
