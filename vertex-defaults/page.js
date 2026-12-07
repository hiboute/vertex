/* @local/vertex-defaults: runs in the page head before any dsh module loads
 * (index.js adds it to dsh's index.html through `webserver/index-inject`).
 * A classic script: it must not contain the closing script tag.
 *
 * 1. Message layout. dsh-plugin-message-edit reads its layout from
 *    localStorage `dsh-plugin-message-tree:style` and falls back to
 *    "chatgpt". The harness default is "claude" (Retry, Edit and Copy under
 *    the user message), so the key is written here when it is unset; a
 *    choice made in Settings -> Message Tree is stored there and kept.
 *
 * 2. Cmd+K (Ctrl+K off macOS) opens the harness palette (workbench/client.js:
 *    sessions, panels, missions, knowledge), or the session palette of the
 *    catalog's dsh-shortcut-extensions when that bundle is not loaded.
 *    dsh's shortcut registry refuses a single-modifier letter on the web (only
 *    Cmd+, and Cmd+\ pass), so no plugin can bind Cmd+K: this listener turns a
 *    real Cmd+K into the palette, or into the plugin's own Cmd+Shift+S. If that
 *    palette is rebound in Settings, Cmd+K still sends Cmd+Shift+S.
 */
(function vertexDefaults() {
  if (typeof window === 'undefined' || window.__vertexDefaults) return;
  window.__vertexDefaults = true;

  try {
    var STYLE_KEY = 'dsh-plugin-message-tree:style';
    if (window.localStorage && window.localStorage.getItem(STYLE_KEY) === null) window.localStorage.setItem(STYLE_KEY, 'claude');
  } catch (error) { /* storage off (private window): the plugin keeps its own default */ }

  var mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  window.addEventListener('keydown', function (event) {
    if (!event.isTrusted || event.isComposing || event.repeat) return;
    if (event.code !== 'KeyK' || event.shiftKey || event.altKey) return;
    if (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (window.__vertexPalette) { window.__vertexPalette.open(); return; }
    var target = document.activeElement || document.body;
    target.dispatchEvent(new KeyboardEvent('keydown', {
      code: 'KeyS', key: 'S', shiftKey: true,
      metaKey: mac, ctrlKey: !mac,
      bubbles: true, cancelable: true, composed: true,
    }));
  }, true);
})();
