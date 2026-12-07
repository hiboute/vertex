/**
 * The deployment model catalog of a dsh, the same on every dsh a plugin may
 * run in.
 *
 * dsh 0.2.2 serves it as `sessionController.modelCatalog()` (Remote
 * `session/modelCatalog`). From 0.2.3 (upstream "move deployment model
 * discovery into the models remote") the session controller no longer has it
 * and `modelController.catalog()` (Remote `models/catalog`) gives the same
 * answer: `{default, routableProviders, groups, failures}`.
 *
 * `modelCatalog()` asks whichever of the two services the dsh provides.
 * Errors of the service reach the caller unchanged.
 */

/**
 * The model catalog of the dsh that provides `services`.
 * @param {{modelController?: object | null, sessionController?: object | null}} services - the
 *   dsh services a plugin got, such as `ctx.get('modelController')`; a missing one is skipped.
 * @returns {Promise<{default?: object, routableProviders?: string[], groups?: object[], failures?: object[]} | undefined>}
 *   the catalog, or undefined when neither service is there.
 * @throws {TypeError} when a service is there but serves no catalog method this file knows.
 * @throws whatever the service throws.
 */
export async function modelCatalog({ modelController, sessionController } = {}) {
  if (typeof modelController?.catalog === 'function') return modelController.catalog();
  if (typeof sessionController?.modelCatalog === 'function') return sessionController.modelCatalog();
  if (modelController == null && sessionController == null) return undefined;
  throw new TypeError('This dsh has neither modelController.catalog() nor sessionController.modelCatalog().');
}
