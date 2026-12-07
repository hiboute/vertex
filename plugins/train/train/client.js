/**
 * train: Client half, the Train page (fine-tuning on the Sparks with Unsloth
 * Studio, through the Spark Console). Design A, picked 2026-12-06.
 *
 * A `sidebar.panellist` row "Train" (after Studio) opens a `main` page with
 * three tabs:
 *
 *   - Configure: four cards (Model, Dataset, Parameters, Output) and, on the
 *     right, the Run preview: what the run needs, which Spark, what it pauses
 *     there (the console's plan, read again as the form changes) and Start
 *     training. Load YAML and Save YAML use Unsloth Studio's config format
 *     (model, data, training, lora sections), so a config moves between the two.
 *   - Current run: the run that prepares, trains or saves, with its progress,
 *     loss curve, ETA, what it paused, Stop and its log.
 *   - History: every run, newest first, with its final loss, its outputs
 *     (LoRA adapter, merged model in the Spark Library, GGUF), Open and Delete.
 *
 * The sidebar row shows the running run's % while one trains. Everything goes
 * through the Host half (/api/train/*, README.md), which the Mac and iOS apps
 * use too. The state is read every 3 s while a run is active, 15 s otherwise,
 * only while the tab is visible.
 *
 * Same conventions as studio/client.js: `window.__ModuleLoader__`, `slots` +
 * `locale` injected services, `--dsw-alias-*` theme tokens only. Phone layout
 * under 760 px.
 */

window.__ModuleLoader__.load({
	id: '@vertex-harness/train',
	factory: (require) => {
		const React = require('react');
		const h = React.createElement;
		const { useState, useEffect, useRef, useMemo, useCallback } = React;

		const NS = 'train';
		const PANEL_ID = 'train';
		const API = '/api/train';
		const FAST_MS = 3000;
		const IDLE_MS = 15000;
		const FORM_KEY = 'vertex-train-form';
		const ACTIVE = new Set(['queued', 'preparing', 'training', 'saving', 'merging', 'restoring']);
		const RUNNING = new Set(['preparing', 'training', 'saving', 'merging', 'restoring']);

		const en = {
			'panel': 'Train',
			'title': 'Train',
			'subtitle': 'Fine-tune a model on the Sparks with Unsloth',
			'tab.configure': 'Configure',
			'tab.current': 'Current run',
			'tab.history': 'History',
			'sparks.idle': 'Sparks free for training',
			'sparks.training': 'Training on {node}',
			'sparks.unknown': 'Spark Console unreachable',
			'model': 'Model',
			'model.sub': 'Base model from the Spark Library or Hugging Face',
			'model.pick': 'Base model',
			'model.library': 'Spark Library',
			'model.hf': 'Hugging Face repo',
			'model.hf.placeholder': 'org/name, for example unsloth/Qwen3-8B',
			'model.on': 'on {nodes}',
			'method': 'Method',
			'method.qlora': 'QLoRA 4-bit',
			'method.lora': 'LoRA 16-bit',
			'method.full': 'Full fine-tune',
			'spark': 'Spark',
			'dataset': 'Dataset',
			'dataset.sub': 'An upload, or a Hugging Face dataset',
			'dataset.upload': 'Upload',
			'dataset.hf': 'Hugging Face',
			'dataset.drop': 'Drop a file, or choose one',
			'dataset.types': 'CSV, JSONL, JSON, Parquet, TXT, MD, up to 512 MB',
			'dataset.uploading': 'Uploading {name}…',
			'dataset.rows': '{n} rows',
			'dataset.columns': 'Columns: {cols}',
			'dataset.delete': 'Delete this upload',
			'dataset.hf.placeholder': 'org/name, for example mlabonne/FineTome-100k',
			'dataset.subset': 'Subset',
			'dataset.split': 'Split',
			'dataset.eval': 'Evaluation split',
			'dataset.eval.none': 'none',
			'format': 'Format',
			'format.auto': 'Detect',
			'format.chat': 'Chat (messages)',
			'format.sharegpt': 'ShareGPT (conversations)',
			'format.alpaca': 'Alpaca (instruction, input, output)',
			'format.text': 'Plain text',
			'params': 'Parameters',
			'params.sub': 'Unsloth defaults; Advanced shows rank, alpha, warmup, scheduler',
			'params.simple': 'Simple',
			'params.advanced': 'Advanced',
			'name': 'Name',
			'name.hint': 'lowercase, digits, . _ -',
			'epochs': 'Epochs',
			'steps': 'Max steps',
			'use.steps': 'Use steps',
			'use.epochs': 'Use epochs',
			'context': 'Context',
			'lr': 'Learning rate',
			'batch': 'Batch',
			'grad_accum': 'Gradient accumulation',
			'rank': 'LoRA rank',
			'alpha': 'LoRA alpha',
			'dropout': 'LoRA dropout',
			'warmup': 'Warmup ratio',
			'scheduler': 'Scheduler',
			'weight_decay': 'Weight decay',
			'seed': 'Seed',
			'save_steps': 'Checkpoint every (steps)',
			'eval_steps': 'Evaluate every (steps)',
			'packing': 'Pack short examples together',
			'responses': 'Train on the answers only',
			'output': 'Output',
			'output.sub': 'Where the trained model goes',
			'output.lora': 'LoRA adapter (train/adapters on the Spark)',
			'output.merged': 'Merged 16-bit model in the Spark Library, ready to Load',
			'output.gguf': 'GGUF for llama.cpp',
			'output.gguf.none': 'no GGUF',
			'yaml.load': 'Load YAML',
			'yaml.save': 'Save YAML',
			'yaml.bad': 'This YAML has no model section.',
			'reset': 'Reset',
			'preview': 'Run preview',
			'preview.method': 'Method',
			'preview.length': 'Length',
			'preview.batch': 'Batch',
			'preview.context': 'Context',
			'preview.lr': 'LR',
			'preview.runs_on': 'Runs on',
			'preview.needs': 'Needs',
			'preview.free': 'Free now',
			'preview.hf': 'HF token',
			'preview.hf.value': 'the console\'s HF_TOKEN',
			'preview.engine': 'Engine',
			'preview.engine.value': 'Unsloth Studio',
			'preview.ready': 'Ready',
			'preview.pauses': 'Pauses a model',
			'preview.refused': 'Blocked',
			'preview.missing': 'Pick a model and a dataset to see the plan.',
			'preview.checking': 'Checking the Spark…',
			'plan.none': 'Nothing is paused: the Spark has room.',
			'plan.moved_route': 'Pauses {model} on {node}; its routes move to {to} while it trains, and come back when the run ends.',
			'plan.fallback': 'Pauses {model} on both Sparks; {fallback} answers on route spark meanwhile. Everything comes back when the run ends.',
			'plan.stopped': 'Pauses {model}; route spark has no model until the run ends.',
			'plan.refused': 'Cannot start now: {why}',
			'start': 'Start training',
			'start.queue': 'Queue training',
			'start.busy': 'Starting…',
			'start.watch': 'This harness has no Spark Console token: it can only watch.',
			'state.queued': 'Queued',
			'state.preparing': 'Preparing',
			'state.training': 'Training',
			'state.saving': 'Saving',
			'state.merging': 'Merging',
			'state.restoring': 'Giving the Spark back',
			'state.done': 'Done',
			'state.stopped': 'Stopped',
			'state.failed': 'Failed',
			'current.none': 'No run right now.',
			'current.none.sub': 'Start one from Configure; it shows here with its loss curve.',
			'current.step': 'Step {step} of {total}',
			'current.eta': 'about {time} left',
			'current.loss': 'Loss',
			'current.eval': 'Eval loss',
			'current.epoch': 'Epoch',
			'current.memory': 'Memory',
			'current.paused': 'Paused while it trains',
			'current.why': '{why}',
			'stop': 'Stop',
			'stop.confirm': 'Stop {name}? Unsloth saves at the next step, then writes what it has.',
			'log': 'Log',
			'log.hide': 'Hide log',
			'log.empty': 'No log yet.',
			'history.none': 'No runs yet.',
			'history.final': 'final loss {loss}',
			'history.open': 'Open',
			'history.delete': 'Delete',
			'history.delete.confirm': 'Forget {name}? Its outputs stay on the Spark.',
			'history.reuse': 'Reuse settings',
			'out.lora': 'LoRA',
			'out.merged': 'Library',
			'out.gguf': 'GGUF',
			'chart.empty': 'The loss curve starts at the first logged step.',
			'error': 'Something went wrong: {error}',
			'library': 'Library',
		};
		const zh = {
			'panel': '训练', 'title': '训练', 'subtitle': '用 Unsloth 在 Spark 上微调模型',
			'tab.configure': '配置', 'tab.current': '当前运行', 'tab.history': '历史',
			'start': '开始训练', 'stop': '停止', 'model': '模型', 'dataset': '数据集', 'params': '参数', 'output': '输出',
		};
		const DICTIONARIES = [['en', en], ['zh', zh]];

		// ------------------------------------------------------------------ CSS

		const CSS = `
.trn-page{width:100%;height:100%;min-height:0;display:flex;flex-direction:column;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:14px;line-height:1.6}
.trn-scroll{flex:1;min-height:0;overflow:auto;scrollbar-gutter:stable}
.trn-content{max-width:1180px;margin:0 auto;padding:0 clamp(16px,4vw,48px) 48px}
.trn-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px 16px;flex-wrap:wrap;padding-top:28px;margin-bottom:10px}
[data-platform=darwin] .trn-head{padding-top:calc(28px + var(--dsh-frame-top-clearance,0px))}
.trn-head h1{margin:0;font-size:20px;font-weight:500;line-height:28px}
.trn-sub{color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:20px}
.trn-muted{color:var(--dsw-alias-label-tertiary)}
.trn-small{font-size:12px;line-height:18px}
.trn-row{display:flex;align-items:center;gap:8px;min-width:0}
.trn-wrap{flex-wrap:wrap}
.trn-grow{flex:1;min-width:0}
.trn-tabs{display:flex;gap:24px;border-bottom:.5px solid var(--dsw-alias-border-l3);margin-bottom:18px;overflow-x:auto}
.trn-tabs>button{border:0;background:none;font:inherit;font-size:14px;padding:8px 0;color:var(--dsw-alias-label-tertiary);cursor:pointer;border-bottom:2px solid transparent;white-space:nowrap}
.trn-tabs>button[aria-selected=true]{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dsw-alias-state-business-primary)}
.trn-tabs small{margin-left:6px;color:var(--dsw-alias-label-tertiary)}
.trn-grid{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:20px;align-items:start}
.trn-col{display:flex;flex-direction:column;gap:16px;min-width:0}
.trn-card{border:.5px solid var(--dsw-alias-border-l3);border-radius:16px;background:var(--dsw-alias-bg-base);padding:18px 20px}
.trn-card-h{display:flex;align-items:flex-start;gap:12px;margin-bottom:14px}
.trn-badge{width:30px;height:30px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;flex:none;font-size:13px;font-weight:600;color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,transparent)}
.trn-card-h b{display:block;font-weight:500;line-height:20px}
.trn-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px 16px}
.trn-label{display:flex;justify-content:space-between;align-items:baseline;gap:8px;font-size:12px;color:var(--dsw-alias-label-secondary);margin-bottom:4px}
.trn-field{box-sizing:border-box;width:100%;height:34px;padding:0 10px;border-radius:10px;border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);font:inherit;font-size:13px;color:var(--dsw-alias-label-primary);outline:none}
.trn-field:focus{border-color:var(--dsw-alias-state-business-primary)}
.trn-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.trn-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;padding:0 12px;border-radius:15px;border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;white-space:nowrap;cursor:pointer;text-decoration:none;box-sizing:border-box}
.trn-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.trn-btn:disabled{opacity:.5;cursor:default}
.trn-btn--primary{border-color:transparent;background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-state-business-primary));color:var(--dsw-alias-label-primary-foreground,#fff)}
.trn-btn--primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-state-business-primary))}
.trn-btn--quiet{border-color:transparent;background:none;color:var(--dsw-alias-label-secondary)}
.trn-btn--danger{color:var(--dsw-alias-state-error-primary)}
.trn-btn--lg{height:40px;border-radius:20px;font-size:14px;width:100%}
.trn-link{border:0;background:none;padding:0;font:inherit;font-size:12px;color:var(--dsw-alias-state-business-primary);cursor:pointer}
.trn-seg{display:inline-flex;padding:2px;border-radius:15px;background:var(--dsw-alias-bg-module-platform,var(--dsw-alias-bg-layer-1));gap:2px;flex:none}
.trn-seg>button{height:26px;padding:0 12px;border:0;border-radius:13px;background:none;font:inherit;font-size:12px;color:var(--dsw-alias-label-secondary);cursor:pointer;white-space:nowrap}
.trn-seg>button[aria-pressed=true]{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);box-shadow:0 0 0 .5px var(--dsw-alias-border-l2),0 1px 2px rgba(0,0,0,.06)}
.trn-pill{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 12px;border-radius:13px;font-size:12px;background:var(--dsw-alias-bg-module-platform,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-secondary);white-space:nowrap}
.trn-dot{width:7px;height:7px;border-radius:50%;background:currentColor;flex:none}
.trn-ok{color:var(--dsw-alias-state-success-primary,#1a7f37)}
.trn-run{color:var(--dsw-alias-state-business-primary,#4d6bfe)}
.trn-err{color:var(--dsw-alias-state-error-primary,#cf222e)}
.trn-warn{color:var(--dsw-alias-state-warn-primary,#d97706)}
.trn-drop{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-height:64px;padding:10px;border:1px dashed var(--dsw-alias-border-l2);border-radius:12px;cursor:pointer;text-align:center;font-size:13px}
.trn-drop[data-over=true]{border-color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 6%,transparent)}
.trn-files{display:flex;flex-direction:column;gap:4px;margin-top:8px}
.trn-file{display:flex;align-items:center;gap:8px;padding:6px 10px;border-radius:10px;border:.5px solid var(--dsw-alias-border-l3);cursor:pointer;font-size:13px}
.trn-file[aria-pressed=true]{border-color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 6%,transparent)}
.trn-check{display:flex;align-items:center;gap:8px;font-size:13px;margin:6px 0;cursor:pointer}
.trn-check input{accent-color:var(--dsw-alias-state-business-primary);width:15px;height:15px}
.trn-range{width:100%;accent-color:var(--dsw-alias-state-business-primary)}
.trn-preview{position:sticky;top:12px}
.trn-preview h2{margin:2px 0 0;font-size:17px;font-weight:500;line-height:24px;word-break:break-word}
.trn-kv{display:flex;justify-content:space-between;gap:12px;font-size:13px;padding:3px 0}
.trn-kv>span:first-child{color:var(--dsw-alias-label-tertiary)}
.trn-kv>span:last-child{text-align:right;min-width:0;overflow-wrap:anywhere}
.trn-sep{height:.5px;background:var(--dsw-alias-border-l3);margin:10px 0}
.trn-note{border-radius:12px;padding:10px 12px;font-size:13px;line-height:19px;margin:12px 0}
.trn-note--warn{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d97706) 10%,transparent);color:var(--dsw-alias-state-warn-primary,#b45309)}
.trn-note--err{background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#cf222e) 9%,transparent);color:var(--dsw-alias-state-error-primary,#cf222e)}
.trn-note--ok{background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#1a7f37) 9%,transparent);color:var(--dsw-alias-state-success-primary,#1a7f37)}
.trn-bar{height:6px;border-radius:3px;background:var(--dsw-alias-interactive-bg-hover);overflow:hidden}
.trn-bar>i{display:block;height:100%;border-radius:3px;background:var(--dsw-alias-state-business-primary);transition:width .6s}
.trn-bar--indet>i{width:30%;animation:trn-indet 1.4s ease-in-out infinite}
@keyframes trn-indet{0%{margin-left:-30%}100%{margin-left:100%}}
.trn-spin{width:11px;height:11px;border-radius:50%;border:1.5px solid color-mix(in srgb,currentColor 25%,transparent);border-top-color:currentColor;display:inline-block;animation:trn-rot 1s linear infinite;flex:none}
@keyframes trn-rot{to{transform:rotate(360deg)}}
.trn-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px;margin:14px 0}
.trn-stat{border-radius:12px;background:var(--dsw-alias-bg-module-platform,var(--dsw-alias-bg-layer-1));padding:8px 12px}
.trn-stat b{display:block;font-size:17px;font-weight:500;font-variant-numeric:tabular-nums}
.trn-stat span{font-size:12px;color:var(--dsw-alias-label-tertiary)}
.trn-chart{width:100%;height:220px;display:block}
.trn-chart .ax{stroke:var(--dsw-alias-border-l3);stroke-width:1}
.trn-chart .tr{fill:none;stroke:var(--dsw-alias-state-business-primary);stroke-width:1.8}
.trn-chart .ev{fill:var(--dsw-alias-state-warn-primary,#d97706)}
.trn-chart text{fill:var(--dsw-alias-label-tertiary);font-size:10px}
.trn-log{margin-top:12px;max-height:320px;overflow:auto;padding:10px 12px;border-radius:12px;background:var(--dsw-alias-bg-module-platform,var(--dsw-alias-bg-layer-1));font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;line-height:17px;white-space:pre-wrap;word-break:break-all}
.trn-hist{display:flex;flex-direction:column;gap:10px}
.trn-hrow{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.trn-out{font-size:12px;padding:0 8px;border-radius:6px;background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,transparent);color:var(--dsw-alias-state-business-primary)}
.trn-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:50;max-width:min(560px,90vw);padding:10px 16px;border-radius:12px;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-base);font-size:13px;box-shadow:0 6px 24px rgba(0,0,0,.18)}
@media (max-width:760px){.trn-grid{grid-template-columns:minmax(0,1fr)}.trn-preview{position:static}.trn-card{padding:14px}.trn-head{padding-top:16px}}
`;

		// ------------------------------------------------------------------ helpers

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

		async function api(path, { method = 'GET', body, raw } = {}) {
			const init = { method, cache: 'no-store', credentials: 'same-origin', headers: {} };
			if (raw !== undefined) init.body = raw;
			else if (body !== undefined) {
				init.body = JSON.stringify(body);
				init.headers['content-type'] = 'application/json';
			}
			const r = await fetch(`${API}${path}`, init);
			let data = {};
			try {
				data = await r.json();
			} catch {}
			if (!r.ok) throw Object.assign(new Error(data?.error || `HTTP ${r.status}`), { status: r.status, data });
			return data;
		}

		const fmt = (template, vars = {}) => String(template).replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
		const gb = (n) => (n == null ? '?' : `${Math.round(n)} GB`);
		const size = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} kB`);
		const num = (n) => (n == null ? '' : Number(n).toLocaleString());
		const loss = (n) => (n == null ? '' : Number(n).toFixed(n < 1 ? 4 : 3));
		const dur = (s) => {
			if (s == null || !isFinite(s)) return '';
			s = Math.round(s);
			if (s < 90) return `${s} s`;
			const m = Math.round(s / 60);
			return m < 90 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
		};
		const when = (ts) => (ts ? new Date(ts * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');
		const slug = (s) => String(s || '').toLowerCase().replace(/^.*\//, '').replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

		const DEFAULT_FORM = {
			name: '', source: 'library', model: '', hf_model: '', method: 'qlora', node: '',
			dsource: 'upload', file: '', hf: '', subset: '', split: 'train', eval_split: '', format: 'auto',
			mode: 'simple', useSteps: false, epochs: 3, max_steps: 60, context: 2048, lr: 0.0002,
			batch: 2, grad_accum: 4, rank: 16, alpha: 16, dropout: 0, warmup_ratio: 0.03, scheduler: 'linear',
			weight_decay: 0.01, seed: 3407, save_steps: 0, eval_steps: 0, packing: false, train_on_responses: true,
			lora: true, merged: true, gguf: '',
		};

		/** The form as the console's config (train.normalize). */
		function toConfig(f) {
			return {
				name: f.name,
				model: f.source === 'hf' ? f.hf_model.trim() : f.model,
				method: f.method,
				node: f.node || undefined,
				dataset: f.dsource === 'upload'
					? { file: f.file, format: f.format, eval_split: f.eval_split }
					: { hf: f.hf.trim(), subset: f.subset.trim(), split: f.split.trim() || 'train', format: f.format, eval_split: f.eval_split.trim() },
				params: {
					epochs: f.useSteps ? 0 : Number(f.epochs), max_steps: f.useSteps ? Number(f.max_steps) : 0,
					context: Number(f.context), lr: Number(f.lr), batch: Number(f.batch), grad_accum: Number(f.grad_accum),
					rank: Number(f.rank), alpha: Number(f.alpha), dropout: Number(f.dropout), warmup_ratio: Number(f.warmup_ratio),
					scheduler: f.scheduler, weight_decay: Number(f.weight_decay), seed: Number(f.seed),
					save_steps: Number(f.save_steps), eval_steps: Number(f.eval_steps), packing: !!f.packing,
					train_on_responses: !!f.train_on_responses,
				},
				output: { merged: !!f.merged, gguf: f.gguf },
			};
		}

		/** A config of the console (a run's) back into the form, for Reuse settings. */
		function fromConfig(c, bases) {
			const p = c.params || {};
			const d = c.dataset || {};
			const inLib = bases.some((b) => b.id === c.model);
			return {
				...DEFAULT_FORM,
				name: c.name || '', source: inLib ? 'library' : 'hf', model: inLib ? c.model : '', hf_model: inLib ? '' : (c.model || ''),
				method: c.method || 'qlora', node: c.node || '',
				dsource: d.file ? 'upload' : 'hf', file: d.file || '', hf: d.hf || '', subset: d.subset || '', split: d.split || 'train',
				eval_split: d.eval_split || '', format: d.format || 'auto',
				useSteps: !!p.max_steps, epochs: p.epochs || 3, max_steps: p.max_steps || 60,
				context: p.context ?? 2048, lr: p.lr ?? 0.0002, batch: p.batch ?? 2, grad_accum: p.grad_accum ?? 4,
				rank: p.rank ?? 16, alpha: p.alpha ?? 16, dropout: p.dropout ?? 0, warmup_ratio: p.warmup_ratio ?? 0.03,
				scheduler: p.scheduler || 'linear', weight_decay: p.weight_decay ?? 0.01, seed: p.seed ?? 3407,
				save_steps: p.save_steps ?? 0, eval_steps: p.eval_steps ?? 0, packing: !!p.packing,
				train_on_responses: p.train_on_responses !== false, merged: c.output?.merged !== false, gguf: c.output?.gguf || '',
			};
		}

		// ---- Unsloth Studio's YAML config (model / data / training / lora / logging)

		function toYaml(f) {
			const c = toConfig(f);
			const q = (v) => (typeof v === 'string' ? (v === '' || /[:#{}[\],&*?|<>=!%@`'"\s]/.test(v) ? JSON.stringify(v) : v) : String(v));
			const sec = (name, obj) => `${name}:\n` + Object.entries(obj).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => `  ${k}: ${q(v)}`).join('\n');
			const p = c.params;
			return [
				'# Unsloth Studio training config, from the Vertex Harness Train page',
				sec('model', { model_name: c.model, training_type: c.method === 'full' ? 'Full Finetuning' : 'LoRA/QLoRA', load_in_4bit: c.method === 'qlora', max_seq_length: p.context }),
				sec('data', c.dataset.file ? { local_dataset: c.dataset.file, format_type: c.dataset.format, eval_split: c.dataset.eval_split || undefined } : { dataset: c.dataset.hf, subset: c.dataset.subset || undefined, train_split: c.dataset.split, format_type: c.dataset.format, eval_split: c.dataset.eval_split || undefined }),
				sec('training', {
					project_name: c.name, num_epochs: p.epochs || undefined, max_steps: p.max_steps || undefined, learning_rate: p.lr,
					batch_size: p.batch, gradient_accumulation_steps: p.grad_accum, warmup_ratio: p.warmup_ratio, lr_scheduler_type: p.scheduler,
					weight_decay: p.weight_decay, random_seed: p.seed, packing: p.packing, train_on_completions: p.train_on_responses,
					save_steps: p.save_steps || undefined, eval_steps: p.eval_steps || undefined,
				}),
				sec('lora', { lora_r: p.rank, lora_alpha: p.alpha, lora_dropout: p.dropout }),
				sec('output', { merged_16bit: c.output.merged, gguf: c.output.gguf || undefined }),
				'',
			].join('\n\n');
		}

		/** Two-level YAML (sections of scalars), which is what Studio's configs are. */
		function parseYaml(text) {
			const out = {};
			let sec = null;
			for (const raw of String(text).split(/\r?\n/)) {
				const line = raw.replace(/\s+#.*$/, '').replace(/^#.*$/, '');
				if (!line.trim()) continue;
				const top = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
				const sub = /^\s+([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
				const val = (v) => {
					v = v.trim();
					if (/^".*"$/.test(v)) { try { return JSON.parse(v); } catch { return v.slice(1, -1); } }
					if (/^'.*'$/.test(v)) return v.slice(1, -1);
					if (/^(true|yes)$/i.test(v)) return true;
					if (/^(false|no)$/i.test(v)) return false;
					if (/^(null|~)?$/i.test(v)) return null;
					if (/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(v)) return Number(v);
					return v;
				};
				if (top && !/^\s/.test(line)) {
					if (top[2]) out[top[1]] = val(top[2]);
					else { sec = top[1]; out[sec] = out[sec] || {}; }
				} else if (sub && sec) out[sec][sub[1]] = val(sub[2]);
			}
			return out;
		}

		function fromYaml(y, form, bases) {
			const m = y.model || {};
			const d = y.data || {};
			const t = y.training || {};
			const l = y.lora || {};
			const o = y.output || {};
			const f = { ...form };
			const name = m.model_name;
			if (name) {
				const lib = bases.find((b) => b.id === name || b.repo === name || b.name === name);
				if (lib) Object.assign(f, { source: 'library', model: lib.id });
				else Object.assign(f, { source: 'hf', hf_model: String(name) });
			}
			if (m.training_type) f.method = /full/i.test(m.training_type) ? 'full' : m.load_in_4bit === false ? 'lora' : 'qlora';
			else if (m.load_in_4bit === false) f.method = 'lora';
			if (m.max_seq_length) f.context = m.max_seq_length;
			if (d.dataset) Object.assign(f, { dsource: 'hf', hf: String(d.dataset) });
			if (d.local_dataset) Object.assign(f, { dsource: 'upload', file: String(d.local_dataset).replace(/^.*\//, '') });
			if (d.subset) f.subset = String(d.subset);
			if (d.train_split) f.split = String(d.train_split);
			if (d.eval_split) f.eval_split = String(d.eval_split);
			if (d.format_type) f.format = { chatml: 'chat' }[d.format_type] || (['auto', 'alpaca', 'sharegpt', 'chat', 'text'].includes(d.format_type) ? d.format_type : 'auto');
			const set = (key, v) => { if (v !== undefined && v !== null && v !== '') f[key] = v; };
			set('name', t.project_name && slug(t.project_name));
			if (t.max_steps) Object.assign(f, { useSteps: true, max_steps: t.max_steps });
			else if (t.num_epochs) Object.assign(f, { useSteps: false, epochs: t.num_epochs });
			set('lr', t.learning_rate != null ? Number(t.learning_rate) : undefined);
			set('batch', t.batch_size); set('grad_accum', t.gradient_accumulation_steps); set('warmup_ratio', t.warmup_ratio);
			set('scheduler', t.lr_scheduler_type); set('weight_decay', t.weight_decay); set('seed', t.random_seed);
			if (t.packing != null) f.packing = !!t.packing;
			if (t.train_on_completions != null) f.train_on_responses = !!t.train_on_completions;
			set('save_steps', t.save_steps); set('eval_steps', t.eval_steps);
			set('rank', l.lora_r); set('alpha', l.lora_alpha); set('dropout', l.lora_dropout);
			if (o.merged_16bit != null) f.merged = !!o.merged_16bit;
			if (o.gguf != null) f.gguf = String(o.gguf || '');
			return f;
		}

		/** Studio's per-model defaults ({training, lora}) applied to the form. */
		function applyDefaults(f, defs, repo) {
			if (!defs || !repo) return f;
			const key = Object.keys(defs).find((k) => k.toLowerCase() === String(repo).toLowerCase())
				|| Object.keys(defs).find((k) => k !== 'default' && String(repo).toLowerCase().endsWith('/' + k.split('/').pop().toLowerCase()));
			const d = defs[key] || defs.default || {};
			const t = d.training || {};
			const l = d.lora || {};
			const out = { ...f };
			if (t.learning_rate != null) out.lr = Number(t.learning_rate);
			if (t.num_epochs != null) out.epochs = Number(t.num_epochs);
			if (t.max_seq_length != null) out.context = Number(t.max_seq_length);
			if (t.batch_size != null) out.batch = Number(t.batch_size);
			if (t.gradient_accumulation_steps != null) out.grad_accum = Number(t.gradient_accumulation_steps);
			if (t.warmup_ratio != null) out.warmup_ratio = Number(t.warmup_ratio);
			if (t.lr_scheduler_type) out.scheduler = t.lr_scheduler_type;
			if (t.weight_decay != null) out.weight_decay = Number(t.weight_decay);
			if (l.lora_r != null) out.rank = Number(l.lora_r);
			if (l.lora_alpha != null) out.alpha = Number(l.lora_alpha);
			if (l.lora_dropout != null) out.dropout = Number(l.lora_dropout);
			return out;
		}

		// ------------------------------------------------------------------ data

		/** The console's view, shared by the page and the sidebar row. */
		function createFeed() {
			const subs = new Set();
			let snap = { state: null, error: '', loaded: false };
			let timer = null;
			let stopped = false;
			const emit = () => { for (const fn of subs) fn(snap); };
			const active = () => (snap.state?.runs || []).some((r) => ACTIVE.has(r.state));
			const tick = async () => {
				clearTimeout(timer);
				if (stopped) return;
				if (document.visibilityState === 'visible') {
					try {
						snap = { state: await api('/state'), error: '', loaded: true };
					} catch (error) {
						snap = { ...snap, error: error.message, loaded: true };
					}
					emit();
				}
				timer = setTimeout(tick, active() ? FAST_MS : IDLE_MS);
			};
			const onVisible = () => { if (document.visibilityState === 'visible') tick(); };
			return {
				get snap() { return snap; },
				subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
				refresh: tick,
				start() {
					tick();
					document.addEventListener('visibilitychange', onVisible);
					return () => { stopped = true; clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible); };
				},
			};
		}

		function useFeed(feed) {
			const [snap, setSnap] = useState(feed.snap);
			useEffect(() => feed.subscribe(setSnap), [feed]);
			return snap;
		}

		function Icon({ size = 16 }) {
			return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
				h('path', { d: 'M3 19h18' }),
				h('path', { d: 'M5 16l4-5 3 3 4-6 3 4' }),
				h('circle', { cx: 19, cy: 5, r: 1.5 }));
		}

		// ------------------------------------------------------------------ small parts

		function Field({ label, extra, children }) {
			return h('label', { style: { display: 'block', minWidth: 0 } },
				h('div', { className: 'trn-label' }, h('span', null, label), extra || null),
				children);
		}
		function Seg({ value, options, onChange }) {
			return h('div', { className: 'trn-seg', role: 'group' },
				options.map(([v, label]) => h('button', { key: v, type: 'button', 'aria-pressed': value === v, onClick: () => onChange(v) }, label)));
		}
		function Card({ letter, title, sub, right, children }) {
			return h('section', { className: 'trn-card' },
				h('div', { className: 'trn-card-h' },
					h('span', { className: 'trn-badge' }, letter),
					h('div', { className: 'trn-grow' }, h('b', null, title), h('div', { className: 'trn-sub' }, sub)),
					right || null),
				children);
		}
		function StateLabel({ t, state }) {
			const tone = state === 'failed' ? 'trn-err' : state === 'done' ? 'trn-ok' : state === 'stopped' ? 'trn-warn' : 'trn-run';
			return h('span', { className: `trn-pill ${tone}` },
				RUNNING.has(state) ? h('span', { className: 'trn-spin' }) : h('span', { className: 'trn-dot' }),
				t(`state.${state}`));
		}

		/** The loss curve: training loss as a line, eval loss as dots. */
		function LossChart({ t, metrics }) {
			const rows = (metrics || []).filter((r) => r.loss != null || r.eval_loss != null);
			if (rows.length < 2) return h('div', { className: 'trn-muted trn-small', style: { padding: '24px 0' } }, t('chart.empty'));
			const W = 640, H = 220, L = 40, R = 10, T = 10, B = 24;
			const steps = rows.map((r) => r.step || 0);
			const vals = rows.flatMap((r) => [r.loss, r.eval_loss]).filter((v) => v != null && isFinite(v));
			const x0 = Math.min(...steps), x1 = Math.max(...steps) || 1;
			let y0 = Math.min(...vals), y1 = Math.max(...vals);
			if (y1 - y0 < 1e-6) { y0 -= 0.5; y1 += 0.5; }
			const X = (s) => L + ((s - x0) / (x1 - x0 || 1)) * (W - L - R);
			const Y = (v) => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
			const line = rows.filter((r) => r.loss != null).map((r, i) => `${i ? 'L' : 'M'}${X(r.step || 0).toFixed(1)},${Y(r.loss).toFixed(1)}`).join('');
			const ticks = [y0, (y0 + y1) / 2, y1];
			return h('svg', { className: 'trn-chart', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': t('current.loss') },
				ticks.map((v, i) => h('g', { key: i },
					h('line', { className: 'ax', x1: L, x2: W - R, y1: Y(v), y2: Y(v), strokeDasharray: i === 0 ? '' : '2 4' }),
					h('text', { x: 4, y: Y(v) + 3 }, v.toFixed(2)))),
				h('text', { x: L, y: H - 6 }, String(x0)),
				h('text', { x: W - R, y: H - 6, textAnchor: 'end' }, String(x1)),
				h('path', { className: 'tr', d: line, vectorEffect: 'non-scaling-stroke' }),
				rows.filter((r) => r.eval_loss != null).map((r, i) => h('circle', { key: i, className: 'ev', cx: X(r.step || 0), cy: Y(r.eval_loss), r: 3 })));
		}

		// ------------------------------------------------------------------ Configure

		function Configure({ t, state, controls, onStarted, toast, form, setForm }) {
			const bases = state?.bases || [];
			const datasets = state?.datasets || [];
			const sparks = state?.sparks || [];
			const [defs, setDefs] = useState(null);
			const [plan, setPlan] = useState(null);
			const [planErr, setPlanErr] = useState('');
			const [checking, setChecking] = useState(false);
			const [sending, setSending] = useState(false);
			const [upload, setUpload] = useState(null);
			const [over, setOver] = useState(false);
			const fileRef = useRef(null);
			const yamlRef = useRef(null);
			const set = (patch) => setForm((f) => ({ ...f, ...patch }));

			useEffect(() => { api('/defaults').then((d) => setDefs(d.defaults || {})).catch(() => setDefs({})); }, []);
			useEffect(() => {
				if (!form.node && sparks.length) set({ node: state?.settings?.default_node || sparks[sparks.length - 1].node });
			}, [sparks.length]);

			const base = bases.find((b) => b.id === form.model);
			const repo = form.source === 'hf' ? form.hf_model.trim() : base?.repo || base?.name || '';
			const ready = (form.source === 'hf' ? /^[\w.-]+\/[\w.-]+$/.test(form.hf_model.trim()) : !!form.model)
				&& (form.dsource === 'upload' ? !!form.file : /^[\w.-]+\/[\w.-]+$/.test(form.hf.trim()));
			const name = form.name || (repo ? `${slug(repo)}-ft` : '');
			const config = useMemo(() => toConfig({ ...form, name: name || 'run' }), [form, name]);
			const key = JSON.stringify(config);

			// The console's plan, read again a moment after the form stops changing.
			useEffect(() => {
				if (!ready) { setPlan(null); setPlanErr(''); return undefined; }
				let alive = true;
				setChecking(true);
				const timer = setTimeout(() => {
					api('/plan', { method: 'POST', body: { config } })
						.then((d) => { if (alive) { setPlan(d); setPlanErr(''); } })
						.catch((e) => { if (alive) { setPlan(null); setPlanErr(e.message); } })
						.finally(() => alive && setChecking(false));
				}, 500);
				return () => { alive = false; clearTimeout(timer); };
			}, [key, ready]);

			const pickModel = (id) => {
				const b = bases.find((x) => x.id === id);
				setForm((f) => applyDefaults({ ...f, model: id, source: 'library' }, defs, b?.repo || b?.name));
			};
			const sendFile = async (file) => {
				if (!file) return;
				setUpload(file.name);
				try {
					const d = await api(`/dataset?name=${encodeURIComponent(file.name)}`, { method: 'POST', raw: file });
					set({ file: d.dataset?.name || file.name, dsource: 'upload' });
				} catch (e) {
					toast(fmt(t('error'), { error: e.message }));
				} finally {
					setUpload(null);
				}
			};
			const delFile = async (n) => {
				try {
					await api('/dataset/delete', { method: 'POST', body: { name: n } });
					if (form.file === n) set({ file: '' });
				} catch (e) {
					toast(e.message);
				}
			};
			const start = async () => {
				setSending(true);
				try {
					const d = await api('/start', { method: 'POST', body: { config: { ...config, name } } });
					onStarted(d.run);
				} catch (e) {
					toast(fmt(t('error'), { error: e.message }));
				} finally {
					setSending(false);
				}
			};
			const saveYaml = () => {
				const blob = new Blob([toYaml({ ...form, name })], { type: 'text/yaml' });
				const a = document.createElement('a');
				a.href = URL.createObjectURL(blob);
				a.download = `${name || 'train'}.yaml`;
				a.click();
				setTimeout(() => URL.revokeObjectURL(a.href), 2000);
			};
			const loadYaml = async (file) => {
				if (!file) return;
				const y = parseYaml(await file.text());
				if (!y.model) { toast(t('yaml.bad')); return; }
				setForm((f) => fromYaml(y, f, bases));
			};

			const p = plan?.plan;
			const ds = datasets.find((d) => d.name === form.file);
			const spark = sparks.find((s) => s.node === form.node);
			const effBatch = Number(form.batch) * Number(form.grad_accum);
			const busy = (state?.runs || []).some((r) => ACTIVE.has(r.state));
			const planText = p ? (p.plan === 'refused' ? fmt(t('plan.refused'), { why: p.why })
				: fmt(t(`plan.${p.plan}`), { model: p.model || '', node: form.node, to: p.to || '', fallback: p.fallback?.label || '' })) : '';
			const numInput = (k, step = 1, min = 0) => h('input', { className: 'trn-field trn-mono', type: 'number', step, min, value: form[k], onChange: (e) => set({ [k]: e.target.value }) });

			const methodCard = h(Card, { letter: 'M', title: t('model'), sub: t('model.sub'),
				right: h(Seg, { value: form.source, options: [['library', t('model.library')], ['hf', t('model.hf')]], onChange: (v) => set({ source: v }) }) },
				h('div', { className: 'trn-fields' },
					h(Field, { label: t('model.pick') }, form.source === 'library'
						? h('select', { className: 'trn-field', value: form.model, onChange: (e) => pickModel(e.target.value) },
							h('option', { value: '' }, '…'),
							bases.map((b) => h('option', { key: b.id, value: b.id }, `${b.name}${b.size ? ` · ${size(b.size)}` : ''}${b.on?.length ? ` · ${b.on.join(', ')}` : ''}`)))
						: h('input', { className: 'trn-field trn-mono', placeholder: t('model.hf.placeholder'), value: form.hf_model, onChange: (e) => set({ hf_model: e.target.value }), onBlur: (e) => setForm((f) => applyDefaults(f, defs, e.target.value.trim())) })),
					h(Field, { label: t('method') },
						h('select', { className: 'trn-field', value: form.method, onChange: (e) => set({ method: e.target.value }) },
							['qlora', 'lora', 'full'].map((m) => h('option', { key: m, value: m }, t(`method.${m}`))))),
					h(Field, { label: t('spark') },
						h('select', { className: 'trn-field', value: form.node, onChange: (e) => set({ node: e.target.value }) },
							sparks.map((s) => h('option', { key: s.node, value: s.node }, `${s.node}${s.serving ? ` · ${s.serving}` : ''}`))))));

			const dataCard = h(Card, { letter: 'D', title: t('dataset'), sub: t('dataset.sub'),
				right: h(Seg, { value: form.dsource, options: [['upload', t('dataset.upload')], ['hf', t('dataset.hf')]], onChange: (v) => set({ dsource: v }) }) },
				h('div', { className: 'trn-fields' },
					form.dsource === 'upload'
						? h('div', null,
							h('div', {
								className: 'trn-drop', 'data-over': over, role: 'button', tabIndex: 0,
								onClick: () => fileRef.current?.click(),
								onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') fileRef.current?.click(); },
								onDragOver: (e) => { e.preventDefault(); setOver(true); },
								onDragLeave: () => setOver(false),
								onDrop: (e) => { e.preventDefault(); setOver(false); sendFile(e.dataTransfer.files?.[0]); },
							},
								upload ? h('span', { className: 'trn-row' }, h('span', { className: 'trn-spin trn-run' }), fmt(t('dataset.uploading'), { name: upload }))
									: h('span', null, t('dataset.drop')),
								h('span', { className: 'trn-muted trn-small' }, t('dataset.types'))),
							h('input', { ref: fileRef, type: 'file', hidden: true, accept: '.jsonl,.json,.csv,.parquet,.txt,.md', onChange: (e) => { sendFile(e.target.files?.[0]); e.target.value = ''; } }),
							datasets.length ? h('div', { className: 'trn-files' }, datasets.map((d) => h('div', {
								key: d.name, className: 'trn-file', 'aria-pressed': form.file === d.name, role: 'button', tabIndex: 0,
								onClick: () => set({ file: d.name }),
							},
								h('span', { className: 'trn-grow', style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, d.name),
								h('span', { className: 'trn-muted trn-small' }, [size(d.size), d.rows != null ? fmt(t('dataset.rows'), { n: num(d.rows) }) : ''].filter(Boolean).join(' · ')),
								controls ? h('button', { className: 'trn-btn trn-btn--quiet', title: t('dataset.delete'), 'aria-label': t('dataset.delete'), onClick: (e) => { e.stopPropagation(); delFile(d.name); } }, '×') : null))) : null)
						: h('div', { className: 'trn-fields' },
							h(Field, { label: t('dataset.hf') }, h('input', { className: 'trn-field trn-mono', placeholder: t('dataset.hf.placeholder'), value: form.hf, onChange: (e) => set({ hf: e.target.value }) })),
							h(Field, { label: t('dataset.subset') }, h('input', { className: 'trn-field trn-mono', value: form.subset, onChange: (e) => set({ subset: e.target.value }) })),
							h(Field, { label: t('dataset.split') }, h('input', { className: 'trn-field trn-mono', value: form.split, onChange: (e) => set({ split: e.target.value }) }))),
					h('div', null,
						h(Field, { label: t('format') },
							h('select', { className: 'trn-field', value: form.format, onChange: (e) => set({ format: e.target.value }) },
								['auto', 'chat', 'sharegpt', 'alpaca', 'text'].map((m) => h('option', { key: m, value: m }, t(`format.${m}`))))),
						h('div', { style: { height: 10 } }),
						h(Field, { label: t('dataset.eval') }, h('input', { className: 'trn-field trn-mono', placeholder: t('dataset.eval.none'), value: form.eval_split, onChange: (e) => set({ eval_split: e.target.value }) })),
						ds?.columns ? h('div', { className: 'trn-muted trn-small', style: { marginTop: 6 } }, fmt(t('dataset.columns'), { cols: ds.columns.join(', ') })) : null)));

			const advanced = form.mode === 'advanced';
			const paramsCard = h(Card, { letter: 'P', title: t('params'), sub: t('params.sub'),
				right: h(Seg, { value: form.mode, options: [['simple', t('params.simple')], ['advanced', t('params.advanced')]], onChange: (v) => set({ mode: v }) }) },
				h('div', { className: 'trn-fields' },
					h(Field, { label: t('name'), extra: h('span', { className: 'trn-muted' }, t('name.hint')) },
						h('input', { className: 'trn-field trn-mono', placeholder: name, value: form.name, onChange: (e) => set({ name: e.target.value.toLowerCase().replace(/\s+/g, '-') }) })),
					form.useSteps
						? h(Field, { label: t('steps'), extra: h('button', { type: 'button', className: 'trn-link', onClick: () => set({ useSteps: false }) }, t('use.epochs')) }, numInput('max_steps', 10, 1))
						: h(Field, { label: `${t('epochs')} · ${form.epochs}`, extra: h('button', { type: 'button', className: 'trn-link', onClick: () => set({ useSteps: true }) }, t('use.steps')) },
							h('input', { className: 'trn-range', type: 'range', min: 1, max: 10, step: 1, value: form.epochs, onChange: (e) => set({ epochs: Number(e.target.value) }) })),
					h(Field, { label: t('context') },
						h('select', { className: 'trn-field trn-mono', value: form.context, onChange: (e) => set({ context: Number(e.target.value) }) },
							[512, 1024, 2048, 4096, 8192, 16384, 32768, 65536].map((c) => h('option', { key: c, value: c }, String(c))))),
					h(Field, { label: t('lr') }, numInput('lr', 0.00001, 0)),
					advanced ? [
						h(Field, { key: 'b', label: t('batch') }, numInput('batch', 1, 1)),
						h(Field, { key: 'g', label: t('grad_accum') }, numInput('grad_accum', 1, 1)),
						form.method !== 'full' ? h(Field, { key: 'r', label: t('rank') }, numInput('rank', 1, 1)) : null,
						form.method !== 'full' ? h(Field, { key: 'a', label: t('alpha') }, numInput('alpha', 1, 1)) : null,
						form.method !== 'full' ? h(Field, { key: 'd', label: t('dropout') }, numInput('dropout', 0.01, 0)) : null,
						h(Field, { key: 'w', label: t('warmup') }, numInput('warmup_ratio', 0.01, 0)),
						h(Field, { key: 's', label: t('scheduler') }, h('select', { className: 'trn-field', value: form.scheduler, onChange: (e) => set({ scheduler: e.target.value }) },
							['linear', 'cosine', 'constant', 'constant_with_warmup'].map((s) => h('option', { key: s, value: s }, s)))),
						h(Field, { key: 'wd', label: t('weight_decay') }, numInput('weight_decay', 0.001, 0)),
						h(Field, { key: 'sd', label: t('seed') }, numInput('seed', 1, 0)),
						h(Field, { key: 'ss', label: t('save_steps') }, numInput('save_steps', 10, 0)),
						h(Field, { key: 'es', label: t('eval_steps') }, numInput('eval_steps', 10, 0)),
					] : null),
				advanced ? h('div', { style: { marginTop: 8 } },
					h('label', { className: 'trn-check' }, h('input', { type: 'checkbox', checked: form.train_on_responses, onChange: (e) => set({ train_on_responses: e.target.checked }) }), t('responses')),
					h('label', { className: 'trn-check' }, h('input', { type: 'checkbox', checked: form.packing, onChange: (e) => set({ packing: e.target.checked }) }), t('packing'))) : null);

			const outputCard = h(Card, { letter: 'O', title: t('output'), sub: t('output.sub') },
				form.method !== 'full' ? h('label', { className: 'trn-check' }, h('input', { type: 'checkbox', checked: true, disabled: true }), t('output.lora')) : null,
				h('label', { className: 'trn-check' }, h('input', { type: 'checkbox', checked: form.merged || form.method === 'full', disabled: form.method === 'full', onChange: (e) => set({ merged: e.target.checked }) }), t('output.merged')),
				h('div', { className: 'trn-row', style: { margin: '6px 0 14px' } },
					h('span', { style: { fontSize: 13 } }, t('output.gguf')),
					h('select', { className: 'trn-field', style: { width: 'auto' }, value: form.gguf, onChange: (e) => set({ gguf: e.target.value }) },
						[['', t('output.gguf.none')], ['q4_k_m', 'Q4_K_M'], ['q5_k_m', 'Q5_K_M'], ['q8_0', 'Q8_0'], ['f16', 'F16']].map(([v, l]) => h('option', { key: v, value: v }, l)))),
				h('div', { className: 'trn-row trn-wrap' },
					h('button', { className: 'trn-btn', onClick: () => yamlRef.current?.click() }, t('yaml.load')),
					h('button', { className: 'trn-btn', onClick: saveYaml, disabled: !repo }, t('yaml.save')),
					h('button', { className: 'trn-btn trn-btn--quiet', onClick: () => setForm({ ...DEFAULT_FORM, node: form.node }) }, t('reset')),
					h('input', { ref: yamlRef, type: 'file', hidden: true, accept: '.yaml,.yml,text/yaml', onChange: (e) => { loadYaml(e.target.files?.[0]); e.target.value = ''; } })));

			const pc = plan?.config?.params;
			const preview = h('aside', { className: 'trn-card trn-preview' },
				h('div', { className: 'trn-row' },
					h('span', { className: 'trn-muted trn-small trn-grow' }, t('preview')),
					checking ? h('span', { className: 'trn-spin trn-run' }) : p ? h('span', { className: `trn-pill ${p.plan === 'refused' ? 'trn-err' : p.plan === 'none' ? 'trn-ok' : 'trn-warn'}` }, p.plan === 'refused' ? t('preview.refused') : p.plan === 'none' ? t('preview.ready') : t('preview.pauses')) : null),
				h('h2', null, base?.name || repo || '…'),
				h('div', { className: 'trn-muted trn-small trn-mono' }, form.dsource === 'upload' ? [form.file, ds?.rows != null ? fmt(t('dataset.rows'), { n: num(ds.rows) }) : ''].filter(Boolean).join(' · ') : form.hf),
				h('div', { className: 'trn-sep' }),
				h('div', { className: 'trn-kv' }, h('span', null, t('preview.method')), h('span', null, `${t(`method.${form.method}`)}${form.method !== 'full' ? ` · r ${form.rank}` : ''}`)),
				h('div', { className: 'trn-kv' }, h('span', null, t('preview.length')), h('span', null, form.useSteps ? `${num(form.max_steps)} ${t('steps').toLowerCase()}` : `${form.epochs} ${t('epochs').toLowerCase()}`)),
				h('div', { className: 'trn-kv' }, h('span', null, t('preview.batch')), h('span', null, `${form.batch} × ${form.grad_accum} = ${effBatch}`)),
				h('div', { className: 'trn-kv' }, h('span', null, t('preview.context')), h('span', null, num(pc?.context ?? form.context))),
				h('div', { className: 'trn-kv' }, h('span', null, t('preview.lr')), h('span', null, String(Number(form.lr)))),
				h('div', { className: 'trn-sep' }),
				h('div', { className: 'trn-kv' }, h('span', null, t('preview.runs_on')), h('span', null, `${form.node || '?'} · GB10 · 128 GB`)),
				h('div', { className: 'trn-kv' }, h('span', null, t('preview.needs')), h('span', null, plan ? `~${gb(plan.need_gb)} of 128 GB` : '')),
				p?.free_gb != null ? h('div', { className: 'trn-kv' }, h('span', null, t('preview.free')), h('span', null, gb(p.free_gb))) : null,
				h('div', { className: 'trn-kv' }, h('span', null, t('preview.engine')), h('span', null, t('preview.engine.value'))),
				h('div', { className: 'trn-kv' }, h('span', null, t('preview.hf')), h('span', null, t('preview.hf.value'))),
				!ready ? h('div', { className: 'trn-note trn-muted', style: { padding: '10px 0' } }, t('preview.missing'))
					: planErr ? h('div', { className: 'trn-note trn-note--err' }, planErr)
					: planText ? h('div', { className: `trn-note ${p.plan === 'none' ? 'trn-note--ok' : p.plan === 'refused' ? 'trn-note--err' : 'trn-note--warn'}` }, planText)
					: h('div', { className: 'trn-note trn-muted' }, t('preview.checking')),
				controls
					? h('button', { className: 'trn-btn trn-btn--primary trn-btn--lg', disabled: !ready || sending || !!planErr || p?.plan === 'refused', onClick: start },
						sending ? t('start.busy') : busy ? t('start.queue') : t('start'))
					: h('div', { className: 'trn-muted trn-small' }, t('start.watch')),
				spark?.held ? h('div', { className: 'trn-muted trn-small', style: { marginTop: 8 } }, spark.held) : null);

			return h('div', { className: 'trn-grid' },
				h('div', { className: 'trn-col' }, methodCard, dataCard, paramsCard, outputCard),
				preview);
		}

		// ------------------------------------------------------------------ Current run / History

		function useRun(id, active) {
			const [run, setRun] = useState(null);
			useEffect(() => {
				if (!id) { setRun(null); return undefined; }
				let alive = true;
				let timer = null;
				const load = async () => {
					try {
						const d = await api(`/run?id=${id}`);
						if (alive) setRun(d.run);
					} catch {}
					if (alive && active) timer = setTimeout(load, FAST_MS);
				};
				load();
				return () => { alive = false; clearTimeout(timer); };
			}, [id, active]);
			return run;
		}

		function RunDetail({ t, id, summary, controls, toast, onReuse, refresh }) {
			const active = ACTIVE.has(summary?.state);
			const run = useRun(id, active) || summary;
			const [log, setLog] = useState(null);
			const [showLog, setShowLog] = useState(false);
			useEffect(() => {
				if (!showLog) return undefined;
				let alive = true;
				let timer = null;
				const load = async () => {
					try {
						const d = await api(`/log?id=${id}&lines=400`);
						if (alive) setLog(d.lines?.length ? d.lines.join('\n') : d.note || t('log.empty'));
					} catch (e) {
						if (alive) setLog(e.message);
					}
					if (alive && active) timer = setTimeout(load, 5000);
				};
				load();
				return () => { alive = false; clearTimeout(timer); };
			}, [showLog, id, active]);
			if (!run) return null;
			const st = run.status || {};
			const total = st.max_steps;
			const pct = total ? Math.min(100, (100 * (st.step || 0)) / total) : null;
			const stop = async () => {
				if (!window.confirm(fmt(t('stop.confirm'), { name: run.name }))) return;
				try { await api('/stop', { method: 'POST', body: { id } }); refresh(); } catch (e) { toast(e.message); }
			};
			const out = run.outputs || {};
			return h('section', { className: 'trn-card' },
				h('div', { className: 'trn-hrow' },
					h('div', { className: 'trn-grow' },
						h('b', { style: { fontWeight: 500, fontSize: 16 } }, run.name),
						h('div', { className: 'trn-muted trn-small' }, [run.config?.model_label, t(`method.${run.config?.method}`), run.node, when(run.started || run.created)].filter(Boolean).join(' · '))),
					h(StateLabel, { t, state: run.state }),
					controls && run.state === 'training' ? h('button', { className: 'trn-btn trn-btn--danger', onClick: stop }, t('stop')) : null),
				active ? h('div', { style: { marginTop: 14 } },
					h('div', { className: `trn-bar ${pct == null ? 'trn-bar--indet' : ''}` }, h('i', { style: pct == null ? {} : { width: `${pct}%` } })),
					h('div', { className: 'trn-row trn-small trn-muted', style: { marginTop: 6 } },
						h('span', { className: 'trn-grow' }, total ? fmt(t('current.step'), { step: num(st.step || 0), total: num(total) }) : st.message || run.note || ''),
						st.eta_s ? h('span', null, fmt(t('current.eta'), { time: dur(st.eta_s) })) : null)) : null,
				h('div', { className: 'trn-stats' },
					h('div', { className: 'trn-stat' }, h('b', null, loss(st.loss ?? st.train_loss) || '–'), h('span', null, t('current.loss'))),
					st.eval_loss != null ? h('div', { className: 'trn-stat' }, h('b', null, loss(st.eval_loss)), h('span', null, t('current.eval'))) : null,
					st.epoch != null ? h('div', { className: 'trn-stat' }, h('b', null, Number(st.epoch).toFixed(2)), h('span', null, t('current.epoch'))) : null,
					st.mem_gb ? h('div', { className: 'trn-stat' }, h('b', null, gb(st.mem_gb)), h('span', null, t('current.memory'))) : null),
				h(LossChart, { t, metrics: run.metrics }),
				run.why && active ? h('div', { className: 'trn-note trn-note--warn' }, run.why) : null,
				run.error ? h('div', { className: 'trn-note trn-note--err' }, run.error) : null,
				run.note && !active ? h('div', { className: 'trn-note trn-muted', style: { padding: 0 } }, run.note) : null,
				Object.keys(out).length ? h('div', { className: 'trn-row trn-wrap', style: { marginTop: 10 } },
					Object.entries(out).map(([k, v]) => h('span', { key: k, className: 'trn-out trn-mono', title: v }, `${t(`out.${k}`)}: ${v}`))) : null,
				h('div', { className: 'trn-row trn-wrap', style: { marginTop: 12 } },
					active ? h('button', { className: 'trn-btn', onClick: () => setShowLog(!showLog) }, showLog ? t('log.hide') : t('log')) : null,
					onReuse ? h('button', { className: 'trn-btn', onClick: () => onReuse(run.config) }, t('history.reuse')) : null),
				showLog ? h('pre', { className: 'trn-log' }, log ?? '…') : null);
		}

		function Current({ t, state, controls, toast, onReuse, refresh }) {
			const runs = state?.runs || [];
			const live = runs.filter((r) => ACTIVE.has(r.state));
			const shown = live.length ? live : runs.slice(0, 1);
			if (!shown.length) {
				return h('div', { className: 'trn-card', style: { textAlign: 'center', padding: '40px 20px' } },
					h('b', { style: { fontWeight: 500 } }, t('current.none')),
					h('div', { className: 'trn-muted' }, t('current.none.sub')));
			}
			return h('div', { className: 'trn-col' }, shown.map((r) => h(RunDetail, { key: r.id, t, id: r.id, summary: r, controls, toast, onReuse, refresh })));
		}

		function History({ t, state, controls, toast, onReuse, refresh }) {
			const runs = state?.runs || [];
			const [open, setOpen] = useState(null);
			if (!runs.length) return h('div', { className: 'trn-card trn-muted', style: { textAlign: 'center', padding: '40px 20px' } }, t('history.none'));
			const del = async (r) => {
				if (!window.confirm(fmt(t('history.delete.confirm'), { name: r.name }))) return;
				try { await api('/delete', { method: 'POST', body: { id: r.id } }); refresh(); } catch (e) { toast(e.message); }
			};
			return h('div', { className: 'trn-hist' }, runs.map((r) => open === r.id
				? h('div', { key: r.id }, h(RunDetail, { t, id: r.id, summary: r, controls, toast, onReuse, refresh }),
					h('button', { className: 'trn-btn trn-btn--quiet', onClick: () => setOpen(null) }, '↑'))
				: h('div', { key: r.id, className: 'trn-card', style: { padding: '12px 16px' } },
					h('div', { className: 'trn-hrow' },
						h('div', { className: 'trn-grow' },
							h('b', { style: { fontWeight: 500 } }, r.name),
							h('div', { className: 'trn-muted trn-small' }, [r.config?.model_label, r.node, when(r.ended || r.started || r.created),
								(r.status?.train_loss ?? r.status?.loss) != null ? fmt(t('history.final'), { loss: loss(r.status.train_loss ?? r.status.loss) }) : ''].filter(Boolean).join(' · '))),
						Object.keys(r.outputs || {}).map((k) => h('span', { key: k, className: 'trn-out' }, t(`out.${k}`))),
						h(StateLabel, { t, state: r.state }),
						h('button', { className: 'trn-btn', onClick: () => setOpen(r.id) }, t('history.open')),
						controls && !ACTIVE.has(r.state) ? h('button', { className: 'trn-btn trn-btn--quiet trn-btn--danger', onClick: () => del(r) }, t('history.delete')) : null))));
		}

		// ------------------------------------------------------------------ page

		function TrainPage({ t, feed }) {
			const snap = useFeed(feed);
			const state = snap.state;
			const controls = state?.controls === true;
			const runs = state?.runs || [];
			const live = runs.find((r) => ACTIVE.has(r.state));
			const [tab, setTab] = useState(live ? 'current' : 'configure');
			const [toastText, setToast] = useState('');
			const toastTimer = useRef(null);
			const [form, setFormState] = useState(() => ({ ...DEFAULT_FORM, ...store.get(FORM_KEY, {}) }));
			const setForm = useCallback((fn) => setFormState((f) => {
				const next = typeof fn === 'function' ? fn(f) : fn;
				store.set(FORM_KEY, next);
				return next;
			}), []);
			const toast = (text) => {
				setToast(text);
				clearTimeout(toastTimer.current);
				toastTimer.current = setTimeout(() => setToast(''), 6000);
			};
			const hold = state?.hold;
			const status = snap.error && !state ? h('span', { className: 'trn-pill trn-err' }, h('span', { className: 'trn-dot' }), t('sparks.unknown'))
				: hold?.node ? h('span', { className: 'trn-pill trn-run' }, h('span', { className: 'trn-spin' }), fmt(t('sparks.training'), { node: hold.node }))
				: state ? h('span', { className: 'trn-pill trn-ok' }, h('span', { className: 'trn-dot' }), t('sparks.idle')) : null;
			const onReuse = (cfg) => { setForm(fromConfig(cfg, state?.bases || [])); setTab('configure'); };
			const tabs = [['configure', t('tab.configure'), null], ['current', t('tab.current'), live ? '●' : null], ['history', t('tab.history'), runs.length || null]];
			const body = !snap.loaded ? h('div', { className: 'trn-muted' }, '…')
				: !state ? h('div', { className: 'trn-note trn-note--err' }, snap.error || t('sparks.unknown'))
				: tab === 'configure' ? h(Configure, { t, state, controls, toast, form, setForm, onStarted: () => { feed.refresh(); setTab('current'); } })
				: tab === 'current' ? h(Current, { t, state, controls, toast, onReuse, refresh: feed.refresh })
				: h(History, { t, state, controls, toast, onReuse, refresh: feed.refresh });
			return h('div', { className: 'trn-page' },
				h('style', null, CSS),
				h('div', { className: 'trn-scroll' },
					h('div', { className: 'trn-content' },
						h('header', { className: 'trn-head' },
							h('div', null, h('h1', null, t('title')), h('div', { className: 'trn-sub' }, t('subtitle'))),
							h('div', { className: 'trn-row' }, status)),
						h('nav', { className: 'trn-tabs', role: 'tablist' }, tabs.map(([id, label, badge]) => h('button', {
							key: id, role: 'tab', 'aria-selected': tab === id, onClick: () => setTab(id),
						}, label, badge != null ? h('small', null, String(badge)) : null))),
						snap.error && state ? h('div', { className: 'trn-note trn-note--err' }, snap.error) : null,
						body)),
				toastText ? h('div', { className: 'trn-toast', role: 'status' }, toastText) : null);
		}

		// ------------------------------------------------------------------ sidebar badge

		function installBadge(feed, t) {
			const style = document.createElement('style');
			style.textContent = `nav[aria-label="Global panels"]>button[data-train-badge]::after{content:attr(data-train-badge);margin-left:auto;padding-right:6px;font-size:12px;color:var(--dsw-alias-state-business-primary);font-variant-numeric:tabular-nums}`;
			document.head.appendChild(style);
			const mark = (snap) => {
				const run = (snap.state?.runs || []).find((r) => RUNNING.has(r.state));
				if (!run) return '';
				const st = run.status || {};
				return st.max_steps ? `${Math.floor((100 * (st.step || 0)) / st.max_steps)}%` : '…';
			};
			const paint = () => {
				const row = document.querySelector(`nav[aria-label="Global panels"]>button[aria-label="${t('panel')}"]`);
				if (!row) return;
				const text = row.offsetWidth > 120 ? mark(feed.snap) : '';
				if (text) { if (row.getAttribute('data-train-badge') !== text) row.setAttribute('data-train-badge', text); }
				else row.removeAttribute('data-train-badge');
			};
			const off = feed.subscribe(paint);
			const observer = new MutationObserver(paint);
			observer.observe(document.body, { childList: true, subtree: true });
			return () => { off(); observer.disconnect(); style.remove(); };
		}

		// ------------------------------------------------------------------ plugin

		function apply(ctx) {
			if (typeof window !== 'undefined') { const panels = (window.__vertexPanels ??= []); if (!panels.some(([id]) => id === PANEL_ID)) panels.push([PANEL_ID, 'Train']); }
			ctx.effect(() => {
				const disposers = [];
				try {
					for (const [locale, dict] of DICTIONARIES) disposers.push(ctx.locale.register(NS, locale, dict));
				} catch (error) {
					for (const dispose of disposers.reverse()) dispose();
					throw error;
				}
				return () => { for (const dispose of disposers) dispose(); };
			}, 'train: dictionaries');

			const t = ctx.locale.bind(NS);

			/** Shown in a dsh of one's own while the console is not configured (Host `setup`). */
			function SetupPage({ setup }) {
				return h('div', { style: { padding: '32px', maxWidth: '640px', lineHeight: 1.5 } },
					h('h2', null, 'Train: not configured'),
					h('p', null, 'Train fine-tunes through a Spark Console that runs train.py and Unsloth Studio. Set these variables in the environment dsh starts with, then restart dsh:'),
					h('ul', null, setup.map((name) => h('li', { key: name }, h('code', null, name)))));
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
							disposers.push(ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 32, label: () => t('panel') }, Icon)));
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
							order: 32,
							label: () => t('panel'),
						}, Icon)));
						disposers.push(ctx.slots.inject('main', () => ctx.slots.register({
							name: 'main',
							key: PANEL_ID,
							inject: () => ({ t, feed }),
						}, TrainPage)));
					});
				return () => {
					alive = false;
					for (const dispose of disposers) if (typeof dispose === 'function') dispose();
				};
			}, 'train: sidebar panel');
		}

		if (typeof globalThis !== 'undefined') globalThis.__trainTest = { toConfig, fromConfig, toYaml, parseYaml, fromYaml, applyDefaults, DEFAULT_FORM };
		return { inject: ['slots', 'locale'], apply };
	},
});
