import assert from 'node:assert/strict';
import test from 'node:test';
import {validateCapture} from '../workbench/index.js';
import {MAX_FILE_BYTES, carryQuery, createShareBox, draftOf, fileName, isEmpty, parseMultipart, parseShared, sharePage, shareSignInPage, titleFor} from './share.mjs';

/** A form as a browser posts it. */
function multipart(parts, boundary = '----WebKitFormBoundaryAbC123') {
  const chunks = [];
  for (const part of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${part.name}"${part.filename !== undefined ? `; filename="${part.filename}"` : ''}\r\n${part.type ? `Content-Type: ${part.type}\r\n` : ''}\r\n`));
    chunks.push(Buffer.isBuffer(part.data) ? part.data : Buffer.from(String(part.data)), Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {body: Buffer.concat(chunks), type: `multipart/form-data; boundary=${boundary}`};
}

test('a share POST is read: fields, files with their bytes, and nothing else', () => {
  const bytes = Buffer.from([0, 255, 13, 10, 45, 45, 1, 2, 3]);
  const form = multipart([
    {name: 'title', data: 'Été à Paris'},
    {name: 'text', data: 'Line one\r\nLine two'},
    {name: 'url', data: 'https://example.com/a?b=1'},
    {name: 'files', filename: 'photo "1".jpg'.replace(/"/g, '%22'), type: 'image/jpeg', data: bytes},
    {name: 'files', filename: 'notes.txt', type: 'text/plain; charset=utf-8', data: 'hello'},
    {name: 'other', filename: 'x.bin', type: 'application/octet-stream', data: 'x'},
  ]);
  const raw = parseMultipart(form.body, form.type);
  assert.deepEqual(raw.fields, {title: ['Été à Paris'], text: ['Line one\r\nLine two'], url: ['https://example.com/a?b=1']});
  assert.deepEqual(raw.files.map((file) => [file.field, file.name, file.type, file.data.length]), [['files', 'photo "1".jpg', 'image/jpeg', 9], ['files', 'notes.txt', 'text/plain', 5], ['other', 'x.bin', 'application/octet-stream', 1]]);
  assert.ok(raw.files[0].data.equals(bytes));

  const shared = parseShared(form.body, form.type);
  assert.deepEqual([shared.title, shared.url, shared.files.length], ['Été à Paris', 'https://example.com/a?b=1', 2]);
  assert.deepEqual(parseShared(Buffer.from('title=A+b&text=c%0Ad&url=https%3A%2F%2Fexample.com'), 'application/x-www-form-urlencoded;charset=UTF-8'), {title: 'A b', text: 'c\nd', url: 'https://example.com', files: []});
  // Anything else, a missing boundary or a cut body: nothing, and no error.
  assert.deepEqual(parseShared(Buffer.from('{"title":"x"}'), 'application/json'), {title: '', text: '', url: '', files: []});
  assert.deepEqual(parseMultipart(form.body, 'multipart/form-data'), {fields: {}, files: []});
  assert.deepEqual(parseMultipart(form.body.subarray(0, 60), form.type), {fields: {}, files: []});
  assert.deepEqual(parseMultipart(Buffer.alloc(0), form.type), {fields: {}, files: []});
});

test('what apps send is tidied for the Capture form', () => {
  // Android: the address of the page comes as the text.
  assert.deepEqual(draftOf({title: 'A page', text: 'https://example.com/post', url: ''}), {title: 'A page', text: '', url: 'https://example.com/post', files: [], left: []});
  // A quote followed by its address: the text stays, the address is also the link.
  const quote = draftOf({text: '"A quote"\n https://example.com/q '});
  assert.deepEqual([quote.text, quote.url], ['"A quote"\n https://example.com/q', 'https://example.com/q']);
  // The same address twice is said once.
  assert.deepEqual(draftOf({text: 'https://example.com', url: 'https://example.com'}).text, '');
  // An address Capture would refuse stays as text.
  for (const bad of ['javascript:alert(1)', 'https://user:pw@example.com/', 'file:///etc/passwd', 'not a link']) {
    const draft = draftOf({title: 'T', url: bad});
    assert.deepEqual([draft.url, draft.text], ['', bad]);
  }
  // Bounded, on one line for the title, and without control characters.
  const long = draftOf({title: `A\ntitle\u0007 ${'x'.repeat(400)}`, text: 'y'.repeat(30_000)});
  assert.equal(long.title.length, 160);
  assert.ok(long.title.startsWith('A title x'));
  assert.equal(long.text.length, 20_000);
  assert.equal(isEmpty(draftOf({})), true);
  assert.equal(isEmpty(draftOf(undefined)), true);
  assert.equal(isEmpty(draftOf({title: null, text: 42})), false);
});

test('files beyond what Capture takes are left out, and the form says why', () => {
  const file = (name, size) => ({name, type: 'image/png', data: Buffer.alloc(size, 1)});
  const draft = draftOf({files: [file('a.png', 10), file('', 20), file('../../etc/passwd', 30), file('empty.txt', 0), file('big.bin', MAX_FILE_BYTES + 1), file('d.png', 5), file('e.png', 5), {name: 'odd', data: 'not bytes'}]});
  assert.deepEqual(draft.files.map((item) => [item.name, item.size]), [['a.png', 10], ['shared-file-2', 20], ['passwd', 30], ['d.png', 5]]);
  assert.deepEqual(draft.left, ['One file was left out: a file can be 8 MiB, and all of them 12 MiB.', 'One file was left out: a capture takes four files.', '2 empty files were left out.']);
  // 12 MiB in all.
  const heavy = draftOf({files: [file('1', 5 * 1024 * 1024), file('2', 5 * 1024 * 1024), file('3', 5 * 1024 * 1024), file('4', 1024)]});
  assert.deepEqual(heavy.files.map((item) => item.name), ['1', '2', '4']);
  assert.equal(fileName('C:\\Users\\ada\\report.pdf'), 'report.pdf');
  assert.equal(fileName('..'), 'shared-file-1');
  assert.equal(fileName('a\u0000b\n.txt'), 'ab.txt');
  assert.equal(fileName('x'.repeat(300) + '.pdf').length, 160);
  assert.ok(fileName('x'.repeat(300) + '.pdf').endsWith('.pdf'));
});

test('a tidied draft is one Capture accepts as it is', () => {
  const draft = draftOf({title: '', text: 'Read this\nhttps://example.com/a', files: [{name: 'dir/photo.jpg', type: 'image/jpeg', data: Buffer.from('jpeg')}]});
  const checked = validateCapture({requestId: 'a'.repeat(32), title: titleFor(draft), text: draft.text, url: draft.url, workspaceId: '', files: draft.files.map((file) => ({name: file.name, data: file.data.toString('base64')}))});
  assert.deepEqual([checked.title, checked.url, checked.files[0].name, checked.files[0].size], ['Read this', 'https://example.com/a', 'photo.jpg', 4]);
  assert.equal(titleFor(draftOf({title: 'Mine', text: 'x'})), 'Mine');
  assert.equal(titleFor(draftOf({text: 'https://www.example.com/a/b'})), 'Shared from www.example.com');
  assert.equal(titleFor(draftOf({files: [{name: 'scan.pdf', data: Buffer.from('x')}]})), 'scan.pdf');
  assert.equal(titleFor(draftOf({})), 'Shared item');
  assert.equal(titleFor(draftOf({text: `${'word '.repeat(40)}`})).length <= 80, true);
});

test('a draft waits for its own person only, a few minutes, a few at a time', () => {
  let clock = 1_000_000;
  const box = createShareBox({now: () => clock, ttlMs: 60_000, perPerson: 2, maxBytes: 100});
  const draft = (text, bytes = 0) => draftOf({text, files: bytes ? [{name: 'f', data: Buffer.alloc(bytes, 1)}] : []});
  const first = box.put('Ada', draft('one'));
  assert.match(first, /^[0-9a-f-]{36}$/);
  assert.equal(box.get('ada', first).text, 'one');
  assert.equal(box.get('bob', first), null, 'never someone else');
  assert.equal(box.drop('bob', first), false);
  assert.equal(box.get('ada', 'nope'), null);
  assert.equal(box.get('ada', undefined), null);
  // A third one of the same person pushes her oldest out.
  const second = box.put('ada', draft('two')), third = box.put('ada', draft('three'));
  assert.deepEqual([box.get('ada', first), box.get('ada', second).text, box.get('ada', third).text], [null, 'two', 'three']);
  // Memory is bounded for everyone together: the oldest goes.
  const heavy = box.put('bob', draft('', 95));
  assert.deepEqual([box.get('ada', second), box.get('ada', third)?.text, box.get('bob', heavy).files[0].size], [null, 'three', 95]);
  assert.equal(box.drop('bob', heavy), true);
  // After its time it is gone.
  clock += 59_999;
  assert.equal(box.get('ada', third).text, 'three');
  clock += 1;
  assert.equal(box.get('ada', third), null);
  assert.equal(box.size, 0);
});

test('the pages put what was shared in as text, never as markup', () => {
  const draft = draftOf({title: '"><script>alert(1)</script>', text: '</textarea><img src=x onerror=alert(2)>', url: 'https://example.com/?a="><b>', files: [{name: '<b>.png', data: Buffer.from('x')}]});
  const html = sharePage({draft, id: '</script><script>alert(3)</script>', notes: ['<i>note</i>']});
  assert.doesNotMatch(html, /<script>alert|<img src=x|<b>\.png|<i>note|"><b>/);
  assert.match(html, /&lt;b&gt;\.png/);
  assert.match(html, /value="https:\/\/example\.com\/\?a=&quot;&gt;&lt;b&gt;"/);
  assert.match(html, /const id = "\\u003c\/script>/);
  assert.match(html, /Create session/);
  // The script of the page is valid.
  assert.doesNotThrow(() => new Function(/<script>([\s\S]*)<\/script>/.exec(html)[1]));
  const signIn = shareSignInPage({next: '/#vx-share=text%3D"x"', hadFiles: true, carried: true});
  assert.match(signIn, /href="\/__harness\/login\?next=%2F%23vx-share%3Dtext%253D%22x%22"/);
  assert.match(signIn, /kept while you sign in\. Files are not kept/);
  assert.match(shareSignInPage({}), /Sign in, then share it again\./);
  assert.doesNotMatch(html + signIn, /\u2014/);
});

test('only a short text rides through sign-in', () => {
  const query = carryQuery(draftOf({title: 'T', text: 'x'.repeat(5000), url: 'https://example.com/a'}));
  assert.ok(query.length < 1000);
  assert.deepEqual([...new URLSearchParams(query).keys()], ['title', 'url', 'text']);
  assert.equal(carryQuery(draftOf({})), '');
  assert.equal(new URLSearchParams(carryQuery(draftOf({url: `https://example.com/${'a'.repeat(700)}`}))).has('url'), false);
});

test('what rides through sign-in is bounded as written, and a kept file is its own copy', () => {
  const carried = carryQuery({title: 'T', url: 'https://example.com/a', text: '\u6f22'.repeat(600)});
  assert.ok(carried.length <= 1400, String(carried.length));
  assert.ok(new URLSearchParams(carried).get('text').length >= 50);
  assert.equal(new URLSearchParams(carryQuery({text: 'plain words '.repeat(40)})).get('text').length, 480);
  const whole = Buffer.alloc(1024, 1), draft = draftOf({text: 'x', files: [{name: 'a.txt', type: 'text/plain', data: whole.subarray(10, 20)}]});
  assert.notEqual(draft.files[0].data.buffer, whole.buffer);
  assert.equal(draft.files[0].data.length, 10);
});
