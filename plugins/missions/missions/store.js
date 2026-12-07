import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
/** A per-user, serialized store. Failed writes never publish an in-memory mutation. */
export function createStore(file = join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'missions', 'state.json')) {
  let data, queue = Promise.resolve();
  const load = async () => {
    if (data) return data;
    try { data = JSON.parse(await readFile(file, 'utf8')); }
    catch (e) { if (e.code !== 'ENOENT') throw new Error(`Cannot read mission storage: ${e.message}`); data = { version: 1, missions: [], workflows: [], runs: [] }; }
    if (data.version !== 1 || !['missions', 'workflows', 'runs'].every((k) => Array.isArray(data[k]))) throw new Error('Unsupported or corrupt mission storage.');
    return data;
  };
  return {
    async read() { await queue; return structuredClone(await load()); },
    update(fn) {
      const result = queue.then(async () => {
        const next = structuredClone(await load());
        const answer = await fn(next);
        await mkdir(dirname(file), { recursive: true, mode: 0o700 });
        const temporary = `${file}.${randomUUID()}.tmp`;
        await writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
        await rename(temporary, file); data = next;
        return structuredClone(answer);
      });
      queue = result.catch(() => {}); return result;
    },
  };
}
