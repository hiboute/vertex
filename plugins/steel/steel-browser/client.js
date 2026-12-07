/**
 * steel-browser: Client half, the Steel browser tab in the right sidebar.
 *
 * A right-sidebar tab type (`steel-browser`, on the sidebar's guide page as
 * "Steel browser") that shows the self-hosted Steel browser the agent drives
 * through its MCP connector, live, like the Claude app's browser panel:
 *
 * - a strip of the browser's pages (favicon and title), the page's address
 *   with Back, Forward, Reload, and a link to Steel's own viewer;
 * - the page's screencast, which you can click, scroll and type into (the
 *   focus stays in the panel while the pointer is over it);
 * - Comment: drag a box over the page (or click a point), write what you want
 *   changed, and Add to chat puts the comment, the page, the element under
 *   it (tag, selector, text, link) and a cropped screenshot into the composer
 *   of this session. Numbered pins mark the comments made on the page.
 *
 * The tab is added by itself to an open right sidebar (a collapsed one stays
 * collapsed, on its Start page) in a session whose agent starts using a Steel tool
 * (`mcp__*steel*__browser_*`): the Host half remembers the last such call per
 * session, and this half asks every POLL_MS while a session is on screen.
 *
 * Everything goes through the Host half (`/api/steel-browser/*`), which talks
 * to Steel's API, server side. Admins only: in another dsh the Host half says
 * `enabled: false` and nothing is registered. In a dsh of one's own without
 * STEEL_API_URL, the Host half adds `setup` and the tab asks for it.
 *
 * Follows the bundle conventions of this deployment: `window.__ModuleLoader__`,
 * dictionaries for en/zh, injected services, `--dsw-alias-*` theme tokens.
 */

window.__ModuleLoader__.load({
	id: '@vertex-harness/steel-browser',
	factory: (require) => {
		const React = require('react');
		const h = React.createElement;
		const { useState, useEffect, useRef, useCallback } = React;

		const NS = 'steel-browser';
		const TYPE_ID = '@vertex-harness/steel-browser';
		const KIND = 'steel-browser';
		const STATE_PATH = '/api/steel-browser/state';
		const ACTIVITY_PATH = '/api/steel-browser/activity';
		const STREAM_PATH = '/api/steel-browser/stream';
		const INPUT_PATH = '/api/steel-browser/input';
		const INSPECT_PATH = '/api/steel-browser/inspect';
		const OPEN_PATH = '/api/steel-browser/open';
		const SESSION_PATH = '/api/steel-browser/session';
		const CONTROL_PATH = '/api/steel-browser/control';
		const WORK_PATH = '/api/steel-browser/work';
		const POLL_MS = 3000;
		/** The agent's Steel tools come from an MCP connector (Settings > MCP connectors). */
		const CONNECTORS_PATH = '/api/mcp-connectors/connectors';
		const CONNECTOR_OAUTH_PATH = '/api/mcp-connectors/oauth/start';
		const CONNECTORS_SECTION = 'mcp-connectors';
		const CONNECTORS_NAV = ['MCP connectors', 'MCP 连接器'];
		const CONNECTOR_POLL_MS = 45_000;
		/** After Reconnect, look again often until the sign-in lands. */
		const CONNECTOR_FAST_MS = 5000;
		const CONNECTOR_FAST_FOR_MS = 3 * 60_000;
		const STEEL_CONNECTOR = /steel/i;
		const UNAUTHORIZED = /\b401\b|unauthori[sz]ed|invalid[_ ]token|expired|sign[- ]?in|authori[sz]ation required/i;
		const PANEL_POLL_MS = 2000;
		const ACTIVITY_READ_MS = 2000;
		const INPUT_FLUSH_MS = 50;
		/** A new burst of Steel calls (after this much quiet) opens the tab again. */
		const REOPEN_AFTER_MS = 5 * 60_000;
		/** A chat seen for the first time opens the tab only for calls this recent. */
		const FRESH_ACTIVITY_MS = 2 * 60_000;
		const SEEN_KEY = 'steel-browser.seen.';
		/** Failed state reads back off up to this; a blip keeps the last browser shown. */
		const STATE_RETRY_MAX_MS = 30_000;
		const STATE_STALE_TRIES = 3;
		/** Video reconnects back off from 1 s to 15 s, with jitter. */
		const STREAM_RETRY_MS = 1000;
		const STREAM_RETRY_MAX_MS = 15_000;
		/** The stream sends a keepalive every 20 s: silence this long is a dead connection. */
		const STREAM_STALL_MS = 45_000;
		const STREAM_CONNECT_MS = 20_000;
		/** Renew a 60 s lease every 20 s; a failed renew is retried while the lease still holds. */
		const RENEW_MS = 20_000;
		const RENEW_RETRY_MS = 3000;
		const LEASE_MS = 60_000;
		/** The input route takes at most 50 messages per request. */
		const INPUT_BATCH = 50;
		/** Statuses meaning the lease (or the page it was for) is gone, not a network blip. */
		const LEASE_LOST = new Set([401, 403, 404, 409, 410, 423]);
		/** The registration probe retries a transient failure up to this interval. */
		const PROBE_RETRY_MAX_MS = 60_000;
		const IS_MAC = (() => {
			try { return /mac/i.test(navigator.userAgentData?.platform || navigator.platform || ''); } catch { return false; }
		})();
		/** Exponential backoff with ±25 % jitter, so panels never reconnect in lockstep. */
		const backoff = (attempt, base, max) => Math.round(Math.min(max, base * 2 ** Math.max(0, attempt)) * (0.75 + Math.random() * 0.5));
		/** Why a state read failed: refused, not configured, or Steel unreachable. */
		const troubleKind = (error) => (error?.status === 401 || error?.status === 403 ? 'denied'
			: /not configured/i.test(error?.message ?? '') ? 'unconfigured' : 'offline');

		const en = {
			'tab': 'Steel browser',
			'guide.title': 'Steel browser',
			'guide.description': 'Watch and drive the agent’s browser',
			'empty': 'Steel has no page open. The agent opens one with a Steel tool, or type an address above.',
			'offline': 'Steel is not reachable right now.',
			'loading': 'Loading the browser…',
			'empty.none': 'This chat has no browser yet. It starts when the agent uses a Steel browser tool, or take control and type an address above.',
			'empty.parked': 'This browser is parked. Resume it to see its pages.',
			'denied': 'This account cannot use the Steel browser. An admin must map it to a Steel identity.',
			'unconfigured': 'Steel is not configured on this server.',
			'retry': 'Retry',
			'reconnecting': 'Reconnecting to the page…',
			'state.retrying': 'Steel is not responding. Retrying…',
			'control.renewing': 'Control connection unstable, retrying…',
			'control.ended': 'Browser control ended: {error}',
			'comment.busy': 'The composer is sending a message. Try again in a moment.',
			'connector.missing': 'Agents can’t use the Steel browser: no Steel connector is set up in MCP connectors.',
			'connector.down': 'Agents can’t use the Steel browser: the Steel connector is {state}.',
			'connector.state.disabled': 'turned off',
			'connector.state.error': 'failing',
			'connector.state.connecting': 'still connecting',
			'connector.state.configured': 'not connected',
			'connector.state.ready': 'connected but has no tools',
			'connector.open': 'Open MCP connectors',
			'connector.reconnect': 'Reconnect',
			'connector.reconnecting': 'Finish the sign-in in the new window; this banner clears once the connector is back.',
			'connector.openFailed': 'Open Settings > MCP connectors to fix the Steel connector.',
			'connector.popup': 'Allow pop-ups for this site, then press Reconnect again.',
			'connector.badUrl': 'The Steel connector gave a sign-in address that is not a web page. Check the connector in MCP connectors.',
			'stream.denied': 'This account cannot watch this browser any more. Sign in again, or ask an admin.',
			'connecting': 'Connecting to the page…',
			'address': 'Address',
			'back': 'Back',
			'forward': 'Forward',
			'reload': 'Reload',
			'viewer': 'Open in Steel’s viewer',
			'comment': 'Comment',
			'comment.hint': 'Drag a box over the page, or click a point, to comment on it.',
			'comment.placeholder': 'What should change here?',
			'comment.add': 'Add to chat',
			'comment.cancel': 'Cancel',
			'comment.added': 'Added to the chat.',
			'comment.failed': 'Could not add the comment to the chat.',
			'prompt.head': 'Comment {n} on the Steel browser page "{title}" ({url}):',
			'prompt.element': 'Element: {element}',
			'prompt.region': 'Region: x={x}, y={y}, {w}×{h} px in a {vw}×{vh} viewport.',
			'prompt.point': 'Point: x={x}, y={y} in a {vw}×{vh} viewport.',
			'prompt.text': 'Text in the region: "{text}"',
			'prompt.shot': '(Screenshot of the region attached.)',
			'live': 'Live',
			'session': 'Steel session',
			'session.idle': 'Idle browser',
			'session.item': 'Session {id}',
			'session.mine': 'This chat',
			'agent': 'Agent used {tool} {ago}',
			'ago.now': 'just now',
			'ago.s': '{n}s ago',
			'ago.m': '{n} min ago',
			'ago.h': '{n} h ago',
		};
		const zh = {
			'tab': 'Steel 浏览器',
			'guide.title': 'Steel 浏览器',
			'guide.description': '查看并操作智能体的浏览器',
			'empty': 'Steel 没有打开的页面。智能体用 Steel 工具打开页面，或在上方输入地址。',
			'offline': '暂时无法连接 Steel。',
			'loading': '正在加载浏览器…',
			'empty.none': '本对话还没有浏览器。智能体使用 Steel 浏览器工具时会启动它，或者取得控制后在上方输入地址。',
			'empty.parked': '此浏览器已暂存。恢复后即可查看其页面。',
			'denied': '此账号不能使用 Steel 浏览器。需要管理员将其映射到 Steel 身份。',
			'unconfigured': '此服务器未配置 Steel。',
			'retry': '重试',
			'reconnecting': '正在重新连接页面…',
			'state.retrying': 'Steel 无响应，正在重试…',
			'control.renewing': '控制连接不稳定，正在重试…',
			'control.ended': '浏览器控制已结束：{error}',
			'comment.busy': '输入框正在发送消息，请稍后再试。',
			'connector.missing': '智能体无法使用 Steel 浏览器：MCP 连接器中没有设置 Steel 连接器。',
			'connector.down': '智能体无法使用 Steel 浏览器：Steel 连接器{state}。',
			'connector.state.disabled': '已关闭',
			'connector.state.error': '出错',
			'connector.state.connecting': '仍在连接',
			'connector.state.configured': '未连接',
			'connector.state.ready': '已连接但没有工具',
			'connector.open': '打开 MCP 连接器',
			'connector.reconnect': '重新连接',
			'connector.reconnecting': '请在新窗口中完成登录；连接器恢复后此提示会消失。',
			'connector.openFailed': '请打开 设置 > MCP 连接器 修复 Steel 连接器。',
			'connector.popup': '请允许此网站弹出窗口，然后再次点击重新连接。',
			'connector.badUrl': 'Steel 连接器给出的登录地址不是网页。请在 MCP 连接器中检查该连接器。',
			'stream.denied': '此账号已无法查看该浏览器。请重新登录，或联系管理员。',
			'connecting': '正在连接页面…',
			'address': '地址',
			'back': '后退',
			'forward': '前进',
			'reload': '刷新',
			'viewer': '在 Steel 查看器中打开',
			'comment': '评论',
			'comment.hint': '在页面上拖出一个框，或点击一个点，即可评论。',
			'comment.placeholder': '这里需要改什么？',
			'comment.add': '添加到对话',
			'comment.cancel': '取消',
			'comment.added': '已添加到对话。',
			'comment.failed': '无法把评论添加到对话。',
			'prompt.head': '对 Steel 浏览器页面“{title}”（{url}）的评论 {n}：',
			'prompt.element': '元素：{element}',
			'prompt.region': '区域：x={x}，y={y}，{w}×{h} 像素，视口 {vw}×{vh}。',
			'prompt.point': '位置：x={x}，y={y}，视口 {vw}×{vh}。',
			'prompt.text': '区域内文字：“{text}”',
			'prompt.shot': '（已附上该区域的截图。）',
			'live': '实时',
			'session': 'Steel 会话',
			'session.idle': '空闲浏览器',
			'session.item': '会话 {id}',
			'session.mine': '本对话',
			'agent': '智能体 {ago} 使用了 {tool}',
			'ago.now': '刚刚',
			'ago.s': '{n} 秒前',
			'ago.m': '{n} 分钟前',
			'ago.h': '{n} 小时前',
		};
		const DICTIONARIES = [['en', en], ['zh', zh]];

		const CSS = `
.stb{--stb-accent:#3b82f6;position:relative;display:flex;flex-direction:column;width:100%;height:100%;min-height:0;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:13px;line-height:18px}
.stb-tabs{display:flex;gap:4px;padding:6px 8px 0;overflow-x:auto;scrollbar-width:none;flex:none}
.stb-tabs::-webkit-scrollbar{display:none}
.stb-tab{display:flex;align-items:center;gap:6px;max-width:200px;min-width:0;padding:4px 10px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;cursor:pointer;flex:none}
.stb-tab:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-1))}
.stb-tab[aria-selected=true]{background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-primary)}
.stb-tab span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.stb-fav{width:14px;height:14px;flex:none;border-radius:3px}
.stb-bar{display:flex;align-items:center;gap:2px;padding:6px 8px;border-bottom:1px solid var(--dsw-alias-border-l2);flex:none}
.stb-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:28px;min-width:28px;padding:0 6px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;cursor:pointer;flex:none;text-decoration:none}
.stb-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-primary)}
.stb-btn:disabled{opacity:.4;cursor:default}
.stb-btn[aria-pressed=true]{background:color-mix(in srgb,var(--stb-accent) 14%,transparent);color:var(--stb-accent)}
.stb-btn svg{width:16px;height:16px}
.stb-url{flex:1;min-width:0;height:28px;padding:0 10px;margin:0 4px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;outline:none}
.stb-url:focus{border-color:var(--stb-accent)}
.stb-status{display:flex;align-items:center;gap:6px;padding:4px 10px;color:var(--dsw-alias-label-tertiary);font-size:12px;flex:none;min-height:24px}
.stb-control{display:flex;align-items:center;gap:8px;padding:8px 10px;background:var(--dsw-alias-bg-layer-1);flex:none}.stb-control strong{flex:1}.stb-explanation{padding:8px 10px;border-top:1px solid var(--dsw-alias-border-primary);flex:none}.stb-explanation p{margin:4px 0}.stb-explanation small{display:block}.stb-work{padding:8px 10px;max-height:280px;overflow:auto;flex:none;border-top:1px solid var(--dsw-alias-border-primary)}.stb-work-card{padding:8px 0;border-bottom:1px solid var(--dsw-alias-border-primary)}.stb-work-card small{display:block}.stb-work-card pre{white-space:pre-wrap;word-break:break-word;font:inherit}.stb-procedure-field{display:flex;flex-direction:column;gap:4px;margin:8px 0}.stb-procedure-field input,.stb-procedure-field select,.stb-procedure-field textarea{font:inherit;color:inherit;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-primary);padding:6px}.stb-session-tools{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:6px 10px;border-top:1px solid var(--dsw-alias-border-primary);font-size:12px;flex:none}
.stb-handoff{padding:12px;background:color-mix(in srgb,#cba04b 12%,transparent);border-bottom:1px solid var(--dsw-alias-border-primary);font-size:12px;line-height:1.6;flex:none}
.stb-handoff strong{display:block;font-size:13px;margin-bottom:4px}
.stb-history{max-height:180px;overflow:auto;padding:6px 12px;font-size:12px;border-top:1px solid var(--dsw-alias-border-primary);flex:none}
.stb-history-row{padding:7px 0;border-bottom:1px solid var(--dsw-alias-border-primary)}
.stb-history-row small{display:block;opacity:.6}
.stb-history-shot{display:block;width:100%;max-width:180px;max-height:100px;object-fit:contain;object-position:left;border-radius:5px;margin-top:6px}
.stb-parked{padding:8px 12px;font-size:12px;flex:none;border-top:1px solid var(--dsw-alias-border-primary)}
.stb-parked>div{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 0}
.stb-pick{flex:none;font:inherit;font-size:12px;color:inherit;background:transparent;border:1px solid var(--dsw-alias-separator-primary,rgba(128,128,128,.3));border-radius:6px;padding:1px 4px;max-width:160px}
.stb-dot{width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-label-tertiary)}
.stb-dot--live{background:var(--dsw-alias-state-success-primary,#1a7f37)}
.stb-view{position:relative;flex:1;min-height:0;display:flex;align-items:flex-start;justify-content:center;overflow:hidden;background:var(--dsw-alias-bg-layer-1);outline:none}
.stb-stage{position:relative;max-width:100%;max-height:100%;line-height:0}
.stb-img{display:block;max-width:100%;max-height:100%;width:auto;height:auto;user-select:none;-webkit-user-drag:none;cursor:default;touch-action:none}
.stb-img:not([src]){display:none}
.stb-view:focus-visible .stb-stage{outline:2px solid var(--stb-accent);outline-offset:-2px}
.stb-overlay{position:absolute;inset:0;cursor:crosshair}
.stb-box{position:absolute;border:2px solid var(--stb-accent);background:color-mix(in srgb,var(--stb-accent) 12%,transparent);border-radius:4px;pointer-events:none}
.stb-pin{position:absolute;transform:translate(-50%,-50%);width:20px;height:20px;border-radius:50%;background:var(--stb-accent);color:#fff;font-size:11px;line-height:20px;text-align:center;font-weight:600;box-shadow:0 1px 4px rgba(0,0,0,.3);pointer-events:none}
.stb-pop{position:absolute;z-index:3;width:min(300px,calc(100% - 16px));padding:10px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-base);box-shadow:0 8px 28px rgba(0,0,0,.18);line-height:18px}
.stb-pop textarea{box-sizing:border-box;width:100%;min-height:72px;resize:vertical;padding:8px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;outline:none}
.stb-pop textarea:focus{border-color:var(--stb-accent)}
.stb-pop-row{display:flex;justify-content:flex-end;gap:6px;margin-top:8px}
.stb-primary{height:28px;padding:0 12px;border:0;border-radius:8px;background:var(--dsw-alias-button-primary-fill,var(--stb-accent));color:var(--dsw-alias-label-primary-foreground,#fff);font:inherit;font-weight:500;cursor:pointer}
.stb-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-button-primary-fill,var(--stb-accent)))}
.stb-primary:disabled{opacity:.45;cursor:default}
.stb-msg{position:absolute;left:50%;top:12px;transform:translateX(-50%);z-index:4;padding:6px 12px;border-radius:999px;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-base);font-size:12px;pointer-events:none}
.stb-hint{position:absolute;left:50%;bottom:12px;transform:translateX(-50%);z-index:2;padding:6px 12px;border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 80%,transparent);color:var(--dsw-alias-bg-base);font-size:12px;pointer-events:none;white-space:nowrap;max-width:calc(100% - 24px);overflow:hidden;text-overflow:ellipsis}
.stb-empty{margin:auto;max-width:320px;padding:24px;text-align:center;color:var(--dsw-alias-label-tertiary)}
.stb-empty .stb-primary{display:block;margin:12px auto 0}
.stb-dot--wait{background:var(--dsw-alias-state-warning-primary,#d97706);animation:stb-pulse 1.2s ease-in-out infinite}
@keyframes stb-pulse{50%{opacity:.35}}
.stb-reconnect{position:absolute;inset:0;z-index:2;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;background:color-mix(in srgb,var(--dsw-alias-bg-base) 55%,transparent);backdrop-filter:grayscale(.8);-webkit-backdrop-filter:grayscale(.8);line-height:18px}
.stb-reconnect>span{padding:6px 12px;border-radius:999px;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-base);font-size:12px}
.stb-warn{color:var(--dsw-alias-state-warning-primary,#b45309)}
.stb-connector{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;padding:8px 10px;background:color-mix(in srgb,var(--dsw-alias-state-warning-primary,#d97706) 13%,var(--dsw-alias-bg-base));border-bottom:1px solid color-mix(in srgb,var(--dsw-alias-state-warning-primary,#d97706) 35%,transparent);font-size:12px;line-height:17px;flex:none}
.stb-connector p{flex:1 1 220px;margin:0;color:var(--dsw-alias-label-primary)}
.stb-connector small{display:block;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.stb-connector .stb-btn{height:26px;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary)}
`;

		const svg = (paths, extra = {}) => (props) => h('svg', {
			viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
			'aria-hidden': true, focusable: false, width: props?.size ?? 16, height: props?.size ?? 16, className: props?.className, ...extra,
		}, ...paths.map((d, i) => h('path', { key: i, d })));
		const BackIcon = svg(['M15 18l-6-6 6-6']);
		const ForwardIcon = svg(['M9 18l6-6-6-6']);
		const ReloadIcon = svg(['M20 11a8 8 0 1 0-2.3 5.7', 'M20 4v7h-7']);
		const ExternalIcon = svg(['M14 4h6v6', 'M20 4l-9 9', 'M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5']);
		const CommentIcon = svg(['M4 5h16v11H9l-5 4z', 'M8 9h8M8 12h5']);
		/** The guide capsule's glyph: a globe with a cursor. */
		function GuideIcon(props) {
			const size = props?.size ?? 20;
			return h('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, className: props?.className },
				h('circle', { cx: 11, cy: 11, r: 8 }),
				h('path', { d: 'M3 11h16M11 3c2.5 2.6 2.5 13.4 0 16M11 3c-2.5 2.6-2.5 13.4 0 16' }),
				h('path', { d: 'M15 15l6 2-2.5 1-1 2.5z', fill: 'currentColor' }));
		}

		const getJson = async (url, init) => {
			const res = await fetch(url, { cache: 'no-store', credentials: 'same-origin', ...init });
			const body = await res.json().catch(() => ({}));
			if (!res.ok) throw Object.assign(new Error(body?.error ?? `HTTP ${res.status}`), { status: res.status, body });
			return body;
		};
		/** The browser a mark names, as query hints for a state read: `&markSteel=...&markKey=...`. */
		const HINT = /^[\w.:-]{1,200}$/;
		const markHints = (mark) => ['steel', 'key']
			.filter((field) => typeof mark?.[field] === 'string' && HINT.test(mark[field]))
			.map((field) => `&mark${field[0].toUpperCase()}${field.slice(1)}=${encodeURIComponent(mark[field])}`)
			.join('');
		const postJson = (url, body) => getJson(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-harness':'1' }, body: JSON.stringify(body) });

		const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined ? m : String(vars[k])));
		const ago = (t, ms) => {
			const s = Math.max(0, Math.round(ms / 1000));
			if (s < 5) return t('ago.now');
			if (s < 60) return fill(t('ago.s'), { n: s });
			if (s < 3600) return fill(t('ago.m'), { n: Math.round(s / 60) });
			return fill(t('ago.h'), { n: Math.round(s / 3600) });
		};
		const storage = {
			get(key) { try { return window.localStorage.getItem(key); } catch { return null; } },
			set(key, value) { try { window.localStorage.setItem(key, value); } catch { /* private mode */ } },
		};

		/**
		 * CDP modifier bits from a DOM event. Steel's Chrome runs on Linux, where
		 * shortcuts use Ctrl: on a Mac, Cmd and Ctrl swap, so Cmd+A, Cmd+Z and
		 * Cmd+click do there what they do here.
		 */
		const modifiers = (e) => {
			const ctrl = IS_MAC ? e.metaKey : e.ctrlKey;
			const meta = IS_MAC ? e.ctrlKey : e.metaKey;
			return (e.altKey ? 1 : 0) | (ctrl ? 2 : 0) | (meta ? 4 : 0) | (e.shiftKey ? 8 : 0);
		};
		/** Ctrl+V / Cmd+V: left to the browser so the paste event (with the clipboard) fires. */
		const isPasteKey = (e) => (e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'v' || e.key === 'V');
		/** Wheel deltas in pixels, whatever unit the device reports. */
		const wheelPixels = (e, pageHeight) => (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? pageHeight || 800 : 1);
		/** Whether this document is on screen: a hidden browser tab pauses video and polling. */
		function useDocumentVisible() {
			const [shown, setShown] = useState(() => document.visibilityState !== 'hidden');
			useEffect(() => {
				const update = () => setShown(document.visibilityState !== 'hidden');
				document.addEventListener('visibilitychange', update);
				return () => document.removeEventListener('visibilitychange', update);
			}, []);
			return shown;
		}
		const BUTTONS = ['left', 'middle', 'right'];
		/** Text a keyDown inserts: printable keys, plus Enter. */
		const keyText = (e) => (e.key === 'Enter' ? '\r' : e.key.length === 1 && !e.ctrlKey && !e.metaKey ? e.key : undefined);

		/**
		 * Read a server-sent event stream from a fetch response.
		 * @param res - the streaming response.
		 * @param onEvent - (name, data) for each event.
		 * @param signal - stops reading.
		 * @param onBytes - called for every chunk, keepalives included (liveness).
		 */
		async function readEvents(res, onEvent, signal, onBytes = () => {}) {
			const reader = res.body.getReader();
			const decoder = new TextDecoder();
			let buffer = '';
			signal.addEventListener('abort', () => { reader.cancel().catch(() => {}); }, { once: true });
			for (;;) {
				const { value, done } = await reader.read();
				if (done) return;
				onBytes();
				buffer += decoder.decode(value, { stream: true });
				let cut;
				while ((cut = buffer.indexOf('\n\n')) >= 0) {
					const block = buffer.slice(0, cut);
					buffer = buffer.slice(cut + 2);
					let name = 'message';
					let data = '';
					for (const line of block.split('\n')) {
						if (line.startsWith('event: ')) name = line.slice(7);
						else if (line.startsWith('data: ')) data += line.slice(6);
					}
					if (data) {
						try { onEvent(name, JSON.parse(data)); } catch { /* skip a bad event */ }
					}
				}
			}
		}

		/**
		 * Crop the region of the shown frame into a PNG, with the region outlined.
		 * @param img - the frame image.
		 * @param box - region in page pixels.
		 * @returns a File, or null.
		 */
		async function cropShot(img, box, n) {
			const W = img.naturalWidth;
			const H = img.naturalHeight;
			if (!W || !H) return null;
			const point = box.w < 6 && box.h < 6;
			const pad = point ? 0 : 24;
			let x = point ? box.x - 240 : box.x - pad;
			let y = point ? box.y - 160 : box.y - pad;
			let w = point ? 480 : box.w + 2 * pad;
			let hh = point ? 320 : box.h + 2 * pad;
			x = Math.max(0, Math.min(x, W - 1));
			y = Math.max(0, Math.min(y, H - 1));
			w = Math.max(1, Math.min(w, W - x));
			hh = Math.max(1, Math.min(hh, H - y));
			const canvas = document.createElement('canvas');
			canvas.width = w;
			canvas.height = hh;
			const g = canvas.getContext('2d');
			g.drawImage(img, x, y, w, hh, 0, 0, w, hh);
			g.strokeStyle = '#4d6bfe';
			g.lineWidth = 3;
			if (point) {
				g.beginPath();
				g.arc(box.x - x, box.y - y, 14, 0, Math.PI * 2);
				g.stroke();
			} else {
				g.strokeRect(box.x - x, box.y - y, box.w, box.h);
			}
			const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
			return blob ? new File([blob], `steel-comment-${n}.png`, { type: 'image/png' }) : null;
		}

		/**
		 * Attach a file to the visible composer the way a drag-and-drop does: the
		 * attachment view listens for document drops.
		 * @returns whether a listener took it.
		 */
		function dropOnComposer(file) {
			try {
				const dt = new DataTransfer();
				dt.items.add(file);
				const target = document.querySelector('[data-composer-seat] [contenteditable="true"]')
					?? document.querySelector('[data-composer-seat]') ?? document.body;
				const fire = (type) => {
					const event = new DragEvent(type, { bubbles: true, cancelable: true, composed: true, dataTransfer: dt });
					target.dispatchEvent(event);
					return event.defaultPrevented;
				};
				fire('dragenter');
				fire('dragover');
				return fire('drop');
			} catch {
				return false;
			}
		}

		/** Describe an inspected element in one line. */
		function describe(el) {
			if (!el) return '';
			const bits = [`<${el.tag}>`];
			if (el.selector) bits.push(`\`${el.selector}\``);
			if (el.label) bits.push(`label "${el.label}"`);
			if (el.text) bits.push(`text "${el.text}"`);
			if (el.href) bits.push(`link ${el.href}`);
			return bits.join(', ');
		}

		/**
		 * Whether agents can use Steel: the Steel MCP connector's health.
		 * @param list - GET /api/mcp-connectors/connectors body.
		 * @returns null when a Steel connector is enabled, ready and has tools;
		 *   else { connector?, state, error?, reauth } for the banner.
		 */
		function connectorProblem(list) {
			const steel = (Array.isArray(list?.connectors) ? list.connectors : []).filter((c) => STEEL_CONNECTOR.test(String(c?.name ?? '')));
			if (steel.length === 0) return { state: 'missing', reauth: false };
			if (steel.some((c) => c.enabled && c.status?.state === 'ready' && (c.status.tools?.length ?? 0) > 0)) return null;
			const c = steel.find((x) => x.enabled) ?? steel[0];
			const state = c.enabled ? String(c.status?.state ?? 'configured') : 'disabled';
			const error = typeof c.status?.error === 'string' ? c.status.error.slice(0, 200) : null;
			const reauth = c.enabled && c.auth === 'oauth' && (c.oauth?.connected === false || UNAUTHORIZED.test(error ?? ''));
			return { connector: c, state, error, reauth };
		}

		/**
		 * Whether a sign-in address may be loaded: https, or http on this machine.
		 * @param value - the authorization URL the connector reported.
		 */
		function safeSignInUrl(value) {
			try {
				const url = new URL(String(value));
				if (url.protocol === 'https:') return true;
				return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
			} catch {
				return false;
			}
		}

		/**
		 * Open Settings at MCP connectors. dsh only hands its openSettings to the
		 * settings launcher, so: a shared opener when a bundle exposes one, else
		 * the launcher and the section's nav row.
		 * @returns whether the section is on screen.
		 */
		async function openConnectorSettings() {
			try {
				if (typeof window.__vertexOpenSettings === 'function') {
					window.__vertexOpenSettings(CONNECTORS_SECTION);
					return true;
				}
				const modal = () => document.querySelector('[data-shortcut-modal="settings"]');
				if (!modal()) {
					const launcher = document.querySelector('[data-harness-launcher]')
						?? document.querySelector('button[aria-haspopup="dialog"][aria-expanded="false"]');
					launcher?.click();
				}
				for (let i = 0; i < 40 && !modal(); i++) await new Promise((resolve) => setTimeout(resolve, 50));
				const nav = [...(modal()?.querySelectorAll('nav button') ?? [])].find((b) => CONNECTORS_NAV.includes(b.textContent.trim()));
				nav?.click();
				return Boolean(nav);
			} catch {
				return false;
			}
		}

		/**
		 * The tab body: page strip, toolbar, live view, comments.
		 */
		function SteelBrowserBody(props) {
			const { useTabInfo, t, ctx, sessionId } = props;
			const { tab } = useTabInfo();
			const visible = Boolean(tab) && tab.visible !== false;
			const shown = useDocumentVisible();
			const [state, setState] = useState(null);
			/** The agent's last Steel call in this chat, as this panel read it from `activity` itself. */
			const [mark, setMark] = useState(null);
			const markRef = useRef({ chat: null, mark: null });
			/** The last state read failed: { kind, message, failures }; null when healthy. */
			const [trouble, setTrouble] = useState(null);
			/** The agent-side Steel connector's problem, or null (healthy or unknown). */
			const [connector, setConnector] = useState(null);
			const [connectorKick, setConnectorKick] = useState(0);
			const fastUntilRef = useRef(0);
			const [reconnectNote, setReconnectNote] = useState(null);
			const [steelPick, setSteelPick] = useState('');
			const [revision, setRevision] = useState(0);
			const [historyKind,setHistoryKind] = useState('');
			const [history,setHistory] = useState(null);
			const [handoff,setHandoff] = useState(null);
			const [sessionBusy,setSessionBusy] = useState(false);
			const [control,setControl] = useState(null);
			const [lease,setLease] = useState(null);
			const [explanation,setExplanation] = useState(null);
			const [workKind,setWorkKind] = useState('');
			const [work,setWork] = useState(null);
			const [workResolutions,setWorkResolutions]=useState({});
			const [procedure,setProcedure] = useState(null);
			const [procedureInputs,setProcedureInputs] = useState('{}');
			const procedureAttempt=useRef(null);
            const [acceptance,setAcceptance]=useState(null);
            const [checkResult,setCheckResult]=useState(null);
            const [demonstration,setDemonstration]=useState(null);
            const demoRef=useRef(null);demoRef.current=demonstration;
            const [demoName,setDemoName]=useState('');
            const [demoSelector,setDemoSelector]=useState('');
            const [demoExpected,setDemoExpected]=useState('');

			const canControl = !!control?.token && control.steel === state?.steel?.id;
			const controlRef=useRef(null);controlRef.current=control;
			const panelRef=useRef(null);panelRef.current={visible,id:state?.steel?.id};
			const mountedRef=useRef(true);
			useEffect(()=>{mountedRef.current=true;return()=>{mountedRef.current=false;};},[]);
			const [pageId, setPageId] = useState(null);
			const pickedRef = useRef(false);
			const [meta, setMeta] = useState({ url: '', title: '' });
			/** Video: idle, connecting (no frame yet), live, or reconnecting (last frame dimmed). */
			const [stream, setStream] = useState('idle');
			const live = stream === 'live';
			const [hasFrame, setHasFrame] = useState(false);
			const [streamKick, setStreamKick] = useState(0);
			/** Pages whose stream said they are gone; not picked again until the list drops them. */
			const [gone, setGone] = useState([]);
			/** The stream answered 401/403: signed out or no longer allowed. */
			const [streamDenied, setStreamDenied] = useState(false);
			const seenPagesRef = useRef(null);
			const clickRef = useRef({ at: 0, x: 0, y: 0, count: 0 });
			const [address, setAddress] = useState('');
			const editingRef = useRef(false);
			const [commenting, setCommenting] = useState(false);
			const [box, setBox] = useState(null);
			const [draft, setDraft] = useState('');
			const [busy, setBusy] = useState(false);
			const [flash, setFlash] = useState(null);
			const [pins, setPins] = useState([]);
			const [dims, setDims] = useState({ w: 0, h: 0, cw: 0, ch: 0 });
			const imgRef = useRef(null);
			const viewRef = useRef(null);
			const queueRef = useRef([]);
			const flushRef = useRef(null);
            const inputTail=useRef(Promise.resolve());
			const dragRef = useRef(null);
			const countRef = useRef(0);

			useEffect(() => {
				if (typeof tab?.actions?.bindCommands !== 'function') return undefined;
				return tab.actions.bindCommands({ refresh: () => send({ type: 'navigation', event: { action: 'refresh' } }) });
			});

			// Steel's pages, and the agent's last Steel call in this session. A
			// failed read backs off; a blip keeps the last browser (and its video
			// and control) on screen, repeated failures or a refusal clear it.
			useEffect(() => {
				if (!visible || !shown) return undefined;
				let alive = true;
				let timer = null;
				let failures = 0;
				const abort = new AbortController();
				// The mark comes from this person's dsh (`activity`); the panel backend
				// may be a program that cannot ask it, so each state read carries the
				// mark's browser as hints. A failed read keeps the last mark of this chat.
				if (markRef.current.chat !== sessionId) { markRef.current = { chat: sessionId, mark: null }; setMark(null); }
				let own = markRef.current.mark;
				const tick = async () => {
					let wait = PANEL_POLL_MS;
					if (sessionId) {
						// Bounded: a dsh that accepts the read and stalls must not hold the state read back.
						const read = new AbortController();
						const stop = () => read.abort();
						abort.signal.addEventListener('abort', stop);
						const limit = setTimeout(stop, ACTIVITY_READ_MS);
						try {
							const seen = (await getJson(`${ACTIVITY_PATH}?sessionId=${encodeURIComponent(sessionId)}`, {signal:read.signal}))?.used ?? null;
							if (!alive) return;
							own = seen && typeof seen === 'object' ? seen : null;
							markRef.current = { chat: sessionId, mark: own };
							setMark(own);
						} catch { if (!alive) return; }
						finally { clearTimeout(limit); abort.signal.removeEventListener('abort', stop); }
					}
					try {
						const body = await getJson(`${STATE_PATH}?sessionId=${encodeURIComponent(sessionId ?? '')}&steel=${encodeURIComponent(steelPick)}${markHints(own)}`, {signal:abort.signal});
						if (!alive) return;
						if (body?.enabled === true && body.steel === null && body.error) throw Object.assign(new Error(body.error), { status: 502, body });
						failures = 0;
						setState(body);
						setTrouble(null);
					} catch (error) {
						if (!alive) return;
						failures += 1;
						const kind = troubleKind(error);
						wait = kind === 'offline' ? backoff(failures, PANEL_POLL_MS, STATE_RETRY_MAX_MS) : STATE_RETRY_MAX_MS;
						setTrouble({ kind, message: error.message, failures });
						if (kind !== 'offline' || failures >= STATE_STALE_TRIES) {
							setState((previous) => ({ enabled: true, viewerUrl: previous?.viewerUrl ?? null, used: error.body?.used ?? previous?.used ?? null, hinted: error.body?.hinted ?? previous?.hinted, steel: null, error: error.message }));
						}
					}
					if (alive) timer = setTimeout(tick, wait);
				};
				void tick();
				return () => {
					alive = false;
					abort.abort();
					clearTimeout(timer);
				};
			}, [visible, shown, sessionId, steelPick,revision]);

			// The agent's Steel tools: checked on open and every 45 s while shown
			// (every 5 s for a while after Reconnect). A dsh without the connectors
			// route, or a failed read, shows nothing rather than a false alarm.
			useEffect(() => {
				if (!visible || !shown) return undefined;
				let alive = true;
				let timer = null;
				const abort = new AbortController();
				const tick = async () => {
					try {
						const list = await getJson(CONNECTORS_PATH, { signal: abort.signal });
						if (!alive) return;
						const problem = connectorProblem(list);
						setConnector(problem);
						if (problem === null) { fastUntilRef.current = 0; setReconnectNote(null); }
					} catch (error) {
						if (alive && (error?.status === 404 || error?.status === 403)) setConnector(null);
					}
					if (alive) timer = setTimeout(tick, Date.now() < fastUntilRef.current ? CONNECTOR_FAST_MS : CONNECTOR_POLL_MS);
				};
				void tick();
				return () => {
					alive = false;
					abort.abort();
					clearTimeout(timer);
				};
			}, [visible, shown, connectorKick]);
			const reconnectConnector = async () => {
				const id = connector?.connector?.id;
				if (!id) return;
				// Opened within the click, so a pop-up blocker lets it through; it is
				// pointed at the sign-in page once the Host has started the flow.
				const popup = window.open('', '_blank');
				try {
					const data = await postJson(`${CONNECTOR_OAUTH_PATH}?id=${encodeURIComponent(id)}`, { origin: window.location.origin });
					if (!data?.authorizationUrl) throw new Error('The connector did not start a sign-in.');
					// The address comes from the MCP server's metadata: only a web page
					// may load in a window that starts on this origin (never javascript:).
					if (!safeSignInUrl(data.authorizationUrl)) throw new Error(t('connector.badUrl'));
					if (popup) {
						try { popup.opener = null; } catch { /* cross-origin already */ }
						popup.location.href = data.authorizationUrl;
						setReconnectNote(t('connector.reconnecting'));
					} else {
						setReconnectNote(t('connector.popup'));
					}
					fastUntilRef.current = Date.now() + CONNECTOR_FAST_FOR_MS;
					setConnectorKick((k) => k + 1);
				} catch (error) {
					popup?.close();
					setFlash(error.message);
				}
			};
			const openConnectors = async () => {
				if (!(await openConnectorSettings())) setFlash(t('connector.openFailed'));
			};

			useEffect(()=>{
				if(!visible||!state?.steel?.id||state.steel.status==='none'){setLease(null);setExplanation(null);return undefined;}
				if(!shown)return undefined;
				const id=state.steel.id,abort=new AbortController();let timer;
				const poll=async()=>{
					const heldBeforePoll=controlRef.current;
					const results=await Promise.allSettled([getJson(`${CONTROL_PATH}?steel=${encodeURIComponent(id)}`,{signal:abort.signal}),getJson(`${SESSION_PATH}?steel=${encodeURIComponent(id)}&action=explanation`,{signal:abort.signal})]);
					if(abort.signal.aborted)return;
					if(results[0].status==='fulfilled'){const current=results[0].value.lease;setLease(current);if(controlRef.current?.token===heldBeforePoll?.token&&controlRef.current?.steel===id&&current?.generation!==controlRef.current.lease?.generation)setControl(null);}
					if(results[1].status==='fulfilled')setExplanation(results[1].value);else setExplanation({primary:{title:'State explanation unavailable',detail:results[1].reason.message}});
					timer=setTimeout(poll,3000);
				};void poll();return()=>{abort.abort();clearTimeout(timer);};
			},[visible,shown,state?.steel?.id,state?.steel?.status,revision]);
			// A lease token stays in memory and is renewed, never reacquired by
			// polling. A renew that fails on the network is retried while the lease
			// still holds; a refusal, or a lease that ran out meanwhile, ends control.
			const [renewing,setRenewing]=useState(false);
			useEffect(()=>{
				if(!visible||!control?.token||control.steel!==state?.steel?.id)return undefined;
				const held=control;let alive=true,timer=null;
				const until=(lease)=>{const left=Date.parse(lease?.expiresAt??'')-Date.now();return Date.now()+Math.min(LEASE_MS,Number.isFinite(left)&&left>0?left:LEASE_MS)-1000;};
				let deadline=until(held.lease);
				const end=(error)=>{setRenewing(false);setControl(previous=>previous?.token===held.token?null:previous);setFlash(fill(t('control.ended'),{error:error.message}));};
				const renew=async()=>{
					try{
						const value=await postJson(CONTROL_PATH,{steel:held.steel,action:'renew',controlToken:held.token});
						if(!alive)return;
						const lease=value.lease??value;deadline=until(lease);
						setRenewing(false);setLease(lease);setControl(previous=>previous?.token===held.token?{...previous,lease}:previous);
						timer=setTimeout(renew,RENEW_MS);
					}catch(error){
						if(!alive)return;
						if(LEASE_LOST.has(error.status)||Date.now()+RENEW_RETRY_MS>=deadline){end(error);return;}
						setRenewing(true);timer=setTimeout(renew,RENEW_RETRY_MS);
					}
				};
				timer=setTimeout(renew,RENEW_MS);
				return()=>{alive=false;clearTimeout(timer);setRenewing(false);void postJson(CONTROL_PATH,{steel:held.steel,action:'release',controlToken:held.token}).catch(()=>{});setControl(previous=>previous?.token===held.token?null:previous);};
			},[visible,state?.steel?.id,control?.steel,control?.token]);
			useEffect(()=>{queueRef.current=[];clearTimeout(flushRef.current);flushRef.current=null;},[control?.token,pageId]);
			const controlAction=async action=>{const id=state?.steel?.id;if(!id)return;setSessionBusy(true);try{const value=await postJson(CONTROL_PATH,{steel:id,action,controlToken:controlRef.current?.steel===id?controlRef.current.token:undefined});if(value.token){if(!mountedRef.current||!panelRef.current.visible||panelRef.current.id!==id){await postJson(CONTROL_PATH,{steel:id,action:'release',controlToken:value.token}).catch(()=>{});return;}setControl({steel:id,token:value.token,lease:value.lease});setLease(value.lease);}else if(action==='release'){setControl(null);setLease(null);}setRevision(v=>v+1);}catch(error){setFlash(error.message);}finally{setSessionBusy(false);}};
			useEffect(()=>{
				if(!visible||!workKind){setWork(null);return undefined;}if(!shown)return undefined;const abort=new AbortController();let timer;
				const poll=async()=>{try{const value=await getJson(`${WORK_PATH}?action=${workKind}`,{signal:abort.signal});if(!abort.signal.aborted)setWork(value);}catch(error){if(!abort.signal.aborted)setWork({error:error.message});}if(!abort.signal.aborted)timer=setTimeout(poll,5000);};void poll();return()=>{abort.abort();clearTimeout(timer);};
			},[visible,shown,workKind,revision]);
			const workAction=async(card,decision)=>{setSessionBusy(true);try{let resolution;if(decision==='retry'&&card.status==='uncertain'){const answer=workResolutions[card.id];if(answer?.revision!==card.revision||!answer.outcome||!answer.evidence?.trim())throw new Error('Verify whether the action occurred and describe your evidence before resuming.');resolution={stepId:card.details?.stepId,outcome:answer.outcome,evidence:answer.evidence.trim()};}await postJson(WORK_PATH,{action:'inbox-action',id:card.id,expectedRevision:card.revision,decision,contentHash:card.details?.contentHash,resolution,controlToken:controlRef.current?.steel===card.sessionId?controlRef.current.token:undefined});setRevision(v=>v+1);}catch(error){setFlash(error.message);}finally{setSessionBusy(false);}};
			const runProcedure=async()=>{if(!procedure)return;setSessionBusy(true);try{const inputs=JSON.parse(procedureInputs);if(!inputs||typeof inputs!=='object'||Array.isArray(inputs))throw new Error('Inputs must be a JSON object.');const fingerprint=JSON.stringify([procedure.id,procedure.version,inputs]);if(procedureAttempt.current?.fingerprint!==fingerprint)procedureAttempt.current={fingerprint,key:crypto.randomUUID()};await postJson(WORK_PATH,{action:'procedure-run',id:procedure.id,version:procedure.version,inputs,idempotencyKey:procedureAttempt.current.key});procedureAttempt.current=null;setProcedure(null);setWorkKind('inbox');setRevision(v=>v+1);}catch(error){setFlash(error.message);}finally{setSessionBusy(false);}};

			useEffect(()=>{
				if(!visible||!state?.steel?.id||state.steel.status==='none'){setHandoff(null);return undefined;}
				if(!shown)return undefined;
				const abort=new AbortController();let timer;
				const poll=async()=>{try{const data=await getJson(`${SESSION_PATH}?steel=${encodeURIComponent(state.steel.id)}&action=handoff`,{signal:abort.signal});if(!abort.signal.aborted)setHandoff(data);}catch{if(!abort.signal.aborted)setHandoff(null);}if(!abort.signal.aborted)timer=setTimeout(poll,3000);};
				void poll();return()=>{abort.abort();clearTimeout(timer);};
			},[visible,shown,state?.steel?.id,state?.steel?.status,revision]);
			useEffect(()=>{
				if(!visible||!historyKind||!state?.steel?.id){setHistory(null);return undefined;}
				if(!shown)return undefined;
				const abort=new AbortController();let timer;
				const poll=async()=>{try{const data=await getJson(`${SESSION_PATH}?steel=${encodeURIComponent(state.steel.id)}&action=${historyKind}`,{signal:abort.signal});if(!abort.signal.aborted)setHistory(data);}catch(error){if(!abort.signal.aborted)setHistory({error:error.message});}if(!abort.signal.aborted)timer=setTimeout(poll,5000);};
				void poll();return()=>{abort.abort();clearTimeout(timer);};
			},[visible,shown,state?.steel?.id,historyKind,revision]);
			const sessionAction=async(action,id=state?.steel?.id)=>{if(!id)return;setSessionBusy(true);try{await postJson(SESSION_PATH,{steel:id,action,controlToken:controlRef.current?.steel===id?controlRef.current.token:undefined});if(action==='park')setPageId(null);if(action==='resume')setSteelPick(id);setRevision(v=>v+1);}catch(error){setFlash(error.message);}finally{setSessionBusy(false);}};

			const pages = state?.steel?.pages ?? [];
			const steelSessions = state?.steel?.sessions ?? [];
			// A backend that only got hints has no mark to give back: the one read here is shown.
			const used = (state?.hinted === true ? mark : state?.used) ?? null;

			// Which page to show: a tab the agent just opened (unless the person
			// chose one), else the one shown, else the agent's last URL, else the newest.
			const goneKey = gone.join(',');
			useEffect(() => {
				const ids = pages.map((p) => p.id);
				const steelId = state?.steel?.id ?? null;
				const previous = seenPagesRef.current?.steel === steelId ? seenPagesRef.current.ids : null;
				seenPagesRef.current = { steel: steelId, ids: new Set(ids) };
				if (gone.some((id) => !ids.includes(id))) setGone((list) => list.filter((id) => ids.includes(id)));
				const usable = pages.filter((p) => !gone.includes(p.id));
				if (usable.length === 0) {
					if (pageId !== null) setPageId(null);
					return;
				}
				const opened = previous ? usable.filter((p) => !previous.has(p.id)) : [];
				// Holding control counts as a choice: the page under the person's
				// hands does not change because the agent opened another tab.
				if (opened.length > 0 && !pickedRef.current && !controlRef.current?.token) {
					setPageId(opened[opened.length - 1].id);
					return;
				}
				if (pageId !== null && usable.some((p) => p.id === pageId)) return;
				const byUrl = used?.url ? usable.find((p) => p.url === used.url || p.url.startsWith(used.url)) : undefined;
				pickedRef.current = false;
				setPageId((byUrl ?? usable[usable.length - 1]).id);
			}, [pages.map((p) => p.id).join(','), used?.url, pageId, goneKey, state?.steel?.id]);

			// A different page starts blank, with what the page list knows of it.
			useEffect(() => {
				const img = imgRef.current;
				if (img) img.removeAttribute('src');
				setHasFrame(false);
				const page = pages.find((p) => p.id === pageId);
				setMeta({ url: page?.url ?? '', title: page?.title ?? '' });
			}, [pageId]);

			// The screencast. A dropped, stalled or ended stream reconnects with
			// backoff and shows the last frame dimmed as reconnecting; only a page
			// that is gone (closed, or unknown to Steel) stops it. A hidden browser
			// tab disconnects and reconnects when it is shown again.
			useEffect(() => {
				if (!visible || !shown || pageId === null) {
					setStream('idle');
					return undefined;
				}
				const abort = new AbortController();
				let retry = null;
				let watchdog = null;
				let attempt = 0;
				const page = pageId;
				const markGone = () => {
					abort.abort();
					setStream('idle');
					setGone((list) => (list.includes(page) ? list : [...list, page]));
					setPageId((current) => (current === page ? null : current));
				};
				setStream(imgRef.current?.getAttribute('src') ? 'reconnecting' : 'connecting');
				const connect = async () => {
					const attemptAbort = new AbortController();
					const stop = () => attemptAbort.abort();
					abort.signal.addEventListener('abort', stop, { once: true });
					const arm = (ms) => { clearTimeout(watchdog); watchdog = setTimeout(stop, ms); };
					let ended = null;
					try {
						arm(STREAM_CONNECT_MS);
						const res = await fetch(`${STREAM_PATH}?pageId=${encodeURIComponent(page)}`, { cache: 'no-store', credentials: 'same-origin', signal: attemptAbort.signal });
						if (res.status === 401 || res.status === 403) {
							// Signed out, or no longer allowed: retrying cannot help.
							await res.body?.cancel().catch(() => {});
							ended = 'denied';
						} else if (res.status === 404 || res.status === 409) {
							await res.body?.cancel().catch(() => {});
							ended = 'gone';
						} else {
							if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
							arm(STREAM_STALL_MS);
							await readEvents(res, (name, data) => {
								if (name === 'frame') {
									attempt = 0;
									const img = imgRef.current;
									if (img) img.src = `data:image/jpeg;base64,${data.data}`;
									setHasFrame(true);
									setStream('live');
									setMeta((m) => (m.url === data.url && m.title === data.title ? m : { url: data.url, title: data.title }));
								} else if (name === 'closed') {
									// The page itself closed: stop.
									ended = 'gone';
								} else if (name === 'ended') {
									// The upstream screencast ended (Steel restart, observer
									// failure, timeout) but the page lives: reconnect.
									ended = 'ended';
								}
							}, attemptAbort.signal, () => arm(STREAM_STALL_MS));
						}
					} catch { /* retried below */ }
					clearTimeout(watchdog);
					abort.signal.removeEventListener('abort', stop);
					if (abort.signal.aborted) return;
					if (ended === 'gone') { markGone(); return; }
					if (ended === 'denied') {
						// Stop here (no retry loop); Retry starts again.
						setStreamDenied(true);
						markGone();
						return;
					}
					setStream(imgRef.current?.getAttribute('src') ? 'reconnecting' : 'connecting');
					retry = setTimeout(connect, backoff(attempt++, STREAM_RETRY_MS, STREAM_RETRY_MAX_MS));
				};
				void connect();
				return () => {
					abort.abort();
					clearTimeout(retry);
					clearTimeout(watchdog);
				};
			}, [visible, shown, pageId, streamKick]);
			const retryNow = () => {
				setStreamDenied(false);
				setGone([]);
				setTrouble(null);
				setStreamKick((k) => k + 1);
				setRevision((v) => v + 1);
			};

			// Pins belong to the page they were made on.
			useEffect(() => {
				setPins((list) => list.filter((p) => p.url === meta.url));
				if (!editingRef.current) setAddress(meta.url);
			}, [meta.url]);

			// The image's natural (page) and drawn size, for coordinates.
			const measure = useCallback(() => {
				const img = imgRef.current;
				if (!img) return;
				setDims((d) => {
					const next = { w: img.naturalWidth, h: img.naturalHeight, cw: img.clientWidth, ch: img.clientHeight };
					return d.w === next.w && d.h === next.h && d.cw === next.cw && d.ch === next.ch ? d : next;
				});
			}, []);
			useEffect(() => {
				const img = imgRef.current;
				if (!img || typeof ResizeObserver === 'undefined') return undefined;
				const ro = new ResizeObserver(measure);
				ro.observe(img);
				return () => ro.disconnect();
			}, [measure]);

			const flush = useCallback(() => {
				flushRef.current = null;
				const messages = queueRef.current;
				queueRef.current = [];
				if (messages.length === 0 || pageId === null || !canControl) return inputTail.current;
				const token = control.token;
				// In order, at most INPUT_BATCH a request (the route drops the rest):
				// a long paste arrives whole. A failed batch stops the ones after it.
				let request = inputTail.current;
				for (let i = 0; i < messages.length; i += INPUT_BATCH) {
					const payload={pageId,messages:messages.slice(i,i+INPUT_BATCH),controlToken:token,demonstrationId:demoRef.current?.recording?demoRef.current.id:undefined};
					request=request.then(()=>postJson(INPUT_PATH,payload)).then(value=>{if(value.demonstration)setDemonstration(previous=>previous?.id===value.demonstration.id?{...value.demonstration,recording:previous.recording}:previous);});
				}
				// A lost lease ends control here; a network blip or a refused message does not.
				request=request.catch(error=>{if(LEASE_LOST.has(error.status))setControl(previous=>previous?.token===token?null:previous);setFlash(error.message);});
                inputTail.current=request;return request;
			}, [pageId,canControl,control?.token]);
			const send = useCallback((message) => {
				if(!canControl)return;
				const q = queueRef.current;
				const last = q[q.length - 1];
				if (message.type === 'mouseEvent' && message.event.type === 'mouseMoved' && last?.event?.type === 'mouseMoved') q[q.length - 1] = message;
				else if (message.type === 'mouseEvent' && message.event.type === 'mouseWheel' && last?.event?.type === 'mouseWheel') {
					q[q.length - 1] = { ...message, event: { ...message.event, deltaX: last.event.deltaX + message.event.deltaX, deltaY: last.event.deltaY + message.event.deltaY } };
				} else q.push(message);
				flushRef.current ??= setTimeout(flush, message.type === 'mouseEvent' && message.event.type === 'mouseMoved' ? INPUT_FLUSH_MS * 2 : INPUT_FLUSH_MS);
			}, [flush,canControl]);

			/** Page coordinates of a pointer event over the image. */
			const at = (e) => {
				const img = imgRef.current;
				const r = img.getBoundingClientRect();
				const sx = img.naturalWidth / (r.width || 1);
				const sy = img.naturalHeight / (r.height || 1);
				// Client and drawn sizes are both CSS pixels, so devicePixelRatio
				// cancels out; the image box is the frame (no letterbox inside it).
				return {
					x: Math.max(0, Math.min(img.naturalWidth - 1, Math.round((e.clientX - r.left) * sx))),
					y: Math.max(0, Math.min(img.naturalHeight - 1, Math.round((e.clientY - r.top) * sy))),
				};
			};
			const mouse = (type, e, extra = {}) => {
				if (!imgRef.current?.naturalWidth) return;
				const p = at(e);
				send({ type: 'mouseEvent', event: { type, x: p.x, y: p.y, button: extra.button ?? 'none', modifiers: modifiers(e), clickCount: extra.clickCount ?? 1, ...extra.more } });
			};

			// Wheel needs a non-passive listener to keep the panel from scrolling.
			useEffect(() => {
				const el = viewRef.current;
				if (!el) return undefined;
				const onWheel = (e) => {
					if (commenting || !imgRef.current?.naturalWidth || !e.target.closest?.('.stb-stage')) return;
					e.preventDefault();
					// Frame pixels, like the pointer, so the page moves with the gesture.
					const img = imgRef.current;
					const k = img.naturalWidth / (img.getBoundingClientRect().width || 1);
					const unit = wheelPixels(e, img.naturalHeight);
					mouse('mouseWheel', e, { more: { deltaX: Math.round(e.deltaX * unit * k), deltaY: Math.round(e.deltaY * unit * k) } });
				};
				el.addEventListener('wheel', onWheel, { passive: false });
				return () => el.removeEventListener('wheel', onWheel);
			});

			const onKey = (type) => (e) => {
				if (!canControl || commenting || pageId === null || e.target !== viewRef.current) return;
				if (e.key === 'Tab' && e.shiftKey) return;
				if (e.isComposing || isPasteKey(e)) return;
				e.preventDefault();
				const text = type === 'keyDown' ? keyText(e) : undefined;
				send({ type: 'keyEvent', event: { type, key: e.key, code: e.code, keyCode: e.keyCode, text, modifiers: modifiers(e) } });
			};
			const onPaste = (e) => {
				if (!canControl || commenting || pageId === null || e.target !== viewRef.current) return;
				const text = e.clipboardData?.getData('text/plain') ?? '';
				if (!text) return;
				e.preventDefault();
				// Inserted as text, not typed: a newline stays a newline and never
				// presses Enter (which would submit a form or a chat line by line).
				// 2000 code points per message stays under the route's 4000 UTF-16 limit.
				const chars = [...text.replace(/\r\n?/g, '\n')].slice(0, 20_000);
				for (let i = 0; i < chars.length; i += 2000) send({ type: 'insertText', event: { text: chars.slice(i, i + 2000).join('') } });
			};

			const navigate = (url) => {
				if(!canControl){setFlash('Take control before navigating.');return;}
				if (pageId === null) {
					void postJson(OPEN_PATH, { url, steel: state?.steel?.id, controlToken:control.token }).then((body) => {
						if (body?.pageId) {
							pickedRef.current = true;
							setPageId(body.pageId);
						}
					}).catch((error) => setFlash(error.message));
					return;
				}
				send({ type: 'navigation', event: { url } });
			};

			// Comment mode: drag a box (or click a point) on the page.
			const toBox = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
			const overlayDown = (e) => {
				if (!imgRef.current?.naturalWidth || box?.fixed) return;
				e.currentTarget.setPointerCapture?.(e.pointerId);
				const p = at(e);
				dragRef.current = p;
				setBox({ ...p, w: 0, h: 0 });
			};
			const overlayMove = (e) => {
				if (!dragRef.current) return;
				setBox(toBox(dragRef.current, at(e)));
			};
			const overlayUp = (e) => {
				if (!dragRef.current) return;
				const b = toBox(dragRef.current, at(e));
				dragRef.current = null;
				setBox({ ...b, fixed: true });
				setDraft('');
			};
			const cancelComment = () => {
				setBox(null);
				setDraft('');
			};
			useEffect(() => {
				if (!commenting) cancelComment();
			}, [commenting]);

            const makeCheck=async()=>{
                if(!box||!canControl)return;setBusy(true);
                try{const value=await postJson(INSPECT_PATH,{pageId,controlToken:control.token,...box});if(!value.element?.selector)throw new Error('Choose a visible page element.');
                    setAcceptance({label:draft.trim()||'Selected element is visible',kind:'visible',selector:value.element.selector,expected:'',url:value.element.url||meta.url});setCheckResult(null);setBox(null);setCommenting(false);
                }catch(error){setFlash(error.message);}finally{setBusy(false);}
            };
            const checkAction=async(save)=>{
                if(!acceptance||!canControl)return;setSessionBusy(true);
                try{const spec={label:acceptance.label,kind:acceptance.kind,selector:acceptance.selector,expected:['checked','enabled'].includes(acceptance.kind)?acceptance.expected!=='false':acceptance.expected};
                    const out=await postJson(WORK_PATH,{action:save?'assertion-save':'assertion-check',pageId,controlToken:control.token,spec,url:acceptance.url,name:acceptance.label});
                    if(save){setAcceptance(null);setWorkKind('procedures');setRevision(v=>v+1);setFlash('Saved a versioned acceptance procedure.');}else setCheckResult(out);
                }catch(error){setFlash(error.message);}finally{setSessionBusy(false);}
            };
            const demoAction=async(action)=>{
                if(!canControl)return;setSessionBusy(true);
                try{
                    if(action==='stop'){await flush();await inputTail.current;const out=await postJson(WORK_PATH,{action:'demonstration-read',id:demoRef.current.id,pageId,controlToken:control.token});setDemonstration({...out.demonstration,recording:false});return;}
                    const out=await postJson(WORK_PATH,{action:`demonstration-${action}`,id:demonstration?.id,expectedRevision:demonstration?.revision,name:demoName,spec:action==='save'?{label:'Recorded flow completion',kind:demoExpected.trim()?'text':'visible',selector:demoSelector,expected:demoExpected}:undefined,pageId,controlToken:control.token});
                    if(action==='start'){setDemonstration({...out.demonstration,recording:true});setDemoName('Recorded browser workflow');setDemoSelector('');setDemoExpected('');}else{setDemonstration(null);if(action==='save'){setWorkKind('procedures');setRevision(v=>v+1);}}
                }catch(error){setFlash(error.message);}finally{setSessionBusy(false);}
            };
			const addComment = async () => {
				if (!box || !draft.trim() || busy) return;
				setBusy(true);
				const n = ++countRef.current;
				const img = imgRef.current;
				const vw = img?.naturalWidth ?? 0;
				const vh = img?.naturalHeight ?? 0;
				const region = { x: box.x, y: box.y, w: box.w, h: box.h };
				const [element, shot] = await Promise.all([
					postJson(INSPECT_PATH, { controlToken: canControl ? control.token : undefined, pageId, ...region }).then((b) => b.element).catch(() => null),
					cropShot(img, region, n).catch(() => null),
				]);
				const point = region.w < 6 && region.h < 6;
				const lines = [
					fill(t('prompt.head'), { n, title: element?.title || meta.title || meta.url, url: element?.url || meta.url }),
					...draft.trim().split('\n').map((l) => `> ${l}`),
					element ? fill(t('prompt.element'), { element: describe(element) }) : null,
					point ? fill(t('prompt.point'), { x: region.x, y: region.y, vw, vh }) : fill(t('prompt.region'), { ...region, vw, vh }),
					!point && element?.regionText ? fill(t('prompt.text'), { text: element.regionText }) : null,
				].filter(Boolean);
				let ok = false;
				let message = 'comment.failed';
				try {
					const input = ctx.conversation.input.for(ctx.sessions.scope(sessionId));
					// While a message is being sent the composer is read-only and
					// setDraft is ignored: say so rather than claim it was added.
					const phase = input.state?.getSnapshot?.()?.phase;
					if (phase !== undefined && phase !== 'plain') {
						message = 'comment.busy';
					} else {
						const attached = shot !== null && dropOnComposer(shot);
						if (attached) lines.push(t('prompt.shot'));
						const text = lines.join('\n');
						const before = input.state?.getSnapshot?.()?.draft ?? '';
						input.setDraft(before.trim() ? `${before.replace(/\s+$/, '')}\n\n${text}` : text);
						const after = input.state?.getSnapshot?.()?.draft;
						ok = after === undefined || after.includes(lines[0]);
						if (ok) message = 'comment.added';
					}
				} catch (error) {
					console.error('steel-browser: could not fill the composer', error);
				}
				setBusy(false);
				setFlash(t(message));
				if (ok) {
					setPins((list) => [...list, { n, x: region.x + region.w / 2, y: region.y + region.h / 2, url: meta.url }]);
					setBox(null);
					setDraft('');
				}
			};
			useEffect(() => {
				if (flash === null) return undefined;
				const timer = setTimeout(() => setFlash(null), 2500);
				return () => clearTimeout(timer);
			}, [flash]);

			// Page pixels → drawn pixels inside the stage.
			const sx = dims.w ? dims.cw / dims.w : 1;
			const sy = dims.h ? dims.ch / dims.h : 1;

			const offline = state?.enabled && state.steel === null;
			/** What the view says when it has no page to show, and whether Retry helps. */
			const emptyView = (() => {
				if (offline || (!state && trouble)) {
					const kind = trouble?.kind ?? 'offline';
					if (kind !== 'offline') return { text: t(kind), retry: false };
					const why = trouble?.message ?? state?.error;
					const same = (why ?? '').replace(/\.$/, '') === t('offline').replace(/\.$/, '');
					return { text: why && !same ? `${t('offline')} (${why})` : t('offline'), retry: true };
				}
				if (streamDenied) return { text: t('stream.denied'), retry: true };
				if (!state) return { text: t('loading'), retry: false };
				if (state.steel?.status === 'none') return { text: t('empty.none'), retry: false };
				if (state.steel?.status === 'parked') return { text: t('empty.parked'), retry: false };
				return { text: t('empty'), retry: gone.length > 0 };
			})();
			const current = pages.find((p) => p.id === pageId);
			const title = meta.title || current?.title || '';

			const tabs = pages.length > 1
				? h('div', { className: 'stb-tabs', role: 'tablist' }, pages.map((p) => h('button', {
					key: p.id, type: 'button', role: 'tab', className: 'stb-tab', 'aria-selected': p.id === pageId, title: p.url,
					onClick: () => { pickedRef.current = true; setGone((list) => list.filter((id) => id !== p.id)); setPageId(p.id); setStreamKick((k) => k + 1); },
				}, p.favicon ? h('img', { className: 'stb-fav', src: p.favicon, alt: '', referrerPolicy: 'no-referrer' }) : h(GuideIcon, { size: 14, className: 'stb-fav' }),
				h('span', null, p.title || p.url || '…'))))
				: null;

			const bar = h('div', { className: 'stb-bar' },
				h('button', { type: 'button', className: 'stb-btn', title: t('back'), 'aria-label': t('back'), disabled: pageId === null, onClick: () => send({ type: 'navigation', event: { action: 'back' } }) }, h(BackIcon)),
				h('button', { type: 'button', className: 'stb-btn', title: t('forward'), 'aria-label': t('forward'), disabled: pageId === null, onClick: () => send({ type: 'navigation', event: { action: 'forward' } }) }, h(ForwardIcon)),
				h('button', { type: 'button', className: 'stb-btn', title: t('reload'), 'aria-label': t('reload'), disabled: pageId === null, onClick: () => send({ type: 'navigation', event: { action: 'refresh' } }) }, h(ReloadIcon)),
				h('input', {
					className: 'stb-url', 'aria-label': t('address'), value: address, spellCheck: false, placeholder: t('address'),
					onFocus: (e) => { editingRef.current = true; e.target.select(); },
					onBlur: () => { editingRef.current = false; setAddress(meta.url); },
					onChange: (e) => setAddress(e.target.value),
					onKeyDown: (e) => {
						if (e.key === 'Enter' && address.trim()) {
							navigate(address.trim());
							e.currentTarget.blur();
						} else if (e.key === 'Escape') {
							e.currentTarget.blur();
						}
					},
				}),
				h('button', { type: 'button', className: 'stb-btn', title: t('comment'), 'aria-pressed': commenting, disabled: !live, onClick: () => setCommenting((v) => !v) }, h(CommentIcon), t('comment')),
				state?.viewerUrl ? h('a', { className: 'stb-btn', href: `${state.viewerUrl}?session=${encodeURIComponent(state?.steel?.id||'')}`, target: '_blank', rel: 'noreferrer', title: t('viewer'), 'aria-label': t('viewer') }, h(ExternalIcon)) : null);

			const status = h('div', { className: 'stb-status' },
				h('span', { className: live ? 'stb-dot stb-dot--live' : stream === 'idle' ? 'stb-dot' : 'stb-dot stb-dot--wait' }),
				h('span', { 'data-stream': stream }, live ? t('live') : stream === 'reconnecting' ? t('reconnecting') : stream === 'connecting' ? t('connecting') : ''),
				trouble && !offline ? h('span', { className: 'stb-warn', role: 'status' }, t('state.retrying')) : null,
				title ? h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 } }, `· ${title}`) : null,
				used ? h('span', { style: { marginLeft: 'auto', flex: 'none' } }, fill(t('agent'), { tool: used.tool, ago: ago(t, Date.now() - used.at) })) : null,
				steelSessions.length > 1 || steelSessions.some((s) => s.mine) ? h('select', {
					className: 'stb-pick', 'aria-label': t('session'), title: t('session'),
					style: used ? undefined : { marginLeft: 'auto' },
					value: state?.steel?.id ?? '',
					onChange: (e) => { setSteelPick(e.target.value); setPageId(null); },
				}, steelSessions.map((s) => h('option', { key: s.id, value: s.id },
					s.mine ? t('session.mine') : s.name || (s.status === 'idle' ? t('session.idle') : fill(t('session.item'), { id: s.id.slice(0, 8) }))))) : null);

			const popLeft = box ? Math.min(Math.max(8, box.x * sx), Math.max(8, dims.cw - 308)) : 0;
			const popTop = box ? Math.min((box.y + box.h) * sy + 10, Math.max(8, dims.ch - 150)) : 0;

			const stage = h('div', { className: 'stb-stage', style: { display: pageId === null ? 'none' : undefined } },
				h('img', {
					ref: imgRef, className: 'stb-img', alt: title, draggable: false,
					onLoad: measure,
					onPointerDown: (e) => {
						if (commenting) return;
						viewRef.current?.focus({ preventScroll: true });
						e.currentTarget.setPointerCapture?.(e.pointerId);
						// Pointer events carry no click count: count presses close in time and place.
						const c = clickRef.current;
						const now = Date.now();
						c.count = now - c.at < 500 && Math.abs(e.clientX - c.x) < 5 && Math.abs(e.clientY - c.y) < 5 ? Math.min(c.count + 1, 3) : 1;
						Object.assign(c, { at: now, x: e.clientX, y: e.clientY });
						mouse('mousePressed', e, { button: BUTTONS[e.button] ?? 'left', clickCount: c.count });
					},
					onPointerUp: (e) => { if (!commenting) mouse('mouseReleased', e, { button: BUTTONS[e.button] ?? 'left', clickCount: clickRef.current.count || 1 }); },
					onPointerMove: (e) => { if (!commenting) mouse('mouseMoved', e, { button: e.buttons & 1 ? 'left' : 'none' }); },
					onContextMenu: (e) => e.preventDefault(),
				}),
				pins.map((p) => h('div', { key: p.n, className: 'stb-pin', style: { left: p.x * sx, top: p.y * sy } }, p.n)),
				commenting ? h('div', { className: 'stb-overlay', onPointerDown: overlayDown, onPointerMove: overlayMove, onPointerUp: overlayUp }) : null,
				box ? h('div', { className: 'stb-box', style: { left: box.x * sx, top: box.y * sy, width: Math.max(box.w * sx, 2), height: Math.max(box.h * sy, 2) } }) : null,
				box?.fixed ? h('div', { className: 'stb-pop', style: { left: popLeft, top: popTop }, onPointerDown: (e) => e.stopPropagation() },
					h('textarea', {
						autoFocus: true, value: draft, placeholder: t('comment.placeholder'),
						onChange: (e) => setDraft(e.target.value),
						onKeyDown: (e) => {
							if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void addComment(); }
							if (e.key === 'Escape') { e.preventDefault(); cancelComment(); }
						},
					}),
					h('div', { className: 'stb-pop-row' },
						h('button', { type: 'button', className: 'stb-btn', onClick: cancelComment }, t('comment.cancel')),
						h('button',{type:'button',className:'stb-btn',disabled:!canControl||busy,onClick:()=>void makeCheck()},'Make acceptance check'),
						h('button', { type: 'button', className: 'stb-primary', disabled: !draft.trim() || busy, onClick: () => void addComment() }, t('comment.add'))))
					: null);

			const inboxCard=card=>{
				const answer=workResolutions[card.id]?.revision===card.revision?workResolutions[card.id]:{};
				const change=(key,value)=>setWorkResolutions(previous=>({...previous,[card.id]:{...(previous[card.id]?.revision===card.revision?previous[card.id]:{}),revision:card.revision,[key]:value}}));
				return h('article',{key:card.id,className:'stb-work-card'},h('strong',null,card.title),h('small',null,card.status),card.description?h('p',null,card.description):null,
					card.kind==='review'?h('pre',null,JSON.stringify(card.details?.proposal??{},null,2)):null,
					card.status==='uncertain'?h('div',null,h('p',null,'Verify the previous action before resuming. An uncertain result is not a failed action.'),
						h('label',{className:'stb-procedure-field'},'Verified outcome',h('select',{value:answer.outcome||'',onChange:event=>change('outcome',event.target.value)},h('option',{value:''},'Choose after checking the destination'),h('option',{value:'applied'},'The action already occurred'),h('option',{value:'not_applied'},'The action did not occur'))),
						h('label',{className:'stb-procedure-field'},'Evidence',h('textarea',{value:answer.evidence||'',maxLength:4000,onChange:event=>change('evidence',event.target.value)}))):null,
					...(card.actions??[]).map(action=>h('button',{key:action,className:'stb-btn',disabled:sessionBusy||(action==='retry'&&(!canControl||control.steel!==card.sessionId||(card.status==='uncertain'&&(!answer.outcome||!answer.evidence?.trim())))),onClick:()=>action==='open'?(setSteelPick(card.sessionId),setPageId(null)):void workAction(card,action)},action==='approve'?'Approve displayed action':action==='reject'?'Reject':action==='answer'?'Mark resolved':action==='retry'?'Resume task':'Open browser')));
			};

			const connectorBanner = connector ? h('div', { className: 'stb-connector', role: 'alert' },
				h('p', null,
					connector.state === 'missing' ? t('connector.missing') : fill(t('connector.down'), { state: t(`connector.state.${connector.state}`) }),
					connector.error ? h('small', null, connector.error) : null,
					reconnectNote ? h('small', null, reconnectNote) : null),
				connector.reauth ? h('button', { type: 'button', className: 'stb-btn', onClick: () => void reconnectConnector() }, t('connector.reconnect')) : null,
				h('button', { type: 'button', className: 'stb-btn', onClick: () => void openConnectors() }, t('connector.open'))) : null;

			return h('div', { className: 'stb' },
				h('style', null, CSS),
				connectorBanner,
				tabs,
				bar,
				status,
				h('div',{className:'stb-control','aria-live':'polite'},h('strong',null,canControl?(renewing?t('control.renewing'):'You control this browser'):lease?`${lease.mode==='human'?'Human':'Agent'} control · ${lease.ownerId}`:'Observer mode'),
					canControl?h('button',{className:'stb-btn',disabled:sessionBusy,onClick:()=>void controlAction('release')},'Release control'):h('button',{className:'stb-primary',disabled:sessionBusy||!state?.steel?.id,onClick:()=>void controlAction(lease?'transfer':'acquire')},lease?'Take over control':'Take control')),
				explanation?.primary?h('div',{className:'stb-explanation'},h('strong',null,explanation.primary.title),h('p',null,explanation.primary.detail),explanation.primary.next?h('small',null,`Next: ${explanation.primary.next}`):null,explanation.lastAction?h('small',null,`Last action: ${explanation.lastAction.tool}`):null):null,
				handoff?.status==='waiting'?h('div',{className:'stb-handoff'},h('strong',null,handoff.reason),handoff.instructions?h('p',null,handoff.instructions):null,h('button',{className:'stb-btn',disabled:sessionBusy||!canControl,onClick:()=>void sessionAction('done')},'Done, continue'),h('button',{className:'stb-btn',disabled:sessionBusy||!canControl,onClick:()=>void sessionAction('cancel')},'Cancel request')):null,
				h('div',{className:'stb-session-tools'},state?.steel?.status==='live'?h('button',{className:'stb-btn',disabled:sessionBusy||!canControl,onClick:()=>void sessionAction('park')},'Park browser'):null,...['timeline','files'].map(kind=>h('button',{key:kind,className:'stb-btn','aria-pressed':historyKind===kind,onClick:()=>setHistoryKind(historyKind===kind?'':kind)},kind==='timeline'?'Activity':'Downloads'))),
				state?.steel?.status==='parked'?h('button',{className:'stb-btn',disabled:sessionBusy||!canControl,onClick:()=>void sessionAction('resume')},'Resume this browser'):null,
                h('div',{className:'stb-session-tools'},h('button',{className:'stb-btn',disabled:!canControl||sessionBusy||!!demonstration,onClick:()=>void demoAction('start')},'Record demonstration'),demonstration?.recording?h('button',{className:'stb-btn',disabled:sessionBusy,onClick:()=>void demoAction('stop')},`Stop recording (${demonstration.steps.length} steps)`):null),
                demonstration&&!demonstration.recording?h('section',{className:'stb-work'},h('strong',null,'Review recorded procedure'),h('p',null,'Clicks use semantic selectors and require review when replayed. Typed text becomes a run-time input; keystrokes are not saved.'),h('label',{className:'stb-procedure-field'},'Procedure name',h('input',{value:demoName,onChange:e=>setDemoName(e.target.value),maxLength:200})),h('label',{className:'stb-procedure-field'},'Completion element (CSS selector)',h('input',{value:demoSelector,onChange:e=>setDemoSelector(e.target.value),placeholder:'#confirmation'})),h('label',{className:'stb-procedure-field'},'Expected text (leave empty to check visibility)',h('input',{value:demoExpected,onChange:e=>setDemoExpected(e.target.value)})),...(demonstration.omissions||[]).map(note=>h('p',{key:note,role:'alert'},note)),h('pre',null,JSON.stringify({steps:demonstration.steps,inputs:demonstration.inputSchema},null,2)),h('button',{className:'stb-btn',disabled:sessionBusy,onClick:()=>void demoAction('discard')},'Discard recording'),h('button',{className:'stb-primary',disabled:sessionBusy||!demoName.trim()||!demoSelector.trim()||!demonstration.steps.length||!!demonstration.omissions.length,onClick:()=>void demoAction('save')},'Save reviewed procedure')):null,
                acceptance?h('section',{className:'stb-work'},h('strong',null,'Browser acceptance check'),h('label',{className:'stb-procedure-field'},'Check label',h('input',{value:acceptance.label,onChange:e=>{setAcceptance({...acceptance,label:e.target.value});setCheckResult(null);}})),h('label',{className:'stb-procedure-field'},'Check',h('select',{value:acceptance.kind,onChange:e=>{setAcceptance({...acceptance,kind:e.target.value,expected:e.target.value==='url'?acceptance.url:''});setCheckResult(null);}},...['visible','text','checked','enabled','url'].map(kind=>h('option',{key:kind,value:kind},kind)))),acceptance.kind!=='url'?h('label',{className:'stb-procedure-field'},'CSS selector',h('input',{value:acceptance.selector,onChange:e=>{setAcceptance({...acceptance,selector:e.target.value});setCheckResult(null);}})):null,acceptance.kind!=='visible'?h('label',{className:'stb-procedure-field'},'Expected value',h('input',{value:acceptance.expected,onChange:e=>{setAcceptance({...acceptance,expected:e.target.value});setCheckResult(null);},placeholder:['checked','enabled'].includes(acceptance.kind)?'true or false':'Expected text or URL'})):null,h('button',{className:'stb-btn',disabled:sessionBusy||!canControl,onClick:()=>void checkAction(false)},'Check current page'),h('button',{className:'stb-primary',disabled:sessionBusy||!canControl,onClick:()=>void checkAction(true)},'Save as procedure'),h('button',{className:'stb-btn',onClick:()=>{setAcceptance(null);setCheckResult(null);}},'Close check'),checkResult?h('article',null,h('strong',null,checkResult.result?.status),h('pre',null,JSON.stringify(checkResult.result,null,2)),h('small',null,`Check revision ${checkResult.revision}`),checkResult.evidence?.data?h('img',{style:{maxWidth:'100%'},alt:'Acceptance check evidence',src:`data:image/jpeg;base64,${checkResult.evidence.data}`}):null):null):null,
				h('div',{className:'stb-session-tools'},...['inbox','procedures','receipts'].map(kind=>h('button',{key:kind,className:'stb-btn','aria-pressed':workKind===kind,onClick:()=>setWorkKind(workKind===kind?'':kind)},kind==='inbox'?'Work inbox':kind==='procedures'?'Procedures':'Completion receipts'))),
				workKind?h('div',{className:'stb-work'},work?.error?h('p',null,work.error):workKind==='inbox'?(work?.items?.length?work.items.map(inboxCard):h('p',null,'No work needs attention.')):workKind==='receipts'?(work?.receipts?.length?work.receipts.map(receipt=>h('article',{key:receipt.id,className:'stb-work-card'},h('strong',null,receipt.status==='verified'?'Verified completion':receipt.status==='uncertain'?'Outcome uncertain':receipt.status==='failed'?'Task failed':'Waiting for completion'),h('p',null,receipt.summary),...(receipt.assertions??[]).map(check=>h('div',{key:check.id},`${check.label}: ${check.status}`,check.reason?h('small',null,check.reason):null)),receipt.sessionId?h('button',{className:'stb-btn',onClick:()=>{setSteelPick(receipt.sessionId);setPageId(null);}},'Open browser'):null)):h('p',null,'No completion receipts yet.')):(work?.procedures?.length?work.procedures.map(item=>h('article',{key:item.id,className:'stb-work-card'},h('strong',null,item.name),h('small',null,`Version ${item.version}`),h('p',null,item.description),h('button',{className:'stb-btn',onClick:()=>{setProcedure(item);procedureAttempt.current=null;setProcedureInputs(JSON.stringify(Object.fromEntries(Object.entries(item.inputSchema?.properties??{}).filter(([,rule])=>rule.default!==undefined).map(([key,rule])=>[key,rule.default])),null,2));}},'Configure run'))):h('p',null,'No reusable procedures yet.')),work?.unavailable?.length?h('small',null,`Unavailable: ${work.unavailable.join(', ')}`):null):null,
				procedure?h('div',{className:'stb-work'},h('strong',null,`Run ${procedure.name}`),
					...Object.entries(procedure.inputSchema?.properties??{}).map(([key,rule])=>h('p',{key},h('strong',null,rule.title||key),` (${rule.type||'value'}${procedure.inputSchema?.required?.includes(key)?', required':''})`,rule.description?` - ${rule.description}`:'',rule.enum?` · Choices: ${rule.enum.map(value=>JSON.stringify(value)).join(', ')}`:'')),
					h('label',{className:'stb-procedure-field'},'Inputs (JSON)',h('textarea',{'aria-label':'Procedure inputs JSON',rows:7,value:procedureInputs,onChange:e=>setProcedureInputs(e.target.value)})),h('p',null,'Runs in a new isolated browser.'),h('button',{className:'stb-btn',onClick:()=>setProcedure(null)},'Cancel'),h('button',{className:'stb-primary',disabled:sessionBusy,onClick:()=>void runProcedure()},'Start procedure')):null,
				historyKind?h('div',{className:'stb-history'},history?.error?h('p',null,history.error):historyKind==='timeline'?(history?.entries?.length?[...history.entries].reverse().slice(0,30).map(entry=>h('div',{className:'stb-history-row',key:entry.seq},entry.tool||entry.kind,h('small',null,`${new Date(entry.at).toLocaleTimeString()} · ${entry.title||entry.url||entry.status||''}`),entry.screenshot?h('a',{href:`${SESSION_PATH}?steel=${encodeURIComponent(state?.steel?.id||'')}&action=screenshot&seq=${entry.seq}`,target:'_blank',rel:'noreferrer'},h('img',{className:'stb-history-shot',src:`${SESSION_PATH}?steel=${encodeURIComponent(state?.steel?.id||'')}&action=screenshot&seq=${entry.seq}`,alt:`Screenshot for ${entry.tool||entry.kind}`,loading:'lazy'})):null)):h('p',null,'No activity yet.')):(history?.data?.length?history.data.map(file=>h('div',{className:'stb-history-row',key:file.path},h('a',{href:`${SESSION_PATH}?steel=${encodeURIComponent(state?.steel?.id||'')}&action=file&path=${encodeURIComponent(file.path)}`,target:'_blank',rel:'noreferrer'},file.path),h('small',null,`${Math.ceil(file.size/1024)} KB`))):h('p',null,'No downloads yet.'))):null,
				state?.steel?.parked?.length?h('div',{className:'stb-parked'},h('small',null,'Saved for later'),state.steel.parked.map(item=>h('div',{key:item.id},h('span',null,item.name||item.id.slice(0,8)),h('button',{className:'stb-btn',disabled:sessionBusy,onClick:()=>{setSteelPick(item.id);setPageId(null);}},'Open saved browser')))):null,
				h('div', {
					ref: viewRef, className: 'stb-view', tabIndex: 0,
					onKeyDown: onKey('keyDown'), onKeyUp: onKey('keyUp'), onPaste,
				},
				pageId === null ? h('div', { className: 'stb-empty', role: 'status' }, emptyView.text,
					emptyView.retry ? h('button', { type: 'button', className: 'stb-primary', onClick: retryNow }, t('retry')) : null) : null,
				pageId !== null && !hasFrame ? h('div', { className: 'stb-empty', role: 'status' }, t('connecting')) : null,
				stage,
				pageId !== null && hasFrame && stream === 'reconnecting' ? h('div', { className: 'stb-reconnect', role: 'status' },
					h('span', null, t('reconnecting')),
					h('button', { type: 'button', className: 'stb-primary', onClick: () => setStreamKick((k) => k + 1) }, t('retry'))) : null,
				commenting && !box ? h('div', { className: 'stb-hint' }, t('comment.hint')) : null,
				flash ? h('div', { className: 'stb-msg' }, flash) : null));
		}

		/** The tab chip: the page's title once known. */
		function Title(props) {
			return h('span', null, props.t('tab'));
		}

		/**
		 * Add the tab when the on-screen session's agent starts using Steel while
		 * the right sidebar is showing.
		 */
		function watchAgent(ctx) {
			let timer = null;
			let alive = true;
			const abort = new AbortController();
			const tick = async () => {
				try {
					const sessionId = ctx.sidebarRight.mounted?.getSnapshot?.();
					if (sessionId && document.visibilityState === 'visible') {
						const body = await getJson(`${ACTIVITY_PATH}?sessionId=${encodeURIComponent(sessionId)}`,{signal:abort.signal});
						const at = body?.used?.at;
						const tool = body?.used?.tool;
						const stored = storage.get(SEEN_KEY + sessionId);
						const seen = Number(stored ?? 0);
						// Only the browser_* tools drive this chat's browser; web_* tools
						// (search, one-shot page reads) have nothing to show in the panel.
						const browsing = typeof tool === 'string' && tool.startsWith('browser_');
						if (alive && browsing && typeof at === 'number' && at > seen && ctx.sidebarRight.mounted.getSnapshot() === sessionId) {
							storage.set(SEEN_KEY + sessionId, String(at));
							// A chat this browser has never watched opens the tab only for
							// a call happening now, not for one from an earlier visit.
							const fresh = stored !== null || Date.now() - at <= FRESH_ACTIVITY_MS;
							const open = (ctx.sidebarRight.openTabs?.getSnapshot?.() ?? []).some((tb) => tb.sessionId === sessionId && tb.kind === KIND);
							// A first call, or a new burst after a quiet spell, adds the
							// browser to a sidebar that is already showing; calls within a
							// burst leave a closed tab closed. A collapsed sidebar stays
							// collapsed: opening it there would seed a fresh column with the
							// browser alone, and the sidebar must open on its Start page.
							if (fresh && at - seen > REOPEN_AFTER_MS && !open && ctx.sidebarRight.isExpanded()) {
								ctx.sidebarRight.openTab(KIND);
							}
						}
					}
				} catch { /* next tick */ }
				if (alive) timer = setTimeout(tick, POLL_MS);
			};
			timer = setTimeout(tick, POLL_MS);
			return () => {
				alive = false;
				abort.abort();
				clearTimeout(timer);
			};
		}

		/**
		 * Client plugin body: dictionaries; then, once the Host half says this dsh
		 * has Steel, the tab type, its body and title, and the agent watcher.
		 */
		function apply(ctx) {
			ctx.effect(() => {
				const disposers = [];
				try {
					for (const [locale, dict] of DICTIONARIES) disposers.push(ctx.locale.register(NS, locale, dict));
				} catch (error) {
					for (const dispose of disposers.reverse()) dispose();
					throw error;
				}
				return () => {
					for (const dispose of disposers) dispose();
				};
			}, 'steel-browser: dictionaries');

			const t = ctx.locale.bind(NS);

			ctx.effect(() => {
				let alive = true;
				let retry = null;
				const disposers = [];
				// Whether this dsh has Steel for this person. A refusal (not an admin,
				// not configured) is final; a network failure or a restarting server is
				// retried with backoff, so one blip at load does not hide the tab.
				const probe = (attempt) => getJson(STATE_PATH)
					.catch((error) => {
						const final = error?.status === 401 || error?.status === 403 || error?.status === 404 || /not configured/i.test(error?.message ?? '');
						if (alive && !final) retry = setTimeout(() => void probe(attempt + 1), backoff(attempt, 2000, PROBE_RETRY_MAX_MS));
						return { enabled: false };
					})
					.then((answer) => {
						const setup = Array.isArray(answer?.setup) && answer.setup.length ? answer.setup : null;
						if (alive && answer?.enabled !== true && setup) {
							// A dsh of one's own without Steel: the tab says what to set.
							const SetupBody = () => h('div', { style: { padding: '16px', lineHeight: 1.5 } },
								h('strong', null, 'Steel browser: not configured'),
								h('p', null, 'This tab shows a self-hosted Steel browser. Set these variables in the environment dsh starts with, then restart dsh:'),
								h('ul', null, setup.map((name) => h('li', { key: name }, h('code', null, name)))),
								h('p', null, 'The agent drives the browser through a Steel MCP connector of your own.'));
							disposers.push(ctx.sidebarRightTabs.register({ id: TYPE_ID, kind: KIND, priority: 'extension', title: () => t('tab') }));
							disposers.push(ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({ name: 'sidebar.right.pane.tab', key: TYPE_ID }, SetupBody)));
							disposers.push(ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({ name: 'sidebar.right.pane.tab.title', key: TYPE_ID, inject: () => ({ t }) }, Title)));
							return;
						}
						if (!alive || answer?.enabled !== true) return;
						disposers.push(ctx.sidebarRightTabs.register({
							id: TYPE_ID,
							kind: KIND,
							priority: 'extension',
							title: () => t('tab'),
							guide: [{
								id: 'open',
								order: 35,
								title: () => t('guide.title'),
								description: () => t('guide.description'),
								icon: GuideIcon,
							}],
						}));
						disposers.push(ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
							name: 'sidebar.right.pane.tab',
							key: TYPE_ID,
							inject: (sessionId) => ({ t, ctx, sessionId }),
						}, SteelBrowserBody)));
						disposers.push(ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
							name: 'sidebar.right.pane.tab.title',
							key: TYPE_ID,
							inject: () => ({ t }),
						}, Title)));
						disposers.push(watchAgent(ctx));
					});
				void probe(0);
				return () => {
					alive = false;
					clearTimeout(retry);
					for (const dispose of disposers.reverse()) if (typeof dispose === 'function') dispose();
				};
			}, 'steel-browser: sidebar tab');
		}

		return { inject: ['slots', 'locale', 'sessions', 'conversation', 'sidebarRight', 'sidebarRightTabs'], apply };
	},
});
