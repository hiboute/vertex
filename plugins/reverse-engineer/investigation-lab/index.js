import { createNotebookStore, LabError } from "./store.js";
export const inject = ["connection"];
export function apply(ctx, config = {}) {
  const store = config.store || createNotebookStore();
  const json = (value, status = 200) =>
    new Response(JSON.stringify(value), {
      status,
      headers: {
        "content-type": "application/json",
        "cache-control": "no-store",
      },
    });
  const guarded = (fn) => async (request) => {
    try {
      return json(await fn(request));
    } catch (e) {
      return json({ error: e.message }, e instanceof LabError ? e.status : 500);
    }
  };
  ctx.connection.fetch.register({
    path: "/api/investigation-lab/state",
    methods: ["GET"],
    requestBody: "buffered",
    fetch: guarded(async (request) => {
      const p = new URL(request.url).searchParams;
      const notebooks = await store.list();
      const notebook = p.get("id") ? await store.get(p.get("id")) : null;
      if (notebook)
        notebook.evidence = notebook.evidence.map(({ result, ...e }) => e);
      return {
        notebooks,
        notebook,
        attention: notebooks
          .flatMap((n) =>
            n.unknowns
              .filter((u) => u.status === "open")
              .map((u) => ({
                id: `investigation:${n.id}:${u.id}`,
                kind: "unknown",
                title: u.question,
                message: u.wouldResolve,
                sessionId: n.sessionId,
                notebookId: n.id,
                revision: n.revision,
              })),
          )
          .slice(0, 100),
      };
    }),
  });
  ctx.connection.fetch.register({
    path: "/api/investigation-lab/evidence",
    methods: ["GET"],
    requestBody: "buffered",
    fetch: guarded(async (request) => {
      const p = new URL(request.url).searchParams;
      const n = await store.get(p.get("id"));
      const evidence = n.evidence.find((e) => e.id === p.get("evidence"));
      if (!evidence) throw new LabError("Evidence not found.", 404);
      return { evidence };
    }),
  });
  ctx.connection.fetch.register({
    path: "/api/investigation-lab/export",
    methods: ["GET"],
    requestBody: "buffered",
    fetch: async (request) => {
      try {
        const n = await store.get(new URL(request.url).searchParams.get("id"));
        return new Response(
          JSON.stringify({ version: 1, notebook: n }, null, 2),
          {
            headers: {
              "content-type": "application/json",
              "cache-control": "no-store",
              "content-disposition": `attachment; filename=investigation-${n.id}.json`,
              "x-content-type-options": "nosniff",
            },
          },
        );
      } catch (error) {
        return json({ error: error.message }, error.status || 500);
      }
    },
  });
  ctx.connection.fetch.register({
    path: "/api/investigation-lab/act",
    methods: ["POST"],
    requestBody: "buffered",
    fetch: guarded(async (request) => {
      const raw = await request.text();
      if (raw.length > 100000)
        throw new LabError("Notebook update too large.", 413);
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        throw new LabError("Send a JSON object.");
      }
      if (!body || typeof body !== "object" || Array.isArray(body))
        throw new LabError("Send a JSON object.");
      return store.act(body);
    }),
  });
}
