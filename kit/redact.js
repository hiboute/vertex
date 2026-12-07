/**
 * kit/redact.js: takes recognizable credential material out of a text before
 * it is shown, exported or downloaded. One source for the gate, the core
 * bundles and the plugins.
 */
// A value after NAME= or a flag: in quotes (all of it, spaces included, an
// escaped quote too), in the escaped quotes of a JSON string, or bare. A bare
// value stops at a quote and takes a backslash with what follows it, so a JSON
// string that holds it stays a JSON string. A quoted part glued to it, as in
// prefix"rest", belongs to it: the quote that ends a JSON string is followed by
// a space, a comma, a colon or a bracket, never by the rest of a value.
const VALUE = String.raw`"(?:[^"\\\n]|\\.)*"?|'[^'\n]*'|\\"[^"\n]*?\\"|(?:(?:[^\s,;"\\]|\\.)+(?:"(?=[^\s,:}\]"])(?:[^"\\\n]|\\.)*")?)+`;
const ENV_PAIR = new RegExp(String.raw`\b((?:[A-Z][A-Z0-9_]*)?(?:TOKEN|SECRET|PASSWORD|API_KEY))\s*[=:]\s*(?:${VALUE})`, 'g');
const SECRET_WORD = String.raw`(?:password|passwd|secret|token|api[_-]?key)`;
// --password=value, and --password value when the value looks like one.
const FLAG = new RegExp(String.raw`(?<![\w-])(--(?:[a-z0-9]+-)*${SECRET_WORD})(=|[ \t]+)(${VALUE})`, 'gi');
// A whole line that is one setting, as in YAML, an ini file or a header:
// `password: hunter2`, `db.password = "a b"`, `- api_key: abc # note`. A line of
// prose has words before the name or several after it, and is left alone. A
// line also starts and ends where a JSON string does, or at its written \n.
const SETTING = new RegExp(String.raw`(?:^|(?<=\\n)|(?<="))([ \t]*(?:-[ \t]+|export[ \t]+)?[A-Za-z0-9_.-]*${SECRET_WORD}[ \t]*[:=][ \t]*)(?:(?:"(?:[^"\\\n]|\\.)*"|'[^'\n]*'|\\"[^"\n]*?\\")([ \t]*,?[ \t]*(?:#[^"\\\n]*)?)|([^\s"'` + '`' + String.raw`(){}\[\]<>,;\\]+)([ \t]*(?:#[^"\\\n]*)?))(?=\r?$|\\+[nr]|\\*")`, 'gim');
const NOT_A_VALUE = /^(?:true|false|null|none|nil|yes|no|on|off|~|string|str|number|boolean|bool|required|optional)$/i;
const looksSecret = (value) => /^(?:"|'|\\")/.test(value) || /[0-9!@#$%^&*_+=\/~]/.test(value) || value.length >= 16;

// These patterns redact recognizable credential material. This is a display
// precaution, not proof that arbitrary user prose is free of confidential data.
export function redact(value) {
  return String(value ?? '')
    // A private key of any kind (RSA, EC, OPENSSH), also one cut before its last line.
    .replace(/-----BEGIN [^-\n]*PRIVATE KEY-----(?:[\s\S]*?-----END [^-\n]*PRIVATE KEY-----|(?:(?:\s|\\[nr])+[A-Za-z0-9+\/=]{16,})*)/g, '[private key removed]')
    // Tokens with a known shape: GitHub, OpenAI style, AWS, Slack, npm.
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]{15,}|github_pat_[A-Za-z0-9_]{15,}|sk-[A-Za-z0-9_-]{16,}|AKIA[A-Z0-9]{16}|xox[abeoprs]-[A-Za-z0-9-]{10,}|xapp-[A-Za-z0-9-]{10,}|npm_[A-Za-z0-9]{20,})\b/g, '[credential removed]')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+\/-]{12,}/gi, '$1[removed]')
    // Authorization: Basic <user:password in base64>, as a header or a JSON field.
    .replace(/\b(Authorization"?\s*[:=]\s*["']?Basic\s+)[A-Za-z0-9+\/_-]{4,}={0,2}/gi, '$1[removed]')
    // user:password@ in an address (a database URL, a git remote).
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/[^\s\/:@]*):[^\s\/@]+@/gi, '$1:[removed]@')
    // A JSON field such as "api_key": "..." or "refreshToken": "...": the value goes, the field stays.
    .replace(/("[A-Za-z0-9_-]*(?:token|secret|password|api[_-]?key)"\s*:\s*")(?:[^"\\]|\\.)+(?=")/gi, '$1[removed]')
    // NAME=value, also a bare PASSWORD= or TOKEN=. The JSON form is handled above, so it stays JSON.
    .replace(ENV_PAIR, '$1=[removed]')
    .replace(FLAG, (all, flag, gap, found) => (gap === '=' || (!found.startsWith('-') && looksSecret(found)) ? `${flag}${gap}[removed]` : all))
    .replace(SETTING, (all, head, quotedTail, bare, bareTail) => (bare === undefined ? `${head}[removed]${quotedTail}` : NOT_A_VALUE.test(bare) ? all : `${head}[removed]${bareTail}`));
}
