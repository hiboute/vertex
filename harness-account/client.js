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
					h('button', { type: 'button', style: css.btn, 'data-testid': 'account-plugins', onClick: () => { location.href = '/__harness/plugins'; } }, t('plugins'))),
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
