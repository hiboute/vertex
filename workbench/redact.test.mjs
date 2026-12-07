// The shared `redact` (lib/store.js): what the workbench, missions,
// project knowledge, rooms and read-only links cut from text before it is
// shown, exported or shared.
import assert from 'node:assert/strict';
import test from 'node:test';
import { redact } from '../lib/store.js';

test('an environment pair is cut with or without a prefix', () => {
  assert.equal(redact('GITHUB_TOKEN=abc123 is the key'), 'GITHUB_TOKEN=[removed] is the key');
  assert.equal(redact('export API_KEY=abc123'), 'export API_KEY=[removed]');
  assert.equal(redact('TOKEN=abc SECRET=def PASSWORD=ghi'), 'TOKEN=[removed] SECRET=[removed] PASSWORD=[removed]');
  assert.equal(redact('OPENAI_API_KEY: abc123, next'), 'OPENAI_API_KEY=[removed], next');
  assert.equal(redact('MYTOKEN=abc'), 'MYTOKEN=[removed]');
});

test('a JSON field that holds a secret loses its value and keeps its name', () => {
  assert.equal(redact('{"api_key": "abc123", "model": "spark"}'), '{"api_key": "[removed]", "model": "spark"}');
  assert.equal(redact('{"password":"hunter2","refresh_token":"r1","apiKey" : "k","client_secret":"s"}'), '{"password":"[removed]","refresh_token":"[removed]","apiKey" : "[removed]","client_secret":"[removed]"}');
  assert.equal(redact('{"token":"a \\" quote, and more"}'), '{"token":"[removed]"}');
  assert.equal(redact('{\n  "API_KEY": "abc123"\n}'), '{\n  "API_KEY": "[removed]"\n}');
});

test('ordinary text and counts are left alone', () => {
  for (const text of [
    'The TOKEN is fine and the password was changed.',
    '{"max_tokens": 4000, "tokens": "12", "tokenizer": "bpe", "password": ""}',
    'Tokens: 4,000. Unexpected token } in JSON.',
    'keys: a, b; secret santa: Friday',
    '"token" is the name of the field',
  ]) assert.equal(redact(text), text);
});

test('redacting twice changes nothing more, so a redacted text can be shared', () => {
  for (const text of ['API_KEY=abc123', '{"api_key": "abc123"}', 'Bearer abcdefghijklmnop', 'GITHUB_TOKEN: ghp_abcdefghijklmnop1234']) {
    const once = redact(text);
    assert.notEqual(once, text);
    assert.equal(redact(once), once);
  }
});

test('a quoted value with an escaped quote inside is removed whole', () => {
  assert.equal(redact('DB_PASSWORD="prefix\\"private_suffix"'), 'DB_PASSWORD=[removed]');
  assert.equal(redact('DB_PASSWORD="correct horse" next'), 'DB_PASSWORD=[removed] next');
  // A quote that never closes takes the rest of its line, never less.
  assert.equal(redact('TOKEN="abc def\nnext line'), 'TOKEN=[removed]\nnext line');
});

test('a flag that carries a secret loses its value', () => {
  assert.equal(redact('mysql --password=hunter2 -u root'), 'mysql --password=[removed] -u root');
  assert.equal(redact('mysql --password hunter2 -u root'), 'mysql --password [removed] -u root');
  assert.equal(redact('tool --api-key=abc --auth-token "a b c" --client-secret \'x y\' run'), 'tool --api-key=[removed] --auth-token [removed] --client-secret [removed] run');
  assert.equal(redact('npm login --Password=Hunter2'), 'npm login --Password=[removed]');
  // The next word is not a value: a flag, or plain prose.
  for (const text of ['Use --password to set it.', 'run --token --verbose', 'The --password flag is required', 'llm --max-tokens 4000 --tokens=12', 'ls --passwords=3']) assert.equal(redact(text), text);
});

test('a line that is one setting loses its value, in any case', () => {
  assert.equal(redact('password: hunter2'), 'password: [removed]');
  assert.equal(redact('db:\n  user: ada\n  password: hunter2\n  port: 5432'), 'db:\n  user: ada\n  password: [removed]\n  port: 5432');
  assert.equal(redact('- api_key: abc123 # the old one'), '- api_key: [removed] # the old one');
  assert.equal(redact('spring.datasource.password = "correct horse"\r\nnext=1'), 'spring.datasource.password = [removed]\r\nnext=1');
  assert.equal(redact("clientSecret: 'a b',"), 'clientSecret: [removed],');
  assert.equal(redact('X-Api-Key: abcdef'), 'X-Api-Key: [removed]');
  assert.equal(redact('Password: Friday2'), 'Password: [removed]');
});

test('a sentence that names a password is not a setting', () => {
  for (const text of [
    'my password: is long',
    'The password: hunter2 was rotated',
    'password: is long and has many words',
    'Password: see the vault',
    'token: string;',
    'token: req.body.token,',
    'password: ${DB_PASSWORD}',
    'secret: false',
    'const token = getToken();',
    'The secret: nobody knows.',
    'max_tokens: 4000',
    'Basic authentication is used. Authorization: Basic is the scheme.',
    'npm_config_cache is set, npm_lifecycle too. xoxo-and-more, xapp- alone.',
  ]) assert.equal(redact(text), text);
});

test('a header, a Slack token, an npm token and an OpenSSH key are cut', () => {
  assert.equal(redact('Authorization: Basic dXNlcjpodW50ZXIy'), 'Authorization: Basic [removed]');
  assert.equal(redact('curl -H "authorization: basic dXNlcjpodW50ZXIy==" x'), 'curl -H "authorization: basic [removed]" x');
  assert.equal(redact('{"Authorization": "Basic dXNlcjpodW50ZXIy"}'), '{"Authorization": "Basic [removed]"}');
  assert.equal(redact('bot xoxb-1234567890-abcdefABCDEF, user xoxp-1234567890-abcdef and app xapp-1-A0123-456-abcdef.'), 'bot [credential removed], user [credential removed] and app [credential removed].');
  assert.equal(redact('//registry.npmjs.org/:_authToken=npm_abcdefghijklmnopqrstuvwxyz0123456789'), '//registry.npmjs.org/:_authToken=[credential removed]');
  assert.equal(redact('key:\n-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmU\nAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtz\n-----END OPENSSH PRIVATE KEY-----\nend'), 'key:\n[private key removed]\nend');
  // A key cut before its last line loses the lines it has, and the prose after it stays.
  assert.equal(redact('-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmU\nAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtz\n\nThen the text went on.'), '[private key removed]\n\nThen the text went on.');
});

test('JSON stays JSON, and a second pass changes nothing, for every form', () => {
  const texts = [
    'mysql --password=hunter2 -u root', 'mysql --password hunter2', 'run --token "a b"', 'password: hunter2', 'api_key = "abc def"', 'Authorization: Basic dXNlcjpodW50ZXIy',
    'xo' + 'xb-1234567890-abcdefABCDEF', 'npm_abcdefghijklmnopqrstuvwxyz0123456789', 'export TOKEN=abc123', 'TOKEN="a \\" b"', 'DB_PASSWORD=ab\\cd', 'tool --password="a \\" b" next',
    '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmU\n-----END OPENSSH PRIVATE KEY-----', 'a\npassword: hunter2\nb', '{"password": "x"}', 'pass "quoted" TOKEN=abc"def', 'DB_PASSWORD=prefix"hunter2Suffix"', 'DB_PASSWORD=pre"hunter2 x"post next',
  ];
  for (const text of texts) {
    const once = redact(text);
    assert.notEqual(once, text, text);
    assert.equal(redact(once), once, text);
    assert.ok(!/hunter2|abc123|dXNlcjpodW50ZXIy|b3Blbn/.test(once), once);
    // The same text inside a JSON document, as a tool call or an export holds it.
    for (const document of [JSON.stringify({command: text, args: [text], n: 1}), JSON.stringify({command: text}, null, 2), JSON.stringify(JSON.stringify({command: text}))]) {
      const cut = redact(document);
      assert.doesNotThrow(() => JSON.parse(cut), `${text} -> ${cut}`);
      assert.equal(redact(cut), cut, text);
      assert.ok(!/hunter2|abc123|dXNlcjpodW50ZXIy|b3Blbn/.test(cut), cut);
    }
  }
});

test('a value that is part bare and part in quotes goes whole', () => {
  assert.equal(redact('DB_PASSWORD=prefix"s3cretSuffix"'), 'DB_PASSWORD=[removed]');
  assert.equal(redact('DB_PASSWORD=pre"s3cret x"post next'), 'DB_PASSWORD=[removed] next');
  assert.equal(redact('tool --token=ab"cd ef"gh -v'), 'tool --token=[removed] -v');
  // The quote that ends a JSON string is not the start of a quoted part.
  assert.equal(redact('{"cmd":"X_TOKEN=abc","b":"c"}'), '{"cmd":"X_TOKEN=[removed]","b":"c"}');
  assert.equal(redact('["X_TOKEN=abc","d"]'), '["X_TOKEN=[removed]","d"]');
});
