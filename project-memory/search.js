/** Project knowledge in the Cmd+K search: memories and artifact names.
 *
 * It reads the one store of the signed-in person, so only that person's
 * projects can be found. Every step is bounded: the query, the text scanned
 * and the rows returned. A snippet is parts of plain text (the same shape as
 * the chat search), which the page writes with textContent.
 */
import { findTerms, searchTerms, snippet } from '@local/vertex-kit/search';

export const KNOWLEDGE_SEARCH = Object.freeze({
  maxResults: 12,
  maxBytes: 4 * 1024 * 1024, // text scanned by one search
  snippetRadius: 60,
});

const newest = (a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? ''));

/**
 * @param query - what the person typed (2 to 100 characters, as the chat search).
 * @param projects - [{id, name}]; an entry of an unknown project is skipped.
 * @returns `{results, truncated}`; a result says which project and entry to open.
 */
export function searchKnowledge({query, projects = [], memories = [], artifacts = [], limits = KNOWLEDGE_SEARCH}) {
  const terms = searchTerms(query);
  const names = new Map(projects.map((project) => [project.id, project.name]));
  const found = [];
  let scanned = 0, truncated = false;
  const look = (kind, entry, body, extra) => {
    if (!names.has(entry.projectId)) return;
    const title = String(entry.title ?? '');
    if (scanned + title.length + body.length > limits.maxBytes) { truncated = true; return; }
    scanned += title.length + body.length;
    // The words may be spread over the name and the text.
    const hay = body ? `${title}: ${body}` : title;
    const ranges = findTerms(hay, terms);
    if (!ranges) return;
    const inTitle = findTerms(title, terms);
    found.push({kind, projectId: entry.projectId, project: names.get(entry.projectId), id: entry.id, title, inTitle: Boolean(inTitle),
      parts: inTitle ? [] : snippet(hay, ranges, limits.snippetRadius), date: entry.updatedAt ?? null, ...extra});
  };
  for (const memory of [...memories].sort(newest)) look('memory', memory, String(memory.text ?? ''), {memoryKind: memory.kind, status: memory.status});
  for (const artifact of [...artifacts].sort(newest)) look('artifact', artifact, (artifact.filenames ?? []).join(', '), {});
  // A match in the name comes first, then the most recent.
  found.sort((a, b) => Number(b.inTitle) - Number(a.inTitle) || String(b.date ?? '').localeCompare(String(a.date ?? '')));
  if (found.length > limits.maxResults) truncated = true;
  return {results: found.slice(0, limits.maxResults), truncated};
}
