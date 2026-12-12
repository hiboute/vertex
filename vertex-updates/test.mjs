import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// The Client half registers itself with dsh's module loader; a stub loader and a stub React
// are enough to reach its pure `logic`.
async function loadClient() {
  const source = await readFile(new URL('./client.js', import.meta.url), 'utf8');
  let loaded;
  const window = { __ModuleLoader__: { load: (module) => { loaded = module; } } };
  new Function('window', source)(window);
  const react = { createElement: (_, props) => props, useState: () => [], useEffect: () => {}, useSyncExternalStore: () => undefined };
  return loaded.factory((name) => {
    if (name === 'react') return react;
    throw new Error(`unexpected require ${name}`);
  });
}
const { logic } = await loadClient();

const OK = { compatible: true };
const version = (v, extra = {}) => ({ version: v, update: true, compatibility: OK, install: { spec: `git+https://github.com/x/y.git#c${v}&path:/p` }, ...extra });
const entry = (name, plugin, installed, versions, extra = {}) => ({
  name,
  title: { en: extra.title ?? name },
  metadata: { keywords: plugin ? [`vertex-plugin:${plugin}`] : [] },
  installation: installed ? { status: 'update-available', installedVersion: installed } : { status: 'not-installed' },
  defaultVersion: extra.defaultVersion ?? versions[0]?.version,
  versions,
  ...extra.icon ? { icon: extra.icon } : {},
});

test('updateTarget offers what Discover offers: the default version, else the newest stable update', () => {
  assert.equal(logic.updateTarget(entry('a', null, '1.0.0', [version('1.1.0'), version('1.0.1')])).version, '1.1.0');
  // The default is not an update (incompatible): the newest stable one that is.
  const e = entry('a', null, '1.0.0', [version('2.0.0', { compatibility: { compatible: false, exempted: false } }), version('1.2.0-beta.1'), version('1.1.0')], { defaultVersion: '2.0.0' });
  assert.equal(logic.updateTarget(e).version, '1.1.0');
  // An exemption counts as compatible.
  assert.equal(logic.updateTarget(entry('a', null, '1.0.0', [version('1.1.0', { compatibility: { compatible: false, exempted: true } })])).version, '1.1.0');
  // Nothing newer for this copy (dsh sets `update` only for a newer version of a Git copy from the same repository).
  assert.equal(logic.updateTarget(entry('a', null, '1.1.0', [version('1.1.0', { update: false })])), undefined);
  assert.equal(logic.updateTarget(entry('a', null, null, [version('1.1.0', { update: false })])), undefined);
});

test('compareVersions follows SemVer precedence', () => {
  assert.ok(logic.compareVersions('1.0.10', '1.0.9') > 0);
  assert.ok(logic.compareVersions('1.0.0', '1.0.0-rc.1') > 0);
  assert.ok(logic.compareVersions('1.0.0-rc.2', '1.0.0-rc.10') < 0);
  assert.ok(logic.compareVersions('1.0.0-alpha', '1.0.0-1') > 0);
  assert.equal(logic.compareVersions('2.1.0+build', '2.1.0'), 0);
});

test('collectUpdates lists each package once, in index order, the higher version winning', () => {
  const pages = [
    { url: 'public', title: { en: 'Public' }, entries: [
      entry('@v/artifacts', 'artifacts', '1.0.1', [version('1.0.2')], { title: 'Artifacts', icon: 'data:x' }),
      entry('@v/chat', 'chat', '1.0.1', [version('1.0.1', { update: false })]),
      entry('@v/projects-knowledge', 'projects', '1.0.2', [version('1.0.3')], { title: 'Projects: knowledge' }),
      entry('@v/loose', null, null, [version('1.0.0', { update: false })]),
    ] },
    { url: 'private', entries: [
      entry('@v/projects-knowledge', 'projects', '1.0.2', [version('1.0.4')]),
      entry('@v/artifacts', 'artifacts', '1.0.1', [version('1.0.1', { update: false })]),
      entry('@v/voice', 'voice', '2.0.0', [version('2.1.0')], { title: 'Voice' }),
    ] },
  ];
  const updates = logic.collectUpdates(pages);
  assert.deepEqual(updates.map((u) => [u.name, u.from, u.to, u.index]), [
    ['@v/artifacts', '1.0.1', '1.0.2', 'public'],
    ['@v/projects-knowledge', '1.0.2', '1.0.4', 'private'],
    ['@v/voice', '2.0.0', '2.1.0', 'private'],
  ]);
  assert.equal(updates[0].title, 'Artifacts');
  assert.equal(updates[0].icon, 'data:x');
  assert.equal(updates[0].indexTitle, 'Public');
  assert.equal(updates[2].indexTitle, 'private');
  assert.equal(updates[1].plugin, 'projects');
  assert.match(updates[1].spec, /#c1\.0\.4&/);
});

const u = (name, plugin) => ({ name, plugin });

test('runOrder runs what a plugin needs first, else index order, and keeps one plugin\'s parts in order', () => {
  const list = [
    u('artifacts', 'artifacts'),
    u('coder-devbox', 'coder'),
    u('projects-knowledge', 'projects'),
    u('chat', 'chat'),
    u('projects-threads', 'projects'),
    u('environments', 'runners'),
    u('runtime-tools', 'runners'),
  ];
  assert.deepEqual(logic.runOrder(list).map((x) => x.name), [
    'projects-knowledge', 'projects-threads', 'artifacts', 'environments', 'runtime-tools', 'coder-devbox', 'chat',
  ]);
  // A dependency with no update does not move anything.
  assert.deepEqual(logic.runOrder([u('artifacts', 'artifacts'), u('chat', 'chat')]).map((x) => x.name), ['artifacts', 'chat']);
});

test('skippedAfter skips the later parts of the failed plugin and the plugins that need it', () => {
  const rest = [u('projects-threads', 'projects'), u('artifacts', 'artifacts'), u('chat', 'chat'), u('runtime-tools', 'runners'), u('coder-devbox', 'coder')];
  assert.deepEqual(logic.skippedAfter(u('projects-knowledge', 'projects'), rest), ['projects-threads', 'artifacts']);
  assert.deepEqual(logic.skippedAfter(u('environments', 'runners'), rest), ['runtime-tools', 'coder-devbox']);
  assert.deepEqual(logic.skippedAfter(u('chat-x', 'chat'), rest), ['chat']);
  assert.deepEqual(logic.skippedAfter(u('coder-devbox', 'coder'), rest), ['coder-devbox']);
});

test('outcomeOf reads dsh\'s update answer', () => {
  const change = (application, error) => ({ changed: application !== 'failed', application, stage: 'install', target: 'x', ...error ? { error } : {} });
  const ok = (value) => ({ ok: true, value: { from: '1.0.0', to: '1.0.1', ...value } });
  assert.deepEqual(logic.outcomeOf(ok({ step: 'install', result: change('applied') })), { status: 'done' });
  assert.deepEqual(logic.outcomeOf(ok({ step: 'install', result: change('overridden') })), { status: 'done' });
  assert.deepEqual(logic.outcomeOf(ok({ step: 'install', result: change('restart-required') })), { status: 'restart' });
  assert.deepEqual(logic.outcomeOf(ok({ step: 'check', result: change('failed', { code: 'invalid-spec', diagnostic: '1.0.1 is not a version newer than the installed 1.0.1' }) })),
    { status: 'failed', step: 'check', reason: '1.0.1 is not a version newer than the installed 1.0.1' });
  assert.deepEqual(logic.outcomeOf(ok({ step: 'remove', result: change('failed', { code: 'lock-timeout' }) })), { status: 'failed', step: 'remove', reason: 'lock-timeout' });
  assert.deepEqual(logic.outcomeOf(ok({ step: 'install', result: change('failed', { code: 'operation-error', diagnostic: 'pnpm exited 1\nmore' }) })),
    { status: 'failed', step: 'install', reason: 'pnpm exited 1', restored: false });
  assert.deepEqual(logic.outcomeOf(ok({ step: 'install', result: change('failed', { code: 'x' }), restore: change('applied') })),
    { status: 'failed', step: 'install', reason: 'x', restored: true });
  assert.deepEqual(logic.outcomeOf(ok({ step: 'install', result: change('cancelled'), restore: change('failed', { code: 'y' }) })),
    { status: 'broken', step: 'install', reason: 'y' });
  assert.deepEqual(logic.outcomeOf({ ok: false, error: { message: 'socket closed' } }), { status: 'lost', reason: 'socket closed' });
});

test('only confirmed changes count as installs or restorations', () => {
  const outcome = (value) => logic.outcomeOf({ ok: true, value });
  for (const result of [undefined, {}, { application: 'unknown' }]) {
    assert.equal(outcome({ step: 'install', result }).status, 'lost');
  }
  assert.equal(outcome({ step: 'install', result: { application: 'failed' }, restore: {} }).status, 'broken');
  assert.equal(logic.nextIndexOffset({ entries: [] }, 9900, 100), null);
  assert.throws(() => logic.nextIndexOffset({}, 0, 1), /Incomplete/);
});

test('a refresh blocks stale updates while loading and after an error', async () => {
  let tab, search, installs = 0;
  const client = await loadClient();
  client.apply({
    effect: (start) => start(),
    locale: { register() {}, bind: () => (key) => key, resolveText: (value) => value.en },
    slots: { inject: (_, add) => add(), register: (_, component) => { tab = component; } },
    remote: {
      $on() {},
      pluginManager: { updateBundle: async () => { installs++; } },
      pluginMarket: {
        listIndexes: async () => ({ ok: true, value: [{ url: 'example' }] }),
        search: () => search(),
      },
    },
  });
  const { store, actions } = tab();
  search = async () => ({ ok: true, value: { entries: [entry('a', null, '1.0.0', [version('1.1.0')])] } });
  actions.ensure();
  await new Promise(setImmediate);
  assert.equal(store.get().updates.length, 1);
  search = async () => ({ ok: true, value: { entries: [], nextOffset: 0 } });
  actions.refresh();
  actions.run(['a']);
  await new Promise(setImmediate);
  assert.equal(store.get().phase, 'error');
  assert.deepEqual(store.get().updates, []);
  actions.run(['a']);
  assert.equal(installs, 0);
});
