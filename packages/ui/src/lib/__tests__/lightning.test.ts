import { describe, expect, it } from 'bun:test';
import { makeFlash } from '../lightning';

/** The same "random" numbers every run. */
function seeded(seed: number) {
	let n = seed;
	return () => {
		n = (n * 16807) % 2147483647;
		return n / 2147483647;
	};
}

describe('makeFlash', () => {
	const random = seeded(42);
	const flashes = Array.from({ length: 300 }, () => makeFlash(random));

	it('never makes the same flash twice', () => {
		expect(new Set(flashes.map((f) => f.id)).size).toBe(300);
		expect(new Set(flashes.map((f) => f.left)).size).toBe(300);
		expect(new Set(flashes.map((f) => f.pause)).size).toBe(300);
		expect(new Set(flashes.map((f) => f.flickers))).toEqual(new Set([1, 2, 3]));
	});

	it('comes at no set beat, some close behind the last and most after a long dark', () => {
		const close = flashes.filter((f) => f.pause < 3.5).length;
		expect(close).toBeGreaterThan(30);
		expect(close).toBeLessThan(120);
		expect(Math.max(...flashes.map((f) => f.pause))).toBeGreaterThan(12);
	});

	it('is safe to look at: at most three flickers, then over a second of dark, never past full strength', () => {
		for (const { flickers, pause, seconds, strength } of flashes) {
			expect(flickers).toBeLessThanOrEqual(3);
			expect(pause).toBeGreaterThan(1);
			expect(seconds).toBeGreaterThan(1);
			expect(strength).toBeGreaterThan(0);
			expect(strength).toBeLessThanOrEqual(1);
		}
	});
});
