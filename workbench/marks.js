/** Pinned chats and tags: one person's own marks on their chats.
 *
 * The marks live in the person's workbench store, next to their templates, and
 * never in dsh's session records: a chat stays what dsh wrote. A mark is only
 * a chat id with a date (a pin) or with a few short words (tags). A bookmark
 * marks one answer of a chat: the chat id, the id dsh gave the message, the
 * date, and the first words of the answer so the list can be read. It may
 * carry a short note: the person's own words on why they kept it.
 */
import { InputError } from '@local/vertex-kit/store';
import { redact } from '@local/vertex-kit/redact';
import { closeFence, cutWithNote } from '@local/vertex-kit/markdown';

export const MARK_LIMITS = Object.freeze({
  maxPins: 30, // a pinned list longer than this is no longer a short list
  maxTagsPerChat: 6,
  maxTagLength: 24,
  maxTagged: 500, // chats that carry a tag
  maxRecent: 60, // chats listed without a mark
  maxChatsAtOnce: 100, // chats one action on several chats takes
  maxBookmarks: 200, // marked answers, over all chats
  maxBookmarkText: 200, // the first words of the answer, kept to recognise it
  maxBookmarkNote: 280, // the person's note on a bookmark: one or two sentences
});

/** A tag as it is stored: lower case, no "#", spaces as dashes. */
export function tagName(value, limits = MARK_LIMITS) {
  if (typeof value !== 'string') throw new InputError('A tag must be text.');
  const name = value.trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, '-');
  if (!name) throw new InputError('A tag cannot be empty.');
  if (name.length > limits.maxTagLength) throw new InputError(`A tag has at most ${limits.maxTagLength} characters.`);
  if (!/^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u.test(name)) throw new InputError('A tag is made of letters, digits, dashes and underscores.');
  return name;
}

/** The tags of one chat, checked, without doubles, in the order given. */
export function tagList(value, limits = MARK_LIMITS) {
  if (!Array.isArray(value)) throw new InputError('Tags must be a list.');
  const tags = [...new Set(value.map((tag) => tagName(tag, limits)))];
  if (tags.length > limits.maxTagsPerChat) throw new InputError(`A chat has at most ${limits.maxTagsPerChat} tags.`);
  return tags;
}

/** What a group holds for an id, and nothing for a name every object has ("constructor", "toString"). */
export const own = (group, id) => (group && Object.hasOwn(group, id) ? group[id] : undefined);

/** The marks held in a store, whatever its age: older stores have none. */
export function marksOf(data) {
  const marks = data?.marks ?? {};
  return {
    pins: marks.pins && typeof marks.pins === 'object' ? marks.pins : {},
    tags: marks.tags && typeof marks.tags === 'object' ? marks.tags : {},
  };
}

/** The bookmarks held in a store: [{sessionId, messageId, text, at, note?}], in the order they were made. */
export function bookmarksOf(data) {
  const list = data?.marks?.bookmarks;
  return Array.isArray(list) ? list.filter((item) => item && typeof item.sessionId === 'string' && typeof item.messageId === 'string') : [];
}

/**
 * Write the marks back, without those of chats that no longer exist, so the
 * store does not grow for ever. An empty list of chats is taken as "not
 * read", and nothing is dropped. A store without bookmarks holds no empty list.
 */
function keep(data, marks, bookmarks, known) {
  if (known.size) for (const group of [marks.pins, marks.tags]) for (const id of Object.keys(group)) if (!known.has(id)) delete group[id];
  const left = known.size ? bookmarks.filter((item) => known.has(item.sessionId)) : bookmarks;
  data.marks = left.length ? { ...marks, bookmarks: left } : marks;
}

/**
 * Change the marks in `data`. `known` is the set of the person's chat ids:
 * a chat that is not theirs cannot be marked, and the marks of chats that
 * no longer exist are dropped here, so the store does not grow for ever.
 */
export function changeMarks(data, body, { known, now = () => new Date().toISOString(), limits = MARK_LIMITS }) {
  const sessionId = body?.sessionId;
  if (typeof sessionId !== 'string' || !known.has(sessionId)) throw new InputError('That chat is not one of yours.', 404);
  const marks = marksOf(data);
  // The marks of chats that are gone do not count toward the limits.
  if (known.size) for (const group of [marks.pins, marks.tags]) for (const id of Object.keys(group)) if (!known.has(id)) delete group[id];
  if (body.action === 'chat.pin') {
    if (!own(marks.pins, sessionId)) {
      if (Object.keys(marks.pins).length >= limits.maxPins) throw new InputError(`Keep at most ${limits.maxPins} pinned chats. Unpin one first.`, 409);
      marks.pins[sessionId] = now();
    }
  } else if (body.action === 'chat.unpin') delete marks.pins[sessionId];
  else if (body.action === 'chat.tags') {
    const tags = tagList(body.tags, limits);
    if (!tags.length) delete marks.tags[sessionId];
    else {
      if (!own(marks.tags, sessionId) && Object.keys(marks.tags).length >= limits.maxTagged) throw new InputError('Too many chats carry a tag. Remove the tags of a few first.', 409);
      marks.tags[sessionId] = tags;
    }
  } else throw new InputError('Unknown chat action.');
  keep(data, marks, bookmarksOf(data), known);
  return { sessionId, pinned: Boolean(own(marks.pins, sessionId)), tags: own(marks.tags, sessionId) ?? [] };
}

/**
 * The chats as Today lists them: pinned first (the latest pin on top), then
 * the others by last change. Every pinned or tagged chat is in the list, however
 * old; the chats without a mark are the most recent ones only.
 * `rows` are [{id, title, running, updatedAt}]; `drafts` holds the ids of the
 * chats with a text typed and not sent (workbench/drafts.js).
 */
export function chatsView({ rows, marks, drafts = new Set(), limits = MARK_LIMITS }) {
  const { pins, tags } = marks;
  const when = (value) => { const time = new Date(value).getTime(); return Number.isNaN(time) ? 0 : time; };
  const all = rows.map((row) => ({ id: row.id, title: row.title, running: Boolean(row.running), updatedAt: new Date(when(row.updatedAt)).toISOString(), pinned: Boolean(own(pins, row.id)), pinnedAt: own(pins, row.id) ?? null, tags: Array.isArray(own(tags, row.id)) ? own(tags, row.id) : [], draft: drafts.has(row.id) }));
  const pinned = all.filter((chat) => chat.pinned).sort((a, b) => when(b.pinnedAt) - when(a.pinnedAt));
  const others = all.filter((chat) => !chat.pinned).sort((a, b) => when(b.updatedAt) - when(a.updatedAt));
  let recent = 0;
  const kept = others.filter((chat) => chat.tags.length || recent++ < limits.maxRecent);
  const counts = new Map();
  for (const chat of all) for (const tag of chat.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return {
    chats: [...pinned, ...kept].map(({ pinnedAt, ...chat }) => chat),
    tags: [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    limits: { maxPins: limits.maxPins, maxTagsPerChat: limits.maxTagsPerChat, maxTagLength: limits.maxTagLength },
  };
}

/** The chats one action is asked for: a list of ids, without doubles. */
export function chatIds(value, limits = MARK_LIMITS) {
  if (!Array.isArray(value) || !value.length) throw new InputError('Select at least one chat.');
  if (value.some((id) => typeof id !== 'string' || !id || id.length > 160)) throw new InputError('A chat is named by its id.');
  const ids = [...new Set(value)];
  if (ids.length > limits.maxChatsAtOnce) throw new InputError(`Select at most ${limits.maxChatsAtOnce} chats at once.`);
  return ids;
}

/**
 * Add one tag to several chats, or take it off them (`remove`). Each chat is
 * settled on its own: `done` lists the chats that now are as asked, `failed`
 * those that are not, each with the reason in words. A bad tag or a bad list
 * refuses the whole request before anything is written.
 */
export function tagChats(data, body, { known, limits = MARK_LIMITS }) {
  const ids = chatIds(body?.sessionIds, limits), tag = tagName(body.tag, limits), marks = marksOf(data);
  if (known.size) for (const id of Object.keys(marks.tags)) if (!known.has(id)) delete marks.tags[id];
  const done = [], failed = [];
  for (const id of ids) {
    const current = Array.isArray(own(marks.tags, id)) ? own(marks.tags, id) : [];
    if (!known.has(id)) failed.push({ id, reason: 'It is not one of your chats.' });
    else if (body.remove) {
      const left = current.filter((name) => name !== tag);
      if (left.length) marks.tags[id] = left; else delete marks.tags[id];
      done.push(id);
    } else if (current.includes(tag)) done.push(id);
    else if (current.length >= limits.maxTagsPerChat) failed.push({ id, reason: `It already has ${limits.maxTagsPerChat} tags.` });
    else if (!current.length && Object.keys(marks.tags).length >= limits.maxTagged) failed.push({ id, reason: 'Too many chats carry a tag.' });
    else { marks.tags[id] = [...current, tag]; done.push(id); }
  }
  keep(data, marks, bookmarksOf(data), known);
  return { tag, done, failed };
}

const idOf = (event) => { const id = event?.data?.message?.id ?? event?.data?.id; return id == null ? '' : String(id); };
const textOf = (event) => (event?.data?.message?.content ?? event?.data?.content ?? []).filter((part) => part?.type === 'text').map((part) => part.text).join('\n').trim();

/** The answer of a chat that carries this message id, as {text, time}, or null. */
export function answerOf(events, messageId) {
  const found = (events ?? []).find((event) => event.type === 'assistant/message' && idOf(event) === messageId);
  return found ? { text: textOf(found), time: found.time ?? null } : null;
}

/**
 * Add or remove the bookmark of one answer, or write its note. `events` are
 * the events of the chat (only read to add): a message that is not an answer
 * of this chat cannot be marked. Adding twice keeps the first date and the
 * note. A note is one line of the person's own words, kept as typed; an empty
 * one takes the note away.
 */
export function changeBookmarks(data, body, { known, events = [], now = () => new Date().toISOString(), limits = MARK_LIMITS }) {
  const sessionId = body?.sessionId, messageId = body?.messageId;
  if (typeof sessionId !== 'string' || !known.has(sessionId)) throw new InputError('That chat is not one of yours.', 404);
  if (typeof messageId !== 'string' || !messageId || messageId.length > 200) throw new InputError('Say which answer to mark.');
  let bookmarks = bookmarksOf(data);
  const same = (item) => item.sessionId === sessionId && item.messageId === messageId;
  if (body.action === 'bookmark.add') {
    if (!bookmarks.some(same)) {
      const answer = answerOf(events, messageId);
      if (!answer) throw new InputError('That answer is not in this chat.', 404);
      if (bookmarks.filter((item) => known.has(item.sessionId)).length >= limits.maxBookmarks) throw new InputError(`Keep at most ${limits.maxBookmarks} bookmarks. Remove one first.`, 409);
      bookmarks = [...bookmarks, { sessionId, messageId, text: redact(answer.text).replace(/\s+/g, ' ').trim().slice(0, limits.maxBookmarkText), at: now() }];
    }
  } else if (body.action === 'bookmark.remove') bookmarks = bookmarks.filter((item) => !same(item));
  else if (body.action === 'bookmark.note') {
    if (typeof body.note !== 'string') throw new InputError('A note must be text.');
    const note = body.note.replace(/\s+/g, ' ').trim();
    if (note.length > limits.maxBookmarkNote) throw new InputError(`A note has at most ${limits.maxBookmarkNote} characters.`);
    if (!bookmarks.some(same)) throw new InputError('That bookmark is no longer there.', 404);
    bookmarks = bookmarks.map((item) => { if (!same(item)) return item; const { note: _old, ...rest } = item; return note ? { ...rest, note } : rest; });
  } else throw new InputError('Unknown bookmark action.');
  keep(data, marksOf(data), bookmarks, known);
  const kept = bookmarks.find(same);
  return { sessionId, messageId, bookmarked: Boolean(kept), ...(body.action === 'bookmark.note' ? { note: noteOf(kept) } : {}) };
}

const noteOf = (item) => (typeof item?.note === 'string' ? item.note : '');

/** The bookmarks as they are listed: the latest first, each with the title of its chat. `rows` are [{id, title}]. */
export function bookmarksView({ rows, bookmarks, limits = MARK_LIMITS }) {
  const titles = new Map(rows.map((row) => [row.id, row.title]));
  const when = (value) => { const time = new Date(value).getTime(); return Number.isNaN(time) ? 0 : time; };
  return {
    bookmarks: bookmarks.filter((item) => titles.has(item.sessionId))
      .map((item) => ({ sessionId: item.sessionId, messageId: item.messageId, title: titles.get(item.sessionId), text: String(item.text ?? ''), note: noteOf(item), at: new Date(when(item.at)).toISOString() }))
      .sort((a, b) => when(b.at) - when(a.at)),
    limits: { maxBookmarks: limits.maxBookmarks, maxBookmarkNote: limits.maxBookmarkNote },
  };
}

const oneLine = (value, max) => { const text = String(value ?? '').replace(/\s+/g, ' ').trim(); return text.length > max ? `${text.slice(0, max - 1)}…` : text; };
// One line of kept words as plain words: what would start a code block, a heading, a quote, a list, a
// rule or an HTML block is escaped. A sign that only opens bold, code or a strike in the line is left.
const plainLine = (text) => text
  .replace(/^(?=#{1,6}(?: |$)|>|<|[-+*](?: |$)|`{3}|~{3}|([-_*])(?: *\1){2,} *$)/, '\\')
  .replace(/^(\d{1,9})(?=[.)](?: |$))/, '$1\\');
const stamp = (value) => { const day = new Date(value ?? NaN); return Number.isNaN(day.getTime()) ? '' : `${day.toISOString().slice(0, 16).replace('T', ' ')} UTC`; };

/**
 * All the bookmarks as one Markdown file, the latest first: for each, the
 * title of its chat, the dates, the note and the whole answer. `list` is
 * what `bookmarksView` returns; `answers` maps "sessionId/messageId" to
 * the answer as the chat holds it now ({text, time}). An answer that can no
 * longer be read is given by the first words that were kept. What looks like
 * a credential is removed, in the answers and in the notes: a file travels.
 */
export function bookmarksMarkdown({ list, answers = new Map(), now = new Date().toISOString(), max = 4 * 1024 * 1024 }) {
  const head = ['# Bookmarks', '', ...(stamp(now) ? [`- Saved: ${stamp(now)}`] : []), `- ${list.length} ${list.length === 1 ? 'answer' : 'answers'} kept`];
  const parts = list.map((item) => {
    const answer = answers.get(`${item.sessionId}/${item.messageId}`);
    const whole = answer && typeof answer.text === 'string' && answer.text.trim() ? answer.text.trim() : '';
    const note = oneLine(redact(noteOf(item)), 400);
    const facts = [...(stamp(item.at) ? [`- Bookmarked: ${stamp(item.at)}`] : []), ...(answer && stamp(answer.time) ? [`- Answered: ${stamp(answer.time)}`] : []), ...(note ? [`- Note: ${note}`] : [])];
    return [
      `## ${oneLine(redact(item.title) || 'Untitled chat', 240).replace(/^#+\s*/, '')}`,
      '',
      // An answer that starts with a list of the same sign would join the facts as one list: a comment keeps them apart.
      ...(facts.length ? [...facts, '', ...(/^ {0,3}-(?:[ \t]|\r?\n|$)/.test(whole) ? ['<!-- -->', ''] : [])] : []),
      // A fence an answer leaves open is closed, so that it does not take the next bookmark with it.
      whole ? closeFence(redact(whole)) : `${plainLine(oneLine(redact(item.text), 400)) || 'An answer without text.'}\n\n[The answer could not be read from its chat: these are the first words that were kept.]`,
    ].join('\n');
  });
  if (!parts.length) parts.push('No bookmark yet.');
  return cutWithNote(`${head.join('\n')}\n\n${parts.join('\n\n---\n\n')}\n`, max, '[The rest of the bookmarks is left out: they are too long for one file.]');
}

/** The name of that file: "bookmarks-2026-11-11.md". */
export function bookmarksFilename(date = Date.now()) {
  const day = new Date(date);
  return `bookmarks${Number.isNaN(day.getTime()) ? '' : `-${day.toISOString().slice(0, 10)}`}.md`;
}
