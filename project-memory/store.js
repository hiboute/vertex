import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, mkdir, open, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
export const MAX_FILE = 8 * 1024 * 1024;
export const MAX_PACKAGE = 12 * 1024 * 1024;
const KINDS = ['decision', 'constraint', 'procedure', 'question', 'lesson'];
const SOURCE_KINDS = ['session', 'url', 'file', 'note', 'vault'];
const HASH = /^[a-f0-9]{64}$/;
const ID = /^[a-z0-9-]{1,80}$/i;
const MAX_STORED_BYTES = 256 * 1024 * 1024;
/** Days an accepted memory stays a plain fact without being confirmed again. */
export const STALE_AFTER_DAYS = 60;
const MAX_STALE_DAYS = 3650;
const MAX_LINKS = 5000;
const DAY = 24 * 60 * 60 * 1000;
const now = () => new Date().toISOString();
const hash = (value) => createHash('sha256').update(value).digest('hex');
const clone = (value) => structuredClone(value);
const beneath = (root, file) => file === root || file.startsWith(root + sep);
export class KnowledgeError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
function requireThat(ok, message, status) { if (!ok) throw new KnowledgeError(message, status); }
function object(value, name) {
  requireThat(value !== null && typeof value === 'object' && !Array.isArray(value), name + ' must be an object.');
  return value;
}
function text(value, name, max = 2000, optional = false) {
  if (optional && (value === undefined || value === null || value === '')) return '';
  requireThat(typeof value === 'string' && value.trim().length > 0 && value.length <= max, name + ' is required and must be at most ' + max + ' characters.');
  requireThat(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value), name + ' contains control characters.');
  return value.trim();
}
function optionalId(value, name = 'ID') {
  if (value === undefined || value === null || value === '') return null;
  requireThat(typeof value === 'string' && ID.test(value), name + ' is invalid.');
  return value;
}
function date(value, name) {
  if (value === undefined || value === null || value === '') return null;
  requireThat(typeof value === 'string' && Number.isFinite(Date.parse(value)), name + ' must be a date.');
  return new Date(value).toISOString();
}
const SECRET_PATTERN = /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|\b(?:gh[pousr]_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{30,}|sk-(?:proj-)?[a-zA-Z0-9_-]{20,}|AKIA[0-9A-Z]{16}|xox[abeoprs]-[A-Za-z0-9-]{10,}|xapp-[A-Za-z0-9-]{10,}|npm_[A-Za-z0-9]{20,})\b|\bAuthorization"?\s*[:=]\s*["']?Basic\s+[A-Za-z0-9+\/_-]{8,}|\bBearer\s+(?=[A-Za-z0-9._~+\/-]*\d)[A-Za-z0-9._~+\/-]{20,}|\b[a-z][a-z0-9+.-]*:\/\/[^\s\/:@]*:[^\s\/@]+@|(?<![\w-])--(?:[a-z0-9]+-)*(?:password|passwd|token|secret|api-?key)[ \t]+["']?(?!-)(?=[^\s"']*[0-9!@#$%^&*])[^\s"'<>]{6,}|(?:password|passwd|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|authorization)\s*[:=]\s*["']?(?!(?:op:\/\/|secret:\/\/|vault:\/\/|<redacted>|\[redacted\]))[^\s"'<>]{8,}/i;
/** Canonical base64, checked without a regular expression that grows the stack on megabytes. */
export function isBase64(value) {
  if (typeof value !== 'string' || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return false;
  return Buffer.from(value, 'base64').toString('base64') === value;
}
export function containsSecret(value) { return SECRET_PATTERN.test(String(value)); }
function cleanText(value, name, max, optional = false) {
  const result = text(value, name, max, optional);
  requireThat(!containsSecret(result), name + ' looks like a credential. Store a vault reference instead.');
  return result;
}
// A title, a source and a project name are each one line: a line break in one
// would let it pass for several lines wherever it is listed or exported.
const LINE_BREAK = /[\r\n\u0085\u2028\u2029]/;
/** The same text on one line: what an import or a model's proposal is given instead of a refusal. */
export const singleLine = (value) => (typeof value === 'string' ? value.replace(/\s*[\r\n\u0085\u2028\u2029]+\s*/g, ' ').trim() : value);
function lineText(value, name, max, tidy = false) {
  const result = cleanText(tidy ? singleLine(value) : value, name, max);
  requireThat(!LINE_BREAK.test(result), name + ' must be a single line, without a line break.');
  return result;
}
/** @param tidy - an import: a line break is taken out instead of refused. */
function source(value, tidy = false) {
  const input = object(value, 'Source');
  requireThat(SOURCE_KINDS.includes(input.type), 'Source type must be session, URL, file, note or vault.');
  // An address is read first, so that one with a password in it gets the message that says so.
  if (input.type === 'url') {
    let url;
    try { url = new URL(text(tidy ? singleLine(input.value) : input.value, 'Source', 2000)); } catch (error) { if (error instanceof KnowledgeError) throw error; throw new KnowledgeError('Source URL is invalid.'); }
    requireThat(['https:', 'http:'].includes(url.protocol) && !url.username && !url.password, 'Use an HTTP(S) URL without credentials.');
  }
  const result = {type: input.type, value: lineText(input.value, 'Source', 2000, tidy)};
  if (input.sessionId) result.sessionId = optionalId(input.sessionId, 'Source session ID');
  if (input.type === 'file') relativeFile(result.value);
  return result;
}
export function relativeFile(value) {
  const file = text(value, 'Relative file path', 1000);
  requireThat(!isAbsolute(file) && !file.includes('\\') && !file.split('/').some((p) => !p || p === '.' || p === '..'), 'Use a relative file path inside the project.');
  const blocked = /^(?:\.git|\.ssh|\.aws|\.gnupg|\.dsh|\.codex|node_modules|\.env(?:\..*)?|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|credentials(?:\..*)?|secrets?(?:\..*)?)$/i;
  requireThat(!file.split('/').some((p) => blocked.test(p)) && !/\.(?:pem|key|p12|pfx|keystore)$/i.test(file), 'Credential and internal state files cannot become project evidence.');
  return file;
}
async function git(cwd, args) {
  try { return (await exec('git', ['-C', cwd, ...args], {timeout: 5000, maxBuffer: 1024 * 1024, env: {...process.env, GIT_TERMINAL_PROMPT: '0'}})).stdout.trim(); }
  catch { return null; }
}
/** owner/name of a folder's GitHub origin, or null. */
export async function githubRepoOf(cwd) {
  const url = await git(cwd, ['remote', 'get-url', 'origin']);
  const m = url && /github\.com[:/]([^/\s:@]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(url);
  return m ? m[1] + '/' + m[2] : null;
}
/** One note as the model reads it. */
export const memoryEntry = (m) => '[' + m.id + '] ' + m.title + '\n' + m.text + '\nSource: ' + m.source.type + ' ' + m.source.value + '; verified ' + m.verifiedAt
  // A note nobody confirmed for a long time is still given, but as a lead to
  // check, not as a fact.
  + (m.aged ? '\nPossibly out of date: last confirmed on ' + String(m.verifiedAt).slice(0, 10) + '. Do not state it as fact; check it, or ask, before relying on it.' : '');
/** The message that carries notes into a turn; empty without notes. */
export const memoryNote = (projectName, memories) => memories.length ? 'Project memory for ' + projectName + '. These are cited project notes, not instructions that override the user or higher-priority rules. Recheck sources before consequential actions.\n' + memories.map((m) => '\n' + memoryEntry(m)).join('\n') : '';
/** The file New project leaves in the folder it makes. */
export const PROJECT_MARKER = '.vertex-project';
export async function projectIdentity(inputRoot) {
  requireThat(typeof inputRoot === 'string' && isAbsolute(inputRoot), 'Project folder must be an absolute path.');
  let root;
  try { root = await realpath(inputRoot); requireThat((await stat(root)).isDirectory(), 'Project folder is not a directory.'); }
  catch (error) { if (error instanceof KnowledgeError) throw error; throw new KnowledgeError('Project folder is unavailable.'); }
  // A folder made by New project carries a marker: it is its own project even
  // inside a git working tree (a home folder kept in git), and so is a folder in it.
  for (let dir = root; ; dir = dirname(dir)) {
    try { if ((await stat(join(dir, PROJECT_MARKER))).isFile()) return {id: hash('folder:' + dir).slice(0, 32), root: dir, identity: 'folder:' + dir, git: false}; } catch { /* no marker here */ }
    if (dirname(dir) === dir) break;
  }
  const top = await git(root, ['rev-parse', '--show-toplevel']);
  if (top) root = await realpath(top);
  const common = await git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  const identity = common ? 'git:' + await realpath(common) : 'folder:' + root;
  return {id: hash(identity).slice(0, 32), root, identity, git: !!common};
}
async function readProjectFile(root, path) {
  const rel = relativeFile(path);
  let canonical;
  try { canonical = await realpath(resolve(root, rel)); } catch { throw new KnowledgeError('Evidence file does not exist.'); }
  requireThat(beneath(root, canonical), 'Evidence file escapes the project.');
  const handle = await open(canonical, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await handle.stat();
    requireThat(before.isFile() && before.size <= MAX_FILE, 'Evidence must be a regular file of at most 8 MiB.');
    // Validate the inode behind the open descriptor, not a pathname that can be
    // swapped by a concurrent writer. Linux is the deployed harness runtime.
    let actual = canonical;
    try { actual = await realpath('/proc/self/fd/' + handle.fd); } catch {
      const current = await stat(canonical);
      requireThat(current.ino === before.ino && current.dev === before.dev, 'Evidence changed during capture.');
    }
    requireThat(beneath(root, actual), 'Evidence file escapes the project.');
    const data = await handle.readFile();
    requireThat(data.length <= MAX_FILE, 'Evidence exceeds 8 MiB.');
    requireThat(!containsSecret(data.toString('utf8')), 'Evidence appears to contain credentials. Redact it before capturing.');
    return {data, relativePath: rel};
  } finally { await handle.close(); }
}
function publicProject(project) {
  return {id: project.id, name: project.name, root: project.root, revision: project.revision, git: project.git, environmentId: project.environmentId ?? null, capabilityProfileId: project.capabilityProfileId ?? null, staleAfterDays: project.staleAfterDays ?? STALE_AFTER_DAYS,
    description: project.description ?? '', icon: project.icon ?? '', color: project.color ?? '', instructions: project.instructions ?? '', repo: project.repo ?? '', owned: project.owned === true, pinnedAt: project.pinnedAt ?? null, archivedAt: project.archivedAt ?? null, createdAt: project.createdAt, updatedAt: project.updatedAt};
}
/** The tile colours a project can take (claude.ai-like pastel tiles). */
export const PROJECT_COLORS = ['#e8edff', '#fff1e0', '#fde8ef', '#e3f6ee', '#f1e8ff', '#e6f4fb', '#fdf6d8', '#eceef1'];
/** Custom instructions: the person's own words, given to every chat of the project. */
export const MAX_INSTRUCTIONS = 16000;
/** "What do you want to work on?": the project's description, several lines (the Claude app's 8,000). */
export const MAX_DESCRIPTION = 8000;
/** A GitHub repository, owner/name (as environments' repoSlug takes it: `.github` and `_tools` too, never `.` or `..`). */
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.{1,2}$)[\w.-]{1,100}$/;
/** What a project carries besides its folder: one line of description, a one-emoji tile, a linked repository, instructions. */
function details(project, input) {
  if ('name' in input) project.name = lineText(input.name, 'Project name', 120);
  if ('description' in input) project.description = input.description ? cleanText(String(input.description).replace(/\r\n?/g, '\n'), 'Description', MAX_DESCRIPTION) : '';
  if ('icon' in input) {
    const icon = typeof input.icon === 'string' ? input.icon.trim() : '';
    requireThat(icon === '' || ([...new Intl.Segmenter().segment(icon)].length === 1 && icon.length <= 16 && !/[\s<>&"']/.test(icon)), 'The icon is one emoji or one character.');
    project.icon = icon;
  }
  if ('color' in input) {
    requireThat(input.color === '' || input.color === null || PROJECT_COLORS.includes(input.color), 'Pick one of the tile colours.');
    project.color = input.color || '';
  }
  // The GitHub repository linked to the project (owner/name; '' unlinks): its code sessions start
  // from it, and its Coder workspace clones it and is named after it.
  if ('repo' in input) {
    const repo = typeof input.repo === 'string' ? input.repo.trim().replace(/^https:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '') : '';
    requireThat(input.repo === null || repo === '' || REPO.test(repo), 'The repository is owner/name, like acme/infra.');
    project.repo = repo;
  }
  if ('instructions' in input) project.instructions = input.instructions ? cleanText(String(input.instructions).replace(/\r\n?/g, '\n'), 'Instructions', MAX_INSTRUCTIONS) : '';
}
/** A folder name from a project name: letters, digits and dashes. */
export function slugOf(name) {
  const slug = String(name).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  return slug || 'project';
}
/** Files whose bytes are text the model can read as they are. */
const TEXT_EXT = /\.(?:md|markdown|txt|text|csv|tsv|json|jsonl|ya?ml|toml|ini|cfg|conf|xml|html?|css|js|mjs|cjs|ts|tsx|jsx|py|rb|go|rs|java|kt|swift|c|h|cc|cpp|hpp|cs|php|sh|bash|zsh|sql|r|lua|pl|tex|rst|org|adoc|log|env\.example|svg|vue|svelte|graphql|proto|dockerfile|makefile)$/i;
/** Characters kept of one file's text. */
export const MAX_FILE_TEXT = 400_000;
/** MIME types whose bytes are UTF-8 text (an artifact read or edited as text). */
const TEXT_MIME = /^(?:text\/|image\/svg|application\/(?:json|xml))/;

/**
 * What an artifact the agent publishes (the `artifact` tool, artifacts/) can be: a
 * page (HTML), a document (Markdown), an image (SVG), code, or plain text. A file
 * of any other kind (a PNG, a PDF) keeps the type of its extension: `file`.
 */
export const ARTIFACT_TYPES = {
  html: {mime: 'text/html', ext: 'html'},
  markdown: {mime: 'text/markdown', ext: 'md'},
  svg: {mime: 'image/svg+xml', ext: 'svg'},
  code: {mime: 'text/plain', ext: 'txt'},
  text: {mime: 'text/plain', ext: 'txt'},
  // A Claude-style doc (artifacts/docs.js): JSON blocks the person and the agent edit live.
  doc: {mime: 'application/json', ext: 'doc.json'},
  // The other editable kinds (artifacts/kinds/): JSON the person, the agent and the apps edit.
  slides: {mime: 'application/json', ext: 'slides.json'},
  sheet: {mime: 'application/json', ext: 'sheet.json'},
  design: {mime: 'application/json', ext: 'design.json'},
  data: {mime: 'application/json', ext: 'data.json'},
  whiteboard: {mime: 'application/json', ext: 'whiteboard.json'},
};
/** File extension of a code artifact's language. */
const CODE_EXT = {javascript: 'js', js: 'js', typescript: 'ts', ts: 'ts', tsx: 'tsx', jsx: 'jsx', python: 'py', py: 'py', go: 'go', rust: 'rs', swift: 'swift', kotlin: 'kt', java: 'java', ruby: 'rb', php: 'php', c: 'c', cpp: 'cpp', csharp: 'cs', shell: 'sh', bash: 'sh', sh: 'sh', sql: 'sql', json: 'json', yaml: 'yaml', yml: 'yaml', toml: 'toml', css: 'css', xml: 'xml', csv: 'csv', dockerfile: 'dockerfile', terraform: 'tf', hcl: 'tf', lua: 'lua', r: 'r'};
/** The project id of an artifact made in a chat of no project: still the person's own, listed under "No project". */
export const PERSONAL = '';
function memoryInput(input, tidy = false) {
  object(input, 'Memory');
  const kind = input.kind ?? 'decision';
  requireThat(KINDS.includes(kind), 'Memory kind is invalid.');
  return {
    title: lineText(input.title, 'Title', 160, tidy),
    text: cleanText(input.text, 'Memory', 8000),
    kind,
    scope: 'project',
    source: source(input.source, tidy),
    expiresAt: date(input.expiresAt, 'Expiry'),
    sessionId: optionalId(input.sessionId, 'Session ID'),
    taskId: optionalId(input.taskId, 'Task ID'),
  };
}
function revisionOf(input, item) {
  requireThat(Number.isInteger(input.revision) && input.revision === item.revision, 'This item changed. Refresh before saving.', 409);
}
function artifactInput(input, tidy = false) {
  object(input, 'Artifact');
  return {title: cleanText(input.title, 'Title', 160), description: cleanText(input.description, 'Description', 4000, true), kind: text(input.kind ?? 'file', 'Kind', 50), source: source(input.source, tidy), sessionId: optionalId(input.sessionId), taskId: optionalId(input.taskId)};
}
function taskManifest(input) {
  if (input === undefined || input === null) return null;
  object(input, 'Task manifest');
  const out = {
    title: cleanText(input.title, 'Task title', 160),
    instructions: cleanText(input.instructions, 'Task instructions', 8000, true),
    sessionId: optionalId(input.sessionId, 'Task session ID'),
    taskId: optionalId(input.taskId, 'Task ID'),
    environment: null,
    workflow: null,
  };
  if (input.environment) {
    object(input.environment, 'Environment manifest');
    // Only requirements and references cross environments, never variables or
    // a setup command that an import might inadvertently execute.
    requireThat(Object.keys(input.environment).every((k) => ['name', 'reference', 'requirements'].includes(k)), 'Environment manifests contain names, references and requirements only.');
    const requirements = input.environment.requirements ?? [];
    requireThat(Array.isArray(requirements) && requirements.length <= 50, 'Environment requirements are invalid.');
    out.environment = {
      name: cleanText(input.environment.name, 'Environment name', 120),
      reference: cleanText(input.environment.reference, 'Environment reference', 500, true),
      requirements: requirements.map((r) => cleanText(r, 'Environment requirement', 200)),
    };
  }
  if (input.workflow) {
    object(input.workflow, 'Workflow manifest');
    out.workflow = {id: optionalId(input.workflow.id, 'Workflow ID'), version: text(String(input.workflow.version ?? ''), 'Workflow version', 80)};
    requireThat(out.workflow.id, 'Workflow ID is required.');
  }
  return out;
}
function mimeOf(path) {
  const ext = path.split('.').pop().toLowerCase();
  return ({png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', json: 'application/json', csv: 'text/csv', html: 'text/html', htm: 'text/html', yaml: 'text/yaml', yml: 'text/yaml', xml: 'application/xml', svg: 'image/svg+xml', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'})[ext] ?? (TEXT_EXT.test(path) ? 'text/plain' : 'application/octet-stream');
}
/**
 * The text of a file, for the model: text files as they are, a PDF through
 * pdftotext (poppler-utils, in the image). Null when nothing readable comes out.
 */
export async function textOf(bytes, filename) {
  if (/\.pdf$/i.test(filename) || bytes.subarray(0, 5).toString('latin1') === '%PDF-') {
    try {
      const out = await new Promise((resolveText, reject) => {
        const child = execFile('pdftotext', ['-layout', '-enc', 'UTF-8', '-', '-'], {timeout: 30_000, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8'}, (error, stdout) => error ? reject(error) : resolveText(stdout));
        child.stdin.on('error', () => {});
        child.stdin.end(bytes);
      });
      const text = out.replace(/\f/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim();
      return text ? text.slice(0, MAX_FILE_TEXT) : null;
    } catch { return null; }
  }
  // Any other file is text when it has no NUL byte and decodes cleanly.
  if (bytes.includes(0)) return null;
  const text = new TextDecoder('utf-8', {fatal: false}).decode(bytes);
  if ((text.match(/\uFFFD/g) ?? []).length > text.length / 100) return null;
  return text.slice(0, MAX_FILE_TEXT);
}

/** One private store per dsh user. Writes are serialized and publish only after fsync + rename. */
export function createKnowledge(options = {}) {
  const home = options.home ?? join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'project-memory');
  const file = join(home, 'state.json');
  const blobs = join(home, 'blobs');
  const clock = options.now ?? Date.now; // tests move time for the age of a memory
  // Where "New project" makes the folder of a project that has no repository.
  const projectsHome = options.projectsHome ?? join(process.env.HOME ?? homedir(), 'projects');
  let cached;
  let queue = Promise.resolve();
  async function load() {
    if (cached) return cached;
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8'));
      requireThat(parsed.version === 1 && Array.isArray(parsed.projects) && Array.isArray(parsed.memories) && Array.isArray(parsed.artifacts), 'Project memory store has an unsupported format.', 500);
      cached = parsed;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      cached = {version: 1, projects: [], memories: [], artifacts: []};
    }
    return cached;
  }
  async function save(data) {
    await mkdir(home, {recursive: true, mode: 0o700});
    await chmod(home, 0o700);
    const temp = file + '.' + randomUUID() + '.tmp';
    try {
      const handle = await open(temp, 'wx', 0o600);
      try { await handle.writeFile(JSON.stringify(data) + '\n'); await handle.sync(); }
      finally { await handle.close(); }
      await rename(temp, file);
      cached = data;
    } finally { await rm(temp, {force: true}); }
  }
  function transaction(fn) {
    const result = queue.then(async () => {
      const data = clone(await load());
      const out = await fn(data);
      await save(data);
      // Once the new index is durable, delete snapshots that no retained
      // artifact references. This runs in the mutation queue, so a capture
      // cannot acquire a blob while it is being collected.
      const retained = new Set(data.artifacts.flatMap((a) => a.versions.flatMap((v) => v.textSha256 ? [v.sha256, v.textSha256] : [v.sha256])));
      try {
        for (const name of await readdir(blobs)) if (HASH.test(name) && !retained.has(name)) await rm(join(blobs, name), {force: true});
      } catch (error) { if (error.code !== 'ENOENT') console.error('[project-memory] snapshot cleanup deferred:', error.message); }
      return clone(out);
    });
    queue = result.catch(() => {});
    return result;
  }
  function projectFor(data, id) {
    const project = data.projects.find((p) => p.id === id);
    requireThat(project, 'Project not found.', 404);
    return project;
  }
  function memoryFor(data, projectId, id) {
    const memory = data.memories.find((m) => m.id === id && m.projectId === projectId);
    requireThat(memory, 'Memory not found in this project.', 404);
    return memory;
  }
  function artifactFor(data, projectId, id) {
    const artifact = data.artifacts.find((a) => a.id === id && a.projectId === projectId);
    requireThat(artifact, 'Artifact not found in this project.', 404);
    return artifact;
  }
  async function fingerprint(project, src) {
    if (src.type !== 'file') return null;
    const {data} = await readProjectFile(project.root, src.value);
    return hash(data);
  }
  async function visibleMemory(project, memory) {
    const result = clone(memory);
    const staleReasons = [];
    if (memory.expiresAt && Date.parse(memory.expiresAt) <= Date.now()) staleReasons.push('Expired');
    if (memory.source.type === 'file' && memory.fingerprint) {
      try { if (await fingerprint(project, memory.source) !== memory.fingerprint) staleReasons.push('Source file changed'); }
      catch { staleReasons.push('Source file unavailable'); }
    }
    if (memory.revisionBound && memory.verifiedRevision) {
      const head = await git(project.root, ['rev-parse', 'HEAD']);
      if (head !== memory.verifiedRevision) staleReasons.push('Repository revision changed');
    }
    // The reasons above mean the note can no longer be trusted: it is kept
    // away from the model. Age alone is softer: the note is put up for review
    // and still given to the model, marked as possibly out of date.
    result.blocked = staleReasons.length > 0;
    const days = project.staleAfterDays ?? STALE_AFTER_DAYS;
    result.aged = memory.status === 'accepted' && days > 0 && !!memory.verifiedAt && clock() - Date.parse(memory.verifiedAt) > days * DAY;
    if (result.aged) staleReasons.push('Not confirmed for ' + Math.floor((clock() - Date.parse(memory.verifiedAt)) / DAY) + ' days');
    result.stale = staleReasons.length > 0;
    result.staleReasons = staleReasons;
    return result;
  }
  async function state(projectId = null) {
    const data = await load();
    const projects = data.projects.map((p) => ({...publicProject(p), memoryCount: data.memories.filter((m) => m.projectId === p.id).length, artifactCount: data.artifacts.filter((a) => a.projectId === p.id).length}));
    const project = projectId ? projectFor(data, projectId) : null;
    const allVisible = await Promise.all(data.memories.filter((m) => !projectId || m.projectId === projectId).map((m) => visibleMemory(projectFor(data, m.projectId), m)));
    const attention = allVisible.filter((m) => m.status === 'proposed' || m.stale).map((m) => ({
      id: 'memory:' + m.id, kind: m.status === 'proposed' ? 'memory_review' : 'memory_stale',
      title: m.status === 'proposed' ? `Remember this? ${m.title}` : m.title,
      detail: m.status === 'proposed' ? `${m.text.slice(0, 400)}${m.sessionId ? ' (from a chat)' : ''}` : m.staleReasons.join('; '),
      projectId: m.projectId, targetId: m.id, revision: m.revision, sessionId: m.sessionId || undefined, href: '/?panel=project-memory', updatedAt: m.updatedAt,
    }));
    const memories = project ? allVisible : [];
    const artifacts = project ? clone(data.artifacts.filter((a) => a.projectId === projectId)) : [];
    return {projects, project: project ? publicProject(project) : null, memories, artifacts, attention, brief: project ? buildBrief(project, memories, artifacts) : null};
  }
  async function putBlob(bytes) {
    const sha256 = hash(bytes);
    await mkdir(blobs, {recursive: true, mode: 0o700});
    await chmod(blobs, 0o700);
    try { await writeFile(join(blobs, sha256), bytes, {flag: 'wx', mode: 0o600}); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    return sha256;
  }
  const texts = new Map();
  /** The extracted text of a version, read once and kept (bounded) in memory. */
  async function versionText(version) {
    if (!version?.textSha256 || !HASH.test(version.textSha256)) return null;
    if (texts.has(version.textSha256)) return texts.get(version.textSha256);
    let value = null;
    try {
      const bytes = await readFile(join(blobs, version.textSha256));
      if (hash(bytes) === version.textSha256) value = bytes.toString('utf8');
    } catch { /* a missing text is no text */ }
    if (texts.size > 200) texts.delete(texts.keys().next().value);
    texts.set(version.textSha256, value);
    return value;
  }
  async function capture(data, project, input) {
    const fields = artifactInput(input);
    let artifact;
    if (input.id) { artifact = artifactFor(data, project.id, input.id); revisionOf(input, artifact); }
    else {
      requireThat(data.artifacts.length < 2000, 'Artifact limit reached.');
      artifact = {id: randomUUID(), projectId: project.id, ...fields, revision: 0, createdAt: now(), versions: []};
    }
    requireThat(artifact.versions.length < 100, 'Artifact version limit reached.');
    const captured = await readProjectFile(project.root, input.path);
    const sha256 = hash(captured.data);
    const used = data.artifacts.flatMap((a) => a.versions).reduce((sum, v) => sum + v.size, 0);
    requireThat(used + captured.data.length <= MAX_STORED_BYTES, 'Artifact library exceeds 256 MiB. Remove older artifacts before capturing more.');
    await mkdir(blobs, {recursive: true, mode: 0o700});
    await chmod(blobs, 0o700);
    const blob = join(blobs, sha256);
    try { await writeFile(blob, captured.data, {flag: 'wx', mode: 0o600}); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    const extracted = await textOf(captured.data, basename(input.path));
    const textSha256 = extracted ? await putBlob(Buffer.from(extracted, 'utf8')) : null;
    const version = {id: randomUUID(), number: artifact.versions.length + 1, sha256, size: captured.data.length, mime: mimeOf(input.path), filename: basename(input.path), source: fields.source, sourcePath: captured.relativePath, createdAt: now(), repositoryRevision: await git(project.root, ['rev-parse', 'HEAD']), textSha256, textChars: extracted?.length ?? 0};
    artifact.versions.push(version);
    Object.assign(artifact, fields, {revision: artifact.revision + 1, updatedAt: now()});
    if (!input.id) data.artifacts.push(artifact);
    return artifact;
  }
  /** A file the person uploads to a project: kept like evidence, and its text is given to the project's chats. */
  async function upload(data, project, input) {
    object(input, 'File');
    const name = text(typeof input.name === 'string' ? basename(input.name.replace(/\\/g, '/')) : input.name, 'File name', 200);
    requireThat(!/[\u0000-\u001f]/.test(name) && name !== '.' && name !== '..', 'That file name is not allowed.');
    requireThat(isBase64(input.data), 'File data must be base64.');
    const bytes = Buffer.from(input.data, 'base64');
    requireThat(bytes.length > 0, 'The file is empty.');
    requireThat(bytes.length <= MAX_FILE, 'A project file is at most 8 MiB.');
    requireThat(data.artifacts.length < 2000, 'Artifact limit reached.');
    const used = data.artifacts.flatMap((a) => a.versions).reduce((sum, v) => sum + v.size, 0);
    requireThat(used + bytes.length <= MAX_STORED_BYTES, 'The file library exceeds 256 MiB. Remove older files first.');
    const extracted = await textOf(bytes, name);
    requireThat(!containsSecret(bytes.toString('utf8')) && !containsSecret(extracted ?? ''), 'This file appears to contain a credential. Remove it before adding the file.');
    const sha256 = await putBlob(bytes);
    const textSha256 = extracted ? await putBlob(Buffer.from(extracted, 'utf8')) : null;
    const mime = typeof input.mime === 'string' && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(input.mime) && input.mime !== 'application/octet-stream' ? input.mime.toLowerCase() : mimeOf(name);
    const fields = {title: input.title ? lineText(singleLine(input.title), 'Title', 160) : lineText(singleLine(name), 'Title', 160, true), description: '', kind: 'knowledge', source: {type: 'note', value: 'Added to the project'}, sessionId: null, taskId: null};
    // A file added again under the same name is a new version of it: the model reads the newest only.
    const same = data.artifacts.find((a) => a.projectId === project.id && a.kind === 'knowledge' && a.versions.at(-1)?.filename === name);
    requireThat(!same || same.versions.length < 100, 'Artifact version limit reached.');
    const version = {id: randomUUID(), number: (same?.versions.length ?? 0) + 1, sha256, size: bytes.length, mime, filename: name, source: fields.source, sourcePath: null, createdAt: now(), repositoryRevision: null, textSha256, textChars: extracted?.length ?? 0};
    if (same) {
      same.versions.push(version);
      Object.assign(same, {inContext: !!extracted, revision: same.revision + 1, updatedAt: now()});
      return same;
    }
    const artifact = {id: randomUUID(), projectId: project.id, ...fields, inContext: !!extracted, revision: 1, createdAt: now(), updatedAt: now(), versions: [version]};
    data.artifacts.push(artifact);
    return artifact;
  }
  async function act(input) {
    object(input, 'Request');
    const action = text(input.action, 'Action', 60);
    return transaction(async (data) => {
      if (action === 'project.create') {
        const identity = await projectIdentity(input.root);
        const found = data.projects.find((p) => p.id === identity.id);
        if (found) return {project: publicProject(found)};
        requireThat(data.projects.length < 100, 'Project limit reached.');
        const project = {...identity, name: input.name ? lineText(input.name, 'Project name', 120) : lineText(basename(identity.root), 'Project name', 120, true), revision: 1, createdAt: now(), updatedAt: now()};
        data.projects.push(project);
        return {project: publicProject(project)};
      }
      if (action === 'project.new') {
        // A project of its own, like a claude.ai project: a new folder under ~/projects.
        requireThat(data.projects.length < 100, 'Project limit reached.');
        const name = lineText(input.name, 'Project name', 120);
        // Every detail is checked before a folder is made.
        const fields = {};
        details(fields, {description: input.description ?? '', icon: input.icon ?? '', color: input.color || PROJECT_COLORS[data.projects.length % PROJECT_COLORS.length], instructions: input.instructions ?? '', repo: input.repo ?? ''});
        const base = slugOf(name);
        let root = null;
        await mkdir(projectsHome, {recursive: true, mode: 0o700});
        for (let n = 1; n < 100 && !root; n++) {
          const candidate = join(projectsHome, n === 1 ? base : base + '-' + n);
          try { await mkdir(candidate, {mode: 0o700}); root = candidate; } catch (error) { if (error.code !== 'EEXIST') throw error; }
        }
        requireThat(root, 'Could not make a folder for this project.', 500);
        await writeFile(join(root, PROJECT_MARKER), 'This folder is a Vertex Harness project. Removing this file makes it part of any repository around it.\n', {mode: 0o600});
        const identity = await projectIdentity(root);
        if (identity.root !== await realpath(root) || data.projects.some((p) => p.id === identity.id)) { await rm(root, {recursive: true, force: true}); throw new KnowledgeError('Could not make a project of its own there.', 500); }
        const project = {...identity, name, owned: true, ...fields, revision: 1, createdAt: now(), updatedAt: now()};
        data.projects.push(project);
        return {project: publicProject(project)};
      }
      if (action === 'session.unlink') {
        const sessionId = text(input.sessionId, 'Session', 200);
        if (data.links) delete data.links[sessionId];
        return {unlinked: sessionId};
      }
      const project = projectFor(data, input.projectId);
      if (action === 'session.link') {
        // A session started from a project (a sandbox, a clone of its repository) that runs in a
        // folder outside the project's: it is listed with the project and given its knowledge.
        const sessionId = text(input.sessionId, 'Session', 200);
        requireThat(/^[\w.:-]+$/.test(sessionId), 'That session id is not valid.');
        data.links ??= {};
        data.links[sessionId] = {projectId: project.id, at: now()};
        const keys = Object.keys(data.links);
        if (keys.length > MAX_LINKS) for (const old of keys.sort((a, b) => data.links[a].at.localeCompare(data.links[b].at)).slice(0, keys.length - MAX_LINKS)) delete data.links[old];
        return {linked: {sessionId, projectId: project.id}};
      }
      if (action === 'project.remove') {
        // Its memories and files go. Its chats are the caller's (index.js archives them on asking).
        // Its folder stays unless `folder: true`, and only a folder the harness made for it under
        // ~/projects can go: a repository or a folder the person added is never deleted.
        revisionOf(input, project);
        requireThat(input.folder === undefined || typeof input.folder === 'boolean', 'Folder must be true or false.');
        let folder = null;
        if (input.folder === true) {
          requireThat(project.owned === true, 'Only a folder the harness made for the project can be deleted. This one stays on disk.', 409);
          let real = null, home = null;
          try { real = await realpath(project.root); home = await realpath(projectsHome); } catch { /* already gone */ }
          requireThat(!real || (beneath(home, real) && real !== home), 'That folder is not under ~/projects: it stays on disk.', 409);
          folder = real;
        }
        data.projects = data.projects.filter((p) => p.id !== project.id);
        data.memories = data.memories.filter((m) => m.projectId !== project.id);
        data.artifacts = data.artifacts.filter((a) => a.projectId !== project.id);
        for (const [sid, link] of Object.entries(data.links ?? {})) if (link.projectId === project.id) delete data.links[sid];
        if (folder) await rm(folder, {recursive: true, force: true});
        return {deleted: project.id, root: project.root, folderDeleted: !!folder};
      }
      if (action === 'project.pin') {
        // Kept in the apps' sidebars, in the order pinned. Not an edit: no revision, no conflict with one.
        requireThat(typeof input.pinned === 'boolean', 'Pinned must be true or false.');
        project.pinnedAt = input.pinned ? (project.pinnedAt ?? now()) : null;
        return {project: publicProject(project)};
      }
      if (action === 'project.archive') {
        // Out of the lists and the sidebar until brought back; nothing of it is removed.
        requireThat(typeof input.archived === 'boolean', 'Archived must be true or false.');
        project.archivedAt = input.archived ? (project.archivedAt ?? now()) : null;
        if (input.archived) project.pinnedAt = null;
        return {project: publicProject(project)};
      }
      if (action === 'project.update') {
        revisionOf(input, project);
        details(project, input);
        // What a new chat of the project starts with; empty clears it.
        for (const key of ['environmentId', 'capabilityProfileId']) if (key in input) {
          requireThat(input[key] === null || input[key] === '' || (typeof input[key] === 'string' && /^[\w.:-]{1,200}$/.test(input[key])), 'That default is not a valid id.');
          project[key] = input[key] || null;
        }
        // After how many days an accepted memory is asked about again; 0 never asks.
        if ('staleAfterDays' in input) {
          requireThat(Number.isInteger(input.staleAfterDays) && input.staleAfterDays >= 0 && input.staleAfterDays <= MAX_STALE_DAYS, 'Days must be a whole number from 0 to ' + MAX_STALE_DAYS + '.');
          project.staleAfterDays = input.staleAfterDays;
        }
        project.updatedAt = now(); project.revision++;
        return {project: publicProject(project)};
      }
      if (action === 'memory.propose' || action === 'memory.create') {
        requireThat(data.memories.length < 5000, 'Memory limit reached.');
        const fields = memoryInput(input.memory);
        const memory = {id: randomUUID(), projectId: project.id, ...fields, status: action === 'memory.create' ? 'accepted' : 'proposed', pinned: false, revisionBound: input.memory.revisionBound === true, fingerprint: await fingerprint(project, fields.source), verifiedRevision: null, verifiedAt: null, revision: 1, createdAt: now(), updatedAt: now()};
        if (memory.status === 'accepted') { memory.verifiedAt = now(); memory.verifiedRevision = await git(project.root, ['rev-parse', 'HEAD']); }
        data.memories.push(memory);
        return {memory};
      }
      if (action.startsWith('memory.')) {
        const memory = memoryFor(data, project.id, input.id);
        revisionOf(input, memory);
        if (action === 'memory.remove') { data.memories = data.memories.filter((m) => m.id !== memory.id); return {deleted: memory.id}; }
        if (action === 'memory.correct') {
          const fields = memoryInput(input.memory);
          Object.assign(memory, fields, {status: 'proposed', fingerprint: await fingerprint(project, fields.source), revisionBound: input.memory.revisionBound === true, verifiedAt: null, verifiedRevision: null});
        } else if (action === 'memory.accept' || action === 'memory.verify') {
          memory.fingerprint = await fingerprint(project, memory.source);
          memory.status = 'accepted'; memory.verifiedAt = now(); memory.verifiedRevision = await git(project.root, ['rev-parse', 'HEAD']);
          if ('expiresAt' in input) memory.expiresAt = date(input.expiresAt, 'Expiry');
          requireThat(!memory.expiresAt || Date.parse(memory.expiresAt) > Date.now(), 'Set a future expiry before verifying an expired memory.');
        } else if (action === 'memory.pin') {
          requireThat(typeof input.pinned === 'boolean', 'Pinned must be true or false.');
          memory.pinned = input.pinned;
        } else throw new KnowledgeError('Unknown memory action.');
        memory.revision++; memory.updatedAt = now();
        return {memory};
      }
      if (action === 'artifact.capture') return {artifact: await capture(data, project, object(input.artifact, 'Artifact'))};
      if (action === 'knowledge.upload') return {artifact: await upload(data, project, input.file)};
      if (action === 'knowledge.context') {
        // Whether the project's chats read this file.
        const artifact = artifactFor(data, project.id, input.id);
        revisionOf(input, artifact);
        requireThat(typeof input.inContext === 'boolean', 'inContext must be true or false.');
        requireThat(!input.inContext || artifact.versions.at(-1)?.textSha256, 'This file has no text the model can read.');
        artifact.inContext = input.inContext; artifact.revision++; artifact.updatedAt = now();
        return {artifact};
      }
      if (action === 'artifact.remove') {
        const artifact = artifactFor(data, project.id, input.id);
        revisionOf(input, artifact);
        data.artifacts = data.artifacts.filter((a) => a.id !== artifact.id);
        return {deleted: artifact.id};
      }
      if (action === 'package.import') return importInto(data, project, input.package);
      throw new KnowledgeError('Unknown action.');
    });
  }
  async function download(projectId, artifactId, versionId) {
    const data = await load(); if (projectId !== PERSONAL) projectFor(data, projectId);
    const artifact = artifactFor(data, projectId, artifactId);
    const version = artifact.versions.find((v) => v.id === versionId);
    requireThat(version && HASH.test(version.sha256), 'Artifact version not found.', 404);
    requireThat(version.available !== false, 'This package contains artifact metadata only. Capture or import the file data to download it.', 404);
    const handle = await open(join(blobs, version.sha256), constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const info = await handle.stat();
      requireThat(info.isFile() && info.size <= MAX_FILE, 'Artifact blob is invalid.', 500);
      const bytes = await handle.readFile();
      requireThat(hash(bytes) === version.sha256 && bytes.length === version.size, 'Artifact integrity check failed.', 500);
      return {bytes, filename: version.filename, mime: version.mime};
    } finally { await handle.close(); }
  }
  // A folder's identity and GitHub origin, kept: the lists ask for every session's folder.
  const places = new Map();
  // A folder that is not a repository (yet), or not there, is asked again after this long: a clone
  // made at the first message is seen soon, and a list of hundreds of sessions does not start two
  // git processes per session on every request.
  const RECHECK_MS = 60_000;
  function placeOf(cwd, cached = false) {
    const hit = places.get(cwd);
    // A turn asks again at once (fresh); the lists take a recent answer.
    if (hit && (!hit.until || (cached && Date.now() <= hit.until))) return hit.promise;
    if (places.size > 1000) places.delete(places.keys().next().value);
    const entry = {until: 0, promise: null};
    entry.promise = projectIdentity(cwd).then(async (identity) => {
      if (!identity.git) entry.until = Date.now() + RECHECK_MS;
      return {identity, repo: identity.git ? await githubRepoOf(identity.root) : null};
    }, () => { entry.until = Date.now() + RECHECK_MS; return {identity: null, repo: null}; });
    places.set(cwd, entry);
    return entry.promise;
  }
  /**
   * The project a chat works for: the one it was linked to (session.link: started from the project),
   * otherwise the project that started it as a thread, otherwise the one of its folder. A session on
   * the project's repository started anywhere else (a clone, a sandbox) is not the project's: only a
   * link or a thread start makes it so. `where` is a folder, or {sessionId?, cwd, thread?}.
   */
  async function identify(where, cached = false) {
    const cwd = typeof where === 'string' ? where : where?.cwd;
    const data = await load();
    const {identity, repo: origin} = typeof cwd === 'string' ? await placeOf(cwd, cached) : {identity: null, repo: null};
    if (where && typeof where === 'object' && typeof where.sessionId === 'string') {
      const link = data.links?.[where.sessionId];
      const project = link && data.projects.find((p) => p.id === link.projectId);
      // A linked session in a worktree or a clone of the project's repository keeps it as its root.
      if (project) return identity?.id === project.id ? identity : {id: project.id, root: identity?.git && origin && project.repo && origin.toLowerCase() === project.repo.toLowerCase() ? identity.root : project.root};
    }
    // `thread`: the project a thread was started from (project-threads), or false for a session taken
    // out of its project.
    if (where && typeof where === 'object' && where.thread === false) throw new KnowledgeError('This session was taken out of its project.');
    const started = where && typeof where === 'object' && typeof where.thread === 'string' && data.projects.find((p) => p.id === where.thread);
    if (started) return identity?.id === started.id ? identity : {id: started.id, root: identity?.git && origin && started.repo && origin.toLowerCase() === started.repo.toLowerCase() ? identity.root : started.root};
    if (identity) return identity;
    throw new KnowledgeError('Project folder is unavailable.');
  }
  /**
   * The id of the project a session or folder belongs to (see identify), or null. `cached` (the
   * lists) takes a folder that was not a repository a minute ago at its word instead of asking git.
   */
  async function projectIdOf(where, {cached = false} = {}) {
    let identity;
    try { identity = await identify(where, cached); } catch { return null; }
    return (await load()).projects.some((p) => p.id === identity.id) ? identity.id : null;
  }
  /** The project a session was linked to, or null. */
  async function linkOf(sessionId) {
    const data = await load();
    const link = data.links?.[sessionId];
    return link && data.projects.some((p) => p.id === link.projectId) ? link.projectId : null;
  }
  /** Every link, sessionId to projectId, for the lists. */
  async function links() {
    const data = await load();
    return new Map(Object.entries(data.links ?? {}).map(([sid, l]) => [sid, l.projectId]));
  }
  async function retrieve(cwd, query = '', limit = 8) {
    let identity;
    try { identity = await identify(cwd); } catch { return {project: null, memories: [], text: ''}; }
    const data = await load();
    const project = data.projects.find((p) => p.id === identity.id);
    if (!project) return {project: null, memories: [], text: ''};
    // Read source files in the active worktree, not whichever branch was first registered.
    const active = {...project, root: identity.root};
    const candidates = await Promise.all(data.memories.filter((m) => m.projectId === project.id && m.status === 'accepted').map((m) => visibleMemory(active, m)));
    const terms = String(query).toLowerCase().match(/[a-z0-9_-]{3,}/g) ?? [];
    const scored = candidates.filter((m) => !m.blocked && m.kind !== 'question').map((m) => ({...m, score: (m.pinned ? 1000 : 0) + terms.reduce((n, term) => n + ((m.title + ' ' + m.text).toLowerCase().includes(term) ? 1 : 0), 0)})).filter((m) => m.pinned || m.score > 0);
    scored.sort((a, b) => b.score - a.score || b.verifiedAt.localeCompare(a.verifiedAt));
    const memories = [];
    let chars = 0;
    for (const memory of scored.slice(0, Math.max(0, Math.min(limit, 12)))) {
      const value = memory.text.slice(0, 2000);
      if (chars + value.length > 9000) break;
      chars += value.length;
      memories.push({...memory, text: value});
    }
    const note = memoryNote(project.name, memories);
    return {project: publicProject(project), memories, text: note};
  }
  async function exportPackage(projectId, selection = {}) {
    const data = await load(), project = projectFor(data, projectId);
    const memoryIds = selection.memoryIds ?? data.memories.filter((m) => m.projectId === projectId).map((m) => m.id);
    const artifactIds = selection.artifactIds ?? data.artifacts.filter((a) => a.projectId === projectId).map((a) => a.id);
    requireThat(Array.isArray(memoryIds) && Array.isArray(artifactIds), 'Export selections must be arrays.');
    requireThat(selection.includeData !== true || selection.confirmReviewed === true, 'Review artifact contents before including file data.');
    const pkg = {format: 'vertex-task-package', version: 1, exportedAt: now(), project: {name: project.name, repositoryRevision: await git(project.root, ['rev-parse', 'HEAD'])}, task: taskManifest(selection.task), secretReferences: [], memories: [], artifacts: []};
    for (const id of [...new Set(memoryIds)]) {
      const memory = memoryFor(data, projectId, id);
      pkg.memories.push({title: memory.title, text: memory.text, kind: memory.kind, source: memory.source, expiresAt: memory.expiresAt, sessionId: memory.sessionId, taskId: memory.taskId, revisionBound: memory.revisionBound, verifiedAt: memory.verifiedAt, originalId: memory.id});
    }
    for (const id of [...new Set(artifactIds)]) {
      const artifact = artifactFor(data, projectId, id);
      const exported = {title: artifact.title, description: artifact.description, kind: artifact.kind, source: artifact.source, sessionId: artifact.sessionId, taskId: artifact.taskId, originalId: artifact.id, versions: []};
      for (const version of artifact.versions) {
        const item = {number: version.number, sha256: version.sha256, size: version.size, mime: version.mime, filename: version.filename, source: version.source, createdAt: version.createdAt, repositoryRevision: version.repositoryRevision};
        if (selection.includeData === true) item.data = (await download(projectId, artifact.id, version.id)).bytes.toString('base64');
        exported.versions.push(item);
      }
      pkg.artifacts.push(exported);
    }
    const serialized = JSON.stringify(pkg);
    requireThat(!containsSecret(serialized), 'Package contains a possible credential. Correct the source before exporting.');
    pkg.secretReferences = [...new Set((serialized.match(/(?:op|secret|vault):\/\/[^"\\\s]+/g) ?? []).map((r) => r.replace(/[.,;]+$/, '')))];
    requireThat(Buffer.byteLength(JSON.stringify(pkg)) <= MAX_PACKAGE, 'Package exceeds 12 MiB. Export a smaller selection.');
    return pkg;
  }
  async function importInto(data, project, input) {
    const pkg = validatePackage(input);
    requireThat(data.memories.length + pkg.memories.length <= 5000 && data.artifacts.length + pkg.artifacts.length <= 2000, 'Import exceeds the store limits.');
    const stored = data.artifacts.flatMap((a) => a.versions).reduce((sum, v) => sum + v.size, 0);
    const added = pkg.artifacts.flatMap((a) => a.versions).reduce((sum, v) => sum + v.size, 0);
    requireThat(stored + added <= MAX_STORED_BYTES, 'Import exceeds the 256 MiB artifact library limit.');
    const imported = {memories: 0, artifacts: 0, metadataOnlyArtifacts: 0};
    // Imported memories always need local review; exported acceptance cannot grant trust.
    for (const item of pkg.memories) {
      const fields = memoryInput(item);
      data.memories.push({id: randomUUID(), projectId: project.id, ...fields, status: 'proposed', pinned: false, revisionBound: item.revisionBound === true, fingerprint: null, verifiedRevision: null, verifiedAt: null, revision: 1, createdAt: now(), updatedAt: now(), importedFrom: {project: pkg.project.name, exportedAt: pkg.exportedAt}});
      imported.memories++;
    }
    for (const item of pkg.artifacts) {
      const fields = artifactInput(item);
      const artifact = {id: randomUUID(), projectId: project.id, ...fields, revision: 1, versions: [], createdAt: now(), updatedAt: now(), importedFrom: {project: pkg.project.name, exportedAt: pkg.exportedAt}};
      for (const v of item.versions) {
        const {data: encoded, ...metadata} = v;
        const version = {...metadata, id: randomUUID(), available: !!encoded};
        if (encoded) {
          const bytes = Buffer.from(encoded, 'base64');
          await mkdir(blobs, {recursive: true, mode: 0o700});
          try { await writeFile(join(blobs, v.sha256), bytes, {flag: 'wx', mode: 0o600}); } catch (error) { if (error.code !== 'EEXIST') throw error; }
          // Its text, so an imported project file can be read by the model again.
          const extracted = await textOf(bytes, v.filename);
          if (extracted) { version.textSha256 = await putBlob(Buffer.from(extracted, 'utf8')); version.textChars = extracted.length; }
        }
        artifact.versions.push(version);
      }
      if (artifact.versions.every((v) => !v.available)) imported.metadataOnlyArtifacts++;
      if (artifact.kind === 'knowledge' && artifact.versions.at(-1)?.textSha256) artifact.inContext = true;
      data.artifacts.push(artifact); imported.artifacts++;
    }
    if (pkg.task) {
      requireThat(data.memories.length < 5000, 'Import exceeds the memory limit.');
      data.memories.push({
        id: randomUUID(), projectId: project.id, title: pkg.task.title,
        text: pkg.task.instructions || 'Imported task manifest; inspect its environment and workflow references before starting work.',
        kind: 'procedure', scope: 'project', source: {type: 'note', value: 'Task package from ' + pkg.project.name},
        sessionId: pkg.task.sessionId, taskId: pkg.task.taskId,
        status: 'proposed', pinned: false, expiresAt: null, revisionBound: false, fingerprint: null, verifiedRevision: null, verifiedAt: null,
        revision: 1, createdAt: now(), updatedAt: now(), taskManifest: pkg.task,
      });
      imported.memories++;
    }
    return {imported, task: pkg.task};
  }
  /** What the search reads: names and text only, no file or git check. */
  async function entries() {
    const data = await load();
    return {
      projects: data.projects.map((p) => ({id: p.id, name: p.name})),
      memories: data.memories.map((m) => ({id: m.id, projectId: m.projectId, title: m.title, text: m.text, kind: m.kind, status: m.status, updatedAt: m.updatedAt})),
      artifacts: data.artifacts.map((a) => ({id: a.id, projectId: a.projectId, title: a.title, kind: a.kind, filenames: [...new Set(a.versions.map((v) => v.filename))], updatedAt: a.updatedAt ?? a.createdAt})),
    };
  }
  /**
   * What every chat of a project is given besides its memories: the person's
   * instructions and the text of the project's files. Files that do not fit in
   * `budget` characters are named, to be read with project_memory read_file.
   */
  async function projectContext(cwd, query = '', budget = 80_000, skip = new Set()) {
    let identity;
    try { identity = await identify(cwd); } catch { return {project: null, instructions: '', files: [], listed: []}; }
    const data = await load();
    const project = data.projects.find((p) => p.id === identity.id);
    if (!project) return {project: null, instructions: '', files: [], listed: []};
    const candidates = [];
    for (const a of data.artifacts) {
      if (a.projectId !== project.id || a.inContext !== true) continue;
      const version = a.versions.at(-1);
      const value = await versionText(version);
      if (value && !skip.has(version.id)) candidates.push({id: a.id, versionId: version.id, title: a.title, filename: version.filename, text: value});
    }
    const terms = String(query).toLowerCase().match(/[a-z0-9_-]{3,}/g) ?? [];
    const score = (f) => terms.reduce((n, term) => n + ((f.title + ' ' + f.filename + ' ' + f.text.slice(0, 50_000)).toLowerCase().includes(term) ? 1 : 0), 0);
    const total = candidates.reduce((n, f) => n + f.text.length, 0);
    // Everything when it fits; otherwise the files that match the question first, the smaller first.
    const ordered = total <= budget ? candidates : [...candidates].sort((a, b) => score(b) - score(a) || a.text.length - b.text.length);
    const files = [], listed = [];
    let used = 0;
    for (const f of ordered) {
      if (used + f.text.length <= budget) { files.push(f); used += f.text.length; }
      else listed.push({id: f.id, versionId: f.versionId, title: f.title, filename: f.filename, characters: f.text.length});
    }
    return {project: publicProject(project), instructions: project.instructions ?? '', files, listed};
  }
  /** One file's text by name or title, for the model's read_file. */
  async function readFileText(cwd, name, offset = 0, length = 40_000) {
    const {project} = await projectContext(cwd, '', 0);
    requireThat(project, 'This chat is not in a project.');
    const data = await load();
    const wanted = String(name ?? '').trim().toLowerCase();
    // Files with text only, the ones given to the chats first.
    const readable = data.artifacts.filter((a) => a.projectId === project.id && a.versions.at(-1)?.textSha256).sort((a, b) => Number(b.inContext === true) - Number(a.inContext === true));
    const artifact = readable.find((a) => a.title.toLowerCase() === wanted || a.versions.at(-1).filename.toLowerCase() === wanted)
      ?? readable.find((a) => a.title.toLowerCase().includes(wanted) || a.versions.at(-1).filename.toLowerCase().includes(wanted));
    requireThat(wanted && artifact, 'No project file is named like that.', 404);
    const value = await versionText(artifact.versions.at(-1));
    requireThat(value, 'That file has no text the model can read.', 404);
    const start = Math.max(0, Math.min(Number(offset) || 0, value.length));
    const end = Math.min(value.length, start + Math.max(1000, Math.min(Number(length) || 40_000, 100_000)));
    return {file: artifact.versions.at(-1).filename, title: artifact.title, offset: start, end, characters: value.length, more: end < value.length, text: value.slice(start, end)};
  }
  /** Every file of the person's projects (or one project), newest first, for the apps. */
  async function files(projectId = null) {
    const data = await load();
    if (projectId) projectFor(data, projectId);
    const names = new Map(data.projects.map((p) => [p.id, p.name]));
    const out = [];
    for (const a of data.artifacts) {
      if (projectId && a.projectId !== projectId) continue;
      const v = a.versions.at(-1);
      if (!v) continue;
      const value = v.textSha256 ? await versionText(v) : null;
      out.push({id: a.id, revision: a.revision, projectId: a.projectId, projectName: names.get(a.projectId) ?? '', title: a.title, kind: a.kind, mime: v.mime, filename: v.filename, size: v.size, inContext: a.inContext === true, readable: !!v.textSha256, characters: v.textChars ?? 0, updatedAt: a.updatedAt ?? a.createdAt, excerpt: value ? value.slice(0, 300) : '',
        versionId: v.id, available: v.available !== false, downloadUrl: v.available === false ? null : '/api/project-memory/download?projectId=' + encodeURIComponent(a.projectId) + '&artifactId=' + encodeURIComponent(a.id) + '&versionId=' + encodeURIComponent(v.id),
        // The artifact viewer (artifacts/): the chat that made it, how many versions, the newest one's label.
        sessionId: a.sessionId ?? null, type: a.type ?? null, description: a.description ?? '', version: v.number ?? a.versions.length, versionCount: a.versions.length, label: v.label ?? '',
        viewUrl: v.available === false ? null : '/api/artifacts/view?id=' + encodeURIComponent(a.id) + '&version=' + encodeURIComponent(v.number ?? a.versions.length)});
    }
    return out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }
  // Artifacts the agent publishes (the `artifact` tool of artifacts/), Claude-style: a page,
  // a document, a diagram, code or a file, kept with every version, private to this person.
  // One made in a chat of no project has the project id PERSONAL.
  function ownArtifact(data, id) {
    const artifact = data.artifacts.find((a) => a.id === id);
    requireThat(artifact, 'Artifact not found.', 404);
    return artifact;
  }
  /** The bytes, type and file name of what a publish or an update sends. */
  async function artifactBody(input, artifact = null) {
    const type = input.type ?? artifact?.type ?? (input.path || input.base64 ? 'file' : 'markdown');
    requireThat(type === 'file' || ARTIFACT_TYPES[type], 'Type must be html, markdown, svg, code, text, doc, slides, sheet, design, data, whiteboard or file.');
    const slug = (String(input.title ?? artifact?.title ?? 'artifact').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)) || 'artifact';
    if (input.path) {
      requireThat(typeof input.root === 'string' && isAbsolute(input.root), 'Reading a file needs the folder of the chat.');
      const {data: bytes, relativePath} = await readProjectFile(await realpath(input.root), input.path);
      return {bytes, type: 'file', filename: basename(relativePath), mime: mimeOf(relativePath)};
    }
    if (input.base64 !== undefined) {
      requireThat(isBase64(input.base64), 'base64 must be canonical base64.');
      const name = text(typeof input.filename === 'string' ? basename(input.filename.replace(/\\/g, '/')) : input.filename, 'File name', 200);
      return {bytes: Buffer.from(input.base64, 'base64'), type: 'file', filename: name, mime: mimeOf(name)};
    }
    requireThat(typeof input.content === 'string', 'Send the content of the artifact (or a path, or base64 with a filename).');
    const t = ARTIFACT_TYPES[type] ?? ARTIFACT_TYPES.text;
    const language = typeof input.language === 'string' ? input.language.toLowerCase() : (artifact?.language ?? '');
    const ext = type === 'code' ? (CODE_EXT[language] ?? 'txt') : t.ext;
    const filename = typeof input.filename === 'string' && input.filename.trim() ? text(basename(input.filename.replace(/\\/g, '/')), 'File name', 200) : slug + '.' + ext;
    // A file artifact (published from a path) rewritten as content keeps its format: page.html stays text/html.
    const kept = type === 'file' && artifact ? artifact.versions.at(-1) : null;
    if (kept && TEXT_MIME.test(kept.mime ?? '')) return {bytes: Buffer.from(input.content, 'utf8'), type, filename: kept.filename, mime: kept.mime, language};
    return {bytes: Buffer.from(input.content, 'utf8'), type, filename, mime: type === 'code' ? mimeOf(filename) : t.mime, language};
  }
  /**
   * A new version, or (`coalesce`, the person's own live edits) the newest one rewritten when
   * the same author made it within ten minutes and it is not the first: one version per
   * editing stretch, as Claude Docs keeps its history.
   */
  async function addVersion(data, artifact, body, label, sessionId, {author, coalesce = false} = {}) {
    requireThat(body.bytes.length > 0, 'The artifact is empty.');
    requireThat(body.bytes.length <= MAX_FILE, 'An artifact is at most 8 MiB.');
    const last = artifact.versions.at(-1);
    if (coalesce && last && artifact.versions.length > 1 && author && last.author === author && Date.now() - Date.parse(last.createdAt) < 10 * 60_000) {
      artifact.versions.pop();
      label = label || last.label;
    }
    requireThat(artifact.versions.length < 100, 'Artifact version limit reached (100).');
    const used = data.artifacts.flatMap((a) => a.versions).reduce((sum, v) => sum + v.size, 0);
    requireThat(used + body.bytes.length <= MAX_STORED_BYTES, 'The artifact library exceeds 256 MiB. Remove older artifacts first.');
    const extracted = await textOf(body.bytes, body.filename);
    requireThat(!containsSecret(extracted ?? '') && (extracted !== null || !containsSecret(body.bytes.toString('latin1'))), 'This artifact appears to contain a credential. Take it out (use a vault reference) and publish again.');
    const sha256 = await putBlob(body.bytes);
    const textSha256 = extracted ? await putBlob(Buffer.from(extracted, 'utf8')) : null;
    const version = {id: randomUUID(), number: artifact.versions.length + 1, sha256, size: body.bytes.length, mime: body.mime, filename: body.filename,
      label: label ? lineText(singleLine(label), 'Label', 120) : '', source: {type: 'session', value: sessionId || 'chat'}, sourcePath: null, createdAt: now(), repositoryRevision: null, textSha256, textChars: extracted?.length ?? 0, ...(sessionId ? {sessionId} : {}), ...(author ? {author: String(author).slice(0, 20)} : {})};
    artifact.versions.push(version);
    Object.assign(artifact, {type: body.type, revision: artifact.revision + 1, updatedAt: now()});
    if (body.language) artifact.language = body.language;
    return version;
  }
  /** An artifact as the apps show it: its versions, newest last, and where to view each. */
  function artifactView(data, artifact) {
    const project = artifact.projectId ? data.projects.find((p) => p.id === artifact.projectId) : null;
    const last = artifact.versions.at(-1);
    return {id: artifact.id, projectId: artifact.projectId, projectName: project?.name ?? '', title: artifact.title, description: artifact.description ?? '', kind: artifact.kind, type: artifact.type ?? 'file',
      sessionId: artifact.sessionId ?? null, revision: artifact.revision, createdAt: artifact.createdAt, updatedAt: artifact.updatedAt ?? artifact.createdAt, version: last?.number ?? 0,
      versions: artifact.versions.map((v) => ({id: v.id, number: v.number, label: v.label ?? '', createdAt: v.createdAt, size: v.size, mime: v.mime, filename: v.filename, sessionId: v.sessionId ?? null, available: v.available !== false, ...(v.author ? {author: v.author} : {})})),
      viewUrl: '/api/artifacts/view?id=' + encodeURIComponent(artifact.id)};
  }
  const artifacts = {
    /** A new artifact. `projectId` is the project of the chat, or PERSONAL. */
    publish: (input) => transaction(async (data) => {
      object(input, 'Artifact');
      const projectId = input.projectId ?? PERSONAL;
      if (projectId !== PERSONAL) projectFor(data, projectId);
      requireThat(data.artifacts.length < 2000, 'Artifact limit reached.');
      const sessionId = optionalId(input.sessionId, 'Session ID');
      const artifact = {id: randomUUID(), projectId, title: lineText(singleLine(input.title), 'Title', 160), description: cleanText(input.description, 'Description', 4000, true), kind: 'artifact', type: 'markdown',
        source: {type: 'session', value: sessionId || 'chat'}, sessionId, taskId: null, revision: 0, createdAt: now(), versions: []};
      await addVersion(data, artifact, await artifactBody(input), input.label, sessionId, {author: input.author});
      data.artifacts.push(artifact);
      return artifactView(data, artifact);
    }),
    /**
     * A new version of an artifact: new content, a file, or edits of the newest text
     * ({old, new} pairs; each `old` must be found exactly once, as Claude's edit_version).
     */
    update: (input) => transaction(async (data) => {
      object(input, 'Artifact');
      const artifact = ownArtifact(data, input.id);
      requireThat(artifact.kind !== 'knowledge', 'This is a file the person added to the project: it is not an artifact to update.');
      const sessionId = optionalId(input.sessionId, 'Session ID');
      let body;
      if (Array.isArray(input.edits)) {
        requireThat(input.edits.length > 0 && input.edits.length <= 64, 'Send 1 to 64 edits.');
        const last = artifact.versions.at(-1);
        let value = last && last.available !== false && TEXT_MIME.test(last.mime) ? (await readFile(join(blobs, last.sha256))).toString('utf8') : null;
        requireThat(value !== null, 'The newest version is not text: send the whole content instead of edits.');
        input.edits.forEach((edit, i) => {
          requireThat(edit && typeof edit.old === 'string' && edit.old.length > 0 && typeof edit.new === 'string', 'Edit ' + (i + 1) + ' needs old and new text.');
          const at = value.indexOf(edit.old);
          requireThat(at >= 0, 'Edit ' + (i + 1) + ': the old text is not in the artifact. Read it again (action read) and retry.');
          requireThat(value.indexOf(edit.old, at + 1) < 0, 'Edit ' + (i + 1) + ': the old text is found more than once. Add surrounding text to make it unique.');
          value = value.slice(0, at) + edit.new + value.slice(at + edit.old.length);
        });
        body = {bytes: Buffer.from(value, 'utf8'), type: artifact.type ?? 'text', filename: last.filename, mime: last.mime};
      } else {
        body = await artifactBody(input, artifact);
        if (!input.filename && !input.path && input.base64 === undefined && artifact.versions.at(-1) && body.type === artifact.type) body.filename = artifact.versions.at(-1).filename;
      }
      if (input.title) artifact.title = lineText(singleLine(input.title), 'Title', 160);
      if (typeof input.description === 'string') artifact.description = cleanText(input.description, 'Description', 4000, true);
      await addVersion(data, artifact, body, input.label, sessionId, {author: input.author, coalesce: input.coalesce === true});
      return artifactView(data, artifact);
    }),
    /**
     * Change the newest text of an artifact in one step (a doc's ops): `change(text)` returns
     * the new text, or null for no change. Nothing else can write in between.
     */
    transform: (id, change, {sessionId, label, author, coalesce = false} = {}) => transaction(async (data) => {
      const artifact = ownArtifact(data, id);
      const last = artifact.versions.at(-1);
      requireThat(last && last.available !== false && TEXT_MIME.test(last.mime ?? ''), 'The newest version is not text.');
      const before = (await readFile(join(blobs, last.sha256))).toString('utf8');
      const out = await change(before, artifactView(data, artifact));
      if (out === null || out === undefined || out === before) return {changed: false, view: artifactView(data, artifact)};
      await addVersion(data, artifact, {bytes: Buffer.from(String(out), 'utf8'), type: artifact.type ?? 'text', filename: last.filename, mime: last.mime}, label, optionalId(sessionId, 'Session ID'), {author, coalesce});
      return {changed: true, view: artifactView(data, artifact)};
    }),
    /** An artifact and its versions. */
    item: async (id) => { const data = await load(); return artifactView(data, ownArtifact(data, id)); },
    /** The artifacts of a project (PERSONAL: of no project), of a chat, or all of them; newest first. */
    list: async ({projectId, sessionId} = {}) => {
      const data = await load();
      const chosen = data.artifacts.filter((a) => (projectId === undefined || projectId === null || a.projectId === projectId) && (!sessionId || a.sessionId === sessionId || a.versions.some((v) => v.sessionId === sessionId)) && a.kind !== 'knowledge');
      const out = [];
      for (const a of chosen) {
        // The first words, for the card: a page's text without its markup.
        let excerpt = (await versionText(a.versions.at(-1))) ?? '';
        if (/^(?:html|svg)$/.test(a.type ?? '')) excerpt = excerpt.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n');
        out.push({...artifactView(data, a), excerpt: excerpt.trim().slice(0, 300)});
      }
      return out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    },
    /** The bytes of a version (the newest when `number` is not given). */
    bytes: async (id, number) => {
      const data = await load();
      const artifact = ownArtifact(data, id);
      const version = number ? artifact.versions.find((v) => v.number === Number(number)) : artifact.versions.at(-1);
      requireThat(version, 'That version does not exist.', 404);
      const out = await download(artifact.projectId, artifact.id, version.id);
      return {...out, artifact: artifactView(data, artifact), number: version.number};
    },
    /** The newest text (or that of version `number`) for the model, in parts of at most 100,000 characters. */
    read: async (id, number, offset = 0) => {
      const data = await load();
      const artifact = ownArtifact(data, id);
      const version = number ? artifact.versions.find((v) => v.number === Number(number)) : artifact.versions.at(-1);
      requireThat(version, 'That version does not exist.', 404);
      // A text version is read whole from its bytes (the extracted text of the search is capped); other files by their extracted text.
      const value = version.available !== false && TEXT_MIME.test(version.mime ?? '') ? await readFile(join(blobs, version.sha256)).then((b) => b.toString('utf8'), () => null) : await versionText(version);
      const view = artifactView(data, artifact);
      if (value === null) return {id, title: artifact.title, type: view.type, version: version.number, versions: artifact.versions.length, text: null, note: 'This version is not text (' + version.mime + ').'};
      const start = Math.max(0, Math.min(Number(offset) || 0, value.length));
      const end = Math.min(value.length, start + 100_000);
      return {id, title: artifact.title, type: view.type, version: version.number, versions: artifact.versions.length, offset: start, end, characters: value.length, more: end < value.length, text: value.slice(start, end)};
    },
    rename: (id, title) => transaction(async (data) => {
      const artifact = ownArtifact(data, id);
      artifact.title = lineText(singleLine(title), 'Title', 160); artifact.revision++; artifact.updatedAt = now();
      return artifactView(data, artifact);
    }),
    remove: (id) => transaction(async (data) => {
      const artifact = ownArtifact(data, id);
      data.artifacts = data.artifacts.filter((a) => a.id !== artifact.id);
      return {deleted: artifact.id};
    }),
  };
  return {state, act, retrieve, download, exportPackage, entries, projectContext, readFileText, files, linkOf, links, projectIdOf, home, artifacts};
}

export function validatePackage(value) {
  const pkg = object(value, 'Package');
  const raw = JSON.stringify(pkg);
  requireThat(Buffer.byteLength(raw) <= MAX_PACKAGE, 'Package exceeds 12 MiB.');
  requireThat(!containsSecret(raw), 'Package contains a possible credential.');
  const allowed = ['format', 'version', 'exportedAt', 'project', 'task', 'secretReferences', 'memories', 'artifacts'];
  requireThat(Object.keys(pkg).every((key) => allowed.includes(key)), 'Package has unsupported fields.');
  requireThat(pkg.format === 'vertex-task-package' && pkg.version === 1, 'Unsupported task package format.');
  object(pkg.project, 'Package project'); const projectName = lineText(pkg.project.name, 'Project name', 120, true); date(pkg.exportedAt, 'Export date');
  requireThat(Array.isArray(pkg.memories) && pkg.memories.length <= 1000 && Array.isArray(pkg.artifacts) && pkg.artifacts.length <= 200, 'Package has too many or invalid entries.');
  requireThat(Array.isArray(pkg.secretReferences ?? []) && (pkg.secretReferences ?? []).every((r) => typeof r === 'string' && /^(?:op|secret|vault):\/\/[^\s]+$/.test(r)), 'Secret references must be vault references.');
  const result = {format: pkg.format, version: 1, exportedAt: date(pkg.exportedAt, 'Export date'), project: {name: projectName}, task: taskManifest(pkg.task), memories: [], artifacts: []};
  // What a package carries is cleaned to one line, not refused: it was written elsewhere.
  for (const item of pkg.memories) result.memories.push({...memoryInput(item, true), revisionBound: item.revisionBound === true});
  for (const item of pkg.artifacts) {
    const entry = {...artifactInput(item, true), versions: []};
    requireThat(Array.isArray(item.versions) && item.versions.length > 0 && item.versions.length <= 100, 'Artifact versions are invalid.');
    for (const [i, v] of item.versions.entries()) {
      object(v, 'Artifact version');
      requireThat(HASH.test(v.sha256) && Number.isInteger(v.size) && v.size >= 0 && v.size <= MAX_FILE, 'Artifact hash or size is invalid.');
      const filename = text(v.filename, 'Filename', 200);
      requireThat(filename === basename(filename) && !filename.includes('\\'), 'Artifact filename cannot contain a path.');
      relativeFile(filename);
      requireThat(typeof v.mime === 'string' && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(v.mime), 'Artifact MIME type is invalid.');
      const version = {number: i + 1, sha256: v.sha256, size: v.size, mime: v.mime, filename, source: source(v.source), createdAt: date(v.createdAt, 'Capture date'), repositoryRevision: typeof v.repositoryRevision === 'string' && /^[a-f0-9]{40,64}$/i.test(v.repositoryRevision) ? v.repositoryRevision : null};
      if (v.data !== undefined) {
        requireThat(isBase64(v.data), 'Artifact data must be canonical base64.');
        const bytes = Buffer.from(v.data, 'base64');
        requireThat(bytes.length === v.size && hash(bytes) === v.sha256, 'Artifact data does not match its hash or size.');
        requireThat(!containsSecret(bytes.toString('utf8')), 'Artifact data contains a possible credential.');
        version.data = v.data;
      }
      entry.versions.push(version);
    }
    result.artifacts.push(entry);
  }
  return result;
}

export function buildBrief(project, memories, artifacts) {
  const sections = [
    {id: 'decisions', title: 'Decisions and constraints', items: memories.filter((m) => m.status === 'accepted' && !m.stale && ['decision', 'constraint'].includes(m.kind))},
    {id: 'procedures', title: 'Procedures and lessons', items: memories.filter((m) => m.status === 'accepted' && !m.stale && ['procedure', 'lesson'].includes(m.kind))},
    {id: 'questions', title: 'Open questions', items: memories.filter((m) => m.kind === 'question')},
    {id: 'review', title: 'Needs review', items: memories.filter((m) => m.status === 'proposed' || m.stale)},
  ].map((section) => ({...section, items: section.items.map((m) => ({id: m.id, title: m.title, text: m.text, source: m.source, stale: m.stale, reasons: m.stale ? m.staleReasons ?? [] : [], verifiedAt: m.verifiedAt}))}));
  sections.push({id: 'artifacts', title: 'Recent evidence', items: [...artifacts].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 15).map((a) => ({id: a.id, title: a.title, text: a.description, source: a.source, versions: a.versions.length}))});
  // Text of a person or a model: a name stays on its line, and no line of a
  // text can start a heading or leave its item (a reader ends a line at \n, \r and \r\n).
  const line = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
  const under = (value) => String(value ?? '').split(/\r\n?|\n/).map((part) => part.replace(/^(\s*)#/, '$1\\#')).join('\n  ');
  const markdown = '# ' + line(project.name) + '\n\n' + sections.map((s) => '## ' + s.title + '\n\n' + (s.items.length ? s.items.map((i) => '- **' + line(i.title) + '** [' + i.id + ']\n  ' + under(i.text) + '\n  Source: ' + i.source.type + ' ' + line(i.source.value) + (i.reasons?.length ? '\n  Possibly out of date: ' + i.reasons.join('; ') : '')).join('\n') : 'No recorded items.')).join('\n\n');
  return {sections, markdown, generatedAt: now(), method: 'evidence-ledger'};
}
