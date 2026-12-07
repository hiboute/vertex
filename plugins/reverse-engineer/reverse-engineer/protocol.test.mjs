/** Real pinned MCP client + launcher + two independent stdio processes. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkerPool, realConnector, apply } from "./isolated.js";

test("pinned MCP SDK launches two independent REA workers and unload closes both", async () => {
  const root = await mkdtemp(join(tmpdir(), "vertex-rea-protocol-")),
    previous = process.env.REA_CHECKOUT;
  const source = `import readline from 'node:readline';let target=null;const rl=readline.createInterface({input:process.stdin});rl.on('line',line=>{const m=JSON.parse(line);if(!('id'in m))return;let result;if(m.method==='initialize')result={protocolVersion:m.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'fake-rea',version:'1'}};else if(m.method==='tools/list')result={tools:['open_binary','binary_session'].map(name=>({name,description:name,inputSchema:{type:'object',properties:{path:{type:'string'}}}}))};else if(m.method==='tools/call'){if(m.params.name==='open_binary')target=m.params.arguments.path;result={content:[{type:'text',text:JSON.stringify({target,pid:process.pid})}]};}else {process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,error:{code:-32601,message:'Method not found'}})+'\\n');return;}process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');});`;
  let pool;
  try {
    await mkdir(join(root, "scripts"), { recursive: true });
    await mkdir(join(root, "dist/mcp"), { recursive: true });
    await mkdir(join(root, "dist/cli-runtime"), { recursive: true });
    await writeFile(join(root, "scripts/rea.mjs"), source);
    await writeFile(join(root, "dist/mcp/main.js"), "");
    await writeFile(join(root, "dist/cli-runtime/cliBuiltinArguments.js"), "");
    process.env.REA_CHECKOUT = root;
    pool = new WorkerPool({ connect: await realConnector() });
    assert.equal(pool.workers.size, 0);
    await pool.list("session-a");
    await pool.call("session-a", "open_binary", { path: "alpha" });
    await pool.call("session-b", "open_binary", { path: "beta" });
    const a = JSON.parse(
        (await pool.call("session-a", "binary_session", {})).content[0].text,
      ),
      b = JSON.parse(
        (await pool.call("session-b", "binary_session", {})).content[0].text,
      );
    assert.equal(a.target, "alpha");
    assert.equal(b.target, "beta");
    assert.notEqual(a.pid, b.pid);
    await pool.dispose();
    pool = null;
    await new Promise((r) => setTimeout(r, 50));
    assert.throws(
      () => process.kill(a.pid, 0),
      (e) => e.code === "ESRCH",
    );
    assert.throws(
      () => process.kill(b.pid, 0),
      (e) => e.code === "ESRCH",
    );
    const registered = [],
      effects = [];
    let starts = 0;
    await apply(
      {
        tools: {
          register: (d) => {
            registered.push(d);
            return () => {};
          },
        },
        effect: (fn) => effects.push(fn()),
      },
      {
        connect: async () => {
          starts++;
          throw new Error("should remain lazy");
        },
      },
    );
    assert.deepEqual(
      registered.map((t) => t.name),
      ["rea_tools", "rea_call", "rea_close"],
    );
    assert.equal(starts, 0);
    for (const close of effects) await close();
  } finally {
    await pool?.dispose();
    if (previous === undefined) delete process.env.REA_CHECKOUT;
    else process.env.REA_CHECKOUT = previous;
    await rm(root, { recursive: true, force: true });
  }
});
