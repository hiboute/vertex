/**
 * Two runs of the same mission side by side: how each ended, the time and the
 * tokens it used, the model of each step, each check, the pull requests, and
 * what differs between the two in plain sentences.
 *
 * `compareRuns` gives plain values the page shows as a table.
 * `comparisonMarkdown` gives the same thing as a file. As in a run report
 * (`report.js`), text a person, a model or a tool wrote is data: it is cut,
 * escaped, and the whole file goes through the credential redaction.
 */
import { redact } from '@vertex-harness/kit/redact';
import { markdownFilename } from '@vertex-harness/kit/markdown';
import { duration, totalUsage, pullRequests, bounded, oneLine, when, number } from './report.js';

const ENDED = ['verified', 'unverified', 'failed', 'cancelled'];
const short = (id) => String(id ?? '').slice(0, 8);
const rawModel = (model) => (model ? String(model.name ?? model.model ?? 'default model').slice(0, 120) : 'default model');
/** The model the last attempt of a step ran on. */
export function stepModel(step) {
  const last = step.history?.at(-1);
  return rawModel(last ? last.model : step.ranOn ?? step.retryModel ?? step.model);
}
const tokensText = (usage) => (usage?.untracked && !usage.tokens ? 'not reported' : number(usage?.tokens));
const started = (run) => (run.trigger === 'recurring' ? 'by its schedule' : run.trigger === 'chain' ? 'by a chain' : run.night ? 'from the night queue' : 'by hand');

function stepSide(step) {
  if (!step) return null;
  return { status: step.status, role: step.role ?? null, model: step.attempts ? stepModel(step) : null, attempts: step.attempts ?? 0, ms: step.usage?.ms ?? 0, tokens: step.usage?.tokens ?? 0, untracked: step.usage?.untracked ?? 0, time: step.usage ? duration(step.usage.ms) : null, tokensText: step.usage ? tokensText(step.usage) : null, error: step.error ? String(step.error).slice(0, 300) : null };
}
// The checks of a run: its final receipt, or those of its steps while it has none.
function runChecks(run) {
  const rows = run.receipt?.checks ?? (run.steps ?? []).flatMap((s) => (s.receipt?.checks ?? []).map((c) => ({ ...c, id: `${s.id}/${c.id}` })));
  return rows.map((c) => ({ id: String(c.id), label: String(c.label ?? c.id).slice(0, 200), status: c.status }));
}
function summary(run) {
  const used = totalUsage(run), checks = runChecks(run), ended = ENDED.includes(run.status);
  const elapsedMs = run.finishedAt ? Math.max(0, Date.parse(run.finishedAt) - Date.parse(run.createdAt)) : null;
  return { id: run.id, short: short(run.id), status: run.status, ended, version: run.version, started: started(run), createdAt: run.createdAt ?? null, finishedAt: run.finishedAt ?? null, elapsedMs, ms: used.ms, tokens: used.tokens, untracked: used.untracked, attempts: (run.steps ?? []).reduce((n, s) => n + (s.attempts ?? 0), 0), retries: (run.retries ?? []).filter((r) => !r.notRun).length, checksPassed: checks.filter((c) => c.status === 'passed').length, checksTotal: checks.length, error: run.error ? String(run.error).slice(0, 300) : null };
}
// "2 minutes more" is said when the gap is worth a sentence: over a tenth, and over five seconds.
const gap = (a, b, floor) => Math.abs(a - b) > floor && Math.abs(a - b) > 0.1 * Math.max(a, b);

/**
 * Compares two runs.
 * @param a - the first run ("run A"), as it is stored.
 * @param b - the second run ("run B").
 * @returns `{name, runs: [A, B], rows, steps, checks, pullRequests, differences}`.
 *   `rows`, `steps` and `checks` each say whether the two sides differ;
 *   `differences` says it in sentences, empty when nothing differs.
 */
export function compareRuns(a, b) {
  const A = summary(a), B = summary(b), differences = [];
  const row = (key, label, left, right, differs = left !== right) => ({ key, label, a: left, b: right, differs });
  const rows = [
    row('status', 'Status', A.status, B.status),
    row('version', 'Version of the definition', String(A.version), String(B.version)),
    row('started', 'Started', A.started, B.started),
    row('createdAt', 'From', when(A.createdAt), when(B.createdAt), false),
    row('finishedAt', 'To', A.finishedAt ? when(A.finishedAt) : 'not finished', B.finishedAt ? when(B.finishedAt) : 'not finished', false),
    row('elapsed', 'From start to end', A.elapsedMs === null ? 'not finished' : duration(A.elapsedMs), B.elapsedMs === null ? 'not finished' : duration(B.elapsedMs), A.elapsedMs === null || B.elapsedMs === null ? A.elapsedMs !== B.elapsedMs : gap(A.elapsedMs, B.elapsedMs, 5000)),
    row('time', 'Running time of the steps', duration(A.ms), duration(B.ms), gap(A.ms, B.ms, 5000)),
    row('tokens', 'Tokens', `${number(A.tokens)}${A.untracked ? ' (not all reported)' : ''}`, `${number(B.tokens)}${B.untracked ? ' (not all reported)' : ''}`, gap(A.tokens, B.tokens, 0)),
    row('attempts', 'Attempts of all steps', String(A.attempts), String(B.attempts)),
    row('retries', 'Retries on the second model', String(A.retries), String(B.retries)),
    row('checks', 'Checks passed', `${A.checksPassed} of ${A.checksTotal}`, `${B.checksPassed} of ${B.checksTotal}`),
  ];
  if (A.status !== B.status) differences.push(`Run A ${A.ended ? 'ended' : 'is'} ${A.status}, run B ${B.ended ? 'ended' : 'is'} ${B.status}.`);
  if (A.version !== B.version) differences.push(`The definition changed between the two runs: version ${A.version} for run A, version ${B.version} for run B.`);
  if (rows.find((r) => r.key === 'time').differs) differences.push(`Run ${A.ms > B.ms ? 'A' : 'B'} ran ${duration(Math.abs(A.ms - B.ms))} longer (${duration(A.ms)} for A, ${duration(B.ms)} for B).`);
  if (rows.find((r) => r.key === 'tokens').differs) differences.push(`Run ${A.tokens > B.tokens ? 'A' : 'B'} used ${number(Math.abs(A.tokens - B.tokens))} more tokens (${number(A.tokens)} for A, ${number(B.tokens)} for B).`);
  if (A.retries !== B.retries) differences.push(`Retries on the second model: ${A.retries} in run A, ${B.retries} in run B.`);

  // Steps are matched by their id, in the order of run A, then those only run B has.
  const ids = [...new Set([...(a.steps ?? []), ...(b.steps ?? [])].map((s) => s.id))];
  const steps = ids.map((id) => {
    const left = (a.steps ?? []).find((s) => s.id === id), right = (b.steps ?? []).find((s) => s.id === id);
    const title = String((left ?? right).title ?? id).slice(0, 160), sideA = stepSide(left), sideB = stepSide(right), differs = [];
    if (!sideA || !sideB) { differs.push('presence'); differences.push(`Step "${title}" is only in run ${sideA ? 'A' : 'B'}.`); }
    else {
      if (sideA.status !== sideB.status) { differs.push('status'); differences.push(`Step "${title}": ${sideA.status} in run A, ${sideB.status} in run B.`); }
      if (sideA.model && sideB.model && sideA.model !== sideB.model) { differs.push('model'); differences.push(`Step "${title}" ran on ${sideA.model} in run A and on ${sideB.model} in run B.`); }
      if (sideA.attempts !== sideB.attempts) { differs.push('attempts'); differences.push(`Step "${title}" took ${sideA.attempts} ${sideA.attempts === 1 ? 'attempt' : 'attempts'} in run A and ${sideB.attempts} in run B.`); }
      if (gap(sideA.ms, sideB.ms, 5000)) differs.push('time');
      if (gap(sideA.tokens, sideB.tokens, 0)) differs.push('tokens');
    }
    return { id, title, a: sideA, b: sideB, differs };
  });

  const checksA = runChecks(a), checksB = runChecks(b);
  const checks = [...new Set([...checksA, ...checksB].map((c) => c.id))].map((id) => {
    const left = checksA.find((c) => c.id === id), right = checksB.find((c) => c.id === id), label = (left ?? right).label;
    const differs = (left?.status ?? null) !== (right?.status ?? null);
    if (differs) differences.push(`Check "${label}": ${left ? left.status : 'not there'} in run A, ${right ? right.status : 'not there'} in run B.`);
    return { id, label, a: left?.status ?? null, b: right?.status ?? null, differs };
  });

  const prsA = pullRequests(a), prsB = pullRequests(b);
  const prs = { a: prsA, b: prsB, both: prsA.filter((u) => prsB.includes(u)), onlyA: prsA.filter((u) => !prsB.includes(u)), onlyB: prsB.filter((u) => !prsA.includes(u)) };
  if (prs.onlyA.length) differences.push(`Only run A is about ${prs.onlyA.join(', ')}.`);
  if (prs.onlyB.length) differences.push(`Only run B is about ${prs.onlyB.join(', ')}.`);

  return { name: String(a.name ?? b.name ?? 'Run').slice(0, 200), runs: [A, B], rows, steps, checks, pullRequests: prs, differences: differences.slice(0, 200) };
}

// A table cell: one line, nothing that opens Markdown, and no bar that would end the cell.
const cell = (value, max = 200) => oneLine(value ?? '', max).replace(/\|/g, '\\|') || ' ';
const mark = (differs) => (differs ? 'differs' : 'same');
function stepCell(side) {
  if (!side) return 'not in this run';
  if (!side.attempts) return cell(`${side.status} (not started)`);
  return cell(`${side.status}, ${side.model}, ${side.attempts} ${side.attempts === 1 ? 'attempt' : 'attempts'}, ${side.time ?? 'time not recorded'}, tokens: ${side.tokensText ?? 'not recorded'}`, 400);
}

/**
 * The comparison as Markdown.
 * @param comparison - what `compareRuns` returned.
 * @param mission - the mission of both runs, when they have one.
 */
export function comparisonMarkdown(comparison, mission = null, { max } = {}) {
  const [A, B] = comparison.runs;
  const parts = [[
    `# Comparison of two runs: ${oneLine(comparison.name, 200).replace(/^#+\s*/, '') || 'Run'}`, '',
    mission ? `- Mission: ${oneLine(mission.title, 200)} (${mission.kind ?? 'task'})` : `- Workflow: ${oneLine(comparison.name, 200)}`,
    `- Run A: started ${when(A.createdAt)}, ${A.status} (${A.short})`,
    `- Run B: started ${when(B.createdAt)}, ${B.status} (${B.short})`,
  ].join('\n')];
  parts.push(`## What differs\n\n${comparison.differences.length ? comparison.differences.map((d) => `- ${oneLine(d, 600)}`).join('\n') : 'Nothing differs between these two runs in status, models, attempts, checks or pull requests.'}`);
  parts.push(`## Side by side\n\n| | Run A | Run B | |\n|---|---|---|---|\n${comparison.rows.map((r) => `| ${cell(r.label)} | ${cell(r.a)} | ${cell(r.b)} | ${mark(r.differs)} |`).join('\n')}`);
  parts.push(`## Steps\n\n${comparison.steps.length ? `| Step | Run A | Run B | |\n|---|---|---|---|\n${comparison.steps.map((s) => `| ${cell(s.title, 160)} | ${stepCell(s.a)} | ${stepCell(s.b)} | ${s.differs.length ? `differs: ${s.differs.join(', ')}` : 'same'} |`).join('\n')}` : 'These runs have no steps.'}`);
  parts.push(`## Checks\n\n${comparison.checks.length ? `| Check | Run A | Run B | |\n|---|---|---|---|\n${comparison.checks.map((c) => `| ${cell(c.label)} | ${c.a ?? 'not there'} | ${c.b ?? 'not there'} | ${mark(c.differs)} |`).join('\n')}` : 'Neither run has a check.'}`);
  const prs = comparison.pullRequests, list = (title, urls) => (urls.length ? [`${title}:`, '', ...urls.map((u) => `- ${u}`), ''] : []);
  parts.push(`## Pull requests\n\n${prs.a.length || prs.b.length ? [...list('In both runs', prs.both), ...list('Only in run A', prs.onlyA), ...list('Only in run B', prs.onlyB)].join('\n').trimEnd() : 'Neither run is about a pull request.'}`);
  const messages = [A, B].map((r, i) => (r.error ? `- Run ${i ? 'B' : 'A'}: ${oneLine(r.error, 500)}` : null)).filter(Boolean);
  if (messages.length) parts.push(`## Last messages\n\n${messages.join('\n')}`);
  return bounded(redact(`${parts.join('\n\n')}\n`), max);
}

/** "weekly-report-comparison-2026-11-11.md", dated by the later of the two runs. */
export function comparisonFilename(a, b) {
  const dates = [a, b].map((r) => r.finishedAt ?? r.createdAt).filter(Boolean).sort();
  return markdownFilename(`${a.name ?? b.name ?? 'run'} comparison`, dates.at(-1));
}
