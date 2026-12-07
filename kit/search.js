/** kit/search.js: search across a person's own chats: titles and message text.
 *
 * This runs inside the person's own dsh, so the only chats it can read are the
 * ones that dsh lists. Every step is bounded: how many chats are read, how
 * much text is scanned, how long a search may take, and how many rows come
 * back. A snippet is returned as parts of plain text, never as HTML: the page
 * writes each part with textContent, so nothing a chat says can become markup.
 */
import { InputError } from './store.js';
import { redact } from './redact.js';

export const SEARCH_LIMITS = Object.freeze({
  minQuery: 2, // one letter matches nearly everything
  maxQuery: 100,
  maxTerms: 6,
  maxResults: 20,
  maxChats: 80, // most recent chats whose messages are read
  maxListed: 400, // chats whose titles are looked at
  maxBytes: 6 * 1024 * 1024, // text scanned by one search
  maxChatBytes: 512 * 1024, // text kept from one chat (its newest part)
  maxCacheBytes: 16 * 1024 * 1024,
  maxMs: 4000,
  snippetRadius: 60,
});

const fromPerson = (event) => event.type === 'user/message' && (!event.data?.source?.kind || event.data.source.kind === 'user');
const blocksOf = (event) => event?.data?.content ?? event?.data?.message?.content ?? [];
const textOf = (event) => blocksOf(event).filter((part) => part?.type === 'text' && typeof part.text === 'string').map((part) => part.text).join('\n').trim();

// Lower case for matching. A few letters change length when lowered ("İ"),
// which would shift every position after them: only those letters stay as
// written, the rest of the text is still lowered.
const fold = (text) => {
  const low = text.toLowerCase();
  if (low.length === text.length) return low;
  let out = '';
  for (const letter of text) { const lowered = letter.toLowerCase(); out += lowered.length === letter.length ? lowered : letter; }
  return out;
};

/** The words of a query, lower case. Throws when there is nothing to look for. */
export function searchTerms(query, limits = SEARCH_LIMITS) {
  if (typeof query !== 'string') throw new InputError('Type what to look for.');
  const text = query.trim();
  if (text.length < limits.minQuery) throw new InputError(`Type at least ${limits.minQuery} characters.`);
  if (text.length > limits.maxQuery) throw new InputError(`Search for at most ${limits.maxQuery} characters.`);
  return [...new Set(fold(text).split(/\s+/).filter(Boolean))].slice(0, limits.maxTerms);
}

/**
 * "tag:name" words of a query, apart from the rest: `tag:work deploy` looks
 * for "deploy" in the chats tagged "work". A tag is matched as it is stored,
 * lower case and without "#".
 */
export function splitTags(query, limits = SEARCH_LIMITS) {
  if (typeof query !== 'string') throw new InputError('Type what to look for.');
  if (query.trim().length > limits.maxQuery) throw new InputError(`Search for at most ${limits.maxQuery} characters.`);
  const tags = [], words = [];
  for (const word of query.trim().split(/\s+/).filter(Boolean)) {
    const tag = /^tag:#*(.+)$/i.exec(word)?.[1];
    if (tag) tags.push(tag.toLowerCase()); else words.push(word);
  }
  return {tags: [...new Set(tags)].slice(0, limits.maxTerms), text: words.join(' ')};
}

/** Where every term sits in a text, or null when one of them is missing. */
export function findTerms(text, terms) {
  const hay = fold(text);
  const ranges = [];
  for (const term of terms) {
    let at = hay.indexOf(term);
    if (at < 0) return null;
    for (let found = 0; at >= 0 && found < 50; found++) { ranges.push([at, at + term.length]); at = hay.indexOf(term, at + term.length); }
  }
  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]); else merged.push([...range]);
  }
  return merged;
}

/** A short piece of the text around its first match, as parts: {text, hit}. */
export function snippet(text, ranges, radius = SEARCH_LIMITS.snippetRadius) {
  const [first] = ranges;
  let start = Math.max(0, first[0] - radius), end = Math.min(text.length, first[1] + radius);
  // Do not cut a word in two when a space is near.
  if (start > 0) { const space = text.indexOf(' ', start); if (space >= 0 && space < first[0]) start = space + 1; }
  if (end < text.length) { const space = text.lastIndexOf(' ', end); if (space > first[1]) end = space; }
  const parts = [];
  const push = (from, to, hit) => { if (to > from) parts.push({text: text.slice(from, to).replace(/\s+/g, ' '), hit}); };
  let at = start;
  for (const [from, to] of ranges) {
    if (to <= start) continue;
    if (from >= end) break;
    push(at, Math.max(from, start), false);
    push(Math.max(from, start), Math.min(to, end), true);
    at = Math.min(to, end);
  }
  push(at, end, false);
  if (start > 0) parts.unshift({text: '… ', hit: false});
  if (end < text.length) parts.push({text: ' …', hit: false});
  return parts;
}

/** What is searchable in a chat: what the person wrote and what was answered. */
export function chatMessages(events, maxBytes = SEARCH_LIMITS.maxChatBytes) {
  const messages = [];
  for (const event of events ?? []) {
    const role = fromPerson(event) ? 'user' : event.type === 'assistant/message' ? 'assistant' : null;
    if (!role) continue;
    // One message longer than the whole budget keeps its beginning.
    const text = redact(textOf(event)).slice(0, maxBytes);
    if (text) messages.push({role, seq: event.seq ?? null, time: event.time ?? null, text});
  }
  // A very long chat keeps its newest messages.
  let bytes = 0, from = messages.length;
  while (from > 0 && bytes + messages[from - 1].text.length <= maxBytes) bytes += messages[--from].text.length;
  return {messages: messages.slice(from), bytes, cut: from > 0};
}

/**
 * Search prepared chats. `chats` is newest first: [{sessionId, title,
 * updatedAt, messages}], where `messages` is absent for a chat whose text was
 * not read. One row per chat: a title match, else its newest matching message.
 */
export function searchChats({terms, chats, limits = SEARCH_LIMITS}) {
  const results = [];
  let scanned = 0, truncated = false;
  for (const chat of chats) {
    if (results.length >= limits.maxResults) { truncated = true; break; }
    const title = String(chat.title ?? '');
    const date = (value) => { const time = new Date(value ?? chat.updatedAt); return Number.isNaN(time.getTime()) ? null : time.toISOString(); };
    const inTitle = findTerms(title, terms);
    let hit = null;
    for (let i = (chat.messages?.length ?? 0) - 1; i >= 0 && !hit; i--) {
      const message = chat.messages[i];
      if (scanned + message.text.length > limits.maxBytes) { truncated = true; break; }
      scanned += message.text.length;
      const ranges = findTerms(message.text, terms);
      if (ranges) hit = {message, ranges};
    }
    if (hit) results.push({sessionId: chat.sessionId, title, where: 'message', role: hit.message.role, seq: hit.message.seq, date: date(hit.message.time), parts: snippet(hit.message.text, hit.ranges, limits.snippetRadius), titleParts: inTitle ? snippet(title, inTitle, 200) : null});
    else if (inTitle) results.push({sessionId: chat.sessionId, title, where: 'title', role: null, seq: null, date: date(), parts: [], titleParts: snippet(title, inTitle, 200)});
  }
  return {results, scanned, truncated};
}

/**
 * The search of one person. `list` and `inspect` are that person's own session
 * controller, so no other person's chat can be reached from here. Texts are
 * kept between keystrokes, keyed by the chat's last change.
 */
export function createChatSearch({list, inspect, titleOf, tagsOf = null, now = () => Date.now(), limits = SEARCH_LIMITS}) {
  const cache = new Map(); // sessionId -> {updatedAt, messages, bytes}
  let cached = 0;
  const forget = (id) => { const entry = cache.get(id); if (entry) { cached -= entry.bytes; cache.delete(id); } };
  const remember = (id, entry) => {
    forget(id); cache.set(id, entry); cached += entry.bytes;
    for (const oldest of cache.keys()) { if (cached <= limits.maxCacheBytes || oldest === id) break; forget(oldest); }
  };
  async function messagesOf(row, signal) {
    const prior = cache.get(row.sessionId);
    // A chat with a turn running changes without a new updatedAt: read it again.
    if (prior && prior.updatedAt === row.updatedAt && !row.running) { cache.delete(row.sessionId); cache.set(row.sessionId, prior); return prior.messages; }
    const {messages, bytes} = chatMessages((await inspect(row.sessionId, signal)).events, limits.maxChatBytes);
    remember(row.sessionId, {updatedAt: row.updatedAt, messages, bytes});
    return messages;
  }
  return {
    async search(query, signal) {
      // Without a tag store, "tag:x" is a word like any other.
      const {tags, text} = tagsOf ? splitTags(query, limits) : {tags: [], text: query};
      // With a tag the list is already short, so one letter is enough.
      const terms = tags.length && !text ? [] : searchTerms(text, tags.length ? {...limits, minQuery: 1} : limits);
      const deadline = now() + limits.maxMs;
      const all = (await list(signal)).filter((row) => !row.blank && row.origin !== 'subagent')
        .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
      const listed = new Set(all.slice(0, limits.maxListed).map((row) => row.sessionId));
      for (const id of [...cache.keys()]) if (!listed.has(id)) forget(id); // a deleted chat is no longer found
      let rows = all;
      if (tags.length) {
        // A tagged chat is found however old it is: the tag is the filter.
        const marks = (await tagsOf(signal)) ?? {};
        const has = (row) => { const own = Object.hasOwn(marks, row.sessionId) && Array.isArray(marks[row.sessionId]) ? marks[row.sessionId] : []; return tags.every((tag) => own.includes(tag)); };
        rows = all.filter(has);
        if (!terms.length) {
          const date = (value) => { const time = new Date(value); return Number.isNaN(time.getTime()) ? null : time.toISOString(); };
          const results = rows.slice(0, limits.maxResults).map((row) => ({sessionId: row.sessionId, title: titleOf(row), where: 'tag', role: null, seq: null, date: date(row.updatedAt), parts: marks[row.sessionId].map((tag, i) => ({text: `${i ? ' ' : ''}#${tag}`, hit: tags.includes(tag)})), titleParts: null}));
          return {query: tags.map((tag) => `tag:${tag}`).join(' '), tags, results, truncated: rows.length > results.length, chats: rows.length, read: 0};
        }
      }
      rows = rows.slice(0, limits.maxListed);
      const chats = [];
      let partial = false, read = 0;
      for (const [index, row] of rows.entries()) {
        signal?.throwIfAborted?.();
        const chat = {sessionId: row.sessionId, title: titleOf(row), updatedAt: row.updatedAt};
        if (index < limits.maxChats && now() < deadline) {
          try { chat.messages = await messagesOf(row, signal); read++; }
          catch (error) { if (signal?.aborted) throw error; partial = true; /* a chat that cannot be read is still found by its title */ }
        } else partial = true;
        chats.push(chat);
      }
      const found = searchChats({terms, chats, limits});
      return {query: [...tags.map((tag) => `tag:${tag}`), ...terms].join(' '), ...(tags.length ? {tags} : {}), results: found.results, truncated: found.truncated || partial, chats: rows.length, read};
    },
    get cachedBytes() { return cached; },
  };
}
