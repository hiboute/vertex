import { test } from "node:test";
import assert from "node:assert/strict";
import { WorkerPool, sessionOf } from "./isolated.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createNotebookStore } from "../investigation-lab/store.js";

test("independent lazy workers serialize calls and keep subagent state separate", async () => {
  const starts = [],
    closed = [];
  let inFlight = 0,
    overlap = false;
  const pool = new WorkerPool({
    connect: async (id) => {
      starts.push(id);
      let target = null;
      return {
        listTools: async () => ({
          tools: [
            { name: "open_binary", inputSchema: { type: "object" } },
            { name: "binary_session" },
          ],
        }),
        callTool: async ({ name, arguments: args }) => {
          inFlight++;
          if (inFlight > 1 && id === "a") overlap = true;
          await new Promise((r) => setTimeout(r, 5));
          if (name === "open_binary") target = args.path;
          inFlight--;
          return {
            content: [{ type: "text", text: JSON.stringify({ target }) }],
          };
        },
        close: async () => closed.push(id),
      };
    },
  });
  try {
    assert.deepEqual(starts, []);
    assert.equal((await pool.list("a", { query: "open" })).total, 1);
    await Promise.all([
      pool.call("a", "open_binary", { path: "A" }),
      pool.call("a", "binary_session", {}),
    ]);
    assert.equal(overlap, false);
    await pool.call("child", "open_binary", { path: "B" });
    assert.equal(
      JSON.parse((await pool.call("a", "binary_session", {})).content[0].text)
        .target,
      "A",
    );
    assert.equal(
      JSON.parse(
        (await pool.call("child", "binary_session", {})).content[0].text,
      ).target,
      "B",
    );
    assert.equal(
      sessionOf({
        agent: { session: { id: "real" } },
        arguments: { sessionId: "other" },
      }),
      "real",
    );
    assert.throws(
      () => sessionOf({ arguments: { sessionId: "other" } }),
      /owning agent/,
    );
    await pool.close("child");
    assert.deepEqual(closed, ["child"]);
  } finally {
    await pool.dispose();
  }
  assert.deepEqual(new Set(closed), new Set(["a", "child"]));
});
test("idle expiry, worker cap, cancellation and failures release resources", async () => {
  let now = 0,
    closes = 0,
    connects = 0;
  const pool = new WorkerPool({
    maxWorkers: 1,
    idleMs: 100,
    now: () => now,
    connect: async () => {
      connects++;
      return {
        listTools: async () => ({ tools: [] }),
        close: async () => {
          closes++;
        },
      };
    },
  });
  try {
    await pool.list("a");
    await assert.rejects(pool.list("b"), /slots/);
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(pool.list("c", {}, ac.signal), { name: "AbortError" });
    now = 101;
    await pool.reap();
    assert.equal(closes, 1);
    await pool.list("b");
    assert.equal(connects, 2);
  } finally {
    await pool.dispose();
  }
  assert.equal(closes, 2);
  const failing = new WorkerPool({
    connect: async () => {
      throw new Error("startup failed");
    },
  });
  try {
    await assert.rejects(failing.list("x"), /startup failed/);
    assert.equal(failing.workers.size, 0);
  } finally {
    await failing.dispose();
  }
});
test("notebooks persist per-session evidence, reject stale edits and keep revision history", async () => {
  const root = await mkdtemp(join(tmpdir(), "vertex-notebook-"));
  try {
    const store = createNotebookStore(root);
    const a = await store.evidence(
      "a",
      "open_binary",
      { path: "A" },
      { content: [{ type: "text", text: "A evidence" }] },
    );
    await store.evidence(
      "b",
      "open_binary",
      { path: "B" },
      { content: [{ type: "text", text: "B evidence" }] },
    );
    const n = await store.get(a.notebookId);
    assert.equal(n.evidence[0].result.content[0].text, "A evidence");
    const out = await store.act({
      action: "claim.add",
      id: n.id,
      expectedRevision: n.revision,
      kind: "observation",
      text: "Uses a signed bundle",
      sources: [`evidence:${a.evidenceId}`],
    });
    assert.equal(out.notebook.claims.length, 1);
    assert.equal(out.notebook.evidence[0].result, undefined);
    await assert.rejects(
      store.act({
        action: "rename",
        id: n.id,
        expectedRevision: n.revision,
        title: "stale",
      }),
      (e) => e.status === 409,
    );
    const next = await store.get(n.id);
    assert.ok(next.history.length);
    assert.equal(next.history[0].claims[0].text, "Uses a signed bundle");
    await assert.rejects(
      store.act({
        action: "claim.add",
        id: n.id,
        expectedRevision: next.revision,
        kind: "observation",
        text: "Bad reference",
        sources: ["evidence:foreign"],
      }),
      /must exist/,
    );
    await assert.rejects(
      store.act({
        action: "claim.add",
        id: n.id,
        expectedRevision: next.revision,
        kind: "observation",
        text: "Bad reference",
        sources: ["javascript:alert(1)"],
      }),
      /Source must/,
    );
    assert.equal((await createNotebookStore(root).list()).length, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("queued cancellation returns promptly without executing; aborted effects are recorded as unknown", async () => {
  let release,
    started = 0,
    closed = 0;
  const evidence = [];
  const pool = new WorkerPool({
    connect: async () => ({
      listTools: async () => {
        started++;
        await new Promise((r) => (release = r));
        return { tools: [] };
      },
      callTool: async (_input, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        }),
      close: async () => {
        closed++;
      },
    }),
    onResult: async (...args) => evidence.push(args),
  });
  try {
    const first = pool.list("a");
    while (!release) await new Promise((r) => setTimeout(r, 1));
    const ac = new AbortController();
    const queued = pool.list("a", {}, ac.signal);
    ac.abort();
    await assert.rejects(queued, { name: "AbortError" });
    assert.equal(started, 1);
    release();
    await first;
    const abort = new AbortController();
    const call = pool.call("a", "open_binary", {}, abort.signal);
    await new Promise((r) => setTimeout(r, 1));
    abort.abort();
    await assert.rejects(call, { name: "AbortError" });
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(closed, 1);
    assert.equal(evidence[0][3].outcome, "unknown");
  } finally {
    await pool.dispose();
  }
});

test("this bundle's notebook store is investigation-lab's, copied: one store and one LabError for both", async () => {
  const { readFile } = await import("node:fs/promises");
  const [mine, theirs] = await Promise.all(
    ["./store.js", "../investigation-lab/store.js"].map((p) => readFile(new URL(p, import.meta.url), "utf8")),
  );
  assert.equal(mine, theirs, "store.js differs from ../investigation-lab/store.js: copy it again");
  const own = await import("./store.js"),
    lab = await import("../investigation-lab/store.js");
  const root = await mkdtemp(join(tmpdir(), "vertex-rea-store-"));
  try {
    assert.equal(own.createNotebookStore(root), lab.createNotebookStore(root));
    assert.equal(own.LabError, lab.LabError);
    assert.ok(new own.LabError("x", 404) instanceof lab.LabError);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
