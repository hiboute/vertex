/**
 * chat-mode, Client half: the Chat / Code switcher, like the Claude app's.
 *
 * Two icons at the top of the left sidebar pick the mode:
 *
 *   Chat  the sidebar lists the chats only (sessions of the `chat` preset, in
 *         the Chats space or in a project), New Session starts a chat, and
 *         switching opens a new chat. A chat has no workspace or mode picker
 *         and no permission picker, and its composer says "Ask anything".
 *   Code  the sidebar lists the sessions and workspaces, without the chats:
 *         the harness as before. Switching opens a new session in the most
 *         recent workspace.
 *
 * The mode follows the session in the main view (opening a chat from search
 * or a link shows Chat), and is kept in this browser for the next visit.
 *
 * dsh has no slot for any of this, so: the switcher is an element placed in
 * the sidebar's logo row (beside dsh's nodes, never moving one); the lists are
 * filtered with a stylesheet written from the session and workspace lists, by
 * dsh's row keys (`session:<id>`, `workspace:<id>`); New Session is taken over
 * in Chat mode by a capture-phase click listener. If dsh renames those, the
 * switcher or the filter goes missing and nothing else breaks: a chat is
 * still a chat. A blank session that opens in the Chats space in another
 * preset (a shortcut, a workspace's +) is turned into a chat once.
 *
 * Follows the bundle conventions of this deployment: `window.__ModuleLoader__`,
 * dictionaries for en/zh, `--dsw-alias-*` theme tokens.
 */
window.__ModuleLoader__.load({
	id: '@local/chat-mode',
	factory: (require) => {
		const React = require('react');
		const h = React.createElement;
		const { useEffect, useLayoutEffect, useRef, useState } = React;

		const NS = 'chat-mode';
		const PRESET = 'chat';
		const SPACE_PATH = '/api/chat-mode/space';
		const SEAT = '[data-composer-seat]';
		const LOOK = 'data-chat-mode';
		const MODE_ATTR = 'data-vx-mode';
		const STORE_KEY = 'vx.chat-mode';
		/** The row name the plugin's switch lists (plugin.json): only a marker, no sidebar row has it. */
		const SWITCH_ROW = 'Chat mode';

		const en = {
			label: 'Mode',
			chat: 'Chat',
			code: 'Code',
			chatHint: 'Chat: just talk with the model, no repository, files or shell',
			codeHint: 'Code: sessions in your workspaces, with the coding tools',
			chats: 'Chats',
			newChat: 'New chat',
			placeholder: 'Ask anything',
		};
		const zh = {
			label: '模式',
			chat: '对话',
			code: '编程',
			chatHint: '对话：直接与模型交流，没有仓库、文件或终端',
			codeHint: '编程：在工作区中使用编程工具的会话',
			chats: '对话',
			newChat: '新对话',
			placeholder: '有什么想聊的',
		};
		const DICTIONARIES = [['en', en], ['zh', zh], ['zh-CN', zh]];

		const STYLE = `
.cm-modes{display:inline-flex;flex:none;gap:2px;padding:2px;border-radius:9px;background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14))}
.cm-mode{display:inline-flex;align-items:center;justify-content:center;width:28px;height:24px;border:0;border-radius:7px;padding:0;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}
.cm-mode:hover{color:var(--dsw-alias-label-primary)}
.cm-mode[aria-checked=true]{background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary);box-shadow:0 1px 2px rgba(0,0,0,.14);cursor:default}
.cm-mode:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
[class*="_collapsed"] .cm-modes{display:none}
html[${MODE_ATTR}=chat] [class*="_newSessionLabel "]{font-size:0}
html[${MODE_ATTR}=chat] [class*="_newSessionLabel "]::before{content:var(--cm-new-chat);font-size:14px}
html[${MODE_ATTR}=chat] [data-slot="sidebar.workspaces"] [class*="_sectionLabel"]{font-size:0}
html[${MODE_ATTR}=chat] [data-slot="sidebar.workspaces"] [class*="_sectionLabel"]::before{content:var(--cm-chats);font-size:13px}
[${LOOK}] [class*="_heroWorkspaceRow"]{display:none!important}
[${LOOK}] [data-slot="conversation.input.permission"]{display:none!important}
[${LOOK}] [class*="_placeholder"]{font-size:0}
[${LOOK}] [class*="_placeholder"]::before{content:var(--cm-placeholder);font-size:14px}
`;
		const CHAT_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.1A8 8 0 1 1 20 12Z"/></svg>';
		const CODE_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 7-5 5 5 5M16 7l5 5-5 5"/></svg>';

		function serviceOf(ctx, name) {
			try { const value = ctx?.reflect?.get?.(name); if (value != null) return value; } catch { /* direct read below */ }
			try { return ctx?.[name] ?? null; } catch { return null; }
		}
		function snapshot(store) { try { return store?.list?.getSnapshot?.() ?? null; } catch { return null; } }
		function subscribe(store, fn) { try { return store?.list?.subscribe?.(fn) ?? (() => {}); } catch { return () => {}; } }

		// ------------------------------------------------------------ the Chats space

		/**
		 * The Chats folder's path, read without making anything: the space is made
		 * only by a first chat, so that on a new install it never becomes the
		 * workspace a Code session starts in.
		 */
		let pathPromise = null, knownPath = null;
		function chatsPath() {
			pathPromise ??= fetch(SPACE_PATH, { credentials: 'same-origin' })
				.then(async (r) => { const body = await r.json().catch(() => ({})); if (!r.ok || typeof body.path !== 'string') throw new Error(body.error || `HTTP ${r.status}`); knownPath = body.path; return body.path; })
				.catch((error) => { pathPromise = null; throw error; });
			return pathPromise;
		}
		/** The id of the Chats workspace in a workspaces snapshot, once it exists. */
		function chatsIdOf(workspaces) {
			if (space) return space.workspaceId;
			if (knownPath === null) return undefined;
			return (workspaces?.items ?? []).find((item) => item.path === knownPath)?.workspaceId;
		}

		/** The Chats space for a new chat: the Host makes the folder and the workspace, idempotent. */
		let spacePromise = null, space = null;
		function chatsSpace() {
			spacePromise ??= fetch(SPACE_PATH, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}' })
				.then(async (r) => { const body = await r.json().catch(() => ({})); if (!r.ok || !body.workspaceId) throw new Error(body.error || `HTTP ${r.status}`); space = body; knownPath = body.path; return body; })
				.catch((error) => { spacePromise = null; throw error; });
			return spacePromise;
		}

		async function newChat(ctx, options = {}) {
			const workspace = serviceOf(ctx, 'uiWorkspace');
			if (!workspace?.startSession) return;
			const { workspaceId } = await chatsSpace();
			// The first time, the browser's workspace list may not have the new space yet: wait for it (3 s at most).
			const workspaces = serviceOf(ctx, 'workspaces');
			for (let i = 0; i < 30 && workspaces && !snapshot(workspaces)?.items?.some((item) => item.workspaceId === workspaceId); i++) await new Promise((r) => setTimeout(r, 100));
			await workspace.startSession(workspaceId, { ...options, agentPreset: PRESET });
		}

		/** The most recent workspace other than the Chats space, by its newest session that is not a chat. */
		function codeWorkspace(workspaces, sessions, chatsId) {
			const byId = sessions?.byId ?? {};
			let best, bestAt = -1;
			for (const item of workspaces?.items ?? []) {
				if (item.workspaceId === chatsId) continue;
				const at = Math.max(0, ...(item.sessionIds ?? []).filter((id) => byId[id]?.projectionValues?.agentPreset !== PRESET).map((id) => byId[id]?.updatedAt ?? 0));
				if (best === undefined || at > bestAt) { best = item.workspaceId; bestAt = at; }
			}
			return best;
		}

		function newCodeSession(ctx) {
			const workspace = serviceOf(ctx, 'uiWorkspace');
			const all = snapshot(serviceOf(ctx, 'workspaces'));
			const id = codeWorkspace(all, snapshot(serviceOf(ctx, 'sessions')), chatsIdOf(all));
			if (workspace?.startSession && id !== undefined) { workspace.startSession(id); return; }
			// No workspace yet: open dsh's own Add workspace (the last button of the Workspaces header).
			document.querySelector('[data-slot="sidebar.workspaces"] [class*="_headerActions"] > button:last-of-type')?.click();
		}

		// ------------------------------------------------------------------ the mode

		const listeners = new Set();
		let mode = 'code';
		try { if (localStorage.getItem(STORE_KEY) === 'chat') mode = 'chat'; } catch { /* storage off: code */ }
		function setMode(next) {
			if (next !== 'chat' && next !== 'code') return;
			if (typeof document !== 'undefined') document.documentElement.setAttribute(MODE_ATTR, next);
			if (next === mode) return;
			mode = next;
			try { localStorage.setItem(STORE_KEY, next); } catch { /* per page only */ }
			for (const fn of listeners) fn();
		}

		/**
		 * The rules that filter dsh's session tree for each mode, from the lists.
		 * Chat: chats only; the Chats workspace's own row is hidden (its chats
		 * read as one flat list), and a workspace with no chat is hidden.
		 * Code: no chat, no Chats workspace, no workspace that holds only chats.
		 */
		function filterRules(sessions, workspaces, chatsId) {
			const byId = sessions?.byId ?? {};
			const ids = Array.isArray(sessions?.ids) ? sessions.ids : Object.keys(byId);
			const isChat = (id) => byId[id]?.projectionValues?.agentPreset === PRESET;
			const key = (kind, id) => `[data-row-key="${kind}:${CSS.escape(String(id))}"]`;
			const chat = [], code = [];
			for (const id of ids) (isChat(id) ? code : chat).push(key('session', id));
			for (const item of workspaces?.items ?? []) {
				const group = `[class*="_groupSection"]:has(${key('workspace', item.workspaceId)})`;
				const sessionIds = item.sessionIds ?? [];
				if (item.workspaceId === chatsId) { chat.push(key('workspace', item.workspaceId)); code.push(group); continue; }
				if (!sessionIds.some(isChat)) chat.push(group);
				else if (sessionIds.every(isChat)) code.push(group);
			}
			const rule = (m, list) => list.length ? `${list.map((s) => `html[${MODE_ATTR}=${m}] ${s}`).join(',\n')}{display:none!important}\n` : '';
			return rule('chat', chat) + rule('code', code);
		}

		/** True when an admin turned Chat mode off: the gate lists its row name in a meta tag (gate/switches.mjs). */
		function switchedOff() {
			try { return JSON.parse(document.querySelector('meta[name="harness-switched-off"]')?.content || '[]').includes(SWITCH_ROW); }
			catch { return false; }
		}

		/** The sidebar part: the switcher, the filter, New Session in Chat mode. Returns its dispose. */
		function mountSidebar(ctx, t) {
			if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return () => {};
			const root = document.documentElement;
			// Turned off on /__harness/switches: no switcher, the sidebar stays as dsh draws it.
			if (switchedOff()) { mode = 'code'; root.removeAttribute(MODE_ATTR); return () => {}; }
			root.setAttribute(MODE_ATTR, mode);
			root.style.setProperty('--cm-new-chat', JSON.stringify(t('newChat')));
			root.style.setProperty('--cm-chats', JSON.stringify(t('chats')));
			const style = document.createElement('style');
			style.textContent = STYLE;
			const filter = document.createElement('style');
			document.head.append(style, filter);

			const sessions = serviceOf(ctx, 'sessions'), workspaces = serviceOf(ctx, 'workspaces');
			const refilter = () => {
				try { const all = snapshot(workspaces); filter.textContent = filterRules(snapshot(sessions), all, chatsIdOf(all)); }
				catch (error) { console.warn('chat-mode: filter', error); }
			};
			const unsubscribe = [subscribe(sessions, refilter), subscribe(workspaces, refilter)];
			chatsPath().then(refilter, () => {});
			refilter();

			const switcher = document.createElement('div');
			switcher.className = 'cm-modes';
			switcher.setAttribute('role', 'radiogroup');
			switcher.setAttribute('aria-label', t('label'));
			for (const [id, svg] of [['chat', CHAT_SVG], ['code', CODE_SVG]]) {
				const button = document.createElement('button');
				button.type = 'button';
				button.className = 'cm-mode';
				button.dataset.mode = id;
				button.setAttribute('role', 'radio');
				button.setAttribute('aria-label', t(id));
				button.title = t(`${id}Hint`);
				button.innerHTML = svg;
				button.addEventListener('click', () => {
					if (mode === id) return;
					const before = mode;
					setMode(id);
					// A chat that cannot start leaves the switcher where it was, so the open session's rows stay shown.
					if (id === 'chat') newChat(ctx).catch((error) => { console.warn('chat-mode:', error?.message ?? error); setMode(before); });
					else newCodeSession(ctx);
				});
				switcher.appendChild(button);
			}
			const paint = () => { for (const b of switcher.children) b.setAttribute('aria-checked', String(b.dataset.mode === mode)); };
			paint();

			// The Chats workspace is shown open in Chat mode: its row is hidden, so it could not be opened by hand.
			let opened = false;
			const place = () => {
				const toggle = document.querySelector('[class*="_logoRow"] > [class*="_toggle"]');
				if (toggle && switcher.nextElementSibling !== toggle) toggle.before(switcher);
				if (mode !== 'chat') { opened = false; return; }
				const chatsId = chatsIdOf(snapshot(workspaces));
				if (opened || chatsId === undefined) return;
				const row = document.querySelector(`[data-row-key="workspace:${CSS.escape(String(chatsId))}"]`);
				if (!row) return;
				opened = true;
				if (row.getAttribute('aria-expanded') === 'false') row.click();
			};
			const onMode = () => { paint(); place(); };
			listeners.add(onMode);
			let queued = false;
			const observer = new MutationObserver(() => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; place(); }); });
			observer.observe(document.body, { childList: true, subtree: true });
			place();

			// New Session (the sidebar button and the brand) starts a chat in Chat mode. In Code mode,
			// once the Chats space exists, it starts in the latest code workspace: dsh would pick the
			// most recent workspace, which can be the Chats space.
			const onClick = (event) => {
				if (event.button !== 0) return;
				const target = event.target instanceof Element ? event.target : null;
				if (!target?.closest('[class*="_newSession"], [class*="_logoRow"] [class*="_brand"]')) return;
				if (mode === 'code' && chatsIdOf(snapshot(workspaces)) === undefined) return;
				event.preventDefault();
				event.stopImmediatePropagation();
				if (mode === 'chat') newChat(ctx).catch((error) => console.warn('chat-mode:', error?.message ?? error));
				else newCodeSession(ctx);
			};
			document.addEventListener('click', onClick, true);

			return () => {
				listeners.delete(onMode);
				observer.disconnect();
				document.removeEventListener('click', onClick, true);
				for (const off of unsubscribe) off();
				switcher.remove(); style.remove(); filter.remove();
				root.removeAttribute(MODE_ATTR);
			};
		}

		// ------------------------------------------------------- inside a session

		/**
		 * Per session (the composer dock): the chat look, and the mode follows the
		 * session in the main view. A blank session in the Chats space counts as a
		 * chat: it is about to become one (ChatConvert).
		 */
		function ChatMark({ sessionId, useSessions, t }) {
			const preset = useSessions((state) => state.byId[sessionId]?.projectionValues?.agentPreset);
			const cwd = useSessions((state) => state.byId[sessionId]?.cwd);
			const blank = useSessions((state) => state.byId[sessionId]?.blank !== false);
			const [folder, setFolder] = useState(knownPath);
			useEffect(() => { if (folder === null) chatsPath().then(setFolder, () => {}); }, [folder]);
			const isChat = preset === PRESET;
			const ref = useRef(null);
			useLayoutEffect(() => {
				const seat = ref.current?.closest(SEAT);
				if (!seat) return undefined;
				if (!seat.closest('[class*="_embeddedBody"]')) setMode(isChat || (blank && folder !== null && cwd === folder) ? 'chat' : 'code');
				if (!isChat) return undefined;
				seat.setAttribute(LOOK, '');
				seat.style.setProperty('--cm-placeholder', JSON.stringify(t('placeholder')));
				return () => { seat.removeAttribute(LOOK); seat.style.removeProperty('--cm-placeholder'); };
			}, [isChat, blank, cwd, folder, sessionId, t]);
			return h('span', { ref, hidden: true });
		}

		/** A blank session in the Chats space under another preset becomes a chat, once (hero options slot). */
		function ChatConvert({ sessionId, useSessions, ctx }) {
			const preset = useSessions((state) => state.byId[sessionId]?.projectionValues?.agentPreset);
			const cwd = useSessions((state) => state.byId[sessionId]?.cwd);
			const blank = useSessions((state) => state.byId[sessionId]?.blank !== false);
			const done = useRef(new Set());
			useEffect(() => {
				let live = true;
				if (!blank || preset === PRESET || typeof cwd !== 'string') return undefined;
				// An artifact's chat (made with this preset, whose projection may not be loaded yet) stays as it is.
				if (typeof window !== 'undefined' && (window.__vxArtifactChats?.has?.(sessionId) || document.documentElement.hasAttribute('data-vx-art'))) return undefined;
				chatsPath().then((path) => {
					if (!live || cwd !== path || done.current.has(sessionId)) return;
					done.current.add(sessionId);
					newChat(ctx).catch(() => {});
				}, () => {});
				return () => { live = false; };
			}, [blank, preset, cwd, sessionId, ctx]);
			return null;
		}

		function apply(ctx) {
			ctx.effect(() => {
				const disposers = DICTIONARIES.map(([locale, dict]) => ctx.locale.register(NS, locale, dict));
				return () => { for (const dispose of disposers) dispose(); };
			}, 'chat-mode: dictionaries');
			const t = ctx.locale.bind(NS);
			if (typeof window !== 'undefined') window.__vertexNewChat = (options) => newChat(ctx, options);
			ctx.effect(() => mountSidebar(ctx, t), 'chat-mode: sidebar');
			ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
				name: 'conversation.input.dock', id: 'chat-mode-mark', order: 1, inject: () => ({ t }),
			}, ChatMark));
			ctx.slots.inject('conversation.hero.options', () => ctx.slots.register({
				name: 'conversation.hero.options', id: 'chat-mode-convert', order: 1, inject: () => ({ ctx }),
			}, ChatConvert));
		}

		return { inject: ['slots', 'locale', 'sessions', 'workspaces', 'uiWorkspace'], apply };
	},
});
