// Evaluations live in the kit (kit/evaluation.js), the one source the core and
// the plugins share. This path stays for the plugins that still import
// `vertex-core/compute-queue/evaluation.js`: here a replayed request is marked
// as background work, which the kit leaves to its caller (`mark`), because the
// mark is kept by this process's scheduler client.
import { runCase as replay } from '@local/vertex-kit/evaluation';
import { markBackgroundRequest } from './scheduler-client.js';
export { checks, assess, fixture, fixtureFromSession, candidate } from '@local/vertex-kit/evaluation';
export const runCase = (input) => replay({ mark: markBackgroundRequest, ...input });
