/**
 * sidebar-tools: Client half, one icon per right-sidebar tool in the session
 * header, like the Claude app.
 *
 * The right sidebar's Start page lists its tools (Workspace files, New
 * terminal, Steel browser for admins, Session Log, ...): every guide entry a
 * tab type registered through `ctx.sidebarRightTabs`. This plugin shows the
 * same entries as a row of icon buttons in `conversation.session.header.utilities`:
 *
 * - click a tool: the sidebar opens on it, reusing the tab already open for
 *   that tool in this session (no second terminal on every click);
 * - click the tool the sidebar is showing: the sidebar closes;
 * - the tool on screen is highlighted.
 *
 * The row follows the registry, so a tool added or removed by another plugin
 * (Steel browser is admin-only) appears or goes away with it.
 *
 * Follows the bundle conventions of this deployment: `window.__ModuleLoader__`,
 * injected services, `--dsw-alias-*` theme tokens.
 */

window.__ModuleLoader__.load({
	id: '@local/sidebar-tools',
	factory: (require) => {
		const React = require('react');
		const h = React.createElement;
		const { useState, useEffect, useSyncExternalStore } = React;

		const SLOT = 'conversation.session.header.utilities';
		/** How often the highlight re-reads the sidebar (it has no change feed for the active tab). */
		const REFRESH_MS = 400;

		const CSS = `
.sbt{display:inline-flex;align-items:center;gap:2px}
.sbt-btn{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;flex:none}
.sbt-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sbt-btn[aria-pressed=true]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sbt-btn svg{width:16px;height:16px}
`;

		/** Stand-in glyph for a tool that registered none. */
		function CubeIcon(props) {
			const size = props?.size ?? 16;
			return h('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinejoin: 'round', 'aria-hidden': true },
				h('path', { d: 'M12 3l8 4.5v9L12 21l-8-4.5v-9z' }),
				h('path', { d: 'M4 7.5l8 4.5 8-4.5M12 12v9' }));
		}

		/** The sidebar's state for one session, read on demand. */
		function readSidebar(ctx, sessionId) {
			const sr = ctx.sidebarRight;
			const onScreen = sr.mounted?.getSnapshot?.() === sessionId;
			const expanded = onScreen ? sr.isExpanded() : false;
			const active = onScreen && expanded ? sr.active()?.kind : undefined;
			return `${expanded ? 1 : 0}|${active ?? ''}`;
		}

		function ToolRow(props) {
			const { ctx, sessionId } = props;
			const tabs = ctx.sidebarRightTabs;
			const entries = useSyncExternalStore(
				(listener) => tabs.subscribe(listener),
				() => tabs.guide(),
			);
			const [state, setState] = useState(() => readSidebar(ctx, sessionId));
			useEffect(() => {
				const tick = () => setState(readSidebar(ctx, sessionId));
				tick();
				const timer = setInterval(tick, REFRESH_MS);
				const off = ctx.sidebarRight.openTabs?.subscribe?.(tick);
				return () => {
					clearInterval(timer);
					if (typeof off === 'function') off();
				};
			}, [ctx, sessionId]);
			const [, activeKind] = state.split('|');

			if (!entries || entries.length === 0) return null;

			const pick = (entry) => {
				const sr = ctx.sidebarRight;
				if (sr.mounted?.getSnapshot?.() !== sessionId) return;
				try {
					const expanded = sr.isExpanded();
					if (expanded && sr.active()?.kind === entry.kind) {
						sr.toggleExpanded();
					} else {
						const held = (sr.openTabs?.getSnapshot?.() ?? []).find((tb) => tb.sessionId === sessionId && tb.kind === entry.kind);
						if (held) {
							if (!expanded) sr.toggleExpanded();
							sr.focus(held.tabId);
						} else {
							sr.openTab(entry.kind);
						}
					}
				} catch (error) {
					console.error('sidebar-tools: open failed', error);
				}
				setState(readSidebar(ctx, sessionId));
			};

			// One button per tool: a type may list several entries for one kind.
			const seen = new Set();
			const buttons = [];
			for (const entry of entries) {
				if (seen.has(entry.kind)) continue;
				seen.add(entry.kind);
				const Icon = entry.icon ?? CubeIcon;
				const title = String(entry.title?.() ?? entry.kind);
				const on = activeKind === entry.kind;
				buttons.push(h('button', {
					key: entry.kind,
					type: 'button',
					className: 'sbt-btn',
					title,
					'aria-label': title,
					'aria-pressed': on,
					'data-sidebar-tool': entry.kind,
					onClick: () => pick(entry),
				}, h(Icon, { size: 16 })));
			}
			return h('div', { className: 'sbt', role: 'toolbar', 'aria-label': 'Sidebar tools' },
				h('style', null, CSS), ...buttons);
		}

		function apply(ctx) {
			ctx.slots.inject(SLOT, () => ctx.slots.register({
				name: SLOT,
				id: 'sidebar-tools',
				order: 50,
				inject: () => ({ ctx }),
			}, ToolRow));
		}

		return { inject: ['slots', 'sidebarRight', 'sidebarRightTabs'], apply };
	},
});
