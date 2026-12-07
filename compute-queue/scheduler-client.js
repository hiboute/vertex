import { join } from "node:path";
import { homedir } from "node:os";
import { jsonStore, bad, text } from "./store.js";
import { createScheduler } from "./scheduler.js";
import { createReuseMeter } from "./prompt-reuse.js";
const stores = new Map();
const backgroundRequests = new WeakSet();
export function markBackgroundRequest(options) {
  backgroundRequests.add(options);
  return options;
}
export const dshHome = () => process.env.DSH_HOME || join(homedir(), ".dsh");
function laneStore(home) {
  if (!stores.has(home))
    stores.set(home, jsonStore(join(home, "compute-lab", "lanes.json"), {}));
  return stores.get(home);
}
export async function setSessionLane(home = dshHome(), sessionId, lane) {
  text(sessionId, "sessionId", 150);
  if (!["interactive", "background"].includes(lane)) throw bad("Invalid lane.");
  return laneStore(home).update((data) => {
    data[sessionId] = lane;
    return { sessionId, lane };
  });
}
export async function getSessionLane(home, sessionId) {
  const lanes = await laneStore(home).read();
  // Only a lane that was set: an id such as "constructor" names something every object has.
  return (Object.hasOwn(lanes, sessionId) && lanes[sessionId]) || "interactive";
}
export async function createSchedulerClient({
  home = dshHome(),
  env = process.env,
  fetchImpl = fetch,
} = {}) {
  const url = env.VERTEX_COMPUTE_URL,
    token = env.VERTEX_COMPUTE_TOKEN;
  if (Boolean(url) !== Boolean(token))
    throw new Error("Incomplete shared compute broker configuration.");
  if (url) {
    const parsed = new URL(url);
    if (
      parsed.protocol !== "http:" ||
      parsed.hostname !== "127.0.0.1" ||
      parsed.pathname !== "/compute" ||
      parsed.username ||
      parsed.password
    )
      throw new Error("The compute broker must use its loopback URL.");
    return {
      scope: "shared",
      call: async (input, signal) => {
        const response = await fetchImpl(url, {
          method: "POST",
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": "application/json",
          },
          body: JSON.stringify(input),
          signal: signal
            ? AbortSignal.any([signal, AbortSignal.timeout(5000)])
            : AbortSignal.timeout(5000),
          redirect: "error",
        });
        const data = await response.json();
        if (!response.ok)
          throw bad(
            data.error || "Compute broker unavailable.",
            response.status,
          );
        return data;
      },
    };
  }
  const scheduler = await createScheduler({
    storagePath: join(home, "compute-lab", "scheduler.json"),
  });
  return {
    scope: "local",
    call: async (input) => {
      switch (input.action) {
        case "enqueue":
          return scheduler.enqueue("local", input);
        case "heartbeat":
          return scheduler.heartbeat("local", input.id, input);
        case "finish":
          return scheduler.finish("local", input.id, input);
        case "cancel":
          return scheduler.cancel("local", input.id);
        case "resolve":
          return scheduler.resolve("local", input.id, input);
        case "state":
          return scheduler.state("local");
        case "wait":
          return scheduler.wait("local", input.sessionId);
        default:
          throw bad("Unknown scheduler action.");
      }
    },
  };
}
export function delay(ms, signal) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason || new Error("Cancelled."));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
/**
 * A broker answer of 4xx is a decision (queue full, unknown lease, revoked
 * worker). Anything else (no answer, a timeout, a 5xx, a failed state write)
 * is the scheduler itself being unavailable.
 */
const isOutage = (error) => !(error?.status >= 400 && error.status < 500);
/** True when the request opens a turn: its last message is the person's, not a tool result. */
export const opensTurn = (messages) => {
  const last = Array.isArray(messages) ? messages.at(-1) : null;
  if (!last || last.role !== "user") return false;
  return !(
    Array.isArray(last.content) &&
    last.content.some((part) => /tool/i.test(String(part?.type ?? "")))
  );
};
const label = (value, max) => {
  const out = typeof value === "string" ? value.trim().slice(0, max) : "";
  return out || "unknown";
};
let warnedAt = 0;
function warnUnscheduled(error) {
  if (Date.now() - warnedAt < 60_000) return;
  warnedAt = Date.now();
  console.error(
    `[compute-lab] scheduler unavailable, model request sent without a lease: ${
      error?.message ?? error
    }`,
  );
}
/**
 * The failure a stalled answer ends with: dsh retries TIMEOUT in the same
 * turn, and llm-stream-retry knows the "stream ended before" wording.
 */
export function stalledFinish(reason) {
  return {
    type: "finish",
    reason: {
      kind: "error",
      failure: {
        message: `The model stream ended before the answer: ${reason}.`,
        code: "TIMEOUT",
      },
    },
  };
}
/**
 * Wraps pinned dsh 0.2.1's llm/stream waterfall without mutating its frozen GenerateOptions.
 *
 * Scheduling orders model requests; it is not what makes them possible. When
 * the scheduler cannot be reached the request is sent without a lease, so a
 * scheduler outage never stops every chat.
 *
 * A held lease is renewed for as long as the stream is open, so a stream that
 * the model server dropped while the connection to LiteLLM stayed open would
 * hold its slot until LiteLLM's own timeout (30 min). While the wrapper waits
 * for a chunk it watches the silence: after `stallMs` it asks `live` what the
 * Spark is doing, and two answers in a row of "nothing running, nothing
 * waiting, not loading" end the stream; `silenceMs` of no data ends it
 * whatever the Spark says. The slot is given back and dsh retries the call.
 */
export function scheduledStream({
  client,
  home,
  identity = async () => ({}),
  meter = createReuseMeter(),
  live = null,
  stallMs = 90_000,
  silenceMs = 15 * 60_000,
  checkMs = 30_000,
  now = Date.now,
}) {
  return async function* (options, next) {
    let reuse = null;
    try {
      reuse = meter.measure(options);
    } catch {
      /* a measure, never a reason to hold a request */
    }
    let lease,
      heartbeat,
      watchdog,
      iterator,
      exhausted = false,
      abandoned = false,
      status = "failed",
      error,
      usage;
    const lane =
      options.purpose || backgroundRequests.has(options)
        ? "background"
        : await getSessionLane(home, options.sessionId).catch(
            () => "interactive",
          );
    const outage = (failure) => {
      if (options.signal?.aborted || !isOutage(failure)) throw failure;
      warnUnscheduled(failure);
    };
    try {
      options.signal?.throwIfAborted();
      try {
        lease = await client.call(
          {
            action: "enqueue",
            sessionId:
              typeof options.sessionId === "string" && options.sessionId.trim()
                ? options.sessionId.trim().slice(0, 150)
                : undefined,
            lane,
            // A title or a compaction is asked beside a turn, it does not open one.
            turnStart: !options.purpose && opensTurn(options.messages),
            provider: label(options.provider, 150),
            model: label(options.model, 300),
            maxTokens:
              Number.isSafeInteger(options.maxTokens) &&
              options.maxTokens >= 1 &&
              options.maxTokens <= 1_000_000
                ? options.maxTokens
                : undefined,
          },
          options.signal,
        );
      } catch (failure) {
        outage(failure);
      }
      let misses = 0;
      while (lease?.status === "queued") {
        await delay(400, options.signal);
        try {
          lease = await client.call(
            { action: "heartbeat", id: lease.id },
            options.signal,
          );
          misses = 0;
        } catch (failure) {
          outage(failure);
          // The lease expires by itself on the scheduler's side.
          if (++misses >= 5) lease = undefined;
        }
      }
      if (!lease) {
        options.signal?.throwIfAborted();
        yield* next();
        return;
      }
      if (lease.status !== "active")
        throw new Error(`Inference request ${lease.status}.`);
      let identityAbort;
      const timeout = AbortSignal.timeout(3000);
      const identitySignal = options.signal
        ? AbortSignal.any([options.signal, timeout])
        : timeout;
      identitySignal.throwIfAborted();
      const pendingIdentity = new Promise((resolve, reject) => {
        identityAbort = () =>
          options.signal?.aborted ? reject(options.signal.reason) : resolve({});
        identitySignal.addEventListener("abort", identityAbort, { once: true });
        Promise.resolve()
          .then(() => identity(options))
          .then(resolve, () => resolve({}));
      });
      let resolved;
      try {
        resolved = await pendingIdentity;
      } finally {
        identitySignal.removeEventListener("abort", identityAbort);
      }
      try {
        lease = await client.call(
          { action: "heartbeat", id: lease.id, ...resolved },
          options.signal,
        );
      } catch (failure) {
        outage(failure);
      }
      if (lease.status !== "active")
        throw new Error(`Inference request ${lease.status} before dispatch.`);
      options.signal?.throwIfAborted();
      // Failed renewal never opens another slot: broker holds expired streams as uncertain.
      heartbeat = setInterval(() => {
        client.call({ action: "heartbeat", id: lease.id }).catch(() => {});
      }, 10_000);
      heartbeat.unref?.();
      // Silence is only counted while this wrapper waits for the model, never
      // while the consumer takes its time with a chunk.
      let waitingSince = null,
        idleChecks = 0,
        checking = false,
        stalled = null,
        onStall = null;
      // One waiter at a time: nothing stays registered once a chunk arrived.
      const trip = (reason) => {
        // A chunk that came in meanwhile wins: the stream is not stalled.
        if (waitingSince === null) return;
        stalled ??= reason;
        onStall?.(stalled);
      };
      watchdog = setInterval(async () => {
        if (waitingSince === null || checking) return;
        const silent = now() - waitingSince;
        if (silent >= silenceMs)
          return trip(`no data from the model for ${Math.round(silent / 1000)} s`);
        if (silent < stallMs || !live) {
          idleChecks = 0;
          return;
        }
        checking = true;
        try {
          const spark = await live({ provider: options.provider, model: options.model });
          const idle =
            spark &&
            spark.running === 0 &&
            (spark.waiting ?? 0) === 0 &&
            !spark.loading;
          idleChecks = idle && waitingSince !== null ? idleChecks + 1 : 0;
          if (idleChecks >= 2)
            trip(
              `no data for ${Math.round((now() - waitingSince) / 1000)} s and ${spark.name || "the Spark"} is not working on any request`,
            );
        } catch {
          idleChecks = 0;
        } finally {
          checking = false;
        }
      }, checkMs);
      watchdog.unref?.();
      iterator = next()[Symbol.asyncIterator]();
      for (;;) {
        waitingSince = now();
        const pending = iterator.next();
        let step;
        try {
          step = await new Promise((resolve, reject) => {
            onStall = (stall) => resolve({ stall });
            pending.then(resolve, reject);
            if (stalled) resolve({ stall: stalled });
          });
        } finally {
          onStall = null;
        }
        waitingSince = null;
        idleChecks = 0;
        if (step.stall) {
          abandoned = true;
          // The request under it cannot be aborted from here (the options and
          // their signal are frozen): leave it to end on its own, without
          // its slot.
          pending.catch(() => {});
          Promise.resolve()
            .then(() => iterator.return?.())
            .catch(() => {});
          const chunk = stalledFinish(step.stall);
          status = "failed";
          error = chunk.reason.failure.message;
          console.error(`[compute-lab] ${error}`);
          yield chunk;
          break;
        }
        if (step.done) {
          exhausted = true;
          break;
        }
        const chunk = step.value;
        if (chunk.type === "usage") usage = chunk.usage;
        if (chunk.type === "finish") {
          status = ["error", "aborted"].includes(chunk.reason?.kind)
            ? chunk.reason.kind === "aborted"
              ? "cancelled"
              : "failed"
            : "done";
          error =
            chunk.reason?.failure?.message ||
            chunk.reason?.message ||
            chunk.reason?.error?.message;
        }
        yield chunk;
      }
    } catch (failure) {
      error = failure.message;
      if (options.signal?.aborted) status = "cancelled";
      throw failure;
    } finally {
      clearInterval(heartbeat);
      clearInterval(watchdog);
      // A consumer that stopped early closes the request under it too, as a
      // for-await loop would (a stalled one is left to end on its own).
      if (iterator && !exhausted && !abandoned)
        await Promise.resolve()
          .then(() => iterator.return?.())
          .catch(() => {});
      if (lease) {
        // One retry: a lost finish would hold the slot until it expires.
        const finish = () =>
          client.call({
            action: "finish",
            id: lease.id,
            status,
            error,
            usage: usage || reuse ? { ...usage, ...reuse } : undefined,
          });
        await finish().catch(finish).catch(() => {});
      }
    }
  };
}
