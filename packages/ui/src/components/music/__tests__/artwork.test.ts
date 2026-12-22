import { describe, expect, it } from 'bun:test';
import { CassetteTape, Disc, Disc3, Music, Tv } from 'lucide-react';
import type { LiveInputKind } from '../../../lib/house-config';
import { artSpins, playerArtIcon } from '../Artwork';

const on = (kind?: LiveInputKind) => ({
	kind: 'music' as const,
	liveInput: { name: 'Line-in', uri: 'x://input', ...(kind && { kind }) },
	tvAudio: false,
});

describe('a live input on the cover', () => {
	it("shows the icon of what's plugged in, a turntable unless set", () => {
		expect(playerArtIcon(on())).toBe(Disc3);
		expect(playerArtIcon(on('cd'))).toBe(Disc);
		expect(playerArtIcon(on('cassette'))).toBe(CassetteTape);
	});

	it('turns the icon of a disc only', () => {
		expect([on(), on('turntable'), on('cd')].map(artSpins)).toEqual([true, true, true]);
		expect([on('cassette'), on('radio'), on('computer'), on('other')].some(artSpins)).toBe(false);
	});

	it("leaves other music and the TV's sound their own icons", () => {
		expect(playerArtIcon({ kind: 'music', tvAudio: false })).toBe(Music);
		expect(playerArtIcon({ kind: 'music', tvAudio: true })).toBe(Tv);
		expect(artSpins({})).toBe(false);
	});
});
