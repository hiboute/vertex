// The model queue, part of the core: every model request of this person's dsh
// waits for a slot of the shared scheduler (gate/compute.mjs) before it goes
// out, and holds it through its last streamed chunk (scheduler-client.js).
// The line above the composer says what a running chat waits for, and offers
// the second model when the Sparks serve none (client.js).
//
// The Compute lab plugin (vertex-plugins plugins/compute-lab) builds its page,
// evaluations and experiments on top of this: it reads the scheduler, sets a
// chat's lane and marks its replays through the `vertexCompute` service
// provided below.
import { json, body, bad, text } from "./store.js";
import { createSchedulerClient, dshHome, setSessionLane, scheduledStream, markBackgroundRequest } from "./scheduler-client.js";
import { modelIdentity } from "./identity.js";

export const inject = ["connection", "sessionController"];
export const name = "compute-queue";
export async function apply(ctx, config = {}) {
  const home = config.home || dshHome();
  const client = await createSchedulerClient({
    home,
    env: config.env || process.env,
    fetchImpl: config.fetch || fetch,
  });
  const localIdentity = modelIdentity(config.env || process.env);
  const identify =
    config.identity ||
    (client.scope === "shared"
      ? (options) => client.call({ action: "identity", provider: options.provider, model: options.model })
      : localIdentity);
  // What the Spark serving a model is doing (requests running and waiting):
  // lets a stream that the Spark dropped give its slot back (scheduler-client.js).
  const live =
    config.live ||
    (client.scope === "shared"
      ? async (options) =>
          (await client.call({ action: "live", provider: options.provider, model: options.model })).spark ?? null
      : localIdentity.live);
  const listener = ctx.on("llm/stream", scheduledStream({ client, home, identity: identify, live }));
  // The retries of each running chat, so the line above the composer can say
  // that the model dropped an answer and which attempt is running.
  const retries = new Map();
  const stopRetryObserver = ctx.on("session/event", (session, event) => {
    const sessionId = session?.meta?.id;
    if (!sessionId) return;
    if (event.type === "llm/retry")
      retries.set(sessionId, {
        retry: event.data?.retry,
        maxRetries: event.data?.maxRetries,
        retryAt: Date.now() + (Number(event.data?.delayMs) || 0),
      });
    else if (event.type === "llm/retry-started" || event.type === "turn/end") retries.delete(sessionId);
  });
  // What a plugin uses in place of this folder's files (kit/services.js): the
  // lanes and the background marks are kept by this process's scheduler client,
  // and a plugin installed as a package has no copy of it.
  ctx.provide?.("vertexCompute", {
    client,
    home,
    retries,
    identity: identify,
    setLane: (sessionId, lane) => setSessionLane(home, sessionId, lane),
    markBackground: markBackgroundRequest,
  });
  async function act(input) {
    switch (input?.action) {
      case "session.lane":
        return setSessionLane(home, text(input.sessionId, "sessionId", 150), input.lane);
      // The optional second model: put one chat on it, or back on the Spark.
      // The gate says whether one is set up and what is left of today's budget.
      case "second.use":
      case "second.back": {
        const sessionId = text(input.sessionId, "sessionId", 150);
        const wait = await client.call({ action: "wait", sessionId });
        if (!wait.second) throw bad("No second model is set up.", 409);
        if (input.action === "second.use" && wait.second.spent)
          throw bad(`Today's budget for ${wait.second.name} is used.`, 409);
        const selection =
          input.action === "second.use"
            ? { provider: "second", model: wait.second.model }
            : { provider: "litellm", model: process.env.LITELLM_MODEL || "spark" };
        await ctx.sessionController.selectModel({ sessionId, ...selection });
        return { sessionId, ...selection };
      }
      default:
        throw bad("Unknown model queue action.");
    }
  }
  const route = (path, methods, handler) =>
    ctx.connection.fetch.register({
      path,
      methods,
      requestBody: "buffered",
      fetch: async (request) => {
        try {
          return json(await handler(request));
        } catch (error) {
          return json({ error: error.message }, error.status || 500);
        }
      },
    });
  // What a running chat is waiting for: a slot, a model that is loading, or
  // the model itself. Read by the line above the composer (client.js).
  route("/api/compute/wait", ["GET"], async (request) => {
    const sessionId = new URL(request.url).searchParams.get("sessionId") || "";
    const wait = await client.call({ action: "wait", sessionId });
    const retry = retries.get(sessionId);
    if (wait.second && sessionId) {
      // Which model the chat is set to, from the chat itself (`next` is the
      // model its next request will use, `lastUsed` the one of the last).
      try {
        const projection = await ctx.sessionController.projections({ sessionId }, AbortSignal.timeout(2000));
        const selection = projection?.values?.modelSelection;
        const current = selection?.next ?? selection?.lastUsed ?? null;
        if (current?.provider) wait.second = { ...wait.second, selected: current.provider };
      } catch {
        /* unknown: the line says nothing about the model */
      }
    }
    return retry ? { ...wait, retry } : wait;
  });
  route("/api/compute/act", ["POST"], async (request) => act(await body(request)));
  ctx.effect(
    () => async () => {
      listener?.();
      stopRetryObserver?.();
    },
    "compute-queue: stop stream admission",
  );
}
