/**
 * Reads and drops what is left of a refused upload, up to `maxBytes` and
 * `maxMs`. A sender reads the answer only once its upload was taken, and a
 * connection closed on it shows as a reset, without the message. Past the
 * bounds the upload is left unread and the connection is closed as before.
 */
export function drain(req, { maxBytes, maxMs }) {
  if (req.complete || req.destroyed) return Promise.resolve();
  return new Promise((done) => {
    let size = 0;
    const finish = () => { clearTimeout(timer); req.off('data', onData); req.off('end', finish); req.off('close', finish); req.off('error', finish); req.pause(); done(); };
    const onData = (part) => { size += part.length; if (size > maxBytes) finish(); };
    const timer = setTimeout(finish, maxMs);
    req.on('data', onData); req.once('end', finish); req.once('close', finish); req.once('error', finish);
    req.resume();
  });
}
