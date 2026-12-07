/**
 * mcp-connectors: Client half.
 *
 * Adds Settings -> MCP connectors, where the operator registers MCP
 * servers (stdio command or Streamable HTTP endpoint), edits them,
 * enables/disables them, and watches their live state: configured, connecting,
 * connected with the discovered tool names, or error with the bridge's last
 * message. It talks to the Host half through the exact
 * Fetch routes under `/api/mcp-connectors`, polls while it is mounted so
 * connector state stays current, and never receives a secret value: the Host
 * replaces every env and header value with the mask sentinel, and submitting
 * that sentinel unchanged keeps the stored value.
 *
 * The module follows the bundle conventions of this deployment: it registers
 * itself through `window.__ModuleLoader__.load`, declares `slots` and `locale`
 * as injected client services, registers its dictionaries for English and
 * Simplified Chinese, and registers into the `settings.section` slot declared by
 * the shipped settings plugin. Styling uses only `--dsw-alias-*` theme tokens, so the
 * surface follows the active theme without a stylesheet build step.
 */

window.__ModuleLoader__.load({
	id: '@local/mcp-connectors',
	factory: (require) => {
		const React = require('react');

		/** Locale namespace shared with the Host half and used by the settings section. */
		const NS = 'mcp-connectors';
		/** Host routes driven by this section. */
		const LIST_PATH = '/api/mcp-connectors/connectors';
		const UPDATE_PATH = '/api/mcp-connectors/connectors/update';
		const DELETE_PATH = '/api/mcp-connectors/connectors/delete';
		const TOGGLE_PATH = '/api/mcp-connectors/connectors/toggle';
		const OAUTH_START_PATH = '/api/mcp-connectors/oauth/start';
		const OAUTH_DISCONNECT_PATH = '/api/mcp-connectors/oauth/disconnect';
		/** How often the mounted section refreshes connector state. */
		const POLL_MS = 3000;
		/** Fallback mask until the Host reports its own sentinel. */
		const DEFAULT_MASK = '••••••••';
		/** Same server-name rule the Host enforces; the name is the tool namespace. */
		const NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
		const JSON_HEADERS = { 'content-type': 'application/json' };

		/** English copy. */
		const en = {
			nav: 'MCP connectors',
			title: 'MCP connectors',
			intro: 'Register Model Context Protocol servers. Enabled servers expose their tools to every agent session as mcp__<name>__<tool>, and their resources through the shared MCP resource tools.',
			add: 'Add server',
			refresh: 'Refresh',
			loading: 'Loading connectors…',
			empty: 'No servers registered yet.',
			emptyHint: 'Add a server to give sessions its tools.',
			loadFailed: 'Could not load connectors:',
			retry: 'Retry',
			saveFailed: 'Could not save:',
			deleteFailed: 'Could not delete:',
			toggleFailed: 'Could not change the state:',
			limitReached: 'The connector limit has been reached.',
			form: {
				createTitle: 'New server',
				editTitle: 'Edit server',
				name: 'Name',
				nameHint: 'Tool namespace: 1-32 letters, digits, "_" or "-". Renaming changes tool names.',
				transport: 'Transport',
				transportStdio: 'Local process (stdio)',
				transportHttp: 'Streamable HTTP',
				command: 'Command',
				commandHint: 'Executable to spawn; arguments go below, one per line. No shell is involved.',
				args: 'Arguments',
				argsHint: 'One argument per line; blank lines are ignored.',
				env: 'Environment variables',
				envHint: 'Extra variables for the child process. Values are stored on the Host and never sent to this page.',
				cwd: 'Working directory',
				cwdHint: 'Optional absolute path; a leading "~" expands to the Host home directory.',
				url: 'URL',
				urlHint: 'MCP endpoint; http:// or https://.',
				auth: 'Authentication',
				authNone: 'None (headers only)',
				authOauth: 'OAuth 2.0 (browser sign-in)',
				authHint: 'OAuth discovers the server, registers this Harness as a client, and stores the token on the Host.',
				scopes: 'OAuth scopes',
				scopesHint: 'Optional, space separated. Empty uses the scopes the server advertises.',
				headers: 'Headers',
				headersHint: 'Extra request headers. Values are stored on the Host and never sent to this page.',
				timeout: 'Tool call timeout (ms)',
				timeoutHint: 'Between 1000 and 600000.',
				enabled: 'Enabled',
				enabledHint: 'Start this server and keep it running while enabled.',
				addRow: 'Add row',
				removeRow: 'Remove',
				key: 'Key',
				value: 'Value',
				save: 'Save',
				saving: 'Saving…',
				cancel: 'Cancel',
				invalidName: 'Use 1-32 letters, digits, "_" or "-".',
				invalidCommand: 'Enter the executable to spawn.',
				invalidUrl: 'Enter an http:// or https:// URL.',
				invalidAuth: 'Choose an authentication mode.',
				invalidTimeout: 'Enter a whole number between 1000 and 600000.',
			},
			status: {
				disabled: 'Disabled',
				configured: 'Configured',
				connecting: 'Connecting…',
				ready: 'Connected',
				error: 'Error',
				retrying: 'Retrying (attempt {attempt})',
				retryingAt: 'Retrying at {time} (attempt {attempt})',
			},
			details: {
				target: 'Target',
				env: 'Environment',
				headers: 'Headers',
				cwd: 'Working directory',
				timeout: 'Timeout',
				auth: 'Authorization',
				scopes: 'Scopes',
				tools: 'Tools',
				toolsCount: '{count} discovered',
				noTools: 'No tools discovered',
				error: 'Last error',
			},
			github: {
				badge: 'GitHub sign-in',
				signedInAs: 'Your GitHub sign-in ({login}), the one Add workspace clones with',
				signedIn: 'Your GitHub sign-in, the one Add workspace clones with',
				notSignedIn: 'Not signed in to GitHub. Sign in from Add workspace, Clone from GitHub.',
			},
			oauth: {
				badge: 'OAuth',
				connected: 'Authorized',
				notAuthorized: 'Not authorized',
				expiresAt: 'expires {time}',
				authorize: 'Authorize',
				reconnect: 'Reconnect',
				disconnect: 'Disconnect',
				popupBlocked: 'The browser blocked the sign-in window. Open this URL: {url}',
				startFailed: 'Could not start authorization:',
				disconnectFailed: 'Could not disconnect:',
			},
			edit: 'Edit',
			enable: 'Enable',
			disable: 'Disable',
			delete: 'Delete',
			confirmDelete: 'Confirm delete',
			registryPath: 'Registry: {path}',
			footer: 'Saving a connector restarts it immediately; disabling or deleting stops it.',
			transport: {
				stdio: 'stdio',
				http: 'http',
			},
		};

		/** Simplified Chinese copy. */
		const zh = {
			nav: 'MCP 连接器',
			title: 'MCP 连接器',
			intro: '注册 Model Context Protocol 服务器。启用的服务器会把工具以 mcp__<名称>__<工具> 的形式提供给所有 agent 会话，其资源则通过共享的 MCP 资源工具读取。',
			add: '添加服务器',
			refresh: '刷新',
			loading: '正在加载连接器…',
			empty: '尚未注册服务器。',
			emptyHint: '添加一个服务器，让会话可以使用它的工具。',
			loadFailed: '无法加载连接器：',
			retry: '重试',
			saveFailed: '无法保存：',
			deleteFailed: '无法删除：',
			toggleFailed: '无法切换状态：',
			limitReached: '已达到连接器数量上限。',
			form: {
				createTitle: '新服务器',
				editTitle: '编辑服务器',
				name: '名称',
				nameHint: '工具命名空间：1-32 个字母、数字、"_" 或 "-"。重命名会改变工具名称。',
				transport: '传输方式',
				transportStdio: '本地进程（stdio）',
				transportHttp: 'Streamable HTTP',
				command: '命令',
				commandHint: '要启动的可执行文件；参数在下方每行一个。不经过 shell。',
				args: '参数',
				argsHint: '每行一个参数；空行会被忽略。',
				env: '环境变量',
				envHint: '子进程的额外变量。值保存在 Host 上，不会发送到本页面。',
				cwd: '工作目录',
				cwdHint: '可选的绝对路径；开头的 "~" 会展开为 Host 用户主目录。',
				url: 'URL',
				urlHint: 'MCP 端点；http:// 或 https://。',
				auth: '身份验证',
				authNone: '无（仅请求头）',
				authOauth: 'OAuth 2.0（浏览器登录）',
				authHint: 'OAuth 会发现服务器、把本 Harness 注册为客户端，并把令牌保存在 Host 上。',
				scopes: 'OAuth 范围',
				scopesHint: '可选，以空格分隔。留空则使用服务器公布的范围。',
				headers: '请求头',
				headersHint: '额外的请求头。值保存在 Host 上，不会发送到本页面。',
				timeout: '工具调用超时（毫秒）',
				timeoutHint: '取值 1000 到 600000。',
				enabled: '启用',
				enabledHint: '启用期间启动该服务器并保持运行。',
				addRow: '添加一行',
				removeRow: '删除',
				key: '键',
				value: '值',
				save: '保存',
				saving: '正在保存…',
				cancel: '取消',
				invalidName: '请使用 1-32 个字母、数字、"_" 或 "-"。',
				invalidCommand: '请输入要启动的可执行文件。',
				invalidUrl: '请输入 http:// 或 https:// URL。',
				invalidAuth: '请选择身份验证方式。',
				invalidTimeout: '请输入 1000 到 600000 之间的整数。',
			},
			status: {
				disabled: '已禁用',
				configured: '已配置',
				connecting: '正在连接…',
				ready: '已连接',
				error: '错误',
				retrying: '正在重试（第 {attempt} 次）',
				retryingAt: '将于 {time} 重试（第 {attempt} 次）',
			},
			details: {
				target: '目标',
				env: '环境变量',
				headers: '请求头',
				cwd: '工作目录',
				timeout: '超时',
				auth: '授权',
				scopes: '范围',
				tools: '工具',
				toolsCount: '已发现 {count} 个',
				noTools: '未发现工具',
				error: '最近错误',
			},
			github: {
				badge: 'GitHub 登录',
				signedInAs: '你的 GitHub 登录（{login}），即“添加工作区”克隆所用的登录',
				signedIn: '你的 GitHub 登录，即“添加工作区”克隆所用的登录',
				notSignedIn: '尚未登录 GitHub。请在“添加工作区”的“从 GitHub 克隆”中登录。',
			},
			oauth: {
				badge: 'OAuth',
				connected: '已授权',
				notAuthorized: '未授权',
				expiresAt: '{time} 过期',
				authorize: '授权',
				reconnect: '重新授权',
				disconnect: '断开授权',
				popupBlocked: '浏览器阻止了登录窗口。请打开此 URL：{url}',
				startFailed: '无法开始授权：',
				disconnectFailed: '无法断开授权：',
			},
			edit: '编辑',
			enable: '启用',
			disable: '禁用',
			delete: '删除',
			confirmDelete: '确认删除',
			registryPath: '注册表：{path}',
			footer: '保存连接器会立即重启它；禁用或删除会停止它。',
			transport: {
				stdio: 'stdio',
				http: 'http',
			},
		};

		/**
		 * Flatten a nested copy tree into the flat key-to-template dictionary the
		 * locale service expects (`form.name`, `status.ready`, ...).
		 * @param source - nested copy object.
		 * @param prefix - key prefix accumulated so far.
		 * @returns the flat dictionary.
		 */
		function flattenDictionary(source, prefix = '') {
			const flat = {};
			for (const [key, value] of Object.entries(source)) {
				const path = prefix === '' ? key : `${prefix}.${key}`;
				if (typeof value === 'string') flat[path] = value;
				else if (value !== null && typeof value === 'object' && !Array.isArray(value)) Object.assign(flat, flattenDictionary(value, path));
			}
			return flat;
		}

		/** Dictionaries registered for both shipped browser locales. */
		const DICTIONARIES = [
			['en', flattenDictionary(en)],
			['zh', flattenDictionary(zh)],
		];

		/** Section styling; colors come only from `--dsw-alias-*` theme tokens. */
		const CSS = `
.mc-root { display: flex; flex-direction: column; gap: 14px; color: var(--dsw-alias-label-primary); font-size: 13px; }
.mc-header { display: flex; flex-direction: column; gap: 4px; }
.mc-title { margin: 0; font-size: 16px; font-weight: 600; }
.mc-intro { margin: 0; color: var(--dsw-alias-label-secondary); line-height: 1.5; }
.mc-toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.mc-meta { color: var(--dsw-alias-label-secondary); font-size: 12px; }
.mc-btn { appearance: none; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); border-radius: 6px; padding: 5px 10px; font: inherit; font-size: 12px; cursor: pointer; }
.mc-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.mc-btn:disabled { opacity: 0.55; cursor: default; }
.mc-btn-primary { background: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-label-primary-inverted); }
.mc-btn-danger { color: var(--dsw-alias-state-error-primary); border-color: var(--dsw-alias-state-error-primary); }
.mc-btn-confirm { background: var(--dsw-alias-state-error-primary); border-color: var(--dsw-alias-state-error-primary); color: var(--dsw-alias-label-primary-inverted); }
.mc-btn-small { padding: 3px 8px; font-size: 11px; }
.mc-banner { border: 1px solid var(--dsw-alias-state-error-primary); color: var(--dsw-alias-state-error-primary); background: var(--dsw-alias-bg-layer-1); border-radius: 6px; padding: 8px 10px; line-height: 1.5; }
.mc-empty { border: 1px dashed var(--dsw-alias-border-l2); border-radius: 8px; padding: 20px; text-align: center; color: var(--dsw-alias-label-secondary); }
.mc-empty p { margin: 0 0 6px; }
.mc-list { display: flex; flex-direction: column; gap: 10px; }
.mc-card { border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); border-radius: 8px; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
.mc-card-head { display: flex; gap: 12px; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; }
.mc-card-title { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.mc-card-actions { display: flex; gap: 6px; flex-wrap: wrap; }
.mc-name { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-weight: 600; font-size: 13px; }
.mc-badge { font-size: 11px; padding: 2px 7px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2); color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-2); }
.mc-state-disabled { color: var(--dsw-alias-label-tertiary); }
.mc-state-configured { color: var(--dsw-alias-label-secondary); }
.mc-state-connecting { color: var(--dsw-alias-state-warn-primary); }
.mc-state-ready { color: var(--dsw-alias-state-success-primary); }
.mc-state-error { color: var(--dsw-alias-state-error-primary); }
.mc-detail { display: grid; grid-template-columns: 110px minmax(0, 1fr); gap: 4px 10px; margin: 0; font-size: 12px; }
.mc-detail dt { color: var(--dsw-alias-label-secondary); }
.mc-detail dd { margin: 0; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }
.mc-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.mc-error { color: var(--dsw-alias-state-error-primary); font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
.mc-hint { color: var(--dsw-alias-label-tertiary); font-size: 12px; margin: 0; }
.mc-tools { display: flex; flex-wrap: wrap; gap: 6px; max-height: 120px; overflow: auto; margin-top: 4px; }
.mc-tool { border: 1px solid var(--dsw-alias-border-l1); border-radius: 4px; padding: 1px 6px; font-size: 11px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: var(--dsw-alias-label-secondary); }
.mc-editor { border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; padding: 14px; display: flex; flex-direction: column; gap: 12px; background: var(--dsw-alias-bg-layer-1); }
.mc-editor-title { margin: 0; font-size: 14px; font-weight: 600; }
.mc-form-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; }
.mc-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.mc-label { font-size: 12px; font-weight: 500; color: var(--dsw-alias-label-primary); }
.mc-field-hint { color: var(--dsw-alias-label-tertiary); font-size: 12px; margin: 0; line-height: 1.4; }
.mc-input, .mc-select, .mc-textarea { box-sizing: border-box; width: 100%; border: 1px solid var(--dsw-alias-border-l2); border-radius: 6px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; padding: 6px 8px; }
.mc-textarea { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; min-height: 72px; resize: vertical; }
.mc-input:focus, .mc-select:focus, .mc-textarea:focus { outline: 1px solid var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); }
.mc-check { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.mc-rows { display: flex; flex-direction: column; gap: 6px; }
.mc-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr) auto; gap: 6px; }
.mc-actions { display: flex; gap: 8px; justify-content: flex-end; }
.mc-footer { color: var(--dsw-alias-label-tertiary); font-size: 12px; }
`;

		/**
		 * @param error - thrown value.
		 * @returns its message or a string fallback.
		 */
		function messageOf(error) {
			return error instanceof Error ? error.message : String(error);
		}

		/**
		 * Fetch one Host route and decode the JSON envelope.
		 * @param path - route path with optional query string.
		 * @param init - optional fetch init.
		 * @returns the decoded body.
		 */
		async function api(path, init) {
			const response = await fetch(path, {
				cache: 'no-store',
				credentials: 'same-origin',
				...init,
			});
			let body = null;
			try {
				body = await response.json();
			} catch {
				// Non-JSON error bodies fall back to the status code.
			}
			if (!response.ok) {
				throw new Error(typeof body?.error === 'string' ? body.error : `HTTP ${response.status}`);
			}
			return body;
		}

		/**
		 * @param text - textarea content.
		 * @returns one argument per non-blank line, trimmed.
		 */
		function linesToArgs(text) {
			return String(text ?? '')
				.split('\n')
				.map((line) => line.trim())
				.filter((line) => line !== '');
		}

		/**
		 * Convert editor rows into a secret map, dropping rows without a key.
		 * @param rows - editor rows.
		 * @returns the key/value map.
		 */
		function rowsToMap(rows) {
			const map = {};
			for (const row of rows) {
				const key = String(row.key ?? '').trim();
				if (key === '') continue;
				map[key] = String(row.value ?? '');
			}
			return map;
		}

		/**
		 * @returns a blank editor draft.
		 */
		function emptyDraft() {
			return {
				id: null,
				name: '',
				transport: 'stdio',
				command: '',
				argsText: '',
				envRows: [],
				cwd: '',
				url: '',
				headerRows: [],
				auth: 'none',
				scopesText: '',
				toolCallTimeoutMs: 60000,
				enabled: true,
			};
		}

		/**
		 * Build an editor draft from a Host connector description. Secret values
		 * arrive as the mask sentinel; submitting them unchanged keeps the stored
		 * values.
		 * @param connector - connector description from the Host.
		 * @returns the draft.
		 */
		function draftFrom(connector) {
			return {
				id: connector.id,
				name: connector.name ?? '',
				transport: connector.transport === 'streamable-http' ? 'streamable-http' : 'stdio',
				command: connector.command ?? '',
				argsText: Array.isArray(connector.args) ? connector.args.join('\n') : '',
				envRows: Object.entries(connector.env ?? {}).map(([key, value]) => ({ key, value })),
				cwd: connector.cwd ?? '',
				url: connector.url ?? '',
				headerRows: Object.entries(connector.headers ?? {}).map(([key, value]) => ({ key, value })),
				auth: connector.auth === 'oauth' || connector.auth === 'github' ? connector.auth : 'none',
				scopesText: Array.isArray(connector.oauthScopes) ? connector.oauthScopes.join(' ') : '',
				toolCallTimeoutMs: Number.isInteger(connector.toolCallTimeoutMs) ? connector.toolCallTimeoutMs : 60000,
				enabled: connector.enabled !== false,
			};
		}

		/**
		 * Build the Host request body from an editor draft.
		 * @param draft - editor draft.
		 * @returns the wire payload.
		 */
		function payloadFromDraft(draft) {
			return {
				name: draft.name.trim(),
				transport: draft.transport,
				command: draft.command,
				args: linesToArgs(draft.argsText),
				env: rowsToMap(draft.envRows),
				cwd: draft.cwd.trim(),
				url: draft.url.trim(),
				headers: rowsToMap(draft.headerRows),
				// The GitHub sign-in is kept as it is: the form has no field for it.
				auth: draft.auth === 'github' ? 'github' : draft.transport === 'streamable-http' && draft.auth === 'oauth' ? 'oauth' : 'none',
				oauthScopes: draft.transport === 'streamable-http' && draft.auth === 'oauth'
					? draft.scopesText.split(/\s+/).filter((scope) => scope !== '')
					: [],
				enabled: draft.enabled === true,
				toolCallTimeoutMs: Number(draft.toolCallTimeoutMs),
			};
		}

		/**
		 * Validate an editor draft locally; the Host validates again.
		 * @param draft - editor draft.
		 * @param t - bound translation function.
		 * @returns an error message, or null when the draft looks valid.
		 */
		function validateDraft(draft, t) {
			if (!NAME_PATTERN.test(draft.name.trim())) return t('form.invalidName');
			if (draft.transport === 'stdio' && draft.command.trim() === '') return t('form.invalidCommand');
			if (draft.transport === 'streamable-http') {
				const url = draft.url.trim();
				let valid = false;
				try {
					const parsed = new URL(url);
					valid = parsed.protocol === 'http:' || parsed.protocol === 'https:';
				} catch {
					valid = false;
				}
				if (!valid) return t('form.invalidUrl');
				if (draft.auth !== 'none' && draft.auth !== 'oauth' && draft.auth !== 'github') return t('form.invalidAuth');
			}
			const timeout = Number(draft.toolCallTimeoutMs);
			if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 600000) return t('form.invalidTimeout');
			return null;
		}

		/**
		 * Render one labelled form control with its hint.
		 * @param label - field label.
		 * @param control - React element.
		 * @param hint - optional hint text.
		 * @returns the field element.
		 */
		function field(label, control, hint) {
			return React.createElement('div', { className: 'mc-field' },
				React.createElement('span', { className: 'mc-label' }, label),
				control,
				hint === null ? null : React.createElement('p', { className: 'mc-field-hint' }, hint));
		}

		/**
		 * Render the status badge for a connector.
		 * @param t - bound translation function.
		 * @param status - connector status.
		 * @returns the badge element.
		 */
		function statusBadge(t, status) {
			const state = status?.state ?? 'configured';
			const label = {
				disabled: t('status.disabled'),
				configured: t('status.configured'),
				connecting: t('status.connecting'),
				ready: t('status.ready'),
				error: t('status.error'),
			}[state] ?? state;
			return React.createElement('span', { className: `mc-badge mc-state-${state}` }, label);
		}

		/**
		 * Render the connection target of a connector.
		 * @param connector - connector description.
		 * @returns a short target string.
		 */
		function targetOf(connector) {
			if (connector.transport === 'streamable-http') return connector.url ?? '';
			const parts = [connector.command ?? '', ...(Array.isArray(connector.args) ? connector.args : [])];
			return parts.filter((part) => part !== '').join(' ');
		}

		/**
		 * The MCP connectors surface, a Settings section. It polls the Host while mounted
		 * so connector state (including tool discovery and bridge errors) stays
		 * live.
		 * @param props - slot props; `t` is the bound translation function.
		 * @returns the surface element tree.
		 */
		function McpConnectorsSection(props) {
			const t = props.t;
			const [connectors, setConnectors] = React.useState([]);
			const [mask, setMask] = React.useState(DEFAULT_MASK);
			const [registryPath, setRegistryPath] = React.useState('');
			const [maxConnectors, setMaxConnectors] = React.useState(50);
			const [loading, setLoading] = React.useState(true);
			const [loadError, setLoadError] = React.useState(null);
			const [actionError, setActionError] = React.useState(null);
			const [busy, setBusy] = React.useState(false);
			const [draft, setDraft] = React.useState(null);
			const [confirmId, setConfirmId] = React.useState(null);

			/**
			 * Copy a Host list response into component state.
			 * @param data - decoded list response.
			 */
			const applyList = (data) => {
				setConnectors(Array.isArray(data?.connectors) ? data.connectors : []);
				if (typeof data?.mask === 'string' && data.mask !== '') setMask(data.mask);
				setRegistryPath(typeof data?.registryPath === 'string' ? data.registryPath : '');
				if (Number.isInteger(data?.maxConnectors)) setMaxConnectors(data.maxConnectors);
			};

			React.useEffect(() => {
				let cancelled = false;
				const tick = async () => {
					try {
						const data = await api(LIST_PATH);
						if (cancelled) return;
						applyList(data);
						setLoading(false);
						setLoadError(null);
					} catch (error) {
						if (cancelled) return;
						setLoading(false);
						setLoadError(messageOf(error));
					}
				};
				void tick();
				const timer = setInterval(() => {
					void tick();
				}, POLL_MS);
				return () => {
					cancelled = true;
					clearInterval(timer);
				};
			}, []);

			/**
			 * Refresh the connector list on demand.
			 */
			const refresh = async () => {
				try {
					applyList(await api(LIST_PATH));
					setLoadError(null);
				} catch (error) {
					setLoadError(messageOf(error));
				}
			};

			/**
			 * Open the editor for a new connector.
			 */
			const startCreate = () => {
				setActionError(null);
				setDraft(emptyDraft());
			};

			/**
			 * Open the editor for an existing connector.
			 * @param connector - connector description.
			 */
			const startEdit = (connector) => {
				setActionError(null);
				setDraft(draftFrom(connector));
			};

			/**
			 * Close the editor.
			 */
			const cancelEdit = () => {
				setDraft(null);
				setActionError(null);
			};

			/**
			 * Persist the editor draft (create or update).
			 */
			const save = async () => {
				if (draft === null) return;
				const problem = validateDraft(draft, t);
				if (problem !== null) {
					setActionError(problem);
					return;
				}
				setBusy(true);
				setActionError(null);
				try {
					const payload = payloadFromDraft(draft);
					if (draft.id === null) {
						await api(LIST_PATH, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(payload) });
					} else {
						await api(`${UPDATE_PATH}?id=${encodeURIComponent(draft.id)}`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(payload) });
					}
					setDraft(null);
					applyList(await api(LIST_PATH));
				} catch (error) {
					setActionError(`${t('saveFailed')} ${messageOf(error)}`);
				} finally {
					setBusy(false);
				}
			};

			/**
			 * Enable or disable a connector.
			 * @param connector - connector description.
			 */
			const toggle = async (connector) => {
				setBusy(true);
				setActionError(null);
				try {
					await api(`${TOGGLE_PATH}?id=${encodeURIComponent(connector.id)}`, {
						method: 'POST',
						headers: JSON_HEADERS,
						body: JSON.stringify({ enabled: connector.enabled !== true }),
					});
					applyList(await api(LIST_PATH));
				} catch (error) {
					setActionError(`${t('toggleFailed')} ${messageOf(error)}`);
				} finally {
					setBusy(false);
				}
			};

			/**
			 * Start an OAuth authorization for a connector and open the
			 * authorization URL in a new window. The Host completes the flow in its
			 * callback route; polling then shows the connector as authorized.
			 * @param connector - connector description.
			 */
			const authorize = async (connector) => {
				setBusy(true);
				setActionError(null);
				try {
					const data = await api(`${OAUTH_START_PATH}?id=${encodeURIComponent(connector.id)}`, {
						method: 'POST',
						headers: JSON_HEADERS,
						body: JSON.stringify({ origin: window.location.origin }),
					});
					const opened = window.open(data.authorizationUrl, '_blank', 'noopener');
					if (opened === null) setActionError(t('oauth.popupBlocked', { url: data.authorizationUrl }));
					applyList(await api(LIST_PATH));
				} catch (error) {
					setActionError(`${t('oauth.startFailed')} ${messageOf(error)}`);
				} finally {
					setBusy(false);
				}
			};

			/**
			 * Forget the stored OAuth tokens for a connector.
			 * @param connector - connector description.
			 */
			const disconnect = async (connector) => {
				setBusy(true);
				setActionError(null);
				try {
					await api(`${OAUTH_DISCONNECT_PATH}?id=${encodeURIComponent(connector.id)}`, { method: 'POST' });
					applyList(await api(LIST_PATH));
				} catch (error) {
					setActionError(`${t('oauth.disconnectFailed')} ${messageOf(error)}`);
				} finally {
					setBusy(false);
				}
			};

			/**
			 * Delete a connector after a second click confirms it.
			 * @param connector - connector description.
			 */
			const remove = async (connector) => {
				if (confirmId !== connector.id) {
					setConfirmId(connector.id);
					setTimeout(() => {
						setConfirmId((current) => (current === connector.id ? null : current));
					}, 5000);
					return;
				}
				setBusy(true);
				setActionError(null);
				try {
					await api(`${DELETE_PATH}?id=${encodeURIComponent(connector.id)}`, { method: 'POST' });
					setConfirmId(null);
					applyList(await api(LIST_PATH));
				} catch (error) {
					setActionError(`${t('deleteFailed')} ${messageOf(error)}`);
				} finally {
					setBusy(false);
				}
			};

			/**
			 * Patch the editor draft.
			 * @param patch - fields to replace.
			 */
			const updateDraft = (patch) => {
				setDraft((current) => (current === null ? current : { ...current, ...patch }));
			};

			/**
			 * Change one row of a draft row list.
			 * @param listField - `envRows` or `headerRows`.
			 * @param index - row index.
			 * @param patch - row fields to replace.
			 */
			const changeRow = (listField, index, patch) => {
				setDraft((current) => {
					if (current === null) return current;
					const rows = current[listField].slice();
					rows[index] = { ...rows[index], ...patch };
					return { ...current, [listField]: rows };
				});
			};

			/**
			 * Append an empty row to a draft row list.
			 * @param listField - `envRows` or `headerRows`.
			 */
			const addRow = (listField) => {
				setDraft((current) => (current === null ? current : { ...current, [listField]: [...current[listField], { key: '', value: '' }] }));
			};

			/**
			 * Remove one row from a draft row list.
			 * @param listField - `envRows` or `headerRows`.
			 * @param index - row index.
			 */
			const removeRow = (listField, index) => {
				setDraft((current) => (current === null ? current : { ...current, [listField]: current[listField].filter((_, position) => position !== index) }));
			};

			/**
			 * Render a key/value row editor with its add-row button.
			 * @param listField - `envRows` or `headerRows`.
			 * @param label - field label.
			 * @param hint - hint text.
			 * @returns the editor element.
			 */
			const rowsEditor = (listField, label, hint) => React.createElement('div', { className: 'mc-field' },
				React.createElement('span', { className: 'mc-label' }, label),
				React.createElement('div', { className: 'mc-rows' }, draft[listField].map((row, index) => React.createElement('div', { className: 'mc-row', key: index },
					React.createElement('input', {
						className: 'mc-input',
						value: row.key,
						placeholder: t('form.key'),
						spellCheck: false,
						autoComplete: 'off',
						onChange: (event) => changeRow(listField, index, { key: event.target.value }),
					}),
					React.createElement('input', {
						className: 'mc-input',
						value: row.value,
						placeholder: t('form.value'),
						spellCheck: false,
						autoComplete: 'off',
						onChange: (event) => changeRow(listField, index, { value: event.target.value }),
					}),
					React.createElement('button', {
						type: 'button',
						className: 'mc-btn mc-btn-small',
						onClick: () => removeRow(listField, index),
					}, t('form.removeRow'))))),
				React.createElement('button', { type: 'button', className: 'mc-btn mc-btn-small', onClick: () => addRow(listField) }, t('form.addRow')),
				React.createElement('p', { className: 'mc-field-hint' }, hint));

			/**
			 * Render the editor for the current draft.
			 * @returns the editor element or null.
			 */
			const renderEditor = () => {
				if (draft === null) return null;
				const stdio = draft.transport === 'stdio';
				return React.createElement('section', { key: 'editor', className: 'mc-editor', 'aria-label': draft.id === null ? t('form.createTitle') : t('form.editTitle') },
					React.createElement('h3', { className: 'mc-editor-title' }, draft.id === null ? t('form.createTitle') : t('form.editTitle')),
					actionError === null ? null : React.createElement('div', { className: 'mc-banner', role: 'alert' }, actionError),
					React.createElement('div', { className: 'mc-form-grid' },
						field(t('form.name'), React.createElement('input', {
							className: 'mc-input',
							value: draft.name,
							placeholder: 'github',
							spellCheck: false,
							autoComplete: 'off',
							onChange: (event) => updateDraft({ name: event.target.value }),
						}), t('form.nameHint')),
						field(t('form.transport'), React.createElement('select', {
							className: 'mc-select',
							value: draft.transport,
							onChange: (event) => updateDraft({ transport: event.target.value }),
						},
							React.createElement('option', { value: 'stdio' }, t('form.transportStdio')),
							React.createElement('option', { value: 'streamable-http' }, t('form.transportHttp'))), null),
					),
					stdio
						? React.createElement('div', { className: 'mc-form-grid' },
							field(t('form.command'), React.createElement('input', {
								className: 'mc-input mc-mono',
								value: draft.command,
								placeholder: 'npx',
								spellCheck: false,
								autoComplete: 'off',
								onChange: (event) => updateDraft({ command: event.target.value }),
							}), t('form.commandHint')),
							field(t('form.cwd'), React.createElement('input', {
								className: 'mc-input mc-mono',
								value: draft.cwd,
								placeholder: '~/mcp-server',
								spellCheck: false,
								autoComplete: 'off',
								onChange: (event) => updateDraft({ cwd: event.target.value }),
							}), t('form.cwdHint')))
						: React.createElement('div', { className: 'mc-form-grid' },
							field(t('form.url'), React.createElement('input', {
								className: 'mc-input mc-mono',
								value: draft.url,
								placeholder: 'https://mcp.example.com/mcp',
								spellCheck: false,
								autoComplete: 'off',
								onChange: (event) => updateDraft({ url: event.target.value }),
							}), t('form.urlHint')),
							field(t('form.auth'), React.createElement('select', {
								className: 'mc-select',
								value: draft.auth,
								onChange: (event) => updateDraft({ auth: event.target.value }),
							},
								React.createElement('option', { value: 'none' }, t('form.authNone')),
								React.createElement('option', { value: 'oauth' }, t('form.authOauth'))), t('form.authHint'))),
					draft.transport === 'streamable-http' && draft.auth === 'oauth'
						? field(t('form.scopes'), React.createElement('input', {
							className: 'mc-input mc-mono',
							value: draft.scopesText,
							placeholder: 'openid email profile offline_access',
							spellCheck: false,
							autoComplete: 'off',
							onChange: (event) => updateDraft({ scopesText: event.target.value }),
						}), t('form.scopesHint'))
						: null,
					stdio
						? field(t('form.args'), React.createElement('textarea', {
							className: 'mc-textarea',
							value: draft.argsText,
							placeholder: '-y\n@modelcontextprotocol/server-github',
							spellCheck: false,
							onChange: (event) => updateDraft({ argsText: event.target.value }),
						}), t('form.argsHint'))
						: rowsEditor('headerRows', t('form.headers'), t('form.headersHint')),
					stdio
						? rowsEditor('envRows', t('form.env'), t('form.envHint'))
						: null,
					React.createElement('div', { className: 'mc-form-grid' },
						field(t('form.timeout'), React.createElement('input', {
							className: 'mc-input',
							type: 'number',
							min: 1000,
							max: 600000,
							step: 1000,
							value: draft.toolCallTimeoutMs,
							onChange: (event) => updateDraft({ toolCallTimeoutMs: event.target.value }),
						}), t('form.timeoutHint')),
						React.createElement('div', { className: 'mc-field' },
							React.createElement('label', { className: 'mc-check' },
								React.createElement('input', {
									type: 'checkbox',
									checked: draft.enabled,
									onChange: (event) => updateDraft({ enabled: event.target.checked }),
								}),
								React.createElement('span', { className: 'mc-label' }, t('form.enabled'))),
							React.createElement('p', { className: 'mc-field-hint' }, t('form.enabledHint')))),
					React.createElement('div', { className: 'mc-actions' },
						React.createElement('button', {
							type: 'button',
							className: 'mc-btn',
							onClick: cancelEdit,
							disabled: busy,
						}, t('form.cancel')),
						React.createElement('button', {
							type: 'button',
							className: 'mc-btn mc-btn-primary',
							onClick: () => void save(),
							disabled: busy,
						}, busy ? t('form.saving') : t('form.save'))));
			};

			/**
			 * Render one connector card with its state, details, and actions.
			 * @param connector - connector description from the Host.
			 * @returns the card element.
			 */
			const renderConnector = (connector) => {
				const status = connector.status ?? { state: 'configured', tools: [], error: null, retrying: false, attempts: 0, nextRetryAt: null };
				const tools = Array.isArray(status.tools) ? status.tools : [];
				const oauth = connector.oauth ?? { enabled: false, connected: false, expiresAt: null, scopes: [] };
				const isOauth = connector.auth === 'oauth';
				const isGitHub = connector.auth === 'github';
				const github = connector.github ?? { enabled: false, signedIn: false, login: '' };
				const envEntries = Object.entries(connector.env ?? {});
				const headerEntries = Object.entries(connector.headers ?? {});
				const details = [];
				details.push(React.createElement('dt', { key: 'target-label' }, t('details.target')));
				details.push(React.createElement('dd', { key: 'target', className: 'mc-mono' }, targetOf(connector) || '-'));
				if (connector.cwd !== '') {
					details.push(React.createElement('dt', { key: 'cwd-label' }, t('details.cwd')));
					details.push(React.createElement('dd', { key: 'cwd', className: 'mc-mono' }, connector.cwd));
				}
				details.push(React.createElement('dt', { key: 'timeout-label' }, t('details.timeout')));
				details.push(React.createElement('dd', { key: 'timeout' }, `${connector.toolCallTimeoutMs} ms`));
				if (isGitHub) {
					details.push(React.createElement('dt', { key: 'auth-label' }, t('details.auth')));
					details.push(React.createElement('dd', { key: 'auth' },
						github.signedIn
							? (github.login ? t('github.signedInAs', { login: github.login }) : t('github.signedIn'))
							: t('github.notSignedIn')));
				}
				if (isOauth) {
					details.push(React.createElement('dt', { key: 'auth-label' }, t('details.auth')));
					details.push(React.createElement('dd', { key: 'auth' },
						oauth.connected
							? `${t('oauth.connected')}${oauth.expiresAt === null ? '' : ` · ${t('oauth.expiresAt', { time: new Date(oauth.expiresAt).toLocaleString() })}`}`
							: t('oauth.notAuthorized')));
					if (Array.isArray(oauth.scopes) && oauth.scopes.length > 0) {
						details.push(React.createElement('dt', { key: 'scopes-label' }, t('details.scopes')));
						details.push(React.createElement('dd', { key: 'scopes', className: 'mc-mono' }, oauth.scopes.join(' ')));
					}
				}
				if (envEntries.length > 0) {
					details.push(React.createElement('dt', { key: 'env-label' }, t('details.env')));
					details.push(React.createElement('dd', { key: 'env', className: 'mc-mono' }, envEntries.map(([key, value]) => `${key}=${value}`).join(', ')));
				}
				if (headerEntries.length > 0) {
					details.push(React.createElement('dt', { key: 'headers-label' }, t('details.headers')));
					details.push(React.createElement('dd', { key: 'headers', className: 'mc-mono' }, headerEntries.map(([key, value]) => `${key}: ${value}`).join(', ')));
				}
				details.push(React.createElement('dt', { key: 'tools-label' }, t('details.tools')));
				details.push(React.createElement('dd', { key: 'tools' },
					tools.length === 0
						? t('details.noTools')
						: React.createElement('div', null,
							React.createElement('div', null, t('details.toolsCount', { count: tools.length })),
							React.createElement('div', { className: 'mc-tools' }, tools.map((tool) => React.createElement('span', {
								key: tool.name,
								className: 'mc-tool',
								title: typeof tool.description === 'string' && tool.description !== '' ? tool.description : undefined,
							}, tool.name))))));
				return React.createElement('article', { key: connector.id, className: 'mc-card' },
					React.createElement('div', { className: 'mc-card-head' },
						React.createElement('div', { className: 'mc-card-title' },
							React.createElement('span', { className: 'mc-name' }, connector.name),
							React.createElement('span', { className: 'mc-badge' }, connector.transport === 'stdio' ? t('transport.stdio') : t('transport.http')),
							isOauth ? React.createElement('span', { className: 'mc-badge' }, t('oauth.badge')) : null,
							isGitHub ? React.createElement('span', { className: 'mc-badge' }, t('github.badge')) : null,
							statusBadge(t, status)),
						React.createElement('div', { className: 'mc-card-actions' },
							isOauth
								? React.createElement('button', {
									type: 'button',
									className: 'mc-btn mc-btn-small mc-btn-primary',
									onClick: () => void authorize(connector),
									disabled: busy,
								}, oauth.connected ? t('oauth.reconnect') : t('oauth.authorize'))
								: null,
							isOauth && oauth.connected
								? React.createElement('button', {
									type: 'button',
									className: 'mc-btn mc-btn-small',
									onClick: () => void disconnect(connector),
									disabled: busy,
								}, t('oauth.disconnect'))
								: null,
							React.createElement('button', {
								type: 'button',
								className: 'mc-btn mc-btn-small',
								onClick: () => startEdit(connector),
								disabled: busy,
							}, t('edit')),
							React.createElement('button', {
								type: 'button',
								className: 'mc-btn mc-btn-small',
								onClick: () => void toggle(connector),
								disabled: busy,
							}, connector.enabled === true ? t('disable') : t('enable')),
							React.createElement('button', {
								type: 'button',
								className: `mc-btn mc-btn-small mc-btn-danger${confirmId === connector.id ? ' mc-btn-confirm' : ''}`,
								onClick: () => void remove(connector),
								disabled: busy,
							}, confirmId === connector.id ? t('confirmDelete') : t('delete')))),
					React.createElement('dl', { className: 'mc-detail' }, ...details),
					status.error !== null && status.error !== undefined
						? React.createElement('div', { className: 'mc-error' },
							React.createElement('strong', null, `${t('details.error')}: `),
							String(status.error))
						: null,
					status.retrying === true
						? React.createElement('div', { className: 'mc-hint' }, typeof status.nextRetryAt === 'string'
							? t('status.retryingAt', { attempt: status.attempts, time: new Date(status.nextRetryAt).toLocaleTimeString() })
							: t('status.retrying', { attempt: status.attempts }))
						: null);
			};

			const addDisabled = busy || connectors.length >= maxConnectors;
			const content = [
				React.createElement('style', { key: 'style' }, CSS),
				React.createElement('div', { key: 'header', className: 'mc-header' },
					React.createElement('h2', { className: 'mc-title' }, t('title')),
					React.createElement('p', { className: 'mc-intro' }, t('intro'))),
				React.createElement('div', { key: 'toolbar', className: 'mc-toolbar' },
					React.createElement('button', {
						type: 'button',
						className: 'mc-btn mc-btn-primary',
						onClick: startCreate,
						disabled: addDisabled,
						title: addDisabled && connectors.length >= maxConnectors ? t('limitReached') : undefined,
					}, t('add')),
					React.createElement('button', {
						type: 'button',
						className: 'mc-btn',
						onClick: () => void refresh(),
					}, t('refresh')),
					registryPath === '' ? null : React.createElement('span', { className: 'mc-meta' }, t('registryPath', { path: registryPath }))),
				loadError === null ? null : React.createElement('div', { key: 'banner', className: 'mc-banner', role: 'alert' },
					`${t('loadFailed')} ${loadError}`,
					' ',
					React.createElement('button', { type: 'button', className: 'mc-btn mc-btn-small', onClick: () => void refresh() }, t('retry'))),
				loading ? React.createElement('div', { key: 'loading', className: 'mc-empty' }, t('loading')) : null,
				!loading && connectors.length === 0
					? React.createElement('div', { key: 'empty', className: 'mc-empty' },
						React.createElement('p', null, t('empty')),
						React.createElement('p', { className: 'mc-hint' }, t('emptyHint')))
					: null,
				React.createElement('div', { key: 'list', className: 'mc-list' }, connectors.map((connector) => renderConnector(connector))),
				renderEditor(),
				React.createElement('p', { key: 'footer', className: 'mc-footer' }, t('footer')),
			];
			return React.createElement('div', { className: 'mc-root' }, content);
		}

		/**
		 * Client plugin body: register the dictionaries and fill the settings
		 * section slot. `slots.inject` waits for the declaration, so load order
		 * against the settings plugin does not matter.
		 * @param ctx - client plugin context.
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
			}, 'mcp-connectors: settings dictionaries');

			const t = ctx.locale.bind(NS);

			// The only surface: Settings -> MCP connectors. There is no sidebar row
			// (the Settings section was already the second way in, and two entries
			// for the same registry crowded the sidebar).
			ctx.slots.inject('settings.section', () => ctx.slots.register({
				name: 'settings.section',
				id: NS,
				order: 16,
				label: () => t('nav'),
				locale: NS,
			}, McpConnectorsSection));
		}

		return { inject: ['slots', 'locale'], apply };
	},
});
