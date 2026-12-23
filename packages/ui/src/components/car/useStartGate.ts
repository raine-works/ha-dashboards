/**
 * Whether the garage lets a car's engine start, as it stands now.
 *
 * @module
 */

import { useHassSelector } from '../../context/HassContext';
import { garageDoors, startGate } from '../../lib/car-start';
import type { CarState } from './useCars';

/** Why the car can't be started from here (`startGate`), or null when it can; follows the garage doors live. */
export const useStartGate = (shown: CarState | undefined): string | null =>
	useHassSelector((hass) => (hass && shown ? startGate(shown.car, shown.view.zones, garageDoors(hass)) : null), {
		watch: ['cover'],
	});
