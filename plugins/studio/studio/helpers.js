/**
 * The Studio's prompt helpers on the Sparks, as prompter.js uses them: uncensored
 * vision models the Spark Console loads on demand (the console's
 * prompter_load, the /api/llm/<id>/ proxy,
 * "prompters" in GET /api/studio) and unloads after some idle minutes.
 *
 * ensure(id) resolves when the model answers, starts it when it is off, and throws a
 * HelperLoading (status 202, the page tries again) while it loads; a Spark without the
 * memory for it is a 409 with the console's reason.
 */
import { HelperLoading, HELPERS } from './prompter.js';
import { httpError } from './jobs.js';

export function createHelperClient(consoleClient, studio) {
	const label = (id) => HELPERS[id]?.label ?? id;
	const find = async (id) => {
		studio.forget();
		const raw = await consoleClient.state();
		return (Array.isArray(raw?.prompters) ? raw.prompters : []).find((p) => p?.id === id) ?? null;
	};
	return {
		async ensure(id) {
			if (!consoleClient.canAct) throw httpError(503, 'SPARK_CONSOLE_TOKEN is not set on the harness.');
			const p = await find(id);
			if (!p) throw httpError(503, `The Spark Console has no prompt helper ${id} (it needs a newer console).`);
			const where = p.node ? ` on ${p.node}` : '';
			if (p.state === 'ready') return p;
			if (p.state === 'loading' || p.state === 'busy') throw new HelperLoading(p.detail || `${label(id)} is loading${where}. It takes about two minutes the first time; trying again by itself.`);
			const { status, data } = await consoleClient.control('prompter_load', { id });
			if (status === 200) return p;
			// a switch unloads the helper that was loaded first (one at a time): the console says which step
			if (status === 202) throw new HelperLoading(data?.detail || `Loading ${label(id)}${where}. It takes about two minutes; trying again by itself.`);
			throw httpError(status === 409 ? 409 : 502, data?.error ?? `The Spark Console answered ${status}.`);
		},
		/** Back to a gateway model: the helpers give their memory back. */
		async unloadAll() {
			if (!consoleClient.canAct) return { unloading: [] };
			const { status, data } = await consoleClient.control('prompter_unload', { id: '*' });
			if (status >= 400) throw httpError(502, data?.error ?? `The Spark Console answered ${status}.`);
			return { unloading: Array.isArray(data?.unloading) ? data.unloading : [] };
		},
		async chat(id, body, timeoutMs) {
			try {
				return await consoleClient.llm(id, { model: `spark-${id}`, ...body }, timeoutMs);
			} catch (error) {
				// unloaded between ensure and the call (idle stop): load it again
				if (error?.status === 409) throw new HelperLoading(`${label(id)} was unloaded; loading it again.`);
				throw error;
			}
		},
	};
}
