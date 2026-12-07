// MCP stdio launcher for the Reverse Engineer mode.
//
// The mode wants REA's hot/cold tool catalog (a five-tool hot set plus
// discover_tools), which is in a REA checkout but not yet in the published
// rea-agents 6.8.0 package. Find a built checkout - REA_CHECKOUT, or the
// usual clone locations under the user's home - and import its MCP entry.
// Without one, fall back to the published package, which advertises its
// complete catalog and accepts only `full` or `off` output schemas.
//
// The server is imported in this process rather than spawned as a child: the
// harness MCP client owns one process, and a grandchild would outlive it.
// stdout belongs to the MCP protocol; diagnostics go to stderr only.

import { existsSync, readdirSync } from "node:fs";
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// `scripts/rea.mjs` refuses to run `mcp` unless both compiled entry points
// exist, so a checkout counts as usable only with the same pair.
const compiledFiles = ["dist/mcp/main.js", "dist/cli-runtime/cliBuiltinArguments.js"];

function isCheckout(root) {
  return existsSync(join(root, "scripts", "rea.mjs"));
}

function isBuilt(root) {
  return isCheckout(root) && compiledFiles.every((file) => existsSync(join(root, file)));
}

// A checkout is where the user cloned REA: `~/repos/<owner>/<repo>` is the
// git-workspace bundle's layout, and `~/workspace/<repo>` is a plain clone.
function candidates() {
  const roots = [];
  const home = homedir();
  for (const base of [join(home, "repos"), join(home, "workspace")]) {
    roots.push(join(base, "rea"));
    try {
      for (const entry of readdirSync(base, { withFileTypes: true })) {
        if (entry.isDirectory()) roots.push(join(base, entry.name, "rea"));
      }
    } catch {
      // A missing base directory is not an error: the other candidates stand.
    }
  }
  return roots;
}

const explicit = process.env.REA_CHECKOUT ? resolve(process.env.REA_CHECKOUT) : undefined;
const checkout = explicit && isCheckout(explicit) ? explicit : candidates().find(isBuilt);

if (checkout !== undefined) {
  process.env.REA_MCP_TOOL_CATALOG_PROFILE ??= "hot-cold";
  process.env.REA_MCP_INPUT_SCHEMA_PROFILE ??= "compact";
  process.env.REA_MCP_OUTPUT_SCHEMA_PROFILE ??= "compact";
  // `scripts/rea.mjs` reads `mcp` from argv[2]; the preset passes it as the
  // launcher's first argument, so importing the entry keeps that contract.
  await import(pathToFileURL(join(checkout, "scripts", "rea.mjs")).href);
} else {
  process.stderr.write(
    "rea-mcp: no built REA checkout (set REA_CHECKOUT or clone REA under " +
      `${join(homedir(), "repos")}); using the published package ` +
      "(complete catalog, no discover_tools). Run `npm ci --include=dev && " +
      "npm run build:cached` in the checkout for the hot/cold catalog.\n",
  );
  // The published package accepts only `full` or `off`; an inherited `compact`
  // (or anything unrecognized) would refuse the connection.
  const requestedOutput = process.env.REA_MCP_OUTPUT_SCHEMA_PROFILE;
  const outputProfile =
    requestedOutput === "full" || requestedOutput === "off" ? requestedOutput : "off";
  const npmCache =
    process.env.npm_config_cache ?? join(process.env.TMPDIR ?? "/tmp", "rea-npm-cache");
  const child = spawn(
    process.platform === "win32" ? "npx.cmd" : "npx",
    ["-y", "rea-agents@6.8.0", "mcp"],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        npm_config_cache: npmCache,
        REA_MCP_INPUT_SCHEMA_PROFILE:
          process.env.REA_MCP_INPUT_SCHEMA_PROFILE ?? "compact",
        REA_MCP_OUTPUT_SCHEMA_PROFILE: outputProfile,
      },
    },
  );
  const signals = ["SIGTERM", "SIGINT", "SIGHUP"];
  const forward = (signal) => child.kill(signal);
  for (const signal of signals) process.on(signal, forward);
  child.on("error", (error) => {
    process.stderr.write(`rea-mcp: could not start npx: ${String(error)}\n`);
    process.exitCode = 1;
  });
  child.on("exit", (code, signal) => {
    for (const name of signals) process.removeListener(name, forward);
    if (signal !== null) {
      // Re-raise now that our handlers are gone, so the exit status names the
      // signal the client sent.
      process.kill(process.pid, signal);
      return;
    }
    process.exitCode = code ?? 0;
  });
}
