/** Actual Chromium render test. Set STEEL_TEST_NODE_PATH to directories containing
 * esbuild, react, react-dom and puppeteer-core; CHROME_BIN defaults to Chromium. */
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
const require = createRequire(import.meta.url);
const nodePaths = (
  process.env.STEEL_TEST_NODE_PATH || path.resolve("node_modules")
).split(path.delimiter);
const load = (name) =>
  require(
    require.resolve(name, { paths: nodePaths.map((dir) => path.dirname(dir)) }),
  );
const { build } = load("esbuild");
const puppeteer = load("puppeteer-core");
const source = await fs.readFile(
  new URL("./client.js", import.meta.url),
  "utf8",
);
const entry = `import React from 'react';import{createRoot}from'react-dom/client';
const params=new URLSearchParams(location.search);const mode=params.get('mode')||'';const chat=params.get('chat')||'chat-1';
window.testState={visible:true};window.opened=[];window.mountedChat=chat;const root=createRoot(document.getElementById('app'));let Body;
window.composer={phase:'plain',draft:''};const input={state:{getSnapshot:()=>window.composer},setDraft:text=>{if(window.composer.phase==='plain')window.composer.draft=text;}};
const dicts={};
const ctx={effect:fn=>fn(),locale:{register:(ns,locale,dict)=>{if(locale==='en')dicts[ns]=dict;return()=>{};},bind:ns=>key=>dicts[ns]?.[key]??key},sessions:{scope:id=>id},conversation:{input:{for:()=>input}},sidebarRightTabs:{register:()=>()=>{}},slots:{inject:(_name,fn)=>fn(),register:(config,component)=>{if(config.name==='sidebar.right.pane.tab'&&mode!=='watch'){Body=component;window.render=()=>root.render(React.createElement(Body,{ctx,sessionId:chat,t:ctx.locale.bind('steel-browser'),useTabInfo:()=>({tab:{visible:window.testState.visible}})}));window.render();}return()=>{};}},sidebarRight:{mounted:{getSnapshot:()=>mode==='watch'?window.mountedChat:null},openTabs:{getSnapshot:()=>[]},isExpanded:()=>true,openTab:kind=>window.opened.push({kind,chat:window.mountedChat})}};
const originalTimeout=window.setTimeout.bind(window);window.setTimeout=(fn,ms,...rest)=>originalTimeout(fn,ms===20000?150:mode==='watch'&&ms===3000?100:ms,...rest);
window.__ModuleLoader__={load:module=>module.factory(name=>{if(name==='react')return React;throw Error(name);}).apply(ctx)};
${source}`;
const built = await build({
  stdin: { contents: entry, resolveDir: process.cwd() },
  bundle: true,
  write: false,
  nodePaths,
  platform: "browser",
  format: "iife",
  define: { "process.env.NODE_ENV": '"development"' },
});
const calls = [];
let holdAcquisition = false,
  delayedGrant;
let lease = null,
  generation = 0,
  token,
  failNextRun = true;
const receipt = {
  id: "receipt-1",
  status: "uncertain",
  summary: "Submission was sent; a confirmation could not be verified.",
  assertions: [
    {
      id: "confirmation",
      label: "Confirmation receipt",
      status: "unavailable",
      reason: "The destination returned no confirmation.",
    },
  ],
};
// The stream scenario (chat-s): pages, per-page stream behaviour, failures.
const scene = {
  pages: [],
  modes: {},
  stateFail: null,
  inputFail: null,
  renewFail: 0,
  shortLease: false,
  activity: {},
  connectors: "healthy",
  oauthUrl: null,
};
const steelConnector = (status, extra = {}) => ({
  id: "steel-1",
  name: "Steel-Browser",
  transport: "streamable-http",
  auth: "oauth",
  oauth: { enabled: true, connected: true },
  enabled: true,
  status,
  ...extra,
});
const connectorLists = {
  healthy: { connectors: [steelConnector({ state: "ready", tools: [{ name: "browser_navigate" }], error: null })] },
  unauthorized: { connectors: [steelConnector({ state: "error", tools: [], error: "HTTP 401: invalid_token (the sign-in expired)" })] },
  disabled: { connectors: [steelConnector({ state: "disabled", tools: [], error: null }, { enabled: false })] },
  missing: { connectors: [{ id: "gh", name: "GitHub", enabled: true, status: { state: "ready", tools: [{ name: "x" }] } }] },
};
const streams = new Set();
const connections = [];
let jpeg = "";
const frameEvent = (pageId) =>
  `event: frame\ndata: ${JSON.stringify({ data: jpeg, url: `https://${pageId}.example/`, title: `Page ${pageId}` })}\n\n`;
const endStreams = (pageId, reason) => {
  for (const open of [...streams]) {
    if (open.pageId !== pageId) continue;
    if (reason) open.res.write(`event: ${reason === "page closed" ? "closed" : "ended"}\ndata: ${JSON.stringify({ reason })}\n\n`);
    open.res.end();
    streams.delete(open);
  }
};
const openStreams = (pageId) =>
  [...streams].filter((open) => open.pageId === pageId).length;
const server = http.createServer(async (req, res) => {
  if (req.url === "/" || req.url.startsWith("/?")) {
    res.setHeader("content-type", "text/html");
    res.end(
      '<!doctype html><html><head><style>body{margin:0;font-family:sans-serif;background:#f8fafc}#app{width:700px;height:900px;margin:20px auto;--dsw-alias-bg-base:#fff;--dsw-alias-bg-layer-1:#f3f4f6;--dsw-alias-label-primary:#172033;--dsw-alias-label-secondary:#475569;--dsw-alias-label-tertiary:#64748b;--dsw-alias-border-primary:#ddd}</style></head><body><div id="app"></div><script src="/bundle.js"></script></body></html>',
    );
    return;
  }
  if (req.url === "/bundle.js") {
    res.setHeader("content-type", "text/javascript");
    res.end(built.outputFiles[0].text);
    return;
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null;
  const url = new URL(req.url, "http://fixture");
  calls.push({
    path: url.pathname,
    query: url.searchParams,
    action: body?.action || url.searchParams.get("action"),
    method: req.method,
    body,
  });
  const reply = (value, status = 200) => {
    res.statusCode = status;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(value));
  };
  if (url.pathname.endsWith("/stream")) {
    const pageId = url.searchParams.get("pageId");
    connections.push({ pageId, at: Date.now() });
    const mode = scene.modes[pageId] || "hold";
    if (mode === "409") return reply({ error: "That page is not in a live Steel session." }, 409);
    if (mode === "500") return reply({ error: "Steel restarting" }, 500);
    if (mode === "403") return reply({ error: "Forbidden" }, 403);
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(`event: hello\ndata: ${JSON.stringify({ pageId })}\n\n`);
    res.write(frameEvent(pageId));
    const open = { pageId, res };
    streams.add(open);
    res.on("close", () => streams.delete(open));
    return;
  }
  if (url.pathname === "/api/mcp-connectors/connectors") {
    if (scene.connectors === "absent") return reply({ error: "Not found" }, 404);
    return reply(connectorLists[scene.connectors]);
  }
  if (url.pathname === "/api/mcp-connectors/oauth/start")
    return reply({ authorizationUrl: scene.oauthUrl ?? `https://auth.example/authorize?id=${url.searchParams.get("id")}` });
  if (url.pathname.endsWith("/activity") && scene.activityStall) return;
  if (url.pathname.endsWith("/activity"))
    return reply({ enabled: true, used: scene.activity[url.searchParams.get("sessionId")] ?? null });
  if (url.pathname.endsWith("/input")) {
    if (scene.inputFail) {
      const status = scene.inputFail;
      scene.inputFail = null;
      return reply({ error: status === 409 ? "Browser control ended." : "Bad gateway" }, status);
    }
    if (body.controlToken !== token) return reply({ error: "Stale token" }, 409);
    return reply({ ok: true });
  }
  if (url.pathname.endsWith("/inspect"))
    return reply({ element: { tag: "button", selector: "#go", text: "Go", url: "https://p1.example/" } });
  if (url.pathname.endsWith("/state") && url.searchParams.get("sessionId") === "chat-s") {
    if (scene.stateFail === "denied")
      return reply({ error: "This signed-in account has no configured Steel human identity." }, 403);
    if (typeof scene.stateFail === "number" && scene.stateFail > 0) {
      scene.stateFail -= 1;
      return reply({ enabled: true, used: null, steel: null, error: "Steel timed out" });
    }
    return reply({
      enabled: true,
      used: null,
      steel: {
        id: "session-s",
        status: "live",
        pages: scene.pages,
        sessions: [{ id: "session-s", status: "live", mine: true }],
        parked: [],
      },
    });
  }
  // chat-h: a backend that cannot ask the dsh for the mark (it says `hinted`);
  // chat-g: today's gate, which answers with the mark it read (none here).
  if (url.pathname.endsWith("/state") && ["chat-h", "chat-g"].includes(url.searchParams.get("sessionId")))
    return reply({
      enabled: true,
      used: null,
      ...(url.searchParams.get("sessionId") === "chat-h" ? { hinted: true } : {}),
      steel: {
        id: "session-h",
        status: "live",
        pages: [],
        sessions: [{ id: "session-h", status: "live", mine: true }],
        parked: [],
      },
    });
  if (url.pathname.endsWith("/state"))
    return reply({
      enabled: true,
      used: null,
      steel: {
        id: "session-1",
        status: "live",
        pages: [],
        sessions: [{ id: "session-1", name: "This chat", status: "live" }],
        parked: [],
      },
    });
  if (url.pathname.endsWith("/control")) {
    if (req.method === "GET") return reply({ lease });
    if (body.action === "acquire" || body.action === "transfer") {
      token = `token-${++generation}`;
      lease = {
        mode: "human",
        ownerId: "human@example.test",
        generation,
        expiresAt: new Date(Date.now() + (scene.shortLease ? 2500 : 60000)).toISOString(),
      };
      if (holdAcquisition) {
        delayedGrant = () => reply({ token, lease });
        return;
      }
      return reply({ token, lease });
    }
    if (body.controlToken !== token)
      return reply({ error: "Stale token" }, 409);
    if (body.action === "renew") {
      if (scene.renewFail > 0) {
        scene.renewFail -= 1;
        return reply({ error: "Bad gateway" }, 502);
      }
      return reply({ lease });
    }
    if (body.action === "release") {
      lease = null;
      return reply({ success: true });
    }
  }
  if (url.pathname.endsWith("/session"))
    return reply(
      url.searchParams.get("action") === "explanation"
        ? {
            primary: {
              title: "Waiting for you",
              detail: "The site requires you to verify the account.",
              next: "Take control and complete verification.",
            },
            lastAction: { tool: "browser_navigate" },
          }
        : null,
    );
  if (url.pathname.endsWith("/work")) {
    const action = body?.action || url.searchParams.get("action");
    if (action === "inbox")
      return reply({
        items: [
          {
            id: "review:one",
            kind: "review",
            title: "Confirm the prepared action",
            status: "waiting",
            revision: "revision-7",
            details: {
              contentHash: "body-hash",
              proposal: { action: "submit", amount: 49 },
            },
            actions: ["approve", "reject"],
          },
          {
            id: "run:one",
            kind: "run",
            title: "Check uncertain action",
            status: "uncertain",
            sessionId: "session-1",
            revision: "run-8",
            details: { stepId: "submit" },
            actions: ["retry"],
          },
        ],
      });
    if (action === "inbox-action") return reply({ accepted: true });
    if (action === "receipts") return reply({ receipts: [receipt] });
    if (action === "procedures")
      return reply({
        procedures: [
          {
            id: "lookup",
            name: "Lookup order",
            description: "Look up an owned order.",
            version: 2,
            inputSchema: {
              type: "object",
              properties: {
                order: {
                  type: "object",
                  description: "Order search fields",
                  default: { number: "example-1" },
                },
              },
              required: ["order"],
            },
          },
        ],
      });
    if (action === "procedure-run") {
      if (failNextRun) {
        failNextRun = false;
        return reply({ error: "Temporary network failure" }, 503);
      }
      return reply({ runId: "run-1" });
    }
  }
  reply({ error: "Unknown route" }, 404);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_BIN || "/usr/bin/chromium",
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
const page = await browser.newPage();
await page.setViewport({ width: 900, height: 1050 });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const text = () => page.evaluate(() => document.body.innerText);
const click = async (label) => {
  await page.waitForFunction(
    (label) =>
      [...document.querySelectorAll("button")].some(
        (button) => button.textContent === label && !button.disabled,
      ),
    {},
    label,
  );
  await page.evaluate(
    (label) =>
      [...document.querySelectorAll("button")]
        .find((button) => button.textContent === label)
        .click(),
    label,
  );
};
try {
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.waitForFunction(() =>
    document.body.innerText.includes("Waiting for you"),
  );
  assert.match(await text(), /Observer mode/);
  assert.ok(!calls.some((call) => call.action === "acquire"));
  await click("Take control");
  await page.waitForFunction(() =>
    document.body.innerText.includes("You control this browser"),
  );
  await new Promise((resolve) => setTimeout(resolve, 500));
  const renews = calls.filter((call) => call.action === "renew");
  assert.ok(renews.length >= 2);
  assert.ok(renews.every((call) => call.body.controlToken === "token-1"));
  assert.equal(
    calls.filter((call) => call.action === "acquire").length,
    1,
    "polls never acquire again",
  );
  await click("Work inbox");
  await page.waitForFunction(() =>
    document.body.innerText.includes("Confirm the prepared action"),
  );
  assert.match(await text(), /"amount": 49/);
  await click("Approve displayed action");
  await page.waitForFunction(
    () => !document.querySelector(".stb-primary")?.disabled,
  );
  assert.deepEqual(calls.find((call) => call.action === "inbox-action").body, {
    action: "inbox-action",
    id: "review:one",
    expectedRevision: "revision-7",
    decision: "approve",
    contentHash: "body-hash",
  });
  assert.equal(
    await page.evaluate(
      () =>
        [...document.querySelectorAll("button")].find(
          (button) => button.textContent === "Resume task",
        ).disabled,
    ),
    true,
    "uncertain actions cannot be blindly retried",
  );
  await page.select(".stb-work-card select", "applied");
  await page.type(
    ".stb-work-card textarea",
    "The destination shows confirmation number 42.",
  );
  await click("Resume task");
  await page.waitForFunction(
    () => !document.querySelector(".stb-primary")?.disabled,
  );
  const resumed = calls.find((call) => call.body?.id === "run:one");
  assert.deepEqual(resumed.body.resolution, {
    stepId: "submit",
    outcome: "applied",
    evidence: "The destination shows confirmation number 42.",
  });
  assert.equal(resumed.body.controlToken, "token-1");
  await click("Completion receipts");
  await page.waitForFunction(() =>
    document.body.innerText.includes("Outcome uncertain"),
  );
  assert.match(await text(), /Confirmation receipt: unavailable/);
  await page.screenshot({
    path: process.env.STEEL_TEST_SCREENSHOT || "/tmp/steel-harness-panel.png",
  });
  await click("Procedures");
  await click("Configure run");
  const inputs = await page.$eval(
    'textarea[aria-label="Procedure inputs JSON"]',
    (element) => element.value,
  );
  assert.deepEqual(JSON.parse(inputs), { order: { number: "example-1" } });
  await click("Start procedure");
  await page.waitForFunction(() =>
    document.body.innerText.includes("Temporary network failure"),
  );
  await click("Start procedure");
  await page.waitForFunction(
    () =>
      !document.querySelector('textarea[aria-label="Procedure inputs JSON"]'),
  );
  const runs = calls.filter((call) => call.action === "procedure-run");
  assert.equal(runs.length, 2);
  assert.equal(
    runs[0].body.idempotencyKey,
    runs[1].body.idempotencyKey,
    "network retries reuse the same run attempt",
  );
  assert.deepEqual(runs[0].body.inputs, { order: { number: "example-1" } });
  await page.evaluate(() => {
    window.testState.visible = false;
    window.render();
  });
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.ok(
    calls.some(
      (call) =>
        call.action === "release" && call.body.controlToken === "token-1",
    ),
  );
  const afterClose = calls.length;
  await new Promise((resolve) => setTimeout(resolve, 2500));
  assert.equal(
    calls.length,
    afterClose,
    "a hidden panel stops all polling and renewal",
  );
  holdAcquisition = true;
  await page.evaluate(() => {
    window.testState.visible = true;
    window.render();
  });
  await click("Take control");
  for (let attempt = 0; attempt < 50 && !delayedGrant; attempt++)
    await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(delayedGrant, "acquisition is waiting at the backend");
  await page.evaluate(() => {
    window.testState.visible = false;
    window.render();
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  delayedGrant();
  for (
    let attempt = 0;
    attempt < 50 &&
    !calls.some(
      (call) =>
        call.action === "release" && call.body.controlToken === "token-2",
    );
    attempt++
  )
    await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(
    calls.some(
      (call) =>
        call.action === "release" && call.body.controlToken === "token-2",
    ),
    "a grant that arrives after closing the panel is released immediately",
  );
  // Video, reconnection, page following, input and lease reliability.
  const shot = await browser.newPage();
  await shot.setViewport({ width: 640, height: 400 });
  await shot.setContent('<body style="margin:0;background:#2563eb"><h1 style="color:#fff;margin:40px">Fixture page</h1></body>');
  jpeg = (await shot.screenshot({ type: "jpeg", quality: 60 })).toString("base64");
  await shot.close();
  const live = await browser.newPage();
  await live.setViewport({ width: 900, height: 1050 });
  live.on("pageerror", (error) => errors.push(error.message));
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const liveText = () => live.evaluate(() => document.body.innerText);
  const streamState = () => live.evaluate(() => document.querySelector("[data-stream]")?.dataset.stream);
  // The fixture's explanation reads "Next: Take control and complete verification.",
  // so control state is read from the control bar's button, never from page text.
  const controlButton = () => live.evaluate(() => document.querySelector(".stb-control button")?.textContent);
  const until = async (fn, label, ms = 8000) => {
    const end = Date.now() + ms;
    for (;;) {
      if (await fn()) return;
      if (Date.now() > end) throw new Error(`Timed out: ${label}`);
      await sleep(50);
    }
  };
  const clickIn = async (target, label) => {
    await target.waitForFunction(
      (label) => [...document.querySelectorAll("button")].some((b) => b.textContent === label && !b.disabled),
      {},
      label,
    );
    await target.evaluate(
      (label) => [...document.querySelectorAll("button")].find((b) => b.textContent === label && !b.disabled).click(),
      label,
    );
  };
  const port = server.address().port;
  scene.pages = [{ id: "p1", url: "https://p1.example/", title: "Page p1", favicon: null }];
  await live.goto(`http://127.0.0.1:${port}/?chat=chat-s`);
  await until(async () => (await streamState()) === "live", "first frame");
  assert.ok(await live.$eval(".stb-img", (img) => img.naturalWidth > 0));

  // An `ended` stream (Steel restart, observer failure) reconnects; it used to blank the panel.
  const before = connections.filter((c) => c.pageId === "p1").length;
  const endedAt = Date.now();
  endStreams("p1", "screencast ended");
  await until(async () => (await streamState()) === "reconnecting", "reconnecting state");
  assert.ok(await live.$(".stb-reconnect"), "the last frame is dimmed and labelled while reconnecting");
  assert.match(await liveText(), /Reconnecting to the page/);
  await until(async () => (await streamState()) === "live", "reconnected");
  const again = connections.filter((c) => c.pageId === "p1");
  assert.equal(again.length, before + 1, "one reconnect, not a storm");
  assert.ok(again.at(-1).at - endedAt >= 600, "the reconnect waits for its backoff");
  assert.equal(await live.$(".stb-reconnect"), null);

  // Steel restarting: failures back off instead of hammering, Retry reconnects now.
  scene.modes.p1 = "500";
  const failFrom = connections.length;
  endStreams("p1");
  await sleep(4000);
  const failed = connections.slice(failFrom).filter((c) => c.pageId === "p1").length;
  assert.ok(failed >= 2 && failed <= 4, `backoff keeps reconnects few (${failed} in 4 s)`);
  assert.equal(await streamState(), "reconnecting");
  scene.modes.p1 = "hold";
  const retryAt = Date.now();
  await clickIn(live, "Retry");
  await until(async () => (await streamState()) === "live", "retry now");
  assert.ok(Date.now() - retryAt < 1500, "Retry does not wait for the backoff");

  // The agent opens a new tab: the panel follows it.
  scene.pages = [...scene.pages, { id: "p2", url: "https://p2.example/", title: "Page p2", favicon: null }];
  await until(async () => openStreams("p2") === 1 && openStreams("p1") === 0, "follows the new tab");
  await until(async () => (await streamState()) === "live", "new tab live");
  assert.match(await liveText(), /Page p2/);

  // The new tab closes: the panel goes back to the other page and leaves the closed one alone.
  endStreams("p2", "page closed");
  await until(async () => openStreams("p1") === 1, "back to p1");
  await sleep(1500);
  assert.equal(openStreams("p2"), 0);
  assert.equal(connections.filter((c) => c.pageId === "p2").length, 1, "a closed page is not retried");

  // A page Steel no longer knows (409): no retry storm, an empty view with Retry.
  scene.pages = scene.pages.filter((p) => p.id === "p1");
  scene.modes.p1 = "409";
  endStreams("p1", "screencast ended");
  await until(async () => (await liveText()).includes("Steel has no page open"), "gone page view");
  const goneFrom = connections.length;
  await sleep(2500);
  assert.equal(connections.length - goneFrom, 0, "a gone page is not polled again");
  scene.modes.p1 = "hold";
  await clickIn(live, "Retry");
  await until(async () => (await streamState()) === "live", "retry after gone");

  // A stream refused (401/403: signed out, access removed) stops and says so.
  scene.modes.p1 = "403";
  endStreams("p1", "screencast ended");
  await until(async () => (await liveText()).includes("cannot watch this browser any more"), "denied view");
  const deniedFrom = connections.length;
  await sleep(2500);
  assert.equal(connections.length - deniedFrom, 0, "a refused stream is not retried");
  scene.modes.p1 = "hold";
  await clickIn(live, "Retry");
  await until(async () => (await streamState()) === "live", "retry after denied");
  assert.ok(!(await liveText()).includes("cannot watch this browser"));

  // One failed state read keeps the browser and its video on screen.
  const streamsBeforeBlip = connections.length;
  scene.stateFail = 1;
  await until(async () => scene.stateFail === 0, "state blip served");
  await sleep(2500);
  assert.equal(await streamState(), "live");
  assert.equal(connections.length, streamsBeforeBlip, "a state blip does not tear the video down");

  // Control: chunked paste, Ctrl+V left to the browser, double clicks, input failures.
  holdAcquisition = false;
  await clickIn(live, "Take control");
  await live.waitForFunction(() => document.body.innerText.includes("You control this browser"));
  const inputCalls = () => calls.filter((c) => c.path.endsWith("/input"));
  const pasteFrom = inputCalls().length;
  const pasted = "line one\r\nline two\n" + "y".repeat(4500);
  const prevented = await live.evaluate((text) => {
    const view = document.querySelector(".stb-view");
    view.focus();
    const key = new KeyboardEvent("keydown", { key: "v", code: "KeyV", ctrlKey: true, bubbles: true, cancelable: true });
    view.dispatchEvent(key);
    const data = new DataTransfer();
    data.setData("text/plain", text);
    view.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    return key.defaultPrevented;
  }, pasted);
  assert.equal(prevented, false, "Ctrl+V reaches the browser so the paste event fires");
  const pasteMessages = () => inputCalls().slice(pasteFrom).flatMap((c) => c.body.messages);
  const expected = pasted.replace(/\r\n?/g, "\n");
  await until(() => pasteMessages().map((m) => m.event.text ?? "").join("").length >= expected.length, "whole paste delivered");
  const sent = pasteMessages();
  assert.ok(sent.every((m) => m.type === "insertText"), "a paste is inserted as text, never typed as keys");
  assert.ok(!sent.some((m) => m.event.key === "Enter"), "a pasted newline does not press Enter (no early submit)");
  assert.equal(sent.map((m) => m.event.text).join(""), expected, "the text arrives whole, newlines kept as text");
  assert.ok(sent.length === 3 && sent.every((m) => m.event.text.length <= 2000), "long pastes are chunked under the route cap");

  // The agent opens a tab while the person drives: the view stays under their hands.
  const statesBefore = calls.filter((c) => c.path.endsWith("/state")).length;
  scene.pages = [...scene.pages, { id: "p3", url: "https://p3.example/", title: "Page p3", favicon: null }];
  await until(() => calls.filter((c) => c.path.endsWith("/state")).length >= statesBefore + 2, "state read twice after the new tab");
  await sleep(500);
  assert.equal(openStreams("p3"), 0, "holding control: a new tab does not take the view");
  assert.equal(openStreams("p1"), 1);
  assert.match(await liveText(), /You control this browser/);
  scene.pages = scene.pages.filter((p) => p.id !== "p3");
  const box = await live.$eval(".stb-img", (img) => { const r = img.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
  await live.mouse.move(box.x + box.w / 2, box.y + box.h / 2);
  for (let i = 0; i < 2; i++) {
    await live.mouse.down();
    await live.mouse.up();
  }
  await until(() => inputCalls().some((c) => c.body.messages.some((m) => m.event.type === "mousePressed" && m.event.clickCount === 2)), "double click");
  const pressed = inputCalls().flatMap((c) => c.body.messages).find((m) => m.event.type === "mousePressed");
  const natural = await live.$eval(".stb-img", (img) => [img.naturalWidth, img.naturalHeight]);
  assert.ok(Math.abs(pressed.event.x - natural[0] / 2) <= 2 && Math.abs(pressed.event.y - natural[1] / 2) <= 2, "pointer maps to frame pixels");
  scene.inputFail = 502;
  await live.keyboard.press("a");
  await live.waitForFunction(() => document.body.innerText.includes("Bad gateway"));
  assert.match(await liveText(), /You control this browser/, "a network blip on input keeps control");
  scene.inputFail = 409;
  await live.keyboard.press("b");
  await until(async () => (await controlButton()) === "Take control", "control ended");

  // A failed renew is retried while the lease holds; a lease that ran out ends control.
  scene.renewFail = 1;
  await clickIn(live, "Take control");
  await live.waitForFunction(() => document.body.innerText.includes("Control connection unstable"));
  await live.waitForFunction(() => document.body.innerText.includes("You control this browser"), { timeout: 8000 });
  assert.ok(calls.filter((c) => c.action === "renew" && c.body.controlToken === token).length >= 2);
  // A hidden browser tab disconnects video and stops state polling, but keeps renewing.
  const setHidden = (hidden) =>
    live.evaluate((hidden) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
  await setHidden(true);
  await until(async () => openStreams("p1") === 0, "hidden tab disconnects");
  const hiddenFrom = calls.length;
  await sleep(2500);
  const hiddenCalls = calls.slice(hiddenFrom);
  assert.ok(!hiddenCalls.some((c) => c.path.endsWith("/state") || c.path.endsWith("/stream")), "no polling while hidden");
  assert.ok(hiddenCalls.some((c) => c.action === "renew"), "the lease is still renewed while hidden");
  await setHidden(false);
  await until(async () => openStreams("p1") === 1 && (await streamState()) === "live", "visible again");
  await clickIn(live, "Release control");
  await until(async () => (await controlButton()) === "Take control", "control ended");
  scene.shortLease = true;
  scene.renewFail = 100;
  await clickIn(live, "Take control");
  await live.waitForFunction(() => document.body.innerText.includes("Browser control ended"), { timeout: 8000 });
  await live.waitForFunction(() => !document.body.innerText.includes("You control this browser"));
  scene.shortLease = false;
  scene.renewFail = 0;

  // Comment to composer: a composer that is sending is reported, not overwritten.
  await clickIn(live, "Comment");
  const area = await live.$eval(".stb-overlay", (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top }; });
  await live.mouse.move(area.x + 20, area.y + 20);
  await live.mouse.down();
  await live.mouse.move(area.x + 120, area.y + 80, { steps: 4 });
  await live.mouse.up();
  await live.type(".stb-pop textarea", "Make this bigger");
  await live.evaluate(() => { window.composer.phase = "sending"; });
  await clickIn(live, "Add to chat");
  await live.waitForFunction(() => document.body.innerText.includes("The composer is sending a message"));
  assert.equal(await live.evaluate(() => window.composer.draft), "");
  await live.evaluate(() => { window.composer.phase = "plain"; });
  await clickIn(live, "Add to chat");
  await live.waitForFunction(() => document.body.innerText.includes("Added to the chat."));
  assert.match(await live.evaluate(() => window.composer.draft), /Comment 2 on the Steel browser page[\s\S]*> Make this bigger[\s\S]*Element: <button>/);

  // A refusal is explained, not shown as Steel being down.
  scene.stateFail = "denied";
  const refused = await browser.newPage();
  refused.on("pageerror", (error) => errors.push(error.message));
  await refused.goto(`http://127.0.0.1:${port}/?chat=chat-s`);
  await refused.waitForFunction(() => document.body.innerText.includes("cannot use the Steel browser"));
  assert.ok(!(await refused.evaluate(() => document.body.innerText)).includes("not reachable"));
  await refused.close();
  // Steel down at first load: a clear offline view whose Retry recovers.
  scene.stateFail = 1000;
  const down = await browser.newPage();
  down.on("pageerror", (error) => errors.push(error.message));
  await down.goto(`http://127.0.0.1:${port}/?chat=chat-s`);
  await down.waitForFunction(() => document.body.innerText.includes("Steel is not reachable right now. (Steel timed out)"));
  scene.stateFail = null;
  await clickIn(down, "Retry");
  await down.waitForFunction(() => document.querySelector("[data-stream]")?.dataset.stream === "live");
  await down.close();
  await live.close();

  // The agent-side Steel connector: a broken one is shown with a way to fix it.
  const panel = await browser.newPage();
  panel.on("pageerror", (error) => errors.push(error.message));
  const panelText = () => panel.evaluate(() => document.querySelector(".stb")?.innerText ?? "");
  await panel.evaluateOnNewDocument(() => {
    window.popups = [];
    window.open = () => { const popup = { location: { href: "" }, close() { this.closed = true; } }; window.popups.push(popup); return popup; };
  });
  scene.connectors = "unauthorized";
  await panel.goto(`http://127.0.0.1:${port}/?chat=chat-s`);
  await panel.waitForFunction(() => document.querySelector(".stb-connector")?.innerText.includes("the Steel connector is failing"));
  assert.match(await panelText(), /HTTP 401: invalid_token/);
  await panel.evaluate(() => {
    const launcher = document.createElement("button");
    launcher.dataset.harnessLauncher = "";
    launcher.onclick = () => {
      const modal = document.createElement("div");
      modal.dataset.shortcutModal = "settings";
      modal.innerHTML = '<nav><button>General</button><button><span aria-hidden="true"></span>MCP connectors</button></nav>';
      modal.querySelectorAll("button")[1].onclick = () => { window.openedSection = "mcp-connectors"; };
      document.body.append(modal);
    };
    document.body.append(launcher);
  });
  await clickIn(panel, "Open MCP connectors");
  await panel.waitForFunction(() => window.openedSection === "mcp-connectors");
  // A sign-in address that is not a web page never loads in the pop-up.
  scene.oauthUrl = "javascript:alert(document.cookie)";
  await clickIn(panel, "Reconnect");
  await panel.waitForFunction(() => window.popups[0]?.closed === true);
  assert.equal(await panel.evaluate(() => window.popups[0].location.href), "", "a javascript: URL is never assigned");
  await panel.waitForFunction(() => document.body.innerText.includes("is not a web page"));
  scene.oauthUrl = null;
  await clickIn(panel, "Reconnect");
  await panel.waitForFunction(() => window.popups[1]?.location.href.startsWith("https://auth.example/authorize?id=steel-1"));
  assert.equal(await panel.evaluate(() => window.popups[1].closed), undefined, "a web sign-in page stays open");
  const started = calls.find((c) => c.path === "/api/mcp-connectors/oauth/start");
  assert.equal(started.body.origin, `http://127.0.0.1:${port}`);
  assert.match(await panelText(), /Finish the sign-in in the new window/);
  scene.connectors = "healthy";
  await panel.waitForFunction(() => !document.querySelector(".stb-connector"), { timeout: 10000 });
  scene.connectors = "disabled";
  await panel.reload();
  await panel.waitForFunction(() => document.querySelector(".stb-connector")?.innerText.includes("is turned off"));
  assert.ok(!(await panelText()).includes("Reconnect"), "Reconnect only for an expired sign-in");
  scene.connectors = "missing";
  await panel.reload();
  await panel.waitForFunction(() => document.querySelector(".stb-connector")?.innerText.includes("no Steel connector is set up"));
  scene.connectors = "absent";
  await panel.reload();
  await panel.waitForFunction(() => document.querySelector("[data-stream]")?.dataset.stream === "live");
  assert.equal(await panel.$(".stb-connector"), null, "no connectors route: no false alarm");
  const connectorPolls = calls.filter((c) => c.path === "/api/mcp-connectors/connectors").length;
  await sleep(2000);
  assert.ok(calls.filter((c) => c.path === "/api/mcp-connectors/connectors").length - connectorPolls <= 0, "connector health is polled cheaply");
  await panel.close();
  scene.connectors = "healthy";

  // The mark without a callback: the panel reads `activity` itself and names the
  // mark's browser on each state read; a backend that only got hints is not asked
  // for the mark, the one read here is shown.
  const stateCalls = (chat) => calls.filter((c) => c.path.endsWith("/state") && c.query.get("sessionId") === chat);
  scene.activity["chat-h"] = { tool: "browser_click", at: Date.now(), steel: "session-h", key: "chat-0123456789" };
  const hinted = await browser.newPage();
  hinted.on("pageerror", (error) => errors.push(error.message));
  await hinted.goto(`http://127.0.0.1:${port}/?chat=chat-h`);
  await hinted.waitForFunction(() => document.body.innerText.includes("Agent used browser_click"));
  const first = stateCalls("chat-h")[0];
  assert.equal(first.query.get("markSteel"), "session-h", "the first state read already names the mark's browser");
  assert.equal(first.query.get("markKey"), "chat-0123456789");
  assert.equal(first.query.get("steel"), "", "a hint is not the person's pick");
  // A mark whose fields are not plain names is not sent; one that goes away is no longer hinted.
  scene.activity["chat-h"] = { tool: "browser_type", at: Date.now(), steel: "bad id/../x", key: "k".repeat(201) };
  await hinted.waitForFunction(() => document.body.innerText.includes("Agent used browser_type"));
  const from = stateCalls("chat-h").length;
  await sleep(2600);
  const later = stateCalls("chat-h").slice(from);
  assert.ok(later.length >= 1);
  assert.ok(later.every((c) => !c.query.has("markSteel") && !c.query.has("markKey")), "an unusable mark gives no hint");
  await hinted.close();
  // A dsh that accepts the activity read and never answers does not hold the state reads back.
  scene.activityStall = true;
  const stalled = await browser.newPage();
  stalled.on("pageerror", (error) => errors.push(error.message));
  await stalled.goto(`http://127.0.0.1:${port}/?chat=chat-stall`);
  await sleep(7000);
  assert.ok(stateCalls("chat-stall").length >= 2, "state is still read, again and again, while activity stalls");
  await stalled.close();
  scene.activityStall = false;
  // Today's backend answers with the mark itself: what it says is shown, not the page's own read.
  scene.activity["chat-g"] = { tool: "browser_hover", at: Date.now(), steel: "session-h", key: "chat-g-key" };
  const gated = await browser.newPage();
  gated.on("pageerror", (error) => errors.push(error.message));
  await gated.goto(`http://127.0.0.1:${port}/?chat=chat-g`);
  await gated.waitForFunction(() => document.querySelector(".stb") !== null);
  await sleep(2600);
  assert.equal(stateCalls("chat-g").at(-1).query.get("markSteel"), "session-h", "the hints are sent to any backend");
  assert.ok(!(await gated.evaluate(() => document.body.innerText)).includes("Agent used"), "a backend that reads the mark is believed");
  await gated.close();

  // The tab opener: browser_* calls of the chat on screen, not web_* calls or old activity.
  const watch = await browser.newPage();
  watch.on("pageerror", (error) => errors.push(error.message));
  await watch.goto(`http://127.0.0.1:${port}/?mode=watch&chat=chat-w`);
  await watch.evaluate(() => localStorage.clear());
  scene.activity["chat-w"] = { tool: "web_search", at: Date.now() };
  await sleep(600);
  assert.deepEqual(await watch.evaluate(() => window.opened), [], "web_* tools do not open the browser");
  scene.activity["chat-w"] = { tool: "browser_navigate", at: Date.now() };
  await watch.waitForFunction(() => window.opened.length === 1);
  scene.activity["chat-old"] = { tool: "browser_click", at: Date.now() - 60 * 60_000 };
  await watch.evaluate(() => { window.mountedChat = "chat-old"; });
  await sleep(600);
  assert.equal(await watch.evaluate(() => window.opened.length), 1, "visiting an old chat does not reopen its browser");
  scene.activity["chat-old"] = { tool: "browser_click", at: Date.now() };
  await watch.waitForFunction(() => window.opened.some((o) => o.chat === "chat-old"));
  await watch.close();

  assert.deepEqual(errors, []);
  console.log(
    "steel-browser client: actual Chromium controls, inbox, procedures, receipts and hidden-panel cleanup, reconnects, page following, chunked input, lease retries, comments, the connector banner and the tab opener passed",
  );
} finally {
  for (const open of streams) open.res.end();
  await browser.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
