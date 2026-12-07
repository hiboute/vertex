import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";

export const bad = (message, status = 400) =>
  Object.assign(new Error(message), { status });
export function text(value, name, max = 500, required = true) {
  if (
    typeof value !== "string" ||
    value.length > max ||
    (required && !value.trim())
  )
    throw bad(
      `${name} must be ${
        required ? "nonempty " : ""
      }text of at most ${max} characters.`,
    );
  return value.trim();
}
export const id = (value) => text(value, "id", 150);
export const integer = (value, name, min, max) => {
  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw bad(`${name} must be between ${min} and ${max}.`);
  return value;
};
export function jsonStore(file, initial) {
  let tail = Promise.resolve();
  const read = async () => {
    try {
      return JSON.parse(await readFile(file, "utf8"));
    } catch (error) {
      if (error.code === "ENOENT") return structuredClone(initial);
      throw error;
    }
  };
  const update = (fn) => {
    const task = tail.then(async () => {
      const data = await read();
      const result = await fn(data);
      await mkdir(dirname(file), { recursive: true, mode: 0o700 });
      const tmp = `${file}.${randomUUID()}.tmp`;
      await writeFile(tmp, `${JSON.stringify(data)}\n`, { mode: 0o600 });
      await rename(tmp, file);
      return result;
    });
    tail = task.catch(() => {});
    return task;
  };
  return { read: () => tail.then(read), update };
}
export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
    },
  });
export async function body(request, max = 1_000_000) {
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > max) throw bad("Request is too large.", 413);
  const reader = request.body?.getReader();
  if (!reader) throw bad("Send JSON.");
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      throw bad("Request is too large.", 413);
    }
    chunks.push(value);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!data || typeof data !== "object" || Array.isArray(data))
      throw new Error();
    return data;
  } catch {
    throw bad("Send a JSON object.");
  }
}
