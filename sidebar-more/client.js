/**
 * sidebar-more: Client half, a short left sidebar.
 *
 * dsh lists every `sidebar.panellist` entry as a row under New Session; with
 * a dozen harness pages the list pushed Workspaces off the screen. Here:
 *
 * - Only the pages the person chose stay in the list (by default Today,
 *   Missions and Automations). The others are dsh's own "unpinned" pages,
 *   which its sidebar leaves out of the list while More shows.
 * - The More menu lists the pages that are not in the list, with their icons,
 *   grouped as Work, Build and Lab (`sidebar.panellist.actions`), then
 *   Shortcut Extensions and Customize sidebar.
 * - "Customize sidebar…" in More opens a dialog: each page is set to Sidebar
 *   or More, with Reset to default. A change shows at once and is saved to
 *   the person's account (Host half), so the phone and the laptop match; this
 *   browser keeps a copy so the list is short from the first paint.
 * - A page an admin switched off (gate/switches.mjs, the `harness-switched-off`
 *   meta tag) is left out of More and of the dialog.
 * - dsh's Plugins row is left out (More -> Browse other plugins opens the same
 *   page), and so is dsh's Automation tasks row (@local/automations has its
 *   own); Shortcut Extensions moves into More.
 *
 * Everything goes through public seams of dsh 0.2.2, no installed file is
 * edited:
 * - The pin store: the More rows' `onPinnedChange`, which is the store's
 *   `setPinned`. A More row renders only while the menu is open, so the same
 *   function is read at start from the `inject` factory of the sidebar's own
 *   registration (`ctx.slots.entries('sidebar')`, the registry's inspection
 *   view).
 * - Plugins can never be unpinned in dsh. Its `sidebar.panellist` cell is
 *   shadowed (same id, lower priority: the ui-slots shadowing contract) by its
 *   own icon inside a marker, and a style rule hides the row holding it.
 * - dsh's More rows (`entry-customization`) are shadowed the same way by the
 *   same component, given the entries without the pages handled here.
 *
 * Follows the bundle conventions of this deployment: `window.__ModuleLoader__`,
 * injected services, `--dsw-alias-*` theme tokens.
 */

window.__ModuleLoader__.load({
	id: '@local/sidebar-more',
	factory: (require) => {
		const React = require('react');
		const h = React.createElement;
		const { useState, useEffect, useSyncExternalStore } = React;
		const ReactDOM = require('react-dom');
		let MenuItemButton = null;
		try { MenuItemButton = require('@deepseek-ai/dsh-client-ui-primitives').MenuItemButton; } catch { /* plain buttons below */ }

		const PANELS = 'sidebar.panellist';
		const ACTIONS = 'sidebar.panellist.actions';
		const API = '/api/sidebar-more/state';
		const CACHE = 'vx.sidebar-more';
		const PHONE = '(max-width:700px)';
		/** Pages that stay in the list until the person chooses. */
		const DEFAULT = ['workbench', 'missions', 'automations'];
		/** The groups of More and of the dialog, by panel id; a page in none of them is under Other. */
		const GROUPS = [
			['Work', ['workbench', 'missions', 'automations', 'project-memory']],
			['Build', ['runtime-tools', 'capability-profiles', 'compute-lab', 'spark-console', 'studio', 'foundry']],
			['Lab', ['redteam', 'investigation-lab', 'voice-studio']],
		];
		/** dsh's Plugins page: never unpinned by dsh; its row is hidden (shadowed below). */
		const PLUGINS = 'plugins';
		/** dsh's Automation tasks: @local/automations has its own row and page. */
		const SCHEDULES = 'schedules';
		/** The catalog's Shortcut Extensions: a row of its own in More. */
		const SHORTCUTS = 'shortcut-ext';
		/** Pages this bundle places itself: never in the list, the dialog or the page groups of More. */
		const SKIP = new Set([PLUGINS, SCHEDULES, SHORTCUTS]);
		/** dsh's own More rows (dsh-client-ui-entry-customization), shadowed to leave out SKIP. */
		const ENTRY_MENU = 'entry-customization';
		/** Marks the shadowed Plugins icon; the rule in CSS hides the sidebar row holding it. */
		const HIDDEN_MARK = 'data-vx-sidebar-hidden';

		const CSS = `
.vsm-head{padding:8px 10px 4px;font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--dsw-alias-label-tertiary,#8a8f98);cursor:default;user-select:none}
.vsm-sep{height:1px;margin:6px 4px;background:var(--dsw-alias-border-l3,rgba(128,128,128,.25))}
.vsm-row{display:flex;align-items:center;gap:8px;width:100%;padding:7px 10px;border:0;border-radius:8px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.vsm-row:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}
.vsm-glyph{display:inline-flex;width:16px;height:16px;align-items:center;justify-content:center;flex:none}
.vsm-dim{position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,.36);display:flex;align-items:center;justify-content:center;padding:16px}
.vsm-dlg{width:min(520px,100%);max-height:min(86vh,760px);overflow:auto;box-sizing:border-box;padding:22px 24px;border-radius:16px;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#202124);box-shadow:0 20px 60px rgba(0,0,0,.3);font-size:14px;line-height:1.45}
.vsm-dlg h2{margin:0 0 4px;font-size:18px;font-weight:600}
.vsm-dlg p{margin:0 0 10px;color:var(--dsw-alias-label-secondary,#6b7280)}
.vsm-group{margin:14px 0 2px;font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--dsw-alias-label-tertiary,#8a8f98)}
.vsm-item{display:flex;align-items:center;gap:12px;padding:7px 2px;border-bottom:1px solid var(--dsw-alias-border-l3,rgba(128,128,128,.18))}
.vsm-item>span:nth-child(2){flex:1;min-width:0;overflow-wrap:anywhere}
.vsm-seg{display:inline-flex;flex:none;padding:2px;border-radius:8px;background:color-mix(in srgb,currentColor 8%,transparent)}
.vsm-seg button{border:0;background:transparent;color:var(--dsw-alias-label-secondary,#6b7280);font:inherit;font-size:12px;padding:3px 10px;border-radius:6px;cursor:pointer}
.vsm-seg button[aria-pressed=true]{background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#202124);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.14)}
.vsm-seg button:focus-visible,.vsm-foot button:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4d6bfe);outline-offset:1px}
.vsm-foot{display:flex;align-items:center;gap:8px;margin-top:16px}
.vsm-foot button{font:inherit;font-weight:500;padding:7px 14px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.4));background:transparent;color:inherit;cursor:pointer}
.vsm-foot .vsm-done{margin-left:auto;background:var(--dsw-alias-state-business-primary,#4d6bfe);border-color:transparent;color:#fff}
.vsm-note{font-size:12px;color:var(--dsw-alias-label-secondary,#6b7280)}
nav:has([aria-haspopup="menu"])>:has([${HIDDEN_MARK}]){display:none!important}
`;
		function installCss() {
			if (typeof document === 'undefined' || !document.head || document.getElementById('vx-sidebar-more')) return;
			const style = document.createElement('style');
			style.id = 'vx-sidebar-more';
			style.textContent = CSS;
			document.head.append(style);
		}

		const groupOf = (id) => (GROUPS.find(([, ids]) => ids.includes(id)) || ['Other'])[0];
		const rank = (id) => { const at = GROUPS.flatMap(([, ids]) => ids).indexOf(id); return at < 0 ? 1e6 : at; };
		/** Rows an admin switched off: their labels, from the gate's meta tag. */
		function switchedOff() {
			try { return new Set(JSON.parse(document.querySelector('meta[name="harness-switched-off"]')?.content || '[]')); }
			catch { return new Set(); }
		}

		/** The person's choice: `sidebar` is a list of ids, or null for the default. */
		function createChoice() {
			let value = { sidebar: null };
			try { const cached = JSON.parse(localStorage.getItem(CACHE) || 'null'); if (cached && (cached.sidebar === null || Array.isArray(cached.sidebar))) value = { sidebar: cached.sidebar }; } catch { /* no cache */ }
			const listeners = new Set();
			const shown = () => new Set(value.sidebar ?? DEFAULT);
			function set(next, save) {
				value = { sidebar: next === null ? null : [...new Set(next)] };
				try { localStorage.setItem(CACHE, JSON.stringify(value)); } catch { /* private window */ }
				for (const fn of listeners) fn();
				if (save) return fetch(API, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-harness': '1' }, body: JSON.stringify(value) })
					.then(async (response) => { if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || `HTTP ${response.status}`); });
				return Promise.resolve();
			}
			return {
				get: () => value,
				shown,
				set,
				subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
				load: () => fetch(API, { credentials: 'same-origin', cache: 'no-store' })
					.then((response) => (response.ok ? response.json() : null))
					.then((stored) => { if (stored && (stored.sidebar === null || Array.isArray(stored.sidebar))) set(stored.sidebar, false); })
					.catch(() => { /* keep the cached choice */ }),
			};
		}

		/** Icons that throw are left out instead of taking the menu down. */
		class Quiet extends React.Component {
			constructor(props) { super(props); this.state = { failed: false }; }
			static getDerivedStateFromError() { return { failed: true }; }
			componentDidCatch() {}
			render() { return this.state.failed ? null : this.props.children; }
		}

		/**
		 * On a phone, close the open sidebar once a page is chosen: dsh's layout
		 * frame marks a closed sidebar with `data-sidebar-collapsed`, and
		 * `ctx.layout.toggleSidebar()` is what its own collapse button calls.
		 */
		function closeDrawerOnPhone(layout) {
			try {
				if (!window.matchMedia?.(PHONE).matches) return;
				setTimeout(() => {
					const frame = document.querySelector('[data-slot="root"] > div');
					if (frame && !frame.hasAttribute('data-sidebar-collapsed')) layout?.toggleSidebar?.();
				}, 120);
			} catch { /* no drawer */ }
		}

		function MenuRow({ icon, current, onSelect, children }) {
			if (MenuItemButton) return h(MenuItemButton, { icon, current, onSelect }, children);
			return h('button', { type: 'button', role: 'menuitem', className: 'vsm-row', 'aria-current': current ? 'page' : undefined, onClick: onSelect },
				h('span', { className: 'vsm-glyph' }, icon), children);
		}

		function apply(ctx) {
			installCss();
			const choice = createChoice();
			const iconOf = (id) => {
				const entry = ctx.slots.entriesOfSlot(PANELS).find((candidate) => candidate.options?.id === id);
				const Icon = entry?.component;
				return typeof Icon === 'function' ? h(Quiet, null, h(Icon, { size: 16, active: false })) : null;
			};
			/** Every page with a sidebar row, in the order of the groups. */
			const pages = () => {
				const off = switchedOff();
				return ctx.slots.entriesOfSlot(PANELS)
					.map(({ options }) => ({ id: options?.id, label: typeof options?.label === 'function' ? String(options.label() ?? options.id) : String(options?.label ?? options?.id), order: options?.order ?? 0 }))
					.filter((page) => page.id && !SKIP.has(page.id) && !off.has(page.label))
					.sort((a, b) => rank(a.id) - rank(b.id) || a.order - b.order);
			};

			// dsh's pin store: an unpinned page leaves the list and stays in More.
			let seenPinnedChange = null;
			function pinSetter() {
				for (const entry of ctx.slots.entries?.('sidebar') ?? []) {
					try {
						const setPinned = entry.inject?.()?.setPinned;
						if (typeof setPinned === 'function') return setPinned;
					} catch { /* another occupant */ }
				}
				return seenPinnedChange;
			}
			let attempts = 0;
			let retry = null;
			function sync() {
				const setPinned = pinSetter();
				if (!setPinned) {
					if (retry !== null) return;
					if (attempts < 100) { attempts += 1; retry = setTimeout(() => { retry = null; sync(); }, 50); }
					else if (attempts === 100) { attempts += 1; console.error('sidebar-more: dsh pin store not found; the sidebar keeps every row'); }
					return;
				}
				const shown = choice.shown();
				for (const entry of ctx.slots.entriesOfSlot(PANELS)) {
					const id = entry.options?.id;
					if (id && id !== PLUGINS) setPinned(id, !SKIP.has(id) && shown.has(id));
				}
			}
			sync();
			ctx.effect?.(() => ctx.slots.subscribe(PANELS, sync), 'sidebar-more: panel entries');
			ctx.effect?.(() => ctx.slots.subscribe('sidebar', sync), 'sidebar-more: sidebar registration');
			ctx.effect?.(() => choice.subscribe(sync), 'sidebar-more: choice');
			ctx.effect?.(() => () => { if (retry !== null) clearTimeout(retry); }, 'sidebar-more: retry');
			choice.load();

			// Another plugin's entry, replaced in its own cell: `wrap` makes the
			// component that renders in its place, at a lower priority, for as
			// long as the original is registered.
			function shadow(key, id, wrap) {
				const mine = new WeakSet();
				let held = null;
				const release = () => { const dispose = held?.dispose; held = null; dispose?.(); };
				function follow() {
					const original = (ctx.slots.entries?.(key) ?? []).find((entry) => entry.options?.id === id && !mine.has(entry.component));
					if (held?.original === original) return;
					release();
					if (!original) return;
					const component = wrap(original.component);
					mine.add(component);
					held = { original, dispose: null };
					held.dispose = ctx.slots.register({
						name: key,
						id,
						order: original.options.order,
						label: original.options.label,
						priority: (original.options.priority ?? 0) - 1,
						...(original.locale !== undefined ? { locale: original.locale } : {}),
						...(original.inject !== undefined ? { inject: original.inject } : {}),
					}, component);
				}
				ctx.slots.inject(key, () => { follow(); return release; });
				ctx.effect?.(() => ctx.slots.subscribe(key, follow), `sidebar-more: shadow ${key} ${id}`);
			}
			shadow(PANELS, PLUGINS, (Icon) => function HiddenPanelIcon(props) {
				return h('span', { [HIDDEN_MARK]: '', style: { display: 'contents' } }, h(Icon, props));
			});
			shadow(ACTIONS, ENTRY_MENU, (Rows) => function EntryMenuWithoutHarnessPages(props) {
				return h(Rows, { ...props, entries: (props.entries || []).filter((entry) => !SKIP.has(entry.id)) });
			});

			let openDialog = () => {};
			function DialogHost() {
				const [open, setOpen] = useState(false);
				useEffect(() => { openDialog = () => setOpen(true); return () => { openDialog = () => {}; }; }, []);
				return open ? h(Customize, { onClose: () => setOpen(false) }) : null;
			}
			function Customize({ onClose }) {
				const value = useSyncExternalStore(choice.subscribe, choice.get);
				const [error, setError] = useState('');
				const shown = new Set(value.sidebar ?? DEFAULT);
				const list = pages();
				useEffect(() => {
					const onKey = (event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } };
					document.addEventListener('keydown', onKey, true);
					return () => document.removeEventListener('keydown', onKey, true);
				}, [onClose]);
				const save = (next) => { setError(''); choice.set(next, true).catch((e) => setError(`Not saved to your account: ${e.message}. This browser keeps it.`)); };
				const place = (id, inSidebar) => {
					const next = list.map((page) => page.id).filter((pid) => (pid === id ? inSidebar : shown.has(pid)));
					// Ids of pages not on this page now (a switched-off module) keep their place.
					for (const pid of shown) if (!list.some((page) => page.id === pid)) next.push(pid);
					save(next);
				};
				const rows = [];
				let group = '';
				for (const page of list) {
					const name = groupOf(page.id);
					if (name !== group) { group = name; rows.push(h('div', { key: `g-${name}`, className: 'vsm-group' }, name)); }
					const on = shown.has(page.id);
					rows.push(h('div', { key: page.id, className: 'vsm-item', 'data-page': page.id },
						h('span', { className: 'vsm-glyph', 'aria-hidden': true }, iconOf(page.id)),
						h('span', null, page.label),
						h('span', { className: 'vsm-seg', role: 'group', 'aria-label': page.label },
							h('button', { type: 'button', 'aria-pressed': on, onClick: () => on || place(page.id, true) }, 'Sidebar'),
							h('button', { type: 'button', 'aria-pressed': !on, onClick: () => on && place(page.id, false) }, 'More'))));
				}
				const dialog = h('div', { className: 'vsm-dim', onMouseDown: (event) => { if (event.target === event.currentTarget) onClose(); } },
					h('div', { className: 'vsm-dlg', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Customize sidebar' },
						h('h2', null, 'Customize sidebar'),
						h('p', null, 'Pages set to Sidebar stay in the list; the others wait under More. Saved to your account, so your phone and laptop match.'),
						...rows,
						error ? h('p', { className: 'vsm-note', role: 'alert' }, error) : null,
						h('div', { className: 'vsm-foot' },
							h('button', { type: 'button', disabled: value.sidebar === null, onClick: () => save(null) }, 'Reset to default'),
							h('button', { type: 'button', className: 'vsm-done', onClick: onClose }, 'Done'))));
				return ReactDOM.createPortal(dialog, document.body);
			}

			// More: the pages not in the list, by group, then a line.
			function HiddenPages({ entries, onOpen, onPinnedChange, onDismiss }) {
				if (typeof onPinnedChange === 'function' && seenPinnedChange !== onPinnedChange) { seenPinnedChange = onPinnedChange; queueMicrotask(sync); }
				useSyncExternalStore(choice.subscribe, choice.get);
				const off = switchedOff();
				const hidden = (entries || [])
					.filter((entry) => !entry.pinned && !SKIP.has(entry.id) && !off.has(entry.label))
					.sort((a, b) => rank(a.id) - rank(b.id));
				if (!hidden.length) return null;
				const out = [];
				let group = '';
				for (const entry of hidden) {
					const name = groupOf(entry.id);
					if (name !== group) { group = name; out.push(h('div', { key: `g-${name}`, className: 'vsm-head', role: 'presentation' }, name)); }
					out.push(h(MenuRow, {
						key: entry.id,
						icon: iconOf(entry.id),
						current: entry.active === true,
						onSelect: () => { onDismiss?.(); onOpen?.(entry.id); closeDrawerOnPhone(ctx.layout); },
					}, entry.label));
				}
				out.push(h('div', { key: 'sep', className: 'vsm-sep', role: 'separator' }));
				return h(React.Fragment, null, ...out);
			}
			// Shortcut Extensions (catalog dsh-shortcut-extensions): its page opens from More.
			function ShortcutsRow({ entries, onOpen, onDismiss }) {
				const entry = (entries || []).find((candidate) => candidate.id === SHORTCUTS);
				if (!entry) return null;
				return h(MenuRow, { icon: iconOf(SHORTCUTS), current: entry.active === true, onSelect: () => { onDismiss?.(); onOpen?.(SHORTCUTS); } }, entry.label);
			}
			function CustomizeRow({ onDismiss }) {
				const icon = h('svg', { viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
					h('path', { d: 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0' }),
					h('circle', { cx: 16, cy: 6, r: 2 }), h('circle', { cx: 10, cy: 12, r: 2 }), h('circle', { cx: 18, cy: 18, r: 2 }));
				return h(MenuRow, { icon, onSelect: () => { onDismiss?.(); openDialog(); } }, 'Customize sidebar…');
			}

			ctx.slots.inject(ACTIONS, () => ctx.slots.register({ name: ACTIONS, id: 'sidebar-more-pages', order: -20 }, HiddenPages));
			ctx.slots.inject(ACTIONS, () => ctx.slots.register({ name: ACTIONS, id: 'sidebar-more-shortcuts', order: -10 }, ShortcutsRow));
			ctx.slots.inject(ACTIONS, () => ctx.slots.register({ name: ACTIONS, id: 'sidebar-more-customize', order: -5 }, CustomizeRow));
			// The dialog outlives the More menu, so it hangs off the sidebar's
			// footer (always mounted) and draws itself over the page.
			ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({ name: 'sidebar.footer.action', id: 'sidebar-more-dialog', order: 999 }, DialogHost));
		}

		return { inject: ['slots', 'layout'], apply };
	},
});
