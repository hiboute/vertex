/**
 * harness-account, Client half: Settings -> Account and, for admins,
 * Settings -> User access.
 *
 * Settings -> Brand (admins): the server's name and pictures
 * (/__harness/api/brand, gate/brand.mjs).
 *
 * Account shows who is signed in to the harness (from the gate's
 * /__harness/api/me) and Sign out. User access lists the people who may sign
 * in, their teams and their limits, through the gate's /__harness/api/users
 * and /__harness/api/teams. Both are registered into the `settings.section`
 * slot like the other Settings sections; User access only once /api/me says
 * the person is an admin (the gate checks it again on every call).
 */
window.__ModuleLoader__.load({
	id: '@local/harness-account',
	factory: (require) => {
		const React = require('react');
		/** dsh's icon set; without it the sections keep dsh's gear. */
		let icons = {};
		try { icons = require('@deepseek-ai/dsh-client-ui-primitives'); } catch { /* dsh's gear */ }
		const h = React.createElement;
		const NS = 'harness-account';

		const en = {
			nav: 'Account',
			title: 'Account',
			intro: 'You are signed in to Vertex with GitHub. Your sessions, repositories and workspace belong to this account, and git clones and pushes as you.',
			admin: 'Admin',
			member: 'Member',
			status: 'Status',
			statusHint: 'The server, the model route, disk use and recent errors.',
			notifications: 'Notifications',
			notificationsHint: 'What Vertex told you in the last 14 days, read or unread.',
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
			myDataHint: 'One JSON file with what Vertex keeps about you: account, usage, settings, bookmarks, drafts, missions, knowledge. No chats, no files, no secrets: the file says so itself.',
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
			status: '状态',
			statusHint: '服务、模型线路、磁盘用量和最近的错误。',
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
		// Settings -> User access (admins only).
		const enUsers = {
			nav: 'User access',
			intro: 'Who can sign in to Vertex. Removing someone signs them out at once and stops their agent; their files are kept unless you also delete them.',
			loginPlaceholder: 'GitHub username',
			allow: 'Allow',
			checking: 'Checking @{login} on GitHub…',
			allowed: '@{login} can now sign in.',
			requests: 'Waiting for access',
			requestsHint: 'These GitHub accounts tried to sign in but are not on the list.',
			dismiss: 'Dismiss',
			dismissed: 'Request from @{login} dismissed.',
			tries: '{n} tries',
			justNow: 'Just now',
			teams: 'Teams',
			teamsHint: 'Teams group people so the list is easier to read. A person can be in several teams. A team gives no rights and sets no limits.',
			noTeams: 'No team yet.',
			teamName: 'Team name',
			newTeam: 'New team name',
			createTeam: 'Create team',
			teamCreated: 'Team {name} created.',
			teamRenamed: 'Team renamed to {name}.',
			teamDeleted: 'Team {name} deleted. The people in it stay on the list.',
			teamSize0: 'Nobody yet',
			teamSize1: '1 person',
			teamSizeN: '{n} people',
			rename: 'Rename',
			save: 'Save',
			cancel: 'Cancel',
			deleteTeam: 'Delete',
			deleteTeamAsk: 'Delete the team {name}? The people in it stay on the list.',
			people: 'People',
			show: 'Show',
			everyone: 'Everyone ({n})',
			inNoTeam: 'In no team ({n})',
			inTeam: '{name} ({n})',
			nobodyHere: 'Nobody here.',
			admin: 'Admin',
			member: 'Member',
			you: 'You',
			deployment: 'Admin from the deployment settings',
			activeNow: 'Active now',
			minutesAgo: 'Last seen {n} min ago',
			hoursAgo: 'Last seen {n} h ago',
			daysAgo: 'Last seen {n} days ago',
			never: 'Never signed in',
			week: '{chats} chats and {tokens} tokens in the last seven days',
			weekOne: '1 chat and {tokens} tokens in the last seven days',
			weekNone: 'Nothing asked of a model in the last seven days',
			addToTeam: 'Add to a team…',
			addToTeamFor: 'Add @{login} to a team',
			takeOut: 'Take @{login} out of {name}',
			makeAdmin: 'Make admin',
			makeMember: 'Make member',
			signOut: 'Sign out everywhere',
			signOutAsk: 'Sign @{login} out of every browser? They sign in with GitHub again. Their agent keeps running.',
			signedOut1: '@{login} is signed out everywhere (1 browser).',
			signedOutN: '@{login} is signed out everywhere ({n} browsers).',
			remove: 'Remove',
			removeAsk: 'Remove @{login}? They are signed out and their agent stops.',
			removeFiles: 'Also delete their files (sessions, repositories, workspace). This cannot be undone.',
			removed: '@{login} removed; their files are kept.',
			removedFiles: '@{login} removed and their files deleted.',
			limits: 'Limits',
			limitsLine: 'Answers at once: {running} running, limit {limit} ({from})',
			own: 'own limit',
			byDefault: 'default',
			daily: '{used} of {limit} tokens today ({from})',
			dailyNone: '{used} tokens today, no daily limit',
			dailyExempt: '{used} tokens today, no daily limit (admins are not held by the default)',
			stopped: 'Stopped until midnight UTC',
			concurrentField: 'Answers at once (1 to {max})',
			dailyField: 'Tokens per day',
			placeholderDefault: 'default',
			limitsSaved: 'Limits of @{login} saved.',
			limitsTitle: 'Limits per person',
			limitsHelp: 'Answers at once is how many model requests of a person run at the same time (a chat that is answering uses one, its sub-agents use more); over it, the next request waits its turn. Tokens per day counts the tokens read and written by their model requests since midnight UTC, as on the Usage page; at the limit a new request is refused with a message that says why. Leave a field empty for the default. Admins are not held by the default daily limit, only by one set for them, and this section stays reachable to raise it.',
			defaults: 'The default: {concurrent} answers at once, {daily}.',
			defaultsDaily: '{n} tokens per day',
			defaultsNoDaily: 'no daily limit',
			loading: 'Loading…',
			failed: 'The list could not be read. Try again in a moment.',
		};
		const zhUsers = {
			nav: '用户访问',
			intro: '可以登录的人。移除某人会立即让其退出登录并停止其 Agent；除非同时删除，其文件会保留。',
			loginPlaceholder: 'GitHub 用户名',
			allow: '允许',
			checking: '正在 GitHub 上查找 @{login}…',
			allowed: '@{login} 现在可以登录了。',
			requests: '等待访问',
			requestsHint: '这些 GitHub 账户尝试登录，但不在列表中。',
			dismiss: '忽略',
			dismissed: '已忽略 @{login} 的请求。',
			tries: '{n} 次尝试',
			justNow: '刚刚',
			teams: '团队',
			teamsHint: '团队用于给成员分组，让列表更易阅读。一个人可以属于多个团队。团队不授予任何权限，也不设置限额。',
			noTeams: '还没有团队。',
			teamName: '团队名称',
			newTeam: '新团队名称',
			createTeam: '创建团队',
			teamCreated: '已创建团队 {name}。',
			teamRenamed: '团队已重命名为 {name}。',
			teamDeleted: '已删除团队 {name}，其中的成员仍在列表中。',
			teamSize0: '暂无成员',
			teamSize1: '1 人',
			teamSizeN: '{n} 人',
			rename: '重命名',
			save: '保存',
			cancel: '取消',
			deleteTeam: '删除',
			deleteTeamAsk: '删除团队 {name}？其中的成员仍在列表中。',
			people: '成员',
			show: '显示',
			everyone: '所有人（{n}）',
			inNoTeam: '不在任何团队（{n}）',
			inTeam: '{name}（{n}）',
			nobodyHere: '这里没有人。',
			admin: '管理员',
			member: '成员',
			you: '你',
			deployment: '部署设置中的管理员',
			activeNow: '当前活跃',
			minutesAgo: '{n} 分钟前活跃',
			hoursAgo: '{n} 小时前活跃',
			daysAgo: '{n} 天前活跃',
			never: '从未登录',
			week: '最近七天 {chats} 个对话，{tokens} tokens',
			weekOne: '最近七天 1 个对话，{tokens} tokens',
			weekNone: '最近七天没有调用模型',
			addToTeam: '加入团队…',
			addToTeamFor: '将 @{login} 加入团队',
			takeOut: '将 @{login} 移出 {name}',
			makeAdmin: '设为管理员',
			makeMember: '设为成员',
			signOut: '退出所有浏览器',
			signOutAsk: '让 @{login} 退出所有浏览器？其需要重新用 GitHub 登录，Agent 会继续运行。',
			signedOut1: '@{login} 已退出所有浏览器（1 个）。',
			signedOutN: '@{login} 已退出所有浏览器（{n} 个）。',
			remove: '移除',
			removeAsk: '移除 @{login}？其将退出登录，Agent 会停止。',
			removeFiles: '同时删除其文件（会话、仓库、工作区）。此操作无法撤销。',
			removed: '已移除 @{login}，其文件已保留。',
			removedFiles: '已移除 @{login} 并删除其文件。',
			limits: '限额',
			limitsLine: '同时回答：{running} 个运行中，上限 {limit}（{from}）',
			own: '单独设置',
			byDefault: '默认',
			daily: '今天 {used} / {limit} tokens（{from}）',
			dailyNone: '今天 {used} tokens，无每日上限',
			dailyExempt: '今天 {used} tokens，无每日上限（默认上限不约束管理员）',
			stopped: '已暂停，UTC 午夜恢复',
			concurrentField: '同时回答（1 到 {max}）',
			dailyField: '每日 tokens',
			placeholderDefault: '默认',
			limitsSaved: '已保存 @{login} 的限额。',
			limitsTitle: '每人限额',
			limitsHelp: '同时回答是一个人同时运行的模型请求数（正在回答的对话占一个，其子 Agent 占更多）；超过时，下一个请求排队等待。每日 tokens 统计自 UTC 午夜以来其模型请求读写的 tokens，与用量页面一致；达到上限时，新请求会被拒绝并说明原因。留空即使用默认值。默认的每日上限不约束管理员，只有为其单独设置的上限才生效，且此页面始终可用来提高上限。',
			defaults: '默认：同时回答 {concurrent} 个，{daily}。',
			defaultsDaily: '每日 {n} tokens',
			defaultsNoDaily: '无每日上限',
			loading: '加载中…',
			failed: '无法读取列表，请稍后再试。',
		};
		const USERS_NS = 'harness-users';
		const enBrand = {
			nav: 'Brand',
			intro: 'The name, pictures, colors and fonts everyone sees on this server: the sidebar, the sign-in page, browser tabs and the installed app. An empty slot shows Vertex\'s own. Changes show for everyone on their next page load.',
			name: 'Product name',
			nameHint: 'Shown in window titles, on the installed app and in the agent\'s "powered by" line. Leave empty for Vertex.',
			save: 'Save',
			upload: 'Upload',
			replace: 'Replace',
			reset: 'Use Vertex\'s',
			custom: 'Custom',
			standard: 'Vertex',
			none: 'None',
			saved: 'Saved. Reload other open pages to see it.',
			replaced: '{label} replaced.',
			resetDone: '{label} is Vertex\'s again.',
			nameSaved: 'The name is now {name}.',
			loading: 'Loading…',
			failed: 'The brand could not be read. Try again in a moment.',
			appsNote: 'The iPhone, iPad and Mac apps keep their own icon and start screen.',
			label_mark: 'Logo mark', hint_mark: 'Top of the sidebar and above "New session". SVG, PNG or WebP.',
			'label_mark-dark': 'Logo mark, dark mode', 'hint_mark-dark': 'Leave empty to use the logo mark.',
			label_wordmark: 'Name in the sidebar', hint_wordmark: 'Next to the logo mark, about 5 times as wide as high. SVG, PNG or WebP.',
			'label_wordmark-dark': 'Name in the sidebar, dark mode', 'hint_wordmark-dark': 'Leave empty to use the light one.',
			label_logo: 'Sign-in logo', hint_logo: 'Above "Sign in" on the sign-in page. SVG, PNG or WebP.',
			'label_logo-dark': 'Sign-in logo, dark mode', 'hint_logo-dark': 'Leave empty to use the light one.',
			label_background: 'Sign-in background', hint_background: 'Fills the sign-in page behind the card. JPEG, PNG or WebP, 5 MB at most.',
			label_favicon: 'Browser tab icon', hint_favicon: 'The favicon. SVG, PNG or ICO.',
			'label_favicon-dark': 'Browser tab icon, dark mode', 'hint_favicon-dark': 'Leave empty to use the light one.',
			label_icon: 'App icon', hint_icon: 'Home screen and installed web app. A square PNG, 512 x 512 or larger.',
			pictures: 'Pictures',
			colorsTitle: 'Colors',
			colorsHint: 'Write a color as #rrggbb, or pick one. Empty keeps Vertex\'s. Button text turns black or white by itself.',
			color_accent: 'Accent', colorHint_accent: 'Links, focus rings, info buttons and highlights.',
			color_accentDark: 'Accent, dark mode', colorHint_accentDark: 'Empty: the accent.',
			color_primary: 'Primary', colorHint_primary: 'Main buttons and the brand text.',
			color_primaryDark: 'Primary, dark mode', colorHint_primaryDark: 'Empty: Vertex\'s near white.',
			fontsTitle: 'Fonts',
			fontsHint: 'Comma-separated font names, before the usual fonts. A font someone chose in Settings > General still comes first for them.',
			font_text: 'Text font', fontHint_text: 'Interface and chat text. Use a font everyone has, or upload the font file below.',
			font_code: 'Code font', fontHint_code: 'Code blocks and the terminal.',
			label_font: 'Font file', hint_font: 'Regular weight, or a variable font. WOFF2, WOFF, TTF or OTF, 2 MB at most. Used as the text font.',
			'label_font-bold': 'Font file, bold', 'hint_font-bold': 'Optional. Leave empty when the file above is a variable font.',
			saveLook: 'Save colors and fonts',
			lookSaved: 'Colors and fonts saved.',
			pick: 'Pick',
			sameAsLight: 'Same as light',
			themeTitle: 'Theme for everyone',
			themeHint: 'Apply a theme plugin to every person on this server, on the web and in the iPhone, iPad and Mac apps, including people who never installed it and people who join later. Install the theme yourself first (Plugins, Discover), then pick it here. Only admins see this.',
			themeOff: 'No theme is applied: each person sees the look they chose.',
			themeOn: '{name} {version} is applied to everyone.',
			themeBy: 'Applied by @{by}.',
			themeNone: 'No theme plugin is installed in your profile. Install one from Plugins, Discover.',
			themePick: 'Theme',
			themeApply: 'Apply to everyone',
			themeUpdate: 'Update everyone to {version}',
			themeRemove: 'Stop applying',
			themeApplied: '{name} now applies to everyone. Pages already open show it after a reload; the apps at their next refresh.',
			themeRemoved: 'The theme no longer applies to everyone. Pages already open go back after a reload.',
			themeFailedFor: 'Not linked for: {who}. They get it at their next start.',
			themeCannot: 'Cannot be shared: {why}.',
			themeWorking: 'Applying to every profile…',
		};
		const zhBrand = {
			nav: '品牌',
			intro: '此服务器上所有人看到的名称、图片、颜色和字体：侧边栏、登录页、浏览器标签页和已安装的应用。留空的位置显示 Vertex 自带的图片。更改在每个人下次加载页面时生效。',
			name: '产品名称',
			nameHint: '显示在窗口标题、已安装的应用和智能体的"powered by"一句中。留空则为 Vertex。',
			save: '保存',
			upload: '上传',
			replace: '替换',
			reset: '恢复 Vertex 的',
			custom: '自定义',
			standard: 'Vertex',
			none: '无',
			saved: '已保存。重新加载其他已打开的页面即可看到。',
			replaced: '已替换{label}。',
			resetDone: '{label}已恢复为 Vertex 的。',
			nameSaved: '名称现在是 {name}。',
			loading: '加载中…',
			failed: '无法读取品牌设置，请稍后再试。',
			appsNote: 'iPhone、iPad 和 Mac 应用保留它们自己的图标和启动画面。',
			label_mark: '标志', hint_mark: '侧边栏顶部和"新会话"上方。SVG、PNG 或 WebP。',
			'label_mark-dark': '标志（深色模式）', 'hint_mark-dark': '留空则使用标志。',
			label_wordmark: '侧边栏中的名称', hint_wordmark: '在标志旁边，宽约为高的 5 倍。SVG、PNG 或 WebP。',
			'label_wordmark-dark': '侧边栏中的名称（深色模式）', 'hint_wordmark-dark': '留空则使用浅色的。',
			label_logo: '登录页标志', hint_logo: '登录页"登录"上方。SVG、PNG 或 WebP。',
			'label_logo-dark': '登录页标志（深色模式）', 'hint_logo-dark': '留空则使用浅色的。',
			label_background: '登录页背景', hint_background: '铺满登录页卡片后方。JPEG、PNG 或 WebP，最大 5 MB。',
			label_favicon: '浏览器标签页图标', hint_favicon: '网站图标。SVG、PNG 或 ICO。',
			'label_favicon-dark': '浏览器标签页图标（深色模式）', 'hint_favicon-dark': '留空则使用浅色的。',
			label_icon: '应用图标', hint_icon: '主屏幕和已安装的网页应用。正方形 PNG，512 x 512 或更大。',
			pictures: '图片',
			colorsTitle: '颜色',
			colorsHint: '以 #rrggbb 填写颜色，或选取一个。留空则保持 Vertex 的。按钮文字会自动变为黑色或白色。',
			color_accent: '强调色', colorHint_accent: '链接、焦点框、信息按钮和高亮。',
			color_accentDark: '强调色（深色模式）', colorHint_accentDark: '留空：使用强调色。',
			color_primary: '主色', colorHint_primary: '主要按钮和品牌文字。',
			color_primaryDark: '主色（深色模式）', colorHint_primaryDark: '留空：Vertex 的近白色。',
			fontsTitle: '字体',
			fontsHint: '以逗号分隔的字体名称，排在常用字体之前。某人在"设置 > 通用"中选择的字体对其本人仍然优先。',
			font_text: '正文字体', fontHint_text: '界面和聊天文字。请使用每个人都有的字体，或在下方上传字体文件。',
			font_code: '代码字体', fontHint_code: '代码块和终端。',
			label_font: '字体文件', hint_font: '常规字重或可变字体。WOFF2、WOFF、TTF 或 OTF，最大 2 MB。用作正文字体。',
			'label_font-bold': '字体文件（粗体）', 'hint_font-bold': '可选。上方文件为可变字体时留空。',
			saveLook: '保存颜色和字体',
			lookSaved: '颜色和字体已保存。',
			pick: '选取',
			sameAsLight: '同浅色',
			themeTitle: '所有人的主题',
			themeHint: '将一个主题插件应用到此服务器上的每个人，包括网页以及 iPhone、iPad 和 Mac 应用，也包括从未安装它的人和以后加入的人。请先自己安装该主题（插件 > 发现），再在这里选择。只有管理员能看到此项。',
			themeOff: '未应用主题：每个人看到自己选择的外观。',
			themeOn: '{name} {version} 已应用到所有人。',
			themeBy: '由 @{by} 应用。',
			themeNone: '你的配置中没有安装主题插件。请从"插件 > 发现"安装一个。',
			themePick: '主题',
			themeApply: '应用到所有人',
			themeUpdate: '将所有人更新到 {version}',
			themeRemove: '停止应用',
			themeApplied: '{name} 现已应用到所有人。已打开的页面重新加载后显示；应用在下次刷新时显示。',
			themeRemoved: '主题不再应用到所有人。已打开的页面重新加载后恢复。',
			themeFailedFor: '未能为以下人员链接：{who}。他们会在下次启动时获得。',
			themeCannot: '无法共享：{why}。',
			themeWorking: '正在应用到每个配置…',
		};
		const BRAND_NS = 'harness-brand';
		// Plugins for everyone (gate/plugin-versions.mjs), admins only.
		const VERSIONS_NS = 'harness-plugin-versions';
		const enVersions = {
			nav: 'Plugins for everyone',
			intro: 'Keep everyone on the plugin versions you have installed. Pick, for each of your plugins, whether people choose for themselves, whether people who installed it get your version, or whether everyone gets it. Install or update a plugin in your own Plugins page first, then apply it here. Admins keep their own versions, so you can try a new one before everyone gets it. Only admins see this.',
			loading: 'Loading…',
			none: 'You have no plugins installed from Discover yet. Install one from Plugins, Discover.',
			mode_off: 'Each person chooses',
			mode_same: 'Your version, for people who have it',
			mode_everyone: 'Installed for everyone, your version',
			yours: 'Your version {version}',
			everyoneOn: 'Everyone is on {version}',
			newer: 'Everyone is on {managed}; you have {version}. Apply to update everyone.',
			gone: 'Managed at {version}, but no longer installed in your profile.',
			stop: 'Stop managing',
			apply: 'Apply to everyone',
			working: 'Bringing every person\'s plugins in line… This can take a minute.',
			applied: 'Applied.',
			changedFor: 'Changed for {who}.',
			failedAfter: 'They keep what they had until the next try.',
			nobody: 'Nobody needed a change.',
			failedFor: 'Not done for {who}: {why}.',
			by: 'Last applied by @{by}.',
			pick: 'Setting for {name}',
			autoTitle: 'Automatic updates',
			autoIntro: 'Install new plugin versions by themselves, with no one pressing Update. Your plugins are updated from the indexes your Discover lists, then the plugins above that you manage for everyone move to your new versions.',
			autoOn: 'Update plugins automatically',
			autoEvery: 'How often to check',
			every1: 'Every hour',
			every6: 'Every 6 hours',
			every24: 'Once a day',
			autoPeople: 'Also update the plugins each person installed themselves',
			autoPeopleHint: 'People whose Vertex is not running get their updates when it next starts.',
			autoSave: 'Save',
			autoSaved: 'Saved.',
			autoNow: 'Check now',
			autoRunning: 'Looking for updates and installing them… This can take a few minutes.',
			autoLed: 'Updates follow the plugins of @{by}.',
			autoNever: 'No check yet.',
			autoChecking: 'A check is running.',
			autoLast: 'Last check {when}: {result}',
			autoNothing: 'everything was up to date',
			autoDone: '{count} updated ({list})',
			autoFailed: '{count} not updated ({list})',
		};
		const zhVersions = {
			nav: '所有人的插件',
			intro: '让所有人使用你已安装的插件版本。为你的每个插件选择：由每个人自己决定、已安装的人使用你的版本，或为所有人安装。请先在你自己的插件页面安装或更新插件，然后在此应用。管理员保留自己的版本，因此你可以先试用新版本再推给所有人。只有管理员能看到此项。',
			loading: '加载中…',
			none: '你还没有从"发现"安装任何插件。请从"插件 > 发现"安装一个。',
			mode_off: '由每个人决定',
			mode_same: '你的版本，仅限已安装的人',
			mode_everyone: '为所有人安装，你的版本',
			yours: '你的版本 {version}',
			everyoneOn: '所有人使用 {version}',
			newer: '所有人使用 {managed}；你使用 {version}。应用即可更新所有人。',
			gone: '管理版本为 {version}，但你的配置中已不再安装。',
			stop: '停止管理',
			apply: '应用到所有人',
			working: '正在同步每个人的插件… 可能需要一分钟。',
			applied: '已应用。',
			changedFor: '已为 {who} 更改。',
			failedAfter: '在下次尝试前他们保留原有的版本。',
			nobody: '没有人需要更改。',
			failedFor: '未能为 {who} 完成：{why}。',
			by: '上次由 @{by} 应用。',
			pick: '{name} 的设置',
			autoTitle: '自动更新',
			autoIntro: '自动安装插件的新版本，无需任何人点击"更新"。先从你的"发现"列出的索引更新你的插件，然后你为所有人管理的插件会跟随你的新版本。',
			autoOn: '自动更新插件',
			autoEvery: '检查频率',
			every1: '每小时',
			every6: '每 6 小时',
			every24: '每天一次',
			autoPeople: '同时更新每个人自己安装的插件',
			autoPeopleHint: 'Vertex 未运行的人会在下次启动时获得更新。',
			autoSave: '保存',
			autoSaved: '已保存。',
			autoNow: '立即检查',
			autoRunning: '正在查找并安装更新… 可能需要几分钟。',
			autoLed: '更新跟随 @{by} 的插件。',
			autoNever: '尚未检查。',
			autoChecking: '正在检查。',
			autoLast: '上次检查 {when}：{result}',
			autoNothing: '全部已是最新',
			autoDone: '已更新 {count} 个（{list}）',
			autoFailed: '{count} 个未更新（{list}）',
		};
		const DICTIONARIES = [['en', en, NS], ['zh', zh, NS], ['en', enUsers, USERS_NS], ['zh', zhUsers, USERS_NS], ['en', enBrand, BRAND_NS], ['zh', zhBrand, BRAND_NS], ['en', enVersions, VERSIONS_NS], ['zh', zhVersions, VERSIONS_NS]];

		const css = {
			row: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, padding: '16px 0', borderTop: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.2))' },
			hint: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary, #6b7280)', marginTop: 4 },
			btn: { height: 34, padding: '0 14px', borderRadius: 10, border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.3))', background: 'var(--dsw-alias-bg-base, transparent)', color: 'inherit', font: 'inherit', fontSize: 14, cursor: 'pointer', whiteSpace: 'nowrap' },
			chip: { fontSize: 12, padding: '2px 8px', borderRadius: 999, marginLeft: 8, background: 'rgba(77,107,254,.12)', color: 'var(--dsw-alias-state-business-primary,#4d6bfe)' },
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
					state === 'failed' && h('div', { role: 'alert', 'data-refused': refused ? '' : undefined, style: { ...css.hint, color: 'var(--dsw-alias-state-error-primary, #dc2626)' } }, refused || t('myDataFailed'))),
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
					state === 'failed' && h('div', { role: 'alert', style: { ...css.hint, color: 'var(--dsw-alias-state-error-primary, #dc2626)' } }, t('quietFailed'))),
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
				h('div', { style: { fontSize: 13, color: 'var(--dsw-alias-label-secondary, #6b7280)', lineHeight: 1.5, marginBottom: 12 } }, t('intro')),
				h('div', { style: { ...css.row, justifyContent: 'flex-start' } },
					pic
						? h('img', { src: pic, alt: '', width: 44, height: 44, referrerPolicy: 'no-referrer', style: { borderRadius: '50%' } })
						: h('div', { style: { width: 44, height: 44, borderRadius: '50%', background: 'var(--dsw-alias-state-business-primary,#4d6bfe)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 600 } }, me.login[0].toUpperCase()),
					h('div', null,
						h('div', { style: { fontWeight: 500 } }, me.name || me.login, h('span', { style: css.chip }, t(me.role === 'admin' ? 'admin' : 'member'))),
						h('div', { style: css.hint }, '@' + me.login))),
				me.role === 'admin' && h('div', { style: css.row },
					h('div', null, h('div', null, t('status')), h('div', { style: css.hint }, t('statusHint'))),
					h('button', { type: 'button', style: css.btn, onClick: () => { location.href = '/__harness/status'; } }, t('status'))),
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
						h('button', { type: 'submit', style: { ...css.btn, color: 'var(--dsw-alias-state-error-primary, #dc2626)' } }, t('signOut')))));
		}

		// ------------------------------------------------------------ User access
		// Settings -> User access, for admins: the people who may sign in, the GitHub accounts waiting
		// for access, the teams, and each person's limits. Everything goes through the gate's JSON API
		// (gate.mjs `usersApi` and `teamsApi`), which checks on every call that the caller is an admin.
		const fill = (text, vars) => Object.entries(vars).reduce((out, [key, value]) => out.split('{' + key + '}').join(String(value)), text);
		const num = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + ' B' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' M' : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + ' k' : String(n));
		async function gateApi(method, path, body) {
			const r = await fetch(path, { method, headers: { 'content-type': 'application/json', 'x-harness': '1' }, body: body === undefined ? undefined : JSON.stringify(body) });
			const j = await r.json().catch(() => ({}));
			if (!r.ok) throw Object.assign(new Error(j && typeof j.error === 'string' ? j.error : 'HTTP ' + r.status), { status: r.status });
			return j;
		}
		const USERS = '/__harness/api/users', TEAMS = '/__harness/api/teams';
		const at = (path, ...parts) => path + parts.map((part) => '/' + encodeURIComponent(part)).join('');
		const seenWords = (t, iso) => {
			if (!iso) return t('never');
			const minutes = Math.round((Date.now() - Date.parse(iso)) / 60000);
			if (minutes < 15) return t('activeNow');
			if (minutes < 60) return fill(t('minutesAgo'), { n: minutes });
			const hours = Math.round(minutes / 60);
			return hours < 48 ? fill(t('hoursAgo'), { n: hours }) : fill(t('daysAgo'), { n: Math.round(hours / 24) });
		};
		const usersCss = {
			input: { height: 34, minWidth: 0, borderRadius: 10, border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.3))', background: 'transparent', color: 'inherit', font: 'inherit', fontSize: 14, padding: '0 12px', boxSizing: 'border-box' },
			small: { height: 28, padding: '0 10px', borderRadius: 8, border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.3))', background: 'transparent', color: 'inherit', font: 'inherit', fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap' },
			heading: { fontSize: 14, fontWeight: 600, margin: '20px 0 4px' },
			list: { listStyle: 'none', margin: 0, padding: 0 },
			item: { padding: '14px 0', borderTop: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.2))' },
			line: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
			team: { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, padding: '2px 4px 2px 8px', borderRadius: 999, border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.3))' },
			x: { border: 0, background: 'transparent', color: 'inherit', cursor: 'pointer', padding: '0 4px', fontSize: 13, lineHeight: 1 },
			ask: { marginTop: 10, padding: 12, borderRadius: 10, background: 'var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.08))', fontSize: 13 },
			danger: { color: 'var(--dsw-alias-state-error-primary, #dc2626)' },
		};
		function Face({ person, size }) {
			const pic = person.avatar ? person.avatar + (person.avatar.includes('?') ? '&' : '?') + 's=' + size * 2 : null;
			return pic
				? h('img', { src: pic, alt: '', width: size, height: size, referrerPolicy: 'no-referrer', style: { borderRadius: '50%', flex: 'none', display: 'block' } })
				: h('div', { 'aria-hidden': true, style: { width: size, height: size, borderRadius: '50%', flex: 'none', background: 'var(--dsw-alias-state-business-primary,#4d6bfe)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 600, fontSize: Math.round(size * 0.4) } }, String(person.login || '?')[0].toUpperCase());
		}
		function Who({ person, extra }) {
			return h('div', { style: { display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: '1 1 220px' } },
				h(Face, { person, size: 32 }),
				h('div', { style: { minWidth: 0 } },
					h('div', { style: { fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, person.name || person.login, extra),
					h('div', { style: css.hint }, '@' + person.login)));
		}

		function LimitsLine({ t, person, editing, capacity, onEdit, onSave, busy }) {
			const l = person.limits;
			if (!l) return null;
			const daily = l.daily.limit === null
				? fill(t(l.daily.exempt ? 'dailyExempt' : 'dailyNone'), { used: num(l.daily.used) })
				: fill(t('daily'), { used: num(l.daily.used), limit: num(l.daily.limit), from: t(l.daily.own ? 'own' : 'byDefault') });
			const stopped = l.daily.limit !== null && l.daily.used >= l.daily.limit;
			if (!editing) {
				return h('div', { style: { ...usersCss.line, justifyContent: 'space-between', marginTop: 8 }, 'data-limits': person.login },
					h('span', { style: css.hint }, fill(t('limitsLine'), { running: l.concurrent.running, limit: l.concurrent.limit, from: t(l.concurrent.own ? 'own' : 'byDefault') }) + ' · ' + daily,
						stopped && h('span', { style: usersCss.danger }, ' · ' + t('stopped'))),
					h('button', { type: 'button', style: usersCss.small, disabled: busy, onClick: onEdit }, t('limits')));
			}
			return h('form', { style: { ...usersCss.line, alignItems: 'flex-end', gap: 12, marginTop: 8 }, 'data-limits-form': person.login, onSubmit: (event) => {
				event.preventDefault();
				const form = event.currentTarget;
				onSave({ concurrent: form.elements.concurrent.value.trim(), dailyTokens: form.elements.dailyTokens.value.trim() });
			} },
				h('label', { style: { fontSize: 12 } }, fill(t('concurrentField'), { max: capacity }), h('br'),
					h('input', { name: 'concurrent', inputMode: 'numeric', pattern: '[0-9]*', maxLength: 3, placeholder: t('placeholderDefault'), defaultValue: l.own.concurrent ?? '', style: { ...usersCss.input, width: 130 } })),
				h('label', { style: { fontSize: 12 } }, t('dailyField'), h('br'),
					h('input', { name: 'dailyTokens', inputMode: 'numeric', pattern: '[0-9]*', maxLength: 12, placeholder: t('placeholderDefault'), defaultValue: l.own.dailyTokens ?? '', style: { ...usersCss.input, width: 130 } })),
				h('button', { type: 'submit', style: css.btn, disabled: busy }, t('save')),
				h('button', { type: 'button', style: css.btn, onClick: () => onEdit(false) }, t('cancel')));
		}

		function Person({ t, me, person, teams, capacity, state, run }) {
			const { editing, asking, busy } = state;
			const mine = person.login === me.login;
			const theirs = teams.filter((team) => (person.teams || []).includes(team.id));
			const others = teams.filter((team) => !(person.teams || []).includes(team.id));
			const a = person.activity;
			const week = !a ? '' : a.calls ? fill(t(a.chats === 1 ? 'weekOne' : 'week'), { chats: a.chats, tokens: num(a.tokens) }) : t('weekNone');
			const seen = seenWords(t, person.lastSeen);
			let seenTitle;
			if (person.lastSeen) try { seenTitle = new Date(person.lastSeen).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch { seenTitle = person.lastSeen; }
			const ask = asking && asking.login === person.login ? asking : null;
			const login = person.login;
			return h('li', { style: usersCss.item, 'data-person': login },
				h('div', { style: { ...usersCss.line, justifyContent: 'space-between' } },
					h(Who, { person, extra: h('span', { style: person.role === 'admin' ? css.chip : { ...css.chip, background: 'transparent', color: 'inherit', border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.3))' } }, t(person.role === 'admin' ? 'admin' : 'member')) }),
					h('div', { style: { ...usersCss.line, justifyContent: 'flex-end' } },
						mine ? h('span', { style: css.hint }, t('you')) : [
							h('button', { key: 'out', type: 'button', style: usersCss.small, disabled: busy, onClick: () => state.setAsking({ login, kind: 'signout' }) }, t('signOut')),
							person.protected
								? h('span', { key: 'set', style: css.hint }, t('deployment'))
								: [
									h('button', { key: 'role', type: 'button', style: usersCss.small, disabled: busy, onClick: () => run(() => gateApi('POST', at(USERS, login, 'role'), { role: person.role === 'admin' ? 'member' : 'admin' })) }, t(person.role === 'admin' ? 'makeMember' : 'makeAdmin')),
									h('button', { key: 'remove', type: 'button', style: { ...usersCss.small, ...usersCss.danger }, disabled: busy, onClick: () => state.setAsking({ login, kind: 'remove', wipe: false }) }, t('remove')),
								],
						])),
				h('div', { style: { ...css.hint, marginTop: 6 }, title: seenTitle }, seen + (week ? ' · ' + week : '')),
				(theirs.length > 0 || others.length > 0) && h('div', { style: { ...usersCss.line, marginTop: 8 }, 'data-person-teams': login },
					theirs.map((team) => h('span', { key: team.id, style: usersCss.team, 'data-team': team.id }, team.name,
						h('button', { type: 'button', style: usersCss.x, disabled: busy, 'aria-label': fill(t('takeOut'), { login, name: team.name }), title: fill(t('takeOut'), { login, name: team.name }), onClick: () => run(() => gateApi('DELETE', at(TEAMS, team.id, 'members', login))) }, '×'))),
					others.length > 0 && h('select', { value: '', disabled: busy, 'aria-label': fill(t('addToTeamFor'), { login }), style: { ...usersCss.small, paddingRight: 4 }, onChange: (event) => { const id = event.target.value; if (id) run(() => gateApi('POST', at(TEAMS, id, 'members'), { login })); } },
						h('option', { value: '' }, t('addToTeam')),
						others.map((team) => h('option', { key: team.id, value: team.id }, team.name)))),
				h(LimitsLine, { t, person, capacity, busy, editing: editing === login, onEdit: (on) => state.setEditing(on === false ? '' : login),
					onSave: (limits) => run(() => gateApi('POST', at(USERS, login, 'limits'), limits), () => fill(t('limitsSaved'), { login })).then((ok) => { if (ok) state.setEditing(''); }) }),
				ask && h('div', { style: usersCss.ask, role: 'group', 'data-ask': ask.kind },
					h('div', null, fill(t(ask.kind === 'remove' ? 'removeAsk' : 'signOutAsk'), { login })),
					ask.kind === 'remove' && h('label', { style: { display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 8 } },
						h('input', { type: 'checkbox', name: 'wipe', checked: ask.wipe, onChange: (event) => state.setAsking({ ...ask, wipe: event.target.checked }) }),
						h('span', null, t('removeFiles'))),
					h('div', { style: { ...usersCss.line, marginTop: 10 } },
						h('button', { type: 'button', style: { ...css.btn, ...usersCss.danger }, disabled: busy, onClick: () => {
							const done = ask.kind === 'remove'
								? run(() => gateApi('DELETE', at(USERS, login) + (ask.wipe ? '?deleteData=1' : '')), (out) => fill(t(out.deletedData ? 'removedFiles' : 'removed'), { login }))
								: run(() => gateApi('POST', at(USERS, login, 'signout')), (out) => fill(t(out.count === 1 ? 'signedOut1' : 'signedOutN'), { login, n: out.count }));
							done.then(() => state.setAsking(null));
						} }, t(ask.kind === 'remove' ? 'remove' : 'signOut')),
						h('button', { type: 'button', style: css.btn, onClick: () => state.setAsking(null) }, t('cancel')))));
		}

		function Teams({ t, teams, busy, run }) {
			const [renaming, setRenaming] = React.useState('');
			const [deleting, setDeleting] = React.useState('');
			const size = (n) => (n === 0 ? t('teamSize0') : n === 1 ? t('teamSize1') : fill(t('teamSizeN'), { n }));
			return h('section', { 'data-teams': '' },
				h('div', { style: usersCss.heading }, t('teams')),
				h('div', { style: css.hint }, t('teamsHint')),
				h('form', { style: { ...usersCss.line, marginTop: 10 }, onSubmit: (event) => {
					event.preventDefault();
					const field = event.currentTarget.elements.team, name = field.value.trim();
					if (name) run(() => gateApi('POST', TEAMS, { name }), (made) => fill(t('teamCreated'), { name: made.name })).then((ok) => { if (ok) field.value = ''; });
				} },
					h('input', { name: 'team', placeholder: t('newTeam'), 'aria-label': t('newTeam'), maxLength: 60, autoComplete: 'off', style: { ...usersCss.input, flex: '1 1 200px' } }),
					h('button', { type: 'submit', style: css.btn, disabled: busy }, t('createTeam'))),
				teams.length === 0
					? h('div', { style: { ...css.hint, marginTop: 8 } }, t('noTeams'))
					: h('ul', { style: { ...usersCss.list, marginTop: 6 } }, teams.map((team) => h('li', { key: team.id, 'data-team-row': team.id, style: { ...usersCss.item, padding: '10px 0' } },
						renaming === team.id
							? h('form', { style: usersCss.line, onSubmit: (event) => {
								event.preventDefault();
								const name = event.currentTarget.elements.name.value.trim();
								if (name) run(() => gateApi('POST', at(TEAMS, team.id), { name }), (out) => fill(t('teamRenamed'), { name: out.name })).then((ok) => { if (ok) setRenaming(''); });
							} },
								h('input', { name: 'name', defaultValue: team.name, 'aria-label': t('teamName'), maxLength: 60, autoFocus: true, style: { ...usersCss.input, flex: '1 1 200px' } }),
								h('button', { type: 'submit', style: css.btn, disabled: busy }, t('save')),
								h('button', { type: 'button', style: css.btn, onClick: () => setRenaming('') }, t('cancel')))
							: h('div', { style: { ...usersCss.line, justifyContent: 'space-between' } },
								h('div', null, h('span', { style: { fontWeight: 500 } }, team.name), h('span', { style: { ...css.hint, marginLeft: 8 } }, size(team.members.length))),
								h('div', { style: usersCss.line },
									h('button', { type: 'button', style: usersCss.small, disabled: busy, onClick: () => { setDeleting(''); setRenaming(team.id); } }, t('rename')),
									h('button', { type: 'button', style: { ...usersCss.small, ...usersCss.danger }, disabled: busy, onClick: () => { setRenaming(''); setDeleting(team.id); } }, t('deleteTeam')))),
						deleting === team.id && h('div', { style: usersCss.ask, role: 'group', 'data-ask': 'delete-team' },
							h('div', null, fill(t('deleteTeamAsk'), { name: team.name })),
							h('div', { style: { ...usersCss.line, marginTop: 10 } },
								h('button', { type: 'button', style: { ...css.btn, ...usersCss.danger }, disabled: busy, onClick: () => run(() => gateApi('DELETE', at(TEAMS, team.id)), () => fill(t('teamDeleted'), { name: team.name })).then(() => setDeleting('')) }, t('deleteTeam')),
								h('button', { type: 'button', style: css.btn, onClick: () => setDeleting('') }, t('cancel'))))))));
		}

		function UsersSection({ t, me }) {
			const [data, setData] = React.useState(null);
			const [failed, setFailed] = React.useState(false);
			const [note, setNote] = React.useState(null);
			const [busy, setBusy] = React.useState(false);
			const [editing, setEditing] = React.useState('');
			const [asking, setAsking] = React.useState(null);
			// '' everyone, '-' people in no team, or a team id.
			const [filter, setFilter] = React.useState('');
			const alive = React.useRef(true);
			const refresh = React.useCallback(() => gateApi('GET', USERS).then((j) => { if (alive.current) { setData(j); setFailed(false); } }, () => { if (alive.current) setFailed(true); }), []);
			React.useEffect(() => { alive.current = true; refresh(); return () => { alive.current = false; }; }, [refresh]);
			// One change at a time: says what happened (or the gate's reason), then reads the list again. Resolves to true when it worked.
			const run = (call, said) => {
				setBusy(true);
				return call().then((out) => {
					if (alive.current) setNote(said ? { text: said(out) } : null);
					return true;
				}, (error) => {
					if (alive.current) setNote({ text: error.message, bad: true });
					return false;
				}).then((ok) => refresh().then(() => { if (alive.current) setBusy(false); return ok; }));
			};
			if (failed && !data) return h('div', { style: css.hint, role: 'alert' }, t('failed'));
			if (!data) return h('div', { style: css.hint }, t('loading'));
			const people = Array.isArray(data.users) ? data.users : [], requests = Array.isArray(data.requests) ? data.requests : [], teams = Array.isArray(data.teams) ? data.teams : [];
			// A team deleted elsewhere: the list shows everyone again.
			const shown = filter === '' || (filter !== '-' && !teams.some((team) => team.id === filter)) ? people
				: filter === '-' ? people.filter((person) => !(person.teams || []).length) : people.filter((person) => (person.teams || []).includes(filter));
			const defaults = data.limitDefaults;
			const capacity = defaults && defaults.capacity ? defaults.capacity : 64;
			const state = { editing, setEditing, asking, setAsking, busy };
			return h('div', { 'data-harness-users': '' },
				h('div', { style: { fontSize: 13, color: 'var(--dsw-alias-label-secondary, #6b7280)', lineHeight: 1.5, marginBottom: 12 } }, t('intro')),
				h('form', { style: usersCss.line, 'data-allow': '', onSubmit: (event) => {
					event.preventDefault();
					const field = event.currentTarget.elements.login, login = field.value.trim().replace(/^@/, '');
					if (!login) return;
					setNote({ text: fill(t('checking'), { login }) });
					run(() => gateApi('POST', USERS, { login }), (added) => fill(t('allowed'), { login: added.login })).then((ok) => { if (ok) field.value = ''; });
				} },
					h('input', { name: 'login', placeholder: t('loginPlaceholder'), 'aria-label': t('loginPlaceholder'), autoComplete: 'off', required: true, style: { ...usersCss.input, flex: '1 1 200px' } }),
					h('button', { type: 'submit', style: css.btn, disabled: busy }, t('allow'))),
				h('div', { role: note && note.bad ? 'alert' : 'status', 'data-note': '', style: { ...css.hint, minHeight: 18, marginTop: 6, ...(note && note.bad ? usersCss.danger : {}) } }, note ? note.text : ''),
				requests.length > 0 && h('section', { 'data-requests': '' },
					h('div', { style: usersCss.heading }, t('requests')),
					h('div', { style: css.hint }, t('requestsHint')),
					h('ul', { style: { ...usersCss.list, marginTop: 6 } }, requests.map((request) => {
						const tried = seenWords(t, request.lastAt);
						return h('li', { key: request.id, style: { ...usersCss.item, ...usersCss.line, justifyContent: 'space-between' }, 'data-request': request.login },
							h(Who, { person: request }),
							h('span', { style: css.hint }, (tried === t('activeNow') ? t('justNow') : tried) + (request.count > 1 ? ' · ' + fill(t('tries'), { n: request.count }) : '')),
							h('div', { style: usersCss.line },
								h('button', { type: 'button', style: usersCss.small, disabled: busy, onClick: () => run(() => gateApi('POST', at(USERS, 'requests', String(request.id))), (added) => fill(t('allowed'), { login: added.login })) }, t('allow')),
								h('button', { type: 'button', style: usersCss.small, disabled: busy, onClick: () => run(() => gateApi('DELETE', at(USERS, 'requests', String(request.id))), () => fill(t('dismissed'), { login: request.login })) }, t('dismiss'))));
					}))),
				h(Teams, { t, teams, busy, run }),
				h('section', { 'data-people': '' },
					h('div', { style: { ...usersCss.line, justifyContent: 'space-between', margin: '20px 0 4px' } },
						h('div', { style: { ...usersCss.heading, margin: 0 } }, t('people')),
						teams.length > 0 && h('label', { style: { ...usersCss.line, fontSize: 12 } }, t('show'),
							h('select', { value: filter, 'data-filter': '', onChange: (event) => setFilter(event.target.value), style: { ...usersCss.small, paddingRight: 4 } },
								h('option', { value: '' }, fill(t('everyone'), { n: people.length })),
								teams.map((team) => h('option', { key: team.id, value: team.id }, fill(t('inTeam'), { name: team.name, n: people.filter((person) => (person.teams || []).includes(team.id)).length }))),
								h('option', { value: '-' }, fill(t('inNoTeam'), { n: people.filter((person) => !(person.teams || []).length).length }))))),
					shown.length === 0
						? h('div', { style: { ...css.hint, marginTop: 8 } }, t('nobodyHere'))
						: h('ul', { style: usersCss.list }, shown.map((person) => h(Person, { key: person.login, t, me, person, teams, capacity, state, run })))),
				h('section', { style: { marginTop: 20 } },
					h('div', { style: usersCss.heading }, t('limitsTitle')),
					h('div', { style: { ...css.hint, lineHeight: 1.6 } }, t('limitsHelp'),
						defaults && h('span', { 'data-defaults': '' }, ' ' + fill(t('defaults'), { concurrent: defaults.concurrent, daily: defaults.dailyTokens ? fill(t('defaultsDaily'), { n: num(defaults.dailyTokens) }) : t('defaultsNoDaily') })))));
		}

		// Settings > Brand (admins): the server's name and pictures (gate/brand.mjs).
		const BRAND = '/__harness/api/brand';
		async function uploadBrand(slot, file) {
			const r = await fetch(at(BRAND, slot), { method: 'PUT', headers: { 'content-type': file.type || 'application/octet-stream', 'x-harness': '1' }, body: file });
			const j = await r.json().catch(() => ({}));
			if (!r.ok) throw Object.assign(new Error(j && typeof j.error === 'string' ? j.error : 'HTTP ' + r.status), { status: r.status });
			return j;
		}
		// The page's own brand (vertex-brand) follows at once.
		const announceBrand = (brand) => { try { dispatchEvent(new CustomEvent('vertex-brand:changed', { detail: brand })); } catch { /* an old browser: the next load shows it */ } };
		const checker = 'repeating-conic-gradient(rgba(127,127,127,.18) 0% 25%, transparent 0% 50%) 50% / 12px 12px';
		function BrandSlot({ t, slot, image, busy, run, light }) {
			const input = React.useRef(null);
			const dark = /-dark$/.test(slot);
			const label = t('label_' + slot) || image.label;
			return h('li', { style: { ...usersCss.item, display: 'flex', alignItems: 'center', gap: 14 }, 'data-brand-slot': slot },
				h('div', { style: { width: 96, height: 56, flex: 'none', borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
					background: (dark ? '#151517 ' : '#fff ') + checker, color: dark ? '#f9fafb' : '#0f1115', border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.2))' } },
					/^font/.test(slot) ? (image.custom ? h('span', { style: { fontFamily: '"Vertex Brand", sans-serif', fontSize: 26, fontWeight: slot === 'font-bold' ? 700 : 400 } }, 'Aa') : h('span', { style: css.hint }, t('none')))
					: image.url ? h('img', { src: image.url, alt: '', style: { filter: dark && !image.custom && !(light && light.custom) && image.type === 'image/svg+xml' ? 'invert(1)' : undefined, maxWidth: slot === 'background' ? '100%' : 84, maxHeight: slot === 'background' ? '100%' : 44, objectFit: slot === 'background' ? 'cover' : 'contain', display: 'block' } })
						: h('span', { style: css.hint }, t('none'))),
				h('div', { style: { flex: 1, minWidth: 0 } },
					h('div', { style: { fontSize: 14 } }, label, h('span', { style: image.custom ? css.chip : { ...css.chip, background: 'transparent', color: 'var(--dsw-alias-label-tertiary, #6b7280)' } }, image.custom ? t('custom') : light && light.custom ? t('sameAsLight') : t('standard'))),
					h('div', { style: css.hint }, t('hint_' + slot) || image.hint)),
				h('input', { ref: input, type: 'file', accept: (image.accept || []).join(','), style: { display: 'none' }, 'data-brand-file': slot, onChange: (event) => {
					const file = event.target.files && event.target.files[0];
					event.target.value = '';
					if (file) run(() => uploadBrand(slot, file), () => fill(t('replaced'), { label }));
				} }),
				h('div', { style: { ...usersCss.line, flex: 'none' } },
					h('button', { type: 'button', style: usersCss.small, disabled: busy, onClick: () => input.current && input.current.click() }, image.custom ? t('replace') : t('upload')),
					image.custom && h('button', { type: 'button', style: usersCss.small, disabled: busy, 'data-brand-reset': slot, onClick: () => run(() => gateApi('DELETE', at(BRAND, slot)), () => fill(t('resetDone'), { label })) }, t('reset'))));
		}
		// Colors and fonts: one form, saved together; an empty field is Vertex's.
		function BrandLook({ t, data, busy, run }) {
			const colors = data.colors || {}, fonts = data.fonts || {};
			const initial = () => Object.fromEntries([...Object.entries(colors).map(([k, v]) => ['c:' + k, v.value || '']), ...Object.entries(fonts).map(([k, v]) => ['f:' + k, v.value || ''])]);
			const [draft, setDraft] = React.useState(initial);
			const saved = JSON.stringify(initial());
			React.useEffect(() => { setDraft(JSON.parse(saved)); }, [saved]);
			const edit = (key) => (event) => { const value = event.target.value; setDraft((d) => ({ ...d, [key]: value })); };
			const hex = /^#[0-9a-f]{6}$/i;
			const colorRow = (key) => h('div', { key, style: { ...usersCss.line, padding: '8px 0' }, 'data-brand-color': key },
				h('input', { type: 'color', value: hex.test(draft['c:' + key]) ? draft['c:' + key] : '#808080', 'aria-label': t('pick') + ' ' + t('color_' + key), onChange: edit('c:' + key), style: { width: 34, height: 34, padding: 2, border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.3))', borderRadius: 8, background: 'transparent', flex: 'none', opacity: draft['c:' + key] ? 1 : 0.4 } }),
				h('input', { value: draft['c:' + key], onChange: edit('c:' + key), placeholder: '#rrggbb', maxLength: 7, 'aria-label': t('color_' + key), style: { ...usersCss.input, width: 110, fontFamily: 'var(--ds-font-family-code, monospace)' } }),
				h('div', { style: { flex: 1, minWidth: 140 } }, h('div', { style: { fontSize: 14 } }, t('color_' + key)), h('div', { style: css.hint }, t('colorHint_' + key))));
			const fontRow = (key) => h('div', { key, style: { padding: '8px 0' }, 'data-brand-font': key },
				h('div', { style: { fontSize: 14 } }, t('font_' + key)),
				h('input', { value: draft['f:' + key], onChange: edit('f:' + key), placeholder: key === 'code' ? 'JetBrains Mono' : 'Inter', 'aria-label': t('font_' + key), style: { ...usersCss.input, width: '100%', marginTop: 4 } }),
				h('div', { style: css.hint }, t('fontHint_' + key)));
			return h('form', { 'data-brand-look': '', onSubmit: (event) => {
				event.preventDefault();
				const body = { colors: {}, fonts: {} };
				for (const key of Object.keys(colors)) body.colors[key] = draft['c:' + key].trim();
				for (const key of Object.keys(fonts)) body.fonts[key] = draft['f:' + key].trim();
				run(() => gateApi('POST', BRAND, body), () => t('lookSaved'));
			} },
				h('div', { style: usersCss.heading }, t('colorsTitle')),
				h('div', { style: css.hint }, t('colorsHint')),
				Object.keys(colors).map(colorRow),
				h('div', { style: usersCss.heading }, t('fontsTitle')),
				h('div', { style: css.hint }, t('fontsHint')),
				Object.keys(fonts).map(fontRow),
				h('button', { type: 'submit', style: { ...css.btn, marginTop: 8 }, disabled: busy }, t('saveLook')));
		}
		// The theme for everyone (gate/platform-theme.mjs): one of the admin's installed theme plugins, applied to every profile.
		const THEME = '/__harness/api/brand/theme';
		function BrandTheme({ t }) {
			const [data, setData] = React.useState(null);
			const [choice, setChoice] = React.useState('');
			const [busy, setBusy] = React.useState(false);
			const [note, setNote] = React.useState(null);
			const alive = React.useRef(true);
			React.useEffect(() => { alive.current = true; gateApi('GET', THEME).then((j) => { if (alive.current) setData(j); }, (error) => { if (alive.current) setNote({ text: error.message, bad: true }); }); return () => { alive.current = false; }; }, []);
			if (!data) return h('section', { 'data-brand-theme': '' }, h('div', { style: usersCss.heading }, t('themeTitle')), h('div', { style: css.hint }, note ? note.text : t('loading')));
			const installed = data.installed || [], applied = data.applied;
			const picked = installed.find((theme) => theme.name === (choice || (applied && applied.name) || '')) || installed.find((theme) => !theme.problem) || installed[0];
			const run = (method, body, said) => {
				setBusy(true);
				setNote({ text: t('themeWorking') });
				gateApi(method, THEME, body).then((out) => {
					if (!alive.current) return;
					setData(out);
					const failed = (out.failed || []).length ? ' ' + fill(t('themeFailedFor'), { who: out.failed.map((login) => '@' + login).join(', ') }) : '';
					setNote({ text: said(out) + failed });
				}, (error) => { if (alive.current) setNote({ text: error.message, bad: true }); }).then(() => { if (alive.current) setBusy(false); });
			};
			const same = applied && picked && applied.name === picked.name;
			const label = same ? (applied.version !== picked.version ? fill(t('themeUpdate'), { version: picked.version }) : null) : t('themeApply');
			return h('section', { 'data-brand-theme': '', style: { marginBottom: 8 } },
				h('div', { style: usersCss.heading }, t('themeTitle')),
				h('div', { style: { ...css.hint, lineHeight: 1.5 } }, t('themeHint')),
				h('div', { 'data-theme-state': applied ? 'on' : 'off', style: { fontSize: 14, margin: '10px 0 6px' } },
					applied ? [h('span', { key: 'on' }, fill(t('themeOn'), { name: applied.name, version: applied.version })), applied.by && h('span', { key: 'by', style: { ...css.hint, marginLeft: 6 } }, fill(t('themeBy'), { by: applied.by }))] : t('themeOff')),
				installed.length === 0 && h('div', { style: css.hint }, t('themeNone')),
				(installed.length > 0 || applied) && h('div', { style: { ...usersCss.line, flexWrap: 'wrap' } },
						installed.length > 0 && h('select', { value: picked ? picked.name : '', 'aria-label': t('themePick'), 'data-theme-pick': '', disabled: busy, onChange: (event) => setChoice(event.target.value), style: { ...usersCss.input, flex: '1 1 220px', height: 34 } },
							installed.map((theme) => h('option', { key: theme.name, value: theme.name, disabled: Boolean(theme.problem) }, theme.name + ' ' + theme.version))),
						installed.length > 0 && label && h('button', { type: 'button', style: css.btn, 'data-theme-apply': '', disabled: busy || !picked || Boolean(picked.problem), onClick: () => run('POST', { name: picked.name }, (out) => fill(t('themeApplied'), { name: out.applied ? out.applied.name : picked.name })) }, label),
						applied && h('button', { type: 'button', style: { ...css.btn, ...usersCss.danger }, 'data-theme-remove': '', disabled: busy, onClick: () => run('DELETE', undefined, () => t('themeRemoved')) }, t('themeRemove'))),
				picked && picked.problem && h('div', { style: { ...css.hint, ...usersCss.danger } }, fill(t('themeCannot'), { why: picked.problem })),
				picked && picked.description && h('div', { style: { ...css.hint, marginTop: 6 } }, picked.description),
				h('div', { role: note && note.bad ? 'alert' : 'status', 'data-theme-note': '', style: { ...css.hint, minHeight: 18, marginTop: 6, ...(note && note.bad ? usersCss.danger : {}) } }, note ? note.text : ''));
		}
		// Plugins for everyone (gate/plugin-versions.mjs): which of the admin's plugins everyone is kept on, at the admin's version.
		const VERSIONS = '/__harness/api/plugin-versions';
		// A plugin's name as people read it: `@local/sidebar-more` -> `Sidebar more`.
		const pluginTitle = (name) => { const words = String(name).replace(/^@[^/]+\//, '').split(/[-_.]+/).filter(Boolean).join(' '); return words ? words[0].toUpperCase() + words.slice(1) : String(name); };
		// Failures with the same person and reason said once: [{login, names, why}], in first-seen order.
		const groupFailed = (failed) => {
			const groups = new Map();
			for (const f of failed || []) {
				const key = (f.login || '') + '\n' + (f.why || '');
				if (!groups.has(key)) groups.set(key, { login: f.login || '', names: [], why: f.why || '' });
				if (f.name) groups.get(key).names.push(pluginTitle(f.name));
			}
			return [...groups.values()];
		};
		function PluginVersionsSection({ t }) {
			const [data, setData] = React.useState(null);
			const [draft, setDraft] = React.useState({});
			const [busy, setBusy] = React.useState(false);
			const [note, setNote] = React.useState(null);
			const alive = React.useRef(true);
			React.useEffect(() => { alive.current = true; gateApi('GET', VERSIONS).then((j) => { if (alive.current) setData(j); }, (error) => { if (alive.current) setNote({ text: error.message, bad: true }); }); return () => { alive.current = false; }; }, []);
			if (!data) return h('div', { style: css.hint, role: note ? 'alert' : 'status' }, note ? note.text : t('loading'));
			const managed = Object.fromEntries((data.managed || []).map((p) => [p.name, p]));
			const installed = data.installed || [];
			const modeOf = (p) => (Object.hasOwn(draft, p.name) ? draft[p.name] : p.mode || 'off');
			const run = (choices) => {
				setBusy(true);
				setNote({ text: t('working') });
				gateApi('POST', VERSIONS, { plugins: choices }).then((out) => {
					if (!alive.current) return;
					setData(out);
					setDraft({});
					const people = out.people || { done: [], failed: [] };
					const parts = [t('applied')];
					parts.push(people.done.length ? fill(t('changedFor'), { who: people.done.map((d) => '@' + d.login + ' (' + d.plugins.map((p) => pluginTitle(p.name) + ' ' + p.version).join(', ') + ')').join(', ') }) : t('nobody'));
					const failed = people.failed || [];
					for (const g of groupFailed(failed)) parts.push(fill(t('failedFor'), { who: '@' + g.login + (g.names.length ? ' (' + g.names.join(', ') + ')' : ''), why: g.why }));
					if (failed.length) parts.push(t('failedAfter'));
					setNote({ text: parts.join(' '), bad: failed.length > 0 });
				}, (error) => { if (alive.current) setNote({ text: error.message, bad: true }); }).then(() => { if (alive.current) setBusy(false); });
			};
			const choices = Object.fromEntries(installed.map((p) => [p.name, modeOf(p) === 'off' ? null : modeOf(p)]));
			const gone = (data.managed || []).filter((p) => !installed.some((i) => i.name === p.name));
			return h('div', { 'data-plugin-versions': '' },
				h('div', { style: { fontSize: 13, color: 'var(--dsw-alias-label-secondary, #6b7280)', lineHeight: 1.5, marginBottom: 12 } }, t('intro')),
				installed.length === 0 && h('div', { style: css.hint }, t('none')),
				installed.length > 0 && h('ul', { style: usersCss.list }, installed.map((p) => {
					const m = managed[p.name];
					const state = m ? (m.version !== p.version ? fill(t('newer'), { managed: m.version, version: p.version }) : fill(t('everyoneOn'), { version: m.version })) : fill(t('yours'), { version: p.version });
					return h('li', { key: p.name, 'data-plugin': p.name, style: usersCss.item },
						h('div', { style: usersCss.line },
							h('div', { style: { flex: '1 1 220px', minWidth: 0 } },
								h('div', { style: { fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: p.name }, pluginTitle(p.name)),
								h('div', { style: css.hint, 'data-plugin-state': m ? (m.version !== p.version ? 'behind' : 'on') : 'off' }, state)),
							h('select', { value: modeOf(p), disabled: busy, 'aria-label': fill(t('pick'), { name: pluginTitle(p.name) }), 'data-plugin-mode': '', onChange: (event) => { const value = event.target.value; setDraft((d) => ({ ...d, [p.name]: value })); }, style: { ...usersCss.input, flex: '0 1 300px' } },
								['off', 'same', 'everyone'].map((mode) => h('option', { key: mode, value: mode }, t('mode_' + mode))))),
						p.description && h('div', { style: { ...css.hint, marginTop: 6 } }, p.description));
				})),
				gone.length > 0 && h('ul', { style: usersCss.list }, gone.map((p) => h('li', { key: p.name, 'data-plugin': p.name, style: usersCss.item },
					h('div', { style: usersCss.line },
						h('div', { style: { flex: '1 1 220px', minWidth: 0 } },
							h('div', { style: { fontWeight: 500 }, title: p.name }, pluginTitle(p.name)),
							h('div', { style: css.hint }, fill(t('gone'), { version: p.version }))),
						h('button', { type: 'button', style: usersCss.small, disabled: busy, onClick: () => run({ [p.name]: null }) }, t('stop')))))),
				installed.length > 0 && h('button', { type: 'button', style: { ...css.btn, marginTop: 12 }, 'data-plugin-versions-apply': '', disabled: busy, onClick: () => run(choices) }, t('apply')),
				data.by && h('div', { style: { ...css.hint, marginTop: 8 } }, fill(t('by'), { by: data.by })),
				h('div', { role: note && note.bad ? 'alert' : 'status', 'data-plugin-versions-note': '', style: { ...css.hint, minHeight: 18, marginTop: 8, lineHeight: 1.5, ...(note && note.bad ? usersCss.danger : {}) } }, note ? note.text : ''),
				h(AutoUpdateBlock, { t }));
		}
		// Automatic plugin updates (gate/plugin-auto-update.mjs), in the same section.
		const AUTO = '/__harness/api/plugin-auto-update';
		function AutoUpdateBlock({ t }) {
			const [data, setData] = React.useState(null);
			const [draft, setDraft] = React.useState({});
			const [busy, setBusy] = React.useState(false);
			const [note, setNote] = React.useState(null);
			const alive = React.useRef(true);
			React.useEffect(() => { alive.current = true; gateApi('GET', AUTO).then((j) => { if (alive.current) setData(j); }, (error) => { if (alive.current) setNote({ text: error.message, bad: true }); }); return () => { alive.current = false; }; }, []);
			if (!data) return h('div', { style: css.hint, role: note ? 'alert' : 'status' }, note ? note.text : t('loading'));
			const value = { on: data.on, everyHours: data.everyHours, people: data.people, ...draft };
			const dirty = Object.keys(draft).some((k) => draft[k] !== data[k]);
			const send = (method, body, done) => {
				setBusy(true);
				setNote(method === 'POST' ? { text: t('autoRunning') } : null);
				gateApi(method, AUTO, body).then((out) => { if (!alive.current) return; setData(out); setDraft({}); setNote(done ? { text: done } : null); }, (error) => { if (alive.current) setNote({ text: error.message, bad: true }); }).then(() => { if (alive.current) setBusy(false); });
			};
			const list = (items) => items.slice(0, 8).map((d) => (d.login ? '@' + d.login + ' ' : '') + pluginTitle(d.name || '') + (d.to ? ' ' + d.to : '')).join(', ') + (items.length > 8 ? ', …' : '');
			const failedList = (items) => { const groups = groupFailed(items); return groups.slice(0, 6).map((g) => (g.login ? '@' + g.login + ' ' : '') + g.names.join(', ') + (g.why ? ': ' + g.why : '')).join('; ') + (groups.length > 6 ? '; …' : ''); };
			const last = data.last;
			let result = '';
			if (last) {
				const parts = [];
				if (last.done.length) parts.push(fill(t('autoDone'), { count: String(last.done.length), list: list(last.done) }));
				if (last.failed.length) parts.push(fill(t('autoFailed'), { count: String(last.failed.length), list: failedList(last.failed) }));
				result = parts.length ? parts.join('; ') : t('autoNothing');
			}
			const row = { display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' };
			// The box stays beside the first line of a label that wraps.
			const check = { ...row, flexWrap: 'nowrap', alignItems: 'flex-start' };
			return h('div', { 'data-plugin-auto-update': '', style: { marginTop: 24, paddingTop: 16, borderTop: '1px solid var(--dsw-alias-separator-primary, rgba(0,0,0,0.1))' } },
				h('div', { style: { fontWeight: 600, marginBottom: 6 } }, t('autoTitle')),
				h('div', { style: { fontSize: 13, color: 'var(--dsw-alias-label-secondary, #6b7280)', lineHeight: 1.5 } }, t('autoIntro')),
				h('label', { style: check },
					h('input', { type: 'checkbox', style: { flex: 'none', margin: '3px 0 0' }, checked: value.on, disabled: busy, 'data-auto-on': '', onChange: (event) => { const on = event.target.checked; setDraft((d) => ({ ...d, on })); } }),
					h('span', null, t('autoOn'))),
				h('div', { style: row },
					h('span', { style: css.hint }, t('autoEvery')),
					h('select', { value: String(value.everyHours), disabled: busy || !value.on, 'aria-label': t('autoEvery'), 'data-auto-every': '', onChange: (event) => { const everyHours = Number(event.target.value); setDraft((d) => ({ ...d, everyHours })); }, style: { ...usersCss.input, flex: '0 1 200px' } },
						[1, 6, 24].map((hours) => h('option', { key: hours, value: String(hours) }, t('every' + hours))))),
				h('label', { style: check },
					h('input', { type: 'checkbox', style: { flex: 'none', margin: '3px 0 0' }, checked: value.people, disabled: busy || !value.on, 'data-auto-people': '', onChange: (event) => { const people = event.target.checked; setDraft((d) => ({ ...d, people })); } }),
					h('span', null, t('autoPeople'))),
				value.people && value.on && h('div', { style: { ...css.hint, marginTop: 4 } }, t('autoPeopleHint')),
				h('div', { style: row },
					h('button', { type: 'button', style: css.btn, 'data-auto-save': '', disabled: busy || !dirty, onClick: () => send('PUT', value, t('autoSaved')) }, t('autoSave')),
					h('button', { type: 'button', style: usersCss.small, 'data-auto-now': '', disabled: busy || dirty || data.running, onClick: () => send('POST', {}, null) }, t('autoNow'))),
				data.on && data.by && h('div', { style: { ...css.hint, marginTop: 8 } }, fill(t('autoLed'), { by: data.by })),
				h('div', { 'data-auto-last': '', style: { ...css.hint, marginTop: 4, lineHeight: 1.5, ...(last && last.failed.length ? usersCss.danger : {}) } }, last ? fill(t('autoLast'), { when: new Date(last.at).toLocaleString(), result }) : ((data.running || (busy && note && note.text === t('autoRunning'))) ? t('autoChecking') : t('autoNever'))),
				h('div', { role: note && note.bad ? 'alert' : 'status', 'data-auto-note': '', style: { ...css.hint, minHeight: 18, marginTop: 6, ...(note && note.bad ? usersCss.danger : {}) } }, note ? note.text : ''));
		}
		function BrandSection({ t }) {
			const [data, setData] = React.useState(null);
			const [failed, setFailed] = React.useState(false);
			const [note, setNote] = React.useState(null);
			const [busy, setBusy] = React.useState(false);
			const alive = React.useRef(true);
			const refresh = React.useCallback(() => gateApi('GET', BRAND).then((j) => { if (alive.current) { setData(j); setFailed(false); } }, () => { if (alive.current) setFailed(true); }), []);
			React.useEffect(() => { alive.current = true; refresh(); return () => { alive.current = false; }; }, [refresh]);
			const run = (call, said) => {
				setBusy(true);
				return call().then((out) => {
					announceBrand(out);
					if (alive.current) { setData(out); setNote({ text: said(out) }); }
					return true;
				}, (error) => {
					if (alive.current) setNote({ text: error.message, bad: true });
					return false;
				}).then((ok) => { if (alive.current) setBusy(false); return ok; });
			};
			if (failed && !data) return h('div', { style: css.hint, role: 'alert' }, t('failed'));
			if (!data) return h('div', { style: css.hint }, t('loading'));
			const images = data.images || {};
			return h('div', { 'data-harness-brand': '' },
				h('div', { style: { fontSize: 13, color: 'var(--dsw-alias-label-secondary, #6b7280)', lineHeight: 1.5, marginBottom: 12 } }, t('intro')),
				h(BrandTheme, { t }),
				h('form', { 'data-brand-name': '', onSubmit: (event) => {
					event.preventDefault();
					const value = event.currentTarget.elements.name.value.trim();
					run(() => gateApi('POST', BRAND, { name: value }), (out) => fill(t('nameSaved'), { name: out.name }));
				} },
					h('div', { style: usersCss.heading }, t('name')),
					h('div', { style: usersCss.line },
						h('input', { name: 'name', defaultValue: data.customName ? data.name : '', key: data.name, placeholder: data.defaultName || 'Vertex', maxLength: 40, 'aria-label': t('name'), autoComplete: 'off', style: { ...usersCss.input, flex: '1 1 200px' } }),
						h('button', { type: 'submit', style: css.btn, disabled: busy }, t('save'))),
					h('div', { style: css.hint }, t('nameHint'))),
				h('div', { role: note && note.bad ? 'alert' : 'status', 'data-note': '', style: { ...css.hint, minHeight: 18, marginTop: 8, ...(note && note.bad ? usersCss.danger : {}) } }, note ? note.text : ''),
				h('div', { style: usersCss.heading }, t('pictures')),
				h('ul', { style: { ...usersCss.list, marginTop: 8 } }, Object.entries(images).filter(([slot]) => !/^font/.test(slot)).map(([slot, image]) => h(BrandSlot, { key: slot, t, slot, image, busy, run, light: /-dark$/.test(slot) ? images[slot.slice(0, -5)] : null }))),
				h(BrandLook, { t, data, busy, run }),
				h('ul', { style: { ...usersCss.list, marginTop: 8 } }, Object.entries(images).filter(([slot]) => /^font/.test(slot)).map(([slot, image]) => h(BrandSlot, { key: slot, t, slot, image, busy, run }))),
				h('div', { style: { ...css.hint, marginTop: 12 } }, t('appsNote')));
		}

		// A section asked for in the address (`/?settings=<id>`): taken out of the address at once,
		// and opened by the launcher once it knows who is signed in.
		let askedSection = null;
		try {
			const params = new URLSearchParams(location.search), asked = params.get('settings');
			if (asked !== null) {
				params.delete('settings');
				if (/^[a-z0-9-]{1,64}$/.test(asked)) askedSection = asked;
				const query = params.toString();
				history.replaceState(history.state, '', location.pathname + (query ? '?' + query : '') + location.hash);
			}
		} catch { /* no address to read: Settings opens as usual */ }

		// The sidebar-foot launcher, in place of dsh's "More" menu: your GitHub
		// photo and @login, one click to Settings (the shell passes openSettings).
		let meCache = null;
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
			// The section the address asked for (see `askedSection`), once: User access registers when /api/me is read.
			React.useEffect(() => {
				if (!me || !askedSection) return;
				const id = askedSection;
				askedSection = null;
				openSettings(id);
			}, [me, openSettings]);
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
				: h('span', { 'aria-hidden': true, style: { width: 24, height: 24, borderRadius: '50%', flex: 'none', background: 'var(--dsw-alias-state-business-primary,#4d6bfe)', color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 600 } }, me ? me.login[0].toUpperCase() : '');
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
				onMouseEnter: (e) => { e.currentTarget.style.background = 'var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.12))'; },
				onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
			},
				avatar,
				wide && h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, login));
		}

		/** A section under its name, in the size of dsh's own section titles (General, Models). */
		const titled = (t, body) => h(React.Fragment, null,
			h('h2', { style: { margin: '8px 0 16px', fontSize: 18, lineHeight: '28px', fontWeight: 500, color: 'var(--dsw-alias-label-primary, inherit)' } }, t('nav')),
			body);

		/** The icon of a section in the Settings menu; without one dsh shows a gear for each. */
		function sectionIcon(ctx, id, name) {
			const Icon = icons[name];
			if (!Icon) return;
			ctx.slots.inject('settings.section.icon', () => ctx.slots.register({ name: 'settings.section.icon', id }, ({ size }) => h(Icon, { size })));
		}

		function apply(ctx) {
			ctx.effect(() => {
				const disposers = [];
				for (const [locale, dict, ns] of DICTIONARIES) disposers.push(ctx.locale.register(ns, locale, dict));
				return () => { for (const dispose of disposers) dispose(); };
			}, 'harness-account: dictionaries');
			const t = ctx.locale.bind(NS);
			const Section = () => titled(t, h(AccountSection, { t }));
			sectionIcon(ctx, NS, 'IconUserOutlineMedium');
			sectionIcon(ctx, USERS_NS, 'IconUsersOutlineMedium');
			sectionIcon(ctx, BRAND_NS, 'IconPersonalizationOutlineMedium');
			sectionIcon(ctx, VERSIONS_NS, 'IconPluginPinwheelOutlineMedium');
			ctx.slots.inject('settings.section', () => ctx.slots.register({
				name: 'settings.section',
				id: NS,
				order: 1,
				label: () => t('nav'),
				locale: NS,
			}, Section));
			// User access: registered only for an admin, once /api/me says so.
			const tUsers = ctx.locale.bind(USERS_NS);
			ctx.slots.inject('settings.section', () => {
				let live = true, unregister = null;
				loadMe().then((me) => {
					if (!live || !me || me.role !== 'admin') return;
					const Users = () => titled(tUsers, h(UsersSection, { t: tUsers, me }));
					unregister = ctx.slots.register({
						name: 'settings.section',
						id: USERS_NS,
						order: 2,
						label: () => tUsers('nav'),
						locale: USERS_NS,
					}, Users);
				});
				return () => { live = false; if (typeof unregister === 'function') unregister(); };
			});
			// Brand: registered only for an admin, once /api/me says so.
			const tBrand = ctx.locale.bind(BRAND_NS);
			ctx.slots.inject('settings.section', () => {
				let live = true, unregister = null;
				loadMe().then((me) => {
					if (!live || !me || me.role !== 'admin') return;
					unregister = ctx.slots.register({
						name: 'settings.section',
						id: BRAND_NS,
						order: 3,
						label: () => tBrand('nav'),
						locale: BRAND_NS,
					}, () => titled(tBrand, h(BrandSection, { t: tBrand })));
				});
				return () => { live = false; if (typeof unregister === 'function') unregister(); };
			});
			// Plugins for everyone: registered only for an admin, once /api/me says so.
			const tVersions = ctx.locale.bind(VERSIONS_NS);
			ctx.slots.inject('settings.section', () => {
				let live = true, unregister = null;
				loadMe().then((me) => {
					if (!live || !me || me.role !== 'admin') return;
					unregister = ctx.slots.register({
						name: 'settings.section',
						id: VERSIONS_NS,
						order: 4,
						label: () => tVersions('nav'),
						locale: VERSIONS_NS,
					}, () => titled(tVersions, h(PluginVersionsSection, { t: tVersions })));
				});
				return () => { live = false; if (typeof unregister === 'function') unregister(); };
			});
			const Seat = (props) => h(Launcher, { ...props, t });
			ctx.slots.inject('settings.launcher', () => ctx.slots.register({
				name: 'settings.launcher',
				// dsh registers its own launcher (the "More" menu) in this single
				// slot at priority 0. The lowest priority renders, and a second
				// registration at the same priority throws on every page load.
				priority: -1,
			}, Seat));
		}

		return { inject: ['slots', 'locale'], apply };
	},
});
