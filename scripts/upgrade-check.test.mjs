import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyBase, applyPlan, basePlan, compareVersions, failures, makePlan, newestTag, NEXT_MARKER, readPins, report, reportNext, RUNTIME } from './upgrade-check.mjs';

const files = { dockerfile: 'FROM node\nARG DSH_VERSION=0.2.1-rc.5\nRUN x\n', catalog: '# pinned\ndsh-file-review@0.8.13\n#\n@scope/plug@1.0.0\n', pkg: JSON.stringify({ devDependencies: { [RUNTIME]: '0.2.1-rc.5', playwright: '1.0.0' } }) };

test('upgrade check: the pins are read, moved to the newest versions and reported', () => {
  const pins = readPins(files);
  assert.equal(pins.runtime, '0.2.1-rc.5');
  assert.deepEqual(pins.plugins, [{ name: 'dsh-file-review', pinned: '0.8.13' }, { name: '@scope/plug', pinned: '1.0.0' }]);
  assert.throws(() => readPins({ ...files, dockerfile: 'FROM node' }), /DSH_VERSION/);
  const same = makePlan(pins, { [RUNTIME]: '0.2.1-rc.5', 'dsh-file-review': '0.8.13' });
  assert.equal(same.behind, false);
  assert.match(report({ plan: same, suites: [], date: '2026-11-10' }), /Nothing to test/);
  const plan = makePlan(pins, { [RUNTIME]: '0.2.2', 'dsh-file-review': '0.8.20', '@scope/plug': '1.0.0' });
  assert.equal(plan.behind, true);
  assert.deepEqual(plan.rows.map((row) => row.behind), [true, true, false]);
  const next = applyPlan(files, plan);
  assert.match(next.dockerfile, /^ARG DSH_VERSION=0\.2\.2$/m);
  assert.equal(next.catalog, '# pinned\ndsh-file-review@0.8.20\n#\n@scope/plug@1.0.0\n');
  assert.deepEqual(JSON.parse(next.pkg).devDependencies, { [RUNTIME]: '0.2.2', playwright: '1.0.0' });
  assert.equal(makePlan(readPins(next), { [RUNTIME]: '0.2.2', 'dsh-file-review': '0.8.20' }).behind, false);
  assert.match(makePlan({ ...pins, declared: '0.2.0' }, {}).mismatch, /package\.json pins/);

  const log = '✔ fine (3ms)\n✖ message edit shows its buttons (12.5ms)\n✖ failing tests:\n✖ message edit shows its buttons (12.5ms)\nnot ok 4 - sessions load\n';
  assert.deepEqual(failures(log), ['message edit shows its buttons', 'sessions load']);
  const body = report({ plan, runUrl: 'https://example.test/run', date: '2026-11-10', suites: [{ name: 'Unit tests', status: 'passed', failures: [] }, { name: 'Browser tests', status: 'failed', failures: failures(log) }, { name: 'Image smoke test', status: 'failed', failures: [], tail: 'the gate did not start' }] });
  assert.match(body, /2 of 3 suites fail/);
  assert.match(body, /\| `@deepseek-ai\/dsh` \| 0\.2\.1-rc\.5 \| 0\.2\.2 \(newer\) \|/);
  assert.match(body, /- Fail: Browser tests\n  - message edit shows its buttons\n  - sessions load/);
  assert.match(body, /the gate did not start/);
  assert.match(report({ plan, date: 'd', suites: [{ name: 'Unit tests', status: 'passed', failures: [] }] }), /All 1 suites pass/);
});

test('upgrade check: the pins of this repository are readable', () => {
  const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
  const pins = readPins({ dockerfile: read('Dockerfile'), pkg: read('package.json') });
  assert.equal(pins.declared, pins.runtime, 'package.json and the Dockerfile pin the same runtime');
  // The image pins no community plugin: people install them from the Awesome DSH index.
  assert.deepEqual(pins.plugins, []);
});

test('upgrade check: the newest upstream dsh-v tag is compared with dsh-base.json and the base moved to it', () => {
  assert.ok(compareVersions('0.2.3-alpha.4', '0.2.3-alpha.10') < 0);
  assert.ok(compareVersions('0.2.3-alpha.4', '0.2.2-rc.5') > 0);
  assert.ok(compareVersions('0.2.3', '0.2.3-rc.1') > 0);
  assert.ok(compareVersions('0.2.3-rc.1', '0.2.3-alpha.9') > 0);
  assert.equal(compareVersions('1.0.0', '1.0.0'), 0);
  const a = 'a'.repeat(40), b = 'b'.repeat(40), c = 'c'.repeat(40), d = 'd'.repeat(40);
  const tags = [`${a}\trefs/tags/dsh-v0.2.3-alpha.4`, `${b}\trefs/tags/dsh-v0.2.3-alpha.10`, `${c}\trefs/tags/dsh-v0.2.3-alpha.10^{}`, `${d}\trefs/tags/dsh-v0.2.2-rc.5`, `${d}\trefs/tags/other-v9.0.0`].join('\n');
  assert.deepEqual(newestTag(tags), { tag: 'dsh-v0.2.3-alpha.10', sha: c, version: '0.2.3-alpha.10' });
  assert.equal(newestTag(''), null);

  const pin = { upstreamTag: 'dsh-v0.2.3-alpha.4', sha: a, version: '0.2.3-alpha.4' };
  assert.equal(basePlan(pin, { tag: 'dsh-v0.2.3-alpha.4', sha: a, version: '0.2.3-alpha.4' }).behind, false);
  assert.equal(basePlan(pin, null).behind, false);
  const base = basePlan(pin, newestTag(tags));
  assert.deepEqual(base, { pinned: 'dsh-v0.2.3-alpha.4', pinnedSha: a, latest: 'dsh-v0.2.3-alpha.10', latestSha: c, latestVersion: '0.2.3-alpha.10', behind: true });

  const dockerfile = `ARG DSH_SOURCE=npm\nARG DSH_BASE_SHA=${a}\nFROM x\n`;
  const next = applyBase({ dockerfile, base: JSON.stringify(pin) }, { base });
  assert.deepEqual(JSON.parse(next.base), { upstreamTag: 'dsh-v0.2.3-alpha.10', sha: c, version: '0.2.3-alpha.10' });
  assert.match(next.dockerfile, new RegExp(`^ARG DSH_BASE_SHA=${c}$`, 'm'));
  assert.deepEqual(applyBase({ dockerfile, base: 'same' }, { base: { behind: false } }), { dockerfile, base: 'same' });
  assert.throws(() => applyBase({ dockerfile: 'FROM x', base: JSON.stringify(pin) }, { base }), /DSH_BASE_SHA/);

  const plan = { ...makePlan(readPins(files), { [RUNTIME]: '0.2.1-rc.5' }), base };
  const body = report({ plan, suites: [], date: '2026-12-07' });
  assert.match(body, /\| DeepSeek base \(`dsh-base\.json`\) \| dsh-v0\.2\.3-alpha\.4 \| dsh-v0\.2\.3-alpha\.10 \(newer\) \|/);
  assert.match(body, /apply --base/);
});

test('upgrade check: the next-upstream comment lists the failures on the next dsh', () => {
  const body = reportNext({ version: '0.2.3-alpha.4', pinned: '0.2.2-rc.5', date: '2026-12-07', runUrl: 'https://example.test/run', suites: [
    { name: 'Unit tests', status: 'failed', failures: ['the lean preset is built from the installed dsh'] },
    { name: 'Runtime tests', status: 'passed', failures: [] },
    { name: 'Image smoke test', status: 'failed', failures: [], tail: 'the gate did not start' },
  ] });
  assert.ok(body.startsWith(NEXT_MARKER));
  assert.match(body, /`@deepseek-ai\/dsh@0\.2\.3-alpha\.4`/);
  assert.match(body, /\*\*2 of 3 suites fail on 0\.2\.3-alpha\.4\.\*\*/);
  assert.match(body, /- Fail: Unit tests\n  - the lean preset is built from the installed dsh/);
  assert.match(body, /the gate did not start/);
  assert.match(reportNext({ version: '1', suites: [], date: 'd' }), /did not run/);
});

test('upgrade check: dsh-base.json and the Dockerfile name the same base commit', () => {
  const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
  const pin = JSON.parse(read('dsh-base.json'));
  assert.equal(/^ARG DSH_BASE_SHA=(\S+)$/m.exec(read('Dockerfile'))?.[1], pin.sha);
  assert.equal(pin.upstreamTag, `dsh-v${pin.version}`);
});

test('upgrade check: apply aligns direct release-family pins and records npm-only qualification', () => {
  const input = {
    ...files,
    pkg: JSON.stringify({ devDependencies: { [RUNTIME]: '0.2.1-rc.5', '@deepseek-ai/dsh-plugin-market-index': '0.2.1-rc.5', playwright: '1.0.0' } }),
  };
  const plan = makePlan(readPins(input), { [RUNTIME]: '0.3.0-rc.4' });
  const result = applyPlan(input, plan, { '@deepseek-ai/dsh-llm': '0.3.0-rc.4', '@deepseek-ai/schemastery': '~3.20.1' });
  assert.deepEqual(JSON.parse(result.pkg).devDependencies, {
    [RUNTIME]: '0.3.0-rc.4', '@deepseek-ai/dsh-plugin-market-index': '0.3.0-rc.4', playwright: '1.0.0',
    '@deepseek-ai/dsh-llm': '0.3.0-rc.4', '@deepseek-ai/schemastery': '~3.20.1',
  });
  assert.match(report({ plan, date: 'd', suites: [{ name: 'Image smoke test', status: 'passed', failures: [] }] }), /npm candidate only.*dist base pin is unchanged/);
  assert.match(makePlan(readPins({ ...input, pkg: JSON.stringify({ devDependencies: { [RUNTIME]: '0.2.1-rc.5', '@deepseek-ai/dsh-plugin-market-index': '0.2.0' } }) }), {}).mismatch, /mixes dsh release pins/);
});
