/**
 * docs/images: the documentation's pictures of the demo house (`packages/demo`), taken with Bun's
 * browser control and Chrome, each dialog opened by its button as a person would.
 *
 * `bun run demo` must be running (after `bun run build:local`). `bun scripts/screenshots.ts` takes them
 * all, `bun scripts/screenshots.ts music alarm` only those; CHROME names the browser, DEMO_URL another demo. The page's
 * clock starts at the same moment every time, so a picture changes only when the dashboards do.
 * Look at each one before committing it.
 */

import { resolve } from 'node:path';

const demo = process.env.DEMO_URL ?? 'http://localhost:4173';
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const out = resolve(import.meta.dir, '../docs/images');

/** What a picture is of. */
interface Shot {
	/** Its file name in docs/images. */
	name: string;
	/** PNG for the ones raineworks.com links to by name; WebP, a third of the size, for the rest. */
	format?: 'png';
	/** The page's query (`?full` is the house with every feature). */
	query: string;
	/** The page's size, in CSS pixels (pictures are twice that): a desktop's unless it says otherwise. */
	size?: [width: number, height: number];
	/**
	 * What to press, in order: a button's label or text (or the start of it); `fill:<box>=<words>` types into the box
	 * with that placeholder or label.
	 */
	press?: string[];
	/** The whole page, though a dialog is open: otherwise a dialog's picture is of the dialog. */
	page?: boolean;
	/** When the page's clock starts (local time), for a holiday: an ordinary June afternoon otherwise. */
	date?: string;
	/** Only this part of the page. */
	clip?: Box;
	/** Let it move (it's held still otherwise): what draws only in motion. */
	motion?: boolean;
	/** Wait for this element (a CSS selector) first: what comes and goes on its own. */
	until?: string;
	/** How long to let it settle before the picture, in ms. */
	settle?: number;
}

const DESKTOP: [number, number] = [1440, 900];
const DIALOG: [number, number] = [1200, 820];
const PANEL: [number, number] = [1280, 800];
const PHONE: [number, number] = [390, 794];
const ORDINARY_DAY = '2026-06-10T17:24:00';

const more = (item: string) => ['More', item];

const SHOTS: Shot[] = [
	{ name: 'home-dark', format: 'png', query: '?full', size: DESKTOP },
	{ name: 'home-light', format: 'png', query: '?full&light', size: DESKTOP },
	{ name: 'phone', format: 'png', query: '?full', size: PHONE },
	{ name: 'wall-panel', format: 'png', query: '?full&card=panel', size: PANEL },
	{ name: 'room', query: '?full', size: DIALOG, press: ['Living Room:'] },
	{ name: 'bedtime', query: '?full&card=panel', size: PANEL, press: ['Bedtime'] },
	{ name: 'alarm', query: '?full', size: DIALOG, press: ['Arm Away'] },
	{ name: 'cameras', query: '?full', size: DIALOG, press: ['Cameras', 'Front Yard'], settle: 6000 },
	{ name: 'music', query: '?full', size: DIALOG, press: ['Music:'] },
	{ name: 'music-queue', query: '?full', size: DIALOG, press: ['Music:', 'Queue'] },
	{ name: 'music-browse', query: '?full', size: DIALOG, press: ['Music:', 'Browse'] },
	{ name: 'party', query: '?full', size: DIALOG, press: ['Music:', 'Party'], page: true },
	{
		name: 'timers',
		query: '?full&card=panel',
		size: PANEL,
		press: ['Timer', '15 min', 'fill:Name (optional)=Pasta', '10 min'],
	},
	{ name: 'weather', query: '?full', size: DIALOG, press: ['Weather:'] },
	{ name: 'weather-effects', query: '?full&weather=snowy', size: DESKTOP, motion: true, settle: 4000 },
	{ name: 'weather-rain', query: '?full&weather=pouring', size: PANEL, motion: true, settle: 4000 },
	{
		name: 'weather-lightning',
		query: '?full&weather=lightning-rainy',
		size: PANEL,
		motion: true,
		until: '.weather-lightning',
		settle: 40,
	},
	{
		name: 'weather-wind',
		query: '?full&weather=windy',
		size: PANEL,
		motion: true,
		until: '.weather-gust',
		settle: 1700,
	},
	{ name: 'weather-night', query: '?full&weather=clear-night', size: PANEL, motion: true, settle: 4000 },
	{ name: 'calendar', query: '?full', size: DIALOG, press: ['Calendar'] },
	{ name: 'todo', query: '?full', size: DIALOG, press: more('To-do') },
	{ name: 'tvs', query: '?full', size: DIALOG, press: more('TVs') },
	{ name: 'messages', query: '?full', size: DESKTOP, press: [...more('Messages'), 'Living Room TV'] },
	{ name: 'energy', query: '?full', size: DIALOG, press: more('Energy') },
	{ name: 'daily', query: '?full', size: DIALOG, press: more('Daily') },
	{ name: 'vacuum', query: '?full', size: DIALOG, press: more('Vacuum') },
	{ name: 'cars', query: '?full', size: DIALOG, press: [...more('Cars'), 'Hatchback'], settle: 4000 },
	{ name: 'pets', query: '?full', size: DIALOG, press: ['Show pet care'] },
	{ name: 'laundry', query: '?full', size: DIALOG, press: ['Laundry'], page: true },
	{ name: 'guest-wifi', query: '?full&card=panel', size: PANEL, press: more('Guest Wi-Fi') },
	{ name: 'phone-alerts', query: '?full', size: DIALOG, press: more('Phone alerts') },
	{ name: 'people', query: '?full', size: DIALOG, press: ['Show where everyone is'], settle: 4000 },
	{ name: 'holiday', query: '?full', size: DESKTOP, date: '2026-10-31T17:24:00' },
	{
		name: 'holiday-tap',
		query: '?full',
		size: DESKTOP,
		date: '2026-12-25T17:24:00',
		press: ['Christmas'],
		motion: true,
		settle: 140,
		clip: { x: 230, y: 16, width: 360, height: 90 },
	},
	{
		name: 'holiday-messages',
		query: '?full',
		size: DESKTOP,
		date: '2026-12-25T17:24:00',
		press: [...more('Messages'), 'Living Room TV'],
	},
	{ name: 'phone-music', query: '?full', size: PHONE, press: ['Music'], page: true },
	{ name: 'phone-climate', query: '?full', size: PHONE, press: ['Climate'], page: true },
	{ name: 'appearance', query: '?full', size: DIALOG, press: more('Appearance') },
];

/**
 * What runs in the page before its own scripts: a clock that starts at `start` and runs on, storage of its own, and `press()`, which
 * finds a visible button by its label or text through the card's shadow roots and clicks it.
 */
const pageScript = (start: number) => `{
	const RealDate = Date;
	const offset = ${start} - RealDate.now();
	globalThis.Date = class extends RealDate {
		constructor(...args) { args.length ? super(...args) : super(RealDate.now() + offset); }
		static now() { return RealDate.now() + offset; }
	};
	const all = (root, found = []) => {
		for (const el of root.querySelectorAll('*')) {
			found.push(el);
			if (el.shadowRoot) all(el.shadowRoot, found);
		}
		return found;
	};
	// Settings a shot picks are its own: the pages share one browser's storage
	const kept = new Map();
	Object.defineProperty(globalThis, 'localStorage', { value: {
		getItem: (key) => kept.get(key) ?? null,
		setItem: (key, value) => void kept.set(key, String(value)),
		removeItem: (key) => void kept.delete(key),
		clear: () => kept.clear(),
		key: (i) => [...kept.keys()][i] ?? null,
		get length() { return kept.size; },
	} });
	globalThis.shows = (selector) => all(document).some((el) => el.matches(selector));
	globalThis.press = (words) => {
		const buttons = all(document).filter((el) => el.matches('button,[role=button],[role=tab],[role=menuitem]') && el.getClientRects().length);
		const label = (el) => (el.getAttribute('aria-label') ?? '').trim();
		const text = (el) => el.textContent.trim();
		// The topmost layer first: a dialog's or the menu's buttons come last in the page
		buttons.reverse();
		const button =
			buttons.find((el) => label(el) === words || text(el) === words) ??
			buttons.find((el) => label(el).startsWith(words) || text(el).startsWith(words)) ??
			buttons.find((el) => label(el).includes(words) || text(el).includes(words));
		button?.click();
		return !!button || buttons.map((el) => label(el) || text(el)).join(' | ');
	};
	globalThis.fill = (name, words) => {
		const box = all(document).find((el) => el.matches('input,textarea') && [el.placeholder, el.getAttribute('aria-label')].includes(name));
		if (!box) return false;
		Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), 'value').set.call(box, words);
		box.dispatchEvent(new Event('input', { bubbles: true }));
		return true;
	};
	/** The open dialog's box on the page (the last one opened), or null. */
	globalThis.dialogBox = () => {
		const dialog = all(document).filter((el) => el.matches('[data-slot=dialog-content]')).pop();
		if (!dialog) return null;
		const { x, y, width, height } = dialog.getBoundingClientRect();
		return { x, y, width, height };
	};
}`;

type Box = { x: number; y: number; width: number; height: number };

/** A dialog's box with a little of the page around it, inside the page. */
function around(box: Box, width: number, height: number): Box {
	const margin = 20;
	const x = Math.max(0, Math.floor(box.x - margin));
	const y = Math.max(0, Math.floor(box.y - margin));
	return {
		x,
		y,
		width: Math.min(width, Math.ceil(box.x + box.width + margin)) - x,
		height: Math.min(height, Math.ceil(box.y + box.height + margin)) - y,
	};
}

const fileOf = (shot: Shot) => resolve(out, `${shot.name}.${shot.format ?? 'webp'}`);

/** Takes one picture; returns what went wrong, if anything did. */
async function take(shot: Shot): Promise<string | undefined> {
	const [width, height] = shot.size ?? DESKTOP;
	const view = new Bun.WebView({
		width,
		height,
		backend: { type: 'chrome', path: chrome, argv: process.getuid?.() === 0 ? ['--no-sandbox'] : [] },
	});
	try {
		await view.navigate('about:blank');
		const phone = width < 600;
		await view.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: phone });
		if (phone) await view.cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
		// Nothing caught halfway: numbers and dialogs change at once (the weather effects and confetti need motion to draw)
		if (!shot.motion)
			await view.cdp('Emulation.setEmulatedMedia', {
				features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
			});
		const start = new Date(shot.date ?? ORDINARY_DAY).getTime();
		await view.cdp('Page.addScriptToEvaluateOnNewDocument', { source: pageScript(start) });
		await view.navigate(`${demo}/${shot.query}`);
		await Bun.sleep(2500);
		for (const [i, words] of (shot.press ?? []).entries()) {
			if (i > 0) await Bun.sleep(900);
			const [, box, typed] = /^fill:(.+)=(.*)$/.exec(words) ?? [];
			if (box) {
				if (!(await view.evaluate(`fill(${JSON.stringify(box)}, ${JSON.stringify(typed)})`))) return `no box "${box}"`;
			} else {
				const pressed = await view.evaluate<true | string>(`press(${JSON.stringify(words)})`);
				if (pressed !== true) return `no button "${words}" among: ${pressed}`;
			}
		}
		if (shot.until) {
			const deadline = Date.now() + 20_000;
			while (!(await view.evaluate(`shows(${JSON.stringify(shot.until)})`))) {
				if (Date.now() > deadline) return `no ${shot.until}`;
				await Bun.sleep(100);
			}
		}
		await Bun.sleep(shot.settle ?? 2400);
		const box = shot.page || shot.clip ? null : await view.evaluate<Box | null>('dialogBox()');
		const { data } = await view.cdp<{ data: string }>('Page.captureScreenshot', {
			format: shot.format ?? 'webp',
			...(!shot.format && { quality: 86 }),
			...(shot.clip && { clip: { ...shot.clip, scale: 1 } }),
			...(box && { clip: { ...around(box, width, height), scale: 1 } }),
		});
		await Bun.write(fileOf(shot), Buffer.from(data, 'base64'));
	} finally {
		view.close();
	}
}

const up = await fetch(demo).then(
	(r) => r.ok,
	() => false,
);
if (!up) throw new Error('Start the demo first: bun run build:local && bun run demo');

const wanted = process.argv.slice(2);
const unknown = wanted.filter((name) => !SHOTS.some((s) => s.name === name));
if (unknown.length) throw new Error(`No such picture: ${unknown.join(', ')}`);
const queue = SHOTS.filter((s) => !wanted.length || wanted.includes(s.name));
let failed = false;
// Three at a time: more and Chrome's pages starve each other's animations
await Promise.all(
	Array.from({ length: 3 }, async () => {
		for (let shot = queue.shift(); shot; shot = queue.shift()) {
			const problem = await take(shot).catch((err) => String(err));
			if (problem) failed = true;
			console.log(problem ? `${shot.name}: ${problem}` : fileOf(shot));
		}
	}),
);
Bun.WebView.closeAll();
process.exit(failed ? 1 : 0);
