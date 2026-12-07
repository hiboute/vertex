import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import { createHash, randomUUID } from "node:crypto";

// The Reverse Engineer bundle carries a copy of this file (an installed package reaches nothing
// outside itself), so what must be one per process is kept on globalThis: the stores below, and
// this class, which index.js recognizes with instanceof whichever copy made the store.
export const LabError = (globalThis[Symbol.for("vertex.investigation-lab.LabError")] ??=
  class LabError extends Error {
    constructor(message, status = 400) {
      super(message);
      this.status = status;
    }
  });
export const rootFor = () =>
  join(process.env.DSH_HOME || join(homedir(), ".dsh"), "investigation-lab");
export const keyFor = (value) =>
  createHash("sha256").update(String(value)).digest("hex");
export function text(value, name, max = 4000) {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    throw new LabError(`${name} must contain 1–${max} characters.`);
  return value.trim();
}
export function safeSource(value) {
  const source = text(value, "Source", 2000);
  if (!/^(https?:\/\/|evidence:|session:|file:)/.test(source))
    throw new LabError(
      "Source must be an HTTP URL, evidence:, session:, or file: reference.",
    );
  return source;
}
const stores = (globalThis[Symbol.for("vertex.investigation-lab.stores")] ??=
  new Map());
export function createNotebookStore(root = rootFor()) {
  if (stores.has(root)) return stores.get(root);
  let pending = Promise.resolve();
  const file = join(root, "notebooks.json");
  const load = async () => {
    try {
      const out = JSON.parse(await readFile(file, "utf8"));
      if (out.version !== 1 || !Array.isArray(out.notebooks))
        throw new Error("Invalid notebook store.");
      return out;
    } catch (e) {
      if (e.code === "ENOENT") return { version: 1, notebooks: [] };
      throw e;
    }
  };
  const update = (fn) => {
    const run = pending.then(async () => {
      const data = await load();
      const result = await fn(data);
      await mkdir(root, { recursive: true, mode: 0o700 });
      const tmp = `${file}.${randomUUID()}.tmp`;
      const encoded = JSON.stringify(data);
      if (Buffer.byteLength(encoded) > 16 * 1024 * 1024)
        throw new LabError(
          "Notebook storage limit reached. Export and remove old investigations before adding more.",
          413,
        );
      await writeFile(tmp, encoded, { mode: 0o600 });
      await rename(tmp, file);
      return result;
    });
    pending = run.catch(() => {});
    return run;
  };
  const view = (n) => ({
    ...n,
    history: [],
    evidence: n.evidence.map((e) => ({ ...e, result: undefined })),
  });
  const ensure = (data, sessionId, title) => {
    text(sessionId, "Session ID", 200);
    let n = data.notebooks.find((n) => n.sessionId === sessionId);
    if (!n) {
      if (data.notebooks.length >= 200)
        throw new LabError("Notebook limit reached.");
      n = {
        id: keyFor(sessionId).slice(0, 32),
        sessionId,
        title: title || "Investigation",
        revision: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        claims: [],
        unknowns: [],
        evidence: [],
        history: [],
      };
      data.notebooks.unshift(n);
    }
    return n;
  };
  const changed = (n) => {
    n.revision++;
    n.updatedAt = new Date().toISOString();
    n.history.unshift({
      revision: n.revision,
      at: n.updatedAt,
      claims: structuredClone(n.claims),
      unknowns: structuredClone(n.unknowns),
    });
    n.history = n.history.slice(0, 20);
  };
  const store = {
    async list() {
      await pending;
      return (await load()).notebooks.map(view);
    },
    async get(id) {
      await pending;
      const n = (await load()).notebooks.find((n) => n.id === id);
      if (!n) throw new LabError("Notebook not found.", 404);
      return n;
    },
    async evidence(sessionId, tool, args, result) {
      return update((data) => {
        const n = ensure(data, sessionId);
        const raw = JSON.stringify(result);
        const id = randomUUID();
        n.evidence.unshift({
          id,
          tool,
          argumentsHash: keyFor(JSON.stringify(args)),
          at: new Date().toISOString(),
          sha256: keyFor(raw),
          result:
            raw.length <= 250000
              ? result
              : {
                  truncated: true,
                  preview: raw.slice(0, 24000),
                  originalBytes: Buffer.byteLength(raw),
                },
          error: result?.isError === true,
        });
        n.evidence = n.evidence.slice(0, 500);
        changed(n);
        return { notebookId: n.id, evidenceId: id };
      });
    },
    async act(input) {
      return update((data) => {
        if (input.action === "create") {
          const n = ensure(
            data,
            text(input.sessionId, "Session ID", 200),
            text(input.title, "Title", 200),
          );
          return { notebook: view(n) };
        }
        const n = data.notebooks.find((n) => n.id === input.id);
        if (!n) throw new LabError("Notebook not found.", 404);
        if (input.expectedRevision !== n.revision)
          throw new LabError(
            "The notebook changed. Refresh before editing.",
            409,
          );
        if (input.action === "delete") {
          data.notebooks = data.notebooks.filter((item) => item.id !== n.id);
          return { deleted: true };
        }
        if (input.action === "rename")
          n.title = text(input.title, "Title", 200);
        else if (input.action === "claim.add") {
          if (n.claims.length >= 500)
            throw new LabError("This notebook has 500 claims.");
          const kind = input.kind;
          if (!["observation", "inference"].includes(kind))
            throw new LabError("Choose observation or inference.");
          const sources = (input.sources || []).map(safeSource);
          if (!sources.length || sources.length > 20)
            throw new LabError("Each claim needs 1–20 sources.");
          for (const source of sources)
            if (
              source.startsWith("evidence:") &&
              !n.evidence.some((e) => e.id === source.slice(9))
            )
              throw new LabError(
                "Evidence belongs to this notebook and must exist.",
              );
          n.claims.push({
            id: randomUUID(),
            kind,
            text: text(input.text, "Claim", 8000),
            sources,
            limitations:
              typeof input.limitations === "string"
                ? input.limitations.slice(0, 4000)
                : "",
            at: new Date().toISOString(),
          });
        } else if (input.action === "unknown.add") {
          if (n.unknowns.length >= 500)
            throw new LabError("This notebook has 500 unknowns.");
          n.unknowns.push({
            id: randomUUID(),
            question: text(input.question, "Question", 4000),
            wouldResolve: text(
              input.wouldResolve,
              "What would resolve this",
              4000,
            ),
            status: "open",
          });
        } else if (input.action === "unknown.resolve") {
          const item = n.unknowns.find((i) => i.id === input.itemId);
          if (!item) throw new LabError("Unknown not found.", 404);
          const source = safeSource(input.source);
          if (
            source.startsWith("evidence:") &&
            !n.evidence.some((e) => e.id === source.slice(9))
          )
            throw new LabError("Evidence not found.");
          item.status = "resolved";
          item.source = source;
        } else if (input.action === "claim.remove")
          n.claims = n.claims.filter((c) => c.id !== input.itemId);
        else throw new LabError("Unknown notebook action.");
        changed(n);
        return { notebook: view(n) };
      });
    },
  };
  stores.set(root, store);
  return store;
}
