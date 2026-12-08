/**
 * kit/runners.js: the checks of where a command runs, shared by the bundles that
 * name a runner (environments) and the one that runs on it (runtime-tools), both
 * of the runners plugin (hiboute/vertex-plugins plugins/runners).
 * Plain checks that keep nothing: the running itself, and the hub of the Macs
 * that poll for work, are the `vertexRuntime` service of runtime-tools.
 *
 *   checkSsh(input)      { host, user, root, port, identityFile } of an SSH runner, else throws
 *   checkDevice(input)   { id, name, root } of a Vertex for Mac runner, else throws
 *   oneRowPerMac(rows)   the devices a picker shows, one row per Mac
 */
import { isAbsolute } from 'node:path';

const ID = /^[a-zA-Z0-9_-]{1,100}$/;
const text = (value, key, max) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f]/.test(value)) throw new Error(`${key} must be nonempty text of at most ${max} characters.`);
  return value.trim();
};

/** Validate the SSH part of an environment or runner. */
export function checkSsh(input) {
  if (!input || typeof input !== 'object') throw new Error('SSH settings are required.');
  const { host, user, root } = input;
  if (typeof host !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9.:-]{0,252}$/.test(host)) throw new Error('SSH host must be a hostname or IP address.');
  if (typeof user !== 'string' || !/^[a-zA-Z_][a-zA-Z0-9_.-]{0,63}$/.test(user)) throw new Error('SSH user must be a login name.');
  if (typeof root !== 'string' || !root.startsWith('/') || root === '/' || root.length > 1024 || /[\x00-\x1f]/.test(root)) throw new Error('SSH workspace must be an absolute directory other than /.');
  const port = input.port ?? 22;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('SSH port must be between 1 and 65535.');
  const identityFile = input.identityFile || '';
  if (typeof identityFile !== 'string' || identityFile.length > 1024 || /[\x00-\x1f]/.test(identityFile) || (identityFile && !isAbsolute(identityFile))) throw new Error('SSH identity file must be an absolute server path; never paste a key.');
  return { host, user, root, port, identityFile };
}

/**
 * One row per Mac, for the pickers. Every copy of Vertex on a Mac (the app, a CI or screenshot host,
 * a debug build, the app again after Reset runner id) polls under an id of its own, all with the
 * Mac's name: the menu showed "Mac mini" three times. Rows with the same `machine` (hardware hash)
 * are one Mac: the online one, then the release app (`primary`), then the one seen last. A row
 * without one (an app from before it was sent) goes when another row of the same name is online
 * or was seen later, unless it is online itself: two online Macs with one name both stay.
 * Order is kept.
 */
export function oneRowPerMac(rows) {
  const seen = (d) => Date.parse(d.lastSeen ?? '') || 0;
  const better = (a, b) => (a.online === true) !== (b.online === true) ? a.online === true
    : (a.primary === true) !== (b.primary === true) ? a.primary === true
      : seen(a) !== seen(b) ? seen(a) > seen(b) : rows.indexOf(a) < rows.indexOf(b);
  const best = new Map();
  for (const d of rows) if (d.machine && (!best.has(d.machine) || better(d, best.get(d.machine)))) best.set(d.machine, d);
  const kept = rows.filter((d) => !d.machine || best.get(d.machine) === d);
  return kept.filter((d) => d.machine || d.online === true || !kept.some((o) => o !== d && o.name === d.name && better(o, d)));
}

/** Validate the device part of an environment or runner. */
export function checkDevice(input) {
  if (!input || typeof input !== 'object') throw new Error('Device settings are required.');
  const id = input.id;
  if (typeof id !== 'string' || !ID.test(id)) throw new Error('Device id must be 1–100 letters, digits, - or _.');
  const name = text(input.name ?? 'Mac', 'Device name', 80);
  const root = input.root;
  if (typeof root !== 'string' || !root.startsWith('/') || root === '/' || root.length > 1024 || /[\x00-\x1f]/.test(root)) throw new Error('Device workspace must be an absolute folder other than /.');
  return { id, name, root };
}
