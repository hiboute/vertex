/**
 * automations: Client half, the Automation tasks page.
 *
 * Replaces dsh's own sidebar row (sidebar-more hides it) with a page of
 * scheduled tasks: a card per task (name, instructions, status, schedule,
 * next run), New task (draft it from a sentence, or set it up manually), a
 * detail sheet with recent runs and their sessions, and Run now, Pause,
 * Resume, Edit and Delete. Everything goes through the Host half
 * (/api/automations/*). dsh's chat reminders keep their own page, linked from
 * the header when there are any.
 *
 * Polls every 15 s while visible (5 s while a run is going).
 * Follows the bundle conventions of this deployment: `window.__ModuleLoader__`,
 * en/zh dictionaries, `--dsw-alias-*` theme tokens.
 */

window.__ModuleLoader__.load({
	id: '@local/automations',
	factory: (require) => {
		const React = require('react');
		const h = React.createElement;
		const { useState, useEffect, useRef, useCallback, useMemo } = React;

		const NS = 'automations';
		const PANEL_ID = 'automations';
		const REMINDERS_PANEL = 'schedules';
		const STATE_PATH = '/api/automations/state';
		const ACT_PATH = '/api/automations/act';
		const DRAFT_PATH = '/api/automations/draft';

		const en = {
			'panel': 'Automation tasks',
			'nav': 'Automations',
			'title': 'Automation tasks',
			'subtitle': 'Prompts that run on a schedule, a GitHub event or an API call, each run in a new session.',
			'reminders': '{n} reminders set up from chats',
			'reminders.one': '1 reminder set up from a chat',
			'reminders.show': 'Show',
			'new': 'New task',
			'new.draft': 'Describe it',
			'new.draft.sub': 'Write a sentence, review the draft',
			'new.manual': 'Set up manually',
			'search': 'Search tasks',
			'filter.all': 'All',
			'filter.active': 'Active',
			'filter.paused': 'Paused',
			'filter.off': 'Ended or disabled',
			'empty': 'No automation tasks yet.',
			'empty.sub': 'A task runs your instructions on a schedule, a GitHub event or an API call, in a fresh session each time, and keeps every run.',
			'nomatch': 'No task matches.',
			'status.active': 'Active',
			'status.paused': 'Paused',
			'status.disabled': 'Auto-disabled',
			'status.ended': 'Ended',
			'running': 'Running',
			'next': 'Next {when}',
			'run.now': 'Run now',
			'pause': 'Pause',
			'resume': 'Resume',
			'edit': 'Edit',
			'delete': 'Delete',
			'delete.confirm': 'Delete “{name}”? Its past sessions stay.',
			'more': 'More actions',
			'close': 'Close',
			'cancel': 'Cancel',
			'create': 'Create',
			'save': 'Save',
			'saving': 'Saving…',
			'draft.title': 'Describe the task',
			'draft.hint': 'What should happen, and when. For example: “Every weekday at 8:30, check the infra repo for failing CI and summarise it.”',
			'draft.go': 'Draft it',
			'draft.busy': 'Drafting…',
			'form.new': 'New automation task',
			'form.edit': 'Edit task',
			'form.name': 'Name',
			'form.name.ph': 'Daily briefing',
			'form.prompt.ph': 'Give instructions for how you want this task to go',
			'form.model.default': 'Default model',
			'form.permission.default': 'Default permissions',
			'form.never': 'For this task, the agent works and uses tools without pausing for approval. Keep the instructions specific.',
			'form.ask': 'A run that needs an approval waits in its session until you answer it.',
			'form.trigger': 'Trigger',
			'form.at': 'at',
			'form.minute': 'at minute',
			'form.on.day': 'on day',
			'form.zone': 'Time zone',
			'trigger.schedule': 'Schedule',
			'trigger.schedule.sub': 'Run on a recurring schedule',
			'trigger.github': 'GitHub event',
			'trigger.github.sub': 'Run when a GitHub webhook event fires',
			'trigger.api': 'API',
			'trigger.api.sub': 'Run when your own code calls it',
			'trigger.add': 'Add a trigger',
			'trigger.remove': 'Remove this trigger',
			'trigger.none': 'Add at least one trigger.',
			'github.events': 'Events',
			'github.repo': 'Repository',
			'github.repo.ph': 'owner/name (any repository when empty)',
			'github.actions': 'Actions',
			'github.actions.ph': 'opened, synchronize (any when empty)',
			'api.note': 'Called with a secret token. The URL and token appear on the task once it is saved.',
			'hook.title': 'Webhook',
			'hook.url': 'Payload URL',
			'hook.type': 'Content type',
			'hook.secret': 'Secret',
			'hook.token': 'Token',
			'hook.show': 'Show',
			'hook.hide': 'Hide',
			'hook.copy': 'Copy',
			'hook.copied': 'Copied.',
			'hook.rotate': 'New secret',
			'hook.rotate.confirm': 'Make a new secret? Webhooks and scripts using the old one stop working.',
			'hook.rotated': 'New secret made. Update the webhook or script.',
			'hook.github.help': 'In the repository: Settings → Webhooks → Add webhook. Use the URL and secret below, content type application/json, and pick the events this task listens to.',
			'hook.api.help': 'POST to the URL with the token. A JSON body {"input": "..."} (or plain text) is added to the instructions for that run.',
			'label.github': 'On GitHub {events}',
			'label.api': 'On API call',
			'run.github': 'GitHub',
			'run.api': 'API',
			'kind.hourly': 'Hourly',
			'kind.daily': 'Daily',
			'kind.weekdays': 'Weekdays',
			'kind.weekly': 'Weekly',
			'kind.monthly': 'Monthly',
			'kind.once': 'Once',
			'advanced': 'Advanced settings',
			'tab.general': 'General',
			'tab.connectors': 'Connectors',
			'tab.notifications': 'Notifications',
			'workspace': 'Workspace',
			'workspace.sub': 'The folder or repository each run works in.',
			'workspace.none': 'Home workspace',
			'connectors.all': 'All connectors',
			'connectors.all.sub': 'Every enabled MCP connector is available to the run.',
			'connectors.pick.sub': 'The run is told to use only the ones ticked. This is an instruction, not a lock.',
			'connectors.none': 'No MCP connector is registered. Add one in Settings → MCP connectors.',
			'connectors.disabled': 'disabled',
			'notify': 'Notify',
			'notify.sub': 'The sidebar always marks a finished run. A webhook (ntfy, Slack, Home Assistant…) can tell you too.',
			'notify.never': 'Only in the sidebar',
			'notify.failure': 'When a run fails',
			'notify.always': 'After every run',
			'notify.url': 'Webhook URL',
			'detail.schedule': 'Schedule',
			'detail.next': 'Next run',
			'detail.model': 'Model',
			'detail.permission': 'Permissions',
			'detail.workspace': 'Workspace',
			'detail.runs': 'Recent runs',
			'detail.runs.none': 'No run yet.',
			'detail.open': 'Open session',
			'detail.instructions': 'Instructions',
			'run.starting': 'Starting',
			'run.running': 'Running',
			'run.verified': 'Verified',
			'run.unverified': 'Finished · unverified',
			'run.uncertain': 'Outcome uncertain',
			'run.done': 'Finished',
			'run.failed': 'Failed',
			'run.skipped': 'Skipped',
			'run.interrupted': 'Interrupted',
			'run.manual': 'run now',
			'started': 'Started “{name}”.',
			'paused': 'Paused “{name}”.',
			'resumed': 'Resumed “{name}”.',
			'deleted': 'Deleted “{name}”.',
			'saved': 'Saved “{name}”.',
			'error.load': 'Could not load the tasks: {error}',
			'wd.1': 'Mon', 'wd.2': 'Tue', 'wd.3': 'Wed', 'wd.4': 'Thu', 'wd.5': 'Fri', 'wd.6': 'Sat', 'wd.7': 'Sun',
			'label.hourly': 'Hourly at :{mm}',
			'label.daily': 'Daily at {time}',
			'label.weekdays': 'Weekdays at {time}',
			'label.weekly': 'Every {days} at {time}',
			'label.monthly': 'Monthly on day {day} at {time}',
			'label.once': 'Once, {date} at {time}',
			'in.m': 'in {n} min',
			'in.h': 'in {n} h',
			'in.d': 'in {n} d',
		};
		const zh = {
			...en,
			'panel': '自动化任务',
			'nav': '自动化',
			'title': '自动化任务',
			'new': '新建任务',
			'run.now': '立即运行',
			'pause': '暂停',
			'resume': '继续',
			'edit': '编辑',
			'delete': '删除',
			'cancel': '取消',
			'create': '创建',
			'save': '保存',
			'status.active': '启用',
			'status.paused': '已暂停',
		};
		const DICTIONARIES = [['en', en], ['zh', zh]];

		const CSS = `
.atm-page{width:100%;height:100%;min-height:0;display:flex;flex-direction:column;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:14px;line-height:1.6}
.atm-scroll{flex:1;min-height:0;overflow:auto;scrollbar-gutter:stable}
.atm-content{max-width:1080px;margin:0 auto;padding:0 clamp(16px,4vw,48px) 48px}
.atm-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap;padding-top:28px;margin-bottom:16px}
[data-platform=darwin] .atm-head{padding-top:calc(28px + var(--dsh-frame-top-clearance,0px))}
.atm-head h1{margin:0;font-size:20px;font-weight:500;line-height:28px}
.atm-sub{color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:20px}
.atm-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:16px}
.atm-chip{height:30px;padding:0 12px;border-radius:15px;border:0;background:none;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;cursor:pointer}
.atm-chip[aria-pressed=true]{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-weight:500}
.atm-chip:hover{background:var(--dsw-alias-interactive-bg-hover)}
.atm-note{color:var(--dsw-alias-label-tertiary);font-size:12px}
.atm-note button{border:0;background:none;padding:0;color:var(--dsw-alias-label-secondary);font:inherit;text-decoration:underline;cursor:pointer}
.atm-grow{flex:1}
.atm-input{box-sizing:border-box;height:32px;padding:0 12px;border-radius:12px;border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:inherit;font:inherit;font-size:13px;outline:none;min-width:0}
.atm-input:focus,.atm-area:focus{border-color:var(--dsw-alias-state-business-primary)}
.atm-search{width:200px}
.atm-btn{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 14px;border-radius:16px;border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;cursor:pointer;white-space:nowrap}
.atm-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.atm-btn:disabled{opacity:.5;cursor:default}
.atm-btn--primary{border-color:transparent;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-base)}
.atm-btn--primary:hover:not(:disabled){background:var(--dsw-alias-label-primary);opacity:.88}
.atm-btn--quiet{border-color:transparent}
.atm-btn--danger{color:var(--dsw-alias-state-error-primary)}
.atm-btn--icon{width:32px;padding:0;justify-content:center}
.atm-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,420px),1fr));gap:12px}
.atm-card{position:relative;text-align:left;border:.5px solid var(--dsw-alias-border-l3);border-radius:16px;padding:14px 16px;min-width:0;background:var(--dsw-alias-bg-base);color:inherit;font:inherit;cursor:pointer;display:flex;flex-direction:column;gap:4px}
.atm-card:hover{background:var(--dsw-alias-interactive-bg-hover)}
.atm-card-top{display:flex;align-items:center;gap:8px;min-width:0;padding-right:28px}
.atm-name{font-weight:500;font-size:14px;line-height:22px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.atm-tag{flex:none;font-size:11px;line-height:18px;padding:0 7px;border-radius:9px;border:.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.atm-preview{color:var(--dsw-alias-label-secondary);font-size:13px;line-height:20px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;min-height:40px}
.atm-meta{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;display:flex;gap:6px;flex-wrap:wrap}
.atm-meta b{font-weight:400;color:var(--dsw-alias-label-secondary)}
.atm-meta--off b{color:var(--dsw-alias-state-error-primary)}
.atm-dot{width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-state-business-primary);flex:none;animation:atm-pulse 1.6s ease-in-out infinite}
@keyframes atm-pulse{50%{opacity:.35}}
.atm-kebab{position:absolute;top:10px;right:10px}
.atm-menu{position:absolute;z-index:20;min-width:200px;padding:4px;border-radius:12px;border:.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-base);box-shadow:0 10px 30px rgba(0,0,0,.18)}
.atm-menu button{display:flex;flex-direction:column;align-items:flex-start;width:100%;padding:7px 10px;border:0;border-radius:8px;background:none;color:inherit;font:inherit;font-size:13px;text-align:left;cursor:pointer}
.atm-menu button:hover{background:var(--dsw-alias-interactive-bg-hover)}
.atm-menu small{color:var(--dsw-alias-label-tertiary);font-size:12px}
.atm-menu .atm-danger{color:var(--dsw-alias-state-error-primary)}
.atm-rel{position:relative}
.atm-empty{border:.5px dashed var(--dsw-alias-border-l2);border-radius:16px;padding:32px;text-align:center;color:var(--dsw-alias-label-secondary)}
.atm-empty p{margin:4px 0 16px;color:var(--dsw-alias-label-tertiary);font-size:13px}
.atm-notice{border-radius:10px;padding:10px 14px;margin:0 0 16px;font-size:13px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary)}
.atm-notice--err{color:var(--dsw-alias-state-error-primary)}
.atm-veil{position:fixed;inset:0;z-index:9300;background:rgba(0,0,0,.32);display:flex;align-items:center;justify-content:center;padding:16px}
.atm-dialog{width:min(680px,100%);max-height:min(820px,calc(100dvh - 32px));display:flex;flex-direction:column;background:var(--dsw-alias-bg-base);border-radius:16px;box-shadow:0 20px 50px rgba(0,0,0,.3);overflow:hidden}
.atm-dialog-head{display:flex;align-items:center;gap:10px;padding:16px 20px 8px}
.atm-dialog-head h2{margin:0;font-size:16px;font-weight:500;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.atm-dialog-body{flex:1;min-height:0;overflow:auto;padding:4px 20px 12px;display:flex;flex-direction:column;gap:12px}
.atm-dialog-body>*{flex-shrink:0}
.atm-run-error{color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:18px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.atm-dialog-foot{display:flex;align-items:center;gap:10px;padding:12px 20px 16px;border-top:.5px solid var(--dsw-alias-border-l4)}
.atm-label{font-size:13px;color:var(--dsw-alias-label-secondary);margin-bottom:4px}
.atm-field{display:flex;flex-direction:column}
.atm-composer{border:.5px solid var(--dsw-alias-border-l2);border-radius:14px;overflow:hidden}
.atm-area{box-sizing:border-box;width:100%;min-height:140px;resize:vertical;padding:12px;border:0;border-bottom:.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-base);color:inherit;font:inherit;font-size:13px;line-height:20px;outline:none}
.atm-composer-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;background:var(--dsw-alias-bg-layer-1)}
.atm-select{height:30px;max-width:100%;border-radius:15px;border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:inherit;font:inherit;font-size:12px;padding:0 8px;min-width:0}
.atm-select--bare{border-color:transparent;background:transparent}
.atm-callout{border:.5px solid var(--dsw-alias-border-l2);border-radius:12px;padding:10px 14px;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}
.atm-box{border:.5px solid var(--dsw-alias-border-l3);border-radius:12px;padding:10px 14px}
.atm-trigger{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.atm-trigger .atm-input{height:30px;width:auto}
.atm-triggers{display:flex;flex-direction:column;gap:10px;position:relative;padding-right:48px}
.atm-add{position:absolute;right:8px;top:8px}
.atm-trigger-block{display:flex;flex-direction:column;gap:6px}
.atm-trigger-block+.atm-trigger-block{border-top:.5px solid var(--dsw-alias-border-l4);padding-top:10px}
.atm-trigger-label{min-width:56px;margin:0}
.atm-kind{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 10px;border-radius:15px;background:var(--dsw-alias-bg-layer-1);font-size:13px}
.atm-remove{width:26px;height:26px;font-size:12px;color:var(--dsw-alias-label-tertiary)}
.atm-sub-field{padding-left:64px}
.atm-sub-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;padding-left:64px}
.atm-sub-grid label{display:flex;flex-direction:column;gap:2px}
.atm-menu-title{display:inline-flex;align-items:center;gap:8px}
.atm-zone{max-width:220px;margin-left:-8px;color:var(--dsw-alias-label-secondary)}
.atm-code{font:12px/18px ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--dsw-alias-bg-layer-1);border-radius:6px;padding:1px 6px;overflow-wrap:anywhere}
.atm-days{display:flex;gap:4px;flex-wrap:wrap}
.atm-day{height:28px;min-width:40px;border-radius:14px;border:.5px solid var(--dsw-alias-border-l2);background:none;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer}
.atm-day[aria-pressed=true]{background:var(--dsw-alias-label-primary);border-color:transparent;color:var(--dsw-alias-bg-base)}
.atm-adv-head{display:flex;align-items:center;justify-content:space-between;width:100%;border:0;background:none;color:inherit;font:inherit;font-size:14px;padding:2px 0;cursor:pointer}
.atm-tabs{display:flex;gap:4px;margin:10px 0}
.atm-row{display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:.5px solid var(--dsw-alias-border-l4)}
.atm-row:last-child{border-bottom:0}
.atm-row-main{flex:1;min-width:0}
.atm-row-sub{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.atm-switch{position:relative;width:36px;height:20px;border-radius:10px;border:0;background:var(--dsw-alias-bg-layer-2);cursor:pointer;flex:none;padding:0}
.atm-switch:after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:left .15s}
.atm-switch[aria-checked=true]{background:var(--dsw-alias-label-primary)}
.atm-switch[aria-checked=true]:after{left:18px}
.atm-error{color:var(--dsw-alias-state-error-primary);font-size:13px;flex:1;min-width:0}
.atm-kv{display:grid;grid-template-columns:120px 1fr;gap:6px 12px;font-size:13px}
.atm-kv dt{color:var(--dsw-alias-label-tertiary)}
.atm-kv dd{margin:0;overflow-wrap:anywhere}
.atm-pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px;line-height:20px;background:var(--dsw-alias-bg-layer-1);border-radius:10px;padding:10px 12px;max-height:200px;overflow:auto;margin:0}
.atm-h3{margin:4px 0 0;font-size:13px;font-weight:500;color:var(--dsw-alias-label-secondary)}
.atm-run-state{font-size:12px;white-space:nowrap}
.atm-run-state--running,.atm-run-state--starting{color:var(--dsw-alias-state-business-primary)}
.atm-run-state--done{color:var(--dsw-alias-state-success-primary,#1a7f37)}
.atm-run-state--failed{color:var(--dsw-alias-state-error-primary)}
.atm-link{border:0;background:none;padding:0;color:var(--dsw-alias-state-business-primary);font:inherit;font-size:12px;cursor:pointer}
.atm-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:9400;padding:8px 14px;border-radius:12px;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-base);font-size:13px;max-width:calc(100vw - 32px)}
.atm-toast--err{background:var(--dsw-alias-state-error-primary);color:#fff}
@media (max-width:600px){.atm-sub-field,.atm-sub-grid{padding-left:0}.atm-sub-grid{grid-template-columns:1fr}.atm-search{width:100%}.atm-kv{grid-template-columns:1fr}.atm-dialog{max-height:calc(100dvh - 16px)}}
`;

		// ----------------------------------------------------------- helpers

		async function call(path, init) {
			const response = await fetch(path, { cache: 'no-store', credentials: 'same-origin', ...init });
			let body = {};
			try {
				body = await response.json();
			} catch {}
			if (!response.ok) throw new Error(body?.error ?? `HTTP ${response.status}`);
			return body;
		}
		const postJson = (path, body) => call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
		const act = (body) => postJson(ACT_PATH, body);

		const browserZone = () => {
			try {
				return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
			} catch {
				return 'UTC';
			}
		};
		const allZones = () => {
			try {
				return Intl.supportedValuesOf('timeZone');
			} catch {
				return ['UTC', 'Europe/Paris', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'Asia/Shanghai', 'Asia/Tokyo'];
			}
		};

		function scheduleLabel(rule, t) {
			if (!rule) return '';
			switch (rule.kind) {
				case 'hourly': return t('label.hourly', { mm: String(rule.minute ?? 0).padStart(2, '0') });
				case 'daily': return t('label.daily', { time: rule.time });
				case 'weekdays': return t('label.weekdays', { time: rule.time });
				case 'weekly': return t('label.weekly', { days: (rule.weekdays ?? []).map((d) => t(`wd.${d}`)).join(', '), time: rule.time });
				case 'monthly': return t('label.monthly', { day: rule.day, time: rule.time });
				case 'once': return t('label.once', { date: rule.date, time: rule.time });
				default: return '';
			}
		}

		function triggerLabel(task, t, zone = false) {
			const parts = [];
			if (task.schedule) parts.push(zone ? `${scheduleLabel(task.schedule, t)} (${task.schedule.timeZone})` : scheduleLabel(task.schedule, t));
			if (task.github) parts.push(t('label.github', { events: task.github.events.join(', ') }));
			if (task.api) parts.push(t('label.api'));
			return parts.join(' · ');
		}

		function fmtWhen(iso) {
			if (!iso) return '';
			const d = new Date(iso);
			return new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d);
		}
		function untilLabel(iso, t) {
			const s = (Date.parse(iso) - Date.now()) / 1000;
			if (!(s > 0)) return '';
			if (s < 3600) return t('in.m', { n: Math.max(1, Math.round(s / 60)) });
			if (s < 86400 * 2) return t('in.h', { n: Math.round(s / 3600) });
			return t('in.d', { n: Math.round(s / 86400) });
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
				document.addEventListener('pointerdown', down);
				document.addEventListener('keydown', key);
				return () => {
					document.removeEventListener('pointerdown', down);
					document.removeEventListener('keydown', key);
				};
			}, [active, onOutside, ref]);
		}

		function useAutomations() {
			const [data, setData] = useState(null);
			const [error, setError] = useState(null);
			const load = useCallback(async () => {
				try {
					setData(await call(STATE_PATH));
					setError(null);
				} catch (e) {
					setError(e.message);
				}
			}, []);
			const busy = data?.tasks?.some((task) => task.running) ?? false;
			useEffect(() => {
				let alive = true;
				let timer = null;
				const tick = async () => {
					if (!alive) return;
					if (document.visibilityState === 'visible') await load();
					if (alive) timer = setTimeout(tick, busy ? 5_000 : 15_000);
				};
				tick();
				const onVisible = () => {
					if (document.visibilityState === 'visible') load();
				};
				document.addEventListener('visibilitychange', onVisible);
				return () => {
					alive = false;
					clearTimeout(timer);
					document.removeEventListener('visibilitychange', onVisible);
				};
			}, [load, busy]);
			return { data, error, reload: load };
		}

		// ------------------------------------------------------------- icons

		function svg(size, ...children) {
			return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, ...children);
		}
		function Icon({ size = 18 }) {
			return svg(size, h('circle', { cx: 12, cy: 12, r: 8.5 }), h('path', { d: 'M12 7.5V12l3 2' }));
		}
		const Kebab = () => svg(16, h('path', { d: 'M12 6h.01M12 12h.01M12 18h.01', strokeWidth: 2.4 }));
		const Chevron = ({ open }) => svg(14, h('path', { d: open ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6' }));

		// ------------------------------------------------------------- pieces

		function Dialog({ title, onClose, children, foot, wide }) {
			useEffect(() => {
				const key = (e) => {
					if (e.key === 'Escape') onClose();
				};
				document.addEventListener('keydown', key);
				return () => document.removeEventListener('keydown', key);
			}, [onClose]);
			return h('div', { className: 'atm-veil', onPointerDown: (e) => {
				if (e.target === e.currentTarget) onClose();
			} },
			h('div', { className: 'atm-dialog', role: 'dialog', 'aria-modal': true, 'aria-label': title, style: wide ? { width: 'min(760px,100%)' } : undefined },
				h('div', { className: 'atm-dialog-head' }, h('h2', null, title), h('button', { type: 'button', className: 'atm-btn atm-btn--quiet atm-btn--icon', 'aria-label': 'Close', onClick: onClose }, '✕')),
				h('div', { className: 'atm-dialog-body' }, children),
				foot ? h('div', { className: 'atm-dialog-foot' }, foot) : null));
		}

		function Switch({ checked, onChange, label }) {
			return h('button', { type: 'button', role: 'switch', 'aria-checked': checked, 'aria-label': label, className: 'atm-switch', onClick: () => onChange(!checked) });
		}

		function statusOf(task, t) {
			return t(`status.${task.status}`);
		}

		function TaskActions({ task, t, onAction, onEdit, onClose }) {
			const items = [
				task.status !== 'ended' && !task.running ? ['run', t('run.now')] : null,
				task.status === 'active' ? ['pause', t('pause')] : null,
				task.status === 'paused' || task.status === 'disabled' ? ['resume', t('resume')] : null,
				['edit', t('edit')],
				['delete', t('delete')],
			].filter(Boolean);
			return h('div', { className: 'atm-menu', style: { right: 0, top: 36 }, role: 'menu' }, items.map(([key, label]) => h('button', {
				key, type: 'button', role: 'menuitem', className: key === 'delete' ? 'atm-danger' : undefined,
				onClick: (e) => {
					e.stopPropagation();
					onClose();
					if (key === 'edit') onEdit(task);
					else onAction(key, task);
				},
			}, label)));
		}

		function TaskCard({ task, t, workspaces, onOpen, onAction, onEdit }) {
			const [menu, setMenu] = useState(false);
			const ref = useRef(null);
			const close = useCallback(() => setMenu(false), []);
			useOutside(ref, close, menu);
			const ws = task.workspaceId ? workspaces.find((w) => w.id === task.workspaceId) : null;
			const off = task.status === 'disabled' || task.status === 'ended';
			return h('div', { className: 'atm-card', role: 'button', tabIndex: 0, 'data-testid': 'automation-card', onClick: () => onOpen(task), onKeyDown: (e) => {
				if (e.key === 'Enter') onOpen(task);
			} },
			h('div', { className: 'atm-card-top' },
				h('span', { className: 'atm-name', title: task.name }, task.name),
				ws ? h('span', { className: 'atm-tag', title: ws.path }, ws.title) : null,
				task.running ? h('span', { className: 'atm-dot', title: t('running') }) : null),
			h('div', { className: 'atm-preview' }, task.prompt),
			h('div', { className: `atm-meta${off ? ' atm-meta--off' : ''}` },
				h('b', null, statusOf(task, t)),
				task.status === 'ended' ? null : h('span', null, '·'),
				task.status === 'ended' ? null : h('span', null, triggerLabel(task, t)),
				task.status === 'active' && task.nextRunAt ? h('span', null, '·') : null,
				task.status === 'active' && task.nextRunAt ? h('span', { title: fmtWhen(task.nextRunAt) }, t('next', { when: untilLabel(task.nextRunAt, t) || fmtWhen(task.nextRunAt) })) : null),
			h('div', { className: 'atm-kebab', ref },
				h('button', { type: 'button', className: 'atm-btn atm-btn--quiet atm-btn--icon', 'aria-label': t('more'), 'aria-haspopup': 'menu', 'aria-expanded': menu, onClick: (e) => {
					e.stopPropagation();
					setMenu((v) => !v);
				}, onKeyDown: (e) => e.stopPropagation() }, h(Kebab)),
				menu ? h(TaskActions, { task, t, onAction, onEdit, onClose: close }) : null));
		}

		function NewMenu({ t, onDraft, onManual }) {
			const [open, setOpen] = useState(false);
			const ref = useRef(null);
			const close = useCallback(() => setOpen(false), []);
			useOutside(ref, close, open);
			return h('div', { className: 'atm-rel', ref },
				h('button', { type: 'button', className: 'atm-btn atm-btn--primary', 'aria-haspopup': 'menu', 'aria-expanded': open, onClick: () => setOpen((v) => !v) }, t('new'), h(Chevron, { open })),
				open ? h('div', { className: 'atm-menu', style: { right: 0, top: 38 }, role: 'menu' },
					h('button', { type: 'button', role: 'menuitem', onClick: () => {
						close();
						onDraft();
					} }, t('new.draft'), h('small', null, t('new.draft.sub'))),
					h('button', { type: 'button', role: 'menuitem', onClick: () => {
						close();
						onManual();
					} }, t('new.manual'))) : null);
		}

		// ------------------------------------------------------------- form

		function blankTask(options) {
			return {
				name: '',
				prompt: '',
				schedule: { kind: 'daily', time: '09:00', timeZone: browserZone() },
				github: null,
				api: false,
				permission: null,
				model: null,
				workspaceId: null,
				connectors: null,
				notify: { mode: 'never', url: '' },
			};
		}

		function withKind(rule, kind) {
			const base = { kind, timeZone: rule.timeZone ?? browserZone() };
			const time = rule.time ?? '09:00';
			if (kind === 'hourly') return { ...base, minute: rule.minute ?? 0 };
			if (kind === 'weekly') return { ...base, time, weekdays: rule.weekdays?.length ? rule.weekdays : [1] };
			if (kind === 'monthly') return { ...base, time, day: rule.day ?? 1 };
			if (kind === 'once') {
				const tomorrow = new Date(Date.now() + 86_400_000);
				const date = rule.date ?? `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
				return { ...base, time, date };
			}
			return { ...base, time };
		}


		const TRIGGER_KINDS = ['schedule', 'github', 'api'];

		function TriggerIcon({ kind }) {
			if (kind === 'github') return svg(15, h('circle', { cx: 6, cy: 6, r: 2 }), h('circle', { cx: 18, cy: 18, r: 2 }), h('circle', { cx: 6, cy: 18, r: 2 }), h('path', { d: 'M6 8v8M18 16V9a3 3 0 0 0-3-3h-4m0 0 2-2m-2 2 2 2' }));
			if (kind === 'api') return svg(15, h('path', { d: 'M8 8l-4 4 4 4M16 8l4 4-4 4' }));
			return svg(15, h('circle', { cx: 12, cy: 12, r: 8.5 }), h('path', { d: 'M12 7.5V12l3 2' }));
		}

		function AddTrigger({ t, kinds, onAdd }) {
			const [open, setOpen] = useState(false);
			const ref = useRef(null);
			const close = useCallback(() => setOpen(false), []);
			useOutside(ref, close, open);
			if (kinds.length === 0) return null;
			return h('div', { className: 'atm-rel', ref },
				h('button', { type: 'button', className: 'atm-btn atm-btn--quiet atm-btn--icon', 'aria-label': t('trigger.add'), title: t('trigger.add'), 'aria-haspopup': 'menu', 'aria-expanded': open, onClick: () => setOpen((v) => !v) }, '+'),
				open ? h('div', { className: 'atm-menu', style: { right: 0, top: 36, minWidth: 280 }, role: 'menu' }, kinds.map((k) => h('button', { key: k, type: 'button', role: 'menuitem', onClick: () => {
					close();
					onAdd(k);
				} }, h('span', { className: 'atm-menu-title' }, h(TriggerIcon, { kind: k }), t(`trigger.${k}`)), h('small', null, t(`trigger.${k}.sub`))))) : null);
		}

		function TriggerHead({ kind, t, first, removable, onRemove }) {
			return h(React.Fragment, null,
				h('span', { className: 'atm-label atm-trigger-label' }, first ? t('form.trigger') : ''),
				h('span', { className: 'atm-kind' }, h(TriggerIcon, { kind }), t(`trigger.${kind}`)),
				removable ? h('button', { type: 'button', className: 'atm-btn atm-btn--quiet atm-btn--icon atm-remove', 'aria-label': t('trigger.remove'), title: t('trigger.remove'), onClick: onRemove }, '✕') : null);
		}

		function Triggers({ form, set, options, t }) {
			const present = TRIGGER_KINDS.filter((k) => (k === 'api' ? form.api : form[k]));
			const add = (k) => {
				if (k === 'schedule') set({ schedule: { kind: 'daily', time: '09:00', timeZone: browserZone() } });
				if (k === 'github') set({ github: { events: ['pull_request'], repo: '', actions: [] } });
				if (k === 'api') set({ api: true });
			};
			const remove = (k) => set(k === 'api' ? { api: false } : { [k]: null });
			const events = options.githubEvents ?? ['push', 'pull_request', 'issues', 'release', 'workflow_run'];
			const rows = present.map((k, i) => {
				const head = h(TriggerHead, { kind: k, t, first: i === 0, removable: present.length > 1, onRemove: () => remove(k) });
				if (k === 'schedule') return h(TriggerRow, { key: k, rule: form.schedule, t, head, onChange: (schedule) => set({ schedule }) });
				if (k === 'github') {
					const g = form.github;
					return h('div', { key: k, className: 'atm-trigger-block' },
						h('div', { className: 'atm-trigger' }, head),
						h('div', { className: 'atm-sub-field' }, h('div', { className: 'atm-row-sub' }, t('github.events')),
							h('div', { className: 'atm-days', style: { marginTop: 4 } }, events.map((e) => {
								const on = g.events.includes(e);
								return h('button', { key: e, type: 'button', className: 'atm-day', 'aria-pressed': on, onClick: () => {
									const next = on ? g.events.filter((x) => x !== e) : [...g.events, e];
									if (next.length > 0) set({ github: { ...g, events: next } });
								} }, e);
							}))),
						h('div', { className: 'atm-sub-grid' },
							h('label', { className: 'atm-row-sub' }, t('github.repo'), h('input', { className: 'atm-input', placeholder: t('github.repo.ph'), value: g.repo, onChange: (e) => set({ github: { ...g, repo: e.target.value } }) })),
							h('label', { className: 'atm-row-sub' }, t('github.actions'), h('input', { className: 'atm-input', placeholder: t('github.actions.ph'), value: Array.isArray(g.actions) ? g.actions.join(', ') : g.actions ?? '', onChange: (e) => set({ github: { ...g, actions: e.target.value } }) }))));
				}
				return h('div', { key: k, className: 'atm-trigger-block' },
					h('div', { className: 'atm-trigger' }, head),
					h('div', { className: 'atm-row-sub atm-sub-field' }, t('api.note')));
			});
			const missing = TRIGGER_KINDS.filter((k) => !present.includes(k));
			return h('div', { className: 'atm-box atm-triggers' },
				rows.length === 0 ? h('div', { className: 'atm-trigger' }, h('span', { className: 'atm-label atm-trigger-label' }, t('form.trigger')), h('span', { className: 'atm-row-sub' }, t('trigger.none'))) : rows,
				h('div', { className: 'atm-add' }, h(AddTrigger, { t, kinds: missing, onAdd: add })));
		}

		function TriggerRow({ rule, t, head, onChange }) {
			const zones = useMemo(() => {
				const list = allZones();
				return list.includes(rule.timeZone) ? list : [rule.timeZone, ...list];
			}, [rule.timeZone]);
			const set = (patch) => onChange({ ...rule, ...patch });
			return h('div', { className: 'atm-trigger-block' },
				h('div', { className: 'atm-trigger' },
					head,
					h('select', { className: 'atm-select', 'aria-label': t('trigger.schedule'), value: rule.kind, onChange: (e) => onChange(withKind(rule, e.target.value)) },
						['hourly', 'daily', 'weekdays', 'weekly', 'monthly', 'once'].map((k) => h('option', { key: k, value: k }, t(`kind.${k}`)))),
					rule.kind === 'once' ? h('input', { className: 'atm-input', type: 'date', value: rule.date, 'aria-label': 'Date', onChange: (e) => set({ date: e.target.value }) }) : null,
					rule.kind === 'monthly' ? h(React.Fragment, null, h('span', { className: 'atm-note' }, t('form.on.day')),
						h('input', { className: 'atm-input', type: 'number', min: 1, max: 31, style: { width: 64 }, value: rule.day, 'aria-label': t('form.on.day'), onChange: (e) => set({ day: Math.min(31, Math.max(1, Number(e.target.value) || 1)) }) })) : null,
					rule.kind === 'hourly'
						? h(React.Fragment, null, h('span', { className: 'atm-note' }, t('form.minute')),
							h('input', { className: 'atm-input', type: 'number', min: 0, max: 59, style: { width: 64 }, value: rule.minute, 'aria-label': t('form.minute'), onChange: (e) => set({ minute: Math.min(59, Math.max(0, Number(e.target.value) || 0)) }) }))
						: h(React.Fragment, null, h('span', { className: 'atm-note' }, t('form.at')),
							h('input', { className: 'atm-input', type: 'time', value: rule.time, 'aria-label': 'Time', onChange: (e) => e.target.value && set({ time: e.target.value.slice(0, 5) }) }))),
				h('div', { className: 'atm-sub-field' }, h('select', { className: 'atm-select atm-select--bare atm-zone', 'aria-label': t('form.zone'), title: t('form.zone'), value: rule.timeZone, onChange: (e) => set({ timeZone: e.target.value }) },
					zones.map((z) => h('option', { key: z, value: z }, z)))),
				rule.kind === 'weekly' ? h('div', { className: 'atm-days atm-sub-field' }, [1, 2, 3, 4, 5, 6, 7].map((d) => {
					const on = rule.weekdays.includes(d);
					return h('button', { key: d, type: 'button', className: 'atm-day', 'aria-pressed': on, onClick: () => {
						const next = on ? rule.weekdays.filter((x) => x !== d) : [...rule.weekdays, d].sort();
						if (next.length > 0) set({ weekdays: next });
					} }, t(`wd.${d}`));
				})) : null);
		}

		function Advanced({ form, set, options, t }) {
			const [open, setOpen] = useState(Boolean(form.workspaceId || form.connectors || form.notify?.mode !== 'never'));
			const [tab, setTab] = useState('general');
			const connectors = options.connectors ?? [];
			return h('div', { className: 'atm-box' },
				h('button', { type: 'button', className: 'atm-adv-head', 'aria-expanded': open, onClick: () => setOpen((v) => !v) }, t('advanced'), h(Chevron, { open })),
				open ? h(React.Fragment, null,
					h('div', { className: 'atm-tabs', role: 'tablist' }, ['general', 'connectors', 'notifications'].map((k) => h('button', { key: k, type: 'button', role: 'tab', className: 'atm-chip', 'aria-pressed': tab === k, 'aria-selected': tab === k, onClick: () => setTab(k) }, t(`tab.${k}`)))),
					tab === 'general' ? h('div', { className: 'atm-row' },
						h('div', { className: 'atm-row-main' }, h('div', null, t('workspace')), h('div', { className: 'atm-row-sub' }, t('workspace.sub'))),
						h('select', { className: 'atm-select', 'aria-label': t('workspace'), value: form.workspaceId ?? '', onChange: (e) => set({ workspaceId: e.target.value || null }), style: { maxWidth: 220 } },
							h('option', { value: '' }, t('workspace.none')),
							(options.workspaces ?? []).map((w) => h('option', { key: w.id, value: w.id, title: w.path }, w.title)))) : null,
					tab === 'connectors' ? (connectors.length === 0 ? h('div', { className: 'atm-row-sub' }, t('connectors.none')) : h(React.Fragment, null,
						h('div', { className: 'atm-row' },
							h('div', { className: 'atm-row-main' }, h('div', null, t('connectors.all')), h('div', { className: 'atm-row-sub' }, form.connectors === null ? t('connectors.all.sub') : t('connectors.pick.sub'))),
							h(Switch, { checked: form.connectors === null, label: t('connectors.all'), onChange: (all) => set({ connectors: all ? null : connectors.filter((c) => c.enabled).map((c) => c.name) }) })),
						form.connectors === null ? null : connectors.map((c) => h('div', { key: c.name, className: 'atm-row' },
							h('div', { className: 'atm-row-main' }, c.name, c.enabled ? null : h('span', { className: 'atm-row-sub' }, ` · ${t('connectors.disabled')}`)),
							h(Switch, { checked: form.connectors.includes(c.name), label: c.name, onChange: (on) => set({ connectors: on ? [...form.connectors, c.name] : form.connectors.filter((n) => n !== c.name) }) }))))) : null,
					tab === 'notifications' ? h(React.Fragment, null,
						h('div', { className: 'atm-row' },
							h('div', { className: 'atm-row-main' }, h('div', null, t('notify')), h('div', { className: 'atm-row-sub' }, t('notify.sub'))),
							h('select', { className: 'atm-select', 'aria-label': t('notify'), value: form.notify?.mode ?? 'never', onChange: (e) => set({ notify: { ...form.notify, mode: e.target.value } }) },
								['never', 'failure', 'always'].map((m) => h('option', { key: m, value: m }, t(`notify.${m}`))))),
						form.notify?.mode && form.notify.mode !== 'never' ? h('div', { className: 'atm-field', style: { paddingTop: 8 } },
							h('label', { className: 'atm-label' }, t('notify.url')),
							h('input', { className: 'atm-input', type: 'url', placeholder: 'https://ntfy.sh/my-topic', value: form.notify.url ?? '', onChange: (e) => set({ notify: { ...form.notify, url: e.target.value } }) })) : null) : null) : null);
		}

		const PERMISSION_NAMES = { 'read-only': 'Read only', 'workspace-write': 'Workspace write', 'danger-full-access': 'Full access', auto: 'Auto' };
		const permissionName = (p) => (p.name && p.name !== p.value ? p.name : PERMISSION_NAMES[p.value] ?? p.value);

		function modelKey(m) {
			return m ? `${m.provider}\u0000${m.model}` : '';
		}

		function TaskForm({ initial, editing, options, t, onClose, onSaved }) {
			const [form, setForm] = useState(initial);
			const [busy, setBusy] = useState(false);
			const [error, setError] = useState(null);
			const set = (patch) => setForm((f) => ({ ...f, ...patch }));
			const permission = (options.permissions ?? []).find((p) => p.value === (form.permission ?? options.defaultPermission));
			const models = options.models ?? [];
			const save = async () => {
				setBusy(true);
				setError(null);
				try {
					const task = { ...form, ...(form.workflow ? { model: null, permission: null, workspaceId: null, connectors: null, capabilityProfileId: null, checks: [] } : {}), github: form.github ? { ...form.github, actions: Array.isArray(form.github.actions) ? form.github.actions : String(form.github.actions ?? '').split(',').map((a) => a.trim()).filter(Boolean) } : null };
					const answer = await act(editing ? { action: 'update', id: editing.id, task } : { action: 'create', task });
					onSaved(answer.task, editing ? 'saved' : null);
				} catch (e) {
					setError(e.message);
					setBusy(false);
				}
			};
			return h(Dialog, {
				title: editing ? t('form.edit') : t('form.new'), onClose,
				foot: h(React.Fragment, null,
					h('span', { className: 'atm-error', role: error ? 'alert' : undefined }, error ?? ''),
					h('button', { type: 'button', className: 'atm-btn', onClick: onClose }, t('cancel')),
					h('button', { type: 'button', className: 'atm-btn atm-btn--primary', disabled: busy || !form.name.trim() || !form.prompt.trim() || !(form.schedule || form.github || form.api), onClick: save }, busy ? t('saving') : editing ? t('save') : t('create'))),
			},
			h('div', { className: 'atm-field' },
				h('label', { className: 'atm-label', htmlFor: 'atm-name' }, t('form.name')),
				h('input', { id: 'atm-name', className: 'atm-input', maxLength: 120, placeholder: t('form.name.ph'), value: form.name, onChange: (e) => set({ name: e.target.value }), autoFocus: !editing })),
			h(WorkflowSelection, { value: form.workflow, onChange: (workflow) => set({ workflow, model: null, permission: null, workspaceId: null, connectors: null, capabilityProfileId: null, checks: [] }), options: options.workflows ?? [] }),
			h('div', { className: 'atm-composer' },
				h('textarea', { className: 'atm-area', 'aria-label': t('detail.instructions'), placeholder: t('form.prompt.ph'), value: form.prompt, onChange: (e) => set({ prompt: e.target.value }) }),
				h('div', { className: 'atm-composer-bar' },
					h('select', { className: 'atm-select atm-select--bare', 'aria-label': t('detail.permission'), disabled: Boolean(form.workflow), value: form.permission ?? '', onChange: (e) => set({ permission: e.target.value || null }) },
						h('option', { value: '' }, t('form.permission.default')),
						(options.permissions ?? []).map((p) => h('option', { key: p.value, value: p.value, title: p.description }, permissionName(p)))),
					h('select', { className: 'atm-select atm-select--bare', 'aria-label': t('detail.model'), disabled: Boolean(form.workflow), value: modelKey(form.model), onChange: (e) => {
						const m = models.find((x) => modelKey(x) === e.target.value);
						set({ model: m ? { provider: m.provider, model: m.model } : null });
					} },
					h('option', { value: '' }, t('form.model.default')),
					models.map((m) => h('option', { key: modelKey(m), value: modelKey(m) }, models.some((o) => o.provider !== m.provider) ? `${m.name} · ${m.providerName}` : m.name))))),
			permission ? h('div', { className: 'atm-callout' }, permission.approval === 'never' ? t('form.never') : t('form.ask')) : null,
			h('label', { className: 'atm-field' }, 'Capability profile', h('select', { className: 'atm-select', disabled: Boolean(form.workflow), value: form.capabilityProfileId ?? '', onChange: (e) => set({ capabilityProfileId: e.target.value || null }) }, h('option', { value: '' }, 'Session defaults'), (options.capabilityProfiles ?? []).map((p) => h('option', { key: p.id, value: p.id }, p.name ?? p.title ?? p.id)))),
			form.workflow ? null : h(ChecksEditor, { checks: form.checks ?? [], onChange: (checks) => set({ checks }) }),
			h(Triggers, { form, set, options, t }),
			h(Advanced, { form, set, options, t }));
		}

		function WorkflowSelection({ value, onChange, options }) {
            const selected = options.find((w) => w.id === value?.id);
            const version = selected?.versions.find((v) => v.number === value?.version);
            return h('fieldset', { className: 'atm-field' }, h('legend', { className: 'atm-label' }, 'Reusable workflow'),
                h('select', { className: 'atm-select', 'aria-label': 'Reusable workflow', value: value?.id ?? '', onChange: (e) => { const w = options.find((x) => x.id === e.target.value); onChange(w ? { id: w.id, version: w.versions.at(-1).number, inputs: {} } : null); } }, h('option', { value: '' }, 'Run the instructions below'), options.map((w) => h('option', { key: w.id, value: w.id }, w.name))),
                selected ? h(React.Fragment, null,
                    h('p', { className: 'atm-row-sub' }, 'This schedule runs the selected workflow version. Configure execution settings and acceptance checks in its steps; the instructions below describe the task.'),
                    h('select', { className: 'atm-select', 'aria-label': 'Workflow version', value: value.version, onChange: (e) => onChange({ ...value, version: Number(e.target.value), inputs: {} }) }, selected.versions.map((v) => h('option', { key: v.number, value: v.number }, `Version ${v.number}`))),
                    (version?.inputs ?? []).map((f) => h('label', { key: f.name, className: 'atm-field' }, f.label, f.type === 'boolean' ? h('select', { className: 'atm-select', value: value.inputs[f.name] === undefined ? '' : String(value.inputs[f.name]), onChange: (e) => onChange({ ...value, inputs: { ...value.inputs, [f.name]: e.target.value === 'true' } }) }, h('option', { value: '' }, 'Choose'), h('option', { value: 'true' }, 'Yes'), h('option', { value: 'false' }, 'No')) : h('input', { className: 'atm-input', type: f.type === 'number' ? 'number' : 'text', value: value.inputs[f.name] ?? '', onChange: (e) => onChange({ ...value, inputs: { ...value.inputs, [f.name]: f.type === 'number' ? Number(e.target.value) : e.target.value } }) })))) : null);
        }

		function ChecksEditor({ checks, onChange }) {
            const add = () => onChange([...checks, { id: `check-${Date.now()}`, kind: 'file_exists', label: 'Expected output', path: '' }]);
            const update = (index, patch) => onChange(checks.map((c, i) => i === index ? { ...c, ...patch } : c));
            return h('fieldset', { className: 'atm-field' }, h('legend', { className: 'atm-label' }, 'Acceptance checks'),
                h('p', { className: 'atm-row-sub' }, 'Verify concrete results after the agent finishes. Without checks the outcome stays unverified.'),
                checks.map((c, i) => h('div', { key: c.id, className: 'atm-field' },
                    h('input', { className: 'atm-input', value: c.label, placeholder: 'Check name', onChange: (e) => update(i, { label: e.target.value }) }),
                    h('select', { className: 'atm-select', value: c.kind, onChange: (e) => update(i, { kind: e.target.value }) }, ['file_exists', 'file_contains', 'git_clean', 'http_status'].map((k) => h('option', { key: k, value: k }, k.replaceAll('_', ' ')))),
                    c.kind.startsWith('file_') ? h('input', { className: 'atm-input', value: c.path ?? '', placeholder: 'Path relative to the session worktree', onChange: (e) => update(i, { path: e.target.value }) }) : null,
                    c.kind === 'file_contains' ? h('input', { className: 'atm-input', value: c.contains ?? '', placeholder: 'Expected text', onChange: (e) => update(i, { contains: e.target.value }) }) : null,
                    c.kind === 'http_status' ? h('input', { className: 'atm-input', value: c.url ?? '', placeholder: 'https://service/health', onChange: (e) => update(i, { url: e.target.value, status: 200 }) }) : null,
                    h('button', { type: 'button', className: 'atm-link', onClick: () => onChange(checks.filter((_, n) => n !== i)) }, 'Remove check'))),
                h('button', { type: 'button', className: 'atm-btn', onClick: add }, 'Add acceptance check'));
        }

		function DraftDialog({ t, onClose, onDrafted }) {
			const [text, setText] = useState('');
			const [busy, setBusy] = useState(false);
			const [error, setError] = useState(null);
			const go = async () => {
				setBusy(true);
				setError(null);
				try {
					const { draft } = await postJson(DRAFT_PATH, { description: text, timeZone: browserZone() });
					onDrafted(draft);
				} catch (e) {
					setError(e.message);
					setBusy(false);
				}
			};
			return h(Dialog, {
				title: t('draft.title'), onClose,
				foot: h(React.Fragment, null,
					h('span', { className: 'atm-error', role: error ? 'alert' : undefined }, error ?? ''),
					h('button', { type: 'button', className: 'atm-btn', onClick: onClose }, t('cancel')),
					h('button', { type: 'button', className: 'atm-btn atm-btn--primary', disabled: busy || !text.trim(), onClick: go }, busy ? t('draft.busy') : t('draft.go'))),
			},
			h('div', { className: 'atm-composer' },
				h('textarea', { className: 'atm-area', autoFocus: true, placeholder: t('draft.hint'), value: text, onChange: (e) => setText(e.target.value), onKeyDown: (e) => {
					if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && text.trim() && !busy) go();
				} })));
		}

		// ----------------------------------------------------------- detail


		function Copy({ value, t }) {
			const [done, setDone] = useState(false);
			return h('button', { type: 'button', className: 'atm-link', onClick: async () => {
				try {
					await navigator.clipboard.writeText(value);
					setDone(true);
					setTimeout(() => setDone(false), 1500);
				} catch {}
			} }, done ? t('hook.copied') : t('hook.copy'));
		}

		function HookInfo({ task, t, onRotate }) {
			const [shown, setShown] = useState(false);
			const url = `${window.location.origin}${task.hookPath}`;
			const curl = `curl -X POST '${url}' \\\n  -H 'Authorization: Bearer ${shown ? task.secret : '…'}' \\\n  -H 'content-type: application/json' \\\n  -d '{"input": "…"}'`;
			return h(React.Fragment, null,
				h('h3', { className: 'atm-h3' }, t('hook.title')),
				h('div', { className: 'atm-row-sub' }, task.github ? t('hook.github.help') : null, task.github && task.api ? ' ' : null, task.api ? t('hook.api.help') : null),
				h('dl', { className: 'atm-kv' },
					h('dt', null, t('hook.url')), h('dd', null, h('code', { className: 'atm-code' }, url), ' ', h(Copy, { value: url, t })),
					task.github ? h('dt', null, t('hook.type')) : null, task.github ? h('dd', null, h('code', { className: 'atm-code' }, 'application/json')) : null,
					h('dt', null, task.github ? t('hook.secret') : t('hook.token')), h('dd', null,
						h('code', { className: 'atm-code' }, shown ? task.secret : '••••••••••••'), ' ',
						h('button', { type: 'button', className: 'atm-link', onClick: () => setShown((v) => !v) }, shown ? t('hook.hide') : t('hook.show')), ' ',
						h(Copy, { value: task.secret, t }), ' ',
						h('button', { type: 'button', className: 'atm-link', onClick: onRotate }, t('hook.rotate')))),
				task.api ? h('pre', { className: 'atm-pre' }, curl) : null);
		}

		function Detail({ task, options, t, onClose, onAction, onEdit, onOpenSession }) {
			const ws = task.workspaceId ? (options.workspaces ?? []).find((w) => w.id === task.workspaceId) : null;
			const model = task.model ? (options.models ?? []).find((m) => m.provider === task.model.provider && m.model === task.model.model) : null;
			const permission = task.permission ? (options.permissions ?? []).find((p) => p.value === task.permission) : null;
			const runs = task.runs ?? [];
			return h(Dialog, {
				title: task.name, onClose, wide: true,
				foot: h(React.Fragment, null,
					h('button', { type: 'button', className: 'atm-btn atm-btn--quiet atm-btn--danger', onClick: () => onAction('delete', task) }, t('delete')),
					h('span', { className: 'atm-grow' }),
					h('button', { type: 'button', className: 'atm-btn', onClick: () => onEdit(task) }, t('edit')),
					task.status === 'active' ? h('button', { type: 'button', className: 'atm-btn', onClick: () => onAction('pause', task) }, t('pause')) : null,
					task.status === 'paused' || task.status === 'disabled' ? h('button', { type: 'button', className: 'atm-btn', onClick: () => onAction('resume', task) }, t('resume')) : null,
					h('button', { type: 'button', className: 'atm-btn atm-btn--primary', disabled: task.running || task.status === 'ended', onClick: () => onAction('run', task) }, task.running ? t('running') : t('run.now'))),
			},
			task.disabledReason ? h('div', { className: 'atm-notice atm-notice--err' }, task.disabledReason) : null,
			h('dl', { className: 'atm-kv' },
				h('dt', null, t('form.trigger')), h('dd', null, `${statusOf(task, t)} · ${triggerLabel(task, t, true)}`),
				task.nextRunAt ? h('dt', null, t('detail.next')) : null, task.nextRunAt ? h('dd', null, `${fmtWhen(task.nextRunAt)} · ${untilLabel(task.nextRunAt, t)}`) : null,
				h('dt', null, t('detail.model')), h('dd', null, model ? model.name : task.model ? task.model.model : t('form.model.default')),
				h('dt', null, t('detail.permission')), h('dd', null, permission ? permissionName(permission) : task.permission ?? t('form.permission.default')),
				h('dt', null, t('detail.workspace')), h('dd', null, ws ? `${ws.title} (${ws.path})` : t('workspace.none'))),
			task.github || task.api ? h(HookInfo, { task, t, onRotate: () => onAction('rotate', task) }) : null,
			h('h3', { className: 'atm-h3' }, t('detail.instructions')),
			h('pre', { className: 'atm-pre' }, task.prompt),
			h('h3', { className: 'atm-h3' }, t('detail.runs')),
			runs.length === 0 ? h('div', { className: 'atm-row-sub' }, t('detail.runs.none')) : h('div', null, runs.map((run) => h('div', { key: run.id, className: 'atm-row' },
				h('div', { className: 'atm-row-main' },
					h('div', null, fmtWhen(run.startedAt), run.trigger !== 'schedule' ? h('span', { className: 'atm-row-sub' }, ` · ${t(`run.${run.trigger}`)}`) : null),
					run.error ? h('div', { className: 'atm-run-error', title: run.error }, run.error) : null,
					run.receipt ? h('details', null, h('summary', null, `Evidence · ${run.receipt.status}`), (run.receipt.checks ?? []).map((c) => h('p', { key: c.id }, `${c.label}: ${c.status}`, h('pre', { className: 'atm-pre' }, JSON.stringify(c.evidence, null, 2))))) : null),
				h('span', { className: `atm-run-state atm-run-state--${run.status}` }, t(`run.${run.status}`)),
				run.sessionId ? h('button', { type: 'button', className: 'atm-link', onClick: () => onOpenSession(run.sessionId) }, t('detail.open')) : null))));
		}

		// ------------------------------------------------------------- page

		function Page({ t, openSession, openReminders }) {
			const { data, error, reload } = useAutomations();
			const [query, setQuery] = useState('');
			const [filter, setFilter] = useState('all');
			const [form, setForm] = useState(null);
			const [drafting, setDrafting] = useState(false);
			const [detailId, setDetailId] = useState(null);
			const [toast, setToast] = useState(null);
			const toastTimer = useRef(null);
			const say = (text, err = false) => {
				clearTimeout(toastTimer.current);
				setToast({ text, err });
				toastTimer.current = setTimeout(() => setToast(null), 4000);
			};
			const options = data?.options ?? {};
			const tasks = data?.tasks ?? [];
			const detail = detailId ? tasks.find((x) => x.id === detailId) ?? null : null;

			const onAction = async (action, task) => {
				if (action === 'delete' && !window.confirm(t('delete.confirm', { name: task.name }))) return;
				if (action === 'rotate' && !window.confirm(t('hook.rotate.confirm'))) return;
				try {
					await act({ action, id: task.id });
					if (action === 'delete') setDetailId(null);
					say(t({ run: 'started', pause: 'paused', resume: 'resumed', delete: 'deleted', rotate: 'hook.rotated' }[action], { name: task.name }));
				} catch (e) {
					say(e.message, true);
				}
				reload();
			};
			const onEdit = (task) => {
				setDetailId(null);
				setForm({ initial: { name: task.name, prompt: task.prompt, schedule: task.schedule ?? null, github: task.github ?? null, api: task.api === true, permission: task.permission ?? null, model: task.model ?? null, workspaceId: task.workspaceId ?? null, connectors: task.connectors ?? null, checks: task.checks ?? [], capabilityProfileId: task.capabilityProfileId ?? null, workflow: task.workflow ?? null, notify: task.notify ?? { mode: 'never', url: '' } }, editing: task });
			};
			const q = query.trim().toLowerCase();
			const shown = tasks.filter((task) => {
				if (filter === 'active' && task.status !== 'active') return false;
				if (filter === 'paused' && task.status !== 'paused') return false;
				if (filter === 'off' && task.status !== 'disabled' && task.status !== 'ended') return false;
				return q === '' || task.name.toLowerCase().includes(q) || task.prompt.toLowerCase().includes(q);
			}).sort((a, b) => (a.status === 'active') === (b.status === 'active') ? a.name.localeCompare(b.name) : a.status === 'active' ? -1 : 1);

			let body;
			if (data === null) body = error ? h('div', { className: 'atm-notice atm-notice--err' }, t('error.load', { error })) : h('div', { className: 'atm-notice' }, '…');
			else if (tasks.length === 0) {
				body = h('div', { className: 'atm-empty' }, h('div', null, t('empty')), h('p', null, t('empty.sub')),
					h('div', { style: { display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' } },
						h('button', { type: 'button', className: 'atm-btn', onClick: () => setDrafting(true) }, t('new.draft')),
						h('button', { type: 'button', className: 'atm-btn atm-btn--primary', onClick: () => setForm({ initial: blankTask(options) }) }, t('new.manual'))));
			} else if (shown.length === 0) body = h('div', { className: 'atm-notice' }, t('nomatch'));
			else body = h('div', { className: 'atm-grid' }, shown.map((task) => h(TaskCard, { key: task.id, task, t, workspaces: options.workspaces ?? [], onOpen: (x) => setDetailId(x.id), onAction, onEdit })));

			const reminders = options.reminders ?? 0;
			return h('div', { className: 'atm-page', 'data-testid': 'automations' },
				h('style', null, CSS),
				h('div', { className: 'atm-scroll' },
					h('div', { className: 'atm-content' },
						h('div', { className: 'atm-head' },
							h('div', null, h('h1', null, t('title')), h('div', { className: 'atm-sub' }, t('subtitle'))),
							h(NewMenu, { t, onDraft: () => setDrafting(true), onManual: () => setForm({ initial: blankTask(options) }) })),
						h('div', { className: 'atm-bar' },
							['all', 'active', 'paused', 'off'].map((k) => h('button', { key: k, type: 'button', className: 'atm-chip', 'aria-pressed': filter === k, onClick: () => setFilter(k) }, t(`filter.${k}`))),
							reminders > 0 && openReminders ? h('span', { className: 'atm-note' }, reminders === 1 ? t('reminders.one') : t('reminders', { n: reminders }), ' · ', h('button', { type: 'button', onClick: openReminders }, t('reminders.show'))) : null,
							h('span', { className: 'atm-grow' }),
							h('input', { className: 'atm-input atm-search', type: 'search', placeholder: t('search'), 'aria-label': t('search'), value: query, onChange: (e) => setQuery(e.target.value) })),
						data !== null && error ? h('div', { className: 'atm-notice atm-notice--err' }, t('error.load', { error })) : null,
						body)),
				detail ? h(Detail, { task: detail, options, t, onClose: () => setDetailId(null), onAction, onEdit, onOpenSession: (id) => {
					setDetailId(null);
					openSession(id);
				} }) : null,
				drafting ? h(DraftDialog, { t, onClose: () => setDrafting(false), onDrafted: (draft) => {
					setDrafting(false);
					setForm({ initial: { ...blankTask(options), name: draft.name, prompt: draft.prompt, schedule: draft.schedule ?? blankTask(options).schedule } });
				} }) : null,
				form ? h(TaskForm, { initial: form.initial, editing: form.editing ?? null, options, t, onClose: () => setForm(null), onSaved: (task, how) => {
					setForm(null);
					if (how === 'saved') say(t('saved', { name: task.name }));
					else if (task) setDetailId(task.id);
					reload();
				} }) : null,
				toast ? h('div', { className: `atm-toast${toast.err ? ' atm-toast--err' : ''}`, role: 'status' }, toast.text) : null);
		}

		/**
		 * Client plugin body: dictionaries, the sidebar row and its page.
		 * `slots.inject` waits for each slot's declaration, so load order does not matter.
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
			}, 'automations: dictionaries');

			const t = ctx.locale.bind(NS);
			const openSession = (id) => {
				try {
					ctx.uiWorkspace.openSession(id);
				} catch (error) {
					console.error('[automations] open session failed', error);
				}
			};
			const openReminders = () => {
				try {
					ctx.layout.selectPanel(REMINDERS_PANEL);
				} catch (error) {
					console.error('[automations] open reminders failed', error);
				}
			};

			ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
				name: 'sidebar.panellist',
				id: PANEL_ID,
				order: 11.5,
				label: () => t('nav'),
			}, Icon));
			ctx.slots.inject('main', () => ctx.slots.register({
				name: 'main',
				key: PANEL_ID,
				inject: () => ({ t, openSession, openReminders }),
			}, Page));
		}

		return { inject: ['slots', 'locale', 'uiWorkspace', 'layout'], apply };
	},
});
