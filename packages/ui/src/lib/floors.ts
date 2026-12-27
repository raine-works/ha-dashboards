/**
 * The house's fans and window covers divided the way its lights are: by floor (a panel's own first),
 * each named with its room.
 *
 * @module
 */

import type { HomeAssistant } from '../types/homeassistant';
import { floorsInOrder, floorsNearestFirst } from './lights';

/** The heading of what's on no floor, below the floors. */
export const NO_FLOOR = 'Other';

/** A floor's part of a list, from {@link groupByFloor}. */
export interface FloorGroup<T> {
	/** The Home Assistant floor id; none for what's on no floor. */
	floorId?: string;
	/** Its heading; none when nothing in the list is on a floor. */
	name?: string;
	/** What's on it, in the list's order. */
	items: T[];
}

/**
 * A list divided by the floor of each item's area, in Lighting's order: `home` first and then the
 * nearest, or without one, top floor first. Floors with nothing are left out. What's on no floor comes
 * last under {@link NO_FLOOR}, so it's never lost, or without a heading when that's all there is.
 */
export function groupByFloor<T extends { areaId?: string }>(
	hass: Pick<HomeAssistant, 'areas' | 'floors'>,
	items: T[],
	home?: string,
): FloorGroup<T>[] {
	const floorOf = (item: T) => {
		const id = item.areaId ? hass.areas?.[item.areaId]?.floor_id : undefined;
		return id && hass.floors?.[id] ? id : undefined;
	};
	const groups: FloorGroup<T>[] = floorsInOrder(hass.floors, home ? floorsNearestFirst(hass.floors, home) : [])
		.map((floor) => ({
			floorId: floor.floor_id,
			name: floor.name,
			items: items.filter((item) => floorOf(item) === floor.floor_id),
		}))
		.filter((group) => group.items.length > 0);
	const rest = items.filter((item) => !floorOf(item));
	if (rest.length > 0) groups.push({ name: groups.length > 0 ? NO_FLOOR : undefined, items: rest });
	return groups;
}

const plain = (text: string) => text.toLowerCase().replaceAll('’', "'");

/**
 * A device's name with its room's in front ("Tower Fan" in the Playroom → "Playroom Tower Fan"), so
 * two of a kind can be told apart; as it is when it already says its room ("Office Blind").
 */
export const nameWithRoom = (name: string, room: string | undefined): string =>
	!room || plain(name).includes(plain(room)) ? name : `${room} ${name}`;
