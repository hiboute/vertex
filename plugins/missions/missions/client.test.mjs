/** Real Chromium smoke: VERTEX_TEST_NODE_MODULES=/path/node_modules node missions/client.test.mjs */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { createStore } from './store.js';
import { createMissionService } from './index.js';
const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(process.env.VERTEX_TEST_NODE_MODULES ? join(process.env.VERTEX_TEST_NODE_MODULES, '__test__.cjs') : import.meta.url);
const { chromium } = require('playwright'), { build } = require('esbuild');
const root = await mkdtemp(join(tmpdir(), 'missions-browser-')); const cwd = join(root, 'workspace'); await mkdir(cwd); await writeFile(join(cwd, 'result.txt'), 'ready');
const agents = new Map();
const sc = {
  async create(request) { const sessionId = `browser-${agents.size + 1}`, events = []; agents.set(sessionId, { status: 'idle', session: { header: { id: sessionId, cwd: request.cwd ?? cwd }, ownEvents: () => events }, events }); return { sessionId }; },
  async resolveAgent(id) { return { agent: agents.get(id) }; }, async rename() {},
  async prompt(req) { agents.get(req.sessionId).events.push({ type: 'user/message', data: { source: { kind: 'user' }, content: req.content } }, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Done.' }] }, usage: { inputTokens: 500, outputTokens: 100 } } }, { type: 'turn/end', data: { reason: { kind: 'completed' } } }); },
};
const store = createStore(join(root, 'state.json')), zones = [];
const service = createMissionService({ store, sc, backgroundLane: async () => {}, fetchImpl: async () => { throw new Error('The browser test never calls GitHub.'); }, pollMs: 5, followMs: 1000, optional: (name) => name === 'workspaceRegistry' ? { list: () => [{ id: 'workspace', title: 'Fixture workspace', path: cwd }] } : undefined });
const runtime = await build({ stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; window.__ModuleLoader__={load({factory}) {const module=factory((name)=>{if(name==='react')return React;throw new Error(name)});const ctx={slots:{inject(_name,fn){fn()},register(meta,Component){if(meta.name==='main')createRoot(document.getElementById('app')).render(React.createElement(Component,meta.inject()));return ()=>{}}},uiWorkspace:{openSession(id){window.lastSession=id}},layout:{}};module.apply(ctx)}};`, resolveDir: process.env.VERTEX_TEST_NODE_MODULES ?? here }, bundle: true, write: false, format: 'iife', platform: 'browser', define: { 'process.env.NODE_ENV': '"production"' } });
const server = createServer(async (req, res) => {
  try {
    if (req.url === '/api/missions/state') { zones.push(req.headers['x-time-zone']); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(await service.state({ timeZone: req.headers['x-time-zone'] }))); return; }
    if (req.url === '/api/missions/act') { let body = ''; for await (const chunk of req) body += chunk; try { const answer = await service.act(JSON.parse(body)); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(answer)); } catch (e) { res.statusCode = e.status ?? 500; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ error: e.message })); } return; }
    if (req.url === '/runtime.js') { res.setHeader('content-type', 'text/javascript'); res.end(runtime.outputFiles[0].text); return; }
    if (req.url === '/missions.js') { res.setHeader('content-type', 'text/javascript'); res.end(await readFile(join(here, 'client.js'))); return; }
    if (req.url === '/favicon.ico') { res.statusCode = 204; res.end(); return; }
    res.setHeader('content-type', 'text/html'); res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="app"></div><script src="/runtime.js"></script><script src="/missions.js"></script></body></html>');
  } catch (e) { res.statusCode = 500; res.end(e.message); }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } }); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
try {
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.getByRole('button', { name: 'New mission', exact: true }).click();
  await page.getByLabel('Title', { exact: true }).fill('Browser verified mission');
  await page.getByLabel('Objective and deliverables').fill('Produce result.txt');
  await page.getByLabel('Workspace', { exact: true }).selectOption('workspace');
  await page.getByText('Acceptance checks (0)', { exact: true }).click();
  await page.getByRole('button', { name: 'Add check', exact: true }).click();
  await page.getByLabel('Relative file path').fill('result.txt');
  await page.getByLabel('Budget in minutes (optional)').fill('30');
  assert.equal(await page.getByLabel('Retry once on the cloud model').isChecked(), false); await page.getByLabel('Retry once on the cloud model').check(); await page.getByText(/No cloud model is offered right now/).waitFor();
  await page.getByRole('button', { name: 'Save mission', exact: true }).click();
  await page.getByText('A step that fails, or work the reviewer rejects, is done again once on the cloud model.').waitFor();
  await page.getByRole('button', { name: 'Start mission', exact: true }).click();
  await service.idle(); await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.getByText(/Evidence: verified/).waitFor();
  await page.getByText(/Budget: 0 of 30 minutes \(0%\)\./).first().waitFor(); assert.equal(await page.getByRole('progressbar', { name: 'Budget used' }).first().getAttribute('data-level'), 'ok');
  await page.getByRole('button', { name: 'Open browser-1', exact: true }).click(); assert.equal(await page.evaluate(() => window.lastSession), 'browser-1');
  await page.getByRole('button', { name: 'Workflows', exact: true }).click();
  await page.getByRole('button', { name: 'New reusable workflow', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Release review');
  await page.getByText('Variable inputs', { exact: true }).click();
  await page.getByRole('button', { name: 'Add input', exact: true }).click();
  await page.getByLabel('Input name', { exact: true }).fill('release');
  await page.getByLabel('Title', { exact: true }).fill('Review');
  await page.getByLabel('Instructions (inputs use {{name}})', { exact: true }).fill('Review {{release}}');
  await page.getByRole('button', { name: 'Save workflow version', exact: true }).click();
  await page.getByRole('button', { name: 'Preview / run', exact: true }).click();
  await page.getByLabel('release', { exact: true }).fill('v2');
  await page.getByRole('button', { name: 'Preview run', exact: true }).click();
  await page.getByText('Review v2', { exact: true }).waitFor(); assert.equal(agents.size, 1, 'dry run must not create a session');
  await page.getByRole('button', { name: 'Run workflow', exact: true }).click(); await service.idle();
  await page.getByRole('button', { name: 'Runs & recovery', exact: true }).click(); await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.locator('.vm-badge').filter({ hasText: /^unverified$/ }).first().waitFor();
  // A run that used its token budget pauses before its next step, and goes on once budget is added.
  const metered = (await service.act({ action: 'mission.create', mission: { title: 'Metered mission', objective: 'three steps', cwd, budget: { tokens: 1000 }, steps: ['a', 'b', 'c'].map((id, i, all) => ({ id, title: `Part ${id}`, prompt: 'work', dependsOn: i ? [all[i - 1]] : [] })) } })).mission;
  await service.act({ action: 'mission.start', id: metered.id, revision: metered.revision }); await service.idle();
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.locator('.vm-badge').filter({ hasText: /^paused on budget$/ }).first().waitFor();
  await page.getByText(/Budget: 1,200 of 1,000 tokens \(120%\)\. Paused on budget\./).first().waitFor();
  await page.getByLabel('Tokens to add').fill('2000');
  await page.getByRole('button', { name: 'Add budget and continue', exact: true }).click();
  await service.idle(); await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.getByText(/Budget: 1,800 of 3,000 tokens \(60%\)\./).first().waitFor(); assert.equal(await page.getByRole('button', { name: 'Add budget and continue' }).count(), 0);
  // The issue watch is off until the person turns it on; a repository that is not one is refused.
  await page.getByRole('button', { name: 'Missions', exact: true }).click();
  await page.getByText('Drafts from GitHub issues: off', { exact: true }).click();
  assert.equal(await page.getByLabel('Make mission drafts from labelled issues').isChecked(), false);
  await page.getByLabel('Make mission drafts from labelled issues').check();
  await page.getByLabel('Repositories, one per line (owner/name)').fill('not a repository');
  await page.getByTestId('issue-watch').getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText(/is not a repository\. Write it as owner\/name\./).waitFor();
  await page.getByLabel('Repositories, one per line (owner/name)').fill('owner/name');
  await page.getByTestId('issue-watch').getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Drafts from GitHub issues: on, 1 repository', { exact: true }).waitFor(); assert.deepEqual((await service.state()).issueWatch.repos, ['owner/name']);
  await service.act({ action: 'issues.settings', enabled: false, repos: 'owner/name' });
  // A finished run is downloaded as a Markdown report.
  await page.getByRole('button', { name: 'Runs & recovery', exact: true }).click();
  const read = async (download) => { const stream = await download.createReadStream(); let text = ''; for await (const chunk of stream) text += chunk; return text; };
  const [reportFile] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download report', exact: true }).last().click()]);
  assert.match(reportFile.suggestedFilename(), /^browser-verified-mission-run-\d{4}-\d\d-\d\d\.md$/); const reportText = await read(reportFile);
  assert.ok(reportText.includes('# Run report: Browser verified mission') && reportText.includes('- Outcome: **verified**') && reportText.includes('- Tokens: 600'), reportText);
  // The schedule is off by default; turned on, the mission says when it runs next.
  await page.getByRole('button', { name: 'Missions', exact: true }).click();
  await page.locator('article').filter({ hasText: 'Browser verified mission' }).getByRole('button', { name: 'Open mission', exact: true }).click();
  await page.getByText('Schedule: off', { exact: true }).click();
  assert.equal(await page.getByLabel('Start this mission by itself').isChecked(), false); assert.equal(await page.getByTestId('next-run').count(), 0);
  await page.getByLabel('Start this mission by itself').check();
  await page.getByLabel('Rhythm').selectOption('weekly'); await page.getByLabel('Day', { exact: true }).selectOption('5'); await page.getByLabel('Time', { exact: true }).fill('07:30');
  await page.getByLabel('Time zone').fill('Mars/Olympus'); await page.getByRole('button', { name: 'Save schedule', exact: true }).click(); await page.getByText('Unknown time zone. Write it like Europe/Paris.').waitFor();
  await page.getByLabel('Time zone').fill('Europe/Paris'); await page.getByRole('button', { name: 'Save schedule', exact: true }).click();
  await page.getByText('Schedule: Every Friday at 07:30 (Europe/Paris)', { exact: true }).waitFor(); await page.getByTestId('next-run').getByText(/^Next run: .*\(Europe\/Paris\)/).waitFor();
  const scheduled = (await service.state()).missions.find((m) => m.title === 'Browser verified mission'); assert.equal(scheduled.recurrence.enabled, true); assert.ok(Date.parse(scheduled.recurrence.nextRunAt) > Date.now());
  // The mission leaves as a file with its definition only, and comes back as a draft that is not started.
  const [missionFile] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export as a file', exact: true }).click()]);
  assert.equal(missionFile.suggestedFilename(), 'browser-verified-mission.mission.json'); const exported = JSON.parse(await read(missionFile));
  assert.deepEqual(Object.keys(exported).sort(), ['budget', 'checks', 'format', 'kind', 'objective', 'retryOnSecond', 'steps', 'title']); assert.ok(!JSON.stringify(exported).includes(cwd));
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  const sessionsBefore = agents.size, missionsBefore = (await service.state()).missions.length;
  await page.getByTestId('mission-file').setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{not json') }); await page.getByText('This file is not JSON, so it is not a mission file.').waitFor();
  await page.getByTestId('mission-file').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...exported, checks: [{ kind: 'file_exists', path: '/etc/passwd' }] })) }); await page.getByText('Check paths must be relative to the task workspace.').waitFor();
  await page.getByTestId('mission-file').setInputFiles({ name: 'm.mission.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...exported, title: 'Imported mission' })) });
  await page.getByText('Draft from a mission file. Read it, choose its workspace with Edit, then start it: nothing runs until you do.').waitFor(); await page.getByText('Schedule: off', { exact: true }).waitFor();
  const after = (await service.state()).missions; assert.equal(after.length, missionsBefore + 1); assert.equal(after.at(-1).status, 'draft'); assert.equal(after.at(-1).title, 'Imported mission'); assert.equal(after.at(-1).recurrence, undefined); assert.equal(agents.size, sessionsBefore, 'an import starts nothing');
  await service.act({ action: 'mission.schedule', id: scheduled.id, revision: (await service.state()).missions.find((m) => m.id === scheduled.id).revision, enabled: false });
  // The gallery: ten ready-made missions as cards; picking one makes a draft and starts nothing.
  const beforeGallery = { sessions: agents.size, runs: (await service.state()).runs.length };
  await page.getByRole('button', { name: 'Ready-made missions', exact: true }).click();
  await page.getByTestId('gallery').getByText('Pick one to get a draft you can edit.', { exact: false }).waitFor();
  assert.equal(await page.locator('[data-testid^="gallery-"]').count(), 10);
  assert.match(await page.getByTestId('gallery-fix-failing-test').innerText(), /2 steps, the last one a review/); assert.match(await page.getByTestId('gallery-review-pull-request').innerText(), /One step .+ one check .+ budget of 30 minutes[\s\S]*Before you start: Write the address of the pull request in the objective\./);
  await page.getByRole('button', { name: 'Make a draft from "Review a pull request"', exact: true }).click();
  await page.getByTestId('gallery-note').getByText(/^Draft from a ready-made mission\. Write the address of the pull request in the objective\. Use Edit for that/).waitFor();
  assert.equal(await page.getByTestId('gallery').count(), 0, 'the gallery closes on the draft');
  let picked = (await service.state()).missions.at(-1); assert.equal(picked.status, 'draft'); assert.equal(picked.title, 'Review a pull request'); assert.equal(picked.source.templateId, 'review-pull-request');
  assert.equal(agents.size, beforeGallery.sessions, 'a ready-made mission starts no session'); assert.equal((await service.state()).runs.length, beforeGallery.runs, 'and no run');
  // The draft is edited through its objective, and the change is what the agent will be told.
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const objective = await page.getByLabel('Objective and deliverables').inputValue(); assert.match(objective, /^Pull request to review: WRITE ITS ADDRESS HERE/);
  await page.getByLabel('Objective and deliverables').fill(objective.replace('WRITE ITS ADDRESS HERE (https://github.com/owner/repository/pull/123)', 'https://github.com/acme/site/pull/7'));
  await page.getByLabel('Workspace', { exact: true }).selectOption('workspace');
  await page.getByRole('button', { name: 'Save mission', exact: true }).click(); await page.getByRole('button', { name: 'Start mission', exact: true }).waitFor();
  picked = (await service.state()).missions.find((m) => m.id === picked.id); assert.equal(picked.steps.length, 1); assert.match(picked.steps[0].prompt, /^Pull request to review: https:\/\/github\.com\/acme\/site\/pull\/7/, 'the edited objective reaches the step');
  // A chain: this mission starts when another one ends verified. A loop is refused.
  await page.getByText('Chain: off', { exact: true }).click();
  await page.getByLabel('Start this mission after').selectOption({ label: 'Browser verified mission' });
  await page.getByRole('button', { name: 'Save chain', exact: true }).click();
  await page.getByText('Chain: Starts when "Browser verified mission" ends verified', { exact: true }).waitFor();
  assert.equal(agents.size, beforeGallery.sessions, 'making a chain starts nothing');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.locator('article').filter({ hasText: 'Review a pull request' }).getByText('Starts when "Browser verified mission" ends verified.', { exact: true }).waitFor();
  await page.locator('article').filter({ has: page.getByRole('heading', { name: 'Browser verified mission', exact: true }) }).getByRole('button', { name: 'Open mission', exact: true }).click();
  await page.getByText('Chain: off', { exact: true }).click();
  await page.getByTestId('followers').getByText('When this mission ends verified, it starts: Review a pull request.', { exact: true }).waitFor();
  await page.getByLabel('Start this mission after').selectOption({ label: 'Review a pull request' });
  await page.getByRole('button', { name: 'Save chain', exact: true }).click();
  await page.getByText('This would make a loop: that mission already starts, directly or through others, after this one.').waitFor();
  assert.equal((await service.state()).missions.find((m) => m.id === scheduled.id).chain, undefined);
  // Its verified end starts the chained mission once, and both timelines say so.
  assert.equal(await page.getByRole('button', { name: 'Compare its last two runs' }).count(), 0, 'one run so far: nothing to compare');
  await page.getByRole('button', { name: 'Start mission', exact: true }).click();
  for (let i = 0; i < 200 && !(await service.state()).runs.some((r) => r.missionId === picked.id && r.finishedAt); i++) { await service.idle(); await new Promise((resolve) => setTimeout(resolve, 10)); }
  await service.idle(); await service.chainTick();
  const chainedRuns = (await service.state()).runs.filter((r) => r.missionId === picked.id); assert.equal(chainedRuns.length, 1); assert.equal(chainedRuns[0].trigger, 'chain');
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.getByText('Evidence timeline', { exact: true }).click(); await page.getByText('Its verified end started "Review a pull request".', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Compare its last two runs', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.locator('article').filter({ has: page.getByRole('heading', { name: 'Review a pull request', exact: true }) }).getByRole('button', { name: 'Open mission', exact: true }).click();
  await page.getByTestId('chain').locator('summary').click(); await page.getByTestId('chain-last').getByText(/Started because "Browser verified mission" ended verified\.$/).waitFor();
  await page.getByText('Evidence timeline', { exact: true }).click(); await page.getByText('Started because "Browser verified mission" ended verified.', { exact: true }).last().waitFor();
  // Two runs of the same mission side by side, in the page and as a file.
  await page.getByRole('button', { name: 'Runs & recovery', exact: true }).click();
  await page.getByText(/started by a chain, after "Browser verified mission" ended verified/).waitFor();
  const verifiedCards = page.locator('article').filter({ has: page.getByRole('heading', { name: 'Browser verified mission', exact: true }) });
  assert.equal(await verifiedCards.count(), 2); assert.equal(await verifiedCards.last().getByRole('button', { name: 'Compare with the run before' }).count(), 0, 'the first run has none before it');
  await verifiedCards.first().getByRole('button', { name: 'Compare with the run before', exact: true }).click();
  await page.getByTestId('compare').getByRole('heading', { name: 'Compare two runs of Browser verified mission', exact: true }).waitFor();
  await page.getByTestId('compare-rows').waitFor();
  const cells = async (table, row) => page.getByTestId(table).locator(`tr[data-row="${row}"] td`).allInnerTexts();
  assert.deepEqual(await cells('compare-rows', 'status'), ['Status', 'verified', 'verified', 'same']); assert.deepEqual(await cells('compare-rows', 'tokens'), ['Tokens', '600', '600', 'same']); assert.deepEqual((await cells('compare-rows', 'checks')).slice(1), ['2 of 2', '2 of 2', 'same']);
  const stepCells = await cells('compare-steps', 'work'); assert.equal(stepCells[0], 'Browser verified mission'); assert.match(stepCells[1], /verified\s+default model\s+1 attempt .+ \d+ seconds .+ tokens: 600/); assert.equal(stepCells[3], 'same');
  assert.equal(await page.getByTestId('compare-checks').locator('tbody tr').count(), 2); assert.equal(await page.getByTestId('compare-checks').locator('tr[data-differs="true"]').count(), 0);
  assert.match(await page.getByTestId('differences').innerText(), /The definition changed between the two runs|Nothing differs between these two runs/);
  const [comparisonFile] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download as Markdown', exact: true }).click()]);
  assert.match(comparisonFile.suggestedFilename(), /^browser-verified-mission-comparison-\d{4}-\d\d-\d\d\.md$/); const comparisonText = await read(comparisonFile);
  assert.ok(comparisonText.startsWith('# Comparison of two runs: Browser verified mission\n') && comparisonText.includes('| Status | verified | verified | same |') && comparisonText.includes('## What differs'), comparisonText);
  await page.getByLabel('Run B').selectOption(await page.getByLabel('Run A').inputValue()); await page.getByTestId('compare').getByText('Choose two different runs.', { exact: true }).waitFor(); assert.equal(await page.getByTestId('compare-rows').count(), 0);
  await page.setViewportSize({ width: 390, height: 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'the comparison must not overflow on a phone');
  await page.setViewportSize({ width: 1280, height: 900 }); await page.getByTestId('compare').getByRole('button', { name: 'Close', exact: true }).click(); assert.equal(await page.getByTestId('compare').count(), 0);
  // A step that waits for a person: set in the editor, shown as "Waiting for you" with what it is about to do, and started by Go.
  await page.getByRole('button', { name: 'Missions', exact: true }).click();
  await page.getByRole('button', { name: 'New mission', exact: true }).click();
  await page.getByLabel('Title', { exact: true }).fill('Careful release'); await page.getByLabel('Objective and deliverables').fill('Release with a pause');
  await page.getByLabel('Workspace', { exact: true }).selectOption('workspace');
  await page.getByText('Break into dependent steps', { exact: true }).click(); await page.getByRole('button', { name: 'Add step', exact: true }).click();
  await page.getByLabel('Instructions (inputs use {{name}})', { exact: true }).fill('Publish the release to everyone.');
  assert.equal(await page.getByLabel('End the wait after, in minutes (optional)').count(), 0);
  await page.getByLabel('Wait for me before this step').check(); await page.getByLabel('End the wait after, in minutes (optional)').fill('45');
  await page.getByRole('button', { name: 'Save mission', exact: true }).click();
  await page.getByRole('heading', { name: 'Careful release', exact: true, level: 2 }).waitFor();
  const sessionsAtWait = agents.size;
  await page.getByRole('button', { name: 'Start mission', exact: true }).click(); await service.idle(); await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  const wait = page.getByTestId('wait');
  await wait.getByText('Waiting for you before the step "Step 1".', { exact: true }).waitFor(); await wait.getByText('Publish the release to everyone.', { exact: true }).waitFor();
  await wait.getByText(/Without an answer by .+, the wait ends as not approved and the run stops\. Waiting does not count against the time budget\./).waitFor();
  assert.equal(agents.size, sessionsAtWait, 'nothing runs while it waits');
  // The setting comes back in the editor, and travels in the mission file.
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  assert.equal(await page.getByLabel('Wait for me before this step').isChecked(), true); assert.equal(await page.getByLabel('End the wait after, in minutes (optional)').inputValue(), '45');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  const careful = (await service.state()).missions.find((m) => m.title === 'Careful release');
  assert.deepEqual((await service.act({ action: 'mission.export', id: careful.id })).package.steps.map((x) => [x.waitForGo, x.waitLimitMinutes]), [[true, 45]]);
  await page.locator('article').filter({ has: page.getByRole('heading', { name: 'Careful release', exact: true }) }).locator('.vm-badge').filter({ hasText: /^Waiting for you$/ }).waitFor();
  await page.getByRole('button', { name: 'Runs & recovery', exact: true }).click();
  const waitingCard = page.locator('article').filter({ has: page.getByRole('heading', { name: 'Careful release', exact: true }) });
  await waitingCard.locator('.vm-badge').filter({ hasText: /^Waiting for you$/ }).waitFor();
  assert.equal(await waitingCard.getByRole('button', { name: 'Continue remaining steps' }).count(), 0); await waitingCard.getByRole('button', { name: 'Stop', exact: true }).waitFor();
  await waitingCard.getByRole('button', { name: 'Go', exact: true }).click(); await service.idle(); await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await waitingCard.getByText(/^You said Go, /).waitFor(); assert.equal(await page.getByTestId('wait').count(), 0); assert.equal(agents.size, sessionsAtWait + 1);
  // Numbers per mission over the last 30 days: a small table that sorts, with a dash where nothing was recorded, and a CSV file.
  await page.getByRole('button', { name: 'Missions', exact: true }).click();
  const numbers = page.getByTestId('numbers'); await numbers.locator('summary').click(); assert.equal(await numbers.locator('summary').innerText(), 'Numbers per mission, last 30 days');
  const column = async (n) => (await numbers.locator(`tbody tr td:nth-child(${n})`).allInnerTexts()).map((text) => text.trim());
  const rowOf = async (title) => (await numbers.locator('tbody tr').filter({ has: page.getByRole('link', { name: title, exact: true }) }).locator('td').allInnerTexts()).map((text) => text.trim());
  assert.equal((await column(1)).length, (await service.state()).missions.length, 'one row per mission');
  const verifiedRow = await rowOf('Browser verified mission');
  assert.deepEqual([verifiedRow[1], verifiedRow[2], verifiedRow[4]], ['2', '100% (2 of 2)', '1,200']); assert.match(verifiedRow[3], /^\d+ s$/);
  // Its run was told Go a moment ago: the share counts it once it has ended, which can take a few seconds on a slow machine.
  for (const until = Date.now() + 30_000; Date.now() < until && (await rowOf('Careful release'))[2] === '-';) { await page.getByRole('button', { name: 'Refresh', exact: true }).click(); await page.waitForTimeout(300); }
  assert.deepEqual((await rowOf('Careful release')).slice(1, 3), ['1', '0% (0 of 1)']);
  // A mission that never ran has no share, no time and no tokens: a dash, not a zero.
  const never = (await service.state()).numbers.rows.find((row) => row.runs === 0); assert.ok(never, 'a mission without a run');
  assert.deepEqual((await rowOf(never.title)).slice(1), ['0', '-', '-', '-', 'no run', 'no run', '-']);
  // The trend of each mission: small bars for the runs of each day, and the same in words for a screen reader.
  const verifiedTrend = numbers.locator('tbody tr').filter({ has: page.getByRole('link', { name: 'Browser verified mission', exact: true }) }).getByRole('img');
  assert.match(await verifiedTrend.getAttribute('aria-label'), /^2 runs in the last 30 days, on 1 day\. The most in one day: 2\. The last one started (today|1 day ago)\.$/);
  assert.equal(await verifiedTrend.locator('rect').count(), 1); assert.equal(await verifiedTrend.evaluate((svg) => svg.getBoundingClientRect().width <= 100), true);
  assert.equal(await numbers.locator('tbody tr').filter({ has: page.getByRole('link', { name: never.title, exact: true }) }).locator('td').last().locator('span').getAttribute('aria-label'), 'No run in the last 30 days.');
  assert.equal((await numbers.locator('thead th').allInnerTexts()).at(-1).trim(), 'Runs per day');
  // Most runs first to begin with; a header sorts, and again the other way; what is not known stays last.
  const runCounts = (await column(2)).map(Number); assert.deepEqual(runCounts, [...runCounts].sort((a, b) => b - a));
  assert.equal(await numbers.locator('th[aria-sort="descending"]').innerText(), 'Runs ↓');
  await numbers.getByRole('button', { name: 'Sort by mission', exact: true }).click();
  let titles = await column(1); assert.deepEqual(titles, [...titles].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }))); assert.equal(await numbers.locator('th[aria-sort="ascending"]').innerText(), 'Mission ↑');
  await numbers.getByRole('button', { name: 'Sort by mission', exact: true }).click();
  titles = await column(1); assert.deepEqual(titles, [...titles].sort((a, b) => b.localeCompare(a, 'en', { sensitivity: 'base' })));
  const tokenOrder = async () => (await column(5)).map((text) => (text === '-' ? null : Number(text.split(' ')[0].replaceAll(',', ''))));
  await numbers.getByRole('button', { name: 'Sort by tokens', exact: true }).click();
  let tokens = await tokenOrder(), known = tokens.filter((n) => n !== null);
  assert.ok(known.length >= 2 && tokens.includes(null)); assert.deepEqual(tokens, [...[...known].sort((a, b) => b - a), ...tokens.filter((n) => n === null)]);
  await numbers.getByRole('button', { name: 'Sort by tokens', exact: true }).click();
  tokens = await tokenOrder(); assert.deepEqual(tokens, [...[...known].sort((a, b) => a - b), ...tokens.filter((n) => n === null)]);
  // The order stays when the page reads the state again.
  await page.getByRole('button', { name: 'Refresh', exact: true }).click(); assert.deepEqual(await tokenOrder(), tokens); assert.equal(await numbers.locator('th[aria-sort="ascending"]').innerText(), 'Tokens ↑');
  const [numbersFile] = await Promise.all([page.waitForEvent('download'), numbers.getByRole('button', { name: 'Download as CSV', exact: true }).click()]);
  assert.match(numbersFile.suggestedFilename(), /^mission-numbers-\d{4}-\d\d-\d\d\.csv$/); const numbersText = await read(numbersFile);
  // The file starts with a byte order mark (EF BB BF on disk), so that Excel reads the accents of a title.
  assert.ok(numbersText.startsWith('\uFEFFmission,runs,ended,verified,verified_percent,median_running_seconds,tokens,attempts_without_token_report\r\n'), numbersText);
  assert.deepEqual([...(await readFile(await numbersFile.path())).subarray(0, 3)], [0xEF, 0xBB, 0xBF]);
  assert.match(numbersText, /\r\n"Browser verified mission",2,2,2,100,\d+,1200,0\r\n/); assert.ok(numbersText.includes(`"${never.title}",0,0,0,,,,0\r\n`), numbersText);
  await page.setViewportSize({ width: 390, height: 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'the numbers must not overflow on a phone'); await page.setViewportSize({ width: 1280, height: 900 });
  await numbers.getByRole('link', { name: 'Browser verified mission', exact: true }).click(); await page.getByRole('heading', { name: 'Browser verified mission', exact: true, level: 2 }).waitFor(); await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'mobile layout must not overflow');
  // Runs per day follow the time zone of the device. Two runs started 12 hours ago, read from a device 12 hours
  // ahead of UTC: one of the two readings says "today" and the other "1 day ago", whatever the hour of this test.
  const half = Date.now() - 12 * 3_600_000, sameDay = (shift) => new Date(Date.now() + shift).toISOString().slice(0, 10) === new Date(half + shift).toISOString().slice(0, 10);
  await store.update((data) => { const mission = data.missions.find((m) => m.title === 'Browser verified mission'); for (const run of data.runs.filter((r) => r.missionId === mission.id)) { run.createdAt = new Date(half).toISOString(); run.revision++; } });
  const said = (today) => `2 runs in the last 30 days, on 1 day. The most in one day: 2. The last one started ${today ? 'today' : '1 day ago'}.`;
  assert.notEqual(sameDay(0), sameDay(12 * 3_600_000));
  const far = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Pacific/Tarawa' }), farPage = await far.newPage(); farPage.on('pageerror', (e) => errors.push(e.message));
  zones.length = 0; await farPage.goto(`http://127.0.0.1:${server.address().port}`);
  await farPage.getByTestId('numbers').locator('summary').click();
  const farTrend = farPage.getByTestId('numbers').locator('tbody tr').filter({ has: farPage.getByRole('link', { name: 'Browser verified mission', exact: true }) }).getByRole('img');
  assert.equal(await farTrend.getAttribute('aria-label'), said(sameDay(12 * 3_600_000)));
  assert.ok(zones.includes('Pacific/Tarawa'), `the page sends its zone with the reading: ${zones}`);
  assert.equal((await service.state()).numbers.rows.find((row) => row.title === 'Browser verified mission').trend.text, said(sameDay(0)), 'without a zone the days are those of UTC');
  // The CSV is the same from there.
  const [farFile] = await Promise.all([farPage.waitForEvent('download'), farPage.getByTestId('numbers').getByRole('button', { name: 'Download as CSV', exact: true }).click()]);
  assert.equal(await read(farFile), numbersText); await far.close();
  assert.deepEqual(errors, []); console.log('missions browser: create, verify, session navigation, typed workflow preview/run, budget pause, issue watch settings, run report, schedule, export and import, gallery, chain, run comparison, a step that waits for a person, numbers per mission, and mobile layout passed');
} finally { service.dispose(); await browser.close(); await new Promise((resolve) => server.close(resolve)); }
