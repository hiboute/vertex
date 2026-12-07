/**
 * fetch-timeouts.mjs, preloaded into every node process: the dispatcher it
 * installs is the one global fetch uses, and dsh's own proxy install
 * (dsh-http-proxy, run by the dsh launcher before any plugin) keeps it while
 * no proxy variable is set, which is how the gate starts each dsh.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const modules = (process.env.VERTEX_TEST_NODE_PATH || join(here, 'node_modules')).split(delimiter);
const resolve = (name) => createRequire(join(modules[0], 'x.js')).resolve(name, { paths: modules.map((p) => dirname(p)).concat(modules) });
const PROXY_NAMES = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy', 'NO_PROXY', 'no_proxy'];

function run(script, env = {}) {
  const base = { ...process.env, NODE_PATH: modules.join(delimiter) };
  for (const name of PROXY_NAMES) delete base[name];
  delete base.NODE_OPTIONS;
  const result = spawnSync(process.execPath, ['--import', join(here, 'fetch-timeouts.mjs'), '--input-type=module', '-e', script], { cwd: here, env: { ...base, ...env }, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout.trim().split('\n').pop());
}

const SYMBOL = "Symbol.for('undici.globalDispatcher.1')";
const PROXY = pathToFileURL(resolve('@deepseek-ai/dsh-http-proxy')).href;

test('the preload sets the headers and body timeouts of the global dispatcher from FETCH_TIMEOUT_MS', () => {
  const script = `
    const { getGlobalDispatcher } = await import('undici');
    const agent = getGlobalDispatcher();
    const options = Object.getOwnPropertySymbols(agent).map((s) => agent[s]).find((v) => v && typeof v === 'object' && 'headersTimeout' in v);
    console.log(JSON.stringify(options ? [options.headersTimeout, options.bodyTimeout] : null));`;
  assert.deepEqual(run(script, { FETCH_TIMEOUT_MS: '1234' }), [1234, 1234]);
  assert.deepEqual(run(script), [1_800_000, 1_800_000]);
});

test('dsh-http-proxy keeps the preloaded dispatcher without a proxy variable, and replaces it with one', () => {
  const script = (proxy) => `
    const { installProxyFromEnvironment } = await import(${JSON.stringify(PROXY)});
    const before = globalThis[${SYMBOL}];
    const values = ${JSON.stringify(proxy ? { HTTPS_PROXY: 'http://127.0.0.1:9' } : {})};
    await installProxyFromEnvironment({ get: (name) => values[name] === undefined ? undefined : { value: values[name] } }, () => {});
    console.log(JSON.stringify(before === globalThis[${SYMBOL}]));`;
  assert.equal(run(script(false)), true);
  assert.equal(run(script(true)), false);
});
