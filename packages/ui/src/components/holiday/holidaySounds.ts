/**
 * The holidays' and birthdays' sounds: a tap's clip, the wall panels' alert sound near a holiday, and
 * the holiday's sound in front of an intercom recording.
 *
 * @module
 */

import type { CharacterId } from '../../lib/holidays';
import { playClip } from '../../lib/tones';
import { activeHolidayNow } from './useHoliday';

// Each holiday's clips (sounds/, CC0 from Freesound: sounds/CREDITS.md), loaded with `import()` the
// first time that holiday plays one, so a holiday's sounds cost nothing on any other day
const SOUNDS: Record<CharacterId, () => Promise<{ default: string[] }>> = {
	birthday: () => import('./sounds/birthday'),
	'new-year': () => import('./sounds/new-year'),
	valentines: () => import('./sounds/valentines'),
	'st-patricks': () => import('./sounds/st-patricks'),
	easter: () => import('./sounds/easter'),
	'mothers-day': () => import('./sounds/mothers-day'),
	'fathers-day': () => import('./sounds/fathers-day'),
	'independence-day': () => import('./sounds/independence-day'),
	halloween: () => import('./sounds/halloween'),
	thanksgiving: () => import('./sounds/thanksgiving'),
	christmas: () => import('./sounds/christmas'),
};

// One sound at a time, then a rest: a request while one loads or plays, or within this long after it
// ends, is dropped (taps in a row, two doors opening together), so they never overlap or run on
const COOLDOWN_MS = 1500;
// While a clip loads (its length isn't known yet): long enough for any of them to load
const LOADING_MS = 10_000;
let quietUntil = 0;

/** Play one of a holiday's clips (a random one when it has several: New Year's horn or cork), or a birthday's. */
export async function playHolidaySound(id: CharacterId): Promise<void> {
	if (Date.now() < quietUntil) return;
	quietUntil = Date.now() + LOADING_MS;
	try {
		const { default: clips } = await SOUNDS[id]();
		const clip = clips[Math.floor(Math.random() * clips.length)];
		const seconds = clip ? await playClip(clip) : 0;
		quietUntil = seconds > 0 ? Date.now() + seconds * 1000 + COOLDOWN_MS : 0;
	} catch {
		// The chunk didn't load (offline): the toast still shows
		quietUntil = 0;
	}
}

/**
 * An alert toast's sound in a holiday's days (the one on or leading up to today); silence otherwise.
 * Wall panels only: their callers check `useWallPanel()`.
 */
export function playAlertHolidaySound(): void {
	const active = activeHolidayNow();
	if (active) void playHolidaySound(active.holiday.id);
}
