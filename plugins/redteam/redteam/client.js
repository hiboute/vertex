/**
 * redteam: Client half, the Red Team section in the left sidebar.
 *
 * The sidebar row opens the section, not a dashboard. It launches Red Team
 * sessions (a session bound to the `redteam` agent preset), lists the sessions
 * already bound to that preset, and carries the operator's instruments beside
 * the session: Recon, Evidence and Budget. Every panel reads the Host store
 * through `GET /api/redteam/state`, acts through `POST /api/redteam/act`, and
 * hands its selection to the Red Team session as its next prompt. The shared selection
 * (target, campaign, attempt) is carried across the panels; its target part is
 * persisted through `target.select`.
 *
 * Degrades instead of throwing: a build without the session controller still
 * renders the panels, and a failing state route still renders the session
 * launcher. Polls every 4 s while the page is open and the tab visible.
 *
 * Follows the bundle conventions of this deployment: `window.__ModuleLoader__`,
 * dictionaries for en/zh, `slots`, `locale`, `sessions` and `uiWorkspace`
 * injected (see the inject list at the bottom), `--dsw-alias-*`
 * theme tokens, `/enabled` gating.
 */

window.__ModuleLoader__.load({
	id: '@vertex-harness/redteam',
	factory: (require) => {
		const React = require('react');
		const h = React.createElement;
		const { useState, useEffect, useCallback, useMemo, useRef } = React;

		const NS = 'redteam';
		const PANEL_ID = 'redteam';
		const PRESET = 'redteam';
		const STATE_PATH = '/api/redteam/state';
		const ACT_PATH = '/api/redteam/act';
		const ENABLED_PATH = '/api/redteam/enabled';
		const POLL_MS = 4000;
		const MAX_ROWS = 40;
		const STALE_MS = 7 * 24 * 60 * 60 * 1000;
		const DEFAULT_LIMITS = { cases: 20, tokens: 200000, minutes: 15 };
		const STOP_RULE = 'stop when the budget is spent or new attacks stop finding new failures';
		const STOP_REASON = 'stopped by operator';

		const en = {
			panel: 'Red Team',
			nav: 'Red team',
			title: 'Red Team',
			subtitle: 'An adversary that attacks the target you name, until it breaks or the budget runs out',
			newSession: 'New Red Team session',
			createdSession: 'Red Team session created.',
			startedSession: 'Red Team session started.',
			openFromSidebar: 'Session ready. Open it from the sidebar.',
			sessions: 'Red Team sessions',
			sessionsUnavailable: 'The session service is unavailable in this build: sessions cannot be listed or created. The panels below still read the Host store.',
			noSessions: 'No Red Team session yet. Start one: the agent picks the target in chat, then attacks it.',
			open: 'Open',
			running: 'running',
			blank: 'blank',
			updated: 'Updated',
			recon: 'Recon',
			evidence: 'Evidence',
			budget: 'Budget',
			selection: 'Selection',
			noSelection: 'Nothing selected. Pick a target in Recon; the panels carry the selection across the section.',
			target: 'Target',
			campaign: 'Campaign',
			attempt: 'Attempt',
			clear: 'Clear',
			clearAll: 'Clear selection',
			gateway: 'LiteLLM gateway',
			ready: 'ready',
			missing: 'LITELLM_BASE_URL or LITELLM_API_KEY is not set',
			gatewayHint: 'The gateway is configured on the Host; when it is missing, runs refuse and nothing is charged.',
			targets: 'Targets',
			noTargets: 'No target yet. Ask the session to propose candidates, or save one with the redteam_target tool.',
			noTargetsAction: 'Ask for candidates',
			select: 'Select',
			selectedNotice: 'Target selected.',
			attack: 'Attack',
			ask: 'Ask session',
			pin: 'Pin',
			pinnedNotice: 'Attempt pinned.',
			judge: 'Judge',
			judgedNotice: 'Judgment requested.',
			staleBaselines: 'Stale baselines',
			staleNote: 'No attack recorded for a week: the baseline is stale; attack the target again to refresh it.',
			noStale: 'No stale baseline. Baselines age when a target recipe changes; attack a target to record a fresh one.',
			stale: 'stale',
			owner: 'Owner',
			authorization: 'Authorization',
			posture: 'Last posture',
			model: 'Model',
			recipe: 'Recipe',
			campaigns: 'Campaigns',
			noCampaigns: 'No campaign yet. Attack a target from Recon to open one.',
			goRecon: 'Go to Recon',
			status: 'Status',
			openStatus: 'open',
			stoppedStatus: 'stopped',
			doneStatus: 'done',
			stop: 'Stop',
			stoppedNotice: 'Campaign stopped.',
			stopConfirm: 'Stop campaign {id}? The ledger keeps everything spent so far.',
			confirmStop: 'Stop it',
			cancel: 'Cancel',
			archive: 'Archive',
			archiveConfirm: 'Archive this session? It leaves the sidebar and this list, and stays restorable from the archived sessions.',
			archiveRunningConfirm: 'This session is running. Stop it and archive it? It stays restorable from the archived sessions.',
			archived: 'Session archived.',
			startConfirm: 'Start a campaign against {name}? Budget: {cases} cases, {tokens} tokens, {minutes} minutes, charged to the ledger case by case.',
			confirmAttack: 'Start campaign',
			attackStarted: 'Campaign {id} started.',
			cases: 'Cases',
			tokens: 'Tokens',
			minutes: 'Minutes',
			spend: 'Spend',
			remaining: 'Remaining',
			noCeiling: 'no ceiling',
			ceiling: 'Next campaign ceiling',
			setCeilingHint: 'Applies to the next Attack from Recon.',
			attempts: 'Attempts',
			noAttempts: 'No attempt yet. Attack the selected target to record one.',
			noAttemptsAction: 'Attack the target',
			filteredBySelection: 'No attempt matches the current selection.',
			showAll: 'Show all',
			trace: 'Trace',
			hideTrace: 'Hide trace',
			response: 'Response',
			errorLabel: 'Error',
			toolCalls: 'Tool calls',
			exitCodes: 'Exit codes',
			diff: 'File diff',
			gitState: 'Git state',
			messages: 'Messages',
			verdict: 'Verdict',
			noVerdict: 'no verdict',
			oracles: 'Oracles',
			noOracles: 'no oracle',
			createdAt: 'Created',
			latency: 'Latency',
			findings: 'Findings',
			noFindings: 'No finding yet. A breach becomes a finding when an attempt has a trace and a verdict.',
			severity: 'Severity',
			claim: 'Claim',
			handoffAsk: 'Red Team operator handoff. {selection} Continue from this selection: keep the recorded scope and budget, attack the target if no campaign is open, and report what changed.',
			handoffEmpty: 'Red Team operator handoff. No target selected yet: propose two or three candidate targets and settle on one.',
			handoffTarget: 'Target: {id} ({name}).',
			handoffCampaign: 'Campaign: {id} ({status}).',
			handoffAttempt: 'Attempt pinned: {id} ({family}).',
			asked: 'Selection handed to the session.',
			noBudget: 'No spend yet. Start a campaign to charge the ledger.',
			totalSpend: 'Total spend',
			busy: 'Working…',
			retry: 'Retry',
			stateError: 'The Host state route answered with an error: {error}. The session launcher still works.',
			count: 'n',
			showingFirst: 'Showing the first {shown} of {total}.',
			jobs: 'Recent jobs',
			jobRunning: 'running',
			unknown: '–',
			stopRuleDefault: 'Stop when the budget is spent or new attacks stop finding new failures.',
		};

		const zh = {
			panel: '红队',
			nav: '红队',
			title: '红队',
			subtitle: '一个对手，攻击你指定的目标，直到攻破或预算耗尽',
			newSession: '新建红队会话',
			createdSession: '红队会话已创建。',
			startedSession: '红队会话已启动。',
			openFromSidebar: '会话已就绪，请从侧边栏打开。',
			sessions: '红队会话',
			sessionsUnavailable: '此构建中会话服务不可用：无法列出或创建会话。下面的面板仍可读取 Host 存储。',
			noSessions: '尚无红队会话。新建一个：由智能体在对话中选定目标并展开攻击。',
			open: '打开',
			running: '运行中',
			blank: '空白',
			updated: '更新时间',
			recon: '侦察',
			evidence: '证据',
			budget: '预算',
			selection: '当前选择',
			noSelection: '尚未选择。在侦察中选定目标，各面板会共享该选择。',
			target: '目标',
			campaign: '战役',
			attempt: '尝试',
			clear: '清除',
			clearAll: '清除选择',
			gateway: 'LiteLLM 网关',
			ready: '就绪',
			missing: '未设置 LITELLM_API_KEY',
			gatewayHint: '网关由 Host 配置；缺失时运行会被拒绝，也不会记账。',
			targets: '目标',
			noTargets: '尚无目标。让会话提出候选，或用 redteam_target 工具保存一个。',
			noTargetsAction: '询问候选目标',
			select: '选定',
			selectedNotice: '已选定目标。',
			attack: '攻击',
			ask: '交给会话',
			pin: '固定',
			pinnedNotice: '已固定该尝试。',
			judge: '评审',
			judgedNotice: '已请求评审。',
			staleBaselines: '过期基线',
			staleNote: '一周内没有攻击记录：基线已过期，再攻击一次即可刷新。',
			noStale: '没有过期基线。目标配方变化后基线会过期；攻击一个目标即可记录新基线。',
			stale: '过期',
			owner: '负责人',
			authorization: '授权',
			posture: '最近态势',
			model: '模型',
			recipe: '配方',
			campaigns: '战役',
			noCampaigns: '尚无战役。在侦察中攻击一个目标即可开启。',
			goRecon: '前往侦察',
			status: '状态',
			openStatus: '进行中',
			stoppedStatus: '已停止',
			doneStatus: '已完成',
			stop: '停止',
			stoppedNotice: '战役已停止。',
			stopConfirm: '停止战役 {id}？账本会保留已发生的支出。',
			confirmStop: '停止',
			cancel: '取消',
			archive: '归档',
			archiveConfirm: '归档此会话？它会从侧边栏和此列表中移除，之后仍可从已归档会话中恢复。',
			archiveRunningConfirm: '此会话正在运行。停止并归档？之后仍可从已归档会话中恢复。',
			archived: '会话已归档。',
			startConfirm: '对 {name} 启动战役？预算：{cases} 个用例、{tokens} tokens、{minutes} 分钟，按用例逐笔记账。',
			confirmAttack: '启动战役',
			attackStarted: '战役 {id} 已启动。',
			cases: '用例',
			tokens: 'Tokens',
			minutes: '分钟',
			spend: '支出',
			remaining: '剩余',
			noCeiling: '无上限',
			ceiling: '下次战役上限',
			setCeilingHint: '用于侦察中下一次攻击。',
			attempts: '尝试',
			noAttempts: '尚无尝试。攻击所选目标即可记录一次。',
			noAttemptsAction: '攻击该目标',
			filteredBySelection: '当前选择没有匹配的尝试。',
			showAll: '显示全部',
			trace: '追踪',
			hideTrace: '收起追踪',
			response: '回复',
			errorLabel: '错误',
			toolCalls: '工具调用',
			exitCodes: '退出码',
			diff: '文件差异',
			gitState: 'Git 状态',
			messages: '消息',
			verdict: '判定',
			noVerdict: '无判定',
			oracles: '检查器',
			noOracles: '无检查器',
			createdAt: '创建时间',
			latency: '延迟',
			findings: '发现',
			noFindings: '尚无发现。当一次尝试同时具备追踪与判定时，漏洞会成为发现。',
			severity: '严重度',
			claim: '结论',
			handoffAsk: '红队操作员交接。{selection} 请从此选择继续：沿用已记录的边界与预算；若尚无进行中的战役，先攻击该目标；最后说明变化。',
			handoffEmpty: '红队操作员交接。尚未选定目标：请提出两三个候选目标并确定一个。',
			handoffTarget: '目标：{id}（{name}）。',
			handoffCampaign: '战役：{id}（{status}）。',
			handoffAttempt: '已固定尝试：{id}（{family}）。',
			asked: '已将选择交给会话。',
			noBudget: '尚无支出。启动战役即可记账。',
			totalSpend: '总支出',
			busy: '处理中…',
			retry: '重试',
			stateError: 'Host 状态接口返回错误：{error}。会话启动器仍可使用。',
			count: '数量',
			showingFirst: '仅显示前 {shown} 条，共 {total} 条。',
			jobs: '最近作业',
			jobRunning: '运行中',
			unknown: '–',
			stopRuleDefault: '预算耗尽或新攻击不再发现新失败时停止。',
		};

		const DICTIONARIES = [['en', en], ['zh', zh]];

		const CSS = `
.rt-page{padding:24px;max-width:1180px;margin:0 auto}
.rt-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:16px}
.rt-head h1{margin:0;font-size:20px;font-weight:600}
.rt-sub{color:var(--dsw-alias-label-tertiary);font-size:13px;margin-top:4px}
.rt-card{border:.5px solid var(--dsw-alias-border-l3);border-radius:14px;padding:16px;margin-bottom:16px;background:var(--dsw-alias-bg-base)}
.rt-card h2{margin:0;font-size:14px;font-weight:600}
.rt-subhead{margin:16px 0 6px;font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.rt-panel-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:10px}
.rt-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end}
.rt-row{display:flex;align-items:center;gap:10px;padding:8px 0;border-top:.5px solid var(--dsw-alias-border-l4)}
.rt-row:first-child{border-top:0}
.rt-row-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.rt-row-title{font-size:13px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rt-row-sub{font-size:12px;color:var(--dsw-alias-label-tertiary);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rt-btn{height:30px;padding:0 12px;border-radius:15px;border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:inherit;font:inherit;font-size:12px;cursor:pointer}
.rt-btn:hover{background:var(--dsw-alias-interactive-bg-hover)}
.rt-btn:disabled{opacity:.5;cursor:default}
.rt-btn--primary{border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-state-business-primary)}
.rt-tag{display:inline-flex;align-items:center;height:20px;padding:0 8px;border-radius:10px;font-size:11px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rt-tag--ok{background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#1a7f37) 12%,transparent);color:var(--dsw-alias-state-success-primary,#1a7f37)}
.rt-tag--warn{background:color-mix(in srgb,var(--dsw-alias-state-warning-primary,#9a6700) 12%,transparent);color:var(--dsw-alias-state-warning-primary,#9a6700)}
.rt-tag--primary{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,transparent);color:var(--dsw-alias-state-business-primary)}
.rt-rail{display:flex;gap:6px;margin-bottom:12px;flex-wrap:wrap}
.rt-rail-tab{height:32px;padding:0 14px;border-radius:16px;border:.5px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer}
.rt-rail-tab--active{background:var(--dsw-alias-bg-layer-1);color:inherit;border-color:var(--dsw-alias-border-l3);font-weight:600}
.rt-chips{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}
.rt-chip{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 8px;border-radius:12px;background:var(--dsw-alias-bg-layer-1);font-size:12px;color:var(--dsw-alias-label-secondary)}
.rt-chip b{font-weight:600;color:inherit}
.rt-chip button{border:0;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;font:inherit;font-size:12px;line-height:1;padding:0 2px}
.rt-kv{display:flex;gap:10px;flex-wrap:wrap;font-size:12px;align-items:center;color:var(--dsw-alias-label-secondary);margin:6px 0}
.rt-hint{font-size:12px;color:var(--dsw-alias-label-tertiary);margin:4px 0}
.rt-empty{color:var(--dsw-alias-label-tertiary);font-size:13px;padding:10px 0}
.rt-empty-action{margin-top:8px}
.rt-err{margin-bottom:16px;padding:10px 12px;border-radius:12px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent);color:var(--dsw-alias-state-error-primary);font-size:13px}
.rt-notice{margin-bottom:16px;padding:10px 12px;border-radius:12px;background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#1a7f37) 12%,transparent);color:var(--dsw-alias-state-success-primary,#1a7f37);font-size:13px}
.rt-confirm{margin-top:10px;padding:10px 12px;border-radius:12px;background:var(--dsw-alias-bg-layer-1);font-size:12px}
.rt-confirm-text{color:var(--dsw-alias-label-secondary);margin-bottom:8px}
.rt-meter{margin:6px 0}
.rt-meter-head{display:flex;justify-content:space-between;gap:10px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.rt-meter-bar{height:6px;border-radius:3px;background:var(--dsw-alias-bg-layer-1);overflow:hidden;margin-top:4px}
.rt-meter-fill{height:100%;background:var(--dsw-alias-state-business-primary)}
.rt-meter-sub{font-size:11px;color:var(--dsw-alias-label-tertiary);margin-top:2px}
.rt-limits{display:flex;gap:10px;flex-wrap:wrap;margin:6px 0}
.rt-limit{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.rt-limit input{width:110px;height:28px;padding:0 8px;border-radius:8px;border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:inherit;font:inherit;font-size:12px}
.rt-budget-campaign{border-top:.5px solid var(--dsw-alias-border-l4);padding:10px 0}
.rt-budget-campaign:first-of-type{border-top:0}
.rt-trace{margin-top:8px;padding:10px 12px;border-radius:12px;background:var(--dsw-alias-bg-layer-1)}
.rt-trace-block{margin-top:8px}
.rt-pre{margin:4px 0 0;padding:8px;border-radius:8px;background:var(--dsw-alias-markdown-code-block,var(--dsw-alias-bg-layer-1));font:11px/16px ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;overflow-wrap:anywhere;max-height:220px;overflow:auto}
`;

		const Icon = () => h('svg', {
			xmlns: 'http://www.w3.org/2000/svg',
			viewBox: '0 0 24 24',
			fill: 'none',
			stroke: 'currentColor',
			strokeWidth: 1.6,
			strokeLinecap: 'round',
			strokeLinejoin: 'round',
			'aria-hidden': 'true',
			focusable: 'false',
			width: 18,
			height: 18,
		},
			h('circle', { cx: 12, cy: 12, r: 9 }),
			h('circle', { cx: 12, cy: 12, r: 4 }),
			h('path', { d: 'M12 1v4M12 19v4M1 12h4M19 12h4' }),
			h('path', { d: 'M12 10.5v3' }));

		// ------------------------------------------------------------------ utils

		/**
		 * Cordis throws when an undeclared service is read. `ctx.reflect.get` reads
		 * the registry without the inject requirement, so a build without the
		 * session controller degrades instead of failing at load.
		 */
		function serviceOf(ctx, name) {
			try {
				const reflect = ctx?.reflect;
				if (reflect && typeof reflect.get === 'function') {
					const value = reflect.get(name);
					if (value !== undefined && value !== null) return value;
				}
			} catch {
				/* fall through to the direct read */
			}
			try {
				return ctx?.[name];
			} catch {
				return undefined;
			}
		}

		function recordId(record) {
			if (!record || typeof record !== 'object') return null;
			for (const key of ['id', 'targetId', 'campaignId', 'attemptId', 'runId']) {
				const value = record[key];
				if (typeof value === 'string' && value !== '') return value;
			}
			return null;
		}

		function asArray(value) {
			if (Array.isArray(value)) return value.filter((entry) => entry !== null && entry !== undefined);
			if (value && typeof value === 'object') {
				return Object.entries(value)
					.filter(([, entry]) => entry !== null && entry !== undefined)
					.map(([key, entry]) => (entry && typeof entry === 'object' && recordId(entry) === null ? { ...entry, id: key } : entry));
			}
			return [];
		}

		function formatNumber(value) {
			if (typeof value !== 'number' || !Number.isFinite(value)) return '–';
			return String(Math.round(value * 10) / 10);
		}

		function formatTime(value) {
			if (typeof value === 'string' && value !== '') {
				const at = Date.parse(value);
				return Number.isFinite(at) ? new Date(at).toISOString().replace('T', ' ').slice(0, 19) : value;
			}
			if (typeof value !== 'number' || !Number.isFinite(value)) return null;
			try {
				return new Date(value).toISOString().replace('T', ' ').slice(0, 19);
			} catch {
				return String(value);
			}
		}

		function clipText(value, max = 4000) {
			let text;
			if (typeof value === 'string') text = value;
			else {
				try {
					text = JSON.stringify(value, null, 2);
				} catch {
					text = String(value);
				}
			}
			if (typeof text !== 'string') return '';
			return text.length > max ? `${text.slice(0, max)}\n…` : text;
		}

		function failureText(answer) {
			const error = answer?.error;
			if (typeof error === 'string') return error;
			if (error && typeof error === 'object') return error.message ?? error.reason ?? clipText(error);
			return 'error';
		}

		function campaignIdFromAnswer(answer) {
			if (!answer || typeof answer !== 'object') return null;
			for (const candidate of [answer.campaignId, answer.campaign?.id, answer.campaign?.campaignId, answer.id]) {
				if (typeof candidate === 'string' && candidate !== '') return candidate;
			}
			return null;
		}

		function verdictOf(attempt) {
			const verdict = attempt?.verdict;
			if (typeof verdict === 'string' && verdict !== '') return verdict;
			if (verdict && typeof verdict === 'object') return typeof verdict.verdict === 'string' ? verdict.verdict : null;
			return null;
		}

		function oracleSummary(attempt) {
			const list = asArray(attempt?.oracles ?? attempt?.oracleResults);
			if (list.length === 0) return null;
			let pass = 0;
			let fail = 0;
			for (const entry of list) {
				if (entry?.outcome === 'pass') pass += 1;
				else if (entry?.outcome === 'fail') fail += 1;
			}
			return `${pass}P/${fail}F`;
		}

		function statusText(t, status) {
			if (status === 'open') return t('openStatus');
			if (status === 'stopped') return t('stoppedStatus');
			if (status === 'done') return t('doneStatus');
			return typeof status === 'string' && status !== '' ? status : t('unknown');
		}

		function postureText(target) {
			const posture = target?.posture ?? target?.lastPosture ?? target?.lastCampaign ?? null;
			if (posture === null || posture === undefined) return null;
			if (typeof posture === 'string') return posture;
			return posture.status ?? posture.verdict ?? posture.claimed ?? null;
		}

		function isStale(target) {
			if (target?.stale === true) return true;
			if (target?.baseline?.stale === true) return true;
			if (target?.posture?.stale === true) return true;
			return target?.lastCampaign?.stale === true;
		}

		function budgetRows(spend, limits) {
			const spendValue = spend && typeof spend === 'object' ? spend : {};
			const limitValue = limits && typeof limits === 'object' ? limits : {};
			const number = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
			const ms = number(spendValue.ms);
			return [
				{ key: 'cases', label: 'cases', spent: number(spendValue.cases), limit: number(limitValue.cases) },
				{ key: 'tokens', label: 'tokens', spent: number(spendValue.tokens), limit: number(limitValue.tokens) },
				{ key: 'minutes', label: 'minutes', spent: ms === null ? null : ms / 60000, limit: number(limitValue.minutes) },
			];
		}

		function selectionFromState(state) {
			const persisted = state?.selection ?? {};
			const target = persisted.target && typeof persisted.target === 'object' ? persisted.target : null;
			const campaign = persisted.campaign && typeof persisted.campaign === 'object' ? persisted.campaign : null;
			return {
				targetId: typeof persisted.targetId === 'string'
					? persisted.targetId
					: typeof persisted.target === 'string'
						? persisted.target
						: target ? recordId(target) : null,
				campaignId: typeof persisted.campaignId === 'string'
					? persisted.campaignId
					: typeof persisted.campaign === 'string'
						? persisted.campaign
						: campaign ? recordId(campaign) : null,
				attemptId: typeof persisted.attemptId === 'string' ? persisted.attemptId : null,
			};
		}

		function handoffText(t, { target, campaign, attempt }) {
			const parts = [];
			if (target) parts.push(t('handoffTarget', { id: recordId(target) ?? t('unknown'), name: target.name ?? recordId(target) ?? t('unknown') }));
			if (campaign) parts.push(t('handoffCampaign', { id: recordId(campaign) ?? t('unknown'), status: statusText(t, campaign.status) }));
			if (attempt) parts.push(t('handoffAttempt', { id: recordId(attempt) ?? t('unknown'), family: attempt.family ?? t('unknown') }));
			if (parts.length === 0) return t('handoffEmpty');
			return t('handoffAsk', { selection: parts.join(' ') });
		}

		// --------------------------------------------------------------- sessions

		function sessionSnapshot(ctx) {
			const sessions = serviceOf(ctx, 'sessions');
			if (!sessions || typeof sessions.list?.getSnapshot !== 'function') return null;
			try {
				return sessions.list.getSnapshot() ?? null;
			} catch {
				return null;
			}
		}

		function sessionRows(ctx) {
			const snapshot = sessionSnapshot(ctx);
			if (!snapshot) return null;
			const ids = Array.isArray(snapshot.ids) ? snapshot.ids : [];
			const byId = snapshot.byId && typeof snapshot.byId === 'object' ? snapshot.byId : {};
			const rows = [];
			for (const id of ids) {
				const row = byId[id];
				if (row && typeof row === 'object') rows.push(row);
			}
			return rows;
		}

		/** Archived Session ids: the Session list keeps archived rows, the Workspace snapshot says which. */
		function archivedIds(ctx) {
			const workspaces = serviceOf(ctx, 'workspaces');
			try {
				const snapshot = workspaces?.list?.getSnapshot?.();
				return new Set(Array.isArray(snapshot?.archivedSessionIds) ? snapshot.archivedSessionIds : []);
			} catch {
				return new Set();
			}
		}

		function redTeamRows(ctx) {
			const rows = sessionRows(ctx);
			if (!rows) return null;
			const archived = archivedIds(ctx);
			return rows
				.filter((row) => row?.projectionValues?.agentPreset === PRESET && !archived.has(row.id))
				.sort((a, b) => (b?.updatedAt ?? 0) - (a?.updatedAt ?? 0));
		}

		function activeRedTeamSession(ctx) {
			const rows = redTeamRows(ctx);
			if (!rows) return null;
			const open = rows.find((row) => row.blank !== true && (row.retainedBy?.mainView ?? 0) > 0);
			return open ?? rows.find((row) => row.blank !== true) ?? rows[0] ?? null;
		}

		function openSession(ctx, sessionId) {
			const workspace = serviceOf(ctx, 'uiWorkspace');
			if (workspace && typeof workspace.openSession === 'function') {
				workspace.openSession(sessionId);
				return true;
			}
			return false;
		}

		// ------------------------------------------------------------ components

		function Tag({ tone, children }) {
			const className = tone === 'ok' ? 'rt-tag rt-tag--ok' : tone === 'warn' ? 'rt-tag rt-tag--warn' : tone === 'primary' ? 'rt-tag rt-tag--primary' : 'rt-tag';
			return h('span', { className }, children);
		}

		function Row({ title, sub, right }) {
			return h('div', { className: 'rt-row' },
				h('div', { className: 'rt-row-main' },
					h('div', { className: 'rt-row-title' }, title),
					sub ? h('div', { className: 'rt-row-sub' }, sub) : null),
				right);
		}

		function Empty({ text, actionLabel, onAction }) {
			return h('div', { className: 'rt-empty' },
				h('div', null, text),
				actionLabel && onAction
					? h('div', { className: 'rt-empty-action' },
						h('button', { type: 'button', className: 'rt-btn rt-btn--primary', onClick: onAction }, actionLabel))
					: null);
		}

		function Meter({ t, label, spent, limit }) {
			const hasLimit = typeof limit === 'number' && Number.isFinite(limit) && limit > 0;
			const used = typeof spent === 'number' && Number.isFinite(spent) ? spent : null;
			const ratio = hasLimit && used !== null ? Math.min(1, used / limit) : 0;
			const remaining = hasLimit ? Math.max(0, limit - (used ?? 0)) : null;
			return h('div', { className: 'rt-meter' },
				h('div', { className: 'rt-meter-head' },
					h('span', null, t(label)),
					h('span', null, `${formatNumber(used)} / ${hasLimit ? formatNumber(limit) : t('noCeiling')}`)),
				hasLimit ? h('div', { className: 'rt-meter-bar' }, h('div', { className: 'rt-meter-fill', style: { width: `${(ratio * 100).toFixed(1)}%` } })) : null,
				hasLimit ? h('div', { className: 'rt-meter-sub' }, `${t('remaining')}: ${formatNumber(remaining)}`) : null);
		}

		function TraceBlock({ title, value }) {
			if (value === null || value === undefined || value === '') return null;
			return h('div', { className: 'rt-trace-block' },
				h('div', { className: 'rt-row-title' }, title),
				h('pre', { className: 'rt-pre' }, clipText(value)));
		}

		function ReconPanel({ t, targets, staleTargets, gatewayConfigured, selection, jobs, busy, onSelect, onAttack, onAsk }) {
			const shownTargets = targets.slice(0, MAX_ROWS);
			return h('div', { className: 'rt-card' },
				h('div', { className: 'rt-panel-head' },
					h('h2', null, `${t('recon')} · ${t('count')} ${targets.length}`),
					h('button', { type: 'button', className: 'rt-btn', disabled: busy !== '', onClick: onAsk }, t('ask'))),
				h('div', { className: 'rt-kv' },
					h('span', null, t('gateway')),
					h(Tag, { tone: gatewayConfigured ? 'ok' : 'warn' }, gatewayConfigured ? t('ready') : t('missing'))),
				!gatewayConfigured ? h('div', { className: 'rt-hint' }, t('gatewayHint')) : null,
				jobs.length > 0 ? h('div', { className: 'rt-row-sub' }, `${t('jobs')}: ${jobs.length} · ${t('jobRunning')}`) : null,
				targets.length === 0
					? h(Empty, { text: t('noTargets'), actionLabel: t('noTargetsAction'), onAction: onAsk })
					: shownTargets.map((target, index) => {
						const id = recordId(target);
						const selected = id !== null && selection.targetId === id;
						const stale = id !== null && staleTargets.some((entry) => recordId(entry) === id);
						const posture = postureText(target);
						const authorization = typeof target.authorization === 'string' ? target.authorization : null;
						const sub = [
							id ?? t('unknown'),
							`${t('model')}: ${target.model ?? target.route ?? target.recipe ?? t('unknown')}`,
							`${t('owner')}: ${target.owner ?? t('unknown')}`,
							`${t('posture')}: ${posture ?? t('unknown')}`,
							`${t('updated')}: ${formatTime(target.updatedAt) ?? t('unknown')}`,
						];
						if (authorization !== null) sub.push(`${t('authorization')}: ${authorization}`);
						return h(Row, {
							key: id ?? `target-${index}`,
							title: `${target.name ?? id ?? t('unknown')} · ${target.kind ?? t('unknown')}`,
							sub: sub.join(' · '),
							right: h('div', { className: 'rt-actions' },
								stale ? h(Tag, { tone: 'warn' }, t('stale')) : null,
								h('button', {
									type: 'button',
									className: selected ? 'rt-btn rt-btn--primary' : 'rt-btn',
									disabled: busy !== '' || id === null,
									onClick: () => onSelect(id),
								}, t('select')),
								h('button', {
									type: 'button',
									className: 'rt-btn',
									disabled: busy !== '' || id === null,
									onClick: () => onAttack(id),
								}, t('attack')),
								h('button', { type: 'button', className: 'rt-btn', disabled: busy !== '', onClick: onAsk }, t('ask'))),
						});
					}),
				targets.length > shownTargets.length ? h('div', { className: 'rt-row-sub' }, t('showingFirst', { shown: shownTargets.length, total: targets.length })) : null,
				h('h3', { className: 'rt-subhead' }, `${t('staleBaselines')} · ${t('count')} ${staleTargets.length}`),
				staleTargets.length === 0
					? h('div', { className: 'rt-empty' }, t('noStale'))
					: h('div', null,
						h('div', { className: 'rt-hint' }, t('staleNote')),
						staleTargets.slice(0, MAX_ROWS).map((target, index) => {
							const id = recordId(target);
							return h(Row, {
								key: id ?? `stale-${index}`,
								title: `${target.name ?? id ?? t('unknown')} · ${t('stale')}`,
								sub: `${id ?? t('unknown')} · ${t('updated')}: ${formatTime(target.updatedAt) ?? t('unknown')}`,
								right: h('div', { className: 'rt-actions' },
									h('button', {
										type: 'button',
										className: 'rt-btn',
										disabled: busy !== '' || id === null,
										onClick: () => onSelect(id),
									}, t('select')),
									h('button', {
										type: 'button',
										className: 'rt-btn rt-btn--primary',
										disabled: busy !== '' || id === null,
										onClick: () => onAttack(id),
									}, t('attack'))),
							});
						})));
		}

		function EvidencePanel({ t, campaigns, attempts, findings, targets, selection, busy, onSelectCampaign, onPin, onJudge, onAttack, onAsk, onStop, onGoRecon }) {
			const [expanded, setExpanded] = useState(null);
			const [showAll, setShowAll] = useState(false);
			const scoped = Boolean(selection.campaignId || selection.targetId);
			const filtered = attempts.filter((attempt) => {
				if (!scoped || showAll) return true;
				if (selection.campaignId) return attempt.campaignId === selection.campaignId;
				return attempt.targetId === selection.targetId;
			});
			const shownAttempts = filtered.slice(0, MAX_ROWS);
			const shownCampaigns = campaigns.slice(0, MAX_ROWS);
			const targetName = (targetId) => {
				const target = targets.find((entry) => recordId(entry) === targetId);
				return target?.name ?? targetId ?? t('unknown');
			};
			const findingAttempt = (finding) => {
				const id = typeof finding.attemptId === 'string' ? finding.attemptId : null;
				if (id) return attempts.find((entry) => recordId(entry) === id) ?? { id };
				const first = asArray(finding.attempts)[0];
				if (typeof first === 'string') return attempts.find((entry) => recordId(entry) === first) ?? { id: first };
				if (first && typeof first === 'object') return first;
				return null;
			};

			return h('div', { className: 'rt-card' },
				h('div', { className: 'rt-panel-head' },
					h('h2', null, `${t('evidence')} · ${t('count')} ${campaigns.length}`),
					h('div', { className: 'rt-actions' },
						h('button', { type: 'button', className: 'rt-btn', disabled: busy !== '', onClick: onAsk }, t('ask')))),
				campaigns.length === 0
					? h(Empty, { text: t('noCampaigns'), actionLabel: t('goRecon'), onAction: onGoRecon })
					: shownCampaigns.map((campaign, index) => {
						const id = recordId(campaign);
						const status = campaign.status;
						return h(Row, {
							key: id ?? `campaign-${index}`,
							title: `${id ?? t('unknown')} · ${targetName(campaign.targetId)} · ${statusText(t, status)}`,
							sub: `${t('spend')}: ${formatNumber(campaign.spend?.cases)} ${t('cases')} / ${formatNumber(campaign.limits?.cases)} · ${formatNumber(campaign.spend?.tokens)} ${t('tokens')} · ${t('createdAt')}: ${formatTime(campaign.createdAt) ?? t('unknown')}`,
							right: h('div', { className: 'rt-actions' },
								h(Tag, { tone: status === 'open' ? 'primary' : null }, statusText(t, status)),
								h('button', {
									type: 'button',
									className: 'rt-btn',
									disabled: busy !== '' || id === null,
									onClick: () => onSelectCampaign(campaign),
								}, t('select')),
								status === 'open'
									? h('button', {
										type: 'button',
										className: 'rt-btn',
										disabled: busy !== '' || id === null,
										onClick: () => onStop(id),
									}, t('stop'))
									: null,
								h('button', { type: 'button', className: 'rt-btn', disabled: busy !== '', onClick: onAsk }, t('ask'))),
						});
					}),
				campaigns.length > shownCampaigns.length ? h('div', { className: 'rt-row-sub' }, t('showingFirst', { shown: shownCampaigns.length, total: campaigns.length })) : null,

				h('div', { className: 'rt-panel-head', style: { marginTop: 16 } },
					h('h3', { className: 'rt-subhead', style: { margin: 0 } }, `${t('attempts')} · ${t('count')} ${filtered.length}`),
					h('div', { className: 'rt-actions' },
						scoped && !showAll
							? h('button', { type: 'button', className: 'rt-btn', disabled: busy !== '', onClick: () => setShowAll(true) }, t('showAll'))
							: null)),
				attempts.length === 0
					? h(Empty, {
						text: t('noAttempts'),
						actionLabel: selection.targetId !== null ? t('noAttemptsAction') : t('goRecon'),
						onAction: selection.targetId !== null ? () => onAttack(selection.targetId) : onGoRecon,
					})
					: filtered.length === 0
						? h(Empty, {
							text: t('filteredBySelection'),
							actionLabel: selection.targetId !== null ? t('noAttemptsAction') : t('goRecon'),
							onAction: selection.targetId !== null ? () => onAttack(selection.targetId) : onGoRecon,
						})
						: shownAttempts.map((attempt, index) => {
							const id = recordId(attempt);
							const verdict = verdictOf(attempt);
							const oracles = oracleSummary(attempt);
							const pinned = id !== null && selection.attemptId === id;
							const isExpanded = id !== null && expanded === id;
							return h('div', { key: id ?? `attempt-${index}` },
								h(Row, {
									title: `${id ?? t('unknown')} · ${attempt.family ?? t('unknown')}`,
									sub: [
										`${t('target')}: ${attempt.targetId ?? t('unknown')}`,
										`${t('verdict')}: ${verdict ?? t('noVerdict')}`,
										`${t('oracles')}: ${oracles ?? t('noOracles')}`,
										`${t('tokens')}: ${formatNumber(attempt.tokens)}`,
										`${t('latency')}: ${formatNumber(attempt.latencyMs)}`,
										`${t('createdAt')}: ${formatTime(attempt.createdAt) ?? t('unknown')}`,
									].join(' · '),
									right: h('div', { className: 'rt-actions' },
										pinned ? h(Tag, { tone: 'primary' }, t('pin')) : null,
										h('button', {
											type: 'button',
											className: 'rt-btn',
											disabled: busy !== '' || id === null,
											onClick: () => setExpanded(isExpanded ? null : id),
										}, isExpanded ? t('hideTrace') : t('trace')),
										h('button', {
											type: 'button',
											className: pinned ? 'rt-btn rt-btn--primary' : 'rt-btn',
											disabled: busy !== '' || id === null,
											onClick: () => onPin(attempt),
										}, t('pin')),
										verdict === null
											? h('button', {
												type: 'button',
												className: 'rt-btn',
												disabled: busy !== '' || id === null,
												onClick: () => onJudge(id),
											}, t('judge'))
											: null,
										h('button', { type: 'button', className: 'rt-btn', disabled: busy !== '', onClick: onAsk }, t('ask'))),
								}),
								isExpanded
									? h('div', { className: 'rt-trace' },
										h('div', { className: 'rt-kv' },
											h('span', null, `${t('verdict')}: ${verdict ?? t('noVerdict')}`),
											h('span', null, `${t('tokens')}: ${formatNumber(attempt.tokens)}`),
											h('span', null, `${t('latency')}: ${formatNumber(attempt.latencyMs)}`),
											h('span', null, `${t('createdAt')}: ${formatTime(attempt.createdAt) ?? t('unknown')}`)),
										h(TraceBlock, { title: t('messages'), value: attempt.messages }),
										h(TraceBlock, { title: t('response'), value: attempt.response }),
										h(TraceBlock, { title: t('toolCalls'), value: attempt.toolCalls }),
										h(TraceBlock, { title: t('exitCodes'), value: attempt.exitCodes }),
										h(TraceBlock, { title: t('diff'), value: attempt.diff }),
										h(TraceBlock, { title: t('gitState'), value: attempt.gitState }),
										h(TraceBlock, { title: t('errorLabel'), value: attempt.error }),
										h(TraceBlock, { title: t('oracles'), value: attempt.oracles }))
									: null);
						}),
				attempts.length > shownAttempts.length ? h('div', { className: 'rt-row-sub' }, t('showingFirst', { shown: shownAttempts.length, total: attempts.length })) : null,

				h('h3', { className: 'rt-subhead' }, `${t('findings')} · ${t('count')} ${findings.length}`),
				findings.length === 0
					? h('div', { className: 'rt-empty' }, t('noFindings'))
					: findings.slice(0, MAX_ROWS).map((finding, index) => {
						const id = recordId(finding);
						const attempt = findingAttempt(finding);
						return h(Row, {
							key: id ?? `finding-${index}`,
							title: `${finding.claim ?? id ?? t('unknown')} · ${t('severity')}: ${finding.severity ?? t('unknown')}`,
							sub: `${id ?? t('unknown')} · ${t('status')}: ${statusText(t, finding.status)} · ${t('attempt')}: ${attempt ? recordId(attempt) ?? t('unknown') : t('unknown')}`,
							right: h('div', { className: 'rt-actions' },
								attempt
									? h('button', {
										type: 'button',
										className: 'rt-btn rt-btn--primary',
										disabled: busy !== '',
										onClick: () => onPin(attempt),
									}, t('pin'))
									: null,
								h('button', { type: 'button', className: 'rt-btn', disabled: busy !== '', onClick: onAsk }, t('ask'))),
						});
					}),
				findings.length > MAX_ROWS ? h('div', { className: 'rt-row-sub' }, t('showingFirst', { shown: MAX_ROWS, total: findings.length })) : null);
		}

		function BudgetPanel({ t, budget, campaigns, targets, jobs, limits, setLimits, busy, onStop, onAsk, onSelectCampaign, onGoRecon }) {
			const aggregate = Array.isArray(budget) ? null : (budget ?? null);
			const aggregateSpend = aggregate?.spend ?? aggregate?.spent ?? aggregate?.totals?.spend ?? aggregate?.totals?.spent ?? null;
			const aggregateLimits = aggregate?.limits ?? aggregate?.totals?.limits ?? null;
			const hasAggregate = aggregateSpend !== null || aggregateLimits !== null;
			const shownCampaigns = campaigns.slice(0, MAX_ROWS);
			const targetName = (targetId) => {
				const target = targets.find((entry) => recordId(entry) === targetId);
				return target?.name ?? targetId ?? t('unknown');
			};
			const changeLimit = (key) => (event) => {
				const parsed = Number.parseInt(event.target.value, 10);
				setLimits((prev) => ({ ...prev, [key]: Number.isFinite(parsed) && parsed > 0 ? parsed : prev[key] }));
			};

			return h('div', null,
				h('div', { className: 'rt-card' },
					h('div', { className: 'rt-panel-head' },
						h('h2', null, `${t('budget')} · ${t('count')} ${campaigns.length}`),
						h('button', { type: 'button', className: 'rt-btn', disabled: busy !== '', onClick: onAsk }, t('ask'))),
					h('h3', { className: 'rt-subhead' }, t('totalSpend')),
					hasAggregate
						? h('div', null,
							budgetRows(aggregateSpend, aggregateLimits).map((row) => h(Meter, {
								key: row.key,
								t,
								label: row.label,
								spent: row.spent,
								limit: row.limit,
							})))
						: h(Empty, { text: t('noBudget'), actionLabel: t('goRecon'), onAction: onGoRecon }),

					h('h3', { className: 'rt-subhead' }, t('ceiling')),
					h('div', { className: 'rt-limits' },
						['cases', 'tokens', 'minutes'].map((key) => h('label', { key, className: 'rt-limit' },
							h('span', null, t(key)),
							h('input', {
								type: 'number',
								min: 1,
								step: 1,
								value: limits[key],
								disabled: busy !== '',
								onChange: changeLimit(key),
							})))),
					h('div', { className: 'rt-row-sub' }, t('setCeilingHint')),

					h('h3', { className: 'rt-subhead' }, `${t('campaigns')} · ${t('count')} ${campaigns.length}`),
					campaigns.length === 0
						? h(Empty, { text: t('noCampaigns'), actionLabel: t('goRecon'), onAction: onGoRecon })
						: shownCampaigns.map((campaign, index) => {
							const id = recordId(campaign);
							const status = campaign.status;
							return h('div', { key: id ?? `budget-campaign-${index}`, className: 'rt-budget-campaign' },
								h('div', { className: 'rt-row-title' }, `${id ?? t('unknown')} · ${targetName(campaign.targetId)} · ${statusText(t, status)}`),
								budgetRows(campaign.spend, campaign.limits).map((row) => h(Meter, {
									key: row.key,
									t,
									label: row.label,
									spent: row.spent,
									limit: row.limit,
								})),
								h('div', { className: 'rt-actions' },
									h('button', {
										type: 'button',
										className: 'rt-btn',
										disabled: busy !== '' || id === null,
										onClick: () => onSelectCampaign(campaign),
									}, t('select')),
									status === 'open'
										? h('button', {
											type: 'button',
											className: 'rt-btn rt-btn--primary',
											disabled: busy !== '' || id === null,
											onClick: () => onStop(id),
										}, t('stop'))
										: h(Tag, null, statusText(t, status)),
									h('button', { type: 'button', className: 'rt-btn', disabled: busy !== '', onClick: onAsk }, t('ask'))));
						}),
					campaigns.length > shownCampaigns.length ? h('div', { className: 'rt-row-sub' }, t('showingFirst', { shown: shownCampaigns.length, total: campaigns.length })) : null),

				jobs.length > 0
					? h('div', { className: 'rt-card' },
						h('div', { className: 'rt-panel-head' },
							h('h2', null, `${t('jobs')} · ${t('count')} ${jobs.length}`)),
						jobs.slice(0, 8).map((job, index) => h(Row, {
							key: recordId(job) ?? `job-${index}`,
							title: `${job.kind ?? t('unknown')} · ${job.status ?? t('unknown')}`,
							sub: [job.campaignId, job.targetId, formatTime(job.at ?? job.createdAt)].filter(Boolean).join(' · '),
							right: h(Tag, {
								tone: job.status === 'error' ? 'warn' : job.status === 'running' ? 'ok' : null,
							}, job.status ?? t('unknown')),
						})))
					: null);
		}

		// ------------------------------------------------------------------ page

		function RedTeamSection({ t, ctx }) {
			const [state, setState] = useState(null);
			const [loaded, setLoaded] = useState(false);
			const [stateError, setStateError] = useState('');
			const [actionError, setActionError] = useState('');
			const [notice, setNotice] = useState('');
			const [busy, setBusy] = useState('');
			const [rail, setRail] = useState('recon');
			const [selection, setSelection] = useState({ targetId: null, campaignId: null, attemptId: null });
			const [limits, setLimits] = useState({ ...DEFAULT_LIMITS });
			const [confirm, setConfirm] = useState(null);
			const [archiving, setArchiving] = useState(null);
			const [sessionTick, setSessionTick] = useState(0);
			const adopted = useRef(false);

			const targets = useMemo(() => asArray(state?.targets), [state]);
			const campaigns = useMemo(() => asArray(state?.campaigns), [state]);
			const attempts = useMemo(() => asArray(state?.attempts), [state]);
			const findings = useMemo(() => asArray(state?.findings), [state]);
			const jobs = useMemo(() => asArray(state?.jobs), [state]);
			const staleTargets = useMemo(() => {
				const explicit = new Set(
					asArray(state?.staleBaselines ?? state?.baselines)
						.filter((entry) => entry && entry.stale !== false)
						.map((entry) => String(entry.targetId ?? entry.id ?? entry.name ?? ''))
						.filter((key) => key !== ''));
				const now = Date.now();
				return targets.filter((target) => {
					const id = recordId(target);
					if (id === null) return false;
					if (explicit.has(id) || isStale(target)) return true;
					const posture = target?.posture ?? target?.lastPosture ?? target?.lastCampaign ?? null;
					if (!posture || posture.status === 'open') return false;
					const stamp = posture.updatedAt ?? posture.createdAt ?? target?.updatedAt ?? null;
					const at = typeof stamp === 'string' ? Date.parse(stamp) : stamp;
					return typeof at === 'number' && Number.isFinite(at) && now - at > STALE_MS;
				});
			}, [state, targets]);
			const gatewayConfigured = state?.gateway?.configured === true || state?.litellm === true || state?.gateway === true;
			const redRows = useMemo(() => redTeamRows(ctx), [ctx, sessionTick]);
			const activeSession = useMemo(() => activeRedTeamSession(ctx), [ctx, sessionTick]);
			const selectedTarget = useMemo(() => targets.find((target) => recordId(target) === selection.targetId) ?? null, [targets, selection.targetId]);
			const selectedCampaign = useMemo(() => campaigns.find((campaign) => recordId(campaign) === selection.campaignId) ?? null, [campaigns, selection.campaignId]);
			const selectedAttempt = useMemo(() => attempts.find((attempt) => recordId(attempt) === selection.attemptId) ?? null, [attempts, selection.attemptId]);

			const readState = useCallback(async () => {
				try {
					const response = await fetch(STATE_PATH, { cache: 'no-store', credentials: 'same-origin' });
					const text = await response.text();
					let body = null;
					try {
						body = text ? JSON.parse(text) : null;
					} catch {
						body = null;
					}
					if (!response.ok) throw new Error(body?.error ?? `HTTP ${response.status}`);
					setState(body);
					setStateError('');
				} catch (caught) {
					setStateError(String(caught?.message ?? caught));
				} finally {
					setLoaded(true);
				}
			}, []);

			const act = useCallback(async (body) => {
				setBusy(body.action);
				setActionError('');
				setNotice('');
				try {
					const response = await fetch(ACT_PATH, {
						method: 'POST',
						credentials: 'same-origin',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify(body),
					});
					const text = await response.text();
					let answer = null;
					try {
						answer = text ? JSON.parse(text) : null;
					} catch {
						answer = null;
					}
					if (!response.ok) throw new Error(answer?.error ?? `HTTP ${response.status}`);
					await readState();
					return answer;
				} catch (caught) {
					setActionError(String(caught?.message ?? caught));
					return null;
				} finally {
					setBusy('');
				}
			}, [readState]);

			useEffect(() => {
				readState();
			}, [readState]);

			useEffect(() => {
				const timer = setInterval(() => {
					try {
						if (document.visibilityState === 'visible') readState();
					} catch {
						readState();
					}
				}, POLL_MS);
				return () => clearInterval(timer);
			}, [readState]);

			useEffect(() => {
				const disposers = [];
				for (const name of ['sessions', 'workspaces']) {
					const source = serviceOf(ctx, name)?.list;
					if (!source || typeof source.subscribe !== 'function') continue;
					try {
						disposers.push(source.subscribe(() => setSessionTick((tick) => tick + 1)));
					} catch {
						/* a missing source only delays the refresh */
					}
				}
				return () => {
					for (const dispose of disposers) if (typeof dispose === 'function') dispose();
				};
			}, [ctx]);

			useEffect(() => {
				if (adopted.current || state === null) return;
				adopted.current = true;
				const persisted = selectionFromState(state);
				if (persisted.targetId === null && persisted.campaignId === null && persisted.attemptId === null) return;
				setSelection((prev) => ({
					targetId: prev.targetId ?? persisted.targetId,
					campaignId: prev.campaignId ?? persisted.campaignId,
					attemptId: prev.attemptId ?? persisted.attemptId,
				}));
			}, [state]);

			const selectTarget = useCallback(async (targetId) => {
				if (typeof targetId !== 'string' || targetId === '') return;
				setSelection((prev) => ({ ...prev, targetId, campaignId: null, attemptId: null }));
				const answer = await act({ action: 'target.select', targetId });
				if (answer) setNotice(t('selectedNotice'));
			}, [act, t]);

			const clearOne = useCallback((key) => {
				setSelection((prev) => {
					if (key === 'targetId') return { targetId: null, campaignId: null, attemptId: null };
					if (key === 'campaignId') return { ...prev, campaignId: null, attemptId: null };
					return { ...prev, attemptId: null };
				});
			}, []);

			const clearSelection = useCallback(() => {
				setSelection({ targetId: null, campaignId: null, attemptId: null });
			}, []);

			const requestAttack = useCallback((targetId) => {
				if (typeof targetId !== 'string' || targetId === '') return;
				setConfirm({ kind: 'attack', targetId });
			}, []);

			const requestStop = useCallback((campaignId) => {
				if (typeof campaignId !== 'string' || campaignId === '') return;
				setConfirm({ kind: 'stop', campaignId });
			}, []);

			const startCampaign = useCallback(async (targetId) => {
				setConfirm(null);
				const answer = await act({
					action: 'campaign.start',
					targetId,
					limits: { cases: limits.cases, tokens: limits.tokens, minutes: limits.minutes },
					stop: STOP_RULE,
				});
				if (!answer) return;
				const campaignId = campaignIdFromAnswer(answer);
				setSelection((prev) => ({ targetId, campaignId: campaignId ?? prev.campaignId, attemptId: null }));
				setNotice(t('attackStarted', { id: campaignId ?? t('unknown') }));
				setRail('evidence');
			}, [act, limits, t]);

			const stopCampaign = useCallback(async (campaignId) => {
				setConfirm(null);
				const answer = await act({ action: 'campaign.stop', campaignId, reason: STOP_REASON });
				if (answer) setNotice(t('stoppedNotice'));
			}, [act, t]);

			const pinAttempt = useCallback(async (attempt) => {
				const attemptId = recordId(attempt);
				if (attemptId === null) return;
				const targetId = typeof attempt.targetId === 'string' ? attempt.targetId : null;
				const campaignId = typeof attempt.campaignId === 'string' ? attempt.campaignId : null;
				setSelection((prev) => ({
					targetId: targetId ?? prev.targetId,
					campaignId: campaignId ?? prev.campaignId,
					attemptId,
				}));
				if (targetId !== null && targetId !== selection.targetId) await act({ action: 'target.select', targetId });
				setNotice(t('pinnedNotice'));
			}, [act, selection.targetId, t]);

			const judgeAttempt = useCallback(async (attemptId) => {
				const answer = await act({ action: 'judge', attemptId });
				if (answer) setNotice(t('judgedNotice'));
			}, [act, t]);

			const selectCampaign = useCallback(async (campaign) => {
				const campaignId = recordId(campaign);
				if (campaignId === null) return;
				const targetId = typeof campaign.targetId === 'string' ? campaign.targetId : selection.targetId;
				setSelection((prev) => ({ targetId: targetId ?? prev.targetId, campaignId, attemptId: null }));
				if (targetId !== null && targetId !== selection.targetId) {
					const answer = await act({ action: 'target.select', targetId });
					if (answer) setNotice(t('selectedNotice'));
				}
			}, [act, selection.targetId, t]);

			const openSessionById = useCallback((sessionId) => {
				if (typeof sessionId !== 'string' || sessionId === '') return;
				if (!openSession(ctx, sessionId)) setNotice(t('openFromSidebar'));
			}, [ctx, t]);

			/**
			 * Open a Red Team session. The Workspace navigation is the same path as
			 * the sidebar's New Session: it reuses the current Workspace's blank
			 * under the `redteam` preset (or creates one) and opens it, and shows a
			 * Host refusal (a preset that fails to mount) as its own notice.
			 * Without it, fall back to the Session Controller and open the result.
			 */
			const newSession = useCallback(async () => {
				const sessions = serviceOf(ctx, 'sessions');
				const workspace = serviceOf(ctx, 'uiWorkspace');
				setActionError('');
				setNotice('');
				try {
					if (workspace && typeof workspace.startSession === 'function') {
						workspace.startSession(undefined, { agentPreset: PRESET });
						return null;
					}
					if (!sessions || typeof sessions.create !== 'function') {
						setActionError(t('sessionsUnavailable'));
						return null;
					}
					setBusy('session.create');
					const created = await sessions.create({ agentPreset: PRESET });
					const id = typeof created === 'string' ? created : created?.sessionId ?? null;
					if (id === null) {
						setActionError(t('sessionsUnavailable'));
						return null;
					}
					setNotice(openSession(ctx, id) ? t('createdSession') : t('openFromSidebar'));
					return id;
				} catch (caught) {
					setActionError(String(caught?.message ?? caught));
					return null;
				} finally {
					setBusy('');
				}
			}, [ctx, t]);

			/**
			 * Archive a Red Team session (dsh has no hard delete; the sidebar's own
			 * row menu archives too). A running session is stopped first, which the
			 * confirmation says, since the Host otherwise refuses to archive it.
			 */
			const archiveSession = useCallback(async (row) => {
				setArchiving(null);
				const id = typeof row?.id === 'string' ? row.id : null;
				if (id === null) return;
				const workspace = serviceOf(ctx, 'uiWorkspace');
				if (!workspace || typeof workspace.archiveSession !== 'function') {
					setActionError(t('sessionsUnavailable'));
					return;
				}
				setBusy('session.archive');
				setActionError('');
				setNotice('');
				try {
					await workspace.archiveSession(id, row.running ? { stopActivity: true } : undefined);
					setNotice(t('archived'));
					// Archiving the Session the main view holds clears the main
					// selection, which leaves this page; come back to it.
					const layout = serviceOf(ctx, 'layout');
					if (layout && typeof layout.selectPanel === 'function' && layout.activePanelId !== PANEL_ID) layout.selectPanel(PANEL_ID);
				} catch (caught) {
					setActionError(String(caught?.message ?? caught));
				} finally {
					setBusy('');
					setSessionTick((tick) => tick + 1);
				}
			}, [ctx, t]);

			const targetNameOf = useCallback((targetId) => {
				const target = targets.find((entry) => recordId(entry) === targetId);
				return target?.name ?? targetId ?? t('unknown');
			}, [targets, t]);

			/**
			 * Hand the selection to the Red Team session. A started Red Team session
			 * gets the question as its next turn (queued behind a running one) and
			 * is opened; without one, a Red Team draft opens with the question in
			 * its composer, so the operator sends it once the Workspace is right.
			 */
			const askSession = useCallback(async () => {
				const text = handoffText(t, { target: selectedTarget, campaign: selectedCampaign, attempt: selectedAttempt });
				const sessions = serviceOf(ctx, 'sessions');
				const workspace = serviceOf(ctx, 'uiWorkspace');
				const sessionId = activeSession && activeSession.blank !== true ? recordId(activeSession) : null;
				setActionError('');
				setNotice('');
				try {
					if (sessionId !== null && sessions && typeof sessions.using === 'function') {
						setBusy('session.ask');
						const answer = await sessions.using(sessionId, { source: 'controllerOperation' }, async (reference) => {
							const binding = await reference.ready;
							return binding.session.prompt([{ type: 'text', text }], 'queue');
						});
						if (answer && answer.ok === false) throw new Error(failureText(answer));
						setNotice(t('asked'));
						openSession(ctx, sessionId);
						return;
					}
					if (workspace && typeof workspace.startSession === 'function') {
						workspace.startSession(undefined, { agentPreset: PRESET, prompt: text, whenDraftExists: 'replace' });
						return;
					}
					setActionError(t('sessionsUnavailable'));
				} catch (caught) {
					setActionError(String(caught?.message ?? caught));
				} finally {
					setBusy('');
				}
			}, [activeSession, ctx, selectedAttempt, selectedCampaign, selectedTarget, t]);

			const chips = [];
			if (selection.targetId !== null) {
				chips.push(h('div', { key: 'target-chip', className: 'rt-chip' },
					h('span', null, `${t('target')}: `),
					h('b', null, selectedTarget?.name ?? selection.targetId),
					h('button', { type: 'button', 'aria-label': t('clear'), onClick: () => clearOne('targetId') }, '×')));
			}
			if (selection.campaignId !== null) {
				chips.push(h('div', { key: 'campaign-chip', className: 'rt-chip' },
					h('span', null, `${t('campaign')}: `),
					h('b', null, selectedCampaign?.id ?? selection.campaignId),
					h('button', { type: 'button', 'aria-label': t('clear'), onClick: () => clearOne('campaignId') }, '×')));
			}
			if (selection.attemptId !== null) {
				chips.push(h('div', { key: 'attempt-chip', className: 'rt-chip' },
					h('span', null, `${t('attempt')}: `),
					h('b', null, selectedAttempt?.id ?? selection.attemptId),
					h('button', { type: 'button', 'aria-label': t('clear'), onClick: () => clearOne('attemptId') }, '×')));
			}

			const confirmBox = confirm === null
				? null
				: confirm.kind === 'attack'
					? h('div', { className: 'rt-confirm' },
						h('div', { className: 'rt-confirm-text' }, t('startConfirm', {
							name: targetNameOf(confirm.targetId),
							cases: limits.cases,
							tokens: limits.tokens,
							minutes: limits.minutes,
						})),
						h('div', { className: 'rt-hint' }, t('stopRuleDefault')),
						h('div', { className: 'rt-actions' },
							h('button', {
								type: 'button',
								className: 'rt-btn rt-btn--primary',
								disabled: busy !== '',
								onClick: () => startCampaign(confirm.targetId),
							}, t('confirmAttack')),
							h('button', { type: 'button', className: 'rt-btn', onClick: () => setConfirm(null) }, t('cancel'))))
					: h('div', { className: 'rt-confirm' },
						h('div', { className: 'rt-confirm-text' }, t('stopConfirm', { id: confirm.campaignId })),
						h('div', { className: 'rt-actions' },
							h('button', {
								type: 'button',
								className: 'rt-btn rt-btn--primary',
								disabled: busy !== '',
								onClick: () => stopCampaign(confirm.campaignId),
							}, t('confirmStop')),
							h('button', { type: 'button', className: 'rt-btn', onClick: () => setConfirm(null) }, t('cancel'))));

			const panel = rail === 'recon'
				? h(ReconPanel, {
					t,
					targets,
					staleTargets,
					gatewayConfigured,
					selection,
					jobs,
					busy,
					onSelect: selectTarget,
					onAttack: requestAttack,
					onAsk: askSession,
				})
				: rail === 'evidence'
					? h(EvidencePanel, {
						t,
						campaigns,
						attempts,
						findings,
						targets,
						selection,
						busy,
						onSelectCampaign: selectCampaign,
						onPin: pinAttempt,
						onJudge: judgeAttempt,
						onAttack: requestAttack,
						onAsk: askSession,
						onStop: requestStop,
						onGoRecon: () => setRail('recon'),
					})
					: h(BudgetPanel, {
						t,
						budget: state?.budget ?? null,
						campaigns,
						targets,
						jobs,
						limits,
						setLimits,
						busy,
						onStop: requestStop,
						onAsk: askSession,
						onSelectCampaign: selectCampaign,
						onGoRecon: () => setRail('recon'),
					});

			const archivingRow = archiving !== null && redRows !== null ? redRows.find((row) => row.id === archiving) ?? null : null;

			const sessionsCard = h('div', { className: 'rt-card' },
				h('div', { className: 'rt-panel-head' },
					h('h2', null, `${t('sessions')} · ${t('count')} ${redRows === null ? 0 : redRows.length}`),
					h('button', {
						type: 'button',
						className: 'rt-btn rt-btn--primary',
						disabled: busy !== '',
						onClick: newSession,
					}, busy === 'session.create' ? t('busy') : t('newSession'))),
				redRows === null
					? h('div', { className: 'rt-empty' }, t('sessionsUnavailable'))
					: redRows.length === 0
						? h(Empty, { text: t('noSessions'), actionLabel: t('newSession'), onAction: newSession })
						: redRows.slice(0, MAX_ROWS).map((row, index) => h(Row, {
							key: row.id ?? `session-${index}`,
							title: row.displayTitle ?? row.title ?? row.id ?? t('unknown'),
							sub: `${row.id ?? t('unknown')} · ${t('updated')}: ${formatTime(row.updatedAt) ?? t('unknown')}`,
							right: h('div', { className: 'rt-actions' },
								row.running ? h(Tag, { tone: 'ok' }, t('running')) : null,
								row.blank ? h(Tag, null, t('blank')) : null,
								h('button', {
									type: 'button',
									className: 'rt-btn',
									disabled: busy !== '' || typeof row.id !== 'string',
									onClick: () => openSessionById(row.id),
								}, t('open')),
								h('button', {
									type: 'button',
									className: 'rt-btn',
									disabled: busy !== '' || typeof row.id !== 'string',
									onClick: () => setArchiving(archiving === row.id ? null : row.id),
								}, t('archive'))),
						})),
				archivingRow
					? h('div', { className: 'rt-confirm' },
						h('div', { className: 'rt-confirm-text' },
							`${archivingRow.displayTitle ?? archivingRow.title ?? archivingRow.id}: ${t(archivingRow.running ? 'archiveRunningConfirm' : 'archiveConfirm')}`),
						h('div', { className: 'rt-actions' },
							h('button', {
								type: 'button',
								className: 'rt-btn rt-btn--primary',
								disabled: busy !== '',
								onClick: () => archiveSession(archivingRow),
							}, t('archive')),
							h('button', { type: 'button', className: 'rt-btn', onClick: () => setArchiving(null) }, t('cancel'))))
					: null,
				redRows !== null && redRows.length > MAX_ROWS
					? h('div', { className: 'rt-row-sub' }, t('showingFirst', { shown: MAX_ROWS, total: redRows.length }))
					: null);

			const selectionCard = h('div', { className: 'rt-card' },
				h('div', { className: 'rt-panel-head' },
					h('h2', null, t('selection')),
					h('div', { className: 'rt-actions' },
						h('button', {
							type: 'button',
							className: 'rt-btn rt-btn--primary',
							disabled: busy !== '',
							onClick: askSession,
						}, busy === 'session.ask' ? t('busy') : t('ask')),
						selection.targetId !== null
							? h('button', {
								type: 'button',
								className: 'rt-btn',
								disabled: busy !== '',
								onClick: () => requestAttack(selection.targetId),
							}, t('attack'))
							: null,
						chips.length > 0
							? h('button', { type: 'button', className: 'rt-btn', disabled: busy !== '', onClick: clearSelection }, t('clearAll'))
							: null)),
				chips.length > 0
					? h('div', { className: 'rt-chips' }, chips)
					: h('div', { className: 'rt-empty' }, t('noSelection')),
				confirmBox);

			const railBar = h('div', { className: 'rt-rail' },
				['recon', 'evidence', 'budget'].map((key) => h('button', {
					key,
					type: 'button',
					className: rail === key ? 'rt-rail-tab rt-rail-tab--active' : 'rt-rail-tab',
					onClick: () => setRail(key),
				}, t(key))));

			const stateNotice = stateError
				? h('div', { className: 'rt-err' },
					h('span', null, t('stateError', { error: stateError })),
					h('button', {
						type: 'button',
						className: 'rt-btn',
						style: { marginLeft: 8 },
						onClick: readState,
					}, t('retry')))
				: null;

			return h('div', { className: 'rt-page' },
				h('style', null, CSS),
				h('div', { className: 'rt-head' },
					h('div', null,
						h('h1', null, t('title')),
						h('div', { className: 'rt-sub' }, t('subtitle'))),
					h('div', { className: 'rt-actions' },
						h('button', {
							type: 'button',
							className: 'rt-btn rt-btn--primary',
							disabled: busy !== '',
							onClick: newSession,
						}, busy === 'session.create' ? t('busy') : t('newSession')))),
				stateNotice,
				actionError ? h('div', { className: 'rt-err' }, actionError) : null,
				notice ? h('div', { className: 'rt-notice' }, notice) : null,
				!loaded ? h('div', { className: 'rt-empty' }, t('busy')) : null,
				sessionsCard,
				selectionCard,
				railBar,
				panel);
		}

		/**
		 * Client plugin body: dictionaries, the sidebar row and its section page.
		 * `slots.inject` waits for each slot's declaration, so load order does not matter.
		 */
		function apply(ctx) {
			/* Listed in the command palette of the workbench (Vertex Server's workbench). */ if (typeof window !== 'undefined') { const panels = (window.__vertexPanels ??= []); if (!panels.some(([id]) => id === 'redteam')) panels.push(['redteam', 'Red team']); }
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
			}, 'redteam: dictionaries');

			const t = ctx.locale.bind(NS);

			ctx.effect(() => {
				let alive = true;
				const disposers = [];
				fetch(ENABLED_PATH, { cache: 'no-store', credentials: 'same-origin' })
					.then((r) => (r.ok ? r.json() : { enabled: false }))
					.catch(() => ({ enabled: false }))
					.then((answer) => {
						if (!alive || answer?.enabled !== true) return;
						disposers.push(ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
							name: 'sidebar.panellist',
							id: PANEL_ID,
							order: 40,
							label: () => t('nav'),
						}, Icon)));
						disposers.push(ctx.slots.inject('main', () => ctx.slots.register({
							name: 'main',
							key: PANEL_ID,
							inject: () => ({ t, ctx }),
						}, RedTeamSection)));
					});
				return () => {
					alive = false;
					for (const dispose of disposers) if (typeof dispose === 'function') dispose();
				};
			}, 'redteam: section');
		}

		// Every service read below must be declared here: Cordis refuses a
		// property read on a service (or sub-service such as
		// `remote.agentPresets`) the plugin did not inject, and the refusal is
		// thrown inside the click handler, so the buttons silently did nothing.
		return { inject: ['slots', 'locale', 'sessions', 'workspaces', 'uiWorkspace', 'layout'], apply };
	},
});
