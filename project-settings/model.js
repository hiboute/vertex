/**
 * project-settings, the pure half: what a project's settings are, how an
 * update is checked, and the numbers the Usage tab adds up. No I/O here.
 */

/** A GitHub repository, owner/name (as project-memory takes it). */
export const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.{1,2}$)[\w.-]{1,100}$/;
/** Repositories every thread gets, besides the project's own. */
export const MAX_REPOS = 20;
/** Folders of a computer threads may use without asking. */
export const MAX_FOLDERS = 20;
/** Projects given debug access at once. */
export const MAX_DEBUG = 10;
/** How long debug access may last, in days (the choices of the menu). */
export const DEBUG_DAYS = [1, 7, 30];
/** What the person can ask of the memory box, in characters. */
export const MAX_ASK = 4000;

export class SettingsError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const check = (ok, message) => { if (!ok) throw new SettingsError(message); };

/** The settings of a project that has none saved yet. */
export function defaults() {
  return {coordinatorModel: null, threadModel: null, threadEffort: null, repos: [], continueOnReset: true, paused: false, pausedAt: null,
    computer: {on: true, folders: []}, debugAccess: []};
}

/** A project's settings as saved, filled with the defaults and without expired debug access. */
export function view(saved, now = Date.now()) {
  const base = defaults();
  const s = {...base, ...(saved ?? {})};
  s.repos = Array.isArray(s.repos) ? s.repos.filter((r) => REPO.test(r)) : [];
  s.computer = {on: s.computer?.on !== false, folders: Array.isArray(s.computer?.folders) ? s.computer.folders : []};
  s.debugAccess = (Array.isArray(s.debugAccess) ? s.debugAccess : []).filter((d) => Date.parse(d.until) > now);
  return s;
}

/** A model pick: {provider, model} or null for the default. */
export function modelPick(value, name) {
  if (value === null || value === undefined || value === '') return null;
  check(typeof value === 'object' && !Array.isArray(value), `${name} must be a model or null.`);
  const provider = typeof value.provider === 'string' ? value.provider.trim() : '';
  const model = typeof value.model === 'string' ? value.model.trim() : '';
  check(/^[\w.:@/-]{1,120}$/.test(provider) && /^[\w.:@/+-]{1,200}$/.test(model), `${name} must name a provider and a model.`);
  return {provider, model};
}

export function repoOf(value) {
  const repo = typeof value === 'string' ? value.trim().replace(/^https:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '') : '';
  check(REPO.test(repo), 'The repository is owner/name, like acme/infra.');
  return repo;
}

function folder(value) {
  check(value && typeof value === 'object', 'A folder is {deviceId, path}.');
  const deviceId = typeof value.deviceId === 'string' ? value.deviceId.trim() : '';
  const path = typeof value.path === 'string' ? value.path.trim() : '';
  check(/^[\w.:-]{1,200}$/.test(deviceId), 'The folder needs the computer it is on.');
  check(path.length > 0 && path.length <= 1024 && (path.startsWith('/') || path.startsWith('~')) && !/[\0\r\n]/.test(path) && !/(^|\/)\.\.(\/|$)/.test(path), 'The folder is an absolute path, like ~/GIT/infra.');
  const deviceName = typeof value.deviceName === 'string' ? value.deviceName.trim().slice(0, 120) : '';
  return {deviceId, path, ...(deviceName ? {deviceName} : {})};
}

/**
 * Applies an update to saved settings, field by field (only the fields sent).
 * @returns the new settings.
 */
export function update(saved, input, now = Date.now()) {
  const s = view(saved, now);
  if ('coordinatorModel' in input) s.coordinatorModel = modelPick(input.coordinatorModel, 'The coordinator model');
  if ('threadModel' in input) s.threadModel = modelPick(input.threadModel, 'The threads model');
  if ('threadEffort' in input) {
    const e = input.threadEffort;
    check(e === null || e === '' || (typeof e === 'string' && /^[a-z]{1,20}$/.test(e)), 'The effort is a word like low, medium or high.');
    s.threadEffort = e || null;
  }
  if ('continueOnReset' in input) { check(typeof input.continueOnReset === 'boolean', 'Continue must be true or false.'); s.continueOnReset = input.continueOnReset; }
  if ('paused' in input) {
    check(typeof input.paused === 'boolean', 'Paused must be true or false.');
    if (input.paused !== s.paused) s.pausedAt = input.paused ? new Date(now).toISOString() : null;
    s.paused = input.paused;
  }
  if ('repos' in input) {
    check(Array.isArray(input.repos) && input.repos.length <= MAX_REPOS, `At most ${MAX_REPOS} repositories.`);
    s.repos = [...new Set(input.repos.map(repoOf))];
  }
  if ('computerOn' in input) { check(typeof input.computerOn === 'boolean', 'Your computer is on or off.'); s.computer.on = input.computerOn; }
  if ('folders' in input) {
    check(Array.isArray(input.folders) && input.folders.length <= MAX_FOLDERS, `At most ${MAX_FOLDERS} folders.`);
    const seen = new Set();
    s.computer.folders = input.folders.map(folder).filter((f) => { const k = f.deviceId + '\0' + f.path; if (seen.has(k)) return false; seen.add(k); return true; });
  }
  return s;
}

/** The id of a project from a pasted project link (…?project=<id>, …/projects/<id>) or a bare id. */
export function projectIdFromLink(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  check(text.length > 0 && text.length <= 2000, 'Paste a project link.');
  let id = text;
  try {
    const url = new URL(text);
    id = url.searchParams.get('project') ?? url.searchParams.get('projectId') ?? url.pathname.split('/').filter(Boolean).pop() ?? '';
  } catch { /* a bare id */ }
  id = decodeURIComponent(id);
  check(/^[\w-]{6,200}$/.test(id), 'That is not a project link.');
  return id;
}

/** Grants debug access: the reader project may read this project's chat and threads until `days` from now. */
export function grant(saved, readerId, days, now = Date.now()) {
  const s = view(saved, now);
  check(DEBUG_DAYS.includes(days), `Pick ${DEBUG_DAYS.join(', ')} days.`);
  const until = new Date(now + days * 86_400_000).toISOString();
  s.debugAccess = [...s.debugAccess.filter((d) => d.projectId !== readerId), {projectId: readerId, until, grantedAt: new Date(now).toISOString()}];
  check(s.debugAccess.length <= MAX_DEBUG, `At most ${MAX_DEBUG} projects at once.`);
  return s;
}

/** What a list of PR stats adds up to: {pullRequests, additions, deletions}. */
export function changeTotals(stats) {
  let additions = 0, deletions = 0;
  for (const s of stats) { additions += Number(s?.additions) || 0; deletions += Number(s?.deletions) || 0; }
  return {additions, deletions};
}

/** "13.7B", "51.7M", "4K", "718": tokens as Claude's Usage tab writes them. */
export function short(n) {
  const v = Number(n) || 0;
  const unit = [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']].find(([d]) => Math.abs(v) >= d);
  if (!unit) return String(Math.round(v));
  const x = v / unit[0];
  return (x >= 100 ? Math.round(x) : Math.round(x * 10) / 10) + unit[1];
}

/** A memory's text as project-memory takes it at most; a longer note is split in parts. */
export const MEMORY_TEXT = 8000;
/** Memories one import may add. */
export const MAX_IMPORT = 300;

const oneLine = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const titleFrom = (text) => {
  const words = oneLine(text.replace(/[`*_#>\[\]]/g, ''), 400).split(' ').slice(0, 9).join(' ');
  return oneLine(words.length < 400 ? words : words.slice(0, 80), 120) || 'Note';
};
function parts(title, text) {
  const body = text.trim();
  if (body.length <= MEMORY_TEXT) return [{title, text: body}];
  const out = [];
  for (let i = 0, n = 1; i < body.length; i += MEMORY_TEXT, n++) out.push({title: oneLine(`${title} (${n})`, 160), text: body.slice(i, i + MEMORY_TEXT)});
  return out;
}

/** The line before each memory of an export (an HTML comment: Markdown viewers hide it). */
const MEMORY_MARK = '<!-- memory -->';

/**
 * The project's memory as one Markdown file, the way Claude's MEMORY.md reads:
 * what every thread reads first, then each other memory under its title.
 */
export function memoryMarkdown(projectName, memory) {
  const lines = [`# ${oneLine(projectName, 120)}: project memory`, '', `Exported ${new Date().toISOString()}.`, '', '## Read every thread', ''];
  if (!memory.pinned.length) lines.push('_Nothing pinned._', '');
  for (const m of memory.pinned) lines.push(`- **${oneLine(m.title, 160)}**: ${String(m.text).replace(/\n+/g, ' ').trim()}`);
  if (memory.pinned.length) lines.push('');
  lines.push('## Memory files', '');
  for (const m of memory.files) {
    // The marker, not the heading, bounds a memory: its own text may hold "##" headings.
    lines.push(MEMORY_MARK, `### ${oneLine(m.title, 160)}`, '', String(m.text).trim(), '');
    if (m.source?.value) lines.push(`Source: ${m.source.type} ${oneLine(m.source.value, 400)}`, '');
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n') + '\n';
}

/**
 * Memories from a Markdown file: this bundle's own export (pinned bullets under
 * "Read every thread", one memory per "###" section), a Claude memory folder's file
 * (front matter `name`, then its body as one memory), or any notes (one memory per
 * top-level bullet, or the whole file).
 * @returns {{title, text, pinned}[]}
 */
export function parseMemoryMarkdown(filename, source) {
  let text = String(source ?? '').replace(/\r\n?/g, '\n');
  const out = [];
  const front = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  let name = '';
  if (front) {
    name = /^name:\s*(.+)$/m.exec(front[1])?.[1]?.trim().replace(/^['"]|['"]$/g, '') ?? '';
    text = text.slice(front[0].length);
  }
  const base = String(filename ?? '').replace(/^.*[\\/]/, '').replace(/\.(md|markdown|txt)$/i, '');
  const sections = text.split(/^(?=#{2,3} )/m);
  const ours = /^## Read every thread\s*$/m.test(text) || /^## Memory files\s*$/m.test(text);
  if (ours && text.includes(MEMORY_MARK)) {
    const [head, ...chunks] = text.split(/^<!-- memory -->[ \t]*\n/m);
    const pinnedPart = /^## Read every thread[ \t]*\n([\s\S]*?)(?=^## Memory files[ \t]*$|(?![\s\S]))/m.exec(head)?.[1] ?? '';
    for (const line of pinnedPart.split('\n')) {
      const b = /^[-*] (?:\*\*(.+?)\*\*:\s*)?(.+)$/.exec(line.trim());
      if (b) for (const p of parts(oneLine(b[1] || titleFrom(b[2]), 160), b[2])) out.push({...p, pinned: true});
    }
    for (const chunk of chunks) {
      const h = /^### (.+)\n?/.exec(chunk);
      if (!h) continue;
      const clean = chunk.slice(h[0].length).replace(/\n?Source: [^\n]*\s*$/, '').trim();
      if (clean) for (const p of parts(oneLine(h[1], 160), clean)) out.push({...p, pinned: false});
    }
  } else if (ours) {
    // An export made before the marker: one memory per "###" section.
    for (const section of sections) {
      const head = /^(#{2,3}) (.+)$/m.exec(section);
      if (!head) continue;
      const body = section.slice(head.index + head[0].length).trim();
      if (head[1] === '##' && /^Read every thread$/i.test(head[2].trim())) {
        for (const line of body.split('\n')) {
          const b = /^[-*] (?:\*\*(.+?)\*\*:\s*)?(.+)$/.exec(line.trim());
          if (b) for (const p of parts(oneLine(b[1] || titleFrom(b[2]), 160), b[2])) out.push({...p, pinned: true});
        }
      } else if (head[1] === '###') {
        const clean = body.replace(/\n?Source: [^\n]*$/, '').trim();
        if (clean) for (const p of parts(oneLine(head[2], 160), clean)) out.push({...p, pinned: false});
      }
    }
  } else {
    const bullets = [...text.matchAll(/^[-*] (.+(?:\n(?![-*] |#)[ \t]*\S.*)*)/gm)].map((m) => m[1].replace(/\n\s*/g, ' ').trim());
    const isIndex = !name && /^memory$/i.test(base);
    if (bullets.length >= 2 && !name) {
      for (const b of bullets) for (const p of parts(titleFrom(b), b)) out.push({...p, pinned: isIndex});
    } else if (text.trim()) {
      for (const p of parts(oneLine(name || base || titleFrom(text), 160), text)) out.push({...p, pinned: isIndex});
    }
  }
  return out.slice(0, MAX_IMPORT);
}
