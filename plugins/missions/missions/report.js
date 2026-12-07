/**
 * A finished run as a Markdown report the person downloads.
 *
 * It says what a reader who was not there needs: how the run ended, each step
 * with the model that ran each attempt, the evidence of each check, the
 * reviewer's verdict, the time and the tokens used, what was retried, and the
 * pull requests the run was about.
 *
 * Text written by a model or read from a tool is data here: it is quoted, cut
 * to a bounded length, and the whole report goes through the same credential
 * redaction as a downloaded chat (`lib/markdown.js`), because a
 * downloaded file travels.
 */
import { redact } from '@vertex-harness/kit/redact';
import { markdownFilename } from '@vertex-harness/kit/markdown';
import { budgetState, describeUse } from './budget.js';

const MAX_BYTES = 2 * 1024 * 1024;
// A cut never leaves half of a character that takes two units (an emoji).
export const rawLine = (value, max) => { const text = String(value ?? '').replace(/\s+/g, ' ').trim(); return text.length > max ? `${text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '')}…` : text; };
// Text of a person, a model or a tool, outside a code span: "<" would open a tag
// or a comment that hides what follows, "[" a link or an image, and a backtick a
// code span or (three of them at the start of a quoted summary) a fence, inside
// which the text is hidden or the escapes are shown. All three are escaped.
export const oneLine = (value, max) => rawLine(value, max).replace(/[<[`]/g, '\\$&');
// Backticks would end the code span, so they are written as quotes.
export const code = (value, max = 600) => `\`${rawLine(typeof value === 'string' ? value : JSON.stringify(value ?? null), max).replaceAll('`', "'")}\``;
export const when = (iso) => { const d = new Date(iso ?? NaN); return Number.isNaN(d.getTime()) ? 'not recorded' : `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`; };
export const number = (n) => Number(n || 0).toLocaleString('en-US');
export const modelName = (model) => (model ? oneLine(model.name ?? model.model, 120) : 'default model');

/** "3.5 minutes", "40 seconds". */
export function duration(ms) {
  const value = Number(ms) || 0;
  // The unit is chosen on the rounded value, so that it never reads "60 seconds".
  const seconds = Math.round(value / 1000);
  if (seconds < 60) return `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`;
  const minutes = Math.round(value / 6000) / 10;
  return `${minutes.toLocaleString('en-US')} ${minutes === 1 ? 'minute' : 'minutes'}`;
}

/** What the steps used together: `{ms, tokens, untracked}`. */
export function totalUsage(run) {
  return (run.steps ?? []).reduce((sum, s) => ({ ms: sum.ms + (s.usage?.ms || 0), tokens: sum.tokens + (s.usage?.tokens || 0), untracked: sum.untracked + (s.usage?.untracked || 0) }), { ms: 0, tokens: 0, untracked: 0 });
}

/**
 * The pull requests a run was about: those it had to check (kept with the run
 * when it started, so a pull request added to the mission later is not in an
 * older report), and those its evidence or answers name.
 */
export function pullRequests(run) {
  const found = [];
  const add = (url) => { if (!found.includes(url) && found.length < 20) found.push(url); };
  for (const c of run.acceptanceChecks ?? []) if ((c.kind === 'github_pr' || c.head) && c.repo && c.number) add(`https://github.com/${c.repo}/pull/${c.number}`);
  const text = JSON.stringify([run.receipt, (run.steps ?? []).map((s) => [s.receipt, s.summary])]) ?? '';
  for (const match of text.matchAll(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g)) add(match[0]);
  return found;
}

function checkLines(checks) {
  return checks.map((c) => `- ${oneLine(c.label ?? c.id, 200)}: **${c.status}**${c.evidence ? `. Evidence: ${code(c.evidence)}` : ''}`);
}

function stepSection(step, index) {
  const lines = [`### ${index + 1}. ${oneLine(step.title, 160)}`, '', `- Result: **${step.status}**${step.role ? ` (role: ${step.role})` : ''}`];
  const go = step.go;
  if (go?.answer === 'go' && go.by === 'default') lines.push(`- Waited for a person: asked ${when(go.askedAt)}, no answer within ${number(go.limitMinutes)} ${go.limitMinutes === 1 ? 'minute' : 'minutes'}. Go by default, ${when(go.at)}: nobody said it (the waiting is not counted in the running time)`);
  else if (go?.answer === 'go') lines.push(`- Waited for a person: asked ${when(go.askedAt)}, Go said ${when(go.at)} (${duration(Math.max(0, Date.parse(go.at) - Date.parse(go.askedAt)) || 0)} of waiting, not counted in the running time)`);
  else if (go?.answer === 'stop') lines.push(`- Waited for a person: asked ${when(go.askedAt)}, Stop said ${when(go.at)}. Not approved: the step was not started.`);
  else if (go?.answer === 'expired') lines.push(`- Waited for a person: asked ${when(go.askedAt)}, no answer within ${number(go.limitMinutes)} ${go.limitMinutes === 1 ? 'minute' : 'minutes'}. Not approved: the step was not started.`);
  else if (go?.askedAt) lines.push(`- Waited for a person: asked ${when(go.askedAt)}. The run ended before an answer, and the step was not started.`);
  // An hour more had been given before the answer (`go.movedAt`, wait.js): the report says so, as the run does on the page.
  if (go?.answer && !Number.isNaN(Date.parse(go.movedAt ?? ''))) lines.push(`  - The limit of this wait had been moved by one hour, ${when(go.movedAt)}.`);
  const history = step.history ?? [];
  if (history.length) {
    lines.push(`- Attempts: ${history.length}`);
    for (const a of history) lines.push(`  - Attempt ${a.attempt}${a.automatic ? ' (automatic retry)' : ''}: ${modelName(a.model)}, ${a.outcome}${a.reason ? `. ${oneLine(a.reason, 500)}` : ''}`);
  } else lines.push(`- Model: ${modelName(step.ranOn ?? step.retryModel ?? step.model)}${step.attempts ? ` (${step.attempts} ${step.attempts === 1 ? 'attempt' : 'attempts'})` : ' (not started)'}`);
  if (step.modelNote) lines.push(`- Note: ${oneLine(step.modelNote, 300)}`);
  if (step.usage) lines.push(`- Time: ${duration(step.usage.ms)}. Tokens: ${step.usage.untracked && !step.usage.tokens ? 'not reported by the model' : `${number(step.usage.tokens)}${step.usage.untracked ? ` (not reported for ${step.usage.untracked} ${step.usage.untracked === 1 ? 'attempt' : 'attempts'})` : ''}`}`);
  if (step.error) lines.push(`- Error: ${oneLine(step.error, 500)}`);
  const checks = (step.receipt?.checks ?? []).filter((c) => c.kind !== 'review');
  const verdicts = [step.lastReceipt, step.receipt].flatMap((r) => (r?.checks ?? []).filter((c) => c.kind === 'review'));
  for (const v of verdicts) lines.push(`- Reviewer's verdict: **${v.evidence?.verdict ?? 'none'}**${v.evidence?.reason ? `. ${oneLine(v.evidence.reason, 500)}` : ''}`);
  if (checks.length) lines.push('', 'Checks:', '', ...checkLines(checks));
  else if (!verdicts.length && step.status !== 'pending') lines.push('- Checks: none were set for this step.');
  for (const r of step.resolutions ?? []) lines.push(`- Reconciled by hand (${r.resolution}, ${when(r.at)}): ${oneLine(r.note, 500)}`);
  if (step.summary) lines.push('', 'What the agent reported (quoted, cut when long):', '', ...oneLine(step.summary, 1500).split('\n').map((line) => `> ${line}`));
  return lines.join('\n');
}

/**
 * The whole report.
 * @param run - a run as it is stored.
 * @param mission - its mission, when it has one.
 */
export function runReport(run, mission = null, { max = MAX_BYTES } = {}) {
  const used = totalUsage(run), budget = budgetState(run.budget, run.usage), prs = pullRequests(run);
  const head = [
    `# Run report: ${oneLine(run.name, 200).replace(/^#+\s*/, '') || 'Run'}`, '',
    `- Outcome: **${run.status}**`,
    ...(run.status === 'unverified' && run.verifiedLater ? [`- Verified later: ${when(run.verifiedLater.at)} (${run.verifiedLater.why === 'issue' ? 'its pull request was merged' : 'its checks passed when run again'} after the run ended)`] : []),
    mission ? `- Mission: ${oneLine(mission.title, 200)} (${mission.kind ?? 'task'})` : `- Workflow: ${oneLine(run.name, 200)}, version ${run.version}`,
    `- Started: ${run.trigger === 'recurring' ? `by its schedule, for ${when(run.scheduledAt)}` : run.trigger === 'chain' ? `by a chain, after ${run.chainedFrom?.title ? `"${oneLine(run.chainedFrom.title, 120)}"` : 'another mission'} ${run.chainedFrom?.late ? 'was verified after its run ended' : 'ended verified'}` : run.night ? 'from the night queue' : 'by hand'}`,
    `- From ${when(run.createdAt)} to ${when(run.finishedAt)}`,
    `- Running time of the steps: ${duration(used.ms)}`,
    `- Tokens: ${number(used.tokens)}${used.untracked ? ` (the model reported none for ${used.untracked} ${used.untracked === 1 ? 'attempt' : 'attempts'}: only time was counted there)` : ''}`,
    ...(budget ? [`- Budget: ${describeUse(budget)} (${budget.percent}%)`] : []),
    `- Retries on the second model: ${(run.retries ?? []).filter((r) => !r.notRun).length || 'none'}${(run.retries ?? []).some((r) => r.notRun) ? ' (one more was not run: see Retries)' : ''}`,
    `- Pull requests: ${prs.length ? prs.join(', ') : 'none'}`,
    ...(run.error ? [`- Last message: ${oneLine(run.error, 500)}`] : []),
  ];
  const parts = [head.join('\n'), `## Steps\n\n${(run.steps ?? []).map(stepSection).join('\n\n') || 'This run has no steps.'}`];
  const whole = (run.receipt?.checks ?? []).filter((c) => String(c.id).startsWith('mission/'));
  if (whole.length) parts.push(`## Checks of the whole mission\n\n${checkLines(whole).join('\n')}`);
  if (run.retries?.length) parts.push(`## Retries\n\n${run.retries.map((r) => `- ${when(r.at)}: ${oneLine(r.message, 400)}`).join('\n')}`);
  if (prs.length) parts.push(`## Pull requests\n\n${prs.map((url) => `- ${url}`).join('\n')}`);
  // One pass over the whole text: whatever a model, a tool or a person wrote, credentials do not leave.
  let text = redact(`${parts.join('\n\n')}\n`);
  return bounded(text, max);
}

/**
 * A report of at most `max` bytes. One that is longer is cut after a whole
 * line, and a note of its own paragraph says how much is left out. Every part
 * of a report is one line (a list item with its evidence in a code span, a
 * quoted summary), so a cut between two lines is never inside a code span, a
 * quote or a character, and the blank line before the note ends the list or
 * the quote above it.
 */
export function bounded(text, max = MAX_BYTES) {
  if (Buffer.byteLength(text) <= max) return text;
  const lines = text.split('\n'), kept = [];
  let size = 0;
  for (const line of lines) { const bytes = Buffer.byteLength(line) + 1; if (size + bytes > max) break; kept.push(line); size += bytes; }
  // The note follows text, not the blank line or the heading that would have opened what is left out.
  while (kept.length && (!kept.at(-1).trim() || /^#{1,6} /.test(kept.at(-1)))) kept.pop();
  const left = lines.length - kept.length;
  return `${kept.join('\n')}${kept.length ? '\n\n' : ''}[The rest of this report is left out: it is too long for one file. ${left.toLocaleString('en-US')} more ${left === 1 ? 'line is' : 'lines are'} not shown.]\n`;
}

/** "weekly-report-run-2026-11-11.md". */
export function reportFilename(run) {
  return markdownFilename(`${run.name ?? 'run'} run`, run.finishedAt ?? run.createdAt);
}
