// node environments/source.test.mjs: the Folder | Git source of a new
// session in the web picker (pure helpers of client.js).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('./client.js', import.meta.url), 'utf8');
const stored = new Map();
let storageBroken = false;
const localStorage = {
	getItem: (k) => { if (storageBroken) throw new Error('denied'); return stored.has(k) ? stored.get(k) : null; },
	setItem: (k, v) => { if (storageBroken) throw new Error('denied'); stored.set(k, String(v)); },
	removeItem: (k) => stored.delete(k),
};
let plugin;
const window = { __ModuleLoader__: { load: (def) => { plugin = def.factory(() => ({ createElement: () => null })); } }, localStorage };
runInNewContext(source, { window });
const { repoSlug, modesOf, branchesOf, gitBody, gitChoice, sourceLine, readSources, writeSources } = plugin;
// Results come from another realm: compare as JSON.
const same = (a, b) => assert.equal(JSON.stringify(a), JSON.stringify(b));

// repoSlug: owner/repo or a github.com URL, the way the search box takes them.
for (const input of ['acme/vertex-harness', ' acme/vertex-harness ', 'https://github.com/acme/vertex-harness', 'https://github.com/acme/vertex-harness.git', 'github.com/acme/vertex-harness', 'https://www.github.com/acme/vertex-harness/tree/main/environments', 'git@github.com:acme/vertex-harness.git', 'ssh://git@github.com/acme/vertex-harness', 'https://github.com/acme/vertex-harness?tab=readme']) {
	assert.equal(repoSlug(input), 'acme/vertex-harness', input);
}
assert.equal(repoSlug('my.org/some_repo.js'), 'my.org/some_repo.js');
for (const input of ['', 'vertex-harness', 'https://gitlab.com/a/b', '../etc', 'a/..', 'a b/c', null, undefined]) assert.equal(repoSlug(input), null, String(input));

// modesOf: what the place offers; no `modes` from the server means both.
same(modesOf(null, {}), ['folder', 'git']);
same(modesOf(null, { defaultModes: ['git'] }), ['git']);
same(modesOf({ id: 'mac', kind: 'device' }, {}), ['folder', 'git']);
same(modesOf({ id: 'box', kind: 'ssh', modes: ['git'] }, {}), ['git']);
same(modesOf({ id: 'mac', modes: ['git', 'folder'] }, {}), ['folder', 'git'], 'Folder first, whatever the order');
same(modesOf({ id: 'odd', modes: ['nonsense'] }, {}), ['folder', 'git'], 'nothing known listed: both');
same(modesOf({ id: 'mac', modes: ['folder', 'git'] }, {}, true), ['git'], 'sandboxed: Git only');

// branchesOf: the server's list, or `main` alone when it cannot list them.
same(branchesOf(null), { defaultBranch: 'main', branches: [{ name: 'main', at: null, pr: null }], known: false });
const listed = branchesOf({ repo: 'a/b', defaultBranch: 'trunk', branches: [{ name: 'trunk', at: null, pr: null }, { name: 'feat', at: '2026-12-01T00:00:00Z', pr: { number: 7, state: 'open' } }, { name: '' }, null] });
assert.equal(listed.defaultBranch, 'trunk');
same(listed.branches.map((b) => b.name), ['trunk', 'feat']);
assert.equal(listed.known, true);
same(branchesOf({ defaultBranch: 'dev', branches: [{ name: 'x' }] }).branches.map((b) => b.name), ['dev', 'x'], 'the default branch is always listed');

// gitBody: what start and bind get.
assert.equal(gitBody({ repo: null }), null);
same(gitBody({ repo: 'a/b', branch: null, newBranch: true }), { repo: 'a/b', newBranch: true });
same(gitBody({ repo: 'a/b', branch: 'dev', newBranch: false }), { repo: 'a/b', branch: 'dev', newBranch: false });
same(gitBody({ repo: 'a/b' }), { repo: 'a/b', newBranch: true }, 'newBranch defaults to on');

// gitChoice: git-pr-status's choice for the same pick.
same(gitChoice({ repo: 'a/b', newBranch: true }, 'main'), { mode: 'new', base: 'main' });
same(gitChoice({ repo: 'a/b', branch: 'dev', newBranch: true }, 'main'), { mode: 'new', base: 'dev' });
same(gitChoice({ repo: 'a/b', branch: 'dev', newBranch: false }, 'main'), { mode: 'existing', branch: 'dev' });
same(gitChoice({ repo: 'a/b', newBranch: false }, 'main'), { mode: 'existing', branch: 'main' }, 'the default branch itself, as the server records it');
assert.equal(gitChoice({ repo: 'a/b', newBranch: true }, null), null, 'unknown default branch: no guess');

// sourceLine: the line under the composer.
const en = { 'place.server': 'the server', 'place.sandbox': 'a sandbox of its own', 'line.folder': 'Works in this folder as it is on {place}: your files, your branch, uncommitted changes included.', 'line.git.new': 'Clones {repo} on {place} and works on a new branch from {branch}.', 'line.git.same': 'Clones {repo} on {place} and works on {branch}.', 'line.git.sandbox.new': 'Clones {repo} in {place} and works on a new branch from {branch}.', 'line.git.sandbox.same': 'Clones {repo} in {place} and works on {branch}.', 'line.git.none': 'Pick a repository: it is cloned on {place} for this session.' };
const t = (k, vars = {}) => en[k].replace(/\{(\w+)\}/g, (_, v) => vars[v]);
const mac = { id: 'mac', kind: 'device', name: 'Mac mini: infra', device: { name: 'Mac mini' } };
assert.equal(sourceLine({ mode: 'git', source: { repo: 'acme/vertex-harness', branch: null, newBranch: true }, env: mac, defaultBranch: 'main' }, t), 'Clones acme/vertex-harness on Mac mini and works on a new branch from main.');
assert.equal(sourceLine({ mode: 'folder', source: {}, env: mac }, t), 'Works in this folder as it is on Mac mini: your files, your branch, uncommitted changes included.');
assert.equal(sourceLine({ mode: 'git', source: { repo: 'a/b', branch: 'dev', newBranch: false }, env: null }, t), 'Clones a/b on the server and works on dev.');
assert.equal(sourceLine({ mode: 'git', source: { repo: 'a/b', newBranch: true }, env: { name: 'Coder dev box' }, sandboxed: true, defaultBranch: null }, t), 'Clones a/b in a sandbox of its own and works on a new branch from main.');
assert.equal(sourceLine({ mode: 'git', source: { repo: null }, env: { name: 'Coder dev box' } }, t), 'Pick a repository: it is cloned on Coder dev box for this session.');

// readSources / writeSources: per place, and nothing breaks without storage.
same(readSources(), {});
writeSources({ default: { mode: 'git', repo: 'a/b', branch: 'dev', newBranch: false } });
same(readSources(), { default: { mode: 'git', repo: 'a/b', branch: 'dev', newBranch: false } });
stored.set('vertex.environments.source', 'not json');
same(readSources(), {});
stored.set('vertex.environments.source', '[1]');
same(readSources(), {});
storageBroken = true;
same(readSources(), {});
writeSources({ x: 1 });
console.log('ok environments source helpers');
