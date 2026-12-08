/**
 * harness-account, Client half: Settings -> Account.
 *
 * Shows who is signed in to the harness (from the gate's /__harness/api/me),
 * a People button for admins and Sign out. Registered into the
 * `settings.section` slot like the other Settings sections.
 */
window.__ModuleLoader__.load({
	id: '@local/harness-account',
	factory: (require) => {
		const React = require('react');
		const h = React.createElement;
		const NS = 'harness-account';

		const en = {
			nav: 'Account',
			title: 'Account',
			intro: 'You are signed in to the harness with GitHub. Your sessions, repositories and workspace belong to this account, and git clones and pushes as you.',
			admin: 'Admin',
			member: 'Member',
			people: 'People',
			peopleHint: 'Allow, promote and remove the people who can sign in.',
			status: 'Status',
			statusHint: 'The harness, the model route, disk use and recent errors.',
			plugins: 'Plugins',
			pluginsHint: 'Install, update and switch off the harness plugins.',
			pluginsTab: 'Vertex',
			plIntro: 'Plugins of this harness, for everyone on it. A change applies when the harness restarts: running answers finish first, then each agent starts again with its plugins. Deactivating keeps the plugin\'s data.',
			plCatalog: 'Catalog: {repo}, release {tag}',
			plCatalogAt: 'Catalog: {repo}, release {tag} of {time}',
			plNoCatalog: 'No catalog is set up (VERTEX_PLUGINS_REPO).',
			plCatalogError: 'The catalog cannot be read: {why}',
			plLoading: 'Loading…',
			plLoadFailed: 'The plugins cannot be read: {why}',
			plActive: 'Active',
			plAvailable: 'Available',
			plNone: 'The catalog has no plugin.',
			plRestartNeeded: 'Some changes wait for a restart of the harness.',
			plRestartNow: 'Restart now',
			plRestarting: 'Restarting… this page comes back when the harness is up again.',
			plRestartTitle: 'Restart the harness now?',
			plRestartBody: 'Running answers finish first; everyone reconnects by themselves.',
			plSwitch: 'Activate {name} for everyone',
			plUpdate: 'Update to {version}',
			plUpdateTag: 'Update {version}',
			plAfterRestart: 'After the restart',
			plNotDownloaded: 'Not downloaded yet',
			plInImage: 'Built into this image',
			plRunningUntil: 'Running until the restart',
			plNative: 'Native',
			plLinked: 'Linked',
			plKept: 'Kept here: {version}',
			plActivatedBy: 'Activated by @{who}',
			plUpdatedItself: 'Updated by itself',
			plOn: '{who}, {time}',
			plDetails: 'Open {name}',
			plDone: 'Done. Restart the harness to apply it.',
			plSaving: 'Saving…',
			plDownloading: 'Downloading and checking the plugin…',
			plDeactivating: 'Deactivating…',
			plDeactivateTitle: 'Deactivate {name}?',
			plDeactivateBody: 'It stops for everyone at the next restart. Its data (pictures, voices, runs, settings) is kept: activating it again finds everything as it was.',
			plDeactivate: 'Deactivate',
			plActivate: 'Activate',
			plActivateKept: 'Activate {version} (kept here)',
			plCancel: 'Cancel',
			plClose: 'Close',
			plDelivery: 'How it reaches each agent',
			plNativeText: 'Native: each agent installs it from this harness\'s own registry at its next start, as it installs any plugin. A person who removes it in their own Installed tab keeps it removed.',
			plNativeEnv: 'Native: each agent installs it from the harness registry (set by VERTEX_NATIVE_PLUGINS).',
			plLinkedText: 'Linked: the harness links it into every agent, the same for everyone.',
			plMakeNative: 'Make it native',
			plLinkAgain: 'Link it again',
			plNativeTitle: 'Make {name} native?',
			plNativeBody: 'At their next agent start, each person\'s agent installs it from the harness registry in place of the link. A person can then remove it for themselves.',
			plLinkTitle: 'Link {name} again?',
			plLinkBody: 'At their next agent start, each person\'s agent drops its installed copy and gets the link, also those who had removed it.',
			plNativeDone: 'Done. It applies at each person\'s next agent start.',
			plGate: 'Its part in the harness',
			plAsks: 'What the declaration asks of the harness',
			plAsksBlock: 'What the declaration asks of the harness (block {hash})',
			plApprovedBy: 'Approved by @{who}',
			plApprove: 'Approve its part in the harness',
			plWithdraw: 'Withdraw the approval',
			plApproveTitle: 'Approve the part of {name} in the harness?',
			plApproveNow: 'It is used at once.',
			plApproveLater: 'It is used from the next restart of the harness; until then the plugin\'s own code runs.',
			plWithdrawTitle: 'Withdraw the approval of {name}\'s part?',
			plWithdrawNow: 'Its part in the harness is off at once.',
			plWithdrawLater: 'It applies at the next restart of the harness.',
			plChanges: 'Last changes',
			plNoChange: 'No change yet.',
			plHistSeed: 'First start: activated {ids}',
			plHistApprove: '{id}: part in the harness approved',
			plHistWithdraw: '{id}: approval of its part in the harness withdrawn',
			plHistCopyAdd: '{id}: copy {key} added',
			plHistCopyRemove: '{id}: copy {key} removed (its folder is kept)',
			plHistMade: '{id}: made {how}',
			plHistOther: '{id}: {action}',
			plBy: 'by @{who}',
			plByItself: 'by itself',
			plOldPage: 'Plugins of the harness are also on your agent\'s Plugins page, Vertex tab.',
			plRestarted: 'The harness is back.',
			superagent: 'Superagent',
			superagentHint: 'DeepSeek\'s agent that answers @mentions in one GitHub repository with pull requests.',
			notifications: 'Notifications',
			notificationsHint: 'What the harness told you in the last 14 days, read or unread.',
			quiet: 'Quiet for a while',
			quietHint: 'Nothing is pushed to your devices for the time you choose. Everything still lands in Notifications and counts on the icon.',
			quietUntil: 'Quiet until {time}. Nothing is pushed to your devices. One summary comes when it is over.',
			quietHours1: '1 hour',
			quietHoursN: '{n} hours',
			quietResume: 'Resume now',
			quietFailed: 'This could not be changed. Try again in a moment.',
			browsers: 'Signed-in browsers',
			browsersHint: 'Where you are signed in, and signing one browser out.',
			myData: 'Download my data',
			myDataHint: 'One JSON file with what the harness keeps about you: account, usage, settings, bookmarks, drafts, missions, knowledge. No chats, no files, no secrets: the file says so itself.',
			myDataBusy: 'Preparing…',
			myDataFailed: 'The file could not be made. Try again in a minute.',
			myDataWait: 'You downloaded your data a moment ago. You can download it again in {n} seconds.',
			myDataWaitOne: 'You downloaded your data a moment ago. You can download it again in a second.',
			myDataLimit: 'Your data was downloaded several times in the last hour. You can download it again in {n} minutes.',
			myDataLimitOne: 'Your data was downloaded several times in the last hour. You can download it again in a minute.',
			myDataElsewhere: 'A file with your data is already being made, in another tab or browser. Wait until it is saved, then try again.',
			myDataInside: 'What is inside:',
			myDataColon: ': ',
			myDataComma: ', ',
			myDataAnd: ', ',
			myDataKind_account: 'Account',
			myDataKind_browsers: 'Signed-in browsers',
			myDataKind_usage: 'Days of usage',
			myDataKind_notifications: 'Notification devices',
			myDataKind_voice: 'Voice settings',
			myDataKind_outsideAgentKeys: 'Keys for outside agents (names only)',
			myDataKind_links: 'Read-only links',
			myDataKind_auditTrail: 'Lines of the audit trail',
			myDataKind_chats: 'Chats (titles, pins and tags)',
			myDataKind_bookmarks: 'Bookmarks',
			myDataKind_drafts: 'Drafts',
			myDataKind_missions: 'Missions',
			myDataKind_knowledge: 'Projects with knowledge',
			myDataUnread: 'could not be read now',
			myDataLateKind: 'not read in time',
			myDataLate: 'Not read in time: {list}. {why} Try again in a moment: the download still works.',
			myDataLateAll: 'The list waits {n} seconds at most.',
			myDataLateAsk: 'One question to your agent waits {n} seconds at most.',
			myDataLateAllFor: 'For {list}, the whole list waited its {n} seconds.',
			myDataLateAskFor: 'For {list}, one question to your agent waited its {n} seconds. ',
			myDataLeftOutPart: 'left out of the file: it is {size}, and one part can be {limit} at most',
			myDataLeftOutFile: 'left out of the file: it is {size}, and with it the file would pass {limit}, the most for the whole file',
			myDataAtLeast: 'at least {size}',
			myDataJustOver: 'a little over {size}',
			myDataSizeLater: 'size counted when the file is made',
			myDataLater: 'Counted when the file is made (your agent is not running now): {list}.',
			myDataTotal: 'Total: {size}.',
			myDataTotalAtLeast: 'Total: at least {size}.',
			myDataLeft: 'You can download it {n} more times this hour ({max} at most).',
			myDataLeftOne: 'You can download it once more this hour ({max} at most).',
			myDataLeftNone: 'No download is left this hour ({max} at most). The next one in {n} minutes.',
			myDataLeftNoneOne: 'No download is left this hour ({max} at most). The next one in a minute.',
			myDataSummaryFailed: 'What is inside could not be counted now. The download still works.',
			signOut: 'Sign out',
			signOutHint: 'Signs this browser out. Your agent keeps running.',
			loading: 'Loading…',
			failed: 'Could not read your account.',
			openSettings: 'Settings',
		};
		const zh = {
			nav: '账户',
			title: '账户',
			intro: '你已通过 GitHub 登录。会话、仓库和工作区都属于此账户，git 以你的身份克隆和推送。',
			admin: '管理员',
			member: '成员',
			people: '成员管理',
			peopleHint: '允许、提升或移除可以登录的人。',
			status: '状态',
			statusHint: '服务、模型线路、磁盘用量和最近的错误。',
			plugins: '插件',
			pluginsHint: '安装、更新或关闭 harness 插件。',
			pluginsTab: 'Vertex',
			plIntro: '此 harness 的插件，对所有人生效。更改在 harness 重启后生效：正在进行的回答会先完成，然后每个 Agent 带着插件重新启动。停用会保留插件的数据。',
			plCatalog: '目录：{repo}，版本 {tag}',
			plCatalogAt: '目录：{repo}，版本 {tag}（{time}）',
			plNoCatalog: '尚未设置目录（VERTEX_PLUGINS_REPO）。',
			plCatalogError: '无法读取目录：{why}',
			plLoading: '加载中…',
			plLoadFailed: '无法读取插件：{why}',
			plActive: '已启用',
			plAvailable: '可用',
			plNone: '目录中没有插件。',
			plRestartNeeded: '部分更改需要重启 harness 后生效。',
			plRestartNow: '立即重启',
			plRestarting: '正在重启… harness 恢复后此页面会自动回来。',
			plRestartTitle: '现在重启 harness？',
			plRestartBody: '正在进行的回答会先完成，所有人会自动重新连接。',
			plSwitch: '为所有人启用 {name}',
			plUpdate: '更新到 {version}',
			plUpdateTag: '可更新 {version}',
			plAfterRestart: '重启后生效',
			plNotDownloaded: '尚未下载',
			plInImage: '内置于镜像',
			plRunningUntil: '运行至重启',
			plNative: '原生',
			plLinked: '链接',
			plKept: '本地保留：{version}',
			plActivatedBy: '由 @{who} 启用',
			plUpdatedItself: '自动更新',
			plOn: '{who}，{time}',
			plDetails: '打开 {name}',
			plDone: '完成。重启 harness 后生效。',
			plSaving: '保存中…',
			plDownloading: '正在下载并检查插件…',
			plDeactivating: '正在停用…',
			plDeactivateTitle: '停用 {name}？',
			plDeactivateBody: '下次重启后对所有人停止。其数据（图片、声音、运行记录、设置）会保留：再次启用时一切如旧。',
			plDeactivate: '停用',
			plActivate: '启用',
			plActivateKept: '启用 {version}（本地保留）',
			plCancel: '取消',
			plClose: '关闭',
			plDelivery: '如何到达每个 Agent',
			plNativeText: '原生：每个 Agent 在下次启动时从此 harness 自己的注册表安装它，就像安装其他插件一样。在自己的“已安装”中移除它的人会保持移除。',
			plNativeEnv: '原生：每个 Agent 从 harness 注册表安装它（由 VERTEX_NATIVE_PLUGINS 设置）。',
			plLinkedText: '链接：harness 将它链接到每个 Agent，所有人相同。',
			plMakeNative: '改为原生',
			plLinkAgain: '重新链接',
			plNativeTitle: '将 {name} 改为原生？',
			plNativeBody: '每个人的 Agent 下次启动时会从 harness 注册表安装它，取代链接。之后每个人可以自行移除。',
			plLinkTitle: '重新链接 {name}？',
			plLinkBody: '每个人的 Agent 下次启动时会删除已安装的副本并改用链接，包括曾经移除它的人。',
			plNativeDone: '完成。在每个人的 Agent 下次启动时生效。',
			plGate: '它在 harness 中的部分',
			plAsks: '声明要求 harness 做的事',
			plAsksBlock: '声明要求 harness 做的事（区块 {hash}）',
			plApprovedBy: '由 @{who} 批准',
			plApprove: '批准它在 harness 中的部分',
			plWithdraw: '撤回批准',
			plApproveTitle: '批准 {name} 在 harness 中的部分？',
			plApproveNow: '立即生效。',
			plApproveLater: '从 harness 下次重启起生效；在此之前运行插件自己的代码。',
			plWithdrawTitle: '撤回对 {name} 部分的批准？',
			plWithdrawNow: '它在 harness 中的部分立即关闭。',
			plWithdrawLater: '在 harness 下次重启时生效。',
			plChanges: '最近更改',
			plNoChange: '暂无更改。',
			plHistSeed: '首次启动：启用了 {ids}',
			plHistApprove: '{id}：已批准它在 harness 中的部分',
			plHistWithdraw: '{id}：已撤回对它在 harness 中部分的批准',
			plHistCopyAdd: '{id}：已添加副本 {key}',
			plHistCopyRemove: '{id}：已移除副本 {key}（文件夹保留）',
			plHistMade: '{id}：改为 {how}',
			plHistOther: '{id}：{action}',
			plBy: '由 @{who}',
			plByItself: '自动',
			plOldPage: 'harness 的插件也在你的 Agent 的“插件”页面的 Vertex 标签中。',
			plRestarted: 'harness 已恢复。',
			superagent: 'Superagent',
			superagentHint: 'DeepSeek 的智能体：在一个 GitHub 仓库里响应 @ 提及并提交 PR。',
			notifications: '通知',
			notificationsHint: '最近 14 天内系统发给你的通知，含已读和未读。',
			quiet: '暂时静音',
			quietHint: '在你选择的时间内不向设备推送。所有通知仍会进入通知列表，并计入图标上的数字。',
			quietUntil: '静音至 {time}。期间不向设备推送，结束后会发送一条汇总。',
			quietHours1: '1 小时',
			quietHoursN: '{n} 小时',
			quietResume: '立即恢复',
			quietFailed: '无法更改，请稍后再试。',
			browsers: '已登录的浏览器',
			browsersHint: '查看你在哪些浏览器登录，并可退出其中一个。',
			myData: '下载我的数据',
			myDataHint: '一个 JSON 文件，包含系统保存的关于你的内容：账户、用量、设置、书签、草稿、任务、知识。不含对话、文件和密钥，文件开头有说明。',
			myDataBusy: '准备中…',
			myDataFailed: '无法生成文件，请稍后再试。',
			myDataWait: '你刚刚下载过数据，{n} 秒后可以再次下载。',
			myDataWaitOne: '你刚刚下载过数据，1 秒后可以再次下载。',
			myDataLimit: '过去一小时内你的数据已被下载多次，{n} 分钟后可以再次下载。',
			myDataLimitOne: '过去一小时内你的数据已被下载多次，1 分钟后可以再次下载。',
			myDataElsewhere: '另一个标签页或浏览器正在生成你的数据文件，请等它保存后再试。',
			myDataInside: '文件内容：',
			myDataColon: '：',
			myDataComma: '，',
			myDataAnd: '、',
			myDataKind_account: '账户',
			myDataKind_browsers: '已登录的浏览器',
			myDataKind_usage: '用量天数',
			myDataKind_notifications: '通知设备',
			myDataKind_voice: '语音设置',
			myDataKind_outsideAgentKeys: '外部 Agent 密钥（仅名称）',
			myDataKind_links: '只读链接',
			myDataKind_auditTrail: '审计记录行数',
			myDataKind_chats: '对话（标题、置顶和标签）',
			myDataKind_bookmarks: '书签',
			myDataKind_drafts: '草稿',
			myDataKind_missions: '任务',
			myDataKind_knowledge: '带知识的项目',
			myDataUnread: '暂时无法读取',
			myDataLateKind: '未能及时读取',
			myDataLate: '未能及时读取：{list}。{why}请稍后再试，仍然可以下载。',
			myDataLateAll: '列表最多等待 {n} 秒。',
			myDataLateAsk: '向你的 Agent 提出的一个问题最多等待 {n} 秒。',
			myDataLateAllFor: '{list}：整个列表已等满 {n} 秒。',
			myDataLateAskFor: '{list}：向你的 Agent 提出的一个问题已等满 {n} 秒。',
			myDataLeftOutPart: '不在文件中：大小为 {size}，单个部分最多 {limit}',
			myDataLeftOutFile: '不在文件中：大小为 {size}，加上它整个文件会超过上限 {limit}',
			myDataAtLeast: '至少 {size}',
			myDataJustOver: '略大于 {size}',
			myDataSizeLater: '大小在生成文件时计算',
			myDataLater: '在生成文件时统计（你的 Agent 现在未运行）：{list}。',
			myDataTotal: '合计：{size}。',
			myDataTotalAtLeast: '合计：至少 {size}。',
			myDataLeft: '本小时内还可以下载 {n} 次（最多 {max} 次）。',
			myDataLeftOne: '本小时内还可以下载 1 次（最多 {max} 次）。',
			myDataLeftNone: '本小时内的下载次数已用完（最多 {max} 次），{n} 分钟后可以再次下载。',
			myDataLeftNoneOne: '本小时内的下载次数已用完（最多 {max} 次），1 分钟后可以再次下载。',
			myDataSummaryFailed: '暂时无法统计文件内容，仍然可以下载。',
			signOut: '退出登录',
			signOutHint: '仅退出此浏览器，Agent 会继续运行。',
			loading: '加载中…',
			failed: '无法读取账户信息。',
			openSettings: '设置',
		};
		const DICTIONARIES = [['en', en], ['zh', zh]];

		const css = {
			row: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, padding: '16px 0', borderTop: '1px solid var(--dsw-alias-border-default, rgba(127,127,127,.2))' },
			hint: { fontSize: 12, color: 'var(--dsw-alias-text-tertiary, #6b7280)', marginTop: 4 },
			btn: { height: 34, padding: '0 14px', borderRadius: 10, border: '1px solid var(--dsw-alias-border-default, rgba(127,127,127,.3))', background: 'var(--dsw-alias-bg-secondary, transparent)', color: 'inherit', font: 'inherit', fontSize: 14, cursor: 'pointer', whiteSpace: 'nowrap' },
			chip: { fontSize: 12, padding: '2px 8px', borderRadius: 999, marginLeft: 8, background: 'rgba(77,107,254,.12)', color: '#4d6bfe' },
		};

		function avatarUrl(url) {
			return url ? url + (url.includes('?') ? '&' : '?') + 's=96' : null;
		}

		// "Download my data" (gate/mydata.mjs): the gate makes the file, the page saves it under the name the gate gives.
		async function downloadMyData() {
			// The person's own time zone: each time in the file is then written in it too, beside the UTC one.
			let zone = '';
			try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { /* the file keeps UTC alone */ }
			const r = await fetch('/__harness/api/my-data', { headers: { 'x-harness': '1', ...(zone ? { 'x-time-zone': zone } : {}) } });
			if (r.status === 429) {
				// One file at a time, a short wait between two, and a few per hour: the gate says which, and for how long.
				const j = await r.json().catch(() => ({}));
				const wait = Math.max(1, Math.ceil(Number(j.wait) || Number(r.headers.get('retry-after')) || 60));
				throw Object.assign(new Error('429'), { refused: j.reason === 'busy' ? 'busy' : j.reason === 'limit' ? 'limit' : 'wait', wait });
			}
			if (!r.ok) throw new Error(String(r.status));
			const name = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') || '')?.[1] || 'vertex-harness-my-data.json';
			const url = URL.createObjectURL(await r.blob());
			const link = document.createElement('a');
			link.href = url; link.download = name; link.style.display = 'none';
			document.body.append(link); link.click(); link.remove();
			setTimeout(() => URL.revokeObjectURL(url), 10000);
			return name;
		}

		// What the file would hold, before it is made (gate/mydata.mjs, `summary`): counts and sizes, no file.
		async function readMyDataSummary() {
			let zone = '';
			try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { /* sizes of the UTC file */ }
			const r = await fetch('/__harness/api/my-data/summary', { headers: { 'x-harness': '1', ...(zone ? { 'x-time-zone': zone } : {}) } });
			if (!r.ok) throw new Error(String(r.status));
			const j = await r.json();
			if (!j || !Array.isArray(j.kinds)) throw new Error('no summary');
			return j;
		}
		const sizeWords = (bytes) => {
			const units = ['B', 'KB', 'MB', 'GB'];
			let n = Math.max(0, Number(bytes) || 0), i = 0;
			while (n >= 1024 && i < units.length - 1) { n /= 1024; i += 1; }
			return (n >= 10 || i === 0 ? Math.round(n) : n.toFixed(1)) + ' ' + units[i];
		};
		function MyDataSummary({ t, summary }) {
			if (summary === 'failed') return h('div', { style: css.hint, 'data-my-data-summary': 'failed' }, t('myDataSummaryFailed'));
			if (!summary) return null;
			const name = (kind) => { const key = 'myDataKind_' + kind.name, words = t(key); return words === key ? String(kind.name) : words; };
			const counted = summary.kinds.filter((kind) => kind && kind.state !== 'later'), later = summary.kinds.filter((kind) => kind && kind.state === 'later');
			// The size of a kind that is left out: a lower bound is said as one, and a size just over the limit of one
			// part, which rounds to the same figure as the limit, as "a little over" it.
			const leftSize = (kind) => kind.exact === false ? t('myDataAtLeast').replace('{size}', sizeWords(kind.bytes)) : kind.why !== 'file' && kind.bytes > kind.limit && sizeWords(kind.bytes) === sizeWords(kind.limit) ? t('myDataJustOver').replace('{size}', sizeWords(kind.limit)) : sizeWords(kind.bytes);
			const line = (kind) => {
				if (kind.state === 'unread') return name(kind) + t('myDataColon') + t(kind.why === 'time' ? 'myDataLateKind' : 'myDataUnread');
				// Too large for the file (gate/mydata.mjs, `leftOut`): said with its size and the limit, and not in the total.
				if (kind.state === 'left') return name(kind) + t('myDataColon') + (Number.isFinite(kind.count) ? kind.count + t('myDataComma') : '') + t(kind.why === 'file' ? 'myDataLeftOutFile' : 'myDataLeftOutPart').replace('{size}', leftSize(kind)).replace('{limit}', sizeWords(kind.limit));
				const size = kind.bytes === null || kind.bytes === undefined ? t('myDataSizeLater') : kind.exact ? sizeWords(kind.bytes) : t('myDataAtLeast').replace('{size}', sizeWords(kind.bytes));
				return name(kind) + t('myDataColon') + (Number.isFinite(kind.count) ? kind.count + t('myDataComma') : '') + size;
			};
			// The kinds the list could not read in time (gate/mydata.mjs, `SUMMARY_TIMEOUT_MS`), named in one sentence.
			const late = counted.filter((kind) => kind.state === 'unread' && kind.why === 'time');
			const wholeMs = Number.isFinite(summary.timeoutMs) && summary.timeoutMs >= 1000 ? summary.timeoutMs : 10000;
			// The bound that applied to each (`waitMs`): the time of one question to the agent, or the time of the whole list.
			// One sentence when one bound applied to all of them, one per bound (with the names, the question first) when both did.
			const waitOf = (kind) => (Number.isFinite(kind.waitMs) && kind.waitMs >= 1000 && kind.waitMs < wholeMs ? kind.waitMs : wholeMs);
			const waits = [...new Set(late.map(waitOf))].sort((a, b) => a - b);
			const names = (list) => list.map(name).join(t('myDataAnd'));
			const lateWhy = waits.map((ms) => t('myDataLate' + (ms < wholeMs ? 'Ask' : 'All') + (waits.length > 1 ? 'For' : '')).replace('{list}', names(late.filter((kind) => waitOf(kind) === ms))).replace('{n}', String(Math.round(ms / 1000)))).join('');
			const total = summary.total || {}, limit = summary.limit || null;
			const minutes = limit ? Math.max(1, Math.ceil((Number(limit.wait) || 0) / 60)) : 0;
			const left = !limit || !Number.isFinite(limit.left) ? null : (limit.left <= 0 ? (minutes === 1 ? t('myDataLeftNoneOne') : t('myDataLeftNone').replace('{n}', String(minutes))) : limit.left === 1 ? t('myDataLeftOne') : t('myDataLeft').replace('{n}', String(limit.left))).replace('{max}', String(limit.perHour));
			return h('div', { style: css.hint, 'data-my-data-summary': '' },
				h('div', null, t('myDataInside')),
				h('ul', { style: { margin: '2px 0', paddingLeft: 18 } }, counted.map((kind) => h('li', { key: kind.name, 'data-kind': kind.name, 'data-state': kind.state }, line(kind)))),
				late.length > 0 && h('div', { 'data-my-data-late': '' }, t('myDataLate').replace('{list}', names(late)).replace('{why}', lateWhy)),
				later.length > 0 && h('div', { 'data-my-data-later': '' }, t('myDataLater').replace('{list}', later.map(name).join(t('myDataAnd')))),
				h('div', { 'data-my-data-total': '' }, (total.exact ? t('myDataTotal') : t('myDataTotalAtLeast')).replace('{size}', sizeWords(total.bytes))),
				left && h('div', { 'data-my-data-left': '' }, left));
		}

		// Sign out also takes this browser off the person's push devices: the form carries the address
		// of its subscription, the gate removes that device, and the browser drops the subscription and
		// what it still shows. Their other devices keep theirs. Sign-out never waits long for it.
		async function forgetPush(form) {
			if (!('serviceWorker' in navigator) || typeof navigator.serviceWorker.getRegistrations !== 'function') return;
			for (const registration of await navigator.serviceWorker.getRegistrations()) {
				try { for (const shown of await registration.getNotifications()) shown.close(); } catch { /* nothing shown */ }
				const subscription = registration.pushManager ? await registration.pushManager.getSubscription().catch(() => null) : null;
				if (!subscription || !subscription.endpoint) continue;
				const field = document.createElement('input');
				field.type = 'hidden'; field.name = 'endpoint'; field.value = subscription.endpoint;
				form.appendChild(field);
				await subscription.unsubscribe().catch(() => {});
			}
		}
		function signOut(event) {
			const form = event.currentTarget;
			event.preventDefault();
			if (form.dataset.leaving) return;
			form.dataset.leaving = '1';
			const go = () => form.submit();
			Promise.race([forgetPush(form), new Promise((resolve) => setTimeout(resolve, 2500))]).then(go, go);
		}

		function MyDataRow({ t }) {
			const [state, setState] = React.useState('idle');
			// Why the gate refused (429), in the person's language; null for any other failure.
			const [refused, setRefused] = React.useState(null);
			// What is inside, read when the row shows and again after each download: null until it is known.
			// The button never waits for it: the gate may take seconds to count what a slow agent keeps.
			// Only the answer to the last question is shown: an older one that comes late says what was.
			const [summary, setSummary] = React.useState(null);
			const alive = React.useRef(true);
			const asked = React.useRef(0);
			const count = () => { const mine = ++asked.current; return readMyDataSummary().then((s) => { if (alive.current && mine === asked.current) setSummary(s); }, () => { if (alive.current && mine === asked.current) setSummary((was) => was || 'failed'); }); };
			React.useEffect(() => { alive.current = true; count(); return () => { alive.current = false; }; }, []);
			const run = () => {
				if (state === 'busy') return;
				setState('busy');
				downloadMyData().finally(() => { count(); }).then(() => setState('idle'), (e) => {
					setRefused(e && e.refused ? (e.refused === 'busy' ? t('myDataElsewhere') : e.refused === 'limit' ? (e.wait <= 60 ? t('myDataLimitOne') : t('myDataLimit').replace('{n}', String(Math.ceil(e.wait / 60)))) : e.wait === 1 ? t('myDataWaitOne') : t('myDataWait').replace('{n}', String(e.wait))) : null);
					setState('failed');
				});
			};
			return h('div', { style: css.row, 'data-harness-my-data': '' },
				h('div', null, h('div', null, t('myData')), h('div', { style: css.hint }, t('myDataHint')),
					h(MyDataSummary, { t, summary }),
					state === 'failed' && h('div', { role: 'alert', 'data-refused': refused ? '' : undefined, style: { ...css.hint, color: 'var(--dsw-alias-text-danger, #dc2626)' } }, refused || t('myDataFailed'))),
				h('button', { type: 'button', style: css.btn, disabled: state === 'busy', onClick: run }, state === 'busy' ? t('myDataBusy') : t('myData')));
		}

		// The clock of a device may be wrong by more than a moment: the difference to the date of the gate's answer, in ms (0 when close).
		const skewOf = (told) => { const by = Date.parse(told || '') - Date.now(); return Math.abs(by) > 30000 ? by : 0; };

		// "Quiet for a while" (gate/notify.mjs): pushes are silenced for 1, 4 or 8 hours, never without an end.
		// `quiet` is `{until, hours}` as the gate gives it with the inbox; the row is drawn only when it does.
		function QuietRow({ t, quiet, onChange }) {
			const [state, setState] = React.useState('idle');
			// `quiet.skew`: how far the clock of this device is from the gate's (see `skewOf`); "until" is shown as this clock will say it.
			const until = quiet.until ? new Date(Date.parse(quiet.until) - (quiet.skew || 0)) : null;
			const [, tick] = React.useState(0);
			const on = Boolean(until) && !isNaN(until) && until > Date.now();
			// It ends by itself: the row says so when the time comes, with no reload.
			React.useEffect(() => {
				if (!on) return undefined;
				const timer = setTimeout(() => tick((n) => n + 1), Math.min(until - Date.now() + 500, 2147483647));
				return () => clearTimeout(timer);
			}, [quiet.until, on]);
			const ask = (hours) => {
				if (state === 'busy') return;
				setState('busy');
				fetch('/__harness/api/inbox', { method: 'POST', headers: { 'content-type': 'application/json', 'x-harness': '1' }, body: JSON.stringify({ action: 'quiet', hours }) })
					.then((r) => (r.ok ? r.json().then((j) => j.quiet && { ...j.quiet, skew: skewOf(r.headers.get('date')) }) : Promise.reject(new Error(String(r.status)))))
					.then((next) => { onChange(next); setState('idle'); }, () => setState('failed'));
			};
			let time = '';
			if (on) try { time = until.toLocaleTimeString(undefined, { timeStyle: 'short' }); } catch { time = until.toISOString().slice(11, 16) + ' UTC'; }
			return h('div', { style: css.row, 'data-harness-quiet': on ? 'on' : 'off' },
				h('div', null, h('div', null, t('quiet')), h('div', { style: css.hint, role: 'status' }, on ? t('quietUntil').replace('{time}', time) : t('quietHint')),
					state === 'failed' && h('div', { role: 'alert', style: { ...css.hint, color: 'var(--dsw-alias-text-danger, #dc2626)' } }, t('quietFailed'))),
				on
					? h('button', { type: 'button', style: css.btn, disabled: state === 'busy', onClick: () => ask(0) }, t('quietResume'))
					: h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' } }, (Array.isArray(quiet.hours) ? quiet.hours : []).map((hours) =>
						h('button', { key: hours, type: 'button', style: css.btn, disabled: state === 'busy', onClick: () => ask(hours) }, hours === 1 ? t('quietHours1') : t('quietHoursN').replace('{n}', hours)))));
		}

		function AccountSection({ t }) {
			const [me, setMe] = React.useState(null);
			const [error, setError] = React.useState(false);
			// How many notifications are unread in the inbox (gate/inbox.mjs), shown on its button.
			const [unread, setUnread] = React.useState(0);
			const [quiet, setQuiet] = React.useState(null);
			React.useEffect(() => {
				let live = true;
				fetch('/__harness/api/inbox', { headers: { 'x-harness': '1' } })
					.then((r) => (r.ok ? r.json().then((j) => (j && typeof j.quiet === 'object' && j.quiet ? { ...j, quiet: { ...j.quiet, skew: skewOf(r.headers.get('date')) } } : j)) : null))
					.then((j) => { if (!live || !j) return; setUnread(Number(j.unread) || 0); if (j.quiet && typeof j.quiet === 'object') setQuiet(j.quiet); }, () => {});
				fetch('/__harness/api/me', { headers: { 'x-harness': '1' } })
					.then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
					.then((j) => live && setMe(j), () => live && setError(true));
				return () => { live = false; };
			}, []);
			if (error) return h('div', { style: css.hint }, t('failed'));
			if (!me) return h('div', { style: css.hint }, t('loading'));
			const pic = avatarUrl(me.avatar);
			return h('div', null,
				h('div', { style: { fontSize: 13, color: 'var(--dsw-alias-text-secondary, #6b7280)', lineHeight: 1.5, marginBottom: 12 } }, t('intro')),
				h('div', { style: { ...css.row, justifyContent: 'flex-start' } },
					pic
						? h('img', { src: pic, alt: '', width: 44, height: 44, referrerPolicy: 'no-referrer', style: { borderRadius: '50%' } })
						: h('div', { style: { width: 44, height: 44, borderRadius: '50%', background: '#4d6bfe', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 600 } }, me.login[0].toUpperCase()),
					h('div', null,
						h('div', { style: { fontWeight: 500 } }, me.name || me.login, h('span', { style: css.chip }, t(me.role === 'admin' ? 'admin' : 'member'))),
						h('div', { style: css.hint }, '@' + me.login))),
				me.role === 'admin' && h('div', { style: css.row },
					h('div', null, h('div', null, t('people')), h('div', { style: css.hint }, t('peopleHint'))),
					h('button', { type: 'button', style: css.btn, onClick: () => { location.href = '/__harness/admin'; } }, t('people'))),
				me.role === 'admin' && h('div', { style: css.row },
					h('div', null, h('div', null, t('status')), h('div', { style: css.hint }, t('statusHint'))),
					h('button', { type: 'button', style: css.btn, onClick: () => { location.href = '/__harness/status'; } }, t('status'))),
				me.role === 'admin' && h('div', { style: css.row },
					h('div', null, h('div', null, t('plugins')), h('div', { style: css.hint }, t('pluginsHint'))),
					h('button', { type: 'button', style: css.btn, 'data-testid': 'account-plugins', onClick: () => { if (openVertexPlugins) openVertexPlugins(); else location.href = '/__harness/plugins'; } }, t('plugins'))),
				// Only where the Superagent plugin is installed: it gives its page among the links of /__harness/api/me.
				typeof me.links?.superagent === 'string' && me.links.superagent.startsWith('/__harness/') && h('div', { style: css.row },
					h('div', null, h('div', null, t('superagent')), h('div', { style: css.hint }, t('superagentHint'))),
					h('button', { type: 'button', style: css.btn, onClick: () => { location.href = me.links.superagent; } }, t('superagent'))),
				h('div', { style: css.row },
					h('div', null, h('div', null, t('notifications')), h('div', { style: css.hint }, t('notificationsHint'))),
					h('button', { type: 'button', style: css.btn, 'data-testid': 'account-inbox', onClick: () => { location.href = '/__harness/inbox'; } }, unread > 0 ? `${t('notifications')} (${unread})` : t('notifications'))),
				quiet && h(QuietRow, { t, quiet, onChange: (next) => next && setQuiet(next) }),
				h('div', { style: css.row },
					h('div', null, h('div', null, t('browsers')), h('div', { style: css.hint }, t('browsersHint'))),
					h('button', { type: 'button', style: css.btn, onClick: () => { location.href = '/__harness/browsers'; } }, t('browsers'))),
				h(MyDataRow, { t }),
				h('div', { style: css.row },
					h('div', null, h('div', null, t('signOut')), h('div', { style: css.hint }, t('signOutHint'))),
					h('form', { method: 'post', action: '/__harness/logout', style: { margin: 0 }, onSubmit: signOut },
						h('button', { type: 'submit', style: { ...css.btn, color: 'var(--dsw-alias-text-danger, #dc2626)' } }, t('signOut')))));
		}

		// ---- The Vertex tab of dsh's Plugins page (`plugins.tab`, admins only) ----
		// The plugins of the harness itself (gate/plugin-store.mjs, /__harness/api/plugins): activate,
		// deactivate and update for everyone, linked or native, the approval of a declared part in the
		// gate, and the restart that applies them. The rows follow dsh's own Installed list (icon, title,
		// tags, one line, a switch); a row opens the plugin's page inside the tab (the owner's openPage).
		const PLUGINS_API = '/__harness/api/plugins';
		const PLUGINS_TAB = 'vertex';
		async function pluginsApi(body) {
			const r = await fetch(PLUGINS_API, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-harness': '1' }, body: body ? JSON.stringify(body) : undefined });
			const j = await r.json().catch(() => ({}));
			if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
			return j;
		}
		const fill = (text, values) => String(text).replace(/\{(\w+)\}/g, (all, k) => (values && values[k] !== undefined ? String(values[k]) : all));
		const whenText = (at) => { const d = new Date(at || NaN); return isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
		// dsh's primitives when the host lends them; plain elements otherwise.
		let ui = {};
		try { ui = require('@deepseek-ai/dsh-client-ui-primitives') || {}; } catch { /* plain elements below */ }

		const PL_STYLE = `
.vx-pl{display:flex;flex-direction:column;gap:24px}
.vx-pl-intro{margin:0;font-size:13px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.vx-pl-note{margin:0;font-size:13px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.vx-pl-note[hidden]{display:none}
.vx-pl-note[data-bad]{color:var(--dsw-alias-text-danger,#dc2626)}
.vx-pl-group{display:flex;flex-direction:column;gap:8px}
.vx-pl-title{margin:0;font-size:14px;line-height:22px;font-weight:500}
.vx-pl-cards{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:2px}
.vx-pl-card{position:relative;min-width:0;margin:0 -8px;border-radius:var(--dsw-radius-xl,12px)}
.vx-pl-card:active{background:var(--dsw-alias-interactive-bg-active)}
@media (hover:hover){.vx-pl-card:hover{background:var(--dsw-alias-interactive-bg-hover)}}
.vx-pl-head{display:flex;align-items:center;gap:14px;padding:8px}
.vx-pl-icon{display:inline-flex;flex:none;align-items:center;justify-content:center;width:48px;height:48px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-lg,10px);color:var(--dsw-alias-label-secondary);overflow:hidden}
.vx-pl-icon img{width:28px;height:28px;display:block}
.vx-pl-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
.vx-pl-row{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}
.vx-pl-open{max-width:100%;padding:0;border:0;background:transparent;color:inherit;font:inherit;font-size:14px;line-height:20px;font-weight:500;text-align:left;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.vx-pl-open::after{content:'';position:absolute;inset:0;border-radius:var(--dsw-radius-xl,12px)}
.vx-pl-open:focus-visible{outline:none}
.vx-pl-open:focus-visible::after{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4d6bfe));outline-offset:2px}
.vx-pl-desc{font-size:13px;line-height:18px;color:var(--dsw-alias-label-tertiary);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:1;overflow:hidden}
.vx-pl-end{position:relative;z-index:1;display:inline-flex;flex:none;align-items:center;gap:8px}
.vx-pl-banner{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-xl,12px);font-size:13px;line-height:18px}
.vx-pl-page{display:flex;flex-direction:column;gap:24px}
.vx-pl-page-head{display:flex;align-items:center;gap:14px}
.vx-pl-page-head h2{margin:0;font-size:20px;line-height:28px;font-weight:600}
.vx-pl-text{margin:0;font-size:14px;line-height:22px}
.vx-pl-muted{color:var(--dsw-alias-label-tertiary)}
.vx-pl-box{display:flex;flex-direction:column;gap:8px;padding:12px 16px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-xl,12px);font-size:13px;line-height:20px}
.vx-pl-box ul{margin:0;padding-left:18px}
.vx-pl-box[data-bad]{color:var(--dsw-alias-text-danger,#dc2626)}
.vx-pl-actions{display:flex;flex-wrap:wrap;gap:8px}
.vx-pl-hist{margin:0;padding:0;list-style:none;font-size:13px;line-height:18px}
.vx-pl-hist li{display:flex;gap:16px;padding:8px 0;border-top:.5px solid var(--dsw-alias-border-l3)}
.vx-pl-hist time{width:130px;flex:none;color:var(--dsw-alias-label-tertiary)}
.vx-pl-btn{height:28px;padding:0 12px;border-radius:8px;border:.5px solid var(--dsw-alias-border-l3);background:transparent;color:inherit;font:inherit;font-size:13px;cursor:pointer;white-space:nowrap}
.vx-pl-btn[data-primary]{background:var(--dsw-alias-button-primary-bg,#111);color:var(--dsw-alias-button-primary-label,#fff);border-color:transparent}
.vx-pl-btn:disabled{opacity:.5;cursor:default}
.vx-pl-sw{width:36px;height:20px;border-radius:999px;border:0;background:var(--dsw-alias-fill-tertiary,#ccc);position:relative;cursor:pointer}
.vx-pl-sw[aria-checked=true]{background:var(--dsw-alias-label-primary,#111)}
.vx-pl-sw::after{content:'';position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;transition:left .15s}
.vx-pl-sw[aria-checked=true]::after{left:18px}
.vx-pl-modal{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.3)}
.vx-pl-modal>div{max-width:440px;margin:16px;padding:20px;border-radius:16px;background:var(--dsw-alias-bg-l1,#fff);display:flex;flex-direction:column;gap:12px}
`;
		let styled = false;
		const useStyle = () => React.useEffect(() => {
			if (styled || typeof document === 'undefined') return;
			styled = true;
			const style = document.createElement('style');
			style.setAttribute('data-vx-plugins-tab', '');
			style.textContent = PL_STYLE;
			document.head.append(style);
		}, []);

		function Btn({ primary, children, ...rest }) {
			if (ui.Button) return h(ui.Button, { variant: primary ? 'primary' : 'outline', size: 'sm', ...rest }, children);
			return h('button', { type: 'button', className: 'vx-pl-btn', 'data-primary': primary ? '' : undefined, ...rest }, children);
		}
		function Toggle({ checked, onChange, label, disabled }) {
			if (ui.Switch) return h(ui.Switch, { checked, onChange, label, disabled });
			return h('button', { type: 'button', role: 'switch', 'aria-checked': checked, 'aria-label': label, disabled, className: 'vx-pl-sw', onClick: () => onChange(!checked) });
		}
		function Chip({ tone, children }) {
			if (ui.Tag) return h(ui.Tag, { tone }, children);
			return h('span', { style: { fontSize: 12, lineHeight: '16px', padding: '1px 6px', borderRadius: 6, border: '.5px solid var(--dsw-alias-border-l3)', color: 'var(--dsw-alias-label-tertiary)' } }, children);
		}
		const PUZZLE = 'M10 3a2 2 0 0 1 4 0v1h3a1 1 0 0 1 1 1v3h1a2 2 0 0 1 0 4h-1v3a1 1 0 0 1-1 1h-3v-1a2 2 0 0 0-4 0v1H7a1 1 0 0 1-1-1v-3h1a2 2 0 0 0 0-4H6V5a1 1 0 0 1 1-1h3V3z';
		function PluginIcon({ icon }) {
			return h('span', { className: 'vx-pl-icon', 'aria-hidden': true },
				icon ? h('img', { src: icon, alt: '' }) : h('svg', { width: 24, height: 24, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinejoin: 'round' }, h('path', { d: PUZZLE })));
		}
		// A confirmation in dsh's own dialog; the browser's when the host lends none.
		function Confirm({ ask, t, onDone }) {
			if (!ask) return null;
			const footer = [h(Btn, { key: 'no', onClick: () => onDone(false) }, t('plCancel')), h(Btn, { key: 'yes', primary: true, 'data-confirm': '', onClick: () => onDone(true) }, ask.confirm)];
			const body = [h('p', { key: 'b', className: 'vx-pl-text' }, ask.body), ...(ask.list || []).length ? [h('ul', { key: 'l', className: 'vx-pl-text' }, ask.list.map((a, i) => h('li', { key: i }, a)))] : []];
			if (ui.Modal) return h(ui.Modal, { open: true, onClose: () => onDone(false), title: ask.title, closeLabel: t('plClose'), footer }, body);
			return h('div', { className: 'vx-pl-modal', role: 'dialog', 'aria-modal': true, 'aria-label': ask.title },
				h('div', null, h('strong', null, ask.title), ...body, h('div', { className: 'vx-pl-actions', style: { justifyContent: 'flex-end' } }, ...footer)));
		}

		function stateTags(p, t) {
			const tags = [];
			if (p.active) tags.push(h(Chip, { key: 'v', tone: 'outline' }, p.active));
			else if (p.running === 'image') tags.push(h(Chip, { key: 'v', tone: 'outline' }, t('plInImage')));
			if (p.active && !p.installed) tags.push(h(Chip, { key: 'd', tone: 'danger' }, t('plNotDownloaded')));
			else if (p.restart) tags.push(h(Chip, { key: 'r', tone: 'warning' }, p.active ? t('plAfterRestart') : p.running ? t('plRunningUntil') : t('plAfterRestart')));
			if (p.update) tags.push(h(Chip, { key: 'u', tone: 'info' }, fill(t('plUpdateTag'), { version: p.available })));
			if (p.native === 'native') tags.push(h(Chip, { key: 'n', tone: 'neutral' }, t('plNative')));
			if (p.gate && (p.gate.state === 'pending' || p.gate.canApprove)) tags.push(h(Chip, { key: 'g', tone: 'warning' }, t('plApprove')));
			return tags;
		}
		const isOn = (p) => Boolean(p.active) || (p.builtin && p.running === 'image');

		function historyLine(c, t) {
			const by = c.by === 'auto' ? t('plByItself') : c.by ? fill(t('plBy'), { who: c.by }) : '';
			let text;
			if (c.action === 'seed') text = fill(t('plHistSeed'), { ids: (c.ids || []).join(', ') });
			else if (c.action === 'approve-gate') text = fill(t('plHistApprove'), c) + (c.hash ? ' (' + c.hash + ')' : '');
			else if (c.action === 'withdraw-gate') text = fill(t('plHistWithdraw'), c);
			else if (c.action === 'add-copy') text = fill(t('plHistCopyAdd'), c);
			else if (c.action === 'remove-copy') text = fill(t('plHistCopyRemove'), c);
			else if (c.action === 'native' || c.action === 'linked') text = fill(t('plHistMade'), { id: c.id, how: c.action === 'native' ? t('plNative') : t('plLinked') });
			else text = fill(t('plHistOther'), { id: c.id, action: c.action + (c.version ? ' ' + c.version : '') });
			return by ? text + ' ' + by : text;
		}
		function History({ items, t }) {
			return h('section', { className: 'vx-pl-group', 'data-plugins-history': '' },
				h('h3', { className: 'vx-pl-title' }, t('plChanges')),
				items.length
					? h('ul', { className: 'vx-pl-hist' }, items.map((c, i) => h('li', { key: i }, h('time', null, whenText(c.at)), h('span', { style: { flex: 1, minWidth: 0, overflowWrap: 'anywhere' } }, historyLine(c, t)))))
					: h('p', { className: 'vx-pl-intro' }, t('plNoChange')));
		}

		function PluginsTab({ t, page, openPage, closePage }) {
			useStyle();
			const [out, setOut] = React.useState(null);
			const [failed, setFailed] = React.useState('');
			const [note, setNote] = React.useState(null);
			const [busy, setBusy] = React.useState(null);
			const [ask, setAsk] = React.useState(null);
			const [restarting, setRestarting] = React.useState(false);
			const live = React.useRef(true);
			React.useEffect(() => () => { live.current = false; }, []);
			const load = React.useCallback(() => pluginsApi().then((j) => { if (live.current) { setOut(j); setFailed(''); } }, (e) => { if (live.current) setFailed(e.message); }), []);
			React.useEffect(() => { load(); }, [load]);
			const confirmThen = (next, run) => setAsk({ ...next, run });
			const act = async (body, { saying, done, key }) => {
				setBusy(key || body.id || body.action);
				setNote({ text: saying });
				try {
					const j = await pluginsApi(body);
					if (!live.current) return;
					setOut(j);
					const bad = (j.registryProblems || []).join(' ');
					setNote(bad ? { text: bad, bad: true } : { text: typeof done === 'function' ? done(j) : done });
				} catch (e) { if (live.current) setNote({ text: e.message, bad: true }); }
				if (live.current) setBusy(null);
			};
			const activate = (p) => act({ action: 'activate', id: p.id }, { saying: t('plDownloading'), done: t('plDone') });
			const update = (p) => act({ action: 'update', id: p.id }, { saying: t('plDownloading'), done: t('plDone') });
			const deactivate = (p) => confirmThen({ title: fill(t('plDeactivateTitle'), p), body: t('plDeactivateBody'), confirm: t('plDeactivate') },
				() => act({ action: 'deactivate', id: p.id }, { saying: t('plDeactivating'), done: t('plDone') }));
			const native = (p, on) => confirmThen({ title: fill(t(on ? 'plNativeTitle' : 'plLinkTitle'), p), body: t(on ? 'plNativeBody' : 'plLinkBody'), confirm: t(on ? 'plMakeNative' : 'plLinkAgain') },
				() => act({ action: 'native', id: p.id, native: on }, { saying: t('plSaving'), done: t('plNativeDone') }));
			const approve = (p) => confirmThen({ title: fill(t('plApproveTitle'), p), body: t(p.gate.running === 'code' ? 'plApproveLater' : 'plApproveNow'), list: p.gate.asks, confirm: t('plApprove') },
				() => act({ action: 'approve-gate', id: p.id, hash: p.gate.hash }, { saying: t('plSaving'), done: (j) => j.gateChange?.message || t('plDone') }));
			const withdraw = (p) => confirmThen({ title: fill(t('plWithdrawTitle'), p), body: t(p.gate.running === 'declared' ? 'plWithdrawNow' : 'plWithdrawLater'), confirm: t('plWithdraw') },
				() => act({ action: 'withdraw-gate', id: p.id }, { saying: t('plSaving'), done: (j) => j.gateChange?.message || t('plDone') }));
			const restart = () => confirmThen({ title: t('plRestartTitle'), body: t('plRestartBody'), confirm: t('plRestartNow') }, async () => {
				setBusy('restart');
				try { await pluginsApi({ action: 'restart' }); } catch (e) { setNote({ text: e.message, bad: true }); setBusy(null); return; }
				setRestarting(true);
				setNote({ text: t('plRestarting') });
				// The harness is back when its API answers again; dsh reconnects the page by itself.
				const back = () => { if (!live.current) return; pluginsApi().then((j) => { if (!live.current) return; setOut(j); setRestarting(false); setBusy(null); setNote({ text: t('plRestarted') }); }, () => setTimeout(back, 3000)); };
				setTimeout(back, 5000);
			});
			const toggle = (p, on) => (on ? (p.available || p.kept ? activate(p) : null) : deactivate(p));
			const dialog = h(Confirm, { ask, t, onDone: (yes) => { const run = ask && ask.run; setAsk(null); if (yes && run) run(); } });
			// Empty, the line takes no room; it stays in the page so a screen reader hears each new sentence.
			const noteLine = h('p', { className: 'vx-pl-note', role: 'status', 'data-bad': note?.bad ? '' : undefined, 'data-plugins-note': '', hidden: !note?.text }, note?.text || '');

			if (!out) return h('div', { className: 'vx-pl', 'data-vertex-plugins': '' }, h('p', { className: 'vx-pl-intro', role: failed ? 'alert' : 'status' }, failed ? fill(t('plLoadFailed'), { why: failed }) : t('plLoading')));
			const disabled = busy !== null || restarting;
			const banner = out.restartNeeded && h('div', { className: 'vx-pl-banner', 'data-plugins-restart': '' },
				h('span', null, t('plRestartNeeded')), h(Btn, { primary: true, disabled, onClick: restart }, t('plRestartNow')));

			const current = page ? out.plugins.find((p) => p.id === page) : null;
			if (current) {
				const p = current;
				const gate = p.gate && p.gate.state !== 'code' ? p.gate : null;
				const calm = gate && (gate.state === 'active' || gate.state === 'offered' || gate.state === 'pending');
				const mine = (out.history || []).filter((c) => c.id === p.id || (c.ids || []).includes(p.id));
				const by = p.activeBy ? (p.activeBy === 'auto' ? t('plUpdatedItself') : fill(t('plActivatedBy'), { who: p.activeBy })) + (p.activeAt ? ', ' + whenText(p.activeAt) : '') : '';
				return h('div', { className: 'vx-pl-page', 'data-vertex-plugin': p.id },
					h('div', { className: 'vx-pl-page-head' }, h(PluginIcon, { icon: p.icon }),
						h('div', { className: 'vx-pl-main' }, h('h2', null, p.name), h('div', { className: 'vx-pl-row' }, ...stateTags(p, t))),
						h('div', { className: 'vx-pl-end' },
							p.update && h(Btn, { disabled, onClick: () => update(p) }, fill(t('plUpdate'), { version: p.available })),
							(isOn(p) || p.available || p.kept) && !(p.builtin && !p.active) && h(Toggle, { checked: isOn(p), disabled, label: fill(t('plSwitch'), p), onChange: (on) => toggle(p, on) }))),
					banner, noteLine,
					p.description && h('p', { className: 'vx-pl-text' }, p.description),
					(by || (!p.active && p.kept)) && h('p', { className: 'vx-pl-text vx-pl-muted' }, by || fill(t('plKept'), { version: p.kept })),
					(p.nativeEligible || p.native === 'native') && h('section', { className: 'vx-pl-group', 'data-delivery': p.native },
						h('h3', { className: 'vx-pl-title' }, t('plDelivery')),
						h('p', { className: 'vx-pl-text vx-pl-muted' }, p.nativeBy === 'env' ? t('plNativeEnv') : p.native === 'native' ? t('plNativeText') : t('plLinkedText')),
						p.nativeEligible && p.nativeBy !== 'env' && h('div', { className: 'vx-pl-actions' }, h(Btn, { disabled, onClick: () => native(p, p.native !== 'native') }, t(p.native === 'native' ? 'plLinkAgain' : 'plMakeNative')))),
					gate && h('section', { className: 'vx-pl-group', 'data-gate': gate.state },
						h('h3', { className: 'vx-pl-title' }, t('plGate')),
						h('div', { className: 'vx-pl-box', 'data-bad': calm ? undefined : '' },
							h('div', { className: calm ? 'vx-pl-muted' : undefined }, gate.why),
							gate.asks.length > 0 && h('div', { className: 'vx-pl-muted' }, gate.hash ? fill(t('plAsksBlock'), { hash: gate.hash.slice(0, 12) }) : t('plAsks')),
							gate.asks.length > 0 && h('ul', { className: 'vx-pl-muted' }, gate.asks.map((a, i) => h('li', { key: i }, a))),
							gate.approvedBy && gate.state !== 'pending' && h('div', { className: 'vx-pl-muted' }, fill(t('plApprovedBy'), { who: gate.approvedBy }) + (gate.approvedAt ? ', ' + whenText(gate.approvedAt) : ''))),
						(gate.canApprove || gate.canWithdraw) && h('div', { className: 'vx-pl-actions' },
							gate.canApprove && h(Btn, { primary: true, disabled, onClick: () => approve(p) }, t('plApprove')),
							gate.canWithdraw && h(Btn, { disabled, onClick: () => withdraw(p) }, t('plWithdraw')))),
					h(History, { items: mine, t }),
					dialog);
			}

			const card = (p) => {
				const on = isOn(p);
				const line = p.description || (p.kept ? fill(t('plKept'), { version: p.kept }) : '');
				return h('li', { key: p.id, className: 'vx-pl-card', 'data-plugin': p.id, 'data-on': on ? '' : undefined },
					h('div', { className: 'vx-pl-head' },
						h(PluginIcon, { icon: p.icon }),
						h('div', { className: 'vx-pl-main' },
							h('div', { className: 'vx-pl-row' },
								h('button', { type: 'button', className: 'vx-pl-open', 'aria-label': fill(t('plDetails'), p), onClick: () => openPage(p.id) }, p.name),
								...stateTags(p, t)),
							line && h('div', { className: 'vx-pl-desc', title: line }, line)),
						h('div', { className: 'vx-pl-end' },
							p.update && h(Btn, { disabled, onClick: () => update(p) }, fill(t('plUpdate'), { version: p.available })),
							(on || p.available || p.kept) && !(p.builtin && !p.active) && h(Toggle, { checked: on, disabled, label: fill(t('plSwitch'), p), onChange: (next) => toggle(p, next) }))));
			};
			const active = out.plugins.filter(isOn), rest = out.plugins.filter((p) => !isOn(p));
			const source = out.repo
				? (out.release ? fill(t(out.release.publishedAt ? 'plCatalogAt' : 'plCatalog'), { repo: out.repo, tag: out.release.tag, time: whenText(out.release.publishedAt) }) : out.repo)
				: t('plNoCatalog');
			const problems = [...(out.catalogError ? [fill(t('plCatalogError'), { why: out.catalogError })] : []), ...(out.problems || [])];
			return h('div', { className: 'vx-pl', 'data-vertex-plugins': '' },
				h('div', { className: 'vx-pl-group' }, h('p', { className: 'vx-pl-intro' }, t('plIntro')), h('p', { className: 'vx-pl-intro', 'data-plugins-source': '' }, source),
					problems.length > 0 && h('p', { className: 'vx-pl-note', 'data-bad': '', role: 'alert' }, problems.join(' '))),
				banner, noteLine,
				!out.plugins.length && h('p', { className: 'vx-pl-intro' }, t('plNone')),
				active.length > 0 && h('section', { className: 'vx-pl-group', 'data-plugins-group': 'active' }, h('h3', { className: 'vx-pl-title' }, t('plActive')), h('ul', { className: 'vx-pl-cards' }, active.map(card))),
				rest.length > 0 && h('section', { className: 'vx-pl-group', 'data-plugins-group': 'available' }, h('h3', { className: 'vx-pl-title' }, t('plAvailable')), h('ul', { className: 'vx-pl-cards' }, rest.map(card))),
				h(History, { items: (out.history || []).slice(0, 10), t }),
				dialog);
		}

		// Opens dsh's Plugins page at the Vertex tab: the Account button, and an address that ends in
		// #vertex-plugins (where /__harness/plugins sends admins). The tab is a `role="tab"` of the page's
		// own tab list, whose id ends in the registration id.
		function openPluginsTab(layout) {
			try { layout?.selectPanel?.('plugins'); } catch { /* the panel opens from the sidebar all the same */ }
			let tries = 0;
			const pick = () => {
				const tab = typeof document !== 'undefined' && document.querySelector('[role="tab"][id$="-' + PLUGINS_TAB + '"]');
				if (tab) { if (tab.getAttribute('aria-selected') !== 'true') tab.click(); return; }
				if (++tries < 40) setTimeout(pick, 150);
			};
			pick();
		}

		// The sidebar-foot launcher, in place of dsh's "More" menu: your GitHub
		// photo and @login, one click to Settings (the shell passes openSettings).
		let meCache = null;
		/** Opens the Vertex tab of dsh's Plugins page once `apply` has the layout. */
		let openVertexPlugins = null;
		const loadMe = () => (meCache ??= fetch('/__harness/api/me', { headers: { 'x-harness': '1' } })
			.then((r) => (r.ok ? r.json() : null))
			.catch(() => null));

		// The time zone of this browser, told to the gate once per browser and
		// zone: the Monday summary and the quiet hours are read in it. The gate
		// keeps it only when the person has no zone stored.
		function tellZone(me) {
			try {
				const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
				const mark = 'vx-zone:' + me.login;
				if (!zone || localStorage.getItem(mark) === zone) return;
				fetch('/__harness/api/push', { method: 'POST', headers: { 'content-type': 'application/json', 'x-harness': '1' }, body: JSON.stringify({ action: 'zone', timeZone: zone }) })
					.then((r) => { if (r.ok) localStorage.setItem(mark, zone); })
					.catch(() => {});
			} catch { /* no Intl or no storage: the gate falls back to UTC */ }
		}
		let zoneTold = false;

		function Launcher({ wide, openSettings, t }) {
			const [me, setMe] = React.useState(null);
			const [broken, setBroken] = React.useState(false);
			React.useEffect(() => {
				let live = true;
				loadMe().then((j) => { if (j && !zoneTold) { zoneTold = true; tellZone(j); } if (live) setMe(j); });
				return () => { live = false; };
			}, []);
			// Lets other bundles (the Steel panel's connector banner) open Settings at a section.
			React.useEffect(() => {
				if (typeof window === 'undefined') return undefined;
				window.__vertexOpenSettings = openSettings;
				// Unmounted or replaced: leave no stale opener for other plugins.
				return () => { if (window.__vertexOpenSettings === openSettings) delete window.__vertexOpenSettings; };
			}, [openSettings]);
			const login = me ? '@' + me.login : '';
			const pic = me && !broken ? avatarUrl(me.avatar) : null;
			const avatar = pic
				? h('img', { src: pic, alt: '', width: 24, height: 24, referrerPolicy: 'no-referrer', onError: () => setBroken(true), style: { borderRadius: '50%', flex: 'none', display: 'block' } })
				: h('span', { 'aria-hidden': true, style: { width: 24, height: 24, borderRadius: '50%', flex: 'none', background: '#4d6bfe', color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 600 } }, me ? me.login[0].toUpperCase() : '');
			return h('button', {
				type: 'button',
				'data-harness-launcher': '',
				'aria-label': t('openSettings') + (login ? ' (' + login + ')' : ''),
				title: login ? (me.name || me.login) + ' · ' + t('openSettings') : t('openSettings'),
				onClick: openSettings,
				style: {
					display: 'flex', alignItems: 'center', gap: 8, width: wide ? '100%' : 36, height: 36,
					justifyContent: wide ? 'flex-start' : 'center', padding: wide ? '0 8px' : 0, margin: 0,
					border: 0, borderRadius: 10, background: 'transparent', color: 'inherit', font: 'inherit',
					fontSize: 14, cursor: 'pointer', textAlign: 'left', minWidth: 0,
				},
				onMouseEnter: (e) => { e.currentTarget.style.background = 'var(--dsw-alias-bg-hover, rgba(127,127,127,.12))'; },
				onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
			},
				avatar,
				wide && h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, login));
		}

		function apply(ctx) {
			ctx.effect(() => {
				const disposers = [];
				for (const [locale, dict] of DICTIONARIES) disposers.push(ctx.locale.register(NS, locale, dict));
				return () => { for (const dispose of disposers) dispose(); };
			}, 'harness-account: dictionaries');
			const t = ctx.locale.bind(NS);
			const Section = () => h(AccountSection, { t });
			ctx.slots.inject('settings.section', () => ctx.slots.register({
				name: 'settings.section',
				id: NS,
				order: 1,
				label: () => t('nav'),
				locale: NS,
			}, Section));
			// The Vertex tab of dsh's Plugins page, for admins: registered once the gate says who this is.
			openVertexPlugins = () => openPluginsTab(ctx.layout);
			ctx.effect(() => {
				let live = true, off = null;
				loadMe().then((me) => {
					if (!live || me?.role !== 'admin') return;
					const Tab = (props) => h(PluginsTab, { ...props, t });
					off = ctx.slots.inject('plugins.tab', () => ctx.slots.register({ name: 'plugins.tab', id: PLUGINS_TAB, order: 50, label: () => t('pluginsTab'), locale: NS }, Tab));
					if (typeof location !== 'undefined' && location.hash === '#vertex-plugins') {
						history.replaceState(history.state, '', location.pathname + location.search);
						openPluginsTab(ctx.layout);
					}
				});
				return () => { live = false; if (typeof off === 'function') off(); };
			}, 'harness-account: the Vertex tab of Plugins');
			const Seat = (props) => h(Launcher, { ...props, t });
			ctx.slots.inject('settings.launcher', () => ctx.slots.register({
				name: 'settings.launcher',
				// dsh registers its own launcher (the "More" menu) in this single
				// slot at priority 0. The lowest priority renders, and a second
				// registration at the same priority throws on every page load.
				priority: -1,
			}, Seat));
		}

		return { inject: ['slots', 'locale', 'layout'], apply };
	},
});
