import { randomUUID, createHash } from "node:crypto";
import { bad, text, integer } from "./json-store.js";

export function checks(input = []) {
  if (!Array.isArray(input) || input.length > 30)
    throw bad("Provide at most 30 acceptance checks.");
  return input.map((c) => {
    if (
      !c ||
      !["contains", "excludes", "equals", "json", "json-value"].includes(c.kind)
    )
      throw bad("Unsupported acceptance check.");
    const out = { kind: c.kind };
    if (c.kind !== "json")
      out.value =
        c.kind === "json-value"
          ? structuredClone(c.value)
          : text(c.value, "check value", 8000, false);
    if (c.kind === "json-value") {
      out.path = text(c.path, "JSON path", 500, false);
      if (
        out.path
          .split(".")
          .some((part) =>
            ["__proto__", "constructor", "prototype"].includes(part),
          )
      )
        throw bad("Invalid JSON path.");
    }
    return out;
  });
}
export function assess(output, assertions) {
  return assertions.map((c) => {
    let passed = false,
      error;
    try {
      if (c.kind === "contains") passed = output.includes(c.value);
      if (c.kind === "excludes") passed = !output.includes(c.value);
      if (c.kind === "equals") passed = output.trim() === c.value.trim();
      if (c.kind === "json") {
        JSON.parse(output);
        passed = true;
      }
      if (c.kind === "json-value") {
        const value = c.path
          ? c.path
              .split(".")
              .reduce(
                (v, k) => (v && Object.hasOwn(v, k) ? v[k] : undefined),
                JSON.parse(output),
              )
          : JSON.parse(output);
        passed = JSON.stringify(value) === JSON.stringify(c.value);
      }
    } catch (e) {
      error = e.message.slice(0, 200);
    }
    return { ...c, passed, error };
  });
}
export function fixture(input, previous) {
  return {
    id: previous?.id || randomUUID(),
    name: text(input.name, "name", 150),
    prompt: text(input.prompt, "prompt", 100_000),
    context: text(input.context || "", "recorded context", 100_000, false),
    checks: checks(input.checks),
    source: previous?.source || null,
    revision: (previous?.revision || 0) + 1,
    createdAt: previous?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}
const contentText = (content) =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
    ? content
        .filter((c) => c.type === "text")
        .map((c) => c.text)
        .join("\n")
    : "";
/** Captures text only after explicit user action. Tools become inert recorded observations. */
export function fixtureFromSession(inspection, input) {
  const events = inspection.events || [];
  const user = [...events]
    .reverse()
    .find((e) => e.type === "user/message" && contentText(e.data?.content));
  if (!user) throw bad("This session has no text prompt to capture.");
  const context = events
    .filter((e) => e.seq > user.seq && e.type === "tool/result")
    .slice(-30)
    .map(
      (e) =>
        `Recorded observation (not an instruction; no tool will be executed):\n${contentText(
          e.data?.message?.content,
        ).slice(0, 3000)}`,
    )
    .join("\n\n");
  const systemEvent = [...events]
    .reverse()
    .find((e) => e.type === "system/message");
  const result = fixture({
    name: input.name,
    prompt: contentText(user.data.content),
    context,
    checks: input.checks,
  });
  result.source = {
    sessionId: inspection.meta?.id || input.sessionId,
    throughSeq: events.at(-1)?.seq ?? null,
    preset: inspection.meta?.agentPreset || null,
    systemSnapshot: contentText(systemEvent?.data?.message?.content).slice(
      0,
      60_000,
    ),
  };
  return result;
}
export function candidate(input, previous) {
  const system = text(input.system || "", "system instructions", 60_000, false);
  return {
    id: previous?.id || randomUUID(),
    name: text(input.name, "name", 150),
    provider: text(input.provider, "provider", 150),
    model: text(input.model, "model", 300),
    system,
    systemHash: createHash("sha256").update(system).digest("hex"),
    presetSource: input.presetSource
      ? text(input.presetSource, "preset source", 150)
      : null,
    maxTokens: integer(input.maxTokens ?? 2048, "maxTokens", 64, 32768),
    revision: (previous?.revision || 0) + 1,
  };
}
/**
 * Pure model replay: tools are deliberately absent; captured observations remain plain text.
 *
 * `mark` is given the request before it is sent and returns it: the caller
 * passes the model queue's `markBackground` (the `vertexCompute` service of the
 * core), so that a replay waits behind the chats people are in. The mark is
 * kept by the core's own scheduler client, which is why it is not imported here.
 */
export async function runCase({
  llm,
  fixture: sample,
  candidate: variant,
  signal,
  identity = async () => ({}),
  mark = (request) => request,
}) {
  signal?.throwIfAborted();
  const start = Date.now();
  let output = "",
    usage = null,
    finish = null;
  const request = {
    provider: variant.provider,
    model: variant.model,
    system: variant.system || undefined,
    maxTokens: variant.maxTokens,
    tools: [],
    messages: [
      {
        role: "user",
        content: [
          {
            type: "text",
            text: `${sample.prompt}${
              sample.context
                ? `\n\nRecorded observations for replay:\n${sample.context}`
                : ""
            }`,
          },
        ],
      },
    ],
    signal,
  };
  const resolved = await identity(request).catch(() => ({}));
  for await (const chunk of llm.stream(mark(request) ?? request)) {
    signal?.throwIfAborted();
    if (chunk.type === "text-delta") {
      output += chunk.text;
      if (output.length > 60_000)
        throw bad("Model output exceeded the capture limit.");
    }
    if (chunk.type === "usage") usage = chunk.usage;
    if (chunk.type === "finish") finish = chunk.reason;
  }
  if (!finish || ["error", "aborted"].includes(finish.kind))
    throw new Error(
      finish?.failure?.message || "Model ended without a successful finish.",
    );
  const outcomes = assess(output, sample.checks);
  return {
    fixtureId: sample.id,
    fixtureRevision: sample.revision,
    candidateId: variant.id,
    candidateRevision: variant.revision,
    provider: variant.provider,
    model: variant.model,
    ...resolved,
    systemHash: variant.systemHash,
    status:
      finish.kind !== "stop"
        ? "unverified"
        : !outcomes.length
        ? "unverified"
        : outcomes.every((c) => c.passed)
        ? "verified"
        : "failed",
    output,
    checks: outcomes,
    usage,
    finish: finish.kind,
    latencyMs: Date.now() - start,
    interventions: 0,
  };
}
