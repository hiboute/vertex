/**
 * Tests for the llm-stream-retry Host half: `node test.mjs`.
 *
 * Drives the `agent/request-error` listener through a stub Cordis context and a
 * stub agent session. No dsh, no network, no real timers beyond milliseconds.
 */
import assert from 'node:assert/strict';
import { apply, backoffDelay, isTruncatedStream, resolveConfig, shouldRecover } from './index.js';

const LITELLM_DROP = 'litellm.APIConnectionError: APIConnectionError: Hosted_vllmException - Response payload is not completed: <TransferEncodingError: 400, message=\'Not enough data to satisfy transfer length header.\'>';

let passed = 0;
async function test(name, fn) {
	await fn();
	passed += 1;
	console.log(`ok ${passed} - ${name}`);
}

/** A Cordis context stub: records the listener, keeps the effect disposer. */
function stubCtx() {
	const listeners = new Map();
	const disposers = [];
	return {
		ctx: {
			on(name, fn) {
				listeners.set(name, fn);
				return () => listeners.delete(name);
			},
			effect(fn) {
				const disposer = fn();
				disposers.push(disposer);
				return disposer;
			},
			logger: { info() {}, warn() {} },
		},
		listeners,
		disposers,
	};
}

/** An agent stub whose session records every appended event. */
function stubAgent(id) {
	const events = [];
	return { agent: { id, session: { append(type, data) { events.push({ type, data }); } } }, events };
}

const policy = { mode: 'normal', retryableCodes: ['EMPTY_RESPONSE', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT'] };
const fast = { maxRetries: 2, initialDelayMs: 1, maxDelayMs: 2, jitterRatio: 0 };

function payload(overrides = {}) {
	const { agent, events } = stubAgent('agent-1');
	return {
		agent,
		events,
		turn: 1,
		step: 1,
		provider: 'litellm',
		failure: { message: LITELLM_DROP, code: 'INVALID_REQUEST' },
		retryPolicy: policy,
		signal: new AbortController().signal,
		...overrides,
	};
}

const never = () => Promise.resolve('downstream');

//#region signatures and policy

await test('the reported LiteLLM truncated body is recognised', () => {
	assert.equal(isTruncatedStream(LITELLM_DROP), true);
	assert.equal(isTruncatedStream('stream ended before the terminal event'), true);
	assert.equal(isTruncatedStream('Incomplete chunked read'), true);
	assert.equal(isTruncatedStream('ECONNRESET'), true);
	assert.equal(isTruncatedStream('socket hang up'), true);
});

await test('a genuine request rejection is not a dropped stream', () => {
	assert.equal(isTruncatedStream('400: invalid request: image is too large'), false);
	assert.equal(isTruncatedStream('the current model does not support images'), false);
	assert.equal(isTruncatedStream(''), false);
	assert.equal(isTruncatedStream(undefined), false);
});

await test('recovers the INVALID_REQUEST a truncated body produces', () => {
	assert.equal(shouldRecover({ message: LITELLM_DROP, code: 'INVALID_REQUEST' }, policy), true);
});

await test('steps aside for codes the provider policy already retries', () => {
	assert.equal(shouldRecover({ message: LITELLM_DROP, code: 'TRANSPORT' }, policy), false);
	assert.equal(shouldRecover({ message: LITELLM_DROP, code: 'TIMEOUT' }, policy), false);
});

await test('steps aside in always mode, where the shipped executor owns every failure', () => {
	assert.equal(shouldRecover({ message: LITELLM_DROP, code: 'INVALID_REQUEST' }, { mode: 'always' }), false);
});

await test('permanent codes are never retried, whatever the text says', () => {
	for (const code of ['ABORTED', 'AUTH', 'QUOTA', 'CONTEXT_WINDOW_EXCEEDED', 'INVALID_CREDENTIAL', 'MISSING_CREDENTIAL', 'UNKNOWN_MODEL']) {
		assert.equal(shouldRecover({ message: `${LITELLM_DROP} ${code}`, code }, policy), false, code);
	}
});

await test('backoff stays inside the configured bounds', () => {
	const settings = resolveConfig({ maxRetries: 4, initialDelayMs: 1000, maxDelayMs: 15000, jitterRatio: 0.2 });
	for (let retry = 1; retry <= 6; retry += 1) {
		for (const random of [0, 0.5, 1]) {
			const delay = backoffDelay(settings, retry, () => random);
			assert.ok(delay > 0 && delay <= 15000, `${retry}/${random}: ${delay}`);
		}
	}
});

await test('config refuses unknown keys and bad values', () => {
	assert.throws(() => resolveConfig({ maxRetry: 3 }), /unknown config key/);
	assert.throws(() => resolveConfig({ maxRetries: -1 }), /maxRetries/);
	assert.throws(() => resolveConfig({ initialDelayMs: 0 }), /initialDelayMs/);
	assert.throws(() => resolveConfig({ initialDelayMs: 20, maxDelayMs: 10 }), /initialDelayMs/);
	assert.throws(() => resolveConfig({ jitterRatio: 2 }), /jitterRatio/);
	assert.deepEqual(resolveConfig(), resolveConfig({}));
});

//#endregion

//#region the listener

await test('first dropped stream: schedules a retry and records it durably', async () => {
	const { ctx, listeners } = stubCtx();
	apply(ctx, fast);
	const call = payload();
	const decision = await listeners.get('agent/request-error')(call, never);
	assert.deepEqual(decision, { kind: 'retry' });
	assert.deepEqual(call.events.map((e) => e.type), ['llm/retry', 'llm/retry-started']);
	const scheduled = call.events[0].data;
	assert.equal(scheduled.retry, 1);
	assert.equal(scheduled.maxRetries, 2);
	assert.equal(scheduled.mode, 'normal');
	assert.equal(scheduled.provider, 'litellm');
	assert.equal(scheduled.turn, 1);
	assert.equal(scheduled.step, 1);
	assert.equal(scheduled.failure.code, 'INVALID_REQUEST');
	assert.equal(typeof scheduled.retryId, 'string');
	assert.deepEqual(call.events[1].data, { retryId: scheduled.retryId, turn: 1, step: 1, retry: 1 });
});

await test('the chain keeps its retry id and counts up within the step', async () => {
	const { ctx, listeners } = stubCtx();
	apply(ctx, fast);
	const call = payload();
	const listener = listeners.get('agent/request-error');
	await listener(call, never);
	await listener(call, never);
	const ids = call.events.filter((e) => e.type === 'llm/retry').map((e) => e.data.retryId);
	assert.equal(ids.length, 2);
	assert.equal(ids[0], ids[1]);
	assert.deepEqual(call.events.filter((e) => e.type === 'llm/retry').map((e) => e.data.retry), [1, 2]);
});

await test('an exhausted budget hands the failure to the next policy', async () => {
	const { ctx, listeners } = stubCtx();
	apply(ctx, fast);
	const call = payload();
	const listener = listeners.get('agent/request-error');
	let downstream = 0;
	const next = async () => { downstream += 1; return 'downstream'; };
	assert.deepEqual(await listener(call, next), { kind: 'retry' });
	assert.deepEqual(await listener(call, next), { kind: 'retry' });
	assert.equal(await listener(call, next), 'downstream');
	assert.equal(downstream, 1);
	assert.equal(call.events.filter((e) => e.type === 'llm/retry').length, 2);
});

await test('a new step gets a fresh budget', async () => {
	const { ctx, listeners } = stubCtx();
	apply(ctx, fast);
	const call = payload();
	const listener = listeners.get('agent/request-error');
	await listener(call, never);
	await listener(call, never);
	const nextStep = { ...call, turn: 1, step: 2 };
	assert.deepEqual(await listener(nextStep, never), { kind: 'retry' });
	const scheduled = call.events.at(-2);
	assert.equal(scheduled.type, 'llm/retry');
	assert.equal(scheduled.data.step, 2);
	assert.equal(scheduled.data.retry, 1);
});

await test('a failure whose policy owns it is left to that policy', async () => {
	const { ctx, listeners } = stubCtx();
	apply(ctx, fast);
	const call = payload({ failure: { message: LITELLM_DROP, code: 'TRANSPORT' } });
	assert.equal(await listeners.get('agent/request-error')(call, never), 'downstream');
	assert.deepEqual(call.events, []);
});

await test('cancellation during the wait retries nothing', async () => {
	const { ctx, listeners } = stubCtx();
	apply(ctx, { ...fast, initialDelayMs: 50, maxDelayMs: 50 });
	const abort = new AbortController();
	const call = payload({ signal: abort.signal });
	const pending = listeners.get('agent/request-error')(call, never);
	abort.abort(new Error('user stopped'));
	assert.equal(await pending, 'downstream');
	assert.deepEqual(call.events.map((e) => e.type), ['llm/retry']);
});

await test('disposal aborts a scheduled wait', async () => {
	const { ctx, listeners, disposers } = stubCtx();
	apply(ctx, { ...fast, initialDelayMs: 50, maxDelayMs: 50 });
	const call = payload();
	const pending = listeners.get('agent/request-error')(call, never);
	await disposers[0]();
	assert.equal(await pending, 'downstream');
	assert.equal(listeners.has('agent/request-error'), false);
});

await test('a closed session does not stop the retry', async () => {
	const { ctx, listeners } = stubCtx();
	apply(ctx, fast);
	const call = payload();
	call.agent.session.append = () => { throw new Error('session closed'); };
	assert.deepEqual(await listeners.get('agent/request-error')(call, never), { kind: 'retry' });
});

//#endregion

console.log(`${passed} passed`);
