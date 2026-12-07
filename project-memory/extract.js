/**
 * Memory that proposes itself: when a chat has gone quiet, its conversation is
 * read once by the model, in the background lane, and what the person decided
 * in it is proposed as project memory. A proposal is never accepted here: it
 * waits in Knowledge, Needs review, and in the Inbox.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const KINDS = ['decision', 'constraint', 'procedure', 'lesson'];
export const MAX_CANDIDATES = 3;

export const EXTRACT_SYSTEM = [
  'You read the record of a finished working chat between a person and a coding agent, and you list what is worth remembering for later chats in the same project.',
  'Keep only durable facts the person stated or confirmed: a decision, a constraint, a procedure that worked, a lesson from a mistake. A fact must still matter in a month.',
  'Leave out: what the code or the git history already records, the status of this task, anything the agent only guessed, pleasantries, and every secret, token, password or key.',
  `Answer with a JSON array of at most ${MAX_CANDIDATES} objects {"title": string (under 80 characters), "text": string (one to three sentences, self-contained), "kind": "decision" | "constraint" | "procedure" | "lesson"}.`,
  'Most chats contain nothing to keep: answer [] then. Answer with the JSON array only.',
].join('\n');

const textOf = (event) => (Array.isArray(event?.data?.content) ? event.data.content : []).filter((part) => part?.type === 'text' && typeof part.text === 'string').map((part) => part.text).join('\n').trim();
const fromPerson = (event) => event?.type === 'user/message' && (!event.data?.source?.kind || event.data.source.kind === 'user');
const cut = (text, max) => (text.length > max ? `${text.slice(0, max)} [cut]` : text);

/**
 * The part of a chat the extraction reads: what the person wrote and the
 * agent's last answer of each turn, the newest kept when it is too long.
 * @returns `{text, turns}`; `turns` counts the person's messages.
 */
export function transcript(events, max = 14_000) {
  const lines = [];
  let turns = 0, answer = '';
  const flush = () => { if (answer) lines.push(`Agent: ${cut(answer, 1500)}`); answer = ''; };
  for (const event of events ?? []) {
    if (fromPerson(event)) {
      const text = textOf(event);
      if (!text) continue;
      flush(); turns++; lines.push(`Person: ${cut(text, 2500)}`);
    } else if (event?.type === 'assistant/message') {
      const text = textOf(event);
      if (text) answer = text;
    }
  }
  flush();
  let text = lines.join('\n\n');
  if (text.length > max) text = `[earlier part left out]\n\n${text.slice(-max)}`;
  return {text, turns};
}

export const titleKey = (title) => String(title ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// What is recorded for a chat, and nothing for an id that names something every object has.
const seenOf = (data, sessionId) => (Object.hasOwn(data.sessions ?? {}, sessionId) ? data.sessions[sessionId] : undefined);

/**
 * The candidates in a model answer. Anything that is not the asked shape is
 * dropped, and so is a candidate that looks like it carries a credential.
 */
export function parseCandidates(output) {
  const raw = String(output ?? '');
  const start = raw.indexOf('['), end = raw.lastIndexOf(']');
  if (start < 0 || end <= start) return [];
  let list;
  try { list = JSON.parse(raw.slice(start, end + 1)); } catch { return []; }
  if (!Array.isArray(list)) return [];
  const secret = /(?:gh[pousr]_|github_pat_|sk-|xox[abeoprs]-|xapp-[A-Za-z0-9-]{10,}|npm_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN|Bearer\s+\S{12,}|Authorization"?\s*[:=]\s*["']?Basic\s+\S{8,}|:\/\/[^\s\/:@]*:[^\s\/@]+@|--(?:[a-z0-9]+-)*(?:password|passwd|token|secret|api-?key)[ \t]+(?!-)\S{6,}|(?:password|passwd|token|secret|api[_-]?key)\s*[:=]\s*\S{6,})/i;
  const out = [], seen = new Set();
  for (const item of list) {
    if (out.length >= MAX_CANDIDATES) break;
    // One line: a line break in a proposed title is taken out.
    const title = typeof item?.title === 'string' ? item.title.replace(/\s*[\r\n\u0085\u2028\u2029]+\s*/g, ' ').trim().slice(0, 120) : '';
    const text = typeof item?.text === 'string' ? item.text.trim().slice(0, 1200) : '';
    if (title.length < 4 || text.length < 12 || secret.test(title) || secret.test(text)) continue;
    const key = titleKey(title);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({title, text, kind: KINDS.includes(item.kind) ? item.kind : 'lesson'});
  }
  return out;
}

/** A small JSON record of what was already read and proposed. */
function ledger(file) {
  let cached = null, queue = Promise.resolve();
  const load = async () => {
    if (cached) return cached;
    try { cached = JSON.parse(await readFile(file, 'utf8')); } catch { cached = {}; }
    cached.sessions ??= {}; cached.titles ??= {};
    return cached;
  };
  const change = (fn) => (queue = queue.catch(() => {}).then(async () => {
    const data = await load(), result = await fn(data);
    const ids = Object.keys(data.sessions);
    if (ids.length > 3000) for (const id of ids.slice(0, ids.length - 3000)) delete data.sessions[id];
    await mkdir(dirname(file), {recursive: true, mode: 0o700});
    const temp = `${file}.${randomUUID()}.tmp`;
    await writeFile(temp, JSON.stringify(data), {mode: 0o600});
    await rename(temp, file);
    return result;
  }));
  return {load, change};
}

/**
 * Whether a chat needs no reading: read or skipped since its last turn. A record without a reason
 * is from before a skipped chat said why (it may have been outside every project then): it is
 * looked at once more.
 */
const settled = (seen, row) => !!seen && seen.at === row.updatedAt && (typeof seen.why === 'string' || typeof seen.proposed === 'number');

/**
 * @param knowledge - the project knowledge store (store.js).
 * @param sc - dsh's session controller; `llm` its model service.
 * @param options.markBackground - marks a model request as background work for the model queue
 *   (compute-queue's `vertexCompute.markBackground`) and returns it; as it is without the queue.
 * @param options.idleMs - how long a chat must be quiet before it is read.
 * @param options.maxAgeMs - chats quiet for longer than this are left alone.
 * @returns `{sweep, settings, set}`; `sweep` reads at most one chat per call.
 */
export function createProposer({knowledge, sc, whereOf = async (sessionId, cwd) => ({sessionId, cwd}), inspect = (id, signal) => sc.inspect(id, signal), llm, markBackground = (request) => request, file, idleMs = 20 * 60_000, maxAgeMs = 7 * 24 * 3_600_000, now = Date.now, log = console.error}) {
  const store = ledger(file);
  let busy = false;

  async function ask({provider, model, text, signal}) {
    let output = '', finish = null;
    const request = {provider, model, system: EXTRACT_SYSTEM, maxTokens: 900, tools: [], messages: [{role: 'user', content: [{type: 'text', text: `The chat:\n\n${text}`}]}], signal};
    for await (const chunk of llm.stream(markBackground(request))) {
      if (chunk.type === 'text-delta') { output += chunk.text; if (output.length > 20_000) break; }
      if (chunk.type === 'finish') finish = chunk.reason;
    }
    if (finish && ['error', 'aborted'].includes(finish.kind)) throw new Error(finish.failure?.message || 'The model did not finish.');
    return output;
  }

  async function settings() { return {enabled: (await store.load()).enabled !== false, idleMinutes: Math.round(idleMs / 60_000)}; }
  async function set(enabled) { await store.change((data) => { data.enabled = enabled === true; }); return settings(); }

  /** Reads one quiet chat that was not read since its last turn. */
  async function sweep(signal) {
    if (busy) return {skipped: 'busy'};
    busy = true;
    try {
      const data = await store.load();
      if (data.enabled === false) return {skipped: 'off'};
      const listed = await sc.list({}, signal);
      const rows = (listed?.items ?? listed ?? []).filter((row) => !row.running && !row.blank && !row.parentSessionId && typeof row.cwd === 'string'
        && now() - row.updatedAt >= idleMs && now() - row.updatedAt <= maxAgeMs && !settled(seenOf(data, row.sessionId), row));
      for (const row of rows.sort((a, b) => b.updatedAt - a.updatedAt)) {
        const seen = seenOf(data, row.sessionId)?.seq ?? 0;
        // Read or not, the chat is not looked at again until it moves.
        const done = (why) => store.change((d) => { d.sessions[row.sessionId] = {at: row.updatedAt, seq: seen, why}; });
        const found = await knowledge.retrieve(await whereOf(row.sessionId, row.cwd), '', 0).catch(() => null);
        // Not in a project: looked at again on the next sweep, as it may be linked to one later.
        if (!found?.project) continue;
        const events = (await inspect(row.sessionId, signal)).events ?? [];
        const end = events.findLast((event) => event.type === 'turn/end');
        const fresh = events.filter((event) => event.seq > seen);
        // Only a chat that ended well, with something new from the person.
        if (!end || end.data?.reason?.kind !== 'completed' || !fresh.some(fromPerson)) { await done('unfinished'); continue; }
        const {text, turns} = transcript(events);
        // A code session often has one request and a long answer: that is enough to read.
        if (turns < 1 || text.length < (turns < 2 ? 600 : 400)) { await done('short'); continue; }
        let selection = row.projections?.values?.modelSelection;
        if (!selection) try { selection = (await sc.projections({sessionId: row.sessionId}, signal))?.values?.modelSelection; } catch { /* no model known */ }
        const used = selection?.lastUsed ?? selection?.next;
        // The second model has a budget per person: it is not spent here.
        if (!used?.provider || !used?.model || used.provider === 'second') { await done('model'); continue; }
        const candidates = parseCandidates(await ask({provider: used.provider, model: used.model, text, signal}));
        const state = await knowledge.state(found.project.id);
        const known = new Set([...(state.memories ?? []).map((m) => titleKey(m.title)), ...(data.titles[found.project.id] ?? [])]);
        const proposed = [];
        for (const candidate of candidates) {
          const key = titleKey(candidate.title);
          if (known.has(key)) continue;
          known.add(key);
          try {
            const {memory} = await knowledge.act({action: 'memory.propose', projectId: found.project.id, memory: {...candidate, source: {type: 'session', value: row.sessionId, sessionId: row.sessionId}, sessionId: row.sessionId}});
            proposed.push({id: memory.id, key});
          } catch (error) { log('[project-memory] proposal refused', error?.message ?? String(error)); }
        }
        await store.change((d) => {
          d.sessions[row.sessionId] = {at: row.updatedAt, seq: end.seq, proposed: proposed.length, why: 'read'};
          // A title is proposed once per project: a rejected one does not come back.
          d.titles[found.project.id] = [...(d.titles[found.project.id] ?? []), ...proposed.map((p) => p.key)].slice(-500);
        });
        return {sessionId: row.sessionId, projectId: found.project.id, proposed: proposed.length};
      }
      return {skipped: 'nothing to read'};
    } finally { busy = false; }
  }
  return {sweep, settings, set};
}
