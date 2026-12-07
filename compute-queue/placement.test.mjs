import test from "node:test";
import assert from "node:assert/strict";
import { createScheduler } from "./scheduler.js";
import { placementFor } from "./identity.js";

const gpu1 = { name: "gpu-1", model: "autotrust/JEV-27B-VL", routes: ["jev"], switching: null };
const gpu2 = { name: "gpu-2", model: "nvidia/Nemotron", routes: ["spark"], switching: null };
const request = (model, owner = "o") => ({ lane: "interactive", provider: "litellm", model, sessionId: `s-${owner}` });

test("a request is placed on the Spark that serves its model", () => {
  const serving = [gpu1, gpu2];
  assert.deepEqual(placementFor(serving, { provider: "litellm", model: "spark" }), { key: "gpu-2", paused: false });
  assert.deepEqual(placementFor(serving, { provider: "litellm", model: "jev" }), { key: "gpu-1", paused: false });
  // A cloud model of the same LiteLLM runs in the cloud, whatever the Sparks do.
  assert.deepEqual(placementFor(serving, { provider: "litellm", model: "claude-platform/claude-sonnet-5-5" }), { key: "cloud", paused: false });
  assert.deepEqual(placementFor(null, { provider: "litellm", model: "chatgpt/gpt-6.2-sol" }), { key: "cloud", paused: false });
  assert.equal(placementFor(serving, { provider: "openai", model: "spark" }), null);
  // The second model is in the cloud: its own place, whatever the Sparks do.
  assert.deepEqual(placementFor(serving, { provider: "second", model: "claude" }), { key: "cloud", paused: false });
  assert.deepEqual(placementFor(null, { provider: "second", model: "claude" }), { key: "cloud", paused: false });
  assert.equal(placementFor([], { provider: "litellm", model: "spark" }), null);
  const switching = { ...gpu2, switching: { title: "Start GLM 5.3", phase: "draining" } };
  assert.deepEqual(placementFor([gpu1, switching], { provider: "litellm", model: "spark" }), {
    key: "gpu-2", paused: true, reason: "Waiting for gpu-2 to finish switching models (Start GLM 5.3)",
  });
  // Mid-switch the route is gone: the one switching Spark is the one waited for.
  const loading = { ...switching, model: null, routes: [] };
  assert.equal(placementFor([gpu1, loading], { provider: "litellm", model: "spark" }).paused, true);
  assert.equal(placementFor([gpu1, loading], { provider: "litellm", model: "jev" }).paused, false);
  // A model picked mid-chat from the cloud never waits for that switch.
  assert.deepEqual(placementFor([gpu1, loading], { provider: "litellm", model: "claude-platform/claude-sonnet-5-5" }), { key: "cloud", paused: false });
  assert.equal(placementFor([gpu1, loading], { provider: "litellm", model: "spark-adapter" }).paused, true);
});

test("a harness adapter is placed on the Spark that serves it", () => {
  const withAdapter = { ...gpu2, adapters: [{ model: "spark-adapter", name: "Harness adapter" }] };
  assert.deepEqual(placementFor([gpu1, withAdapter], { provider: "litellm", model: "spark-adapter" }), { key: "gpu-2", paused: false });
});

test("cloud models keep their own slots while the Sparks switch", async () => {
  const loading = { ...gpu2, model: null, routes: [], switching: { title: "Start GLM 5.3", phase: "loading" } };
  const scheduler = await createScheduler({ capacity: 1, maxPerUser: 1, placement: (r) => placementFor([gpu1, loading], r) });
  assert.equal((await scheduler.enqueue("a", request("spark", "a"))).status, "queued", "the Spark route waits for the switch");
  assert.equal((await scheduler.enqueue("b", request("claude-platform/claude-sonnet-5-5", "b"))).status, "active", "the cloud model does not");
  assert.equal((await scheduler.enqueue("c", request("jev", "c"))).status, "active", "nor does the other Spark");
});

test("each loaded model has its own slots", async () => {
  let serving = [gpu1, gpu2];
  const scheduler = await createScheduler({ capacity: 1, maxPerUser: 1, placement: (r) => placementFor(serving, r) });
  const a = await scheduler.enqueue("a", request("spark", "a"));
  const b = await scheduler.enqueue("b", request("spark", "b"));
  const c = await scheduler.enqueue("c", request("jev", "c"));
  assert.equal(a.status, "active");
  assert.equal(b.status, "queued", "gpu-2 is full");
  assert.equal(c.status, "active", "gpu-1 has its own slot");
  await scheduler.finish("a", a.id, { status: "done" });
  assert.equal((await scheduler.heartbeat("b", b.id)).status, "active");
  // Without a console everything shares the one capacity, as before.
  serving = [];
  const plain = await createScheduler({ capacity: 1, maxPerUser: 1, placement: (r) => placementFor(serving, r) });
  assert.equal((await plain.enqueue("a", request("spark", "a"))).status, "active");
  assert.equal((await plain.enqueue("c", request("jev", "c"))).status, "queued");
});

test("a Spark that switches models starts nothing new, for a bounded time", async () => {
  let clock = 1_000_000;
  let serving = [gpu1, { ...gpu2, switching: { title: "Start GLM 5.3", phase: "draining" } }];
  const scheduler = await createScheduler({
    capacity: 2, maxPerUser: 2, leaseMs: 300_000, switchHoldMs: 60_000,
    placement: (r) => placementFor(serving, r), now: () => clock,
  });
  const held = await scheduler.enqueue("a", request("spark", "a"));
  assert.equal(held.status, "queued");
  assert.match((await scheduler.wait("a", "s-a")).hold, /gpu-2 to finish switching models \(Start GLM 5\.3\)/);
  assert.equal((await scheduler.enqueue("c", request("jev", "c"))).status, "active", "the other Spark keeps working");
  // The switch ends: the request starts and the hold is gone.
  serving = [gpu1, gpu2];
  assert.equal((await scheduler.heartbeat("a", held.id)).status, "active");
  assert.equal((await scheduler.wait("a", "s-a")).hold, null);
  // A switch that never ends does not hold a request for good.
  serving = [gpu1, { ...gpu2, switching: { title: "Stuck", phase: "loading" } }];
  const late = await scheduler.enqueue("b", request("spark", "b"));
  assert.equal(late.status, "queued");
  clock += 61_000;
  assert.equal((await scheduler.heartbeat("b", late.id)).status, "active");
});

test("requests held on a Spark never use up a person's limit for a cloud model", async () => {
  const scheduler = await createScheduler({ capacity: 3, maxPerUser: 2, placement: (r) => placementFor([gpu1, gpu2], r) });
  // Two long Spark streams of one person (a stuck adapter, sub-agents).
  assert.equal((await scheduler.enqueue("a", request("spark", "a"))).status, "active");
  assert.equal((await scheduler.enqueue("a", request("jev", "a"))).status, "active");
  // The same person switches a chat to Sonnet: it goes at once.
  const cloud = await scheduler.enqueue("a", { ...request("claude-platform/claude-sonnet-5-5", "a"), sessionId: "s-cloud" });
  assert.equal(cloud.status, "active");
  // A third Spark request still waits behind the person's limit.
  const third = await scheduler.enqueue("a", { ...request("spark", "a"), sessionId: "s-third" });
  assert.equal(third.status, "queued");
  assert.equal((await scheduler.wait("a", "s-third")).ownLimit, true);
});
