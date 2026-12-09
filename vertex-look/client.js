// vertex-look, Client half: the Vertex look of dsh's Web UI, after the desktop
// look of today's chat apps: a quiet warm-grey sidebar whose links (Plugins,
// Automation tasks, More) sit at its foot, a white page with a centred column,
// serif page titles, soft grey cards, grey pill filters and search fields, and
// black buttons. Light and dark.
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
				"--dsw-specific-sidebar-fill": "#f0eeed",
				"--dsw-specific-sidebar-nav-item-active": "#e3e1df",
				"--dsw-specific-sidebar-nav-item-active-accent": "#e3e1df",
				"--dsw-alias-interactive-bg-hover": "rgb(31 30 29 / 5%)",
				"--dsw-alias-interactive-bg-active": "rgb(31 30 29 / 9%)",
				"--dsw-alias-interactive-bg-hover-solid": "#f3f3f2",
				"--dsw-alias-bg-module-platform": "#f3f3f2",
				"--dsw-alias-bg-multi-select": "#f3f3f2",
				"--dsw-alias-card-fill": "#f7f7f6",
				"--dsw-alias-card-fill-hover": "#f0f0ef",
				"--dsw-alias-button-floating-hover": "#f3f3f2",
				"--dsw-alias-button-ghost-active-fill": "#ebebea",
				"--dsw-alias-button-primary-dimmed": "#ebebea",
				"--dsw-specific-bubble": "#ecf1ef",
				"--dsw-alias-markdown-code-block": "#f7f7f6",
				"--vertex-look-selected": "#e3e1df",
				"--vertex-look-field": "#f3f3f2",
				"--vertex-look-rule": "rgb(31 30 29 / 8%)",
			},
			dark: {
				"--dsw-alias-bg-base": "#1f1f1e",
				"--dsw-alias-bg-layer-1": "#262625",
				"--dsw-alias-bg-layer-2": "#2c2c2a",
				"--dsw-alias-bg-layer-3": "#343432",
				"--dsw-specific-sidebar-fill": "#181817",
				"--dsw-specific-sidebar-nav-item-active": "#2e2e2c",
				"--dsw-specific-sidebar-nav-item-active-accent": "#2e2e2c",
				"--dsw-alias-interactive-bg-hover": "rgb(255 255 255 / 6%)",
				"--dsw-alias-interactive-bg-active": "rgb(255 255 255 / 10%)",
				"--dsw-alias-interactive-bg-hover-solid": "#2a2a28",
				"--dsw-alias-bg-module-platform": "#2a2a28",
				"--dsw-alias-bg-multi-select": "#2a2a28",
				"--dsw-alias-card-fill": "#262625",
				"--dsw-alias-card-fill-hover": "#2c2c2a",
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
				"--vertex-look-selected": "#2e2e2c",
				"--vertex-look-field": "#2a2a28",
				"--vertex-look-rule": "rgb(255 255 255 / 8%)",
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
				// No rule between the sidebar and the page: the two fills meet.
				`html ${c("sidebarCol")}{border-right-color:transparent}`,
				// "New session" is a plain row with its icon, like the links under it.
				`${OPEN} ${c("newSession")}{justify-content:flex-start;background:transparent;border-color:transparent;height:34px;padding:0 9px;font-weight:400}`,
				`${OPEN} ${c("newSession")}:hover{background:var(--dsw-alias-interactive-bg-hover)}`,
				`${OPEN} ${c("newSessionContent")}{justify-content:flex-start;gap:8px}`,
				`${OPEN} ${c("newSessionLabel")}{font-weight:400}`,
				// The links (Plugins, Automation tasks, More) at the foot of the
				// sidebar, under the sessions, and always in view.
				`${OPEN} ${c("scrollArea")}{grid-template-rows:4px 0 0 1fr max-content;align-content:stretch}`,
				`${OPEN} ${c("panelList")}{grid-row:5;position:sticky;bottom:0;z-index:2;margin:0;padding:8px 0 4px;background:var(--dsw-specific-sidebar-fill);box-shadow:0 -1px 0 var(--vertex-look-rule)}`,
				`${OPEN} ${c("regionArea")}{grid-row:4;min-height:0}`,
				// Selected rows: one quiet grey, no accent.
				`${SIDEBAR} ${c("sessionRow")}${c("selected")},${SIDEBAR} ${c("panelEntryActive")} ${c("panelRow")}{background-color:var(--vertex-look-selected)}`,
				`${SIDEBAR} ${c("sectionLabel")}{font-size:12px;color:var(--dsw-alias-label-tertiary)}`,

				// ---------------------------------------------------------- pages
				// Serif titles: plugin and global pages, and the new-session headline.
				`html :is([data-global-panel] h1,[data-plugin-panel] h1,${c("pageTitle")},${c("titleGroup")}>span:first-child){font-family:var(--vertex-look-heading-font);font-weight:400;letter-spacing:-0.01em}`,
				`html :is([data-global-panel] h1,[data-plugin-panel] h1,${c("pageTitle")}){font-size:28px;line-height:36px}`,
				`html ${c("titleGroup")}>span:first-child{font-size:32px;line-height:40px}`,
				// From here on, `html` in front outranks dsh's rules of one class
				// (or one class and a state), whatever order the stylesheets load in.
				// Buttons: black and rounded for the main action, grey without an
				// outline for the others.
				`html ${c("button")}${c("primary")}{border-radius:8px}`,
				`html ${c("button")}${c("outline")}{background:var(--vertex-look-field);box-shadow:none;border-color:transparent;border-radius:8px}`,
				`html ${c("button")}${c("outline")}:hover:not(:disabled){background:var(--dsw-alias-button-ghost-active-fill)}`,
				// Search fields: a grey well without an outline.
				`html ${c("wrap")}:has(>input[type="search"]),html ${c("searchField")}{background:var(--vertex-look-field);border-color:transparent;border-radius:8px}`,
				`html ${c("searchField")}>${c("wrap")}{background:transparent}`,
				// Filters as pills: a grey bar, the chosen one white.
				`html ${c("filterTabs")}{display:inline-flex;gap:2px;padding:2px;border-radius:10px;background:var(--vertex-look-field)}`,
				`html ${c("filterTab")}{border-radius:8px;height:28px;color:var(--dsw-alias-label-secondary)}`,
				`html ${c("filterTab")}:hover{background:transparent;color:var(--dsw-alias-label-primary)}`,
				`html ${c("filterTab")}[aria-pressed="true"],html ${c("filterTabActive")}{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);box-shadow:0 1px 2px rgb(0 0 0 / 10%)}`,
				// Cards and lists: a soft grey fill, no outline; icons in a grey tile.
				`html ${c("recommendation")}{background:var(--dsw-alias-card-fill);border-radius:12px}`,
				`html ${c("recommendation")}:hover:not(:disabled){background:var(--dsw-alias-card-fill-hover)}`,
				`html ${c("cardIcon")},html ${c("rowIcon")}{border-color:transparent;background:var(--vertex-look-field);border-radius:10px}`,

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
