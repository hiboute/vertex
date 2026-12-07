/**
 * How much of a model request repeats the previous request of the same chat.
 *
 * A local engine keeps what it has read of the last prompt and only reads what
 * follows the first difference. A request that extends the previous one costs
 * the new messages; one that changes its system prompt, its tool list or an
 * early message is read again from that point. This measures the part that can
 * be reused at best, in characters, from the request as dsh hands it over.
 */
import { createHash } from "node:crypto";

const digest = (value) => {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? null);
  return { hash: createHash("sha1").update(text).digest("base64"), chars: text.length };
};

/** The request in the order an engine reads it: system prompt, tools, messages. */
export function promptParts(options = {}) {
  return [
    digest(options.system ?? ""),
    digest(options.tools ?? []),
    ...(options.messages ?? []).map(digest),
  ];
}

/** Characters of `next` that follow `previous` without a difference. */
export function sharedPrefix(previous, next) {
  let shared = 0;
  for (let i = 0; i < next.length && i < (previous?.length ?? 0); i++) {
    if (previous[i].hash !== next[i].hash) break;
    shared += next[i].chars;
  }
  return shared;
}

/**
 * Remembers the last request of each chat (hashes only).
 * `measure` returns the size of this request and, when the chat had a previous
 * one, how much of it is unchanged; null for requests that are not a chat step.
 */
export function createReuseMeter({ max = 300 } = {}) {
  const last = new Map();
  return {
    measure(options) {
      const id = options?.sessionId;
      if (typeof id !== "string" || !id || options.purpose) return null;
      const parts = promptParts(options);
      const previous = last.get(id);
      last.delete(id);
      last.set(id, parts);
      if (last.size > max) last.delete(last.keys().next().value);
      const promptChars = parts.reduce((n, part) => n + part.chars, 0);
      return previous
        ? { promptChars, sharedChars: sharedPrefix(previous, parts) }
        : { promptChars };
    },
  };
}
