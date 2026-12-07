// hello-mod's Host half against stand-ins for the two Cordis services it uses.
import assert from 'node:assert/strict';
import test from 'node:test';
import { apply, greeting, inject } from './index.js';

test('it asks for the services it uses, and nothing else', () => {
	assert.deepEqual(inject, ['connection', 'tools']);
});

test('the route and the tool give the same greeting', async () => {
	const routes = new Map();
	const tools = new Map();
	await apply({
		connection: { fetch: { register: (route) => { routes.set(route.path, route); return () => routes.delete(route.path); } } },
		tools: { register: (tool) => { tools.set(tool.name, tool); return () => tools.delete(tool.name); } },
	});
	const route = routes.get('/api/hello-mod/hello');
	assert.deepEqual(route.methods, ['GET']);
	const answer = await (await route.fetch(new Request('http://dsh.local/api/hello-mod/hello?name=Ada'))).json();
	assert.equal(answer.hello, 'Hello, Ada, from hello-mod.');
	assert.equal(answer.from, '@vertex-harness/hello-mod');
	const tool = tools.get('hello_mod');
	assert.equal(await tool.execute({ name: 'Ada' }, {}), answer.hello);
	assert.equal(greeting(''), 'Hello, world, from hello-mod.');
});
