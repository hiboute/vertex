// vertex-look, Client half: the Vertex look of dsh's Web UI, after the desktop
// look of today's chat apps: an all-white sidebar whose links (Plugins,
// Automation tasks, More) sit at its foot, a white page with a centred column,
// serif page titles, white cards, pill filters and search fields with
// hairlines, and black buttons. Light and dark.
//
// Nothing of dsh is edited. The look is one stylesheet in two layers:
//   1. tokens: dsh's own `--dsw-*` palette tokens, set on `body` with a
//      selector one step stronger than dsh's (`html body:not([data-ds-dark-theme])`,
//      `html body[data-ds-dark-theme]`), so every component that reads them
//      follows, whatever order the stylesheets load in;
//   2. layout: a few rules on dsh's CSS-module classes, matched by their local
//      name (`_newSession`, `_panelList` ...) and never by the build hash in
//      front of it, so a dsh rebuild keeps them. A rule whose class is gone does
//      nothing; dsh then shows its own layout there.
// Settings > Brand (vertex-brand) still wins: its colors and fonts use the same
// `html body` selectors in a stylesheet placed after this one, and its text
// font also sets `--vertex-look-heading-font` (the serif titles below), which
// this sheet sets on `body` alone.
window.__ModuleLoader__.load({
	id: "@local/vertex-look",
	factory: () => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

		/** A selector for a CSS-module class by its local name, whatever its hash. */
		const c = (name) => `:is([class$="_${name}"],[class*="_${name} "])`;
		const LIGHT = "html body:not([data-ds-dark-theme])";
		const DARK = "html body[data-ds-dark-theme]";
		const SIDEBAR = '[data-plugin="@deepseek-ai/dsh-client-ui-sidebar"]';
		// The sidebar when it is open (the collapsed rail keeps dsh's layout).
		const OPEN = `${SIDEBAR} ${c("root")}:not(${c("collapsed")})`;

		/** dsh tokens of the look, light then dark. */
		const TOKENS = {
			light: {
				"--dsw-alias-bg-base": "#ffffff",
				"--dsw-specific-sidebar-fill": "#ffffff",
				"--dsw-specific-sidebar-nav-item-active": "rgb(31 30 29 / 6%)",
				"--dsw-specific-sidebar-nav-item-active-accent": "rgb(31 30 29 / 6%)",
				"--dsw-alias-interactive-bg-hover": "rgb(31 30 29 / 4%)",
				"--dsw-alias-interactive-bg-active": "rgb(31 30 29 / 7%)",
				"--dsw-alias-interactive-bg-hover-solid": "#f7f7f7",
				"--dsw-alias-bg-module-platform": "#ffffff",
				"--dsw-alias-bg-multi-select": "#ffffff",
				"--dsw-alias-card-fill": "#ffffff",
				"--dsw-alias-card-fill-hover": "#fafafa",
				"--dsw-alias-button-floating-hover": "#fafafa",
				"--dsw-alias-button-ghost-active-fill": "#f5f5f5",
				"--dsw-alias-button-primary-dimmed": "#f5f5f5",
				"--dsw-specific-bubble": "#f4f4f4",
				"--dsw-alias-markdown-code-block": "#fafafa",
				"--vertex-look-selected": "rgb(31 30 29 / 6%)",
				"--vertex-look-field": "#ffffff",
				"--vertex-look-rule": "rgb(31 30 29 / 12%)",
			},
			dark: {
				"--dsw-alias-bg-base": "#1f1f1e",
				"--dsw-alias-bg-layer-1": "#262625",
				"--dsw-alias-bg-layer-2": "#2c2c2a",
				"--dsw-alias-bg-layer-3": "#343432",
				"--dsw-specific-sidebar-fill": "#1f1f1e",
				"--dsw-specific-sidebar-nav-item-active": "rgb(255 255 255 / 7%)",
				"--dsw-specific-sidebar-nav-item-active-accent": "rgb(255 255 255 / 7%)",
				"--dsw-alias-interactive-bg-hover": "rgb(255 255 255 / 6%)",
				"--dsw-alias-interactive-bg-active": "rgb(255 255 255 / 10%)",
				"--dsw-alias-interactive-bg-hover-solid": "#2a2a28",
				"--dsw-alias-bg-module-platform": "#1f1f1e",
				"--dsw-alias-bg-multi-select": "#1f1f1e",
				"--dsw-alias-card-fill": "#1f1f1e",
				"--dsw-alias-card-fill-hover": "#242423",
				"--dsw-alias-button-floating-fill": "#262625",
				"--dsw-alias-button-floating-hover": "#2c2c2a",
				"--dsw-alias-button-elevated-fill": "#343432",
				"--dsw-alias-button-ghost-active-fill": "#343432",
				"--dsw-alias-button-primary-dimmed": "#343432",
				"--dsw-alias-settings-card-fill": "#262625",
				"--dsw-specific-input-major": "#262625",
				"--dsw-specific-bubble": "#2b302e",
				"--dsw-alias-markdown-code-block": "#262625",
				"--dsw-alias-markdown-code-segment-unselected": "#1f1f1e",
				"--vertex-look-selected": "rgb(255 255 255 / 7%)",
				"--vertex-look-field": "#1f1f1e",
				"--vertex-look-rule": "rgb(255 255 255 / 12%)",
			},
		};
		const HEADING = 'ui-serif, "New York", "Iowan Old Style", Charter, "Source Serif 4", "Source Serif Pro", Georgia, Cambria, "Times New Roman", serif';
		const block = (selector, values) => `${selector}{${Object.entries(values).map(([k, v]) => `${k}:${v}`).join(";")}}`;

		/** The whole stylesheet. */
		function css() {
			return [
				block(LIGHT, TOKENS.light),
				block(DARK, TOKENS.dark),
				`body{--vertex-look-heading-font:${HEADING}}`,

				// ---------------------------------------------------------- sidebar
				// Sidebar and page share one fill; a hairline parts them.
				`html ${c("sidebarCol")}{border-right-color:var(--vertex-look-rule)}`,
				// "New session" is a plain row with its icon, like the links under it.
				`${OPEN} ${c("newSession")}{justify-content:flex-start;background:transparent;border-color:transparent;height:34px;padding:0 9px;font-weight:400}`,
				`${OPEN} ${c("newSession")}:hover{background:var(--dsw-alias-interactive-bg-hover)}`,
				`${OPEN} ${c("newSessionContent")}{justify-content:flex-start;gap:8px}`,
				`${OPEN} ${c("newSessionLabel")}{font-weight:400}`,
				// The links (Plugins, Automation tasks, More) at the foot of the
				// sidebar, under the sessions, and always in view.
				`${OPEN} ${c("scrollArea")}{grid-template-rows:4px 0 0 1fr max-content;align-content:stretch}`,
				`${OPEN} ${c("panelList")}{grid-row:5;position:sticky;bottom:0;z-index:2;margin:0;padding:8px 0 4px;background:var(--dsw-specific-sidebar-fill);box-shadow:0 -1px 0 var(--vertex-look-rule)}`,
				// Every link's icon at one size, so the icons and the names line up.
				`${OPEN} ${c("panelGlyph")} svg{width:16px;height:16px}`,
				`${OPEN} ${c("regionArea")}{grid-row:4;min-height:0}`,
				// Selected rows: a faint tint, no accent.
				`${SIDEBAR} ${c("sessionRow")}${c("selected")},${SIDEBAR} ${c("panelEntryActive")} ${c("panelRow")}{background-color:var(--vertex-look-selected)}`,
				`${SIDEBAR} ${c("sectionLabel")}{font-size:12px;color:var(--dsw-alias-label-tertiary)}`,

				// ---------------------------------------------------------- pages
				// Serif titles: plugin and global pages, and the new-session headline.
				`html :is([data-global-panel] h1,[data-plugin-panel] h1,${c("pageTitle")},${c("titleGroup")}>span:first-child){font-family:var(--vertex-look-heading-font);font-weight:400;letter-spacing:-0.01em}`,
				`html :is([data-global-panel] h1,[data-plugin-panel] h1,${c("pageTitle")}){font-size:28px;line-height:36px}`,
				`html ${c("titleGroup")}>span:first-child{font-size:32px;line-height:40px}`,
				// From here on, `html` in front outranks dsh's rules of one class
				// (or one class and a state), whatever order the stylesheets load in.
				// Buttons: black and rounded for the main action, white with a
				// hairline for the others.
				`html ${c("button")}${c("primary")}{border-radius:8px}`,
				`html ${c("button")}${c("outline")}{background:var(--vertex-look-field);box-shadow:inset 0 0 0 1px var(--vertex-look-rule);border-color:transparent;border-radius:8px}`,
				`html ${c("button")}${c("outline")}:hover:not(:disabled){background:var(--dsw-alias-button-ghost-active-fill)}`,
				// Search fields: white with a hairline.
				`html ${c("wrap")}:has(>input[type="search"]),html ${c("searchField")}{background:var(--vertex-look-field);border-color:var(--vertex-look-rule);border-radius:8px}`,
				`html ${c("searchField")}>${c("wrap")}{background:transparent}`,
				// Filters as pills: no bar, the chosen one outlined.
				`html ${c("filterTabs")}{display:inline-flex;gap:2px;padding:2px;border-radius:10px;background:transparent}`,
				`html ${c("filterTab")}{border-radius:8px;height:28px;color:var(--dsw-alias-label-secondary)}`,
				`html ${c("filterTab")}:hover{background:transparent;color:var(--dsw-alias-label-primary)}`,
				`html ${c("filterTab")}[aria-pressed="true"],html ${c("filterTabActive")}{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);box-shadow:inset 0 0 0 1px var(--vertex-look-rule)}`,
				// Cards and lists: white with a hairline; icons in an outlined tile.
				`html ${c("recommendation")}{background:var(--dsw-alias-card-fill);box-shadow:inset 0 0 0 1px var(--vertex-look-rule);border-radius:12px}`,
				`html ${c("recommendation")}:hover:not(:disabled){background:var(--dsw-alias-card-fill-hover)}`,
				`html ${c("cardIcon")},html ${c("rowIcon")}{border-color:var(--vertex-look-rule);background:var(--vertex-look-field);border-radius:10px}`,

				// ---------------------------------------------------------- phone
				// Rows that ran off a phone screen fit it: the new-session chips
				// (environment, folder, workspace) wrap, the Plugins page tabs shrink
				// to the width and scroll sideways if they still do not fit.
				`@media (max-width:700px){html ${c("heroWorkspaceRow")}{flex-wrap:wrap;row-gap:6px;max-width:100%}html ${c("pageTabs")}{min-width:0;max-width:100%;overflow-x:auto;scrollbar-width:none}html ${c("pageTabList")}{width:max-content}}`,
				// Touch screens: sidebar rows are 44 px high and their buttons (unpin,
				// session actions) and the page's sidebar button 40 px, for a finger,
				// as in the Claude app. The sidebar's header buttons keep their size:
				// a long brand logo leaves them no room.
				`@media (pointer:coarse){${OPEN} :is(${c("panelRow")},${c("newSession")}),${SIDEBAR} ${c("sessionRow")}{min-height:44px}${SIDEBAR} ${c("panelUnpin")},${SIDEBAR} button[aria-label^="Session actions"],html ${c("controls")}>${c("iconButton")}{min-width:40px;min-height:40px}}`,

				// ---------------------------------------------------------- session
				// The session's tabs underline in ink, not in the accent color.
				`html [role="tablist"] [role="tab"][aria-selected="true"]{--dsw-alias-state-business-primary:var(--dsw-alias-label-primary)}`,
			].join("\n");
		}

		function install() {
			const style = document.createElement("style");
			style.dataset.vertexLook = "";
			style.textContent = css();
			// Before Settings > Brand's stylesheet, if it is already there.
			const brand = document.head.querySelector("style[data-vertex-brand]");
			document.head.insertBefore(style, brand);
			return () => style.remove();
		}

		function apply(ctx) {
			ctx.effect(() => install(), "vertex-look: stylesheet");
		}
		exports.apply = apply;
		exports.inject = [];
		exports.css = css;
		exports.TOKENS = TOKENS;
		return module.exports;
	}
});
