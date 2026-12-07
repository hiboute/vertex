/** Set DSH_NODE_PATH to the pinned dsh installation's node_modules. */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createSchedulerClient,
  scheduledStream,
  markBackgroundRequest,
} from "./scheduler-client.js";
const root = process.env.DSH_NODE_PATH;
test(
  "pinned dsh LlmRuntime invokes real stream admission middleware",
  { skip: !root },
  async (t) => {
    const require = createRequire(join(root, "../package.json"));
    const { Context } = await import(require.resolve("@deepseek-ai/cordis"));
    const { LlmRuntime, LlmAdapter } = await import(
      require.resolve("@deepseek-ai/dsh-llm")
    );
    const home = await mkdtemp(join(tmpdir(), "vertex-pinned-"));
    t.after(() => rm(home, { recursive: true, force: true }));
    const client = await createSchedulerClient({ home, env: {} });
    const ctx = new Context();
    const llm = new LlmRuntime(ctx);
    let requests = 0;
    const registration = llm.registerAdapter(
      ["fixture"],
      new (class extends LlmAdapter {
        async *stream(options) {
          requests++;
          const state = await client.call({ action: "state" });
          assert.equal(state.requests[0].status, "active");
          assert.equal(state.requests[0].lane, "background");
          assert.equal(options.model, "model-a");
          yield { type: "text-delta", index: 0, text: "working" };
          yield { type: "finish", reason: { kind: "stop" } };
        }
      })(),
    );
    const dispose = ctx.on("llm/stream", scheduledStream({ client, home }));
    const results = [];
    for await (const chunk of llm.stream(
      markBackgroundRequest({
        provider: "fixture",
        model: "model-a",
        messages: [{ role: "user", content: [{ type: "text", text: "Work" }] }],
      }),
    ))
      results.push(chunk);
    assert.equal(requests, 1);
    assert.equal(results[0].text, "working");
    assert.equal(
      (await client.call({ action: "state" })).requests[0].status,
      "done",
    );
    dispose();
    registration();
  },
);
