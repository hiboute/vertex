window.__ModuleLoader__.load({
  id: "@vertex-harness/investigation-lab",
  factory: (require) => {
    const React = require("react"),
      h = React.createElement,
      { useEffect, useState } = React;
    const get = async (url, body) => {
      const r = await fetch(url, {
        method: body ? "POST" : "GET",
        headers: body ? { "content-type": "application/json" } : {},
        body: body ? JSON.stringify(body) : undefined,
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      return d;
    };
    const styles =
      ".il{padding:24px;max-width:1100px;margin:auto;color:var(--dsw-alias-text-primary)}.il button,.il input,.il select,.il textarea{font:inherit;padding:8px;background:var(--dsw-alias-bg-layer-1);color:inherit;border:1px solid var(--dsw-alias-border-primary);border-radius:6px}.il button{cursor:pointer}.il input,.il textarea{width:100%;box-sizing:border-box}.il label{display:block;margin:10px 0}.il nav,.il-row{display:flex;gap:8px;flex-wrap:wrap}.il article{padding:14px;border:1px solid var(--dsw-alias-border-primary);border-radius:8px;margin:10px 0}.il pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:400px;overflow:auto}.il small{display:block;opacity:.75}.il-error{color:var(--dsw-alias-text-danger,#b33)}";
    function App({ startInvestigation, openSession }) {
      const [data, setData] = useState({ notebooks: [] }),
        [id, setId] = useState(""),
        [error, setError] = useState(""),
        [busy, setBusy] = useState(false),
        [tab, setTab] = useState("claims"),
        [form, setForm] = useState({}),
        [evidence, setEvidence] = useState(null),
        [revision, setRevision] = useState("");
      const refresh = async () => {
        try {
          setData(
            await get(
              "/api/investigation-lab/state" +
                (id ? "?id=" + encodeURIComponent(id) : ""),
            ),
          );
        } catch (e) {
          setError(e.message);
        }
      };
      useEffect(() => {
        void refresh();
        const timer = setInterval(() => void refresh(), 15000);
        return () => clearInterval(timer);
      }, [id]);
      const n = data.notebook;
      const act = async (action, fields = {}) => {
        setBusy(true);
        setError("");
        try {
          const out = await get("/api/investigation-lab/act", {
            action,
            id,
            expectedRevision: n?.revision,
            ...fields,
          });
          if (out.notebook) setId(out.notebook.id);
          if (out.deleted) {
            setId("");
            setData({ notebooks: data.notebooks.filter((x) => x.id !== id) });
            return;
          }
          setForm({});
          await refresh();
        } catch (e) {
          setError(e.message);
        } finally {
          setBusy(false);
        }
      };
      const field = (key, label, multi = false) =>
        h(
          "label",
          { key },
          label,
          h(multi ? "textarea" : "input", {
            value: form[key] || "",
            onChange: (e) => setForm({ ...form, [key]: e.target.value }),
            rows: multi ? 3 : undefined,
            ...(key === "sessionId"
              ? { list: "vx-sessions", placeholder: "Pick a recent session, or paste its id" }
              : {}),
          }),
        );
      const old = n?.history?.find((v) => String(v.revision) === revision);
      return h(
        "main",
        { className: "il" },
        h("style", null, styles),
        h("h1", null, "Investigations"),
        h(
          "button",
          {
            onClick: () =>
              Promise.resolve()
                .then(startInvestigation)
                .catch((e) => setError(e.message)),
          },
          "Start investigation",
        ),
        h(
          "p",
          null,
          "Evidence, observations, inferences, and unresolved questions. Each REA session has its own analysis worker.",
        ),
        error ? h("p", { role: "alert", className: "il-error" }, error) : null,
        h(
          "nav",
          null,
          h(
            "select",
            {
              "aria-label": "Investigation",
              value: id,
              onChange: (e) => {
                setId(e.target.value);
                setEvidence(null);
                setRevision("");
              },
            },
            h("option", { value: "" }, "New investigation"),
            ...data.notebooks.map((x) =>
              h("option", { key: x.id, value: x.id }, x.title),
            ),
          ),
          h("button", { onClick: () => void refresh() }, "Refresh"),
        ),
        !id
          ? h(
              "form",
              {
                onSubmit: (e) => {
                  e.preventDefault();
                  void act("create", form);
                },
              },
              field("title", "Investigation title"),
              field("sessionId", "Owning chat session"),
              h("button", { disabled: busy }, "Create notebook"),
            )
          : n
          ? h(
              React.Fragment,
              null,
              h("h2", null, n.title),
              h(
                "small",
                null,
                `Session ${n.sessionId} · revision ${n.revision}`,
              ),
              h(
                "nav",
                null,
                h(
                  "button",
                  { onClick: () => openSession(n.sessionId) },
                  "Open owning chat",
                ),
                h(
                  "a",
                  {
                    href: `/api/investigation-lab/export?id=${encodeURIComponent(
                      id,
                    )}`,
                    download: true,
                  },
                  "Export evidence notebook",
                ),
                h(
                  "button",
                  {
                    disabled: busy,
                    onClick: () => {
                      if (
                        window.confirm(
                          "Delete this notebook and retained evidence? Export it first if needed.",
                        )
                      )
                        void act("delete");
                    },
                  },
                  "Delete notebook",
                ),
              ),
              h(
                "nav",
                null,
                ...["claims", "unknowns", "evidence", "history"].map((t) =>
                  h(
                    "button",
                    {
                      key: t,
                      "aria-pressed": tab === t,
                      onClick: () => {
                        setTab(t);
                        setForm({});
                      },
                    },
                    t,
                  ),
                ),
              ),
              tab === "claims"
                ? h(
                    "section",
                    null,
                    ...n.claims.map((c) =>
                      h(
                        "article",
                        { key: c.id },
                        h(
                          "strong",
                          null,
                          c.kind === "observation"
                            ? "Observation"
                            : "Inference",
                        ),
                        h("p", null, c.text),
                        h(
                          "small",
                          null,
                          c.limitations || "No limitations recorded.",
                        ),
                        ...c.sources.map((s) =>
                          h(
                            "div",
                            { key: s },
                            /^https?:/.test(s)
                              ? h(
                                  "a",
                                  {
                                    href: s,
                                    target: "_blank",
                                    rel: "noreferrer",
                                  },
                                  s,
                                )
                              : s,
                          ),
                        ),
                        h(
                          "button",
                          {
                            disabled: busy,
                            onClick: () =>
                              void act("claim.remove", { itemId: c.id }),
                          },
                          "Remove claim",
                        ),
                      ),
                    ),
                    h(
                      "form",
                      {
                        onSubmit: (e) => {
                          e.preventDefault();
                          void act("claim.add", {
                            ...form,
                            kind: form.kind || "observation",
                            sources: (form.sources || "")
                              .split("\n")
                              .filter(Boolean),
                          });
                        },
                      },
                      h(
                        "label",
                        null,
                        "Claim type",
                        h(
                          "select",
                          {
                            value: form.kind || "observation",
                            onChange: (e) =>
                              setForm({ ...form, kind: e.target.value }),
                          },
                          h("option", { value: "observation" }, "Observation"),
                          h("option", { value: "inference" }, "Inference"),
                        ),
                      ),
                      field("text", "Claim", true),
                      field(
                        "sources",
                        "Sources, one per line: evidence:<ID>, session:<ID>, file:<path>, or https://",
                        true,
                      ),
                      field("limitations", "Limitations", true),
                      h("button", { disabled: busy }, "Add sourced claim"),
                    ),
                  )
                : null,
              tab === "unknowns"
                ? h(
                    "section",
                    null,
                    ...n.unknowns.map((u) =>
                      h(
                        "article",
                        { key: u.id },
                        h("strong", null, u.question),
                        h("p", null, u.wouldResolve),
                        h("small", null, u.status),
                        u.status === "open"
                          ? h(
                              "form",
                              {
                                onSubmit: (e) => {
                                  e.preventDefault();
                                  const source = new FormData(e.target).get(
                                    "source",
                                  );
                                  void act("unknown.resolve", {
                                    itemId: u.id,
                                    source,
                                  });
                                },
                              },
                              h("input", {
                                name: "source",
                                required: true,
                                "aria-label": "Resolution source",
                                placeholder: "evidence:<ID> or https://…",
                              }),
                              h(
                                "button",
                                { disabled: busy },
                                "Resolve with evidence",
                              ),
                            )
                          : h("small", null, u.source),
                      ),
                    ),
                    h(
                      "form",
                      {
                        onSubmit: (e) => {
                          e.preventDefault();
                          void act("unknown.add", form);
                        },
                      },
                      field("question", "Unresolved question", true),
                      field(
                        "wouldResolve",
                        "Evidence that would resolve it",
                        true,
                      ),
                      h("button", { disabled: busy }, "Track unknown"),
                    ),
                  )
                : null,
              tab === "evidence"
                ? h(
                    "section",
                    null,
                    ...n.evidence.map((e) =>
                      h(
                        "article",
                        { key: e.id },
                        h("strong", null, e.tool),
                        h("small", null, `${e.at} · evidence:${e.id}`),
                        h("small", null, `SHA-256 ${e.sha256}`),
                        h(
                          "button",
                          {
                            onClick: () =>
                              get(
                                `/api/investigation-lab/evidence?id=${id}&evidence=${e.id}`,
                              )
                                .then((v) => setEvidence(v.evidence))
                                .catch((e) => setError(e.message)),
                          },
                          "Inspect evidence",
                        ),
                      ),
                    ),
                    evidence
                      ? h("pre", null, JSON.stringify(evidence.result, null, 2))
                      : null,
                  )
                : null,
              tab === "history"
                ? h(
                    "section",
                    null,
                    h(
                      "label",
                      null,
                      "Compare with revision",
                      h(
                        "select",
                        {
                          value: revision,
                          onChange: (e) => setRevision(e.target.value),
                        },
                        h("option", { value: "" }, "Choose a revision"),
                        ...n.history.map((v) =>
                          h(
                            "option",
                            { key: v.revision, value: v.revision },
                            `${v.revision} · ${v.at}`,
                          ),
                        ),
                      ),
                    ),
                    old
                      ? h(
                          "article",
                          null,
                          h(
                            "p",
                            null,
                            `${
                              n.claims.filter(
                                (c) => !old.claims.some((o) => o.id === c.id),
                              ).length
                            } claims added; ${
                              old.claims.filter(
                                (c) => !n.claims.some((o) => o.id === c.id),
                              ).length
                            } removed since revision ${revision}.`,
                          ),
                          h(
                            "pre",
                            null,
                            JSON.stringify(
                              {
                                then: {
                                  claims: old.claims,
                                  unknowns: old.unknowns,
                                },
                                now: { claims: n.claims, unknowns: n.unknowns },
                              },
                              null,
                              2,
                            ),
                          ),
                        )
                      : null,
                  )
                : null,
            )
          : h("p", null, "Loading investigation…"),
      );
    }
    return {
      inject: ["slots", "locale", "layout", "uiWorkspace"],
      apply(ctx) {
        /* Listed in the command palette of the workbench (Vertex Server's workbench). */ if (typeof window !== 'undefined') { const panels = (window.__vertexPanels ??= []); if (!panels.some(([id]) => id === 'investigation-lab')) panels.push(['investigation-lab', 'Investigations']); }
        ctx.effect(
          () =>
            ctx.locale.register("investigation-lab", "en", {
              panel: "Investigations",
            }),
          "investigation-lab locale",
        );
        ctx.slots.inject("sidebar.panellist", () =>
          ctx.slots.register(
            {
              name: "sidebar.panellist",
              id: "investigation-lab",
              order: 42,
              label: () => "Investigations",
            },
            () =>
              h(
                "svg",
                {
                  viewBox: "0 0 24 24",
                  width: 20,
                  height: 20,
                  fill: "none",
                  stroke: "currentColor",
                  strokeWidth: 1.5,
                },
                h("circle", { cx: 10, cy: 10, r: 6 }),
                h("path", { d: "m15 15 6 6" }),
              ),
          ),
        );
        ctx.slots.inject("main", () =>
          ctx.slots.register(
            {
              name: "main",
              key: "investigation-lab",
              inject: () => ({
                startInvestigation: () =>
                  ctx.uiWorkspace.startSession(undefined, {
                    agentPreset: "reverse-engineer",
                  }),
                openSession: (id) => ctx.uiWorkspace.openSession(id),
              }),
            },
            App,
          ),
        );
      },
    };
  },
});
