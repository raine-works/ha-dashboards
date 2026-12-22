/**
 * Where a camera's widgets go on a picture of a given size. Each keeps its place on the picture
 * (`camera-widgets.ts`), but its button and name keep their size on the screen: what has room on a wall
 * panel overlaps on a phone. So buttons too close together are moved apart, just as far as it takes, and
 * a name shows only where nothing is in its way.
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
	name: string;
	/** The lines of its caption: a lock's or cover's has its state under its name. */
	lines: 1 | 2;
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
	/** A button's diameter, in pixels. */
	button: number;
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

/** Where a widget goes; no `caption` when there's no room for one. */
export interface WidgetPlace extends Spot {
	caption?: CaptionPlace;
}

/** Between two buttons, and between a button and what it keeps out of. */
const BUTTON_GAP = 4;
/** Between a button and its caption (`mt-1`). */
const CAPTION_GAP = 4;
/** A caption's widest (`max-w-32`), its padding, and about what a letter takes (`text-xs`). */
const CAPTION_MAX = 128;
const CAPTION_PADDING = 12;
const LETTER = 6.8;
/** A state's room under a name ("Unavailable"). */
const STATE_LETTERS = 9;
const LINE = 16;
const CAPTION_EDGES = 4;
/** Moving one button can bring it onto the next: this many rounds settle a full picture. */
const ROUNDS = 120;
/** Closer than this is touching, not overlapping. */
const SLACK = 0.01;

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
	const { scale, button } = picture;
	const width = picture.width * scale;
	const height = picture.height * scale;
	if (!width || !height) return Object.fromEntries(widgets.map(({ id, x, y }) => [id, { x, y }]));
	const obstacles = (picture.obstacles ?? []).map((box) => ({
		left: box.left * scale,
		top: box.top * scale,
		right: box.right * scale,
		bottom: box.bottom * scale,
	}));
	const spots = placeButtons(widgets, width, height, button, obstacles);
	const half = button / 2;
	const taken: Box[] = [
		...obstacles,
		...spots.map(({ x, y }) => ({ left: x - half, right: x + half, top: y - half, bottom: y + half })),
	];

	const captions: (CaptionPlace | undefined)[] = widgets.map(() => undefined);
	const placeCaption = (index: number) => {
		const { name, lines } = widgets[index];
		const { x, y } = spots[index];
		const letters = lines === 2 ? Math.max(name.length, STATE_LETTERS) : name.length;
		const wide = Math.min(CAPTION_MAX, letters * LETTER + CAPTION_PADDING);
		const tall = lines * LINE + CAPTION_EDGES;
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
	// A lock's or cover's state matters more than a lamp's name
	const order = widgets.map((_, index) => index).sort((a, b) => widgets[b].lines - widgets[a].lines);
	for (const index of order) placeCaption(index);

	return Object.fromEntries(
		widgets.map(({ id }, index) => [
			id,
			{
				x: spots[index].x / width,
				y: spots[index].y / height,
				...(captions[index] && { caption: captions[index] }),
			},
		]),
	);
}
