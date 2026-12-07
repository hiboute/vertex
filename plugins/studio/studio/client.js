/**
 * studio: Client half, the Studio page (images and short videos with ComfyUI
 * on the Sparks).
 *
 * A `sidebar.panellist` row "Studio" (after Sparks) opens a `main` page:
 *
 *   - the studio's state in the header (Off, Starting, Ready, Stopping,
 *     Restoring), with Start / Stop studio for an admin whose harness holds
 *     the console token (`controls`);
 *   - one composer: the prompt, the presets as chips, the knobs the chosen
 *     preset has (aspect, length, quality, seed, and under More the negative
 *     prompt, the prompt enhancer and the steps), a start image (drop, paste,
 *     choose a file or use one from the gallery) and Generate;
 *   - right under it, what Generate started: the Off card (what starting the
 *     studio does to the LLM), the start's progress, and the queue rows with
 *     their progress, elapsed time against the estimate, the console's notice,
 *     Cancel, Retry and Clear;
 *   - the gallery: All, Images, Videos and Inputs, a search over prompts, a
 *     grid or a feed (each result under its prompt), and per result Download,
 *     Reuse settings, Edit, Animate and Delete.
 *
 * The sidebar row shows the running job's % or "Off". Everything goes through
 * the Host half (/api/studio/*, README.md). State and jobs are read every 3 s
 * while something runs or the studio changes, every 15 s otherwise, and only
 * while the tab is visible.
 *
 * Layout: `StudioPage` puts the sections together in one place (Header,
 * Composer, Engine, Queue, Gallery), so the page can be rearranged without
 * touching the sections. Phone layout under 700 px (the harness drawer).
 *
 * Same conventions as spark-console/client.js: `window.__ModuleLoader__`,
 * `slots` + `locale` injected services, `--dsw-alias-*` theme tokens only.
 */

window.__ModuleLoader__.load({
	id: '@vertex-harness/studio',
	factory: (require) => {
		const React = require('react');
		const h = React.createElement;
		const { useState, useEffect, useRef, useCallback, useMemo } = React;

		const NS = 'studio';
		const PANEL_ID = 'studio';
		const API = '/api/studio';
		const FAST_MS = 3000;
		const IDLE_MS = 15000;
		const CLEARED_KEY = 'vertex-studio-cleared';
		const VIEW_KEY = 'vertex-studio-view';
		const DRAIN_KEY = 'vertex-studio-drain';
		const PROMPT_MODEL_KEY = 'vertex-studio-prompt-model';
		const ACTIVE = new Set(['queued', 'waiting_for_studio', 'starting_studio', 'uploading', 'running', 'downloading']);
		const CHANGING = new Set(['starting', 'stopping', 'restoring']);
		const START_ESTIMATE_S = 120;

		const en = {
			'panel': 'Studio',
			'title': 'Studio',
			'subtitle': 'Images and videos on the Sparks, through ComfyUI',
			'state.off': 'Studio off',
			'state.starting': 'Starting the studio',
			'state.ready': 'Studio ready on {node}',
			'state.stopping': 'Stopping the studio',
			'state.restoring': 'Giving the LLM back',
			'state.unknown': 'Studio unreachable',
			'row.off': 'Off',
			'row.starting': 'Starting',
			'row.ready': 'Ready',
			'idle.note': 'Gives the LLM back after {min} idle min',
			'manual.note': 'Started outside the harness: it stays on until stopped',
			'start': 'Start studio',
			'stop': 'Stop studio',
			'full': 'Full studio',
			'full.title': 'Open the full ComfyUI in a new tab (behind Cloudflare Access)',
			'full.off': 'ComfyUI runs only while the studio is on: start it first',
			'full.pair': 'Both Sparks',
			'full.pair.title': 'Open the ComfyUI that runs jobs on both Sparks (DGX Monarch) in a new tab, to watch them run',
			'stop.confirm': 'Stop the studio? {n} job(s) still run or wait, they will wait for the next start.',
			'drain': 'Let running answers finish first',
			'drain.n': 'Let the {n} running answers finish first',
			'prompt.placeholder': 'Describe an image or a video',
			'prompt.placeholder.edit': 'Describe what to change in the image',
			'image.slot': 'Start image',
			'image.slot.sub': 'drop, paste or pick',
			'image.remove': 'Remove the start image',
			'image.unused': 'not used by {preset}',
			'image.uploading': 'Uploading…',
			'image.needed': '{preset} needs a start image.',
			'aspect.square': 'Square',
			'aspect.portrait': 'Portrait',
			'aspect.landscape': 'Landscape',
			'aspect.widescreen': 'Wide',
			'length': 'Length',
			'quality.fast': 'Fast',
			'quality.normal': 'Normal',
			'quality.best': 'Best',
			'seed': 'seed',
			'seed.title': 'Seed: empty for a random one',
			'seed.random': 'New random seed',
			'more': 'More',
			'improve': 'Improve prompt',
			'improve.busy': 'Improving...',
			'improve.title': 'Rewrite your idea as a detailed prompt for this preset (you can edit it or undo before generating)',
			'improve.undo': 'Undo',
			'improve.done': 'Prompt improved. Check it, then Generate.',
			'improve.loading': 'Loading the model on the Sparks…',
			'helper.ready': '{name} is loaded on the Sparks.',
			'helper.unloaded': 'The Sparks helpers were unloaded.',
			'helper.switched': 'The prompt model changed while it loaded: press again.',
			'describe': 'Describe picture',
			'describe.busy': 'Describing…',
			'describe.title': 'Write a prompt from the picture with a vision model on the Sparks (uncensored; you can undo)',
			'describe.done': 'Prompt written from the picture. Check it, then Generate.',
			'help.helper': 'Runs on the Sparks: loads the first time (about two minutes), unloads after {min} idle minutes. Uncensored.',
			'negative': 'Negative prompt',
			'negative.placeholder': 'What to avoid',
			'enhance': 'Rewrite my prompt with the prompt enhancer first',
			'make.image': 'Image',
			'make.edit': 'Edit an image',
			'make.video': 'Video',
			'make.video_image': 'Video from an image',
			'model': 'Model',
			'model.pair': 'both Sparks',
			'model.pair.title': 'Renders on both Sparks while the pair is ready',
			'model.uncensored': 'uncensored',
			'help': 'Prompt help',
			'help.improve': 'Improve prompt with',
			'help.rewrite': 'Rewrite before render',
			'rewrite.auto': 'Auto (short prompts)',
			'rewrite.on': 'Always',
			'rewrite.off': 'Off',
			'help.note': 'Improve shows you the new prompt first. The rewriter runs inside the studio ComfyUI and adds about a minute; Auto uses it only for prompts under 25 words.',
			'help.sparks': 'While the Studio runs the Sparks LLM is paused, so Claude answers instead.',
			'steps': 'Steps',
			'steps.auto': 'from quality',
			'generate': 'Generate',
			'generate.start': 'Start and generate',
			'generate.queue': 'Queue',
			'generate.busy': 'Sending…',
			'about': 'about {time}',
						'off.title': 'The studio is off: the Sparks are serving chats',
			'off.sub': 'Starting it, from here or with Generate, does this:',
			'off.readonly': 'Only an admin with the console token can start it; your jobs wait for the next start.',
			'off.stop': 'Stops {model} on {nodes}{span}. Chats on {route} pause',
			'off.stop.unknown': 'Stops the model that serves on {node} (and on every Spark it spans). Chats on spark pause',
			'off.span': ' (it spans both)',
			'off.answering': ', {n} are answering now',
			'off.nothing': 'Nothing the console started serves on {node}: chats keep their model.',
			'off.fallback': 'Starts {model} on the free Spark meanwhile, so chats keep a model.',
			'off.nofallback': 'No smaller model is set to stand in: chats wait until the studio stops.',
			'off.comfy': 'Starts ComfyUI on {node}: about 2 min, then your queue runs.',
			'off.back': 'Puts {model} back after {min} idle minutes, or when you press Stop (about 3 min).',
			'off.back.generic': 'Puts the LLM back after {min} idle minutes, or when you press Stop (about 3 min).',
			'off.last': 'Last used {ago}',
			'off.error': 'Last start: {error}',
			'starting.title': 'Starting the studio on {node}',
			'starting.elapsed': '{elapsed} of about {eta}',
			'starting.llm.stopped': '{model} stopped',
			'starting.llm.moved': '{model} moved to the other Spark',
			'starting.llm.none': 'the LLM keeps serving',
			'starting.fallback': '{model} {state} on {node}',
			'starting.fallback.ready': 'serving',
			'starting.fallback.waiting': 'starting',
			'starting.comfy': 'loading ComfyUI',
			'stopping.title': 'Stopping the studio: {models} come back',
			'stopping.generic': 'Stopping the studio: the LLM comes back',
			'queue': 'Queue',
			'queue.count': '{running} running · {waiting} waiting',
			'queue.clear': 'Clear finished',
			'job.queued': 'Queued',
			'job.queued.n': 'Queued, {n} before it',
			'job.waiting_for_studio': 'Waiting for the studio',
			'job.starting_studio': 'Waiting for the studio to start',
			'job.uploading': 'Sending the image',
			'job.running': 'Running {pct} %',
			'job.downloading': 'Saving',
			'job.done': 'Done',
			'job.failed': 'Failed',
			'job.cancelled': 'Cancelled',
			'job.elapsed': '{elapsed} of about {eta}',
			'job.agent': 'from a chat',
			'job.pair': 'on both Sparks',
			'cancel': 'Cancel',
			'retry': 'Retry',
			'clear': 'Clear',
			'tab.all': 'All {n}',
			'tab.image': 'Images {n}',
			'tab.video': 'Videos {n}',
			'tab.input': 'Inputs {n}',
			'tab.bench': 'Test set',
			'bench.intro': 'Known prompts run the same way every time. Before: the idea as typed, prompt enhancer off. After: the idea through Improve prompt, enhancer on. Same seed for both.',
			'bench.run': 'Run the test set',
			'bench.running': 'Running the test set...',
			'bench.started': 'Test set started. It starts the studio if it is off; allow about 30 minutes.',
			'bench.none': 'No run yet.',
			'bench.when': 'Run {run}: {pass} of {total} pass every check',
			'bench.before': 'Before',
			'bench.after': 'After',
			'bench.prompt': 'Prompt used',
			'bench.from': 'Input: {case}',
			'search': 'Search prompts',
			'view.grid': 'Grid',
			'view.feed': 'Feed',
			'gallery.empty': 'Nothing here yet. Type a prompt above and press Generate.',
			'gallery.nomatch': 'Nothing matches.',
			'gallery.more': 'Show more',
			'act.download': 'Download',
			'act.reuse': 'Reuse settings',
			'act.edit': 'Edit this image',
			'act.animate': 'Animate this image',
			'act.input': 'Use as start image',
			'act.delete': 'Delete',
			'act.close': 'Close',
			'delete.confirm': 'Delete this result and its files?',
			'delete.input': 'Inputs go with the jobs that used them.',
			'meta.took': '{time}',
			'meta.seed': 'seed {seed}',
			'meta.enhanced': 'Enhanced prompt: {text}',
			'toast.started': 'Starting the studio.',
			'toast.stopping': 'Stopping the studio.',
			'toast.queued': 'Queued: {preset}.',
			'toast.reused': 'Settings copied to the composer.',
			'toast.input': 'Start image set.',
			'error': '{error}',
			'error.load': 'Could not read the studio: {error}',
			'ago.s': 'just now',
			'ago.m': '{n} min ago',
			'ago.h': '{n} h ago',
			'ago.d': '{n} d ago',
		};
		const zh = {
			...en,
			'panel': 'Studio',
			'title': 'Studio',
			'subtitle': '在 Sparks 上用 ComfyUI 生成图片和视频',
			'start': '启动 Studio',
			'stop': '停止 Studio',
			'full': '完整 Studio',
			'full.title': '在新标签页打开完整的 ComfyUI（受 Cloudflare Access 保护）',
			'full.off': 'ComfyUI 只在 Studio 开启时运行：请先启动',
			'full.pair': '双 Spark',
			'full.pair.title': '在新标签页打开在两台 Spark 上运行任务的 ComfyUI（DGX Monarch）',
			'generate': '生成',
			'cancel': '取消',
			'retry': '重试',
			'clear': '清除',
			'search': '搜索提示词',
			'more': '更多',
			'improve': '优化提示词',
			'improve.busy': '优化中...',
			'improve.title': '把你的想法改写成适合此预设的详细提示词（生成前可编辑或撤销）',
			'improve.undo': '撤销',
			'improve.done': '提示词已优化。检查后点击生成。',
			'improve.loading': '正在 Spark 上加载模型…',
			'helper.ready': '{name} 已在 Spark 上加载。',
			'helper.unloaded': 'Spark 上的辅助模型已卸载。',
			'helper.switched': '加载期间提示模型已更换：请再点一次。',
			'describe': '描述图片',
			'describe.busy': '描述中…',
			'describe.title': '用 Spark 上的视觉模型根据图片写提示词（无审查；可撤销）',
			'describe.done': '已根据图片写好提示词。检查后点击生成。',
			'help.helper': '在 Spark 上运行：首次使用时加载（约两分钟），空闲 {min} 分钟后卸载。无审查。',
			'make.image': '图片',
			'make.edit': '编辑图片',
			'make.video': '视频',
			'make.video_image': '图片生成视频',
			'model': '模型',
			'model.pair': '双 Spark',
			'model.uncensored': '无审查',
			'help': '提示词辅助',
			'help.improve': '优化提示词使用',
			'help.rewrite': '渲染前改写',
			'rewrite.auto': '自动（短提示词）',
			'rewrite.on': '始终',
			'rewrite.off': '关闭',
		};
		const DICTIONARIES = [['en', en], ['zh', zh]];

		// ------------------------------------------------------------------ CSS

		const CSS = `
.sto-page{width:100%;height:100%;min-height:0;display:flex;flex-direction:column;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:14px;line-height:1.6;position:relative}
.sto-scroll{flex:1;min-height:0;overflow:auto;scrollbar-gutter:stable}
.sto-content{max-width:1080px;margin:0 auto;padding:0 clamp(16px,4vw,48px) 48px}
.sto-head{display:flex;align-items:center;justify-content:space-between;gap:12px 16px;flex-wrap:wrap;padding-top:28px;margin-bottom:18px}
[data-platform=darwin] .sto-head{padding-top:calc(28px + var(--dsh-frame-top-clearance,0px))}
.sto-head h1{margin:0;font-size:20px;font-weight:500;line-height:28px}
.sto-sub{color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:20px}
.sto-row{display:flex;align-items:center;gap:8px;min-width:0}
.sto-wrap{flex-wrap:wrap}
.sto-grow{flex:1;min-width:0}
.sto-muted{color:var(--dsw-alias-label-tertiary)}
.sto-small{font-size:12px;line-height:18px}
.sto-h2{margin:0;color:var(--dsw-alias-label-tertiary);font-size:13px;font-weight:400;line-height:20px}
.sto-card{border:.5px solid var(--dsw-alias-border-l3);border-radius:16px;background:var(--dsw-alias-bg-base)}
.sto-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;padding:0 12px;border-radius:15px;border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;white-space:nowrap;cursor:pointer;text-decoration:none;box-sizing:border-box}
.sto-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.sto-btn:disabled{opacity:.5;cursor:default}
.sto-btn--primary{border-color:transparent;background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-state-business-primary));color:var(--dsw-alias-label-primary-foreground,#fff)}
.sto-btn--primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-state-business-primary))}
.sto-btn--quiet{border-color:transparent;background:none;color:var(--dsw-alias-label-secondary)}
.sto-btn--danger{color:var(--dsw-alias-state-error-primary)}
.sto-btn--sm{height:26px;padding:0 10px;font-size:12px}
.sto-btn--lg{height:36px;padding:0 18px;border-radius:18px;font-size:14px}
.sto-pill{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 10px;border-radius:12px;font-size:12px;background:var(--dsw-alias-bg-module-platform,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-secondary);white-space:nowrap}
.sto-dot{width:7px;height:7px;border-radius:50%;background:currentColor;flex:none}
.sto-ok{color:var(--dsw-alias-state-success-primary,#1a7f37)}
.sto-run{color:var(--dsw-alias-state-business-primary,#4d6bfe)}
.sto-err{color:var(--dsw-alias-state-error-primary,#cf222e)}
.sto-warn{color:var(--dsw-alias-state-warn-primary,#d97706)}
.sto-off{color:var(--dsw-alias-label-tertiary)}
.sto-spin{width:11px;height:11px;border-radius:50%;border:1.5px solid color-mix(in srgb,currentColor 25%,transparent);border-top-color:currentColor;display:inline-block;animation:sto-rot 1s linear infinite;flex:none}
@keyframes sto-rot{to{transform:rotate(360deg)}}
.sto-route{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;padding:0 6px;border-radius:6px;background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,transparent);color:var(--dsw-alias-state-business-primary)}
.sto-bar{height:4px;border-radius:2px;background:var(--dsw-alias-interactive-bg-hover);overflow:hidden}
.sto-bar>i{display:block;height:100%;border-radius:2px;background:var(--dsw-alias-state-business-primary);transition:width .6s}
.sto-bar--indet>i{width:30%;animation:sto-indet 1.4s ease-in-out infinite}
@keyframes sto-indet{0%{margin-left:-30%}100%{margin-left:100%}}
.sto-chip{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 12px;border-radius:15px;border:.5px solid var(--dsw-alias-border-l2);font:inherit;font-size:13px;white-space:nowrap;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-base);cursor:pointer;flex:none}
.sto-chip small{font-size:11px;color:var(--dsw-alias-label-tertiary)}
.sto-chip:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sto-chip[aria-pressed=true]{border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 8%,transparent)}
.sto-chip[aria-pressed=true] small{color:inherit;opacity:.75}
.sto-seg{display:inline-flex;padding:2px;border-radius:15px;background:var(--dsw-alias-bg-module-platform,var(--dsw-alias-bg-layer-1));gap:2px}
.sto-seg>button{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 10px;border:0;border-radius:13px;background:none;font:inherit;font-size:12px;color:var(--dsw-alias-label-secondary);white-space:nowrap;cursor:pointer}
.sto-seg>button[aria-pressed=true]{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);box-shadow:0 0 0 .5px var(--dsw-alias-border-l2),0 1px 2px rgba(0,0,0,.06)}
.sto-seg>button:not([aria-pressed=true]) .sto-arlabel{display:none}
.sto-ar{display:inline-block;border:1.3px solid currentColor;border-radius:2px;box-sizing:border-box}
.sto-field{box-sizing:border-box;height:30px;padding:0 10px;border-radius:10px;border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);font:inherit;font-size:13px;color:var(--dsw-alias-label-primary);outline:none}
.sto-field:focus{border-color:var(--dsw-alias-state-business-primary)}
.sto-seed{display:inline-flex;align-items:center;gap:4px;height:30px;padding:0 4px 0 8px;border-radius:10px;border:.5px solid var(--dsw-alias-border-l2)}
.sto-seed input{width:52px;border:0;outline:none;background:none;font:inherit;font-size:13px;color:inherit;font-variant-numeric:tabular-nums}
.sto-iconbtn{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border:0;border-radius:13px;background:none;color:var(--dsw-alias-label-secondary);cursor:pointer;padding:0}
.sto-iconbtn:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sto-range{width:90px;accent-color:var(--dsw-alias-state-business-primary)}
.sto-comp{padding:14px 16px 12px;box-shadow:0 2px 10px rgba(0,0,0,.04)}
.sto-comp--drag{border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-business-primary) 20%,transparent)}
.sto-text{display:flex;gap:14px;align-items:flex-start}
.sto-text textarea{flex:1;min-width:0;min-height:48px;max-height:240px;resize:none;border:0;outline:none;background:none;color:inherit;font:inherit;font-size:15px;line-height:24px;padding:0}
.sto-text textarea::placeholder{color:var(--dsw-alias-label-tertiary)}
.sto-slot{flex:none;width:150px;height:56px;box-sizing:border-box;display:flex;align-items:center;gap:8px;padding:6px 10px;border:1px dashed var(--dsw-alias-border-l2);border-radius:12px;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:11px;line-height:15px;background:none;cursor:pointer;text-align:left;position:relative}
.sto-slot b{font-weight:500;color:var(--dsw-alias-label-secondary)}
.sto-slot img{width:42px;height:42px;border-radius:8px;object-fit:cover;flex:none}
.sto-slot--set{border-style:solid}
.sto-slot--unused{opacity:.55}
.sto-chips{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0 12px}
.sto-tabs{display:flex;gap:18px;margin:10px 0 12px;border-bottom:.5px solid var(--dsw-alias-border-l3);overflow-x:auto;scrollbar-width:none}
.sto-tabs::-webkit-scrollbar{display:none}
.sto-tabs>button{flex:none;border:0;background:none;font:inherit;font-size:13px;padding:6px 0 8px;margin-bottom:-.5px;color:var(--dsw-alias-label-secondary);border-bottom:2px solid transparent;cursor:pointer;white-space:nowrap}
.sto-tabs>button[aria-selected=true]{color:var(--dsw-alias-state-business-primary);border-bottom-color:var(--dsw-alias-state-business-primary);font-weight:500}
.sto-label{font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:var(--dsw-alias-label-tertiary);margin:0 0 6px}
.sto-mcards{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:8px;margin-bottom:14px}
.sto-mc{display:flex;flex-direction:column;gap:3px;text-align:left;padding:9px 11px;border-radius:12px;border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);font:inherit;color:inherit;cursor:pointer;min-width:0}
.sto-mc:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sto-mc[aria-pressed=true]{border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 .5px var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 6%,transparent)}
.sto-mc b{font-size:13px;font-weight:500}
.sto-mc small{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.sto-mc .sto-mfoot{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11px;color:var(--dsw-alias-label-tertiary)}
.sto-badge{display:inline-flex;align-items:center;height:17px;padding:0 6px;border-radius:9px;font-size:10.5px;font-weight:500}
.sto-badge--pair{color:var(--dsw-alias-state-success-primary,#1a7f37);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#1a7f37) 12%,transparent)}
.sto-badge--unc{color:var(--dsw-alias-state-warning-primary,#b35900);background:color-mix(in srgb,var(--dsw-alias-state-warning-primary,#b35900) 12%,transparent)}
.sto-help{display:flex;align-items:center;gap:8px 14px;flex-wrap:wrap;margin-bottom:12px}
.sto-dd{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-label-tertiary)}
.sto-dd select{height:28px;padding:0 8px;border-radius:9px;border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);font:inherit;font-size:12.5px;color:var(--dsw-alias-label-primary);outline:none;cursor:pointer}
.sto-help .sto-note{flex-basis:100%;font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
.sto-knobs{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding-top:12px;border-top:.5px solid var(--dsw-alias-border-l3)}
.sto-knob{display:flex;align-items:center;gap:8px}
.sto-knob>label,.sto-knob>span.sto-k{font-size:12px;color:var(--dsw-alias-label-tertiary)}
.sto-moreblock{display:grid;gap:10px;margin-top:12px;padding-top:12px;border-top:.5px solid var(--dsw-alias-border-l3)}
.sto-moreblock textarea{box-sizing:border-box;width:100%;min-height:52px;resize:vertical;border:.5px solid var(--dsw-alias-border-l2);border-radius:10px;padding:8px 10px;background:none;color:inherit;font:inherit;font-size:13px;line-height:20px;outline:none}
.sto-check{display:inline-flex;align-items:center;gap:8px;font-size:13px;color:var(--dsw-alias-label-secondary);cursor:pointer}
.sto-check input{accent-color:var(--dsw-alias-state-business-primary);margin:0}
.sto-section{margin-top:10px}
.sto-engine{padding:16px 18px;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px 24px;align-items:start}
.sto-engine-side{display:flex;flex-direction:column;align-items:flex-end;gap:10px;padding-top:2px}
.sto-engine-title{display:flex;align-items:center;gap:8px;font-size:15px;font-weight:500}
.sto-list{margin:6px 0 0;padding:0;list-style:none}
.sto-list li{display:flex;gap:10px;padding:5px 0;font-size:13px;line-height:20px}
.sto-list li>b{flex:none;width:20px;height:20px;border-radius:10px;background:var(--dsw-alias-bg-module-platform,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-secondary);font-size:11px;font-weight:500;display:flex;align-items:center;justify-content:center}
.sto-list strong{font-weight:500}
.sto-steps{display:flex;gap:4px;margin:10px 0 6px}
.sto-steps>i{flex:1;height:4px;border-radius:2px;background:var(--dsw-alias-interactive-bg-hover)}
.sto-steps>i.d{background:var(--dsw-alias-state-success-primary,#1a7f37)}
.sto-steps>i.r{background:var(--dsw-alias-state-business-primary)}
.sto-qhead{display:flex;align-items:center;gap:8px;margin:18px 2px 8px}
.sto-queue{padding:2px 16px}
.sto-qrow{display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:.5px solid var(--dsw-alias-border-l3)}
.sto-qrow:last-child{border-bottom:0}
.sto-qthumb{width:44px;height:44px;border-radius:8px;flex:none;overflow:hidden;background:var(--dsw-alias-bg-module-platform,var(--dsw-alias-bg-layer-1));display:flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-tertiary)}
.sto-qthumb img,.sto-qthumb video{width:100%;height:100%;object-fit:cover;display:block}
.sto-t{font-size:14px;line-height:22px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sto-st{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sto-notice{font-size:12px;line-height:18px;color:var(--dsw-alias-state-warn-primary,#d97706);white-space:normal}
.sto-state{font-size:12px;white-space:nowrap}
.sto-ghead{display:flex;align-items:flex-end;gap:12px;margin:26px 0 12px;flex-wrap:wrap}
.sto-tabs{display:flex;gap:24px;border-bottom:.5px solid var(--dsw-alias-border-l3);flex:1;min-width:0}
.sto-tab{position:relative;padding:0 0 10px;border:0;background:none;font:inherit;font-size:13px;font-weight:500;color:var(--dsw-alias-label-tertiary);cursor:pointer;white-space:nowrap}
.sto-tab[aria-selected=true]{color:var(--dsw-alias-state-business-primary)}
.sto-tab[aria-selected=true]:after{content:"";position:absolute;left:0;right:0;bottom:-1px;height:2px;border-radius:2px;background:var(--dsw-alias-state-business-primary)}
.sto-search{display:inline-flex;align-items:center;gap:6px;width:200px;margin-bottom:8px}
.sto-search input{flex:1;min-width:0;border:0;outline:none;background:none;font:inherit;font-size:13px;color:inherit}
.sto-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
.sto-tile{position:relative;aspect-ratio:1/1;border-radius:12px;overflow:hidden;background:var(--dsw-alias-bg-module-platform,var(--dsw-alias-bg-layer-1));cursor:zoom-in;border:0;padding:0;display:block;width:100%}
.sto-tile>img,.sto-tile>video{display:block;width:100%;height:100%;object-fit:cover}
.sto-vbadge{position:absolute;left:8px;bottom:8px;display:inline-flex;align-items:center;gap:4px;height:20px;padding:0 7px;border-radius:10px;background:rgba(0,0,0,.55);color:#fff;font-size:11px;font-variant-numeric:tabular-nums;pointer-events:none}
.sto-play{position:absolute;left:50%;top:50%;width:40px;height:40px;margin:-20px 0 0 -20px;border-radius:50%;background:rgba(0,0,0,.45);color:#fff;display:flex;align-items:center;justify-content:center;pointer-events:none}
.sto-hover{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:space-between;padding:10px;background:linear-gradient(180deg,rgba(0,0,0,0) 30%,rgba(0,0,0,.72));color:#fff;opacity:0;transition:opacity .15s;text-align:left}
.sto-tile:hover .sto-hover,.sto-tile:focus-within .sto-hover{opacity:1}
.sto-acts{display:flex;gap:4px;justify-content:flex-end}
.sto-ibtn{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:14px;background:rgba(255,255,255,.92);color:#111;border:0;cursor:pointer;padding:0;text-decoration:none}
.sto-ibtn--danger{color:#cf222e}
.sto-hover p{margin:0;font-size:12px;line-height:17px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.sto-tagw{display:inline-flex;height:18px;align-items:center;padding:0 6px;border-radius:9px;background:rgba(255,255,255,.2);font-size:11px;margin-top:6px}
.sto-veil{position:absolute;inset:0;backdrop-filter:blur(14px) saturate(.8);background:color-mix(in srgb,var(--dsw-alias-bg-base) 35%,transparent)}
.sto-runtile{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;text-align:center;padding:12px}
.sto-runtile b{font-size:22px;font-weight:500;font-variant-numeric:tabular-nums}
.sto-feed{display:flex;flex-direction:column;gap:22px;max-width:820px}
.sto-you{display:flex;justify-content:flex-end}
.sto-bub{max-width:75%;background:var(--dsw-alias-bg-module-platform,var(--dsw-alias-bg-layer-1));border-radius:18px;padding:9px 14px;font-size:14px;line-height:22px;overflow-wrap:anywhere}
.sto-tags{display:flex;gap:6px;justify-content:flex-end;margin-top:4px;flex-wrap:wrap}
.sto-tag{font-size:11px;line-height:18px;padding:0 7px;border-radius:9px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-secondary)}
.sto-res{display:flex;flex-direction:column;gap:8px;margin-top:8px}
.sto-fmedia{display:flex;gap:8px;flex-wrap:wrap}
.sto-fmedia>.sto-tile{width:auto;max-width:460px;max-height:360px;aspect-ratio:auto}
.sto-fmedia>.sto-tile>img,.sto-fmedia>.sto-tile>video{width:auto;max-width:460px;max-height:360px;height:auto}
.sto-meta{display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:12px;color:var(--dsw-alias-label-tertiary)}
.sto-facts{display:flex;gap:2px;margin-left:auto;flex-wrap:wrap}
.sto-fact{display:inline-flex;align-items:center;gap:5px;height:26px;padding:0 8px;border-radius:13px;font:inherit;font-size:12px;color:var(--dsw-alias-label-secondary);border:0;background:none;cursor:pointer;text-decoration:none}
.sto-fact:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sto-empty{padding:28px 0;text-align:center;color:var(--dsw-alias-label-tertiary);font-size:13px}
.sto-lightbox{position:fixed;inset:0;z-index:9300;background:rgba(0,0,0,.9);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:16px;gap:12px}
.sto-lightbox img,.sto-lightbox video{max-width:min(1400px,100%);max-height:calc(100dvh - 140px);border-radius:10px;background:#000}
.sto-lbbar{display:flex;align-items:center;gap:8px;max-width:min(1100px,100%);width:100%;color:#fff;font-size:13px}
.sto-lbbar .sto-fact{color:#fff}
.sto-lbbar .sto-fact:hover{background:rgba(255,255,255,.14)}
.sto-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:9400;padding:8px 14px;border-radius:12px;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-base);font-size:13px;max-width:calc(100vw - 32px)}
.sto-toast--err{background:var(--dsw-alias-state-error-primary)}
.sto-banner{border-radius:10px;padding:10px 14px;margin:0 0 12px;font-size:13px;background:var(--dsw-alias-bg-module-platform,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-state-error-primary)}
.sto-hidden-input{display:none}
.sto-phone-only{display:none!important}
@media (max-width:700px){
.sto-content{padding:0 16px 32px}
.sto-head{padding-top:12px;padding-left:44px;min-height:40px;margin-bottom:12px}
.sto-head .sto-sub,.sto-idle{display:none}
.sto-chips{flex-wrap:nowrap;overflow-x:auto;margin-right:-16px;padding-right:16px;scrollbar-width:none}
.sto-chips::-webkit-scrollbar{display:none}
.sto-chip small{display:none}
.sto-mcards{grid-template-columns:repeat(2,minmax(0,1fr))}
.sto-help .sto-note{display:none}
.sto-slot{width:56px;padding:6px;justify-content:center}
.sto-slot span{display:none}
.sto-seg .sto-arlabel{display:none}
.sto-knob-wide{display:none}
.sto-phone-only{display:flex!important}
.sto-est{display:none}
.sto-engine{grid-template-columns:1fr}
.sto-engine-side{align-items:flex-start}
.sto-queue{padding:2px 12px}
.sto-qrow{flex-wrap:wrap;gap:8px 10px}
.sto-qrow .sto-qmain{flex:1 1 calc(100% - 60px)}
.sto-qrow .sto-qacts{margin-left:54px}
.sto-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.sto-search{width:100%;order:3}
.sto-tabs{gap:16px}
.sto-bub{max-width:88%}
.sto-fmedia>.sto-tile,.sto-fmedia>.sto-tile>img,.sto-fmedia>.sto-tile>video{max-width:100%}
.sto-hover{opacity:1;background:linear-gradient(180deg,rgba(0,0,0,0) 55%,rgba(0,0,0,.5))}
.sto-hover p,.sto-hover .sto-tagw{display:none}
}
@media (hover:none){.sto-hover{opacity:1}}
`;

		// ------------------------------------------------------------------ helpers

		async function call(path, init) {
			const response = await fetch(path, { cache: 'no-store', credentials: 'same-origin', ...init });
			let body = {};
			try {
				body = await response.json();
			} catch {}
			if (!response.ok) {
				const error = new Error(body?.error ?? `HTTP ${response.status}`);
				error.status = response.status;
				error.body = body;
				throw error;
			}
			return body;
		}
		const post = (path, body) => call(`${API}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
		const store = {
			get(key, fallback) {
				try {
					const v = localStorage.getItem(key);
					return v === null ? fallback : JSON.parse(v);
				} catch {
					return fallback;
				}
			},
			set(key, value) {
				try {
					localStorage.setItem(key, JSON.stringify(value));
				} catch {}
			},
		};
		/** 95 -> "1:35"; 35 -> "0:35". */
		const clock = (s) => {
			s = Math.max(0, Math.round(s));
			return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
		};
		/** An estimate in words: "35 s", "2 min", "2.5 min". */
		const about = (s) => {
			if (typeof s !== 'number' || !Number.isFinite(s)) return '';
			if (s < 90) return `${Math.max(5, Math.round(s / 5) * 5)} s`;
			const m = Math.round((s / 60) * 2) / 2;
			return `${String(m).replace(/\.0$/, '')} min`;
		};
		const took = (ms) => {
			if (typeof ms !== 'number') return '';
			const s = Math.round(ms / 1000);
			return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
		};
		function ago(sec, t) {
			if (typeof sec !== 'number') return '';
			const s = Math.max(0, Date.now() / 1000 - sec);
			if (s < 60) return t('ago.s');
			if (s < 3600) return t('ago.m', { n: Math.round(s / 60) });
			if (s < 86400) return t('ago.h', { n: Math.round(s / 3600) });
			return t('ago.d', { n: Math.round(s / 86400) });
		}
		const isFromImage = (p) => p.id.endsWith('_from_image');
		/** The preset a job really uses: a "from an image" sibling when an image is set. */
		function effective(presets, baseId, hasImage) {
			const base = presets.find((p) => p.id === baseId) ?? presets[0];
			if (!base) return null;
			if (hasImage) {
				const sibling = presets.find((p) => p.id === `${base.id}_from_image`);
				if (sibling) return sibling;
			}
			return base;
		}
		const TABS = ['image', 'edit', 'video', 'video_image'];
		/** The tab a preset sits under: what it makes, and whether it starts from an image. */
		const tabOf = (p) => (p.kind === 'video' ? (p.needsImage ? 'video_image' : 'video') : p.needsImage ? 'edit' : 'image');
		/** The chip a preset belongs to (its base without "_from_image"). */
		const baseOf = (presets, id) => {
			const b = id.replace(/_from_image$/, '');
			return presets.some((p) => p.id === b) ? b : id;
		};
		/** Estimate scaled for the chosen length (videos). */
		function estimateFor(p, form) {
			if (!p) return null;
			let s = p.estimateS;
			if (p.knobs?.seconds && p.defaults?.seconds && form.seconds) s = (s * form.seconds) / p.defaults.seconds;
			return s;
		}
		const labelOf = (presets, id, fallback) => presets.find((p) => p.id === id)?.label ?? fallback ?? id;
		const engineOf = (presets, id) => presets.find((p) => p.id === id)?.engine ?? '';
		const firstOutput = (job, kind) => (job.outputs ?? []).find((o) => (kind ? o.kind === kind : o.kind === 'image' || o.kind === 'video'));
		const jobPct = (job) => Math.round((job.progress ?? 0) * 100);

		// ------------------------------------------------------------------ icons

		const svg = (size, children, extra = {}) => h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, ...extra }, ...children);
		const Icons = {
			play: (s = 14) => svg(s, [h('path', { d: 'M5 3.5v9l7-4.5z', fill: 'currentColor', stroke: 'none' })]),
			sound: (s = 12) => svg(s, [h('path', { d: 'M3 6h2l3-3v10l-3-3H3z', fill: 'currentColor' }), h('path', { d: 'M11 5.5c1 1.4 1 3.6 0 5' })]),
			dl: (s = 14) => svg(s, [h('path', { d: 'M8 2.5v8M4.5 7.5 8 11l3.5-3.5M3 13.5h10' })]),
			reuse: (s = 14) => svg(s, [h('path', { d: 'M13 8a5 5 0 1 1-1.5-3.5M13 2.5v3h-3' })]),
			edit: (s = 14) => svg(s, [h('path', { d: 'M10.5 2.5l3 3-8 8H2.5v-3z' })]),
			anim: (s = 14) => svg(s, [h('rect', { x: 1.5, y: 3.5, width: 9, height: 9, rx: 2 }), h('path', { d: 'M10.5 7l4-2.5v7l-4-2.5' })]),
			del: (s = 14) => svg(s, [h('path', { d: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 9h5.8l.6-9' })]),
			img: (s = 16) => svg(s, [h('rect', { x: 2, y: 2.5, width: 12, height: 11, rx: 2 }), h('path', { d: 'M2 11l3.5-3.5 3 3 2-2 3.5 3.5' }), h('circle', { cx: 10.5, cy: 5.5, r: 1 })]),
			dice: (s = 14) => svg(s, [h('rect', { x: 2.5, y: 2.5, width: 11, height: 11, rx: 2.5 }), h('circle', { cx: 5.5, cy: 5.5, r: 0.8, fill: 'currentColor' }), h('circle', { cx: 10.5, cy: 10.5, r: 0.8, fill: 'currentColor' }), h('circle', { cx: 8, cy: 8, r: 0.8, fill: 'currentColor' })]),
			spark: (s = 14) => svg(s, [h('path', { d: 'M8 2v3M8 11v3M2 8h3M11 8h3M4 4l1.8 1.8M10.2 10.2 12 12M12 4l-1.8 1.8M5.8 10.2 4 12' })]),
			chev: (s = 10, open = false) => svg(s, [h('path', { d: open ? 'M4 10l4-4 4 4' : 'M4 6l4 4 4-4' })], { strokeWidth: 1.6 }),
			search: (s = 14) => svg(s, [h('circle', { cx: 7, cy: 7, r: 4.5 }), h('path', { d: 'M10.5 10.5 14 14' })]),
			grid: (s = 14) => svg(s, [h('rect', { x: 2, y: 2, width: 5, height: 5, rx: 1 }), h('rect', { x: 9, y: 2, width: 5, height: 5, rx: 1 }), h('rect', { x: 2, y: 9, width: 5, height: 5, rx: 1 }), h('rect', { x: 9, y: 9, width: 5, height: 5, rx: 1 })]),
			feed: (s = 14) => svg(s, [h('rect', { x: 2, y: 2, width: 12, height: 5, rx: 1 }), h('rect', { x: 2, y: 9, width: 12, height: 5, rx: 1 })]),
			power: (s = 14) => svg(s, [h('path', { d: 'M8 2v6M4.6 4.2a5 5 0 1 0 6.8 0' })], { strokeWidth: 1.4 }),
			x: (s = 12) => svg(s, [h('path', { d: 'M4 4l8 8M12 4l-8 8' })], { strokeWidth: 1.5 }),
			out: (s = 12) => svg(s, [h('path', { d: 'M9.5 2.5h4v4M13.5 2.5 7.5 8.5M12 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3' })]),
		};
		const AR_BOX = { square: [12, 12], portrait: [10, 14], landscape: [15, 11], widescreen: [17, 9] };
		const ArIcon = ({ aspect }) => h('span', { className: 'sto-ar', style: { width: AR_BOX[aspect]?.[0] ?? 12, height: AR_BOX[aspect]?.[1] ?? 12 } });

		function Icon({ size = 16 }) {
			return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
				h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 3 }),
				h('path', { d: 'M3 16l5-5 4 4 3-3 6 6' }),
				h('path', { d: 'M16.5 8.5h.01' }));
		}

		// ------------------------------------------------------------------ data

		/**
		 * State and jobs, shared by the page and the sidebar row: read every 3 s
		 * while a job is active or the studio changes, 15 s otherwise, only while
		 * the tab is visible. The jobs list is read only while the page is open or
		 * a job is active (the row shows its %).
		 */
		function createFeed() {
			const listeners = new Set();
			let snap = { state: null, jobs: null, total: 0, error: '', loadedAt: 0 };
			let timer = null;
			let pageOpen = 0;
			let limit = 100;
			let busy = false;
			const emit = () => {
				for (const fn of listeners) fn(snap);
			};
			const fast = () => {
				const s = snap.state;
				if (s && (CHANGING.has(s.state) || (s.active ?? 0) > 0)) return true;
				return (snap.jobs ?? []).some((j) => ACTIVE.has(j.state));
			};
			const load = async () => {
				if (busy) return;
				busy = true;
				try {
					let state = snap.state;
					try {
						state = await call(`${API}/state`);
					} catch (error) {
						state = error.body && typeof error.body === 'object' ? { state: 'unknown', ...error.body } : { state: 'unknown', error: error.message };
					}
					let jobs = snap.jobs;
					let total = snap.total;
					let error = '';
					if (pageOpen > 0 || (state?.active ?? 0) > 0 || (jobs ?? []).some((j) => ACTIVE.has(j.state))) {
						try {
							const answer = await call(`${API}/jobs?limit=${limit}`);
							jobs = answer.jobs ?? [];
							total = answer.total ?? jobs.length;
						} catch (e) {
							error = e.message;
						}
					}
					snap = { state, jobs, total, error, loadedAt: Date.now() };
					emit();
				} finally {
					busy = false;
				}
			};
			const schedule = () => {
				clearTimeout(timer);
				timer = setTimeout(async () => {
					if (document.visibilityState === 'visible') await load();
					schedule();
				}, fast() ? FAST_MS : IDLE_MS);
			};
			const onVisible = () => {
				if (document.visibilityState === 'visible') load().then(schedule);
			};
			return {
				start() {
					document.addEventListener('visibilitychange', onVisible);
					load().then(schedule);
					return () => {
						clearTimeout(timer);
						document.removeEventListener('visibilitychange', onVisible);
					};
				},
				subscribe(fn) {
					listeners.add(fn);
					fn(snap);
					return () => listeners.delete(fn);
				},
				open() {
					pageOpen++;
					load().then(schedule);
					return () => { pageOpen--; };
				},
				refresh: () => load().then(schedule),
				more() {
					limit = Math.min(500, limit + 100);
					return load();
				},
				get snap() { return snap; },
			};
		}

		function useFeed(feed) {
			const [snap, setSnap] = useState(feed.snap);
			useEffect(() => feed.subscribe(setSnap), [feed]);
			return snap;
		}

		/** Re-render every second while something counts time. */
		function useTick(on) {
			const [, set] = useState(0);
			useEffect(() => {
				if (!on) return undefined;
				const id = setInterval(() => set((n) => n + 1), 1000);
				return () => clearInterval(id);
			}, [on]);
		}

		/** What serves on the studio's Spark, from the Sparks panel's own route (admins), when it answers. */
		function useSparkInfo(wanted) {
			const [info, setInfo] = useState(null);
			useEffect(() => {
				if (!wanted) return undefined;
				let alive = true;
				call('/api/spark-console/state').then((data) => { if (alive) setInfo(data); }).catch(() => {});
				return () => { alive = false; };
			}, [wanted]);
			return info;
		}

		// ------------------------------------------------------------------ header

		function EnginePill({ state, t }) {
			const st = state?.state ?? 'unknown';
			if (st === 'ready') return h('span', { className: 'sto-pill sto-ok' }, h('span', { className: 'sto-dot' }), t('state.ready', { node: state.node ?? 'its Spark' }));
			if (CHANGING.has(st)) return h('span', { className: 'sto-pill sto-run' }, h('span', { className: 'sto-spin' }), t(`state.${st}`));
			if (st === 'off') return h('span', { className: 'sto-pill sto-off' }, h('span', { className: 'sto-dot' }), t('state.off'));
			return h('span', { className: 'sto-pill sto-err' }, h('span', { className: 'sto-dot' }), t('state.unknown'));
		}

		function Header({ state, t, onStop, acting }) {
			const st = state?.state;
			return h('div', { className: 'sto-head' },
				h('div', null, h('h1', null, t('title')), h('div', { className: 'sto-sub' }, t('subtitle'))),
				h('div', { className: 'sto-row sto-wrap', style: { justifyContent: 'flex-end' } },
					st === 'ready' ? h('span', { className: 'sto-small sto-muted sto-idle' }, state.manual ? t('manual.note') : t('idle.note', { min: state.idleStopMin ?? 20 })) : null,
					h(EnginePill, { state, t }),
					h(FullStudio, { state, t }),
					st === 'ready' && state.controls ? h('button', { type: 'button', className: 'sto-btn sto-btn--sm', disabled: acting, onClick: onStop }, t('stop')) : null));
		}

		/** "Full studio": the whole ComfyUI in a new tab, live only while the studio is on. */
		function FullStudio({ state, t }) {
			const url = state?.comfyUrl;
			// The pair link stands alone: a deployment may hide the one-Spark ComfyUI and keep this one.
			const pair = state?.state === 'ready' && state.comfyPairUrl && state.pair?.state === 'ready'
				? h('a', { className: 'sto-btn sto-btn--sm', href: state.comfyPairUrl, target: '_blank', rel: 'noopener noreferrer', title: t('full.pair.title') }, t('full.pair'), Icons.out())
				: null;
			if (!url) return pair;
			if (state.state !== 'ready') return h('button', { type: 'button', className: 'sto-btn sto-btn--sm', disabled: true, title: t('full.off') }, t('full'), Icons.out());
			return h(React.Fragment, null, h('a', { className: 'sto-btn sto-btn--sm', href: url, target: '_blank', rel: 'noopener noreferrer', title: t('full.title') }, t('full'), Icons.out()), pair);
		}

		// ------------------------------------------------------------------ engine (off, starting, stopping)

		function OffCard({ state, spark, t, onStart, acting, drain, setDrain }) {
			const node = state.node ?? 'its Spark';
			const s = (spark?.sparks ?? []).find((x) => x.name === node);
			const slot = s?.slot ?? null;
			const nodes = slot?.nodes ?? [node];
			const answering = (spark?.sparks ?? []).filter((x) => nodes.includes(x.name)).reduce((n, x) => n + (x.engine?.running ?? 0), 0);
			const fallbackId = state.settings?.fallback_preset ?? '';
			const fallbackLabel = fallbackId ? ((spark?.presets ?? []).find((p) => p.id === fallbackId)?.label ?? state.fallback?.label ?? fallbackId) : '';
			const route = h('span', { className: 'sto-route' }, slot ? (s?.routes?.[0] ?? 'spark') : 'spark');
			const items = [];
			if (spark && s && !slot) {
				items.push(t('off.nothing', { node }));
			} else {
				items.push(slot
					? h(React.Fragment, null, t('off.stop', { model: '\u0000', nodes: nodes.join(' and '), span: nodes.length > 1 ? t('off.span') : '', route: '\u0001' }).split(/(\u0000|\u0001)/).map((part, i) => (part === '\u0000' ? h('strong', { key: i }, slot.label) : part === '\u0001' ? h(React.Fragment, { key: i }, route) : part)), answering > 0 ? t('off.answering', { n: answering }) : '', '.')
					: `${t('off.stop.unknown', { node })}.`);
				items.push(fallbackLabel ? t('off.fallback', { model: fallbackLabel }) : t('off.nofallback'));
			}
			items.push(t('off.comfy', { node }));
			items.push(slot ? t('off.back', { model: slot.label, min: state.idleStopMin ?? 20 }) : t('off.back.generic', { min: state.idleStopMin ?? 20 }));
			return h('div', { className: 'sto-card sto-engine sto-section', 'data-testid': 'studio-off' },
				h('div', null,
					h('div', { className: 'sto-engine-title' }, Icons.power(), h('span', null, t('off.title'))),
					h('div', { className: 'sto-small sto-muted', style: { marginTop: 2 } }, state.controls ? t('off.sub') : t('off.readonly')),
					h('ul', { className: 'sto-list' }, items.map((item, i) => h('li', { key: i }, h('b', null, i + 1), h('span', null, item)))),
					state.error ? h('div', { className: 'sto-small sto-err', style: { marginTop: 4 } }, t('off.error', { error: state.error })) : null),
				h('div', { className: 'sto-engine-side' },
					state.controls ? h('button', { type: 'button', className: 'sto-btn sto-btn--primary sto-btn--lg', disabled: acting, onClick: onStart }, t('start')) : null,
					state.controls ? h('label', { className: 'sto-check' }, h('input', { type: 'checkbox', checked: drain, onChange: (e) => setDrain(e.target.checked) }), answering > 0 ? t('drain.n', { n: answering }) : t('drain')) : null,
					state.lastUsed ? h('span', { className: 'sto-small sto-muted' }, t('off.last', { ago: ago(state.lastUsed, t) })) : null));
		}

		function StartingCard({ state, t }) {
			useTick(true);
			const node = state.node ?? 'its Spark';
			const elapsed = state.since ? Date.now() / 1000 - state.since : 0;
			const llm = state.prev?.map((p) => p.label).filter(Boolean).join(', ') || 'The LLM';
			const parts = [];
			const steps = [];
			if (state.plan === 'stopped' || state.plan === 'fallback') { parts.push(t('starting.llm.stopped', { model: llm })); steps.push('d'); }
			else if (state.plan === 'moved_route') { parts.push(t('starting.llm.moved', { model: llm })); steps.push('d'); }
			else if (state.plan === 'none') { parts.push(t('starting.llm.none')); steps.push('d'); }
			else steps.push('r');
			if (state.fallback) {
				const ready = state.fallback.state === 'ready';
				parts.push(t('starting.fallback', { model: state.fallback.label, state: t(ready ? 'starting.fallback.ready' : 'starting.fallback.waiting'), node: state.fallback.node ?? '' }));
				steps.push(ready ? 'd' : steps[0] === 'd' ? 'r' : '');
			}
			parts.push(t('starting.comfy'));
			steps.push(steps.includes('r') ? '' : 'r');
			return h('div', { className: 'sto-card sto-section', style: { padding: '12px 16px' }, 'data-testid': 'studio-starting' },
				h('div', { className: 'sto-row' },
					h('span', { className: 'sto-spin sto-run' }),
					h('span', { className: 'sto-t sto-grow', style: { fontSize: 14 } }, t('starting.title', { node })),
					h('span', { className: 'sto-small sto-muted', style: { fontVariantNumeric: 'tabular-nums' } }, t('starting.elapsed', { elapsed: clock(elapsed), eta: clock(START_ESTIMATE_S) }))),
				h('div', { className: 'sto-steps' }, steps.map((c, i) => h('i', { key: i, className: c }))),
				h('div', { className: 'sto-st', style: { whiteSpace: 'normal' } }, parts.join(' · ')),
				state.why ? h('div', { className: 'sto-small sto-muted', style: { marginTop: 2 } }, state.why) : null);
		}

		function StoppingCard({ state, t }) {
			const models = (state.prev ?? []).map((p) => p.label).filter(Boolean).join(', ');
			return h('div', { className: 'sto-card sto-section', style: { padding: '12px 16px' } },
				h('div', { className: 'sto-row' }, h('span', { className: 'sto-spin sto-run' }), h('span', { className: 'sto-grow' }, models ? t('stopping.title', { models }) : t('stopping.generic'))),
				h('div', { className: 'sto-bar sto-bar--indet', style: { marginTop: 8 } }, h('i')));
		}

		function Engine(props) {
			const st = props.state?.state;
			if (st === 'off') return h(OffCard, props);
			if (st === 'starting') return h(StartingCard, props);
			if (st === 'stopping' || st === 'restoring') return h(StoppingCard, props);
			if (st === 'unknown') return h('div', { className: 'sto-banner sto-section' }, props.t('error.load', { error: props.state?.error || 'no answer' }));
			return null;
		}

		// ------------------------------------------------------------------ composer

		function blankForm(presets, base) {
			const p = presets.find((x) => x.id === base) ?? presets.find((x) => !isFromImage(x)) ?? presets[0];
			return {
				base: p?.id ?? '',
				prompt: '',
				negative: '',
				aspect: p?.defaults?.aspect ?? 'square',
				quality: p?.defaults?.quality ?? 'normal',
				seconds: p?.defaults?.seconds ?? null,
				seed: '',
				steps: '',
				rewrite: p?.defaults?.rewrite ?? 'auto',
				image: null,
			};
		}

		/** Keep the knobs the preset has, fill the rest from its defaults. */
		function fitForm(presets, form) {
			const p = effective(presets, form.base, Boolean(form.image));
			if (!p) return form;
			const next = { ...form };
			if (p.knobs.aspect && !p.knobs.aspect.includes(next.aspect)) next.aspect = p.defaults.aspect;
			if (p.knobs.quality && !p.knobs.quality.includes(next.quality)) next.quality = p.defaults.quality;
			if (p.knobs.seconds) {
				const { min, max } = p.knobs.seconds;
				if (typeof next.seconds !== 'number' || next.seconds < min || next.seconds > max) next.seconds = p.knobs.seconds.default ?? p.defaults.seconds;
			}
			return next;
		}

		/** Tabs by what to make, then one card per model of that tab. */
		function ModelPicker({ presets, p, form, set, state, t }) {
			const tab = tabOf(p);
			const tabs = TABS.filter((k) => presets.some((x) => tabOf(x) === k));
			const pairReady = state?.pair?.state === 'ready';
			const pick = (k) => {
				if (k === tab) return;
				// The same engine in the other tab when there is one, else the tab's first model.
				const sameEngine = presets.find((x) => tabOf(x) === k && x.engine === p.engine);
				const first = sameEngine ?? presets.find((x) => tabOf(x) === k);
				// A tab that starts from words drops the start image: with it, the "from an image" sibling would run.
				if (first) set({ base: first.id, ...((k === 'image' || k === 'video') && form.image ? { image: null } : {}) });
			};
			const cards = presets.filter((x) => tabOf(x) === tab);
			return h(React.Fragment, null,
				h('div', { className: 'sto-tabs', role: 'tablist', 'aria-label': 'What to make' }, tabs.map((k) => h('button', { key: k, type: 'button', role: 'tab', 'aria-selected': k === tab, onClick: () => pick(k) }, t(`make.${k}`)))),
				h('div', { className: 'sto-label' }, t('model')),
				h('div', { className: 'sto-mcards', role: 'group', 'aria-label': t('model') }, cards.map((c) => {
					const on = c.id === p.id;
					const est = estimateFor(on ? p : c, form);
					return h('button', { key: c.id, type: 'button', className: 'sto-mc', 'aria-pressed': on, 'data-preset': c.id, title: c.description ?? '', onClick: () => set({ base: c.id }) },
						h('b', null, c.engine),
						h('small', null, c.label),
						h('span', { className: 'sto-mfoot' },
							c.pair && pairReady ? h('span', { className: 'sto-badge sto-badge--pair', title: t('model.pair.title') }, t('model.pair')) : null,
							c.uncensored ? h('span', { className: 'sto-badge sto-badge--unc' }, t('model.uncensored')) : null,
							est ? h('span', null, `~${about(est)}`) : null));
				})));
		}

		/** Which model Improve prompt asks, and when the in-graph rewriter runs. */
		function PromptHelp({ p, form, set, t, promptModels, promptModel, setPromptModel, helperIdleMin, helperStatus }) {
			const rewriter = p.knobs.enhance;
			if (promptModels.length < 2 && !rewriter) return null;
			const sparks = promptModel === 'spark' || (!promptModel && promptModels[0]?.id === 'spark');
			const helper = promptModels.find((m) => m.id === promptModel && m.helper);
			return h(React.Fragment, null,
				h('div', { className: 'sto-label' }, t('help')),
				h('div', { className: 'sto-help' },
					promptModels.length > 1 ? h('label', { className: 'sto-dd' }, t('help.improve'),
						h('select', { value: promptModel ?? promptModels[0].id, onChange: (e) => setPromptModel(e.target.value) }, promptModels.map((m) => h('option', { key: m.id, value: m.id }, m.label)))) : null,
					rewriter ? h('label', { className: 'sto-dd' }, t('help.rewrite'),
						h('select', { value: form.rewrite ?? 'auto', onChange: (e) => set({ rewrite: e.target.value }) }, ['auto', 'on', 'off'].map((r) => h('option', { key: r, value: r }, t(`rewrite.${r}`))))) : null,
					helperStatus ? h('span', { className: 'sto-note', role: 'status' }, helperStatus) : null,
					h('span', { className: 'sto-note' }, `${helper ? t('help.helper', { min: helperIdleMin ?? 15 }) : ''}${rewriter ? ` ${t('help.note')}` : ''}${sparks && promptModels.length > 1 ? ` ${t('help.sparks')}` : ''}`.trim())));
		}

		function Composer({ presets, form, setForm, state, t, onSubmit, sending, onUpload, uploading, onImprove, improving, canUndo, onUndo, promptModels = [], promptModel, setPromptModel, onDescribe, describing, helperLoading, helperStatus }) {
			const fileRef = useRef(null);
			const [more, setMore] = useState(false);
			const [drag, setDrag] = useState(false);
			const p = effective(presets, form.base, Boolean(form.image));
			const imageUsed = Boolean(p?.knobs?.image);
			const set = (patch) => setForm((f) => fitForm(presets, { ...f, ...patch }));
			const st = state?.state ?? 'unknown';
			const off = st === 'off' || st === 'unknown';
			const canStart = off && state?.controls;
			const est = estimateFor(p, form);
			const needImage = p?.needsImage && !form.image;
			const label = sending ? t('generate.busy') : canStart ? t('generate.start') : off ? t('generate.queue') : t('generate');
			const pickFile = (files) => {
				const file = [...(files ?? [])].find((f) => /^image\/(png|jpeg|webp)$/.test(f.type));
				if (file) onUpload(file);
			};
			if (!p) return null;
			return h('div', {
				className: `sto-card sto-comp${drag ? ' sto-comp--drag' : ''}`,
				onDragOver: (e) => { if ([...(e.dataTransfer?.types ?? [])].includes('Files')) { e.preventDefault(); setDrag(true); } },
				onDragLeave: () => setDrag(false),
				onDrop: (e) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); setDrag(false); pickFile(e.dataTransfer.files); } },
			},
				h('div', { className: 'sto-text' },
					h('textarea', {
						'aria-label': 'Prompt',
						rows: 2,
						value: form.prompt,
						placeholder: p.needsImage && p.kind === 'image' ? t('prompt.placeholder.edit') : t('prompt.placeholder'),
						onChange: (e) => { set({ prompt: e.target.value }); e.target.style.height = 'auto'; e.target.style.height = `${Math.min(240, e.target.scrollHeight)}px`; },
						onKeyDown: (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onSubmit(); } },
						onPaste: (e) => { const files = e.clipboardData?.files; if (files?.length) { e.preventDefault(); pickFile(files); } },
					}),
					form.image
						? h('div', { className: `sto-slot sto-slot--set${imageUsed ? '' : ' sto-slot--unused'}`, title: form.image.name ?? '' },
							h('img', { src: form.image.url, alt: '' }),
							h('span', null, h('b', null, t('image.slot')), h('br'), imageUsed ? (form.image.name ?? '') : t('image.unused', { preset: p.label })),
							h('button', { type: 'button', className: 'sto-iconbtn', style: { position: 'absolute', top: 2, right: 2, width: 20, height: 20 }, 'aria-label': t('image.remove'), onClick: () => set({ image: null }) }, Icons.x(10)))
						: h('button', { type: 'button', className: 'sto-slot', onClick: () => fileRef.current?.click(), disabled: uploading },
							Icons.img(),
							h('span', null, h('b', null, uploading ? t('image.uploading') : t('image.slot')), h('br'), t('image.slot.sub'))),
					h('input', { ref: fileRef, className: 'sto-hidden-input', type: 'file', accept: 'image/png,image/jpeg,image/webp', onChange: (e) => { pickFile(e.target.files); e.target.value = ''; } })),
				h(ModelPicker, { presets, p, form, set, state, t }),
				h(PromptHelp, { p, form, set, t, promptModels, promptModel, setPromptModel, helperIdleMin: state?.settings?.prompt_idle_min, helperStatus }),
				h('div', { className: 'sto-knobs' },
					p.knobs.aspect ? h('div', { className: 'sto-knob' }, h('div', { className: 'sto-seg', role: 'group', 'aria-label': 'Aspect' }, p.knobs.aspect.map((a) => h('button', { key: a, type: 'button', 'aria-pressed': form.aspect === a, title: t(`aspect.${a}`), onClick: () => set({ aspect: a }) }, h(ArIcon, { aspect: a }), h('span', { className: 'sto-arlabel' }, t(`aspect.${a}`)))))) : null,
					p.knobs.seconds ? h('div', { className: 'sto-knob' },
						h('label', { htmlFor: 'sto-len' }, t('length')),
						h('input', { id: 'sto-len', className: 'sto-range', type: 'range', min: p.knobs.seconds.min, max: p.knobs.seconds.max, step: 1, value: form.seconds ?? p.knobs.seconds.default, onChange: (e) => set({ seconds: Number(e.target.value) }) }),
						h('span', { className: 'sto-small', style: { fontVariantNumeric: 'tabular-nums', minWidth: 28 } }, `${form.seconds} s`)) : null,
					p.knobs.quality ? h('div', { className: 'sto-knob sto-knob-wide' }, h('div', { className: 'sto-seg', role: 'group', 'aria-label': 'Quality' }, p.knobs.quality.map((q) => h('button', { key: q, type: 'button', 'aria-pressed': form.quality === q, onClick: () => set({ quality: q }) }, t(`quality.${q}`))))) : null,
					h('div', { className: 'sto-knob sto-knob-wide' }, h('span', { className: 'sto-seed', title: t('seed.title') },
						h('input', { 'aria-label': 'Seed', inputMode: 'numeric', placeholder: t('seed'), value: form.seed, onChange: (e) => set({ seed: e.target.value.replace(/\D/g, '').slice(0, 15) }) }),
						h('button', { type: 'button', className: 'sto-iconbtn', title: t('seed.random'), 'aria-label': t('seed.random'), onClick: () => set({ seed: '' }) }, Icons.dice()))),
					h('button', { type: 'button', className: 'sto-btn sto-btn--sm', title: t('improve.title'), disabled: improving || describing || !form.prompt.trim() || needImage, onClick: onImprove }, Icons.spark(12), improving ? (helperLoading ? t('improve.loading') : t('improve.busy')) : t('improve')),
					form.image && onDescribe && promptModels.some((m) => m.helper && m.vision) ? h('button', { type: 'button', className: 'sto-btn sto-btn--sm', title: t('describe.title'), disabled: improving || describing, onClick: onDescribe }, Icons.img(12), describing ? (helperLoading ? t('improve.loading') : t('describe.busy')) : t('describe')) : null,
					canUndo && !improving && !describing ? h('button', { type: 'button', className: 'sto-btn sto-btn--quiet sto-btn--sm', onClick: onUndo }, t('improve.undo')) : null,
					h('button', { type: 'button', className: 'sto-btn sto-btn--quiet sto-btn--sm', 'aria-expanded': more, onClick: () => setMore(!more) }, t('more'), Icons.chev(10, more)),
					h('span', { className: 'sto-grow' }),
					h('span', { className: 'sto-small sto-muted sto-est' }, est && !off ? t('about', { time: about(est) }) : ''),
					h('button', { type: 'button', className: 'sto-btn sto-btn--primary sto-btn--lg', disabled: sending || uploading || !form.prompt.trim() || needImage, title: needImage ? t('image.needed', { preset: p.label }) : '', onClick: onSubmit }, label)),
				more ? h('div', { className: 'sto-moreblock' },
					h('div', { className: 'sto-row sto-wrap sto-phone-only', style: { gap: 12 } },
						p.knobs.quality ? h('div', { className: 'sto-seg', role: 'group', 'aria-label': 'Quality' }, p.knobs.quality.map((q) => h('button', { key: q, type: 'button', 'aria-pressed': form.quality === q, onClick: () => set({ quality: q }) }, t(`quality.${q}`)))) : null,
						h('span', { className: 'sto-seed', title: t('seed.title') }, h('input', { 'aria-label': 'Seed', inputMode: 'numeric', placeholder: t('seed'), value: form.seed, onChange: (e) => set({ seed: e.target.value.replace(/\D/g, '').slice(0, 15) }) }))),
					h('div', { className: 'sto-row sto-wrap', style: { gap: 12 } },
						p.knobs.steps ? h('label', { className: 'sto-row sto-small sto-muted' }, t('steps'), h('input', { className: 'sto-field', style: { width: 80 }, inputMode: 'numeric', placeholder: t('steps.auto'), value: form.steps, onChange: (e) => set({ steps: e.target.value.replace(/\D/g, '').slice(0, 3) }) }), h('span', null, `${p.knobs.steps.min} to ${p.knobs.steps.max}`)) : null,
						null),
					p.knobs.negative ? h('textarea', { 'aria-label': t('negative'), placeholder: `${t('negative')}: ${t('negative.placeholder')}`, value: form.negative, onChange: (e) => set({ negative: e.target.value }) }) : null,
					h('div', { className: 'sto-small sto-muted' }, `${p.label} · ${p.engine}${p.description ? ` · ${p.description}` : ''}`)) : null);
		}

		// ------------------------------------------------------------------ queue

		function JobRow({ job, presets, t, onCancel, onRetry, onClear }) {
			const active = ACTIVE.has(job.state);
			const running = job.state === 'running' || job.state === 'downloading';
			const elapsed = job.startedAt ? (Date.now() - job.startedAt) / 1000 : 0;
			const p = job.params ?? {};
			const out = firstOutput(job);
			const facts = [job.label ?? labelOf(presets, job.preset), engineOf(presets, job.preset), p.aspect ? t(`aspect.${p.aspect}`) : null, p.seconds ? `${p.seconds} s` : null, job.source === 'agent' ? t('job.agent') : null, job.pair ? t('job.pair') : null].filter(Boolean);
			if (running) facts.push(t('job.elapsed', { elapsed: clock(elapsed), eta: clock(job.estimateS ?? 60) }));
			else if (active && job.estimateS) facts.push(t('about', { time: about(job.estimateS) }));
			let stateText;
			let stateClass = 'sto-muted';
			if (job.state === 'running') { stateText = t('job.running', { pct: jobPct(job) }); stateClass = 'sto-run'; }
			else if (job.state === 'queued') stateText = job.queuePosition > 0 ? t('job.queued.n', { n: job.queuePosition }) : t('job.queued');
			else if (job.state === 'waiting_for_studio' || job.state === 'starting_studio') { stateText = t(`job.${job.state}`); stateClass = 'sto-warn'; }
			else if (job.state === 'failed') { stateText = t('job.failed'); stateClass = 'sto-err'; }
			else if (job.state === 'done') { stateText = t('job.done'); stateClass = 'sto-ok'; }
			else { stateText = t(`job.${job.state}`); if (active) stateClass = 'sto-run'; }
			const thumb = job.input?.url ?? (out?.kind === 'image' ? out.url : null);
			return h('div', { className: 'sto-qrow', 'data-job': job.id, 'data-state': job.state },
				h('div', { className: 'sto-qthumb', style: { position: 'relative' } },
					thumb ? h('img', { src: thumb, alt: '', loading: 'lazy' }) : (job.kind === 'video' ? Icons.play() : Icons.img()),
					thumb && running ? h('div', { className: 'sto-veil' }) : null),
				h('div', { className: 'sto-grow sto-qmain' },
					h('div', { className: 'sto-t', title: p.prompt }, p.prompt),
					h('div', { className: 'sto-st' }, facts.join(' · ')),
					job.error ? h('div', { className: 'sto-notice sto-err' }, job.error) : null,
					job.notice ? h('div', { className: 'sto-notice' }, job.notice) : null,
					running ? h('div', { className: 'sto-bar', style: { marginTop: 6 } }, h('i', { style: { width: `${jobPct(job)}%` } }))
						: job.state === 'uploading' || job.state === 'starting_studio' ? h('div', { className: 'sto-bar sto-bar--indet', style: { marginTop: 6 } }, h('i')) : null),
				h('div', { className: 'sto-row sto-qacts' },
					h('span', { className: `sto-state ${stateClass}` }, stateText),
					active ? h('button', { type: 'button', className: 'sto-btn sto-btn--sm sto-btn--danger', onClick: () => onCancel(job) }, t('cancel')) : null,
					!active && job.state !== 'done' ? h('button', { type: 'button', className: 'sto-btn sto-btn--sm', onClick: () => onRetry(job) }, t('retry')) : null,
					!active ? h('button', { type: 'button', className: 'sto-btn sto-btn--sm sto-btn--quiet', onClick: () => onClear(job) }, t('clear')) : null));
		}

		function Queue({ jobs, presets, t, cleared, onCancel, onRetry, onClear, onClearAll }) {
			const active = jobs.filter((j) => ACTIVE.has(j.state));
			const ended = jobs.filter((j) => (j.state === 'failed' || j.state === 'cancelled') && !cleared.has(j.id)).slice(0, 5);
			useTick(active.length > 0);
			if (active.length === 0 && ended.length === 0) return null;
			const running = active.filter((j) => ['running', 'downloading', 'uploading'].includes(j.state)).length;
			// Oldest first: the order they run in.
			const rows = [...active].reverse().concat(ended);
			return h('div', { 'data-testid': 'studio-queue' },
				h('div', { className: 'sto-qhead' },
					h('span', { className: 'sto-h2' }, `${t('queue')} · ${t('queue.count', { running, waiting: active.length - running })}`),
					h('span', { className: 'sto-grow' }),
					ended.length ? h('button', { type: 'button', className: 'sto-btn sto-btn--quiet sto-btn--sm', onClick: () => onClearAll(ended) }, t('queue.clear')) : null),
				h('div', { className: 'sto-card sto-queue' }, rows.map((job) => h(JobRow, { key: job.id, job, presets, t, onCancel, onRetry, onClear }))));
		}

		// ------------------------------------------------------------------ gallery

		/** One gallery entry: an output (or an input) with the job it came from. */
		function entries(jobs) {
			const list = [];
			const inputs = new Map();
			for (const job of jobs) {
				if (job.state === 'done') for (const o of job.outputs ?? []) if (o.kind === 'image' || o.kind === 'video') list.push({ key: o.id, job, file: o, kind: o.kind });
				if (job.input && !inputs.has(job.input.id)) inputs.set(job.input.id, { key: `in-${job.input.id}`, job, file: { id: job.input.id, url: job.input.url, kind: 'image', name: 'input' }, kind: 'input' });
			}
			return { outputs: list, inputs: [...inputs.values()] };
		}

		function Media({ entry, controls = false, autoPlay = false }) {
			const { file } = entry;
			if (file.kind === 'video') {
				return h('video', { src: file.url, preload: 'metadata', muted: !controls, controls, autoPlay, playsInline: true, loop: !controls, onMouseEnter: controls ? undefined : (e) => e.target.play().catch(() => {}), onMouseLeave: controls ? undefined : (e) => { e.target.pause(); } });
			}
			return h('img', { src: file.url, alt: entry.job.params?.prompt ?? '', loading: 'lazy' });
		}

		function Actions({ entry, t, act, light = false }) {
			const isImage = entry.file.kind === 'image';
			const cls = light ? 'sto-fact' : 'sto-ibtn';
			const label = (text, icon) => (light ? [icon, text] : [icon]);
			const stop = (fn) => (e) => { e.stopPropagation(); e.preventDefault(); fn(); };
						return h(React.Fragment, null,
				h('a', { className: cls, href: entry.file.url, download: entry.file.name ?? '', title: t('act.download'), 'aria-label': t('act.download'), onClick: (e) => e.stopPropagation()}, ...label(t('act.download'), Icons.dl())),
				entry.kind !== 'input' ? h('button', { type: 'button', className: cls, title: t('act.reuse'), 'aria-label': t('act.reuse'), onClick: stop(() => act.reuse(entry.job)) }, ...label(light ? 'Reuse' : t('act.reuse'), Icons.reuse())) : null,
				isImage ? h('button', { type: 'button', className: cls, title: t('act.edit'), 'aria-label': t('act.edit'), onClick: stop(() => act.useAsInput(entry, /uncensored/.test(entry.job?.preset ?? '') ? 'image_edit_uncensored' : 'image_edit')) }, ...label('Edit', Icons.edit())) : null,
				isImage ? h('button', { type: 'button', className: cls, title: t('act.animate'), 'aria-label': t('act.animate'), onClick: stop(() => act.useAsInput(entry, 'video_fast')) }, ...label('Animate', Icons.anim())) : null,
				entry.kind !== 'input' ? h('button', { type: 'button', className: `${cls}${light ? '' : ' sto-ibtn--danger'}`, title: t('act.delete'), 'aria-label': t('act.delete'), onClick: stop(() => act.remove(entry.job)) }, ...label(light ? '' : t('act.delete'), Icons.del())) : null);
		}

		function Tile({ entry, t, act, presets }) {
			const job = entry.job;
			const p = job.params ?? {};
			const facts = [labelOf(presets, job.preset, job.label), p.seed !== undefined ? t('meta.seed', { seed: p.seed }) : null, job.durationMs ? took(job.durationMs) : null].filter(Boolean).join(' · ');
			return h('div', { className: 'sto-tile', role: 'button', tabIndex: 0, 'aria-label': p.prompt, onClick: () => act.open(entry), onKeyDown: (e) => { if (e.key === 'Enter') act.open(entry); }, 'data-entry': entry.key },
				h(Media, { entry }),
				entry.file.kind === 'video' ? h(React.Fragment, null, h('span', { className: 'sto-play' }, Icons.play()), h('span', { className: 'sto-vbadge' }, Icons.play(10), p.seconds ? `0:${String(p.seconds).padStart(2, '0')}` : 'video', job.outputs?.some((o) => o.kind === 'audio') || presets.find((x) => x.id === job.preset)?.sound ? Icons.sound() : null)) : null,
				h('div', { className: 'sto-hover' },
					h('div', { className: 'sto-acts' }, h(Actions, { entry, t, act })),
					h('div', null, h('p', null, p.prompt), entry.kind === 'input' ? null : h('span', { className: 'sto-tagw' }, facts))));
		}

		function RunningTile({ job, t }) {
			const src = job.input?.url;
			return h('div', { className: 'sto-tile', style: { cursor: 'default' } },
				src ? h('img', { src, alt: '' }) : null,
				h('div', { className: 'sto-veil' }),
				h('div', { className: 'sto-runtile' },
					h('b', { className: 'sto-run' }, `${jobPct(job)} %`),
					h('span', { className: 'sto-small sto-muted' }, t('job.elapsed', { elapsed: clock(job.startedAt ? (Date.now() - job.startedAt) / 1000 : 0), eta: clock(job.estimateS ?? 60) })),
					h('span', { className: 'sto-small sto-muted', style: { maxWidth: '90%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, job.params?.prompt)));
		}

		function FeedItem({ group, t, act, presets }) {
			const job = group[0].job;
			const p = job.params ?? {};
			const tags = [labelOf(presets, job.preset, job.label), p.aspect ? t(`aspect.${p.aspect}`) : null, p.seconds ? `${p.seconds} s` : null, job.input ? t('image.slot') : null].filter(Boolean);
			const done = job.finishedAt ? ago(job.finishedAt / 1000, t) : '';
			return h('div', { 'data-feed': job.id },
				h('div', { className: 'sto-you' }, h('div', { className: 'sto-bub' }, p.prompt, h('div', { className: 'sto-tags' }, tags.map((x, i) => h('span', { key: i, className: 'sto-tag' }, x))))),
				h('div', { className: 'sto-res' },
					h('div', { className: 'sto-fmedia' }, group.map((entry) => h('div', { key: entry.key, className: 'sto-tile', role: 'button', tabIndex: 0, 'aria-label': p.prompt, onClick: () => act.open(entry) }, h(Media, { entry }), entry.file.kind === 'video' ? h('span', { className: 'sto-play' }, Icons.play()) : null))),
					h('div', { className: 'sto-meta' },
						h('span', null, [engineOf(presets, job.preset), job.durationMs ? took(job.durationMs) : null, p.seed !== undefined ? t('meta.seed', { seed: p.seed }) : null, done].filter(Boolean).join(' · ')),
						h('span', { className: 'sto-facts' }, h(Actions, { entry: group[0], t, act, light: true }))),
					job.enhancedPrompt ? h('div', { className: 'sto-small sto-muted' }, t('meta.enhanced', { text: job.enhancedPrompt })) : null));
		}

		/** The test set (bench.js): runs side by side, Before and After per known prompt. */
		function Bench({ t }) {
			const [data, setData] = useState(null);
			const [pick, setPick] = useState(null);
			const [error, setError] = useState('');
			const load = useCallback(() => call(`${API}/bench`).then((d) => { setData(d); setError(''); }).catch((e) => setError(e.message)), []);
			useEffect(() => { load(); }, [load]);
			useEffect(() => {
				if (!data?.running) return undefined;
				const timer = setInterval(load, 10_000);
				return () => clearInterval(timer);
			}, [data?.running, load]);
			const start = async () => {
				try {
					await call(`${API}/bench`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
					setError(t('bench.started'));
					load();
				} catch (e) {
					setError(e.message);
				}
			};
			const runs = data?.runs ?? [];
			const run = runs.find((r) => r.run === pick) ?? runs[0];
			const media = (r, out) => {
				const src = `${API}/bench/file?run=${encodeURIComponent(r.run)}&id=${encodeURIComponent(out.id)}`;
				return out.kind === 'video'
					? h('video', { key: out.id, src, controls: true, loop: true, muted: true, playsInline: true, preload: 'metadata', style: { width: '100%', borderRadius: 10, background: '#000' } })
					: h('a', { key: out.id, href: src, target: '_blank', rel: 'noreferrer' }, h('img', { src, alt: '', loading: 'lazy', style: { width: '100%', borderRadius: 10, display: 'block' } }));
			};
			const cell = (r, c, name) => {
				const v = c.variants?.[name];
				if (!v) return h('div', { className: 'sto-small sto-muted' }, '');
				return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 } },
					h('div', { className: 'sto-small', style: { fontWeight: 600 } }, `${t(`bench.${name}`)}${v.durationMs ? ` · ${Math.round(v.durationMs / 1000)} s` : ''}`),
					(v.outputs ?? []).filter((o) => o.kind === 'image' || o.kind === 'video').slice(0, 1).map((o) => media(r, o)),
					h('ul', { className: 'sto-small', style: { margin: 0, paddingLeft: 16 } }, (v.checks ?? []).map((x, i) => h('li', { key: i, style: { color: x.ok ? 'var(--dsw-alias-label-secondary)' : 'var(--dsw-alias-state-danger-primary, #d33)' } }, `${x.ok ? '✓' : '✗'} ${x.name}${x.detail ? ` (${x.detail})` : ''}`))),
					h('details', { className: 'sto-small sto-muted' }, h('summary', null, t('bench.prompt')), h('p', { style: { margin: '4px 0', whiteSpace: 'pre-wrap' } }, v.prompt), v.enhancedPrompt ? h('p', { style: { margin: '4px 0', whiteSpace: 'pre-wrap' } }, t('meta.enhanced', { text: v.enhancedPrompt })) : null));
			};
			const score = (r) => {
				const all = r.cases.flatMap((c) => Object.values(c.variants ?? {}));
				return { total: all.length, pass: all.filter((v) => v.checks?.length && v.checks.every((x) => x.ok)).length };
			};
			return h('div', { 'data-testid': 'studio-bench', style: { display: 'flex', flexDirection: 'column', gap: 14 } },
				h('p', { className: 'sto-small sto-muted', style: { margin: 0 } }, t('bench.intro')),
				h('div', { className: 'sto-row sto-wrap', style: { gap: 10 } },
					h('button', { type: 'button', className: 'sto-btn sto-btn--primary', disabled: !data || data.running, onClick: start }, data?.running ? t('bench.running') : t('bench.run')),
					runs.length > 1 ? h('select', { className: 'sto-field', 'aria-label': 'Run', value: run?.run ?? '', onChange: (e) => setPick(e.target.value) }, runs.map((r) => h('option', { key: r.run, value: r.run }, r.run))) : null,
					run ? h('span', { className: 'sto-small sto-muted' }, t('bench.when', { run: run.run, ...score(run) })) : null,
					error ? h('span', { className: 'sto-small' }, error) : null),
				!run ? h('div', { className: 'sto-empty' }, t('bench.none')) : run.cases.map((c) => h('div', { key: c.id, className: 'sto-card', style: { padding: 12 } },
					h('div', { style: { fontWeight: 600 } }, c.title),
					h('div', { className: 'sto-small sto-muted', style: { marginBottom: 8 } }, `"${c.idea}" · ${c.engine} · seed ${c.seed}${c.from ? ` · ${t('bench.from', { case: c.from })}` : ''}`),
					h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 } }, (run.variants ?? ['before', 'after']).map((name) => h('div', { key: name }, cell(run, c, name)))))));
		}

		function Gallery({ jobs, total, presets, t, act, onMore }) {
			const [tab, setTab] = useState('all');
			const [query, setQuery] = useState('');
			const [view, setView] = useState(() => store.get(VIEW_KEY, 'grid'));
			const all = useMemo(() => entries(jobs), [jobs]);
			const running = jobs.filter((j) => j.state === 'running' || j.state === 'downloading');
			const q = query.trim().toLowerCase();
			const match = (e) => q === '' || (e.job.params?.prompt ?? '').toLowerCase().includes(q) || (e.job.label ?? '').toLowerCase().includes(q);
			const counts = { all: all.outputs.length, image: all.outputs.filter((e) => e.kind === 'image').length, video: all.outputs.filter((e) => e.kind === 'video').length, input: all.inputs.length };
			const shown = (tab === 'input' ? all.inputs : all.outputs.filter((e) => tab === 'all' || e.kind === tab)).filter(match);
			const pick = (v) => { setView(v); store.set(VIEW_KEY, v); };
			let body;
			if (tab === 'bench') body = h(Bench, { t });
			else if (shown.length === 0 && running.length === 0) body = h('div', { className: 'sto-empty' }, all.outputs.length === 0 && tab !== 'input' ? t('gallery.empty') : t('gallery.nomatch'));
			else if (view === 'feed' && tab !== 'input') {
				const groups = [];
				for (const e of shown) {
					const last = groups[groups.length - 1];
					if (last && last[0].job.id === e.job.id) last.push(e);
					else groups.push([e]);
				}
				body = h('div', { className: 'sto-feed' }, groups.map((g) => h(FeedItem, { key: g[0].job.id, group: g, t, act, presets })));
			} else {
				body = h('div', { className: 'sto-grid' },
					tab === 'all' || tab === running[0]?.kind ? running.filter(() => q === '').map((job) => h(RunningTile, { key: `run-${job.id}`, job, t })) : null,
					shown.map((entry) => h(Tile, { key: entry.key, entry, t, act, presets })));
			}
			return h('div', { 'data-testid': 'studio-gallery' },
				h('div', { className: 'sto-ghead' },
					h('div', { className: 'sto-tabs', role: 'tablist' }, ['all', 'image', 'video', 'input', 'bench'].map((k) => h('button', { key: k, type: 'button', role: 'tab', className: 'sto-tab', 'aria-selected': tab === k, onClick: () => setTab(k) }, t(`tab.${k}`, { n: counts[k] })))),
					h('label', { className: 'sto-field sto-search' }, Icons.search(), h('input', { placeholder: t('search'), value: query, onChange: (e) => setQuery(e.target.value), 'aria-label': t('search') })),
					h('div', { className: 'sto-seg', role: 'group', 'aria-label': 'View', style: { marginBottom: 8 } },
						h('button', { type: 'button', 'aria-pressed': view === 'grid', title: t('view.grid'), 'aria-label': t('view.grid'), onClick: () => pick('grid') }, Icons.grid()),
						h('button', { type: 'button', 'aria-pressed': view === 'feed', title: t('view.feed'), 'aria-label': t('view.feed'), onClick: () => pick('feed') }, Icons.feed()))),
				body,
				total > jobs.length ? h('div', { style: { textAlign: 'center', marginTop: 16 } }, h('button', { type: 'button', className: 'sto-btn', onClick: onMore }, t('gallery.more'))) : null);
		}

		function Lightbox({ entry, t, act, onClose }) {
			useEffect(() => {
				const onKey = (e) => { if (e.key === 'Escape') onClose(); };
				document.addEventListener('keydown', onKey);
				return () => document.removeEventListener('keydown', onKey);
			}, [onClose]);
			const p = entry.job.params ?? {};
			return h('div', { className: 'sto-lightbox', role: 'dialog', 'aria-label': p.prompt, onClick: (e) => { if (e.target === e.currentTarget) onClose(); } },
				h(Media, { entry, controls: true, autoPlay: entry.file.kind === 'video' }),
				h('div', { className: 'sto-lbbar' },
					h('span', { className: 'sto-grow', style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, p.prompt),
					h(Actions, { entry, t, act: { ...act, reuse: (j) => { onClose(); act.reuse(j); }, useAsInput: (e, k) => { onClose(); act.useAsInput(e, k); }, remove: (j) => { onClose(); act.remove(j); } }, light: true }),
					h('button', { type: 'button', className: 'sto-fact', onClick: onClose }, Icons.x(), t('act.close'))));
		}

		// ------------------------------------------------------------------ page

		function StudioPage({ t, feed }) {
			const snap = useFeed(feed);
			useEffect(() => feed.open(), [feed]);
			const [presets, setPresets] = useState([]);
			const [promptModels, setPromptModels] = useState([]);
			const [promptModel, setPromptModelState] = useState(() => store.get(PROMPT_MODEL_KEY, null));
			const setPromptModel = (id) => { setPromptModelState(id); store.set(PROMPT_MODEL_KEY, id); };
			const [form, setForm] = useState(null);
			const [sending, setSending] = useState(false);
			const [uploading, setUploading] = useState(false);
			const [improving, setImproving] = useState(false);
			const [describing, setDescribing] = useState(false);
			const [helperLoading, setHelperLoading] = useState(false);
			const [helperStatus, setHelperStatus] = useState('');
			const switchRef = useRef(0);
			// { before, after }: Undo shows while the box still holds the improved prompt.
			const [undo, setUndo] = useState(null);
			const [acting, setActing] = useState(false);
			const [toast, setToast] = useState(null);
			const [open, setOpen] = useState(null);
			const [cleared, setCleared] = useState(() => new Set(store.get(CLEARED_KEY, [])));
			const [drain, setDrainState] = useState(() => store.get(DRAIN_KEY, true));
			const toastTimer = useRef(null);
			const scrollRef = useRef(null);
			const state = snap.state;
			const jobs = snap.jobs ?? [];
			const spark = useSparkInfo(state?.state === 'off' && state?.controls === true);

			const say = useCallback((text, err = false) => {
				setToast({ text, err });
				clearTimeout(toastTimer.current);
				toastTimer.current = setTimeout(() => setToast(null), err ? 6000 : 2600);
			}, []);
			useEffect(() => {
				let alive = true;
				call(`${API}/presets`).then((data) => {
					if (!alive) return;
					const list = data.presets ?? [];
					setPresets(list);
					const models = Array.isArray(data.promptModels) ? data.promptModels : [];
					setPromptModels(models);
					// A remembered model the deployment no longer offers: back to the default.
					setPromptModelState((m) => (m && models.some((x) => x.id === m) ? m : null));
					setForm((f) => f ?? blankForm(list, list.find((p) => p.id === 'image_fast') ? 'image_fast' : undefined));
				}).catch((e) => say(t('error.load', { error: e.message }), true));
				return () => { alive = false; };
			}, []);
			const setDrain = (v) => { setDrainState(v); store.set(DRAIN_KEY, v); };
			const clear = (list) => {
				const next = new Set(cleared);
				for (const j of list) next.add(j.id);
				// Keep the list short: only ids still in the jobs.
				const known = new Set(jobs.map((j) => j.id));
				const kept = [...next].filter((id) => known.has(id));
				store.set(CLEARED_KEY, kept);
				setCleared(new Set(kept));
			};

			const start = async () => {
				setActing(true);
				try {
					const answer = await post('/start', { drain });
					say(answer.already ? t('state.ready', { node: state?.node ?? 'its Spark' }) : t('toast.started'));
				} catch (e) {
					say(e.message, true);
				} finally {
					setActing(false);
					feed.refresh();
				}
			};
			const stop = async () => {
				const waiting = jobs.filter((j) => ACTIVE.has(j.state)).length;
				if (waiting > 0 && !window.confirm(t('stop.confirm', { n: waiting }))) return;
				setActing(true);
				try {
					await post('/stop');
					say(t('toast.stopping'));
				} catch (e) {
					say(e.message, true);
				} finally {
					setActing(false);
					feed.refresh();
				}
			};
			// A Sparks helper that is still loading answers 202 { loading }: ask again every 10 s for up to 8 min.
			// Picking another model meanwhile ends this wait, so it never loads the helper back.
			const untilLoaded = async (path, body) => {
				const end = Date.now() + 8 * 60_000;
				const n = switchRef.current;
				for (;;) {
					if (n !== switchRef.current) throw new Error(t('helper.switched'));
					const out = await post(path, body);
					if (!out?.loading) {
						setHelperStatus('');
						return out;
					}
					setHelperLoading(true);
					setHelperStatus(out.error ?? t('improve.loading'));
					say(out.error ?? t('improve.loading'));
					if (Date.now() > end) throw new Error(out.error ?? t('improve.loading'));
					await new Promise((r) => setTimeout(r, 10_000));
					if (n !== switchRef.current) throw new Error(t('helper.switched'));
				}
			};
			// Picking a model under Improve prompt: a Sparks helper loads now, after the one loaded
			// before is unloaded (one at a time, so they never share the memory); another model
			// unloads the helpers. The swap's step shows under the menu.
			const pickPromptModel = (id) => {
				const was = promptModels.find((m) => m.id === (promptModel ?? promptModels[0]?.id));
				const next = promptModels.find((m) => m.id === id);
				setPromptModel(id);
				const n = ++switchRef.current; // also ends an Improve or Describe still waiting on a helper
				if (!next?.helper && !was?.helper) return;
				const mine = () => n === switchRef.current;
				(async () => {
					try {
						if (!next?.helper) {
							setHelperStatus('');
							const out = await post('/helper', { model: id });
							if (mine() && out?.unloading?.length) say(t('helper.unloaded'));
							return;
						}
						const end = Date.now() + 8 * 60_000;
						for (;;) {
							if (!mine()) return;
							const out = await post('/helper', { model: id });
							if (!mine()) return;
							if (!out?.loading) {
								setHelperStatus('');
								say(t('helper.ready', { name: next.label }));
								return;
							}
							setHelperStatus(out.error ?? t('improve.loading'));
							if (Date.now() > end) throw new Error(out.error ?? t('improve.loading'));
							await new Promise((r) => setTimeout(r, 10_000));
						}
					} catch (e) {
						if (mine()) {
							setHelperStatus('');
							say(e.message, true);
						}
					}
				})();
			};
			const improve = async () => {
				if (!form || improving) return;
				const p = effective(presets, form.base, Boolean(form.image));
				const idea = form.prompt.trim();
				if (!p || !idea) return;
				setImproving(true);
				try {
					const body = { preset: p.id, prompt: idea };
					if (p.knobs.image && form.image) body.image = form.image.id;
					if (promptModel) body.model = promptModel;
					const out = await untilLoaded('/improve', body);
					setUndo({ before: form.prompt, after: out.prompt });
					setForm((f) => ({ ...f, prompt: out.prompt }));
					say(t('improve.done'));
				} catch (e) {
					say(e.message, true);
				} finally {
					setImproving(false);
					setHelperLoading(false);
				}
			};
			const describe = async () => {
				if (!form?.image || describing) return;
				const p = effective(presets, form.base, true);
				setDescribing(true);
				try {
					const body = { image: form.image.id, kind: p?.kind === 'video' ? 'video' : 'image' };
					const picked = promptModels.find((m) => m.id === promptModel && m.helper && m.vision);
					if (picked) body.model = picked.id;
					const out = await untilLoaded('/describe', body);
					setUndo({ before: form.prompt, after: out.prompt });
					setForm((f) => ({ ...f, prompt: out.prompt }));
					say(t('describe.done'));
				} catch (e) {
					say(e.message, true);
				} finally {
					setDescribing(false);
					setHelperLoading(false);
				}
			};
			const upload = async (file) => {
				setUploading(true);
				try {
					const saved = await call(`${API}/upload?name=${encodeURIComponent(file.name || 'image')}`, { method: 'POST', headers: { 'content-type': file.type }, body: file });
					setForm((f) => {
						const next = { ...f, image: { id: saved.id, url: saved.url, name: file.name || 'image' } };
						const p = presets.find((x) => x.id === f.base);
						// An image preset without an image knob: the image means "edit this".
						// An uncensored picture becomes an uncensored edit.
						const edit = p?.uncensored && presets.some((x) => x.id === 'image_edit_uncensored') ? 'image_edit_uncensored' : 'image_edit';
						if (p && p.kind === 'image' && !p.knobs.image && !presets.some((x) => x.id === `${p.id}_from_image`) && presets.some((x) => x.id === edit)) next.base = edit;
						return fitForm(presets, next);
					});
				} catch (e) {
					say(e.message, true);
				} finally {
					setUploading(false);
				}
			};
			const submit = async () => {
				if (!form || sending) return;
				const p = effective(presets, form.base, Boolean(form.image));
				if (!p || !form.prompt.trim()) return;
				if (p.needsImage && !form.image) return say(t('image.needed', { preset: p.label }), true);
				const body = { preset: p.id, prompt: form.prompt.trim() };
				if (p.knobs.aspect) body.aspect = form.aspect;
				if (p.knobs.quality) body.quality = form.quality;
				if (p.knobs.seconds) body.seconds = form.seconds;
				if (p.knobs.negative && form.negative.trim()) body.negative = form.negative.trim();
				if (p.knobs.enhance) body.rewrite = form.rewrite ?? 'auto';
				if (p.knobs.steps && form.steps) body.steps = Number(form.steps);
				if (form.seed !== '') body.seed = Number(form.seed);
				if (p.knobs.image && form.image) body.image = form.image.id;
				const off = state?.state === 'off';
				const startToo = off && state?.controls && drain;
				// autoStart: the Host half starts the studio (drained) and shows the console's 409 on the job.
				if (startToo) body.autoStart = true;
				setSending(true);
				try {
					await post('/jobs', body);
					if (off && state?.controls && !drain) await post('/start', { drain: false }).catch((e) => say(e.message, true));
					say(t('toast.queued', { preset: p.label }));
				} catch (e) {
					say(e.message, true);
				} finally {
					setSending(false);
					feed.refresh();
				}
			};
			const act = {
				open: (entry) => setOpen(entry),
				reuse: (job) => {
					const p = job.params ?? {};
					const base = baseOf(presets, job.preset);
					setForm(fitForm(presets, {
						...blankForm(presets, base),
						prompt: p.prompt ?? '',
						negative: p.negative ?? '',
						aspect: p.aspect ?? undefined,
						quality: p.quality ?? undefined,
						seconds: p.seconds ?? null,
						seed: p.seed !== undefined ? String(p.seed) : '',
						steps: p.steps ? String(p.steps) : '',
						rewrite: p.rewrite ?? (p.enhance === true ? 'on' : p.enhance === false ? 'off' : 'auto'),
						image: job.input ? { id: job.input.id, url: job.input.url, name: 'start image' } : null,
					}));
					scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
					say(t('toast.reused'));
				},
				/** An image of the gallery as the start image: uploaded again (outputs and inputs are separate files). */
				useAsInput: async (entry, base) => {
					setUploading(true);
					try {
						const blob = await (await fetch(entry.file.url, { credentials: 'same-origin' })).blob();
						const type = /^image\/(png|jpeg|webp)$/.test(blob.type) ? blob.type : 'image/png';
						const saved = await call(`${API}/upload?name=${encodeURIComponent(entry.file.name || 'image.png')}`, { method: 'POST', headers: { 'content-type': type }, body: blob });
						setForm((f) => fitForm(presets, { ...f, base: presets.some((x) => x.id === base) ? base : f.base, image: { id: saved.id, url: saved.url, name: entry.file.name || 'image' }, prompt: base === 'image_edit' || base === 'image_edit_uncensored' ? '' : f.prompt }));
						scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
						say(t('toast.input'));
					} catch (e) {
						say(e.message, true);
					} finally {
						setUploading(false);
					}
				},
				remove: async (job) => {
					if (!window.confirm(t('delete.confirm'))) return;
					try {
						await post('/delete', { id: job.id });
					} catch (e) {
						say(e.message, true);
					}
					feed.refresh();
				},
			};
			const cancel = async (job) => {
				try {
					await post('/cancel', { id: job.id });
				} catch (e) {
					say(e.message, true);
				}
				feed.refresh();
			};
			const retry = async (job) => {
				const p = job.params ?? {};
				const body = { preset: job.preset, ...Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && v !== null && v !== '')) };
				if (state?.state === 'off' && state?.controls) body.autoStart = true;
				try {
					await post('/jobs', body);
					clear([job]);
					say(t('toast.queued', { preset: job.label }));
				} catch (e) {
					say(e.message, true);
				}
				feed.refresh();
			};

			// Paste an image anywhere on the page: the start image.
			useEffect(() => {
				const onPaste = (e) => {
					if (e.defaultPrevented) return;
					const file = [...(e.clipboardData?.files ?? [])].find((f) => /^image\/(png|jpeg|webp)$/.test(f.type));
					if (file) { e.preventDefault(); upload(file); }
				};
				const el = scrollRef.current;
				el?.addEventListener('paste', onPaste);
				return () => el?.removeEventListener('paste', onPaste);
			}, [presets]);

			const loading = state === null || form === null;
			return h('div', { className: 'sto-page', 'data-testid': 'studio' },
				h('style', null, CSS),
				h('div', { className: 'sto-scroll', ref: scrollRef },
					h('div', { className: 'sto-content' },
						h(Header, { state, t, onStop: stop, acting }),
						snap.error ? h('div', { className: 'sto-banner' }, t('error.load', { error: snap.error })) : null,
						loading ? h('div', { className: 'sto-empty' }, '…') : h(React.Fragment, null,
							h(Composer, { presets, form, setForm, state, t, onSubmit: submit, sending, onUpload: upload, uploading, onImprove: improve, improving, canUndo: Boolean(undo && form?.prompt === undo.after), onUndo: () => { setForm((f) => ({ ...f, prompt: undo.before })); setUndo(null); }, promptModels, promptModel, setPromptModel: pickPromptModel, onDescribe: describe, describing, helperLoading, helperStatus }),
							h(Engine, { state, spark, t, onStart: start, acting, drain, setDrain }),
							h(Queue, { jobs, presets, t, cleared, onCancel: cancel, onRetry: retry, onClear: (j) => clear([j]), onClearAll: clear }),
							h(Gallery, { jobs, total: snap.total, presets, t, act, onMore: () => feed.more() })))),
				open ? h(Lightbox, { entry: open, t, act, onClose: () => setOpen(null) }) : null,
				toast ? h('div', { className: `sto-toast${toast.err ? ' sto-toast--err' : ''}`, role: 'status' }, toast.text) : null);
		}

		// ------------------------------------------------------------------ sidebar row badge

		/**
		 * The row's live mark ("46 %", "Starting", "Off") as a data attribute the
		 * style sheet shows after the label; only on the wide sidebar (not the
		 * icon rail, not the phone drawer's closed button).
		 */
		function installBadge(feed, t) {
			if (typeof document === 'undefined') return () => {};
			const style = document.createElement('style');
			style.textContent = `nav[aria-label="Global panels"]>button[data-studio-badge]::after{content:attr(data-studio-badge);margin-left:auto;padding-right:6px;font-size:12px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
nav[aria-label="Global panels"]>button[data-studio-tone=run]::after{color:var(--dsw-alias-state-business-primary)}
nav[aria-label="Global panels"]>button[data-studio-tone=err]::after{color:var(--dsw-alias-state-error-primary)}`;
			document.head.append(style);
			const mark = (snap) => {
				const s = snap.state?.state;
				const running = (snap.jobs ?? []).find((j) => j.state === 'running' || j.state === 'downloading');
				if (running) return [`${jobPct(running)} %`, 'run'];
				if (s === 'starting') return [t('row.starting'), 'run'];
				if ((snap.jobs ?? []).some((j) => ACTIVE.has(j.state))) return ['…', 'run'];
				if (s === 'off') return [t('row.off'), ''];
				if (s === 'unknown') return ['!', 'err'];
				return ['', ''];
			};
			const paint = () => {
				const row = document.querySelector(`nav[aria-label="Global panels"]>button[aria-label="${t('panel')}"]`);
				if (!row) return;
				const [text, tone] = row.offsetWidth > 120 ? mark(feed.snap) : ['', ''];
				if (text) {
					if (row.getAttribute('data-studio-badge') !== text) row.setAttribute('data-studio-badge', text);
					row.setAttribute('data-studio-tone', tone);
				} else row.removeAttribute('data-studio-badge');
			};
			const off = feed.subscribe(paint);
			const observer = new MutationObserver(paint);
			observer.observe(document.body, { childList: true, subtree: true });
			const resize = () => paint();
			window.addEventListener('resize', resize);
			return () => {
				off();
				observer.disconnect();
				window.removeEventListener('resize', resize);
				style.remove();
			};
		}

		// ------------------------------------------------------------------ plugin

		function apply(ctx) {
			/* Listed in the command palette of the workbench (Vertex Server's workbench). */ if (typeof window !== 'undefined') { const panels = (window.__vertexPanels ??= []); if (!panels.some(([id]) => id === 'studio')) panels.push(['studio', 'Studio']); }
			ctx.effect(() => {
				const disposers = [];
				try {
					for (const [locale, dict] of DICTIONARIES) disposers.push(ctx.locale.register(NS, locale, dict));
				} catch (error) {
					for (const dispose of disposers.reverse()) dispose();
					throw error;
				}
				return () => { for (const dispose of disposers) dispose(); };
			}, 'studio: dictionaries');

			const t = ctx.locale.bind(NS);

			/** Shown in a dsh of one's own while the console is not configured (Host `setup`). */
			function SetupPage({ setup }) {
				return h('div', { style: { padding: '32px', maxWidth: '640px', lineHeight: 1.5 } },
					h('h2', null, 'Studio: not configured'),
					h('p', null, 'The studio runs ComfyUI through a Spark Console. Set these variables in the environment dsh starts with, then restart dsh:'),
					h('ul', null, setup.map((name) => h('li', { key: name }, h('code', null, name)))),
					h('p', null, 'STUDIO_COMFY_URL (optional) adds a link to the full ComfyUI page.'));
			}

			// Admins only: the Host half says whether this dsh has the console route.
			ctx.effect(() => {
				let alive = true;
				const disposers = [];
				fetch(`${API}/enabled`, { cache: 'no-store', credentials: 'same-origin' })
					.then((r) => (r.ok ? r.json() : { enabled: false }))
					.catch(() => ({ enabled: false }))
					.then((answer) => {
						const setup = Array.isArray(answer?.setup) && answer.setup.length ? answer.setup : null;
						if (alive && answer?.enabled !== true && setup) {
							disposers.push(ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 31, label: () => t('panel') }, Icon)));
							disposers.push(ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID, inject: () => ({ setup }) }, SetupPage)));
							return;
						}
						if (!alive || answer?.enabled !== true) return;
						const feed = createFeed();
						disposers.push(feed.start());
						disposers.push(installBadge(feed, t));
						disposers.push(ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
							name: 'sidebar.panellist',
							id: PANEL_ID,
							order: 31,
							label: () => t('panel'),
						}, Icon)));
						disposers.push(ctx.slots.inject('main', () => ctx.slots.register({
							name: 'main',
							key: PANEL_ID,
							inject: () => ({ t, feed }),
						}, StudioPage)));
					});
				return () => {
					alive = false;
					for (const dispose of disposers) if (typeof dispose === 'function') dispose();
				};
			}, 'studio: sidebar panel');
		}

		return { inject: ['slots', 'locale'], apply };
	},
});
