import { test } from 'node:test';
import assert from 'node:assert/strict';
import { speakable, chunks, languageOf, voiceFor, MAX_CHUNK } from './voice-text.js';

test('Markdown becomes sentences: no markup, no code, no addresses', () => {
  const text = speakable([
    '# Result', '', 'The **build** is _green_ and `npm test` passes, see [the run](https://ci.example/run/12?x=1).', '',
    '```js', 'const secret = "*not read*";', '```', '', '- first point', '- [x] second point', '1. third point', '',
    '> quoted words', '', '| Name | Value |', '|------|------:|', '| a | 1 |', '', '---', '', 'Raw https://example.com/a_b_c here. ~~old~~ <b>bold</b> ![diagram](x.png)',
  ].join('\n'));
  assert.equal(text, 'Result. The build is green and npm test passes, see the run. Code block omitted. first point. second point. third point. quoted words. Name, Value. a, 1. Raw link here. old bold diagram.');
});

test('names with underscores and stars in formulas are kept', () => {
  assert.equal(speakable('Set VOICE_STT_MODEL and my_var_name, then 2 * 3 * 4.'), 'Set VOICE_STT_MODEL and my_var_name, then 2 * 3 * 4.');
});

test('an unclosed code fence hides everything after it', () => {
  assert.equal(speakable('Before.\n```\nrm -rf /\nstill code'), 'Before. Code block omitted.');
  assert.equal(speakable('~~~\na\n~~~\nAfter'), 'Code block omitted. After.');
  assert.equal(speakable(''), ''); assert.equal(speakable(null), '');
});

test('chunks end on sentences, start small and never pass the cap', () => {
  const sentences = Array.from({ length: 40 }, (_, i) => `This is sentence number ${i + 1} of the answer.`);
  const out = chunks(sentences.join(' '));
  assert.ok(out.length > 2);
  assert.ok(out[0].length <= 220, 'the first piece is short');
  for (const piece of out) { assert.ok(piece.length <= MAX_CHUNK); assert.match(piece, /\.$/); }
  assert.equal(out.join(' '), sentences.join(' '));
  assert.deepEqual(chunks('One. Two! Three?', { max: 8, first: 8 }), ['One.', 'Two!', 'Three?']);
  assert.deepEqual(chunks('   '), []);
  assert.deepEqual(chunks('No full stop at the end'), ['No full stop at the end']);
});

test('a sentence longer than a chunk is cut at a comma or a space, losing nothing', () => {
  const long = `${Array.from({ length: 60 }, (_, i) => `part ${i}`).join(', ')}.`;
  const out = chunks(long, { max: 100, first: 100 });
  assert.ok(out.length > 3);
  for (const piece of out) assert.ok(piece.length <= 100);
  assert.equal(out.join(' '), long);
  const solid = chunks('x'.repeat(250), { max: 100, first: 100 });
  assert.deepEqual(solid.map((piece) => piece.length), [100, 100, 50]);
});

test('a very long answer is cut, and says so', () => {
  const out = chunks('A sentence here. '.repeat(3000), { limit: 1000 });
  assert.equal(out.at(-1), 'The rest of this answer is not read aloud.');
  assert.ok(out.join(' ').length < 1100);
  assert.match(out.at(-2), /here\.$/);
});

test('the voice follows the language of the text unless the person chose one', () => {
  assert.equal(languageOf("Voici la réponse : l'outil est prêt et les tests passent."), 'fr');
  assert.equal(languageOf('Here is the answer: the tool is ready and the tests pass.'), 'en');
  assert.equal(languageOf(''), 'en');
  const voices = ['af_heart', 'ff_siwis', 'bf_emma'];
  assert.equal(voiceFor('Bonjour, voici le résultat de la commande.', { voices }), 'ff_siwis');
  assert.equal(voiceFor('The command is done.', { chosen: 'auto', voices }), 'af_heart');
  assert.equal(voiceFor('Bonjour à tous.', { chosen: 'bf_emma', voices }), 'bf_emma');
  // A voice the deployment dropped falls back to the language.
  assert.equal(voiceFor('Bonjour à tous, voici la suite.', { chosen: 'gone', voices }), 'ff_siwis');
  assert.equal(voiceFor('Bonjour à tous, voici la suite.', { fallback: 'alloy', voices: ['alloy', 'nova'] }), 'alloy');
  assert.equal(voiceFor('Hello.', { voices: ['nova'] }), 'nova');
});
