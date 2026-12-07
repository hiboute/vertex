import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import test from 'node:test';
import {safeNext} from './next.mjs';
import {existsSync, readFileSync} from 'node:fs';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createPushGate} from './push.mjs';
import {MANIFEST, SHORTCUTS, WORKER, createPwa} from './pwa.mjs';
import {createShareBox} from './share.mjs';
import {PAGE_JS} from './pwa-client.mjs';
import {ACCOUNT_JS} from './pages.mjs';

/** One request to `handle`, as the gate makes it: `{handled, status, headers, body, json}`. */
async function ask(pwa, {method = 'GET', path, me = null, trusted = false, body, headers = {}}) {
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]), {method, headers});
  const out = {status: 0, headers: {}, body: ''};
  const res = {writeHead(status, head) { out.status = status; out.headers = head ?? {}; }, end(text) { out.body = text == null ? '' : String(text); }};
  out.handled = await pwa.handle(req, res, {me, url: new URL(path, 'https://harness.example'), trusted});
  try { out.json = JSON.parse(out.body); } catch { out.json = null; }
  return out;
}

const ada = {login: 'ada', role: 'member'};

test('the number for the icon is read by a signed-in person, and cleared from our own pages only', async () => {
  const looked = [];
  let count = 3;
  const pwa = createPwa({badge: async (user) => ({count: user.login === 'ada' ? count : 0}), seen: (login, how) => looked.push(how?.away ? `${login} (left)` : login)});
  assert.equal((await ask(pwa, {path: '/__harness/api/other'})).handled, false);
  assert.equal((await ask(pwa, {path: '/__harness/api/badge'})).status, 401);
  const read = await ask(pwa, {path: '/__harness/api/badge', me: ada});
  assert.deepEqual([read.handled, read.status, read.json, read.headers['cache-control']], [true, 200, {count: 3}, 'no-store']);
  count = 250;
  assert.deepEqual((await ask(pwa, {path: '/__harness/api/badge', me: ada})).json, {count: 99});
  count = -4;
  assert.deepEqual((await ask(pwa, {path: '/__harness/api/badge', me: ada})).json, {count: 0});

  assert.equal((await ask(pwa, {method: 'POST', path: '/__harness/api/badge', me: ada, body: {action: 'seen'}})).status, 403);
  assert.equal((await ask(pwa, {method: 'POST', path: '/__harness/api/badge', body: {action: 'seen'}, trusted: true})).status, 401);
  assert.equal((await ask(pwa, {method: 'POST', path: '/__harness/api/badge', me: ada, trusted: true, body: {action: 'other'}})).status, 400);
  assert.equal((await ask(pwa, {method: 'POST', path: '/__harness/api/badge', me: ada, trusted: true, body: 'not json'})).status, 400);
  assert.equal((await ask(pwa, {method: 'DELETE', path: '/__harness/api/badge', me: ada, trusted: true})).status, 405);
  assert.deepEqual(looked, []);
  assert.deepEqual((await ask(pwa, {method: 'POST', path: '/__harness/api/badge', me: ada, trusted: true, body: {action: 'seen'}})).json, {count: 0});
  assert.deepEqual(looked, ['ada']);
  // A page that was just left says so: the number is cleared, and it is not a page in front (gate/push.mjs).
  assert.deepEqual((await ask(pwa, {method: 'POST', path: '/__harness/api/badge', me: ada, trusted: true, body: {action: 'seen', away: true}})).json, {count: 0});
  for (const away of ['true', 1, {}, null, false]) await ask(pwa, {method: 'POST', path: '/__harness/api/badge', me: ada, trusted: true, body: {action: 'seen', away}});
  assert.deepEqual(looked, ['ada', 'ada (left)', 'ada', 'ada', 'ada', 'ada', 'ada']);

  // A count that cannot be read is zero, not an error on the page.
  const broken = createPwa({badge: async () => { throw new Error('feed 502'); }});
  assert.deepEqual((await ask(broken, {path: '/__harness/api/badge', me: ada})).json, {count: 0});
});

/** Runs the page script in a page made of what it touches. */
function page({badging = true, visibility = 'visible', count = 2} = {}) {
  const calls = [], set = [], bodies = [], listeners = {};
  let tick = null;
  const navigator = badging ? {setAppBadge: async (n) => { set.push(n); }, clearAppBadge: async () => { set.push(0); }} : {};
  const document = {visibilityState: visibility, addEventListener: (name, handler) => { listeners[name] = handler; }};
  const fetch = async (url, options = {}) => { calls.push(`${options.method ?? 'GET'} ${url}`); if (options.body) bodies.push(JSON.parse(options.body)); return {ok: true, json: async () => ({count})}; };
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  new Function('window', 'navigator', 'document', 'fetch', 'setInterval', 'clearInterval', 'location', PAGE_JS)({}, navigator, document, fetch, (handler) => { tick = handler; return 1; }, () => { tick = null; }, {hash: '', replace() {}});
  return {calls, set, bodies, document, settle, turn: (state) => { document.visibilityState = state; listeners.visibilitychange?.(); }, minute: () => tick?.(), polling: () => Boolean(tick)};
}

test('the page clears the number while it is looked at and sets it while it is away', async () => {
  const view = page();
  await view.settle();
  assert.deepEqual(view.set, [0]);
  assert.deepEqual(view.calls, ['POST /__harness/api/badge']);
  assert.equal(view.polling(), false);

  // Left: what was on screen is seen, then the number is read every minute.
  view.turn('hidden');
  await view.settle();
  assert.deepEqual(view.calls, ['POST /__harness/api/badge', 'POST /__harness/api/badge']);
  assert.equal(view.polling(), true);
  assert.deepEqual(view.bodies, [{action: 'seen', away: false}, {action: 'seen', away: true}], 'a page that was left does not say it is in front');
  view.minute();
  await view.settle();
  assert.deepEqual(view.set, [0, 0, 2]);
  assert.equal(view.calls.at(-1), 'GET /__harness/api/badge');

  // Back: zero again, and no more reading.
  view.turn('visible');
  await view.settle();
  assert.equal(view.set.at(-1), 0);
  assert.equal(view.polling(), false);
  assert.deepEqual(view.bodies.at(-1), {action: 'seen', away: false});
  // Opened in a tab that is not shown: not in front either.
  const behind = page({visibility: 'hidden'});
  await behind.settle();
  assert.deepEqual(behind.bodies, [{action: 'seen', away: true}]);
});

test('a browser without the Badging API is left alone', async () => {
  const view = page({badging: false});
  await view.settle();
  assert.deepEqual(view.calls, []);
  assert.deepEqual(view.set, []);
  view.turn('hidden');
  assert.equal(view.polling(), false);
});

test('something shared after sign-in moves on to the Capture form', () => {
  const run = (hash) => { const went = []; new Function('window', 'navigator', 'document', 'location', PAGE_JS)({__harnessBadge: true}, {}, {}, {hash, replace: (to) => went.push(to)}); return went; };
  assert.deepEqual(run(''), []);
  assert.deepEqual(run('#vx-open=s1'), []);
  assert.deepEqual(run('#vx-share=' + encodeURIComponent('title=A+b&url=https%3A%2F%2Fexample.com%2F%23top')), ['/__harness/share?title=A+b&url=https%3A%2F%2Fexample.com%2F%23top']);
  assert.deepEqual(run('#vx-share=' + encodeURIComponent('text=a#b')), ['/__harness/share?text=a%23b'], 'always the Capture form, whatever follows');
  assert.deepEqual(run('#vx-share=%E0%A4%A'), []);
});

test('the page script rides with account.js and has no em dash', () => {
  assert.ok(ACCOUNT_JS.endsWith(PAGE_JS));
  assert.doesNotThrow(() => new Function(ACCOUNT_JS));
  assert.doesNotMatch(PAGE_JS, /\u2014/);
});

const form = (parts, boundary = 'XbOuNdArY') => ({
  type: `multipart/form-data; boundary=${boundary}`,
  body: Buffer.concat([...parts.flatMap((part) => [Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${part.name}"${part.filename ? `; filename="${part.filename}"` : ''}\r\n\r\n`), Buffer.from(part.data), Buffer.from('\r\n')]), Buffer.from(`--${boundary}--\r\n`)]),
});
const post = (pwa, {me, parts, headers = {}}) => { const {type, body} = form(parts); return ask(pwa, {method: 'POST', path: '/__harness/share', me, body, headers: {'content-type': type, 'content-length': String(body.length), ...headers}}); };

test('the manifest and its icons are served without sign-in, and name the share target', async () => {
  const pwa = createPwa();
  const out = await ask(pwa, {path: '/__harness/manifest.webmanifest'});
  assert.deepEqual([out.status, out.headers['content-type']], [200, 'application/manifest+json; charset=utf-8']);
  const manifest = JSON.parse(out.body);
  assert.deepEqual(manifest, JSON.parse(MANIFEST));
  assert.deepEqual([manifest.id, manifest.start_url, manifest.scope], ['/', '/', '/']);
  assert.deepEqual([manifest.share_target.action, manifest.share_target.method, manifest.share_target.enctype], ['/__harness/share', 'POST', 'multipart/form-data']);
  assert.deepEqual([manifest.share_target.params.title, manifest.share_target.params.text, manifest.share_target.params.url, manifest.share_target.params.files[0].name], ['title', 'text', 'url', 'files']);
  // Every icon it names is one the gate serves to anyone (the svg comes from gate/pages.mjs).
  for (const icon of manifest.icons) {
    assert.ok(icon.src.startsWith('/__harness/'), icon.src);
    if (icon.type !== 'image/png') continue;
    const image = await ask(pwa, {path: icon.src});
    assert.deepEqual([image.status, image.headers['content-type']], [200, 'image/png'], icon.src);
  }
  assert.equal((await ask(pwa, {path: '/__harness/icon.png'})).status, 200, 'the icon of a notification');
  assert.equal((await ask(pwa, {path: '/__harness/constructor'})).handled, false);
});

test('the shortcuts on the icon: four, with icons the gate serves, each leading to its place, through sign-in when signed out', async () => {
  const pwa = createPwa();
  const manifest = JSON.parse((await ask(pwa, {path: '/__harness/manifest.webmanifest'})).body);
  assert.deepEqual(manifest.shortcuts.map((shortcut) => shortcut.name), ['New chat', 'Capture', 'Missions', 'Today']);
  // What sign-in accepts as `next` (gate/next.mjs `safeNext`): a path of the app itself.
  const client = readFileSync(new URL('../workbench/client.js', import.meta.url), 'utf8');
  const places = {};
  for (const shortcut of manifest.shortcuts) {
    assert.ok(shortcut.url.startsWith(manifest.scope) && shortcut.short_name && shortcut.description, shortcut.name);
    assert.doesNotMatch(JSON.stringify(shortcut), /\u2014/);
    for (const icon of shortcut.icons) {
      assert.ok(existsSync(new URL(`../vertex-brand/brand/${icon.src.slice('/__harness/'.length)}`, import.meta.url)), `${icon.src} is a file of vertex-brand/brand/`);
      assert.deepEqual([(await ask(pwa, {path: icon.src})).status, icon.type], [200, 'image/png'], icon.src);
    }
    const signedIn = await ask(pwa, {path: shortcut.url, me: ada}), signedOut = await ask(pwa, {path: shortcut.url});
    assert.deepEqual([signedIn.handled, signedIn.status, signedOut.status, signedOut.headers['cache-control']], [true, 303, 303, 'no-store'], shortcut.name);
    const login = new URL(signedOut.headers.location, 'https://harness.example'), next = login.searchParams.get('next');
    assert.equal(login.pathname, '/__harness/login');
    assert.equal(safeNext(next), next, `${shortcut.name}: sign-in takes this next as it is`);
    places[shortcut.name] = [signedIn.headers.location, next];
  }
  assert.deepEqual(places, {
    'New chat': ['/#vx-new=1', '/#vx-new=1'],
    Capture: ['/__harness/share', '/#vx-share=new%3D1'],
    Missions: ['/#vx-panel=missions', '/#vx-panel=missions'],
    Today: ['/#vx-panel=workbench', '/#vx-panel=workbench'],
  });
  assert.deepEqual(Object.keys(SHORTCUTS), manifest.shortcuts.map((shortcut) => new URL(shortcut.url, 'https://harness.example').searchParams.get('to')));
  // The page reads each mark: the app's own for a panel and a new chat, the gate's own for Capture.
  assert.ok(client.includes("location.hash==='#vx-new=1'") && client.includes('ctx.uiWorkspace.startSession()'));
  assert.match('#vx-panel=workbench', /^#vx-(open|panel)=([\w.:-]{1,160})$/);
  assert.ok(client.includes('/^#vx-(open|panel)=([\\w.:-]{1,160})$/'));
  for (const [dir, panel] of [['today', 'workbench']]) assert.ok(readFileSync(new URL(`../${dir}/client.js`, import.meta.url), 'utf8').replace(/\s+/g, '').includes(`name:'sidebar.panellist',id:'${panel}'`), `${panel} is a panel of the app`);
  // The Capture mark comes back from sign-in and the page moves on to the empty form.
  let moved = null;
  new Function('window', 'navigator', 'document', 'fetch', 'setInterval', 'clearInterval', 'location', PAGE_JS)({}, {}, {visibilityState: 'visible', addEventListener() {}}, async () => ({ok: false}), () => 1, () => {}, {hash: '#vx-share=new%3D1', replace(to) { moved = to; }});
  assert.equal(moved, '/__harness/share?new=1');
  const form = await ask(pwa, {path: moved, me: ada});
  assert.equal(form.status, 200);
  assert.match(form.body, /Capture a task/);
  assert.match(form.body, /id="title" maxlength="160" value=""/);

  // Anything else goes to the app, never elsewhere; only reading is allowed.
  for (const to of ['nope', 'constructor', '//evil.example', '']) assert.equal((await ask(pwa, {path: `/__harness/go?to=${encodeURIComponent(to)}`, me: ada})).headers.location, '/');
  assert.equal((await ask(pwa, {path: '/__harness/go?to=//evil.example'})).headers.location, '/__harness/login?next=%2F');
  assert.equal((await ask(pwa, {method: 'POST', path: '/__harness/go?to=new', me: ada})).status, 405);
});

test('a share from another app is kept for its person and shown in the Capture form', async () => {
  const box = createShareBox(), sent = [];
  const pwa = createPwa({box, capture: async (user, body) => { sent.push({login: user.login, ...body}); return {status: 200, value: {capture: {sessionId: 'sess-1', status: 'queued'}}}; }});
  const arrived = await post(pwa, {me: ada, parts: [{name: 'title', data: 'A page'}, {name: 'text', data: 'https://example.com/post'}, {name: 'files', filename: 'photo.jpg', data: 'JPEG'}]});
  assert.equal(arrived.status, 303);
  const id = /^\/__harness\/share\?id=([0-9a-f-]{36})$/.exec(arrived.headers.location)?.[1];
  assert.ok(id, arrived.headers.location);

  const shown = await ask(pwa, {path: `/__harness/share?id=${id}`, me: ada});
  assert.equal(shown.status, 200);
  assert.match(shown.headers['content-type'], /text\/html/);
  assert.equal(shown.headers['cache-control'], 'no-store');
  assert.match(shown.body, /id="title"[^>]* value="A page"/);
  assert.match(shown.body, /id="url"[^>]* value="https:\/\/example\.com\/post"/);
  assert.match(shown.body, /<li><span>photo\.jpg<\/span>/);
  // Someone else with the id sees an empty form and a note, not her draft.
  const other = await ask(pwa, {path: `/__harness/share?id=${id}`, me: {login: 'bob'}});
  assert.doesNotMatch(other.body, /photo\.jpg|A page/);
  assert.match(other.body, /no longer kept here/);

  // "Create session" goes through Capture, with what she changed and the kept file.
  const refused = await ask(pwa, {method: 'POST', path: '/__harness/api/share', me: ada, body: {action: 'send', id}});
  assert.equal(refused.status, 403);
  assert.equal((await ask(pwa, {method: 'POST', path: '/__harness/api/share', trusted: true, body: {action: 'send', id}})).status, 401);
  assert.equal((await ask(pwa, {method: 'POST', path: '/__harness/api/share', me: {login: 'bob'}, trusted: true, body: {action: 'send', id, text: 'x'}})).status, 410);
  const done = await ask(pwa, {method: 'POST', path: '/__harness/api/share', me: ada, trusted: true, body: {action: 'send', id, requestId: 'r'.repeat(20), title: 'Read this', text: 'And sum it up', url: 'https://example.com/post', workspaceId: 'w1'}});
  assert.deepEqual([done.status, done.json], [200, {sessionId: 'sess-1'}]);
  assert.deepEqual(sent, [{login: 'ada', requestId: 'r'.repeat(20), title: 'Read this', text: 'And sum it up', url: 'https://example.com/post', workspaceId: 'w1', files: [{name: 'photo.jpg', data: Buffer.from('JPEG').toString('base64')}]}]);
  // Sent once: the draft is gone.
  assert.equal(box.size, 0);
  // The answer was lost on the way and the form sends the same request again: the same session, and nothing is captured twice.
  const again = await ask(pwa, {method: 'POST', path: '/__harness/api/share', me: ada, trusted: true, body: {action: 'send', id, requestId: 'r'.repeat(20), title: 'Read this', text: 'And sum it up'}});
  assert.deepEqual([again.status, again.json, sent.length], [200, {sessionId: 'sess-1'}, 1]);
  // Another person with the same request id gets nothing of it.
  assert.equal((await ask(pwa, {method: 'POST', path: '/__harness/api/share', me: {login: 'bob'}, trusted: true, body: {action: 'send', id, requestId: 'r'.repeat(20), text: 'x'}})).status, 410);
  assert.equal((await ask(pwa, {method: 'POST', path: '/__harness/api/share', me: ada, trusted: true, body: {action: 'send', id, text: 'x'}})).status, 410);

  // Without a draft (a link with the text in it): the form is filled from the address, and sent the same way.
  const typed = await ask(pwa, {path: '/__harness/share?title=T&text=Hello&url=https%3A%2F%2Fexample.com', me: ada});
  assert.match(typed.body, />Hello<\/textarea>/);
  const plain = await ask(pwa, {method: 'POST', path: '/__harness/api/share', me: ada, trusted: true, body: {action: 'send', text: 'Hello'}});
  assert.equal(plain.status, 200);
  assert.deepEqual([sent[1].title, sent[1].files, /^[0-9a-f-]{36}$/.test(sent[1].requestId)], ['Hello', [], true]);
});

test('what Capture refuses is said, and the draft stays for another try', async () => {
  const box = createShareBox();
  let answer = {status: 400, value: {error: 'Enter a valid HTTP or HTTPS URL.'}};
  const lines = [];
  const pwa = createPwa({box, log: (line) => lines.push(line), capture: async () => { if (answer instanceof Error) throw answer; return answer; }});
  const id = box.put('ada', {title: '', text: 'x', url: '', files: [], left: []});
  const send = (body) => ask(pwa, {method: 'POST', path: '/__harness/api/share', me: ada, trusted: true, body: {action: 'send', id, ...body}});
  assert.deepEqual([(await send({text: 'x'})).status, (await send({text: 'x'})).json], [400, {error: 'Enter a valid HTTP or HTTPS URL.'}]);
  answer = {status: 200, value: {capture: {status: 'failed', error: 'No model answered.'}}};
  assert.deepEqual([(await send({text: 'x'})).status, (await send({text: 'x'})).json.error], [502, 'No model answered.']);
  answer = {status: 503, value: {}};
  assert.equal((await send({text: 'x'})).json.error, 'The capture did not go through. Try again in a moment.');
  answer = new Error('connect ECONNREFUSED 127.0.0.1:4100');
  const down = await send({text: 'x'});
  assert.deepEqual([down.status, down.json.error], [502, 'The capture did not go through. Try again in a moment.']);
  assert.deepEqual(lines, ['share: connect ECONNREFUSED 127.0.0.1:4100'], 'the cause is in the log, not on the page');
  // Checked before Capture is asked.
  assert.equal((await send({text: '', title: ''})).status, 400);
  assert.equal((await send({text: 'x', url: 'javascript:alert(1)'})).status, 400);
  assert.equal((await ask(pwa, {method: 'POST', path: '/__harness/api/share', me: ada, trusted: true, body: {action: 'other'}})).status, 400);
  assert.equal(box.size, 1);
  // Cancel forgets it.
  assert.deepEqual((await ask(pwa, {method: 'POST', path: '/__harness/api/share', me: ada, trusted: true, body: {action: 'discard', id}})).json, {discarded: true});
  assert.equal(box.size, 0);
});

test('a share respects sign-in: nothing is kept for someone signed out, and another site cannot post one', async () => {
  const box = createShareBox();
  const pwa = createPwa({box});
  // Signed out with a short text: it rides through sign-in, the file does not.
  const out = await post(pwa, {me: null, parts: [{name: 'title', data: 'A page'}, {name: 'text', data: 'https://example.com/post'}]});
  assert.deepEqual([out.status, out.headers.location], [303, '/__harness/share?title=A+page&url=https%3A%2F%2Fexample.com%2Fpost']);
  const page = await ask(pwa, {path: out.headers.location});
  assert.match(page.body, /Sign in to capture this/);
  assert.match(page.body, /href="\/__harness\/login\?next=%2F%23vx-share%3Dtitle%253DA%252Bpage%2526url%253Dhttps%25253A%25252F%25252Fexample.com%25252Fpost"/);
  assert.doesNotMatch(page.body, /id="capture"/);
  // Signed out with files: the body is not read into memory at all.
  const heavy = form([{name: 'files', filename: 'a.bin', data: Buffer.alloc(200_000, 1)}]);
  const big = await ask(pwa, {method: 'POST', path: '/__harness/share', body: heavy.body, headers: {'content-type': heavy.type, 'content-length': String(heavy.body.length)}});
  assert.deepEqual([big.status, big.headers.location], [303, '/__harness/share?again=1&files=1']);
  assert.match((await ask(pwa, {path: big.headers.location})).body, /Sign in, then share it again\. Files are not kept/);
  assert.equal(box.size, 0);

  // From another site: refused, signed in or not.
  const cross = await post(pwa, {me: ada, parts: [{name: 'text', data: 'x'}], headers: {'sec-fetch-site': 'cross-site'}});
  assert.equal(cross.status, 403);
  assert.equal(box.size, 0);
  // Too large for a capture: said on the form, nothing kept.
  const huge = form([{name: 'files', filename: 'a.bin', data: Buffer.alloc(14 * 1024 * 1024, 1)}]);
  const over = await ask(pwa, {method: 'POST', path: '/__harness/share', me: ada, body: huge.body, headers: {'content-type': huge.type}});
  assert.deepEqual([over.status, over.headers.location], [303, '/__harness/share?large=1']);
  assert.match((await ask(pwa, {path: '/__harness/share?large=1', me: ada})).body, /too large to take/);
  assert.equal(box.size, 0);
  assert.equal((await ask(pwa, {method: 'PUT', path: '/__harness/share', me: ada})).status, 405);
});

test('the worker may watch the whole site, and the calm page is served to anyone, the same for everyone', async () => {
  const pwa = createPwa();
  const worker = await ask(pwa, {path: '/__harness/sw.js'});
  assert.deepEqual([worker.status, worker.headers['content-type'], worker.headers['service-worker-allowed'], worker.headers['cache-control']], [200, 'text/javascript; charset=utf-8', '/', 'no-cache']);
  assert.equal(worker.body, WORKER);
  assert.match(worker.body, /addEventListener\('push'/);
  assert.match(worker.body, /addEventListener\('fetch'/);
  const out = await ask(pwa, {path: '/__harness/offline'}), mine = await ask(pwa, {path: '/__harness/offline', me: ada});
  assert.equal(out.status, 200);
  assert.match(out.headers['content-type'], /text\/html/);
  assert.equal(out.body, mine.body);
  assert.match(PAGE_JS, /serviceWorker\.register\('\/__harness\/sw\.js', \{ scope: '\/' \}\)/);
});

test('the inbox: its page and its routes are for the signed-in person, and reading needs one of our own pages', async () => {
  const items = {ada: [
    {id: 'n2', kind: 'question', title: 'Question: <b>Plan</b>', body: 'Which one?', at: '2026-11-11T10:05:00.000Z', link: '/#vx-open=s2', read: false},
    {id: 'n1', kind: 'mission_done', title: 'Mission done', body: 'Nightly', at: '2026-11-10T08:00:00.000Z', link: '/#vx-panel=missions', read: false},
  ]};
  const asked = [];
  const inbox = {
    list: (user) => items[user.login] ?? [],
    read: (user, which) => { asked.push([user.login, which]); const hit = (items[user.login] ?? []).find((entry) => !entry.read && (entry.id === which.id || (which.kind && entry.kind === which.kind && which.tag === 'run:r1'))); if (hit) hit.read = true; return hit ? 1 : 0; },
    readAll: (user) => { const unread = (items[user.login] ?? []).filter((entry) => !entry.read); for (const entry of unread) entry.read = true; return unread.length; },
  };
  const pwa = createPwa({inbox}), bob = {login: 'bob', role: 'member'};

  // The page: sign-in first, then the list of this person only.
  const out = await ask(pwa, {path: '/__harness/inbox'});
  assert.deepEqual([out.handled, out.status, out.headers.location], [true, 303, '/__harness/login?next=%2F']);
  const mine = await ask(pwa, {path: '/__harness/inbox', me: ada});
  assert.deepEqual([mine.status, mine.headers['content-type'], mine.headers['cache-control'], mine.headers['x-frame-options']], [200, 'text/html; charset=utf-8', 'no-store', 'DENY']);
  assert.match(mine.body, /<li class="unread" data-id="n2"><a href="\/#vx-open=s2">/);
  assert.match(mine.body, /Question: &lt;b&gt;Plan&lt;\/b&gt;/);
  assert.match(mine.body, /2 unread\./);
  const theirs = await ask(pwa, {path: '/__harness/inbox', me: bob});
  assert.match(theirs.body, /Nothing yet\./);
  assert.doesNotMatch(theirs.body, /Mission done/);
  assert.equal((await ask(pwa, {method: 'POST', path: '/__harness/inbox', me: ada, trusted: true})).status, 405);

  // The routes.
  assert.equal((await ask(pwa, {path: '/__harness/api/inbox'})).status, 401);
  assert.deepEqual((await ask(pwa, {path: '/__harness/api/inbox', me: ada})).json, {items: items.ada, unread: 2});
  assert.deepEqual((await ask(pwa, {path: '/__harness/api/inbox', me: bob})).json, {items: [], unread: 0});
  assert.equal((await ask(pwa, {method: 'POST', path: '/__harness/api/inbox', me: ada, body: {action: 'readAll'}})).status, 403, 'another site may not mark anything');
  assert.equal((await ask(pwa, {method: 'POST', path: '/__harness/api/inbox', trusted: true, body: {action: 'readAll'}})).status, 401);
  assert.equal((await ask(pwa, {method: 'POST', path: '/__harness/api/inbox', me: ada, trusted: true, body: {action: 'other'}})).status, 400);
  assert.equal((await ask(pwa, {method: 'POST', path: '/__harness/api/inbox', me: ada, trusted: true, body: 'not json'})).status, 400);
  assert.equal((await ask(pwa, {method: 'DELETE', path: '/__harness/api/inbox', me: ada, trusted: true})).status, 405);
  assert.deepEqual(asked, []);
  assert.deepEqual((await ask(pwa, {method: 'POST', path: '/__harness/api/inbox', me: bob, trusted: true, body: {action: 'read', id: 'n2'}})).json, {changed: 0, unread: 0}, 'never the entry of someone else');
  assert.deepEqual((await ask(pwa, {method: 'POST', path: '/__harness/api/inbox', me: ada, trusted: true, body: {action: 'read', id: 'n2'}})).json, {changed: 1, unread: 1});
  // The worker of a device names the notice it opened.
  assert.deepEqual((await ask(pwa, {method: 'POST', path: '/__harness/api/inbox', me: ada, trusted: true, body: {action: 'read', kind: 'mission_done', tag: 'run:r1'}})).json, {changed: 1, unread: 0});
  assert.deepEqual(asked.at(-1), ['ada', {id: undefined, kind: 'mission_done', tag: 'run:r1'}]);
  items.ada[0].read = false;
  assert.deepEqual((await ask(pwa, {method: 'POST', path: '/__harness/api/inbox', me: ada, trusted: true, body: {action: 'readAll'}})).json, {changed: 1, unread: 0});
  assert.doesNotMatch((await ask(pwa, {path: '/__harness/inbox', me: ada})).body, /class="unread"/);
  // With `ids`: only those, and the answer counts what is still unread. A list that is not one of ids is refused.
  for (const entry of items.ada) entry.read = false;
  inbox.readAll = (user, ids) => { asked.push([user.login, 'readAll', ids]); const hit = (items[user.login] ?? []).filter((entry) => !entry.read && (!ids || ids.includes(entry.id))); for (const entry of hit) entry.read = true; return hit.length; };
  assert.deepEqual((await ask(pwa, {method: 'POST', path: '/__harness/api/inbox', me: ada, trusted: true, body: {action: 'readAll', ids: ['n1']}})).json, {changed: 1, unread: 1});
  assert.deepEqual(asked.at(-1), ['ada', 'readAll', ['n1']]);
  assert.deepEqual((await ask(pwa, {method: 'POST', path: '/__harness/api/inbox', me: ada, trusted: true, body: {action: 'readAll', ids: []}})).json, {changed: 0, unread: 1}, 'an empty list is not everything');
  for (const ids of ['n2', [7], null, Array.from({length: 501}, () => 'x')]) assert.equal((await ask(pwa, {method: 'POST', path: '/__harness/api/inbox', me: ada, trusted: true, body: {action: 'readAll', ids}})).status, 400);
  assert.equal(items.ada.filter((entry) => !entry.read).length, 1);
  assert.deepEqual((await ask(pwa, {method: 'POST', path: '/__harness/api/inbox', me: ada, trusted: true, body: {action: 'readAll'}})).json, {changed: 1, unread: 0});
  assert.deepEqual(asked.at(-1), ['ada', 'readAll', undefined]);

  // Without an inbox given (a test, an older gate): an empty page, and nothing breaks.
  assert.match((await ask(createPwa(), {path: '/__harness/inbox', me: ada})).body, /Nothing yet\./);
});

test('a shortcut address leads to a place of the harness and nowhere else, however it is written', async () => {
  const pwa = createPwa();
  const places = new Set(Object.values(SHORTCUTS).map((place) => place.at)), carried = new Set(Object.values(SHORTCUTS).map((place) => place.carried));
  const odd = ['to=//evil.example', 'to=%2F%2Fevil.example', 'to=%252F%252Fevil.example', 'to=/%5Cevil.example', 'to=https://evil.example/', 'to=%09new', 'to=new%00', 'to=NEW', 'to=new/../capture', 'to=__proto__', 'to=toString', 'to=hasOwnProperty',
    'to=nope&to=new', 'next=//evil.example', 'to[]=new', 'to=／／evil.example', 'to=x@evil.example', ''];
  for (const query of odd) {
    const signedIn = await ask(pwa, {path: `/__harness/go?${query}`, me: ada}), signedOut = await ask(pwa, {path: `/__harness/go?${query}`});
    assert.deepEqual([signedIn.status, signedIn.headers.location, signedOut.status, signedOut.headers.location], [303, '/', 303, '/__harness/login?next=%2F'], query);
  }
  // The first `to` is the one read, and what is added to the address goes nowhere.
  assert.equal((await ask(pwa, {path: '/__harness/go?to=missions&to=//evil.example&next=//evil.example', me: ada})).headers.location, '/#vx-panel=missions');
  assert.equal((await ask(pwa, {path: '/__harness/go?to=new&next=https://evil.example/'})).headers.location, '/__harness/login?next=%2F%23vx-new%3D1');
  for (const [to, place] of Object.entries(SHORTCUTS)) {
    assert.ok(place.at.startsWith('/') && !place.at.startsWith('//') && place.carried.startsWith('/#'), to);
    const signedIn = await ask(pwa, {path: `/__harness/go?to=${to}`, me: ada}), signedOut = await ask(pwa, {path: `/__harness/go?to=${to}`});
    assert.ok(places.has(signedIn.headers.location) && new URL(signedIn.headers.location, 'https://harness.example').origin === 'https://harness.example', to);
    const login = new URL(signedOut.headers.location, 'https://harness.example');
    assert.deepEqual([login.origin, login.pathname, [...login.searchParams.keys()], carried.has(login.searchParams.get('next'))], ['https://harness.example', '/__harness/login', ['next'], true], to);
    // Asked with HEAD (a browser that checks the address first): the same answer, and nothing else may be sent to it.
    assert.deepEqual([(await ask(pwa, {method: 'HEAD', path: `/__harness/go?to=${to}`, me: ada})).headers.location, (await ask(pwa, {method: 'HEAD', path: `/__harness/go?to=${to}`, me: ada})).body], [place.at, '']);
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) assert.equal((await ask(pwa, {method, path: `/__harness/go?to=${to}`, me: ada, trusted: true})).status, 405, `${method} ${to}`);
  }
  // It only sends the browser on: a place whose module is switched off is still refused by its own routes (gate.mjs).
  const gate = readFileSync(new URL('../gate.mjs', import.meta.url), 'utf8');
  assert.ok(gate.indexOf('switches.blocked(url.pathname)') > 0 && !/switches\.[a-z]+\([^)]*__harness\/go/.test(gate));
  // Paths beside it are not it.
  for (const path of ['/__harness/go/', '/__harness/go/new', '/__harness/goto', '/__harness/GO']) assert.equal((await ask(pwa, {path, me: ada})).handled, false, path);
});

test('the inbox of the gate, through its routes: each person reads and marks their own, never the one of someone else', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'pwa-inbox-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5}));
  const adaUser = {id: 1, login: 'ada', role: 'member'}, bob = {id: 2, login: 'bob', role: 'member'};
  let clock = Date.parse('2026-11-11T10:00:00Z');
  const make = () => createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0, send: async () => 201});
  let push = make();
  const wire = () => createPwa({badge: (user) => push.badge(user), seen: (login, how) => push.seen(login, how), inbox: push.inbox});
  let pwa = wire();
  const post = (me, body) => ask(pwa, {method: 'POST', path: '/__harness/api/inbox', me, trusted: true, body}), list = async (me) => (await ask(pwa, {path: '/__harness/api/inbox', me})).json;
  await push.notify(adaUser, {kind: 'weekly', title: 'Your week <script>alert(1)</script>', body: 'Five chats & "two" missions', tag: 'weekly:2026-11-09', panel: 'workbench'});
  clock += 1000;
  await push.notify(adaUser, {kind: 'budget', title: 'You used 80% of your tokens for today', body: '800 of 1,000 tokens.', tag: 'limit:80'});
  await push.notify(bob, {kind: 'weekly', title: 'Your week on the harness', body: 'One chat', tag: 'weekly:2026-11-09', panel: 'workbench'});
  const hers = await list(adaUser), his = await list(bob);
  assert.deepEqual([hers.unread, hers.items.map((entry) => entry.kind), his.unread, his.items.length], [2, ['budget', 'weekly'], 1, 1]);
  assert.deepEqual([(await ask(pwa, {path: '/__harness/api/badge', me: adaUser})).json, (await ask(pwa, {path: '/__harness/api/badge', me: bob})).json], [{count: 2}, {count: 1}]);
  // The page shows her entries as text, whatever they hold.
  const page = (await ask(pwa, {path: '/__harness/inbox', me: adaUser})).body;
  assert.match(page, /Your week &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(page, /Five chats &amp; &quot;two&quot; missions/);
  assert.equal(page.split('<script>').length, 2, 'the only script is the page\'s own');
  assert.doesNotMatch((await ask(pwa, {path: '/__harness/inbox', me: bob})).body, /80%|Five chats/);

  // Bob names her entry, by its id and by what it was about: nothing of hers changes.
  assert.deepEqual((await post(bob, {action: 'read', id: hers.items[0].id})).json, {changed: 0, unread: 1});
  assert.deepEqual((await post(bob, {action: 'read', kind: 'budget', tag: 'limit:80'})).json, {changed: 0, unread: 1});
  // Odd bodies mark nothing.
  for (const body of [{action: 'read'}, {action: 'read', id: ''}, {action: 'read', id: 7}, {action: 'read', id: ['x']}, {action: 'read', kind: 'weekly'}, {action: 'read', kind: 'weekly', tag: ''}, {action: 'read', kind: {}, tag: {}}, {action: 'read', id: '__proto__'}]) assert.deepEqual((await post(adaUser, body)).json, {changed: 0, unread: 2}, JSON.stringify(body));
  // The same tag under his own name is his own entry: reading it leaves hers.
  assert.deepEqual((await post(bob, {action: 'read', kind: 'weekly', tag: 'weekly:2026-11-09'})).json, {changed: 1, unread: 0});
  assert.deepEqual([(await list(adaUser)).unread, (await ask(pwa, {path: '/__harness/api/badge', me: adaUser})).json], [2, {count: 2}]);
  await push.notify(bob, {kind: 'budget', title: 'You used 80% of your tokens for today', body: '80 of 100 tokens.', tag: 'limit:80'});
  assert.deepEqual((await post(bob, {action: 'readAll'})).json, {changed: 1, unread: 0});
  assert.equal((await list(adaUser)).unread, 2);
  // She reads one: her number goes down by one, and it is the same after the gate restarts.
  assert.deepEqual((await post(adaUser, {action: 'read', id: hers.items[0].id})).json, {changed: 1, unread: 1});
  assert.deepEqual((await ask(pwa, {path: '/__harness/api/badge', me: adaUser})).json, {count: 1});
  await push.idle(); push.dispose(); push = make(); pwa = wire();
  assert.deepEqual([(await list(adaUser)).unread, (await ask(pwa, {path: '/__harness/api/badge', me: adaUser})).json, (await list(bob)).unread, (await ask(pwa, {path: '/__harness/api/badge', me: bob})).json], [1, {count: 1}, 0, {count: 0}]);
  // She looks at the app: zero on the icon, and the entry stays unread on the page, after a restart too.
  clock += 60_000;
  assert.deepEqual((await ask(pwa, {method: 'POST', path: '/__harness/api/badge', me: adaUser, trusted: true, body: {action: 'seen'}})).json, {count: 0});
  assert.deepEqual((await ask(pwa, {path: '/__harness/api/badge', me: adaUser})).json, {count: 0});
  await push.idle(); push.dispose(); push = make(); pwa = wire();
  assert.deepEqual([(await list(adaUser)).unread, (await ask(pwa, {path: '/__harness/api/badge', me: adaUser})).json], [1, {count: 0}]);
  await push.idle(); push.dispose();
});

test('quiet for a while is asked from the inbox routes, by the signed-in person, from our own pages only', async () => {
  const quiet = {ada: null}, hours = [1, 4, 8];
  const inbox = {list: () => [], read: () => 0, readAll: () => 0,
    quiet: async (user) => ({until: quiet[user.login] ?? null, hours}),
    setQuiet: async (user, value) => { if (value !== 0 && !hours.includes(value)) throw Object.assign(new Error('Choose 1, 4 or 8 hours of quiet.'), {status: 400}); quiet[user.login] = value ? `in ${value} h` : null; return {until: quiet[user.login], hours}; }};
  const pwa = createPwa({inbox});
  assert.deepEqual((await ask(pwa, {path: '/__harness/api/inbox', me: ada})).json, {items: [], unread: 0, quiet: {until: null, hours}});
  assert.equal((await ask(pwa, {method: 'POST', path: '/__harness/api/inbox', me: ada, body: {action: 'quiet', hours: 4}})).status, 403, 'another site may not silence anything');
  assert.equal((await ask(pwa, {method: 'POST', path: '/__harness/api/inbox', trusted: true, body: {action: 'quiet', hours: 4}})).status, 401);
  assert.equal(quiet.ada, null);
  assert.deepEqual((await ask(pwa, {method: 'POST', path: '/__harness/api/inbox', me: ada, trusted: true, body: {action: 'quiet', hours: 4}})).json, {quiet: {until: 'in 4 h', hours}});
  const refused = await ask(pwa, {method: 'POST', path: '/__harness/api/inbox', me: ada, trusted: true, body: {action: 'quiet', hours: 99}});
  assert.deepEqual([refused.status, refused.json], [400, {error: 'Choose 1, 4 or 8 hours of quiet.'}]);
  const page = (await ask(pwa, {path: '/__harness/inbox', me: ada})).body;
  assert.match(page, /id="quiet" class="quiet" data-until="in 4 h"/);
  assert.match(page, /Resume now/);
  assert.deepEqual((await ask(pwa, {method: 'POST', path: '/__harness/api/inbox', me: ada, trusted: true, body: {action: 'quiet', hours: 0}})).json, {quiet: {until: null, hours}});
  // An inbox with no such switch (no push gate behind it): the page has none, and the action is not known.
  const plain = createPwa({inbox: {list: () => [], read: () => 0, readAll: () => 0}});
  assert.doesNotMatch((await ask(plain, {path: '/__harness/inbox', me: ada})).body, /id="quiet"/);
  assert.equal((await ask(plain, {method: 'POST', path: '/__harness/api/inbox', me: ada, trusted: true, body: {action: 'quiet', hours: 4}})).status, 400);
});

test('quiet for a while through the routes of the gate: each person sets and reads their own, whatever the request names', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'pwa-quiet-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5}));
  const adaUser = {id: 1, login: 'ada', role: 'member'}, bob = {id: 2, login: 'bob', role: 'member'}, root2 = {id: 3, login: 'root', role: 'admin'};
  let clock = Date.parse('2026-11-11T10:00:00Z');
  const push = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0, send: async () => 201});
  const pwa = createPwa({inbox: push.inbox});
  const post = (me, body, trusted = true) => ask(pwa, {method: 'POST', path: '/__harness/api/inbox', me, trusted, body}), quietOf = async (me) => (await ask(pwa, {path: '/__harness/api/inbox', me})).json.quiet;
  // A request that names someone else silences its own sender only.
  const asked = await post(adaUser, {action: 'quiet', hours: 4, login: 'bob', id: 2, user: {id: 2, login: 'bob'}, owner: '2', key: '2'});
  assert.deepEqual([asked.status, asked.json], [200, {quiet: {until: '2026-11-11T14:00:00.000Z', hours: [1, 4, 8]}}]);
  assert.deepEqual(await quietOf(adaUser), {until: '2026-11-11T14:00:00.000Z', hours: [1, 4, 8]});
  for (const other of [bob, root2]) assert.deepEqual(await quietOf(other), {until: null, hours: [1, 4, 8]}, `@${other.login} is not quiet, and reads nothing of hers`);
  assert.doesNotMatch((await ask(pwa, {path: '/__harness/inbox', me: root2})).body, /2026-11-11T14/, 'an admin sees their own page');
  assert.match((await ask(pwa, {path: '/__harness/inbox', me: adaUser})).body, /data-until="2026-11-11T14:00:00\.000Z"/);
  // Nobody resumes for her: not an admin, not someone signed out, not another site.
  assert.equal((await post(root2, {action: 'quiet', hours: 0, login: 'ada', id: 1})).status, 200);
  assert.equal((await post(null, {action: 'quiet', hours: 0})).status, 401);
  assert.equal((await post(adaUser, {action: 'quiet', hours: 0}, false)).status, 403);
  assert.equal((await ask(pwa, {path: '/__harness/api/inbox', me: null})).status, 401);
  assert.equal((await quietOf(adaUser)).until, '2026-11-11T14:00:00.000Z');
  // What is not a number of hours on the list is refused, and changes nothing.
  for (const hours of [undefined, null, '4', 2, 4.5, -1, 1e9, true, [4], {}]) {
    const refused = await post(adaUser, {action: 'quiet', hours});
    assert.deepEqual([refused.status, refused.json], [400, {error: 'Choose 1, 4 or 8 hours of quiet.'}], JSON.stringify(hours) ?? 'nothing');
  }
  assert.equal((await quietOf(adaUser)).until, '2026-11-11T14:00:00.000Z');
  // Asked again, it counts from now; and it is over by itself.
  clock += 30 * 60_000;
  assert.equal((await post(adaUser, {action: 'quiet', hours: 1})).json.quiet.until, '2026-11-11T11:30:00.000Z');
  clock = Date.parse('2026-11-11T11:30:00Z');
  assert.equal((await quietOf(adaUser)).until, null);
  push.dispose();
});
