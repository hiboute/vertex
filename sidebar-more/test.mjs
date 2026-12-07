/** sidebar-more, Host half: the stored choice and its route. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { apply } from './index.js';
import { createStore, normalize, MAX_IDS } from './state.js';

test('normalize keeps a list of page ids or null, and refuses the rest', () => {
  assert.deepEqual(normalize({ sidebar: null }), { sidebar: null });
  assert.deepEqual(normalize({}), { sidebar: null });
  assert.deepEqual(normalize({ sidebar: ['workbench', 'spark-console', 'workbench'] }), { sidebar: ['workbench', 'spark-console'] });
  assert.deepEqual(normalize({ sidebar: [] }), { sidebar: [] });
  for (const bad of [null, [], 'x', { sidebar: 'workbench' }, { sidebar: [1] }, { sidebar: ['a b'] }, { sidebar: ['<x>'] }, { sidebar: Array.from({ length: MAX_IDS + 1 }, (_, i) => `p${i}`) }]) {
    assert.throws(() => normalize(bad), (error) => error.status === 400, JSON.stringify(bad));
  }
});

test('the store reads the default when the file is missing or broken, and keeps what was written', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sidebar-more-'));
  try {
    const path = join(dir, 'nested', 'state.json');
    const store = createStore(path);
    assert.deepEqual(await store.read(), { sidebar: null });
    await store.write({ sidebar: ['workbench', 'foundry'] });
    assert.deepEqual(await store.read(), { sidebar: ['workbench', 'foundry'] });
    assert.ok(JSON.parse(await readFile(path, 'utf8')).updatedAt);
    await Promise.all([store.write({ sidebar: ['a'] }), store.write({ sidebar: ['b'] })]);
    assert.deepEqual(await store.read(), { sidebar: ['b'] });
    await writeFile(path, '{not json');
    assert.deepEqual(await store.read(), { sidebar: null });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('the route answers GET and POST and refuses a bad body without saving it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sidebar-more-'));
  try {
    let route;
    apply({ connection: { fetch: { register: (r) => { route = r; } } } }, { storePath: join(dir, 'state.json') });
    assert.equal(route.path, '/api/sidebar-more/state');
    const call = async (method, body) => {
      const response = await route.fetch(new Request('http://dsh/api/sidebar-more/state', { method, body }));
      return { status: response.status, body: await response.json(), cache: response.headers.get('cache-control') };
    };
    assert.deepEqual(await call('GET'), { status: 200, body: { sidebar: null }, cache: 'no-store' });
    assert.deepEqual((await call('POST', JSON.stringify({ sidebar: ['workbench', 'studio'] }))).body, { sidebar: ['workbench', 'studio'] });
    assert.deepEqual((await call('GET')).body, { sidebar: ['workbench', 'studio'] });
    assert.equal((await call('POST', '{oops')).status, 400);
    assert.equal((await call('POST', JSON.stringify({ sidebar: [42] }))).status, 400);
    assert.equal((await call('POST', JSON.stringify({ sidebar: ['x'.repeat(10)], pad: 'y'.repeat(9000) }))).status, 413);
    assert.deepEqual((await call('GET')).body, { sidebar: ['workbench', 'studio'] });
    assert.deepEqual((await call('POST', JSON.stringify({ sidebar: null }))).body, { sidebar: null });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- Client half
// client.js against a stand-in slot registry with ui-slots' shadowing (same
// list id, lowest priority renders) and dsh's sidebar registration, whose
// `inject` factory carries the pin store's setPinned.

import { createRequire } from 'node:module';
import { delimiter, dirname } from 'node:path';
import vm from 'node:vm';

const nodePaths = (process.env.VERTEX_TEST_NODE_PATH || join(dirname(new URL(import.meta.url).pathname), '..', 'node_modules')).split(delimiter);
const requireFrom = createRequire(import.meta.url);
const load = (name) => requireFrom(requireFrom.resolve(name, { paths: nodePaths.map((p) => dirname(p)).concat(nodePaths) }));
const React = load('react');
const { renderToStaticMarkup } = load('react-dom/server');

function registry() {
  const records = new Map();
  const listeners = new Map();
  const notify = (key) => { for (const fn of [...(listeners.get(key) ?? [])]) fn(); };
  const list = (key) => records.get(key) ?? [];
  return {
    entries: (key) => list(key),
    entriesOfSlot: (key) => {
      const seen = new Set(); const heads = [];
      for (const entry of [...list(key)].sort((a, b) => (a.options.priority ?? 0) - (b.options.priority ?? 0))) {
        const cell = entry.options.id ?? '';
        if (seen.has(cell)) continue;
        seen.add(cell); heads.push(entry);
      }
      return heads;
    },
    register(options, component) {
      const { inject, locale, name, ...rest } = options;
      const clash = list(name).find((e) => e.options.id === rest.id && (e.options.priority ?? 0) === (rest.priority ?? 0));
      if (clash) throw new Error(`${name} ${rest.id} occupied at priority ${rest.priority ?? 0}`);
      const entry = { component, options: rest, inject, locale };
      records.set(name, [...list(name), entry]);
      notify(name);
      return () => { records.set(name, list(name).filter((e) => e !== entry)); notify(name); };
    },
    inject: (key, fn) => fn(),
    subscribe(key, fn) { const set = listeners.get(key) ?? new Set(); set.add(fn); listeners.set(key, set); return () => set.delete(fn); },
  };
}

async function client({ stored = null } = {}) {
  const slots = registry();
  const unpinned = new Set();
  const setPinned = (id, pinned) => { if (id === 'plugins') return; if (pinned) unpinned.delete(id); else unpinned.add(id); };
  const panel = (id, label) => slots.register({ name: 'sidebar.panellist', id, label }, function Icon() { return React.createElement('i', { 'data-icon': id }); });
  slots.register({ name: 'sidebar', inject: () => ({ setPinned, hooks: {} }) }, function SidebarRoot() { return null; });
  for (const [id, label] of [['plugins', 'Plugins'], ['schedules', 'Automation tasks'], ['shortcut-ext', 'Shortcut Extensions'], ['workbench', 'Today'], ['automations', 'Automations'], ['studio', 'Studio']]) panel(id, label);
  function EntryMenuContent({ entries }) { return React.createElement('ul', null, entries.filter((e) => !e.pinned).map((e) => React.createElement('li', { key: e.id }, e.label))); }
  const entryInject = () => ({ region: 'sidebar' });
  const registerEntryMenu = () => slots.register({ name: 'sidebar.panellist.actions', id: 'entry-customization', locale: 'entryCustomization', inject: entryInject }, EntryMenuContent);
  let unregisterEntryMenu = registerEntryMenu();
  let plugin;
  const storage = new Map(stored ? [['vx.sidebar-more', JSON.stringify({ sidebar: stored })]] : []);
  const context = vm.createContext({
    window: { __ModuleLoader__: { load: ({ factory }) => { plugin = factory((name) => { if (name === 'react') return React; if (name === 'react-dom') return { createPortal: (x) => x }; throw new Error(name); }); } }, matchMedia: () => ({ matches: false }) },
    localStorage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) },
    fetch: async () => ({ ok: true, json: async () => ({ sidebar: stored }) }),
    document: { head: null, getElementById: () => null, querySelector: () => null },
    console, setTimeout, clearTimeout, queueMicrotask,
  });
  vm.runInContext(await readFile(new URL('./client.js', import.meta.url), 'utf8'), context);
  const effects = [];
  plugin.apply({ slots, layout: {}, effect: (fn) => effects.push(fn()) });
  await new Promise((resolve) => setTimeout(resolve, 10));
  return { slots, unpinned, entryInject, EntryMenuContent, unregisterEntryMenu: () => unregisterEntryMenu(), registerEntryMenu: () => { unregisterEntryMenu = registerEntryMenu(); }, dispose: () => effects.forEach((fn) => typeof fn === 'function' && fn()) };
}

const actionEntries = (c) => c.slots.entriesOfSlot('sidebar.panellist').filter((e) => e.options.id !== 'plugins')
  .map((e) => ({ id: e.options.id, label: e.options.label, pinned: !c.unpinned.has(e.options.id), active: false }));

test('the client unpins every page but the chosen ones, and always Automation tasks and Shortcut Extensions', async () => {
  const c = await client();
  assert.deepEqual([...c.unpinned].sort(), ['schedules', 'shortcut-ext', 'studio']);
  c.dispose();
  const chosen = await client({ stored: ['studio', 'schedules'] });
  assert.deepEqual([...chosen.unpinned].sort(), ['automations', 'schedules', 'shortcut-ext', 'workbench']);
  chosen.dispose();
});

test('dsh\'s Plugins row is shadowed by its own icon inside a marker, which the style hides', async () => {
  const c = await client();
  const winner = c.slots.entriesOfSlot('sidebar.panellist').find((e) => e.options.id === 'plugins');
  assert.equal(winner.options.priority, -1);
  assert.equal(winner.options.label, 'Plugins');
  assert.equal(renderToStaticMarkup(React.createElement(winner.component, { size: 16 })), '<span data-vx-sidebar-hidden="" style="display:contents"><i data-icon="plugins"></i></span>');
  c.dispose();
});

test('dsh\'s More rows are shadowed by the same rows without the pages placed here; More lists Shortcut Extensions itself', async () => {
  const c = await client();
  const rows = c.slots.entriesOfSlot('sidebar.panellist.actions');
  const entryMenu = rows.find((e) => e.options.id === 'entry-customization');
  assert.notEqual(entryMenu.component, c.EntryMenuContent);
  assert.equal(entryMenu.inject, c.entryInject);
  assert.equal(entryMenu.locale, 'entryCustomization');
  const entries = actionEntries(c);
  assert.equal(renderToStaticMarkup(React.createElement(entryMenu.component, { entries })), '<ul><li>Studio</li></ul>');
  const shortcuts = rows.find((e) => e.options.id === 'sidebar-more-shortcuts');
  assert.equal(shortcuts.options.order, -10);
  assert.match(renderToStaticMarkup(React.createElement(shortcuts.component, { entries })), /Shortcut Extensions/);
  assert.equal(renderToStaticMarkup(React.createElement(shortcuts.component, { entries: entries.filter((e) => e.id !== 'shortcut-ext') })), '');
  c.dispose();
});

test('a shadow follows its original: gone with it, back with it', async () => {
  const c = await client();
  const shadows = () => c.slots.entries('sidebar.panellist.actions').filter((e) => e.options.id === 'entry-customization');
  assert.equal(shadows().length, 2);
  c.unregisterEntryMenu();
  assert.deepEqual(shadows(), []);
  c.registerEntryMenu();
  assert.equal(shadows().length, 2);
  assert.notEqual(c.slots.entriesOfSlot('sidebar.panellist.actions').find((e) => e.options.id === 'entry-customization').component, c.EntryMenuContent);
  c.dispose();
});
