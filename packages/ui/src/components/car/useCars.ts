/**
 * The cars as the header chip, the More menu, the dialog and the map read them, and whether this
 * dashboard may control one.
 *
 * @module
 */

import { useHassSelector } from '../../context/HassContext';
import { useHouseConfig } from '../../context/HouseConfig';
import { useWallPanel } from '../../context/WallPanel';
import { type Car, type CarView, carGate, carsWatch, dashboardZones, discoverCars, getCarView } from '../../lib/cars';

/** A car with what it's doing now. */
export interface CarState {
	car: Car;
	view: CarView;
}

/** Every car (discovered) with its view; re-renders only when one of its entities, a zone or a person changes. */
export function useCars(): CarState[] {
	// The registries alone say which cars there are
	const cars = useHassSelector((hass) => (hass ? discoverCars(hass) : []), { watch: [] });
	return useHassSelector((hass) => cars.map((car) => ({ car, view: getCarView(car, hass?.states ?? {}) })), {
		watch: carsWatch(cars),
	});
}

/** Why a car's controls are off on this dashboard (the Car controls setting), or null when they work. */
export function useCarGate(view: CarView | undefined): string | null {
	const { carControls } = useHouseConfig();
	const wallPanel = useWallPanel();
	const here = useHassSelector((hass) => (hass ? dashboardZones(hass.states, hass.user?.id, wallPanel) : null), {
		watch: ['zone', 'person'],
	});
	return carGate(carControls, view?.zones ?? null, here);
}
