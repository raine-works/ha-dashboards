/**
 * What the rest of the house needs to know of cars: which devices are cars, so house-wide discovery (locks, openings, thermostats) leaves their entities out, and the setting for
 * where their controls work. The cars themselves are in cars.ts.
 *
 * @module
 */
import type { HassEntityRegistryEntry, HomeAssistant } from '../types/homeassistant';

/**
 * Car integrations whose entities the dashboards know by name (any other's cars are found by what they
 * report, `otherCars`): Kia Connect / Hyundai Bluelink (`kia_uvo`,
 * from HACS) and Home Assistant's three for Tesla. The Tesla ones also make home batteries and wall
 * chargers, which `discoverCars` tells apart.
 */
export const CAR_PLATFORMS: ReadonlySet<string> = new Set(['kia_uvo', 'tesla_fleet', 'teslemetry', 'tessie']);

/**
 * Whether an entity belongs to a car: its lock isn't a door of the house, its climate isn't a
 * thermostat (a house-wide preset must never reach it) and its doors aren't openings.
 */
export function isCarEntity(entities: HomeAssistant['entities'], entityId: string): boolean {
	const entry = entities?.[entityId];
	if (!entities || !entry) return false;
	return CAR_PLATFORMS.has(entry.platform ?? '') || (!!entry.device_id && otherCars(entities).has(entry.device_id));
}

/**
 * What only a car reports, each a kind of evidence, by the words in what its integration calls an
 * entity. One of these and a second (or a tracker or a lock) make a device of any integration a car.
 */
const EVIDENCE = [
	/(^|_)(odometer|mileage)(_|$)/,
	/(^|_)(fuel|fuelrange|autonomy|distance_to_empty|(electric|battery|driving|ev|total|estimated|remaining)_range)(_|$)/,
	/(^|_)(tire|tyre)s?(_|$)/,
];
/** Has the car its phone is in among its sensors (Android Auto's), and is not one. */
const NEVER_CARS: ReadonlySet<string> = new Set(['mobile_app']);
/** What a car never has: a robot that reports its mileage does. */
const NEVER_DOMAINS: ReadonlySet<string> = new Set(['vacuum', 'lawn_mower']);

const domainOf = (entityId: string) => entityId.slice(0, entityId.indexOf('.'));
const wordsOf = (entityId: string) => entityId.slice(entityId.indexOf('.') + 1).split('_');

/**
 * What to call each of a device's entities (by entity id): its integration's own name for it, else its
 * id without the words they all start with (the device's name, which may itself say "range").
 */
export function entityKeys(entries: readonly HassEntityRegistryEntry[]): Map<string, string> {
	const words = entries.map((entry) => wordsOf(entry.entity_id));
	const [first = []] = words;
	let shared = 0;
	while (words.length > 1 && words.every((w) => w.length > shared + 1 && w[shared] === first[shared])) shared++;
	return new Map(
		entries.map((entry, i) => [
			entry.entity_id,
			(entry.translation_key || (words[i] ?? []).slice(shared).join('_')).toLowerCase(),
		]),
	);
}

const found = new WeakMap<object, ReadonlySet<string>>();

/**
 * The devices of any other integration that are cars, by what they report (`EVIDENCE`). It goes by the
 * registry alone, so it's worked out once per registry.
 */
export function otherCars(entities: NonNullable<HomeAssistant['entities']>): ReadonlySet<string> {
	const known = found.get(entities);
	if (known) return known;
	const byDevice = new Map<string, HassEntityRegistryEntry[]>();
	for (const entry of Object.values(entities)) {
		if (!entry.device_id || CAR_PLATFORMS.has(entry.platform ?? '')) continue;
		const list = byDevice.get(entry.device_id);
		if (list) list.push(entry);
		else byDevice.set(entry.device_id, [entry]);
	}
	const cars = new Set<string>();
	for (const [id, entries] of byDevice) {
		const domains = new Set(entries.map((entry) => domainOf(entry.entity_id)));
		if (entries.some((entry) => NEVER_CARS.has(entry.platform ?? ''))) continue;
		if ([...NEVER_DOMAINS].some((domain) => domains.has(domain))) continue;
		const keys = [...entityKeys(entries).values()];
		const evidence = EVIDENCE.filter((words) => keys.some((key) => words.test(key))).length;
		const beside = Number(domains.has('device_tracker')) + Number(domains.has('lock'));
		if (evidence > 0 && evidence + beside > 1) cars.add(id);
	}
	found.set(entities, cars);
	return cars;
}

/**
 * Where a car's controls work (the `car_controls` house setting): `anywhere`; `home`, while the car
 * is in the Home zone; `same_zone`, while it's in a zone the dashboard is in too.
 */
export const CAR_CONTROLS = ['anywhere', 'home', 'same_zone'] as const;
/** One of `CAR_CONTROLS`. */
export type CarControls = (typeof CAR_CONTROLS)[number];
