// Smoke test of the built image: the real gate, a real dsh and a mock model.
//
//   BASE_URL     the gate, e.g. http://127.0.0.1:8080
//   SESSION      a harness_session value (gate/store.mjs createSession)
//   RESTART_CMD  shell command that restarts the gate (the container)
//   WORKSPACE    folder under ~/workspace to pick when no default workspace opened (default demo)
//   MOCK_URL     the mock model, to ask it whether the prompt stayed reusable
//
// It fails on: a page error on load, a chat that gets no answer, a request
// that changes what the previous request of its chat already sent (a local
// model would read the whole prompt again), and a chat that gets no answer
// after the gate was restarted twice during a model stream.
import {execSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {chromium} from 'playwright';

const base = process.env.BASE_URL ?? 'http://127.0.0.1:8080';
const session = process.env.SESSION;
const restartCommand = process.env.RESTART_CMD;
const workspace = process.env.WORKSPACE ?? 'demo';
const mock = process.env.MOCK_URL;
if (!session) throw new Error('SESSION is required');

const systemChromium = ['/opt/pw-browsers/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => existsSync(p));
const browser = await chromium.launch(process.env.CHROMIUM_PATH || systemChromium ? {executablePath: process.env.CHROMIUM_PATH || systemChromium} : {});
const failures = [];
const step = (name) => console.log(`- ${name}`);

async function waitForGate(timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${base}/`, {headers: {cookie: `harness_session=${session}`}, redirect: 'manual'});
      // A signed-in entry request is answered by the person's dsh: the app, or
      // the gate's redirect that hands the page its dsh token.
      if (response.status === 200 || (response.status === 302 && /token=/.test(response.headers.get('location') ?? ''))) return;
    } catch { /* not up yet */ }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error('the gate did not serve the app in time');
}

const shows = async (page) => {
  const seen = (await page.evaluate(() => document.body.innerText).catch(() => '')).replace(/\s+/g, ' ').slice(0, 700);
  return `the page shows: ${seen || '(nothing)'}`;
};

async function open() {
  const context = await browser.newContext({viewport: {width: 1440, height: 900}});
  await context.addCookies([{name: 'harness_session', value: session, url: base}]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error).slice(0, 300)));
  // The page is ready when its composer shows (below), not when its last script has loaded: on a runner
  // that has just written the image, the load event came after more than 30 s, twice in a row.
  await page.goto(`${base}/`, {waitUntil: 'domcontentloaded', timeout: 90_000});
  // A first visit may show a welcome step before the composer. A fresh profile
  // opens on dsh's default workspace; without one, say() picks WORKSPACE.
  const composer = page.locator('textarea, [contenteditable=true]').first();
  const choose = page.getByRole('button', {name: /Choose workspace/}).first();
  const proceed = page.getByRole('button', {name: /^(continue|get started|skip)$/i}).first();
  const visible = (locator) => locator.isVisible().catch(() => false);
  const deadline = Date.now() + 60_000;
  for (let calm = 0; calm < 3;) {
    if (Date.now() > deadline) {
      throw new Error(`no composer at ${page.url().replace(/token=[^&]+/, 'token=...')}; ${await shows(page)}; page errors: ${errors.join(' | ') || 'none'}`);
    }
    // The notice covers the page (which is inert under it) and can appear a
    // moment after the app: ready means three looks in a row without it.
    if (await visible(proceed)) { await proceed.click().catch(() => {}); calm = 0; }
    else if ((await visible(composer)) || (await visible(choose))) calm += 1;
    else calm = 0;
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(2500);
  return {context, page, errors};
}

// dsh opens a first-use profile on its default workspace; the picker is only
// needed when that did not happen (the composer then says so).
const needsWorkspace = async (page) => (await page.getByText('Choose a workspace to start').count()) > 0;

async function chooseWorkspace(page) {
  const choose = page.getByRole('button', {name: /Choose workspace/});
  if (!(await needsWorkspace(page)) || !(await choose.count())) return;
  await choose.first().click();
  await page.waitForTimeout(600);
  const known = page.getByRole('menuitem', {name: new RegExp(workspace)}).or(page.getByRole('option', {name: new RegExp(workspace)}));
  if (await known.count()) { await known.first().click(); await page.waitForTimeout(1200); return; }
  await page.getByText('Existing folder', {exact: true}).click();
  await page.waitForTimeout(600);
  for (const name of [/workspace$/, new RegExp(`${workspace}$`)]) {
    const row = page.getByRole('button', {name});
    if (await row.count()) { await row.last().dblclick(); await page.waitForTimeout(700); }
  }
  await page.getByRole('button', {name: 'Use this folder'}).click();
  await page.waitForTimeout(2000);
}

async function say(page, text) {
  await chooseWorkspace(page);
  const box = page.locator('textarea, [contenteditable=true]').first();
  await box.waitFor({state: 'visible', timeout: 30_000}).catch(async () => {
    throw new Error(`no composer after choosing the workspace; ${await shows(page)}`);
  });
  await box.click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

// The answer as the reader sees it, wherever dsh renders it.
const answered = (page, timeout) => page.waitForFunction(
  () => /Mock answer \d+:/.test(document.querySelector('main')?.innerText ?? document.body.innerText),
  null, {timeout});
const streaming = (page, timeout) => page.waitForFunction(
  () => /w\d+ w\d+/.test(document.querySelector('main')?.innerText ?? document.body.innerText),
  null, {timeout});

try {
  await waitForGate();

  step('the app loads without a page error');
  let view = await open();
  if (view.errors.length) failures.push(`page errors on load: ${view.errors.join(' | ')}`);

  step('a first sign-in lands in the default workspace');
  if (await view.page.getByText('Unable to create default workspace').count()) failures.push('"Unable to create default workspace" on first sign-in');
  if (await needsWorkspace(view.page)) failures.push('the composer asks to choose a workspace on first sign-in');

  step('Settings -> Models lists only the standard provider: no DeepSeek, no second or cloud models');
  {
    // The list the Models page (and the apps' Models pane) shows: the
    // providers the profile declares, plus dsh's own DeepSeek ones unless
    // they are turned off.
    const listed = await view.page.evaluate(async () => {
      const response = await fetch('/api/llm/listConfigurableProviders', {
        method: 'POST', headers: {'content-type': 'application/json'},
        body: JSON.stringify({type: 'client-request', rpcId: 'smoke-providers', method: 'llm/listConfigurableProviders', payload: {args: {}}}),
      });
      const body = await response.json().catch(() => null);
      return body?.result?.ok ? body.result.value.filter((p) => p.declared || p.settingsNs !== 'llm-pi-ai').map((p) => p.provider) : `answered ${response.status}`;
    });
    if (JSON.stringify(listed) !== JSON.stringify(['litellm'])) failures.push(`Settings -> Models lists ${JSON.stringify(listed)}, not only litellm`);
  }

  step('a chat gets an answer');
  await say(view.page, 'hello');
  await answered(view.page, 60_000).catch(() => failures.push('no answer to the first message'));

  // The feed the notifications read (/api/workbench/feed) is the workbench plugin's, which a person
  // installs from an index: the image alone serves the worker and the key.
  step('the notification worker and the signing key are served');
  const push = await view.page.evaluate(async () => {
    const worker = await fetch('/__harness/sw.js');
    const state = await fetch('/__harness/api/push', {headers: {'x-harness': '1'}}).then((response) => response.json()).catch(() => ({}));
    return {worker: worker.status, type: worker.headers.get('content-type') ?? '', key: String(state.publicKey ?? '').length};
  });
  if (push.worker !== 200 || !/javascript/.test(push.type) || push.key < 80) failures.push(`notifications: ${JSON.stringify(push)}`);

  // The optional plugins are not in the image: each person's dsh installs them from a plugin
  // index (install-roadmap.mjs). The gate's own Plugins page of earlier releases is gone.
  step('the gate has no Plugins page of its own');
  const plugins = await view.page.evaluate(async () => (await fetch('/__harness/api/plugins', {headers: {'x-harness': '1'}})).status);
  if (plugins !== 410) failures.push(`the gate's plugins API answered ${plugins}`);

  step('each request of a chat extends the one before it');
  const answers = (page) => page.evaluate(() => (document.querySelector('main')?.innerText ?? document.body.innerText).match(/Mock answer \d+:/g)?.length ?? 0);
  for (const text of ['a second question', 'a third question']) {
    const before = await answers(view.page);
    await say(view.page, text);
    await view.page.waitForFunction(
      (n) => ((document.querySelector('main')?.innerText ?? document.body.innerText).match(/Mock answer \d+:/g)?.length ?? 0) > n,
      before, {timeout: 60_000}).catch(() => failures.push(`no answer to "${text}"`));
    // Let the turn end, so the next message starts a turn of its own.
    await view.page.waitForTimeout(3000);
  }
  if (mock) {
    // The page shows an answer from its first word: give the last request
    // the time to reach the model.
    let prefix = {compared: 0, broken: []};
    for (const deadline = Date.now() + 30_000; Date.now() < deadline; await new Promise((resolve) => setTimeout(resolve, 500))) {
      prefix = await (await fetch(`${mock}/__mock/prefix`)).json();
      if (prefix.compared >= 2) break;
    }
    if (prefix.compared < 2) failures.push(`the mock model compared ${prefix.compared} requests of a chat, expected at least 2`);
    for (const broken of prefix.broken) failures.push(`request ${broken.request} does not extend the previous request of its chat: it differs at character ${broken.at} of ${broken.of} (was ${JSON.stringify(broken.was)}, now ${JSON.stringify(broken.now)}). A local model reads the whole prompt again from there.`);
  }
  // At phone width the chat takes the whole screen and the sidebar is a
  // drawer above it (dsh's own, or the workbench plugin's installPhone). The
  // rules lean on dsh's slot names: this step says so when a runtime update
  // moves them.
  step('at phone width the chat is full width and the sidebar is a drawer');
  await view.page.setViewportSize({width: 390, height: 800});
  await view.page.waitForTimeout(800);
  // dsh 0.2.2 has its own phone drawer (data-sidebar-drawer: the sidebar column slides over the chat, a
  // mask closes it, its "Open sidebar" sits in shell.leading); before it, the workbench plugin's client.js made one.
  // Either way: closed, the chat is full width and no more than the button of the sidebar shows; open,
  // the sidebar lies above a full-width chat; a tap on the dimmed chat closes it.
  const phone = () => view.page.evaluate(() => {
    const box = (el) => { const r = el?.getBoundingClientRect(); return r ? {left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width)} : null; };
    const frame = document.querySelector('[data-slot="root"]>div');
    const side = frame?.querySelector(':scope>div:has(>[data-slot="sidebar"])>[data-slot="sidebar"]>div');
    return {center: box(frame?.querySelector(':scope>div:has([data-slot="main"])')), side: box(side), drawer: frame?.hasAttribute('data-sidebar-drawer') ?? false,
      open: Boolean(document.querySelector('button[aria-label="Collapse sidebar"]')), scroll: document.documentElement.scrollWidth};
  });
  const full = (state) => state.center?.left === 0 && state.center?.width === 390 && state.scroll <= 390;
  const hidden = (state) => !state.side || state.side.right <= 0 || state.side.width <= 60;
  if (await view.page.locator('button[aria-label="Collapse sidebar"]').count()) { await view.page.locator('button[aria-label="Collapse sidebar"]').click(); await view.page.waitForTimeout(500); }
  let layout = await phone();
  if (!full(layout) || !hidden(layout)) failures.push(`phone, sidebar closed: expected a full-width chat and only the sidebar's button, got ${JSON.stringify(layout)}`);
  // dsh's own opener when it has one: the one in its sidebar is off screen with the column.
  const opener = (await view.page.locator('button[data-sidebar-opener]').count()) ? view.page.locator('button[data-sidebar-opener]').first() : view.page.locator('button[aria-label="Open sidebar"]').first();
  if (!(await opener.count())) failures.push('phone: no "Open sidebar" button');
  else {
    await opener.click(); await view.page.waitForTimeout(600);
    layout = await phone();
    if (!layout.open || !full(layout) || !(layout.side?.left >= 0 && layout.side.width >= 250 && layout.side.width <= 335)) failures.push(`phone, sidebar open: expected a drawer above a full-width chat, got ${JSON.stringify(layout)}`);
    await view.page.mouse.click(375, 500); await view.page.waitForTimeout(600);
    if ((await phone()).open) failures.push('phone: a tap on the dimmed chat did not close the drawer');
  }
  await view.context.close();

  if (restartCommand) {
    for (const round of [1, 2]) {
      step(`restart ${round} during a model stream`);
      view = await open();
      await say(view.page, `SLOW ${round}`);
      await streaming(view.page, 60_000).catch(() => failures.push(`the slow stream of round ${round} never started`));
      await view.context.close();
      execSync(restartCommand, {stdio: 'inherit'});
      await waitForGate();
    }
    step('a chat still gets an answer after two restarts');
    view = await open();
    await say(view.page, 'hello again');
    await answered(view.page, 90_000).catch(() => failures.push('no answer after two restarts during a stream'));
    if (view.errors.length) failures.push(`page errors after restarts: ${view.errors.join(' | ')}`);
    await view.context.close();
  }
} catch (error) {
  failures.push(String(error?.stack ?? error));
} finally {
  await browser.close();
}

if (failures.length) {
  console.error(`Image smoke test failed:\n${failures.map((f) => `  ${f}`).join('\n')}`);
  process.exit(1);
}
console.log(`Image smoke test passed: clean load, a model turn, the phone layout${restartCommand ? ', and chat after two restarts during a stream' : ''}.`);
