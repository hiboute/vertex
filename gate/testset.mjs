/**
 * The test set: a fixed list of tasks taken from real chats, asked again of
 * whatever model the Sparks serve, so a model is judged on this work and not
 * on a public benchmark.
 *
 *   - A case is a prompt (with the observations its chat recorded, as plain
 *     text), optional system instructions and the checks of the Compute
 *     panel (contains, excludes, equals, json, json-value). No tool runs.
 *   - A run asks every case of the model route, one at a time, in the
 *     background lane of the scheduler: a chat always goes first.
 *   - A score is kept per run with what served it (recipe, engine model and,
 *     after an update, the revision).
 *
 * After an overnight model update (Spark Console, Operations > Updates): once
 * the updated model is served and nobody uses the harness, the set runs on
 * the new revision. When it passes fewer cases than the last run of the same
 * recipe, twice in a row, the update is rolled back in the console's update
 * window: the model is stopped, the revision put back (`au_rollback`, which
 * also keeps that revision from being fetched again) and the recipe loaded
 * again through the console's safe switch. TESTSET_ROLLBACK=0, or the switch
 * on the page, keeps the verdict and leaves the rollback to a person.
 *
 * State: /data/auth/testset.json. The cases belong to the harness, not to a
 * person: admins manage them.
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { assess, checks as validChecks } from '../compute-queue/evaluation.js'

const MAX_CASES = 20
const KEEP_SCORES = 60
const clip = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '')
const fail = (message, status = 400) => Object.assign(new Error(message), { status })
const norm = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')

/** True when `a` passed a smaller share of its cases than `b`. */
export function worse(a, b) {
  if (!a?.total || !b?.total) return false
  return a.passed / a.total < b.passed / b.total - 1e-9
}

/** Does this Spark serve the model of this update? By repo, by library id, else by name. */
export function servesUpdate(spark, item) {
  if (!spark?.model || spark.switching || spark.loading) return false
  if (spark.slot?.repo && spark.slot.repo === item.repo) return true
  if (spark.slot?.id && spark.slot.id === item.model) return true
  const name = norm(String(item.repo ?? '').split('/').pop())
  if (name.length < 6) return false
  return [spark.model, spark.label, spark.slot?.id].map(norm).some((have) => have.length >= 6 && (have.includes(name) || name.includes(have)))
}

/** Reads an OpenAI-style stream: the text, the usage when the route reports it, and how it ended. */
export async function readStream(response) {
  let text = '', usage = null, finish = null, buffer = ''
  const decoder = new TextDecoder()
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true })
    let at
    while ((at = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, at).trim()
      buffer = buffer.slice(at + 1)
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (data === '[DONE]') { finish ??= 'stop'; continue }
      let event
      try { event = JSON.parse(data) } catch { continue }
      if (event.error) throw new Error(String(event.error.message ?? event.error).slice(0, 300))
      const choice = event.choices?.[0]
      if (typeof choice?.delta?.content === 'string') text += choice.delta.content
      if (choice?.finish_reason) finish = choice.finish_reason
      if (event.usage) usage = event.usage
      if (text.length > 60_000) throw new Error('The answer is longer than the capture limit.')
    }
  }
  return { text, usage, finish }
}

export function createTestSet({
  authDir,
  env = process.env,
  now = Date.now,
  fetchImpl = fetch,
  log = () => {},
  /** Takes a background slot of the scheduler; resolves to a function that gives it back. */
  lease = async () => async () => {},
  /** What each Spark serves (compute-queue/identity.js `serving`). */
  serving = async () => [],
  /** The model server console client, or null; or a function that returns it (a plugin's console()). */
  consoleClient = null,
  /** Model requests of people in flight or waiting. */
  busy = async () => 0,
  onEvent = () => {},
  caseTimeoutMs = 10 * 60_000,
  settleMs = 5000,
  settleTries = 60,
  baselineEveryMs = 7 * 86_400_000,
} = {}) {
  const file = path.join(authDir, 'testset.json')
  const model = env.TESTSET_MODEL || 'spark'
  const client = () => (typeof consoleClient === 'function' ? consoleClient() : consoleClient)
  let data = { cases: [], scores: [], settings: {}, checked: {}, rollback: null }
  try { data = { ...data, ...JSON.parse(fs.readFileSync(file, 'utf8')) } } catch { /* first start */ }
  const save = () => {
    try {
      fs.mkdirSync(authDir, { recursive: true, mode: 0o700 })
      const temp = `${file}.${process.pid}.tmp`
      fs.writeFileSync(temp, JSON.stringify(data), { mode: 0o600 })
      fs.renameSync(temp, file)
    } catch (error) { log(`testset: could not save (${error.message})`) }
  }
  const settings = () => ({
    check: data.settings.check !== false,
    rollback: data.settings.rollback !== false && env.TESTSET_ROLLBACK !== '0',
  })
  let running = null

  async function ask(entry, signal) {
    const base = (env.LITELLM_BASE_URL || '').replace(/\/+$/, '')
    if (!base) throw fail('The model route is not configured (LITELLM_BASE_URL).', 503)
    const give = await lease(model)
    const started = now()
    try {
      const response = await fetchImpl(`${base}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(env.LITELLM_API_KEY ? { authorization: `Bearer ${env.LITELLM_API_KEY}` } : {}) },
        body: JSON.stringify({
          model, stream: true, stream_options: { include_usage: true }, temperature: 0, max_tokens: 2048,
          messages: [
            ...(entry.system ? [{ role: 'system', content: entry.system }] : []),
            { role: 'user', content: `${entry.prompt}${entry.context ? `\n\nRecorded observations for replay:\n${entry.context}` : ''}` },
          ],
        }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(caseTimeoutMs)]),
      })
      if (!response.ok) throw new Error(`The model route answered ${response.status}: ${clip(await response.text().catch(() => ''), 200)}`)
      const { text, usage, finish } = await readStream(response)
      const outcomes = assess(text, entry.checks)
      return {
        caseId: entry.id, name: entry.name,
        status: finish !== 'stop' ? 'unverified' : outcomes.every((c) => c.passed) ? 'passed' : 'failed',
        failed: outcomes.filter((c) => !c.passed).map((c) => `${c.kind}${c.path ? ` ${c.path}` : ''}: ${clip(typeof c.value === 'string' ? c.value : JSON.stringify(c.value), 80)}`).slice(0, 5),
        finish, output: clip(text, 1500), latencyMs: now() - started,
        tokens: usage ? (usage.total_tokens ?? (usage.prompt_tokens || 0) + (usage.completion_tokens || 0)) : null,
      }
    } catch (error) {
      if (signal.aborted) throw error
      return { caseId: entry.id, name: entry.name, status: 'unverified', failed: [], error: clip(error.message, 300), output: '', latencyMs: now() - started, tokens: null }
    } finally { await give().catch(() => {}) }
  }

  /** One pass over the set. Resolves to its score (also kept in the history). */
  async function runOnce({ trigger = 'manual', who = null, repo = null, revision = null } = {}) {
    if (running) throw fail('The test set is already running.', 409)
    if (!data.cases.length) throw fail('The test set is empty.', 409)
    const controller = new AbortController()
    const cases = structuredClone(data.cases)
    running = { controller, done: 0, total: cases.length, trigger, startedAt: new Date(now()).toISOString() }
    try {
      const spark = (await serving().catch(() => [])).find((s) => s.routes?.includes(model)) ?? null
      const results = []
      for (const entry of cases) {
        controller.signal.throwIfAborted()
        results.push(await ask(entry, controller.signal))
        running.done = results.length
      }
      const times = results.filter((r) => !r.error).map((r) => r.latencyMs).sort((a, b) => a - b)
      const score = {
        id: randomUUID(), at: new Date(now()).toISOString(), trigger, who, model,
        recipe: spark?.label ?? null, actualModel: spark?.model ?? null, spark: spark?.name ?? null, repo, revision,
        total: results.length,
        passed: results.filter((r) => r.status === 'passed').length,
        failed: results.filter((r) => r.status === 'failed').length,
        unverified: results.filter((r) => r.status === 'unverified').length,
        medianMs: times.length ? times[Math.floor(times.length / 2)] : null,
        tokens: results.reduce((n, r) => n + (r.tokens || 0), 0),
        results,
      }
      data.scores = [score, ...data.scores].slice(0, KEEP_SCORES)
      save()
      return score
    } finally { running = null }
  }

  /** The last run of the same recipe on another revision: what an update is compared with. */
  const baseline = (recipe, revision) => data.scores.find((s) => s.recipe && s.recipe === recipe && s.revision !== revision && s.total && !s.rollback) ?? null

  async function rollBack(updates) {
    const plan = data.rollback
    if (!plan || plan.state !== 'waiting') return
    const set = (patch) => { data.rollback = { ...data.rollback, ...patch, at: new Date(now()).toISOString() }; const score = data.scores.find((s) => s.id === plan.scoreId); if (score) score.rollback = { state: data.rollback.state, detail: data.rollback.detail ?? null, at: data.rollback.at }; save() }
    const item = (updates.items ?? []).find((it) => it.repo === plan.repo)
    if (!item || item.state !== 'applied' || item.to !== plan.revision) return set({ state: 'gone', detail: 'The update is no longer the one in place (rolled back or replaced by hand).' })
    if (!settings().rollback) return
    if (!updates.window?.inside) return
    if (await busy()) return
    if (!client()?.canAct) return set({ state: 'failed', detail: 'The harness has no console token: roll back from the Spark Console.' })
    const post = async (body) => {
      const { status, data: answer } = await client().post(body)
      if (status >= 400 || answer?.ok === false) throw new Error(clip(answer?.error ?? answer?.detail ?? `The Spark Console answered ${status}.`, 300))
      return answer
    }
    const sparkNow = async () => (await serving().catch(() => [])).find((s) => s.name === plan.spark) ?? null
    const settle = async (test) => { for (let i = 0; i < settleTries; i++) { if (test(await sparkNow())) return true; await new Promise((resolve) => setTimeout(resolve, settleMs)) } return false }
    const serves = await sparkNow()
    const inUse = Boolean(serves?.model && servesUpdate(serves, item))
    // Without a recipe to load again, the model is not stopped: the rollback waits until it is.
    if (inUse && !plan.preset) return set({ state: 'waiting', detail: 'The model was started by hand: the rollback waits until it is stopped.' })
    set({ state: 'running', detail: 'Stopping the model.' })
    onEvent(`Rolling back the update of ${item.name ?? plan.repo} (${plan.revision.slice(0, 7)}): ${plan.reason}`)
    let stopped = false
    try {
      if (inUse) {
        await post({ action: 'stop_serving', node: plan.spark })
        stopped = true
        if (!(await settle((s) => !s?.model && !s?.switching))) throw new Error('The model did not stop in time.')
      }
      await post({ action: 'au_rollback', repo: plan.repo })
      set({ state: 'done', detail: 'The previous revision is back. That revision will not be fetched again.' })
    } catch (error) {
      set({ state: 'failed', detail: clip(error.message, 300) })
    }
    // Whatever happened to the revision, a model this stopped is loaded again.
    if (stopped && plan.preset) {
      try { await post({ action: 'preset', preset: plan.preset, node: plan.spark }) }
      catch (error) { set({ detail: `${data.rollback.detail} The recipe could not be loaded again: ${clip(error.message, 200)}` }); onEvent(`After the rollback, ${plan.preset} could not be loaded again on ${plan.spark}: ${clip(error.message, 200)}`) }
    }
  }

  /** Looks for an update that is served and not judged yet, then for a rollback that waits. */
  async function tick() {
    if (!client() || running || !data.cases.length || !settings().check) return null
    let updates
    try { updates = await client().get('/api/updates') } catch { return null }
    let verdict = null
    for (const item of updates.items ?? []) {
      if (item.state !== 'applied' || !item.to || data.checked[item.repo] === item.to) continue
      const spark = (await serving().catch(() => [])).find((s) => s.routes?.includes(model) && servesUpdate(s, item))
      if (!spark) continue
      if (await busy()) break
      const before = baseline(spark.label, item.to)
      let score = await runOnce({ trigger: 'update', repo: item.repo, revision: item.to })
      // A model does not answer the same way twice: one worse run is asked again.
      if (before && worse(score, before)) { const again = await runOnce({ trigger: 'update', repo: item.repo, revision: item.to }); if (!worse(again, score)) score = again }
      data.checked[item.repo] = item.to
      const isWorse = Boolean(before && worse(score, before))
      verdict = { repo: item.repo, revision: item.to, worse: isWorse, score, before }
      score.verdict = !before ? 'first' : isWorse ? 'worse' : 'kept'
      if (isWorse) {
        const reason = `${score.passed} of ${score.total} cases pass, ${before.passed} of ${before.total} before`
        // A recipe can be loaded again by its id; a model started by hand cannot, so it is left serving.
        data.rollback = { state: 'waiting', repo: item.repo, revision: item.to, spark: spark.name, preset: spark.slot?.kind === 'preset' ? spark.slot.id : null, scoreId: score.id, reason, at: new Date(now()).toISOString() }
        score.rollback = { state: settings().rollback ? 'waiting' : 'off', detail: null, at: data.rollback.at }
        onEvent(`The update of ${item.name ?? item.repo} (${item.to.slice(0, 7)}) scores worse on the test set: ${reason}.${settings().rollback ? ' It is rolled back in the next update window.' : ''}`)
      }
      save()
      break // one update per tick
    }
    await rollBack(updates).catch((error) => log(`testset: rollback (${error.message})`))
    // An update is compared with the last run of the same recipe: keep one that
    // is at most a week old, taken in the update window while nobody waits.
    if (!verdict && updates.window?.inside && !(await busy())) {
      const spark = (await serving().catch(() => [])).find((s) => s.routes?.includes(model) && s.model && s.label && !s.switching && !s.loading)
      const last = spark ? data.scores.find((s) => s.recipe === spark.label) : null
      if (spark && (!last || now() - Date.parse(last.at) > baselineEveryMs)) await runOnce({ trigger: 'baseline' })
    }
    return verdict
  }

  return {
    runOnce, tick,
    /** What the page shows. */
    view() {
      return {
        configured: Boolean(env.LITELLM_BASE_URL), model, console: Boolean(client()), max: MAX_CASES,
        settings: settings(), rollbackLocked: env.TESTSET_ROLLBACK === '0',
        running: running ? { done: running.done, total: running.total, trigger: running.trigger, startedAt: running.startedAt } : null,
        cases: data.cases.map((c) => ({ id: c.id, name: c.name, prompt: clip(c.prompt, 400), checks: c.checks.length, hasSystem: Boolean(c.system), sessionId: c.sessionId ?? null, addedBy: c.addedBy, addedAt: c.addedAt })),
        scores: data.scores.map(({ results, ...score }) => ({ ...score, results: results.map(({ output, ...r }) => r) })),
        rollback: data.rollback,
      }
    },
    result(scoreId, caseId) { return data.scores.find((s) => s.id === scoreId)?.results.find((r) => r.caseId === caseId) ?? null },
    add(input, who) {
      if (data.cases.length >= MAX_CASES) throw fail(`The test set holds ${MAX_CASES} cases at most. Remove one first.`, 409)
      if (typeof input?.name !== 'string' || !input.name.trim() || input.name.length > 150) throw fail('Give the case a name (150 characters at most).')
      if (typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.length > 100_000) throw fail('The case needs a prompt (100,000 characters at most).')
      const checks = validChecks(input.checks ?? [])
      if (!checks.length) throw fail('A case needs at least one check: without one, nothing can pass or fail.')
      const entry = { id: randomUUID(), name: input.name.trim(), prompt: input.prompt, context: clip(input.context, 100_000), system: clip(input.system, 60_000), checks, sessionId: typeof input.sessionId === 'string' ? input.sessionId.slice(0, 150) : null, addedBy: who ?? null, addedAt: new Date(now()).toISOString() }
      data.cases.push(entry); save()
      return { id: entry.id, name: entry.name }
    },
    remove(id) {
      if (!data.cases.some((c) => c.id === id)) throw fail('No such case.', 404)
      data.cases = data.cases.filter((c) => c.id !== id); save()
      return { removed: true }
    },
    configure(patch = {}) {
      for (const key of ['check', 'rollback']) if (typeof patch[key] === 'boolean') data.settings[key] = patch[key]
      save(); return settings()
    },
    /** Starts a run and returns at once; the page follows `running`. */
    start(who) {
      if (running) throw fail('The test set is already running.', 409)
      if (!data.cases.length) throw fail('The test set is empty.', 409)
      runOnce({ trigger: 'manual', who }).catch((error) => log(`testset: run (${error.message})`))
      return { started: true }
    },
    cancel() { if (!running) throw fail('No run is in progress.', 409); running.controller.abort(new Error('Cancelled.')); return { cancelling: true } },
    isRunning: () => Boolean(running),
  }
}

export const TESTSET_BODY = `<div style="max-width:980px;margin:0 auto;padding:40px 16px">
<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:36px;gap:12px"><!--wordmark--><span class="small"><span id="adminlinks" hidden><a class="mut" href="/__harness/status" style="text-decoration:none">Status</a> · </span><a class="mut" href="/__harness/usage" style="text-decoration:none">Usage</a> · <a class="mut" href="/" style="text-decoration:none">← Back to sessions</a></span></div>
<h1 style="font-size:24px;font-weight:600;margin:0 0 6px">Test set</h1>
<p class="mut" style="margin:0 0 20px;line-height:1.5">Tasks taken from real chats, asked again of the model the Sparks serve. A case passes when the answer meets all its checks. No tool runs, and a chat always goes first.</p>
<div id="tiles" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-bottom:22px"></div>
<div id="bar" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:26px"></div>
<h2 style="font-size:16px;font-weight:600;margin:0 0 8px">Scores</h2>
<div id="scores" style="margin-bottom:30px"></div>
<h2 style="font-size:16px;font-weight:600;margin:0 0 8px">Cases <span class="mut small" id="count"></span></h2>
<div id="cases" style="margin-bottom:22px"></div>
<details id="addbox" hidden><summary style="cursor:pointer">Add a case by hand</summary>
<p class="mut small" style="line-height:1.5">From a chat: Compute panel, Evaluation, save the chat as a fixture, then "Add to the test set".</p>
<form id="add" style="display:grid;gap:10px;max-width:720px;margin-top:10px">
<label class="small">Name<input name="name" required maxlength="150" style="width:100%;box-sizing:border-box;margin-top:4px;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:transparent;color:inherit;font:inherit"></label>
<label class="small">Prompt<textarea name="prompt" required rows="5" style="width:100%;box-sizing:border-box;margin-top:4px;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:transparent;color:inherit;font:inherit"></textarea></label>
<label class="small">System instructions (optional)<textarea name="system" rows="2" style="width:100%;box-sizing:border-box;margin-top:4px;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:transparent;color:inherit;font:inherit"></textarea></label>
<label class="small">The answer must contain (one per line)<textarea name="contains" rows="2" style="width:100%;box-sizing:border-box;margin-top:4px;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:transparent;color:inherit;font:inherit"></textarea></label>
<label class="small">The answer must not contain (one per line)<textarea name="excludes" rows="2" style="width:100%;box-sizing:border-box;margin-top:4px;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:transparent;color:inherit;font:inherit"></textarea></label>
<div style="display:flex;gap:12px;align-items:center"><button type="submit" class="btn" style="height:36px;padding:0 16px">Add the case</button> <span id="adderr" class="small" role="alert" style="color:#c2410c"></span></div>
</form></details>
</div>
<script>
const $=(s)=>document.querySelector(s);
const esc=(s)=>String(s??'').replace(/[&<>"']/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const dur=(ms)=>ms==null?'':ms<90000?Math.round(ms/1000)+' s':Math.round(ms/60000)+' min';
const when=(t)=>new Date(t).toLocaleString(undefined,{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
const tile=(label,value,note)=>'<div style="border:1px solid var(--line);border-radius:12px;padding:14px 16px"><div class="mut small">'+esc(label)+'</div><div style="font-size:20px;font-weight:600;margin:4px 0 2px">'+esc(value)+'</div><div class="mut small" style="line-height:1.4">'+esc(note)+'</div></div>';
const cell='padding:8px 12px 8px 0;border-top:1px solid var(--line);vertical-align:top';
const TRIGGER={manual:'Run by hand',update:'After a model update',baseline:'Weekly reference'};
const ROLLBACK={waiting:'Rollback waits for the update window',running:'Rolling back',done:'Rolled back',failed:'Rollback failed',gone:'Update no longer in place',off:'Scores worse, rollback is off'};
async function act(body){
  const r=await fetch('/__harness/api/testset',{method:'POST',headers:{'content-type':'application/json','x-harness':'1'},body:JSON.stringify(body)});
  const data=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(data.error||('The harness answered '+r.status));
  return data;
}
let open=new Set(),timer=null;
function scoreRow(s,admin){
  const rate=s.total?Math.round(100*s.passed/s.total):0;
  const bar='<div style="width:120px;height:6px;border-radius:3px;background:var(--line);overflow:hidden" role="img" aria-label="'+rate+'% pass"><div style="height:100%;width:'+rate+'%;background:var(--fg)"></div></div>';
  const note=[TRIGGER[s.trigger]||s.trigger,s.revision?'revision '+esc(s.revision.slice(0,7)):'',s.verdict==='worse'?'worse than before':s.verdict==='kept'?'not worse than before':'',s.rollback?ROLLBACK[s.rollback.state]||s.rollback.state:''].filter(Boolean).join(' · ');
  const detail=open.has(s.id)?'<tr><td colspan="5" style="padding:0 0 12px"><table style="width:100%;border-collapse:collapse">'+s.results.map((r)=>'<tr><td style="'+cell+'">'+esc(r.name)+'</td><td style="'+cell+';white-space:nowrap">'+(r.status==='passed'?'Passed':r.status==='failed'?'<b>Failed</b>':'Not judged')+'</td><td class="mut small" style="'+cell+'">'+esc(r.error||(r.failed||[]).join(' · ')||'')+'</td><td class="mut small" style="'+cell+';white-space:nowrap">'+dur(r.latencyMs)+'</td></tr>').join('')+'</table>'+(s.rollback&&s.rollback.detail?'<p class="mut small">'+esc(s.rollback.detail)+'</p>':'')+'</td></tr>':'';
  return '<tr data-id="'+esc(s.id)+'" style="cursor:pointer"><td style="'+cell+';white-space:nowrap">'+when(s.at)+'</td><td style="'+cell+'"><div>'+esc(s.recipe||s.actualModel||s.model)+'</div><div class="mut small">'+note+'</div></td><td style="'+cell+';white-space:nowrap"><b>'+s.passed+' of '+s.total+'</b>'+(s.unverified?' <span class="mut small">('+s.unverified+' not judged)</span>':'')+'</td><td style="'+cell+'">'+bar+'</td><td class="mut small" style="'+cell+';white-space:nowrap">'+(s.medianMs==null?'':dur(s.medianMs)+' per case')+'</td></tr>'+detail;
}
async function load(){
  const r=await fetch('/__harness/api/testset',{headers:{'x-harness':'1'}});
  if(!r.ok){$('#scores').innerHTML='<p class="mut">Could not load the test set ('+r.status+').</p>';return}
  const t=await r.json(),last=t.scores[0];
  $('#adminlinks').hidden=!t.admin;$('#addbox').hidden=!t.admin||t.cases.length>=t.max;
  $('#tiles').innerHTML=[
    tile('Last score',last?last.passed+' of '+last.total:'No run yet',last?(last.recipe||last.model)+' · '+when(last.at):'Add cases, then run the set'),
    tile('Cases',String(t.cases.length),'Up to '+t.max+', each with at least one check'),
    tile('After a model update',!t.console?'No console':t.settings.check?'Checked':'Not checked',!t.console?'The Spark Console is not connected':t.settings.check?(t.settings.rollback?'Rolled back by itself when it scores worse twice in a row':'A worse score is shown; rollback is yours'):'Updates are not tested'),
  ].join('');
  const run=t.running;
  $('#bar').innerHTML=(t.admin?(run?'<button id="cancel" class="ghost">Stop the run</button>':'<button id="run" class="btn" style="height:36px;padding:0 16px"'+(t.cases.length&&t.configured?'':' disabled')+'>Run the set now</button>'):'')
    +(run?'<span class="small" role="status">Running: case '+Math.min(run.done+1,run.total)+' of '+run.total+'</span><progress max="'+run.total+'" value="'+run.done+'" style="width:160px"></progress>':'')
    +(t.admin&&t.console?'<label class="small" style="display:inline-flex;gap:6px;align-items:center;margin-left:auto"><input type="checkbox" id="check"'+(t.settings.check?' checked':'')+'> Test model updates</label><label class="small" style="display:inline-flex;gap:6px;align-items:center"><input type="checkbox" id="rollback"'+(t.settings.rollback?' checked':'')+(t.rollbackLocked||!t.settings.check?' disabled':'')+'> Roll back a worse one</label>':'')
    +'<span id="err" class="small" role="alert" style="color:#c2410c"></span>';
  const fail=(e)=>{$('#err').textContent=e.message};
  if($('#run'))$('#run').onclick=()=>act({action:'run'}).then(load,fail);
  if($('#cancel'))$('#cancel').onclick=()=>act({action:'cancel'}).then(load,fail);
  if($('#check'))$('#check').onchange=(e)=>act({action:'settings',check:e.target.checked}).then(load,fail);
  if($('#rollback'))$('#rollback').onchange=(e)=>act({action:'settings',rollback:e.target.checked}).then(load,fail);
  $('#scores').innerHTML=t.scores.length?'<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">'+t.scores.map((s)=>scoreRow(s,t.admin)).join('')+'</table></div>':'<p class="mut">No run yet.</p>';
  for(const row of $('#scores').querySelectorAll('tr[data-id]'))row.onclick=()=>{open.has(row.dataset.id)?open.delete(row.dataset.id):open.add(row.dataset.id);load()};
  $('#count').textContent=t.cases.length?'('+t.cases.length+')':'';
  $('#cases').innerHTML=t.cases.length?'<table style="width:100%;border-collapse:collapse">'+t.cases.map((c)=>'<tr><td style="'+cell+'"><div>'+esc(c.name)+'</div><div class="mut small" style="overflow-wrap:anywhere">'+esc(c.prompt.slice(0,160))+(c.prompt.length>160?'…':'')+'</div></td><td class="mut small" style="'+cell+';white-space:nowrap">'+c.checks+(c.checks===1?' check':' checks')+(c.addedBy?' · @'+esc(c.addedBy):'')+'</td><td style="'+cell+';text-align:right">'+(t.admin?'<button class="ghost" data-remove="'+esc(c.id)+'" aria-label="Remove '+esc(c.name)+'">Remove</button>':'')+'</td></tr>').join('')+'</table>':'<p class="mut">No case yet. Ten representative chats make a good set.</p>';
  for(const b of $('#cases').querySelectorAll('[data-remove]'))b.onclick=()=>{if(confirm('Remove this case from the test set?'))act({action:'remove',id:b.dataset.remove}).then(load,fail)};
  clearTimeout(timer);timer=setTimeout(load,run?3000:60000);
}
$('#add').onsubmit=async(e)=>{e.preventDefault();const f=new FormData(e.target),lines=(k)=>String(f.get(k)||'').split('\\n').map((x)=>x.trim()).filter(Boolean);
  try{await act({action:'add',case:{name:f.get('name'),prompt:f.get('prompt'),system:f.get('system'),checks:[...lines('contains').map((value)=>({kind:'contains',value})),...lines('excludes').map((value)=>({kind:'excludes',value}))]}});e.target.reset();$('#adderr').textContent='';load()}catch(error){$('#adderr').textContent=error.message}};
load();
</script>`
