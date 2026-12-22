/**
 * Where a camera's widgets go on a picture of a given size. Each keeps its place on the picture
 * (`camera-widgets.ts`), but its button and words keep their size on the screen: what has room on a wall
 * panel overlaps on a phone. So buttons too close together are moved apart, just as far as it takes, and
 * words show only where nothing is in their way.
 *
 * @module
 */
import type { Spot } from './camera-widgets';

/** A widget to lay out. */
export interface LayoutWidget {
	id: string;
	/** Its center, as fractions of the picture. */
	x: number;
	y: number;
	/** The lines of words it always shows, where there's room; none for a widget that says nothing. */
	caption: readonly string[];
	/** The lines it can show while it's held, focused or asking, over whatever is around it. */
	peek: readonly string[];
}

/** A box on the picture, in pixels at no zoom. */
export interface Box {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

/** What the widgets are laid out on. */
export interface LayoutPicture {
	/** Its size on the screen in pixels, at no zoom. */
	width: number;
	height: number;
	/** How far it's zoomed in: widgets keep their size, so there's more room between them. */
	scale: number;
	/** A button's diameter, in pixels: what a finger can tap. */
	button: number;
	/** The diameter of what's drawn in a button's middle, which words go by. */
	mark: number;
	/** The empty room under the picture in its view, in pixels: a caption may use it. */
	below?: number;
	/** What's over the picture (the viewer's controls, a second lens), to keep out of. */
	obstacles?: readonly Box[];
}

/** Where a widget's caption goes: under or over its button, and how far aside to stay on the picture. */
export interface CaptionPlace {
	side: 'below' | 'above';
	/** Pixels right of the button's middle (left when negative). */
	shift: number;
}

/** Where a widget goes. */
export interface WidgetPlace extends Spot {
	/** Where its caption goes; none when it has none, or there's no room for it. */
	caption?: CaptionPlace;
	/** Where its words go while it's held: over it, clear of the finger, wherever they fit. */
	peek: CaptionPlace;
}

/** Between two buttons, and between a button and what it keeps out of. */
const BUTTON_GAP = 4;
/** Between what's drawn and its caption. */
const CAPTION_GAP = 4;
/** A caption's widest (`max-w-32`), its padding, and about what a letter takes (`text-xs`). */
const CAPTION_MAX = 128;
const CAPTION_PADDING = 12;
const LETTER = 6.8;
const LINE = 16;
const CAPTION_EDGES = 4;
/** Moving one button can bring it onto the next: this many rounds settle a full picture. */
const ROUNDS = 120;
/** Closer than this is touching, not overlapping. */
const SLACK = 0.01;

/** The room some lines of words take. */
const wordsBox = (lines: readonly string[]) => ({
	wide: Math.min(CAPTION_MAX, Math.max(...lines.map((line) => line.length)) * LETTER + CAPTION_PADDING),
	tall: lines.length * LINE + CAPTION_EDGES,
});

const overlaps = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const clamp = (value: number, low: number, high: number) =>
	low > high ? (low + high) / 2 : Math.min(high, Math.max(low, value));

/** The nearest place out of `box`, `margin` away from it and still on the picture; `at` when there's none. */
function outOf(at: Spot, box: Box, margin: number, edge: number, width: number, height: number): Spot {
	const [left, right] = [box.left - margin, box.right + margin];
	const [top, bottom] = [box.top - margin, box.bottom + margin];
	if (at.x <= left || at.x >= right || at.y <= top || at.y >= bottom) return at;
	const ways = [
		{ x: left, y: at.y },
		{ x: right, y: at.y },
		{ x: at.x, y: top },
		{ x: at.x, y: bottom },
	].filter((p) => p.x >= edge && p.x <= width - edge && p.y >= edge && p.y <= height - edge);
	const far = (p: Spot) => Math.hypot(p.x - at.x, p.y - at.y);
	return ways.sort((a, b) => far(a) - far(b))[0] ?? at;
}

/** The buttons' centers in pixels, moved apart and out of what's over the picture. */
function placeButtons(
	widgets: readonly LayoutWidget[],
	width: number,
	height: number,
	button: number,
	obstacles: readonly Box[],
): Spot[] {
	const edge = button / 2;
	const apart = button + BUTTON_GAP;
	const inside = (p: Spot): Spot => ({ x: clamp(p.x, edge, width - edge), y: clamp(p.y, edge, height - edge) });
	const spots = widgets.map((w) => inside({ x: w.x * width, y: w.y * height }));
	for (let round = 0; round < ROUNDS; round++) {
		let moved = false;
		for (let i = 0; i < spots.length; i++) {
			for (let j = i + 1; j < spots.length; j++) {
				const [a, b] = [spots[i], spots[j]];
				let [dx, dy] = [b.x - a.x, b.y - a.y];
				const distance = Math.hypot(dx, dy);
				if (distance >= apart - SLACK) continue;
				// A little off their line, so a row with no room left spreads up and down too
				const turn = distance < 1 ? i + j : 0.05 * (j % 2 ? 1 : -1);
				if (distance < 1) [dx, dy] = [Math.cos(turn), Math.sin(turn)];
				else [dx, dy] = [(dx - dy * turn) / distance, (dy + dx * turn) / distance];
				const push = (apart - distance) / 2;
				spots[i] = inside({ x: a.x - dx * push, y: a.y - dy * push });
				spots[j] = inside({ x: b.x + dx * push, y: b.y + dy * push });
				moved = true;
			}
		}
		for (let i = 0; i < spots.length; i++)
			for (const box of obstacles) {
				const out = outOf(spots[i], box, edge + BUTTON_GAP, edge, width, height);
				if (Math.hypot(out.x - spots[i].x, out.y - spots[i].y) <= SLACK) continue;
				spots[i] = out;
				moved = true;
			}
		if (!moved) break;
	}
	return spots;
}

/**
 * Each widget's place, by id. A widget with room around it stays exactly where it was put; with more
 * widgets than the picture has room for, they're spread as well as they can be.
 */
export function layoutWidgets(widgets: readonly LayoutWidget[], picture: LayoutPicture): Record<string, WidgetPlace> {
	const { scale, button, mark } = picture;
	const width = picture.width * scale;
	const height = picture.height * scale;
	if (!width || !height)
		return Object.fromEntries(widgets.map(({ id, x, y }) => [id, { x, y, peek: { side: 'above', shift: 0 } }]));
	const obstacles = (picture.obstacles ?? []).map((box) => ({
		left: box.left * scale,
		top: box.top * scale,
		right: box.right * scale,
		bottom: box.bottom * scale,
	}));
	const spots = placeButtons(widgets, width, height, button, obstacles);
	const half = mark / 2;
	const taken: Box[] = [
		...obstacles,
		...spots.map(({ x, y }) => ({ left: x - half, right: x + half, top: y - half, bottom: y + half })),
	];

	const captions: (CaptionPlace | undefined)[] = widgets.map(() => undefined);
	const placeCaption = (index: number) => {
		const { caption } = widgets[index];
		if (!caption.length) return;
		const { x, y } = spots[index];
		const { wide, tall } = wordsBox(caption);
		const middle = clamp(x, wide / 2, width - wide / 2);
		for (const side of ['below', 'above'] as const) {
			const top = side === 'below' ? y + half + CAPTION_GAP : y - half - CAPTION_GAP - tall;
			const box = { left: middle - wide / 2, right: middle + wide / 2, top, bottom: top + tall };
			if (
				box.top < 0 ||
				box.bottom > height + (picture.below ?? 0) * scale ||
				taken.some((other) => overlaps(box, other))
			)
				continue;
			taken.push(box);
			captions[index] = { side, shift: middle - x };
			return;
		}
	};
	widgets.forEach((_, index) => {
		placeCaption(index);
	});
	const peekOf = (index: number): CaptionPlace => {
		const { x, y } = spots[index];
		const { wide, tall } = wordsBox(widgets[index].peek);
		const fits = y - button / 2 - CAPTION_GAP - tall >= 0;
		return { side: fits ? 'above' : 'below', shift: clamp(x, wide / 2, width - wide / 2) - x };
	};

	return Object.fromEntries(
		widgets.map(({ id }, index) => [
			id,
			{
				x: spots[index].x / width,
				y: spots[index].y / height,
				peek: peekOf(index),
				...(captions[index] && { caption: captions[index] }),
			},
		]),
	);
}
