/**
 * The tool list of a dsh tool registry (`ctx.tools`, or an Agent's
 * `agent.ctx.tools`), the same on every dsh a plugin may run in.
 *
 * dsh up to 0.2.3-alpha.1 lists the model-facing schemas with
 * `tools.schemas(scope)`. From 0.2.3-alpha.2 (upgrade guide
 * `v0.2.3-alpha.2/tool-registry-roots`) `schemas()` is gone and
 * `tools.getAll(scope)` lists the entries of the root registry the scope
 * selects: every registered tool under the native root, only `run_code` under
 * a PTC root. Both apply the scope's shadowing and restrictions.
 *
 * `toolSchemas()` asks whichever of the two the registry has and returns plain
 * `{name, description, parameters}` objects, never the definitions themselves
 * (no `execute`). Errors of the registry (no root selected, a composition
 * error) reach the caller unchanged.
 */

/**
 * Whether `tools` can list its tools on this dsh.
 * @param {object | null | undefined} tools - a tool registry, such as `ctx.tools`.
 * @returns {boolean}
 */
export function canListTools(tools) {
  return typeof tools?.getAll === 'function' || typeof tools?.schemas === 'function';
}

/**
 * The tools `tools` offers to a scope.
 * @param {object | null | undefined} tools - a tool registry, such as `ctx.tools`; a missing one lists nothing.
 * @param {object} [scope] - the viewing scope (an Agent); omitted reads the unscoped view.
 * @returns {{name: string, description: string, parameters?: object}[]} one entry per tool.
 * @throws {TypeError} when `tools` has neither `getAll()` nor `schemas()`.
 * @throws whatever the registry throws, such as `TOOL_REGISTRY_UNAVAILABLE` without a root.
 */
export function toolSchemas(tools, scope) {
  if (tools == null) return [];
  let list;
  if (typeof tools.getAll === 'function') list = scope === undefined ? tools.getAll() : tools.getAll(scope);
  else if (typeof tools.schemas === 'function') list = scope === undefined ? tools.schemas() : tools.schemas(scope);
  else throw new TypeError('This tool registry has neither getAll() nor schemas().');
  const out = [];
  for (const entry of list ?? []) {
    if (typeof entry?.name !== 'string') continue;
    out.push({
      name: entry.name,
      description: typeof entry.description === 'string' ? entry.description : '',
      ...(entry.parameters !== undefined ? { parameters: entry.parameters } : {}),
    });
  }
  return out;
}

/**
 * The names of the tools `tools` offers to a scope.
 * @param {object | null | undefined} tools - as in {@link toolSchemas}.
 * @param {object} [scope] - as in {@link toolSchemas}.
 * @returns {string[]}
 * @throws as {@link toolSchemas}.
 */
export function toolNames(tools, scope) {
  return toolSchemas(tools, scope).map((tool) => tool.name);
}
