import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// theme.css: a window of exactly a breakpoint takes the layout below it. A 1280px wall panel is exactly `xl`, and
// its header, when full, only fits in the compact (`max-xl:`) layout.

const css = readFileSync(resolve(import.meta.dir, '../styles/theme.css'), 'utf8');

/** The window width query of a `max-*` variant, without its own `[data-card]` container one. */
const windowQuery = (variant: string): string | undefined =>
	css.split(`@custom-variant ${variant} {`)[1]?.match(/@media \((.+?)\)/)?.[1];

describe('breakpoints', () => {
	it.each([
		['max-xl', '80rem'],
		['max-lg', '64rem'],
		['max-md', '48rem'],
		['max-sm', '40rem'],
	])('%s includes a window of exactly %s', (variant, width) => {
		expect(windowQuery(variant)).toBe(`width <= ${width}`);
	});
});
