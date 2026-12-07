/**
 * llm-stream-retry: Host half of the stream-recovery bundle.
 *
 * The failure this bundle exists for: the Spark's engine ends an answer's
 * response body early (under load, or when the tunnel to it drops), so
 * LiteLLM's HTTP client reports a truncated body, "Response payload is not
 * completed: <TransferEncodingError: 400, ... 'Not enough data to satisfy
 * transfer length header.'>", and dsh's pi-ai adapter classifies that text by
 * the "400" in it as INVALID_REQUEST. dsh's shipped retry executor
 * (dsh-llm-retry, normal mode) retries EMPTY_RESPONSE, RATE_LIMIT, SERVER,
 * TIMEOUT and TRANSPORT, not INVALID_REQUEST, so the turn fails and the chat
 * stops until someone types "continue".
 *
 * This plugin listens on the same open-step extension point as dsh-llm-retry
 * (`agent/request-error`) and, for a failure whose text is a dropped stream and
 * whose code the provider's own policy does not claim, schedules a bounded
 * retry in the same open turn. The failed attempt was already settled as a
 * non-surface `assistant/attempt`, so nothing of it reaches the model or the
 * visible history: the retried request is rebuilt from durable history exactly
 * like the first one.
 *
 * Each scheduled retry is recorded in the session log as `llm/retry` then
 * `llm/retry-started`, the events dsh's chat renders as its "retrying in N s"
 * row, so a recovery is visible instead of looking like a hang.
 *
 * The bundle's cordis.patch.yml also lowers the Host's `maxActiveSubagents`
 * from dsh's 8 to 3: the drops above are what one Spark does when asked for
 * half a dozen long streams at once. Settings -> Subagent still wins over it.
 *
 * See README.md for the retry budget, configuration and tests.
 */

import { randomUUID } from 'node:crypto';

/** Cordis service: the Agent loop that dispatches `agent/request-error`. */
export const inject = ['agents'];

export const name = 'llm-stream-retry';

/**
 * The retry budget, overridable from the profile patch by row id (a patch
 * replaces the whole config, so restate every key you change).
 */
export const DEFAULT_CONFIG = Object.freeze({
	maxRetries: 4,
	initialDelayMs: 1_000,
	maxDelayMs: 15_000,
	jitterRatio: 0.2,
});

/**
 * Failure texts that mean "the response body ended before it was complete".
 * LiteLLM wraps the transport error in its own APIConnectionError text, which
 * is why the LiteLLM spellings come first. A genuine request rejection
 * ("invalid request", a 400 about a parameter, an image too large) carries none
 * of these, so it is left to fail as before.
 */
const TRUNCATED_STREAM_PATTERNS = [
	// LiteLLM's wording when the engine's response body ends early.
	/response payload is not completed/i,
	/transferencodingerror/i,
	/not enough data to satisfy transfer length header/i,
	// Other HTTP client spellings of the same truncation.
	/incomplete chunked read/i,
	/chunked encoding error/i,
	/peer closed connection without sending complete message body/i,
	/response ended prematurely/i,
	/premature close/i,
	/other side closed/i,
	/socket hang up/i,
	/server disconnected/i,
	/remote ?protocol ?error/i,
	/connection (?:reset|aborted|closed) by peer/i,
	// pi-ai's own transport wording, and the socket errors underneath it.
	/stream ended (?:before|without)/i,
	/\bECONN(?:RESET|ABORTED|REFUSED)\b/i,
	/\bEPIPE\b/i,
	/\bfetch failed\b/i,
	// LiteLLM's wrapper for all of the above.
	/\bAPIConnectionError\b/i,
];

/**
 * Codes a retry cannot fix, whatever the message says: the credential, quota,
 * context and request-shape failures are permanent for this attempt.
 * CONTEXT_WINDOW_EXCEEDED is left to dsh's compaction recovery.
 */
const NON_TRANSIENT_CODES = new Set([
	'ABORTED',
	'AUTH',
	'QUOTA',
	'ACCOUNT_QUOTA',
	'CONTEXT_WINDOW_EXCEEDED',
	'INVALID_CREDENTIAL',
	'MISSING_CREDENTIAL',
	'UNKNOWN_MODEL',
	'UNSUPPORTED_OPTION',
	'IMAGE_OFFLOAD_REQUIRED',
]);

/** Longest timer delay Node accepts, so a bad config cannot overflow. */
const MAX_TIMER_DELAY_MS = 2 ** 31 - 1;

/**
 * Validate and default the plugin config.
 * @param config - the row's config; unknown keys are refused.
 * @returns an immutable, fully defaulted config.
 */
export function resolveConfig(config = {}) {
	const merged = { ...DEFAULT_CONFIG };
	for (const key of Object.keys(config ?? {})) {
		if (!(key in DEFAULT_CONFIG)) throw new Error(`llm-stream-retry: unknown config key "${key}"`);
		merged[key] = config[key];
	}
	const { maxRetries, initialDelayMs, maxDelayMs, jitterRatio } = merged;
	if (!Number.isSafeInteger(maxRetries) || maxRetries < 0) throw new Error('llm-stream-retry: maxRetries must be a non-negative integer');
	if (!Number.isFinite(initialDelayMs) || initialDelayMs <= 0 || initialDelayMs > MAX_TIMER_DELAY_MS) throw new Error('llm-stream-retry: initialDelayMs must be a positive finite number');
	if (!Number.isFinite(maxDelayMs) || maxDelayMs <= 0 || maxDelayMs > MAX_TIMER_DELAY_MS) throw new Error('llm-stream-retry: maxDelayMs must be a positive finite number');
	if (initialDelayMs > maxDelayMs) throw new Error('llm-stream-retry: initialDelayMs must be less than or equal to maxDelayMs');
	if (!Number.isFinite(jitterRatio) || jitterRatio < 0 || jitterRatio > 1) throw new Error('llm-stream-retry: jitterRatio must be between 0 and 1');
	return Object.freeze(merged);
}

/**
 * Whether a failure message is a response body that ended early.
 * @param message - the failure text as the provider/adapter rendered it.
 * @returns true when one of the truncation spellings is present.
 */
export function isTruncatedStream(message) {
	if (typeof message !== 'string' || message.length === 0) return false;
	return TRUNCATED_STREAM_PATTERNS.some((pattern) => pattern.test(message));
}

/**
 * Whether this plugin should schedule a retry for one failure.
 *
 * The shipped executor owns every failure its provider policy claims (always
 * mode owns all of them), so this plugin steps aside for those and only picks
 * up the dropped streams their policy misses, today, the INVALID_REQUEST that
 * a "TransferEncodingError: 400" text produces.
 * @param failure - the finish failure `{ message, code }` the loop reported.
 * @param retryPolicy - the resolved provider policy carried by the waterfall.
 * @returns true when this plugin should retry the step.
 */
export function shouldRecover(failure, retryPolicy) {
	if (failure === null || typeof failure !== 'object') return false;
	const code = typeof failure.code === 'string' ? failure.code : '';
	if (NON_TRANSIENT_CODES.has(code)) return false;
	if (retryPolicy?.mode === 'always') return false;
	if (Array.isArray(retryPolicy?.retryableCodes) && retryPolicy.retryableCodes.includes(code)) return false;
	return isTruncatedStream(failure.message);
}

/**
 * Bounded exponential backoff with symmetric jitter.
 * @param settings - the resolved config.
 * @param retry - 1-based attempt number in this step's chain.
 * @param random - 0..1 source; injectable for tests.
 * @returns the delay in milliseconds, never above maxDelayMs.
 */
export function backoffDelay(settings, retry, random = Math.random) {
	const exponent = Math.min(Math.max(retry - 1, 0), 30);
	const exponential = Math.min(settings.initialDelayMs * 2 ** exponent, settings.maxDelayMs);
	const jitter = 1 - settings.jitterRatio + 2 * settings.jitterRatio * random();
	return Math.min(exponential * jitter, settings.maxDelayMs);
}

/** Wait `delayMs`, or return false as soon as `signal` aborts. */
function cancellableDelay(delayMs, signal) {
	if (signal.aborted) return Promise.resolve(false);
	return new Promise((resolve) => {
		const timer = setTimeout(() => {
			signal.removeEventListener('abort', onAbort);
			resolve(true);
		}, delayMs);
		function onAbort() {
			clearTimeout(timer);
			resolve(false);
		}
		signal.addEventListener('abort', onAbort, { once: true });
	});
}

/**
 * Mount the plugin.
 * @param ctx - Cordis context of the Host profile.
 * @param config - optional row config; see DEFAULT_CONFIG.
 */
export function apply(ctx, config = {}) {
	const settings = resolveConfig(config);
	const random = Math.random;
	const lifetime = new AbortController();
	/** agent → { turn, step, retry, retryId }: one chain per failed step. */
	const chains = new WeakMap();
	const active = new Set();

	const log = (...args) => {
		if (typeof ctx.logger?.info === 'function') ctx.logger.info(...args);
		else console.log('llm-stream-retry:', ...args);
	};
	const warn = (...args) => {
		if (typeof ctx.logger?.warn === 'function') ctx.logger.warn(...args);
		else console.error('llm-stream-retry:', ...args);
	};

	/** Record one event, tolerating a session that already closed. */
	const record = (agent, type, data) => {
		try {
			agent?.session?.append(type, data);
		} catch (error) {
			warn(`could not record ${type}: ${error?.message ?? error}`);
		}
	};

	async function recover({ agent, turn, step, provider, failure, retryPolicy, signal }) {
		if (!shouldRecover(failure, retryPolicy)) return undefined;
		if (signal.aborted || lifetime.signal.aborted) return undefined;
		const previous = chains.get(agent);
		const sameStep = previous !== undefined && previous.turn === turn && previous.step === step;
		const retry = sameStep ? previous.retry + 1 : 1;
		if (retry > settings.maxRetries) return undefined;
		const retryId = sameStep ? previous.retryId : randomUUID();
		chains.set(agent, { turn, step, retry, retryId });
		const delayMs = backoffDelay(settings, retry, random);
		record(agent, 'llm/retry', {
			retryId,
			turn,
			step,
			provider,
			mode: 'normal',
			policyKey: `stream-truncation/${settings.maxRetries}`,
			retry,
			maxRetries: settings.maxRetries,
			delayMs,
			failure,
		});
		log(`provider "${provider}" dropped the stream at turn ${turn} step ${step} (${failure?.code ?? 'no code'}); retry ${retry}/${settings.maxRetries} in ${Math.round(delayMs)} ms`);
		const fused = AbortSignal.any([signal, lifetime.signal]);
		if (!await cancellableDelay(delayMs, fused)) return undefined;
		record(agent, 'llm/retry-started', { retryId, turn, step, retry });
		return { kind: 'retry' };
	}

	const listener = ctx.on('agent/request-error', (payload, next) => {
		if (lifetime.signal.aborted) return next();
		const tracked = (async () => {
			try {
				const decision = await recover(payload);
				return decision ?? next();
			} catch (error) {
				warn(`recovery failed, leaving the failure to the next policy: ${error?.message ?? error}`);
				return next();
			}
		})().finally(() => active.delete(tracked));
		active.add(tracked);
		return tracked;
	});

	ctx.effect(() => async () => {
		listener();
		lifetime.abort(new Error('llm-stream-retry disposed'));
		await Promise.allSettled([...active]);
	}, 'llm-stream-retry: abort and drain scheduled retries');
}
