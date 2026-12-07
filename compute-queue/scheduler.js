import { randomUUID } from "node:crypto";
import { bad, integer, text, jsonStore } from "./store.js";

const HOLDING = new Set(["active", "uncertain"]);
const TERMINAL = new Set(["done", "failed", "cancelled", "resolved"]);
/**
 * A single shared admission authority.
 *
 * A lease whose worker stops renewing becomes "uncertain" and keeps its slot,
 * but only for uncertainHoldMs: a slot nobody renews is released by itself, so
 * a crashed worker or one lost `finish` call can never block inference for
 * good. A person can still release it sooner with `resolve`.
 *
 * The scheduler lives in the process that supervises its workers (the gate for
 * every dsh, or dsh itself for its own streams). When that process starts
 * again, the workers of the previous one are gone and so are their streams:
 * leases left over from it are closed at start instead of being held.
 */
/**
 * What the model calls of a turn could reuse of the previous request
 * (`sharedChars` of `promptChars`, counted by the stream wrapper), and what
 * the engine says it did reuse when it reports cached prompt tokens.
 */
export function promptReuse(calls) {
  const out = {};
  const measured = calls.filter(
    (r) =>
      Number.isFinite(r.usage?.sharedChars) && r.usage?.promptChars > 0,
  );
  if (measured.length) {
    out.promptChars = measured.reduce((n, r) => n + r.usage.promptChars, 0);
    out.sharedChars = measured.reduce((n, r) => n + r.usage.sharedChars, 0);
  }
  const cached = calls.filter((r) => r.usage?.cacheReadTokens > 0);
  if (cached.length) {
    out.cachedTokens = cached.reduce((n, r) => n + r.usage.cacheReadTokens, 0);
    out.promptTokens = calls.reduce(
      (n, r) =>
        n +
        (r.usage?.inputTokens ?? 0) +
        (r.usage?.cacheReadTokens ?? 0) +
        (r.usage?.cacheWriteTokens ?? 0),
      0,
    );
  }
  return out;
}
export async function createScheduler({
  storagePath,
  capacity = 3,
  maxPerUser = 2,
  leaseMs = 45_000,
  uncertainHoldMs = 120_000,
  switchHoldMs = 20 * 60_000,
  placement = () => null,
  /**
   * A limit of its own for one owner (a whole number), or null for
   * `maxPerUser`. Asked at each admission, so a change applies at once.
   */
  ownerLimit = () => null,
  now = Date.now,
} = {}) {
  integer(capacity, "capacity", 1, 64);
  integer(maxPerUser, "maxPerUser", 1, capacity);
  integer(leaseMs, "leaseMs", 100, 300_000);
  integer(uncertainHoldMs, "uncertainHoldMs", 0, 3_600_000);
  const store = storagePath
    ? jsonStore(storagePath, { version: 1, requests: [] })
    : null;
  const data = store ? await store.read() : { version: 1, requests: [] };
  for (const request of data.requests) {
    if (request.status === "active" || request.status === "uncertain") {
      request.status = "failed";
      request.error =
        "Scheduler restarted: the worker that held this lease stopped with it.";
      request.finishedAt = now();
    }
    if (request.status === "queued") {
      request.status = "cancelled";
      request.error = "Scheduler restarted before admission.";
      request.finishedAt = now();
    }
  }
  const capOf = (owner) => {
    let own = null;
    try {
      own = ownerLimit(owner);
    } catch {
      /* unknown: the shared limit */
    }
    return Number.isSafeInteger(own) && own >= 1
      ? Math.min(own, capacity)
      : maxPerUser;
  };
  let tail = Promise.resolve();
  const save = async () => {
    if (store)
      await store.update((current) =>
        Object.assign(current, structuredClone(data)),
      );
  };
  await save();
  const prune = () => {
    const terminal = data.requests.filter((r) => TERMINAL.has(r.status));
    const keep = new Set(terminal.slice(-250).map((r) => r.id));
    data.requests = data.requests.filter(
      (r) => !TERMINAL.has(r.status) || keep.has(r.id),
    );
  };
  function advance() {
    const at = now();
    for (const r of data.requests) {
      if (r.status === "active" && at - r.heartbeatAt > leaseMs) {
        r.status = "uncertain";
        r.uncertainAt = at;
        r.error =
          "The worker stopped renewing its lease. Its slot is held until the stream is confirmed stopped, or released by itself shortly.";
      }
      if (
        r.status === "uncertain" &&
        at - (r.uncertainAt ?? r.heartbeatAt ?? 0) >= uncertainHoldMs
      ) {
        r.status = "resolved";
        r.resolution = `Released automatically: no renewal for ${Math.round(
          (at - (r.heartbeatAt ?? at)) / 1000,
        )} s.`;
        r.resolvedBy = "scheduler";
        r.finishedAt = at;
      }
      if (r.status === "queued" && at - r.heartbeatAt > leaseMs) {
        r.status = "cancelled";
        r.error = "Queued worker disconnected.";
        r.finishedAt = at;
      }
    }
    let held = data.requests.filter((r) => HOLDING.has(r.status));
    // Age background work into the interactive lane after 60s, then FIFO. Per-user cap prevents monopolies.
    const rank = (r) =>
      r.lane === "interactive" || at - r.queuedAt >= 60_000 ? 0 : 1;
    const queued = data.requests
      .filter((r) => r.status === "queued")
      .sort(
        (a, b) =>
          rank(a) - rank(b) || a.queuedAt - b.queuedAt || a.order - b.order,
      );
    // `capacity` counts per place (the Spark that serves the model, when the
    // caller knows it): two loaded models do not share three slots. A place
    // that is switching models starts nothing new, so the switch can drain;
    // after `switchHoldMs` a request goes anyway.
    for (const r of queued) {
      let place = null;
      try {
        place = placement(r);
      } catch {
        /* unknown: one place for all */
      }
      const key = typeof place?.key === "string" ? place.key : "";
      if (place?.paused && at - r.queuedAt < switchHoldMs) {
        r.hold = String(place.reason || "The model is being switched.").slice(0, 200);
        continue;
      }
      delete r.hold;
      if (held.filter((h) => (h.place ?? "") === key).length >= capacity)
        continue;
      // A person's limit counts the Sparks and the cloud apart: requests
      // stuck on a Spark never hold back a chat switched to a cloud model.
      const cloud = (k) => k === "cloud";
      if (
        held.filter((h) => h.owner === r.owner && cloud(h.place ?? "") === cloud(key)).length >=
        capOf(r.owner)
      )
        continue;
      if (key) r.place = key;
      r.status = "active";
      r.startedAt = at;
      r.heartbeatAt = at;
      held.push(r);
    }
    prune();
  }
  const mutate = (fn) => {
    const result = tail.then(async () => {
      advance();
      const value = fn();
      advance();
      await save();
      return structuredClone(value);
    });
    tail = result.catch(() => {});
    return result;
  };
  const owned = (owner, key) => {
    const r = data.requests.find(
      (item) => item.id === key && item.owner === owner,
    );
    if (!r) throw bad("Request not found.", 404);
    return r;
  };
  const publicRequest = (r) => {
    const { owner, ...rest } = r;
    return rest;
  };
  return {
    leaseMs,
    async enqueue(owner, input) {
      text(owner, "owner", 150);
      return mutate(() => {
        const pending = data.requests.filter(
          (r) => r.owner === owner && !TERMINAL.has(r.status),
        );
        if (pending.length >= 40) throw bad("Your queue is full.", 429);
        if (!["interactive", "background"].includes(input.lane))
          throw bad("Choose an interactive or background lane.");
        const at = now();
        const r = {
          id: randomUUID(),
          owner,
          order:
            data.requests.reduce((m, x) => Math.max(m, x.order || 0), 0) + 1,
          sessionId: input.sessionId
            ? text(input.sessionId, "sessionId", 150)
            : null,
          lane: input.lane,
          // The first model call of a turn (the person's message is last).
          turnStart:
            typeof input.turnStart === "boolean" ? input.turnStart : undefined,
          provider: text(input.provider, "provider", 150),
          model: text(input.model, "model", 300),
          actualModel: null,
          recipe: null,
          status: "queued",
          queuedAt: at,
          heartbeatAt: at,
          maxTokens:
            input.maxTokens == null
              ? null
              : integer(input.maxTokens, "maxTokens", 1, 1_000_000),
        };
        data.requests.push(r);
        advance();
        return publicRequest(r);
      });
    },
    async heartbeat(owner, key, identity = {}) {
      return mutate(() => {
        const r = owned(owner, key);
        if (r.status === "uncertain") {
          // The worker is renewing again, so it is alive: it keeps its slot.
          r.status = "active";
          delete r.uncertainAt;
          delete r.error;
        }
        if (r.status === "queued" || r.status === "active")
          r.heartbeatAt = now();
        for (const field of ["actualModel", "recipe"])
          if (typeof identity[field] === "string")
            r[field] = text(identity[field], field, 300, false);
        if (Number.isFinite(identity.identityObservedAt))
          r.identityObservedAt = identity.identityObservedAt;
        if (["spark-console", "unavailable"].includes(identity.identitySource))
          r.identitySource = identity.identitySource;
        return publicRequest(r);
      });
    },
    async finish(owner, key, outcome = {}) {
      return mutate(() => {
        const r = owned(owner, key);
        if (TERMINAL.has(r.status)) return publicRequest(r);
        r.status = ["done", "failed", "cancelled"].includes(outcome.status)
          ? outcome.status
          : "failed";
        r.finishedAt = now();
        r.error =
          typeof outcome.error === "string"
            ? outcome.error.slice(0, 500)
            : null;
        if (outcome.usage && typeof outcome.usage === "object") {
          r.usage = Object.fromEntries(
            Object.entries(outcome.usage).filter(
              ([k, v]) =>
                /^[A-Za-z][A-Za-z0-9]*$/.test(k) &&
                Number.isFinite(v) &&
                v >= 0,
            ),
          );
        }
        return publicRequest(r);
      });
    },
    async cancel(owner, key) {
      return mutate(() => {
        const r = owned(owner, key);
        if (HOLDING.has(r.status))
          throw bad(
            "Stop the session first. Active stream capacity cannot be released by cancelling a queue entry.",
            409,
          );
        if (r.status === "queued") {
          r.status = "cancelled";
          r.finishedAt = now();
        }
        return publicRequest(r);
      });
    },
    async resolve(owner, key, input) {
      return mutate(() => {
        const r = owned(owner, key);
        if (r.status !== "uncertain")
          throw bad("Only uncertain requests need resolution.", 409);
        if (input.confirmStopped !== true)
          throw bad("Confirm the previous stream has stopped.");
        r.resolution = text(input.evidence, "evidence", 1000);
        r.status = "resolved";
        r.finishedAt = now();
        return publicRequest(r);
      });
    },
    async state(owner) {
      return mutate(() => ({
        capacity,
        maxPerUser,
        leaseMs,
        uncertainHoldMs,
        counts: {
          queued: data.requests.filter((r) => r.status === "queued").length,
          active: data.requests.filter((r) => r.status === "active").length,
          uncertain: data.requests.filter((r) => r.status === "uncertain")
            .length,
        },
        requests: data.requests
          .filter((r) => r.owner === owner)
          .map(publicRequest)
          .reverse(),
      }));
    },
    /**
     * What one session is waiting for right now: its newest live request, and
     * for a queued one how many requests of anyone are granted before it.
     */
    async wait(owner, sessionId) {
      text(sessionId, "sessionId", 150);
      return mutate(() => {
        const live = data.requests
          .filter(
            (r) =>
              r.owner === owner &&
              r.sessionId === sessionId &&
              !TERMINAL.has(r.status),
          )
          .sort((x, y) => y.order - x.order)[0];
        if (!live) {
          // The receipt of the last turn: its model calls go back to the one
          // that opened the turn. Requests recorded before turns were marked
          // are grouped by time (five minutes apart at most).
          const done = data.requests
            .filter(
              (r) =>
                r.owner === owner &&
                r.sessionId === sessionId &&
                TERMINAL.has(r.status) &&
                r.startedAt &&
                r.finishedAt,
            )
            .sort((x, y) => x.queuedAt - y.queuedAt);
          if (!done.length) return { status: "idle" };
          let first = done.length - 1;
          const marked = done.some((r) => r.turnStart !== undefined);
          while (
            first > 0 &&
            (marked
              ? !done[first].turnStart
              : done[first].queuedAt - done[first - 1].finishedAt < 5 * 60_000)
          )
            first--;
          const calls = done.slice(first);
          return {
            status: "idle",
            last: {
              calls: calls.length,
              waitedMs: calls.reduce((n, r) => n + (r.startedAt - r.queuedAt), 0),
              modelMs: calls.reduce((n, r) => n + (r.finishedAt - r.startedAt), 0),
              finishedAt: calls.at(-1).finishedAt,
              ...promptReuse(calls),
            },
          };
        }
        const at = now();
        const rank = (r) =>
          r.lane === "interactive" || at - r.queuedAt >= 60_000 ? 0 : 1;
        const before = (x, y) =>
          rank(x) - rank(y) || x.queuedAt - y.queuedAt || x.order - y.order;
        const ahead =
          live.status === "queued"
            ? data.requests.filter(
                (r) =>
                  r.status === "queued" && r.id !== live.id && before(r, live) < 0,
              ).length
            : 0;
        let livePlace = live.place ?? "";
        if (live.status === "queued")
          try {
            livePlace = placement(live)?.key ?? "";
          } catch {
            /* unknown: one place for all */
          }
        const mine = data.requests.filter(
          (r) =>
            r.owner === owner &&
            HOLDING.has(r.status) &&
            ((r.place ?? "") === "cloud") === (livePlace === "cloud"),
        ).length;
        return {
          status: live.status,
          lane: live.lane,
          provider: live.provider,
          model: live.model,
          queuedAt: live.queuedAt,
          startedAt: live.startedAt ?? null,
          ahead,
          // Held while its Spark switches models.
          hold: live.status === "queued" ? (live.hold ?? null) : null,
          // Waiting behind one's own requests, not behind other people.
          ownLimit: live.status === "queued" && mine >= capOf(owner),
          ownMax: capOf(owner),
          capacity,
          now: at,
        };
      });
    },
    /** How many requests each owner has running now: `{owner: count}`. */
    async holding() {
      return mutate(() => {
        const out = {};
        for (const r of data.requests)
          if (HOLDING.has(r.status)) out[r.owner] = (out[r.owner] ?? 0) + 1;
        return out;
      });
    },
    /** Prompt reuse over the finished requests still on record. */
    async reuse() {
      return mutate(() => {
        const done = data.requests.filter((r) => r.status === "done");
        return { calls: done.length, ...promptReuse(done) };
      });
    },
    async adminState() {
      return mutate(() => ({
        capacity,
        maxPerUser,
        requests: data.requests
          .filter((r) => r.status === "uncertain")
          .map((r) => ({ ...publicRequest(r), owner: r.owner })),
      }));
    },
    async resolveAny(key, input) {
      return mutate(() => {
        const r = data.requests.find((item) => item.id === key);
        if (!r || r.status !== "uncertain")
          throw bad("Uncertain request not found.", 404);
        if (input.confirmStopped !== true)
          throw bad("Confirm the previous stream has stopped.");
        r.resolution = text(input.evidence, "evidence", 1000);
        r.resolvedBy = text(input.actor, "actor", 150);
        r.status = "resolved";
        r.finishedAt = now();
        return publicRequest(r);
      });
    },
    async revoke(owner) {
      return mutate(() => {
        for (const r of data.requests.filter((r) => r.owner === owner)) {
          if (r.status === "queued") {
            r.status = "cancelled";
            r.finishedAt = now();
          } else if (HOLDING.has(r.status)) {
            // Revocation happens when the worker process is stopped or has
            // exited: its streams ended with it.
            r.status = "cancelled";
            r.error = "Worker stopped.";
            r.finishedAt = now();
          }
        }
      });
    },
  };
}
