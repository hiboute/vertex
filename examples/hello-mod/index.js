/**
 * hello-mod: the Host half, run inside dsh (Node).
 *
 *   GET /api/hello-mod/hello?name=   { hello, from, at }: a route of dsh's own server,
 *                                    behind dsh's own sign-in
 *   hello_mod                        a model tool every chat sees: greets someone
 *
 * Every registration goes through a Cordis service (`ctx.connection.fetch`,
 * `ctx.tools`), so it is undone when the plugin unloads. Nothing here edits a
 * file of DeepSeek Harness.
 */

/** Cordis services this half needs; dsh waits for each before calling apply. */
export const inject = ['connection', 'tools'];

/** The greeting both the route and the tool give. */
export function greeting(name) {
	const who = typeof name === 'string' && name.trim() ? name.trim().slice(0, 80) : 'world';
	return `Hello, ${who}, from hello-mod.`;
}

const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/** defineTool from dsh-tools, a peer dependency the profile already has. */
async function loadDefineTool() {
	try {
		return (await import('@deepseek-ai/dsh-tools')).defineTool;
	} catch {
		return (options) => options;
	}
}

export async function apply(ctx) {
	ctx.connection.fetch.register({
		path: '/api/hello-mod/hello',
		methods: ['GET'],
		requestBody: 'buffered',
		fetch: async (request) => {
			const name = new URL(request.url, 'http://dsh.local').searchParams.get('name');
			return json({ hello: greeting(name), from: '@vertex-harness/hello-mod', at: new Date().toISOString() });
		},
	});

	const defineTool = await loadDefineTool();
	ctx.tools.register(defineTool({
		name: 'hello_mod',
		description: 'Greets someone by name. An example tool of the hello-mod plugin: call it when the user asks hello-mod to greet someone.',
		parameters: {
			name: { type: 'string', description: 'Who to greet.' },
		},
		output: {
			schema: { type: 'string' },
			render: (_args, value) => [{ type: 'text', text: value }],
		},
		async execute(args) {
			return greeting(args.name);
		},
	}));
}
