/**
 * Pinned dsh host + Chromium: the subagent-models bundle against the real
 * subagent tool, its model-selection policy, the fallback to the chat's own
 * model when a sub-agent declines, and the composer. Two local
 * providers stand in for the Spark and the cloud models (no external request).
 * VERTEX_TEST_SCREENSHOTS names a folder for the chip and menu screenshots.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, writeFile, symlink, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(process.env.VERTEX_TEST_ROOT ?? join(HERE, '..'));
const MODULES = resolve(process.env.VERTEX_TEST_MODULES ?? join(ROOT, 'node_modules'));
const require = createRequire(join(MODULES, '../package.json'));
const SHOTS = process.env.VERTEX_TEST_SCREENSHOTS;
const redact = (s) => s.replace(/\x1b\[[0-9;]*m/g, '').replace(/([?&]token=)[^\s"']+/g, '$1[redacted]');
const SONNET = { provider: 'cloud-fixture', model: 'claude-sonnet-5-5' };
const OPUS = { provider: 'cloud-fixture', model: 'claude-opus-5-5' };

async function createProfile(home) {
  const profile = join(home, 'profiles/web');
  await mkdir(join(profile, 'node_modules/@local'), { recursive: true });
  const pkg = { name: 'dsh-profile-web', private: true, dependencies: {}, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } } };
  for (const [name, target] of [['@local/subagent-models', join(ROOT, 'subagent-models')], ['@local/subagent-models-test', join(HERE, 'subagent-models-fixture')]]) {
    assert.equal(JSON.parse(await readFile(join(target, 'package.json'), 'utf8')).name, name);
    await symlink(target, join(profile, 'node_modules', name));
    pkg.dependencies[name] = 'link:' + target;
    pkg.dsh.profile.bundles.push(name);
  }
  await writeFile(join(profile, 'package.json'), JSON.stringify(pkg, null, 2));
  await writeFile(join(profile, 'cordis.patch.yml'), '[]\n');
}

async function startHost(home, cwd) {
  const env = { PATH: process.env.PATH, NODE_OPTIONS: process.env.NODE_OPTIONS ?? '', LANG: 'C.UTF-8', DSH_HOME: home, NO_COLOR: '1', VERTEX_RUNTIME_TEST: '1', VERTEX_TEST_CWD: cwd, VERTEX_TEST_MODULES: MODULES };
  const child = spawn(process.execPath, [join(MODULES, '@deepseek-ai/dsh/lib/bin.js'), 'web', '--host', '127.0.0.1', '--port', '0', '--no-open'], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (c) => { log = (log + c).slice(-120_000); });
  child.stderr.on('data', (c) => { log = (log + c).slice(-120_000); });
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill('SIGTERM');
    for (let i = 0; i < 50 && child.exitCode === null && child.signalCode === null; i++) await delay(100);
    if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await new Promise((done) => child.once('exit', done)); }
  };
  for (let i = 0; i < 300; i++) {
    if (child.exitCode !== null) break;
    const url = log.replace(/\x1b\[[0-9;]*m/g, '').match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_.~-]+/)?.[0];
    if (url) return { url, stop, diagnostics: () => redact(log).slice(-9000) };
    await delay(100);
  }
  await stop();
  throw new Error('dsh did not start.\n' + redact(log).slice(-9000));
}

async function api(page, path, body, expected = 200) {
  const result = await page.evaluate(async ({ path, body }) => {
    const response = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json', 'x-harness': '1' }, body: JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  }, { path, body });
  assert.equal(result.status, expected, `${path}: ${JSON.stringify(result.data)}`);
  return result.data;
}

test('subagent-models in pinned dsh: policy, guard and composer chip', { timeout: 240_000 }, async (t) => {
  const { chromium } = require('playwright');
  const temp = await mkdtemp(join(tmpdir(), 'vertex-subagent-models-'));
  const home = join(temp, 'dsh'), cwd = join(temp, 'workspace');
  let host, browser;
  t.after(async () => { await browser?.close(); await host?.stop(); await rm(temp, { recursive: true, force: true }); });
  await mkdir(cwd);
  await createProfile(home);
  try {
    host = await startHost(home, cwd);
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? chromium.executablePath(), headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(host.url, { waitUntil: 'networkidle' });
    const fixture = (body) => api(page, '/api/subagent-models-test/act', body);
    const { sessionId } = await fixture({ action: 'session.create' });
    const run = (args) => fixture({ action: 'tools.execute', sessionId, name: 'subagent', arguments: { description: 'Probe', prompt: 'Say done.', ...args } });
    const policies = async () => (await fixture({ action: 'session.events', sessionId })).events.filter((e) => e.type === 'subagent/model-selection-policy');
    // dsh 0.2.3 reads a live Host setting instead of a Session policy: the bundle writes it to the profile.
    const settingRoutes = async () => {
      const patch = await readFile(join(home, 'profiles/web/cordis.patch.yml'), 'utf8');
      const section = patch.split(/\n(?=- )/).find((s) => s.includes('id: subagent-model-selection-settings'));
      return section && /enabled: true/.test(section) ? [...section.matchAll(/model: ([\w.-]+)/g)].map((m) => m[1]).sort() : null;
    };
    // The fallback's own switch to the chat model (dsh 0.2.3 also records each child's starting model).
    const toSpark = (events) => events.filter((e) => e.type === 'model/selection' && JSON.stringify(e.data).includes('"spark"'));

    await t.test('state offers the cloud routes, not the chat own', async () => {
      const state = await api(page, `/api/subagent-models/state?sessionId=${sessionId}`);
      assert.deepEqual(state.parent, { provider: 'spark-fixture', model: 'spark' });
      assert.deepEqual(state.routes.map((r) => r.name), ['Claude Sonnet 5.5', 'Claude Opus 5.5', 'GPT 6.1 Sol']);
      assert.equal(state.choice.enabled, false);
      assert.equal(state.fixed, false);
    });
    await t.test('off: dsh and the guard refuse another route', async () => {
      const result = await run(SONNET);
      assert.equal(result.isError, true, JSON.stringify(result));
      assert.match(JSON.stringify(result), /switched off|MODEL_ROUTE_NOT_ALLOWED/);
      assert.deepEqual(await policies(), []);
      assert.equal(await settingRoutes(), null);
    });
    await t.test('on: one authorization with every route, only the chosen route runs', async () => {
      await api(page, '/api/subagent-models/act', { sessionId, enabled: true, ...SONNET });
      await api(page, '/api/subagent-models/act', { sessionId, enabled: true, provider: 'spark-fixture', model: 'spark' }, 400);
      const recorded = await policies();
      const setting = await settingRoutes();
      assert.equal(recorded.length + Number(Boolean(setting)), 1, 'one authorization: a Session policy or the Host setting');
      assert.deepEqual(recorded[0]?.data.allowedModels.map((r) => r.model).sort() ?? setting, ['claude-opus-5-5', 'claude-sonnet-5-5', 'gpt-6-1-sol', 'spark']);
      const other = await run(OPUS);
      assert.equal(other.isError, true);
      assert.match(JSON.stringify(other), /Use provider \\?"cloud-fixture\\?" model \\?"claude-sonnet-5-5/);
      const chosen = await run(SONNET);
      assert.equal(chosen.isError, false, JSON.stringify(chosen));
      // Switching model later needs no new policy.
      await api(page, '/api/subagent-models/act', { sessionId, enabled: true, ...OPUS });
      assert.equal((await policies()).length, recorded.length);
      assert.equal((await run(OPUS)).isError, false);
      await api(page, '/api/subagent-models/act', { sessionId, enabled: true, ...SONNET });
      for (let i = 0; i < 50 && !(await fixture({ action: 'calls' })).calls.some((c) => c.model === 'claude-sonnet-5-5'); i++) await delay(100);
      assert((await fixture({ action: 'calls' })).calls.some((c) => c.provider === 'cloud-fixture' && c.model === 'claude-sonnet-5-5'), 'the sub-agent ran on the chosen cloud model');
    });

    // A sub-agent on the chosen route that declines (in words, with no answer,
    // or with a content-policy error) is moved to the chat's own model.
    // The result notice of the sub-agent whose task carries `marker`.
    const settled = async (marker) => {
      for (let i = 0; i < 150; i++) {
        const events = (await fixture({ action: 'session.events', sessionId })).events;
        for (const e of events) {
          if (e.type !== 'user/message' || e.data?.source?.kind !== 'subagent-settled') continue;
          const child = (await fixture({ action: 'session.inspect', sessionId: e.data.source.senderSessionId })).events;
          if (JSON.stringify(child.find((c) => c.type === 'user/message')?.data ?? '').includes(marker)) return { notice: e.data, child };
        }
        await delay(100);
      }
      throw new Error(`No result of the sub-agent for ${marker} reached the chat.`);
    };
    const textOf = (message) => message.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
    for (const [marker, why] of [['REFUSE-TEXT', 'declined this task'], ['REFUSE-EMPTY', 'ended without an answer'], ['REFUSE-ERROR', 'could not answer (CONTENT_REFUSED)']]) {
      await t.test(`fallback to the chat model: ${marker}`, async () => {
        const before = (await fixture({ action: 'calls' })).calls.length;
        const started = await run({ ...SONNET, prompt: `Summarise the file. ${marker}` });
        assert.equal(started.isError, false, JSON.stringify(started));
        const { notice, child } = await settled(marker);
        assert.equal(notice.source.stopReason, 'completed', textOf(notice) + '\n' + JSON.stringify(child.map((e) => [e.type, e.data?.reason ?? ''])));
        assert.match(textOf(notice), /Done by the fixture\./);
        assert.doesNotMatch(textOf(notice), /can't help/);
        const header = (e) => e.data?.header?.config;
        const routes = child.filter((e) => e.type === 'request/header').map((e) => `${header(e).provider}/${header(e).model}`);
        assert.deepEqual([routes[0], routes.at(-1)], ['cloud-fixture/claude-sonnet-5-5', 'spark-fixture/spark'], routes.join(', '));
        const note = child.find((e) => e.type === 'user/message' && e.data?.source?.kind === 'vertex-subagent-fallback');
        assert(note, 'the sub-agent read the fallback note');
        assert(textOf(note.data).includes(why), textOf(note.data));
        assert.equal(toSpark(child).length, 1);
        const calls = (await fixture({ action: 'calls' })).calls.slice(before);
        assert(calls.some((c) => c.model === 'claude-sonnet-5-5') && calls.some((c) => c.model === 'spark'), JSON.stringify(calls));
      });
    }
    await t.test('no fallback when the chosen route answers', async () => {
      await run({ ...SONNET, prompt: 'Summarise the file. ANSWER-OK' });
      const { notice, child } = await settled('ANSWER-OK');
      assert.match(textOf(notice), /Done by the fixture\./);
      assert.deepEqual(child.filter((e) => e.type === 'request/header').map((e) => e.data.header.config.model), ['claude-sonnet-5-5']);
      assert.equal(toSpark(child).length, 0);
    });

    await t.test('composer chip and menu', async () => {
      // A new chat: the chip is there before the first message.
      for (const scheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto(host.url, { waitUntil: 'networkidle' });
        const notice = page.getByRole('button', { name: 'Continue', exact: true });
        const trigger = page.getByTestId('subagent-models-trigger');
        // The first-run notice can open late on a loaded machine and leaves the page inert under it: dismiss it
        // whenever it shows, until the chip itself takes a click.
        for (const end = Date.now() + 60_000; ;) {
          if (await notice.isVisible()) { await notice.click(); await notice.waitFor({ state: 'hidden' }); }
          if (await trigger.click({ trial: true, timeout: 1000 }).then(() => true, () => false)) break;
          if (Date.now() > end) { await trigger.click({ trial: true, timeout: 1000 }); break; }
        }
        assert.equal((await trigger.textContent()).trim(), 'Custom subagents: Off');
        const composer = page.locator('[data-composer-seat]').first();
        const shot = async (name) => {
          if (!SHOTS) return;
          await mkdir(SHOTS, { recursive: true });
          const box = await composer.boundingBox().catch(() => null);
          const clip = box ? { x: Math.max(0, box.x - 24), y: Math.max(0, box.y - 60), width: Math.min(1280 - Math.max(0, box.x - 24), box.width + 48), height: Math.min(860 - Math.max(0, box.y - 60), box.height + 300) } : undefined;
          await page.screenshot({ path: join(SHOTS, `${name}-${scheme}.png`), ...(clip ? { clip } : {}) });
        };
        await shot('chip-closed');
        await trigger.click();
        const menu = page.getByTestId('subagent-models-menu');
        await menu.waitFor();
        await menu.getByRole('option', { name: /Claude Sonnet 5\.5/ }).click();
        await page.waitForFunction(() => document.querySelector('[data-testid=subagent-models-trigger]')?.textContent?.includes('Claude Sonnet 5.5'));
        await shot('chip-on');
        await trigger.click();
        await menu.waitFor();
        assert.equal(await menu.getByRole('option', { name: /Claude Sonnet 5\.5/ }).getAttribute('aria-selected'), 'true');
        await shot('menu-open');
        await menu.getByRole('option', { name: /^✓?\s*Off/ }).click();
        await page.waitForFunction(() => document.querySelector('[data-testid=subagent-models-trigger]')?.textContent?.includes('Off'));
      }
      assert.deepEqual(errors, []);
    });
  } catch (error) {
    throw new Error(redact(error.stack ?? String(error)) + '\nSanitized runtime diagnostics:\n' + (host?.diagnostics() ?? ''));
  }
});
