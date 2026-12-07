import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createScheduler } from "./scheduler.js";
import {
  scheduledStream,
  createSchedulerClient,
  setSessionLane,
  getSessionLane,
  opensTurn,
} from "./scheduler-client.js";

test("a chat without a lane is interactive, whatever its id", async (t) => {
  const home = await temp(t);
  await setSessionLane(home, "example", "background");
  assert.equal(await getSessionLane(home, "example"), "background");
  for (const id of ["other", "constructor", "toString", "hasOwnProperty"])
    assert.equal(await getSessionLane(home, id), "interactive", id);
});
import { createComputeBroker } from "../gate/compute.mjs";
import {
  assess,
  fixture,
  fixtureFromSession,
  candidate,
  runCase,
  checks,
} from "./evaluation.js";
const request = (lane = "interactive", sessionId = "s1") => ({
  lane,
  sessionId,
  provider: "litellm",
  model: "spark",
  maxTokens: 1024,
});
async function temp(t) {
  const path = await mkdtemp(join(tmpdir(), "vertex-compute-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

test("shared admission prioritizes interactive, ages background, and limits each user", async () => {
  let now = 1000;
  const scheduler = await createScheduler({
    capacity: 2,
    maxPerUser: 1,
    leaseMs: 300000,
    now: () => now,
  });
  const a = await scheduler.enqueue("a", request()),
    a2 = await scheduler.enqueue("a", request());
  const b = await scheduler.enqueue("b", request());
  assert.equal(a.status, "active");
  assert.equal(a2.status, "queued");
  assert.equal(b.status, "active");
  const bg = await scheduler.enqueue("c", request("background"));
  const interactive = await scheduler.enqueue("d", request());
  await scheduler.finish("b", b.id, { status: "done" });
  assert.equal((await scheduler.state("d")).requests[0].status, "active");
  assert.equal((await scheduler.state("c")).requests[0].status, "queued");
  now += 61000;
  const later = await scheduler.enqueue("e", request());
  await scheduler.finish("d", interactive.id, { status: "done" });
  assert.equal((await scheduler.state("c")).requests[0].status, "active");
  assert.equal((await scheduler.state("e")).requests[0].status, "queued");
  assert.deepEqual(
    (await scheduler.state("a")).requests.map((r) => r.sessionId),
    ["s1", "s1"],
  );
  await assert.rejects(scheduler.cancel("b", a.id), /not found/);
  await assert.rejects(scheduler.cancel("a", a.id), /Stop the session/);
});

test("lease expiry holds capacity for a bounded time, and a restart closes what the old process held", async (t) => {
  const home = await temp(t);
  let now = 0;
  const file = join(home, "scheduler.json");
  const scheduler = await createScheduler({
    storagePath: file,
    capacity: 1,
    maxPerUser: 1,
    leaseMs: 100,
    uncertainHoldMs: 1000,
    now: () => now,
  });
  const active = await scheduler.enqueue("one", request());
  now = 90;
  const queued = await scheduler.enqueue("two", request());
  now = 120;
  let state = await scheduler.state("one");
  assert.equal(state.requests[0].status, "uncertain");
  assert.equal((await scheduler.state("two")).requests[0].status, "queued");
  await assert.rejects(
    scheduler.resolve("one", active.id, {
      confirmStopped: false,
      evidence: "none",
    }),
    /Confirm/,
  );
  await scheduler.heartbeat("two", queued.id);
  await scheduler.resolve("one", active.id, {
    confirmStopped: true,
    evidence: "Worker process exited.",
  });
  assert.equal((await scheduler.state("two")).requests[0].status, "active");
  // The process that held this lease is gone once the scheduler starts again.
  const restarted = await createScheduler({
    storagePath: file,
    capacity: 1,
    maxPerUser: 1,
    now: () => now,
  });
  state = await restarted.state("two");
  assert.equal(state.requests[0].status, "failed");
  assert.match(state.requests[0].error, /restarted/);
  assert.deepEqual(state.counts, { queued: 0, active: 0, uncertain: 0 });
  assert.equal((await restarted.enqueue("two", request())).status, "active");
});

test("an unrenewed lease is released by itself, and a renewing worker keeps its slot", async () => {
  let now = 0;
  const scheduler = await createScheduler({
    capacity: 1,
    maxPerUser: 1,
    leaseMs: 100,
    uncertainHoldMs: 500,
    now: () => now,
  });
  const lost = await scheduler.enqueue("one", request());
  const waiting = await scheduler.enqueue("two", request());
  const renewWaiting = async (at) => {
    now = at;
    return (await scheduler.heartbeat("two", waiting.id)).status;
  };
  await renewWaiting(90);
  now = 150;
  assert.equal((await scheduler.state("one")).requests[0].status, "uncertain");
  // Renewing again proves the worker is alive: it keeps the slot.
  assert.equal((await scheduler.heartbeat("one", lost.id)).status, "active");
  await renewWaiting(150);
  await renewWaiting(240);
  now = 300;
  assert.equal((await scheduler.state("one")).requests[0].status, "uncertain");
  for (const at of [300, 390, 480, 570, 660, 750])
    assert.equal(await renewWaiting(at), "queued");
  now = 801;
  // Nobody renewed for the whole hold: the slot goes to the next in line.
  assert.equal((await scheduler.heartbeat("two", waiting.id)).status, "active");
  const released = (await scheduler.state("one")).requests[0];
  assert.equal(released.status, "resolved");
  assert.equal(released.resolvedBy, "scheduler");
  // A late finish from the lost worker changes nothing.
  assert.equal(
    (await scheduler.finish("one", lost.id, { status: "done" })).status,
    "resolved",
  );
});

test("a stopped worker's leases are closed, not held", async () => {
  const scheduler = await createScheduler({ capacity: 1, maxPerUser: 1 });
  const held = await scheduler.enqueue("one", request());
  const waiting = await scheduler.enqueue("two", request());
  assert.equal(waiting.status, "queued");
  await scheduler.revoke("one");
  assert.equal((await scheduler.state("one")).requests[0].status, "cancelled");
  assert.equal((await scheduler.heartbeat("two", waiting.id)).status, "active");
  assert.equal(held.status, "active");
});

test("a session can read what it waits for, and the broker counts requests in flight", async (t) => {
  const scheduler = await createScheduler({ capacity: 1, maxPerUser: 1 });
  await scheduler.enqueue("one", request("interactive", "a"));
  await scheduler.enqueue("two", request("interactive", "b"));
  await scheduler.enqueue("three", request("interactive", "c"));
  const own = await scheduler.enqueue("one", request("interactive", "d"));
  assert.equal(own.status, "queued");
  assert.deepEqual(
    [
      (await scheduler.wait("one", "a")).status,
      (await scheduler.wait("two", "b")).ahead,
      (await scheduler.wait("three", "c")).ahead,
      (await scheduler.wait("one", "d")).ownLimit,
      (await scheduler.wait("two", "a")).status,
    ],
    ["active", 0, 1, true, "idle"],
  );
  const broker = await createComputeBroker({
    storagePath: join(await temp(t), "compute.json"),
  });
  t.after(() => broker.close());
  assert.equal(await broker.busy(), 0);
  const { VERTEX_COMPUTE_URL: url, VERTEX_COMPUTE_TOKEN: token } =
    broker.environmentFor({ id: 7, uid: 2007 });
  const call = (input) =>
    fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(input),
    }).then((r) => r.json());
  await call({ action: "enqueue", ...request("interactive", "x") });
  assert.equal(await broker.busy(), 1);
  const wait = await call({ action: "wait", sessionId: "x" });
  assert.equal(wait.status, "active");
  assert.equal(wait.spark, null);
});
test("after a turn, a session reads the receipt of its last model calls", async () => {
  let now = 1000;
  const scheduler = await createScheduler({ capacity: 1, maxPerUser: 1, leaseMs: 300000, now: () => now });
  assert.deepEqual(await scheduler.wait("a", "s1"), { status: "idle" });
  // An older turn, more than five minutes before: not part of the receipt.
  const old = await scheduler.enqueue("a", { ...request(), sessionId: "s1" });
  now += 4000;
  await scheduler.finish("a", old.id, { status: "done" });
  now += 10 * 60_000;
  const blocker = await scheduler.enqueue("b", request("interactive", "other"));
  const first = await scheduler.enqueue("a", { ...request(), sessionId: "s1" });
  assert.equal(first.status, "queued");
  now += 3000;
  await scheduler.finish("b", blocker.id, { status: "done" });
  now += 20_000;
  await scheduler.finish("a", first.id, { status: "done" });
  now += 1000;
  const second = await scheduler.enqueue("a", { ...request(), sessionId: "s1" });
  now += 5000;
  assert.equal((await scheduler.wait("a", "s1")).status, "active");
  await scheduler.finish("a", second.id, { status: "done" });
  const receipt = (await scheduler.wait("a", "s1")).last;
  assert.deepEqual(receipt, { calls: 2, waitedMs: 3000, modelMs: 25_000, finishedAt: now });
  assert.deepEqual(await scheduler.wait("b", "s1"), { status: "idle" });
});

test("the receipt of the last turn follows the turn, not the clock", async () => {
  let now = 1000;
  const scheduler = await createScheduler({ capacity: 1, maxPerUser: 1, leaseMs: 300000, now: () => now });
  const call = async (turnStart, ms) => {
    const r = await scheduler.enqueue("a", { ...request(), sessionId: "s1", turnStart });
    now += ms;
    await scheduler.finish("a", r.id, { status: "done" });
  };
  // Two one-call turns one second apart: the receipt is the second one.
  await call(true, 2000);
  now += 1000;
  await call(true, 3000);
  assert.deepEqual((await scheduler.wait("a", "s1")).last, { calls: 1, waitedMs: 0, modelMs: 3000, finishedAt: now });
  // One turn with a tool that runs for ten minutes keeps its earlier calls.
  now += 1000;
  await call(true, 1000);
  now += 10 * 60_000;
  await call(false, 4000);
  assert.deepEqual((await scheduler.wait("a", "s1")).last, { calls: 2, waitedMs: 0, modelMs: 5000, finishedAt: now });
  assert.equal(opensTurn([{ role: "user", content: [{ type: "text", text: "hi" }] }]), true);
  assert.equal(opensTurn([{ role: "user", content: "hi" }, { role: "assistant", content: [] }, { role: "tool", content: [] }]), false);
  assert.equal(opensTurn([{ role: "user", content: [{ type: "tool-result" }] }]), false);
  assert.equal(opensTurn(undefined), false);
});

test("a scheduler outage does not stop model requests, a scheduler decision does", async (t) => {
  const home = await temp(t);
  const chunks = async (stream) => {
    const out = [];
    for await (const chunk of stream) out.push(chunk.type);
    return out;
  };
  const model = async function* () {
    yield { type: "finish", reason: { kind: "stop" } };
  };
  const calls = [];
  const down = {
    scope: "shared",
    call: async (input) => {
      calls.push(input.action);
      throw new TypeError("fetch failed");
    },
  };
  assert.deepEqual(
    await chunks(scheduledStream({ client: down, home })(request(), model)),
    ["finish"],
  );
  assert.deepEqual(calls, ["enqueue"]);
  // Odd option values from a provider are cleaned, not refused.
  const scheduler = await createScheduler({ capacity: 1, maxPerUser: 1 });
  const seen = [];
  const local = {
    scope: "local",
    call: async (input) => {
      seen.push(input);
      if (input.action === "enqueue") return scheduler.enqueue("o", input);
      if (input.action === "heartbeat")
        return scheduler.heartbeat("o", input.id, input);
      return scheduler.finish("o", input.id, input);
    },
  };
  assert.deepEqual(
    await chunks(
      scheduledStream({ client: local, home })(
        { lane: "interactive", provider: undefined, model: "", maxTokens: 0 },
        model,
      ),
    ),
    ["finish"],
  );
  assert.equal(seen[0].provider, "unknown");
  assert.equal(seen[0].maxTokens, undefined);
  assert.equal((await scheduler.state("o")).requests[0].status, "done");
  // "Your queue is full" is an answer, not an outage.
  const full = {
    scope: "shared",
    call: async () => {
      throw Object.assign(new Error("Your queue is full."), { status: 429 });
    },
  };
  let dispatched = false;
  await assert.rejects(
    chunks(
      scheduledStream({ client: full, home })(request(), async function* () {
        dispatched = true;
      }),
    ),
    /queue is full/,
  );
  assert.equal(dispatched, false);
});

test("real loopback broker authenticates actors and scopes requests without returning tokens", async (t) => {
  const root = await temp(t);
  const broker = await createComputeBroker({
    storagePath: join(root, "broker.json"),
    capacity: 1,
    maxPerUser: 1,
  });
  t.after(() => broker.close());
  const envA = broker.environmentFor({ id: 11 }),
    envB = broker.environmentFor({ id: 22 });
  const a = await createSchedulerClient({ env: envA }),
    b = await createSchedulerClient({ env: envB });
  const queued = await a.call({ action: "enqueue", ...request() });
  assert.equal((await b.call({ action: "state" })).requests.length, 0);
  // What the Sparks serve, for the model picker: empty without a console.
  assert.deepEqual(await b.call({ action: "serving" }), { serving: [] });
  await assert.rejects(
    b.call({ action: "finish", id: queued.id, status: "done" }),
    /not found/,
  );
  const leaked = JSON.stringify(await a.call({ action: "state" }));
  assert.ok(!leaked.includes(envA.VERTEX_COMPUTE_TOKEN));
  const cors = await fetch(envA.VERTEX_COMPUTE_URL, {
    method: "POST",
    headers: {
      authorization: `Bearer ${envA.VERTEX_COMPUTE_TOKEN}`,
      origin: "https://evil.example",
    },
    body: "{}",
  });
  assert.equal(cors.status, 404);
  const hostile = await fetch(envA.VERTEX_COMPUTE_URL, {
    method: "POST",
    headers: { authorization: `Bearer ${"é".repeat(64)}` },
    body: "{}",
  });
  assert.equal(hostile.status, 401);
  const stable = broker.environmentFor({ uid: 1001 });
  assert.deepEqual(broker.environmentFor({ uid: 1001, id: 999 }), stable);
  await broker.revoke({ uid: 1001, id: 999 });
  await assert.rejects(
    (await createSchedulerClient({ env: stable })).call({ action: "state" }),
    /Invalid worker/,
  );
  await broker.revoke({ id: 11 });
  await assert.rejects(a.call({ action: "state" }), /Invalid worker/);
});

test("llm waterfall holds admission through streamed chunks and releases on finish without mutation", async (t) => {
  const home = await temp(t);
  const client = await createSchedulerClient({ home, env: {} });
  await setSessionLane(home, "example", "background");
  const middleware = scheduledStream({
    client,
    home,
    identity: async () => ({ actualModel: "engine-a", recipe: "recipe-a" }),
  });
  const options = Object.freeze({
    ...request(),
    sessionId: "example",
    messages: Object.freeze([]),
  });
  async function* next() {
    const state = await client.call({ action: "state" });
    assert.equal(state.requests[0].status, "active");
    assert.equal(state.requests[0].lane, "background");
    yield { type: "text-delta", text: "hello" };
    yield { type: "usage", usage: { inputTokens: 5, outputTokens: 1 } };
    yield { type: "finish", reason: { kind: "stop" } };
  }
  const chunks = [];
  for await (const chunk of middleware(options, next)) chunks.push(chunk);
  assert.equal(chunks[0].text, "hello");
  const state = await client.call({ action: "state" });
  assert.equal(state.requests[0].status, "done");
  assert.equal(state.requests[0].actualModel, "engine-a");
  assert.equal(state.requests[0].usage.outputTokens, 1);
});

test("cancelled queued model calls never reach their adapter", async (t) => {
  const home = await temp(t);
  const scheduler = await createScheduler({ capacity: 1, maxPerUser: 1 });
  const client = {
    call: (input) => {
      switch (input.action) {
        case "enqueue":
          return scheduler.enqueue("one", input);
        case "heartbeat":
          return scheduler.heartbeat("one", input.id);
        case "finish":
          return scheduler.finish("one", input.id, input);
      }
    },
  };
  await scheduler.enqueue("one", request());
  const control = new AbortController();
  const middleware = scheduledStream({ client, home });
  let called = false;
  const result = (async () => {
    for await (const _ of middleware(
      { ...request(), signal: control.signal },
      async function* () {
        called = true;
        yield { type: "finish", reason: { kind: "stop" } };
      },
    )) {
    }
  })();
  setTimeout(() => control.abort(new Error("user cancelled")), 50);
  await assert.rejects(result, /user cancelled/);
  assert.equal(called, false);
  assert.equal((await scheduler.state("one")).requests[0].status, "cancelled");
});

test("abandoned capacity can only be recovered early by a same-origin signed-in administrator", async (t) => {
  const { createServer } = await import("node:http");
  const root = await temp(t),
    broker = await createComputeBroker({
      storagePath: join(root, "broker.json"),
      capacity: 1,
      maxPerUser: 1,
      leaseMs: 100,
    });
  const env = broker.environmentFor({ id: 11, uid: 1001 }),
    client = await createSchedulerClient({ env });
  const request = await client.call({
    action: "enqueue",
    lane: "interactive",
    provider: "p",
    model: "m",
  });
  // The worker stops renewing: after the lease its slot is held as uncertain.
  await new Promise((resolve) => setTimeout(resolve, 160));
  let actor = { id: 22, role: "member" };
  let origin;
  const server = createServer(async (req, res) => {
    if (!(await broker.handle(req, res, { user: actor, origin }))) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal(
      (await fetch(`${origin}/api/compute-admin/state`)).status,
      403,
    );
    actor = { id: 22, role: "admin" };
    const state = await (
      await fetch(`${origin}/api/compute-admin/state`)
    ).json();
    assert.equal(state.requests[0].status, "uncertain");
    assert.equal(state.requests[0].owner, "uid:1001");
    const payload = JSON.stringify({
      action: "resolve",
      id: request.id,
      confirmStopped: true,
      evidence: "The old worker exited and the provider has no active request.",
    });
    assert.equal(
      (
        await fetch(`${origin}/api/compute-admin/act`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-harness": "1",
            origin: "https://untrusted.example",
          },
          body: payload,
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(`${origin}/api/compute-admin/act`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-harness": "1",
            origin,
          },
          body: payload,
        })
      ).status,
      200,
    );
    assert.equal(
      (await (await fetch(`${origin}/api/compute-admin/state`)).json()).requests
        .length,
      0,
    );
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await broker.close();
  }
});

test("a lease resolved while model identity loads cannot dispatch a provider request", async (t) => {
  const home = await temp(t);
  let now = 0;
  const scheduler = await createScheduler({
    capacity: 1,
    maxPerUser: 1,
    leaseMs: 100,
    now: () => now,
  });
  const client = {
    call: async (input) => {
      switch (input.action) {
        case "enqueue":
          return scheduler.enqueue("owner", input);
        case "heartbeat":
          return scheduler.heartbeat("owner", input.id, input);
        case "finish":
          return scheduler.finish("owner", input.id, input);
      }
    },
  };
  let releaseIdentity, enteredIdentity;
  const entered = new Promise((resolve) => (enteredIdentity = resolve));
  const identity = () => {
    enteredIdentity();
    return new Promise((resolve) => (releaseIdentity = resolve));
  };
  let called = false;
  const stream = scheduledStream({ client, home, identity });
  const pending = (async () => {
    for await (const _ of stream(request(), async function* () {
      called = true;
      yield { type: "finish", reason: { kind: "stop" } };
    })) {
    }
  })();
  await entered;
  now = 101;
  const state = await scheduler.state("owner");
  assert.equal(state.requests[0].status, "uncertain");
  await scheduler.resolveAny(state.requests[0].id, {
    confirmStopped: true,
    evidence: "Worker stopped",
    actor: "admin",
  });
  releaseIdentity({});
  await assert.rejects(pending, /resolved before dispatch/);
  assert.equal(called, false);
});

test("cancelling during model identity lookup is prompt and never calls the adapter", async (t) => {
  const home = await temp(t),
    client = await createSchedulerClient({ home, env: {} }),
    controller = new AbortController();
  let enteredIdentity;
  const entered = new Promise((resolve) => (enteredIdentity = resolve));
  let called = false;
  const stream = scheduledStream({
    client,
    home,
    identity: () => {
      enteredIdentity();
      return new Promise(() => {});
    },
  });
  const pending = (async () => {
    for await (const _ of stream(
      { ...request(), signal: controller.signal },
      async function* () {
        called = true;
      },
    )) {
    }
  })();
  await entered;
  controller.abort(new Error("cancel identity"));
  await assert.rejects(pending, /cancel identity/);
  assert.equal(called, false);
});

test("a stream the Spark dropped gives its slot back and fails as a retryable timeout", async (t) => {
  const home = await temp(t);
  const client = await createSchedulerClient({ home, env: {} });
  const collect = async (stream) => {
    const out = [];
    for await (const chunk of stream) out.push(chunk);
    return out;
  };
  const asked = [];
  // The connection stays open after one chunk, and no data comes again.
  async function* silent() {
    yield { type: "text-delta", text: "partial" };
    await new Promise(() => {});
  }
  const dropped = scheduledStream({
    client,
    home,
    stallMs: 40,
    checkMs: 15,
    silenceMs: 60_000,
    live: async (options) => {
      asked.push(options.model);
      return { name: "gpu-1", running: 0, waiting: 0, loading: null };
    },
  });
  const got = await collect(dropped(request(), silent));
  assert.equal(got[0].text, "partial");
  assert.equal(got.at(-1).type, "finish");
  assert.equal(got.at(-1).reason.kind, "error");
  assert.equal(got.at(-1).reason.failure.code, "TIMEOUT");
  assert.match(got.at(-1).reason.failure.message, /gpu-1 is not working on any request/);
  assert.ok(asked.length >= 2 && asked.every((model) => model === request().model));
  const state = await client.call({ action: "state" });
  assert.equal(state.requests[0].status, "failed");
  assert.equal(state.counts.active, 0);

  // A Spark still working on requests keeps the stream until the silence cap.
  const busy = scheduledStream({
    client,
    home,
    stallMs: 20,
    checkMs: 10,
    silenceMs: 150,
    live: async () => ({ name: "gpu-1", running: 1, waiting: 0, loading: null }),
  });
  const started = Date.now();
  const capped = await collect(busy(request(), silent));
  assert.ok(Date.now() - started >= 150);
  assert.match(capped.at(-1).reason.failure.message, /no data from the model for/);

  // A consumer that stops early closes the request under the wrapper.
  let closed = false;
  async function* long() {
    try {
      yield { type: "text-delta", text: "one" };
      yield { type: "text-delta", text: "two" };
    } finally {
      closed = true;
    }
  }
  for await (const chunk of busy(request(), long)) {
    assert.equal(chunk.text, "one");
    break;
  }
  assert.equal(closed, true);
  assert.equal((await client.call({ action: "state" })).counts.active, 0);
});
