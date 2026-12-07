/**
 * Where sign-in may send a person afterwards (`next`): a path of the app
 * itself, never another site and never a page of the gate.
 *
 * A browser reads more than `//host` as another site: a backslash counts as a
 * slash (`/\host`), and a tab or a line break is dropped before the address is
 * read (`/<tab>/host`). So the value is checked as text, then resolved the
 * way a browser does and checked again.
 */
const BASE = 'https://harness.invalid'
// A backslash, or any control character (tab, line break, NUL, DEL and the C1 range), or a character
// beyond ASCII: the `Location` of an answer cannot carry one as it was asked (a real address writes it with percent signs).
const UNSAFE = /[\\\p{Cc}\u0080-\u{10FFFF}]/u

/**
 * @param n - the `next` of a request, or its path.
 * @returns `n` as it is when it is a same-site path outside `/__harness/`, else `/`.
 */
export function safeNext(n) {
  if (typeof n !== 'string' || !n.startsWith('/') || n.startsWith('//') || n.startsWith('/__harness/') || UNSAFE.test(n)) return '/'
  let url
  try { url = new URL(n, BASE) } catch { return '/' }
  // `/x/../__harness/...` is a page of the gate too.
  return url.origin === BASE && !url.pathname.startsWith('/__harness/') ? n : '/'
}
