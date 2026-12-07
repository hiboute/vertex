/** Browser exercises the actual React page against the actual authenticated route handlers. */
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { createRequire } from "node:module";
import { apply } from "./index.js";
import { createNotebookStore } from "./store.js";
const require = createRequire(import.meta.url),
  nodePaths = (
    process.env.STEEL_TEST_NODE_PATH ||
    "/workspace/steel-browser/node_modules:/workspace/steel-browser/ui/node_modules"
  ).split(":");
const load = (name) =>
  require(require.resolve(name, { paths: nodePaths.map(dirname) }));
const { build } = load("esbuild"),
  puppeteer = load("puppeteer-core");
const root = await mkdtemp(join(tmpdir(), "vertex-lab-browser-")),
  store = createNotebookStore(root),
  routes = new Map();
apply(
  { connection: { fetch: { register: (r) => routes.set(r.path, r) } } },
  { store },
);
const saved = await store.evidence(
  "chat-1",
  "inspect_package",
  { path: "/app" },
  { content: [{ type: "text", text: "Package has a signature" }] },
);
const source = await readFile(new URL("./client.js", import.meta.url), "utf8");
const entry = `import React from 'react';import {createRoot} from 'react-dom/client';const root=createRoot(document.getElementById('app'));window.__ModuleLoader__={load:module=>module.factory(()=>React).apply({locale:{register:()=>()=>{}},effect:f=>f(),slots:{inject:(_n,fn)=>fn(),register:(config,component)=>{if(config.name==='main')root.render(React.createElement(component,{startInvestigation:()=>{},openSession:()=>{}}));return()=>{};}}})};\n${source}`;
const built = await build({
  stdin: { contents: entry, resolveDir: process.cwd() },
  bundle: true,
  write: false,
  nodePaths,
  platform: "browser",
  format: "iife",
});
const server = http.createServer(async (req, res) => {
  if (req.url === "/") {
    res.setHeader("content-type", "text/html");
    res.end('<div id="app"></div><script src="/bundle.js"></script>');
    return;
  }
  if (req.url === "/bundle.js") {
    res.setHeader("content-type", "text/javascript");
    res.end(built.outputFiles[0].text);
    return;
  }
  const route = routes.get(new URL(req.url, "http://localhost").pathname);
  if (!route) {
    res.writeHead(404).end();
    return;
  }
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const response = await route.fetch(
    new Request(`http://localhost${req.url}`, {
      method: req.method,
      headers: req.headers,
      ...(req.method === "POST" ? { body: raw } : {}),
    }),
  );
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_BIN || "/usr/bin/chromium",
  headless: true,
  args: ["--no-sandbox"],
});
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const click = async (label) => {
  await page.evaluate((label) => {
    const button = [...document.querySelectorAll("button")].find(
      (x) => x.textContent === label,
    );
    if (!button) throw new Error(`Missing button ${label}`);
    button.click();
  }, label);
};
const fill = async (label, value) => {
  const selector = await page.evaluate((label) => {
    document.querySelector("#test-field")?.removeAttribute("id");
    const item = [...document.querySelectorAll("label")].find(
      (e) =>
        e.textContent.startsWith(label) && e.querySelector("input,textarea"),
    );
    const input = item?.querySelector("input,textarea");
    if (!input) throw new Error(`Missing input ${label}`);
    input.id = "test-field";
    return "#test-field";
  }, label);
  await page.click(selector, { clickCount: 3 });
  await page.type(selector, value);
};
try {
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.waitForSelector('select[aria-label="Investigation"]');
  await page.waitForFunction(
    () =>
      document.querySelector('select[aria-label="Investigation"]').options
        .length === 2,
  );
  await page.select('select[aria-label="Investigation"]', saved.notebookId);
  await page.waitForFunction(() =>
    document.body.textContent.includes("revision 2"),
  );
  await fill("Claim", "The package is signed.");
  await fill("Sources", `evidence:${saved.evidenceId}`);
  await click("Add sourced claim");
  await page.waitForFunction(() =>
    document
      .querySelector("article")
      ?.textContent.includes("The package is signed."),
  );
  await click("unknowns");
  await fill("Unresolved question", "Who issued the certificate?");
  await fill(
    "Evidence that would resolve it",
    "Inspect the signer certificate.",
  );
  await click("Track unknown");
  await page.waitForFunction(() =>
    document.body.textContent.includes("Who issued the certificate?"),
  );
  await page.waitForSelector('input[name="source"]');
  await page.type('input[name="source"]', `evidence:${saved.evidenceId}`);
  await click("Resolve with evidence");
  await page.waitForFunction(() =>
    document.body.textContent.includes("resolved"),
  );
  await click("evidence");
  await click("Inspect evidence");
  await page.waitForFunction(() =>
    document
      .querySelector("pre")
      ?.textContent.includes("Package has a signature"),
  );
  await click("history");
  await page.waitForFunction(
    () => document.querySelectorAll("select").length === 2,
  );
  await page.select("label select", "2");
  await page.waitForFunction(() =>
    document.body.textContent.includes("1 claims added"),
  );
  const exported = await page.evaluate(async (id) => {
    const r = await fetch(`/api/investigation-lab/export?id=${id}`);
    return r.json();
  }, saved.notebookId);
  assert.equal(exported.notebook.claims.length, 1);
  assert.equal(exported.notebook.unknowns[0].status, "resolved");
  assert.deepEqual(errors, []);
  console.log(
    "investigation notebook: actual Chromium claims, evidence, unknown resolution, revision comparison and export passed",
  );
} finally {
  await browser.close();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await rm(root, { recursive: true, force: true });
}
