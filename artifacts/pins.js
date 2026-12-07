/**
 * artifacts: the person's pinned artifacts and shared links, as the Claude app keeps them.
 *
 * Pins: a project's right panel lists, in its + menu, the artifacts the person pinned to
 * it; each opens as a tab rendering the live artifact. Kept per project, in pin order.
 *
 * Shares: an artifact is private until the person shares it. "Anyone with the link" mints
 * an unguessable token; the gate's public door /s/<login>/<token> (gate/artifact-links.mjs) hands
 * the request to this person's dsh, which answers the newest version rendered in a CSP
 * sandbox, without connectors. Stopping the share deletes the token, so the old link
 * answers 404 at once; sharing again mints a new one.
 *
 * Both live in `$DSH_HOME/artifacts/` (0600 files written atomically).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const MAX_PINS = 24;
export const TOKEN = /^[A-Za-z0-9_-]{32,64}$/;

function jsonFile(home, name, empty) {
  const file = join(home, 'artifacts', name);
  let cache = null;
  let queue = Promise.resolve();
  const load = async () => {
    if (cache) return cache;
    try { cache = JSON.parse(await readFile(file, 'utf8')); } catch { cache = empty(); }
    if (!cache || typeof cache !== 'object' || Array.isArray(cache)) cache = empty();
    return cache;
  };
  const save = async () => {
    await mkdir(join(home, 'artifacts'), {recursive: true, mode: 0o700});
    const tmp = `${file}.${randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify(cache, null, 2) + '\n', {mode: 0o600});
    await rename(tmp, file);
    await chmod(file, 0o600).catch(() => {});
  };
  // One change at a time: two quick pins must not lose one another.
  const change = (fn) => {
    const run = queue.then(async () => { const data = await load(); const out = await fn(data); await save(); return out; });
    queue = run.catch(() => {});
    return run;
  };
  return {load, change};
}

const bad = (message, status = 400) => Object.assign(new Error(message), {status});

/**
 * @param options.home - DSH_HOME.
 * @param options.item - async (id) => the artifact (throws a 404 when the person has none).
 */
export function createPins({home = process.env.DSH_HOME ?? join(homedir(), '.dsh'), item}) {
  const pins = jsonFile(home, 'pins.json', () => ({}));
  const shares = jsonFile(home, 'shares.json', () => ({}));
  const exists = async (id) => { try { return await item(id); } catch { return null; } };
  const brief = (a, extra = {}) => ({id: a.id, title: a.title, type: a.type, version: a.version, updatedAt: a.updatedAt, projectId: a.projectId ?? '', ...extra});

  return {
    /** A project's pins, oldest first; artifacts deleted since drop out. */
    async list(projectId) {
      const key = String(projectId ?? '');
      if (!key) throw bad('A projectId is required.');
      const ids = (await pins.load())[key] ?? [];
      const out = [];
      for (const id of ids) { const a = await exists(id); if (a) out.push(brief(a)); }
      return out;
    },
    /** Pin or unpin one artifact; answers the project's pins. */
    async set(projectId, id, pinned) {
      const key = String(projectId ?? '');
      if (!key) throw bad('A projectId is required.');
      if (typeof id !== 'string' || !id) throw bad('An artifact id is required.');
      if (pinned) await item(id);
      await pins.change((all) => {
        const now = (all[key] ?? []).filter((x) => x !== id);
        if (pinned) {
          if (now.length >= MAX_PINS) throw bad('A project keeps at most ' + MAX_PINS + ' pinned artifacts.');
          now.push(id);
        }
        if (now.length) all[key] = now; else delete all[key];
      });
      return this.list(key);
    },
    /** The projects an artifact is pinned to. */
    async pinnedIn(id) {
      const all = await pins.load();
      return Object.keys(all).filter((p) => all[p].includes(id));
    },

    /** How an artifact is shared: {access: 'private'} or {access: 'link', token, sharedAt}. */
    async shareOf(id) {
      const s = (await shares.load())[id];
      return s ? {access: 'link', token: s.token, sharedAt: s.sharedAt} : {access: 'private'};
    },
    /** Share by link (keeps an existing token) or make private (forgets it). */
    async share(id, access) {
      if (typeof id !== 'string' || !id) throw bad('An artifact id is required.');
      if (access !== 'link' && access !== 'private') throw bad('access is "link" or "private".');
      if (access === 'link') await item(id);
      await shares.change((all) => {
        if (access === 'private') delete all[id];
        else if (!all[id]) all[id] = {token: randomBytes(24).toString('base64url'), sharedAt: new Date().toISOString()};
      });
      return this.shareOf(id);
    },
    /** The artifact a public token opens, or null (unknown, revoked, or the artifact is gone). */
    async byToken(token) {
      if (typeof token !== 'string' || !TOKEN.test(token)) return null;
      const all = await shares.load();
      const id = Object.keys(all).find((k) => all[k].token === token);
      return id ? exists(id) : null;
    },
    /** Every shared artifact, for the Artifacts page. */
    async sharedIds() { return Object.keys(await shares.load()); },
  };
}
