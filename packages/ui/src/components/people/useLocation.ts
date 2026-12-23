/**
 * What the maps of people and cars share: the zones to draw, and the street of whoever is outside them.
 *
 * @module
 */

import { useEffect, useState } from 'preact/compat';
import { useHassSelector } from '../../context/HassContext';
import { reverseGeocode } from '../../lib/people';
import type { MapZone } from './PeopleMap';

/** Every zone with a position (not a passive one), read while `active` (its dialog is open). */
export const useMapZones = (active: boolean): MapZone[] =>
	useHassSelector<MapZone[]>(
		(hass) =>
			active && hass
				? Object.values(hass.states)
						.filter((s) => s.entity_id.startsWith('zone.') && !s.attributes.passive)
						.flatMap((s) => {
							const { latitude, longitude, radius } = s.attributes;
							return typeof latitude === 'number' && typeof longitude === 'number'
								? [{ entityId: s.entity_id, latitude, longitude, radius: typeof radius === 'number' ? radius : 100 }]
								: [];
						})
				: [],
		{ watch: ['zone'] },
	);

/**
 * Street and town for a position outside every zone (looked up once per spot, while `enabled`);
 * null in a zone, without a position, or while it's looked up.
 */
export function usePlace(
	{ latitude: lat, longitude: lon, inZone }: { latitude: number | null; longitude: number | null; inZone: boolean },
	enabled: boolean,
): string | null {
	const [place, setPlace] = useState<string | null>(null);
	const lookup = enabled && !inZone && lat != null && lon != null;
	useEffect(() => {
		if (!lookup || lat == null || lon == null) {
			setPlace(null);
			return;
		}
		let active = true;
		reverseGeocode(lat, lon).then((p) => active && setPlace(p));
		return () => {
			active = false;
		};
	}, [lookup, lat, lon]);
	return place;
}
