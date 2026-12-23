import { describe, expect, it } from 'bun:test';
import { type Box, isOpen, openSpot } from '../open-spot';

const page = { width: 600, height: 480 };
const large = { width: 176, height: 132 };
const small = { width: 108, height: 81 };
const box = (x: number, y: number, width: number, height: number): Box => ({ x, y, width, height });

describe('openSpot', () => {
	it('takes the highest gap, in its middle', () => {
		// Full above 200 but for the right half
		const spot = openSpot(page, [box(0, 0, 300, 480), box(300, 0, 300, 200)], [large, small]);
		expect(spot).toMatchObject(large);
		expect(spot?.y).toBeGreaterThanOrEqual(210);
		expect(spot?.y).toBeLessThan(235);
		const middle = (spot?.x ?? 0) + large.width / 2;
		expect(Math.abs(middle - 455)).toBeLessThan(15);
	});

	it('goes smaller rather than nowhere', () => {
		expect(openSpot(page, [box(0, 0, 600, 360)], [large, small])).toMatchObject(small);
	});

	it('gives nothing on a full page, or one smaller than it is', () => {
		expect(openSpot(page, [box(0, 0, 600, 480)], [large, small])).toBeNull();
		expect(openSpot({ width: 100, height: 60 }, [], [large, small])).toBeNull();
		expect(openSpot({ width: 0, height: 0 }, [], [small])).toBeNull();
	});

	it('never touches anything, wherever things are', () => {
		let n = 5;
		const pick = (to: number) => {
			n = (n * 16807) % 2147483647;
			return (n / 2147483647) * to;
		};
		let found = 0;
		for (let i = 0; i < 200; i++) {
			const blocked = Array.from({ length: 6 }, () => box(pick(640) - 40, pick(500) - 40, pick(240), pick(160)));
			const spot = openSpot(page, blocked, [large, small]);
			if (!spot) continue;
			found++;
			expect(isOpen(spot, blocked)).toBe(true);
			expect(spot.x >= 0 && spot.y >= 0).toBe(true);
			expect(spot.x + spot.width <= page.width && spot.y + spot.height <= page.height).toBe(true);
		}
		expect(found).toBeGreaterThan(50);
	});
});

describe('isOpen', () => {
	it('keeps a gap around the box', () => {
		const spot = box(100, 100, 100, 100);
		expect(isOpen(spot, [box(0, 0, 80, 400), box(215, 0, 50, 400)])).toBe(true);
		expect(isOpen(spot, [box(0, 0, 95, 400)])).toBe(false);
		expect(isOpen(spot, [box(120, 205, 10, 10)])).toBe(false);
	});
});
