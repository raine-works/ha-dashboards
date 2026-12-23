/**
 * Finds a place on the page with nothing in it, for a decoration that must never cover what people
 * read or tap (the weather effects' little cloud).
 *
 * @module
 */

/** A box in CSS pixels. */
export interface Box {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** The grid the page is checked on, in px: fine enough to fit between cards, coarse enough to be instant. */
const CELL = 12;
/** How far it keeps from everything else, in px. */
const GAP = 10;

/** Whether `box`, with a gap around it, touches nothing in `blocked`. */
export function isOpen(box: Box, blocked: readonly Box[]): boolean {
	return !blocked.some(
		(b) =>
			b.x < box.x + box.width + GAP &&
			b.x + b.width > box.x - GAP &&
			b.y < box.y + box.height + GAP &&
			b.y + b.height > box.y - GAP,
	);
}

/**
 * The highest open place in an area of `width` × `height` px, in the middle of the gap it's in, for the
 * first of `sizes` (largest first) that fits anywhere; null when none does.
 */
export function openSpot(
	area: { width: number; height: number },
	blocked: readonly Box[],
	sizes: readonly { width: number; height: number }[],
): Box | null {
	const cols = Math.floor(area.width / CELL);
	const rows = Math.floor(area.height / CELL);
	if (cols <= 0 || rows <= 0) return null;
	const taken = new Uint8Array(cols * rows);
	for (const b of blocked) {
		const x1 = Math.min(cols, Math.ceil((b.x + b.width + GAP) / CELL));
		const y1 = Math.min(rows, Math.ceil((b.y + b.height + GAP) / CELL));
		for (let y = Math.max(0, Math.floor((b.y - GAP) / CELL)); y < y1; y++)
			for (let x = Math.max(0, Math.floor((b.x - GAP) / CELL)); x < x1; x++) taken[y * cols + x] = 1;
	}
	// How many taken cells are above and to the left of each corner: any box is then four lookups
	const sum = new Uint32Array((cols + 1) * (rows + 1));
	const at = (x: number, y: number) => sum[y * (cols + 1) + x] ?? 0;
	for (let y = 0; y < rows; y++)
		for (let x = 0; x < cols; x++)
			sum[(y + 1) * (cols + 1) + x + 1] = (taken[y * cols + x] ?? 0) + at(x, y + 1) + at(x + 1, y) - at(x, y);

	for (const { width, height } of sizes) {
		const w = Math.ceil(width / CELL);
		const h = Math.ceil(height / CELL);
		const open = (x: number, y: number) => at(x + w, y + h) - at(x, y + h) - at(x + w, y) + at(x, y) === 0;
		for (let y = 0; y + h <= rows; y++) {
			for (let x = 0; x + w <= cols; x++) {
				if (!open(x, y)) continue;
				let end = x;
				while (end + 1 + w <= cols && open(end + 1, y)) end++;
				return { x: Math.floor((x + end) / 2) * CELL, y: y * CELL, width, height };
			}
		}
	}
	return null;
}
