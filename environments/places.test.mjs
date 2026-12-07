// node environments/places.test.mjs: the sidebar marks of where each
// workspace runs (cloud, SSH, Mac folder).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('./client.js', import.meta.url), 'utf8');
let plugin;
const window = { __ModuleLoader__: { load: (def) => { plugin = def.factory(() => ({ createElement: () => null })); } }, CSS: { escape: (v) => v.replace(/"/g, '\\"') } };
runInNewContext(source, { window });
assert.ok(plugin, 'the client registers its module');
assert.equal(JSON.stringify(plugin.inject), JSON.stringify(['slots', 'locale', 'sessions', 'workspaces', 'uiWorkspace']));

const environments = [
	{ id: 'mac', kind: 'device', controlPath: '/data/dsh/environments/control/mac' },
	{ id: 'box', kind: 'ssh', controlPath: '/data/dsh/environments/control/box' },
	{ id: 'app', kind: 'repos' },
];
const workspaces = { items: [
	{ workspaceId: 'w-cloud', path: '/data/home/repos/acme/app' },
	{ workspaceId: 'w-mac', path: '/data/dsh/environments/control/mac' },
	{ workspaceId: 'w-ssh', path: '/data/dsh/environments/control/box' },
	{ workspaceId: 'w"odd', path: '/data/home/odd' },
	{ workspaceId: 'w-new', path: '/data/dsh/environments/control/not-listed-yet' },
] };

const css = plugin.placeRules(workspaces, environments);
const decoded = decodeURIComponent(css);
const rulesFor = (id) => css.split('\n').filter((line) => line.includes(`workspace:${id}"]`));
// The harness server: a cloud after the name.
assert.ok(rulesFor('w-cloud').length > 0);
assert.match(decoded, /M17\.5 19H9/);
// SSH: a terminal.
assert.ok(rulesFor('w-ssh').length > 0);
assert.match(decoded, /m4 17 6-6-6-6/);
// A Mac folder: a computer.
assert.ok(rulesFor('w-mac').length > 0);
assert.match(decoded, /M20 16V7/);
// A control folder the environments did not list yet: no icon until they do.
assert.equal(rulesFor('w-new').length, 0);
// Ids are escaped inside the attribute selector.
assert.ok(css.includes('workspace:w\\"odd"]'));
// The cloud block lists the cloud rows and not the SSH row, and the reverse.
const blocks = decoded.split(/\}\n/).filter(Boolean);
const cloudIcon = blocks.find((b) => b.includes('M17.5'));
assert.ok(cloudIcon.includes('w-cloud') && !cloudIcon.includes('w-ssh'));
const sshIcon = blocks.find((b) => b.includes('m4 17'));
assert.ok(sshIcon.includes('w-ssh') && !sshIcon.includes('w-cloud'));
const macIcon = blocks.find((b) => b.includes('M20 16V7'));
assert.ok(macIcon.includes('w-mac') && !macIcon.includes('w-cloud') && !macIcon.includes('w-ssh'));
// Nothing listed, nothing written.
assert.equal(plugin.placeRules({ items: [] }, environments), '');
assert.equal(plugin.placeRules(null, []), '');
console.log('ok environments sidebar marks');
