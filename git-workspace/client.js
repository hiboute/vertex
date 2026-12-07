window.__ModuleLoader__.load({
	id: '@local/git-workspace',
	factory: (require) => {
		const React = require('react');
		const ReactDOM = require('react-dom');
		const h = React.createElement;

		/** Locale namespace owning this dialog's copy. */
		const NS = 'git-workspace';
		const CONFIG_PATH = '/api/git-workspace/config';
		const CLONE_PATH = '/api/git-workspace/clone';
		const STATUS_PATH = '/api/git-workspace/status';
		const AUTH_PATH = '/api/git-workspace/auth';
		const DEVICE_PATH = '/api/git-workspace/auth/device';
		const REPOS_PATH = '/api/git-workspace/repos';
		const POLL_MS = 700;
		const AUTH_POLL_MS = 2000;
		/** Explicit shadowing rank: lower wins a single slot, so this occupant replaces the shipped browser picker. */
		const FLOW_PRIORITY = -1000;

		const DICTIONARIES = [
			['en', {
				'dialog.title': 'Add workspace',
				'dialog.subtitle': 'Clone a repository, or pick an existing folder.',
				'dialog.close': 'Close',
				'dialog.cancel': 'Cancel',
				'tab.clone': 'Clone from GitHub',
				'tab.folder': 'Existing folder',
				'clone.repo': 'Repository',
				'clone.repoPlaceholder': 'https://github.com/owner/repo',
				'clone.branchHint': 'The clone stays on its default branch. Each session gets its own branch: pick it in the composer before your first message.',
				'clone.destination': 'Destination',
				'clone.destinationHint': 'Absolute path on the host. Created when missing, and must be empty.',
				'clone.tokenReady': 'GITHUB_TOKEN is available, so private repositories clone too.',
				'auth.signIn': 'Sign in with GitHub',
				'auth.signOut': 'Sign out',
				'auth.signedInAs': 'Signed in as',
				'auth.signedIn': 'Signed in',
				'auth.envAccount': 'GITHUB_TOKEN',
				'auth.hint': 'Sign in to clone private repositories.',
				'auth.deviceTitle': 'Approve the sign-in on GitHub',
				'auth.deviceStep': 'Open the link below and enter this code:',
				'auth.open': 'Open GitHub',
				'auth.copy': 'Copy',
				'auth.copied': 'Copied',
				'auth.waiting': 'Waiting for approval…',
				'auth.denied': 'The sign-in was denied on GitHub.',
				'auth.expired': 'The code expired. Try again.',
				'auth.failed': 'GitHub sign-in failed.',
				'auth.retry': 'Try again',
				'auth.useToken': 'Use a personal access token',
				'auth.tokenPlaceholder': 'ghp_… or github_pat_…',
				'auth.saveToken': 'Save token',
				'auth.saving': 'Saving…',
				'auth.publicOnly': 'GitHub sign-in can only reach public repositories. If private ones are missing, paste a token with repo access instead.',
				'repos.pick': 'Pick a repository',
				'repos.search': 'Filter your repositories',
				'repos.empty': 'No repositories match.',
				'repos.loading': 'Loading repositories…',
				'repos.loadMore': 'Load more',
				'repos.private': 'Private',
				'repos.manual': 'Enter a URL instead',
				'repos.list': 'Pick from your repositories',
				'repos.signedOut': 'Sign in to pick from your repositories.',
				'repos.failed': 'Could not load repositories.',
				'clone.running': 'Cloning…',
				'clone.waiting': 'Waiting for git…',
				'clone.truncated': 'Earlier output was dropped.',
				'clone.failed': 'Clone failed.',
				'clone.submit': 'Clone and add',
				'clone.cancelClone': 'Cancel clone',
				'folder.new': 'New folder',
				'folder.name': 'Folder name',
				'folder.create': 'Create',
				'folder.empty': 'No subfolders here.',
				'folder.loading': 'Loading…',
				'folder.use': 'Use this folder',
				'folder.failed': 'Could not list this folder.'
			}],
			['zh', {
				'dialog.title': '添加工作区',
				'dialog.subtitle': '克隆仓库，或选择已有文件夹。',
				'dialog.close': '关闭',
				'dialog.cancel': '取消',
				'tab.clone': '从 GitHub 克隆',
				'tab.folder': '已有文件夹',
				'clone.repo': '仓库',
				'clone.repoPlaceholder': 'https://github.com/owner/repo',
				'clone.branchHint': '克隆保持在默认分支上。每个会话使用自己的分支：在发送第一条消息前于输入框中选择。',
				'clone.destination': '目标路径',
				'clone.destinationHint': '主机上的绝对路径；不存在时会创建，且必须为空。',
				'clone.tokenReady': '已配置 GITHUB_TOKEN，可克隆私有仓库。',
				'auth.signIn': '使用 GitHub 登录',
				'auth.signOut': '退出登录',
				'auth.signedInAs': '已登录为',
				'auth.signedIn': '已登录',
				'auth.envAccount': 'GITHUB_TOKEN',
				'auth.hint': '登录后可克隆私有仓库。',
				'auth.deviceTitle': '在 GitHub 上批准登录',
				'auth.deviceStep': '打开下面的链接并输入此代码：',
				'auth.open': '打开 GitHub',
				'auth.copy': '复制',
				'auth.copied': '已复制',
				'auth.waiting': '等待批准…',
				'auth.denied': 'GitHub 上的登录被拒绝。',
				'auth.expired': '代码已过期，请重试。',
				'auth.failed': 'GitHub 登录失败。',
				'auth.retry': '重试',
				'auth.useToken': '使用个人访问令牌',
				'auth.tokenPlaceholder': 'ghp_… 或 github_pat_…',
				'auth.saveToken': '保存令牌',
				'auth.saving': '正在保存…',
				'auth.publicOnly': 'GitHub 登录只能访问公开仓库。如果缺少私有仓库，请改为粘贴具有 repo 权限的令牌。',
				'repos.pick': '选择仓库',
				'repos.search': '筛选你的仓库',
				'repos.empty': '没有匹配的仓库。',
				'repos.loading': '正在加载仓库…',
				'repos.loadMore': '加载更多',
				'repos.private': '私有',
				'repos.manual': '改为手动输入地址',
				'repos.list': '从你的仓库中选择',
				'repos.signedOut': '登录后可从你的仓库中选择。',
				'repos.failed': '无法加载仓库。',
				'clone.running': '正在克隆…',
				'clone.waiting': '等待 git 输出…',
				'clone.truncated': '较早的输出已省略。',
				'clone.failed': '克隆失败。',
				'clone.submit': '克隆并添加',
				'clone.cancelClone': '取消克隆',
				'folder.new': '新建文件夹',
				'folder.name': '文件夹名称',
				'folder.create': '创建',
				'folder.empty': '此文件夹没有子文件夹。',
				'folder.loading': '加载中…',
				'folder.use': '使用此文件夹',
				'folder.failed': '无法列出此文件夹。'
			}]
		];

		/** Theme-token-only styling; the scrim and shadow are the sole color literals. */
		const CSS = `
.gw-scrim{position:fixed;inset:0;z-index:9000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.42)}
.gw-card{box-sizing:border-box;width:min(680px,100%);max-height:min(620px,calc(100dvh - 32px));display:flex;flex-direction:column;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);border-radius:12px;box-shadow:0 18px 48px rgba(0,0,0,.32);color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px}
.gw-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:20px 24px 12px}
.gw-title{margin:0;font-size:16px;font-weight:510;line-height:24px}
.gw-sub{margin:4px 0 0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.gw-icon{flex:none;width:28px;height:28px;display:inline-flex;align-items:center;justify-content:center;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:18px;line-height:1;cursor:pointer}
.gw-icon:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.gw-tabs{display:flex;gap:2px;padding:0 24px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.gw-tab{height:36px;padding:0 12px;border:0;border-bottom:2px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-weight:500;cursor:pointer}
.gw-tab:hover{color:var(--dsw-alias-label-primary)}
.gw-tab--active{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dsw-alias-brand-primary)}
.gw-body{flex:1 1 auto;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:14px;padding:16px 24px}
.gw-field{display:flex;flex-direction:column;gap:6px}
.gw-label{color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:500}
.gw-input{box-sizing:border-box;width:100%;height:34px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;outline:none}
.gw-input::placeholder{color:var(--dsw-alias-label-secondary)}
.gw-input:focus-visible{border-color:var(--dsw-alias-brand-primary)}
.gw-hint{margin:0;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px}
.gw-error{margin:0;color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:18px}
.gw-progress{display:flex;flex-direction:column;gap:6px}
.gw-status{display:flex;align-items:center;gap:8px;color:var(--dsw-alias-label-secondary);font-size:12px}
.gw-dot{width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-brand-primary)}
.gw-log{margin:0;max-height:150px;overflow:auto;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:16px;white-space:pre-wrap;word-break:break-word}
.gw-crumbs{display:flex;flex-wrap:wrap;align-items:center;gap:2px}
.gw-crumb{max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer;padding:2px 6px}
.gw-crumb:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.gw-sep{color:var(--dsw-alias-label-secondary);font-size:12px}
.gw-list{display:flex;flex-direction:column;gap:2px;min-height:120px}
.gw-row{display:flex;align-items:center;gap:8px;width:100%;height:30px;padding:0 8px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;text-align:left;cursor:pointer}
.gw-row:hover{background:var(--dsw-alias-bg-layer-2)}
.gw-rowName{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gw-glyph{flex:none;width:14px;color:var(--dsw-alias-label-secondary)}
.gw-inline{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.gw-inline .gw-input{flex:1 1 200px;width:auto}
.gw-auth{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1)}
.gw-device{display:flex;flex-direction:column;gap:6px}
.gw-code{padding:2px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:15px;font-weight:600;letter-spacing:1px}
.gw-link{color:var(--dsw-alias-brand-primary);font-size:12px;text-decoration:none}
.gw-link:hover{text-decoration:underline}
button.gw-link{background:transparent;border:0;padding:0;cursor:pointer;font-size:12px}
.gw-picker{display:flex;flex-direction:column;gap:6px}
.gw-repos{display:flex;flex-direction:column;gap:2px;max-height:180px;overflow:auto;padding:2px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1)}
.gw-repo{display:flex;align-items:center;gap:8px;width:100%;padding:4px 8px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;text-align:left;cursor:pointer}
.gw-repo:hover{background:var(--dsw-alias-bg-layer-2)}
.gw-repo--active{background:var(--dsw-alias-bg-layer-2);box-shadow:inset 2px 0 0 var(--dsw-alias-brand-primary)}
.gw-repoName{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gw-badge{flex:none;padding:0 6px;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;color:var(--dsw-alias-label-secondary);font-size:10px;line-height:16px}
.gw-foot{display:flex;align-items:center;gap:8px;padding:16px 24px;border-top:1px solid var(--dsw-alias-border-l1)}
.gw-grow{flex:1 1 auto}
.gw-btn{display:inline-flex;align-items:center;justify-content:center;height:32px;padding:0 14px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-weight:500;cursor:pointer}
.gw-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}
.gw-btn:disabled{opacity:.5;cursor:default}
.gw-btn--primary{border-color:transparent;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}
.gw-btn--primary:hover:not(:disabled){background:var(--dsw-alias-brand-primary);opacity:.9}
.gw-btn:focus-visible,.gw-tab:focus-visible,.gw-row:focus-visible,.gw-crumb:focus-visible,.gw-icon:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
`;

		/**
		 * Read a human-readable message from a thrown value or Remote failure.
		 * @param error - thrown value.
		 * @returns its message.
		 */
		function messageOf(error) {
			if (error !== null && typeof error === 'object' && 'rpcError' in error) {
				const rpcError = error.rpcError;
				if (rpcError !== null && typeof rpcError === 'object' && typeof rpcError.message === 'string') return rpcError.message;
			}
			return error instanceof Error ? error.message : String(error);
		}

		/**
		 * Wait one polling interval.
		 * @param ms - delay in milliseconds.
		 * @returns a promise settling after the delay.
		 */
		function delay(ms) {
			return new Promise((settle) => setTimeout(settle, ms));
		}

		/**
		 * Suggest `<root>/<owner>/<repo>` for the repository being typed.
		 * @param root - configured clone root.
		 * @param url - repository reference.
		 * @returns the suggestion, or null when it cannot be derived.
		 */
		function suggestDestination(root, url) {
			if (root === '') return null;
			const cleaned = url.trim().replace(/\.git$/i, '').replace(/\/+$/, '');
			const match = /^(?:https?:\/\/(?:www\.)?github\.com\/)?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(cleaned);
			if (match === null) return null;
			return `${root}/${match[1]}/${match[2]}`;
		}

		/**
		 * Normalize the host's sign-in summary for rendering.
		 * @param value - decoded `{ signedIn, login, source }`, or anything else.
		 * @returns a well-formed summary.
		 */
		function readAuth(value) {
			if (value === null || typeof value !== 'object') return { signedIn: false, login: '', source: 'none', via: 'none', scopes: '' };
			return {
				signedIn: value.signedIn === true,
				login: typeof value.login === 'string' ? value.login : '',
				source: typeof value.source === 'string' ? value.source : 'none',
				via: typeof value.via === 'string' ? value.via : 'none',
				scopes: typeof value.scopes === 'string' ? value.scopes : '',
			};
		}

		/**
		 * Render one labelled field.
		 * @param label - visible label text.
		 * @param control - the input element.
		 * @returns the field element.
		 */
		function field(label, control) {
			return h('div', { className: 'gw-field' }, h('span', { className: 'gw-label' }, label), control);
		}

		/**
		 * The directory-flow occupant: one dialog that either clones a repository
		 * and hands the clone path back, or browses the host's folders and hands
		 * the selected folder back.
		 * @param props - owner conversation (`open`, `busy`, `onPicked`, `onCancel`) plus the injected locale and directory calls.
		 * @returns the dialog, or null while the flow is closed.
		 */
		function GitWorkspaceFlow(props) {
			const { open, busy, onPicked, onCancel, t, listDirectory, createDirectory } = props;
			const [tab, setTab] = React.useState('clone');
			const [url, setUrl] = React.useState('');
			const [destination, setDestination] = React.useState('');
			const [destinationEdited, setDestinationEdited] = React.useState(false);
			const [defaultRoot, setDefaultRoot] = React.useState('');
			const [auth, setAuth] = React.useState({ signedIn: false, login: '', source: 'none', via: 'none', scopes: '' });
			const [authError, setAuthError] = React.useState(null);
			const [device, setDevice] = React.useState(null);
			const [signingIn, setSigningIn] = React.useState(false);
			const [copied, setCopied] = React.useState(false);
			const [cloning, setCloning] = React.useState(false);
			const [log, setLog] = React.useState([]);
			const [logTruncated, setLogTruncated] = React.useState(false);
			const [cloneError, setCloneError] = React.useState(null);
			const [listing, setListing] = React.useState(null);
			const [listingError, setListingError] = React.useState(null);
			const [listingLoading, setListingLoading] = React.useState(false);
			const [folderDraft, setFolderDraft] = React.useState(null);
			const [creatingFolder, setCreatingFolder] = React.useState(false);
			const [folderError, setFolderError] = React.useState(null);
			const [repos, setRepos] = React.useState([]);
			const [reposPage, setReposPage] = React.useState(0);
			const [reposHasMore, setReposHasMore] = React.useState(false);
			const [reposLoading, setReposLoading] = React.useState(false);
			const [reposError, setReposError] = React.useState(null);
			const [repoQuery, setRepoQuery] = React.useState('');
			const [manualUrl, setManualUrl] = React.useState(false);
			const [tokenOpen, setTokenOpen] = React.useState(false);
			const [tokenDraft, setTokenDraft] = React.useState('');
			const [tokenSaving, setTokenSaving] = React.useState(false);
			const [tokenError, setTokenError] = React.useState(null);
			const [reposAttempted, setReposAttempted] = React.useState(false);

			/** Bumped on every reset, close, and unmount so stale async work lands nowhere. */
			const generation = React.useRef(0);
			/** Clone job currently polled, if any. */
			const jobRef = React.useRef(null);
			const urlInput = React.useRef(null);
			/** Latest translator, so polling effects never restart because of a new `t` identity. */
			const tRef = React.useRef(t);
			tRef.current = t;

			React.useEffect(() => {
				if (!open) return undefined;
				const gen = ++generation.current;
				jobRef.current = null;
				setTab('clone');
				setUrl('');
				setDestination('');
				setDestinationEdited(false);
				setCloning(false);
				setLog([]);
				setLogTruncated(false);
				setCloneError(null);
				setListing(null);
				setListingError(null);
				setListingLoading(false);
				setFolderDraft(null);
				setCreatingFolder(false);
				setFolderError(null);
				setAuthError(null);
				setAuth({ signedIn: false, login: '', source: 'none', via: 'none', scopes: '' });
				setTokenOpen(false);
				setTokenDraft('');
				setTokenSaving(false);
				setTokenError(null);
				setDevice(null);
				setSigningIn(false);
				setCopied(false);
				setRepos([]);
				setReposPage(0);
				setReposHasMore(false);
				setReposLoading(false);
				setReposError(null);
				setRepoQuery('');
				setManualUrl(false);
				setReposAttempted(false);
				fetch(CONFIG_PATH, { cache: 'no-store' })
					.then((response) => (response.ok ? response.json() : null))
					.then((config) => {
						if (gen !== generation.current || config === null) return;
						setDefaultRoot(typeof config.defaultRoot === 'string' ? config.defaultRoot : '');
						setAuth(readAuth(config.auth));
					})
					.catch(() => {});
				const focus = setTimeout(() => urlInput.current?.focus(), 40);
				return () => clearTimeout(focus);
			}, [open]);

			React.useEffect(() => {
				if (!open || destinationEdited) return;
				setDestination(suggestDestination(defaultRoot, url) ?? '');
			}, [open, url, defaultRoot, destinationEdited]);

			React.useEffect(() => () => {
				generation.current += 1;
			}, []);

			/**
			 * List one folder level; failures stay inside the dialog.
			 * @param path - folder to list, or undefined for the home directory.
			 */
			const loadFolder = React.useCallback(async (path) => {
				const gen = generation.current;
				setListingLoading(true);
				setListingError(null);
				setFolderError(null);
				try {
					const result = await listDirectory(path);
					if (gen !== generation.current) return;
					setListing(result);
				} catch (error) {
					if (gen !== generation.current) return;
					setListingError(messageOf(error));
				} finally {
					if (gen === generation.current) setListingLoading(false);
				}
			}, [listDirectory]);

			React.useEffect(() => {
				if (!open || tab !== 'folder' || listing !== null || listingLoading || listingError !== null) return;
				void loadFolder(undefined);
			}, [open, tab, listing, listingLoading, listingError, loadFolder]);

			/**
			 * Load one page of the signed-in account's repositories.
			 * @param page - 1-based page to fetch; page 1 replaces the list.
			 */
			const loadRepos = React.useCallback(async (page) => {
				const gen = generation.current;
				setReposLoading(true);
				setReposError(null);
				try {
					const response = await fetch(`${REPOS_PATH}?page=${page}`, { cache: 'no-store' });
					const payload = await response.json().catch(() => null);
					if (!response.ok) {
						throw new Error(typeof payload?.error === 'string' ? payload.error : `Repository list failed (${response.status}).`);
					}
					if (gen !== generation.current) return;
					const list = Array.isArray(payload?.repos) ? payload.repos.filter((repo) => typeof repo?.fullName === 'string') : [];
					setRepos((current) => (page === 1 ? list : [...current, ...list]));
					setReposPage(page);
					setReposHasMore(payload?.hasMore === true);
				} catch (error) {
					if (gen !== generation.current) return;
					setReposError(messageOf(error));
				} finally {
					if (gen === generation.current) setReposLoading(false);
				}
			}, []);

			React.useEffect(() => {
				// One automatic attempt per dialog opening: a failure shows inline and
				// stays there instead of retrying on every render.
				if (!open || !auth.signedIn || manualUrl || reposAttempted) return;
				setReposAttempted(true);
				void loadRepos(1);
			}, [open, auth.signedIn, manualUrl, reposAttempted, loadRepos]);

			/**
			 * Adopt one repository from the account list as the clone target.
			 * @param repo - `{ fullName }` entry from the list.
			 */
			const selectRepo = (repo) => {
				setUrl(repo.fullName);
				setDestinationEdited(false);
				setCloneError(null);
			};

			/**
			 * Close the flow, aborting a clone that is still running.
			 */
			const close = React.useCallback(() => {
				const id = jobRef.current;
				generation.current += 1;
				jobRef.current = null;
				setCloning(false);
				if (typeof id === 'string') {
					fetch(`${CLONE_PATH}?id=${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
				}
				onCancel();
			}, [onCancel]);

			/**
			 * Start a clone and follow its progress until it settles.
			 */
			const startClone = async () => {
				if (cloning || busy) return;
				const gen = ++generation.current;
				setCloning(true);
				setCloneError(null);
				setLog([]);
				setLogTruncated(false);
				try {
					const response = await fetch(CLONE_PATH, {
						method: 'POST',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify({ url, destination }),
					});
					const payload = await response.json().catch(() => ({}));
					if (!response.ok) throw new Error(typeof payload.error === 'string' ? payload.error : `Clone request failed (${response.status}).`);
					const id = payload.id;
					if (typeof id !== 'string') throw new Error('The host returned no clone job.');
					// The dialog may have closed while the POST was in flight: no ref
					// existed for close() to cancel, so stop the job here instead.
					if (gen !== generation.current) {
						fetch(`${CLONE_PATH}?id=${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
						return;
					}
					jobRef.current = id;
					for (;;) {
						await delay(POLL_MS);
						if (gen !== generation.current) return;
						const status = await fetch(`${STATUS_PATH}?id=${encodeURIComponent(id)}`, { cache: 'no-store' });
						const snapshot = await status.json().catch(() => ({}));
						if (!status.ok) throw new Error(typeof snapshot.error === 'string' ? snapshot.error : `Clone status failed (${status.status}).`);
						if (gen !== generation.current) return;
						setLog(Array.isArray(snapshot.lines) ? snapshot.lines : []);
						setLogTruncated(snapshot.truncated === true);
						if (snapshot.state === 'done') {
							jobRef.current = null;
							setCloning(false);
							onPicked(snapshot.path);
							return;
						}
						if (snapshot.state === 'error') {
							jobRef.current = null;
							setCloning(false);
							setCloneError(typeof snapshot.error === 'string' ? snapshot.error : t('clone.failed'));
							return;
						}
						if (snapshot.state === 'cancelled') {
							jobRef.current = null;
							setCloning(false);
							return;
						}
					}
				} catch (error) {
					if (gen !== generation.current) return;
					jobRef.current = null;
					setCloning(false);
					setCloneError(messageOf(error));
				}
			};

			/**
			 * Create a folder inside the listed level and select it.
			 */
			const confirmFolder = async () => {
				const name = (folderDraft ?? '').trim();
				if (name === '' || listing === null) return;
				const gen = generation.current;
				setCreatingFolder(true);
				setFolderError(null);
				try {
					const created = await createDirectory(listing.path, name);
					if (gen !== generation.current) return;
					setFolderDraft(null);
					await loadFolder(created);
				} catch (error) {
					if (gen !== generation.current) return;
					setFolderError(messageOf(error));
				} finally {
					if (gen === generation.current) setCreatingFolder(false);
				}
			};

			/**
			 * Start a GitHub device sign-in and show the operator the code to approve.
			 */
			const signIn = async () => {
				if (signingIn) return;
				setSigningIn(true);
				setAuthError(null);
				setCopied(false);
				try {
					const response = await fetch(DEVICE_PATH, { method: 'POST' });
					const payload = await response.json().catch(() => null);
					if (!response.ok) throw new Error(typeof payload?.error === 'string' ? payload.error : `${tRef.current('auth.failed')} (${response.status})`);
					if (payload === null || typeof payload.id !== 'string') throw new Error(tRef.current('auth.failed'));
					setDevice({
						id: payload.id,
						userCode: typeof payload.userCode === 'string' ? payload.userCode : '',
						verificationUri: typeof payload.verificationUri === 'string' ? payload.verificationUri : 'https://github.com/login/device',
						state: 'pending',
						error: null,
					});
				} catch (error) {
					setAuthError(messageOf(error));
				} finally {
					setSigningIn(false);
				}
			};

			/** Withdraw the pending sign-in panel and stop the host-side poll. */
			const cancelDevice = () => {
				const id = device === null ? null : device.id;
				setDevice(null);
				setAuthError(null);
				if (id !== null) fetch(`${DEVICE_PATH}?id=${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
			};

			/** Forget the stored GitHub token on the host. */
			const signOut = async () => {
				setAuthError(null);
				setDevice(null);
				try {
					const response = await fetch(AUTH_PATH, { method: 'DELETE' });
					const payload = await response.json().catch(() => null);
					if (!response.ok) throw new Error(`${tRef.current('auth.failed')} (${response.status})`);
					setAuth(readAuth(payload));
					setRepos([]);
					setReposPage(0);
					setReposHasMore(false);
					setReposError(null);
					setRepoQuery('');
					setManualUrl(false);
					setReposAttempted(false);
				} catch (error) {
					setAuthError(messageOf(error));
				}
			};

			/**
			 * Store a token the operator pasted, then reload the repository list.
			 * A token with the repo scope reaches private repositories, which the
			 * device-flow sign-in cannot always see.
			 */
			const saveToken = async () => {
				const candidate = tokenDraft.trim();
				if (candidate === '') return;
				setTokenSaving(true);
				setTokenError(null);
				try {
					const response = await fetch(TOKEN_PATH, {
						method: 'POST',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify({ token: candidate }),
					});
					const payload = await response.json().catch(() => null);
					if (!response.ok) {
						throw new Error(typeof payload?.error === 'string' ? payload.error : `${tRef.current('auth.failed')} (${response.status})`);
					}
					setAuth(readAuth(payload));
					setTokenDraft('');
					setTokenOpen(false);
					setRepos([]);
					setReposPage(0);
					setReposHasMore(false);
					setReposError(null);
					setRepoQuery('');
					setManualUrl(false);
					setReposAttempted(false);
				} catch (error) {
					setTokenError(messageOf(error));
				} finally {
					setTokenSaving(false);
				}
			};

			/** Copy the device code when the browser allows clipboard access. */
			const copyCode = async () => {
				if (device === null) return;
				try {
					await navigator.clipboard.writeText(device.userCode);
					setCopied(true);
				} catch {
					// Clipboard access is optional; the code stays readable.
				}
			};

			React.useEffect(() => {
				if (!open || device === null || device.state !== 'pending') return undefined;
				const gen = generation.current;
				let cancelled = false;
				/** Consecutive status failures; one dropped request must not end the sign-in. */
				let failures = 0;
				const follow = async () => {
					for (;;) {
						await delay(AUTH_POLL_MS);
						if (cancelled) return;
						let payload;
						try {
							const response = await fetch(`${DEVICE_PATH}?id=${encodeURIComponent(device.id)}`, { cache: 'no-store' });
							payload = await response.json().catch(() => null);
							if (!response.ok || payload === null) throw new Error(tRef.current('auth.failed'));
						} catch (error) {
							if (cancelled || gen !== generation.current) return;
							failures += 1;
							if (failures < 3) continue;
							setDevice((current) => current === null ? null : { ...current, state: 'error', error: messageOf(error) });
							return;
						}
						if (cancelled || gen !== generation.current) return;
						failures = 0;
						if (payload.state === 'pending') continue;
						if (payload.state === 'done') {
							setAuth({
								signedIn: true,
								login: typeof payload.login === 'string' ? payload.login : '',
								source: 'stored',
							});
							setDevice(null);
							return;
						}
						setDevice((current) => current === null ? null : {
							...current,
							state: typeof payload.state === 'string' ? payload.state : 'error',
							error: typeof payload.error === 'string' ? payload.error : null,
						});
						return;
					}
				};
				void follow();
				return () => {
					cancelled = true;
				};
			}, [open, device]);

			if (!open) return null;

			const commitBusy = busy || cloning;
			const tabButton = (id, label) => h('button', {
				type: 'button',
				role: 'tab',
				'aria-selected': tab === id,
				className: tab === id ? 'gw-tab gw-tab--active' : 'gw-tab',
				disabled: cloning,
				onClick: () => setTab(id),
			}, label);

			const head = h('div', { className: 'gw-head' },
				h('div', null,
					h('h2', { className: 'gw-title' }, t('dialog.title')),
					h('p', { className: 'gw-sub' }, t('dialog.subtitle')),
				),
				h('button', {
					type: 'button',
					className: 'gw-icon',
					'aria-label': t('dialog.close'),
					onClick: () => close(),
				}, '×'),
			);

			const tabs = h('div', { className: 'gw-tabs', role: 'tablist' },
				tabButton('clone', t('tab.clone')),
				tabButton('folder', t('tab.folder')),
			);

			/** Account line: a named account when GitHub told us one, otherwise a generic state. */
			const authLabel = auth.login !== ''
				? `${t('auth.signedInAs')} ${auth.login}`
				: auth.source === 'env'
					? `${t('auth.signedInAs')} ${t('auth.envAccount')}`
					: t('auth.signedIn');

			const authBlock = h('div', { className: 'gw-auth' },
				auth.signedIn
					? h('div', { className: 'gw-inline' },
						h('span', { className: 'gw-label' }, authLabel),
						h('span', { className: 'gw-grow' }),
						auth.source === 'stored'
							? h('button', {
								type: 'button',
								className: 'gw-btn',
								disabled: cloning,
								onClick: () => void signOut(),
							}, t('auth.signOut'))
							: null,
					)
					: device === null
						? h('div', { className: 'gw-inline' },
							h('button', {
								type: 'button',
								className: 'gw-btn',
								disabled: signingIn || cloning,
								onClick: () => void signIn(),
							}, t('auth.signIn')),
							h('span', { className: 'gw-hint' }, t('auth.hint')),
						)
						: h('div', { className: 'gw-device' },
							h('span', { className: 'gw-label' }, t('auth.deviceTitle')),
							h('p', { className: 'gw-hint' }, t('auth.deviceStep')),
							h('div', { className: 'gw-inline' },
								h('code', { className: 'gw-code' }, device.userCode),
								h('button', {
									type: 'button',
									className: 'gw-btn',
									onClick: () => void copyCode(),
								}, copied ? t('auth.copied') : t('auth.copy')),
								h('a', {
									className: 'gw-link',
									href: device.verificationUri,
									target: '_blank',
									rel: 'noreferrer',
								}, t('auth.open')),
							),
							device.state === 'pending' ? h('p', { className: 'gw-hint' }, t('auth.waiting')) : null,
							device.state === 'denied' ? h('p', { className: 'gw-error', role: 'alert' }, t('auth.denied')) : null,
							device.state === 'expired' ? h('p', { className: 'gw-error', role: 'alert' }, t('auth.expired')) : null,
							device.state === 'error' ? h('p', { className: 'gw-error', role: 'alert' }, `${t('auth.failed')} ${device.error ?? ''}`) : null,
							h('div', { className: 'gw-inline' },
								device.state === 'pending'
									? h('button', {
										type: 'button',
										className: 'gw-btn',
										onClick: () => cancelDevice(),
									}, t('dialog.cancel'))
									: h('button', {
										type: 'button',
										className: 'gw-btn',
										onClick: () => void signIn(),
									}, t('auth.retry')),
							),
						),
				// A pasted token reaches private repositories that the device-flow
				// sign-in cannot see, so it is offered beside either sign-in state.
				device === null
					? tokenOpen
						? h('div', { className: 'gw-inline' },
							h('input', {
								className: 'gw-input',
								type: 'password',
								value: tokenDraft,
								placeholder: t('auth.tokenPlaceholder'),
								'aria-label': t('auth.tokenPlaceholder'),
								autoComplete: 'off',
								spellCheck: false,
								disabled: tokenSaving || cloning,
								onChange: (event) => setTokenDraft(event.target.value),
								onKeyDown: (event) => {
									if (event.key === 'Enter') {
										event.preventDefault();
										void saveToken();
									}
								},
							}),
							h('button', {
								type: 'button',
								className: 'gw-btn gw-btn--primary',
								disabled: tokenSaving || tokenDraft.trim() === '',
								onClick: () => void saveToken(),
							}, tokenSaving ? t('auth.saving') : t('auth.saveToken')),
							h('button', {
								type: 'button',
								className: 'gw-btn',
								onClick: () => {
									setTokenOpen(false);
									setTokenError(null);
								},
							}, t('dialog.cancel')),
						)
						: h('button', {
							type: 'button',
							className: 'gw-link',
							onClick: () => setTokenOpen(true),
						}, t('auth.useToken'))
					: null,
				auth.signedIn && auth.via === 'device'
					&& !auth.scopes.toLowerCase().split(/[\s,]+/).includes('repo')
					&& !repos.some((repo) => repo.private === true)
					? h('p', { className: 'gw-hint' }, t('auth.publicOnly'))
					: null,
				tokenError !== null ? h('p', { className: 'gw-error', role: 'alert' }, tokenError) : null,
				auth.signedIn && auth.source === 'env' ? h('p', { className: 'gw-hint' }, t('clone.tokenReady')) : null,
				authError !== null ? h('p', { className: 'gw-error', role: 'alert' }, authError) : null,
			);

			/** Repository choices, filtered locally by the operator's query. */
			const repoQueryText = repoQuery.trim().toLowerCase();
			const visibleRepos = repos.filter((repo) => repoQueryText === ''
				|| repo.fullName.toLowerCase().includes(repoQueryText)
				|| (typeof repo.description === 'string' && repo.description.toLowerCase().includes(repoQueryText)));

			const repoPicker = h('div', { className: 'gw-picker' },
				h('input', {
					className: 'gw-input',
					type: 'search',
					value: repoQuery,
					placeholder: t('repos.search'),
					'aria-label': t('repos.search'),
					autoFocus: true,
					autoComplete: 'off',
					spellCheck: false,
					disabled: cloning,
					onChange: (event) => setRepoQuery(event.target.value),
				}),
				h('div', { className: 'gw-repos' },
					reposLoading && repos.length === 0 ? h('p', { className: 'gw-hint' }, t('repos.loading')) : null,
					visibleRepos.length === 0 && !reposLoading ? h('p', { className: 'gw-hint' }, t('repos.empty')) : null,
					visibleRepos.map((repo) => h('button', {
						key: repo.fullName,
						type: 'button',
						className: repo.fullName === url ? 'gw-repo gw-repo--active' : 'gw-repo',
						title: typeof repo.description === 'string' && repo.description !== '' ? `${repo.fullName}, ${repo.description}` : repo.fullName,
						disabled: cloning,
						onClick: () => selectRepo(repo),
					},
						h('span', { className: 'gw-glyph', 'aria-hidden': true }, repo.private === true ? '🔒' : '▸'),
						h('span', { className: 'gw-repoName' }, repo.fullName),
						repo.private === true ? h('span', { className: 'gw-badge' }, t('repos.private')) : null,
					)),
				),
				reposError !== null ? h('p', { className: 'gw-error', role: 'alert' }, `${t('repos.failed')} ${reposError}`) : null,
				reposHasMore
					? h('button', {
						type: 'button',
						className: 'gw-btn',
						disabled: reposLoading || cloning,
						onClick: () => void loadRepos(reposPage + 1),
					}, t('repos.loadMore'))
					: null,
				h('button', {
					type: 'button',
					className: 'gw-link',
					onClick: () => setManualUrl(true),
				}, t('repos.manual')),
			);

			const repoSection = auth.signedIn && !manualUrl
				? field(t('repos.pick'), repoPicker)
				: field(t('clone.repo'), h('div', { className: 'gw-picker' },
					h('input', {
						ref: urlInput,
						className: 'gw-input',
						type: 'text',
						value: url,
						placeholder: t('clone.repoPlaceholder'),
						'aria-label': t('clone.repo'),
						autoComplete: 'off',
						spellCheck: false,
						disabled: cloning,
						onChange: (event) => {
							setUrl(event.target.value);
							setCloneError(null);
						},
					}),
					auth.signedIn
						? h('button', {
							type: 'button',
							className: 'gw-link',
							onClick: () => setManualUrl(false),
						}, t('repos.list'))
						: h('p', { className: 'gw-hint' }, t('repos.signedOut')),
				));

			let body;
			let foot;
			if (tab === 'clone') {
				body = h('div', { className: 'gw-body' },
					authBlock,
					repoSection,
					h('p', { className: 'gw-hint' }, t('clone.branchHint')),
					field(t('clone.destination'), h('input', {
						className: 'gw-input',
						type: 'text',
						value: destination,
						placeholder: defaultRoot === '' ? '/absolute/path' : `${defaultRoot}/owner/repo`,
						'aria-label': t('clone.destination'),
						autoComplete: 'off',
						spellCheck: false,
						disabled: cloning,
						onChange: (event) => {
							setDestination(event.target.value);
							setDestinationEdited(true);
						},
					})),
					h('p', { className: 'gw-hint' }, t('clone.destinationHint')),
					cloning ? h('div', { className: 'gw-progress' },
						h('div', { className: 'gw-status' }, h('span', { className: 'gw-dot' }), t('clone.running')),
						h('pre', { className: 'gw-log' }, log.length > 0 ? log.join('\n') : t('clone.waiting')),
						logTruncated ? h('p', { className: 'gw-hint' }, t('clone.truncated')) : null,
					) : null,
					cloneError !== null ? h('p', { className: 'gw-error', role: 'alert' }, cloneError) : null,
				);
				foot = h('div', { className: 'gw-foot' },
					h('span', { className: 'gw-grow' }),
					h('button', {
						type: 'button',
						className: 'gw-btn',
						onClick: () => close(),
					}, cloning ? t('clone.cancelClone') : t('dialog.cancel')),
					h('button', {
						type: 'button',
						className: 'gw-btn gw-btn--primary',
						disabled: commitBusy || url.trim() === '',
						onClick: () => void startClone(),
					}, t('clone.submit')),
				);
			} else {
				const crumbs = listing === null ? [] : listing.crumbs;
				const entries = listing === null ? [] : listing.entries;
				body = h('div', { className: 'gw-body' },
					h('div', { className: 'gw-crumbs' },
						crumbs.map((crumb, index) => h(React.Fragment, { key: crumb.path },
							index === 0 ? null : h('span', { className: 'gw-sep' }, '/'),
							h('button', {
								type: 'button',
								className: 'gw-crumb',
								title: crumb.path,
								disabled: listingLoading,
								onClick: () => void loadFolder(crumb.path),
							}, crumb.name),
						)),
					),
					listingLoading ? h('p', { className: 'gw-hint' }, t('folder.loading')) : null,
					listingError !== null ? h('p', { className: 'gw-error', role: 'alert' }, `${t('folder.failed')} ${listingError}`) : null,
					h('div', { className: 'gw-list' },
						entries.length === 0 && listing !== null && !listingLoading
							? h('p', { className: 'gw-hint' }, t('folder.empty'))
							: null,
						entries.map((entry) => h('button', {
							key: entry.path,
							type: 'button',
							className: 'gw-row',
							title: entry.path,
							disabled: listingLoading,
							onClick: () => void loadFolder(entry.path),
						},
							h('span', { className: 'gw-glyph', 'aria-hidden': true }, '▸'),
							h('span', { className: 'gw-rowName' }, entry.name),
						)),
					),
					folderDraft === null ? null : h('div', { className: 'gw-inline' },
						h('input', {
							className: 'gw-input',
							type: 'text',
							value: folderDraft,
							placeholder: t('folder.name'),
							'aria-label': t('folder.name'),
							autoFocus: true,
							disabled: creatingFolder,
							onChange: (event) => setFolderDraft(event.target.value),
							onKeyDown: (event) => {
								if (event.key === 'Enter') {
									event.preventDefault();
									void confirmFolder();
								}
								if (event.key === 'Escape') {
									event.stopPropagation();
									setFolderDraft(null);
								}
							},
						}),
						h('button', {
							type: 'button',
							className: 'gw-btn gw-btn--primary',
							disabled: creatingFolder || folderDraft.trim() === '',
							onClick: () => void confirmFolder(),
						}, t('folder.create')),
						h('button', {
							type: 'button',
							className: 'gw-btn',
							disabled: creatingFolder,
							onClick: () => setFolderDraft(null),
						}, t('dialog.cancel')),
					),
					folderError !== null ? h('p', { className: 'gw-error', role: 'alert' }, folderError) : null,
				);
				foot = h('div', { className: 'gw-foot' },
					h('button', {
						type: 'button',
						className: 'gw-btn',
						disabled: listing === null || listingLoading,
						onClick: () => setFolderDraft(''),
					}, t('folder.new')),
					h('span', { className: 'gw-grow' }),
					h('button', {
						type: 'button',
						className: 'gw-btn',
						onClick: () => close(),
					}, t('dialog.cancel')),
					h('button', {
						type: 'button',
						className: 'gw-btn gw-btn--primary',
						disabled: commitBusy || listing === null || listingLoading,
						onClick: () => {
							if (listing !== null) onPicked(listing.path);
						},
					}, t('folder.use')),
				);
			}

			const dialog = h('div', {
				className: 'gw-scrim',
				onMouseDown: (event) => {
					if (event.target === event.currentTarget && !cloning) close();
				},
				onKeyDown: (event) => {
					if (event.key === 'Escape' && !cloning) {
						event.stopPropagation();
						close();
					}
				},
			},
				h('style', { key: 'style' }, CSS),
				h('div', {
					className: 'gw-card',
					role: 'dialog',
					'aria-modal': 'true',
					'aria-label': t('dialog.title'),
				}, head, tabs, body, foot),
			);

			return ReactDOM.createPortal(dialog, document.body ?? document.documentElement);
		}

		/**
		 * Client plugin body: register the dialog dictionaries and fill every
		 * directory-flow hole. The holes carry the same owner conversation and
		 * the same occupant, and `slots.inject` keeps the registration alive
		 * across a declaration collapse. `workspace.picker.directoryFlow` (the
		 * hole under each `workspace.picker` Factory occurrence) exists from dsh
		 * 0.2.3-alpha.4; it is injected on its own, so a dsh without it never
		 * declares it and the other two holes are filled all the same.
		 * @param ctx - Client plugin context.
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
			}, 'git-workspace: dialog dictionaries');

			const injected = () => ({
				t: ctx.locale.bind(NS),
				listDirectory: (path, signal) => ctx.uiWorkspace.listDirectory(path, signal),
				createDirectory: (path, name) => ctx.uiWorkspace.createDirectory(path, name),
			});

			ctx.slots.inject('conversation.hero.workspace.directoryFlow', () => ctx.slots.inject('sidebar.workspaces.directoryFlow', function* () {
				yield ctx.slots.register({
					name: 'conversation.hero.workspace.directoryFlow',
					priority: FLOW_PRIORITY,
					inject: injected,
				}, GitWorkspaceFlow);
				yield ctx.slots.register({
					name: 'sidebar.workspaces.directoryFlow',
					priority: FLOW_PRIORITY,
					inject: injected,
				}, GitWorkspaceFlow);
			}));
			ctx.slots.inject('workspace.picker.directoryFlow', () => ctx.slots.register({
				name: 'workspace.picker.directoryFlow',
				priority: FLOW_PRIORITY,
				inject: injected,
			}, GitWorkspaceFlow));
		}

		return { inject: ['slots', 'uiWorkspace', 'locale'], apply };
	},
});
