/**
 * Preloaded (`--import`) by scripts/test.mjs when VERTEX_TEST_MODULES names a
 * node_modules folder other than this repository's own, as `npm run test:next`
 * does: a bare import (`@deepseek-ai/dsh-tools`, `react`) made by a file
 * outside that folder resolves from that folder first, and from the usual
 * place only when it is not there. So the bundles of this repository, loaded by
 * the dsh under test or by a test, get that dsh's packages and never the ones
 * of the repository's own node_modules. Files inside the folder resolve as
 * usual, and so do the files of the Node installation that runs the process
 * (npm, which verify-packages starts, has its own dependencies there). Covers `import` and `require` (module.registerHooks, Node >= 22.15).
 */
import { createRequire, isBuiltin, registerHooks } from 'node:module';
import { realpathSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const modules = process.env.VERTEX_TEST_MODULES;
if (modules) {
  let real = modules;
  try { real = realpathSync(modules); } catch { /* not installed yet: nothing resolves from it */ }
  const inside = pathToFileURL(real + sep).href;
  const node = pathToFileURL(join(dirname(realpathSync(process.execPath)), '..') + sep).href;
  const parentURL = pathToFileURL(join(real, '..', 'package.json')).href;
  const fromModules = createRequire(join(real, '..', 'package.json'));
  const bare = (specifier) => !isBuiltin(specifier) && !/^(?:[./#]|[a-zA-Z][a-zA-Z\d+.-]*:)/.test(specifier);
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (!bare(specifier) || !context.parentURL || context.parentURL.startsWith(inside) || context.parentURL.startsWith(node)) return nextResolve(specifier, context);
      // nextResolve may write into the context it is given: each call gets its own copy.
      const own = { ...context };
      try {
        // require() resolves from the parent module, not from parentURL.
        if (context.conditions?.includes('require')) return { url: pathToFileURL(fromModules.resolve(specifier)).href, shortCircuit: true };
        return nextResolve(specifier, { ...own, parentURL });
      } catch { return nextResolve(specifier, { ...own }); }
    },
  });
}
