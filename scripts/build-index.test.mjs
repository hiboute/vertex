// scripts/build-index.mjs: the index it writes passes upstream's own parser
// (@deepseek-ai/dsh-plugin-market-index, installed with @deepseek-ai/dsh), pins each
// version to the commit it read, and refuses a bundle that is not ready to share.
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseMarketIndex, marketInstallTarget } from '@deepseek-ai/dsh-plugin-market-index';
import { buildIndex, canonicalRepo, gitSource, MAX_ICON_BYTES, SHARED } from './build-index.mjs';

const REPO = 'https://github.com/example/vertex';
const bundle = (over = {}) => ({
	name: '@vertex-harness/demo', version: '1.2.3', description: 'A demo bundle.', license: 'MIT', author: 'Someone',
	keywords: ['dsh-plugin', 'demo'], engines: { dsh: '>=0.2.2-rc.5 <0.2.3-beta.0' }, dsh: { bundle: { patch: './cordis.patch.yml' } }, ...over,
});

/** A git repository with one bundle folder, committed. */
function fixture(pkg = bundle(), { icon = '<svg xmlns="http://www.w3.org/2000/svg"/>', license = true } = {}) {
	const dir = mkdtempSync(join(tmpdir(), 'build-index-'));
	const folder = join(dir, 'plugins/demo/demo');
	mkdirSync(folder, { recursive: true });
	writeFileSync(join(folder, 'package.json'), JSON.stringify(pkg));
	writeFileSync(join(folder, 'README.md'), '# Demo\n');
	if (license) writeFileSync(join(folder, 'LICENSE'), 'MIT License\n');
	if (icon) writeFileSync(join(folder, 'icon.svg'), icon);
	const git = (...args) => execFileSync('git', args, { cwd: dir, env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_COMMITTER_DATE: '1765000000 +0000', GIT_AUTHOR_DATE: '1765000000 +0000' } });
	git('init', '-q');
	git('add', '.');
	git('commit', '-q', '-m', 'demo');
	return { dir, done: () => rmSync(dir, { recursive: true, force: true }) };
}
const DEMO = [{ dir: 'plugins/demo/demo', title: 'Demo', category: 'examples', labels: ['needs-server'] }];

test('the index parses with upstream parseMarketIndex and installs the pinned commit and folder', () => {
	const repo = fixture();
	try {
		const source = gitSource(repo.dir);
		const index = buildIndex({ repo: `git+${REPO}.git`, shared: DEMO, ...source });
		const parsed = parseMarketIndex(JSON.parse(JSON.stringify(index)), 'https://example.org/index.json');
		const [entry] = parsed.plugins;
		assert.equal(entry.name, '@vertex-harness/demo');
		assert.deepEqual(entry.metadata.labels, ['needs-server']);
		assert.equal(entry.metadata.category, 'examples');
		assert.deepEqual(entry.repository, { url: REPO, directory: 'plugins/demo/demo' });
		assert.match(entry.icon, /^data:image\/svg\+xml;base64,/);
		const [version] = entry.versions;
		assert.equal(version.version, '1.2.3');
		assert.equal(version.publishTimestamp, 1765000000, 'the commit time');
		assert.deepEqual(version.engines, { dsh: '>=0.2.2-rc.5 <0.2.3-beta.0' });
		assert.deepEqual(version.source, { type: 'git', url: REPO, commit: source.commit, path: 'plugins/demo/demo' });
		assert.equal(marketInstallTarget(entry.name, version).spec, `git+${REPO}.git#${source.commit}&path:/plugins/demo/demo`);
	} finally {
		repo.done();
	}
});

test('the files come from the commit, not from the working tree', () => {
	const repo = fixture();
	try {
		writeFileSync(join(repo.dir, 'plugins/demo/demo/package.json'), JSON.stringify(bundle({ version: '9.9.9' })));
		const index = buildIndex({ repo: REPO, shared: DEMO, ...gitSource(repo.dir) });
		assert.equal(index.plugins[0].versions[0].version, '1.2.3');
	} finally {
		repo.done();
	}
});

test('a bundle that is not ready to share is refused, with what it lacks', () => {
	const cases = [
		[bundle({ engines: undefined }), {}, /no engines\.dsh/],
		[bundle({ license: 'UNLICENSED' }), {}, /not MIT/],
		[bundle({ keywords: ['demo'] }), {}, /dsh-plugin/],
		[bundle({ dsh: undefined }), {}, /not a dsh bundle/],
		[bundle(), { license: false }, /no LICENSE/],
		[bundle(), { icon: `<svg>${'x'.repeat(MAX_ICON_BYTES)}</svg>` }, /icon\.svg is \d+ bytes/],
	];
	for (const [pkg, opts, error] of cases) {
		const repo = fixture(pkg, opts);
		try {
			assert.throws(() => buildIndex({ repo: REPO, shared: DEMO, ...gitSource(repo.dir) }), error);
		} finally {
			repo.done();
		}
	}
	assert.throws(() => buildIndex({ repo: REPO, commit: 'HEAD', time: 0, read: () => null, shared: DEMO }), /full lowercase SHA/);
	assert.throws(() => canonicalRepo('http://github.com/a/b'), /https/);
	assert.throws(() => canonicalRepo('https://user:pw@github.com/a/b'), /credentials/);
});

test('every shared bundle of this repository is ready at HEAD, and the whole index parses', () => {
	const root = new URL('..', import.meta.url).pathname;
	const index = buildIndex({ repo: REPO, ...gitSource(root) });
	assert.equal(index.plugins.length, SHARED.length);
	const parsed = parseMarketIndex(index, 'https://example.org/index.json');
	assert.deepEqual(parsed.plugins.map((p) => p.name).sort(), [...new Set(parsed.plugins.map((p) => p.name))].sort());
	for (const plugin of parsed.plugins) {
		assert.ok(plugin.versions[0].engines.dsh, `${plugin.name}: engines.dsh`);
		assert.ok(plugin.metadata.keywords.includes('dsh-plugin'), `${plugin.name}: dsh-plugin keyword`);
	}
});
