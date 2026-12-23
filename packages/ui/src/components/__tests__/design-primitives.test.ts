import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { moreItems } from '../header/HeaderControls';
import { actionLeads, detailClasses, STATUS_ICON_TONES, type StatusTone } from '../ui/status-tile';
import { ICON_TONES } from '../ui/tile';

// docs/design/color.md: theme tokens only, never raw palette colors
const RAW_PALETTE =
	/\b(?:bg|text|border|ring)-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone)-\d/;

/** Every raw palette class in a source, as `line: class`. */
function rawPaletteClasses(source: string): string[] {
	const found: string[] = [];
	const global = new RegExp(`${RAW_PALETTE.source}\\d*`, 'g');
	for (const [i, line] of source.split('\n').entries())
		for (const match of line.matchAll(global)) found.push(`${i + 1}: ${match[0]}`);
	return found;
}

describe('component sources', () => {
	it('finds a raw palette class, with its line', () => {
		expect(
			rawPaletteClasses('<a className="p-2">\n<Icon className="size-4 text-sky-600 dark:bg-amber-400" />'),
		).toEqual(['2: text-sky-600', '2: bg-amber-400']);
		expect(rawPaletteClasses('<Icon className="text-chart-4 bg-success/10 text-muted-foreground" />')).toEqual([]);
	});

	it('color surfaces, text and icons with theme tokens only', () => {
		const packages = resolve(import.meta.dir, '../../../..');
		const found: string[] = [];
		for (const file of new Bun.Glob('*/src/**/*.tsx').scanSync(packages)) {
			if (file.includes('__tests__')) continue;
			for (const hit of rawPaletteClasses(readFileSync(resolve(packages, file), 'utf8'))) found.push(`${file}:${hit}`);
		}
		expect(found).toEqual([]);
	});
});

describe('breakpoint variants', () => {
	it('define the max- ones widest first, so a phone rule wins over a tablet one', () => {
		const css = readFileSync(resolve(import.meta.dir, '../../styles/theme.css'), 'utf8');
		const order = [...css.matchAll(/@custom-variant (max-\w+)/g)].map((match) => match[1]);
		expect(order).toEqual(['max-xl', 'max-lg', 'max-md', 'max-sm']);
	});
});

describe('icon tile tones', () => {
	it('use theme tokens only', () => {
		for (const [tone, classes] of Object.entries(ICON_TONES)) expect(classes, tone).not.toMatch(RAW_PALETTE);
	});

	it('draw "on" neutral (primary), never a status hue', () => {
		expect(ICON_TONES.on).toContain('bg-primary');
		expect(ICON_TONES.off).toContain('bg-muted');
	});
});

describe('status tiles', () => {
	it("give each state its status color's tone", () => {
		expect(STATUS_ICON_TONES).toEqual({ ok: 'success', attention: 'warning', danger: 'alarm', neutral: 'off' });
	});

	it("lead with the action only when the state needs it (a safe house's Disarm stays quiet)", () => {
		const leads = (['ok', 'attention', 'danger', 'neutral'] as StatusTone[]).filter(actionLeads);
		expect(leads).toEqual(['attention', 'danger']);
	});
});

describe("a status tile's detail", () => {
	it('is one line unless it must be read whole', () => {
		expect(detailClasses()).toContain('truncate');
		// A refusal to arm names the sensors Arm anyway would bypass: never cut off
		expect(detailClasses(true)).not.toContain('truncate');
	});

	it('warns in amber, keeping its words', () => {
		expect(detailClasses(false, 'warning')).toContain('text-warning');
		expect(detailClasses()).toContain('text-muted-foreground');
	});
});

describe('the More menu', () => {
	it('lists what the house has, alphabetical by label, To-do among them', () => {
		expect(moreItems({ tv: true, vacuum: true, todo: true, brief: true, car: true, intercom: true })).toEqual([
			'car',
			'brief',
			'intercom',
			'todo',
			'tv',
			'vacuum',
		]);
		expect(moreItems({ energy: true, wifi: false })).toEqual(['energy']);
		expect(moreItems({})).toEqual([]);
	});
});

describe('the design roles in the stock components', () => {
	it('draws outline buttons tonal, with no border (the design has no outline role)', async () => {
		const { buttonVariants } = await import('../ui/button');
		const outline = buttonVariants({ variant: 'outline' });
		expect(outline).toContain('bg-secondary');
		expect(outline).not.toMatch(/(^|\s)border(\s|$)/);
	});

	it('has one segmented control, and tonal chips that fill when picked', async () => {
		const { toggleVariants } = await import('../ui/toggle-group');
		expect(toggleVariants({ variant: 'outline' })).toContain('data-[state=on]:bg-card');
		expect(toggleVariants({ variant: 'outline' })).not.toMatch(/(^|\s)border(\s|$)/);
		const chip = toggleVariants({ variant: 'chip' });
		expect(chip).toContain('bg-secondary');
		expect(chip).toContain('data-[state=on]:bg-primary');
	});
});

describe('a check row', () => {
	it('is an empty ring until picked, then a filled check (never a radio for picking many)', async () => {
		const { checkMarkClasses } = await import('../ui/check-row');
		expect(checkMarkClasses(false)).toContain('ring-2');
		expect(checkMarkClasses(false)).not.toContain('bg-primary');
		expect(checkMarkClasses(true)).toContain('bg-primary');
	});
});
