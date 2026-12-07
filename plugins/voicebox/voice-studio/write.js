/**
 * The Voice page's text writer: the person says in a few words what the voice
 * should say ("a warm welcome for my podcast about wine"), and the Sparks' LLM
 * (LiteLLM model `spark`, as for translation) writes the text, in the spoken
 * language and at the length asked, ready to read aloud. It fills the "Text to
 * speak" box; nothing is spoken before the person has read and edited it.
 *
 *   POST /api/voice-studio/write   { prompt, language, length: 'short'|'medium'|'long', voice?, text? }
 *                                  ->  { text, model, language, length }
 *
 * `text`, when given, is the box's current text: the writer then rewrites it
 * along the prompt ("more formal", "shorter") instead of starting anew.
 * No cloud fallback: when the Sparks' model is away the route says so (503).
 */

import { AWAY, LANGUAGE_NAMES, sparkChat } from './translate.js';

export const MAX_PROMPT = 2000;
export const MAX_REWRITE = 6000;

/** About 2.5 spoken words a second. */
export const LENGTHS = {
	short: { words: 40, label: 'about 15 seconds' },
	medium: { words: 120, label: 'about 45 seconds' },
	long: { words: 300, label: 'about 2 minutes' },
};

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

/** Check the fields of a write request. */
export function writeInput(body) {
	if (typeof body?.prompt !== 'string' || !body.prompt.trim()) throw fail('Say in a few words what the text should be about.');
	const prompt = body.prompt.trim();
	if (prompt.length > MAX_PROMPT) throw fail(`Describe it in at most ${MAX_PROMPT} characters.`);
	if (!LANGUAGE_NAMES[body.language]) throw fail('Choose the spoken language.');
	const length = body.length === undefined || body.length === '' ? 'short' : body.length;
	if (!LENGTHS[length]) throw fail('Length is short, medium or long.');
	const voice = typeof body.voice === 'string' ? body.voice.trim().slice(0, 80) : '';
	const text = typeof body.text === 'string' ? body.text.trim() : '';
	if (text.length > MAX_REWRITE) throw fail(`Rewrite at most ${MAX_REWRITE} characters at a time.`);
	return { prompt, language: body.language, length, voice, text };
}

/** The chat messages sent to the model. */
export function writeMessages({ prompt, language, length, voice, text }) {
	const lang = LANGUAGE_NAMES[language];
	const { words, label } = LENGTHS[length];
	const system = `You write texts that a text-to-speech voice will read aloud${voice ? `, in the voice called ${voice}` : ''}.
Write in ${lang}, the way a native ${lang} speaker says it out loud, whatever language the request is in.
Length: about ${words} words (${label} of speech).
Plain spoken prose only: no title, no markdown, no lists, no emojis, no hashtags, no stage directions, no sound effects in brackets, no speaker names. Short natural sentences with punctuation that guides the breathing. Numbers, dates and units written the way a reader says them.
Answer with the text to be read only: no introduction, no notes, no quotes around it.`;
	const user = text
		? `Rewrite this text as follows: ${prompt}\n\nThe text:\n${text}`
		: prompt;
	return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

/** The model's answer, cleaned: thinking, a leading label, wrapping quotes and markdown marks go. */
export function cleanWritten(raw) {
	let out = String(raw ?? '')
		.replace(/<think>[\s\S]*?<\/think>/gi, '')
		.replace(/^[\s\S]*<\/think>/i, '')
		.replace(/<think>[\s\S]*$/i, '')
		.trim();
	out = out.replace(/^(\*\*)?(text|texte|script|here is[^:\n]*|voici[^:\n]*)\s*:\s*(\*\*)?\s*\n?/i, '').trim();
	out = out.replace(/^#+\s.*\n+/, '').replace(/\*\*([^*]+)\*\*/g, '$1');
	if (/^["“«].*["”»]$/s.test(out) && !/["“«]/.test(out.slice(1, -1))) out = out.slice(1, -1).trim();
	return out.replace(/\n{3,}/g, '\n\n');
}

/** Write (or rewrite) a text on the Sparks. Returns { text, model, language, length }. */
export async function writeText(body, options = {}) {
	const input = writeInput(body);
	const { words } = LENGTHS[input.length];
	// A thinking model's reasoning, then about two tokens a word (more for some scripts).
	const { content, model } = await sparkChat(writeMessages(input), { ...options, maxTokens: Math.min(16000, 3000 + words * 4 + input.text.length * 2), temperature: 0.7, what: 'text' });
	const text = cleanWritten(content);
	if (!text) throw fail('The Sparks gave an empty text; try again.', AWAY);
	return { text, model, language: input.language, length: input.length };
}
