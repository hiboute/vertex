/**
 * kit/store.js: a small JSON file store and the checks of what a person typed.
 *
 *   createStore(file, initial)   read() and change(fn): one change at a time, written atomically
 *                                (temp file, rename), 0600 in a 0700 folder
 *   bounded(value, name, max)    trimmed text of 1 to max characters, else an InputError
 *   InputError                   an error whose message is for the person, with an HTTP status
 */
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

export class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
export function bounded(value, name, max = 500, required = true) {
  if (typeof value !== 'string') { if (!required && value == null) return ''; throw new InputError(`${name} must be text.`); }
  const result = value.trim();
  if ((required && !result) || result.length > max) throw new InputError(`${name} must contain ${required ? '1' : '0'}–${max} characters.`);
  return result;
}
export function createStore(file, initial = () => ({version: 1, captures: [], acknowledged: {}})) {
  let queue = Promise.resolve();
  async function read() {
    try { return JSON.parse(await readFile(file, 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return initial(); throw error; }
  }
  return {
    read,
    change(fn) {
      const task = queue.then(async () => {
        const data = await read();
        const result = await fn(data);
        await mkdir(dirname(file), { recursive: true, mode: 0o700 });
        const temp = `${file}.${randomUUID()}.tmp`;
        await writeFile(temp, `${JSON.stringify(data)}\n`, { mode: 0o600 });
        await rename(temp, file);
        return result;
      });
      queue = task.catch(() => {});
      return task;
    }
  };
}
