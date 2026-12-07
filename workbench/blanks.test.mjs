import assert from 'node:assert/strict';
import {test} from 'node:test';
import {blanksLeft, fillTemplate, templateBlanks, BLANK_LIMITS} from './blanks.js';

test('blanks are found in order, once each, with their default', () => {
  assert.deepEqual(templateBlanks('Review {{repo}} on {{ branch | main }}, then {{repo}} again. {{note|}}'), [
    {name: 'repo', default: null}, {name: 'branch', default: 'main'}, {name: 'note', default: ''},
  ]);
  assert.deepEqual(templateBlanks('Plain text with {braces} and {{ }} and {{#each x}}.'), []);
  assert.deepEqual(templateBlanks(''), []);
  assert.deepEqual(templateBlanks(undefined), []);
  // A default given at the second mention still counts.
  assert.deepEqual(templateBlanks('{{who}} and {{who|me}}'), [{name: 'who', default: 'me'}]);
  assert.deepEqual(templateBlanks('{{pull request}} {{file.name}}').map((blank) => blank.name), ['pull request', 'file.name']);
  // Too long a name or default is not a blank: it stays as written.
  assert.deepEqual(templateBlanks(`{{${'n'.repeat(41)}}} {{ok|${'d'.repeat(201)}}}`), []);
  const many = Array.from({length: 20}, (_, i) => `{{b${i}}}`).join(' ');
  assert.equal(templateBlanks(many).length, BLANK_LIMITS.maxBlanks);
});

test('a template is filled in one pass, with defaults for what is left empty', () => {
  const prompt = 'Review {{repo}} on {{branch|main}}. Again: {{repo}}.';
  assert.equal(fillTemplate(prompt, {repo: 'vertex', branch: ''}), 'Review vertex on main. Again: vertex.');
  assert.equal(fillTemplate(prompt, {repo: ' vertex ', branch: 'dev'}), 'Review vertex on dev. Again: vertex.');
  assert.equal(fillTemplate('No blank here.', {}), 'No blank here.');
  assert.equal(fillTemplate('Optional: [{{note|}}]', undefined), 'Optional: []');
  // A value is data: braces in it are not filled a second time.
  assert.equal(fillTemplate('{{a}} {{b}}', {a: '{{b}}', b: 'x'}), '{{b}} x');
  assert.equal(fillTemplate('{{a}}', {a: '$& $1 <b>'}), '$& $1 <b>');
  // Blanks past the limit stay as written.
  const many = Array.from({length: 13}, (_, i) => `{{b${i}|d}}`).join(' ');
  assert.ok(fillTemplate(many, {}).endsWith('d {{b12|d}}'));
});

test('a missing or oversized value is refused by name', () => {
  assert.throws(() => fillTemplate('{{repo}}', {}), /Fill in "repo"\./);
  assert.throws(() => fillTemplate('{{repo}}', {repo: '   '}), /Fill in "repo"\./);
  assert.throws(() => fillTemplate('{{repo}}', {repo: 3}), /"repo" must be text/);
  assert.throws(() => fillTemplate('{{repo}}', ['x']), /by name/);
  assert.throws(() => fillTemplate('{{repo}}', {repo: 'x'.repeat(2001)}), /at most 2000/);
  assert.throws(() => fillTemplate('{{toString}}', {}), /Fill in "toString"/);
  assert.throws(() => fillTemplate(`${'{{a}}'.repeat(11)}`, {a: 'x'.repeat(2000)}), (error) => error.status === 413);
});

test('the blanks past the limit are named, once each, so that they can be told', () => {
  const many = `${Array.from({length: 15}, (_, i) => `{{b${i}}}`).join(' ')} then {{b13|x}} and {{b0}} again, {{#each}} and {{${'n'.repeat(41)}}}`;
  assert.deepEqual(blanksLeft(many), ['b12', 'b13', 'b14']);
  assert.deepEqual(blanksLeft(Array.from({length: 12}, (_, i) => `{{b${i}}}`).join(' ')), []);
  assert.deepEqual(blanksLeft('No blank.'), []);
  assert.deepEqual(blanksLeft(undefined), []);
});
