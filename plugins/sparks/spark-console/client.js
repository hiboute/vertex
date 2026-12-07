/**
 * spark-console: Client half, the Sparks panel in the left sidebar.
 *
 * A `sidebar.panellist` row ("Sparks", next to Scheduled tasks and Plugins)
 * opens a `main` page with both DGX Sparks: what each one serves and under
 * which route (`spark`, `jev`), memory, GPU, live throughput, the engine's
 * loading step, jobs in progress with their log, and a recipe picker per
 * Spark to start another recipe or load a model from disk. Everything goes
 * through the Host half (`/api/spark-console/*`), which holds the console
 * route and token.
 *
 * Polls every 4 s while the page is open and the tab visible.
 *
 * Follows the bundle conventions of this deployment: `window.__ModuleLoader__`,
 * dictionaries for en/zh, `slots` + `locale` injected services, `--dsw-alias-*`
 * theme tokens (dsh's own DeepSeek look).
 */

window.__ModuleLoader__.load({
	id: '@vertex-harness/spark-console',
	factory: (require) => {
		const React = require('react');
		const h = React.createElement;
		const { useState, useEffect, useRef, useCallback } = React;

		const NS = 'spark-console';
		const PANEL_ID = 'spark-console';
		const STATE_PATH = '/api/spark-console/state';
		const ACT_PATH = '/api/spark-console/act';
		const LOG_PATH = '/api/spark-console/log';
		const ENABLED_PATH = '/api/spark-console/enabled';
		const POLL_MS = 4000;

		const en = {
			'panel': 'Sparks',
			'title': 'Sparks',
			'subtitle': 'DGX Spark pair, from the Spark Console',
			'open.console': 'Open console',
			'state.serving': 'Serving',
			'state.loading': 'Loading',
			'state.idle': 'Idle',
			'state.offline': 'Offline',
			'state.busy': 'Changing',
			'serves.as': 'serves as',
			'nothing': 'Nothing loaded',
			'both': 'both Sparks',
			'mem': 'Memory',
			'swap': '+ {swap} swap',
			'gpu': 'GPU',
			'rate': 'Output',
			'prompt': 'Prompt',
			'requests': 'Requests',
			'requests.value': '{running} running · {waiting} queued',
			'context': 'Context',
			'up.for': 'up {ago}',
			'switch': 'Switch model',
			'stop': 'Stop',
			'stop.confirm': 'Stop {label} on {node}?',
			'recipes': 'Recipes',
			'models': 'Models on disk',
			'activity': 'Activity',
			'activity.empty': 'No recent jobs.',
			'search': 'Search recipes and models',
			'start': 'Start',
			'start.on': 'Start on {node}',
			'load': 'Load',
			'load.on': 'Load on {node}',
			'replaces': 'Replaces {label} on {nodes}.',
			'replaces.none': 'Nothing is running on {nodes}.',
			'route': 'Route',
			'route.default': 'recipe default ({route})',
			'picker.title': 'Switch model on {node}',
			'picker.empty': 'Nothing matches.',
			'picker.missing': 'not all on disk',
			'cancel': 'Cancel',
			'close': 'Close',
			'log': 'Log',
			'dismiss': 'Clear',
			'log.title': 'Log: {title}',
			'log.loading': 'Loading the log…',
			'log.empty': 'The log is empty.',
			'job.running': 'Running',
			'job.done': 'Done',
			'job.failed': 'Failed',
			'job.cancelled': 'Cancelled',
			'started': 'Started {title}.',
			'error.load': 'Could not reach the Spark Console: {error}',
			'readonly': 'Read only: the harness has no console token (SPARK_CONSOLE_TOKEN).',
			'ago.s': '{n} s ago',
			'ago.m': '{n} min ago',
			'ago.h': '{n} h ago',
			'ago.d': '{n} d ago',
			'for.m': '{n} min',
			'for.h': '{n} h',
			'for.d': '{n} d',
			'tag.vision': 'Vision',
			'tag.redteam': 'Red teaming',
			'hub.title': 'Model hub',
			'hub.subtitle': 'Find models on Hugging Face and run them on the Sparks',
			'tab.discover': 'Discover',
			'tab.device': 'On Device',
			'tab.sparks': 'Sparks & activity',
			'search.hub': 'Search Hugging Face models',
			'search.device': 'Search models on the Sparks',
			'sort.trending': 'Trending',
			'sort.likes': 'Most liked',
			'sort.downloads': 'Most downloaded',
			'sort.created': 'Newest',
			'sort.updated': 'Recently updated',
			'sort.used': 'Last used',
			'sort.name': 'Name',
			'sort.size': 'Size',
			'task.all': 'All tasks',
			'task.text': 'Text',
			'task.vision': 'Vision',
			'task.image': 'Image',
			'task.video': 'Video',
			'task.speech': 'Speech',
			'task.asr': 'Transcription',
			'where.all': 'All models',
			'where.both': 'On both Sparks',
			'where.one': 'On one Spark',
			'where.unused': 'Unused 30 days',
			'list.trending': 'On Hugging Face',
			'list.device': '{n} models · {free}',
			'list.free': '{free} free on {node}',
			'setup.title': 'Sparks: not configured',
			'setup.body': 'This panel talks to a Spark Console. Set these variables in the environment dsh starts with, then restart dsh:',
			'list.empty': 'Nothing matches.',
			'list.loading': 'Loading…',
			'fit.one': 'fits one Spark',
			'fit.both': 'needs both Sparks',
			'fit.no': 'too big for the pair',
			'fit.left': '{left} left',
			'on.device': 'on {nodes}',
			'detail.pick': 'Pick a model on the left.',
			'detail.back': 'Back',
			'variant': 'Version',
			'to': 'To',
			'to.copy': '{node} + copy to {other}',
			'download': 'Download',
			'download.note': 'Downloads run on the Sparks at their 80 MB/s cap: about {eta}.',
			'download.disk': 'Not enough disk on {node}: {need} needed, {free} free.',
			'download.gated': 'Gated on Hugging Face: the Sparks need an HF token with access to it.',
			'download.started': 'Downloading {repo}.',
			'download.have': 'Already on {nodes}.',
			'stat.updated': 'updated {ago}',
			'stat.created': 'created {date}',
			'stat.params': '{n} params',
			'stat.files': '{n} files',
			'readme.none': 'This model has no description.',
			'open.hf': 'Hugging Face',
			'recipes.with': 'Recipes with this model',
			'recipes.none': 'No recipe uses this model yet. Load it with the console defaults, or add a recipe on the console.',
			'load.defaults': 'Load with the console defaults',
			'load.defaults.sub': 'No recipe: its own context, on the route of your choice.',
			'start.both': 'Start on both',
			'on.disk': 'On disk',
			'disk.missing': 'not on this Spark',
			'disk.partial': 'incomplete',
			'disk.checked': 'checked {ago}',
			'disk.bad': 'check failed {ago}',
			'disk.unchecked': 'not checked yet',
			'verify': 'Verify',
			'copy.to': 'Copy here',
			'delete': 'Delete…',
			'delete.title': 'Delete {name} from {node}?',
			'delete.body': 'This removes its files from {node} ({size}). Type the model name to confirm.',
			'delete.copy': 'Copy name',
			'delete.go': 'Delete from {node}',
			'delete.note': 'Delete is always yours to press: the harness never deletes on its own.',
			'served.now': 'serving on {nodes}',
			'served.ago': 'used {ago}',
			'served.never': 'never used',
			'recipes.n': '{n} recipes',
			'recipes.1': '1 recipe',
			'newer': 'newer on Hugging Face',
			'chip.idle': 'idle',
			'chip.jobs': '{n} running',
			'chip.jobs.p': '{n} running · {p} %',
			'started.job': 'Started: {title}.',
		};
		const zh = {
			...en,
			'panel': 'Sparks',
			'title': 'Sparks',
			'subtitle': 'DGX Spark 双机，来自 Spark Console',
			'state.serving': '服务中',
			'state.loading': '加载中',
			'state.idle': '空闲',
			'state.offline': '离线',
			'switch': '切换模型',
			'stop': '停止',
			'recipes': '配方',
			'models': '磁盘上的模型',
			'activity': '活动',
			'start': '启动',
			'load': '加载',
			'cancel': '取消',
			'close': '关闭',
			'log': '日志',
		};
		const DICTIONARIES = [['en', en], ['zh', zh]];

		const CSS = `
.spc-page{width:100%;height:100%;min-height:0;display:flex;flex-direction:column;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:14px;line-height:1.6}
.spc-scroll{flex:1;min-height:0;overflow:auto;scrollbar-gutter:stable}
.spc-content{max-width:1040px;margin:0 auto;padding:0 clamp(16px,4vw,48px) 48px}
.spc-head{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;padding-top:28px;margin-bottom:20px}
[data-platform=darwin] .spc-head{padding-top:calc(28px + var(--dsh-frame-top-clearance,0px))}
.spc-head h1{margin:0;font-size:20px;font-weight:500;line-height:28px}
.spc-sub{color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:20px}
.spc-link{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border-radius:16px;border:.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);font-size:13px;text-decoration:none}
.spc-link:hover{background:var(--dsw-alias-interactive-bg-hover)}
.spc-notice{border-radius:10px;padding:10px 14px;margin:0 0 16px;font-size:13px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary)}
.spc-notice--err{color:var(--dsw-alias-state-error-primary)}
.spc-lanes{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px;margin-bottom:28px}
.spc-card{border:.5px solid var(--dsw-alias-border-l3);border-radius:16px;padding:16px 18px;min-width:0;display:flex;flex-direction:column;gap:12px;background:var(--dsw-alias-bg-base)}
.spc-card-top{display:flex;align-items:center;gap:8px;min-width:0}
.spc-name{font-weight:500;font-size:15px}
.spc-pill{display:inline-flex;align-items:center;gap:6px;height:22px;padding:0 8px;border-radius:11px;font-size:12px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);white-space:nowrap}
.spc-dot{width:7px;height:7px;border-radius:50%;background:currentColor;flex:none}
.spc-pill--serving{color:var(--dsw-alias-state-success-primary,#1a7f37)}
.spc-pill--loading,.spc-pill--busy{color:var(--dsw-alias-state-business-primary,#4d6bfe)}
.spc-pill--offline{color:var(--dsw-alias-state-error-primary,#cf222e)}
.spc-pill--idle{color:var(--dsw-alias-label-tertiary)}
.spc-route{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;padding:0 6px;border-radius:6px;background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,transparent);color:var(--dsw-alias-state-business-primary)}
.spc-grow{flex:1}
.spc-model{font-size:15px;font-weight:500;line-height:22px;overflow-wrap:anywhere}
.spc-model--none{color:var(--dsw-alias-label-tertiary);font-weight:400}
.spc-meta{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.spc-stats{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 16px}
.spc-stat{min-width:0}
.spc-stat-k{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.spc-stat-v{font-size:13px;line-height:20px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.spc-bar{height:6px;border-radius:3px;background:var(--dsw-alias-bg-layer-2);overflow:hidden;margin-top:4px}
.spc-bar>i{display:block;height:100%;border-radius:3px;background:var(--dsw-alias-state-business-primary)}
.spc-bar--hot>i{background:var(--dsw-alias-state-warn-primary,#d97706)}
.spc-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:auto}
.spc-btn{height:30px;padding:0 12px;border-radius:15px;border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;cursor:pointer;white-space:nowrap}
.spc-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.spc-btn:disabled{opacity:.5;cursor:default}
.spc-btn--primary{border-color:transparent;background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-state-business-primary));color:var(--dsw-alias-label-primary-foreground,#fff)}
.spc-btn--primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-state-business-primary))}
.spc-btn--quiet{border-color:transparent;color:var(--dsw-alias-label-secondary)}
.spc-btn--danger{color:var(--dsw-alias-state-error-primary)}
.spc-btn--sm{height:26px;padding:0 10px;font-size:12px}
.spc-h2{margin:0 0 8px 2px;color:var(--dsw-alias-label-tertiary);font-size:13px;font-weight:400;line-height:20px}
.spc-section{margin-bottom:28px}
.spc-rows{border:.5px solid var(--dsw-alias-border-l3);border-radius:16px;padding:0 14px}
.spc-row{display:flex;align-items:center;gap:12px;min-height:52px;padding:8px 0;border-bottom:.5px solid var(--dsw-alias-border-l3)}
.spc-row:last-child{border-bottom:0}
.spc-row-main{flex:1;min-width:0}
.spc-row-title{font-size:14px;line-height:22px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.spc-row-sub{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.spc-tags{display:inline-flex;gap:4px;margin-left:6px;vertical-align:1px}
.spc-tag{font-size:11px;line-height:16px;padding:0 6px;border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary)}
.spc-tag--redteam{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent);color:var(--dsw-alias-state-error-primary)}
.spc-job-bar{height:4px;border-radius:2px;background:var(--dsw-alias-bg-layer-2);overflow:hidden;margin-top:6px}
.spc-job-bar>i{display:block;height:100%;background:var(--dsw-alias-state-business-primary)}
.spc-job-bar--indet>i{width:30%;animation:spc-indet 1.4s ease-in-out infinite}
@keyframes spc-indet{0%{margin-left:-30%}100%{margin-left:100%}}
.spc-state{font-size:12px;white-space:nowrap}
.spc-state--running{color:var(--dsw-alias-state-business-primary)}
.spc-state--done{color:var(--dsw-alias-state-success-primary,#1a7f37)}
.spc-state--failed,.spc-state--cancelled{color:var(--dsw-alias-state-error-primary)}
.spc-tabs{display:flex;gap:28px;border-bottom:.5px solid var(--dsw-alias-border-l3);margin-bottom:16px}
.spc-tab{position:relative;padding:0 0 10px;border:0;background:none;font:inherit;font-size:13px;font-weight:500;color:var(--dsw-alias-label-tertiary);cursor:pointer}
.spc-tab[aria-selected=true]{color:var(--dsw-alias-state-business-primary)}
.spc-tab[aria-selected=true]:after{content:"";position:absolute;left:0;right:0;bottom:-1px;height:2px;border-radius:2px;background:var(--dsw-alias-state-business-primary)}
.spc-veil{position:fixed;inset:0;z-index:9300;background:rgba(0,0,0,.32);display:flex;align-items:center;justify-content:center;padding:16px}
.spc-dialog{width:min(640px,100%);max-height:min(720px,calc(100dvh - 32px));display:flex;flex-direction:column;background:var(--dsw-alias-bg-base);border-radius:16px;box-shadow:0 20px 50px rgba(0,0,0,.3);overflow:hidden}
.spc-dialog-head{display:flex;align-items:center;gap:10px;padding:16px 20px 8px}
.spc-dialog-head h2{margin:0;font-size:16px;font-weight:500;flex:1;min-width:0}
.spc-search{box-sizing:border-box;margin:4px 20px 8px;height:36px;padding:0 12px;border-radius:12px;border:.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-base);color:inherit;font:inherit;outline:none}
.spc-search:focus{border-color:var(--dsw-alias-state-business-primary)}
.spc-dialog-body{flex:1;min-height:0;overflow:auto;padding:0 12px 8px}
.spc-pick{display:flex;align-items:center;gap:10px;width:100%;box-sizing:border-box;padding:8px 10px;border:0;border-radius:12px;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
.spc-pick:hover{background:var(--dsw-alias-interactive-bg-hover)}
.spc-pick[aria-selected=true]{background:var(--dsw-alias-interactive-bg-hover)}
.spc-pick:disabled{opacity:.5;cursor:default}
.spc-radio{width:14px;height:14px;border-radius:50%;border:1.5px solid var(--dsw-alias-border-l2);flex:none;box-sizing:border-box}
.spc-pick[aria-selected=true] .spc-radio{border:4px solid var(--dsw-alias-state-business-primary)}
.spc-dialog-foot{display:flex;align-items:center;gap:10px;padding:12px 20px 16px;border-top:.5px solid var(--dsw-alias-border-l4)}
.spc-foot-note{flex:1;min-width:0;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.spc-select{height:30px;border-radius:15px;border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:inherit;font:inherit;font-size:12px;padding:0 8px}
.spc-log{margin:0 20px 16px;padding:12px;border-radius:10px;background:var(--dsw-alias-markdown-code-block,var(--dsw-alias-bg-layer-1));font:12px/18px ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;overflow-wrap:anywhere;overflow:auto;flex:1;min-height:200px}
.spc-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:9400;padding:8px 14px;border-radius:12px;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-base);font-size:13px;max-width:calc(100vw - 32px)}
.spc-toast--err{background:var(--dsw-alias-state-error-primary)}
.spc-content--hub{max-width:1480px}
.spc-chips{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.spc-chip{display:inline-flex;align-items:center;gap:7px;height:30px;padding:0 11px;border-radius:10px;border:.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;white-space:nowrap;cursor:pointer;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.spc-chip:hover{background:var(--dsw-alias-interactive-bg-hover)}
.spc-chip b{font-weight:500;color:var(--dsw-alias-label-primary)}
.spc-chip--job{color:var(--dsw-alias-state-business-primary)}
.spc-chip .spc-dot{width:7px;height:7px}
.spc-c-serving{color:var(--dsw-alias-state-success-primary,#1a7f37)}.spc-c-loading,.spc-c-busy{color:var(--dsw-alias-state-business-primary)}.spc-c-offline{color:var(--dsw-alias-state-error-primary)}.spc-c-idle{color:var(--dsw-alias-label-tertiary)}
.spc-bar2{display:flex;gap:10px;align-items:center;margin:0 0 14px;flex-wrap:wrap}
.spc-seg{display:flex;background:var(--dsw-alias-bg-layer-1);border-radius:12px;padding:3px;flex:none}
.spc-seg button{border:0;background:none;font:inherit;font-size:13px;padding:5px 16px;border-radius:9px;color:var(--dsw-alias-label-secondary);cursor:pointer;white-space:nowrap}
.spc-seg button[aria-selected=true]{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);box-shadow:0 1px 3px rgba(0,0,0,.08)}
.spc-seg em{font-style:normal;color:var(--dsw-alias-label-tertiary);margin-left:5px;font-size:12px}
.spc-find{flex:1;min-width:200px;box-sizing:border-box;height:36px;padding:0 12px;border-radius:12px;border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:inherit;font:inherit;outline:none}
.spc-find:focus{border-color:var(--dsw-alias-state-business-primary)}
.spc-bar2 .spc-select{height:36px;border-radius:10px;padding:0 10px;font-size:13px}
.spc-hub{display:flex;gap:24px;min-height:560px}
.spc-list{width:420px;flex:none;border-right:.5px solid var(--dsw-alias-border-l3);padding-right:14px;min-width:0}
.spc-list-head{display:flex;align-items:center;gap:8px;color:var(--dsw-alias-label-tertiary);font-size:12px;margin:0 6px 6px}
.spc-item{display:flex;gap:11px;align-items:center;width:100%;box-sizing:border-box;padding:8px 10px;border:0;border-radius:12px;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
.spc-item:hover{background:var(--dsw-alias-interactive-bg-hover)}
.spc-item[aria-selected=true]{background:var(--dsw-alias-bg-layer-1)}
.spc-av{width:30px;height:30px;border-radius:8px;display:grid;place-items:center;font-weight:600;font-size:13px;color:#fff;flex:none;text-transform:uppercase}
.spc-av--big{width:48px;height:48px;border-radius:12px;font-size:20px}
.spc-item-main{flex:1;min-width:0}
.spc-item-name{font-weight:500;font-size:13.5px;line-height:20px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.spc-item-sub{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;display:flex;gap:6px;align-items:center;min-width:0;white-space:nowrap;overflow:hidden}
.spc-item-right{text-align:right;color:var(--dsw-alias-label-tertiary);font-size:11.5px;line-height:17px;white-space:nowrap;flex:none}
.spc-badge{font-size:11px;line-height:16px;padding:0 6px;border-radius:6px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);white-space:nowrap}
.spc-badge--one,.spc-badge--have{background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#1a7f37) 12%,transparent);color:var(--dsw-alias-state-success-primary,#1a7f37)}
.spc-badge--both{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,transparent);color:var(--dsw-alias-state-business-primary)}
.spc-badge--no,.spc-badge--bad{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent);color:var(--dsw-alias-state-error-primary)}
.spc-badge--off{color:var(--dsw-alias-label-tertiary)}
.spc-badge--warn{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d97706) 12%,transparent);color:var(--dsw-alias-state-warn-primary,#b45309)}
.spc-mini{height:3px;border-radius:2px;background:var(--dsw-alias-bg-layer-2);margin-top:5px;overflow:hidden}.spc-mini>i{display:block;height:100%;background:var(--dsw-alias-state-business-primary)}
.spc-run{color:var(--dsw-alias-state-business-primary)}
.spc-ok{color:var(--dsw-alias-state-success-primary,#1a7f37)}
.spc-detail{flex:1;min-width:0;padding:2px 4px 40px}
.spc-dhead{display:flex;gap:14px;align-items:center}
.spc-dhead h2{margin:0;font-size:22px;font-weight:500;line-height:30px;overflow-wrap:anywhere}
.spc-dsub{color:var(--dsw-alias-label-secondary);font-size:13px}
.spc-dsub a{color:inherit}
.spc-chiprow{display:flex;gap:6px;flex-wrap:wrap;margin:14px 0}
.spc-ctag{font-size:12px;line-height:18px;padding:3px 9px;border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary)}
.spc-ctag--v{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,transparent);color:var(--dsw-alias-state-business-primary)}
.spc-stat2{font-size:12px;line-height:18px;border:.5px solid var(--dsw-alias-border-l3);border-radius:8px;padding:3px 9px;color:var(--dsw-alias-label-secondary)}
.spc-actbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;border:.5px solid var(--dsw-alias-border-l3);border-radius:14px;padding:8px 8px 8px 14px;max-width:900px}
.spc-actbar label{display:flex;gap:8px;align-items:center;font-size:13px;color:var(--dsw-alias-label-secondary)}
.spc-note{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;margin:8px 2px 0;max-width:780px}
.spc-note--err{color:var(--dsw-alias-state-error-primary)}
.spc-progress{display:flex;align-items:center;gap:10px;max-width:780px;margin-top:10px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.spc-progress .spc-job-bar{flex:1;margin:0}
.spc-h3{color:var(--dsw-alias-label-tertiary);font-size:13px;font-weight:400;margin:18px 0 8px}
.spc-box{border:.5px solid var(--dsw-alias-border-l3);border-radius:12px;max-width:780px}
.spc-boxrow{display:flex;align-items:center;gap:8px;padding:9px 12px;border-top:.5px solid var(--dsw-alias-border-l4)}
.spc-boxrow:first-child{border-top:0}
.spc-boxrow .spc-row-main{min-width:0}
.spc-md{max-width:820px;font-size:14px;line-height:1.65;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere;margin-top:18px}
.spc-md h1,.spc-md h2,.spc-md h3,.spc-md h4{font-weight:500;margin:18px 0 6px;line-height:1.35}
.spc-md h1{font-size:19px}.spc-md h2{font-size:17px}.spc-md h3,.spc-md h4{font-size:15px}
.spc-md p{margin:8px 0}.spc-md ul,.spc-md ol{margin:6px 0;padding-left:22px}
.spc-md code{font:12px ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--dsw-alias-bg-layer-1);padding:1px 5px;border-radius:5px}
.spc-md pre{background:var(--dsw-alias-markdown-code-block,var(--dsw-alias-bg-layer-1));padding:10px 12px;border-radius:10px;overflow:auto;font:12px/18px ui-monospace,SFMono-Regular,Menlo,monospace}
.spc-md pre code{background:none;padding:0}
.spc-md a{color:var(--dsw-alias-state-business-primary)}
.spc-md table{border-collapse:collapse;font-size:12.5px;margin:8px 0;display:block;overflow:auto;max-width:100%}
.spc-md th,.spc-md td{border:.5px solid var(--dsw-alias-border-l3);padding:5px 9px;text-align:left}
.spc-md th{color:var(--dsw-alias-label-secondary);font-weight:500}
.spc-md blockquote{margin:8px 0;padding-left:12px;border-left:3px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary)}
.spc-confirm{box-sizing:border-box;width:calc(100% - 40px);margin:6px 20px 0;height:36px;padding:0 12px;border-radius:10px;border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:inherit;font:inherit}
.spc-dialog-text{padding:0 20px;font-size:13px;color:var(--dsw-alias-label-secondary)}
.spc-back{display:none}
@media (max-width:900px){
.spc-hub{flex-direction:column;min-height:0}
.spc-list{width:auto;border-right:0;padding-right:0}
.spc-hub--open .spc-list{display:none}
.spc-hub:not(.spc-hub--open) .spc-detail{display:none}
.spc-back{display:inline-flex;margin-bottom:10px}
.spc-head .spc-chips{width:100%}
.spc-chip{max-width:100%}
}
`;

		// ------------------------------------------------------------------ helpers

		const gib = (b) => (typeof b === 'number' ? `${(b / 2 ** 30).toFixed(b >= 10 * 2 ** 30 ? 0 : 1)} GiB` : '–');
		const num = (n, unit = '') => (typeof n === 'number' ? `${n >= 100 ? Math.round(n) : n.toFixed(1).replace(/\.0$/, '')}${unit}` : '–');
		const ctxLabel = (n) => (typeof n === 'number' ? (n >= 1048576 ? `${Math.round(n / 1048576)}M` : `${Math.round(n / 1024)}K`) : '–');
		function since(ts, t, prefix = 'ago') {
			if (typeof ts !== 'number') return '';
			const s = Math.max(0, Date.now() / 1000 - ts);
			if (prefix === 'for') {
				if (s < 3600) return t('for.m', { n: Math.max(1, Math.round(s / 60)) });
				if (s < 86400) return t('for.h', { n: Math.round(s / 3600) });
				return t('for.d', { n: Math.round(s / 86400) });
			}
			if (s < 60) return t('ago.s', { n: Math.round(s) });
			if (s < 3600) return t('ago.m', { n: Math.round(s / 60) });
			if (s < 86400) return t('ago.h', { n: Math.round(s / 3600) });
			return t('ago.d', { n: Math.round(s / 86400) });
		}
		function sparkState(s) {
			if (!s.ok) return 'offline';
			if (s.loading) return 'loading';
			if (s.busy) return 'busy';
			if (s.engine) return 'serving';
			return 'idle';
		}
		async function call(path, init) {
			const response = await fetch(path, { cache: 'no-store', credentials: 'same-origin', ...init });
			let body = {};
			try {
				body = await response.json();
			} catch {}
			if (!response.ok) throw new Error(body?.error ?? `HTTP ${response.status}`);
			return body;
		}
		const post = (body) => call(ACT_PATH, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

		function useConsoleState() {
			const [data, setData] = useState(null);
			const [error, setError] = useState(null);
			const timer = useRef(null);
			const load = useCallback(async () => {
				try {
					const next = await call(STATE_PATH);
					const refs = next?.jobRefs ?? {};
					if (Array.isArray(next?.jobs)) next.jobs = next.jobs.map((j) => ({ ...j, repo: refs[j.id]?.repo ?? null, model: refs[j.id]?.model ?? null }));
					setData(next);
					setError(null);
				} catch (e) {
					setError(e.message);
				}
			}, []);
			useEffect(() => {
				let alive = true;
				const tick = async () => {
					if (!alive) return;
					if (document.visibilityState === 'visible') await load();
					if (alive) timer.current = setTimeout(tick, POLL_MS);
				};
				tick();
				const onVis = () => {
					if (document.visibilityState === 'visible') load();
				};
				document.addEventListener('visibilitychange', onVis);
				return () => {
					alive = false;
					clearTimeout(timer.current);
					document.removeEventListener('visibilitychange', onVis);
				};
			}, [load]);
			return { data, error, reload: load };
		}

		// ------------------------------------------------------------------ pieces

		function Icon({ size = 18 }) {
			return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
				h('rect', { x: 3, y: 4, width: 18, height: 7, rx: 2 }),
				h('rect', { x: 3, y: 13, width: 18, height: 7, rx: 2 }),
				h('path', { d: 'M7 7.5h.01M7 16.5h.01M11 7.5h6M11 16.5h6' }));
		}

		function Pill({ state, t }) {
			return h('span', { className: `spc-pill spc-pill--${state}` }, h('span', { className: 'spc-dot' }), t(`state.${state}`));
		}

		function Tags({ tags, t }) {
			const shown = (tags ?? []).filter((x) => x === 'vision' || x === 'redteam');
			if (shown.length === 0) return null;
			return h('span', { className: 'spc-tags' }, shown.map((x) => h('span', { key: x, className: `spc-tag spc-tag--${x}` }, t(`tag.${x}`))));
		}

		function Stat({ k, v, bar, hot }) {
			return h('div', { className: 'spc-stat' },
				h('div', { className: 'spc-stat-k' }, k),
				h('div', { className: 'spc-stat-v' }, v),
				bar === undefined ? null : h('div', { className: `spc-bar${hot ? ' spc-bar--hot' : ''}` }, h('i', { style: { width: `${Math.round(Math.max(0, Math.min(1, bar)) * 100)}%` } })));
		}

		function Stats({ s, t }) {
			const memFrac = s.memory.total ? s.memory.used / s.memory.total : 0;
			const e = s.engine;
			return h('div', { className: 'spc-stats' },
				h(Stat, { k: t('mem'), v: `${gib(s.memory.used)} / ${gib(s.memory.total)}${s.memory.swap > 2 ** 30 ? ` ${t('swap', { swap: gib(s.memory.swap) })}` : ''}`, bar: memFrac, hot: memFrac > 0.95 }),
				h(Stat, { k: t('gpu'), v: `${num(s.gpu.util, ' %')} · ${num(s.gpu.temp, ' °C')} · ${num(s.gpu.power, ' W')}`, bar: (s.gpu.util ?? 0) / 100 }),
				h(Stat, { k: t('rate'), v: e ? `${num(e.genRate)} tok/s` : '–' }),
				h(Stat, { k: t('prompt'), v: e ? `${num(e.promptRate)} tok/s` : '–' }),
				h(Stat, { k: t('requests'), v: e ? t('requests.value', { running: Math.round(e.running), waiting: Math.round(e.waiting) }) : '–' }),
				h(Stat, { k: t('context'), v: e ? ctxLabel(e.context) : '–' }));
		}

		function Loading({ s }) {
			if (!s.loading) return null;
			const p = s.loading.progress;
			return h('div', null,
				h('div', { className: 'spc-meta' }, s.loading.label, typeof p === 'number' ? ` · ${Math.round(p * 100)} %` : ''),
				h('div', { className: `spc-job-bar${typeof p === 'number' ? '' : ' spc-job-bar--indet'}` }, h('i', { style: typeof p === 'number' ? { width: `${Math.round(p * 100)}%` } : null })));
		}

		function SlotLine({ s, t }) {
			return h(React.Fragment, null,
				s.slot
					? h('div', { className: 'spc-model' }, s.slot.label)
					: h('div', { className: 'spc-model spc-model--none' }, t('nothing')),
				h('div', { className: 'spc-meta' },
					[s.slot?.shared ? t('both') : null,
						s.engine?.model,
						s.slot?.started ? t('up.for', { ago: since(s.slot.started, t, 'for') }) : null].filter(Boolean).join(' · ')));
		}

		function CardTop({ s, t }) {
			return h('div', { className: 'spc-card-top' },
				h('span', { className: 'spc-name' }, s.name),
				h(Pill, { state: sparkState(s), t }),
				h('span', { className: 'spc-grow' }),
				s.routes.length > 0 ? h('span', { className: 'spc-meta' }, t('serves.as'), ' ', s.routes.map((r) => h('span', { key: r, className: 'spc-route' }, r))) : null);
		}

		function CardActions({ s, t, controls, onSwitch, onStop }) {
			return h('div', { className: 'spc-actions' },
				h('button', { type: 'button', className: 'spc-btn spc-btn--primary', disabled: !controls || !s.ok || s.busy, onClick: () => onSwitch(s.name) }, t('switch')),
				s.slot ? h('button', { type: 'button', className: 'spc-btn spc-btn--quiet spc-btn--danger', disabled: !controls || s.busy, onClick: () => onStop(s) }, t('stop')) : null);
		}

		function SparkCard({ s, t, controls, onSwitch, onStop }) {
			return h('section', { className: 'spc-card', 'data-testid': `spark-${s.name}` },
				h(CardTop, { s, t }), h('div', null, h(SlotLine, { s, t })), h(Loading, { s }), h(Stats, { s, t }),
				h(CardActions, { s, t, controls, onSwitch, onStop }));
		}

		function JobRow({ j, t, controls, onLog, onCancel, onDismiss }) {
			const running = j.state === 'running' || j.state === 'queued';
			const p = j.progress;
			return h('div', { className: 'spc-row' },
				h('div', { className: 'spc-row-main' },
					h('div', { className: 'spc-row-title', title: j.title }, j.title),
					h('div', { className: 'spc-row-sub', title: j.detail }, [j.nodes.join(' + '), j.detail || j.phase, since(j.finished ?? j.started, t)].filter(Boolean).join(' · ')),
					running ? h('div', { className: `spc-job-bar${typeof p === 'number' ? '' : ' spc-job-bar--indet'}` }, h('i', { style: typeof p === 'number' ? { width: `${Math.round(p * 100)}%` } : null })) : null),
				h('span', { className: `spc-state spc-state--${running ? 'running' : j.state}` }, t(`job.${running ? 'running' : j.state}`) || j.state),
				h('button', { type: 'button', className: 'spc-btn spc-btn--sm', disabled: !controls, onClick: () => onLog(j) }, t('log')),
				running && j.cancellable ? h('button', { type: 'button', className: 'spc-btn spc-btn--sm spc-btn--danger', disabled: !controls, onClick: () => onCancel(j) }, t('cancel')) : null,
				!running ? h('button', { type: 'button', className: 'spc-btn spc-btn--sm spc-btn--quiet', disabled: !controls, onClick: () => onDismiss(j) }, t('dismiss')) : null);
		}

		function Activity({ data, t, controls, onLog, onCancel, onDismiss }) {
			return h('div', { className: 'spc-section' },
				h('h2', { className: 'spc-h2' }, t('activity')),
				data.jobs.length === 0
					? h('div', { className: 'spc-notice' }, t('activity.empty'))
					: h('div', { className: 'spc-rows' }, data.jobs.map((j) => h(JobRow, { key: j.id, j, t, controls, onLog, onCancel, onDismiss }))));
		}

		/** What a start on `nodes` replaces, for the picker's note. */
		function replaced(data, nodes) {
			const labels = [...new Set(data.sparks.filter((s) => nodes.includes(s.name) && s.slot).map((s) => s.slot.label))];
			return labels;
		}

		function Picker({ data, node, initial, t, onClose, onStarted }) {
			const [query, setQuery] = useState('');
			const [tab, setTab] = useState(initial ? 'models' : 'recipes');
			const [pick, setPick] = useState(initial ? { kind: 'model', id: initial } : null);
			const [route, setRoute] = useState('');
			const [busy, setBusy] = useState(false);
			const [error, setError] = useState(null);
			const q = query.trim().toLowerCase();
			const recipes = data.presets
				.filter((p) => p.runsOn.includes(node))
				.filter((p) => q === '' || p.label.toLowerCase().includes(q) || p.id.includes(q))
				.sort((a, b) => Number(a.both) - Number(b.both));
			const models = data.models.filter((m) => m.on.includes(node)).filter((m) => q === '' || m.name.toLowerCase().includes(q));
			const chosen = pick === null ? null : pick.kind === 'preset' ? data.presets.find((p) => p.id === pick.id) : data.models.find((m) => m.id === pick.id);
			const nodes = chosen === null ? [node] : pick.kind === 'preset' && chosen.both ? chosen.nodes : [node];
			const gone = replaced(data, nodes);

			useEffect(() => {
				const onKey = (event) => {
					if (event.key === 'Escape') onClose();
				};
				window.addEventListener('keydown', onKey);
				return () => window.removeEventListener('keydown', onKey);
			}, [onClose]);

			const start = async () => {
				if (chosen === null) return;
				setBusy(true);
				setError(null);
				try {
					const body = pick.kind === 'preset'
						? { action: 'preset', preset: chosen.id, node: chosen.both ? undefined : node, route: route || undefined }
						: { action: 'launch', model: chosen.id, placement: node, route: route || undefined };
					await post(body);
					onStarted(pick.kind === 'preset' ? chosen.label : chosen.name);
				} catch (e) {
					setError(e.message);
					setBusy(false);
				}
			};

			const row = (kind, id, title, sub, tags, disabled) => h('button', {
				key: `${kind}:${id}`, type: 'button', className: 'spc-pick', role: 'option', disabled,
				'aria-selected': pick?.kind === kind && pick?.id === id,
				onClick: () => setPick({ kind, id }),
			},
			h('span', { className: 'spc-radio' }),
			h('span', { className: 'spc-row-main' },
				h('span', { className: 'spc-row-title', style: { display: 'block' } }, title, h(Tags, { tags, t })),
				h('span', { className: 'spc-row-sub', style: { display: 'block' } }, sub)));

			return h('div', { className: 'spc-veil', onMouseDown: (e) => e.target === e.currentTarget && onClose() },
				h('div', { className: 'spc-dialog', role: 'dialog', 'aria-label': t('picker.title', { node }), 'data-testid': 'spark-picker' },
					h('div', { className: 'spc-dialog-head' },
						h('h2', null, t('picker.title', { node })),
						h('button', { type: 'button', className: 'spc-btn spc-btn--quiet spc-btn--sm', onClick: onClose }, t('close'))),
					h('div', { className: 'spc-tabs', style: { margin: '0 20px 8px' }, role: 'tablist' },
						['recipes', 'models'].map((k) => h('button', { key: k, type: 'button', role: 'tab', className: 'spc-tab', 'aria-selected': tab === k, onClick: () => setTab(k) }, t(k)))),
					h('input', { className: 'spc-search', placeholder: t('search'), value: query, autoFocus: true, onChange: (e) => setQuery(e.target.value) }),
					h('div', { className: 'spc-dialog-body', role: 'listbox' },
						tab === 'recipes'
							? (recipes.length === 0 ? h('div', { className: 'spc-notice' }, t('picker.empty')) : recipes.map((p) => row('preset', p.id, p.label,
								[p.both ? t('both') : node, p.route ? `${t('serves.as')} ${p.route}` : null, p.available ? null : t('picker.missing')].filter(Boolean).join(' · '),
								p.tags, false)))
							: (models.length === 0 ? h('div', { className: 'spc-notice' }, t('picker.empty')) : models.map((m) => row('model', m.id, m.name,
								[m.quant, typeof m.size === 'number' ? gib(m.size) : null, m.on.join(' + ')].filter(Boolean).join(' · '), [], false)))),
					h('div', { className: 'spc-dialog-foot' },
						h('div', { className: 'spc-foot-note' },
							error ? h('span', { style: { color: 'var(--dsw-alias-state-error-primary)' } }, error)
								: gone.length > 0 ? t('replaces', { label: gone.join(', '), nodes: nodes.join(' + ') }) : t('replaces.none', { nodes: nodes.join(' + ') })),
						data.routeNames.length > 1
							? h('select', { className: 'spc-select', value: route, title: t('route'), onChange: (e) => setRoute(e.target.value) },
								h('option', { value: '' }, t('route.default', { route: (pick?.kind === 'preset' && chosen?.route) || 'spark' })),
								data.routeNames.map((r) => h('option', { key: r, value: r }, r)))
							: null,
						h('button', { type: 'button', className: 'spc-btn spc-btn--primary', disabled: chosen === null || busy, onClick: start },
							pick?.kind === 'model' ? t('load.on', { node }) : t('start.on', { node: nodes.join(' + ') })))));
		}

		function LogDialog({ job, t, onClose }) {
			const [lines, setLines] = useState(null);
			const [error, setError] = useState(null);
			const ref = useRef(null);
			useEffect(() => {
				let alive = true;
				const load = () => call(`${LOG_PATH}?job=${encodeURIComponent(job.id)}`).then((b) => alive && setLines(b.lines ?? []), (e) => alive && setError(e.message));
				load();
				const timer = job.state === 'running' ? setInterval(load, 3000) : null;
				return () => {
					alive = false;
					if (timer) clearInterval(timer);
				};
			}, [job.id, job.state]);
			useEffect(() => {
				if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
			}, [lines]);
			return h('div', { className: 'spc-veil', onMouseDown: (e) => e.target === e.currentTarget && onClose() },
				h('div', { className: 'spc-dialog', role: 'dialog', style: { width: 'min(860px,100%)' } },
					h('div', { className: 'spc-dialog-head' },
						h('h2', null, t('log.title', { title: job.title })),
						h('button', { type: 'button', className: 'spc-btn spc-btn--quiet spc-btn--sm', onClick: onClose }, t('close'))),
					h('pre', { className: 'spc-log', ref },
						error ?? (lines === null ? t('log.loading') : lines.length === 0 ? t('log.empty') : lines.join('\n')))));
		}

		// ------------------------------------------------------------------ model hub

		const LIBRARY_PATH = '/api/spark-console/library';
		const SEARCH_PATH = '/api/spark-console/hub/search';
		const MODEL_PATH = '/api/spark-console/hub/model';
		const LIBRARY_POLL_MS = 15000;
		const RATE_BYTES = 80e6; // the console's download cap, 80 MB/s
		const GB = (b) => (typeof b === 'number' ? (b >= 1e12 ? `${(b / 1e12).toFixed(1)} TB` : b >= 1e9 ? `${Math.round(b / 1e9)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`) : '–');
		const short = (n) => (typeof n !== 'number' ? '–' : n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '')}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, '')}K` : String(n));
		const params = (n) => (typeof n !== 'number' ? null : n >= 1e9 ? `${(n / 1e9).toFixed(n >= 1e11 ? 0 : 1).replace(/\.0$/, '')}B` : `${Math.round(n / 1e6)}M`);
		const iso = (s) => (typeof s === 'string' ? Date.parse(s) / 1000 : typeof s === 'number' ? s : null);
		const AV_COLORS = ['#4d6bfe', '#615ced', '#0f766e', '#c2410c', '#76b900', '#334155', '#be185d', '#0369a1', '#7c3aed', '#b45309'];
		function Avatar({ org, big }) {
			const name = String(org || '?');
			let hash = 0;
			for (const c of name) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
			return h('span', { className: `spc-av${big ? ' spc-av--big' : ''}`, style: { background: AV_COLORS[hash % AV_COLORS.length] }, 'aria-hidden': true }, name[0]);
		}

		/**
		 * Whether a model of `bytes` weights fits the Sparks' memory: weights plus about a fifth
		 * for the KV cache and the engine, against 90 % of a Spark's memory.
		 */
		function fitOf(bytes, sparks) {
			if (typeof bytes !== 'number' || bytes <= 0) return null;
			const per = Math.min(...sparks.map((s) => s.memory.total).filter((n) => typeof n === 'number' && n > 0));
			if (!Number.isFinite(per)) return null;
			const need = bytes * 1.2;
			if (need <= per * 0.9) return { kind: 'one', left: per - need };
			if (need <= per * 1.8) return { kind: 'both', left: per * 2 - need };
			return { kind: 'no', left: null };
		}
		function FitBadge({ fit, t, left }) {
			if (!fit) return null;
			return h('span', { className: `spc-badge spc-badge--${fit.kind}` }, t(`fit.${fit.kind}`), left && fit.left !== null ? ` · ${t('fit.left', { left: GB(fit.left) })}` : '');
		}

		function useLibrary(active) {
			const [lib, setLib] = useState(null);
			const [error, setError] = useState(null);
			const load = useCallback(async (fresh) => {
				try {
					setLib(await call(`${LIBRARY_PATH}${fresh ? '?fresh=1' : ''}`));
					setError(null);
				} catch (e) {
					setError(e.message);
				}
			}, []);
			useEffect(() => {
				let alive = true;
				let timer = null;
				const tick = async () => {
					if (!alive) return;
					if (active && document.visibilityState === 'visible') await load();
					if (alive) timer = setTimeout(tick, LIBRARY_POLL_MS);
				};
				tick();
				return () => {
					alive = false;
					clearTimeout(timer);
				};
			}, [active, load]);
			return { lib, error, reload: () => load(true) };
		}

		function useFetch(url) {
			const [state, setState] = useState({ url: null, data: null, error: null });
			useEffect(() => {
				if (!url) return undefined;
				let alive = true;
				setState((s) => ({ url, data: s.url === url ? s.data : null, error: null }));
				call(url).then((data) => alive && setState({ url, data, error: null }), (e) => alive && setState({ url, data: null, error: e.message }));
				return () => {
					alive = false;
				};
			}, [url]);
			return state.url === url ? state : { url, data: null, error: null };
		}

		function useDebounced(value, ms) {
			const [v, setV] = useState(value);
			useEffect(() => {
				const timer = setTimeout(() => setV(value), ms);
				return () => clearTimeout(timer);
			}, [value, ms]);
			return v;
		}

		/** The running job that works on a repo (a download) or a library model (copy, verify, delete). */
		function jobFor(jobs, { repo, model }) {
			return (jobs ?? []).find((j) => (j.state === 'running' || j.state === 'queued') && ((repo && (j.repo === repo || j.title === `Download ${repo}` || j.title.startsWith(`Download ${repo} (`))) || (model && j.model === model))) ?? null;
		}

		function JobLine({ j, t, controls, onLog, onCancel }) {
			if (!j) return null;
			const p = j.progress;
			return h('div', { className: 'spc-progress' },
				h('span', { className: 'spc-run' }, j.title),
				h('div', { className: `spc-job-bar${typeof p === 'number' ? '' : ' spc-job-bar--indet'}` }, h('i', { style: typeof p === 'number' ? { width: `${Math.round(p * 100)}%` } : null })),
				h('span', null, [typeof p === 'number' ? `${Math.round(p * 100)} %` : null, j.detail].filter(Boolean).join(' · ')),
				h('button', { type: 'button', className: 'spc-btn spc-btn--sm', onClick: () => onLog(j) }, t('log')),
				j.cancellable ? h('button', { type: 'button', className: 'spc-btn spc-btn--sm spc-btn--danger', disabled: !controls, onClick: () => onCancel(j) }, t('cancel')) : null);
		}

		// A small Markdown renderer for model cards: React elements only, never raw HTML.
		function inline(text, key) {
			const out = [];
			const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(!?\[[^\]]*\]\([^)\s]+(?:\s+"[^"]*")?\))|(<[^>]+>)/g;
			let last = 0;
			let m;
			let i = 0;
			while ((m = re.exec(text)) !== null) {
				if (m.index > last) out.push(text.slice(last, m.index));
				const s = m[0];
				if (m[1]) out.push(h('code', { key: `${key}-${i++}` }, s.slice(1, -1)));
				else if (m[2]) out.push(h('strong', { key: `${key}-${i++}` }, s.slice(2, -2)));
				else if (m[3]) {
					const link = s.match(/^(!?)\[([^\]]*)\]\(([^)\s]+)/);
					const href = link[3];
					if (link[1] !== '!' && /^https?:\/\//.test(href)) out.push(h('a', { key: `${key}-${i++}`, href, target: '_blank', rel: 'noreferrer' }, link[2] || href));
					else if (link[1] !== '!') out.push(link[2]);
				}
				// HTML tags are dropped; their text stays.
				last = m.index + s.length;
			}
			if (last < text.length) out.push(text.slice(last));
			return out;
		}
		function Markdown({ text }) {
			const lines = String(text ?? '').replace(/\r/g, '').split('\n');
			const blocks = [];
			let i = 0;
			let k = 0;
			while (i < lines.length && blocks.length < 400) {
				const line = lines[i];
				if (/^\s*```/.test(line)) {
					const body = [];
					i++;
					while (i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i++]);
					i++;
					blocks.push(h('pre', { key: k++ }, h('code', null, body.join('\n'))));
					continue;
				}
				const hd = line.match(/^(#{1,6})\s+(.*)$/);
				if (hd) {
					blocks.push(h(`h${Math.min(4, hd[1].length)}`, { key: k++ }, inline(hd[2].replace(/#+\s*$/, ''), k)));
					i++;
					continue;
				}
				if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
					const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
					const head = cells(line);
					i += 2;
					const rows = [];
					while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(cells(lines[i++]));
					blocks.push(h('table', { key: k++ },
						h('thead', null, h('tr', null, head.map((c, j) => h('th', { key: j }, inline(c, `${k}h${j}`))))),
						h('tbody', null, rows.slice(0, 60).map((r, ri) => h('tr', { key: ri }, r.map((c, j) => h('td', { key: j }, inline(c, `${k}r${ri}c${j}`))))))));
					continue;
				}
				if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
					const ordered = /^\s*\d/.test(line);
					const items = [];
					while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*+]|\d+[.)])\s+/, ''));
					blocks.push(h(ordered ? 'ol' : 'ul', { key: k++ }, items.map((it, j) => h('li', { key: j }, inline(it, `${k}l${j}`)))));
					continue;
				}
				if (/^\s*>/.test(line)) {
					const body = [];
					while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''));
					blocks.push(h('blockquote', { key: k++ }, inline(body.join(' '), k)));
					continue;
				}
				if (line.trim() === '' || /^\s*(<[^>]*>\s*)+$/.test(line) || /^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
					i++;
					continue;
				}
				const para = [];
				while (i < lines.length && lines[i].trim() !== '' && !/^(#{1,6}\s|\s*```|\s*([-*+]|\d+[.)])\s+|\s*>|\s*\|)/.test(lines[i])) para.push(lines[i++]);
				if (para.length === 0) para.push(lines[i++]);
				const textOnly = para.join(' ').replace(/<[^>]+>/g, '').trim();
				if (textOnly) blocks.push(h('p', { key: k++ }, inline(para.join(' '), k)));
			}
			return h('div', { className: 'spc-md' }, blocks);
		}

		// ------------------------------------------------------------------ Discover

		function DiscoverList({ found, error, selected, onPick, lib, jobs, sparks, t }) {
			const have = new Set((lib?.models ?? []).map((m) => (m.repo ?? '').toLowerCase()).filter(Boolean));
			return h('div', { className: 'spc-list', role: 'listbox', 'aria-label': t('tab.discover') },
				h('div', { className: 'spc-list-head' }, t('list.trending')),
				error ? h('div', { className: 'spc-notice spc-notice--err' }, error)
					: found === null ? h('div', { className: 'spc-notice' }, t('list.loading'))
						: found.length === 0 ? h('div', { className: 'spc-notice' }, t('list.empty'))
							: found.map((m) => {
								const j = jobFor(jobs, { repo: m.id });
								const fit = fitOf(m.bytes, sparks);
								return h('button', { key: m.id, type: 'button', role: 'option', className: 'spc-item', 'aria-selected': selected === m.id, onClick: () => onPick(m.id), 'data-testid': `hub-${m.id}` },
									h(Avatar, { org: m.org }),
									h('span', { className: 'spc-item-main' },
										h('span', { className: 'spc-item-name', title: m.id, style: { display: 'block' } }, m.name),
										h('span', { className: 'spc-item-sub' }, m.org, fit ? h(FitBadge, { fit, t }) : m.gguf ? h('span', { className: 'spc-badge' }, 'GGUF') : null,
											have.has(m.id.toLowerCase()) ? h('span', { className: 'spc-badge spc-badge--have' }, t('tab.device')) : null),
										j ? h('span', { className: 'spc-mini', style: { display: 'block' } }, h('i', { style: { width: `${Math.round((j.progress ?? 0) * 100)}%` } })) : null),
									h('span', { className: 'spc-item-right' },
										`♡ ${short(m.likes)} · ↓ ${short(m.downloads)}`, h('br'),
										j ? h('span', { className: 'spc-run' }, `${Math.round((j.progress ?? 0) * 100)} %`) : since(iso(m.created), t)));
							}));
		}

		function DiscoverDetail({ repo, data, t, controls, lib, onAct, onLog, onBack }) {
			const { data: m, error } = useFetch(repo ? `${MODEL_PATH}?repo=${encodeURIComponent(repo)}` : null);
			const [variant, setVariant] = useState(null);
			const [target, setTarget] = useState('');
			useEffect(() => {
				setVariant(null);
			}, [repo]);
			const nodes = data.sparks.map((s) => s.name);
			if (!repo) return h('div', { className: 'spc-detail' }, h('div', { className: 'spc-notice' }, t('detail.pick')));
			const back = h('button', { type: 'button', className: 'spc-btn spc-btn--sm spc-back', onClick: onBack }, `← ${t('detail.back')}`);
			if (error) return h('div', { className: 'spc-detail' }, back, h('div', { className: 'spc-notice spc-notice--err' }, error));
			if (!m) return h('div', { className: 'spc-detail' }, back, h('div', { className: 'spc-notice' }, t('list.loading')));
			const v = m.variants.find((x) => x.id === variant) ?? m.variants.find((x) => fitOf(x.bytes, data.sparks)?.kind === 'one' && /Q4_K|Q5_K|FP8|Whole/i.test(x.label)) ?? m.variants[0] ?? null;
			const bytes = v?.bytes ?? m.bytes;
			const fit = fitOf(bytes, data.sparks);
			const options = [
				...nodes.map((n) => ({ id: n, node: n, copy: [] })),
				...(nodes.length > 1 ? [{ id: `${nodes[0]}+`, node: nodes[0], copy: nodes.slice(1) }] : []),
			];
			const choice = options.find((o) => o.id === target) ?? (fit?.kind === 'both' && options.length > nodes.length ? options[options.length - 1] : options[0]);
			const free = (n) => lib?.totals?.[n]?.free ?? null;
			const short_ = [choice.node, ...choice.copy].find((n) => typeof free(n) === 'number' && typeof bytes === 'number' && bytes * 1.05 > free(n));
			const have = (lib?.models ?? []).filter((x) => (x.repo ?? '').toLowerCase() === m.id.toLowerCase());
			const haveOn = [...new Set(have.flatMap((x) => Object.entries(x.on).filter(([, d]) => !d.partial).map(([n]) => n)))];
			const running = jobFor(data.jobs, { repo: m.id });
			const download = () => onAct({
				action: 'download', repo: m.id, node: choice.node, copy_to: choice.copy,
				include: v?.include ?? [], label: v && v.id !== 'all' ? v.label.replace(/[^\w.:+-]+/g, '-').slice(0, 60) : undefined,
			}, t('download.started', { repo: m.id }));
			const vision = m.pipeline === 'image-text-to-text';
			const created = iso(m.created);
			return h('div', { className: 'spc-detail', 'data-testid': 'hub-detail' },
				back,
				h('div', { className: 'spc-dhead' },
					h(Avatar, { org: m.org, big: true }),
					h('div', { style: { minWidth: 0 } },
						h('h2', null, m.name),
						h('div', { className: 'spc-dsub' }, m.org, ' · ', h('a', { href: `https://huggingface.co/${m.id}`, target: '_blank', rel: 'noreferrer' }, `${t('open.hf')} ↗`)))),
				h('div', { className: 'spc-chiprow' },
					vision ? h('span', { className: 'spc-ctag spc-ctag--v' }, t('tag.vision')) : null,
					m.pipeline ? h('span', { className: 'spc-ctag' }, m.pipeline.replace(/-/g, ' ')) : null,
					m.gguf ? h('span', { className: 'spc-ctag' }, 'GGUF') : m.library ? h('span', { className: 'spc-ctag' }, m.library) : null,
					m.arch ? h('span', { className: 'spc-ctag' }, m.arch) : null,
					m.baseModel ? h('span', { className: 'spc-ctag' }, `Base: ${m.baseModel}`) : null,
					m.gated ? h('span', { className: 'spc-ctag' }, 'gated') : null),
				h('div', { className: 'spc-actbar' },
					m.variants.length > 1
						? h('label', null, t('variant'), h('select', { className: 'spc-select', value: v?.id ?? '', onChange: (e) => setVariant(e.target.value) },
							m.variants.map((x) => h('option', { key: x.id, value: x.id }, `${x.label} · ${GB(x.bytes)}`))))
						: h('span', { className: 'spc-badge' }, v?.label ?? '–'),
					h('span', { className: 'spc-meta' }, GB(bytes)),
					h(FitBadge, { fit, t, left: true }),
					h('span', { className: 'spc-grow' }),
					h('label', null, t('to'), h('select', { className: 'spc-select', value: choice.id, onChange: (e) => setTarget(e.target.value) },
						options.map((o) => h('option', { key: o.id, value: o.id }, o.copy.length ? t('to.copy', { node: o.node, other: o.copy.join(', ') }) : o.node)))),
					h('button', { type: 'button', className: 'spc-btn spc-btn--primary', disabled: !controls || Boolean(running) || Boolean(short_) || !v, onClick: download, 'data-testid': 'hub-download' }, `↓ ${t('download')}`)),
				running ? h(JobLine, { j: running, t, controls, onLog, onCancel: (j) => onAct({ action: 'job_cancel', job: j.id }) }) : null,
				h('div', { className: `spc-note${short_ ? ' spc-note--err' : ''}` },
					short_ ? t('download.disk', { node: short_, need: GB(bytes), free: GB(free(short_)) })
						: [typeof bytes === 'number' ? t('download.note', { eta: since(Date.now() / 1000 - bytes / RATE_BYTES, t, 'for') }) : null,
							haveOn.length ? t('download.have', { nodes: haveOn.join(' + ') }) : null,
							m.gated ? t('download.gated') : null].filter(Boolean).join(' ')),
				h('div', { className: 'spc-chiprow' },
					m.updated ? h('span', { className: 'spc-stat2' }, t('stat.updated', { ago: since(iso(m.updated), t) })) : null,
					created ? h('span', { className: 'spc-stat2' }, t('stat.created', { date: new Date(created * 1000).toLocaleDateString(undefined, { month: 'short', year: 'numeric' }) })) : null,
					h('span', { className: 'spc-stat2' }, `↓ ${short(m.downloads)}`),
					h('span', { className: 'spc-stat2' }, `♡ ${short(m.likes)}`),
					params(m.params) ? h('span', { className: 'spc-stat2' }, t('stat.params', { n: params(m.params) })) : null,
					m.license ? h('span', { className: 'spc-stat2' }, m.license) : null,
					v ? h('span', { className: 'spc-stat2' }, t('stat.files', { n: v.files })) : null),
				m.readme ? h(Markdown, { text: m.readme }) : h('div', { className: 'spc-note' }, t('readme.none')));
		}

		/** Shown in a dsh of one's own while the console is not configured (Host `setup`). */
		function SetupPage({ t, setup }) {
			return h('div', { style: { padding: '32px', maxWidth: '640px', lineHeight: 1.5 } },
				h('h2', null, t('setup.title')),
				h('p', null, t('setup.body')),
				h('ul', null, setup.map((name) => h('li', { key: name }, h('code', null, name)))));
		}

		// ------------------------------------------------------------------ On Device

		function usedLabel(m, t) {
			if (m.serving.length) return h('span', { className: 'spc-ok' }, t('served.now', { nodes: m.serving.join(' + ') }));
			return m.lastUsed ? t('served.ago', { ago: since(m.lastUsed, t) }) : t('served.never');
		}

		function DeviceList({ models, lib, error, selected, onPick, jobs, nodes, t }) {
			const totals = lib?.totals ?? {};
			return h('div', { className: 'spc-list', role: 'listbox', 'aria-label': t('tab.device') },
				h('div', { className: 'spc-list-head' }, lib ? t('list.device', { n: lib.models.length, free: (nodes ?? []).map((node) => t('list.free', { free: GB(totals[node]?.free), node })).join(', ') }) : ''),
				error && !lib ? h('div', { className: 'spc-notice spc-notice--err' }, error)
					: lib === null ? h('div', { className: 'spc-notice' }, t('list.loading'))
						: models.length === 0 ? h('div', { className: 'spc-notice' }, t('list.empty'))
							: models.map((m) => {
								const j = jobFor(jobs, { model: m.id, repo: m.repo });
								const org = (m.repo ?? m.name).split('/')[0];
								return h('button', { key: m.id, type: 'button', role: 'option', className: 'spc-item', 'aria-selected': selected === m.id, onClick: () => onPick(m.id), 'data-testid': `dev-${m.id}` },
									h(Avatar, { org }),
									h('span', { className: 'spc-item-main' },
										h('span', { className: 'spc-item-name', title: m.repo ?? m.name, style: { display: 'block' } }, m.name),
										h('span', { className: 'spc-item-sub' }, GB(m.size),
											nodes.map((n) => {
												const d = m.on[n];
												return h('span', { key: n, className: `spc-badge ${!d ? 'spc-badge--off' : d.partial || d.busy ? 'spc-badge--warn' : 'spc-badge--have'}` }, n);
											}),
											m.newer ? h('span', { className: 'spc-badge spc-badge--both' }, '↑') : null),
										j ? h('span', { className: 'spc-mini', style: { display: 'block' } }, h('i', { style: { width: `${Math.round((j.progress ?? 0) * 100)}%` } })) : null),
									h('span', { className: 'spc-item-right' },
										m.presets.length ? t(m.presets.length === 1 ? 'recipes.1' : 'recipes.n', { n: m.presets.length }) : '', h('br'), usedLabel(m, t)));
							}));
		}

		function DeleteDialog({ m, node, t, onClose, onDelete }) {
			const [typed, setTyped] = useState('');
			const [busy, setBusy] = useState(false);
			const copy = async () => {
				try {
					await navigator.clipboard.writeText(m.name);
				} catch {}
				setTyped(m.name);
			};
			return h('div', { className: 'spc-veil', onMouseDown: (e) => e.target === e.currentTarget && onClose() },
				h('div', { className: 'spc-dialog', role: 'dialog', 'aria-label': t('delete.title', { name: m.name, node }), style: { width: 'min(520px,100%)' } },
					h('div', { className: 'spc-dialog-head' }, h('h2', null, t('delete.title', { name: m.name, node }))),
					h('div', { className: 'spc-dialog-text' }, t('delete.body', { node, size: GB(m.on[node]?.size) }), ' ', h('code', null, m.name),
						' ', h('button', { type: 'button', className: 'spc-btn spc-btn--sm spc-btn--quiet', onClick: copy }, t('delete.copy'))),
					h('input', { className: 'spc-confirm', value: typed, autoFocus: true, onChange: (e) => setTyped(e.target.value), 'aria-label': m.name }),
					h('div', { className: 'spc-dialog-foot', style: { borderTop: 0 } },
						h('div', { className: 'spc-foot-note' }, t('delete.note')),
						h('button', { type: 'button', className: 'spc-btn', onClick: onClose }, t('cancel')),
						h('button', { type: 'button', className: 'spc-btn spc-btn--primary', style: { background: 'var(--dsw-alias-state-error-primary)' }, disabled: typed !== m.name || busy, onClick: async () => {
							setBusy(true);
							await onDelete(typed);
						} }, t('delete.go', { node })))));
		}

		function DeviceDetail({ m, data, t, controls, onAct, onLog, onBack, onLoad }) {
			const [deleting, setDeleting] = useState(null);
			if (!m) return h('div', { className: 'spc-detail' }, h('div', { className: 'spc-notice' }, t('detail.pick')));
			const nodes = data.sparks.map((s) => s.name);
			const org = (m.repo ?? m.name).split('/')[0];
			const running = jobFor(data.jobs, { model: m.id, repo: m.repo });
			const complete = nodes.filter((n) => m.on[n] && !m.on[n].partial);
			const recipes = m.presets.map((p) => ({ ...p, recipe: data.presets.find((x) => x.id === p.id) ?? null })).filter((p) => p.recipe);
			const vision = recipes.some((p) => (p.recipe.tags ?? []).includes('vision'));
			return h('div', { className: 'spc-detail', 'data-testid': 'dev-detail' },
				h('button', { type: 'button', className: 'spc-btn spc-btn--sm spc-back', onClick: onBack }, `← ${t('detail.back')}`),
				h('div', { className: 'spc-dhead' },
					h(Avatar, { org, big: true }),
					h('div', { style: { minWidth: 0 } },
						h('h2', null, m.name),
						h('div', { className: 'spc-dsub' }, [m.repo, m.on[complete[0]]?.revision ? `revision ${m.on[complete[0]].revision.slice(0, 7)}` : null].filter(Boolean).join(' · '),
							m.repo ? h(React.Fragment, null, ' · ', h('a', { href: `https://huggingface.co/${m.repo}`, target: '_blank', rel: 'noreferrer' }, `${t('open.hf')} ↗`)) : null))),
				h('div', { className: 'spc-chiprow' },
					vision ? h('span', { className: 'spc-ctag spc-ctag--v' }, t('tag.vision')) : null,
					m.format ? h('span', { className: 'spc-ctag' }, m.format) : null,
					m.quant ? h('span', { className: 'spc-ctag' }, m.quant) : null,
					h('span', { className: 'spc-ctag' }, GB(m.size)),
					m.newer ? h('span', { className: 'spc-ctag spc-ctag--v' }, t('newer')) : null,
					h('span', { className: 'spc-ctag' }, usedLabel(m, t))),
				running ? h(JobLine, { j: running, t, controls, onLog, onCancel: (j) => onAct({ action: 'job_cancel', job: j.id }) }) : null,
				h('h3', { className: 'spc-h3' }, t('recipes.with')),
				h('div', { className: 'spc-box' },
					recipes.length === 0 ? h('div', { className: 'spc-boxrow' }, h('div', { className: 'spc-row-sub', style: { whiteSpace: 'normal' } }, t('recipes.none'))) : null,
					recipes.map(({ recipe: p }) => h('div', { key: p.id, className: 'spc-boxrow' },
						h('div', { className: 'spc-row-main' },
							h('div', { className: 'spc-row-title', title: p.label }, p.label, h(Tags, { tags: p.tags, t })),
							h('div', { className: 'spc-row-sub' }, [p.both ? t('both') : p.runsOn.join(' or '), p.route ? `${t('serves.as')} ${p.route}` : null, p.available ? null : t('picker.missing')].filter(Boolean).join(' · '))),
						p.both
							? h('button', { type: 'button', className: 'spc-btn spc-btn--sm spc-btn--primary', disabled: !controls || data.busy, onClick: () => onAct({ action: 'preset', preset: p.id }, t('started', { title: p.label })) }, t('start.both'))
							: p.runsOn.map((n) => h('button', { key: n, type: 'button', className: 'spc-btn spc-btn--sm', disabled: !controls || data.busy, onClick: () => onAct({ action: 'preset', preset: p.id, node: n }, t('started', { title: p.label })) }, t('start.on', { node: n }))))),
					complete.length ? h('div', { className: 'spc-boxrow' },
						h('div', { className: 'spc-row-main' },
							h('div', { className: 'spc-row-title' }, t('load.defaults')),
							h('div', { className: 'spc-row-sub' }, t('load.defaults.sub'))),
						complete.map((n) => h('button', { key: n, type: 'button', className: 'spc-btn spc-btn--sm', disabled: !controls || data.busy, onClick: () => onLoad(m, n) }, t('load.on', { node: n })))) : null),
				h('h3', { className: 'spc-h3' }, t('on.disk')),
				h('div', { className: 'spc-box' }, nodes.map((n) => {
					const d = m.on[n];
					const del = m.deletable[n];
					return h('div', { key: n, className: 'spc-boxrow' },
						h('div', { className: 'spc-row-main' },
							h('div', { className: 'spc-row-title' }, n, d ? ` · ${GB(d.size)}` : ''),
							h('div', { className: 'spc-row-sub' }, !d ? t('disk.missing')
								: [d.partial ? t('disk.partial') : null, d.busy, d.verified ? t(d.verified.ok ? 'disk.checked' : 'disk.bad', { ago: since(d.verified.ts, t) }) : t('disk.unchecked'), del && !del.ok ? del.reason : null].filter(Boolean).join(' · '))),
						!d && complete.length ? h('button', { type: 'button', className: 'spc-btn spc-btn--sm', disabled: !controls || Boolean(running), onClick: () => onAct({ action: 'copy', model: m.id, to: n }, t('started.job', { title: `${m.name} → ${n}` })) }, t('copy.to')) : null,
						d && !d.partial ? h('button', { type: 'button', className: 'spc-btn spc-btn--sm spc-btn--quiet', disabled: !controls || Boolean(d.busy), onClick: () => onAct({ action: 'verify', model: m.id, node: n }, t('started.job', { title: `${t('verify')} ${m.name}` })) }, t('verify')) : null,
						d ? h('button', { type: 'button', className: 'spc-btn spc-btn--sm spc-btn--danger', disabled: !controls || (del && !del.ok), title: del && !del.ok ? del.reason ?? '' : '', onClick: () => setDeleting(n) }, t('delete')) : null);
				})),
				h('div', { className: 'spc-note' }, t('delete.note')),
				deleting ? h(DeleteDialog, { m, node: deleting, t, onClose: () => setDeleting(null), onDelete: async (confirm) => {
					await onAct({ action: 'library_delete', model: m.id, node: deleting, confirm }, t('started.job', { title: t('delete.title', { name: m.name, node: deleting }).replace(/\?$/, '') }));
					setDeleting(null);
				} }) : null);
		}

		// ------------------------------------------------------------------ page

		function SparkChip({ s, t, onClick }) {
			const st = sparkState(s);
			const label = s.slot?.label ?? (st === 'idle' ? t('chip.idle') : t(`state.${st}`));
			return h('button', { type: 'button', className: 'spc-chip', onClick, title: `${s.name}: ${label}`, 'data-testid': `chip-${s.name}` },
				h('span', { className: `spc-dot spc-c-${st}` }), h('b', null, s.name),
				[label.length > 26 ? `${label.slice(0, 25)}…` : label, `${gib(s.memory.used).replace(' GiB', '')}/${gib(s.memory.total)}`, s.engine?.genRate ? `${num(s.engine.genRate)} tok/s` : null].filter(Boolean).join(' · '));
		}

		function SparkPage({ t }) {
			const { data, error, reload } = useConsoleState();
			const [tab, setTab] = useState(() => {
				try {
					return sessionStorage.getItem('spc-tab') || 'discover';
				} catch {
					return 'discover';
				}
			});
			const [query, setQuery] = useState('');
			const [sort, setSort] = useState('trending');
			const [task, setTask] = useState('all');
			const [devSort, setDevSort] = useState('used');
			const [where, setWhere] = useState('all');
			const [pickHub, setPickHub] = useState(null);
			const [pickDev, setPickDev] = useState(null);
			const [open, setOpen] = useState(false);
			const [picker, setPicker] = useState(null);
			const [log, setLog] = useState(null);
			const [toast, setToast] = useState(null);
			const { lib, error: libError, reload: reloadLib } = useLibrary(tab !== 'sparks' || picker !== null);
			const q = useDebounced(query.trim(), 350);
			const search = useFetch(tab === 'discover' ? `${SEARCH_PATH}?q=${encodeURIComponent(q)}&sort=${sort}&task=${task === 'all' ? '' : task}` : null);
			const go = (next) => {
				setTab(next);
				setOpen(false);
				try {
					sessionStorage.setItem('spc-tab', next);
				} catch {}
			};
			const say = (text, err = false) => {
				setToast({ text, err });
				setTimeout(() => setToast(null), 4000);
			};
			const act = async (body, done) => {
				try {
					await post(body);
					if (done) say(done);
					reload();
					reloadLib();
				} catch (e) {
					say(e.message, true);
				}
			};
			const onStop = (s) => {
				if (!window.confirm(t('stop.confirm', { label: s.slot?.label ?? '', node: s.name }))) return;
				act({ action: 'stop_serving', node: s.name });
			};
			const handlers = {
				onSwitch: (node) => setPicker(node),
				onStop,
				onLog: (j) => setLog(j),
				onCancel: (j) => act({ action: 'job_cancel', job: j.id }),
				onDismiss: (j) => act({ action: 'job_dismiss', job: j.id }),
			};
			const controls = data?.controls === true;
			const running = (data?.jobs ?? []).filter((j) => j.state === 'running' || j.state === 'queued');
			const nodes = (data?.sparks ?? []).map((s) => s.name);

			const found = search.data?.models ?? (search.error ? [] : null);
			const devModels = (lib?.models ?? [])
				.filter((m) => {
					const ql = query.trim().toLowerCase();
					if (ql && !`${m.name} ${m.repo ?? ''}`.toLowerCase().includes(ql)) return false;
					const n = Object.values(m.on).filter((d) => !d.partial).length;
					if (where === 'both') return n >= nodes.length;
					if (where === 'one') return n < nodes.length;
					if (where === 'unused') return m.unused;
					return true;
				})
				.sort((a, b) => devSort === 'name' ? a.name.localeCompare(b.name)
					: devSort === 'size' ? (b.size ?? 0) - (a.size ?? 0)
						: (b.serving.length - a.serving.length) || ((b.lastUsed ?? 0) - (a.lastUsed ?? 0)) || a.name.localeCompare(b.name));
			const hubSel = pickHub ?? found?.[0]?.id ?? null;
			const devSel = pickDev ?? devModels[0]?.id ?? null;

			let body;
			if (data === null) {
				body = error ? h('div', { className: 'spc-notice spc-notice--err' }, t('error.load', { error })) : h('div', { className: 'spc-notice' }, '…');
			} else if (tab === 'sparks') {
				body = h(React.Fragment, null,
					h('div', { className: 'spc-lanes' }, data.sparks.map((s) => h(SparkCard, { key: s.name, s, t, controls, ...handlers }))),
					h(Activity, { data, t, controls, ...handlers }),
					h(RecipeList, { data, t, controls, onStart: (p, node) => act({ action: 'preset', preset: p.id, node: p.both ? undefined : node }, t('started', { title: p.label })) }));
			} else if (tab === 'discover') {
				body = h('div', { className: `spc-hub${open ? ' spc-hub--open' : ''}` },
					h(DiscoverList, { found, error: search.error, selected: hubSel, onPick: (id) => {
						setPickHub(id);
						setOpen(true);
					}, lib, jobs: data.jobs, sparks: data.sparks, t }),
					h(DiscoverDetail, { repo: hubSel, data, t, controls, lib, onAct: act, onLog: setLog, onBack: () => setOpen(false) }));
			} else {
				body = h('div', { className: `spc-hub${open ? ' spc-hub--open' : ''}` },
					h(DeviceList, { models: devModels, lib, error: libError, selected: devSel, onPick: (id) => {
						setPickDev(id);
						setOpen(true);
					}, jobs: data.jobs, nodes, t }),
					h(DeviceDetail, { m: (lib?.models ?? []).find((m) => m.id === devSel) ?? null, data, t, controls, onAct: act, onLog: setLog, onBack: () => setOpen(false),
						onLoad: (m, n) => setPicker({ node: n, model: m.id }) }));
			}

			const toolbar = data === null ? null : h('div', { className: 'spc-bar2' },
				h('div', { className: 'spc-seg', role: 'tablist' },
					[['discover', null], ['device', lib ? lib.models.length : null], ['sparks', running.length || null]].map(([k, n]) => h('button', { key: k, type: 'button', role: 'tab', 'aria-selected': tab === k, onClick: () => go(k), 'data-testid': `tab-${k}` },
						t(`tab.${k}`), n !== null ? h('em', null, n) : null))),
				tab === 'sparks' ? null : h('input', { className: 'spc-find', type: 'search', placeholder: t(tab === 'discover' ? 'search.hub' : 'search.device'), value: query, onChange: (e) => setQuery(e.target.value), 'aria-label': t(tab === 'discover' ? 'search.hub' : 'search.device') }),
				tab === 'discover' ? h('select', { className: 'spc-select', value: task, onChange: (e) => setTask(e.target.value), 'aria-label': 'Task' }, ['all', 'text', 'vision', 'image', 'video', 'speech', 'asr'].map((k) => h('option', { key: k, value: k }, t(`task.${k}`)))) : null,
				tab === 'discover' ? h('select', { className: 'spc-select', value: sort, onChange: (e) => setSort(e.target.value), 'aria-label': 'Sort' }, ['trending', 'likes', 'downloads', 'created', 'updated'].map((k) => h('option', { key: k, value: k }, t(`sort.${k}`)))) : null,
				tab === 'device' ? h('select', { className: 'spc-select', value: where, onChange: (e) => setWhere(e.target.value), 'aria-label': 'Filter' }, ['all', 'both', 'one', 'unused'].map((k) => h('option', { key: k, value: k }, t(`where.${k}`)))) : null,
				tab === 'device' ? h('select', { className: 'spc-select', value: devSort, onChange: (e) => setDevSort(e.target.value), 'aria-label': 'Sort' }, ['used', 'name', 'size'].map((k) => h('option', { key: k, value: k }, t(`sort.${k}`)))) : null);

			const avg = running.length ? running.map((j) => j.progress).filter((p) => typeof p === 'number') : [];
			return h('div', { className: 'spc-page', 'data-testid': 'spark-console' },
				h('style', null, CSS),
				h('div', { className: 'spc-scroll' },
					h('div', { className: 'spc-content spc-content--hub' },
						h('div', { className: 'spc-head' },
							h('div', null, h('h1', null, t('hub.title')), h('div', { className: 'spc-sub' }, t('hub.subtitle'))),
							h('div', { className: 'spc-chips' },
								(data?.sparks ?? []).map((s) => h(SparkChip, { key: s.name, s, t, onClick: () => go('sparks') })),
								running.length ? h('button', { type: 'button', className: 'spc-chip spc-chip--job', onClick: () => go('sparks') }, h('span', { className: 'spc-dot' }),
									avg.length ? t('chip.jobs.p', { n: running.length, p: Math.round((avg.reduce((a, b) => a + b, 0) / avg.length) * 100) }) : t('chip.jobs', { n: running.length })) : null,
								data?.consoleUrl ? h('a', { className: 'spc-link', href: data.consoleUrl, target: '_blank', rel: 'noreferrer' }, t('open.console'), ' ↗') : null)),
						data !== null && error ? h('div', { className: 'spc-notice spc-notice--err' }, t('error.load', { error })) : null,
						data !== null && !controls ? h('div', { className: 'spc-notice' }, t('readonly')) : null,
						toolbar,
						body)),
				picker !== null && data !== null ? h(Picker, { data, node: typeof picker === 'string' ? picker : picker.node, initial: typeof picker === 'string' ? null : picker.model, t, onClose: () => setPicker(null), onStarted: (title) => {
					setPicker(null);
					say(t('started', { title }));
					reload();
				} }) : null,
				log !== null ? h(LogDialog, { job: log, t, onClose: () => setLog(null) }) : null,
				toast ? h('div', { className: `spc-toast${toast.err ? ' spc-toast--err' : ''}`, role: 'status' }, toast.text) : null);
		}

		function RecipeList({ data, t, controls, onStart }) {
			const [query, setQuery] = useState('');
			const q = query.trim().toLowerCase();
			const list = data.presets.filter((p) => q === '' || p.label.toLowerCase().includes(q));
			return h('div', { className: 'spc-section' },
				h('h2', { className: 'spc-h2' }, t('recipes')),
				h('input', { className: 'spc-search', style: { margin: '0 0 10px', width: '100%' }, placeholder: t('search'), value: query, onChange: (e) => setQuery(e.target.value) }),
				h('div', { className: 'spc-rows' }, list.map((p) => h('div', { key: p.id, className: 'spc-row' },
					h('div', { className: 'spc-row-main' },
						h('div', { className: 'spc-row-title', title: p.label }, p.label, h(Tags, { tags: p.tags, t })),
						h('div', { className: 'spc-row-sub' }, [p.both ? t('both') : p.runsOn.join(' or '), p.route ? `${t('serves.as')} ${p.route}` : null].filter(Boolean).join(' · '))),
					p.both
						? h('button', { type: 'button', className: 'spc-btn spc-btn--sm', disabled: !controls || data.busy, onClick: () => onStart(p) }, t('start'))
						: p.runsOn.map((n) => h('button', { key: n, type: 'button', className: 'spc-btn spc-btn--sm', disabled: !controls || data.busy, onClick: () => onStart(p, n) }, n))))));
		}

		/**
		 * Client plugin body: dictionaries, the sidebar row and its page.
		 * `slots.inject` waits for each slot's declaration, so load order does not matter.
		 */
		function apply(ctx) {
			/* Listed in the command palette of the workbench (Vertex Server's workbench). */ if (typeof window !== 'undefined') { const panels = (window.__vertexPanels ??= []); if (!panels.some(([id]) => id === 'spark-console')) panels.push(['spark-console', 'Sparks']); }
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
			}, 'spark-console: dictionaries');

			const t = ctx.locale.bind(NS);

			// Admins only: the Host half says whether this dsh has the console
			// route (the gate gives it to admins' dsh alone). Until it answers
			// yes, nothing is registered.
			ctx.effect(() => {
				let alive = true;
				const disposers = [];
				fetch(ENABLED_PATH, { cache: 'no-store', credentials: 'same-origin' })
					.then((r) => (r.ok ? r.json() : { enabled: false }))
					.catch(() => ({ enabled: false }))
					.then((answer) => {
						const setup = Array.isArray(answer?.setup) && answer.setup.length ? answer.setup : null;
						if (!alive || (answer?.enabled !== true && !setup)) return;
						disposers.push(ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
							name: 'sidebar.panellist',
							id: PANEL_ID,
							order: 30,
							label: () => t('panel'),
						}, Icon)));
						disposers.push(ctx.slots.inject('main', () => ctx.slots.register({
							name: 'main',
							key: PANEL_ID,
							inject: () => ({ t, setup }),
						}, setup ? SetupPage : SparkPage)));
					});
				return () => {
					alive = false;
					for (const dispose of disposers) if (typeof dispose === 'function') dispose();
				};
			}, 'spark-console: sidebar panel');
		}

		return { inject: ['slots', 'locale'], apply };
	},
});
