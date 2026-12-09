/** vertex-defaults: the page script row, the page script itself, and the bundle's rows. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { apply, PAGE_SCRIPT } from './index.js';

const STYLE_KEY = 'dsh-plugin-message-tree:style';

test('the Host half adds the page script at the top of the head of every index page', () => {
  let handler, options;
  apply({ on: (name, fn, opts) => { assert.equal(name, 'webserver/index-inject'); handler = fn; options = opts; } });
  assert.deepEqual(options, { prepend: true });
  const table = [];
  handler(table, {});
  assert.deepEqual(table, [{ kind: 'script', placement: 'head', text: PAGE_SCRIPT }]);
  assert.doesNotMatch(PAGE_SCRIPT, /<\/script/i);
});

/** Runs page.js in a fresh window; returns what a test needs to drive it. */
function page({ stored, storage = true, platform = 'Linux x86_64', palette = false } = {}) {
  const items = new Map(stored === undefined ? [] : [[STYLE_KEY, stored]]);
  const listeners = [];
  const dispatched = [];
  const opened = [];
  class KeyboardEvent { constructor(type, init) { Object.assign(this, { type }, init); } }
  const active = { dispatchEvent: (event) => dispatched.push(event) };
  const window = {
    localStorage: storage ? { getItem: (k) => (items.has(k) ? items.get(k) : null), setItem: (k, v) => items.set(k, String(v)) } : undefined,
    addEventListener: (type, fn, capture) => listeners.push({ type, fn, capture }),
    ...(palette ? { __vertexPalette: { open: () => opened.push(true) } } : {}),
  };
  if (storage === 'throws') Object.defineProperty(window, 'localStorage', { get() { throw new Error('denied'); } });
  const context = vm.createContext({ window, navigator: { platform, userAgent: platform }, document: { activeElement: active, body: active }, KeyboardEvent });
  vm.runInContext(PAGE_SCRIPT, context);
  vm.runInContext(PAGE_SCRIPT, context); // twice: one listener only
  const key = (init) => {
    const event = { isTrusted: true, isComposing: false, repeat: false, code: 'KeyK', shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, prevented: false, stopped: false, ...init };
    event.preventDefault = () => { event.prevented = true; };
    event.stopImmediatePropagation = () => { event.stopped = true; };
    for (const l of listeners) if (l.type === 'keydown') l.fn(event);
    return event;
  };
  return { items, listeners, dispatched, opened, key };
}

test('the message layout defaults to Claude, and a choice already stored is kept', () => {
  assert.equal(page().items.get(STYLE_KEY), 'claude');
  assert.equal(page({ stored: 'chatgpt' }).items.get(STYLE_KEY), 'chatgpt');
  assert.equal(page({ stored: 'deepseek' }).items.get(STYLE_KEY), 'deepseek');
  assert.doesNotThrow(() => page({ storage: 'throws' }));
});

test('Ctrl+K (Cmd+K on a Mac) opens the Vertex palette, once, in the capture phase', () => {
  const p = page({ palette: true });
  assert.equal(p.listeners.length, 1);
  assert.equal(p.listeners[0].capture, true);
  const event = p.key({ ctrlKey: true });
  assert.deepEqual(p.opened, [true]);
  assert.ok(event.prevented && event.stopped);
  const mac = page({ palette: true, platform: 'MacIntel' });
  mac.key({ ctrlKey: true });
  assert.deepEqual(mac.opened, []);
  mac.key({ metaKey: true });
  assert.deepEqual(mac.opened, [true]);
});

test('without the palette, Ctrl+K becomes the session palette key of dsh-shortcut-extensions', () => {
  const p = page();
  p.key({ ctrlKey: true });
  assert.equal(p.dispatched.length, 1);
  assert.deepEqual({ ...p.dispatched[0] }, { type: 'keydown', code: 'KeyS', key: 'S', shiftKey: true, metaKey: false, ctrlKey: true, bubbles: true, cancelable: true, composed: true });
});

test('other keys, synthetic events and repeats are left alone', () => {
  const p = page({ palette: true });
  for (const init of [{ ctrlKey: true, shiftKey: true }, { ctrlKey: true, altKey: true }, { ctrlKey: true, code: 'KeyJ' }, { ctrlKey: true, isTrusted: false }, { ctrlKey: true, repeat: true }, { ctrlKey: true, metaKey: true }, {}]) {
    const event = p.key(init);
    assert.equal(event.prevented, false, JSON.stringify(init));
  }
  assert.deepEqual(p.opened, []);
});

test('the bundle rows are defaults for dsh rows, and insert the page script plugin', () => {
  const patch = readFileSync(new URL('./cordis.patch.yml', import.meta.url), 'utf8');
  const ids = [...patch.matchAll(/^\s*- id: ([\w-]+)$/gm)].map((m) => m[1]);
  assert.deepEqual(ids, ['ui-chat', 'llm-deepseek', 'llm-deepseek-account', 'sandbox-policy', 'workspace-controller', 'vertex-defaults']);
  assert.match(patch, /transcriptView: verbose/);
  assert.match(patch, /additionalWritableRoots: !!js/);
  assert.match(patch, /name: '@local\/vertex-defaults'/);
  // The image has no xdg-user-dir: without this the first sign-in has no default workspace.
  assert.match(patch, /- id: workspace-controller\n  config:\n    documentsDirectory: !!js process\.env\.HOME\n/);
});
