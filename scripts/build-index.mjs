// Writes an upstream DeepSeek Harness plugin index (format 1, @deepseek-ai/dsh-plugin-market-index)
// for the bundles of this repository (plugins/README.md):
//   node scripts/build-index.mjs --repo https://github.com/<owner>/<repo> [--commit <sha>] [--out index.json]
// Every entry is read from the pinned commit (HEAD by default), not from the working tree, and
// installs from it: source {type: "git", url, commit, path}. Without --out the index goes to stdout.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The bundles the index lists, in its order: folder, title, category, labels. */
export const SHARED = [
	{ dir: 'plugins/reverse-engineer/reverse-engineer', title: 'Reverse Engineer mode', category: 'security', labels: [] },
	{ dir: 'plugins/reverse-engineer/investigation-lab', title: 'Investigation notebooks', category: 'security', labels: [] },
	{ dir: 'plugins/redteam/redteam', title: 'Red team', category: 'security', labels: ['needs-server'] },
	{ dir: 'plugins/steel/steel-browser', title: 'Steel browser', category: 'browser', labels: ['needs-server'] },
	{ dir: 'plugins/voicebox/voice-studio', title: 'Voice page (Voicebox)', category: 'media', labels: ['needs-server'] },
	{ dir: 'plugins/studio/studio', title: 'Studio (ComfyUI)', category: 'media', labels: ['needs-server'] },
	{ dir: 'plugins/sparks/spark-console', title: 'Sparks panel', category: 'models', labels: ['needs-server'] },
	{ dir: 'plugins/train/train', title: 'Train (Unsloth Studio)', category: 'models', labels: ['needs-server'] },
	{ dir: 'plugins/nod/nod-page', title: 'Nod page', category: 'agents', labels: ['needs-server'] },
	{ dir: 'plugins/missions/missions', title: 'Missions', category: 'agents', labels: ['needs-kit'] },
];

export const METADATA = {
	categories: {
		security: { title: 'Security and analysis' },
		browser: { title: 'Browser' },
		media: { title: 'Images and voice' },
		models: { title: 'Models and GPUs' },
		agents: { title: 'Agents and workflows' },
	},
	labels: {
		'needs-server': { title: 'Needs a server of your own' },
		'needs-kit': { title: 'Install @vertex-harness/kit with it' },
	},
};

/** Upstream's limit on an inline icon's decoded bytes (MAX_INLINE_ICON_BYTES). */
export const MAX_ICON_BYTES = 32 * 1024;

/** `https://host/owner/repo` from `git+https://host/owner/repo.git` or the same without `git+` / `.git`. */
export function canonicalRepo(url) {
	const parsed = new URL(String(url).replace(/^git\+/, ''));
	if (parsed.protocol !== 'https:') throw new Error(`The repository must be an https URL: ${url}`);
	if (parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error(`The repository URL must have no credentials, query or fragment: ${url}`);
	parsed.pathname = parsed.pathname.replace(/\/+$/, '').replace(/\.git$/, '');
	return parsed.href;
}

/**
 * The index for `commit` of `repo`.
 * @param read - (path) => the file's bytes at the commit as a Buffer, or null when it is not there.
 * @param time - the commit's time in Unix seconds.
 */
export function buildIndex({ repo, commit, time, read, shared = SHARED }) {
	if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`The commit must be a full lowercase SHA: ${commit}`);
	const url = canonicalRepo(repo);
	const plugins = shared.map((entry) => {
		const raw = read(`${entry.dir}/package.json`);
		if (!raw) throw new Error(`${entry.dir}: no package.json at ${commit}`);
		const pkg = JSON.parse(raw.toString('utf8'));
		const at = `${entry.dir} (${pkg.name}@${pkg.version})`;
		if (!pkg.dsh?.bundle) throw new Error(`${at}: not a dsh bundle`);
		if (!pkg.engines?.dsh) throw new Error(`${at}: no engines.dsh`);
		if (pkg.license !== 'MIT') throw new Error(`${at}: license is not MIT`);
		if (!(pkg.keywords ?? []).includes('dsh-plugin')) throw new Error(`${at}: keywords lack dsh-plugin`);
		if (!read(`${entry.dir}/README.md`)) throw new Error(`${at}: no README.md, which Discover shows as its page`);
		if (!read(`${entry.dir}/LICENSE`)) throw new Error(`${at}: no LICENSE`);
		for (const label of entry.labels) if (!METADATA.labels[label]) throw new Error(`${at}: undeclared label ${label}`);
		if (!METADATA.categories[entry.category]) throw new Error(`${at}: undeclared category ${entry.category}`);
		const svg = read(`${entry.dir}/icon.svg`);
		if (svg && svg.length > MAX_ICON_BYTES) throw new Error(`${at}: icon.svg is ${svg.length} bytes, over ${MAX_ICON_BYTES}`);
		return {
			name: pkg.name,
			title: entry.title,
			description: pkg.description,
			...(svg ? { icon: `data:image/svg+xml;base64,${svg.toString('base64')}` } : {}),
			...(pkg.author ? { author: typeof pkg.author === 'string' ? pkg.author : pkg.author.name } : {}),
			homepage: `${url}/tree/${commit}/${entry.dir}#readme`,
			repository: { url, directory: entry.dir },
			metadata: { category: entry.category, labels: entry.labels, keywords: pkg.keywords ?? [] },
			versions: [{
				version: pkg.version,
				publishTimestamp: time,
				source: { type: 'git', url, commit, path: entry.dir },
				engines: { dsh: pkg.engines.dsh },
			}],
		};
	});
	return {
		format: 1,
		title: 'Vertex plugins',
		description: 'Vertex plugins for any DeepSeek Harness (dsh). Each version installs from one pinned commit of github.com/hiboute/vertex.',
		metadata: METADATA,
		plugins,
	};
}

/** Reads files and the time of `commit` in the git repository at `cwd`. */
export function gitSource(cwd, ref = 'HEAD') {
	const git = (...args) => execFileSync('git', args, { cwd, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
	const commit = git('rev-parse', '--verify', `${ref}^{commit}`).toString().trim();
	const time = Number(git('log', '-1', '--format=%ct', commit).toString().trim());
	const read = (path) => {
		try {
			return git('show', `${commit}:${path}`);
		} catch {
			return null;
		}
	};
	return { commit, time, read };
}

function option(args, name) {
	const at = args.indexOf(name);
	return at === -1 ? undefined : args[at + 1];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const args = process.argv.slice(2);
	const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
	const repo = option(args, '--repo');
	if (!repo) {
		console.error('Usage: node scripts/build-index.mjs --repo https://github.com/<owner>/<repo> [--commit <sha>] [--out index.json]');
		process.exit(2);
	}
	const index = buildIndex({ repo, ...gitSource(root, option(args, '--commit') ?? 'HEAD') });
	const text = `${JSON.stringify(index, null, 2)}\n`;
	const out = option(args, '--out');
	if (out) writeFileSync(out, text);
	else process.stdout.write(text);
}
