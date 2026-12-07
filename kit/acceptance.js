/** Read-only, bounded outcome checks shared by automations and missions. */
import { createHash } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
const MAX_BYTES = 2 * 1024 * 1024;
const KINDS = ['file_exists', 'file_contains', 'json_equals', 'sha256', 'git_clean', 'git_commit', 'http_status', 'http_json', 'github_pr', 'github_issue'];
const plain = (v) => v && typeof v === 'object' && !Array.isArray(v);
const text = (v, label, max = 2000) => { if (typeof v !== 'string' || !v.trim() || v.length > max) throw new Error(`${label} must be nonempty text (at most ${max} characters).`); return v.trim(); };
// A value nested thousands of levels deep is a few kilobytes as sent and tens of
// megabytes once a store writes it indented, so the depth is bounded too.
export const MAX_DEPTH = 32;
export const tooDeep = (value, depth = 0) => value !== null && typeof value === 'object' && (depth >= MAX_DEPTH || Object.values(value).some((inner) => tooDeep(inner, depth + 1)));
export function validateChecks(input = []) {
  if (!Array.isArray(input) || input.length > 30) throw new Error('checks must contain at most 30 acceptance checks.');
  const ids = new Set();
  return input.map((c, i) => {
    if (!plain(c) || !KINDS.includes(c.kind)) throw new Error(`Check ${i + 1}: unsupported kind.`);
    const out = { id: c.id ? text(c.id, 'check id', 80) : `check-${i + 1}`, kind: c.kind, label: c.label ? text(c.label, 'label', 200) : c.kind };
    if (ids.has(out.id)) throw new Error('Check IDs must be unique.'); ids.add(out.id);
    if (['file_exists', 'file_contains', 'json_equals', 'sha256'].includes(c.kind)) {
      out.path = text(c.path, 'path');
      if (isAbsolute(out.path) || out.path.split(/[\\/]/).includes('..')) throw new Error('Check paths must be relative to the task workspace.');
    }
    if (c.kind === 'file_contains') out.contains = text(c.contains, 'contains', 10_000);
    if (['json_equals', 'http_json'].includes(c.kind)) {
      out.pointer = c.pointer ?? '';
      if (typeof out.pointer !== 'string' || out.pointer.length > 1000 || (out.pointer && !out.pointer.startsWith('/'))) throw new Error('pointer must be an RFC 6901 JSON pointer.');
      if (!Object.hasOwn(c, 'equals') || tooDeep(c.equals) || JSON.stringify(c.equals).length > 20_000) throw new Error(tooDeep(c.equals) ? `The equals value is nested too deeply (at most ${MAX_DEPTH} levels).` : 'A bounded JSON equals value is required.');
      out.equals = c.equals;
    }
    if (c.kind === 'sha256') { out.sha256 = String(c.sha256 ?? '').toLowerCase(); if (!/^[a-f0-9]{64}$/.test(out.sha256)) throw new Error('sha256 must be 64 hex characters.'); }
    if (c.kind === 'git_commit') { out.commit = text(c.commit, 'commit', 64); if (!/^[a-f0-9]{7,64}$/i.test(out.commit)) throw new Error('commit must be a git object hash.'); }
    if (c.kind.startsWith('http_')) {
      const u = new URL(text(c.url, 'url', 2048));
      if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw new Error('Use an HTTP(S) URL without embedded credentials.');
      out.url = u.href; out.status = c.status ?? 200;
      if (!Number.isInteger(out.status) || out.status < 100 || out.status > 599) throw new Error('status must be an HTTP status.');
    }
    if (c.kind === 'github_pr') {
      out.repo = text(c.repo, 'repository', 200);
      if (!/^[\w.-]+\/[\w.-]+$/.test(out.repo)) throw new Error('repository must be owner/name.');
      if (!Number.isSafeInteger(c.number) || c.number < 1) throw new Error('PR number must be positive.');
      out.number = c.number; out.head = text(c.head, 'expected PR head', 64);
      if (!/^[a-f0-9]{40,64}$/i.test(out.head)) throw new Error('Expected PR head must be a full commit hash.');
      out.requireCI = c.requireCI !== false; out.requireMerged = c.requireMerged === true;
    }
    if (c.kind === 'github_issue') {
      out.repo = text(c.repo, 'repository', 200);
      if (!/^[\w.-]+\/[\w.-]+$/.test(out.repo)) throw new Error('repository must be owner/name.');
      if (!Number.isSafeInteger(c.number) || c.number < 1) throw new Error('Issue number must be positive.');
      out.number = c.number;
      // With `task`: that checklist item of the issue is ticked. Without: the
      // issue was closed by a merged pull request (with green CI).
      if (c.task !== undefined) out.task = text(c.task, 'task', 500);
      else out.requireCI = c.requireCI !== false;
    }
    return out;
  });
}
/** The checklist of an issue body: `- [ ] text` and `- [x] text` lines. */
export function issueTasks(body) {
  const tasks = [];
  for (const line of String(body ?? '').split(/\r?\n/)) {
    const m = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.+?)\s*$/.exec(line);
    if (m) tasks.push({ text: m[2].slice(0, 500), done: m[1] !== ' ' });
  }
  return tasks;
}
/** `owner/name#12` or an issue URL. Null when it is neither. */
export function issueRef(value) {
  const m = /^\s*(?:https?:\/\/github\.com\/)?([\w.-]+\/[\w.-]+?)(?:#|\/issues\/)(\d{1,9})\/?\s*$/.exec(String(value ?? ''));
  return m ? { repo: m[1], number: Number(m[2]) } : null;
}
async function boundedBody(response) {
  if (Number(response.headers.get('content-length')) > MAX_BYTES) throw new Error('Response exceeds the 2 MiB check limit.');
  if (!response.body) return '';
  const reader = response.body.getReader(); let size = 0; const chunks = [];
  try { for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > MAX_BYTES) throw new Error('Response exceeds the 2 MiB check limit.'); chunks.push(value); } }
  finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks).toString('utf8');
}
export function jsonPointer(value, pointer) {
  for (const key of pointer ? pointer.slice(1).split('/').map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~')) : []) {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) return undefined;
    value = value[key];
  }
  return value;
}
function equal(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => equal(v, b[i]));
  if (plain(a) && plain(b)) { const keys = Object.keys(a); return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && equal(a[k], b[k])); }
  return false;
}
async function fileWithin(cwd, path) {
  if (!cwd || !isAbsolute(cwd)) throw new Error('The task has no resolved workspace.');
  const root = await realpath(cwd), file = await realpath(resolve(root, path));
  const rel = relative(root, file);
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('Check path leaves the task workspace.');
  const info = await stat(file); if (!info.isFile()) throw new Error('Expected a regular file.');
  if (info.size > MAX_BYTES) throw new Error('File exceeds the 2 MiB check limit.');
  return { file, size: info.size };
}
/** The person's GitHub token: given, from the environment, or minted by Git's helper. Undefined when there is none. */
async function githubCredential({ cwd, token } = {}) {
  let credential = token ?? process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN;
  if (!credential) {
    // Git's helper mints the signed-in user's token. The token never enters evidence.
    try {
      credential = await new Promise((res, rej) => {
        const child = execFile('git', ['credential', 'fill'], { cwd, timeout: 10_000, maxBuffer: 64_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (e, stdout) => e ? rej(e) : res(/^password=(.*)$/m.exec(stdout)?.[1]));
        child.stdin.end('protocol=https\nhost=github.com\n\n');
      });
    } catch { /* Public repository checks can work without a credential. */ }
  }
  return credential;
}
export async function githubRequest(repo, suffix, { cwd, fetchImpl = fetch, token } = {}) {
  const credential = await githubCredential({ cwd, token });
  const response = await fetchImpl(`https://api.github.com/repos/${repo}/${suffix}`, { headers: { accept: 'application/vnd.github+json', ...(credential ? { authorization: `Bearer ${credential}` } : {}) }, redirect: 'error', signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`GitHub answered HTTP ${response.status}.`);
  return JSON.parse(await boundedBody(response));
}
/**
 * The same read, for something polled: with the ETag of the last answer,
 * GitHub answers 304 when nothing changed, which costs no rate limit.
 * @returns `{changed: false}` or `{changed: true, etag, body}`.
 */
export async function githubPoll(repo, suffix, { cwd, fetchImpl = fetch, token, etag } = {}) {
  const credential = await githubCredential({ cwd, token });
  const response = await fetchImpl(`https://api.github.com/repos/${repo}/${suffix}`, { headers: { accept: 'application/vnd.github+json', ...(credential ? { authorization: `Bearer ${credential}` } : {}), ...(etag ? { 'if-none-match': etag } : {}) }, redirect: 'error', signal: AbortSignal.timeout(15_000) });
  if (response.status === 304) return { changed: false };
  if (!response.ok) throw new Error(`GitHub answered HTTP ${response.status}.`);
  return { changed: true, etag: response.headers.get('etag') ?? null, body: JSON.parse(await boundedBody(response)) };
}
/** The CI of one commit: its check runs and statuses, and whether all of them passed. */
async function commitCI(repo, head, options) {
  const [runs, statuses] = await Promise.all([
    githubRequest(repo, `commits/${head}/check-runs?per_page=100`, options),
    githubRequest(repo, `commits/${head}/status?per_page=100`, options),
  ]);
  const checks = runs.check_runs ?? [], legacy = statuses.statuses ?? [];
  if ((runs.total_count ?? checks.length) > 100 || (statuses.total_count ?? legacy.length) > 100) throw new Error('CI has more than 100 checks; complete evidence is unavailable.');
  if (!checks.length && !legacy.length) throw new Error('No CI checks are available for this commit.');
  return {
    ci: [...checks.map((x) => ({ name: x.name, status: x.status, conclusion: x.conclusion, url: x.html_url })), ...legacy.map((x) => ({ name: x.context, status: x.state, url: x.target_url }))],
    passed: checks.every((x) => x.status === 'completed' && ['success', 'neutral', 'skipped'].includes(x.conclusion)) && legacy.every((x) => x.state === 'success'),
    done: checks.every((x) => x.status === 'completed') && legacy.every((x) => x.state !== 'pending'),
  };
}
/**
 * One issue: a ticked checklist item, or closed by a merged pull request.
 * `pending` says the answer may still change by itself (the issue is open,
 * the item is not ticked yet, CI still runs): not passed, and not a failure.
 * @param check - a validated `github_issue` check.
 * @param options - `cwd`, `fetchImpl`, `token`, and `issues`, a Map shared by the checks of one verification.
 */
export async function inspectIssue(check, options = {}) {
  const cache = options.issues ?? new Map(), id = `${check.repo}#${check.number}`;
  if (!cache.has(id)) cache.set(id, githubRequest(check.repo, `issues/${check.number}`, options));
  const issue = await cache.get(id);
  const evidence = { url: issue.html_url, state: issue.state, stateReason: issue.state_reason ?? null, checkedAt: new Date().toISOString() };
  if (check.task !== undefined) {
    const task = issueTasks(issue.body).find((t) => t.text === check.task);
    if (!task) return { passed: false, evidence: { ...evidence, reason: 'The issue no longer has this checklist item.' } };
    return task.done ? { passed: true, evidence: { ...evidence, ticked: true } } : { passed: false, pending: true, evidence: { ...evidence, ticked: false, reason: 'Not ticked in the issue yet.' } };
  }
  if (issue.state !== 'closed') return { passed: false, pending: true, evidence: { ...evidence, reason: 'The issue is still open.' } };
  if (issue.state_reason && issue.state_reason !== 'completed') return { passed: false, evidence: { ...evidence, reason: `The issue was closed as ${issue.state_reason}.` } };
  // The pull requests that mention the issue (the first 100 events are read).
  const key = `${id}/timeline`;
  if (!cache.has(key)) cache.set(key, githubRequest(check.repo, `issues/${check.number}/timeline?per_page=100`, options));
  const numbers = [...new Set((await cache.get(key)).filter((e) => e?.event === 'cross-referenced' && e.source?.issue?.pull_request?.merged_at && e.source.issue.repository?.full_name === check.repo).map((e) => e.source.issue.number))].slice(-5);
  if (!numbers.length) return { passed: false, evidence: { ...evidence, reason: 'Closed without a merged pull request that mentions the issue.' } };
  const pr = await githubRequest(check.repo, `pulls/${numbers.at(-1)}`, options);
  evidence.pullRequest = { url: pr.html_url, number: pr.number, merged: pr.merged === true, head: pr.head?.sha };
  if (!pr.merged) return { passed: false, evidence: { ...evidence, reason: 'The pull request is not merged.' } };
  if (check.requireCI) {
    const ci = await commitCI(check.repo, pr.head.sha, options);
    evidence.ci = ci.ci;
    if (!ci.passed) return { passed: false, pending: !ci.done, evidence: { ...evidence, reason: ci.done ? 'CI failed on the merged pull request.' : 'CI is still running.' } };
  }
  return { passed: true, evidence };
}
export async function inspectPR(check, options = {}) {
  const pr = await githubRequest(check.repo, `pulls/${check.number}`, options);
  const head = pr.head?.sha;
  const evidence = { url: pr.html_url, head, state: pr.state, merged: pr.merged === true, checkedAt: new Date().toISOString() };
  if (head !== check.head) return { passed: false, evidence: { ...evidence, reason: 'The PR head changed. Review and update the expected commit.' } };
  if (check.requireMerged && !pr.merged) return { passed: false, evidence: { ...evidence, reason: 'The PR is not merged.' } };
  if (check.requireCI) {
    const [runs, statuses] = await Promise.all([
      githubRequest(check.repo, `commits/${head}/check-runs?per_page=100`, options),
      githubRequest(check.repo, `commits/${head}/status?per_page=100`, options),
    ]);
    const checks = runs.check_runs ?? [], legacy = statuses.statuses ?? [];
    if ((runs.total_count ?? checks.length) > 100 || (statuses.total_count ?? legacy.length) > 100) throw new Error('CI has more than 100 checks; complete evidence is unavailable.');
    if (!checks.length && !legacy.length) throw new Error('No CI checks are available for this commit.');
    evidence.ci = [...checks.map((x) => ({ name: x.name, status: x.status, conclusion: x.conclusion, url: x.html_url })), ...legacy.map((x) => ({ name: x.context, status: x.state, url: x.target_url }))];
    if (!checks.every((x) => x.status === 'completed' && ['success', 'neutral', 'skipped'].includes(x.conclusion)) || !legacy.every((x) => x.state === 'success')) return { passed: false, evidence: { ...evidence, reason: 'CI is pending or failed.' } };
  }
  return { passed: true, evidence };
}
export async function verifyChecks(input, { cwd, fetchImpl = fetch, readFileImpl, remote = false, ...options } = {}) {
  const checks = validateChecks(input), results = [], issues = new Map();
  for (const c of checks) {
    let passed = false, pending = false, evidence = {}, status;
    try {
      if (['file_exists', 'file_contains', 'json_equals', 'sha256'].includes(c.kind)) {
        let body, size;
        if (readFileImpl) { const content = await readFileImpl(c.path); body = Buffer.from(content.base64, 'base64'); size = body.length; if (size > MAX_BYTES) throw new Error('File exceeds the 2 MiB check limit.'); }
        else { if (remote) throw new Error('Remote file verification is unavailable.'); const entry = await fileWithin(cwd, c.path); body = await readFile(entry.file); size = body.length; }
        evidence = { path: c.path, bytes: size, sha256: createHash('sha256').update(body).digest('hex') };
        if (c.kind === 'file_exists') passed = true;
        if (c.kind === 'sha256') passed = evidence.sha256 === c.sha256;
        if (c.kind === 'file_contains') passed = body.toString('utf8').includes(c.contains);
        if (c.kind === 'json_equals') passed = equal(jsonPointer(JSON.parse(body.toString('utf8')), c.pointer), c.equals);
      } else if (c.kind === 'git_clean' || c.kind === 'git_commit') {
        if (remote) throw new Error('Git acceptance checks require a local workspace; remote outcome remains unverified.');
        if (!cwd || !isAbsolute(cwd)) throw new Error('The task has no resolved workspace.');
        const { stdout } = await exec('git', c.kind === 'git_clean' ? ['status', '--porcelain'] : ['rev-parse', 'HEAD'], { cwd, timeout: 10_000, maxBuffer: 64_000 });
        passed = c.kind === 'git_clean' ? stdout.trim() === '' : stdout.trim().startsWith(c.commit);
        evidence = c.kind === 'git_clean' ? { clean: passed, changedPaths: stdout.split('\n').filter(Boolean).length } : { commit: stdout.trim() };
      } else if (c.kind.startsWith('http_')) {
        const response = await fetchImpl(c.url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(15_000), headers: { accept: c.kind === 'http_json' ? 'application/json' : '*/*' } });
        evidence = { url: c.url, status: response.status };
        passed = response.status === c.status;
        if (c.kind === 'http_json') { if (passed) passed = equal(jsonPointer(JSON.parse(await boundedBody(response)), c.pointer), c.equals); else await response.body?.cancel(); }
        else await response.body?.cancel();
      } else if (c.kind === 'github_pr') ({ passed, evidence } = await inspectPR(c, { cwd, fetchImpl, ...options }));
      else if (c.kind === 'github_issue') ({ passed, pending = false, evidence } = await inspectIssue(c, { cwd, fetchImpl, ...options, issues }));
      // Pending: the answer is not in yet, which is not a failure.
      status = passed ? 'passed' : pending ? 'unknown' : 'failed';
    } catch (error) {
      status = error?.code === 'ENOENT' ? 'failed' : 'unknown';
      evidence = { reason: error?.message?.slice(0, 500) ?? 'Check failed to run.' };
    }
    results.push({ id: c.id, label: c.label, kind: c.kind, status, evidence });
  }
  return { status: results.length && results.every((r) => r.status === 'passed') ? 'verified' : results.some((r) => r.status === 'failed') ? 'failed' : 'unverified', checkedAt: new Date().toISOString(), cwd: cwd ?? null, checks: results };
}
