window.__ModuleLoader__.load({
  id: "@local/compute-queue",
  factory: (require) => {
    const React = require("react");
    const h = React.createElement;
    const { useState, useEffect } = React;
    // The model queue of the core (index.js): the line above the composer.
    async function api(path, body) {
      const response = await fetch(`/api/compute/${path}`, {
        method: body ? "POST" : "GET",
        credentials: "same-origin",
        cache: "no-store",
        headers: body ? { "content-type": "application/json", "x-harness": "1" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const result = await response.json();
      if (!response.ok)
        throw Object.assign(new Error(result.error || `Request failed (${response.status}).`), { status: response.status });
      return result;
    }
    /**
     * What a running chat is waiting for, in words: read from
     * /api/compute-lab/wait every two seconds while the session runs.
     */
    const seconds = (ms) => {
      const total = Math.max(0, Math.round(ms / 1000));
      return total < 60
        ? `${total} s`
        : `${Math.floor(total / 60)} min ${String(total % 60).padStart(2, "0")} s`;
    };
    function describeWait(wait, nowMs) {
      if (!wait) return null;
      // Between two attempts no request is in the scheduler, so this comes
      // before the idle case.
      if (wait.retry?.retry)
        return `The model dropped the answer. Retry ${wait.retry.retry}${wait.retry.maxRetries ? ` of ${wait.retry.maxRetries}` : ""}.`;
      if (wait.status === "idle") return null;
      const skew = nowMs - (wait.receivedAt ?? nowMs);
      if (wait.status === "queued") {
        const waited = (wait.now ?? 0) - (wait.queuedAt ?? wait.now ?? 0) + skew;
        if (waited < 2000) return null;
        if (wait.hold) return `${wait.hold} · ${seconds(waited)}`;
        if (wait.ownLimit)
          return `Waiting for one of your running requests to finish${wait.ownMax ? ` (your limit is ${wait.ownMax} at once)` : ""} · ${seconds(waited)}`;
        return wait.ahead > 0
          ? `Waiting for a model slot · ${wait.ahead} ahead · ${seconds(waited)}`
          : `Waiting for a model slot · ${seconds(waited)}`;
      }
      const spark = wait.spark;
      if (spark?.loading) {
        const pct = Number.isFinite(spark.loading.progress)
          ? ` ${Math.round(spark.loading.progress <= 1 ? spark.loading.progress * 100 : spark.loading.progress)}%`
          : "";
        return `${spark.name || "The Spark"} is loading the model: ${spark.loading.label}${pct}`;
      }
      if (
        spark &&
        (spark.running ?? 0) <= 1 &&
        (spark.promptRate ?? 0) > 0 &&
        !((spark.genRate ?? 0) > 0)
      )
        return `The model is reading the prompt · ${Math.round(spark.promptRate).toLocaleString()} tokens/s`;
      if (spark && (spark.waiting ?? 0) > 0)
        return `Queued inside the model engine · ${spark.waiting} waiting`;
      return null;
    }
    // After a turn: what the scheduler measured, beside the duration, tokens
    // and speed the chat already shows.
    function describeReceipt(wait) {
      const last = wait?.status === "idle" ? wait.last : null;
      if (!last || !last.calls) return null;
      const parts = [
        `${last.calls} model ${last.calls === 1 ? "call" : "calls"}`,
      ];
      if (last.waitedMs >= 1000)
        parts.push(`${seconds(last.waitedMs)} waiting for a slot`);
      parts.push(`${seconds(last.modelMs)} with the model`);
      // What the Spark did not have to read again. The engine's own count when
      // it gives one, otherwise the part of the prompt that did not change.
      if (last.cachedTokens > 0 && last.promptTokens > 0)
        parts.push(
          `${Math.min(100, Math.round((100 * last.cachedTokens) / last.promptTokens))}% of the prompt reused`,
        );
      else if (last.promptChars > 0 && Number.isFinite(last.sharedChars))
        parts.push(
          `${Math.round((100 * last.sharedChars) / last.promptChars)}% of the prompt unchanged`,
        );
      return `Last turn · ${parts.join(" · ")}`;
    }
    function WaitLine({ sessionId, useSessions }) {
      const running = useSessions(
        (state) => state.byId[sessionId]?.running === true,
      );
      const [wait, setWait] = useState(null);
      const [, setTick] = useState(0);
      const [busy, setBusy] = useState(false);
      const [failure, setFailure] = useState("");
      useEffect(() => {
        if (!sessionId) {
          setWait(null);
          return undefined;
        }
        let stopped = false;
        if (!running) {
          // Idle: one read, for the receipt of the last turn; with a second
          // model, again every half minute (the Sparks may stop or come back).
          let again = null;
          const once = () =>
            api(`wait?sessionId=${encodeURIComponent(sessionId)}`)
              .then((value) => {
                if (stopped) return;
                setWait(value);
                if (value?.second) again = setTimeout(once, 30_000);
              })
              .catch(() => {
                if (!stopped) setWait(null);
              });
          once();
          return () => {
            stopped = true;
            clearTimeout(again);
          };
        }
        const read = () =>
          api(`wait?sessionId=${encodeURIComponent(sessionId)}`)
            .then((value) => {
              if (!stopped) setWait({ ...value, receivedAt: Date.now() });
            })
            .catch(() => {
              if (!stopped) setWait(null);
            });
        read();
        const poll = setInterval(read, 2000);
        const clock = setInterval(() => setTick((n) => n + 1), 1000);
        return () => {
          stopped = true;
          clearInterval(poll);
          clearInterval(clock);
        };
      }, [running, sessionId]);
      const text = running
        ? describeWait(wait, Date.now())
        : describeReceipt(wait);
      // The optional second model (a cloud model with a budget): said when
      // this chat is on it, and offered when the Sparks serve nothing.
      const second = wait?.second ?? null;
      // Which model answers this chat: the request in flight, else what the
      // chat is set to.
      const provider = wait?.provider ?? second?.selected ?? null;
      const onSecond = second ? provider === "second" : false;
      const choose = (action) => {
        setBusy(true);
        setFailure("");
        api("act", { action, sessionId })
          .then(() => api(`wait?sessionId=${encodeURIComponent(sessionId)}`))
          .then((value) => setWait(value))
          .catch((error) => setFailure(error.message))
          .finally(() => setBusy(false));
      };
      const link = (label, action) =>
        h(
          "button",
          {
            type: "button",
            disabled: busy,
            onClick: () => choose(action),
            style: {
              font: "inherit",
              color: "inherit",
              background: "none",
              border: "1px solid currentColor",
              borderRadius: 6,
              padding: "0 8px",
              cursor: "pointer",
              opacity: busy ? 0.5 : 0.9,
            },
          },
          label,
        );
      const tokens = (n) =>
        n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : n >= 1e3 ? `${Math.round(n / 1e3)} k` : String(n);
      let extra = null;
      if (second && onSecond)
        extra = [
          `${second.name} (cloud)${second.dailyTokens ? ` · ${tokens(second.used)} of ${tokens(second.dailyTokens)} tokens today` : ""}`,
          running ? null : link("Back to the Spark", "second.back"),
        ];
      else if (second && second.sparksUp === false && !running)
        extra = second.spent
          ? [`The Sparks serve no model right now, and today's budget for ${second.name} is used.`]
          : [
              "The Sparks serve no model right now.",
              link(`Use ${second.name} for this chat`, "second.use"),
            ];
      if (failure) extra = [...(extra ?? []), failure];
      if (!text && !extra) return null;
      const line = (key, ...children) =>
        h(
          "div",
          {
            key,
            className: "cl-wait",
            role: "status",
            style: {
              display: "flex",
              alignItems: "flex-start",
              gap: 8,
              boxSizing: "border-box",
              width: "100%",
              maxWidth: "var(--dsh-composer-card-max-width,774px)",
              margin: "0 auto 6px",
              padding: "0 12px",
              fontSize: 12.5,
              lineHeight: "18px",
              color: "var(--dsw-alias-label-secondary,currentColor)",
            },
          },
          h("span", {
            "aria-hidden": true,
            style: {
              flex: "none",
              width: 6,
              height: 6,
              marginTop: 6,
              borderRadius: 6,
              background: "currentColor",
              opacity: 0.6,
            },
          }),
          h("span", { style: { display: "flex", flexWrap: "wrap", columnGap: 8, flex: 1, minWidth: 0 } }, ...children),
        );
      return h(
        React.Fragment,
        null,
        extra ? line("second", ...extra.filter(Boolean).map((part, i) => (typeof part === "string" ? h("span", { key: i }, part) : h(React.Fragment, { key: i }, part)))) : null,
        text ? line("wait", text) : null,
      );
    }

    function apply(ctx) {
      ctx.effect(
        () =>
          ctx.slots.inject("conversation.input.dock", () =>
            ctx.slots.register({ name: "conversation.input.dock", id: "compute-lab-wait", order: 10 }, WaitLine),
          ),
        "compute-queue: wait line",
      );
    }
    return { inject: ["slots"], apply };
  },
});
