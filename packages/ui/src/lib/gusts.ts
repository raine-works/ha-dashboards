/**
 * The wind of the weather effects: gusts and leaves made up as they come, so no two look the same.
 * `random` is `Math.random` but in tests.
 *
 * @module
 */

/** A gust: a few lines drawn one after the other, somewhere on the page. */
export interface Gust {
	/** Unique, to start its animation afresh. */
	id: number;
	/** Where it starts, in % of the page. */
	left: number;
	top: number;
	width: number;
	height: number;
	/** The quiet before it, and how long it blows, in seconds. */
	pause: number;
	seconds: number;
	/** Each line: its path, and how far into the gust it starts (0–1). */
	lines: { d: string; start: number }[];
}

/** A leaf on its way across the page. */
export interface Leaf {
	id: number;
	/** Where it crosses, in % of the page's height. */
	top: number;
	/** Its length in px. */
	size: number;
	pause: number;
	/** How long it takes to cross, to rise and fall once, and to turn once, in seconds. */
	seconds: number;
	bob: number;
	spin: number;
	/** How far it rises and falls, in px. */
	sway: number;
	/** Which of the leaf colors it has. */
	color: 0 | 1 | 2;
}

let made = 0;
const n = (value: number) => Math.round(value * 10) / 10;

/** A line of wind `length` px long from (x, y): a lazy wave, sometimes curling over at its end. */
function windLine(
	x: number,
	y: number,
	length: number,
	curl: number,
	between: (a: number, b: number) => number,
): string {
	const wave = between(5, 15) * (between(0, 1) < 0.5 ? -1 : 1);
	const wavy = `M${n(x)} ${n(y)}c${n(length * 0.3)} ${n(wave)} ${n(length * 0.65)} ${n(-wave)} ${n(length)} 0`;
	if (curl === 0) return wavy;
	const r = Math.abs(curl);
	const up = -Math.sign(curl);
	// Around and into itself, like a wave breaking
	return `${wavy}c${n(r * 1.4)} 0 ${n(r * 1.4)} ${n(up * r * 2)} 0 ${n(up * r * 2)}c${n(-r)} 0 ${n(-r * 1.1)} ${n(-up * r * 1.3)} ${n(-r * 0.1)} ${n(-up * r * 1.2)}`;
}

/**
 * A new gust: its place, its size, its lines and the pause before it all vary. `strength` 2 (a strong
 * wind) blows quicker, and sooner after the last.
 */
export function makeGust(strength: 1 | 2, random: () => number = Math.random): Gust {
	const between = (a: number, b: number) => a + random() * (b - a);
	const width = between(170, 360);
	const count = random() < 0.3 ? 1 : random() < 0.65 ? 2 : 3;
	const lines = Array.from({ length: count }, (_, i) => {
		const x = between(4, width * 0.25);
		const length = between(0.45, 0.68) * width;
		const curl = random() < 0.55 ? between(5, 10) * (random() < 0.7 ? 1 : -1) : 0;
		return { d: windLine(x, 32 + i * between(10, 15), length, curl, between), start: n(i * between(0.06, 0.16)) };
	});
	return {
		id: ++made,
		left: between(-4, 68),
		top: between(5, 68),
		width: Math.round(width),
		height: 90,
		pause: strength === 2 ? between(0.5, 3.5) : between(1.5, 6),
		seconds: strength === 2 ? between(2, 3) : between(2.8, 4.2),
		lines,
	};
}

/** A new leaf, quicker in a strong wind (`strength` 2). */
export function makeLeaf(strength: 1 | 2, random: () => number = Math.random): Leaf {
	const between = (a: number, b: number) => a + random() * (b - a);
	return {
		id: ++made,
		top: between(8, 70),
		size: between(11, 17),
		pause: between(0, strength === 2 ? 5 : 9),
		seconds: strength === 2 ? between(7, 11) : between(11, 17),
		bob: between(1.8, 3.2),
		spin: between(4, 9) * (random() < 0.5 ? 1 : -1),
		sway: between(10, 32),
		color: Math.min(2, Math.floor(random() * 3)) as Leaf['color'],
	};
}
