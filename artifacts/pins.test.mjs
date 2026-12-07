// Pins (a project's right panel) and share links (the gate's public /s/ door).
import assert from 'node:assert/strict';
import {mkdtemp, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createPins, TOKEN} from './pins.js';

async function world(t) {
  const home = await mkdtemp(join(tmpdir(), 'vertex-pins-'));
  t.after(() => rm(home, {recursive: true, force: true}));
  const items = new Map([['a1', {id: 'a1', title: 'Issue status', type: 'html', version: 2, updatedAt: '2026-12-07T00:00:00Z', projectId: 'p1'}], ['a2', {id: 'a2', title: 'Plan', type: 'markdown', version: 1, updatedAt: '2026-12-07T00:00:00Z', projectId: 'p1'}]]);
  const item = async (id) => { const a = items.get(id); if (!a) throw Object.assign(new Error('No such artifact.'), {status: 404}); return a; };
  return {home, items, pins: createPins({home, item})};
}

test('pins keep their order per project, refuse unknown artifacts and drop deleted ones', async (t) => {
  const {home, items, pins} = await world(t);
  assert.deepEqual(await pins.list('p1'), []);
  await pins.set('p1', 'a2', true);
  const after = await pins.set('p1', 'a1', true);
  assert.deepEqual(after.map((p) => p.title), ['Plan', 'Issue status']);
  assert.deepEqual((await pins.set('p1', 'a2', true)).map((p) => p.id), ['a1', 'a2'], 'pinning again moves it last, once');
  await assert.rejects(pins.set('p1', 'nope', true), /No such artifact/);
  await assert.rejects(pins.list(''), /projectId/);
  assert.deepEqual(await pins.pinnedIn('a1'), ['p1']);
  items.delete('a2');
  assert.deepEqual((await pins.list('p1')).map((p) => p.id), ['a1']);
  assert.deepEqual(await pins.set('p1', 'a1', false), []);
  assert.equal((await stat(join(home, 'artifacts', 'pins.json'))).mode & 0o777, 0o600);
});

test('a share link opens the artifact until it is stopped; sharing again makes a new link', async (t) => {
  const {home, pins} = await world(t);
  assert.deepEqual(await pins.shareOf('a1'), {access: 'private'});
  const one = await pins.share('a1', 'link');
  assert.equal(one.access, 'link');
  assert.match(one.token, TOKEN);
  assert.equal((await pins.share('a1', 'link')).token, one.token, 'sharing twice keeps the link');
  assert.equal((await pins.byToken(one.token)).id, 'a1');
  assert.equal(await pins.byToken('x'.repeat(40)), null);
  assert.equal(await pins.byToken('../../etc'), null);
  assert.deepEqual(await pins.share('a1', 'private'), {access: 'private'});
  assert.equal(await pins.byToken(one.token), null, 'the old link stops at once');
  const two = await pins.share('a1', 'link');
  assert.notEqual(two.token, one.token);
  await assert.rejects(pins.share('nope', 'link'), /No such artifact/);
  await assert.rejects(pins.share('a1', 'public'), /link/);
  // A new store reads the same file (a dsh restart).
  const again = createPins({home, item: async (id) => ({id, title: 'x'})});
  assert.equal((await again.byToken(two.token)).id, 'a1');
});
