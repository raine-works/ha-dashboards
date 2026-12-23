/** A clock for telling a finished recording from one still loading. */

import { useEffect, useState } from 'preact/compat';
import { useHassSelector } from '../context/HassContext';
import { nextParkedAt } from '../lib/parked';

/**
 * Epoch ms that moves on only when a speaker idle at its recording's start has been there long enough
 * to count as finished (`isParkedAtStart`): Home Assistant sends nothing then, so without it a
 * finished brief would read "Paused" until some speaker changed. Off (`enabled` false), it scans nothing.
 */
export function useParkedNow(enabled = true): number {
	const [now, setNow] = useState(() => Date.now());
	const due = useHassSelector((hass) => (enabled && hass ? nextParkedAt(hass.states, now) : undefined), {
		watch: ['media_player'],
	});
	useEffect(() => {
		if (due === undefined) return;
		const timer = setTimeout(() => setNow(Date.now()), Math.max(0, due - Date.now()));
		return () => clearTimeout(timer);
	}, [due, now]);
	return now;
}
