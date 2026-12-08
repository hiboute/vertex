/** Loopback, scheduling-only broker. Tokens never authorize any human or infrastructure operation. */
import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createScheduler } from "../compute-queue/scheduler.js";
import { modelIdentity, placementFor } from "../compute-queue/identity.js";

export async function createComputeBroker({
  storagePath,
  capacity = 3,
  maxPerUser = 2,
  leaseMs = 45_000,
  uncertainHoldMs,
  onAdmin = () => {},
  onFinish = () => {},
  /** The harness's test set (gate/testset.mjs): admins add cases from their Compute panel. */
  testset = null,
  /**
   * The optional second model (provider `second`): `{ model, name, route,
   * dailyTokens, used(login) }`. A person's requests to it stop once their
   * tokens of the day reach `dailyTokens` (0: no limit here).
   */
  second = null,
  /**
   * Limits per person (gate/limits.mjs): `concurrent(login)` replaces
   * `maxPerUser` for that person, `check(login)` refuses a request once the
   * person's tokens of the day are used.
   */
  limits = null,
  /** What the model servers serve: `() => source or null` (compute-queue/identity.js), from the plugins. */
  servingSource = () => null,
} = {}) {
  // What the Sparks serve, as last read from the console (identity.js keeps
  // its own 10 s cache): each loaded model gets its own `capacity`, and a
  // Spark that is switching models starts nothing new.
  let serving = [];
  const identify = modelIdentity(process.env, { source: servingSource });
  const refreshServing = async () => {
    serving = await identify.serving().catch(() => serving);
  };
  const identities = new Map();
  const logins = new Map();
  const scheduler = await createScheduler({
    storagePath,
    capacity,
    maxPerUser,
    leaseMs,
    ownerLimit: (owner) => limits?.concurrent(logins.get(owner)) ?? null,
    placement: (request) => placementFor(serving, request),
    ...(uncertainHoldMs === undefined ? {} : { uncertainHoldMs }),
  });
  const admins = new Set();
  const counted = new Set();
  const secondView = (owner) => {
    if (!second?.model) return null;
    const used = second.used(logins.get(owner) ?? owner);
    // Null while the console cannot be read: unknown is not "down".
    const sparksUp = serving.length
      ? serving.some(
          (s) =>
            (s.routes ?? []).includes(second.route) || s.loading || s.switching,
        )
      : null;
    return {
      model: second.model,
      name: second.name,
      dailyTokens: second.dailyTokens,
      used,
      spent: second.dailyTokens > 0 && used >= second.dailyTokens,
      sparksUp,
    };
  };
  const server = createServer(async (req, res) => {
    const reply = (status, data) => {
      res.writeHead(status, {
        "content-type": "application/json",
        "cache-control": "no-store",
      });
      res.end(JSON.stringify(data));
    };
    if (req.headers.origin || req.method !== "POST" || req.url !== "/compute")
      return reply(404, { error: "Not found." });
    const token = (req.headers.authorization || "").replace(/^Bearer /, "");
    const match = [...identities.entries()].find(
      ([, value]) =>
        /^[a-f0-9]{64}$/.test(token) &&
        token.length === value.length &&
        timingSafeEqual(Buffer.from(token), Buffer.from(value)),
    );
    if (!match) return reply(401, { error: "Invalid worker identity." });
    const owner = match[0];
    try {
      const chunks = [];
      let size = 0;
      // A test case carries a prompt and what its chat recorded; the caller is
      // already known by its token.
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 400_000)
          throw Object.assign(new Error("Request too large."), { status: 413 });
        chunks.push(chunk);
      }
      const input = JSON.parse(Buffer.concat(chunks).toString());
      if (!input || typeof input !== "object" || Array.isArray(input))
        return reply(400, { error: "Send a JSON object." });
      if (input.action === "enqueue" || input.action === "heartbeat")
        await refreshServing();
      let result;
      switch (input.action) {
        case "identity":
          if (
            typeof input.provider !== "string" ||
            typeof input.model !== "string" ||
            input.provider.length > 150 ||
            input.model.length > 300
          )
            return reply(400, { error: "Invalid model identity request." });
          result = await identify(input).catch(() => ({
            actualModel: null,
            recipe: null,
            identitySource: "unavailable",
          }));
          break;
        case "enqueue":
          if ((input.provider === "second" || input.provider === "cloud") && secondView(owner)?.spent)
            return reply(429, {
              error: `Today's budget for ${second.name} is used (${second.dailyTokens.toLocaleString("en-US")} tokens). Put this chat back on the Spark, or continue tomorrow.`,
            });
          {
            const verdict = limits?.check(logins.get(owner));
            if (verdict && !verdict.allowed)
              return reply(429, { error: verdict.message });
          }
          result = await scheduler.enqueue(owner, input);
          break;
        case "heartbeat":
          result = await scheduler.heartbeat(owner, input.id, input);
          break;
        case "finish":
          result = await scheduler.finish(owner, input.id, input);
          // Counted per person (gate/usage.mjs); never a reason to fail it.
          try {
            // A finish that is sent twice (its answer was lost) counts once.
            if (!counted.has(result.id)) {
              counted.add(result.id);
              if (counted.size > 2000) counted.delete(counted.values().next().value);
              onFinish(logins.get(owner) ?? owner, result);
            }
          } catch {
            /* usage is a count */
          }
          break;
        case "cancel":
          result = await scheduler.cancel(owner, input.id);
          break;
        case "resolve":
          result = await scheduler.resolve(owner, input.id, input);
          break;
        case "live":
          // What the Spark serving this model is doing, for a stream that
          // gets no data: is anything still running or waiting there.
          if (
            typeof input.provider !== "string" ||
            typeof input.model !== "string" ||
            input.provider.length > 150 ||
            input.model.length > 300
          )
            return reply(400, { error: "Invalid model identity request." });
          result = {
            spark: await identify
              .live({ provider: input.provider, model: input.model })
              .catch(() => null),
          };
          break;
        case "state":
          result = await scheduler.state(owner);
          result.serving = await identify.serving().catch(() => []);
          break;
        case "serving":
          result = { serving: await identify.serving().catch(() => []) };
          break;
        case "testset.add":
          if (!testset || !admins.has(owner))
            return reply(403, { error: "Only an admin adds to the test set." });
          result = testset.add(input.case, logins.get(owner) ?? owner);
          break;
        case "wait":
          result = await scheduler.wait(owner, input.sessionId);
          if (second?.model) {
            await refreshServing();
            result.second = secondView(owner);
          }
          if (result.model)
            result.spark = await identify
              .live({ provider: result.provider, model: result.model })
              .catch(() => null);
          break;
        default:
          return reply(400, { error: "Unknown scheduling action." });
      }
      reply(200, result);
    } catch (error) {
      reply(error.status || (error instanceof SyntaxError ? 400 : 500), {
        error: error.message,
      });
    }
  });
  server.requestTimeout = 10_000;
  server.headersTimeout = 10_000;
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const url = `http://127.0.0.1:${server.address().port}/compute`;
  return {
    async handle(req, res, { user, access, origin }) {
      const path = new URL(req.url, origin || "http://localhost").pathname;
      if (
        !["/api/compute-admin/state", "/api/compute-admin/act"].includes(path)
      )
        return false;
      const reply = (status, data) => {
        res.writeHead(status, {
          "content-type": "application/json",
          "cache-control": "no-store",
        });
        res.end(JSON.stringify(data));
        return true;
      };
      if (!user?.id || user.role !== "admin" || access?.service)
        return reply(403, { error: "Administrator sign-in required." });
      if (req.method === "GET" && path.endsWith("/state")) {
        try {
          return reply(200, await scheduler.adminState());
        } catch (error) {
          return reply(500, { error: error.message });
        }
      }
      if (req.method !== "POST" || !path.endsWith("/act"))
        return reply(405, { error: "Method not allowed." });
      if (
        !origin ||
        req.headers.origin !== origin ||
        req.headers["x-harness"] !== "1"
      )
        return reply(403, { error: "Use the signed-in harness page." });
      try {
        let size = 0;
        const chunks = [];
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 8192) return reply(413, { error: "Request too large." });
          chunks.push(chunk);
        }
        const input = JSON.parse(Buffer.concat(chunks).toString());
        if (input?.action !== "resolve")
          return reply(400, { error: "Unknown administrative action." });
        const result = await scheduler.resolveAny(input.id, {
          confirmStopped: input.confirmStopped,
          evidence: input.evidence,
          actor: String(user.id),
        });
        try { onAdmin(user, `Resolved the model request ${String(input.id).slice(0, 80)}${input.confirmStopped ? ' (confirmed stopped)' : ''}`); } catch { /* the audit trail never blocks an action */ }
        return reply(200, result);
      } catch (error) {
        return reply(
          error.status || (error instanceof SyntaxError ? 400 : 500),
          { error: error.message },
        );
      }
    },
    environmentFor(user) {
      if (!user || !(user.id || user.uid))
        throw new Error("A server-authenticated user identity is required.");
      const key = user.uid ? `uid:${user.uid}` : `github:${user.id}`;
      if (!identities.has(key))
        identities.set(key, randomBytes(32).toString("hex"));
      if (typeof user.login === "string" && user.login)
        logins.set(key, user.login);
      if (user.role === "admin") admins.add(key);
      else admins.delete(key);
      return {
        VERTEX_COMPUTE_URL: url,
        VERTEX_COMPUTE_TOKEN: identities.get(key),
      };
    },
    async revoke(user) {
      const key = user.uid ? `uid:${user.uid}` : `github:${user.id}`;
      identities.delete(key);
      await scheduler.revoke(key);
    },
    /**
     * Model requests in flight or waiting, for a restart that waits for them.
     * An uncertain lease counts: its stream may still be answering, and the
     * scheduler releases it by itself after two minutes.
     */
    async busy() {
      const { counts } = await scheduler.state("");
      return counts.active + counts.queued + (counts.uncertain ?? 0);
    },
    /**
     * A background slot for the harness's own model requests (the test set):
     * waits its turn behind every chat, and resolves to the function that
     * gives the slot back.
     */
    async lease(model, { owner = "system:testset", waitMs = 30 * 60_000 } = {}) {
      await refreshServing();
      const request = await scheduler.enqueue(owner, {
        lane: "background",
        provider: "litellm",
        model,
      });
      const give = (status = "done") =>
        scheduler.finish(owner, request.id, { status }).catch(() => {});
      const until = Date.now() + waitMs;
      let current = request;
      while (current.status !== "active") {
        if (Date.now() > until) {
          await scheduler.cancel(owner, request.id).catch(() => {});
          throw new Error("No model slot came free in time.");
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
        await refreshServing();
        current = await scheduler.heartbeat(owner, request.id, {});
      }
      // A long answer keeps its lease alive.
      const beat = setInterval(() => {
        scheduler.heartbeat(owner, request.id, {}).catch(() => {});
      }, Math.max(1000, Math.floor(leaseMs / 3)));
      beat.unref?.();
      return async (status) => {
        clearInterval(beat);
        await give(status);
      };
    },
    /** Model requests running now, per person: `{login: count}` (Settings, User access). */
    async holding() {
      const out = {};
      for (const [owner, count] of Object.entries(await scheduler.holding())) {
        const login = logins.get(owner);
        if (login) out[login] = (Object.hasOwn(out, login) ? out[login] : 0) + count;
      }
      return out;
    },
    /** Counts only, for the status page. */
    async summary() {
      const { capacity, maxPerUser, counts } = await scheduler.state("");
      const reuse = await scheduler.reuse().catch(() => null);
      return { capacity, maxPerUser, counts, reuse };
    },
    async close() {
      identities.clear();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
