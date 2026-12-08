/**
 * Knowledge linked to the Obsidian vault. The harness does not hold a second
 * memory: what a person accepts here is sent to their vault as one new note
 * in `inbox/`, through the Obsidian connector they installed (an MCP server
 * with `vault_write_note`), and a memory can cite a vault note as its source.
 *
 * Only a new file is ever written, and only under `inbox/`: the vault's own
 * rules decide what becomes of a capture.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { canListTools, toolSchemas } from '@local/vertex-kit/tools';

export const DEFAULT_VAULT = process.env.PROJECT_MEMORY_VAULT || 'notes';
const WRITE = /^mcp__(.+)__vault_write_note$/;

/** The Obsidian connector among the registered tools, or null. */
export function findVault(tools) {
  let schemas = [];
  try { schemas = canListTools(tools) ? toolSchemas(tools) : []; } catch { return null; }
  const names = new Set(schemas.map((schema) => schema?.name).filter((name) => typeof name === 'string'));
  for (const name of names) {
    const server = WRITE.exec(name)?.[1];
    if (!server || !names.has(`mcp__${server}__vault_list_notes`)) continue;
    const call = async (tool, args, signal) => {
      const definition = tools.get(`mcp__${server}__${tool}`);
      if (!definition?.execute) throw new Error(`The connector ${server} has no ${tool}.`);
      const result = await definition.execute(args, {signal});
      return (Array.isArray(result?.content) ? result.content : []).filter((part) => part?.type === 'text').map((part) => part.text).join('\n');
    };
    return {server, call};
  }
  return null;
}

export const slug = (value) => String(value ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'project';
const oneLine = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
const yaml = (value) => JSON.stringify(oneLine(value));

/**
 * The note sent to the vault: frontmatter the vault's distiller reads, the
 * memories accepted since the last export, then the project brief.
 */
export function vaultNote({project, memories, brief, date, since}) {
  const lines = ['---', 'type: capture', `projects: [${yaml(project.name)}]`, 'tags: [harness, knowledge]', 'source: vertex-harness', `created: ${date}`, '---', '',
    `# ${oneLine(project.name)}: knowledge kept in the harness (${date})`, '',
    since ? `Accepted in the Vertex Harness since ${since.slice(0, 10)}.` : 'Accepted in the Vertex Harness.', ''];
  for (const memory of memories) {
    lines.push(`## ${oneLine(memory.title)}`, '', `*${memory.kind}*, verified ${String(memory.verifiedAt ?? '').slice(0, 10) || 'no date'}.`, '', memory.text.trim(), '',
      `Source: ${memory.source?.type ?? 'note'} ${oneLine(memory.source?.value)}`, '');
  }
  if (brief?.markdown) lines.push('---', '', 'The project brief at the time of this export:', '', brief.markdown.replace(/^# /m, '## Brief: ').replace(/^## (?!Brief: )/gm, '### '), '');
  return lines.join('\n');
}

function ledger(file) {
  let cached = null, queue = Promise.resolve();
  const load = async () => {
    if (cached) return cached;
    try { cached = JSON.parse(await readFile(file, 'utf8')); } catch { cached = {}; }
    cached.exported ??= {}; cached.projects ??= {};
    return cached;
  };
  const change = (fn) => (queue = queue.catch(() => {}).then(async () => {
    const data = await load(), result = await fn(data);
    await mkdir(dirname(file), {recursive: true, mode: 0o700});
    const temp = `${file}.${randomUUID()}.tmp`;
    await writeFile(temp, JSON.stringify(data), {mode: 0o600});
    await rename(temp, file);
    return result;
  }));
  return {load, change};
}

/**
 * @param knowledge - the project knowledge store.
 * @param tools - a function returning dsh's tool runtime (the connector's tools live there).
 * @returns `{status, setVault, send}`.
 */
export function createVaultLink({knowledge, tools, file, now = () => new Date(), fail = (message, status) => Object.assign(new Error(message), {status})}) {
  const store = ledger(file);
  const pending = (data, memories) => memories.filter((m) => m.status === 'accepted' && !m.stale && data.exported[m.id] !== m.revision);

  /** @param memories - the project's memories when the caller already has them. */
  async function status(projectId, memories = []) {
    const data = await store.load(), vault = findVault(tools());
    return {connected: Boolean(vault), connector: vault?.server ?? null, vaultId: data.vaultId ?? DEFAULT_VAULT, last: projectId ? data.projects[projectId] ?? null : null, waiting: pending(data, memories).length};
  }
  async function setVault(vaultId) {
    const value = String(vaultId ?? '').trim();
    if (!/^[\w.-]{1,80}$/.test(value)) throw fail('A vault id is letters, digits, dots and dashes.', 400);
    await store.change((data) => { data.vaultId = value; });
    return status();
  }
  /** Writes one new note under inbox/ with what was accepted since the last one. */
  async function send(projectId, signal) {
    const vault = findVault(tools());
    if (!vault) throw fail('Install the Obsidian connector first (Settings, Connectors): it is the only way into the vault.', 409);
    const data = await store.load(), state = await knowledge.state(projectId);
    if (!state.project) throw fail('Project not found.', 404);
    const memories = pending(data, state.memories ?? []);
    if (!memories.length) throw fail('Nothing was accepted since the last note sent to the vault.', 409);
    const vaultId = data.vaultId ?? DEFAULT_VAULT, date = now().toISOString().slice(0, 10);
    const base = `inbox/${date}-harness-${slug(state.project.name)}`;
    // Never replace a note: the path must be free.
    const taken = await vault.call('vault_list_notes', {vaultId, pathPrefix: base}, signal);
    let path = `${base}.md`;
    for (let n = 2; taken.includes(path); n++) { if (n > 20) throw fail('Too many notes were sent to the vault today for this project.', 409); path = `${base}-${n}.md`; }
    const text = vaultNote({project: state.project, memories, brief: state.brief, date, since: data.projects[projectId]?.at ?? null});
    await vault.call('vault_write_note', {vaultId, path, text, confirm: true}, signal);
    const record = {at: now().toISOString(), path, vaultId, memories: memories.length};
    await store.change((d) => { for (const m of memories) d.exported[m.id] = m.revision; d.projects[projectId] = record; });
    return record;
  }
  return {status, setVault, send};
}
