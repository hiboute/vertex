/** kit/markdown.js: a chat as a Markdown file the person downloads.
 *
 * Title, date and model on top, then the turns in order: what the person
 * wrote (with the names of the files attached), what was answered (code blocks
 * as written), and one short line per tool call. Tool outputs and the model's
 * private reasoning are left out. Credentials that look like credentials are
 * removed, because a downloaded file travels.
 */
import { redact } from './redact.js';

const MAX_BYTES = 4 * 1024 * 1024;
const oneLine = (value, max) => { const text = String(value ?? '').replace(/\s+/g, ' ').trim(); return text.length > max ? `${text.slice(0, max - 1)}…` : text; };
const blocksOf = (event) => event?.data?.content ?? event?.data?.message?.content ?? [];
const textOf = (event) => blocksOf(event).filter((part) => part?.type === 'text' && typeof part.text === 'string').map((part) => part.text).join('\n\n').trim();
const fromPerson = (event) => !event.data?.source?.kind || event.data.source.kind === 'user';

/**
 * The line that closes the code fence a text leaves open, or '' when it leaves
 * none. A fence is a line of three or more backticks or tildes; it is closed
 * by a line of the same mark, at least as long, with nothing after it.
 * @param indent - how far in a fence may start (3 at the top level, more under a list item).
 */
export function fenceLeftOpen(text, indent = 3) {
  let open = null;
  for (const line of String(text ?? '').split(/\r\n?|\n/)) {
    const found = /^( *)(`{3,}|~{3,})(.*)$/.exec(line);
    if (!found || found[1].length > indent) continue;
    const [, lead, mark, rest] = found;
    if (!open) { if (mark[0] !== '`' || !rest.includes('`')) open = {lead, mark}; }
    else if (mark[0] === open.mark[0] && mark.length >= open.mark.length && !rest.trim()) open = null;
  }
  return open ? `${open.lead}${open.mark}` : '';
}
/** The text, with the code fence it leaves open closed: what follows it stays out of the code block. */
export function closeFence(text, indent = 3) {
  const fence = fenceLeftOpen(text, indent);
  return fence ? `${String(text).replace(/\s+$/, '')}\n${fence}` : String(text ?? '');
}
/** A text cut at `max` characters, with the note that says so set after the code block the cut fell in. */
export function cutWithNote(text, max, note, indent = 3) {
  return text.length > max ? `${closeFence(text.slice(0, max), indent)}\n\n${note}\n` : text;
}

/** A file name that is safe on every system: letters, digits and dashes. */
export function markdownFilename(title, date) {
  const slug = String(title ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
  const day = new Date(date ?? Date.now());
  const stamp = Number.isNaN(day.getTime()) ? '' : `-${day.toISOString().slice(0, 10)}`;
  return `${slug || 'chat'}${stamp}.md`;
}

// The one argument that says what a tool call was about, when there is one.
const TELLING = ['command', 'cmd', 'path', 'file_path', 'filePath', 'file', 'url', 'query', 'pattern', 'prompt', 'description', 'name'];
/** One line for a tool call: its name and what it was pointed at. */
export function toolLine({name, args, failed = false}) {
  let about = '';
  try {
    const value = typeof args === 'string' ? JSON.parse(args || '{}') : args;
    if (value && typeof value === 'object') {
      const key = TELLING.find((key) => typeof value[key] === 'string' && value[key].trim());
      about = key ? value[key] : Object.keys(value).length ? JSON.stringify(value) : '';
    } else if (value != null) about = String(value);
  } catch { about = String(args ?? ''); }
  // Backticks would end the code span, so they are written as quotes.
  about = oneLine(redact(about), 120).replaceAll('`', "'");
  const tool = oneLine(name || 'tool', 80).replaceAll('`', "'");
  return `> Tool \`${tool}\`${about ? `: \`${about}\`` : ''}${failed ? ' (failed)' : ''}`;
}

/** The names of what a message carries besides text. */
export function attachmentNames(content) {
  return (content ?? []).flatMap((part) => {
    if (part?.type === 'file') return [oneLine(part.attachment?.name || part.name || 'file', 160)];
    if (part?.type === 'image') return [oneLine(part.attachment?.name || part.name || `image${part.attachment?.mediaType ? ` (${part.attachment.mediaType})` : ''}`, 160)];
    return [];
  });
}

/** The models that answered, in order of first use: "provider/model". */
export function modelsOf(events) {
  const seen = [];
  for (const event of events ?? []) {
    const config = event.type === 'request/header' ? event.data?.header?.config : event.type === 'request/context' ? event.data : null;
    if (!config?.model) continue;
    const name = oneLine(config.provider ? `${config.provider}/${config.model}` : config.model, 120);
    if (!seen.includes(name)) seen.push(name);
  }
  return seen;
}

/** The whole chat as Markdown. */
export function chatMarkdown({title, sessionId, events = [], updatedAt, max = MAX_BYTES}) {
  const first = events.find((event) => event.time)?.time ?? updatedAt;
  const started = new Date(first ?? NaN);
  const models = modelsOf(events);
  const head = [
    `# ${oneLine(redact(title) || 'Chat', 240).replace(/^#+\s*/, '')}`,
    '',
    ...(Number.isNaN(started.getTime()) ? [] : [`- Date: ${started.toISOString().slice(0, 16).replace('T', ' ')} UTC`]),
    `- Model: ${models.length ? models.join(', ') : 'not recorded'}`,
    ...(sessionId ? [`- Chat: ${oneLine(sessionId, 160)}`] : []),
  ];
  const failed = new Set(events.filter((event) => event.type === 'tool/result' && (event.data?.error || event.data?.message?.isError)).map((event) => event.data?.message?.toolCallId).filter(Boolean));
  const sections = [];
  const told = new Set(); // tool calls already written, by id
  let open = null; // the section being written: {role, lines}
  const section = (role) => { if (open?.role !== role) { open = {role, lines: []}; sections.push(open); } return open; };
  const tool = (id, name, args) => { if (id && told.has(id)) return; if (id) told.add(id); section('assistant').lines.push(toolLine({name, args, failed: failed.has(id)})); };
  for (const event of events) {
    if (event.type === 'user/message') {
      if (!fromPerson(event)) continue; // context the harness added, not the person's words
      const text = redact(textOf(event)), names = attachmentNames(blocksOf(event));
      if (!text && !names.length) continue;
      open = null;
      const part = section('user');
      // A fence a message leaves open is closed, so that it does not take the next heading with it.
      if (text) part.lines.push(closeFence(text));
      if (names.length) part.lines.push(`Attachments: ${names.join(', ')}`);
    } else if (event.type === 'assistant/message') {
      const text = redact(textOf(event));
      if (text) section('assistant').lines.push(closeFence(text));
      // A tool call is in the message and also has its own event: write it once.
      for (const part of blocksOf(event)) if (part?.type === 'tool-call') tool(part.id, part.name, part.arguments);
    } else if (event.type === 'tool/call') tool(event.data?.callId, event.data?.name, event.data?.arguments);
  }
  const body = sections.map((part) => {
    // Tool lines that follow each other stay together as one quoted block.
    const blocks = [];
    for (const line of part.lines) { if (line.startsWith('> Tool ') && blocks.at(-1)?.startsWith('> Tool ')) blocks[blocks.length - 1] += `\n${line}`; else blocks.push(line); }
    return `## ${part.role === 'user' ? 'You' : 'Assistant'}\n\n${blocks.join('\n\n')}`;
  });
  if (!body.length) body.push('This chat has no messages yet.');
  return cutWithNote(`${head.join('\n')}\n\n${body.join('\n\n')}\n`, max, '[The rest of this chat is left out: it is too long for one file.]');
}
