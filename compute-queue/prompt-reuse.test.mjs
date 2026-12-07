import test from "node:test";
import assert from "node:assert/strict";
import { createReuseMeter, promptParts, sharedPrefix } from "./prompt-reuse.js";
import { createScheduler, promptReuse } from "./scheduler.js";
import { scheduledStream } from "./scheduler-client.js";

const message = (role, text) => ({ id: `${role}-${text}`, role, content: [{ type: "text", text }] });
const request = (messages, extra = {}) => ({
  sessionId: "s1",
  provider: "litellm",
  model: "spark",
  system: "You are an agent.",
  tools: [{ name: "read" }, { name: "bash" }],
  messages,
  ...extra,
});

test("a request that extends the previous one shares all of it", () => {
  const meter = createReuseMeter();
  const first = [message("user", "hello")];
  const one = meter.measure(request(first));
  assert.ok(one.promptChars > 0);
  assert.equal(one.sharedChars, undefined, "nothing to compare the first request of a chat with");
  const two = meter.measure(request([...first, message("assistant", "hi"), message("user", "again")]));
  assert.equal(two.sharedChars, one.promptChars);
  assert.ok(two.promptChars > two.sharedChars);
});

test("a change early in the prompt is counted from where it happens", () => {
  const meter = createReuseMeter();
  const messages = [message("user", "hello"), message("assistant", "hi"), message("user", "again")];
  meter.measure(request(messages));
  // Another tool list: only the system prompt is read from memory.
  const tools = meter.measure(request(messages, { tools: [{ name: "read" }] }));
  assert.equal(tools.sharedChars, "You are an agent.".length);
  // Another system prompt: nothing is.
  assert.equal(meter.measure(request(messages, { system: "Changed." })).sharedChars, 0);
  // A changed early message keeps what precedes it.
  const base = promptParts(request(messages));
  const edited = promptParts(request([messages[0], message("assistant", "other"), messages[2]]));
  assert.equal(sharedPrefix(base, edited), base[0].chars + base[1].chars + base[2].chars);
});

test("chats are measured apart, and title or compaction requests are not measured", () => {
  const meter = createReuseMeter({ max: 2 });
  meter.measure(request([message("user", "a")]));
  assert.equal(meter.measure(request([message("user", "b")], { sessionId: "s2" })).sharedChars, undefined);
  assert.equal(meter.measure(request([message("user", "a")], { purpose: "session-title" })), null);
  assert.equal(meter.measure({ messages: [] }), null);
  assert.ok(meter.measure(request([message("user", "a"), message("user", "c")])).sharedChars > 0);
  // The oldest chat is forgotten beyond `max`.
  meter.measure(request([message("user", "x")], { sessionId: "s3" }));
  assert.equal(meter.measure(request([message("user", "b")], { sessionId: "s2" })).sharedChars, undefined);
});

test("the receipt of a turn and the summary carry the reuse of its model calls", async () => {
  const scheduler = await createScheduler({ capacity: 2, maxPerUser: 2 });
  const client = {
    scope: "local",
    call: async (input) => {
      if (input.action === "enqueue") return scheduler.enqueue("o", input);
      if (input.action === "heartbeat") return scheduler.heartbeat("o", input.id, input);
      return scheduler.finish("o", input.id, input);
    },
  };
  const stream = scheduledStream({ client, home: "/nonexistent" });
  const model = (usage) => async function* () {
    yield { type: "usage", usage };
    yield { type: "finish", reason: { kind: "stop" } };
  };
  const first = [message("user", "hello")];
  for await (const _ of stream(request(first), model({ inputTokens: 100, outputTokens: 5 }))) { /* drain */ }
  let wait = await scheduler.wait("o", "s1");
  assert.equal(wait.last.calls, 1);
  assert.equal(wait.last.sharedChars, undefined);
  const second = [...first, message("assistant", "hi"), message("tool", "again")];
  for await (const _ of stream(request(second), model({ inputTokens: 20, outputTokens: 5, cacheReadTokens: 80 }))) { /* drain */ }
  wait = await scheduler.wait("o", "s1");
  assert.equal(wait.last.calls, 2);
  assert.ok(wait.last.sharedChars > 0 && wait.last.sharedChars < wait.last.promptChars);
  assert.equal(wait.last.cachedTokens, 80);
  assert.equal(wait.last.promptTokens, 200);
  const summary = await scheduler.reuse();
  assert.equal(summary.calls, 2);
  assert.equal(summary.sharedChars, wait.last.sharedChars);
  assert.deepEqual(promptReuse([{ usage: { inputTokens: 5 } }]), {});
});
