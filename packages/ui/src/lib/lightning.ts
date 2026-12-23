/**
 * The lightning of the weather effects: flashes made up as they come, so no two look the same.
 *
 * @module
 */

/** A flash: a soft light somewhere along the top of the page, flickering and then dying away. */
export interface Flash {
	/** Unique, to start its animation afresh. */
	id: number;
	/** Its middle, in % of the page's width. */
	left: number;
	/** How wide it lights the sky, in % of the page's width. */
	width: number;
	/** How bright it gets, as a share of the brightest a flash may be (0–1). */
	strength: number;
	/** How many times it flickers. */
	flickers: 1 | 2 | 3;
	/** The dark before it, and how long it lasts, in seconds. */
	pause: number;
	seconds: number;
}

let made = 0;

/**
 * A new flash: its place, size, brightness and flicker, and the dark before it, all vary. Never more
 * than three flickers in any second (WCAG 2.3.1), counting the flash before it. `random` is
 * `Math.random` but in tests.
 */
export function makeFlash(random: () => number = Math.random): Flash {
	const between = (a: number, b: number) => a + random() * (b - a);
	const kind = random();
	return {
		id: ++made,
		left: between(5, 95),
		width: between(55, 120),
		strength: between(0.45, 1),
		flickers: kind < 0.35 ? 1 : kind < 0.8 ? 2 : 3,
		// Now and then a second one close behind, as in a real storm
		pause: random() < 0.25 ? between(1.5, 3) : between(4, 15),
		seconds: between(1.4, 2.2),
	};
}
