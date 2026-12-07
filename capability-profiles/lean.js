import { canListTools, toolNames } from '@local/vertex-kit/tools';

/**
 * Tools a session cannot use are left out of its requests. Every model request
 * carries the schema of every tool, and a Spark reads all of it before the
 * first word of each answer: the SSH tools without an SSH environment and
 * connector discovery without any connector are words for nothing.
 *
 * This is not a permission (capability profiles decide access, and each tool
 * still checks its own preconditions): a tool comes back the moment its
 * precondition holds. The tools a preset brings (schedules, goals, workflows)
 * cannot be masked from here; the Lean preset (lean-preset/) leaves them out.
 */
const REMOTE = ['remote_exec', 'remote_files', 'remote_job'];

/**
 * The global tool names to leave out of a session's requests.
 * @param names - every global tool name of the host.
 * @param facts - `ssh`: false when the session has no remote runner (SSH host or Mac); unknown keeps the tools.
 */
export function hiddenTools(names, facts = {}) {
  const have = new Set(names), out = [];
  if (facts.ssh === false) out.push(...REMOTE);
  if (!names.some((name) => name.startsWith('mcp__'))) out.push('capabilities_discover');
  return out.filter((name) => have.has(name)).sort();
}

/**
 * Whether a session gets the remote tools. A session moved between the cloud and a Mac keeps
 * the tool list it started with: the tools head every request, so adding or removing three of
 * them makes the model read the whole conversation again (a 300k-token chat on the Sparks
 * waited minutes for a first word, then the person stopped it). On a Mac, read, write, edit,
 * glob, grep and bash run there anyway (runtime-tools).
 * @param selected - `runtimeForSession`'s answer: `runner.kind`, and `startedOn` for a moved session.
 */
export function remoteFact(selected) {
  const started = selected?.startedOn;
  if (started === 'cloud') return false;
  if (started === 'device' || started === 'ssh') return true;
  return selected?.runner?.kind === 'ssh' || selected?.runner?.kind === 'device';
}

export function applyLean(ctx, { runtimeFor, enabled = process.env.LEAN_TOOLS !== '0' } = {}) {
  if (!enabled || !canListTools(ctx.tools)) return null;
  const masks = new Map(), ssh = new Map();
  const lift = (id) => { const mask = masks.get(id); masks.delete(id); try { mask?.lift(); } catch { /* already gone */ } };
  async function refresh(agent) {
    const id = agent?.session?.id;
    if (!id) return;
    // An environment is chosen before the first turn, so ask again until one is.
    if (runtimeFor && ssh.get(id) !== true) {
      try { const selected = await runtimeFor(id, agent.session.header); if (selected) ssh.set(id, remoteFact(selected)); }
      catch { ssh.delete(id); /* unknown: keep the remote tools */ }
    }
    let hidden = [];
    try { hidden = hiddenTools(toolNames(ctx.tools), { ssh: ssh.get(id) }); } catch { /* send the full list */ }
    const key = hidden.join(',');
    if ((masks.get(id)?.key ?? '') === key) return;
    lift(id);
    if (!hidden.length) return;
    try { masks.set(id, { key, lift: agent.ctx.tools.restrict({ deny: hidden }) }); }
    catch { /* a name the host refuses to mask: send the full list */ }
  }
  ctx.on('agent/created', async ({ agent }) => { try { await refresh(agent); } catch { /* the list is only wider */ } });
  ctx.on('agent/disposed', ({ agent }) => { lift(agent.session.id); ssh.delete(agent.session.id); });
  ctx.on('agent/pre-step', async (payload, next) => { try { await refresh(payload.agent); } catch { /* never block a step */ } return next(); }, { prepend: true });
  ctx.effect?.(() => () => { for (const id of [...masks.keys()]) lift(id); });
  return { refresh };
}
