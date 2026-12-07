/**
 * Whether a LiteLLM model name is one the Sparks serve: `spark` (whatever is
 * loaded), its harness adapter `spark-adapter`, `jev`, or a route under them
 * (the gateway's own config). Every other LiteLLM model is a cloud one.
 */
export function isSparkRoute(model) {
  return typeof model === "string" && /^(spark|jev)([-/_.:].*)?$/.test(model);
}
/**
 * Where a model request runs, from what the Sparks serve (`serving` above):
 * `key` is the Spark that serves the model, so that each loaded model has its
 * own slots, and `paused` says that Spark is switching models: nothing new
 * should start there until it is done. Null when that cannot be told (no
 * console, another provider, a Spark route no Spark serves while none switches); `cloud` for a
 * cloud model, whatever the Sparks do.
 */
export function placementFor(serving, request) {
  // The optional second model runs in the cloud: its own place, so it never
  // waits behind the Sparks nor takes one of their slots.
  if (request?.provider === "second") return { key: "cloud", paused: false };
  if (request?.provider !== "litellm") return null;
  const serves = (s) =>
    (s?.routes ?? []).includes(request.model) ||
    (Array.isArray(s?.adapters) && s.adapters.some((a) => a?.model === request.model));
  const spark = Array.isArray(serving) ? serving.find(serves) : undefined;
  // The same LiteLLM also serves cloud models (claude-platform/…, chatgpt/…),
  // picked in the same model menu: they never wait for a Spark to switch
  // recipes nor take one of its slots.
  if (!spark && !isSparkRoute(request.model)) return { key: "cloud", paused: false };
  if (!Array.isArray(serving)) return null;
  const reason = (spark) =>
    `Waiting for ${spark.name} to finish switching models${
      spark.switching?.title ? ` (${spark.switching.title})` : ""
    }`;
  if (spark)
    return spark.switching
      ? { key: spark.name, paused: true, reason: reason(spark) }
      : { key: spark.name, paused: false };
  // The route is listed once its engine is up: while one Spark is switching
  // and none serves this model, that Spark is the one being waited for.
  const switching = serving.filter((s) => s.switching);
  return switching.length === 1
    ? { key: switching[0].name, paused: true, reason: reason(switching[0]) }
    : null;
}
/**
 * What the model servers serve, read through `source`: a function that returns
 * the current source or null. A source is `{ read() }`, whose read resolves to
 * `{ sparks: [...] }` in the shape `summarize` gives (gate/spark-console.mjs), or null
 * when it cannot tell. The Sparks plugin (vertex-plugins plugins/sparks) is such a source,
 * through its gate module or, once an admin approved its declared block, through the
 * harness's own console client; without one, nothing is known and every answer says
 * "unavailable".
 */
export function modelIdentity(env = process.env, { source = () => null } = {}) {
  let cached = null,
    pending = null;
  // Every model request asks this. The source is read at most once per
  // 10 s, a failed read is remembered for as long, and a caller only ever
  // waits (briefly) for the very first read: a slow or unreachable console
  // must not add seconds to each step of every agent.
  const current = () => {
    try {
      const s = source();
      return s && typeof s.read === "function" ? s : null;
    } catch {
      return null;
    }
  };
  const refresh = async () => {
    const from = current();
    if (!from) return;
    if (!cached || Date.now() - cached.at > 10000) {
      pending ??= (async () => {
        try {
          cached = { at: Date.now(), state: (await from.read()) ?? null };
        } catch {
          cached = { at: Date.now(), state: null };
        } finally {
          pending = null;
        }
      })();
      if (!cached)
        await Promise.race([
          pending,
          new Promise((resolve) => setTimeout(resolve, 1500).unref?.()),
        ]);
    }
  };
  const identify = async (options) => {
    if (!current() || options.provider !== "litellm")
      return { actualModel: null, recipe: null, identitySource: "unavailable" };
    await refresh();
    if (!cached?.state)
      return { actualModel: null, recipe: null, identitySource: "unavailable" };
    const spark = (cached.state.sparks ?? []).find(
      (s) =>
        (s.routes ?? []).includes(options.model) ||
        (Array.isArray(s.slot?.adapters) && s.slot.adapters.some((a) => a?.model === options.model)),
    );
    return {
      actualModel: spark?.engine?.model || null,
      recipe: spark?.slot?.id || null,
      identitySource: spark ? "spark-console" : "unavailable",
      identityObservedAt: cached.at,
    };
  };
  /**
   * What the Spark serving this model is doing, from the same cached read:
   * loading a model (label, progress), or serving (requests running and
   * waiting in the engine, prompt and generation speed). Null when unknown.
   */
  identify.live = async (options) => {
    await identify(options);
    const state = cached?.state;
    if (!state || options.provider !== "litellm") return null;
    const serves = (s) =>
      (s.routes ?? []).includes(options.model) ||
      (Array.isArray(s.slot?.adapters) && s.slot.adapters.some((a) => a?.model === options.model));
    const spark =
      state.sparks.find(serves) ||
      // A route is only listed once its engine is up: while the one Spark
      // that is loading has no route yet, it is the one being waited for.
      // Not for a cloud model of the same LiteLLM: no Spark serves it.
      (isSparkRoute(options.model) && state.sparks.filter((s) => s.loading).length === 1
        ? state.sparks.find((s) => s.loading)
        : null);
    if (!spark) return null;
    return {
      name: spark.name,
      loading: spark.loading
        ? { label: spark.loading.label, progress: spark.loading.progress }
        : null,
      running: spark.engine?.running ?? null,
      waiting: spark.engine?.waiting ?? null,
      promptRate: spark.engine?.promptRate ?? null,
      genRate: spark.engine?.genRate ?? null,
      observedAt: cached.at,
    };
  };
  /**
   * What each Spark serves now, for the Today page and the model picker: its
   * name, the model its engine reports with the recipe's label, the context
   * it serves, whether the recipe takes images (null when unknown) and a load
   * in progress. Empty when the console is unknown.
   */
  identify.serving = async () => {
    // Its own read: the Today page and the model picker ask this whether or
    // not a model request has just been made.
    await refresh();
    return (cached?.state?.sparks ?? []).map((spark) => ({
      name: spark.name,
      model: spark.engine?.model || null,
      routes: spark.routes ?? [],
      // LoRAs served beside the model, each under its own LiteLLM model
      // (the Adapter chip, context-sync.mjs).
      adapters: Array.isArray(spark.slot?.adapters) ? spark.slot.adapters : [],
      label: spark.slot?.label || null,
      slot: spark.slot
        ? { id: spark.slot.id, kind: spark.slot.kind, repo: spark.slot.repo ?? null }
        : null,
      context: spark.engine?.context ?? null,
      vision: Array.isArray(spark.slot?.tags)
        ? spark.slot.tags.includes("vision")
        : null,
      loading: spark.loading
        ? { label: spark.loading.label, progress: spark.loading.progress }
        : null,
      switching: spark.switching ?? null,
    }));
  };
  return identify;
}
