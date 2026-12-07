// Ordinary file and shell tools in a session bound to a Mac or SSH runner.
//
// dsh's read, write, edit, glob, grep and bash act on the harness server. In a
// session whose environment is a Mac (Vertex for Mac) or an SSH host they used
// to be denied, so the model failed once before falling back to remote_files /
// remote_exec. This module runs them on the session's runner instead, through
// the same bounded worker protocol, and returns values shaped like each tool's
// own output so its usual rendering and UI cards apply unchanged.
import { isAbsolute, join, posix } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { quote } from './runner.js';

export const ROUTED_TOOLS = new Set(['read', 'write', 'edit', 'glob', 'grep', 'bash']);
const READ_LIMIT = 2000, MAX_LINE = 2000, MAX_READ_BYTES = 256 * 1024, MAX_PATHS = 5000, MAX_MATCHES = 2000, MAX_OUTPUT = 4 * 1024 * 1024;
// What routed bash returns to the model: the tail of each stream, like dsh's own bash, both
// streams together within BASH_TAIL_BYTES. That stays under dsh's spill policy
// (maxInlineTokens 12500 in dsh-base, about 50 000 characters at 4 per token), so a routed
// result is never cut again with "[...]" and stored in a file on the harness server, which this
// session's tools (running on the Mac or SSH host) cannot read.
// A background bash job runs for at most this long (the runner's longest timeout), then is stopped.
export const BACKGROUND_MS = 3_600_000;
const duration = (ms) => ms % 3_600_000 === 0 ? `${ms / 3_600_000} h` : `${Math.round(ms / 60_000)} min`;
export const BASH_TAIL_BYTES = 40_000;
const SEARCH_MS = 60_000;

// One ranged read: the runner's per-read cap. A page further than SCAN_BYTES into a file is refused.
export const CHUNK_BYTES = 4 * 1024 * 1024;
export const SCAN_BYTES = 64 * 1024 * 1024;
const CODES = new Set(['ENOENT', 'EISDIR', 'ENOTDIR', 'ETOOBIG', 'EOUTSIDE', 'EACCES', 'EINVAL']);

/**
 * The stable code of a runner error: its `code` when the runner sent one (round 2),
 * else recognized from the text older runners (worker.py, Vertex for Mac) write.
 */
export function errorCode(error) {
  if (typeof error?.code === 'string' && CODES.has(error.code)) return error.code;
  const message = String(error?.message ?? error ?? '');
  if (/no such file|errno 2\b|enoent/i.test(message)) return 'ENOENT';
  if (/at most 4 MiB|too large/i.test(message)) return 'ETOOBIG';
  if (/leaves the configured workspace/i.test(message)) return 'EOUTSIDE';
  if (/not a directory|errno 20\b/i.test(message)) return 'ENOTDIR';
  if (/is a directory|errno 21\b/i.test(message)) return 'EISDIR';
  if (/permission denied|errno 13\b/i.test(message)) return 'EACCES';
  return undefined;
}

/** A runner that predates an action (`stat`) answers that it does not know it. */
export const unsupported = (error) => /unknown runtime operation/i.test(String(error?.message ?? error ?? ''));

/**
 * One byte range of a file from a runner that supports ranged reads, or undefined
 * from an older one (it ignores offset/length and refuses a file over 4 MiB, or
 * returns the whole file without `offset`).
 * @param read - (offset, length) -> the runner's read result.
 */
export async function readRange(read, offset, length) {
  let result;
  try { result = await read(offset, length); } catch (error) { if (errorCode(error) === 'ETOOBIG') return undefined; throw error; }
  if (!Number.isInteger(result?.size) || result.offset !== offset || typeof result.base64 !== 'string') return undefined;
  return { path: result.path, size: result.size, data: Buffer.from(result.base64, 'base64') };
}

/**
 * dsh's spill policy cuts a large tool result and stores it whole in a file on the harness
 * server: "(Omitted N bytes. Full formatted result stored at: <path>. Use read ... grep ...)".
 * In a Mac or SSH session read and grep act on the runner, so that path cannot be reached.
 * Returns the content with each such pointer replaced by what the model can do instead, or
 * undefined when it has none.
 */
const SPILL_POINTER = / Full formatted result stored at: \S+\. [^()\n]*\)/g;
export function spillNotice(content, where = 'the runner') {
  if (!Array.isArray(content) || !content.some((block) => block?.type === 'text' && typeof block.text === 'string' && block.text.search(SPILL_POINTER) !== -1)) return undefined;
  const honest = ` The full result was kept only on the harness server, which this session's tools cannot read: they run on ${where}. Narrow the request instead; for a command, pipe it to tail -n 200 or grep, or redirect it to a file in the workspace and read parts of that file.)`;
  return content.map((block) => block?.type === 'text' ? { ...block, text: block.text.replace(SPILL_POINTER, honest) } : block);
}

/** Root of the runner's workspace, where relative paths resolve. */
export const runnerRoot = (runner) => runner?.kind === 'device' ? runner.root : runner?.kind === 'ssh' ? runner.ssh?.root : undefined;

/**
 * Map a model-supplied path onto the runner. Relative paths stay relative to the
 * workspace; a path under the session's local control folder (which the model
 * sees as its working directory) is taken as the same place on the runner.
 */
export function remotePath(path, { root, localCwd } = {}) {
  if (typeof path !== 'string' || !path.trim()) return '.';
  let value = path.trim();
  if (value === '~' || value.startsWith('~/')) return value; // never expanded here: runRoutedTool refuses it
  if (localCwd && isAbsolute(value) && localCwd !== root && (value === localCwd || value.startsWith(`${localCwd.replace(/\/$/, '')}/`))) value = value.slice(localCwd.replace(/\/$/, '').length).replace(/^\/+/, '') || '.';
  return value;
}
const absolute = (root, path) => isAbsolute(path) ? path : posix.normalize(join(root, path));
const relativeTo = (base, path) => path === base ? '.' : path.startsWith(`${base.replace(/\/$/, '')}/`) ? path.slice(base.replace(/\/$/, '').length + 1) : path;

function decodeText(base64, path) {
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.includes(0)) throw new Error(`cannot read "${path}": binary file (use remote_files with action "download")`);
  return bytes.toString('utf8');
}
const splitLines = (text) => { const lines = text.split(/\r?\n/); if (lines.length > 1 && lines.at(-1) === '') lines.pop(); return text === '' ? [] : lines; };
const positive = (value, name, fallback) => { if (value === undefined) return fallback; if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`); return value; };

/** Expand one level of {a,b} alternation, as rg and dsh's glob accept. */
export function expandBraces(pattern) {
  const match = /\{([^{}]*)\}/.exec(pattern);
  if (!match) return [pattern];
  return match[1].split(',').flatMap((part) => expandBraces(pattern.slice(0, match.index) + part + pattern.slice(match.index + match[0].length)));
}

/**
 * A shell script listing files matching a glob: rg when the runner has it, else find.
 * It exits with the search command's own status (not head's), so errors surface.
 */
export function globScript(dir, pattern) {
  const anchored = pattern.includes('/');
  const findTests = expandBraces(pattern).map((p) => anchored ? `-path ${quote(`./${p.replace(/^\.\//, '').replace(/\*\*\/?/g, '*')}`)}` : `-name ${quote(p)}`).join(' -o ');
  return [
    `cd -- ${quote(dir)} || exit 2`,
    `if command -v rg >/dev/null 2>&1; then rg --files --hidden --no-ignore --no-messages --glob '!.git' --glob ${quote(pattern)} --sortr modified | head -n ${MAX_PATHS}; s=\${PIPESTATUS[0]}`,
    `else find . -path ./.git -prune -o -type f \\( ${findTests} \\) -print | sed 's#^\\./##' | head -n ${MAX_PATHS}; s=\${PIPESTATUS[0]}; fi`,
    'exit "$s"',
  ].join('\n');
}

/**
 * A shell script searching contents: rg --json when available, else grep -rnH.
 * It exits with the search command's own status: 1 is no match, 2 an error (a bad regex).
 */
export function grepScript(dir, pattern, target, include) {
  const where = target ? quote(target) : '.';
  const rgGlob = include ? ` --glob ${quote(include)}` : '';
  const grepInclude = include ? expandBraces(include).map((g) => ` --include=${quote(g)}`).join('') : '';
  return [
    `cd -- ${quote(dir)} || exit 2`,
    `if command -v rg >/dev/null 2>&1; then rg --json --no-messages --hidden --glob '!.git'${rgGlob} --regexp ${quote(pattern)} -- ${where} | head -n ${MAX_MATCHES * 3}; s=\${PIPESTATUS[0]}`,
    `else grep -rnHIE --exclude-dir=.git${grepInclude} -e ${quote(pattern)} -- ${where} | head -n ${MAX_MATCHES}; s=\${PIPESTATUS[0]}; fi`,
    'exit "$s"',
  ].join('\n');
}

export function parseGrepOutput(stdout) {
  const matches = [];
  for (const line of stdout.split('\n')) {
    if (!line) continue;
    if (line.startsWith('{')) {
      try {
        const record = JSON.parse(line);
        if (record.type !== 'match') continue;
        const text = record.data?.lines?.text;
        matches.push({ path: String(record.data?.path?.text ?? '').replace(/^\.\//, ''), lineNumber: record.data?.line_number ?? 0, line: typeof text === 'string' ? text.replace(/\r?\n$/, '') : '(line is not valid UTF-8)' });
        continue;
      } catch { /* not rg JSON: plain grep output below */ }
    }
    const m = /^(.*?):(\d+):(.*)$/.exec(line);
    if (m) matches.push({ path: m[1].replace(/^\.\//, ''), lineNumber: Number(m[2]), line: m[3] });
  }
  return matches.slice(0, MAX_MATCHES);
}

/**
 * Run one routed tool call on the session's runner.
 * @param name - the dsh tool name (one of ROUTED_TOOLS).
 * @param args - its parsed arguments.
 * @param io - { root, localCwd, where, file(action, path, content?), run(command, timeoutMs, {audit}) -> {stdout,stderr,exitCode,status,truncated}, start(command, timeoutMs) -> job }
 * @returns a value matching that tool's own output schema.
 */
export async function runRoutedTool(name, args, io) {
  const { root } = io;
  const at = (path) => {
    const value = remotePath(path, io);
    if (value === '~' || value.startsWith('~/')) throw new Error(`Use a path inside the workspace (${root}); "~" is not expanded by file tools.`);
    return value;
  };
  // A search that timed out, was cancelled or failed must not pass for a complete result.
  const searched = (tool, result, count, limit) => {
    if (result.status === 'cancelled') throw new Error(`${tool} was cancelled.`);
    if (result.status === 'timed_out') throw new Error(`${tool} timed out after ${SEARCH_MS / 1000} s on ${io.where ?? 'the runner'}${count ? ` (${count} partial results discarded)` : ''}; narrow the path or the pattern.`);
    if (count >= limit || result.exitCode === 0 || result.exitCode === 1) return;
    // Exit 2 with matches is a partial result (an unreadable folder), as dsh's own search;
    // 141 is grep cut by head (SIGPIPE) once the output reached its cap.
    if (count > 0 && (result.exitCode === 2 || result.exitCode === 141 || result.truncated)) return;
    const detail = (result.stderr ?? '').trim().slice(-1500);
    throw new Error(`${tool} failed${result.exitCode === null ? '' : ` (exit ${result.exitCode})`}${detail ? `: ${detail}` : '.'}`);
  };
  const readText = async (path) => { const result = await io.file('read', path); return { path: absolute(root, result.path), text: decodeText(result.base64, path) }; };
  // A file over the runner's 4 MiB whole-file cap is read in byte ranges, counting its lines as dsh's read does.
  const readPage = async (path, offset, limit, refusal) => {
    const chunk = io.chunkBytes ?? CHUNK_BYTES, scan = io.scanBytes ?? SCAN_BYTES;
    const range = (at, length) => readRange((o, l) => io.file('read', path, undefined, { offset: o, length: l }), at, length);
    const first = await range(0, chunk);
    if (!first) throw refusal; // an older runner: no ranged reads
    const lines = [], decoder = new StringDecoder('utf8');
    let size = first.size, position = 0, total = 0, current = '', bytes = 0, full = false, pending = first;
    // `terminated`: a newline followed the line. Only then is a final \r part of the line break,
    // as in the whole-file path (splitLines); an unterminated last line keeps it.
    const take = (raw, terminated) => {
      total += 1;
      if (full || total < offset) return;
      const line = terminated && raw.endsWith('\r') ? raw.slice(0, -1) : raw;
      const value = line.length > MAX_LINE ? `${line.slice(0, MAX_LINE)}... (line truncated)` : line;
      bytes += Buffer.byteLength(value) + 1;
      if (bytes > MAX_READ_BYTES && lines.length) { full = true; return; }
      lines.push({ number: total, text: value });
      if (lines.length >= limit) full = true;
    };
    for (;;) {
      const data = pending.data;
      if (data.includes(0)) throw new Error(`cannot read "${path}": binary file (use remote_files with action "download")`);
      position += data.length; size = pending.size;
      let text = decoder.write(data), at = 0, next;
      while ((next = text.indexOf('\n', at)) !== -1) { take(current + text.slice(at, next), true); current = ''; at = next + 1; }
      // A line longer than shown is kept only as far as it is shown.
      current = (current + text.slice(at)).slice(0, MAX_LINE + 2);
      if (position >= size || !data.length) break;
      // Past the scan window, a page that has started is still filled (within its line and byte
      // caps); one that has not started is refused.
      if (position >= scan && !full && total + 1 < offset) {
        throw new Error(`cannot read "${path}" from line ${offset}: it lies past the first ${scan} bytes of a ${size}-byte file; use bash (sed -n '${offset},${offset + limit - 1}p', tail) for that part.`);
      }
      if (full) {
        // The page is complete before the end: count the remaining lines on the runner instead of fetching them.
        const counted = await io.run(`LC_ALL=C wc -l < ${quote(absolute(root, path))}`, SEARCH_MS);
        const newlines = Number.parseInt(String(counted.stdout).trim(), 10);
        if (counted.exitCode !== 0 || !Number.isSafeInteger(newlines)) throw new Error(`cannot count the lines of "${path}"${counted.stderr ? `: ${String(counted.stderr).trim().slice(-500)}` : '.'}`);
        const end = await range(size - 1, 1);
        return { path: absolute(root, first.path), offset, lines, totalLines: newlines + (end && end.data[0] !== 10 ? 1 : 0) };
      }
      pending = await range(position, chunk);
      if (!pending) throw refusal;
    }
    const rest = current + decoder.end();
    if (rest.length) take(rest, false);
    return { path: absolute(root, first.path), offset, lines, totalLines: total };
  };
  switch (name) {
    case 'read': {
      if (typeof args.file_path !== 'string' || !args.file_path.trim()) throw new Error('file_path must be a non-empty string');
      const offset = positive(args.offset, 'offset', 1), limit = positive(args.limit, 'limit', READ_LIMIT);
      if (limit > READ_LIMIT) throw new Error(`limit must be less than or equal to ${READ_LIMIT}`);
      const target = at(args.file_path);
      let whole;
      try { whole = await readText(target); } catch (error) {
        if (errorCode(error) !== 'ETOOBIG') throw error;
        return readPage(target, offset, limit, error);
      }
      const { path, text } = whole;
      const all = splitLines(text), lines = [];
      let bytes = 0;
      for (let i = offset - 1; i < all.length && lines.length < limit; i += 1) {
        const value = all[i].length > MAX_LINE ? `${all[i].slice(0, MAX_LINE)}... (line truncated)` : all[i];
        bytes += Buffer.byteLength(value) + 1;
        if (bytes > MAX_READ_BYTES && lines.length) break;
        lines.push({ number: i + 1, text: value });
      }
      return { path, offset, lines, totalLines: all.length };
    }
    case 'write': {
      if (typeof args.file_path !== 'string' || !args.file_path.trim()) throw new Error('file_path must be a non-empty string');
      const target = at(args.file_path);
      // Only a missing file is a new one; an unreadable existing file is still an update.
      let before = null, existed = true;
      try { before = (await readText(target)).text; } catch (error) {
        const message = String(error?.message ?? error), code = errorCode(error);
        if (code === 'ENOENT') existed = false;
        else if (code !== 'ETOOBIG' && !/binary file/i.test(message)) throw new Error(`cannot check "${args.file_path}" before writing it: ${message}`);
      }
      const result = await io.file('write', target, args.content ?? '');
      return { path: absolute(root, result.path), operation: existed ? 'update' : 'create', before, after: args.content ?? '' };
    }
    case 'edit': {
      if (typeof args.file_path !== 'string' || !args.file_path.trim()) throw new Error('file_path must be a non-empty string');
      if (!args.old_string) throw new Error('old_string must be a non-empty string');
      if (args.old_string === args.new_string) throw new Error('old_string and new_string must differ');
      const target = at(args.file_path), { path, text: before } = await readText(target);
      const count = before.split(args.old_string).length - 1;
      if (count === 0) throw new Error(`old_string was not found in ${path}`);
      if (count > 1 && !args.replace_all) throw new Error(`old_string appears ${count} times in ${path}; add surrounding context to make it unique, or set replace_all`);
      const after = args.replace_all ? before.split(args.old_string).join(args.new_string) : before.replace(args.old_string, () => args.new_string);
      await io.file('write', target, after);
      return { path, before, after };
    }
    case 'glob': {
      if (typeof args.pattern !== 'string' || !args.pattern.trim()) throw new Error('pattern must be a non-empty string');
      const dir = absolute(root, at(args.path ?? '.'));
      const result = await io.run(globScript(dir, args.pattern), SEARCH_MS);
      const paths = result.stdout.split('\n').filter(Boolean).map((p) => p.replace(/^\.\//, '')).slice(0, MAX_PATHS);
      searched('glob', result, paths.length, MAX_PATHS);
      return { root: args.path === undefined ? '.' : relativeTo(root, dir), paths };
    }
    case 'grep': {
      if (typeof args.pattern !== 'string' || !args.pattern) throw new Error('pattern must be a non-empty string');
      const target = args.path === undefined ? undefined : absolute(root, at(args.path));
      const result = await io.run(grepScript(root, args.pattern, target && relativeTo(root, target), args.include), SEARCH_MS);
      const lines = result.stdout.split('\n').filter(Boolean).length;
      searched('grep', result, lines, result.stdout.startsWith('{') ? MAX_MATCHES * 3 : MAX_MATCHES);
      return { matches: parseGrepOutput(result.stdout) };
    }
    case 'bash': {
      if (typeof args.command !== 'string' || !args.command.trim()) throw new Error('command must be a non-empty string');
      const timeoutMs = Math.min(Math.max(Math.round(args.timeoutMs ?? 120_000), 1000), 600_000);
      const cwd = args.workdir ? absolute(root, at(args.workdir)) : root;
      const command = cwd === root ? args.command : `cd -- ${quote(cwd)} || exit 1\n${args.command}`;
      if (args.run_in_background) {
        const job = await io.start(command, BACKGROUND_MS);
        return { kind: 'foreground', cwd, exitCode: null, signal: null, timedOut: false, aborted: false, timeoutMs: BACKGROUND_MS, stdout: { text: `Started remote job ${job.id} on ${io.where} (ends after ${duration(BACKGROUND_MS)}). Follow it with remote_job (action "status"), stop it with remote_job (action "cancel").`, truncated: false }, stderr: { text: '', truncated: false } };
      }
      const result = await io.run(command, timeoutMs, { audit: true, tail: BASH_TAIL_BYTES });
      // io.run already renders within the budget; a runner answering with more is cut here, at lines.
      const budgets = bashBudgets(Buffer.byteLength(result.stdout ?? ''), Buffer.byteLength(result.stderr ?? ''));
      const stdout = lineTail(result.stdout, budgets.stdout), stderr = lineTail(result.stderr, budgets.stderr);
      // An older runner stops sending past its own limit without saying which stream: mark both.
      // A newer one names the stream with a gap event, already counted in each stream's flag.
      const cut = result.truncated === true && !result.gaps;
      for (const note of [result.queued ? queuedNote(io.where, result.queued) : '', result.note]) if (note) stderr.text += `${stderr.text && !stderr.text.endsWith('\n') ? '\n' : ''}[${note}]\n`;
      return { kind: 'foreground', cwd, exitCode: result.exitCode, signal: null, timedOut: result.status === 'timed_out', aborted: result.status === 'cancelled', timeoutMs, stdout: { text: stdout.text, truncated: stdout.truncated || cut || result.stdoutTruncated === true }, stderr: { text: stderr.text, truncated: stderr.truncated || cut || result.stderrTruncated === true } };
    }
    default: throw new Error(`${name} cannot run on this session's runner.`);
  }
}

/** Said of a command that never left the queue of the runner `where` (`queued`: its last queued event). */
export function queuedNote(where, { running, position } = {}) {
  const count = (n) => Number.isSafeInteger(n) && n >= 0;
  const detail = [count(running) ? `${running} running there` : '', count(position) ? `this one ${position} in line` : ''].filter(Boolean).join(', ');
  return `It never started: it was still waiting for a free command slot on ${where}${detail ? ` (${detail})` : ''}.`;
}

/** The last maxBytes of a text, cut at a character boundary. */
export function tail(text, maxBytes) {
  const bytes = Buffer.from(text ?? '');
  if (bytes.length <= maxBytes) return { text: text ?? '', truncated: false };
  let start = bytes.length - maxBytes;
  while (start < bytes.length && (bytes[start] & 0xc0) === 0x80) start += 1; // skip a split character's tail
  return { text: bytes.subarray(start).toString('utf8'), truncated: true };
}

/**
 * The last maxBytes of a text, starting at a line: the partial first line of the kept part is
 * dropped. Only a single line longer than maxBytes is cut inside the line (at a character).
 * @param whole - the text is all of its output: kept whole when it fits. When false (already a
 *   tail), its first line may itself be partial and is dropped like a cut one.
 */
export function lineTail(text, maxBytes, { whole = true } = {}) {
  const value = text ?? '', bytes = Buffer.from(value);
  if (whole && bytes.length <= maxBytes) return { text: value, truncated: false };
  let start = Math.max(0, bytes.length - maxBytes);
  while (start < bytes.length && (bytes[start] & 0xc0) === 0x80) start += 1;
  const atLine = start === 0 ? whole : bytes[start - 1] === 0x0a;
  if (!atLine) {
    const newline = bytes.indexOf(0x0a, start);
    if (newline !== -1 && newline < bytes.length - 1) start = newline + 1;
  }
  return { text: bytes.subarray(start).toString('utf8'), truncated: true };
}

/** A head that ends at a line: the partial last line is dropped, unless it is the only line. */
function lineHead(text) {
  if (!text || text.endsWith('\n')) return text;
  const newline = text.lastIndexOf('\n');
  return newline === -1 ? text : text.slice(0, newline + 1);
}

/**
 * Split one budget between stdout and stderr: each keeps all it has when both fit; a stream
 * needing less than half leaves the rest to the other; otherwise half each.
 */
export function bashBudgets(stdoutBytes, stderrBytes, total = BASH_TAIL_BYTES) {
  if (stdoutBytes + stderrBytes <= total) return { stdout: stdoutBytes, stderr: stderrBytes };
  const half = Math.floor(total / 2);
  if (stderrBytes <= half) return { stdout: total - stderrBytes, stderr: stderrBytes };
  if (stdoutBytes <= half) return { stdout: stdoutBytes, stderr: total - stdoutBytes };
  return { stdout: half, stderr: total - half };
}

/**
 * Collect a command's output from the worker protocol's events.
 * By default it keeps the first 4 MiB per stream; with tailChars it keeps the last ones.
 * A `gap` event (round 2: output past the runner's limit) is followed by the stream's
 * tail (`tail: true`); the head-keeping mode drops that tail, the tail mode shows the
 * omission with render().
 */
export function collector({ tailChars } = {}) {
  const fresh = () => ({ text: '', truncated: false, received: 0, omitted: 0, gap: false, mark: -1 });
  const streams = { stdout: fresh(), stderr: fresh() };
  let gaps = false, queued = null;
  return {
    onEvent: (event) => {
      // The Mac's hub holds a command while all its command slots are taken: {type:'queued', running, position}.
      if (event?.type === 'queued') { queued = { running: event.running, position: event.position }; return; }
      if (['started', 'stdout', 'stderr', 'gap'].includes(event?.type)) queued = null; // it has started

      if (event?.type === 'gap') {
        const stream = streams[event.stream];
        if (!stream) return;
        const omitted = Number.isSafeInteger(event.omittedBytes) && event.omittedBytes > 0 ? event.omittedBytes : 0;
        // A gap of 0 bytes: the tail follows on directly, nothing of this stream is lost.
        gaps = true; stream.gap = true; stream.omitted += omitted;
        if (omitted) stream.truncated = true;
        if (stream.mark < 0) stream.mark = stream.text.length;
        return;
      }
      const stream = streams[event?.type];
      if (!stream || typeof event.text !== 'string') return;
      if (tailChars) {
        stream.received += Buffer.byteLength(event.text);
        stream.text += event.text;
        // Trim in steps so long output is not copied on every event.
        if (stream.text.length > tailChars * 2) {
          const cut = stream.text.length - tailChars;
          stream.text = stream.text.slice(cut); stream.truncated = true;
          if (stream.mark >= 0) stream.mark = stream.mark >= cut ? stream.mark - cut : -2; // -2: the head was trimmed away
        }
      } else if (event.tail && stream.omitted) stream.truncated = true; // not contiguous with the head kept here
      else if (stream.text.length < MAX_OUTPUT) stream.text += event.text;
      else stream.truncated = true;
    },
    /**
     * One stream within maxBytes: head, "[... N bytes omitted ...]", tail when a gap
     * was reported and everything fits; else the omission line then the last bytes,
     * N counting every byte not shown.
     */
    render(name, maxBytes) {
      const stream = streams[name];
      // Cuts fall at line boundaries (lineTail, lineHead); bytes dropped there count as omitted.
      if (!stream.gap || !stream.omitted) {
        const shown = lineTail(stream.text, maxBytes, { whole: !stream.truncated });
        return { text: shown.text, truncated: shown.truncated || stream.truncated };
      }
      const line = (n) => `[... ${n} bytes omitted ...]\n`;
      if (stream.mark >= 0 && stream.received === Buffer.byteLength(stream.text)) {
        const head = lineHead(stream.text.slice(0, stream.mark)), rest = lineTail(stream.text.slice(stream.mark), Infinity, { whole: false }).text;
        const omitted = stream.received + stream.omitted - Buffer.byteLength(head) - Buffer.byteLength(rest);
        const joined = `${head}${head && !head.endsWith('\n') ? '\n' : ''}${line(omitted)}${rest}`;
        if (Buffer.byteLength(joined) <= maxBytes) return { text: joined, truncated: true };
      }
      const shown = lineTail(stream.text, Math.max(0, maxBytes - 64), { whole: false }).text;
      return { text: `${line(stream.received + stream.omitted - Buffer.byteLength(shown))}${shown}`, truncated: true };
    },
    /** Bytes a stream needs to be shown whole (with room for an omission line). */
    size(name) { const stream = streams[name]; return Buffer.byteLength(stream.text) + (stream.gap && stream.omitted ? 64 : 0); },
    get gaps() { return gaps; },
    /** The last queued event when the command never started after it, else null. */
    get queued() { return queued; },
    get stdout() { return tailChars && streams.stdout.text.length > tailChars ? streams.stdout.text.slice(-tailChars) : streams.stdout.text; },
    get stderr() { return tailChars && streams.stderr.text.length > tailChars ? streams.stderr.text.slice(-tailChars) : streams.stderr.text; },
    get stdoutTruncated() { return streams.stdout.truncated || Boolean(tailChars && streams.stdout.text.length > tailChars); },
    get stderrTruncated() { return streams.stderr.truncated || Boolean(tailChars && streams.stderr.text.length > tailChars); },
    get truncated() { return streams.stdout.truncated || streams.stderr.truncated; },
  };
}
