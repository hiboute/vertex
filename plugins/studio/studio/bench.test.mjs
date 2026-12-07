/** Tests for the Studio test set helpers (bench.js): `node --test bench.test.mjs`. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CASES, checksFor, mp4Info } from './bench.js';
import { ASPECTS, getPreset } from './presets.js';

const box = (type, ...parts) => {
	const body = Buffer.concat(parts);
	const head = Buffer.alloc(8);
	head.writeUInt32BE(body.length + 8);
	head.write(type, 4, 'latin1');
	return Buffer.concat([head, body]);
};
const tkhd = (w, h) => { const b = Buffer.alloc(84); b.writeUInt32BE(w << 16, 76); b.writeUInt32BE(h << 16, 80); return box('tkhd', b); };
const mdhd = (scale, dur) => { const b = Buffer.alloc(24); b.writeUInt32BE(scale, 12); b.writeUInt32BE(dur, 16); return box('mdhd', b); };
const hdlr = (kind) => { const b = Buffer.alloc(24); b.write(kind, 8, 'latin1'); return box('hdlr', b); };
const trak = (kind, w, h, scale, dur) => box('trak', tkhd(w, h), box('mdia', mdhd(scale, dur), hdlr(kind)));
export const mp4 = (w, h, seconds, audio = true) => Buffer.concat([box('ftyp', Buffer.from('isom')), box('moov', trak('vide', w, h, 12288, seconds * 12288), ...(audio ? [trak('soun', 0, 0, 48000, seconds * 48000)] : []))]);

test('mp4Info reads the size, the length and the sound track', () => {
	assert.deepEqual(mp4Info(mp4(768, 1024, 5)), { width: 768, height: 1024, duration: 5, audio: true });
	assert.equal(mp4Info(mp4(640, 640, 3, false)).audio, false);
	assert.deepEqual(mp4Info(Buffer.from('not a video')), { width: 0, height: 0, duration: 0, audio: false });
});

test('checks: finished, kind, length, sound and the input shape', () => {
	const preset = getPreset('video_fast_from_image');
	const good = checksFor({ state: 'done' }, preset, { files: [{ kind: 'video', width: 768, height: 1024, duration: 5.04, audio: true }], input: { width: 1088, height: 1440 }, seconds: 5 });
	assert.ok(good.every((c) => c.ok), JSON.stringify(good));
	const bad = checksFor({ state: 'done' }, preset, { files: [{ kind: 'video', width: 1024, height: 1024, duration: 3, audio: false }], input: { width: 1088, height: 1440 }, seconds: 5 });
	assert.deepEqual(bad.filter((c) => !c.ok).map((c) => c.name), ['length', 'sound track', "input image's shape"]);
	assert.equal(checksFor({ state: 'failed', error: 'boom' }, getPreset('image_fast'))[0].detail, 'failed: boom');
});

test('the cases use real presets and inputs made earlier in the set', () => {
	const seen = new Set();
	for (const c of CASES) {
		const p = getPreset(c.preset);
		assert.ok(p, c.preset);
		assert.equal(Boolean(p.needsImage), Boolean(c.from), c.id);
		if (c.from) assert.ok(seen.has(c.from), `${c.id} needs ${c.from} first`);
		if (c.aspect) assert.ok(p.knobs.aspect && ASPECTS.includes(c.aspect), `${c.id} aspect`);
		seen.add(c.id);
	}
});
