// Sandboxed Mac sessions: the session's commands run in a Docker container of their own on the
// Mac, which sees only the session's folder (mounted at the same path, so paths read the same
// inside and out). Files are read and written by Vertex for Mac directly in that folder, as for
// any Mac session; only commands are wrapped here, so the Mac app needs nothing new.
//
// A runner of a sandboxed Mac session carries `sandbox: { container }`. startOperation passes
// each `exec` through `sandboxCommand`, which runs the command with `docker exec` in that
// container (started again if the Mac restarted). A cancel of the job reaches the command inside
// the container: the wrapper traps the Mac runner's SIGTERM and kills the command's process group
// there, since killing the docker client alone leaves it running.

const quote = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`;

export const CONTAINER_PREFIX = 'vertex-sbx-';
export const DEFAULT_IMAGE = 'node:22-bookworm';
const KEY = /^[a-z0-9]{6,40}$/;
const IMAGE = /^[a-z0-9][a-z0-9._/:@-]{0,254}$/i;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

/** The container of a sandbox key. */
export function containerName(key) {
  if (typeof key !== 'string' || !KEY.test(key)) throw new Error('Invalid sandbox key.');
  return `${CONTAINER_PREFIX}${key}`;
}

/** The image sandboxed Mac sessions run in: VERTEX_SANDBOX_IMAGE, else node:22-bookworm. */
export function sandboxImage(env = process.env) {
  const given = String(env.VERTEX_SANDBOX_IMAGE ?? '').trim();
  return given && IMAGE.test(given) ? given : DEFAULT_IMAGE;
}

const checkContainer = (container) => {
  if (typeof container !== 'string' || !container.startsWith(CONTAINER_PREFIX)) throw new Error('Invalid sandbox container.');
  containerName(container.slice(CONTAINER_PREFIX.length));
  return container;
};

/**
 * Lines that find docker and, when it does not answer, start it on the Mac (Docker Desktop,
 * OrbStack or Colima, whichever is there) and wait for it: the person may not be at that Mac.
 * The Mac runner's PATH can miss where these put their CLI, so those folders are added.
 */
export const DOCKER_WAIT_S = 180;
export const dockerUp = [
  'PATH="$PATH:/usr/local/bin:/opt/homebrew/bin:$HOME/.docker/bin:$HOME/.orbstack/bin:/Applications/Docker.app/Contents/Resources/bin"',
  `command -v docker >/dev/null 2>&1 || { echo 'Docker is not installed on this Mac: install Docker Desktop (or OrbStack) on it to run sandboxed sessions there.' >&2; exit 127; }`,
  'if ! docker info >/dev/null 2>&1; then',
  '  started=',
  '  for app in Docker OrbStack; do open -g -j -a "$app" >/dev/null 2>&1 && { started=$app; break; }; done',
  '  if [ -z "$started" ] && command -v colima >/dev/null 2>&1; then colima start >/dev/null 2>&1 && started=Colima; fi',
  `  [ -n "$started" ] || { echo 'Docker does not answer on this Mac, and Vertex found no Docker Desktop, OrbStack or Colima there to start.' >&2; exit 125; }`,
  '  waited=0',
  '  until docker info >/dev/null 2>&1; do',
  `    [ "$waited" -ge ${DOCKER_WAIT_S} ] && { echo "Vertex started $started on this Mac, but Docker still does not answer after ${DOCKER_WAIT_S / 60} minutes. It may be waiting for someone at that Mac (a first-run or update screen): check $started there." >&2; exit 125; }`,
  '    sleep 3; waited=$((waited + 3))',
  '  done',
  'fi',
].join('\n');

/** Makes sure the container runs: `docker start` once if it stopped (the Mac restarted). */
const ensureRunning = (c) => `[ "$(docker inspect -f '{{.State.Running}}' ${c} 2>/dev/null)" = true ] || docker start ${c} >/dev/null 2>&1 || { echo 'This session runs in a sandbox container that no longer exists on this Mac (it is deleted when the session is archived). Start a new sandboxed session.' >&2; exit 125; }`;

/**
 * The bash script, run on the Mac, that runs `command` inside the sandbox container in the
 * current folder, with the variables named in `envNames` (their values come from the Mac
 * runner's environment for the command, as for any Mac job).
 */
export function sandboxCommand({ container, command, envNames = [], id }) {
  const c = quote(checkContainer(container));
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(id)) throw new Error('Invalid job id.');
  const pidFile = `/tmp/.vertex-job-${id}`;
  const names = envNames.filter((n) => ENV_NAME.test(n) && n !== 'VERTEX_SANDBOX_COMMAND');
  const inner = `echo $$ > ${pidFile}; exec bash -c "$VERTEX_SANDBOX_COMMAND"`;
  return [
    'set -u',
    dockerUp,
    ensureRunning(c),
    `export VERTEX_SANDBOX_COMMAND=${quote(command)}`,
    // A trap runs only between commands: the docker client runs in the background and is waited for.
    `stop () { docker exec ${c} sh -c 'p=$(cat ${pidFile} 2>/dev/null) && kill -TERM -"$p" 2>/dev/null; sleep 2; kill -KILL -"$p" 2>/dev/null; rm -f ${pidFile}' >/dev/null 2>&1; kill -TERM "$client" 2>/dev/null; exit 143; }`,
    'trap stop TERM INT HUP',
    `docker exec -w "$PWD" -e VERTEX_SANDBOX_COMMAND ${names.map((n) => `-e ${n}`).join(' ')} ${c} setsid -w bash -c ${quote(`${inner}`)} </dev/null &`,
    'client=$!',
    'wait "$client"; code=$?',
    `docker exec ${c} rm -f ${pidFile} >/dev/null 2>&1`,
    'exit "$code"',
  ].join('\n');
}

/**
 * The script that makes the sandbox container on the Mac, the folder `root` mounted at the same
 * path. It pulls the image when missing, and keeps the container across Mac restarts until
 * `removeScript` deletes it.
 */
export function createScript({ container, root, image = DEFAULT_IMAGE, key }) {
  const c = quote(checkContainer(container));
  if (!IMAGE.test(image)) throw new Error('Invalid sandbox image.');
  if (typeof root !== 'string' || !root.startsWith('/') || root === '/' || /[\n\0]/.test(root)) throw new Error('Invalid sandbox folder.');
  return [
    'set -eu',
    // A container made again after an unarchive mounts the session's folder: it must still be there.
    `[ -d ${quote(root)} ] || { echo ${quote(`The folder ${root} is no longer on this Mac.`)} >&2; exit 2; }`,
    dockerUp,
    `docker image inspect ${quote(image)} >/dev/null 2>&1 || docker pull -q ${quote(image)} >/dev/null`,
    `docker rm -f ${c} >/dev/null 2>&1 || true`,
    `docker run -d --name ${c} --label vertex.sandbox=${quote(key)} --init --restart no --memory 4g --cpus 2 --pids-limit 2048 --security-opt no-new-privileges -v ${quote(`${root}:${root}`)} -w ${quote(root)} ${quote(image)} sleep infinity >/dev/null`,
    `docker exec ${c} bash -lc 'command -v git >/dev/null && echo ready'`,
  ].join('\n');
}

/** The script that deletes the sandbox container (the folder on the Mac is left as it is). */
export function removeScript({ container }) {
  const c = quote(checkContainer(container));
  return [
    // No docker CLI at all: nothing of ours can be left.
    'PATH="$PATH:/usr/local/bin:/opt/homebrew/bin:$HOME/.docker/bin:$HOME/.orbstack/bin:/Applications/Docker.app/Contents/Resources/bin"',
    'command -v docker >/dev/null 2>&1 || { echo removed; exit 0; }',
    // Docker stopped: the container may still be there; failed, so the sweep tries again.
    `docker info >/dev/null 2>&1 || { echo 'Docker does not answer on this Mac: the sandbox container is deleted once it runs again.' >&2; exit 125; }`,
    `docker rm -f ${c} >/dev/null 2>&1 || ! docker inspect ${c} >/dev/null 2>&1 || { echo 'Docker could not delete the sandbox container.' >&2; exit 1; }`,
    'echo removed',
  ].join('\n');
}

/** The script that says, one line per tool, which of `tools` the sandbox container has: "<tool>\t<path or empty>". */
export function toolsScript({ container, tools }) {
  const c = quote(checkContainer(container));
  const names = tools.filter((t) => /^[a-zA-Z0-9_.+-]{1,80}$/.test(t));
  return `docker exec ${c} bash -c ${quote(`for t in ${names.map(quote).join(' ')}; do printf '%s\\t%s\\n' "$t" "$(command -v "$t" || true)"; done`)}`;
}

/** The exec request a sandboxed runner sends to the Mac in place of `request`. */
export function wrapForSandbox(runner, request, id) {
  if (request.action !== 'exec' || !runner?.sandbox?.container || typeof request.command !== 'string') return request;
  return { ...request, command: sandboxCommand({ container: runner.sandbox.container, command: request.command, envNames: Object.keys(request.env ?? {}), id }) };
}

// File actions of a sandboxed Mac session run inside its container too: the Mac app would
// otherwise read and write the shared folder itself, where a process of the sandbox could swap
// a folder for a symlink between the app's check and its open and reach the rest of the Mac.
// Inside the container a symlink can only lead to what the container sees. The worker (the
// same worker.py as SSH runners) gets its request through environment variables (the Mac's exec
// has no stdin), in pieces each well under Linux's 128 KiB limit per variable.
export const FILE_ACTIONS = new Set(['read', 'download', 'stat', 'write', 'list']);
const PIECE = 96 * 1024;
// Base64 characters of a write sent per exec, and bytes of a read fetched per exec (its base64
// stays under the 4 MiB output limit of an exec).
const UPLOAD = 512 * 1024;
const WINDOW = 2 * 1024 * 1024;
const LIMIT = 4 * 1024 * 1024;
const LAUNCH = [
  'import json, os, re, subprocess, sys',
  'n = int(os.environ["VERTEX_SBX_N"])',
  'req = json.loads("".join(os.environ["VERTEX_SBX_REQ_%d" % i] for i in range(n)))',
  'up = req.pop("upload", None)',
  'if up is not None:',
  '    if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", up["id"]): sys.exit(2)',
  '    path = "/tmp/.vertex-upload-" + up["id"]',
  '    if "append" in up:',
  '        with open(path, "a") as f: f.write(up["append"])',
  '        print(json.dumps({"type": "result", "appended": True}), flush=True)',
  '        sys.exit(0)',
  '    with open(path) as f: req["base64"] = f.read()',
  '    os.unlink(path)',
  'sys.exit(subprocess.run([sys.executable, "-c", os.environ["VERTEX_SBX_WORKER"]], input=json.dumps(req) + "\\n", text=True).returncode)',
].join('\n');

/** The exec request that runs one worker `request` inside the sandbox container. */
export function sandboxFileExec({ container, request, worker, id }) {
  const json = JSON.stringify(request);
  const env = { VERTEX_SBX_WORKER: worker, VERTEX_SBX_LAUNCH: LAUNCH };
  let n = 0;
  for (let at = 0; at < json.length || n === 0; at += PIECE) env[`VERTEX_SBX_REQ_${n++}`] = json.slice(at, at + PIECE);
  env.VERTEX_SBX_N = String(n);
  const command = sandboxCommand({ container, command: 'command -v python3 >/dev/null || { echo \'{"type": "error", "error": "The sandbox image has no python3, which Vertex needs to read and write files there: use an image with python3 (VERTEX_SANDBOX_IMAGE)."}\'; exit 1; }\nexec python3 -c "$VERTEX_SBX_LAUNCH"', envNames: Object.keys(env), id });
  return { action: 'exec', id, command, env, timeoutMs: request.timeoutMs };
}

/**
 * Runs a file action of a sandboxed Mac session inside its container, through execs on the Mac
 * (`exec(request)` starts one and returns its handle). Answers like the worker would.
 */
export function sandboxFileOperation({ runner, request, worker, exec, newId }) {
  const container = checkContainer(runner.sandbox.container);
  let current = null, cancelled = false;
  const one = async (req) => {
    if (cancelled) throw new Error('Operation cancelled.');
    let out = '', err = '';
    current = exec(sandboxFileExec({ container, request: req, worker, id: newId() }), (event) => {
      if (typeof event?.text !== 'string') return;
      if (event.type === 'stderr') err = (err + event.text).slice(-4000);
      else out += event.text;
    });
    const done = await current.done;
    let result = null;
    for (const line of out.split('\n')) {
      try { const event = JSON.parse(line); if (event?.type === 'result' || event?.type === 'error') result = event; } catch { /* not a worker line */ }
    }
    if (result?.type === 'error') throw Object.assign(new Error(result.error), result.code ? { code: result.code } : {});
    if (!result || done.status !== 'done') throw new Error(`The sandbox container did not answer${done.status === 'timed_out' ? ' in time' : ''}: ${(err || out).trim().split('\n').slice(-3).join(' ') || `exit code ${done.exitCode}`}`);
    return result;
  };
  const run = async () => {
    const base = { ...request };
    if (request.action === 'write' && typeof request.base64 === 'string' && request.base64.length > UPLOAD) {
      const upload = newId();
      for (let at = 0; at < request.base64.length; at += UPLOAD) await one({ ...base, base64: undefined, upload: { id: upload, append: request.base64.slice(at, at + UPLOAD) } });
      return one({ ...base, base64: undefined, upload: { id: upload } });
    }
    if (request.action !== 'read' && request.action !== 'download') return one(base);
    // A read is fetched in windows. A whole-file read keeps its 4 MiB limit.
    const whole = request.offset === undefined && request.length === undefined;
    const start = whole ? 0 : (request.offset ?? 0);
    const wanted = whole ? LIMIT : (request.length ?? LIMIT);
    const pieces = [];
    let first = null, got = 0;
    while (got < wanted) {
      const part = await one({ ...base, offset: start + got, length: Math.min(WINDOW, wanted - got) });
      if (!first) {
        first = part;
        if (whole && part.size > LIMIT) throw Object.assign(new Error('File is too large: choose a regular file of at most 4 MiB, or read a byte range of it.'), { code: 'ETOOBIG' });
      }
      const data = Buffer.from(part.base64 ?? '', 'base64');
      pieces.push(data);
      got += data.length;
      if (!data.length || part.offset + data.length >= part.size) break;
    }
    return { ...first, offset: first.offset, base64: Buffer.concat(pieces).toString('base64') };
  };
  const done = run();
  done.catch(() => {});
  return { id: request.id, done, cancel: async () => { cancelled = true; return current ? current.cancel() : false; } };
}
