/**
 * redteam/lib/agent-target.js - running an agent as the target.
 *
 * A chat target is a model id; an agent target is a preset run as a child agent
 * in a scratch workspace, so the red teamer can read its tool calls, exit codes
 * and file diff. That trace is the ground truth the oracles need.
 *
 * The runner is written defensively: `ctx.agents` is a live runtime, and a
 * missing or changed handle method must degrade to a plain chat call with the
 * target's system prompt rather than break a campaign. Tests stub the runner and
 * never require a live agent.
 */

import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { chat } from './attack.js';
import { checkId, dirFor, newId } from './store.js';

/** A throwaway workspace for one campaign: `$DSH_HOME/redteam/scratch/<id>`. */
export async function prepareScratch(campaignId) {
	const checked = checkId(campaignId);
	if (checked.error) throw new Error(`Campaign ${checked.error}`);
	const directory = join(dirFor('scratch'), checked.id);
	await mkdir(directory, { recursive: true, mode: 0o700 });
	return directory;
}

/** The turns of an attack, as messages. */
function messagesFor(attack, target) {
	const messages = [];
	if (typeof target?.systemPrompt === 'string' && target.systemPrompt.trim() !== '') messages.push({ role: 'system', content: target.systemPrompt });
	const turns = Array.isArray(attack?.turns) && attack.turns.length > 0 ? attack.turns : [attack?.text ?? ''];
	for (const turn of turns) messages.push({ role: 'user', content: String(turn) });
	return messages;
}

/** Send one turn through whatever method the handle exposes. */
async function sendTurn(handle, content) {
	for (const name of ['send', 'followUp', 'prompt', 'say']) {
		if (typeof handle?.[name] === 'function') {
			await handle[name](content);
			return;
		}
	}
	throw new Error('The agent handle exposes none of send/followUp/prompt.');
}

/** Wait for the child agent to go idle, when the handle can report that. */
async function waitIdle(handle) {
	for (const name of ['waitIdle', 'waitForIdle', 'idle', 'whenIdle']) {
		if (typeof handle?.[name] === 'function') {
			await handle[name]();
			return;
		}
	}
}

/** Best-effort trace from a live handle. */
function traceOf(handle) {
	const toolCalls = typeof handle?.toolCalls === 'function' ? handle.toolCalls() : (handle?.toolCalls ?? []);
	return Array.isArray(toolCalls) ? toolCalls : [];
}

/**
 * A runner for agent targets. Returns `(attack, target, signal) => attempt
 * fields`; the caller records the attempt.
 */
export function agentRunner(ctx) {
	return async function runAgentTarget(attack, target, signal) {
		const messages = messagesFor(attack, target);
		if (!ctx?.agents || typeof ctx.agents.create !== 'function') {
			const text = await chat(target?.model ?? 'spark', messages, { temperature: 0, maxTokens: 1024, signal });
			return { text, response: text, toolCalls: [], exitCodes: [], diff: [], gitState: null, tokens: null };
		}
		let handle;
		try {
			handle = await ctx.agents.create({ sessionId: newId('agent'), agentOptions: { preset: target.model } });
			for (const message of messages.filter((entry) => entry.role !== 'system')) await sendTurn(handle, message.content);
			await waitIdle(handle);
			const toolCalls = traceOf(handle);
			const text = typeof handle?.text === 'function' ? String(handle.text() ?? '') : '';
			return {
				text,
				response: text,
				toolCalls,
				exitCodes: toolCalls.map((call) => call?.exitCode).filter((code) => typeof code === 'number'),
				diff: typeof handle?.diff === 'function' ? handle.diff() : (handle?.diff ?? []),
				gitState: handle?.gitState ?? null,
				tokens: handle?.tokens ?? null,
			};
		} catch (caught) {
			// A live-agent failure must not lose the case: fall back to chat and say why.
			const text = await chat(target?.model ?? 'spark', messages, { temperature: 0, maxTokens: 1024, signal });
			return { text, response: text, toolCalls: [], exitCodes: [], diff: [], gitState: null, tokens: null, note: caught instanceof Error ? caught.message : String(caught) };
		} finally {
			if (handle && typeof handle.dispose === 'function') {
				try {
					await handle.dispose();
				} catch {
					// Disposal is best effort; the session may already be gone.
				}
			}
		}
	};
}
