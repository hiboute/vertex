/**
 * Preloaded (`--import`) by scripts/test.mjs when VERTEX_TEST_MODULES names a
 * node_modules folder other than this repository's own, as `npm run test:next`
 * does: a bare import (`@deepseek-ai/dsh-tools`, `react`) made by a file
 * outside that folder resolves from that folder first. DeepSeek imports must
 * resolve inside the candidate tree: no fallback to the pinned installation.
 * Other dependencies retain their usual fallback. Files inside the candidate
 * resolve from their own parent, and so do the files of Node itself
 * (npm, which verify-packages starts, has its own dependencies there). Covers `import` and `require` (module.registerHooks, Node >= 22.15).
 */
import { createRequire, isBuiltin, registerHooks } from 'node:module';
import { realpathSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const modules = process.env.VERTEX_TEST_MODULES;
if (modules) {
  let real = modules;
  real = realpathSync(modules);
  const inside = pathToFileURL(real + sep).href;
  const node = pathToFileURL(join(dirname(realpathSync(process.execPath)), '..') + sep).href;
  const parentURL = pathToFileURL(join(real, '..', 'package.json')).href;
  const fromModules = createRequire(join(real, '..', 'package.json'));
  const bare = (specifier) => !isBuiltin(specifier) && !/^(?:[./#]|[a-zA-Z][a-zA-Z\d+.-]*:)/.test(specifier);
  const deepseek = (specifier) => specifier.startsWith('@deepseek-ai/');
  const insideCandidate = (result, specifier) => {
    if (!result.url?.startsWith('file:') || !realpathSync(fileURLToPath(result.url)).startsWith(real + sep)) {
      throw new Error(`Qualification dependency ${specifier} resolved outside the candidate tree: ${result.url}`);
    }
    return result;
  };
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (!bare(specifier) || !context.parentURL || context.parentURL.startsWith(node)) return nextResolve(specifier, context);
      if (context.parentURL === parentURL || context.parentURL.startsWith(inside)) {
        const result = nextResolve(specifier, context);
        return deepseek(specifier) ? insideCandidate(result, specifier) : result;
      }
      // nextResolve may write into the context it is given: each call gets its own copy.
      const own = { ...context };
      try {
        // require() resolves from the parent module, not from parentURL.
        const result = context.conditions?.includes('require')
          ? { url: pathToFileURL(fromModules.resolve(specifier)).href, shortCircuit: true }
          : nextResolve(specifier, { ...own, parentURL });
        return deepseek(specifier) ? insideCandidate(result, specifier) : result;
      } catch (error) {
        if (deepseek(specifier)) throw error;
        return nextResolve(specifier, { ...own });
      }
    },
  });
}
