/** Lazy, serial, independent MCP workers. The tool execution owns identity. */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";
import { createNotebookStore } from "./store.js";

export const inject = ["tools"];
export function sessionOf(exec) {
  const id = exec?.agent?.session?.id;
  if (typeof id !== "string" || !id)
    throw new Error("REA requires an owning agent session.");
  return id;
}
export class WorkerPool {
  constructor({
    connect,
    maxWorkers = 4,
    idleMs = 30 * 60_000,
    now = Date.now,
    onResult = async () => {},
  }) {
    this.connect = connect;
    this.maxWorkers = maxWorkers;
    this.idleMs = idleMs;
    this.now = now;
    this.onResult = onResult;
    this.workers = new Map();
    this.closed = false;
    this.timer = setInterval(
      () => {
        void this.reap();
      },
      Math.min(idleMs, 60_000),
    );
    this.timer.unref?.();
  }
  async worker(id) {
    if (this.closed) throw new Error("REA workers are shutting down.");
    let worker = this.workers.get(id);
    if (worker) return worker;
    if (this.workers.size >= this.maxWorkers)
      throw new Error(
        "All REA worker slots are occupied. Close an idle investigation with rea_close.",
      );
    worker = {
      id,
      queue: Promise.resolve(),
      active: 0,
      lastUsed: this.now(),
      client: null,
      starting: null,
    };
    this.workers.set(id, worker);
    worker.starting = Promise.resolve()
      .then(() => this.connect(id))
      .then((client) => {
        worker.client = client;
        return client;
      })
      .catch((error) => {
        if (this.workers.get(id) === worker) this.workers.delete(id);
        throw error;
      });
    return worker;
  }
  async run(id, fn, signal) {
    signal?.throwIfAborted();
    const w = await this.worker(id);
    w.active++;
    const work = w.queue
      .then(async () => {
        signal?.throwIfAborted();
        if (w.closed)
          throw new Error(
            "REA worker closed; reopen the target in a new call.",
          );
        const client = await w.starting;
        signal?.throwIfAborted();
        if (w.closed) throw new Error("REA worker closed.");
        return fn(client);
      })
      .finally(() => {
        w.active--;
        w.lastUsed = this.now();
      });
    w.queue = work.catch(() => {});
    if (!signal) return work;
    let onAbort;
    const aborted = new Promise((_, reject) => {
      onAbort = () =>
        reject(signal.reason || new DOMException("Cancelled", "AbortError"));
      signal.addEventListener("abort", onAbort, { once: true });
      if (signal.aborted) onAbort();
    });
    try {
      return await Promise.race([work, aborted]);
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
  }
  async list(id, { query = "", cursor = 0 } = {}, signal) {
    if (!Number.isInteger(cursor) || cursor < 0 || cursor > 10000)
      throw new Error("Invalid tool catalog cursor.");
    return this.run(
      id,
      async (client) => {
        const result = await client.listTools(undefined, {
          cacheMode: "refresh",
          signal,
        });
        const terms = String(query).toLowerCase().split(/\s+/).filter(Boolean);
        const tools = result.tools.filter((t) =>
          terms.every((q) =>
            `${t.name} ${t.description || ""}`.toLowerCase().includes(q),
          ),
        );
        return {
          tools: tools
            .slice(cursor, cursor + 12)
            .map(({ name, description, inputSchema }) => ({
              name,
              description,
              inputSchema,
            })),
          total: tools.length,
          nextCursor: cursor + 12 < tools.length ? cursor + 12 : null,
          instructions:
            "Call rea_call with the exact tool name and arguments matching inputSchema. discover_tools can load cold tools in a hot/cold REA checkout.",
        };
      },
      signal,
    );
  }
  async call(id, name, args, signal) {
    if (typeof name !== "string" || !/^[A-Za-z0-9_.:-]{1,150}$/.test(name))
      throw new Error("A valid REA tool name is required.");
    if (
      !args ||
      typeof args !== "object" ||
      Array.isArray(args) ||
      JSON.stringify(args).length > 200000
    )
      throw new Error("REA arguments must be a bounded JSON object.");
    return this.run(
      id,
      async (client) => {
        let result;
        try {
          result = await client.callTool(
            { name, arguments: args },
            { signal, timeout: 600000 },
          );
        } catch (error) {
          try {
            await this.onResult(id, name, args, {
              isError: true,
              content: [{ type: "text", text: error.message }],
              outcome: "unknown",
            });
          } catch {}
          // An interrupted call can keep mutating the remote ledger even after the
          // client returns. Discard this worker; never retry the operation here.
          if (
            signal?.aborted ||
            error.code === -32001 ||
            error.name === "TimeoutError"
          )
            await this.close(id, true);
          throw error;
        }
        try {
          await this.onResult(id, name, args, result);
        } catch (error) {
          return {
            ...result,
            content: [
              ...(result.content || []),
              {
                type: "text",
                text:
                  "Vertex notebook could not retain this result: " +
                  error.message +
                  ". Export the REA evidence before closing the worker.",
              },
            ],
          };
        }
        return result;
      },
      signal,
    );
  }
  async close(id, force = false) {
    const w = this.workers.get(id);
    if (!w) return { closed: false };
    if (w.active && !force)
      throw new Error(
        "The investigation is busy. Wait for its tool call before closing.",
      );
    w.closed = true;
    this.workers.delete(id);
    try {
      await (await w.starting).close();
    } catch {}
    return { closed: true };
  }
  async reap() {
    for (const [id, w] of this.workers)
      if (!w.active && this.now() - w.lastUsed >= this.idleMs)
        await this.close(id);
  }
  async dispose() {
    this.closed = true;
    clearInterval(this.timer);
    await Promise.all(
      [...this.workers.keys()].map((id) => this.close(id, true)),
    );
  }
}
export async function realConnector() {
  // Resolve the SDK from the pinned bridge rather than adding a second MCP SDK.
  const require = createRequire(import.meta.url);
  const bridgeRequire = createRequire(
    require.resolve("@deepseek-ai/dsh-mcp-client"),
  );
  const { Client } = bridgeRequire("@modelcontextprotocol/client");
  const { StdioClientTransport } = bridgeRequire(
    "@modelcontextprotocol/client/stdio",
  );
  const { scrubbedParentEnv } = await import("@deepseek-ai/dsh-subprocess");
  return async () => {
    const client = new Client(
      { name: "vertex-investigation", version: "1.0.0" },
      { capabilities: {}, versionNegotiation: { mode: "auto" } },
    );
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [
        join(dirname(fileURLToPath(import.meta.url)), "bin/rea-mcp.mjs"),
        "mcp",
      ],
      env: {
        ...scrubbedParentEnv(),
        ...(process.env.REA_CHECKOUT
          ? { REA_CHECKOUT: process.env.REA_CHECKOUT }
          : {}),
      },
      stderr: "pipe",
    });
    // Stderr is bounded and never fed into a tool result; the UI reports the connection error.
    transport.stderr?.on("data", () => {});
    try {
      await client.connect(transport, { timeout: 120000 });
      return client;
    } catch (error) {
      await transport.close().catch(() => {});
      throw error;
    }
  };
}
export async function apply(ctx, config = {}) {
  const { defineTool } = await import("@deepseek-ai/dsh-tools");
  const { createMcpToolDefinition } = await import(
    "@deepseek-ai/dsh-mcp-client"
  );
  const store = createNotebookStore();
  const pool = new WorkerPool({
    connect: config.connect || (await realConnector()),
    onResult: (...args) => store.evidence(...args),
  });
  const output = {
    schema: { type: "object", additionalProperties: true },
    render: (_args, value) => [{ type: "text", text: JSON.stringify(value) }],
  };
  ctx.tools.register(
    defineTool({
      name: "rea_tools",
      description:
        "Discover the tools and exact argument schemas of this session’s isolated REA worker. Starts the worker on first use. Pages 12 tools at a time.",
      parameters: { query: { type: "string" }, cursor: { type: "integer" } },
      output,
      execute: (args, exec) => pool.list(sessionOf(exec), args, exec.signal),
    }),
  );
  ctx.tools.register(
    createMcpToolDefinition(ctx, {
      name: "rea_call",
      rawName: "rea_call",
      description:
        "Call an REA tool in this session’s isolated worker. Use rea_tools to inspect its schema; tool must be its exact REA name. Independent sessions and subagents never share the active target or evidence ledger.",
      inputSchema: {
        type: "object",
        properties: {
          tool: { type: "string" },
          arguments: { type: "object", additionalProperties: true },
        },
        required: ["tool", "arguments"],
        additionalProperties: false,
      },
      call: (args, exec) =>
        pool.call(sessionOf(exec), args.tool, args.arguments, exec.signal),
    }),
  );
  ctx.tools.register(
    defineTool({
      name: "rea_close",
      description:
        "Close only this session’s REA worker after exporting the REA evidence bundle. Durable Vertex notebook evidence remains available.",
      parameters: {},
      output,
      execute: (_args, exec) => pool.close(sessionOf(exec)),
    }),
  );
  ctx.effect(() => () => pool.dispose(), "rea: isolated workers");
}
