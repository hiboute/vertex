// vertex-updates, Client half: the Updates tab of dsh's Plugins page.
//
// The tab (`plugins.tab`, after Discover) lists every installed plugin that has a newer version in
// any plugin index the person's Discover lists (`remote.pluginMarket`), with the version it goes
// to, the same version Discover's Update offers. Update all updates them one after another with
// dsh's own call (`remote.pluginManager.updateBundle`, pinned to the index's commit, as Discover's
// Update does), dependencies first, and shows each plugin's progress and result. A plugin's own
// Update (or Retry) runs the same way for that plugin alone.
//
// When one fails, dsh puts its previous version back and the run goes on with the others, except
// the later parts of the same plugin and the plugins that need it, which are skipped and say why.
// When dsh could not put the previous version back, the run stops there and says so.
//
// The rules (what is an update, order, what a failure skips, how a result reads) are the pure
// `logic` functions below, unit-tested in test.mjs.
window.__ModuleLoader__.load({
	id: "@local/vertex-updates",
	factory: (require) => {
		// ------------------------------------------------------------ pure logic
		const KEYWORD = "vertex-plugin:";
		/** What a plugin needs, by plugin id (the `vertex-plugin:<id>` keyword): updated first. */
		const DEPENDS = Object.freeze({ artifacts: ["projects"], coder: ["runners"] });

		/** The plugin a bundle belongs to: its `vertex-plugin:<id>` keyword, else its package name. */
		function pluginIdOf(entry) {
			const keywords = entry?.metadata?.keywords ?? [];
			const found = keywords.find((k) => typeof k === "string" && k.startsWith(KEYWORD) && k.length > KEYWORD.length);
			return found ? found.slice(KEYWORD.length) : String(entry?.name ?? "");
		}
		const installable = (compatibility) => compatibility?.compatible === true || compatibility?.exempted === true;
		const prerelease = (version) => String(version).split("+")[0].includes("-");
		/**
		 * The version Discover's Update offers for an entry: its default version when that updates the
		 * installed copy, else the newest stable version that does. Undefined when none does.
		 */
		function updateTarget(entry) {
			const versions = entry?.versions ?? [];
			const updates = (v) => v?.update === true && installable(v.compatibility) && typeof v.install?.spec === "string";
			const presented = versions.find((v) => v.version === entry.defaultVersion) ?? versions[0];
			if (updates(presented)) return presented;
			return versions.find((v) => updates(v) && !prerelease(v.version));
		}
		/** SemVer precedence of two versions (build metadata ignored): negative, zero or positive. */
		function compareVersions(a, b) {
			const split = (v) => {
				const [core, pre = ""] = String(v).split("+")[0].split(/-(.*)/s);
				return { nums: core.split(".").map((n) => Number.parseInt(n, 10) || 0), pre };
			};
			const x = split(a);
			const y = split(b);
			for (let i = 0; i < 3; i++) if ((x.nums[i] ?? 0) !== (y.nums[i] ?? 0)) return (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
			if (x.pre === y.pre) return 0;
			if (!x.pre) return 1;
			if (!y.pre) return -1;
			const xp = x.pre.split(".");
			const yp = y.pre.split(".");
			for (let i = 0; i < Math.max(xp.length, yp.length); i++) {
				if (xp[i] === undefined) return -1;
				if (yp[i] === undefined) return 1;
				if (xp[i] === yp[i]) continue;
				const xn = /^\d+$/.test(xp[i]);
				const yn = /^\d+$/.test(yp[i]);
				if (xn && yn) return Number(xp[i]) - Number(yp[i]);
				if (xn !== yn) return xn ? -1 : 1;
				return xp[i] < yp[i] ? -1 : 1;
			}
			return 0;
		}
		/**
		 * Every update the indexes offer, one per package, in index order (the first index first). `pages`:
		 * [{url, title, entries}]. A package two indexes list goes to the higher version. Each update:
		 * {name, plugin, title, description, icon, author, from, to, spec, index, indexTitle}.
		 */
		function collectUpdates(pages, text = (v) => (typeof v === "string" ? v : v?.en ?? "")) {
			const byName = new Map();
			for (const page of pages) {
				for (const entry of page.entries ?? []) {
					const target = updateTarget(entry);
					if (!target) continue;
					const update = {
						name: entry.name,
						plugin: pluginIdOf(entry),
						title: text(entry.title) || entry.name,
						description: entry.description === undefined ? "" : text(entry.description),
						icon: typeof entry.icon === "string" ? entry.icon : "",
						author: entry.author ?? "",
						from: entry.installation?.installedVersion ?? "",
						to: target.version,
						spec: target.install.spec,
						index: page.url,
						indexTitle: page.title ? text(page.title) : page.url,
					};
					const known = byName.get(entry.name);
					if (!known || compareVersions(update.to, known.to) > 0) byName.set(entry.name, known ? { ...update, order: known.order } : { ...update, order: byName.size });
				}
			}
			return [...byName.values()].sort((a, b) => a.order - b.order).map(({ order, ...update }) => update);
		}
		/**
		 * The updates in the order they run: the plugins a plugin needs (DEPENDS) before it, else index
		 * order; the parts of one plugin keep their index order, which is the plugin's own bundle order.
		 */
		function runOrder(updates, depends = DEPENDS) {
			const plugins = [];
			for (const u of updates) if (!plugins.includes(u.plugin)) plugins.push(u.plugin);
			const ordered = [];
			const visit = (id, path = new Set()) => {
				if (ordered.includes(id) || path.has(id)) return;
				path.add(id);
				for (const dep of depends[id] ?? []) if (plugins.includes(dep)) visit(dep, path);
				ordered.push(id);
			};
			for (const id of plugins) visit(id);
			return ordered.flatMap((id) => updates.filter((u) => u.plugin === id));
		}
		/**
		 * What a failed update skips among the ones still to run: the later parts of the same plugin, and
		 * the plugins that need it (and theirs). Returns their package names.
		 */
		function skippedAfter(failed, rest, depends = DEPENDS) {
			const hit = new Set([failed.plugin]);
			let grew = true;
			while (grew) {
				grew = false;
				for (const [id, deps] of Object.entries(depends)) {
					if (!hit.has(id) && deps.some((d) => hit.has(d))) {
						hit.add(id);
						grew = true;
					}
				}
			}
			return rest.filter((u) => hit.has(u.plugin)).map((u) => u.name);
		}
		const failedChange = (change) => change?.application === "failed" || change?.application === "cancelled";
		/** dsh's refusal in a few words: its diagnostic, else its code. */
		function reasonOf(change) {
			const error = change?.error;
			if (!error) return "";
			const diagnostic = typeof error.diagnostic === "string" ? error.diagnostic.trim().split("\n")[0] : "";
			return diagnostic || String(error.code ?? "");
		}
		/**
		 * How one update ended, from dsh's answer (`{ok, value: PluginUpdateResult}` or `{ok: false, error}`):
		 * {status: 'done' | 'restart' | 'failed' | 'broken' | 'lost', step?, reason?, restored?}.
		 * - done: the new version runs; restart: it runs from the next start.
		 * - failed: nothing changed, or the previous version was put back (`restored`).
		 * - broken: the previous version was removed and could not be put back; the run stops.
		 * - lost: no answer reached the page (the connection dropped); the run stops, the list is read again.
		 */
		function outcomeOf(answer) {
			if (!answer?.ok) return { status: "lost", reason: String(answer?.error?.message ?? answer?.error ?? "") };
			const r = answer.value ?? {};
			if (r.step === "check") return { status: "failed", step: "check", reason: reasonOf(r.result) };
			if (r.step === "remove") return { status: "failed", step: "remove", reason: reasonOf(r.result) };
			const succeeded = (change) => ["applied", "overridden", "restart-required"].includes(change?.application);
			if (r.step !== "install" || (!failedChange(r.result) && !succeeded(r.result))) return { status: "lost", reason: "Incomplete update result" };
			if (succeeded(r.result)) return { status: r.result?.application === "restart-required" ? "restart" : "done" };
			if (r.restore === undefined) return { status: "failed", step: "install", reason: reasonOf(r.result), restored: false };
			if (!succeeded(r.restore)) return { status: "broken", step: "install", reason: reasonOf(r.result) || reasonOf(r.restore) };
			return { status: "failed", step: "install", reason: reasonOf(r.result), restored: true };
		}
		// A non-advancing cursor or an unfinished scan must never yield a partial catalog.
		function nextIndexOffset(page, offset, pageCount, message = "Incomplete plugin index") {
			if (!Array.isArray(page?.entries)) throw new Error(message);
			const next = page.nextOffset;
			if (next == null) return null;
			if (!Number.isSafeInteger(next) || next <= offset || pageCount >= 100) throw new Error(message);
			return next;
		}
		const logic = { nextIndexOffset, pluginIdOf, updateTarget, compareVersions, collectUpdates, runOrder, skippedAfter, outcomeOf, DEPENDS };

		// ------------------------------------------------------------ texts
		const NS = "vertexUpdates";
		const en = {
			incompleteIndex: "The plugin index returned an incomplete list.",
			title: "Updates",
			checking: "Looking for updates…",
			loadFailed: "The plugin indexes could not be read: {reason}",
			retry: "Try again",
			refresh: "Look again",
			noIndex: "No plugin index is listed in Discover, so there is nothing to update from. Add one in Discover.",
			upToDate: "Every installed plugin is up to date.",
			count1: "1 plugin has a newer version.",
			countN: "{count} plugins have a newer version.",
			updateAll: "Update all",
			updateAllCount: "Update all ({count})",
			update: "Update",
			updateTitle: "Update {name} to {version}",
			retryOne: "Retry",
			versions: "{from} → {to}",
			from: "{index}",
			waiting: "Waiting",
			checkingStep: "Checking {version}…",
			removingStep: "Removing {version}…",
			installingStep: "Installing {version}…",
			restoringStep: "Putting {version} back…",
			done: "Updated to {version}",
			restart: "Updated to {version}; it runs from the next start of your Vertex",
			failed: "Not updated, {from} is still installed",
			failedRestored: "Not updated, {from} was put back",
			broken: "Not updated, and {from} could not be put back: open it in Installed",
			lost: "No answer from your Vertex; the list was read again",
			skipped: "Skipped, because {name} was not updated",
			stopped: "Not started, the run stopped",
			running: "Updating {current} of {total}…",
			summaryAll: "{count} updated.",
			summaryFailed: "{done} updated, {failed} not updated.",
			summaryBroken: "The run stopped: {name} could not be put back. Open it in Installed.",
			summaryLost: "The run stopped: the connection to your Vertex dropped.",
			openInstalled: "Open in Installed",
			unknown: "unknown reason",
		};
		const fr = {
			incompleteIndex: "L’index des plugins a renvoyé une liste incomplète.",
			title: "Mises à jour",
			checking: "Recherche des mises à jour…",
			loadFailed: "Les index de plugins n'ont pas pu être lus : {reason}",
			retry: "Réessayer",
			refresh: "Vérifier à nouveau",
			noIndex: "Aucun index de plugins n'est listé dans Découvrir : rien à mettre à jour. Ajoutez-en un dans Découvrir.",
			upToDate: "Tous les plugins installés sont à jour.",
			count1: "1 plugin a une version plus récente.",
			countN: "{count} plugins ont une version plus récente.",
			updateAll: "Tout mettre à jour",
			updateAllCount: "Tout mettre à jour ({count})",
			update: "Mettre à jour",
			updateTitle: "Mettre à jour {name} vers {version}",
			retryOne: "Réessayer",
			versions: "{from} → {to}",
			from: "{index}",
			waiting: "En attente",
			checkingStep: "Vérification de {version}…",
			removingStep: "Retrait de {version}…",
			installingStep: "Installation de {version}…",
			restoringStep: "Remise en place de {version}…",
			done: "Mis à jour en {version}",
			restart: "Mis à jour en {version} ; actif au prochain démarrage de votre Vertex",
			failed: "Non mis à jour, {from} est toujours installé",
			failedRestored: "Non mis à jour, {from} a été remis en place",
			broken: "Non mis à jour, et {from} n'a pas pu être remis en place : ouvrez-le dans Installés",
			lost: "Pas de réponse de votre Vertex ; la liste a été relue",
			skipped: "Ignoré, car {name} n'a pas été mis à jour",
			stopped: "Non lancé, la mise à jour s'est arrêtée",
			running: "Mise à jour {current} sur {total}…",
			summaryAll: "{count} mis à jour.",
			summaryFailed: "{done} mis à jour, {failed} non mis à jour.",
			summaryBroken: "La mise à jour s'est arrêtée : {name} n'a pas pu être remis en place. Ouvrez-le dans Installés.",
			summaryLost: "La mise à jour s'est arrêtée : la connexion à votre Vertex a été coupée.",
			openInstalled: "Ouvrir dans Installés",
			unknown: "raison inconnue",
		};

		// ------------------------------------------------------------ view
		const React = require("react");
		const h = React.createElement;
		const { useState, useEffect, useSyncExternalStore } = React;
		let ui = {};
		try {
			ui = require("@deepseek-ai/dsh-client-ui-primitives") || {};
		} catch {
			// Plain elements below.
		}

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
			border: "var(--dsw-alias-border-l3, rgba(127,127,127,.25))",
			hover: "var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.08))",
			error: "var(--dsw-alias-state-error-primary, #d93026)",
			success: "var(--dsw-alias-state-success-primary, #1a7f37)",
			warn: "var(--dsw-alias-state-warn-primary, #b26a00)",
		};
		const tone = { done: C.success, restart: C.warn, failed: C.error, broken: C.error, lost: C.error, skipped: C.tertiary, stopped: C.tertiary };

		/** dsh's Button when the primitives load, else a plain button with the same tokens. */
		function Btn({ variant = "outline", disabled, onClick, label, title, icon, children }) {
			if (ui.Button) return h(ui.Button, { variant, size: "sm", disabled, onClick, "aria-label": label, title, icon }, children);
			const primary = variant === "primary";
			return h("button", {
				type: "button", disabled, onClick, "aria-label": label, title,
				style: {
					font: "inherit", fontSize: 13, lineHeight: "18px", fontWeight: 500, padding: "4px 10px", height: 28,
					borderRadius: "var(--dsw-radius-md, 8px)", cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.5 : 1,
					border: primary ? "1px solid transparent" : `1px solid ${C.border}`,
					background: primary ? "var(--dsw-alias-button-primary-fill, #0f1115)" : "transparent",
					color: primary ? "var(--dsw-alias-label-primary-foreground, #fff)" : C.label,
					display: "inline-flex", alignItems: "center", gap: 6,
				},
			}, icon, children);
		}
		const Dot = ({ state }) => (ui.StateDot ? h(ui.StateDot, { state, size: 12 }) : h("span", { "aria-hidden": true, style: { width: 8, height: 8, borderRadius: 4, display: "inline-block", background: state === "error" ? C.error : C.secondary } }));
		const RefreshIcon = () => h("svg", { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true },
			h("path", { d: "M20 11a8 8 0 0 0-14.9-3.9M4 4v4h4" }), h("path", { d: "M4 13a8 8 0 0 0 14.9 3.9M20 20v-4h-4" }));
		const Check = () => h("svg", { width: 12, height: 12, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true }, h("path", { d: "M5 12.5l4.5 4.5L19 7.5" }));
		const Cross = () => h("svg", { width: 12, height: 12, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.2, strokeLinecap: "round", "aria-hidden": true }, h("path", { d: "M6 6l12 12M18 6L6 18" }));

		function Icon({ src, title }) {
			const [failed, setFailed] = useState("");
			const frame = {
				display: "inline-flex", flex: "none", alignItems: "center", justifyContent: "center", width: 48, height: 48,
				border: `0.5px solid ${C.border}`, borderRadius: "var(--dsw-radius-lg, 10px)", color: C.secondary, overflow: "hidden",
			};
			if (src && src !== failed) {
				return h("span", { style: frame, "aria-hidden": true },
					h("img", { src, width: 36, height: 36, alt: "", loading: "lazy", referrerPolicy: "no-referrer", style: { objectFit: "contain" }, onError: () => setFailed(src) }));
			}
			// dsh's own default artwork, as Discover draws a plugin without an icon.
			if (ui.PluginArtworkDefault) return h("span", { style: frame, "aria-hidden": true }, h(ui.PluginArtworkDefault, { size: 36 }));
			return h("span", { style: { ...frame, fontWeight: 600, fontSize: 16 }, "aria-hidden": true }, (title || "?").slice(0, 1).toUpperCase());
		}

		/** The line under a row's title while it runs or once it ran. */
		function progressText(update, run, t, titleOf) {
			const from = update.from || "?";
			switch (run?.status) {
				case "waiting": return t("waiting");
				case "running":
					switch (run.step) {
						case "removing": return t("removingStep", { version: from });
						case "installing": return t("installingStep", { version: update.to });
						case "restoring": return t("restoringStep", { version: from });
						default: return t("checkingStep", { version: update.to });
					}
				case "done": return t("done", { version: update.to });
				case "restart": return t("restart", { version: update.to });
				case "failed": return `${t(run.restored ? "failedRestored" : "failed", { from })}: ${run.reason || t("unknown")}`;
				case "broken": return `${t("broken", { from })}: ${run.reason || t("unknown")}`;
				case "lost": return t("lost");
				case "skipped": return t("skipped", { name: titleOf(run.because) });
				case "stopped": return t("stopped");
				default: return "";
			}
		}

		function Row({ update, run, busy, t, titleOf, onUpdate, onOpen }) {
			const status = run?.status;
			const active = status === "running" || status === "waiting";
			const finished = status && !active;
			const progress = progressText(update, run, t, titleOf);
			let end = null;
			if (status === "running") end = h(Dot, { state: "ongoing" });
			else if (status === "done" || status === "restart") end = h("span", { style: { color: tone[status], display: "inline-flex" } }, h(Check));
			else if (status === "broken") end = h(Btn, { onClick: () => onOpen(update.name) }, t("openInstalled"));
			else if (!active && (!finished || update.available)) {
				end = h(Btn, { disabled: busy, onClick: () => onUpdate([update.name]), label: t("updateTitle", { name: update.title, version: update.to }) }, t(status === "failed" || status === "lost" ? "retryOne" : "update"));
			}
			return h("li", {
				"data-update-entry": update.name,
				"data-update-status": status ?? "available",
				style: { position: "relative", display: "flex", alignItems: "center", gap: 14, margin: "0 -8px", padding: 8, borderRadius: "var(--dsw-radius-xl, 14px)" },
			},
				h(Icon, { src: update.icon, title: update.title }),
				h("div", { style: { display: "flex", flex: 1, flexDirection: "column", gap: 2, minWidth: 0 } },
					h("span", { style: { fontSize: 14, lineHeight: "20px", fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, update.title),
					progress
						? h("span", { role: status === "running" ? "status" : undefined, style: { fontSize: 13, lineHeight: "18px", color: tone[status] ?? C.tertiary, overflowWrap: "anywhere" } }, progress)
						: update.description ? h("span", { style: { fontSize: 13, lineHeight: "18px", color: C.tertiary, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, update.description) : null,
					h("span", { style: { fontSize: 12, lineHeight: "18px", color: C.tertiary, overflowWrap: "anywhere" } },
						[t("versions", { from: update.from || "?", to: update.to }), update.author, update.indexTitle].filter(Boolean).join(" · ")),
				),
				h("div", { style: { display: "inline-flex", flex: "none", alignItems: "center", gap: 8 } }, end),
			);
		}

		function Tab({ store, actions, t, openPackage }) {
			const s = useStore(store);
			useEffect(() => { actions.ensure(); }, []);
			const busy = s.running || s.phase === "loading";
			const runNames = s.run?.items.map((u) => u.name) ?? [];
			const availableNames = new Set(s.updates.map((u) => u.name));
			const rows = [
				...(s.run?.items ?? []).map((u) => ({ ...u, available: availableNames.has(u.name) })),
				...s.updates.filter((u) => !runNames.includes(u.name)).map((u) => ({ ...u, available: true })),
			];
			const titles = new Map(rows.map((u) => [u.name, u.title]));
			const titleOf = (name) => titles.get(name) ?? name;
			const count = s.updates.length;
			let head;
			if (s.running) {
				const total = s.run.items.length;
				const current = Math.min(total, s.run.items.findIndex((u) => s.run.progress[u.name]?.status === "running") + 1 || total);
				head = t("running", { current: String(current), total: String(total) });
			} else if (s.phase === "error") head = t("loadFailed", { reason: s.error });
			else if (s.run?.summary) head = s.run.summary;
			else if (s.phase === "loading" && !rows.length) head = t("checking");
			else if (s.phase === "ready" && s.noIndex) head = t("noIndex");
			else if (s.phase === "ready") head = count === 0 ? t("upToDate") : count === 1 ? t("count1") : t("countN", { count: String(count) });
			const headTone = s.phase === "error" || s.run?.stoppedBy ? C.error : C.secondary;
			return h("div", { "data-plugin-tab": "vertex-updates", style: { display: "flex", flexDirection: "column", gap: 16 } },
				h("div", { "data-updates-toolbar": true, style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, minHeight: 28 } },
					h("span", { role: "status", style: { flex: 1, minWidth: 0, fontSize: 13, lineHeight: "20px", color: headTone, display: "inline-flex", alignItems: "center", gap: 8 } },
						(s.running || (s.phase === "loading" && !rows.length)) ? h(Dot, { state: "ongoing" }) : null, head),
					s.phase === "error" ? h(Btn, { onClick: actions.refresh }, t("retry")) : null,
					h(Btn, { variant: "ghost", disabled: busy, onClick: actions.refresh, label: t("refresh"), title: t("refresh"),
						icon: s.phase === "loading" && rows.length ? h(Dot, { state: "ongoing" }) : h(RefreshIcon) }),
					h(Btn, { variant: "primary", disabled: busy || count === 0, onClick: () => actions.run(s.updates.map((u) => u.name)) },
						count > 1 ? t("updateAllCount", { count: String(count) }) : t("updateAll")),
				),
				rows.length
					? h("ul", { style: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 4 } },
						rows.map((u) => h(Row, { key: u.name, update: u, run: s.run?.progress[u.name], busy, t, titleOf, onUpdate: actions.run, onOpen: openPackage })))
					: null,
			);
		}

		// ------------------------------------------------------------ controller
		function apply(ctx) {
			ctx.effect(() => ctx.locale.register(NS, "en", en), "vertex-updates: English");
			ctx.effect(() => ctx.locale.register(NS, "fr", fr), "vertex-updates: French");
			const t = ctx.locale.bind(NS);
			const text = (value) => (value === undefined || value === null ? "" : ctx.locale.resolveText(value));
			const store = createStore({ phase: "idle", updates: [], noIndex: false, error: "", running: false, run: null });
			let disposed = false;
			ctx.effect(() => () => { disposed = true; }, "vertex-updates: lifetime");
			const failure = (answer) => String(answer?.error?.message ?? answer?.error ?? "");

			let reading = null;
			let again = false;
			/** Read every listed index (all pages) and keep the updates. `fresh` fetches the indexes again. */
			function load(fresh = false) {
				if (reading) {
					again = again || fresh;
					return reading;
				}
				store.set({ phase: "loading" });
				reading = (async () => {
					try {
						const listed = await ctx.remote.pluginMarket.listIndexes();
						if (!listed.ok) throw new Error(failure(listed));
						const pages = [];
						for (const index of listed.value) {
							if (index.error) continue;
							const entries = [];
							let offset = 0;
							let title = index.title;
							for (let pageCount = 1; ; pageCount++) {
								if (disposed) return;
								const page = await ctx.remote.pluginMarket.search(index.url, { sort: { kind: "index" }, offset, limit: 100, ...(fresh && offset === 0 ? { refresh: true } : {}) });
								if (!page.ok) throw new Error(failure(page));
								offset = nextIndexOffset(page.value, offset, pageCount, t("incompleteIndex"));
								title = page.value.title ?? title;
								entries.push(...page.value.entries);
								if (offset === null) break;
							}
							pages.push({ url: index.url, title, entries });
						}
						if (disposed) return;
						store.set({ phase: "ready", updates: collectUpdates(pages, text), noIndex: listed.value.length === 0, error: "" });
					} catch (error) {
						if (!disposed) store.set({ phase: "error", updates: [], error: error?.message || String(error) });
					}
				})().finally(() => {
					reading = null;
					if (again && !disposed) {
						again = false;
						load(true);
					}
				});
				return reading;
			}

			let request = null;
			const randomId = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
			const setProgress = (name, value) => store.set((s) => ({ run: { ...s.run, progress: { ...s.run.progress, [name]: value } } }));

			async function run(names) {
				const s = store.get();
				if (s.running || s.phase !== "ready") return;
				const items = runOrder(s.updates.filter((u) => names.includes(u.name)));
				if (!items.length) return;
				store.set({ running: true, run: { items, progress: Object.fromEntries(items.map((u) => [u.name, { status: "waiting" }])), summary: "", stoppedBy: "" } });
				const skipped = new Map();
				let stoppedBy = null;
				for (const [i, item] of items.entries()) {
					if (disposed) return;
					if (stoppedBy) {
						setProgress(item.name, { status: "stopped" });
						continue;
					}
					if (skipped.has(item.name)) {
						setProgress(item.name, { status: "skipped", because: skipped.get(item.name) });
						continue;
					}
					const requestId = randomId();
					request = { requestId, name: item.name };
					setProgress(item.name, { status: "running", step: "checking" });
					let answer;
					try {
						answer = await ctx.remote.pluginManager.updateBundle(item.name, item.to, { spec: item.spec, requestId });
					} catch (error) {
						answer = { ok: false, error };
					}
					request = null;
					if (disposed) return;
					const outcome = outcomeOf(answer);
					setProgress(item.name, outcome);
					if (outcome.status === "failed") for (const name of skippedAfter(item, items.slice(i + 1))) if (!skipped.has(name)) skipped.set(name, item.name);
					if (outcome.status === "broken" || outcome.status === "lost") stoppedBy = { name: item.name, status: outcome.status };
				}
				const progress = store.get().run.progress;
				const doneCount = items.filter((u) => ["done", "restart"].includes(progress[u.name]?.status)).length;
				const notDone = items.length - doneCount;
				const summary = stoppedBy
					? stoppedBy.status === "broken" ? t("summaryBroken", { name: items.find((u) => u.name === stoppedBy.name).title }) : t("summaryLost")
					: notDone ? t("summaryFailed", { done: String(doneCount), failed: String(notDone) }) : t("summaryAll", { count: String(doneCount) });
				store.set((st) => ({ running: false, run: { ...st.run, summary, stoppedBy: stoppedBy?.name ?? "" } }));
				await load(false);
			}

			const actions = {
				ensure() {
					if (store.get().phase === "idle") load(false);
				},
				refresh() {
					if (store.get().running) return;
					store.set({ run: null });
					load(true);
				},
				run: (names) => { void run(names); },
			};

			ctx.effect(() => {
				const offs = [
					ctx.remote.$on("plugin-manager/update-state", (progress) => {
						if (!request || progress?.requestId !== request.requestId) return;
						const current = store.get().run?.progress[request.name];
						if (current?.status === "running") setProgress(request.name, { status: "running", step: progress.step });
					}),
					// A bundle installed, removed or updated elsewhere (Discover, Installed): read the list again.
					ctx.remote.$on("plugin-manager/changed", () => { if (!store.get().running && store.get().phase !== "idle") load(false); }),
					ctx.remote.$on("plugin-market/changed", () => { if (!store.get().running && store.get().phase !== "idle") load(false); }),
				];
				return () => { for (const off of offs) off(); };
			}, "vertex-updates: host events");

			const TabEntry = (props) => h(Tab, { store, actions, t, openPackage: (name) => props?.openPackage?.(name) });
			ctx.slots.inject("plugins.tab", () => ctx.slots.register({ name: "plugins.tab", id: "vertex-updates", order: 10, label: () => t("title"), locale: NS }, TabEntry));
		}

		return {
			inject: ["slots", "locale", "remote", "remote.pluginMarket", "remote.pluginManager"],
			apply,
			logic,
		};
	},
});
