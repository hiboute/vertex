/** Blanks in a prompt template: {{name}} or {{name|default}}.
 *
 * A template with blanks asks for each value before its text goes into the
 * composer. The text is filled in one pass, so a value that itself contains
 * "{{...}}" stays as the person typed it and is never filled again.
 */
import { InputError } from '@local/vertex-kit/store';

export const BLANK_LIMITS = Object.freeze({
  maxBlanks: 12, // more than this is a form, not a prompt
  maxName: 40,
  maxDefault: 200,
  maxValue: 2000,
  maxText: 20000, // what the composer is given at most
});

// A name starts with a letter or a digit, so "{{ }}" or code such as
// "{{#each}}" is left alone. A default is any text without braces.
const pattern = () => /\{\{[ \t]*([\p{L}\p{N}][\p{L}\p{N} _.-]*?)[ \t]*(?:\|([^{}]*))?\}\}/gu;
const sound = (name, fallback, limits) => name.length <= limits.maxName && (fallback ?? '').length <= limits.maxDefault;

/** The blanks of a prompt, in order of first appearance: [{name, default}].
 * `default` is null when the template gives none, so the value is required. */
export function templateBlanks(prompt, limits = BLANK_LIMITS) {
  const blanks = [];
  for (const [, name, fallback] of String(prompt ?? '').matchAll(pattern())) {
    if (!sound(name, fallback, limits)) continue;
    const prior = blanks.find((blank) => blank.name === name);
    // The same blank written twice is asked once; the first default given wins.
    if (prior) { if (prior.default === null && fallback !== undefined) prior.default = fallback.trim(); continue; }
    if (blanks.length >= limits.maxBlanks) break;
    blanks.push({ name, default: fallback === undefined ? null : fallback.trim() });
  }
  return blanks;
}

/** The names of the blanks past the limit, in order: they are not asked and
 * stay in the text as written, which the person is told. */
export function blanksLeft(prompt, limits = BLANK_LIMITS) {
  const asked = new Set(templateBlanks(prompt, limits).map((blank) => blank.name)), left = [];
  for (const [, name, fallback] of String(prompt ?? '').matchAll(pattern())) if (sound(name, fallback, limits) && !asked.has(name) && !left.includes(name)) left.push(name);
  return left;
}

/** The prompt with every blank replaced. An empty value takes the default;
 * a blank with neither is refused, by name. */
export function fillTemplate(prompt, values, limits = BLANK_LIMITS) {
  if (values != null && (typeof values !== 'object' || Array.isArray(values))) throw new InputError('Values must be given by name.');
  const blanks = new Map();
  for (const blank of templateBlanks(prompt, limits)) {
    const given = Object.hasOwn(values ?? {}, blank.name) ? values[blank.name] : '';
    if (typeof given !== 'string') throw new InputError(`"${blank.name}" must be text.`);
    if (given.length > limits.maxValue) throw new InputError(`"${blank.name}" has at most ${limits.maxValue} characters.`);
    const value = given.trim() ? given.trim() : blank.default;
    if (value === null) throw new InputError(`Fill in "${blank.name}".`);
    blanks.set(blank.name, value);
  }
  const text = String(prompt ?? '').replace(pattern(), (whole, name) => (blanks.has(name) ? blanks.get(name) : whole));
  if (text.length > limits.maxText) throw new InputError('The filled text is too long for the composer.', 413);
  return text;
}
