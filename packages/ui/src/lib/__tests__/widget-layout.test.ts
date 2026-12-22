import { describe, expect, it } from 'bun:test';
import { type LayoutPicture, type LayoutWidget, layoutWidgets } from '../widget-layout';

const PHONE: LayoutPicture = { width: 317, height: 178, scale: 1, button: 44, mark: 28 };
const DESKTOP: LayoutPicture = { width: 916, height: 515, scale: 1, button: 44, mark: 28 };

const widget = (id: string, x: number, y: number, extra: Partial<LayoutWidget> = {}): LayoutWidget => ({
	id,
	x,
	y,
	caption: ['Porch light'],
	peek: ['Porch light'],
	...extra,
});
const PORCH = [
	widget('entry', 0.71, 0.4),
	widget('living', 0.55, 0.52, { caption: ['Living room lamp'] }),
	widget('driveway', 0.14, 0.6, { caption: ['Driveway'] }),
	widget('lock', 0.71, 0.66, { caption: ['Unlocked'] }),
	widget('movie', 0.38, 0.32, { caption: ['Movie night'] }),
];

/** Each widget's button in pixels on the screen, and the smallest distance between two. */
function measure(widgets: LayoutWidget[], picture: LayoutPicture) {
	const places = layoutWidgets(widgets, picture);
	const spots = widgets.map(({ id }) => ({
		x: places[id].x * picture.width * picture.scale,
		y: places[id].y * picture.height * picture.scale,
	}));
	let closest = Number.POSITIVE_INFINITY;
	spots.forEach((a, i) => {
		for (const b of spots.slice(i + 1)) closest = Math.min(closest, Math.hypot(a.x - b.x, a.y - b.y));
	});
	return { places, spots, closest };
}

describe('layoutWidgets', () => {
	it('leaves widgets with room where they were put, named', () => {
		const { places } = measure(PORCH, DESKTOP);
		for (const { id, x, y } of PORCH) {
			expect(places[id].x).toBeCloseTo(x, 6);
			expect(places[id].y).toBeCloseTo(y, 6);
			expect(places[id].caption).toBeDefined();
		}
	});

	it("moves buttons apart on a phone, none off the picture, and drops the names that don't fit", () => {
		const { places, spots, closest } = measure(PORCH, PHONE);
		expect(closest).toBeGreaterThanOrEqual(47);
		for (const { x, y } of spots) {
			expect(x).toBeGreaterThanOrEqual(22);
			expect(x).toBeLessThanOrEqual(317 - 22);
			expect(y).toBeGreaterThanOrEqual(22);
			expect(y).toBeLessThanOrEqual(178 - 22);
		}
		// One on its own doesn't move
		expect(places.driveway.x).toBeCloseTo(0.14, 6);
		expect(places.driveway.caption).toBeDefined();
		expect(Object.values(places).filter((place) => !place.caption).length).toBeGreaterThan(0);
	});

	it('spreads widgets on one spot, in a corner, and along a full row', () => {
		const stacked = Array.from({ length: 5 }, (_, i) => widget(`${i}`, 0.5, 0.5));
		expect(measure(stacked, PHONE).closest).toBeGreaterThanOrEqual(47);
		const corner = Array.from({ length: 4 }, (_, i) => widget(`${i}`, 0.96, 0.96));
		expect(measure(corner, PHONE).closest).toBeGreaterThanOrEqual(47);
		const row = Array.from({ length: 10 }, (_, i) => widget(`${i}`, 0.05 + i * 0.1, 0.5));
		expect(measure(row, PHONE).closest).toBeGreaterThanOrEqual(47);
	});

	it('gives them their own places and names back as the picture is zoomed', () => {
		const { places } = measure(PORCH, { ...PHONE, scale: 3 });
		for (const { id, x, y } of PORCH) {
			expect(places[id].x).toBeCloseTo(x, 6);
			expect(places[id].y).toBeCloseTo(y, 6);
			expect(places[id].caption).toBeDefined();
		}
	});

	it("keeps out of what's over the picture", () => {
		const controls = { left: 170, top: 126, right: 305, bottom: 166 };
		const { spots, closest } = measure([widget('a', 0.7, 0.85), widget('b', 0.8, 0.85)], {
			...PHONE,
			obstacles: [controls],
		});
		expect(closest).toBeGreaterThanOrEqual(47);
		for (const { y } of spots) expect(y + 22).toBeLessThanOrEqual(controls.top);
	});

	it('names one at the bottom edge above it, and keeps a name at the side on the picture', () => {
		const places = layoutWidgets([widget('low', 0.5, 0.96), widget('side', 0.02, 0.4)], DESKTOP);
		expect(places.low.caption?.side).toBe('above');
		expect(places.side.caption?.side).toBe('below');
		expect(places.side.caption?.shift).toBeGreaterThan(0);
	});

	it("uses the empty room under a phone's picture for a name", () => {
		const low = [widget('lock', 0.5, 0.8, { caption: ['Unlocked'] }), widget('lamp', 0.5, 0.53)];
		expect(layoutWidgets(low, PHONE).lock.caption).toBeUndefined();
		expect(layoutWidgets(low, { ...PHONE, below: 80 }).lock.caption?.side).toBe('below');
	});

	it('keeps no room for a widget that says nothing', () => {
		const spots = [widget('dot', 0.4, 0.5, { caption: [] }), widget('lock', 0.6, 0.5, { caption: ['Unlocked'] })];
		const places = layoutWidgets(spots, PHONE);
		expect(places.dot.caption).toBeUndefined();
		expect(places.lock.caption).toBeDefined();
	});

	it("puts a held widget's words over it, under it at the top, and on the picture at the sides", () => {
		const places = layoutWidgets(
			[widget('middle', 0.5, 0.6), widget('top', 0.5, 0.08), widget('left', 0.02, 0.6), widget('right', 0.98, 0.6)],
			PHONE,
		);
		expect(places.middle.peek).toEqual({ side: 'above', shift: 0 });
		expect(places.top.peek.side).toBe('below');
		expect(places.left.peek.shift).toBeGreaterThan(0);
		expect(places.right.peek.shift).toBeLessThan(0);
	});

	it('does its best with more than fit, and waits for a picture with a size', () => {
		const many = Array.from({ length: 24 }, (_, i) => widget(`${i}`, 0.5, 0.5));
		const { spots } = measure(many, { ...PHONE, width: 262, height: 147 });
		for (const { x, y } of spots) expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
		expect(layoutWidgets([widget('a', 0.3, 0.4)], { ...PHONE, width: 0 })).toMatchObject({ a: { x: 0.3, y: 0.4 } });
	});
});
