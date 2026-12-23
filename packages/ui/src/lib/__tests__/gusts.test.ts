import { describe, expect, it } from 'bun:test';
import { makeGust, makeLeaf } from '../gusts';

/** The same "random" numbers every run. */
function seeded(seed: number) {
	let n = seed;
	return () => {
		n = (n * 16807) % 2147483647;
		return n / 2147483647;
	};
}

describe('makeGust', () => {
	const random = seeded(42);
	const gusts = Array.from({ length: 200 }, (_, i) => makeGust(i % 2 ? 2 : 1, random));

	it('never draws the same gust twice', () => {
		expect(new Set(gusts.map((g) => g.id)).size).toBe(200);
		expect(new Set(gusts.flatMap((g) => g.lines.map((l) => l.d))).size).toBe(gusts.flatMap((g) => g.lines).length);
		expect(new Set(gusts.map((g) => g.lines.length))).toEqual(new Set([1, 2, 3]));
	});

	it('starts with a quiet pause, and draws whole numbers a path can hold', () => {
		for (const { pause, seconds, lines, left, top } of gusts) {
			expect(pause).toBeGreaterThan(0);
			expect(seconds).toBeGreaterThanOrEqual(2);
			expect(left).toBeLessThan(70);
			expect(top).toBeLessThan(70);
			expect(lines[0]?.start).toBe(0);
			for (const { d, start } of lines) {
				expect(d).toMatch(/^M[-\d. c]+$/);
				expect(start).toBeLessThan(0.5);
			}
		}
	});

	it('blows quicker and sooner in a strong wind', () => {
		const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
		const light = gusts.filter((_, i) => i % 2 === 0);
		const strong = gusts.filter((_, i) => i % 2 === 1);
		expect(mean(strong.map((g) => g.seconds))).toBeLessThan(mean(light.map((g) => g.seconds)));
		expect(mean(strong.map((g) => g.pause))).toBeLessThan(mean(light.map((g) => g.pause)));
	});
});

describe('makeLeaf', () => {
	it('varies in height, pace, turn and color', () => {
		const random = seeded(7);
		const leaves = Array.from({ length: 100 }, () => makeLeaf(1, random));
		expect(new Set(leaves.map((l) => l.color))).toEqual(new Set([0, 1, 2]));
		expect(new Set(leaves.map((l) => l.top)).size).toBe(100);
		expect(new Set(leaves.map((l) => Math.sign(l.spin)))).toEqual(new Set([1, -1]));
		expect(makeLeaf(1, () => 0.9999999).color).toBe(2);
	});
});
