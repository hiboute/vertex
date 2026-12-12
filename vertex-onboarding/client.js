// vertex-onboarding, Client half: the "Choose your plugins" window.
//
// The first time a person opens Vertex (the `done` field of this bundle's row, read and written
// through dsh's Settings, is not set), a full-screen window over dsh's shell (`shell.overlay`)
// lists the plugins of the deployment's default plugin indexes (GET
// /api/vertex-onboarding/state, kept to the ones the person's Discover lists), grouped by plugin:
// the bundles of one plugin share the keyword `vertex-plugin:<id>` and one checkbox installs them
// all. Nothing is ticked. Install selected installs each bundle with the person's own dsh
// (`remote.pluginManager.installBundle`, the same call as Discover's Install), one after the
// other, dependencies first, and shows each plugin's progress and error. Then, when the Coder dev
// box was picked, a step asks for the Coder address and the person's token
// (POST /api/vertex-onboarding/coder). Skip, or the end of the install, sets `done`. Settings,
// "Plugins setup", opens the window again.
//
// Without the custom plugin indexes bundle (no `remote.pluginMarket`) this plugin does not start,
// and nothing shows. The grouping, dependency and ordering rules are pure functions (`logic`
// below), unit-tested in test.mjs.
window.__ModuleLoader__.load({
	id: "@local/vertex-onboarding",
	factory: (require) => {
		// ------------------------------------------------------------ pure logic
		const KEYWORD = "vertex-plugin:";
		/** What a plugin needs, by plugin id: the starter set's two dependencies. */
		const DEPENDS = Object.freeze({ artifacts: ["projects"], coder: ["runners"] });
		/** Names of the plugins with several bundles, whose own titles name a part. */
		const GROUP_TITLES = Object.freeze({
			projects: { en: "Projects", fr: "Projets" },
			runners: { en: "Runners & environments", fr: "Runners et environnements" },
		});
		/** The plugin a bundle belongs to: its `vertex-plugin:<id>` keyword, else its package name. */
		function pluginIdOf(entry) {
			const keywords = entry?.metadata?.keywords ?? [];
			const found = keywords.find((k) => typeof k === "string" && k.startsWith(KEYWORD) && k.length > KEYWORD.length);
			return found ? found.slice(KEYWORD.length) : String(entry?.name ?? "");
		}
		const isInstalled = (entry) => (entry?.installation?.status ?? "not-installed") !== "not-installed";
		/**
		 * Index entries grouped by plugin, in index order. `text` resolves a LocalizedText, `language`
		 * picks a GROUP_TITLES name. Each group: {id, title, entries, labels, installed: 'all' | 'some' |
		 * 'none', needs: plugin ids}.
		 */
		function groupEntries(entries, text = (v) => (typeof v === "string" ? v : v?.en ?? ""), language = "en") {
			const groups = new Map();
			for (const entry of entries) {
				const id = pluginIdOf(entry);
				if (!id) continue;
				if (!groups.has(id)) groups.set(id, { id, entries: [] });
				groups.get(id).entries.push(entry);
			}
			return [...groups.values()].map((group) => {
				const titles = group.entries.map((e) => text(e.title) || e.name);
				const named = GROUP_TITLES[group.id];
				let title;
				if (named) title = named[language] ?? named.en;
				else if (group.entries.length === 1) title = titles[0];
				else {
					const prefix = titles.map((t) => (t.includes(":") ? t.slice(0, t.indexOf(":")).trim() : null));
					title = prefix.every((p) => p && p === prefix[0]) ? prefix[0] : titles.join(" + ");
				}
				const installedCount = group.entries.filter(isInstalled).length;
				const labels = [...new Set(group.entries.flatMap((e) => e?.metadata?.labels ?? []))];
				return {
					...group,
					title,
					labels,
					installed: installedCount === 0 ? "none" : installedCount === group.entries.length ? "all" : "some",
					needs: [...(DEPENDS[group.id] ?? [])],
				};
			});
		}
		/**
		 * The plugins a selection still needs: for each selected plugin, its dependencies that are
		 * neither selected nor installed. [{id, missing: [plugin ids]}], only plugins missing one.
		 */
		function missingDependencies(selected, groups) {
			const byId = new Map(groups.map((g) => [g.id, g]));
			const chosen = new Set(selected);
			const out = [];
			for (const id of chosen) {
				const group = byId.get(id);
				if (!group) continue;
				const missing = group.needs.filter((dep) => !chosen.has(dep) && byId.get(dep)?.installed !== "all");
				if (missing.length) out.push({ id, missing });
			}
			return out;
		}
		/** The selection with every missing dependency of `id` added (and theirs). */
		function withDependencies(selected, id, groups) {
			const byId = new Map(groups.map((g) => [g.id, g]));
			const out = new Set(selected);
			const add = (plugin, seen = new Set()) => {
				if (seen.has(plugin)) return;
				seen.add(plugin);
				out.add(plugin);
				for (const dep of byId.get(plugin)?.needs ?? []) if (byId.has(dep) && byId.get(dep).installed !== "all") add(dep, seen);
			};
			add(id);
			return [...out].filter((p) => byId.has(p));
		}
		/** Selected plugin ids in install order: a dependency before the plugin that needs it, else index order. */
		function installOrder(selected, groups) {
			const position = new Map(groups.map((g, i) => [g.id, i]));
			const byId = new Map(groups.map((g) => [g.id, g]));
			const chosen = [...new Set(selected)].filter((id) => byId.has(id)).sort((a, b) => position.get(a) - position.get(b));
			const out = [];
			const visit = (id, path = new Set()) => {
				if (out.includes(id) || path.has(id)) return;
				path.add(id);
				for (const dep of byId.get(id).needs) if (chosen.includes(dep)) visit(dep, path);
				out.push(id);
			};
			for (const id of chosen) visit(id);
			return out;
		}
		/**
		 * What installing one plugin runs: one step per bundle not installed yet, with the spec of its
		 * default version (`expected` pins the package and version, as Discover does). A bundle with
		 * no compatible version is a step with `problem: 'incompatible'`.
		 */
		function installSteps(group) {
			return group.entries.filter((e) => !isInstalled(e)).map((entry) => {
				const version = entry.versions?.find((v) => v.version === entry.defaultVersion);
				if (!version?.install?.spec) return { name: entry.name, problem: "incompatible" };
				return {
					name: entry.name,
					version: version.version,
					spec: version.install.spec,
					options: {
						enabled: true,
						...(version.install.registry ? { registry: version.install.registry } : {}),
						expected: { name: entry.name, version: version.version },
					},
				};
			});
		}
		/** Coder's page for personal tokens, from its address. */
		function coderTokensUrl(address) {
			const value = String(address ?? "").trim().replace(/\/+$/, "");
			return /^https?:\/\/\S+$/.test(value) ? `${value}/settings/tokens` : null;
		}
		// A non-advancing cursor or an unfinished scan must never yield a partial catalog.
		function nextIndexOffset(page, offset, pageCount, message = "Incomplete plugin index") {
			if (!Array.isArray(page?.entries)) throw new Error(message);
			const next = page.nextOffset;
			if (next == null) return null;
			if (!Number.isSafeInteger(next) || next <= offset || pageCount >= 100) throw new Error(message);
			return next;
		}
		const logic = { nextIndexOffset, pluginIdOf, groupEntries, missingDependencies, withDependencies, installOrder, installSteps, coderTokensUrl, DEPENDS };

		// ------------------------------------------------------------ texts
		const NS = "vertexOnboarding";
		const en = {
			incompleteIndex: "The plugin index returned an incomplete list.",
			title: "Choose your plugins",
			intro: "Vertex starts with the essentials. Plugins add more to it: tick the ones you want and Vertex installs them for you. Nothing is installed unless you pick it.",
			loading: "Loading the plugins…",
			loadFailed: "The list of plugins could not be read: {reason}",
			empty: "No default plugin index is listed in Plugins, Discover, so there is nothing to choose here. You can add an index there.",
			retry: "Try again",
			installedTag: "Installed",
			partlyTag: "Partly installed",
			includes: "Includes:",
			needs: "Needs {names}.",
			dependencyFailed: "Could not install {name}, which this plugin needs.",
			needsMissing: "Needs {names}, which is not ticked.",
			add: "Add {name}",
			selectedCount: "{count} selected",
			install: "Install selected",
			skip: "Skip",
			close: "Close",
			waiting: "Waiting",
			installing: "Installing…",
			installedNow: "Installed",
			restartNeeded: "Installed; it loads the next time your Vertex starts",
			alreadyInstalled: "Already installed",
			failed: "Not installed: {reason}",
			incompatible: "no version of it fits this Vertex",
			unknownError: "the installation stopped without saying why",
			installingTitle: "Installing your plugins",
			doneTitle: "You are all set",
			doneInstalled: "Reload the page to see everything your new plugins add.",
			doneRestart: "Some plugins load only after your Vertex restarts.",
			doneFailed: "Some plugins were not installed. Try again from Settings, Plugins setup, or install them from Plugins, Discover.",
			doneNothing: "Nothing was installed.",
			reopen: "You can open this window again any time from Settings, Plugins setup.",
			reload: "Reload the page",
			next: "Continue",
			coderTitle: "Connect the Coder dev box",
			coderIntro: "The Coder dev box works in workspaces of your own Coder account. Enter the Coder address and a token of yours; Vertex saves them in the plugin's settings.",
			coderAddress: "Coder address",
			coderToken: "Your Coder token",
			coderTokenLink: "Create a token in Coder",
			coderTokenKept: "A token is already saved. Enter a new one to replace it.",
			coderAdmin: "An admin must first push the Coder templates of the plugin repository (plugins/coder/templates) to this Coder.",
			coderSave: "Save",
			coderSaving: "Saving…",
			coderLater: "Later",
			coderSaved: "Saved. The Coder dev box is in the environment picker of new sessions.",
			coderUnavailable: "The Coder dev box plugin is not running yet. Reload the page, then open this window again from Settings to enter its settings.",
			settingsNav: "Plugins setup",
			settingsTitle: "Choose your plugins",
			settingsText: "Open the window that lists the plugins of the default plugin index and installs the ones you tick. Every plugin can also be installed or removed in Plugins.",
			settingsOpen: "Choose plugins",
			settingsDone: "You went through it already.",
		};
		const fr = {
			incompleteIndex: "L’index des plugins a renvoyé une liste incomplète.",
			title: "Choisissez vos plugins",
			intro: "Vertex démarre avec l'essentiel. Les plugins y ajoutent davantage : cochez ceux que vous voulez et Vertex les installe pour vous. Rien n'est installé sans votre choix.",
			loading: "Chargement des plugins…",
			loadFailed: "La liste des plugins n'a pas pu être lue : {reason}",
			empty: "Aucun index de plugins par défaut n'est listé dans Plugins, Découvrir : il n'y a rien à choisir ici. Vous pouvez y ajouter un index.",
			retry: "Réessayer",
			installedTag: "Installé",
			partlyTag: "Installé en partie",
			includes: "Comprend :",
			dependencyFailed: "L’installation de {name}, nécessaire à ce plugin, a échoué.",
			needs: "Nécessite {names}.",
			needsMissing: "Nécessite {names}, qui n'est pas coché.",
			add: "Ajouter {name}",
			selectedCount: "{count} sélectionné(s)",
			install: "Installer la sélection",
			skip: "Passer",
			close: "Fermer",
			waiting: "En attente",
			installing: "Installation…",
			installedNow: "Installé",
			restartNeeded: "Installé ; il se charge au prochain démarrage de votre Vertex",
			alreadyInstalled: "Déjà installé",
			failed: "Non installé : {reason}",
			incompatible: "aucune de ses versions ne convient à ce Vertex",
			unknownError: "l'installation s'est arrêtée sans dire pourquoi",
			installingTitle: "Installation de vos plugins",
			doneTitle: "C'est prêt",
			doneInstalled: "Rechargez la page pour voir tout ce qu'apportent vos nouveaux plugins.",
			doneRestart: "Certains plugins ne se chargent qu'après le redémarrage de votre Vertex.",
			doneFailed: "Certains plugins n'ont pas été installés. Réessayez depuis Réglages, Configuration des plugins, ou installez-les depuis Plugins, Découvrir.",
			doneNothing: "Rien n'a été installé.",
			reopen: "Vous pouvez rouvrir cette fenêtre à tout moment depuis Réglages, Configuration des plugins.",
			reload: "Recharger la page",
			next: "Continuer",
			coderTitle: "Connecter la dev box Coder",
			coderIntro: "La dev box Coder travaille dans des espaces de votre propre compte Coder. Saisissez l'adresse de Coder et un jeton à vous ; Vertex les enregistre dans les réglages du plugin.",
			coderAddress: "Adresse de Coder",
			coderToken: "Votre jeton Coder",
			coderTokenLink: "Créer un jeton dans Coder",
			coderTokenKept: "Un jeton est déjà enregistré. Saisissez-en un nouveau pour le remplacer.",
			coderAdmin: "Un admin doit d'abord envoyer à ce Coder les modèles Coder du dépôt des plugins (plugins/coder/templates).",
			coderSave: "Enregistrer",
			coderSaving: "Enregistrement…",
			coderLater: "Plus tard",
			coderSaved: "Enregistré. La dev box Coder figure dans le choix d'environnement des nouvelles sessions.",
			coderUnavailable: "Le plugin dev box Coder ne tourne pas encore. Rechargez la page, puis rouvrez cette fenêtre depuis Réglages pour saisir ses réglages.",
			settingsNav: "Configuration des plugins",
			settingsTitle: "Choisissez vos plugins",
			settingsText: "Ouvre la fenêtre qui liste les plugins de l'index par défaut et installe ceux que vous cochez. Chaque plugin peut aussi être installé ou retiré dans Plugins.",
			settingsOpen: "Choisir des plugins",
			settingsDone: "Vous l'avez déjà parcourue.",
		};

		// ------------------------------------------------------------ view
		const React = require("react");
		const h = React.createElement;
		const { useState, useEffect, useSyncExternalStore } = React;

		/** A tiny external store: the window's whole state. */
		function createStore(initial) {
			let state = initial;
			const listeners = new Set();
			return {
				get: () => state,
				set(patch) {
					state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
					for (const l of listeners) l();
				},
				subscribe(l) {
					listeners.add(l);
					return () => listeners.delete(l);
				},
			};
		}
		const useStore = (store) => useSyncExternalStore(store.subscribe, store.get, store.get);

		const C = {
			label: "var(--dsw-alias-label-primary, currentColor)",
			secondary: "var(--dsw-alias-label-secondary, currentColor)",
			tertiary: "var(--dsw-alias-label-tertiary, currentColor)",
			border: "var(--dsw-alias-border-l2, rgba(127,127,127,.25))",
			card: "var(--dsw-alias-bg-layer-1, transparent)",
			base: "var(--dsw-alias-bg-base, Canvas)",
			hover: "var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.08))",
			brand: "var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary, #4d6bfe))",
			error: "var(--dsw-alias-state-error-primary, #d93026)",
			success: "var(--dsw-alias-state-success-primary, #1a7f37)",
			warn: "var(--dsw-alias-state-warn-primary, #b26a00)",
			primaryFill: "var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary, #4d6bfe))",
			primaryText: "var(--dsw-alias-label-primary-foreground, #fff)",
		};
		const button = (variant, extra = {}) => ({
			font: "inherit",
			fontSize: 14,
			lineHeight: "20px",
			fontWeight: 500,
			padding: "6px 14px",
			borderRadius: "var(--dsw-radius-md, 8px)",
			cursor: "pointer",
			border: variant === "primary" ? "1px solid transparent" : `1px solid ${C.border}`,
			background: variant === "primary" ? C.primaryFill : "transparent",
			color: variant === "primary" ? C.primaryText : C.label,
			...extra,
		});
		const linkButton = {
			font: "inherit",
			fontSize: 13,
			padding: 0,
			border: 0,
			background: "none",
			color: C.brand,
			cursor: "pointer",
			textDecoration: "underline",
		};

		function Icon({ group, text }) {
			const src = group.entries.map((e) => e.icon).find((i) => typeof i === "string" && i);
			const frame = {
				width: 40,
				height: 40,
				flex: "0 0 40px",
				borderRadius: "var(--dsw-radius-lg, 10px)",
				border: `1px solid ${C.border}`,
				display: "flex",
				alignItems: "center",
				justifyContent: "center",
				overflow: "hidden",
				background: C.base,
			};
			// Index icons are drawn for a light tile (dark strokes): the tile stays light in the dark theme too.
			if (src) return h("span", { style: { ...frame, background: "#f7f7f8" }, "aria-hidden": true }, h("img", { src, alt: "", width: 28, height: 28, style: { objectFit: "contain" } }));
			return h("span", { style: { ...frame, fontWeight: 600, fontSize: 16, color: C.secondary }, "aria-hidden": true }, (group.title || "?").slice(0, 1).toUpperCase());
		}

		function Tag({ children, tone }) {
			return h(
				"span",
				{
					style: {
						display: "inline-flex",
						alignItems: "center",
						fontSize: 12,
						lineHeight: "18px",
						padding: "0 8px",
						borderRadius: 999,
						border: `1px solid ${C.border}`,
						color: tone === "success" ? C.success : C.secondary,
						whiteSpace: "nowrap",
					},
				},
				children,
			);
		}

		const STATUS_TONE = { waiting: C.tertiary, installing: C.brand, done: C.success, restart: C.warn, already: C.secondary, failed: C.error };

		function PluginRow({ group, state, actions, t, text }) {
			const { phase, selected, progress, labels, groups } = state;
			const checked = selected.includes(group.id);
			const installedAll = group.installed === "all";
			const choosing = phase === "choose";
			const missing = choosing && checked ? missingDependencies(selected, groups).find((m) => m.id === group.id)?.missing ?? [] : [];
			const nameOf = (id) => groups.find((g) => g.id === id)?.title ?? id;
			const description = group.entries.length === 1 ? text(group.entries[0].description) : null;
			const run = progress[group.id];
			const id = `vertex-onboarding-${group.id}`;
			return h(
				"li",
				{
					"data-plugin": group.id,
					style: {
						display: "flex",
						gap: 12,
						padding: "12px 14px",
						borderRadius: "var(--dsw-radius-xl, 12px)",
						border: `1px solid ${checked && choosing ? C.brand : C.border}`,
						background: C.card,
						listStyle: "none",
					},
				},
				choosing
					? h("input", {
							type: "checkbox",
							id,
							checked: checked || installedAll,
							disabled: installedAll,
							onChange: () => actions.toggle(group.id),
							style: { marginTop: 12, width: 16, height: 16, flex: "0 0 16px", accentColor: C.brand, cursor: installedAll ? "default" : "pointer" },
						})
					: null,
				h(Icon, { group, text }),
				h(
					"div",
					{ style: { minWidth: 0, flex: 1, display: "flex", flexDirection: "column", gap: 4 } },
					h(
						"div",
						{ style: { display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6 } },
						h("label", { htmlFor: choosing ? id : undefined, style: { fontSize: 14, lineHeight: "20px", fontWeight: 600, color: C.label, cursor: choosing && !installedAll ? "pointer" : "default" } }, group.title),
						group.installed === "all" ? h(Tag, { tone: "success" }, t("installedTag")) : group.installed === "some" ? h(Tag, null, t("partlyTag")) : null,
						...group.labels.map((id) => h(Tag, { key: id }, labels[id] ? text(labels[id]) : id)),
					),
					description ? h("p", { style: { margin: 0, fontSize: 13, lineHeight: "20px", color: C.secondary } }, description) : null,
					group.entries.length > 1
						? h(
								"div",
								{ style: { fontSize: 13, lineHeight: "20px", color: C.secondary } },
								h("span", null, t("includes")),
								h(
									"ul",
									{ style: { margin: "2px 0 0", paddingLeft: 18 } },
									...group.entries.map((e) =>
										h(
											"li",
											{ key: e.name, style: { margin: "2px 0" } },
											h("span", { style: { color: C.label, fontWeight: 500 } }, text(e.title) || e.name),
											isInstalled(e) ? h("span", { style: { color: C.success } }, ` (${t("installedTag")})`) : null,
											text(e.description) ? h("span", null, ` · ${text(e.description)}`) : null,
										),
									),
								),
							)
						: null,
					group.needs.length && choosing && !missing.length
						? h("p", { style: { margin: 0, fontSize: 12, lineHeight: "18px", color: C.tertiary } }, t("needs", { names: group.needs.map(nameOf).join(", ") }))
						: null,
					missing.length
						? h(
								"p",
								{ role: "note", style: { margin: 0, fontSize: 13, lineHeight: "20px", color: C.warn, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" } },
								h("span", null, t("needsMissing", { names: missing.map(nameOf).join(", ") })),
								h("button", { type: "button", style: linkButton, onClick: () => actions.addDependencies(group.id) }, t("add", { name: missing.map(nameOf).join(", ") })),
							)
						: null,
					run
						? h(
								"p",
								{ role: "status", "data-status": run.status, style: { margin: 0, fontSize: 13, lineHeight: "20px", color: STATUS_TONE[run.status] ?? C.secondary } },
								run.status === "waiting"
									? t("waiting")
									: run.status === "installing"
										? `${t("installing")}${run.detail ? ` ${run.detail}` : ""}`
										: run.status === "done"
											? t("installedNow")
											: run.status === "restart"
												? t("restartNeeded")
												: run.status === "already"
													? t("alreadyInstalled")
													: t("failed", { reason: run.reason }),
							)
						: null,
				),
			);
		}

		function Panel({ children, wide }) {
			return h(
				"div",
				{
					style: {
						width: "100%",
						maxWidth: wide ? 760 : 560,
						margin: "0 auto",
						padding: "48px 24px 32px",
						boxSizing: "border-box",
						display: "flex",
						flexDirection: "column",
						gap: 16,
					},
				},
				children,
			);
		}
		const heading = (text) => h("h1", { style: { margin: 0, fontSize: 24, lineHeight: "32px", fontWeight: 600, color: C.label } }, text);
		const para = (text, extra = {}) => h("p", { style: { margin: 0, fontSize: 14, lineHeight: "22px", color: C.secondary, ...extra } }, text);
		const footer = (...children) =>
			h(
				"div",
				{
					style: {
						position: "sticky",
						bottom: 0,
						display: "flex",
						alignItems: "center",
						justifyContent: "flex-end",
						gap: 8,
						padding: "12px 0",
						background: C.base,
						borderTop: `1px solid ${C.border}`,
					},
				},
				...children,
			);

		function CoderStep({ state, actions, t }) {
			const coder = state.coder;
			const [address, setAddress] = useState(coder.url || coder.suggestedUrl || "");
			const [token, setToken] = useState("");
			const tokens = coderTokensUrl(address);
			const field = {
				font: "inherit",
				fontSize: 14,
				padding: "8px 10px",
				borderRadius: "var(--dsw-radius-md, 8px)",
				border: `1px solid ${C.border}`,
				background: C.card,
				color: C.label,
				width: "100%",
				boxSizing: "border-box",
			};
			const lbl = (text, forId) => h("label", { htmlFor: forId, style: { fontSize: 13, fontWeight: 500, color: C.label } }, text);
			return h(
				Panel,
				null,
				heading(t("coderTitle")),
				para(t("coderIntro")),
				!coder.available ? h("p", { role: "alert", style: { margin: 0, fontSize: 13, color: C.warn } }, t("coderUnavailable")) : null,
				h(
					"form",
					{
						style: { display: "flex", flexDirection: "column", gap: 12 },
						onSubmit: (e) => {
							e.preventDefault();
							actions.saveCoder(address, token);
						},
					},
					h("div", { style: { display: "flex", flexDirection: "column", gap: 6 } }, lbl(t("coderAddress"), "vertex-coder-url"), h("input", { id: "vertex-coder-url", type: "url", value: address, placeholder: "https://coder.example.com", autoComplete: "off", onChange: (e) => setAddress(e.target.value), style: field })),
					h(
						"div",
						{ style: { display: "flex", flexDirection: "column", gap: 6 } },
						lbl(t("coderToken"), "vertex-coder-token"),
						h("input", { id: "vertex-coder-token", type: "password", value: token, autoComplete: "new-password", spellCheck: false, onChange: (e) => setToken(e.target.value), style: field }),
						h(
							"div",
							{ style: { display: "flex", flexWrap: "wrap", gap: 12, fontSize: 13 } },
							tokens ? h("a", { href: tokens, target: "_blank", rel: "noopener noreferrer", style: { color: C.brand } }, t("coderTokenLink")) : null,
							coder.tokenSet ? h("span", { style: { color: C.tertiary } }, t("coderTokenKept")) : null,
						),
					),
					para(t("coderAdmin"), { fontSize: 13, color: C.tertiary }),
					state.coderError ? h("p", { role: "alert", style: { margin: 0, fontSize: 13, color: C.error } }, state.coderError) : null,
					state.coderSaved ? h("p", { role: "status", style: { margin: 0, fontSize: 13, color: C.success } }, t("coderSaved")) : null,
					footer(
						h("button", { type: "button", style: button("secondary"), onClick: actions.coderLater }, state.coderSaved ? t("next") : t("coderLater")),
						state.coderSaved ? null : h("button", { type: "submit", disabled: state.coderSaving || !coder.available, style: button("primary", { opacity: state.coderSaving || !coder.available ? 0.6 : 1 }) }, state.coderSaving ? t("coderSaving") : t("coderSave")),
					),
				),
			);
		}

		function Window({ store, actions, t, text }) {
			const state = useStore(store);
			useEffect(() => {
				if (!state.open) return undefined;
				const onKey = (e) => {
					if (e.key === "Escape" && state.phase === "choose") actions.skip();
				};
				window.addEventListener("keydown", onKey);
				return () => window.removeEventListener("keydown", onKey);
			}, [state.open, state.phase]);
			if (!state.open) return null;
			let body;
			if (state.phase === "loading") body = h(Panel, null, heading(t("title")), para(t("loading"), { role: "status" }));
			else if (state.phase === "error")
				body = h(Panel, null, heading(t("title")), h("p", { role: "alert", style: { margin: 0, color: C.error, fontSize: 14 } }, t("loadFailed", { reason: state.error })), footer(h("button", { type: "button", style: button("secondary"), onClick: actions.skip }, t("close")), h("button", { type: "button", style: button("primary"), onClick: actions.reload }, t("retry"))));
			else if (state.phase === "empty") body = h(Panel, null, heading(t("title")), para(t("empty")), footer(h("button", { type: "button", style: button("primary"), onClick: actions.skip }, t("close"))));
			else if (state.phase === "coder") body = h(CoderStep, { state, actions, t });
			else if (state.phase === "done") {
				const runs = Object.values(state.progress);
				const installed = runs.some((r) => r.status === "done" || r.status === "restart");
				const restart = runs.some((r) => r.status === "restart");
				const failed = runs.some((r) => r.status === "failed");
				body = h(
					Panel,
					{ wide: true },
					heading(t("doneTitle")),
					installed ? para(t("doneInstalled")) : null,
					restart ? para(t("doneRestart"), { color: C.warn }) : null,
					failed ? para(t("doneFailed"), { color: C.error }) : null,
					!installed && !failed ? para(t("doneNothing")) : null,
					h("ul", { style: { margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 } }, ...state.order.map((id) => h(PluginRow, { key: id, group: state.groups.find((g) => g.id === id), state, actions, t, text }))),
					para(t("reopen"), { fontSize: 13, color: C.tertiary }),
					footer(h("button", { type: "button", style: button(installed ? "secondary" : "primary"), onClick: actions.close }, t("close")), installed ? h("button", { type: "button", style: button("primary"), onClick: () => location.reload() }, t("reload")) : null),
				);
			} else {
				const installing = state.phase === "installing";
				const shown = installing ? state.order.map((id) => state.groups.find((g) => g.id === id)) : state.groups;
				const count = state.selected.length;
				body = h(
					Panel,
					{ wide: true },
					heading(installing ? t("installingTitle") : t("title")),
					installing ? null : para(t("intro")),
					h("ul", { style: { margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 } }, ...shown.map((group) => h(PluginRow, { key: group.id, group, state, actions, t, text }))),
					installing
						? null
						: footer(
								h("span", { style: { marginRight: "auto", fontSize: 13, color: C.tertiary } }, count ? t("selectedCount", { count }) : ""),
								h("button", { type: "button", style: button("secondary"), onClick: actions.skip }, t("skip")),
								h("button", { type: "button", disabled: !count, onClick: actions.install, style: button("primary", { opacity: count ? 1 : 0.5, cursor: count ? "pointer" : "default" }) }, t("install")),
							),
				);
			}
			return h(
				"div",
				{
					role: "dialog",
					"aria-modal": true,
					"aria-label": t("title"),
					"data-vertex-onboarding": state.phase,
					style: {
						position: "fixed",
						inset: 0,
						zIndex: 900,
						pointerEvents: "auto",
						overflow: "auto",
						background: C.base,
						color: C.label,
						fontFamily: "inherit",
					},
				},
				body,
			);
		}

		function SettingsRow({ store, actions, t, done, close }) {
			const state = useStore(store);
			const isDone = useSyncExternalStore(done.subscribe, done.get, done.get);
			return h(
				"div",
				{ style: { display: "flex", flexDirection: "column", gap: 12, maxWidth: 640 } },
				h("h2", { style: { margin: 0, fontSize: 18, lineHeight: "26px", fontWeight: 600, color: C.label } }, t("settingsTitle")),
				para(t("settingsText")),
				isDone ? para(t("settingsDone"), { fontSize: 13, color: C.tertiary }) : null,
				h("div", null, h("button", { type: "button", style: button("primary"), disabled: state.open, onClick: () => { if (typeof close === "function") close(); actions.open(); } }, t("settingsOpen"))),
			);
		}

		// ------------------------------------------------------------ plugin
		async function api(path, body) {
			const response = await fetch(`/api/vertex-onboarding/${path}`, {
				method: body ? "POST" : "GET",
				credentials: "same-origin",
				cache: "no-store",
				headers: body ? { "content-type": "application/json", "x-harness": "1" } : undefined,
				body: body ? JSON.stringify(body) : undefined,
			});
			let result = {};
			try {
				result = await response.json();
			} catch {
				/* an answer without JSON: the status says it */
			}
			if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`);
			return result;
		}
		const failure = (answer) => answer?.error?.message ?? answer?.error?.code ?? String(answer?.error ?? "");

		function apply(ctx) {
			ctx.effect(() => ctx.locale.register(NS, "en", en), "vertex-onboarding: English");
			ctx.effect(() => ctx.locale.register(NS, "fr", fr), "vertex-onboarding: French");
			const t = ctx.locale.bind(NS);
			const text = (value) => (value === undefined || value === null ? "" : ctx.locale.resolveText(value));
			const language = () => (String(ctx.locale.getSnapshot?.().active ?? "en").startsWith("fr") ? "fr" : "en");
			const store = createStore({ open: false, phase: "idle", groups: [], selected: [], progress: {}, order: [], labels: {}, error: "", coder: null, coderError: "", coderSaving: false, coderSaved: false });
			const form = ctx.configForms.get("vertex-onboarding");
			// `done` as Settings has it: the window opens by itself only while it is false.
			const done = {
				get: () => form.getSnapshot().value?.done === true,
				subscribe: (l) => form.subscribe(l),
			};
			// Installing a plugin reloads dsh's configuration, which can refuse a write made meanwhile:
			// the flag is written again at the end of the flow and on Close, and retried once.
			const markDone = async () => {
				for (let attempt = 0; attempt < 2; attempt++) {
					if (disposed || form.getSnapshot().value?.done === true) return;
					try {
						if (await form.set("done", true)) return;
					} catch (error) {
						console.warn("vertex-onboarding: the done flag was not saved", error);
					}
					await new Promise((resolve) => setTimeout(resolve, 1500));
				}
			};
			let disposed = false;
			ctx.effect(() => () => { disposed = true; }, "vertex-onboarding: lifetime");

			async function loadEntries() {
				const state = await api("state");
				const listed = await ctx.remote.pluginMarket.listIndexes();
				if (!listed.ok) throw new Error(failure(listed));
				const configured = new Set(listed.value.map((i) => i.url));
				const urls = (state.indexes ?? []).filter((url) => configured.has(url));
				const entries = [];
				const labels = {};
				const seen = new Set();
				for (const url of urls) {
					let offset = 0;
					for (let pageCount = 1; ; pageCount++) {
						if (disposed) return;
						const page = await ctx.remote.pluginMarket.search(url, { sort: { kind: "index" }, offset, limit: 100 });
						if (!page.ok) throw new Error(failure(page));
						offset = nextIndexOffset(page.value, offset, pageCount, t("incompleteIndex"));
						for (const [id, label] of Object.entries(page.value.metadata?.labels ?? {})) if (!labels[id]) labels[id] = label.title ?? id;
						for (const entry of page.value.entries) if (!seen.has(entry.name)) { seen.add(entry.name); entries.push(entry); }
						if (offset === null) break;
					}
				}
				return { entries, labels, coder: state.coder ?? null };
			}

			async function open(auto = false) {
				const state = store.get();
				if (state.phase === "loading") {
					if (!auto) store.set({ open: true });
					return;
				}
				if (state.phase !== "idle" && state.phase !== "error") return;
				store.set({ open: !auto, phase: "loading", selected: [], progress: {}, order: [], error: "", coderError: "", coderSaved: false });
				try {
					const catalog = await loadEntries();
					if (disposed) return;
					const { entries, labels, coder } = catalog;
					const groups = groupEntries(entries, text, language());
					if (!store.get().open && (!groups.length || groups.every((g) => g.installed === "all"))) {
						store.set({ open: false, phase: "idle" });
						return;
					}
					store.set({ open: true, phase: groups.length ? "choose" : "empty", groups, labels, coder });
				} catch (error) {
					if (disposed) return;
					if (!store.get().open) store.set({ open: false, phase: "idle" });
					else store.set({ open: true, phase: "error", error: error.message });
				}
			}

			async function installOne(group) {
				const setRun = (run) => store.set((s) => ({ progress: { ...s.progress, [group.id]: run } }));
				const failed = group.needs.find((id) => store.get().progress[id]?.status === "failed");
				if (failed) {
					const name = store.get().groups.find((g) => g.id === failed)?.title ?? failed;
					return setRun({ status: "failed", reason: t("dependencyFailed", { name }) });
				}
				const steps = installSteps(group);
				if (!steps.length) return setRun({ status: "already" });
				let restart = false;
				for (const [i, step] of steps.entries()) {
					if (step.problem) return setRun({ status: "failed", reason: t("incompatible") });
					setRun({ status: "installing", detail: steps.length > 1 ? `${i + 1}/${steps.length}` : "" });
					let answer;
					try {
						answer = await ctx.remote.pluginManager.installBundle(step.spec, step.options);
					} catch (error) {
						return setRun({ status: "failed", reason: error?.message || t("unknownError") });
					}
					if (!answer?.ok) return setRun({ status: "failed", reason: failure(answer) || t("unknownError") });
					const result = answer.value;
					if (!["applied", "restart-required", "overridden", "failed", "cancelled"].includes(result?.application)) return setRun({ status: "failed", reason: t("unknownError") });
					if (result.application === "failed" || result.application === "cancelled") {
						const reason = [result.error?.code, result.error?.diagnostic].filter(Boolean).join(": ") || result.application;
						return setRun({ status: "failed", reason });
					}
					if (result.application === "restart-required") restart = true;
				}
				return setRun({ status: restart ? "restart" : "done" });
			}

			const actions = {
				open: () => open(false),
				reload: () => open(false),
				toggle(id) {
					const { selected } = store.get();
					store.set({ selected: selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id] });
				},
				addDependencies(id) {
					const { selected, groups } = store.get();
					store.set({ selected: withDependencies(selected, id, groups) });
				},
				skip() {
					markDone();
					store.set({ open: false, phase: "idle" });
				},
				close() {
					markDone();
					store.set({ open: false, phase: "idle" });
				},
				async install() {
					if (store.get().phase !== "choose") return;
					const { selected, groups } = store.get();
					const order = installOrder(selected, groups);
					if (!order.length) return;
					markDone();
					store.set({ phase: "installing", order, progress: Object.fromEntries(order.map((id) => [id, { status: "waiting" }])) });
					for (const id of order) {
						if (disposed) return;
						await installOne(groups.find((g) => g.id === id));
					}
					const coderPicked = order.includes("coder") && ["done", "restart", "already"].includes(store.get().progress.coder?.status);
					if (coderPicked) {
						try {
							const state = await api("state");
							store.set({ coder: state.coder ?? store.get().coder });
						} catch {
							/* keep what the first read said */
						}
					}
					markDone();
					store.set({ phase: coderPicked ? "coder" : "done" });
				},
				async saveCoder(url, token) {
					store.set({ coderSaving: true, coderError: "" });
					try {
						const answer = await api("coder", { url, token });
						store.set({ coderSaving: false, coderSaved: true, coder: answer.coder ?? store.get().coder });
					} catch (error) {
						store.set({ coderSaving: false, coderError: error.message });
					}
				},
				coderLater() {
					store.set({ phase: "done" });
				},
			};

			// The first time: once Settings answers and `done` is false, look at the default indexes.
			let asked = false;
			const check = () => {
				const snapshot = form.getSnapshot();
				if (asked || snapshot.status !== "ready" || snapshot.value?.done === true) return;
				asked = true;
				open(true);
			};
			ctx.effect(() => form.subscribe(check), "vertex-onboarding: first open");
			check();

			const Overlay = () => h(Window, { store, actions, t, text });
			ctx.slots.inject("shell.overlay", () => ctx.slots.register({ name: "shell.overlay", id: "vertex-onboarding" }, Overlay));
			// `close` (the section's owner prop) closes Settings, so the window is not under it.
			const Row = (props) => h(SettingsRow, { store, actions, t, done, close: props?.close });
			const RowIcon = ({ size = 16 }) =>
				h("svg", { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true },
					h("rect", { x: 3, y: 3, width: 7, height: 7, rx: 1.5 }), h("rect", { x: 14, y: 3, width: 7, height: 7, rx: 1.5 }), h("rect", { x: 3, y: 14, width: 7, height: 7, rx: 1.5 }), h("path", { d: "M17.5 14v7M14 17.5h7" }));
			ctx.slots.inject("settings.section.icon", () => ctx.slots.register({ name: "settings.section.icon", id: "vertex-onboarding" }, RowIcon));
			ctx.slots.inject("settings.section", () =>
				ctx.slots.register({ name: "settings.section", id: "vertex-onboarding", order: 3, label: () => t("settingsNav"), locale: NS }, Row),
			);
		}

		return {
			inject: ["slots", "locale", "remote", "remote.pluginMarket", "remote.pluginManager", "configForms"],
			apply,
			logic,
		};
	},
});
