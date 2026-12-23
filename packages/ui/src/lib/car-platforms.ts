/**
 * What the rest of the house needs to know of cars: the integrations whose devices are cars, so
 * house-wide discovery (locks, openings, thermostats) leaves their entities out, and the setting for
 * where their controls work. The cars themselves are in cars.ts.
 *
 * @module
 */
import type { HomeAssistant } from '../types/homeassistant';

/**
 * Car integrations the dashboards know the entities of: Kia Connect / Hyundai Bluelink (`kia_uvo`,
 * from HACS) and Home Assistant's three for Tesla. The Tesla ones also make home batteries and wall
 * chargers, which `discoverCars` tells apart.
 */
export const CAR_PLATFORMS: ReadonlySet<string> = new Set(['kia_uvo', 'tesla_fleet', 'teslemetry', 'tessie']);

/**
 * Whether an entity belongs to a car: its lock isn't a door of the house, its climate isn't a
 * thermostat (a house-wide preset must never reach it) and its doors aren't openings.
 */
export const isCarEntity = (entities: HomeAssistant['entities'], entityId: string): boolean =>
	CAR_PLATFORMS.has(entities?.[entityId]?.platform ?? '');

/**
 * Where a car's controls work (the `car_controls` house setting): `anywhere`; `home`, while the car
 * is in the Home zone; `same_zone`, while it's in a zone the dashboard is in too.
 */
export const CAR_CONTROLS = ['anywhere', 'home', 'same_zone'] as const;
/** One of `CAR_CONTROLS`. */
export type CarControls = (typeof CAR_CONTROLS)[number];
