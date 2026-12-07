/** A project's knowledge as one Markdown file the person downloads.
 *
 * Memories grouped by kind, each with its dates and its source, then the
 * brief, then every artifact with its versions. The file travels, so the
 * project folder is left out and text that looks like a credential is removed
 * the same way a downloaded chat does it (lib/markdown.js).
 */
import { redact } from '@local/vertex-kit/redact';
import { closeFence, cutWithNote } from '@local/vertex-kit/markdown';

const MAX_BYTES = 4 * 1024 * 1024;
const KINDS = [['decision', 'Decisions'], ['constraint', 'Constraints'], ['procedure', 'Procedures'], ['lesson', 'Lessons'], ['question', 'Open questions']];
const oneLine = (value, max = 300) => { const text = String(value ?? '').replace(/\s+/g, ' ').trim(); return text.length > max ? `${text.slice(0, max - 1)}…` : text; };
const day = (value) => { const time = new Date(value ?? NaN); return Number.isNaN(time.getTime()) ? null : time.toISOString().slice(0, 10); };
// Text of a person or a model, set under a list item: a line cannot start a
// heading or leave the item. A Markdown reader also ends a line at a bare
// carriage return. A code fence the text leaves open is closed, so that it
// does not take the lines after it (the entry's own dates and source) with it.
const under = (value) => closeFence(String(value ?? '').trim()).split(/\r\n?|\n/).map((line) => `  ${line.replace(/^(\s*)#/, '$1\\#')}`).join('\n');
const sourceOf = (source) => source ? `${source.type} ${oneLine(source.value, 500)}` : 'not recorded';
const size = (bytes) => bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MiB` : `${Math.max(1, Math.ceil((bytes ?? 0) / 1024))} KiB`;

/** A file name that is safe on every system. */
export function knowledgeFilename(name, date = new Date()) {
  const slug = String(name ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
  return `${slug || 'project'}-knowledge-${day(date) ?? 'undated'}.md`;
}

/** The state of a memory in a few words. */
export function memoryState(memory) {
  const words = [memory.status === 'accepted' ? 'accepted' : 'proposed, not reviewed yet'];
  if (memory.pinned) words.push('pinned');
  if (memory.stale) words.push(`possibly out of date (${(memory.staleReasons ?? []).join('; ') || 'needs rechecking'})`);
  return words.join(', ');
}

function memoryItem(memory) {
  const dates = [`recorded ${day(memory.createdAt) ?? 'on an unknown date'}`, memory.verifiedAt ? `confirmed ${day(memory.verifiedAt)}` : 'never confirmed'];
  if (memory.updatedAt && day(memory.updatedAt) !== day(memory.createdAt)) dates.push(`changed ${day(memory.updatedAt)}`);
  if (memory.expiresAt) dates.push(`recheck after ${day(memory.expiresAt)}`);
  return [`- **${oneLine(memory.title, 200)}** (${memoryState(memory)})`, under(memory.text), `  Dates: ${dates.join(', ')}.`, `  Source: ${sourceOf(memory.source)}`].join('\n');
}

function artifactItem(artifact) {
  const lines = [`- **${oneLine(artifact.title, 200)}** (${oneLine(artifact.kind, 50) || 'file'}, ${artifact.versions.length} version${artifact.versions.length === 1 ? '' : 's'})`];
  if (artifact.description) lines.push(under(artifact.description));
  lines.push(`  Source: ${sourceOf(artifact.source)}`);
  for (const version of [...artifact.versions].reverse().slice(0, 20)) {
    lines.push(`  - v${version.number}: \`${oneLine(version.filename, 200).replaceAll('`', "'")}\`, ${size(version.size)}, ${day(version.createdAt) ?? 'no date'}, SHA-256 ${String(version.sha256).slice(0, 12)}${version.available === false ? ' (details only, the file is not stored here)' : ''}`);
  }
  if (artifact.versions.length > 20) lines.push(`  - and ${artifact.versions.length - 20} older versions`);
  return lines.join('\n');
}

/**
 * @param state - what the store's `state(projectId)` returns: `{project, memories, artifacts, brief}`.
 */
export function knowledgeMarkdown({project, memories = [], artifacts = [], brief = null}, {now = new Date(), max = MAX_BYTES} = {}) {
  const out = [`# ${oneLine(project.name, 200).replace(/^#+\s*/, '')}: project knowledge`, '',
    `- Exported: ${now.toISOString().slice(0, 16).replace('T', ' ')} UTC`,
    `- Memories: ${memories.length}`, `- Artifacts: ${artifacts.length}`,
    `- A memory is asked about again after: ${project.staleAfterDays > 0 ? `${project.staleAfterDays} days without being confirmed` : 'never'}`,
    '', '## Memories', ''];
  if (!memories.length) out.push('No memory recorded.', '');
  for (const [kind, title] of KINDS) {
    const group = memories.filter((memory) => memory.kind === kind).sort((a, b) => Number(b.pinned) - Number(a.pinned) || String(b.updatedAt).localeCompare(String(a.updatedAt)));
    if (group.length) out.push(`### ${title}`, '', group.map(memoryItem).join('\n\n'), '');
  }
  out.push('## Brief', '');
  // The brief has its own headings: they go one level down, under this one.
  out.push(brief?.markdown ? closeFence(brief.markdown.replace(/^# .*\n+/, '').replace(/^## /gm, '### ')) : 'No brief yet.', '');
  out.push('## Artifacts', '');
  out.push(artifacts.length ? [...artifacts].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).map(artifactItem).join('\n\n') : 'No artifact captured.', '');
  // A fence under a list item starts two columns in, so it is looked for a little further in.
  return cutWithNote(redact(out.join('\n')), max, '[The rest is left out: it is too long for one file.]', 5);
}
