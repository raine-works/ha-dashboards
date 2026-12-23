/**
 * Whether a car's engine may be started from the dashboards: never at home with the garage shut, since
 * an engine running in a closed garage fills it, and the house, with carbon monoxide.
 *
 * @module
 */
import type { HomeAssistant } from '../types/homeassistant';
import { type Car, hasEngine } from './cars';
import { discoverGarageBays, type GarageStatus, garageStatus } from './security';

/** A garage door, by its whole name, and what it's doing. */
export interface GarageDoor {
	name: string;
	status: GarageStatus;
}

/** Every garage door of the house (never a car's own doors, nor a hidden one). */
export const garageDoors = (hass: Pick<HomeAssistant, 'entities' | 'states'>): GarageDoor[] =>
	discoverGarageBays(hass, hass.states).map(({ id, name }) => {
		const { state, attributes } = hass.states[id];
		return {
			name: (attributes.friendly_name as string | undefined) ?? name,
			status: garageStatus(state, undefined, attributes.current_position),
		};
	});

const SAYS: Record<Exclude<GarageStatus, 'open'>, string> = {
	closed: 'is closed',
	opening: 'is still opening',
	closing: 'is closing',
	stopped: 'is only partly open',
	offline: 'is offline',
};

/**
 * Why the car can't be started from here, or null when it can: a car that has an engine, or may have
 * one, starts only with every garage door online and all the way open. Which door it's behind isn't
 * known, so they all count. `zones` is where it is (`CarView.zones`): away from home the garage doesn't
 * matter, and not known counts as home. A house without a garage door has nothing to check.
 */
export function startGate(car: Car, zones: readonly string[] | null, doors: readonly GarageDoor[]): string | null {
	if (hasEngine(car) === 'no' || (zones && !zones.includes('zone.home'))) return null;
	const shut = doors.flatMap(({ name, status }) => (status === 'open' ? [] : [`${name} ${SAYS[status]}`]));
	if (!shut.length) return null;
	const where = zones ? 'while the car’s home' : 'unless the car’s known to be away';
	return `${shut.join(', ')}. Starting it needs the garage open ${where}.`;
}
