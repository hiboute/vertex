/** A real Chromium page through the panel's CDP adapter and a fenced API fixture. */
import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { apply, WORK_PATH, INPUT_PATH } from "./index.js";
const require = createRequire(import.meta.url);
const paths = (
  process.env.STEEL_TEST_NODE_PATH ||
  "/workspace/steel-browser/node_modules:/workspace/steel-browser/ui/node_modules"
)
  .split(":")
  .map((p) => p.replace(/\/node_modules$/, ""));
const puppeteer = require(require.resolve("puppeteer-core", { paths }));
const { WebSocket, WebSocketServer } = require(
  require.resolve("ws", { paths }),
);
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_BIN || "/usr/bin/chromium",
  headless: true,
  args: ["--no-sandbox"],
});
const page = await browser.newPage();
await page.setViewport({ width: 900, height: 650 });
const fixture = http.createServer((_req, res) => {
  res.setHeader("content-type", "text/html");
  res.end(
    '<h1>Settings</h1><div id="notice">Saved</div><input id="name" aria-label="Name"><input id="password" type="password"><button id="submit">Save</button>',
  );
});
fixture.listen(0, "127.0.0.1");
await once(fixture, "listening");
await page.goto(`http://127.0.0.1:${fixture.address().port}`);
const pageId = page.target()._targetId;
const lease = "test-human-token",
  tickets = new Set(),
  procedures = [];
const sockets = new Set();
let requests = 0;
const api = http.createServer(async (req, res) => {
  let raw = "";
  for await (const c of req) raw += c;
  const body = raw ? JSON.parse(raw) : {};
  res.setHeader("content-type", "application/json");
  if (req.url === "/v1/sessions?include=parked")
    return res.end(
      JSON.stringify([
        {
          id: "test-browser",
          status: "live",
          dimensions: { width: 900, height: 650 },
        },
      ]),
    );
  if (req.url === "/v1/sessions/test-browser/live-details")
    return res.end(
      JSON.stringify({
        pages: [{ id: pageId, url: page.url(), title: "Settings" }],
      }),
    );
  if (req.url === "/v1/sessions/test-browser/control/ticket") {
    requests++;
    if (req.headers["x-steel-control"] !== lease) {
      res.statusCode = 409;
      return res.end(JSON.stringify({ message: "Take control" }));
    }
    const ticket = `ticket-${requests}`;
    tickets.add(ticket);
    return res.end(JSON.stringify({ ticket }));
  }
  if (req.url === "/v1/procedures" && req.method === "POST") {
    const item = {
      ...body,
      id: `procedure-${procedures.length + 1}`,
      version: 1,
    };
    procedures.push(item);
    return res.end(JSON.stringify(item));
  }
  res.statusCode = 404;
  res.end("{}");
});
const wss = new WebSocketServer({ noServer: true });
api.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url, "http://localhost"),
    ticket = url.searchParams.get("controlTicket");
  if (!tickets.delete(ticket)) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (incoming) => {
    const upstream = new WebSocket(browser.wsEndpoint());
    sockets.add(incoming);
    sockets.add(upstream);
    const queue = [];
    incoming.on("message", (data) => {
      if (upstream.readyState === WebSocket.OPEN)
        upstream.send(data.toString());
      else queue.push(data.toString());
    });
    upstream.on("open", () => {
      for (const data of queue) upstream.send(data);
    });
    upstream.on("message", (data) => {
      if (incoming.readyState === WebSocket.OPEN)
        incoming.send(data.toString());
    });
    incoming.on("close", () => {
      sockets.delete(incoming);
      upstream.close();
    });
    upstream.on("close", () => {
      sockets.delete(upstream);
      incoming.close();
    });
    incoming.on("error", () => {});
    upstream.on("error", () => {});
  });
});
api.listen(0, "127.0.0.1");
await once(api, "listening");
const routes = new Map(),
  cleanup = [];
apply(
  {
    connection: { fetch: { register: (r) => routes.set(r.path, r) } },
    on: () => {},
    effect: (fn) => cleanup.push(fn()),
  },
  { steelApiUrl: `http://127.0.0.1:${api.address().port}` },
);
const call = async (path, body) => {
  const r = await routes.get(path).fetch(
    new Request(`http://harness${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
  return { status: r.status, body: await r.json() };
};
try {
  const spec = {
    label: "Saved status",
    kind: "text",
    selector: "#notice",
    expected: "Saved",
  };
  assert.equal(
    (
      await call(WORK_PATH, {
        action: "assertion-check",
        pageId,
        spec,
        controlToken: "forged",
      })
    ).status,
    409,
  );
  const checked = await call(WORK_PATH, {
    action: "assertion-check",
    pageId,
    spec,
    controlToken: lease,
  });
  assert.equal(checked.status, 200);
  assert.equal(checked.body.result.status, "passed");
  assert.equal(
    checked.body.evidence.sha256,
    createHash("sha256")
      .update(Buffer.from(checked.body.evidence.data, "base64"))
      .digest("hex"),
  );
  assert.ok(Buffer.from(checked.body.evidence.data, "base64").length > 1000);
  assert.equal(
    (
      await call(WORK_PATH, {
        action: "assertion-check",
        pageId,
        spec: { ...spec, expected: "Not saved" },
        controlToken: lease,
      })
    ).body.result.status,
    "failed",
  );
  const saved = await call(WORK_PATH, {
    action: "assertion-save",
    pageId,
    spec,
    url: page.url(),
    controlToken: lease,
  });
  assert.equal(saved.body.version, 1);
  assert.equal(saved.body.steps[1].assertion.command.target.css, "#notice");
  const started = await call(WORK_PATH, {
    action: "demonstration-start",
    pageId,
    controlToken: lease,
  });
  assert.equal(started.status, 200);
  const id = started.body.demonstration.id;
  const box = await page.$eval("#name", (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x + 5, y: r.y + 5 };
  });
  const send = (messages) =>
    call(INPUT_PATH, {
      pageId,
      controlToken: lease,
      demonstrationId: id,
      messages,
    });
  await send([
    {
      type: "mouseEvent",
      event: { type: "mousePressed", button: "left", ...box },
    },
    {
      type: "mouseEvent",
      event: { type: "mouseReleased", button: "left", ...box },
    },
  ]);
  await send([{ type: "keyEvent", event: { type: "char", text: "X" } }]);
  const recording = await call(WORK_PATH, {
    action: "demonstration-read",
    id,
    pageId,
    controlToken: lease,
  });
  assert.equal(recording.body.demonstration.steps.length, 2);
  assert.equal(JSON.stringify(recording.body).includes('"text":"X"'), false);
  assert.equal(
    (
      await call(WORK_PATH, {
        action: "demonstration-save",
        id,
        pageId,
        controlToken: lease,
        expectedRevision: 1,
        name: "Outdated",
      })
    ).status,
    409,
  );
  const result = await call(WORK_PATH, {
    action: "demonstration-save",
    id,
    pageId,
    controlToken: lease,
    expectedRevision: recording.body.demonstration.revision,
    name: "Fill name",
    spec: { kind: "visible", label: "Name field", selector: "#name" },
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.steps[2].input.commands[0].value.$input, "input_1");
  console.log(
    "browser learning: Chromium assertions, screenshot evidence, semantic recordings, secret-free input parameters, and stale revision rejection passed",
  );
} finally {
  for (const fn of cleanup) await fn?.();
  for (const s of sockets) s.terminate();
  wss.close();
  api.closeAllConnections();
  fixture.closeAllConnections();
  await Promise.all([
    new Promise((r) => api.close(r)),
    new Promise((r) => fixture.close(r)),
    browser.close(),
  ]);
}
