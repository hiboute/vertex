// The session's Files panel and terminal in a Mac or SSH session.
//
// dsh's Files panel (workspaceFiles) and terminal pane (terminalController) act
// on the session's local folder, which for a Mac or SSH session is only a
// control folder on the harness server. This module overrides their methods on
// the live service instances, for remote-bound sessions only: the Files panel
// lists and reads the runner's workspace through the worker operations, and the
// terminal pane opens a shell on the Mac or over ssh (pty.js), never on the
// harness server.
//
// dsh offers no public seam for this (0.2.2-rc.5 and 0.2.3-alpha.4: the Files
// panel and the terminal always use the process-wide providers). The override
// therefore binds only to the service shape it was tested with (FILES_SURFACE,
// TERMINAL_SURFACE): bindSurface checks the methods, their parameter counts and
// the call path from dsh's Remote entry points to the method it replaces, and
// refuses to bind with a stated reason when any of them differ. A refused
// surface does not fall back silently: its Remote entry points answer remote
// sessions with that reason (guardMethods), and index.js reports the refusal.
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { CHUNK_BYTES, errorCode, readRange, remotePath, runnerRoot, SCAN_BYTES, unsupported } from './routed.js';
import { MAX_FILE, quote } from './runner.js';
import { remoteTerminalSubprocess } from './pty.js';

const ORIGINAL = Symbol.for('cordis.original');
const MAX_LINES = 5000;
// dsh's own caps (workspace-files config defaults): one page or byte window, and one whole file.
const PAGE_BYTES = 2 * 1024 * 1024, WHOLE_FILE_BYTES = 32 * 1024 * 1024;
// A runner that answered "unknown operation" to stat is asked again after this long (it may update).
const STAT_RETRY_MS = 5 * 60_000;

/**
 * A failure dsh's workspace-files clients branch on: its RemoteError, built
 * structurally (dsh identifies it by the isDSHRemoteError marker and `code`, never instanceof).
 */
export function remoteError(code, message, details = {}, cause) {
  return Object.assign(new Error(message, cause ? { cause } : undefined), { name: 'RemoteError', code, details, isDSHRemoteError: true });
}

/** A runner error as dsh's workspace-file RemoteError, where dsh has one for it; others pass unchanged. */
export function workspaceError(error, path, { listing = false } = {}) {
  if (error?.isDSHRemoteError) return error;
  const message = String(error?.message ?? error);
  switch (errorCode(error)) {
    case 'ENOENT': return remoteError('workspace-file/not-found', `no entry at "${path}"`, { path }, error);
    // A file where a folder is expected: dsh reports a missing entry for a file path, not-directory for a listing.
    case 'ENOTDIR': return listing ? remoteError('workspace-file/not-directory', `"${path}" is a file`, { path, kind: 'file' }, error) : remoteError('workspace-file/not-found', `no entry at "${path}"`, { path }, error);
    case 'EISDIR': return remoteError('workspace-file/not-regular-file', `"${path}" is a directory`, { path, kind: 'directory' }, error);
    case 'ETOOBIG': return remoteError('workspace-file/too-large', `"${path}" exceeds the runner's limit: ${message}`, { path, limit: MAX_FILE }, error);
    case 'EOUTSIDE': return remoteError('workspace-file/outside-workspace', `"${path}" is outside the workspace`, { path }, error);
    default: return error;
  }
}
// Files the panel's search lists on a runner, and how long it may take.
const SEARCH_ENTRIES = 20_000, SEARCH_MS = 30_000;

const remote = (runner) => runner?.kind === 'ssh' || runner?.kind === 'device';
const absoluteOn = (root, path) => posix.isAbsolute(path) ? posix.normalize(path) : posix.normalize(posix.join(root, path));
const inside = (root, path) => path === root ? '' : path.startsWith(`${root.replace(/\/$/, '')}/`) ? path.slice(root.replace(/\/$/, '').length + 1) : null;

/**
 * Replace methods on a cordis service's own instance; returns an undo.
 * Every named method must exist: a missing one throws and replaces nothing.
 * Each installed function carries BOUND, so a caller can check that the
 * service object dsh hands out reaches it (bindSurface does).
 */
export function override(service, methods) {
  const target = service?.[ORIGINAL] ?? service;
  if (!target || (typeof target !== 'object' && typeof target !== 'function')) throw new Error('no service instance to bind to');
  const missing = Object.keys(methods).filter((name) => typeof target[name] !== 'function');
  if (missing.length) throw new Error(`missing method${missing.length > 1 ? 's' : ''} ${missing.join(', ')}`);
  const previous = new Map();
  for (const [name, make] of Object.entries(methods)) {
    const original = target[name];
    previous.set(name, Object.getOwnPropertyDescriptor(target, name));
    const installed = make(original);
    Object.defineProperty(installed, BOUND, { value: true });
    Object.defineProperty(target, name, { configurable: true, writable: true, value: installed });
  }
  return () => {
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(target, name, descriptor);
      else delete target[name];
    }
  };
}

const BOUND = Symbol('vertex.runtime-tools.surface');
const sourceOf = (fn) => { try { return Function.prototype.toString.call(fn); } catch { return ''; } };

/**
 * The workspaceFiles shape surfaces.js was tested with (dsh 0.2.2-rc.5 and 0.2.3-alpha.4):
 * method name to parameter count. `optional` methods are bound when present.
 * `entries` are the Remote methods the Files panel calls; a refused surface guards those.
 */
export const FILES_SURFACE = Object.freeze({
  key: 'files', service: 'workspaceFiles', label: 'Files panel',
  consequence: "the Files panel of a Mac or SSH session would list this server's control folder instead of the runner's workspace",
  methods: { list: 3, stat: 3, read: 4, readBytes: 4, changes: 3 },
  optional: { search: 3 },
  calls: [],
  entries: ['list', 'stat', 'read', 'readBytes', 'search', 'changes'],
});

/**
 * The terminalController shape surfaces.js was tested with. Its override replaces `spawn`, which is
 * private to dsh, so it also checks the call path: both Remote entry points (`create` for the pane,
 * `openForAgent` for agent terminals) reach `allocate`, `allocate` reaches `spawn`, `spawn` runs the
 * launch it is given and takes its subprocess provider from `execution(agent)`, which reads it from
 * the agent's context (the one the override swaps). No other method may start a terminal process.
 */
export const TERMINAL_SURFACE = Object.freeze({
  key: 'terminal', service: 'terminalController', label: 'Terminal pane',
  consequence: 'the terminal of a Mac or SSH session would open on this server instead of the runner',
  methods: { create: 3, openForAgent: 3, allocate: 5, spawn: 5, execution: 1 },
  optional: {},
  calls: [
    ['create', /\bthis\.allocate\(/, 'create() no longer calls allocate()'],
    ['openForAgent', /\bthis\.allocate\(/, 'openForAgent() no longer calls allocate()'],
    ['allocate', /\bthis\.spawn\(/, 'allocate() no longer calls spawn()'],
    ['spawn', /\bawait\s+prepare\(/, 'spawn() no longer runs the launch it is given'],
    ['spawn', /\bthis\.execution\(\s*agent\s*\)/, 'spawn() no longer takes its provider from execution(agent)'],
    ['execution', /\bagent\.ctx\.get\(\s*["'`]subprocess["'`]\s*\)/, "execution() no longer reads the agent context's subprocess"],
  ],
  // Only spawn may start a terminal process; another method that does would bypass the override.
  exclusive: [/\.spawnTerminal\(/, 'spawn'],
  entries: ['create', 'openForAgent'],
});

/** Every own and inherited method name of an instance, up to Object.prototype. */
const methodNames = (target) => {
  const names = new Set();
  for (let at = target; at && at !== Object.prototype && at !== Function.prototype; at = Object.getPrototypeOf(at)) {
    for (const name of Object.getOwnPropertyNames(at)) {
      if (name === 'constructor') continue;
      const descriptor = Object.getOwnPropertyDescriptor(at, name);
      if (typeof descriptor?.value === 'function') names.add(name);
    }
  }
  return names;
};

/**
 * What differs between a live service and the shape spec describes; [] when it matches.
 * @param service - the injected service (a cordis proxy) or its instance.
 * @param spec - FILES_SURFACE or TERMINAL_SURFACE.
 */
export function inspectSurface(service, spec) {
  const target = service?.[ORIGINAL] ?? service;
  if (!target || (typeof target !== 'object' && typeof target !== 'function')) return [`dsh provides no ${spec.service} service instance`];
  const problems = [];
  const check = (name, count, required) => {
    const fn = target[name];
    if (typeof fn !== 'function') { if (required) problems.push(`${spec.service}.${name}() is missing`); return; }
    if (fn.length !== count) problems.push(`${spec.service}.${name}() takes ${fn.length} parameters, not ${count}`);
  };
  for (const [name, count] of Object.entries(spec.methods)) check(name, count, true);
  for (const [name, count] of Object.entries(spec.optional ?? {})) check(name, count, false);
  for (const [name, pattern, reason] of spec.calls ?? []) {
    if (typeof target[name] === 'function' && !pattern.test(sourceOf(target[name]))) problems.push(`${spec.service}: ${reason}`);
  }
  if (spec.exclusive) {
    const [pattern, owner] = spec.exclusive;
    for (const name of methodNames(target)) {
      if (name !== owner && pattern.test(sourceOf(target[name]))) problems.push(`${spec.service}.${name}() starts terminal processes itself, outside ${owner}()`);
    }
  }
  return problems;
}

/**
 * A refused surface's guard: its Remote entry points answer a remote-bound session with the
 * refusal, so the Files panel or terminal pane shows why instead of acting on this server.
 * Other sessions run dsh's own method unchanged.
 * @param spec - the refused surface.
 * @param reason - the refusal, shown to the person.
 * @param isRemote - (sessionId, header?) => Promise<boolean>.
 */
export function guardMethods(spec, reason, isRemote) {
  const refusal = () => remoteError(`${spec.key === 'files' ? 'workspace-file' : 'terminal'}/unavailable`, reason, { surface: spec.key });
  const methods = {};
  if (spec.key === 'files') {
    for (const name of spec.entries) {
      methods[name] = (original) => name === 'changes'
        ? function (scope, ...rest) {
          const self = this;
          return (async function* () {
            if (scope?.sessionId && await isRemote(scope.sessionId)) throw refusal();
            yield* original.call(self, scope, ...rest);
          })();
        }
        : async function (scope, ...rest) {
          if (scope?.sessionId && await isRemote(scope.sessionId)) throw refusal();
          return original.call(this, scope, ...rest);
        };
    }
  } else {
    for (const name of spec.entries) {
      methods[name] = (original) => async function (agent, ...rest) {
        const header = agent?.session?.header;
        if (header?.id && await isRemote(header.id, header)) throw refusal();
        return original.call(this, agent, ...rest);
      };
    }
  }
  return methods;
}

/**
 * Bind a surface's overrides, or refuse with a reason: never a partial or silent bind.
 * @param service - the injected service (a cordis proxy).
 * @param spec - FILES_SURFACE or TERMINAL_SURFACE.
 * @param methods - name -> (original) => replacement, as for override().
 * @param isRemote - (sessionId, header?) => Promise<boolean>, for the guard of a refused surface.
 * @returns { state: 'bound' | 'refused', problems, reason?, guarded?, undo }.
 */
export function bindSurface(service, spec, methods, isRemote) {
  const target = service?.[ORIGINAL] ?? service;
  const wanted = Object.fromEntries(Object.entries(methods).filter(([name]) => name in spec.methods || (spec.optional?.[name] !== undefined && typeof target?.[name] === 'function')));
  let problems = inspectSurface(service, spec);
  if (!problems.length) {
    let undo;
    try { undo = override(service, wanted); } catch (error) { problems = [`${spec.service}: ${error.message}`]; }
    if (undo) {
      // The service object other plugins and the Remote gateway call must reach the installed methods.
      const unreached = Object.keys(wanted).filter((name) => service[name]?.[BOUND] !== true);
      if (!unreached.length) return { state: 'bound', problems: [], undo };
      undo();
      problems = [`${spec.service}: the service dsh hands out does not reach the replaced ${unreached.join(', ')}`];
    }
  }
  const reason = `The ${spec.label} of Mac and SSH sessions is turned off: this dsh version changed ${spec.service} (${problems.join('; ')}), and ${spec.consequence}. Update runtime-tools/surfaces.js for this version.`;
  // Guard the Remote entry points that still exist, so the refusal shows where the person looks.
  const present = spec.entries.filter((name) => typeof target?.[name] === 'function');
  let undo = () => {}, guarded = false;
  if (present.length && isRemote) {
    const guards = guardMethods({ ...spec, entries: present }, reason, isRemote);
    try { undo = override(service, guards); guarded = present.every((name) => service[name]?.[BOUND] === true); } catch { /* reported as unguarded below */ }
    // Guards the handed-out service does not reach would only change the instance: take them off.
    if (!guarded) { undo(); undo = () => {}; }
  }
  return { state: 'refused', problems, reason, guarded, undo };
}

/** A shell script listing the workspace's files for the panel's search: rg when present, else find. */
export function fileSearchScript(dir, { includeHidden = false, respectGitignore = true, excludedPaths = [] } = {}, maxEntries = SEARCH_ENTRIES) {
  const skip = ['.git', '.svn', '.hg', '.bzr', '.jj', '.sl', '.vertex-runtime', ...excludedPaths.filter((p) => typeof p === 'string' && p && !p.includes('\0'))];
  const globs = skip.map((p) => ` --glob ${quote(`!${p.includes('/') ? '/' : ''}${p.replace(/[\\*?[\]{}!]/g, '\\$&')}`)}`).join('');
  const prune = skip.map((p) => p.includes('/') ? `-path ${quote(`./${p.replace(/^\/+/, '')}`)}` : `-name ${quote(p)}`).join(' -o ');
  return [
    `cd -- ${quote(dir)} || exit 2`,
    `if command -v rg >/dev/null 2>&1; then rg --files --sort=path${includeHidden ? ' --hidden' : ''}${respectGitignore ? '' : ' --no-ignore'} --no-messages${globs} | head -n ${maxEntries}; s=\${PIPESTATUS[0]}`,
    `else find . \\( ${prune}${includeHidden ? '' : " -o -name '.*' ! -name ."} \\) -prune -o -type f -print | sed 's#^\\./##' | head -n ${maxEntries}; s=\${PIPESTATUS[0]}; fi`,
    'exit "$s"',
  ].join('\n');
}

/**
 * Files panel methods for remote sessions.
 * @param deps - { runtimeFor(sessionId) -> {runner} | null, file(sessionId, action, path, signal, range?), run?(sessionId, command, timeoutMs, signal) -> {stdout, stderr, exitCode, status} }
 */
export function remoteWorkspaceFiles({ runtimeFor, file, run }) {
  // The panel addresses files by the local control folder (the session's cwd);
  // map those paths onto the runner's workspace and back.
  const place = async (scope, path) => {
    const selected = scope?.sessionId ? await runtimeFor(scope.sessionId) : null;
    if (!selected || !remote(selected.runner)) return null;
    const root = runnerRoot(selected.runner), local = scope.workspaceRoot;
    const onRunner = absoluteOn(root, remotePath(path, { root, localCwd: local }));
    const relative = inside(root, onRunner);
    return { root, local, onRunner, relative, request: relative === null ? onRunner : relative || '.', display: relative === null ? onRunner : relative ? posix.join(local, relative) : local };
  };
  const call = async (scope, action, where, path, signal, range) => {
    try { return await file(scope.sessionId, action, where.request, signal, range); } catch (error) { throw workspaceError(error, path, { listing: action === 'list' }); }
  };
  // Older runners: the whole file (at most 4 MiB), its version a digest of the bytes.
  const readFile = async (scope, where, path, signal) => {
    const result = await call(scope, 'read', where, path, signal);
    const data = Buffer.from(result.base64, 'base64');
    return { data, stat: { absolutePath: where.display, version: createHash('sha1').update(data).digest('hex').slice(0, 16), bytes: data.length } };
  };
  // Runners with `stat` (round 2): size and version without the content. null from an older runner.
  const noStat = new Map();
  const statOf = async (scope, where, path, signal) => {
    if (Date.now() - (noStat.get(scope.sessionId) ?? -Infinity) < STAT_RETRY_MS) return null;
    let result;
    try { result = await file(scope.sessionId, 'stat', where.request, signal); } catch (error) {
      if (unsupported(error)) { noStat.set(scope.sessionId, Date.now()); return null; }
      throw workspaceError(error, path);
    }
    noStat.delete(scope.sessionId);
    const kind = result?.kind ?? result?.fileType;
    if (kind !== 'file') throw remoteError('workspace-file/not-regular-file', `"${path}" is a ${kind ?? 'other'}`, { path, kind: kind ?? 'other' });
    const size = Number.isSafeInteger(result.size) && result.size >= 0 ? result.size : undefined;
    return { absolutePath: where.display, version: createHash('sha1').update(`${size}:${result.mtimeMs}:${result.mode}`).digest('hex').slice(0, 16), ...(size === undefined ? {} : { bytes: size }) };
  };
  // Byte ranges, each at most the runner's 4 MiB cap.
  const ranged = (scope, where, path, signal) => (offset, length) => readRange((o, l) => call(scope, 'read', where, path, signal, { offset: o, length: l }), offset, length);
  // A whole file of up to maxBytes assembled from ranges (files over the runner's 4 MiB cap).
  const assemble = async (scope, where, path, size, maxBytes, signal) => {
    if (size > maxBytes) throw remoteError('workspace-file/too-large', `"${path}" exceeds the ${maxBytes} byte full-file cap`, { path, limit: maxBytes });
    const parts = [], read = ranged(scope, where, path, signal);
    for (let at = 0; at < size;) {
      const part = await read(at, Math.min(CHUNK_BYTES, size - at));
      if (!part) throw remoteError('workspace-file/too-large', `"${path}" exceeds the runner's ${MAX_FILE} byte limit`, { path, limit: MAX_FILE });
      if (!part.data.length) break; // the file shrank
      parts.push(part.data); at += part.data.length;
    }
    return Buffer.concat(parts);
  };
  // Lines offset..offset+limit-1 of a file over 4 MiB, read in ranges until the page is complete.
  const pageOf = async (scope, where, path, offset, limit, maxBytes, signal) => {
    const read = ranged(scope, where, path, signal), decoder = new StringDecoder('utf8'), page = [];
    let position = 0, line = 1, current = '', bytes = 0, eof = false;
    const keep = (text) => {
      bytes += Buffer.byteLength(text) + (page.length ? 1 : 0);
      if (bytes > maxBytes) throw remoteError('workspace-file/too-large', `lines ${offset}-${offset + limit - 1} of "${path}" exceed the ${maxBytes} byte cap`, { path, limit: maxBytes });
      page.push(text);
    };
    const last = offset + limit - 1;
    outer: for (;;) {
      const part = await read(position, CHUNK_BYTES);
      if (!part) throw remoteError('workspace-file/too-large', `"${path}" exceeds the runner's ${MAX_FILE} byte limit`, { path, limit: MAX_FILE });
      if (part.data.includes(0)) throw remoteError('workspace-file/not-text', `"${path}" contains NUL bytes`, { path });
      position += part.data.length;
      const end = !part.data.length || position >= part.size;
      const text = decoder.write(part.data) + (end ? decoder.end() : '');
      let at = 0, next;
      while ((next = text.indexOf('\n', at)) !== -1) {
        if (line > last) break outer; // a line after the page: not the end
        if (line >= offset) keep((current + text.slice(at, next)).replace(/\r$/, ''));
        current = ''; line += 1; at = next + 1;
      }
      const rest = text.slice(at);
      if (line > last) { if (rest.length) break; } // text after the page: not the end
      else if (line >= offset) {
        current += rest;
        if (Buffer.byteLength(current) > maxBytes) keep(current); // refuses the page
      }
      if (end) {
        if (current.length) keep(current); // unterminated: a final \r stays, as in the whole-file path
        eof = true; break;
      }
      if (position >= SCAN_BYTES && line < offset) throw remoteError('workspace-file/too-large', `line ${offset} of "${path}" lies past the first ${SCAN_BYTES} bytes the panel reads on a runner`, { path, limit: SCAN_BYTES });
    }
    return { text: page.join('\n'), lines: page.length, eof };
  };
  return {
    list: (original) => async function (scope, path, signal) {
      const where = await place(scope, path);
      if (!where) return original.call(this, scope, path, signal);
      const result = await call(scope, 'list', where, path, signal);
      return {
        path: where.relative ?? where.onRunner,
        entries: result.entries.filter((e) => e.name !== '.vertex-runtime').map((e) => ({ name: e.name, type: e.type === 'directory' ? 'directory' : e.type === 'file' ? 'file' : 'other', ...(e.type === 'file' && Number.isFinite(e.size) ? { size: e.size } : {}) })),
        truncated: result.truncated === true,
      };
    },
    stat: (original) => async function (scope, path, signal) {
      const where = await place(scope, path);
      if (!where) return original.call(this, scope, path, signal);
      return (await statOf(scope, where, path, signal)) ?? (await readFile(scope, where, path, signal)).stat;
    },
    read: (original) => async function (scope, path, range = {}, signal) {
      const where = await place(scope, path);
      if (!where) return original.call(this, scope, path, range, signal);
      const offset = range?.offset ?? 1, limit = Math.min(range?.limit ?? MAX_LINES, MAX_LINES);
      const stat = await statOf(scope, where, path, signal);
      if (stat?.bytes > MAX_FILE) return { ...stat, offset, ...(await pageOf(scope, where, path, offset, limit, this?.config?.maxBytes ?? PAGE_BYTES, signal)) };
      const whole = await readFile(scope, where, path, signal), data = whole.data;
      if (data.includes(0)) throw remoteError('workspace-file/not-text', `"${path}" contains NUL bytes`, { path });
      const all = data.toString('utf8').split(/\r?\n/);
      if (all.length > 1 && all.at(-1) === '') all.pop();
      const page = data.length ? all.slice(offset - 1, offset - 1 + limit) : [];
      return { ...(stat ?? whole.stat), offset, text: page.join('\n'), lines: page.length, eof: offset - 1 + page.length >= (data.length ? all.length : 0) };
    },
    readBytes: (original) => async function (scope, path, options = {}, signal) {
      let target = path;
      if (options?.baseFile !== undefined) {
        const base = await place(scope, options.baseFile);
        if (!base) return original.call(this, scope, path, options, signal);
        target = posix.join(posix.dirname(base.onRunner), path);
      }
      const where = await place(scope, target);
      if (!where) return original.call(this, scope, path, options, signal);
      if (options?.range) {
        const offset = options.range.offset ?? 0, length = options.range.length ?? Math.min(this?.config?.maxBytes ?? PAGE_BYTES, MAX_FILE);
        if (length > MAX_FILE) throw remoteError('workspace-file/too-large', `${length} bytes of "${path}" exceed the runner's ${MAX_FILE} byte cap`, { path, limit: MAX_FILE });
        const stat = await statOf(scope, where, path, signal);
        // Runners with ranged reads send just the window (with `offset` and `size`); older ones ignore
        // the range and send the whole file, cut here.
        const result = await call(scope, 'read', where, path, signal, { offset, length });
        const data = Buffer.from(result.base64, 'base64');
        if (Number.isSafeInteger(result.size) && result.offset === offset) return { ...(stat ?? { absolutePath: where.display, version: createHash('sha1').update(data).digest('hex').slice(0, 16), bytes: result.size }), offset, data: new Uint8Array(data), eof: offset + data.length >= result.size };
        const slice = data.subarray(offset, offset + length);
        return { ...(stat ?? { absolutePath: where.display, version: createHash('sha1').update(data).digest('hex').slice(0, 16), bytes: data.length }), offset, data: new Uint8Array(slice), eof: offset + slice.length >= data.length };
      }
      const stat = await statOf(scope, where, path, signal);
      if (stat?.bytes > MAX_FILE) return { ...stat, offset: 0, data: new Uint8Array(await assemble(scope, where, path, stat.bytes, this?.config?.maxFileBytes ?? WHOLE_FILE_BYTES, signal)), eof: true };
      const { data, stat: digest } = await readFile(scope, where, path, signal);
      return { ...(stat ?? digest), offset: 0, data: new Uint8Array(data), eof: true };
    },
    // Quick open: list the runner's files once and match names (or paths, for a query with /) like dsh does.
    ...(run ? { search: (original) => async function (scope, request, signal) {
      const query = typeof request?.query === 'string' ? request.query.trim() : '';
      const where = query ? await place(scope, '.') : null;
      if (!where) return original.call(this, scope, request, signal);
      const result = await run(scope.sessionId, fileSearchScript(where.root, request), SEARCH_MS, signal);
      const listed = result.stdout.split('\n').filter(Boolean);
      const full = listed.length >= SEARCH_ENTRIES;
      if (result.status !== 'timed_out' && !full && result.exitCode !== 0 && result.exitCode !== 1 && !listed.length) throw new Error(`File search failed${result.stderr?.trim() ? `: ${result.stderr.trim().slice(-500)}` : '.'}`);
      const needle = query.toLowerCase(), byPath = query.includes('/'), entries = new Map();
      const admit = (path, type) => { if ((byPath ? path : path.slice(path.lastIndexOf('/') + 1)).toLowerCase().includes(needle)) entries.set(path, { path, type }); };
      for (const path of listed) {
        admit(path, 'file');
        for (let end = path.lastIndexOf('/'); end !== -1; end = path.lastIndexOf('/', end - 1)) admit(path.slice(0, end), 'directory');
      }
      const matches = [...entries.values()].sort((a, b) => a.path.split('/').length - b.path.split('/').length || (a.path < b.path ? -1 : 1));
      const max = this?.config?.search?.maxResults ?? 512;
      return { matches: matches.slice(0, max), truncated: matches.length > max, incomplete: full || result.status === 'timed_out' || result.status === 'cancelled' || result.exitCode === 2 };
    } } : {}),
    // No live file watching on the runner: report ready, then stay quiet until closed.
    changes: (original) => function (scope, path, signal) {
      const pending = place(scope, path);
      const self = this;
      return (async function* () {
        const where = await pending;
        if (!where) { yield* original.call(self, scope, path, signal); return; }
        yield { kind: 'ready' };
        if (!signal.aborted) await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
      })();
    },
  };
}

/**
 * Terminal pane: in a Mac or SSH session the terminal opens there (pty.js),
 * never on the harness server. dsh's own spawn runs unchanged with the
 * session's subprocess and working directory swapped for remote ones.
 * dsh calls spawn(agent, owner, id, prepare, signal); prepare(signal) returns
 * the launch ({ info, argv, env, release }) built on the server's providers.
 */
export function remoteTerminals({ runtimeFor, hub }) {
  return {
    spawn: (original) => async function (agent, owner, id, prepare, signal) {
      const header = agent?.session?.header;
      const selected = header?.id ? await runtimeFor(header.id, header) : null;
      if (!selected || !remote(selected.runner)) return original.call(this, agent, owner, id, prepare, signal);
      const { runner } = selected;
      if (runner.replaced) throw new Error(runner.replaced);
      // A sandboxed Mac session: a terminal would open on the Mac itself, outside its container.
      if (runner.kind === 'device' && runner.sandbox) throw new Error('The terminal is not available in a sandboxed Mac session yet: its commands run in a container, and the terminal would open on the Mac itself. Ask the agent to run commands, or use docker exec -it ' + runner.sandbox.container + ' bash on the Mac.');
      const local = agent.ctx.get('subprocess');
      const shown = runner.kind === 'ssh' ? `${runner.ssh.host}:${runner.ssh.root}` : runnerRoot(runner);
      // An ssh process starts in the local control folder; the pane shows the remote folder.
      const subprocess = remoteTerminalSubprocess({ runner, local, hub, localCwd: header.cwd });
      const workingDirectory = { get: () => shown, ensure: async () => shown };
      const ctx = new Proxy(agent.ctx, { get: (target, key) => key === 'get' ? (name) => name === 'subprocess' ? subprocess : name === 'workingDirectory' ? workingDirectory : target.get(name) : Reflect.get(target, key) });
      const proxied = new Proxy(agent, { get: (target, key) => key === 'ctx' ? ctx : Reflect.get(target, key) });
      const remotePrepare = async (launchSignal) => {
        const launch = await prepare(launchSignal);
        // An agent terminal's sandbox confinement is built for this server and cannot apply there.
        if (launch?.info?.origin === 'agent' && launch.info.sandboxMode !== 'danger-full-access') {
          throw new Error(`Sandboxed agent terminals are not available on ${runner.kind === 'ssh' ? runner.ssh.host : runner.device?.name ?? 'this Mac'}; use bash instead.`);
        }
        // The server's shell and folder do not apply: the runner opens its own login shell in its workspace.
        return { ...launch, info: { ...launch.info, cwd: shown } };
      };
      return original.call(this, proxied, owner, id, remotePrepare, signal);
    },
  };
}
