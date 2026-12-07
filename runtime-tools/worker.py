"""One bounded runtime operation; runs unchanged on the host or through SSH.

The request arrives on stdin. No request field is interpolated into the SSH
command. This is a workspace convenience boundary, not a shell sandbox.
"""
import base64
import codecs
import errno
import json
import os
import pathlib
import re
import selectors
import shutil
import signal
import socket
import stat
import subprocess
import sys
import time

LIMIT = 4 * 1024 * 1024
# Past LIMIT, an exec keeps the last TAIL bytes of each stream and sends them before its result.
TAIL = 256 * 1024
# Bytes per output event when the tail is sent.
CHUNK = 8192
# An exec ends this many seconds after its shell exits, even while a background child holds the output.
LEADER_GRACE = 2


def emit(value):
    print(json.dumps(value, ensure_ascii=True), flush=True)


class Failure(Exception):
    """A refusal with a stable code (ENOENT, EISDIR, ENOTDIR, ETOOBIG, EOUTSIDE, EACCES, EINVAL)."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


# OS errors the server can act on, by errno.
CODES = {errno.ENOENT: "ENOENT", errno.EISDIR: "EISDIR", errno.ENOTDIR: "ENOTDIR", errno.EACCES: "EACCES", errno.EPERM: "EACCES", errno.EINVAL: "EINVAL", errno.ELOOP: "EINVAL"}


def code_of(error):
    if isinstance(error, Failure):
        return error.code
    # Python 3.8 to 3.12 report a symlink loop as RuntimeError; 3.13 as OSError ELOOP.
    if type(error) is RuntimeError and "symlink loop" in str(error).lower():
        return "EINVAL"
    if isinstance(error, OSError) and error.errno in CODES:
        return CODES[error.errno]
    return None


def byte_range(req):
    """The optional (offset, length) of a read; None for a whole-file read."""
    offset, length = req.get("offset"), req.get("length")
    if offset is None and length is None:
        return None
    if offset is None:
        offset = 0
    if length is None:
        length = LIMIT
    if type(offset) is not int or offset < 0:
        raise Failure("EINVAL", "offset must be an integer of at least 0.")
    if type(length) is not int or length < 1 or length > LIMIT:
        raise Failure("EINVAL", "length must be an integer from 1 to 4194304 (4 MiB).")
    return offset, length


def kind_of(mode):
    return "file" if stat.S_ISREG(mode) else "directory" if stat.S_ISDIR(mode) else "symlink" if stat.S_ISLNK(mode) else "other"


def keep_draining(fds):
    """Hand the read ends of a background child's output pipes to a detached drainer.

    Closing them, or exiting with them, would give the child SIGPIPE (or EPIPE) on its next
    write: `npm run dev &` would die on its first log line. The drainer double-forks (no
    zombie, no controlling terminal), keeps only these fds, ignores SIGHUP, discards what
    it reads until EOF on both, then exits. The worker goes on and exits normally.
    """
    pid = os.fork()
    if pid:
        os.waitpid(pid, 0)
        return
    try:
        os.setsid()
        if os.fork():
            os._exit(0)
        for sig in (signal.SIGTERM, signal.SIGINT):
            signal.signal(sig, signal.SIG_DFL)
        signal.signal(signal.SIGHUP, signal.SIG_IGN)
        # Our stdout is the event stream: the drainer must not hold it, or the reader never sees EOF.
        null = os.open(os.devnull, os.O_RDWR)
        for fd in (0, 1, 2):
            os.dup2(null, fd)
        keep = sorted(fds)
        start = 3
        try:
            limit = os.sysconf("SC_OPEN_MAX")
        except (AttributeError, ValueError, OSError):
            limit = -1
        for fd in keep + [limit if 0 < limit <= 65536 else 65536]:
            if fd > start:
                os.closerange(start, fd)
            start = fd + 1
        drain = selectors.DefaultSelector()
        for fd in keep:
            os.set_blocking(fd, True)
            drain.register(fd, selectors.EVENT_READ)
        while drain.get_map():
            for key, _ in drain.select():
                if not os.read(key.fd, 65536):
                    drain.unregister(key.fd)
    finally:
        os._exit(0)


def main():
    req = json.loads(sys.stdin.readline(LIMIT * 2))
    root = pathlib.Path(req["root"]).resolve(strict=True)
    if not root.is_dir() or str(root) == "/":
        raise ValueError("Choose an existing workspace directory other than /.")

    def target(path, must_exist=True):
        value = pathlib.Path(path)
        if value.is_absolute():
            value = value.resolve(strict=must_exist)
        else:
            value = (root / value).resolve(strict=must_exist)
        if value != root and root not in value.parents:
            raise Failure("EOUTSIDE", "Path leaves the configured workspace.")
        return value

    action = req["action"]
    if action == "preflight":
        tools = req.get("tools", [])
        checks = [{"kind": "workspace", "name": str(root), "status": "ready", "message": "Workspace exists on the selected runner."}]
        for tool in tools:
            found = shutil.which(tool)
            checks.append({"kind": "tool", "name": tool, "status": "ready" if found else "failed", "message": found or "Install " + tool + " on this runner."})
        if req.get("port"):
            with socket.socket() as s:
                s.settimeout(0.3)
                used = s.connect_ex(("127.0.0.1", req["port"])) == 0
            checks.append({"kind": "port", "name": str(req["port"]), "status": "failed" if used else "ready", "message": "Port is already in use; choose another." if used else "Port is available."})
        git = subprocess.run(["git", "-C", str(root), "rev-parse", "--show-toplevel"], capture_output=True, text=True, timeout=10) if shutil.which("git") else None
        checks.append({"kind": "repository", "name": "git", "status": "ready" if git and git.returncode == 0 else "unknown", "message": git.stdout.strip() if git and git.returncode == 0 else "This folder has no readable Git repository."})
        emit({"type": "result", "checks": checks, "ready": all(c["status"] != "failed" for c in checks)})
        return
    if action in ("read", "download"):
        window = byte_range(req)
        path = target(req["path"])
        if path.is_dir():
            raise Failure("EISDIR", "Choose a regular file, not a folder.")
        if not path.is_file():
            raise Failure("EINVAL", "Choose a regular file of at most 4 MiB.")
        with open(path, "rb") as f:
            size = os.fstat(f.fileno()).st_size
            if window is None:
                if size > LIMIT:
                    raise Failure("ETOOBIG", "File is too large: choose a regular file of at most 4 MiB, or read a byte range of it.")
                offset = 0
                data = f.read(LIMIT + 1)
                if len(data) > LIMIT:
                    raise Failure("ETOOBIG", "File is too large: choose a regular file of at most 4 MiB, or read a byte range of it.")
            else:
                # A start past the end reads nothing and reports where it actually started: the size.
                offset = min(window[0], size)
                f.seek(offset)
                data = f.read(window[1])
        emit({"type": "result", "path": str(path.relative_to(root)), "size": size, "offset": offset, "base64": base64.b64encode(data).decode("ascii")})
        return
    if action == "stat":
        path = target(req["path"])
        # A symlink inside the workspace resolves like read does: its target is described.
        # The event's own `type` is "result", so the entry's type travels as `kind`.
        info = os.lstat(path)
        emit({"type": "result", "path": str(path.relative_to(root)), "kind": kind_of(info.st_mode), "size": info.st_size, "mtimeMs": info.st_mtime_ns / 1e6, "mode": stat.S_IMODE(info.st_mode)})
        return
    if action == "write":
        path = target(req["path"], False)
        try:
            data = base64.b64decode(req["base64"], validate=True)
        except ValueError:
            raise Failure("EINVAL", "The file content is not valid base64.")
        if len(data) > LIMIT:
            raise Failure("ETOOBIG", "File is too large: files are limited to 4 MiB.")
        if path == root or path.is_dir():
            raise Failure("EISDIR", "Not a file path: it names a folder.")
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
        except FileExistsError:
            raise Failure("ENOTDIR", "A parent of this path is a file, not a folder.")
        # Re-resolve after mkdir so an existing symlink cannot change the root.
        path = target(req["path"], False)
        temp = path.with_name(path.name + ".vertex-" + req["id"])
        # Keep an existing file's mode (an executable script stays executable); new files get the umask default.
        try:
            mode = stat.S_IMODE(path.stat().st_mode)
        except FileNotFoundError:
            mask = os.umask(0)
            os.umask(mask)
            mode = 0o666 & ~mask
        fd = os.open(str(temp), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            os.fchmod(fd, mode)
            with os.fdopen(fd, "wb") as f:
                f.write(data)
            os.replace(str(temp), str(path))
        finally:
            if temp.exists():
                temp.unlink()
        emit({"type": "result", "path": str(path.relative_to(root)), "size": len(data)})
        return
    if action == "list":
        path = target(req.get("path", "."))
        entries = []
        for entry in sorted(path.iterdir(), key=lambda p: p.name)[:500]:
            entries.append({"name": entry.name, "type": "symlink" if entry.is_symlink() else "directory" if entry.is_dir() else "file", "size": entry.lstat().st_size})
        emit({"type": "result", "entries": entries, "truncated": len(entries) == 500})
        return
    if action == "cancel":
        marker = target(".vertex-runtime/" + req["id"] + ".cancel", False)
        marker.parent.mkdir(mode=0o700, exist_ok=True)
        marker.write_text("cancel")
        emit({"type": "result", "requested": True})
        return
    if action != "exec":
        raise Failure("EINVAL", "Unknown runtime operation.")
    cwd = target(req.get("cwd", "."))
    store = target(".vertex-runtime", False)
    store.mkdir(mode=0o700, exist_ok=True)
    marker = target(".vertex-runtime/" + req["id"] + ".cancel", False)
    env = dict(os.environ)
    env.update(req.get("env", {}))
    env.update({"NO_COLOR": "1", "TERM": "dumb", "PAGER": "cat", "GIT_PAGER": "cat"})
    proc = subprocess.Popen(["bash", "-c", req["command"]], cwd=str(cwd), env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True)
    reason = None
    stopped_at = None

    def stop(why):
        nonlocal reason, stopped_at
        if reason is None:
            reason, stopped_at = why, time.monotonic()
            try:
                os.killpg(proc.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass

    signal.signal(signal.SIGHUP, lambda *_: stop("disconnected"))
    signal.signal(signal.SIGTERM, lambda *_: stop("cancelled"))
    signal.signal(signal.SIGINT, lambda *_: stop("cancelled"))
    emit({"type": "started", "pid": proc.pid, "cwd": str(cwd)})
    select = selectors.DefaultSelector()
    for stream, label in ((proc.stdout, "stdout"), (proc.stderr, "stderr")):
        os.set_blocking(stream.fileno(), False)
        select.register(stream, selectors.EVENT_READ, label)
    deadline = time.monotonic() + req.get("timeoutMs", 120000) / 1000
    # The first LIMIT bytes of output stream as they come; past them each stream keeps
    # its last TAIL bytes, sent after a `gap` event before the result.
    # The head holds only complete characters: the bytes of a character cut at the limit
    # (or still incomplete in the other stream when it goes past) start that stream's tail.
    # omittedBytes = bytes produced - head bytes - tail bytes, exactly.
    output = 0
    decoders = {label: codecs.getincrementaldecoder("utf-8")("replace") for label in ("stdout", "stderr")}
    tails = {"stdout": bytearray(), "stderr": bytearray()}
    past = {"stdout": 0, "stderr": 0}

    def send(label, data, final=False):
        text = decoders[label].decode(data, final)
        if text:
            emit({"type": label, "text": text})

    def collect(label, data):
        nonlocal output
        room = LIMIT - output
        output += len(data)
        if room > 0:
            send(label, data[:room])
            data = data[room:]
        if not data:
            return
        tail = tails[label]
        if not past[label]:
            # This stream goes past the limit: its incomplete character moves to the tail.
            pending = decoders[label].getstate()[0]
            decoders[label].reset()
            tail += pending
            past[label] += len(pending)
        past[label] += len(data)
        tail += data
        if len(tail) > TAIL:
            del tail[:len(tail) - TAIL]

    # When the shell exits but a background child (`npm run dev &`) still holds its
    # output, the command is over LEADER_GRACE seconds later: it ends with the shell's
    # exit code, our ends of the pipes close, and the child keeps running.
    exited_at = None
    detached = False
    try:
        while select.get_map() or proc.poll() is None:
            now = time.monotonic()
            if exited_at is None and proc.poll() is not None:
                exited_at = now
            if exited_at is not None and not stopped_at and now - exited_at > LEADER_GRACE:
                detached = True
                break
            if now >= deadline:
                stop("timed_out")
            if marker.exists():
                stop("cancelled")
            if stopped_at and now - stopped_at > 2:
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
            for key, _ in select.select(0.2):
                data = os.read(key.fileobj.fileno(), 8192)
                if not data:
                    select.unregister(key.fileobj)
                else:
                    collect(key.data, data)
            # A detached descendant holding stdout must not keep the job alive.
            if proc.poll() is not None and stopped_at and now - stopped_at > 3:
                break
        code = proc.wait()
        for label in ("stdout", "stderr"):
            send(label, b"", True)
            if not past[label]:
                continue
            tail = bytes(tails[label])
            # Start on a character boundary, then send in pieces split between characters.
            start = 0
            while start < len(tail) and start < 3 and tail[start] & 0xC0 == 0x80:
                start += 1
            emit({"type": "gap", "stream": label, "omittedBytes": past[label] - len(tail) + start})
            decoder = codecs.getincrementaldecoder("utf-8")("replace")
            for at in range(start, len(tail), CHUNK):
                piece = tail[at:at + CHUNK]
                text = decoder.decode(piece, at + CHUNK >= len(tail))
                if text:
                    emit({"type": label, "text": text, "tail": True})
        emit({"type": "result", "exitCode": code, "status": reason or ("done" if code == 0 else "failed"), "truncated": output > LIMIT})
    finally:
        if detached:
            still = [key.fileobj.fileno() for key in select.get_map().values()]
            if still:
                keep_draining(still)
            for stream in (proc.stdout, proc.stderr):
                stream.close()
        else:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        marker.unlink(missing_ok=True)
        select.close()


try:
    main()
except Exception as error:
    code = code_of(error)
    emit({"type": "error", "error": str(error)[:1000], **({"code": code} if code else {})})
    sys.exit(1)
