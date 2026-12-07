/**
 * environments: Client half, the environment picker of a new session.
 *
 * A chip at the start of the New Session row (before the workspace and the
 * agent preset), like the Claude app's environment menu: search, the
 * environments grouped by where they run (Server folders, Repositories),
 * "More" past three, and New environment. The dialog has the Claude app's
 * four tabs; SSH and Remote Control explain why there is nothing to run them
 * on here. Picking an environment asks the Host to get it ready (clone what is
 * missing), opens a blank session in its first folder and binds that session
 * to it. Default leaves the session as it is.
 *
 * After the place chip, a Folder | Git switch says how the session gets its
 * files there. Folder: the folder as it is (dsh's own folder chip). Git: a
 * repository chip (search, Recent, all of yours) and a branch chip (with
 * "Work on a new branch"); start and bind get `git: {repo, branch, newBranch}`
 * and the repository is cloned at the place. Places that keep no folder of
 * yours (the Coder dev box, sandboxes) offer Git only (`modes` of the state).
 * A line under the composer says what will happen. The last mode, repository
 * and branch are kept per place in this browser.
 *
 * The only start-screen slot is `conversation.hero.options` (right-aligned,
 * session-scoped), so the chip is portalled into the row's first place.
 * Follows the bundle conventions of this deployment: `window.__ModuleLoader__`,
 * en/zh dictionaries, `--dsw-alias-*` theme tokens.
 */

window.__ModuleLoader__.load({
	id: '@local/environments',
	factory: (require) => {
		const React = require('react');
		const ReactDOM = require('react-dom');
		const h = React.createElement;
		const { useState, useEffect, useRef, useCallback, useMemo } = React;

		const NS = 'environments';
		const STATE_PATH = '/api/environments/state';
		const ACT_PATH = '/api/environments/act';
		const START_PATH = '/api/environments/start';
		const BIND_PATH = '/api/environments/bind';
		const SESSION_PATH = '/api/environments/session';
		const REPOS_PATH = '/api/git-workspace/repos';
		const CHOICE_PATH = '/api/git-pr-status/choice';
		const CHOICE_EVENT = 'git-pr-status:choice';
		const BRANCHES_PATH = '/api/git-pr-status/branches';
		const SOURCE_KEY = 'vertex.environments.source';
		const BOTH = ['folder', 'git'];
		const CHANGED = 'environments:changed';
		const LAST_KEY = 'vertex.environments.last';
		const SANDBOX_KEY = 'vertex.environments.sandboxed';
		const SANDBOX_POLL_MS = 2000;
		const SANDBOX_LIMIT_MS = 20 * 60_000;
		const FOLD = 3;

		const en = {
			'chip.default': 'Default',
			'chip.title': 'Choose where this session runs',
			'search': 'Search environments',
			'group.server': 'Server',
			'group.repos': 'Repositories',
			'default': 'Default',
			'default.sub': 'The workspace picked next to it',
			'more': 'More',
			'less': 'Less',
			'new': 'New environment',
			'edit': 'Edit',
			'nomatch': 'No environment matches.',
			'preparing': 'Getting {name} ready…',
			'cloning': 'Cloning {name}…',
			'failed': 'Could not start {name}: {error}',
			'sandbox': 'Sandboxed',
			'sandbox.sub': 'A container of its own, deleted when the session is archived',
			'sandbox.where': 'Pick where: Default or repositories (a Coder workspace), or a Mac folder',
			'sandbox.cannot': 'Cannot be sandboxed',
			'sandbox.coder': 'Needs the Coder dev box plugin to be sandboxed',
			'sandbox.oncoder': 'Sandbox: a Coder workspace of its own, on the server',
			'sandbox.onmac': 'Sandbox: a Docker container on this Mac',
			'sandbox.making': 'Making a sandbox for {name}: {step}',
			'sandbox.chip': 'Sandboxed: this session runs in a container of its own',
			'setup.pending': 'Setup script runs before the first answer',
			'prep.title': 'Setting up environment',
			'prep.done': 'Initialized session',
			'prep.place': 'Set up the cloud workspace',
			'prep.place.at': 'Reached {place}',
			'prep.clone': 'Cloning {repo}',
			'prep.cloned': 'Cloned {repo}',
			'prep.setup': 'Running the setup script',
			'prep.start': 'Started Vertex',
			'prep.failed': 'Setup failed: {error}',
			'dialog.new': 'New environment',
			'dialog.edit': 'Edit environment',
			'tab.server': 'Server',
			'tab.repos': 'Repositories',
			'tab.ssh': 'SSH',
			'tab.device': 'Mac',
			'name': 'Name',
			'name.ph': 'My app',
			'folders': 'Folders',
			'folders.hint': 'New sessions start in the first folder; the others are listed for the agent.',
			'folders.none': 'No folders yet.',
			'folder.add': 'Add',
			'folder.path': 'Folder on the harness server',
			'folder.pick': 'Workspaces',
			'worktree': 'Worktree',
			'worktree.title': 'Give each session its own branch and worktree (git repositories only)',
			'repos': 'Repositories',
			'repos.none': 'No repositories yet.',
			'repos.hint': 'New sessions in this environment start with these repositories, cloned under ~/repos on first use.',
			'repo.ph': 'owner/repo or a github.com URL',
			'repo.yours': 'Your repositories',
			'repo.signin': 'Sign in to GitHub from Add workspace to list your repositories.',
			'optional': '(optional)',
			'remove': 'Remove',
			'vars': 'Environment variables',
			'vars.none': 'None for this environment',
			'vars.count': '{n} variables',
			'vars.one': '1 variable',
			'vars.sub': 'Set for sessions started in {name}.',
			'vars.help': 'In .env format. Stored on the harness server (readable only by you) and exported in every shell command of the session.',
			'setup': 'Setup script',
			'setup.none': 'Not set',
			'setup.set': '{n} lines',
			'setup.sub': 'Runs once in the session folder, before the first answer, with the variables set.',
			'setup.help': 'Bash, run with -e. Ten minutes at most; the agent is told how it went.',
			'network': 'Network access',
			'network.sub': 'Not configurable: the harness server has full network access',
			'done': 'Done',
			'cancel': 'Cancel',
			'create': 'Create environment',
			'save': 'Save',
			'delete': 'Delete',
			'delete.confirm': 'Delete {name}? Sessions already started keep working.',
			'unavailable': 'Not available on Vertex Harness',
			'ssh.reason': 'Every shell command of a session runs on the harness server itself: dsh has no executor that runs a session on another machine over SSH.',
			'ssh.instead': 'Instead: add the repository under Repositories so it is cloned here, or put the host in an environment variable and let the agent use ssh from its shell (the server has an ssh client).',
			'remote.reason': 'Remote Control runs a session on your own computer through the Claude app. The harness only reaches its own server and the DGX Sparks, not the computers you sign in from.',
			'remote.instead': 'Instead: push your work to GitHub and start a Repositories environment from it.',
			'err.name': 'Give it a name.',
			'err.folders': 'Add at least one folder.',
			'err.repos': 'Add at least one repository.',
			'tag.both': 'Folder · Git',
			'tag.git': 'Git',
			'mode': 'Where the session works',
			'mode.folder': 'Folder',
			'mode.git': 'Git',
			'mode.folder.off': 'Git only on {place}: it keeps no folder of yours',
			'place.server': 'the server',
			'place.sandbox': 'a sandbox of its own',
			'repo.choose': 'Choose repository',
			'mac.sub': 'Pick a folder next to it, or clone a repository there',
			'mac.offline': 'Offline: open Vertex on it',
			'mac.folder.choose': 'Choose a folder',
			'mac.folder.recent': 'On {name}',
			'mac.folder.type': 'Type a path, like /Users/you/repos/app',
			'mac.folder.open': 'Open',
			'repo.title': 'The GitHub repository this session clones',
			'repo.search': 'Search, or paste owner/repo or a URL',
			'repo.use': 'Use {repo}',
			'repo.recent': 'Recent',
			'repo.all': 'All repositories',
			'repo.loading': 'Loading repositories…',
			'repo.none': 'No repository matches.',
			'branch.title': 'The branch the session starts from',
			'branch.search': 'Search branches',
			'branch.loading': 'Loading branches…',
			'branch.none': 'No branch matches.',
			'branch.default': 'default',
			'branch.new': 'Work on a new branch',
			'branch.new.hint': 'vertex/<title>, made from {branch}',
			'branch.new.off': 'Commits go to {branch} itself',
			'line.folder': 'Works in this folder as it is on {place}: your files, your branch, uncommitted changes included.',
			'line.git.new': 'Clones {repo} on {place} and works on a new branch from {branch}.',
			'line.git.same': 'Clones {repo} on {place} and works on {branch}.',
			'line.git.sandbox.new': 'Clones {repo} in {place} and works on a new branch from {branch}.',
			'line.git.sandbox.same': 'Clones {repo} in {place} and works on {branch}.',
			'line.git.none': 'Pick a repository: it is cloned on {place} for this session.',
			'git.cloning': 'Getting {repo} ready on {place}…',
		};
		const zh = {
			'chip.default': '默认',
			'chip.title': '选择会话运行的位置',
			'search': '搜索环境',
			'group.server': '服务器',
			'group.repos': '仓库',
			'default': '默认',
			'default.sub': '使用旁边选择的工作区',
			'more': '更多',
			'less': '收起',
			'new': '新建环境',
			'edit': '编辑',
			'nomatch': '没有匹配的环境。',
			'preparing': '正在准备 {name}…',
			'cloning': '正在克隆 {name}…',
			'failed': '无法启动 {name}：{error}',
			'sandbox': '沙盒',
			'sandbox.sub': '独立容器，会话归档时删除',
			'sandbox.where': '选择位置：默认或仓库（Coder 工作区），或 Mac 文件夹',
			'sandbox.cannot': '无法放入沙盒',
			'sandbox.coder': '需要 Coder dev box 插件才能使用沙盒',
			'sandbox.oncoder': '沙盒：服务器上专属的 Coder 工作区',
			'sandbox.onmac': '沙盒：这台 Mac 上的 Docker 容器',
			'sandbox.making': '正在为 {name} 创建沙盒：{step}',
			'sandbox.chip': '沙盒：此会话在独立容器中运行',
			'setup.pending': '首次回答前运行初始化脚本',
			'prep.title': '正在设置环境',
			'prep.done': '会话已初始化',
			'prep.place': '已准备云端工作区',
			'prep.place.at': '已连接 {place}',
			'prep.clone': '正在克隆 {repo}',
			'prep.cloned': '已克隆 {repo}',
			'prep.setup': '正在运行初始化脚本',
			'prep.start': '已启动 Vertex',
			'prep.failed': '设置失败：{error}',
			'dialog.new': '新建环境',
			'dialog.edit': '编辑环境',
			'tab.server': '服务器',
			'tab.repos': '仓库',
			'tab.ssh': 'SSH',
			'tab.device': 'Mac',
			'name': '名称',
			'name.ph': '我的应用',
			'folders': '文件夹',
			'folders.hint': '新会话在第一个文件夹中启动；其他文件夹会告知智能体。',
			'folders.none': '还没有文件夹。',
			'folder.add': '添加',
			'folder.path': '服务器上的文件夹',
			'folder.pick': '工作区',
			'worktree': 'Worktree',
			'worktree.title': '每个会话使用自己的分支和 worktree（仅限 git 仓库）',
			'repos': '仓库',
			'repos.none': '还没有仓库。',
			'repos.hint': '此环境中的新会话从这些仓库开始，首次使用时克隆到 ~/repos。',
			'repo.ph': 'owner/repo 或 github.com 链接',
			'repo.yours': '你的仓库',
			'repo.signin': '在“添加工作区”中登录 GitHub 以列出你的仓库。',
			'optional': '（可选）',
			'remove': '移除',
			'vars': '环境变量',
			'vars.none': '此环境没有变量',
			'vars.count': '{n} 个变量',
			'vars.one': '1 个变量',
			'vars.sub': '用于在 {name} 中启动的会话。',
			'vars.help': '.env 格式。保存在服务器上（仅你可读），并在会话的每条 shell 命令中导出。',
			'setup': '初始化脚本',
			'setup.none': '未设置',
			'setup.set': '{n} 行',
			'setup.sub': '在会话文件夹中、首次回答前运行一次，已设置变量。',
			'setup.help': 'Bash，使用 -e 运行。最长十分钟；智能体会收到运行结果。',
			'network': '网络访问',
			'network.sub': '不可配置：服务器拥有完整网络访问',
			'done': '完成',
			'cancel': '取消',
			'create': '创建环境',
			'save': '保存',
			'delete': '删除',
			'delete.confirm': '删除 {name}？已开始的会话不受影响。',
			'unavailable': 'Vertex Harness 不支持',
			'ssh.reason': '会话的每条 shell 命令都在服务器本身上运行：dsh 没有通过 SSH 在另一台机器上运行会话的执行器。',
			'ssh.instead': '替代方案：在“仓库”中添加仓库以在此克隆，或把主机写入环境变量，让智能体在 shell 中使用 ssh。',
			'remote.reason': '远程控制通过 Claude 应用在你自己的电脑上运行会话。Harness 只能访问自己的服务器和 DGX Spark，无法访问你登录所用的电脑。',
			'remote.instead': '替代方案：把代码推送到 GitHub，然后基于它创建仓库环境。',
			'err.name': '请填写名称。',
			'err.folders': '请至少添加一个文件夹。',
			'err.repos': '请至少添加一个仓库。',
			'tag.both': '文件夹 · Git',
			'tag.git': 'Git',
			'mode': '会话的工作方式',
			'mode.folder': '文件夹',
			'mode.git': 'Git',
			'mode.folder.off': '{place} 仅支持 Git：不保留你的文件夹',
			'place.server': '服务器',
			'place.sandbox': '独立沙盒',
			'repo.choose': '选择仓库',
			'mac.sub': '在旁边选择文件夹，或在那里克隆仓库',
			'mac.offline': '离线：请在其上打开 Vertex',
			'mac.folder.choose': '选择文件夹',
			'mac.folder.recent': '{name} 上',
			'mac.folder.type': '输入路径，例如 /Users/you/repos/app',
			'mac.folder.open': '打开',
			'repo.title': '此会话克隆的 GitHub 仓库',
			'repo.search': '搜索，或粘贴 owner/repo 或链接',
			'repo.use': '使用 {repo}',
			'repo.recent': '最近',
			'repo.all': '所有仓库',
			'repo.loading': '正在加载仓库…',
			'repo.none': '没有匹配的仓库。',
			'branch.title': '会话开始时所在的分支',
			'branch.search': '搜索分支',
			'branch.loading': '正在加载分支…',
			'branch.none': '没有匹配的分支。',
			'branch.default': '默认',
			'branch.new': '在新分支上工作',
			'branch.new.hint': 'vertex/<标题>，基于 {branch} 创建',
			'branch.new.off': '提交直接进入 {branch}',
			'line.folder': '按原样在 {place} 的此文件夹中工作：你的文件、你的分支，包括未提交的更改。',
			'line.git.new': '在 {place} 上克隆 {repo}，并基于 {branch} 在新分支上工作。',
			'line.git.same': '在 {place} 上克隆 {repo}，并在 {branch} 上工作。',
			'line.git.sandbox.new': '在{place}中克隆 {repo}，并基于 {branch} 在新分支上工作。',
			'line.git.sandbox.same': '在{place}中克隆 {repo}，并在 {branch} 上工作。',
			'line.git.none': '选择一个仓库：它会为此会话克隆到 {place}。',
			'git.cloning': '正在 {place} 上准备 {repo}…',
		};
		const DICTIONARIES = [['en', en], ['zh', zh], ['zh-CN', zh]];

		const CSS = `
.env-slot{display:contents}
.env-chip{display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 8px;border:0;border-radius:8px;background:none;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;font-weight:500;line-height:20px;cursor:pointer;max-width:220px}
.env-chip:hover,.env-chip[aria-expanded=true]{background:var(--dsw-alias-interactive-bg-hover)}
.env-chip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.env-chip svg{flex:none}
.env-chip .env-chip-dim{color:var(--dsw-alias-label-tertiary);font-weight:400}
.env-chip--busy{opacity:.7;cursor:progress}
.env-prep{margin:0 0 8px;font-size:13px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.env-prep-head{display:inline-flex;align-items:center;gap:4px;padding:0;margin:0 0 6px;border:0;background:none;font:inherit;font-size:14px;color:var(--dsw-alias-label-secondary);cursor:pointer}
.env-prep-box{display:flex;flex-direction:column;gap:5px;padding:9px 12px;border:.5px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-base)}
.env-step{display:flex;align-items:center;gap:8px;color:var(--dsw-alias-label-primary)}
.env-step--wait{color:var(--dsw-alias-label-tertiary)}
.env-step--err,.env-step-err{color:var(--dsw-alias-state-error-primary)}
.env-step-msg{padding-left:20px;white-space:normal}
.env-step-ok{display:inline-flex;width:12px;height:12px;color:#2f9e44}
.env-step-ok svg{width:12px;height:12px}
.env-step-err{display:inline-flex;justify-content:center;width:12px;font-weight:600}
.env-step-wait{width:10px;height:10px;margin:0 1px;border-radius:50%;border:1.5px solid var(--dsw-alias-border-l2)}
.env-spin{flex:none;width:12px;height:12px;border-radius:50%;border:1.5px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-label-secondary);animation:env-spin .8s linear infinite}
@keyframes env-spin{to{transform:rotate(360deg)}}
.env-anchor{position:relative;display:inline-flex}
[data-environments="chip"]{gap:2px;align-items:center}
[data-environments="chip"][data-source="git"] + button[aria-haspopup=menu],[data-environments="chip"][data-source="mac"] + button[aria-haspopup=menu]{display:none}
.env-seg{display:inline-flex;align-items:center;gap:2px;height:28px;padding:2px;border-radius:9px;background:var(--dsw-alias-bg-layer-1);box-sizing:border-box;flex:none}
.env-seg button{display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 8px;border:0;border-radius:7px;background:none;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;font-weight:500;cursor:pointer}
.env-seg button[aria-checked=true]{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);box-shadow:0 1px 2px rgba(0,0,0,.12)}
.env-seg button[aria-disabled=true]{opacity:.4;cursor:default}
.env-tag{flex:none;margin-left:auto;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;white-space:nowrap}
.env-pr{flex:none;color:var(--dsw-alias-label-tertiary);font-size:11px}
.env-newbr{display:flex;align-items:flex-start;gap:8px;padding:8px 10px;cursor:pointer}
.env-newbr input{margin:2px 0 0}
.env-line{margin:-2px 0 0;padding:0 20px;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:16px;text-align:left}
.env-line:empty{display:none}
.env-pop{position:absolute;z-index:40;top:calc(100% + 6px);left:0;width:340px;max-width:calc(100vw - 32px);max-height:min(560px,70vh);display:flex;flex-direction:column;border-radius:14px;border:.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-base);box-shadow:0 12px 36px rgba(0,0,0,.18);color:var(--dsw-alias-label-primary);font-size:13px;line-height:18px;text-align:left}
.env-search{border:0;border-bottom:.5px solid var(--dsw-alias-border-l3);background:none;color:inherit;font:inherit;font-size:14px;padding:12px 16px;outline:none;border-radius:14px 14px 0 0}
.env-list{overflow:auto;padding:4px 6px}
.env-group{padding:8px 10px 4px;color:var(--dsw-alias-label-tertiary);font-size:12px}
.env-sep{height:.5px;margin:4px 10px;background:var(--dsw-alias-border-l3)}
.env-row{position:relative;box-sizing:border-box;display:flex;align-items:center;gap:8px;width:100%;padding:6px 10px;border:0;border-radius:8px;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
.env-row:hover,.env-row:focus-visible{background:var(--dsw-alias-interactive-bg-hover);outline:none}
.env-row-main{flex:1;min-width:0;display:flex;flex-direction:column}
.env-row-name{font-size:14px;line-height:20px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.env-row-sub{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.env-check{color:var(--dsw-alias-state-business-primary);flex:none}
.env-edit{flex:none;visibility:hidden;border:0;background:none;color:var(--dsw-alias-label-tertiary);padding:2px 4px;border-radius:6px;cursor:pointer;font:inherit;font-size:12px}
.env-row:hover .env-edit{visibility:visible}
.env-edit:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1)}
.env-more{color:var(--dsw-alias-label-secondary)}
.env-count{color:var(--dsw-alias-label-tertiary);margin-left:auto}
.env-foot{padding:6px;border-top:.5px solid var(--dsw-alias-border-l3)}
.env-new{display:flex;align-items:center;gap:8px;width:100%;padding:8px 10px;border:0;border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:inherit;font:inherit;font-size:14px;cursor:pointer}
.env-new:hover{background:var(--dsw-alias-interactive-bg-hover)}
.env-sbx{display:flex;align-items:center;gap:10px;width:100%;padding:8px 10px;border:0;border-radius:8px;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
.env-sbx:hover{background:var(--dsw-alias-interactive-bg-hover)}
.env-switch{flex:none;position:relative;width:30px;height:18px;border-radius:9px;background:var(--dsw-alias-border-l2);transition:background .15s}
.env-switch::after{content:'';position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:var(--dsw-alias-bg-base);box-shadow:0 1px 2px rgba(0,0,0,.2);transition:left .15s}
.env-sbx[aria-checked=true] .env-switch{background:var(--dsw-alias-state-business-primary)}
.env-sbx[aria-checked=true] .env-switch::after{left:14px}
.env-row[aria-disabled=true]{opacity:.45;cursor:default}
.env-row[aria-disabled=true]:hover{background:none}
.env-muted{padding:10px;color:var(--dsw-alias-label-tertiary)}
.env-toast{position:absolute;top:calc(100% + 6px);left:0;z-index:39;white-space:nowrap;max-width:min(560px,calc(100vw - 32px));overflow:hidden;text-overflow:ellipsis;padding:6px 10px;border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:12px}
.env-progress{white-space:normal;width:min(360px,calc(100vw - 32px))}
.env-progress ol{list-style:none;margin:6px 0 0;padding:0;display:grid;gap:3px}
.env-progress li{display:flex;gap:6px;align-items:baseline}
.env-progress .t{margin-left:auto;font-variant-numeric:tabular-nums;opacity:.75}
.env-progress .now{color:var(--dsw-alias-label-primary);font-weight:500}
.env-progress .log{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;opacity:.8;overflow-wrap:anywhere;margin:2px 0 0 18px}
.env-toast--err{color:var(--dsw-alias-state-error-primary);white-space:normal;width:max-content}
.env-veil{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.32)}
.env-dialog{width:min(560px,100%);max-height:calc(100vh - 32px);display:flex;flex-direction:column;border-radius:18px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);box-shadow:0 20px 60px rgba(0,0,0,.25);font-size:14px;line-height:20px;text-align:left}
.env-dhead{display:flex;align-items:center;gap:8px;padding:18px 20px 6px}
.env-dhead h2{flex:1;margin:0;font-size:16px;font-weight:500;line-height:24px}
.env-x{border:0;background:none;color:var(--dsw-alias-label-secondary);width:28px;height:28px;border-radius:8px;cursor:pointer;font-size:16px;display:inline-flex;align-items:center;justify-content:center}
.env-x:hover{background:var(--dsw-alias-interactive-bg-hover)}
.env-tabs{display:flex;gap:4px;margin:0 20px;border-bottom:.5px solid var(--dsw-alias-border-l3);overflow-x:auto}
.env-tab{border:0;background:none;color:var(--dsw-alias-label-secondary);font:inherit;font-size:14px;padding:6px 10px 8px;cursor:pointer;border-bottom:2px solid transparent;white-space:nowrap}
.env-tab[aria-selected=true]{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dsw-alias-label-primary)}
.env-tab:disabled{cursor:default;opacity:.5}
.env-dbody{padding:14px 20px;overflow:auto;display:flex;flex-direction:column;gap:14px}
.env-sub{color:var(--dsw-alias-label-tertiary);font-size:13px;margin:0}
.env-label{display:flex;align-items:center;gap:6px;font-size:14px;font-weight:500}
.env-label small{color:var(--dsw-alias-label-tertiary);font-weight:400;font-size:13px}
.env-label .env-btn{margin-left:auto}
.env-field{display:flex;flex-direction:column;gap:6px}
.env-input,.env-area{box-sizing:border-box;width:100%;border-radius:10px;border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:inherit;font:inherit;font-size:14px;outline:none}
.env-input{height:38px;padding:0 12px}
.env-area{min-height:180px;padding:10px 12px;font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:13px;line-height:20px;resize:vertical}
.env-input:focus,.env-area:focus{border-color:var(--dsw-alias-state-business-primary)}
.env-box{border:.5px solid var(--dsw-alias-border-l2);border-radius:12px}
.env-box--empty{border-style:dashed;padding:12px 14px;color:var(--dsw-alias-label-tertiary);font-size:13px}
.env-item{display:flex;align-items:center;gap:10px;padding:10px 14px;min-width:0}
.env-item+.env-item{border-top:.5px solid var(--dsw-alias-border-l3)}
.env-item-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.env-item-name small{display:block;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:16px;overflow:hidden;text-overflow:ellipsis}
.env-wt{display:inline-flex;align-items:center;gap:6px;color:var(--dsw-alias-label-secondary);font-size:13px;cursor:pointer;flex:none}
.env-rm{border:0;background:none;color:var(--dsw-alias-label-tertiary);cursor:pointer;width:24px;height:24px;border-radius:6px;flex:none}
.env-rm:hover{color:var(--dsw-alias-state-error-primary);background:var(--dsw-alias-interactive-bg-hover)}
.env-card{display:flex;align-items:center;gap:10px;width:100%;padding:12px 16px;border:.5px solid var(--dsw-alias-border-l2);border-radius:12px;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
.env-card:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.env-card:disabled{cursor:default}
.env-card-main{flex:1;min-width:0}
.env-card-main small{display:block;color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:18px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.env-dfoot{display:flex;align-items:center;gap:8px;padding:6px 20px 18px}
.env-grow{flex:1}
.env-btn{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 14px;border-radius:9px;border:0;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;cursor:pointer;white-space:nowrap}
.env-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.env-btn:disabled{opacity:.45;cursor:default}
.env-btn--primary{background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-base)}
.env-btn--primary:hover:not(:disabled){background:var(--dsw-alias-label-primary);opacity:.88}
.env-btn--small{height:28px;padding:0 10px;font-size:13px;border:.5px solid var(--dsw-alias-border-l2);background:none}
.env-btn--danger{background:none;color:var(--dsw-alias-state-error-primary);padding:0 8px}
.env-add{position:relative;display:flex;flex-direction:column;gap:6px}
.env-sugg{max-height:200px;overflow:auto;border:.5px solid var(--dsw-alias-border-l3);border-radius:10px;padding:4px}
.env-sugg button{display:flex;gap:8px;align-items:baseline;width:100%;padding:6px 8px;border:0;border-radius:6px;background:none;color:inherit;font:inherit;font-size:13px;text-align:left;cursor:pointer}
.env-sugg button:hover{background:var(--dsw-alias-interactive-bg-hover)}
.env-sugg small{color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.env-err{color:var(--dsw-alias-state-error-primary);font-size:13px}
.env-off{display:flex;flex-direction:column;gap:10px;padding:14px 16px;border-radius:12px;background:var(--dsw-alias-bg-layer-1)}
.env-off b{font-weight:500}
.env-off p{margin:0;color:var(--dsw-alias-label-secondary);font-size:13px}
@media (max-width:520px){.env-dialog{border-radius:14px}.env-dhead,.env-dbody,.env-dfoot{padding-left:16px;padding-right:16px}.env-tabs{margin:0 16px}}
`;

		// ------------------------------------------------------------- helpers

		const svg = (size, ...children) => h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, ...children);
		const ServerIcon = () => svg(15, h('rect', { x: 3, y: 4, width: 18, height: 7, rx: 2 }), h('rect', { x: 3, y: 13, width: 18, height: 7, rx: 2 }), h('path', { d: 'M7 7.5h.01M7 16.5h.01' }));
		const FolderIcon = () => svg(15, h('path', { d: 'M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z' }));
		const RepoIcon = () => svg(15, h('path', { d: 'M5 4.5A2.5 2.5 0 0 1 7.5 2H19v16H7.5A2.5 2.5 0 0 0 5 20.5v-16Z' }), h('path', { d: 'M5 20.5A2.5 2.5 0 0 0 7.5 23H19v-5' }));
		const Chevron = () => svg(12, h('path', { d: 'M6 9l6 6 6-6' }));
		const ChevronRight = () => svg(14, h('path', { d: 'M9 6l6 6-6 6' }));
		const Check = () => svg(16, h('path', { d: 'M5 12.5l4.5 4.5L19 7' }));
		const Plus = () => svg(16, h('path', { d: 'M12 5v14M5 12h14' }));
		const Back = () => svg(16, h('path', { d: 'M15 6l-6 6 6 6' }));
		const Shield = () => svg(15, h('path', { d: 'M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6l7-3Z' }), h('path', { d: 'M9 12l2 2 4-4' }));
		const Branch = () => svg(14, h('circle', { cx: 6, cy: 6, r: 2 }), h('circle', { cx: 6, cy: 18, r: 2 }), h('circle', { cx: 18, cy: 8, r: 2 }), h('path', { d: 'M6 8v8M18 10c0 4-6 3-12 6' }));
		const FOLDER_D = 'M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5v-11Z';
		const Folder = () => svg(16, h('path', { d: FOLDER_D }));
		const FolderSmall = () => svg(14, h('path', { d: FOLDER_D }));

		async function call(path, body) {
			const res = await fetch(path, body === undefined
				? { cache: 'no-store', credentials: 'same-origin' }
				: { method: 'POST', cache: 'no-store', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
			const data = await res.json().catch(() => ({}));
			if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
			return data;
		}

		function useOutside(ref, onOutside, active) {
			useEffect(() => {
				if (!active) return undefined;
				const down = (e) => {
					if (ref.current && !ref.current.contains(e.target)) onOutside();
				};
				const key = (e) => {
					if (e.key === 'Escape') onOutside();
				};
				document.addEventListener('pointerdown', down, true);
				document.addEventListener('keydown', key);
				return () => {
					document.removeEventListener('pointerdown', down, true);
					document.removeEventListener('keydown', key);
				};
			}, [active, onOutside, ref]);
		}

		/** Count of variables in .env text (the dialog's summary line). */
		function countVars(text) {
			let n = 0;
			let inQuote = null;
			for (const raw of String(text ?? '').split('\n')) {
				const line = raw.trim();
				if (inQuote) {
					if (line.includes(inQuote)) inQuote = null;
					continue;
				}
				if (!line || line.startsWith('#')) continue;
				const m = /^(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=\s*(["']?)(.*)$/.exec(line);
				if (!m) continue;
				n++;
				if (m[1] && !m[2].includes(m[1])) inQuote = m[1];
			}
			return n;
		}

		function subtitle(env, home) {
			if (env.kind === 'repos') return env.repos.join(', ');
			if (env.kind === 'ssh') return `${env.ssh.user}@${env.ssh.host}:${env.ssh.root}`;
			if (env.kind === 'device') return `${env.device.name}: ${env.device.root}`;
			const short = (p) => (home && (p === home || p.startsWith(`${home}/`)) ? `~${p.slice(home.length)}` : p);
			return env.folders.map((f) => short(f.path)).join(', ');
		}

		/** A path with the home folder as ~. */
		function shortPath(p, home) {
			if (typeof p !== 'string') return '';
			return home && (p === home || p.startsWith(`${home}/`)) ? `~${p.slice(home.length)}` : p;
		}

		/** Folders used on a Mac, newest first: its environments' roots, then the folders the Mac offers. */
		function macFolders(d, envs) {
			const used = envs.filter((e) => e.kind === 'device' && e.device?.id === d.id && e.device?.root)
				.sort((a, b) => (b.lastUsedAt ?? b.createdAt ?? '').localeCompare(a.lastUsedAt ?? a.createdAt ?? ''))
				.map((e) => e.device.root);
			return [...new Set([...used, ...(d.folders ?? []), ...(d.roots ?? [])])].filter(Boolean);
		}

		/** The Macs to list: the ones polling now, then Macs known only from their environments (offline). */
		function macDevices(devices, envs) {
			const seen = new Set(devices.map((d) => d.id));
			const known = [];
			for (const e of envs) {
				if (e.kind !== 'device' || !e.device?.id || seen.has(e.device.id)) continue;
				seen.add(e.device.id);
				known.push({ id: e.device.id, name: e.device.name ?? e.name, online: false, known: true, folders: [], roots: [] });
			}
			return [...devices, ...known];
		}

		/** The folder a Mac starts in when picked: the last one used there (Folder), its first root (Git). */
		function macRoot(d, envs, mode) {
			if (mode === 'git') return d.roots?.[0] ?? d.folders?.[0] ?? macFolders(d, envs)[0] ?? '';
			return macFolders(d, envs)[0] ?? '';
		}

		function readLast() {
			try {
				return window.localStorage.getItem(LAST_KEY) || null;
			} catch {
				return null;
			}
		}
		function writeLast(id) {
			try {
				if (id) window.localStorage.setItem(LAST_KEY, id);
				else window.localStorage.removeItem(LAST_KEY);
			} catch { /* private mode */ }
		}

		// ------------------------------------------------------------- source

		/** `owner/name` from owner/name or a github.com URL (https, ssh, with .git or a /tree/... tail), else null. */
		function repoSlug(input) {
			let s = String(input ?? '').trim();
			s = s.replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, '').replace(/^(?:ssh:\/\/)?git@github\.com[:/]/i, '');
			const m = /^([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/.*)?$/.exec(s.replace(/[?#].*$/, ''));
			if (!m || ['.', '..'].includes(m[1]) || ['.', '..', ''].includes(m[2])) return null;
			return `${m[1]}/${m[2]}`;
		}

		/** What a place offers: ['folder', 'git'] or ['git']. Sandboxed is Git only; an answer without `modes` offers both. */
		function modesOf(env, state, sandboxed = false) {
			if (sandboxed) return ['git'];
			const listed = env ? env.modes : state?.defaultModes;
			const modes = Array.isArray(listed) ? BOTH.filter((m) => listed.includes(m)) : [];
			return modes.length ? modes : [...BOTH];
		}

		/** The branches answer, or one `main` branch when the server does not list them (404, offline). */
		function branchesOf(answer) {
			const list = Array.isArray(answer?.branches) ? answer.branches.filter((b) => b && typeof b.name === 'string' && b.name) : [];
			const defaultBranch = typeof answer?.defaultBranch === 'string' && answer.defaultBranch ? answer.defaultBranch : list[0]?.name ?? 'main';
			if (!list.some((b) => b.name === defaultBranch)) list.unshift({ name: defaultBranch, at: null, pr: null });
			return { defaultBranch, branches: list, known: Boolean(answer && Array.isArray(answer.branches)) };
		}

		/** The `git` of start and bind: newBranch on unless turned off; no branch = the repository's default one. */
		function gitBody(source) {
			if (!source?.repo) return null;
			return { repo: source.repo, ...(source.branch ? { branch: source.branch } : {}), newBranch: source.newBranch !== false };
		}

		/** git-pr-status's choice for the same pick, so its own branch chip agrees. */
		function gitChoice(git, defaultBranch) {
			const branch = git.branch ?? defaultBranch;
			if (!branch) return null;
			if (git.newBranch !== false) return { mode: 'new', base: branch };
			// As the server records it: the branch itself, the default one included.
			return { mode: 'existing', branch };
		}

		/** How the line under the composer names a place. */
		function placeName(env, t, sandboxed = false) {
			if (sandboxed) return t('place.sandbox');
			if (!env) return t('place.server');
			if (env.kind === 'device') return env.device?.name || env.name;
			return env.name;
		}

		/** The line under the composer: what sending will do. */
		function sourceLine({ mode, source, env, sandboxed, defaultBranch }, t) {
			const place = placeName(env, t, sandboxed);
			if (mode === 'folder') return t('line.folder', { place });
			if (!source?.repo) return t('line.git.none', { place });
			const branch = source.branch || defaultBranch || 'main';
			const key = `line.git.${sandboxed ? 'sandbox.' : ''}${source.newBranch !== false ? 'new' : 'same'}`;
			return t(key, { repo: source.repo, place, branch });
		}

		/** Last mode, repository and branch of each place ('default', an environment id, 'sandbox'). */
		function readSources() {
			try {
				const v = JSON.parse(window.localStorage.getItem(SOURCE_KEY) || '{}');
				return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
			} catch {
				return {};
			}
		}
		function writeSources(all) {
			try { window.localStorage.setItem(SOURCE_KEY, JSON.stringify(all)); } catch { /* not kept */ }
		}

		// ------------------------------------------------------------- dialog

		function readSandboxed() {
			try { return window.localStorage.getItem(SANDBOX_KEY) === '1'; } catch { return false; }
		}

		function writeSandboxed(on) {
			try { window.localStorage.setItem(SANDBOX_KEY, on ? '1' : '0'); } catch { /* not kept */ }
		}

		/** Why an environment (null = Default) cannot be sandboxed here, or null. */
		function sandboxRefusal(env, sandbox, t) {
			const kind = env ? env.kind : 'default';
			if (kind === 'device') return sandbox?.mac ? null : t('sandbox.cannot');
			if (kind === 'default' || kind === 'repos') return sandbox?.coder ? null : t('sandbox.coder');
			return t('sandbox.cannot');
		}

		function Dialog({ title, onClose, onBack, children, foot, tabs }) {
			useEffect(() => {
				const key = (e) => {
					if (e.key === 'Escape') onClose();
				};
				document.addEventListener('keydown', key);
				return () => document.removeEventListener('keydown', key);
			}, [onClose]);
			return ReactDOM.createPortal(h('div', { className: 'env-veil', onPointerDown: (e) => {
				if (e.target === e.currentTarget) onClose();
			} },
			h('style', null, CSS),
			h('div', { className: 'env-dialog', role: 'dialog', 'aria-modal': true, 'aria-label': title, 'data-testid': 'env-dialog' },
				h('div', { className: 'env-dhead' },
					onBack ? h('button', { type: 'button', className: 'env-x', 'aria-label': 'Back', onClick: onBack }, h(Back)) : null,
					h('h2', null, title),
					h('button', { type: 'button', className: 'env-x', 'aria-label': 'Close', onClick: onClose }, '✕')),
				tabs ?? null,
				h('div', { className: 'env-dbody' }, children),
				foot ? h('div', { className: 'env-dfoot' }, foot) : null)), document.body);
		}

		function FolderAdder({ t, options, onAdd }) {
			const [value, setValue] = useState('');
			const known = (options?.workspaces ?? []);
			const q = value.trim().toLowerCase();
			const list = known.filter((w) => q === '' || `${w.title} ${w.path}`.toLowerCase().includes(q)).slice(0, 30);
			const add = (path) => {
				const p = String(path).trim();
				if (p) onAdd(p);
				setValue('');
			};
			return h('div', { className: 'env-add' },
				h('input', { className: 'env-input', autoFocus: true, placeholder: t('folder.path'), value, spellCheck: false, 'data-testid': 'env-folder-input',
					onChange: (e) => setValue(e.target.value),
					onKeyDown: (e) => {
						if (e.key === 'Enter') {
							e.preventDefault();
							add(value);
						}
					} }),
				list.length ? h('div', { className: 'env-sugg' },
					h('div', { className: 'env-group' }, t('folder.pick')),
					list.map((w) => h('button', { type: 'button', key: w.id, onClick: () => add(w.path) }, h(Folder), h('span', null, w.title), h('small', null, w.path)))) : null);
		}

		function RepoAdder({ t, onAdd }) {
			const [value, setValue] = useState('');
			const [repos, setRepos] = useState(null);
			useEffect(() => {
				let off = false;
				call(`${REPOS_PATH}?page=1`).then((d) => {
					if (!off) setRepos(Array.isArray(d.repos) ? d.repos : []);
				}, () => {
					if (!off) setRepos(false);
				});
				return () => {
					off = true;
				};
			}, []);
			const q = value.trim().toLowerCase();
			const list = (repos || []).filter((r) => q === '' || r.fullName.toLowerCase().includes(q)).slice(0, 30);
			const add = (slug) => {
				const s = String(slug).trim();
				if (s) onAdd(s);
				setValue('');
			};
			return h('div', { className: 'env-add' },
				h('input', { className: 'env-input', autoFocus: true, placeholder: t('repo.ph'), value, spellCheck: false, 'data-testid': 'env-repo-input',
					onChange: (e) => setValue(e.target.value),
					onKeyDown: (e) => {
						if (e.key === 'Enter') {
							e.preventDefault();
							add(value);
						}
					} }),
				repos === false ? h('p', { className: 'env-sub' }, t('repo.signin'))
					: list.length ? h('div', { className: 'env-sugg' },
						h('div', { className: 'env-group' }, t('repo.yours')),
						list.map((r) => h('button', { type: 'button', key: r.fullName, onClick: () => add(r.fullName) }, h(RepoIcon), h('span', null, r.fullName), r.description ? h('small', null, r.description) : null))) : null);
		}

		function Unavailable({ t, kind }) {
			return h('div', { className: 'env-off', 'data-testid': `env-off-${kind}` },
				h('b', null, t('unavailable')),
				h('p', null, t(`${kind}.reason`)),
				h('p', null, t(`${kind}.instead`)));
		}

		function EnvironmentDialog({ t, initial, options, onClose, onSaved, onDeleted }) {
			const editing = Boolean(initial?.id);
			const [tab, setTab] = useState(initial?.kind ?? 'server');
			const [form, setForm] = useState(() => ({
				name: initial?.name ?? '',
				folders: initial?.folders ?? [],
				repos: initial?.repos ?? [],
				env: initial?.env ?? '',
				setup: initial?.setup ?? '',
				ssh: initial?.ssh ?? { host: '', user: '', root: '', port: 22, identityFile: '' },
				device: initial?.device ?? { id: '', name: '', root: '' },
			}));
			const [devices, setDevices] = useState(null);
			useEffect(() => {
				if (tab !== 'device') return undefined;
				let live = true;
				const load = () => call('/api/runtime-tools/devices').then((d) => { if (live) setDevices(d.devices ?? []); }, () => { if (live) setDevices([]); });
				load();
				const timer = setInterval(load, 5000);
				return () => { live = false; clearInterval(timer); };
			}, [tab]);
			const [page, setPage] = useState(null); // null | 'vars' | 'setup'
			const [adding, setAdding] = useState(false);
			const [error, setError] = useState('');
			const [busy, setBusy] = useState(false);
			const set = (patch) => setForm((f) => ({ ...f, ...patch }));
			const available = tab === 'server' || tab === 'repos' || tab === 'ssh' || tab === 'device';

			const missing = !form.name.trim() ? t('err.name')
				: tab === 'server' && form.folders.length === 0 ? t('err.folders')
					: tab === 'repos' && form.repos.length === 0 ? t('err.repos')
						: tab === 'ssh' && (!form.ssh.host || !form.ssh.user || !form.ssh.root) ? 'Add an SSH host, user and workspace path.'
							: tab === 'device' && (!form.device.id || !form.device.root) ? 'Choose a Mac and a folder on it.' : '';

			const save = async () => {
				if (missing) {
					setError(missing);
					return;
				}
				setBusy(true);
				setError('');
				try {
					const environment = { name: form.name.trim(), ...(initial?.managed ? {} : { kind: tab }), folders: tab === 'server' ? form.folders : [], repos: tab === 'repos' ? form.repos : [], env: form.env, setup: form.setup, ...(tab === 'ssh' && !initial?.managed ? { ssh: form.ssh } : {}), ...(tab === 'device' ? { device: form.device } : {}) };
					const res = await call(ACT_PATH, editing ? { action: 'update', id: initial.id, environment } : { action: 'create', environment });
					onSaved(res.environment);
				} catch (e) {
					setError(e.message);
				} finally {
					setBusy(false);
				}
			};
			const remove = async () => {
				if (!window.confirm(t('delete.confirm', { name: initial.name }))) return;
				setBusy(true);
				try {
					await call(ACT_PATH, { action: 'delete', id: initial.id });
					onDeleted(initial.id);
				} catch (e) {
					setError(e.message);
					setBusy(false);
				}
			};

			if (page === 'vars' || page === 'setup') {
				const vars = page === 'vars';
				return h(Dialog, { title: t(vars ? 'vars' : 'setup'), onClose, onBack: () => setPage(null),
					foot: h(React.Fragment, null, h('span', { className: 'env-grow' }), h('button', { type: 'button', className: 'env-btn env-btn--primary', onClick: () => setPage(null) }, t('done'))) },
				h('p', { className: 'env-sub' }, vars ? t('vars.sub', { name: form.name.trim() || t('name.ph') }) : t('setup.sub')),
				h('div', { className: 'env-field' },
					h('label', { className: 'env-label' }, t(vars ? 'vars' : 'setup')),
					h('textarea', { className: 'env-area', autoFocus: true, spellCheck: false, 'data-testid': vars ? 'env-vars' : 'env-setup',
						placeholder: vars ? 'NODE_ENV=production\nGIT_AUTHOR_NAME=Your Name\n\n# Multiline values: wrap in quotes\nCONFIG="key1=val1\nkey2=val2"' : '#!/bin/bash\nnpm ci\n',
						value: vars ? form.env : form.setup,
						onChange: (e) => set(vars ? { env: e.target.value } : { setup: e.target.value }) })),
				h('p', { className: 'env-sub' }, t(vars ? 'vars.help' : 'setup.help')));
			}

			const varsCount = countVars(form.env);
			const setupLines = form.setup.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#')).length;
			const rowCard = (key, title, sub) => h('button', { type: 'button', className: 'env-card', onClick: () => setPage(key), 'data-testid': `env-card-${key}` },
				h('span', { className: 'env-card-main' }, title, h('small', null, sub)), h(ChevronRight));

			const tabs = h('div', { className: 'env-tabs', role: 'tablist' },
				['server', 'repos', 'ssh', 'device'].map((k) => h('button', {
					key: k, type: 'button', role: 'tab', className: 'env-tab', 'aria-selected': tab === k,
					disabled: editing && k !== tab,
					onClick: () => {
						setTab(k);
						setAdding(false);
						setError('');
					},
				}, t(`tab.${k}`))));

			let body;
			if (!available) {
				body = h(Unavailable, { t, kind: tab });
			} else if (tab === 'device') {
				const list = devices ?? [];
				const chosen = list.find((d) => d.id === form.device.id);
				const pickDevice = (id) => { const d = list.find((x) => x.id === id); set({ device: { id, name: d?.name ?? '', root: form.device.root || d?.roots?.[0] || '' } }); };
				body = h(React.Fragment, null,
					h('label', { className: 'env-field' }, h('span', { className: 'env-label' }, t('name')), h('input', { className: 'env-input', value: form.name, placeholder: 'Mac mini', onChange: (e) => set({ name: e.target.value }) })),
					h('label', { className: 'env-field' }, h('span', { className: 'env-label' }, 'Mac'),
						devices === null ? h('div', { className: 'env-muted' }, 'Looking for Macs…')
							: list.length === 0 && !form.device.id ? h('div', { className: 'env-box env-box--empty' }, 'No Mac is connected. Open Vertex for Mac, signed in to this harness, and turn on "Run sessions on this Mac" in its Settings.')
								: h('select', { className: 'env-input', value: form.device.id, 'data-testid': 'env-device', onChange: (e) => pickDevice(e.target.value) },
									h('option', { value: '' }, 'Choose a Mac'),
									list.map((d) => h('option', { key: d.id, value: d.id }, `${d.name}${d.online ? '' : ' (offline)'}`)),
									form.device.id && !chosen ? h('option', { value: form.device.id }, `${form.device.name || form.device.id} (not connected)`) : null)),
					h('label', { className: 'env-field' }, h('span', { className: 'env-label' }, 'Folder on the Mac'),
						h('input', { className: 'env-input', value: form.device.root, placeholder: '/Users/you/repos/app', list: 'env-device-roots', onChange: (e) => set({ device: { ...form.device, root: e.target.value } }) }),
						h('datalist', { id: 'env-device-roots' }, (chosen?.roots ?? []).map((r) => h('option', { key: r, value: r })))),
					h('p', { className: 'env-sub' }, 'The session runs here as usual, but its commands and files run on that Mac through Vertex for Mac: the usual file and shell tools, plus remote_exec and remote_files. Any folder on the Mac works except system locations; the session cannot leave it. The Mac must be awake with Vertex open.'),
					rowCard('setup', t('setup'), setupLines ? t('setup.set', { n: setupLines }) : t('setup.none')), rowCard('vars', t('vars'), varsCount ? t('vars.count', { n: varsCount }) : t('vars.none')),
					error ? h('div', { className: 'env-err', role: 'alert' }, error) : null);
			} else if (tab === 'ssh') {
				const field = (key, label, placeholder) => h('label', { className: 'env-field', key }, h('span', { className: 'env-label' }, label), h('input', { className: 'env-input', value: form.ssh[key], placeholder, type: key === 'port' ? 'number' : 'text', onChange: (e) => set({ ssh: { ...form.ssh, [key]: key === 'port' ? Number(e.target.value) : e.target.value } }) }));
				body = h(React.Fragment, null,
					h('label', { className: 'env-field' }, h('span', { className: 'env-label' }, t('name')), h('input', { className: 'env-input', value: form.name, onChange: (e) => set({ name: e.target.value }) })),
					initial?.managed
						? h('p', { className: 'env-sub' }, `${initial.managed.label ?? initial.managed.by} keeps this machine: it starts it and fills in the connection for each session. Its setup script and variables are yours to edit.`)
						: h(React.Fragment, null, field('host', 'SSH host', 'mac-mini.example.net'), field('user', 'SSH user', 'developer'), field('port', 'SSH port', '22'), field('root', 'Remote workspace', '/Users/developer/repos/app'), field('identityFile', 'Identity file on the harness server (optional)', '/home/user/.ssh/id_ed25519')),
					initial?.managed ? null : h('p', { className: 'env-sub' }, 'Commands and files run on this machine: the usual file and shell tools, plus remote_exec and remote_files. The remote host needs Python 3 and Bash. Install its verified host key in your server account’s known_hosts before connecting; private keys stay on the server.'),
					rowCard('setup', t('setup'), setupLines ? t('setup.set', { n: setupLines }) : t('setup.none')), rowCard('vars', t('vars'), varsCount ? t('vars.count', { n: varsCount }) : t('vars.none')),
					error ? h('div', { className: 'env-err', role: 'alert' }, error) : null);
			} else {
				const isServer = tab === 'server';
				const items = isServer ? form.folders : form.repos;
				body = h(React.Fragment, null,
					h('div', { className: 'env-field' },
						h('label', { className: 'env-label', htmlFor: 'env-name' }, t('name')),
						h('input', { id: 'env-name', className: 'env-input', placeholder: t('name.ph'), value: form.name, autoFocus: !editing, 'data-testid': 'env-name', onChange: (e) => set({ name: e.target.value }) })),
					h('div', { className: 'env-field' },
						h('div', { className: 'env-label' }, t(isServer ? 'folders' : 'repos'),
							h('button', { type: 'button', className: 'env-btn env-btn--small', onClick: () => setAdding((a) => !a), 'data-testid': 'env-add' }, h(Plus), t('folder.add'))),
						adding ? (isServer
							? h(FolderAdder, { t, options, onAdd: (path) => {
								set({ folders: [...form.folders.filter((f) => f.path !== path), { path, worktree: true }] });
								setAdding(false);
							} })
							: h(RepoAdder, { t, onAdd: (slug) => {
								set({ repos: [...form.repos.filter((r) => r !== slug), slug] });
								setAdding(false);
							} })) : null,
						items.length === 0
							? h('div', { className: 'env-box env-box--empty' }, t(isServer ? 'folders.none' : 'repos.none'))
							: h('div', { className: 'env-box' }, items.map((it, i) => isServer
								? h('div', { className: 'env-item', key: it.path },
									h(Folder),
									h('span', { className: 'env-item-name', title: it.path }, it.path.split('/').filter(Boolean).pop() ?? it.path, h('small', null, it.path)),
									h('label', { className: 'env-wt', title: t('worktree.title') },
										h('input', { type: 'checkbox', checked: it.worktree !== false, onChange: (e) => set({ folders: form.folders.map((f, j) => (j === i ? { ...f, worktree: e.target.checked } : f)) }) }),
										t('worktree')),
									h('button', { type: 'button', className: 'env-rm', 'aria-label': t('remove'), onClick: () => set({ folders: form.folders.filter((_, j) => j !== i) }) }, '✕'))
								: h('div', { className: 'env-item', key: it },
									h(RepoIcon),
									h('span', { className: 'env-item-name' }, it),
									h('button', { type: 'button', className: 'env-rm', 'aria-label': t('remove'), onClick: () => set({ repos: form.repos.filter((_, j) => j !== i) }) }, '✕')))),
						h('p', { className: 'env-sub' }, t(isServer ? 'folders.hint' : 'repos.hint'))),
					isServer ? null : h('button', { type: 'button', className: 'env-card', disabled: true },
						h('span', { className: 'env-card-main' }, t('network'), h('small', null, t('network.sub')))),
					rowCard('setup', t('setup'), setupLines ? t('setup.set', { n: setupLines }) : t('setup.none')),
					rowCard('vars', t('vars'), varsCount === 0 ? t('vars.none') : varsCount === 1 ? t('vars.one') : t('vars.count', { n: varsCount })),
					error ? h('div', { className: 'env-err', role: 'alert' }, error) : null);
			}

			return h(Dialog, { title: t(editing ? 'dialog.edit' : 'dialog.new'), onClose, tabs,
				foot: h(React.Fragment, null,
					editing ? h('button', { type: 'button', className: 'env-btn env-btn--danger', disabled: busy, onClick: remove }, t('delete')) : null,
					h('span', { className: 'env-grow' }),
					h('button', { type: 'button', className: 'env-btn', onClick: onClose }, t('cancel')),
					h('button', { type: 'button', className: 'env-btn env-btn--primary', disabled: busy || !available || Boolean(missing), onClick: save, 'data-testid': 'env-save' }, t(editing ? 'save' : 'create'))) },
			body);
		}

		// ------------------------------------------------------------- picker

		function Menu({ t, state, current, onPick, onEdit, onNew, onClose, devices = [], onPickDevice, sandboxed = false, onSandboxed, mode = 'folder' }) {
			const sandbox = state?.options?.sandbox;
			// Somewhere to make one: Coder, or a Mac that is online now.
			const macOnline = Boolean(sandbox?.mac) && devices.some((d) => d.online);
			const canSandbox = Boolean(sandbox?.coder) || macOnline;
			const on = sandboxed && canSandbox;
			const refusal = (env) => (on ? sandboxRefusal(env, { ...sandbox, mac: macOnline }, t) : null);
			// Where the sandbox of an environment it can be made from runs.
			const where = (env) => (!on || refusal(env) ? null : (env?.kind === 'device' ? t('sandbox.onmac') : t('sandbox.oncoder')));
			// What each place offers: "Folder · Git", or "Git" where nothing of yours stays on disk.
			const tag = (env) => h('span', { className: 'env-tag', 'data-testid': 'env-tag' }, modesOf(env, state, on).includes('folder') ? t('tag.both') : t('tag.git'));

			const [query, setQuery] = useState('');
			const [open, setOpen] = useState({});
			const q = query.trim().toLowerCase();
			const envs = state?.environments ?? [];
			const home = state?.options?.home;
			const match = (e) => q === '' || `${e.name} ${subtitle(e, home)}`.toLowerCase().includes(q);
			const row = (env) => h('div', {
				key: env.id, className: 'env-row', role: 'menuitemradio', tabIndex: 0, 'aria-checked': current === env.id, 'aria-disabled': Boolean(refusal(env)), 'data-testid': 'env-row',
				onClick: () => { if (!refusal(env)) onPick(env); },
				onKeyDown: (e) => {
					if (e.key === 'Enter' && !refusal(env)) onPick(env);
				},
			},
			h('span', { className: 'env-row-main' }, h('span', { className: 'env-row-name' }, env.name), refusal(env) || where(env) || subtitle(env, home) ? h('span', { className: 'env-row-sub' }, refusal(env) || where(env) || subtitle(env, home)) : null),
			tag(env),
			h('button', { type: 'button', className: 'env-edit', onClick: (e) => {
				e.stopPropagation();
				onEdit(env);
			} }, t('edit')),
			current === env.id ? h('span', { className: 'env-check' }, h(Check)) : null);

			const group = (kind, label, extra) => {
				const list = envs.filter((e) => e.kind === kind && match(e)).sort((a, b) => (b.lastUsedAt ?? b.createdAt ?? '').localeCompare(a.lastUsedAt ?? a.createdAt ?? ''));
				if (list.length === 0 && !extra) return null;
				const shown = open[kind] || q !== '' ? list : list.slice(0, FOLD);
				const hidden = list.length - shown.length;
				return h(React.Fragment, { key: kind },
					h('div', { className: 'env-group' }, label),
					extra,
					shown.map(row),
					hidden > 0 ? h('button', { type: 'button', className: 'env-row env-more', onClick: () => setOpen((o) => ({ ...o, [kind]: true })) },
						t('more'), h('span', { className: 'env-count' }, String(hidden)), h(ChevronRight)) : null);
			};
			const showDefault = q === '' || `${t('default')} ${t('default.sub')}`.toLowerCase().includes(q);
			const defaultRow = showDefault ? h('div', { className: 'env-row', role: 'menuitemradio', tabIndex: 0, 'aria-checked': current === null, 'aria-disabled': Boolean(refusal(null)), 'data-testid': 'env-default',
				onClick: () => { if (!refusal(null)) onPick(null); }, onKeyDown: (e) => {
					if (e.key === 'Enter' && !refusal(null)) onPick(null);
				} },
			h('span', { className: 'env-row-main' }, h('span', { className: 'env-row-name' }, t('default')), h('span', { className: 'env-row-sub' }, refusal(null) || where(null) || t('default.sub'))),
			tag(null),
			current === null ? h('span', { className: 'env-check' }, h(Check)) : null) : null;

			// "Mac": one row per Mac running Vertex for Mac. Picking it is picking the machine; the
			// folder is chosen next to it (the folder chip), or a repository is cloned there (Git).
			const currentEnv = current ? envs.find((e) => e.id === current) : null;
			const macs = macDevices(devices, envs);
			const macRows = macs.length === 0 || refusal({ kind: 'device' }) ? null : macs.filter((d) => q === '' || d.name.toLowerCase().includes(q)).map((d) => {
				const picked = currentEnv?.kind === 'device' && currentEnv.device?.id === d.id;
				// A Mac not polling now: its last environment, which starts once it is back.
				const lastEnv = d.known ? envs.filter((e) => e.kind === 'device' && e.device?.id === d.id).sort((a, b) => (b.lastUsedAt ?? b.createdAt ?? '').localeCompare(a.lastUsedAt ?? a.createdAt ?? ''))[0] : null;
				const choose = () => { if (d.online) onPickDevice(d, macRoot(d, envs, mode)); else if (lastEnv) onPick(lastEnv); };
				const where = picked && mode === 'folder' ? shortPath(currentEnv.device.root, d.home ?? home) : null;
				return h('div', { key: `dev-${d.id}`, className: 'env-row', role: 'menuitemradio', tabIndex: 0, 'aria-checked': picked, 'aria-disabled': !d.online && !lastEnv, 'data-testid': 'env-device-row',
					onClick: choose, onKeyDown: (e) => { if (e.key === 'Enter') choose(); } },
				h('span', { className: 'env-row-main' }, h('span', { className: 'env-row-name' }, d.name), h('span', { className: 'env-row-sub' }, !d.online ? t('mac.offline') : on ? t('sandbox.onmac') : where ?? t('mac.sub'))),
				tag({ kind: 'device', modes: on ? ['git'] : BOTH }),
				picked ? h('span', { className: 'env-check' }, h(Check)) : null);
			});
			const groups = [group('server', t('group.server'), defaultRow), group('repos', t('group.repos')), group('ssh', 'SSH runners'), macRows?.length ? h(React.Fragment, { key: 'device' }, h('div', { className: 'env-group' }, 'Mac'), macRows) : null].filter(Boolean);
			return h('div', { className: 'env-pop', role: 'menu', 'data-testid': 'env-menu' },
				h('input', { className: 'env-search', autoFocus: true, placeholder: t('search'), value: query, onChange: (e) => setQuery(e.target.value), spellCheck: false }),
				canSandbox ? h('div', { className: 'env-list', style: { flex: 'none', borderBottom: '.5px solid var(--dsw-alias-border-l3)' } },
					h('button', { type: 'button', className: 'env-sbx', role: 'menuitemcheckbox', 'aria-checked': on, 'data-testid': 'env-sandbox', onClick: () => onSandboxed(!on) },
						h(Shield),
						h('span', { className: 'env-row-main' }, h('span', { className: 'env-row-name' }, t('sandbox')), h('span', { className: 'env-row-sub' }, on ? t('sandbox.where') : t('sandbox.sub'))),
						h('span', { className: 'env-switch', 'aria-hidden': true }))) : null,
				h('div', { className: 'env-list' },
					groups.length === 0 ? h('div', { className: 'env-muted' }, t('nomatch'))
						: groups.flatMap((g, i) => (i === 0 ? [g] : [h('div', { className: 'env-sep', key: `s${i}` }), g]))),
				h('div', { className: 'env-foot' },
					h('button', { type: 'button', className: 'env-new', onClick: () => {
						onClose();
						onNew();
					}, 'data-testid': 'env-new' }, h(Plus), t('new'))));
		}

		/** Folder | Git: how the session gets its files at the place picked. */
		function SourceSwitch({ t, mode, modes, place, onMode }) {
			const item = (m, icon) => {
				const off = !modes.includes(m);
				return h('button', {
					type: 'button', role: 'radio', 'aria-checked': mode === m, 'aria-disabled': off, 'data-testid': `env-mode-${m}`,
					title: off ? t('mode.folder.off', { place }) : undefined,
					onClick: () => { if (!off && mode !== m) onMode(m); },
				}, icon, t(`mode.${m}`));
			};
			return h('span', { className: 'env-seg', role: 'radiogroup', 'aria-label': t('mode'), 'data-testid': 'env-mode' },
				item('folder', h(FolderSmall)), item('git', h(Branch)));
		}

		/** Git: the repository the session clones. Search takes owner/repo or a github.com URL; then Recent, then all of yours. */
		function RepoChip({ t, repo, recent, onPick }) {
			const [open, setOpen] = useState(false);
			const [query, setQuery] = useState('');
			const [repos, setRepos] = useState(null);
			const boxRef = useRef(null);
			const close = useCallback(() => { setOpen(false); setQuery(''); }, []);
			useOutside(boxRef, close, open);
			useEffect(() => {
				if (!open || repos !== null) return undefined;
				let off = false;
				call(`${REPOS_PATH}?page=1`).then((d) => { if (!off) setRepos(Array.isArray(d.repos) ? d.repos : []); }, () => { if (!off) setRepos(false); });
				return () => { off = true; };
			}, [open, repos]);
			const q = query.trim().toLowerCase();
			const typed = repoSlug(query);
			const same = (a, b) => a.toLowerCase() === b.toLowerCase();
			const has = (n) => q === '' || n.toLowerCase().includes(q) || (typed !== null && same(n, typed));
			const recentNames = [...new Set((Array.isArray(recent) ? recent : []).map((r) => r?.repo).filter((n) => typeof n === 'string' && n))];
			const recentBranch = new Map((Array.isArray(recent) ? recent : []).filter((r) => r?.repo).map((r) => [r.repo, r.branch]).reverse());
			const yours = (repos || []).filter((r) => typeof r?.fullName === 'string');
			const recentList = recentNames.filter(has);
			const allList = yours.filter((r) => !recentNames.includes(r.fullName) && has(r.fullName)).slice(0, 60);
			const known = typed !== null && [...recentNames, ...yours.map((r) => r.fullName)].some((n) => same(n, typed));
			const choose = (slug) => {
				close();
				onPick(slug);
			};
			const row = (name, sub) => h('div', {
				key: name, className: 'env-row', role: 'menuitemradio', tabIndex: 0, 'aria-checked': name === repo, 'data-testid': 'env-repo-row',
				onClick: () => choose(name), onKeyDown: (e) => { if (e.key === 'Enter') choose(name); },
			}, h(RepoIcon),
			h('span', { className: 'env-row-main' }, h('span', { className: 'env-row-name' }, name), sub ? h('span', { className: 'env-row-sub' }, sub) : null),
			name === repo ? h('span', { className: 'env-check' }, h(Check)) : null);
			const enter = () => {
				const first = typed && !known ? typed : recentList[0] ?? allList[0]?.fullName ?? typed;
				if (first) choose(first);
			};
			const label = repo ? repo.split('/').pop() : t('repo.choose');
			return h('span', { ref: boxRef, className: 'env-anchor' },
				h('button', { type: 'button', className: 'env-chip', 'aria-haspopup': 'menu', 'aria-expanded': open, title: repo ?? t('repo.title'), 'data-testid': 'env-repo-chip', onClick: () => (open ? close() : setOpen(true)) },
					h(RepoIcon), h('span', null, label), h(Chevron)),
				open ? h('div', { className: 'env-pop', role: 'menu', 'data-testid': 'env-repo-menu' },
					h('input', { className: 'env-search', autoFocus: true, placeholder: t('repo.search'), value: query, spellCheck: false, 'data-testid': 'env-repo-search',
						onChange: (e) => setQuery(e.target.value),
						onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); enter(); } } }),
					h('div', { className: 'env-list' },
						typed && !known ? h('div', {
							className: 'env-row', role: 'menuitem', tabIndex: 0, 'data-testid': 'env-repo-use',
							onClick: () => choose(typed), onKeyDown: (e) => { if (e.key === 'Enter') choose(typed); },
						}, h(Plus), h('span', { className: 'env-row-main' }, h('span', { className: 'env-row-name' }, t('repo.use', { repo: typed })))) : null,
						recentList.length ? h(React.Fragment, null, h('div', { className: 'env-group' }, t('repo.recent')), recentList.map((n) => row(n, recentBranch.get(n) || null))) : null,
						allList.length ? h(React.Fragment, null, h('div', { className: 'env-group' }, t('repo.all')), allList.map((r) => row(r.fullName, r.description || null))) : null,
						repos === null ? h('div', { className: 'env-muted' }, t('repo.loading'))
							: repos === false ? h('div', { className: 'env-muted' }, t('repo.signin'))
								: !recentList.length && !allList.length && !(typed && !known) ? h('div', { className: 'env-muted' }, t('repo.none')) : null)) : null);
		}

		/** Folder on a Mac: the folder the session works in, chosen there (recent ones, or a path typed). */
		function MacFolderChip({ t, device, envs, root, home, onPick }) {
			const [open, setOpen] = useState(false);
			const [typed, setTyped] = useState('');
			const boxRef = useRef(null);
			const close = useCallback(() => { setOpen(false); setTyped(''); }, []);
			useOutside(boxRef, close, open);
			const folders = macFolders(device, envs);
			const choose = (p) => {
				const path = (p ?? '').trim();
				if (!path) return;
				close();
				onPick(path);
			};
			const name = root ? root.split('/').filter(Boolean).pop() ?? root : t('mac.folder.choose');
			const parent = root ? shortPath(root.split('/').slice(0, -1).join('/') || '/', home) : null;
			return h('span', { ref: boxRef, className: 'env-anchor' },
				h('button', { type: 'button', className: 'env-chip', 'aria-haspopup': 'menu', 'aria-expanded': open, title: root ?? t('mac.folder.choose'), 'data-testid': 'env-mac-folder-chip', onClick: () => (open ? close() : setOpen(true)) },
					h(FolderIcon), h('span', null, name), parent ? h('span', { className: 'env-chip-dim' }, parent) : null, h(Chevron)),
				open ? h('div', { className: 'env-pop', role: 'menu', 'data-testid': 'env-mac-folder-menu' },
					h('div', { className: 'env-list' },
						folders.length ? h('div', { className: 'env-group' }, t('mac.folder.recent', { name: device.name })) : null,
						folders.map((p) => h('div', { key: p, className: 'env-row', role: 'menuitemradio', tabIndex: 0, 'aria-checked': p === root, 'data-testid': 'env-mac-folder-row',
							onClick: () => choose(p), onKeyDown: (e) => { if (e.key === 'Enter') choose(p); } },
						h(FolderIcon),
						h('span', { className: 'env-row-main' }, h('span', { className: 'env-row-name' }, p.split('/').filter(Boolean).pop() ?? p), h('span', { className: 'env-row-sub' }, shortPath(p, home))),
						p === root ? h('span', { className: 'env-check' }, h(Check)) : null))),
					h('div', { className: 'env-foot', style: { display: 'flex', gap: '6px' } },
						h('input', { className: 'env-search', style: { margin: 0, flex: 1 }, autoFocus: true, placeholder: t('mac.folder.type'), value: typed, spellCheck: false, 'data-testid': 'env-device-folder',
							onChange: (e) => setTyped(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter') choose(typed); } }),
						h('button', { type: 'button', className: 'env-btn env-btn--small', disabled: !typed.trim() || !device.online, onClick: () => choose(typed) }, t('mac.folder.open')))) : null);
		}

		/** Git: the branch the session starts from, and whether it works on a new branch made from it. */
		function BranchChip({ t, info, branch, newBranch, onBranch, onNewBranch }) {
			const [open, setOpen] = useState(false);
			const [query, setQuery] = useState('');
			const boxRef = useRef(null);
			const close = useCallback(() => { setOpen(false); setQuery(''); }, []);
			useOutside(boxRef, close, open);
			const current = branch || info?.defaultBranch || 'main';
			const q = query.trim().toLowerCase();
			const list = (info?.branches ?? []).filter((b) => q === '' || b.name.toLowerCase().includes(q)).slice(0, 100);
			const choose = (name) => {
				close();
				onBranch(name);
			};
			return h('span', { ref: boxRef, className: 'env-anchor' },
				h('button', { type: 'button', className: 'env-chip', 'aria-haspopup': 'menu', 'aria-expanded': open, title: t('branch.title'), 'data-testid': 'env-branch-chip', onClick: () => (open ? close() : setOpen(true)) },
					h(Branch), h('span', null, current), h(Chevron)),
				open ? h('div', { className: 'env-pop', role: 'menu', 'data-testid': 'env-branch-menu' },
					h('input', { className: 'env-search', autoFocus: true, placeholder: t('branch.search'), value: query, spellCheck: false,
						onChange: (e) => setQuery(e.target.value),
						onKeyDown: (e) => { if (e.key === 'Enter' && list[0]) { e.preventDefault(); choose(list[0].name); } } }),
					h('div', { className: 'env-list' },
						!info || info.loading ? h('div', { className: 'env-muted' }, t('branch.loading'))
							: list.length === 0 ? h('div', { className: 'env-muted' }, t('branch.none'))
								: list.map((b) => h('div', {
									key: b.name, className: 'env-row', role: 'menuitemradio', tabIndex: 0, 'aria-checked': b.name === current, 'data-testid': 'env-branch-row',
									onClick: () => choose(b.name), onKeyDown: (e) => { if (e.key === 'Enter') choose(b.name); },
								}, h(Branch),
								h('span', { className: 'env-row-main' }, h('span', { className: 'env-row-name', title: b.name }, b.name)),
								b.pr?.number ? h('span', { className: 'env-pr' }, `#${b.pr.number}`) : null,
								b.name === info.defaultBranch ? h('span', { className: 'env-tag' }, t('branch.default')) : null,
								b.name === current ? h('span', { className: 'env-check' }, h(Check)) : null))),
					h('div', { className: 'env-foot' },
						h('label', { className: 'env-newbr', 'data-testid': 'env-new-branch' },
							h('input', { type: 'checkbox', checked: newBranch !== false, onChange: (e) => onNewBranch(e.target.checked) }),
							h('span', { className: 'env-row-main' },
								h('span', { className: 'env-row-name' }, t('branch.new')),
								h('span', { className: 'env-row-sub' }, newBranch !== false ? t('branch.new.hint', { branch: current }) : t('branch.new.off', { branch: current })))))) : null);
		}

		/**
		 * Over the composer once the first message is sent: "Setting up environment" while the
		 * session's first message waits for its place (the Git clone, the setup script), like the
		 * Claude app. Asks the server again every 1.5 s while there is something to wait for.
		 */
		function SetupDock({ sessionId, useSessions, t }) {
			const blank = useSessions((s) => s.byId[sessionId]?.blank !== false);
			const [prep, setPrep] = useState(null);
			const [done, setDone] = useState(false);
			const [open, setOpen] = useState(true);
			useEffect(() => {
				setPrep(null);
				setDone(false);
				if (blank || !sessionId) return undefined;
				let live = true, timer = null, tries = 0, seen = null;
				const ask = () => call(`${SESSION_PATH}?${new URLSearchParams({ sessionId })}`).then((d) => {
					if (!live) return;
					const p = d.preparing ?? null;
					tries += 1;
					if (p) { seen = p; setPrep(p); }
					else if (seen) {
						// Ready: every step checked, then the card folds away.
						setDone(true);
						timer = setTimeout(() => { if (live) { setPrep(null); setDone(false); } }, 4000);
						return;
					}
					// Something to wait for (or the first seconds after sending, before the server has picked it up).
					if ((p && !p.error) || (!p && tries < 3)) timer = setTimeout(ask, 1500);
				}, () => { if (live && tries++ < 3) timer = setTimeout(ask, 3000); });
				void ask();
				return () => { live = false; clearTimeout(timer); };
			}, [blank, sessionId]);
			if (!prep) return null;
			const failed = Boolean(prep.error);
			const cloning = !done && (prep.step === 'clone' || prep.step === 'waiting');
			const steps = [];
			steps.push({ key: 'place', text: prep.place ? t('prep.place.at', { place: prep.place }) : t('prep.place'), state: 'done' });
			if (prep.repo) steps.push({ key: 'clone', text: cloning || failed ? t('prep.clone', { repo: prep.repo }) : t('prep.cloned', { repo: prep.repo }), state: failed && prep.step === 'clone' ? 'err' : cloning ? 'run' : 'done' });
			if (prep.step === 'setup') steps.push({ key: 'setup', text: t('prep.setup'), state: done ? 'done' : failed ? 'err' : 'run' });
			steps.push({ key: 'start', text: t('prep.start'), state: done ? 'done' : 'wait' });
			const mark = (state) => (state === 'done' ? h('span', { className: 'env-step-ok', 'aria-hidden': true }, h(Check))
				: state === 'run' ? h('span', { className: 'env-spin', 'aria-hidden': true })
					: state === 'err' ? h('span', { className: 'env-step-err', 'aria-hidden': true }, '!')
						: h('span', { className: 'env-step-wait', 'aria-hidden': true }));
			return h('div', { className: 'env-prep', role: failed ? 'alert' : 'status', 'data-testid': 'env-prep' },
				h('style', null, CSS),
				h('button', { type: 'button', className: 'env-prep-head', 'aria-expanded': open, onClick: () => setOpen((o) => !o) },
					done ? t('prep.done') : t('prep.title'), h(Chevron)),
				open ? h('div', { className: 'env-prep-box' },
					steps.map((st) => h('div', { key: st.key, className: `env-step env-step--${st.state}`, 'data-testid': `env-step-${st.key}`, 'data-state': st.state }, mark(st.state), h('span', null, st.text))),
					failed ? h('div', { className: 'env-step env-step--err env-step-msg' }, t('prep.failed', { error: prep.error })) : null) : null);
		}

		/** Minutes and seconds between two times, as 2:07. */
		const clock = (from, to) => { const t = Math.max(0, Math.floor((to - from) / 1000)); return Number.isFinite(t) ? `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}` : ''; };

		/**
		 * A sandbox being made, next to the chip that started it: the steps done with the time each
		 * took, the one under way with the last line its provider logged, and the time so far.
		 */
		function SandboxProgress({ name, phases, detail, startedAt }) {
			const [now, setNow] = useState(Date.now());
			useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
			const start = Date.parse(startedAt ?? '') || null;
			const list = Array.isArray(phases) ? phases : [];
			return h('div', { className: 'env-toast env-progress', role: 'status', 'aria-live': 'polite', 'data-testid': 'sandbox-progress' },
				h('div', { style: { display: 'flex', gap: 8 } }, h('strong', null, `Making a sandbox for ${name}`), start ? h('span', { className: 't' }, clock(start, now)) : null),
				h('ol', null, list.map((p, i) => {
					const last = i === list.length - 1;
					const from = Date.parse(p.at);
					const to = last ? now : Date.parse(list[i + 1].at);
					return h('li', { key: i, className: last ? 'now' : '' },
						h('span', { 'aria-hidden': true }, last ? '\u25cc' : '\u2713'),
						h('span', null, p.text),
						h('span', { className: 't' }, clock(from, to)));
				})),
				detail ? h('div', { className: 'log' }, detail) : null);
		}

		function Picker({ sessionId, useSessions, t, ctx }) {
			const blank = useSessions((s) => s.byId[sessionId]?.blank !== false);
			const cwd = useSessions((s) => s.byId[sessionId]?.cwd);
			const [state, setState] = useState(null);
			const [binding, setBinding] = useState(undefined);
			const [open, setOpen] = useState(false);
			const [dialog, setDialog] = useState(null); // null | {initial}
			const [note, setNote] = useState(null); // {text, error}
			const [host, setHost] = useState(null);
			const [lineHost, setLineHost] = useState(null);
			const [devices, setDevices] = useState([]);
			const [sandboxed, setSandboxedState] = useState(readSandboxed);
			const setSandboxed = useCallback((on) => { setSandboxedState(on); writeSandboxed(on); }, []);
			// The place picked (an environment id, or null for Default); undefined: the binding's.
			const [placeId, setPlaceId] = useState(undefined);
			const [sources, setSources] = useState(readSources);
			const [branchInfo, setBranchInfo] = useState(null); // {repo, loading, defaultBranch, branches, known}
			// The switch counts only where a sandbox can be made: Coder, or a Mac online now.
			const sandboxOn = sandboxed && (Boolean(state?.options?.sandbox?.coder) || (Boolean(state?.options?.sandbox?.mac) && devices.some((d) => d.online)));
			const anchorRef = useRef(null);
			const boxRef = useRef(null);
			const auto = useRef(new Set());
			const seq = useRef(0);
			/** The session the last Git pick opened and bound: `{ sessionId, envId, repo }`. */
			const opened = useRef(null);
			const bindingRef = useRef(binding);
			bindingRef.current = binding;
			const branchRef = useRef(branchInfo);
			branchRef.current = branchInfo;

			const load = useCallback(() => call(STATE_PATH).then(setState, () => setState({ environments: [], options: {} })), []);
			const loadBinding = useCallback(() => call(`${SESSION_PATH}?${new URLSearchParams({ sessionId })}`).then((d) => setBinding(d.binding ?? null), () => setBinding(null)), [sessionId]);
			useEffect(() => {
				void load();
			}, [load]);
			useEffect(() => {
				setBinding(undefined);
				setPlaceId(undefined);
				void loadBinding();
				const changed = () => {
					void load();
					void loadBinding();
				};
				window.addEventListener(CHANGED, changed);
				return () => window.removeEventListener(CHANGED, changed);
			}, [loadBinding, load]);

			// The chips go first in the New Session row; the line of what will happen, under the composer.
			React.useLayoutEffect(() => {
				const seat = anchorRef.current?.closest('[data-composer-seat]');
				const row = seat?.querySelector('[class*="heroWorkspaceRow"]');
				if (!row) return undefined;
				const box = document.createElement('span');
				box.className = 'env-anchor';
				box.setAttribute('data-environments', 'chip');
				row.insertBefore(box, row.firstChild);
				setHost(box);
				const line = row.parentElement ? document.createElement('p') : null;
				if (line) {
					line.className = 'env-line';
					line.setAttribute('data-environments', 'line');
					line.setAttribute('aria-live', 'polite');
					row.parentElement.appendChild(line);
					setLineHost(line);
				}
				return () => {
					box.remove();
					line?.remove();
					setHost(null);
					setLineHost(null);
				};
			}, [sessionId]);

			useEffect(() => {
				if (!open) return undefined;
				let live = true;
				const loadDevices = () => call('/api/runtime-tools/devices').then((d) => { if (live) setDevices(d.devices ?? []); }, () => {});
				loadDevices();
				const timer = setInterval(loadDevices, 5000);
				return () => { live = false; clearInterval(timer); };
			}, [open]);
			const close = useCallback(() => setOpen(false), []);
			useOutside(boxRef, close, open);

			// ------------------------------------------- place and source
			const boundId = binding && !binding.sandbox ? binding.envId ?? null : null;
			const placeKeyId = placeId !== undefined ? placeId : boundId;
			const placeEnv = placeKeyId ? state?.environments?.find((e) => e.id === placeKeyId) ?? null : null;
			const keyOf = (id, sbx) => (sbx ? 'sandbox' : id ?? 'default');
			const key = keyOf(placeKeyId, sandboxOn);
			const modes = modesOf(placeEnv, state, sandboxOn);
			const sourceFor = (saved, allowed) => ({
				mode: allowed.includes(saved?.mode) ? saved.mode : allowed[0],
				repo: typeof saved?.repo === 'string' && saved.repo ? saved.repo : null,
				branch: typeof saved?.branch === 'string' && saved.branch ? saved.branch : null,
				newBranch: saved?.newBranch !== false,
			});
			const source = sourceFor(sources[key], modes);
			const sourceRef = useRef(source);
			sourceRef.current = source;
			const saveSource = useCallback((k, value) => setSources((all) => {
				const next = { ...all, [k]: value };
				writeSources(next);
				return next;
			}), []);

			// A session already bound with a repository shows it (a reload, another tab).
			useEffect(() => {
				const git = binding?.git;
				if (!git?.repo) return;
				const k = keyOf(binding.sandbox ? null : binding.envId ?? null, binding.sandbox);
				setSources((all) => ({ ...all, [k]: { mode: 'git', repo: git.repo, branch: git.branch ?? null, newBranch: git.newBranch !== false } }));
			}, [binding]);

			// The branches of the repository picked; a server that cannot list them leaves only `main`.
			const gitRepo = source.mode === 'git' ? source.repo : null;
			useEffect(() => {
				if (!gitRepo) {
					setBranchInfo(null);
					return undefined;
				}
				let live = true;
				setBranchInfo({ repo: gitRepo, loading: true, ...branchesOf(null) });
				fetch(`${BRANCHES_PATH}?${new URLSearchParams({ repo: gitRepo })}`, { cache: 'no-store', credentials: 'same-origin' })
					.then((r) => (r.ok ? r.json() : null))
					.catch(() => null)
					.then((body) => {
						if (live) setBranchInfo({ repo: gitRepo, loading: false, ...branchesOf(body) });
					});
				return () => {
					live = false;
				};
			}, [gitRepo]);

			const bind = useCallback(async (sid, env, worktree, git) => {
				const res = await call(BIND_PATH, { sessionId: sid, id: env ? env.id : null, ...(git ? { git } : {}) });
				if (git) {
					// The server records the branch choice itself; git-pr-status's chip is told so it agrees.
					const info = branchRef.current;
					const choice = gitChoice(git, info?.repo === git.repo && info.known ? info.defaultBranch : null);
					if (choice) window.dispatchEvent(new CustomEvent(CHOICE_EVENT, { detail: { sessionId: sid, choice } }));
				} else if (env && worktree === false) {
					const choice = { mode: 'none' };
					await fetch(CHOICE_PATH, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: sid, ...choice }) })
						.then(() => window.dispatchEvent(new CustomEvent(CHOICE_EVENT, { detail: { sessionId: sid, choice } })), () => {});
				}
				window.dispatchEvent(new CustomEvent(CHANGED));
				return res.binding;
			}, []);

			/** Makes a sandbox from `env` (null: Default), following it until it is ready, then opens and binds the session there. */
			const pickSandboxed = useCallback(async (env, git = null) => {
				// One run at a time: a newer pick makes this one stop before it opens or binds anything.
				const my = ++seq.current;
				const stale = () => my !== seq.current;
				const name = env?.name ?? t('default');
				setNote({ text: t('sandbox.making', { name, step: '…' }) });
				try {
					let res = await call(START_PATH, { id: env?.id ?? null, sandbox: true, ...(git ? { git } : {}) });
					const until = Date.now() + SANDBOX_LIMIT_MS;
					while (res.sandbox?.state === 'creating') {
						if (stale()) return;
						setNote({ text: t('sandbox.making', { name, step: res.sandbox.step ?? '…' }), progress: { name, phases: res.sandbox.phases ?? [], detail: res.sandbox.detail ?? null, startedAt: res.sandbox.startedAt ?? null } });
						if (Date.now() > until) throw new Error('The sandbox is taking too long.');
						await new Promise((r) => setTimeout(r, SANDBOX_POLL_MS));
						res = await call(START_PATH, { sandbox: { key: res.sandbox.key } });
					}
					if (stale()) return;
					if (res.sandbox?.state !== 'ready' || !res.environment) throw new Error(res.sandbox?.error ?? 'The sandbox could not be made.');
					let target = sessionId;
					if (res.workspaceId) {
						await ctx.uiWorkspace.openWorkspace(res.workspaceId, (sid) => {
							target = sid;
						});
					}
					if (stale()) return;
					auto.current.add(target);
					const b = await bind(target, res.environment, false, git);
					if (target === sessionId && !stale()) setBinding(b);
					if (!stale()) setNote(null);
				} catch (e) {
					if (!stale()) setNote({ text: t('failed', { name, error: e.message }), error: true });
				}
			}, [bind, ctx, sessionId, t]);

			/** Folder: the place's folder as it is (the environment's first folder, the Mac folder), or Default's workspace. */
			const pickFolder = useCallback(async (env) => {
				setOpen(false);
				writeLast(env?.id ?? null);
				const my = ++seq.current;
				const stale = () => my !== seq.current;
				if (!env) {
					setBinding(null);
					setNote(null);
					await bind(sessionId, null).catch((e) => setNote({ text: e.message, error: true }));
					return;
				}
				// A plugin's environment (the Coder dev box) starts with the session's first command, not on pick.
				const later = Boolean(env.managed);
				if (!later) setNote({ text: t(env.kind === 'repos' ? 'cloning' : 'preparing', { name: env.name }) });
				try {
					const ready = await call(START_PATH, later ? { id: env.id, defer: true } : { id: env.id });
					if (stale()) return;
					let target = sessionId;
					if (ready.workspaceId) {
						await ctx.uiWorkspace.openWorkspace(ready.workspaceId, (sid) => {
							target = sid;
						});
					}
					if (stale()) return;
					auto.current.add(target);
					const b = await bind(target, env, ready.worktree);
					if (target === sessionId && !stale()) setBinding(b);
					if (!stale()) setNote(null);
				} catch (e) {
					if (!stale()) setNote({ text: t('failed', { name: env.name, error: e.message }), error: true });
				}
			}, [bind, ctx, sessionId, t]);

			/** Git: clones the repository at the place (start), then binds the session with it. */
			const pickGit = useCallback(async (env, git) => {
				setOpen(false);
				writeLast(env?.id ?? null);
				const my = ++seq.current;
				if (env) setNote({ text: t('preparing', { name: placeName(env, t) }) });
				try {
					const ready = await call(START_PATH, { id: env?.id ?? null, git, ...(env?.managed ? { defer: true } : {}) });
					if (my !== seq.current) return;
					let target = sessionId;
					if (ready.workspaceId) {
						await ctx.uiWorkspace.openWorkspace(ready.workspaceId, (sid) => {
							target = sid;
						});
					}
					if (my !== seq.current) return;
					auto.current.add(target);
					const b = await bind(target, env, undefined, git);
					opened.current = { sessionId: target, envId: env?.id ?? null, repo: git.repo };
					if (target === sessionId && my === seq.current) setBinding(b);
					if (my === seq.current) setNote(null);
				} catch (e) {
					if (my === seq.current) setNote({ text: t('failed', { name: git.repo, error: e.message }), error: true });
				}
			}, [bind, ctx, sessionId, t]);

			/** Does what the place and source picked say: a sandbox, a folder, or a clone. */
			const applySource = useCallback(async (env, src, sbx) => {
				setOpen(false);
				const git = src.mode === 'git' ? gitBody(src) : null;
				if (sbx) return pickSandboxed(env, git);
				if (git) return pickGit(env, git);
				// Folder, or Git with no repository picked yet: the place is bound as it is (Default: no
				// binding), so the chip and the session agree until a repository is picked.
				return pickFolder(env);
			}, [pickFolder, pickGit, pickSandboxed]);

			/**
			 * A new branch or the new-branch box, same place and repository: the session opened for that
			 * repository is bound again with the new pick (the server moves it to a worktree of that pick),
			 * nothing else is started or opened. Anything else, or no session yet, runs the whole pick.
			 */
			const rebindGit = useCallback(async (env, src) => {
				const git = gitBody(src);
				const was = opened.current;
				if (!git || !was || was.envId !== (env?.id ?? null) || was.repo !== git.repo) return applySource(env, src, false);
				const my = ++seq.current;
				try {
					const b = await bind(was.sessionId, env, undefined, git);
					if (my !== seq.current) return undefined;
					if (was.sessionId === sessionId) setBinding(b);
					setNote(null);
				} catch (e) {
					if (my === seq.current) setNote({ text: t('failed', { name: git.repo, error: e.message }), error: true });
				}
				return undefined;
			}, [applySource, bind, sessionId, t]);

			const pickPlace = useCallback((env) => {
				const k = keyOf(env?.id ?? null, sandboxOn);
				const allowed = modesOf(env, state, sandboxOn);
				// A place seen before gets its own last pick back; a new one keeps what is picked now.
				const next = sourceFor(sources[k] ?? sourceRef.current, allowed);
				// Picked by hand: nothing is restored by itself in this session any more.
				auto.current.add(sessionId);
				setPlaceId(env?.id ?? null);
				saveSource(k, next);
				return applySource(env, next, sandboxOn);
			}, [applySource, saveSource, sandboxOn, sessionId, sources, state]);

			const changeSource = useCallback((patch) => {
				const next = { ...sourceRef.current, ...patch };
				auto.current.add(sessionId);
				saveSource(key, next);
				// Only the branch or the box changed: the pick is updated, the same session bound again with it.
				const branchOnly = Object.keys(patch).every((k) => k === 'branch' || k === 'newBranch');
				if (branchOnly && !sandboxOn && next.mode === 'git') return void rebindGit(placeEnv, next);
				void applySource(placeEnv, next, sandboxOn);
			}, [applySource, key, placeEnv, rebindGit, sandboxOn, saveSource, sessionId]);

			const pickDevice = useCallback(async (device, root) => {
				try {
					const res = await call(ACT_PATH, { action: 'device', device: { id: device.id, name: device.name, root } });
					await load();
					await pickPlace(res.environment);
				} catch (e) {
					setNote({ text: t('failed', { name: device.name, error: e.message }), error: true });
				}
			}, [load, pickPlace, t]);

			// A fresh blank session in the first folder of the last picked
			// environment gets it again, like the Claude app keeps its choice.
			useEffect(() => {
				if (!blank || binding !== null || !state || typeof cwd !== 'string' || auto.current.has(sessionId) || sandboxOn) return;
				const last = readLast();
				const env = last && state.environments.find((e) => e.id === last);
				if (!env) return;
				if (sourceFor(sources[env.id], modesOf(env, state)).mode === 'git') return;
				const first = env.kind === 'ssh' || env.kind === 'device' ? env.controlPath : env.kind === 'repos' ? `${state.options?.reposRoot ?? ''}/${env.repos[0]}` : env.folders[0]?.path;
				if (!first || first !== cwd) return;
				auto.current.add(sessionId);
				void bind(sessionId, env, env.kind === 'ssh' || env.kind === 'device' ? false : env.kind === 'server' ? env.folders[0]?.worktree : true).then(setBinding, () => {});
			}, [blank, binding, state, cwd, sessionId, bind, sandboxOn, sources]);

			// Git on Default kept from last time: the new blank session clones that repository again.
			useEffect(() => {
				if (!blank || binding !== null || !state || auto.current.has(sessionId) || sandboxOn || placeId !== undefined) return;
				const saved = sourceFor(sources.default, modesOf(null, state));
				if (saved.mode !== 'git' || !saved.repo) return;
				auto.current.add(sessionId);
				void pickGit(null, gitBody(saved));
			}, [blank, binding, state, sessionId, sandboxOn, placeId, sources, pickGit]);

			useEffect(() => {
				if (!note || note.error !== true) return undefined;
				const id = setTimeout(() => setNote(null), 8000);
				return () => clearTimeout(id);
			}, [note]);

			// Git hides dsh's folder chip: the repository chip takes its place.
			const showGit = blank && source.mode === 'git';
			// Folder on a Mac: its own folder chip, chosen on that Mac, in place of dsh's.
			const placeDevice = placeEnv?.kind === 'device' && !sandboxOn ? devices.find((d) => d.id === placeEnv.device?.id) ?? { id: placeEnv.device?.id, name: placeEnv.device?.name ?? placeEnv.name, online: true, folders: [], roots: [] } : null;
			const showMacFolder = blank && !showGit && placeDevice !== null;
			useEffect(() => {
				if (!host) return undefined;
				if (showGit) host.dataset.source = 'git'; else if (showMacFolder) host.dataset.source = 'mac'; else delete host.dataset.source;
				return () => { delete host.dataset.source; };
			}, [host, showGit, showMacFolder]);

			const anchor = h('span', { ref: anchorRef, hidden: true });
			if (!blank || host === null) return anchor;
			const current = binding?.sandbox ? binding.envId : placeKeyId ?? null;
			const env = current ? state?.environments.find((e) => e.id === current) : null;
			const label = placeEnv?.kind === 'device' ? placeName(placeEnv, t, sandboxOn) : binding?.name ?? placeEnv?.name ?? t('chip.default');
			const line = sourceLine({ mode: source.mode, source, env: placeEnv, sandboxed: sandboxOn, defaultBranch: branchInfo?.repo === source.repo ? branchInfo.defaultBranch : null }, t);
			const chip = h('span', { ref: boxRef, className: 'env-anchor' },
				h('style', null, CSS),
				h('button', {
					type: 'button', className: `env-chip${note && !note.error ? ' env-chip--busy' : ''}`, 'aria-haspopup': 'menu', 'aria-expanded': open, 'data-testid': 'env-chip',
					title: binding?.sandbox ? t('sandbox.chip') : binding?.setup?.status === 'pending' ? `${t('chip.title')} · ${t('setup.pending')}` : t('chip.title'),
					onClick: () => {
						setOpen((o) => !o);
						void load();
					},
				}, binding?.sandbox ? h(Shield) : (binding?.kind ?? env?.kind) === 'repos' ? h(RepoIcon) : h(ServerIcon), h('span', null, label), h(Chevron)),
				open ? h(Menu, { t, state, current, onPick: pickPlace, onClose: close, devices, onPickDevice: pickDevice, sandboxed, onSandboxed: setSandboxed, mode: source.mode,
					onEdit: (e) => {
						setOpen(false);
						setDialog({ initial: e });
					},
					onNew: () => setDialog({ initial: null }) }) : null,
				!open && note ? (note.progress ? h(SandboxProgress, note.progress) : h('div', { className: `env-toast${note.error ? ' env-toast--err' : ''}`, role: note.error ? 'alert' : 'status' }, note.text)) : null,
				dialog ? h(EnvironmentDialog, {
					t, initial: dialog.initial, options: state?.options,
					onClose: () => setDialog(null),
					onSaved: (saved) => {
						setDialog(null);
						void load();
						if (!dialog.initial) void pickPlace(saved);
						else window.dispatchEvent(new CustomEvent(CHANGED));
					},
					onDeleted: () => {
						setDialog(null);
						window.dispatchEvent(new CustomEvent(CHANGED));
					},
				}) : null);
			const chips = h(React.Fragment, null,
				chip,
				h(SourceSwitch, { t, mode: source.mode, modes, place: placeName(placeEnv, t, sandboxOn), onMode: (mode) => changeSource({ mode }) }),
				showMacFolder ? h(MacFolderChip, { t, device: placeDevice, envs: state?.environments ?? [], root: placeEnv.device?.root ?? null, home: placeDevice.home ?? state?.options?.home, onPick: (root) => pickDevice(placeDevice, root) }) : null,
				showGit ? h(RepoChip, { t, repo: source.repo, recent: state?.recentRepos, onPick: (repo) => changeSource({ mode: 'git', repo, branch: repo === source.repo ? source.branch : null }) }) : null,
				showGit && source.repo ? h(BranchChip, { t, info: branchInfo?.repo === source.repo ? branchInfo : null, branch: source.branch, newBranch: source.newBranch,
					onBranch: (branch) => changeSource({ branch }), onNewBranch: (newBranch) => changeSource({ newBranch }) }) : null);
			return h(React.Fragment, null, anchor, ReactDOM.createPortal(chips, host), lineHost ? ReactDOM.createPortal(line, lineHost) : null);
		}

		// ------------------------------------------------- where a workspace runs

		/**
		 * The sidebar mark of where each workspace's sessions run, after its
		 * name (the Mac app's sidebar has the same, ios WorkspacePlace): the
		 * harness server, a cloud; SSH, a terminal; a Mac folder, a computer.
		 * Matched by the environment's controlPath, never by the title. dsh has no slot in a workspace row, so
		 * these are CSS rules on its row keys (`workspace:<id>`), as chat-mode
		 * filters the same rows: if dsh renames them, the icon goes missing and
		 * nothing else changes.
		 */
		const PLACE_ICONS = {
			cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
			ssh: '<path d="m4 17 6-6-6-6"/><path d="M12 19h8"/>',
			device: '<path d="M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16"/>',
		};
		const placeMask = (kind) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${PLACE_ICONS[kind]}</svg>`)}")`;

		// `CSS` in this module is the picker's stylesheet, so the browser's CSS.escape is reached through window.
		const cssEscape = (v) => (typeof window !== 'undefined' && window.CSS?.escape ? window.CSS.escape(v) : String(v).replace(/["\\]/g, '\\$&'));

		/** Where a workspace runs: 'cloud', 'ssh' or 'device', from the environments that own a control folder. */
		function placeOf(path, environments) {
			const env = (environments ?? []).find((e) => e.controlPath && e.controlPath === path);
			if (env?.kind === 'device') return 'device';
			if (env?.kind === 'ssh') return 'ssh';
			// An environment's control folder the last answer did not list yet: no mark rather than a wrong cloud.
			if (!env && /\/environments\/control\/[^/]+\/?$/.test(path)) return 'unknown';
			return 'cloud';
		}

		/** The stylesheet that marks each workspace row of a `workspaces` snapshot. */
		function placeRules(workspaces, environments) {
			const marked = { cloud: [], ssh: [], device: [] };
			for (const item of workspaces?.items ?? []) {
				if (item?.workspaceId === undefined || typeof item.path !== 'string') continue;
				const kind = placeOf(item.path, environments);
				if (kind in marked) marked[kind].push(`[data-row-key="workspace:${cssEscape(String(item.workspaceId))}"]`);
			}
			let out = '';
			for (const [kind, rows] of Object.entries(marked)) {
				if (!rows.length) continue;
				const text = rows.map((r) => `${r} > [class*="_projectText"]`).join(',\n');
				const icon = rows.map((r) => `${r} > [class*="_projectText"]::after`).join(',\n');
				out += `${text}{flex-direction:row;align-items:center;gap:6px}\n`;
				out += `${icon}{content:"";flex:none;width:12px;height:12px;background-color:var(--dsw-alias-label-tertiary,#8a8f98);-webkit-mask:${placeMask(kind)} center/contain no-repeat;mask:${placeMask(kind)} center/contain no-repeat}\n`;
			}
			return out;
		}

		/** Keeps the marks in step with the workspace list and the environments. Returns its dispose. */
		function mountPlaces(ctx) {
			if (typeof document === 'undefined') return () => {};
			const store = (() => { try { return ctx.reflect?.get?.('workspaces') ?? ctx.workspaces ?? null; } catch { return null; } })();
			const snapshot = () => { try { return store?.list?.getSnapshot?.() ?? null; } catch { return null; } };
			const style = document.createElement('style');
			style.dataset.environments = 'places';
			document.head.append(style);
			let environments = null; // null until the first answer: no mark rather than a wrong cloud
			let known = new Set();
			let loading = null;
			let last = 0;
			let timer = null;
			const paint = () => {
				if (environments === null) return;
				try { style.textContent = placeRules(snapshot(), environments); } catch (error) { console.warn('environments: sidebar marks', error); }
			};
			const load = () => {
				if (loading) return loading;
				last = Date.now();
				loading = call(STATE_PATH).then((data) => {
					environments = [...(Array.isArray(data?.environments) ? data.environments : []), ...(Array.isArray(data?.sandboxes) ? data.sandboxes : [])];
					known = new Set((snapshot()?.items ?? []).map((item) => item?.path));
				}, () => { if (environments === null) environments = []; }).finally(() => { loading = null; paint(); });
				return loading;
			};
			// A workspace the last answer did not see may be a new Mac or SSH folder: ask again, at most once every 5 s.
			const changed = () => {
				paint();
				const fresh = (snapshot()?.items ?? []).some((item) => !known.has(item?.path));
				if (!fresh || timer) return;
				timer = setTimeout(() => { timer = null; void load(); }, Math.max(0, last + 5000 - Date.now()));
			};
			let unsubscribe = () => {};
			try { unsubscribe = store?.list?.subscribe?.(changed) ?? unsubscribe; } catch { /* no live list: the first paint stays */ }
			const reload = () => void load();
			window.addEventListener(CHANGED, reload);
			void load();
			return () => {
				unsubscribe();
				clearTimeout(timer);
				window.removeEventListener(CHANGED, reload);
				style.remove();
			};
		}

		// Another bundle opens an environment's dialog (project settings, Environment, Edit):
		// window event `environments:edit` with `{detail: {id}}` (no id: a new environment).
		// Mounted with each conversation's dock, so it is there wherever a chat is open.
		function EditBridge({ t }) {
			const [edit, setEdit] = useState(null);
			useEffect(() => {
				const onEdit = (event) => {
					// One dialog, even with several chats open side by side.
					if (!event?.detail || event.detail.taken) return;
					event.detail.taken = true;
					const id = event.detail.id ?? null;
					call(STATE_PATH).then((state) => setEdit({ initial: id ? state.environments.find((e) => e.id === id) ?? null : null, options: state.options }), () => setEdit({ initial: null, options: {} }));
				};
				window.addEventListener('environments:edit', onEdit);
				return () => window.removeEventListener('environments:edit', onEdit);
			}, []);
			if (!edit) return null;
			const done = () => { setEdit(null); window.dispatchEvent(new CustomEvent(CHANGED)); };
			return h(EnvironmentDialog, { t, initial: edit.initial, options: edit.options, onClose: () => setEdit(null), onSaved: done, onDeleted: done });
		}

		// One registration per slot and bundle (a second inject on the same slot replaces the first).
		function SetupDockAndEdit(props) {
			return h(React.Fragment, null, h(SetupDock, props), h(EditBridge, props));
		}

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
			}, 'environments: dictionaries');

			ctx.effect(() => mountPlaces(ctx), 'environments: sidebar marks');

			const t = ctx.locale.bind(NS);
			ctx.slots.inject('conversation.hero.options', () => ctx.slots.register({
				name: 'conversation.hero.options',
				id: 'environments-picker',
				order: 1,
				inject: () => ({ t, ctx }),
			}, Picker));
			ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
				name: 'conversation.input.dock',
				id: 'environments-setup',
				order: 5,
				inject: () => ({ t }),
			}, SetupDockAndEdit));
		}

		return { inject: ['slots', 'locale', 'sessions', 'workspaces', 'uiWorkspace'], apply, placeRules, repoSlug, modesOf, branchesOf, gitBody, gitChoice, sourceLine, readSources, writeSources };
	},
});
