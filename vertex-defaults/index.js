/**
 * @local/vertex-defaults, Host half: puts page.js (the message layout default
 * and Cmd+K) at the top of dsh's index.html, through the Host web server's
 * structured `webserver/index-inject` rows, so it runs before any client
 * bundle reads its settings. No installed file is edited.
 */
import { readFileSync } from 'node:fs';

/** The page script, read once; a closing script tag inside would end the element early. */
export const PAGE_SCRIPT = readFileSync(new URL('./page.js', import.meta.url), 'utf8');
if (/<\/script/i.test(PAGE_SCRIPT)) throw new Error('vertex-defaults: page.js must not contain a closing script tag');

export const name = 'vertex-defaults';

export function apply(ctx) {
  ctx.on('webserver/index-inject', (table) => {
    table.push({ kind: 'script', placement: 'head', text: PAGE_SCRIPT });
  }, { prepend: true });
}
