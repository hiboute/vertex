/**
 * sidebar-more: what one person chose, as stored and as sent to the page.
 *
 * `sidebar` is the list of panel ids that stay in the left sidebar; every
 * other page waits under More. `null` means the person never chose: the page
 * then uses its default (Today, Missions, Automations).
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export const MAX_IDS = 64;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

export class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

/** A stored or sent value, checked: `{sidebar: string[] | null}`. */
export function normalize(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new InputError('Send a JSON object.');
  if (value.sidebar === null || value.sidebar === undefined) return { sidebar: null };
  if (!Array.isArray(value.sidebar)) throw new InputError('sidebar is a list of page ids, or null for the default.');
  if (value.sidebar.length > MAX_IDS) throw new InputError(`At most ${MAX_IDS} pages.`);
  const seen = new Set();
  for (const id of value.sidebar) {
    if (typeof id !== 'string' || !ID.test(id)) throw new InputError('A page id is letters, digits, dot, colon, dash or underscore.');
    seen.add(id);
  }
  return { sidebar: [...seen] };
}

/** The person's choice in one small file; a missing or broken file reads as the default. */
export function createStore(path) {
  let queue = Promise.resolve();
  async function read() {
    try { return normalize(JSON.parse(await readFile(path, 'utf8'))); }
    catch { return { sidebar: null }; }
  }
  function write(value) {
    const next = normalize(value);
    const run = queue.then(async () => {
      await mkdir(dirname(path), { recursive: true });
      const tmp = `${path}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify({ ...next, updatedAt: new Date().toISOString() }) + '\n', { mode: 0o600 });
      await rename(tmp, path);
      return next;
    });
    queue = run.catch(() => {});
    return run;
  }
  return { read, write };
}
