/**
 * hello-mod: the Client half, run by dsh Web in the browser.
 *
 * dsh Web loads this file through `window.__ModuleLoader__` (package.json
 * `dsh.client`). It adds a "Hello mod" row to the left sidebar and the page it
 * opens, which calls the Host half's route. React comes from dsh, by name.
 */
window.__ModuleLoader__.load({
	id: '@vertex-harness/hello-mod',
	factory: (require) => {
		const React = require('react');
		const h = React.createElement;

		function Page() {
			const [answer, setAnswer] = React.useState(null);
			const [name, setName] = React.useState('');
			const ask = async () => {
				const response = await fetch(`/api/hello-mod/hello?name=${encodeURIComponent(name)}`, { credentials: 'same-origin' });
				setAnswer((await response.json()).hello);
			};
			return h('div', { style: { padding: 32, maxWidth: 560, lineHeight: 1.5 } },
				h('h2', null, 'Hello mod'),
				h('p', null, 'A page added by a plugin, without changing DeepSeek Harness.'),
				h('input', { value: name, placeholder: 'Your name', onChange: (e) => setName(e.target.value), 'aria-label': 'Name' }),
				' ',
				h('button', { type: 'button', onClick: ask }, 'Say hello'),
				answer ? h('p', { 'data-testid': 'hello-answer' }, answer) : null);
		}

		const Icon = () => h('svg', { viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, 'aria-hidden': true },
			h('circle', { cx: 12, cy: 12, r: 8.5 }), h('path', { d: 'M9 10h.01M15 10h.01M8.5 14.5c2 2 5 2 7 0' }));

		return {
			inject: ['slots'],
			apply(ctx) {
				ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: 'hello-mod', order: 90, label: () => 'Hello mod' }, Icon));
				ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'hello-mod' }, Page));
			},
		};
	},
});
