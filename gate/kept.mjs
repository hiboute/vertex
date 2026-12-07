/**
 * A small piece of the gate's state kept on the data volume and held in
 * memory: read once when the gate starts, written whole after a change, to a
 * temporary name then renamed, so a crash never leaves half a file.
 *
 * It is for state that is read all the time and changes now and then (the
 * number on the app's icon, the notification inbox): reading never touches
 * the disk, and several changes in a row make one write.
 */
import { readFileSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

/**
 * @param file - the JSON file.
 * @param initial - `() => value`: what there is when the file is missing or unreadable.
 * @returns `{data, save, idle}`: `data` is the value to read and change in
 *   place, `save()` writes it soon, `idle()` resolves when nothing is left to write.
 */
export function createKept(file, initial, {log = () => {}} = {}) {
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('not an object');
  } catch (error) {
    // A file that cannot be read is started again: this state is a convenience, never the only copy of something.
    if (error.code !== 'ENOENT') log(`kept: ${file} could not be read (${error.message}), started again`);
    data = initial();
  }
  let writing = null, dirty = false;
  async function run() {
    try {
      while (dirty) {
        dirty = false;
        const text = `${JSON.stringify(data)}\n`, temp = `${file}.${randomUUID()}.tmp`;
        await mkdir(dirname(file), {recursive: true, mode: 0o700});
        try { await writeFile(temp, text, {mode: 0o600}); await rename(temp, file); }
        catch (error) { await rm(temp, {force: true}).catch(() => {}); throw error; }
      }
    } catch (error) { log(`kept: ${file} could not be written (${error.message})`); }
    finally { writing = null; }
  }
  return {
    data,
    save() { dirty = true; return (writing ??= run()); },
    idle: () => writing ?? Promise.resolve(),
  };
}
