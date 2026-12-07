/**
 * subagent-models: Client half, the Custom subagents chip of the composer.
 *
 * Sits in `conversation.input.left` (the composer toolbar, beside the branch
 * picker), so it is there on a new chat as on one already going. It reads
 * "Custom subagents: Off" or "Custom subagents: <model>"; a click opens a small menu: Off,
 * then the models the Host half offers (`/api/subagent-models/state`),
 * grouped by provider, with a check on the current one. A pick is saved with
 * `POST /api/subagent-models/act`. A sub-agent's own session shows its chat's
 * choice, read-only. Nothing shows when no other model is configured.
 *
 * Conventions of this deployment: `window.__ModuleLoader__`, en/zh
 * dictionaries through the injected `locale`, `--dsw-alias-*` theme tokens.
 */
window.__ModuleLoader__.load({
	id: '@local/subagent-models',
	factory: (require) => {
		const React = require('react');
		const h = React.createElement;
		const NS = 'subagent-models';
		const STATE_PATH = '/api/subagent-models/state';
		const ACT_PATH = '/api/subagent-models/act';
		const SLOT = 'conversation.input.left';

		const en = {
			'chip.off': 'Custom subagents: Off',
			'chip.on': 'Custom subagents: {name}',
			'chip.title': 'Custom subagents run on another model you pick. Off: subagents still run, on this chat\'s model.',
			'chip.readOnly': 'Set by the chat that started this sub-agent',
			'menu.label': 'Custom subagent model',
			'menu.off': 'Off',
			'menu.offHint': 'Subagents still run, on this chat\'s model',
			'menu.fixed': 'Not available in this chat: start a new chat to use it',
			'menu.hint': 'The main agent keeps quick steps and may hand self-contained tasks (research, a scoped change, a review) to a sub-agent on this model.',
			'menu.error': 'Could not save: {message}',
		};
		const zh = {
			'chip.off': '自定义子代理：关闭',
			'chip.on': '自定义子代理：{name}',
			'chip.title': '允许主代理把较重的任务交给其他模型上的子代理',
			'chip.readOnly': '由启动此子代理的对话设置',
			'menu.label': '子代理模型',
			'menu.off': '关闭',
			'menu.offHint': '子代理使用本对话的模型',
			'menu.fixed': '本对话不可用：请新建对话后使用',
			'menu.hint': '主代理自己完成简单步骤，可把独立的任务（调研、限定范围的修改、评审）交给该模型上的子代理。',
			'menu.error': '保存失败：{message}',
		};
		const DICTIONARIES = [['en', en], ['zh', zh]];

		const CSS = `
.sam-trigger{display:inline-flex;align-items:center;gap:6px;max-width:320px;height:26px;padding:0 6px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}
.sam-trigger:hover:not(:disabled),.sam-trigger[aria-expanded=true]{background:var(--dsw-alias-bg-layer-2)}
.sam-trigger:disabled{cursor:default;opacity:.75}
.sam-trigger--on{color:var(--dsw-alias-label-primary)}
.sam-trigger--on .sam-icon{color:var(--dsw-alias-brand-primary,#4d6bfe)}
.sam-icon{flex:none;width:14px;height:14px;color:var(--dsw-alias-label-secondary)}
.sam-name{overflow:hidden;text-overflow:ellipsis}
.sam-caret{flex:none;width:10px;height:10px;color:var(--dsw-alias-label-tertiary)}
.sam-pop{position:fixed;z-index:9200;width:300px;max-width:calc(100vw - 24px);display:flex;flex-direction:column;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);border-radius:12px;box-shadow:0 16px 40px rgba(0,0,0,.28);color:var(--dsw-alias-label-primary);font-size:13px;overflow:hidden}
.sam-list{flex:1 1 auto;min-height:0;overflow:auto;padding:6px}
.sam-head{padding:8px 8px 4px;color:var(--dsw-alias-label-tertiary);font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.04em}
.sam-row{box-sizing:border-box;display:flex;align-items:center;gap:8px;width:100%;min-height:32px;padding:4px 8px;border:0;border-radius:8px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.sam-row:hover:not(:disabled),.sam-row[aria-selected=true]{background:var(--dsw-alias-bg-layer-2)}
.sam-row:disabled{cursor:default;color:var(--dsw-alias-label-tertiary)}
.sam-row .sam-name{flex:1 1 auto;min-width:0;white-space:nowrap}
.sam-sub{flex:none;max-width:45%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary);font-size:11px}
.sam-check{flex:none;width:14px;color:var(--dsw-alias-brand-primary,#4d6bfe)}
.sam-foot{padding:8px 14px 10px;border-top:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
.sam-error{padding:8px 14px;color:var(--dsw-alias-state-error-primary,#cf222e);font-size:12px;line-height:16px;border-top:1px solid var(--dsw-alias-border-l1)}
`;

		function Glyph() {
			// A node handing work to two others.
			return h('svg', { className: 'sam-icon', viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', 'aria-hidden': 'true' },
				h('circle', { cx: 4, cy: 8, r: 2 }),
				h('circle', { cx: 12, cy: 3.5, r: 1.8 }),
				h('circle', { cx: 12, cy: 12.5, r: 1.8 }),
				h('path', { d: 'M5.8 7.1l4.4-2.6M5.8 8.9l4.4 2.6' }));
		}

		function Caret() {
			return h('svg', { className: 'sam-caret', viewBox: '0 0 16 16', fill: 'currentColor', 'aria-hidden': 'true' },
				h('path', { d: 'M4.427 7.427l3.396 3.396a.25.25 0 00.354 0l3.396-3.396A.25.25 0 0011.396 7H4.604a.25.25 0 00-.177.427z' }));
		}

		async function call(path, body) {
			const response = await fetch(path, body
				? { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-harness': '1' }, body: JSON.stringify(body) }
				: { cache: 'no-store', credentials: 'same-origin' });
			const value = await response.json().catch(() => ({}));
			if (!response.ok) throw new Error(value.error || `HTTP ${response.status}`);
			return value;
		}

		function SubagentPicker({ sessionId, t }) {
			const [info, setInfo] = React.useState(null);
			const [open, setOpen] = React.useState(false);
			const [busy, setBusy] = React.useState(false);
			const [failure, setFailure] = React.useState('');
			const [pos, setPos] = React.useState(null);
			const triggerRef = React.useRef(null);
			const popRef = React.useRef(null);

			const load = React.useCallback(() => {
				if (typeof sessionId !== 'string' || sessionId === '') return Promise.resolve();
				const query = `${STATE_PATH}?${new URLSearchParams({ sessionId })}`;
				return call(query).then((body) => setInfo(body), () => {});
			}, [sessionId]);

			React.useEffect(() => {
				setInfo(null);
				setOpen(false);
				setFailure('');
				void load();
			}, [load]);

			React.useEffect(() => {
				if (!open) return undefined;
				const onDown = (event) => {
					if (popRef.current?.contains(event.target) || triggerRef.current?.contains(event.target)) return;
					setOpen(false);
				};
				const onKey = (event) => { if (event.key === 'Escape') setOpen(false); };
				document.addEventListener('mousedown', onDown);
				document.addEventListener('keydown', onKey);
				return () => {
					document.removeEventListener('mousedown', onDown);
					document.removeEventListener('keydown', onKey);
				};
			}, [open]);

			if (info === null) return null;
			const routes = Array.isArray(info.routes) ? info.routes : [];
			const choice = info.choice ?? { enabled: false };
			if (routes.length === 0 && !choice.enabled) return null;
			const current = choice.enabled ? routes.find((r) => r.provider === choice.provider && r.model === choice.model) : null;
			const label = choice.enabled ? t('chip.on', { name: current?.name ?? choice.model }) : t('chip.off');

			const pick = async (next) => {
				setBusy(true);
				setFailure('');
				try {
					setInfo(await call(ACT_PATH, { sessionId, ...next }));
					setOpen(false);
				} catch (error) {
					setFailure(t('menu.error', { message: error.message }));
				} finally {
					setBusy(false);
				}
			};

			const toggle = () => {
				if (open) { setOpen(false); return; }
				const r = triggerRef.current?.getBoundingClientRect();
				if (r) {
					const width = Math.min(300, window.innerWidth - 24);
					const left = Math.max(12, Math.min(r.left, window.innerWidth - width - 12));
					const below = window.innerHeight - r.bottom;
					setPos(below > 300 || below > r.top
						? { left, top: r.bottom + 6, maxHeight: Math.min(420, below - 18) }
						: { left, bottom: window.innerHeight - r.top + 6, maxHeight: Math.min(420, r.top - 18) });
				}
				setFailure('');
				setOpen(true);
				void load();
			};

			const groups = [];
			for (const route of routes) {
				let group = groups.find((g) => g.provider === route.provider);
				if (!group) groups.push(group = { provider: route.provider, name: route.providerName || route.provider, routes: [] });
				group.routes.push(route);
			}

			const pop = open && pos !== null
				? h('div', { className: 'sam-pop', ref: popRef, style: pos, role: 'dialog', 'aria-label': t('menu.label'), 'data-testid': 'subagent-models-menu' },
					h('div', { className: 'sam-list', role: 'listbox' },
						h('button', {
							type: 'button', className: 'sam-row', role: 'option', disabled: busy,
							'aria-selected': !choice.enabled, title: t('menu.offHint'),
							onClick: () => void pick({ enabled: false }),
						},
						h('span', { className: 'sam-check' }, choice.enabled ? '' : '✓'),
						h('span', { className: 'sam-name' }, t('menu.off'))),
						groups.map((group) => h(React.Fragment, { key: group.provider },
							h('div', { className: 'sam-head' }, group.name),
							group.routes.map((route) => {
								const selected = choice.enabled && route.provider === choice.provider && route.model === choice.model;
								return h('button', {
									key: route.model, type: 'button', className: 'sam-row', role: 'option',
									'aria-selected': selected, disabled: busy || route.allowed === false,
									title: route.allowed === false ? t('menu.fixed') : `${route.provider} / ${route.model}`,
									onClick: () => void pick({ enabled: true, provider: route.provider, model: route.model }),
								},
								h('span', { className: 'sam-check' }, selected ? '✓' : ''),
								h('span', { className: 'sam-name' }, route.name || route.model),
								route.name && route.name !== route.model ? h('span', { className: 'sam-sub' }, route.model) : null);
							})))),
					failure ? h('div', { className: 'sam-error', role: 'alert' }, failure) : null,
					h('div', { className: 'sam-foot' }, t('menu.hint')))
				: null;

			const trigger = h('button', {
				type: 'button',
				ref: triggerRef,
				className: `sam-trigger${choice.enabled ? ' sam-trigger--on' : ''}`,
				'aria-expanded': open,
				'aria-haspopup': 'listbox',
				disabled: Boolean(info.readOnly),
				title: info.readOnly ? t('chip.readOnly') : t('chip.title'),
				onClick: toggle,
				'data-testid': 'subagent-models-trigger',
			},
			h(Glyph),
			h('span', { className: 'sam-name' }, label),
			info.readOnly ? null : h(Caret));

			return h(React.Fragment, null, h('style', null, CSS), trigger, pop);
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
				return () => { for (const dispose of disposers) dispose(); };
			}, 'subagent-models: dictionaries');
			const t = ctx.locale.bind(NS);
			ctx.slots.inject(SLOT, () => ctx.slots.register({
				name: SLOT,
				id: 'subagent-models',
				order: 7,
				inject: () => ({ t }),
			}, SubagentPicker));
		}

		return { inject: ['slots', 'locale'], apply };
	},
});
