/** Drafts kept per chat: what a person typed in the composer and did not send.
 *
 * dsh keeps the draft of each chat in the browser that typed it, so it comes
 * back there after a reload. This keeps one more copy in the person's
 * workbench store, so it also comes back on another device. A draft is the
 * person's own text given back to them alone: it is stored as typed, with no
 * word removed, and it never enters a chat before the person sends it.
 *
 * A draft that was sent or emptied stays for a while as an empty entry: that
 * is how another device, which still shows the old text, learns to drop it.
 * A chat with no entry at all says nothing, and a device keeps what it has.
 */
import { InputError } from '@local/vertex-kit/store';

export const DRAFT_LIMITS = Object.freeze({
  maxText: 20000, // what a prompt holds at most
  maxDrafts: 100, // chats with an entry; past this the oldest entry goes
  keepEmptyMs: 30 * 24 * 60 * 60_000, // how long "it was sent" is remembered
});

/** The entries held in a store, whatever its age: {sessionId: {text, at}}. */
export function draftsOf(data) {
  const drafts = data?.drafts;
  if (!drafts || typeof drafts !== 'object' || Array.isArray(drafts)) return {};
  return Object.fromEntries(Object.entries(drafts).filter(([, entry]) => entry && typeof entry.text === 'string' && typeof entry.at === 'string'));
}

/** The entry of one chat as the page reads it: {text, at}, or null when the server holds nothing about it. */
export function readDraft(data, sessionId) {
  const drafts = draftsOf(data);
  return Object.hasOwn(drafts, sessionId) ? { text: drafts[sessionId].text, at: drafts[sessionId].at } : null;
}

/** The ids of the chats that hold an unsent text. */
export const draftIds = (data) => new Set(Object.entries(draftsOf(data)).filter(([, entry]) => entry.text).map(([id]) => id));

/**
 * Keep the draft of one chat, or record that it is empty now (sent, or
 * erased). `known` is the set of the person's chat ids: only their chats hold
 * a draft, and the entries of chats that no longer exist are dropped here.
 */
export function saveDraft(data, body, { known, now = () => new Date().toISOString(), limits = DRAFT_LIMITS }) {
  const sessionId = body?.sessionId;
  if (typeof sessionId !== 'string' || !known.has(sessionId)) throw new InputError('That chat is not one of yours.', 404);
  if (typeof body.text !== 'string') throw new InputError('A draft must be text.');
  if (body.text.length > limits.maxText) throw new InputError(`A draft of more than ${limits.maxText} characters stays on this device only.`, 413);
  // Only spaces and line breaks: nothing a person would want back.
  const text = body.text.trim() ? body.text : '';
  const at = now();
  const drafts = draftsOf(data);
  const before = Date.parse(at) - limits.keepEmptyMs;
  for (const [id, entry] of Object.entries(drafts)) if (!known.has(id) || (!entry.text && !(Date.parse(entry.at) >= before))) delete drafts[id];
  // An empty entry for a chat that never had a draft would tell nothing to anyone.
  if (text || Object.hasOwn(drafts, sessionId)) drafts[sessionId] = { text, at };
  const ids = Object.keys(drafts);
  if (ids.length > limits.maxDrafts) {
    // The oldest go, the one just written last of all.
    const oldest = ids.filter((id) => id !== sessionId).sort((a, b) => Date.parse(drafts[a].at) - Date.parse(drafts[b].at));
    for (const id of oldest.slice(0, ids.length - limits.maxDrafts)) delete drafts[id];
  }
  data.drafts = drafts;
  return { sessionId, text, at };
}
