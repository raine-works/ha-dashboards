/**
 * Telling a finished recording from a paused one, by the `media_player` state Music Assistant leaves.
 *
 * @module
 */

import type { HassEntity } from '../types/homeassistant';
import { finiteNumber as num } from './values';

// How long a recording can sit idle at its very start while it loads, before it counts as finished
const RECORDING_LOAD_MS = 60 * 1000;

/** When (epoch ms) an entity idle at the very start of its media has been there too long to be loading; undefined for any other. */
function parkedAt({ state, attributes: a }: HassEntity): number | undefined {
	if (state !== 'idle' || num(a.media_position) !== 0) return undefined;
	const updated = Date.parse(String(a.media_position_updated_at));
	return Number.isNaN(updated) ? undefined : updated + RECORDING_LOAD_MS;
}

/**
 * A spoken recording's speaker (the brief's, the scripture's) that finished it: Music Assistant 2.11
 * parks a finished queue back at the start of its last item, idle, and Home Assistant isn't told it
 * ended. One still loading reports the same for a moment, so only after a minute there. No update
 * comes when the minute is up: `useParkedNow` gives a `now` that moves on then.
 */
export const isParkedAtStart = (entity: HassEntity, now = Date.now()): boolean => {
	const at = parkedAt(entity);
	return at !== undefined && now >= at;
};

/** When (epoch ms) the next `media_player` idle at its start will count as parked there, after `now`; undefined with none. */
export function nextParkedAt(states: Record<string, HassEntity>, now: number): number | undefined {
	let next: number | undefined;
	for (const entity of Object.values(states)) {
		if (!entity.entity_id.startsWith('media_player.')) continue;
		const at = parkedAt(entity);
		if (at !== undefined && at > now && (next === undefined || at < next)) next = at;
	}
	return next;
}
