/**
 * git-pr-status: Client half, the branch picker and the session pull-request chip.
 *
 * Fills the `conversation.input.dock` strip (above the composer, where the
 * goal bar also docks) with one chip once the session's agent has opened a
 * pull request, like the Claude app: branch glyph, `#number`, branch name,
 * merge conflicts, the head commit's CI state, and the live state (Open,
 * Draft, Merged, Closed). The chip links to the pull request; a draft can be
 * marked ready for review; an open, mergeable pull request gets a Merge
 * button that opens a confirmation with the merge method and an explicit
 * commit title and message; its X hides it for that pull request in this
 * browser.
 *
 * Before there is one, on a session branch with commits the strip offers
 * "Create PR" (and "Draft"), like the Claude app: the Host half pushes the
 * branch and opens the pull request (`/api/git-pr-status/create`), then the
 * chip takes over.
 *
 * Start screen: a new session in a GitHub clone lists the repository's open
 * issues and pull requests under the composer (`/api/git-pr-status/github`).
 * Start session puts the issue or pull request into the draft, and for a pull
 * request picks its branch in the branch picker, so the session works on it.
 *
 * It asks the Host half (`/api/git-pr-status/session`) every 15 s while the
 * tab is visible, right away when a turn ends, and when the tab comes back.
 *
 * Follows the bundle conventions of this deployment: `window.__ModuleLoader__`,
 * dictionaries for en/zh, `slots` + `locale` injected services, `--dsw-alias-*`
 * theme tokens.
 */

window.__ModuleLoader__.load({
	id: '@local/git-pr-status',
	factory: (require) => {
		const React = require('react');
		const ReactDOM = require('react-dom');
		const h = React.createElement;
		const GITHUB_PATH = '/api/git-pr-status/github';
		/** Branch picker choice made by the start screen (detail: { sessionId, choice }). */
		const CHOICE_EVENT = 'git-pr-status:choice';

		const NS = 'git-pr-status';
		const SESSION_PATH = '/api/git-pr-status/session';
		const CREATE_PATH = '/api/git-pr-status/create';
		const MERGE_PATH = '/api/git-pr-status/merge';
		const READY_PATH = '/api/git-pr-status/ready';
		const POLL_MS = 15000;

		const en = {
			'state.open': 'Open',
			'state.draft': 'Draft',
			'state.merged': 'Merged',
			'state.closed': 'Closed',
			'chip.title': 'Pull request #{number}: {title}',
			'chip.dismiss': 'Hide',
			'picker.newFrom': 'New branch from {base}',
			'picker.existing': 'Existing branches',
			'picker.search': 'Search branches',
			'picker.none': 'No branch: work in the clone ({branch})',
			'picker.hint': 'The session gets its own copy of the repository on this branch.',
			'picker.label': 'Branch',
			'picker.newFrom.short': 'New from {base}',
			'picker.loading': 'Loading branches…',
			'picker.empty': 'No branch matches.',
			'picker.from': 'New from here',
			'create.ahead': '{ahead} commits ahead of {base}',
			'create.ahead.one': '1 commit ahead of {base}',
			'create.button': 'Create PR',
			'create.draft': 'Draft',
			'create.draft.title': 'Create a draft pull request',
			'create.busy': 'Pushing and opening…',
			'create.title': 'Push {branch} and open a pull request into {base}',
			'gh.issues': 'Issues',
			'gh.pulls': 'Pull requests',
			'gh.start': 'Start session',
			'gh.empty.issues': 'No open issues.',
			'gh.empty.pulls': 'No open pull requests.',
			'gh.loading': 'Loading from GitHub…',
			'gh.search': 'Filter',
			'gh.fork': 'fork',
			'gh.draft': 'draft',
			'gh.prompt.issue': 'Work on issue #{number}: {title}',
			'gh.prompt.pull': 'Continue pull request #{number}: {title} (branch {branch})',
			'gh.prompt.fork': 'This pull request comes from a fork: fetch it with `git fetch origin pull/{number}/head` first.',
			'conflict.badge': 'Conflicts',
			'conflict.title': 'This branch conflicts with its base branch.',
			'checks.success': 'CI passing',
			'checks.failure': 'CI failing',
			'checks.pending': 'CI running',
			'checks.unknown': 'CI unknown',
			'checks.title': '{total} checks: {failing} failing, {pending} pending',
			'merge.button': 'Merge',
			'merge.heading': 'Merge pull request #{number}',
			'merge.method.squash': 'Squash and merge',
			'merge.method.merge': 'Create a merge commit',
			'merge.method.rebase': 'Rebase and merge',
			'merge.commitTitle': 'Commit title',
			'merge.commitMessage': 'Commit message',
			'merge.hint': 'Squash merge is the default: {base} gets one commit with this title and message.',
			'merge.checksWarn': 'CI is failing. GitHub may still refuse the merge.',
			'merge.conflicts': 'This branch conflicts with its base branch.',
			'merge.wait': 'GitHub is still checking whether this pull request can merge.',
			'merge.cancel': 'Cancel',
			'merge.confirm': 'Merge',
			'merge.busy': 'Merging…',
			'ready.button': 'Ready for review',
			'ready.title': 'Mark pull request #{number} ready for review',
			'ready.busy': 'Marking ready…',
		};
		const zh = {
			'state.open': '已打开',
			'state.draft': '草稿',
			'state.merged': '已合并',
			'state.closed': '已关闭',
			'chip.title': '拉取请求 #{number}：{title}',
			'chip.dismiss': '隐藏',
			'picker.newFrom': '从 {base} 新建分支',
			'picker.existing': '已有分支',
			'picker.search': '搜索分支',
			'picker.none': '不建分支：在克隆中工作（{branch}）',
			'picker.hint': '会话将在该分支上使用独立的仓库副本。',
			'picker.label': '分支',
			'picker.newFrom.short': '从 {base} 新建',
			'picker.loading': '正在加载分支…',
			'picker.empty': '没有匹配的分支。',
			'picker.from': '从此新建',
			'create.ahead': '领先 {base} {ahead} 个提交',
			'create.ahead.one': '领先 {base} 1 个提交',
			'create.button': '创建 PR',
			'create.draft': '草稿',
			'create.draft.title': '创建草稿拉取请求',
			'create.busy': '正在推送并创建…',
			'create.title': '推送 {branch} 并向 {base} 创建拉取请求',
			'gh.issues': '议题',
			'gh.pulls': '拉取请求',
			'gh.start': '开始会话',
			'gh.empty.issues': '没有打开的议题。',
			'gh.empty.pulls': '没有打开的拉取请求。',
			'gh.loading': '正在从 GitHub 加载…',
			'gh.search': '筛选',
			'gh.fork': '复刻',
			'gh.draft': '草稿',
			'gh.prompt.issue': '处理议题 #{number}：{title}',
			'gh.prompt.pull': '继续拉取请求 #{number}：{title}（分支 {branch}）',
			'gh.prompt.fork': '此拉取请求来自复刻：请先执行 `git fetch origin pull/{number}/head`。',
			'conflict.badge': '冲突',
			'conflict.title': '该分支与目标分支存在冲突。',
			'checks.success': 'CI 通过',
			'checks.failure': 'CI 失败',
			'checks.pending': 'CI 运行中',
			'checks.unknown': 'CI 未知',
			'checks.title': '共 {total} 项检查：{failing} 项失败，{pending} 项进行中',
			'merge.button': '合并',
			'merge.heading': '合并拉取请求 #{number}',
			'merge.method.squash': '压缩合并',
			'merge.method.merge': '创建合并提交',
			'merge.method.rebase': '变基合并',
			'merge.commitTitle': '提交标题',
			'merge.commitMessage': '提交说明',
			'merge.hint': '默认以压缩方式合并到 {base}，使用此标题与说明。',
			'merge.checksWarn': 'CI 未通过，GitHub 仍可能拒绝合并。',
			'merge.conflicts': '该分支与目标分支存在冲突。',
			'merge.wait': 'GitHub 仍在判断该拉取请求是否可以合并。',
			'merge.cancel': '取消',
			'merge.confirm': '合并',
			'merge.busy': '正在合并…',
			'ready.button': '准备审阅',
			'ready.title': '将拉取请求 #{number} 标记为可供审阅',
			'ready.busy': '正在标记…',
		};
		const DICTIONARIES = [['en', en], ['zh', zh]];

		const CSS = `
.gpr-chip{--gpr-c:var(--dsw-alias-state-success-primary,#1a7f37);box-sizing:border-box;display:flex;align-items:center;gap:8px;width:100%;max-width:var(--dsh-composer-card-max-width,774px);margin:0 auto 8px;padding:7px 8px 7px 12px;border-radius:10px;border:1px solid color-mix(in srgb,var(--gpr-c) 28%,transparent);background:color-mix(in srgb,var(--gpr-c) 12%,var(--dsw-alias-bg-base,transparent));color:var(--gpr-c);font-size:13px;line-height:18px;min-width:0}
.gpr-chip:hover{background:color-mix(in srgb,var(--gpr-c) 18%,var(--dsw-alias-bg-base,transparent))}
.gpr-chip--merged{--gpr-c:#8250df}
.gpr-chip--closed{--gpr-c:var(--dsw-alias-state-error-primary,#cf222e)}
.gpr-chip--draft{--gpr-c:var(--dsw-alias-label-secondary,#59636e)}
.gpr-main{display:flex;align-items:center;gap:10px;flex:1 1 auto;min-width:0;color:inherit;text-decoration:none;border-radius:6px;outline:none}
.gpr-main:focus-visible{outline:2px solid color-mix(in srgb,var(--gpr-c) 55%,transparent);outline-offset:2px}
.gpr-icon{flex:none;width:14px;height:14px}
.gpr-num{flex:none;font-weight:600}
.gpr-branch{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;opacity:.9}
.gpr-state{flex:none;font-weight:500;color:inherit;text-decoration:none}
.gpr-badge{box-sizing:border-box;flex:none;display:inline-flex;align-items:center;gap:4px;height:20px;padding:0 6px;border-radius:999px;border:1px solid color-mix(in srgb,currentColor 30%,transparent);background:color-mix(in srgb,currentColor 12%,transparent);font-size:11px;line-height:18px;font-weight:500;white-space:nowrap;text-decoration:none}
.gpr-badge:focus-visible{outline:2px solid color-mix(in srgb,currentColor 55%,transparent);outline-offset:1px}
.gpr-conflict{color:var(--dsw-alias-state-error-primary,#cf222e)}
.gpr-checks{color:var(--dsw-alias-state-success-primary,#1a7f37)}
.gpr-checks:hover{background:color-mix(in srgb,currentColor 20%,transparent)}
.gpr-checks--failure{color:var(--dsw-alias-state-error-primary,#cf222e)}
.gpr-checks--pending{color:var(--dsw-alias-state-warn-primary,#9a6700)}
.gpr-checks--unknown{color:var(--dsw-alias-label-secondary,#59636e)}
.gpr-dot{flex:none;width:6px;height:6px;border-radius:999px;background:currentColor}
.gpr-action{flex:none;height:22px;padding:0 8px;font-size:12px}
.gpr-x{flex:none;width:22px;height:22px;display:inline-flex;align-items:center;justify-content:center;border:0;border-radius:6px;background:transparent;color:inherit;font-size:16px;line-height:1;cursor:pointer;opacity:.8}
.gpr-x:hover{opacity:1;background:color-mix(in srgb,var(--gpr-c) 18%,transparent)}
.gpr-create{--gpr-c:var(--dsw-alias-label-secondary,#59636e);cursor:default}
.gpr-create:hover{background:color-mix(in srgb,var(--gpr-c) 12%,var(--dsw-alias-bg-base,transparent))}
.gpr-ahead{flex:none;font-size:12px;opacity:.85}
.gpr-btn{flex:none;height:24px;padding:0 10px;border:1px solid color-mix(in srgb,var(--gpr-c) 35%,transparent);border-radius:7px;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;font-weight:500;cursor:pointer;white-space:nowrap}
.gpr-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}
.gpr-btn--primary{border-color:transparent;background:var(--dsw-alias-brand-primary,#4d6bfe);color:var(--dsw-alias-label-primary-foreground,#fff)}
.gpr-btn--primary:hover:not(:disabled){background:var(--dsw-alias-brand-primary,#4d6bfe);filter:brightness(1.08)}
.gpr-btn:disabled{opacity:.6;cursor:progress}
.ghs{box-sizing:border-box;width:100%;max-width:var(--dsh-composer-card-max-width,774px);margin:18px auto 0;color:var(--dsw-alias-label-primary);font-size:13px;line-height:18px}
.ghs-bar{display:flex;align-items:center;gap:4px;padding:0 4px 8px}
.ghs-tab{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 10px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;cursor:pointer}
.ghs-tab[aria-selected=true]{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-weight:500}
.ghs-n{color:var(--dsw-alias-label-tertiary);font-size:11px;font-weight:400}
.ghs-filter{margin-left:auto;width:160px;height:28px;box-sizing:border-box;padding:0 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:transparent;color:inherit;font:inherit;font-size:12px;outline:none}
.ghs-filter:focus-visible{border-color:var(--dsw-alias-brand-primary)}
.ghs-repo{color:var(--dsw-alias-label-tertiary);font-size:12px;text-decoration:none;padding:0 6px;white-space:nowrap}
.ghs-repo:hover{color:var(--dsw-alias-label-secondary)}
.ghs-list{max-height:min(320px,40vh);overflow:auto}
.ghs-row{display:flex;align-items:center;gap:8px;min-height:34px;padding:0 10px;border-radius:8px;cursor:pointer}
.ghs-row:hover,.ghs-row:focus-visible{background:var(--dsw-alias-bg-layer-2);outline:none}
.ghs-ic{flex:none;width:14px;height:14px;color:var(--dsw-alias-state-success-primary,#1a7f37)}
.ghs-ic--draft{color:var(--dsw-alias-label-tertiary)}
.ghs-num{flex:none;min-width:38px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.ghs-title{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ghs-tag{flex:none;max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 6px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:18px}
.ghs-br{flex:none;max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--dsw-alias-label-secondary)}
.ghs-go{flex:none;display:none;height:24px;padding:0 10px;border:0;border-radius:7px;background:var(--dsw-alias-brand-primary,#4d6bfe);color:var(--dsw-alias-label-primary-foreground,#fff);font:inherit;font-size:12px;font-weight:500;cursor:pointer}
.ghs-row:hover .ghs-go,.ghs-row:focus-visible .ghs-go{display:inline-flex;align-items:center}
.ghs-age{flex:none;min-width:26px;text-align:right;color:var(--dsw-alias-label-tertiary);font-size:11px}
.ghs-muted{padding:10px;color:var(--dsw-alias-label-tertiary)}
.gpr-err{flex:1 1 100%;color:var(--dsw-alias-state-error-primary,#cf222e);font-size:12px;white-space:normal}

.gbp-trigger{display:inline-flex;align-items:center;gap:6px;max-width:260px;height:28px;padding:0 8px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;cursor:pointer;white-space:nowrap}
.gbp-trigger:hover,.gbp-trigger[aria-expanded=true]{background:var(--dsw-alias-bg-layer-2)}
.gbp-trigger .gpr-icon{color:var(--dsw-alias-label-secondary)}
.gbp-name{overflow:hidden;text-overflow:ellipsis}
.gbp-caret{flex:none;width:10px;height:10px;color:var(--dsw-alias-label-tertiary)}
.gbp-compact{height:26px;padding:0 6px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.gbp-pop{position:fixed;z-index:9200;width:340px;max-width:calc(100vw - 24px);max-height:min(420px,calc(100dvh - 24px));display:flex;flex-direction:column;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);border-radius:12px;box-shadow:0 16px 40px rgba(0,0,0,.28);color:var(--dsw-alias-label-primary);font-size:13px;overflow:hidden}
.gbp-search{flex:none;box-sizing:border-box;margin:10px 10px 6px;height:32px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:inherit;font:inherit;outline:none}
.gbp-search:focus-visible{border-color:var(--dsw-alias-brand-primary)}
.gbp-list{flex:1 1 auto;min-height:0;overflow:auto;padding:0 6px 6px}
.gbp-head{padding:8px 8px 4px;color:var(--dsw-alias-label-tertiary);font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.04em}
.gbp-row{box-sizing:border-box;display:flex;align-items:center;gap:8px;width:100%;min-height:32px;padding:4px 8px;border:0;border-radius:8px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.gbp-row:hover,.gbp-row[aria-selected=true]{background:var(--dsw-alias-bg-layer-2)}
.gbp-row .gbp-name{flex:1 1 auto;min-width:0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px}
.gbp-row--new .gbp-name{font-family:inherit;font-size:13px;font-weight:500}
.gbp-age{flex:none;color:var(--dsw-alias-label-tertiary);font-size:11px}
.gbp-check{flex:none;width:14px;color:var(--dsw-alias-brand-primary)}
.gbp-from{flex:none;display:none;padding:2px 6px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;cursor:pointer}
.gbp-row:hover .gbp-from{display:inline-flex}
.gbp-foot{padding:8px 14px 10px;border-top:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
.gbp-muted{padding:10px 8px;color:var(--dsw-alias-label-tertiary)}
.gpr-pop{--gpr-c:var(--dsw-alias-label-secondary,#59636e);width:340px;max-height:min(560px,calc(100dvh - 24px))}
.gpr-mhead{flex:none;padding:12px 14px 6px;font-weight:600}
.gpr-mbody{flex:1 1 auto;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:10px;padding:0 14px 10px}
.gpr-field{display:flex;flex-direction:column;gap:5px}
.gpr-label{color:var(--dsw-alias-label-tertiary);font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.04em}
.gpr-input,.gpr-select,.gpr-textarea{box-sizing:border-box;width:100%;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;outline:none}
.gpr-input,.gpr-select{height:32px;padding:0 10px}
.gpr-textarea{min-height:92px;padding:8px 10px;resize:vertical;line-height:18px}
.gpr-input:focus-visible,.gpr-select:focus-visible,.gpr-textarea:focus-visible{border-color:var(--dsw-alias-brand-primary)}
.gpr-hint{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
.gpr-warn{color:var(--dsw-alias-state-warn-primary,#9a6700);font-size:12px;line-height:16px}
.gpr-merr{color:var(--dsw-alias-state-error-primary,#cf222e);font-size:12px;line-height:16px;white-space:pre-wrap}
.gpr-mfoot{flex:none;display:flex;justify-content:flex-end;gap:8px;padding:10px 14px 12px;border-top:1px solid var(--dsw-alias-border-l1)}
.gpr-mfoot .gpr-btn{height:30px;padding:0 12px;font-size:13px}
`;

		/** Git branch glyph (open/draft) and merge glyph (merged). */
		function Icon({ state }) {
			const d = state === 'merged'
				? 'M5 3.25a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0Zm0 2.122a2.25 2.25 0 1 0-1.5 0v5.256a2.251 2.251 0 1 0 1.5 0V8.4c.88.655 1.97 1.044 3.15 1.05h.1a2.25 2.25 0 1 0 0-1.5h-.1A3.75 3.75 0 0 1 5 5.372ZM4.25 12a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm7.5-4.25a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Z'
				: 'M1.5 3.25a2.25 2.25 0 1 1 3 2.122v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.25 2.25 0 0 1 1.5 3.25Zm5.677-.177L9.573.677A.25.25 0 0 1 10 .854V2.5h1A2.5 2.5 0 0 1 13.5 5v5.628a2.251 2.251 0 1 1-1.5 0V5a1 1 0 0 0-1-1h-1v1.646a.25.25 0 0 1-.427.177L7.177 3.427a.25.25 0 0 1 0-.354ZM3.75 2.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm0 9.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm8.25.75a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0Z';
			return h('svg', { className: 'gpr-icon', viewBox: '0 0 16 16', fill: 'currentColor', 'aria-hidden': 'true' }, h('path', { d }));
		}

		/**
		 * CI badge: a colored dot and the aggregated check state of the head
		 * commit, a link to the checks page when GitHub gives one.
		 */
		function ChecksBadge({ state, label, title, url }) {
			const dot = h('span', { className: 'gpr-dot', 'aria-hidden': 'true' });
			const className = `gpr-badge gpr-checks gpr-checks--${state}`;
			const props = { className, title, 'data-testid': 'git-pr-checks' };
			return typeof url === 'string' && url !== ''
				? h('a', { ...props, href: url, target: '_blank', rel: 'noreferrer' }, dot, label)
				: h('span', props, dot, label);
		}

		const dismissKey = (sessionId) => `git-pr-status:dismissed:${sessionId}`;
		function readDismissed(sessionId) {
			try {
				return window.localStorage.getItem(dismissKey(sessionId));
			} catch {
				return null;
			}
		}
		function writeDismissed(sessionId, value) {
			try {
				window.localStorage.setItem(dismissKey(sessionId), value);
			} catch {
				// private mode: the chip simply stays hidden until reload
			}
		}

		/**
		 * The chip, one per session view: the pull request, its merge conflicts
		 * and CI state, the merge confirmation, and Ready for review on a draft.
		 * @param props - `sessionId`, `useSessions` standard props, and `t`.
		 */
		function PrChip({ sessionId, useSessions, t }) {
			const cwd = useSessions((state) => state.byId[sessionId]?.cwd);
			const running = useSessions((state) => state.byId[sessionId]?.running === true);
			const [pr, setPr] = React.useState(null);
			const [create, setCreate] = React.useState(null);
			const [busy, setBusy] = React.useState(false);
			const [error, setError] = React.useState('');
			const [dismissed, setDismissed] = React.useState(() => readDismissed(sessionId));
			const [nonce, setNonce] = React.useState(0);
			const [readyBusy, setReadyBusy] = React.useState(false);
			const [readyError, setReadyError] = React.useState('');
			const [mergeOpen, setMergeOpen] = React.useState(false);
			const [mergePos, setMergePos] = React.useState(null);
			const [method, setMethod] = React.useState('squash');
			const [title, setTitle] = React.useState('');
			const [message, setMessage] = React.useState('');
			const [merging, setMerging] = React.useState(false);
			const [mergeError, setMergeError] = React.useState('');
			const mergeRef = React.useRef(null);
			const mergeBtnRef = React.useRef(null);

			React.useEffect(() => {
				setDismissed(readDismissed(sessionId));
				setReadyError('');
				setMergeOpen(false);
				setMergeError('');
			}, [sessionId]);

			// Refresh once a turn ends: that is when a PR usually appears or merges.
			const wasRunning = React.useRef(running);
			React.useEffect(() => {
				if (wasRunning.current && !running) setNonce((n) => n + 1);
				wasRunning.current = running;
			}, [running]);

			React.useEffect(() => {
				if (typeof cwd !== 'string' || cwd === '') {
					setPr(null);
					setCreate(null);
					return undefined;
				}
				let cancelled = false;
				const tick = async () => {
					if (document.visibilityState === 'hidden') return;
					try {
						const query = new URLSearchParams({ sessionId, cwd });
						const response = await fetch(`${SESSION_PATH}?${query}`, { cache: 'no-store', credentials: 'same-origin' });
						if (!response.ok) return; // keep the last known state on a transient failure
						const body = await response.json();
						if (cancelled) return;
						setPr(body !== null && typeof body === 'object' && body.pr ? body.pr : null);
						setCreate(body !== null && typeof body === 'object' && body.create && body.branch
							? { ...body.create, branch: body.branch }
							: null);
					} catch {
						// keep the last known state
					}
				};
				void tick();
				const timer = setInterval(() => void tick(), POLL_MS);
				const onVisible = () => {
					if (document.visibilityState === 'visible') void tick();
				};
				document.addEventListener('visibilitychange', onVisible);
				return () => {
					cancelled = true;
					clearInterval(timer);
					document.removeEventListener('visibilitychange', onVisible);
				};
			}, [sessionId, cwd, nonce]);

			// A pull request that is no longer open cannot be merged: close the
			// confirmation if it was left open across a poll.
			React.useEffect(() => {
				if (pr === null || pr.state !== 'open') setMergeOpen(false);
			}, [pr]);

			React.useEffect(() => {
				if (!mergeOpen) return undefined;
				const onDown = (event) => {
					if (mergeRef.current?.contains(event.target) || mergeBtnRef.current?.contains(event.target)) return;
					setMergeOpen(false);
				};
				const onKey = (event) => {
					if (event.key === 'Escape') setMergeOpen(false);
				};
				document.addEventListener('mousedown', onDown);
				document.addEventListener('keydown', onKey);
				return () => {
					document.removeEventListener('mousedown', onDown);
					document.removeEventListener('keydown', onKey);
				};
			}, [mergeOpen]);

			if ((pr === null || !Number.isInteger(pr.number)) && create !== null && !running) {
				const open = async (draft) => {
					setBusy(true);
					setError('');
					try {
						const response = await fetch(CREATE_PATH, {
							method: 'POST',
							credentials: 'same-origin',
							headers: { 'content-type': 'application/json' },
							body: JSON.stringify({ sessionId, cwd, draft }),
						});
						const body = await response.json().catch(() => ({}));
						if (!response.ok || !body.pr) throw new Error(body.error || `HTTP ${response.status}`);
						setPr(body.pr);
						setCreate(null);
						window.open(body.pr.url, '_blank', 'noopener');
					} catch (failure) {
						setError(failure instanceof Error ? failure.message : String(failure));
					} finally {
						setBusy(false);
					}
				};
				return h(React.Fragment, null,
					h('style', null, CSS),
					h('div', {
						className: 'gpr-chip gpr-create',
						title: t('create.title', { branch: create.branch, base: create.base }),
						'data-testid': 'git-pr-create',
						style: error ? { flexWrap: 'wrap' } : undefined,
					},
					h(Icon, { state: 'open' }),
					h('span', { className: 'gpr-branch' }, create.branch),
					h('span', { className: 'gpr-ahead' }, create.ahead === 1
						? t('create.ahead.one', { base: create.base })
						: t('create.ahead', { ahead: create.ahead, base: create.base })),
					h('button', { type: 'button', className: 'gpr-btn', disabled: busy, title: t('create.draft.title'), onClick: () => void open(true) }, t('create.draft')),
					h('button', { type: 'button', className: 'gpr-btn gpr-btn--primary', disabled: busy, onClick: () => void open(false) }, busy ? t('create.busy') : t('create.button')),
					error ? h('span', { className: 'gpr-err' }, error) : null));
			}
			if (pr === null || !Number.isInteger(pr.number)) return null;
			if (dismissed === String(pr.number)) return null;
			const state = ['open', 'draft', 'merged', 'closed'].includes(pr.state) ? pr.state : 'open';
			// Conflicts and CI only mean something while the pull request can still
			// be worked on; a merged or closed one shows neither, whatever the
			// payload says.
			const active = state === 'open' || state === 'draft';
			const conflicts = active && pr.conflicts === true;
			const checks = active && pr.checks !== null && typeof pr.checks === 'object' ? pr.checks : null;
			const checksState = checks === null || checks.state === 'none'
				? null
				: ['success', 'failure', 'pending', 'unknown'].includes(checks.state)
					? checks.state
					: 'unknown';
			const base = typeof pr.base === 'string' && pr.base !== '' ? pr.base : 'main';
			const mergeable = pr.mergeable === true;
			const mergeTitle = conflicts
				? t('merge.conflicts')
				: mergeable ? t('merge.heading', { number: pr.number }) : t('merge.wait');

			/** Places the confirmation under the button, above it when there is no room. */
			const toggleMerge = () => {
				if (mergeOpen) {
					setMergeOpen(false);
					return;
				}
				const r = mergeBtnRef.current?.getBoundingClientRect();
				if (r) {
					const width = Math.min(340, window.innerWidth - 24);
					const left = Math.max(12, Math.min(r.right - width, window.innerWidth - width - 12));
					const below = window.innerHeight - r.bottom - 18;
					const above = r.top - 18;
					setMergePos(below >= 260 || below >= above
						? { left, top: r.bottom + 6, maxHeight: Math.max(160, Math.min(560, below)) }
						: { left, bottom: window.innerHeight - r.top + 6, maxHeight: Math.max(160, Math.min(560, above)) });
				}
				setMethod('squash');
				setTitle(typeof pr.merge?.title === 'string' ? pr.merge.title : (typeof pr.title === 'string' ? pr.title : ''));
				setMessage(typeof pr.merge?.message === 'string' ? pr.merge.message : '');
				setMergeError('');
				setMergeOpen(true);
			};

			const submitMerge = async () => {
				setMerging(true);
				setMergeError('');
				try {
					const response = await fetch(MERGE_PATH, {
						method: 'POST',
						credentials: 'same-origin',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify({
							sessionId,
							cwd,
							method,
							title,
							message,
							sha: typeof pr.headSha === 'string' && pr.headSha !== '' ? pr.headSha : undefined,
						}),
					});
					const body = await response.json().catch(() => ({}));
					if (!response.ok || body === null || typeof body !== 'object' || !body.pr) {
						throw new Error((body !== null && typeof body === 'object' && typeof body.error === 'string' && body.error !== '' ? body.error : '') || `HTTP ${response.status}`);
					}
					setPr(body.pr);
					setMergeOpen(false);
					setNonce((n) => n + 1);
				} catch (failure) {
					setMergeError(failure instanceof Error ? failure.message : String(failure));
				} finally {
					setMerging(false);
				}
			};

			const markReady = async () => {
				setReadyBusy(true);
				setReadyError('');
				try {
					const response = await fetch(READY_PATH, {
						method: 'POST',
						credentials: 'same-origin',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify({ sessionId, cwd }),
					});
					const body = await response.json().catch(() => ({}));
					if (!response.ok || body === null || typeof body !== 'object' || !body.pr) {
						throw new Error((body !== null && typeof body === 'object' && typeof body.error === 'string' && body.error !== '' ? body.error : '') || `HTTP ${response.status}`);
					}
					setPr(body.pr);
					setNonce((n) => n + 1);
				} catch (failure) {
					setReadyError(failure instanceof Error ? failure.message : String(failure));
				} finally {
					setReadyBusy(false);
				}
			};

			const checksBadge = checksState === null ? null : h(ChecksBadge, {
				state: checksState,
				label: t(`checks.${checksState}`),
				title: t('checks.title', {
					total: typeof checks.total === 'number' ? checks.total : 0,
					failing: typeof checks.failing === 'number' ? checks.failing : 0,
					pending: typeof checks.pending === 'number' ? checks.pending : 0,
				}),
				url: typeof checks.url === 'string' ? checks.url : '',
			});

			const mergePop = mergeOpen && mergePos !== null
				? h('div', {
					className: 'gbp-pop gpr-pop',
					ref: mergeRef,
					style: mergePos,
					role: 'dialog',
					'aria-label': t('merge.heading', { number: pr.number }),
					'data-testid': 'git-pr-merge-pop',
				},
				h('div', { className: 'gpr-mhead' }, t('merge.heading', { number: pr.number })),
				h('div', { className: 'gpr-mbody' },
					h('select', {
						className: 'gpr-select',
						value: method,
						'aria-label': t('merge.button'),
						onChange: (event) => setMethod(event.target.value),
					},
					h('option', { value: 'squash' }, t('merge.method.squash')),
					h('option', { value: 'merge' }, t('merge.method.merge')),
					h('option', { value: 'rebase' }, t('merge.method.rebase'))),
					h('label', { className: 'gpr-field' },
						h('span', { className: 'gpr-label' }, t('merge.commitTitle')),
						h('input', {
							className: 'gpr-input',
							type: 'text',
							value: title,
							spellCheck: false,
							autoFocus: true,
							onChange: (event) => setTitle(event.target.value),
						})),
					h('label', { className: 'gpr-field' },
						h('span', { className: 'gpr-label' }, t('merge.commitMessage')),
						h('textarea', {
							className: 'gpr-textarea',
							value: message,
							spellCheck: false,
							onChange: (event) => setMessage(event.target.value),
						})),
					h('div', { className: 'gpr-hint' }, t('merge.hint', { base })),
					checksState === 'failure' ? h('div', { className: 'gpr-warn' }, t('merge.checksWarn')) : null,
					mergeError !== '' ? h('div', { className: 'gpr-merr', role: 'alert' }, mergeError) : null),
				h('div', { className: 'gpr-mfoot' },
					h('button', {
						type: 'button',
						className: 'gpr-btn',
						disabled: merging,
						onClick: () => setMergeOpen(false),
					}, t('merge.cancel')),
					h('button', {
						type: 'button',
						className: 'gpr-btn gpr-btn--primary',
						disabled: merging,
						onClick: () => void submitMerge(),
						'data-testid': 'git-pr-merge-confirm',
					}, merging ? t('merge.busy') : t('merge.confirm'))))
				: null;

			return h(React.Fragment, null,
				h('style', null, CSS),
				h('div', {
					className: `gpr-chip gpr-chip--${state}`,
					'data-testid': 'git-pr-status-chip',
					style: readyError !== '' ? { flexWrap: 'wrap' } : undefined,
				},
				h('a', {
					className: 'gpr-main',
					href: pr.url,
					target: '_blank',
					rel: 'noreferrer',
					title: t('chip.title', { number: pr.number, title: pr.title }),
				},
				h(Icon, { state }),
				h('span', { className: 'gpr-num' }, `#${pr.number}`),
				h('span', { className: 'gpr-branch' }, pr.branch)),
				conflicts
					? h('span', {
						className: 'gpr-badge gpr-conflict',
						title: t('conflict.title'),
						'data-testid': 'git-pr-conflicts',
					}, t('conflict.badge'))
					: null,
				checksBadge,
				h('a', {
					className: 'gpr-state',
					href: pr.url,
					target: '_blank',
					rel: 'noreferrer',
					title: t('chip.title', { number: pr.number, title: pr.title }),
				}, t(`state.${state}`)),
				state === 'open'
					? h('button', {
						ref: mergeBtnRef,
						type: 'button',
						className: 'gpr-btn gpr-action',
						disabled: merging || !mergeable || conflicts,
						title: mergeTitle,
						'aria-haspopup': 'dialog',
						'aria-expanded': mergeOpen,
						onClick: toggleMerge,
						'data-testid': 'git-pr-merge',
					}, t('merge.button'))
					: state === 'draft'
						? h('button', {
							type: 'button',
							className: 'gpr-btn gpr-action',
							disabled: readyBusy,
							title: t('ready.title', { number: pr.number }),
							onClick: () => void markReady(),
							'data-testid': 'git-pr-ready',
						}, readyBusy ? t('ready.busy') : t('ready.button'))
						: null,
				h('button', {
					type: 'button',
					className: 'gpr-x',
					'aria-label': t('chip.dismiss'),
					title: t('chip.dismiss'),
					onClick: (event) => {
						event.preventDefault();
						event.stopPropagation();
						writeDismissed(sessionId, String(pr.number));
						setDismissed(String(pr.number));
					},
				}, '×'),
				readyError !== '' ? h('span', { className: 'gpr-err' }, readyError) : null),
				mergePop);
		}


		const CHOICE_PATH = '/api/git-pr-status/choice';
		const BRANCHES_PATH = '/api/git-pr-status/branches';
		/** The composer toolbar, next to the permission mode. */
		const PICKER_SLOT = 'conversation.input.left';

		function ago(ms) {
			const s = Math.max(0, (Date.now() - ms) / 1000);
			if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m`;
			if (s < 86400) return `${Math.round(s / 3600)}h`;
			if (s < 86400 * 60) return `${Math.round(s / 86400)}d`;
			return `${Math.round(s / (86400 * 30))}mo`;
		}

		function Caret() {
			return h('svg', { className: 'gbp-caret', viewBox: '0 0 16 16', fill: 'currentColor', 'aria-hidden': 'true' },
				h('path', { d: 'M4.427 7.427l3.396 3.396a.25.25 0 00.354 0l3.396-3.396A.25.25 0 0011.396 7H4.604a.25.25 0 00-.177.427z' }));
		}

		/**
		 * Branch picker for a new session: new branch from the default branch
		 * (preselected), from another base, an existing branch, or none.
		 */
		function BranchPicker({ sessionId, useSessions, t }) {
			const cwd = useSessions((state) => state.byId[sessionId]?.cwd);
			const blank = useSessions((state) => state.byId[sessionId]?.blank !== false);
			const [info, setInfo] = React.useState(null);
			const [choice, setChoice] = React.useState(null);
			const [open, setOpen] = React.useState(false);
			const [query, setQuery] = React.useState('');
			const [pos, setPos] = React.useState(null);
			const triggerRef = React.useRef(null);
			const popRef = React.useRef(null);

			React.useEffect(() => {
				setInfo(null);
				setChoice(null);
				if (typeof cwd !== 'string' || cwd === '') return undefined;
				let cancelled = false;
				const onChoice = (event) => {
					if (event.detail?.sessionId === sessionId && event.detail.choice) setChoice(event.detail.choice);
				};
				window.addEventListener(CHOICE_EVENT, onChoice);
				fetch(`${BRANCHES_PATH}?${new URLSearchParams({ cwd })}`, { cache: 'no-store', credentials: 'same-origin' })
					.then((r) => (r.ok ? r.json() : null))
					.then((body) => {
						if (!cancelled && body && body.repo) setInfo(body);
					})
					.catch(() => {});
				return () => {
					cancelled = true;
					window.removeEventListener(CHOICE_EVENT, onChoice);
				};
			}, [cwd, sessionId]);

			React.useEffect(() => {
				if (!open) return undefined;
				const onDown = (event) => {
					if (popRef.current?.contains(event.target) || triggerRef.current?.contains(event.target)) return;
					setOpen(false);
				};
				const onKey = (event) => {
					if (event.key === 'Escape') setOpen(false);
				};
				document.addEventListener('mousedown', onDown);
				document.addEventListener('keydown', onKey);
				return () => {
					document.removeEventListener('mousedown', onDown);
					document.removeEventListener('keydown', onKey);
				};
			}, [open]);

			if (info === null || !blank) return null;
			const base = info.defaultBranch || 'main';
			const current = choice ?? { mode: 'new', base };

			const pick = (next) => {
				setChoice(next);
				setOpen(false);
				setQuery('');
				void fetch(CHOICE_PATH, {
					method: 'POST',
					credentials: 'same-origin',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ sessionId, ...next }),
				}).catch(() => {});
			};

			const label = current.mode === 'existing'
				? current.branch
				: current.mode === 'none'
					? base
					: t('picker.newFrom.short', { base: current.base });

			const toggle = () => {
				if (open) {
					setOpen(false);
					return;
				}
				const r = triggerRef.current?.getBoundingClientRect();
				if (r) {
					const width = Math.min(340, window.innerWidth - 24);
					const anchor = r.left + r.width / 2 > window.innerWidth / 2 ? r.right - width : r.left;
					const left = Math.max(12, Math.min(anchor, window.innerWidth - width - 12));
					const below = window.innerHeight - r.bottom;
					setPos(below > 300 || below > r.top
						? { left, top: r.bottom + 6, maxHeight: Math.min(420, below - 18) }
						: { left, bottom: window.innerHeight - r.top + 6, maxHeight: Math.min(420, r.top - 18) });
				}
				setOpen(true);
			};

			const q = query.trim().toLowerCase();
			const branches = (Array.isArray(info.branches) ? info.branches : []).filter((b) => q === '' || b.name.toLowerCase().includes(q));
			const selected = (c) => JSON.stringify(c) === JSON.stringify(current);

			const pop = open && pos !== null
				? h('div', { className: 'gbp-pop', ref: popRef, style: pos, role: 'dialog', 'aria-label': t('picker.label'), 'data-testid': 'git-branch-picker' },
					h('input', {
						className: 'gbp-search',
						autoFocus: true,
						placeholder: t('picker.search'),
						value: query,
						spellCheck: false,
						onChange: (event) => setQuery(event.target.value),
					}),
					h('div', { className: 'gbp-list', role: 'listbox' },
						h('button', {
							type: 'button', className: 'gbp-row gbp-row--new', role: 'option',
							'aria-selected': selected({ mode: 'new', base }),
							onClick: () => pick({ mode: 'new', base }),
						},
						h('span', { className: 'gbp-check' }, selected({ mode: 'new', base }) ? '✓' : '+'),
						h('span', { className: 'gbp-name' }, t('picker.newFrom', { base }))),
						current.mode === 'new' && current.base !== base
							? h('button', { type: 'button', className: 'gbp-row gbp-row--new', role: 'option', 'aria-selected': true, onClick: () => setOpen(false) },
								h('span', { className: 'gbp-check' }, '✓'),
								h('span', { className: 'gbp-name' }, t('picker.newFrom', { base: current.base })))
							: null,
						h('div', { className: 'gbp-head' }, t('picker.existing')),
						branches.length === 0
							? h('div', { className: 'gbp-muted' }, t('picker.empty'))
							: branches.slice(0, 100).map((b) => h('div', {
								key: b.name, className: 'gbp-row', role: 'option',
								'aria-selected': selected({ mode: 'existing', branch: b.name }),
								onClick: () => pick(b.name === base ? { mode: 'none' } : { mode: 'existing', branch: b.name }),
							},
							h('span', { className: 'gbp-check' }, selected({ mode: 'existing', branch: b.name }) || (b.name === base && current.mode === 'none') ? '✓' : ''),
							h('span', { className: 'gbp-name', title: b.name }, b.name),
							h('button', {
								type: 'button', className: 'gbp-from',
								onClick: (event) => {
									event.stopPropagation();
									pick({ mode: 'new', base: b.name });
								},
							}, t('picker.from')),
							h('span', { className: 'gbp-age' }, Number.isFinite(b.at) ? ago(b.at) : ''))),
					),
					h('div', { className: 'gbp-foot' }, t('picker.hint')),
				)
				: null;

			const trigger = h('button', {
				type: 'button',
				ref: triggerRef,
				className: 'gbp-trigger gbp-compact',
				'aria-expanded': open,
				'aria-haspopup': 'listbox',
				title: t('picker.label'),
				onClick: toggle,
				'data-testid': 'git-branch-trigger',
			},
			h(Icon, { state: 'open' }),
			h('span', { className: 'gbp-name' }, label),
			h(Caret));

			return h(React.Fragment, null,
				h('style', null, CSS),
				trigger,
				pop);
		}

		function IssueIcon() {
			return h('svg', { className: 'ghs-ic', viewBox: '0 0 16 16', fill: 'currentColor', 'aria-hidden': 'true' },
				h('path', { d: 'M8 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z' }),
				h('path', { d: 'M8 0a8 8 0 1 1 0 16A8 8 0 0 1 8 0ZM1.5 8a6.5 6.5 0 1 0 13 0 6.5 6.5 0 0 0-13 0Z' }));
		}

		function since(iso) {
			const at = Date.parse(iso);
			return Number.isFinite(at) ? ago(at) : '';
		}

		/**
		 * Start screen: the repository's open issues and pull requests under the
		 * composer of a new session. Rendered through the hero options slot (the
		 * only start-screen slot) and portalled below the composer card.
		 */
		function GithubStart({ sessionId, useSessions, t, ctx }) {
			const cwd = useSessions((state) => state.byId[sessionId]?.cwd);
			const blank = useSessions((state) => state.byId[sessionId]?.blank !== false);
			const [data, setData] = React.useState(null);
			const [tab, setTab] = React.useState('issues');
			const [query, setQuery] = React.useState('');
			const [host, setHost] = React.useState(null);
			const anchorRef = React.useRef(null);

			React.useEffect(() => {
				setData(null);
				if (typeof cwd !== 'string' || cwd === '' || !blank) return undefined;
				let cancelled = false;
				fetch(`${GITHUB_PATH}?${new URLSearchParams({ cwd })}`, { cache: 'no-store', credentials: 'same-origin' })
					.then((r) => (r.ok ? r.json() : null))
					.then((body) => {
						if (!cancelled && body && body.repo) {
							setData(body);
							if ((body.issues ?? []).length === 0 && (body.pulls ?? []).length > 0) setTab('pulls');
						}
					})
					.catch(() => {});
				return () => {
					cancelled = true;
				};
			}, [cwd, sessionId, blank]);

			// A container right after the composer card, in the composer column.
			React.useLayoutEffect(() => {
				const seat = anchorRef.current?.closest('[data-composer-seat]');
				const stack = seat?.querySelector('[class*="composerStack"]') ?? seat;
				if (!stack) return undefined;
				const box = document.createElement('div');
				box.setAttribute('data-git-pr-status', 'github-start');
				stack.appendChild(box);
				setHost(box);
				return () => {
					box.remove();
					setHost(null);
				};
			}, [sessionId]);

			const start = (kind, item) => {
				const lines = [kind === 'pull'
					? t('gh.prompt.pull', { number: item.number, title: item.title, branch: item.branch })
					: t('gh.prompt.issue', { number: item.number, title: item.title }), item.url];
				if (kind === 'pull' && item.fork) lines.push(t('gh.prompt.fork', { number: item.number }));
				if (item.body) lines.push('', item.body.trim());
				const text = `${lines.join('\n')}\n`;
				try {
					const scope = ctx.sessions.scope(sessionId);
					const input = ctx.conversation.input.for(scope);
					input.setDraft(text);
					try { input.focus(); } catch { /* noop */ }
				} catch (error) {
					console.error('git-pr-status: could not fill the composer', error);
				}
				if (kind === 'pull' && !item.fork && item.branch) {
					const choice = { mode: 'existing', branch: item.branch };
					void fetch(CHOICE_PATH, {
						method: 'POST',
						credentials: 'same-origin',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify({ sessionId, ...choice }),
					}).then(() => window.dispatchEvent(new CustomEvent(CHOICE_EVENT, { detail: { sessionId, choice } })), () => {});
				}
			};

			const anchor = h('span', { ref: anchorRef, hidden: true });
			if (!blank || host === null || data === null) return anchor;

			const q = query.trim().toLowerCase();
			const match = (item) => q === '' || `#${item.number} ${item.title} ${item.branch ?? ''} ${(item.labels ?? []).join(' ')}`.toLowerCase().includes(q);
			const issues = (data.issues ?? []).filter(match);
			const pulls = (data.pulls ?? []).filter(match);
			const rows = tab === 'pulls' ? pulls : issues;
			const row = (item) => h('div', {
				key: item.number, className: 'ghs-row', role: 'button', tabIndex: 0, title: item.title,
				onClick: () => start(tab === 'pulls' ? 'pull' : 'issue', item),
				onKeyDown: (event) => { if (event.key === 'Enter') start(tab === 'pulls' ? 'pull' : 'issue', item); },
				'data-testid': 'git-start-row',
			},
			tab === 'pulls' ? h('span', { className: item.draft ? 'ghs-ic ghs-ic--draft' : 'ghs-ic' }, h(Icon, { state: 'open' })) : h(IssueIcon),
			h('span', { className: 'ghs-num' }, `#${item.number}`),
			h('span', { className: 'ghs-title' }, item.title),
			tab === 'pulls'
				? [item.draft ? h('span', { key: 'd', className: 'ghs-tag' }, t('gh.draft')) : null,
					item.fork ? h('span', { key: 'f', className: 'ghs-tag' }, t('gh.fork')) : null,
					h('span', { key: 'b', className: 'ghs-br' }, item.branch)]
				: (item.labels ?? []).map((label) => h('span', { key: label, className: 'ghs-tag' }, label)),
			h('button', { type: 'button', className: 'ghs-go', tabIndex: -1 }, t('gh.start')),
			h('span', { className: 'ghs-age' }, since(item.updatedAt)));

			const panel = h('div', { className: 'ghs', 'data-testid': 'git-start' },
				h('style', null, CSS),
				h('div', { className: 'ghs-bar', role: 'tablist' },
					h('button', { type: 'button', role: 'tab', className: 'ghs-tab', 'aria-selected': tab === 'issues', onClick: () => setTab('issues') },
						t('gh.issues'), h('span', { className: 'ghs-n' }, String((data.issues ?? []).length))),
					h('button', { type: 'button', role: 'tab', className: 'ghs-tab', 'aria-selected': tab === 'pulls', onClick: () => setTab('pulls') },
						t('gh.pulls'), h('span', { className: 'ghs-n' }, String((data.pulls ?? []).length))),
					h('input', { className: 'ghs-filter', placeholder: t('gh.search'), value: query, spellCheck: false, onChange: (event) => setQuery(event.target.value) }),
					h('a', { className: 'ghs-repo', href: `https://github.com/${data.repo}/${tab === 'pulls' ? 'pulls' : 'issues'}`, target: '_blank', rel: 'noreferrer' }, `${data.repo} ↗`)),
				h('div', { className: 'ghs-list' },
					rows.length === 0
						? h('div', { className: 'ghs-muted' }, t(tab === 'pulls' ? 'gh.empty.pulls' : 'gh.empty.issues'))
						: rows.map(row)));
			return h(React.Fragment, null, anchor, ReactDOM.createPortal(panel, host));
		}

		/**
		 * Client plugin body: dictionaries, then the dock entry. `slots.inject`
		 * waits for the declaration, so load order against ui-conversation does
		 * not matter.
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
			}, 'git-pr-status: dictionaries');

			const t = ctx.locale.bind(NS);

			ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
				name: 'conversation.input.dock',
				id: 'git-pr-status',
				order: 20,
				inject: () => ({ t }),
			}, PrChip));

			ctx.slots.inject(PICKER_SLOT, () => ctx.slots.register({
				name: PICKER_SLOT,
				id: 'git-branch-picker',
				order: 5,
				inject: () => ({ t }),
			}, BranchPicker));

			ctx.slots.inject('conversation.hero.options', () => ctx.slots.register({
				name: 'conversation.hero.options',
				id: 'git-github-start',
				order: 90,
				inject: () => ({ t, ctx }),
			}, GithubStart));
		}

		return { inject: ['slots', 'locale', 'sessions', 'conversation'], apply };
	},
});
