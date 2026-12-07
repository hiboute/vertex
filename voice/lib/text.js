/**
 * Text for a voice: an answer written in Markdown, turned into sentences a
 * speech model can read, in pieces short enough to start playing at once.
 *
 * Pure functions, shared by the gate (which picks the voice) and by the
 * person's dsh (which prepares an answer for reading).
 */

export const MAX_CHUNK = 500;
export const FIRST_CHUNK = 220;
export const MAX_SPOKEN = 24_000;
const CODE_NOTE = 'Code block omitted.';
const CUT_NOTE = 'The rest of this answer is not read aloud.';

const closed = (line) => (/[.!?:;…]["')\]»]*$/.test(line) ? line : `${line}.`);

/** Markdown as plain sentences: no code, no markup, no addresses. */
export function speakable(markdown, { codeNote = CODE_NOTE } = {}) {
  let text = String(markdown ?? '').replace(/\r\n?/g, '\n');
  text = text.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<\/?[a-zA-Z][^>\n]*>/g, ' ');
  const lines = [];
  let fence = null;
  for (let line of text.split('\n')) {
    // Fenced code is never read: a voice spelling out symbols helps nobody. An
    // unclosed fence (a cut answer) runs to the end.
    const mark = /^\s*(```+|~~~+)/.exec(line)?.[1];
    if (fence) { if (mark && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = null; continue; }
    if (mark) { fence = mark; lines.push(codeNote); continue; }
    // Table rules and horizontal rules carry no words.
    if (/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line) || /^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) continue;
    if (/^\s*\|.*\|\s*$/.test(line)) line = line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim()).filter(Boolean).join(', ');
    line = line
      .replace(/^\s{0,3}#{1,6}\s+/, '')
      .replace(/^\s*(?:>\s?)+/, '')
      .replace(/^\s*(?:[-*+]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?/, '')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
      .replace(/<?\bhttps?:\/\/[^\s>)]+>?/g, 'link')
      .replace(/``?([^`\n]+)``?/g, '$1')
      .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2')
      .replace(/(^|[\s(])([*_])(?=\S)([^*_\n]*?\S)\2(?=[\s).,;:!?]|$)/g, '$1$3')
      .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '$1')
      .replace(/[*_`#|]{2,}/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (line) lines.push(closed(line));
  }
  return lines.join(' ').replace(/\s+([.,;!?])/g, '$1').trim();
}

/** One long sentence in pieces of at most `max`, cut at a comma or a space. */
function pieces(sentence, max) {
  const out = [];
  let rest = sentence;
  while (rest.length > max) {
    const window = rest.slice(0, max + 1);
    let at = Math.max(window.lastIndexOf(', '), window.lastIndexOf('; '), window.lastIndexOf(': '));
    if (at < max / 3) at = window.lastIndexOf(' ');
    if (at < max / 3) at = max - 1;
    out.push(rest.slice(0, at + 1).trim());
    rest = rest.slice(at + 1).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/**
 * Plain text in pieces that end on a sentence. The first piece is short so
 * the first sound comes quickly while the next piece is being made.
 */
export function chunks(text, { max = MAX_CHUNK, first = FIRST_CHUNK, limit = MAX_SPOKEN, cutNote = CUT_NOTE } = {}) {
  let plain = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!plain) return [];
  let cut = false;
  if (plain.length > limit) { plain = plain.slice(0, limit); cut = true; }
  const sentences = (plain.match(/[^.!?…]+(?:[.!?…]+["')\]»]*|$)\s*/g) ?? [plain]).map((part) => part.trim()).filter(Boolean);
  // A cut answer loses its last, unfinished sentence.
  if (cut && sentences.length > 1) sentences.pop();
  const out = [];
  let current = '';
  for (const sentence of sentences) {
    const room = out.length ? max : first;
    for (const part of pieces(sentence, max)) {
      if (current && current.length + 1 + part.length > room) { out.push(current); current = ''; }
      current = current ? `${current} ${part}` : part;
      if (current.length >= (out.length ? max : first)) { out.push(current); current = ''; }
    }
  }
  if (current) out.push(current);
  if (cut) out.push(cutNote);
  return out;
}

const FRENCH = new Set('le la les un une des du de et est sont dans pour pas que qui sur avec ce cette ces au aux vous nous je il elle ils elles ne se sa son ses mais ou donc car plus tout tous très être avoir fait faire comme aussi été cela voici voilà oui non merci bonjour leur leurs mon ma mes votre vos notre nos par en y'.split(' '));
const ENGLISH = new Set('the a an and is are was were in on for not that which with this these those to of you we i he she they it its but or so because more all very be have has do does did as also been there here yes no thanks hello their my your our by at from will would can could should'.split(' '));

/** `fr` or `en`: enough to pick a voice, not a language detector. */
export function languageOf(text) {
  const sample = String(text ?? '').slice(0, 2000).toLowerCase();
  let french = (sample.match(/[éèêëàâçùûîïôœ]/g) ?? []).length * 0.5, english = 0;
  for (const word of sample.match(/[a-zàâçéèêëîïôœùûü']+/g) ?? []) {
    for (const part of word.split("'")) {
      if (FRENCH.has(part)) french += 1;
      if (ENGLISH.has(part)) english += 1;
    }
    // l'outil, d'un, qu'il, c'est, n'est, j'ai: an elision is French.
    if (/^(?:l|d|qu|c|n|j|s|m|t)'[a-zàâçéèêëîïôœùûü]/.test(word)) french += 1;
  }
  return french > english ? 'fr' : 'en';
}

export const VOICES = { fr: 'ff_siwis', en: 'af_heart' };

/**
 * The voice for a text. A voice the person chose wins when the deployment
 * still offers it; otherwise the voice follows the language of the text,
 * because a Kokoro voice reads in its own language.
 */
export function voiceFor(text, { chosen = '', fallback = '', voices = [] } = {}) {
  const offered = (voice) => Boolean(voice) && (!voices.length || voices.includes(voice));
  if (chosen && chosen !== 'auto' && offered(chosen)) return chosen;
  const byLanguage = VOICES[languageOf(text)];
  if (offered(byLanguage)) return byLanguage;
  if (offered(fallback)) return fallback;
  return voices[0] ?? byLanguage;
}
