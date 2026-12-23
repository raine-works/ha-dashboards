import { describe, expect, it } from 'bun:test';
import type { HassEntity, HassEntityRegistryEntry, HomeAssistant } from '../../types/homeassistant';
import { discoverOpenings } from '../alerts';
import { entityKeys, isCarEntity } from '../car-platforms';
import {
	type Car,
	carEnergy,
	carGate,
	carStatus,
	detailsWatch,
	discoverCars,
	entityLabel,
	getCarView,
	hasEngine,
	isShowable,
} from '../cars';
import { discoverThermostats } from '../climate';
import { touches } from '../hass-store';
import { discoverDoorLocks } from '../security';
import brandNames from './car-brands.json';

const brands: Record<string, { names: Record<string, string[]>; roles: Record<string, string> }> = brandNames;

/** `domain.object_id`, its translation key ('' for none), its state, its attributes, its category. */
type Row = [id: string, key: string, state: string, attributes?: Record<string, unknown>, category?: 'diagnostic'];

/** One device of an integration the dashboards don't know, named `name`. */
function device(name: string, rows: Row[], platform = 'some_brand') {
	const states: Record<string, HassEntity> = {};
	const entities: Record<string, HassEntityRegistryEntry> = {};
	for (const [entity_id, translation_key, state, attributes = {}, entity_category] of rows) {
		states[entity_id] = {
			entity_id,
			state,
			attributes,
			last_changed: '2026-12-04T10:00:00Z',
			last_updated: '2026-12-04T10:00:00Z',
		};
		entities[entity_id] = {
			entity_id,
			device_id: 'd',
			platform,
			...(translation_key && { translation_key }),
			...(entity_category && { entity_category }),
		};
	}
	const hass = { states, entities, devices: { d: { id: 'd', name } } } as unknown as HomeAssistant;
	const [car] = discoverCars(hass);
	return { hass, states, car, view: car && getCarView(car, states) };
}

const WAGON: Row[] = [
	['lock.wagon_lock', 'lock', 'locked'],
	['device_tracker.wagon_location', 'location', 'home', { latitude: 1, longitude: 2, in_zones: ['zone.home'] }],
	['sensor.wagon_odometer', 'odometer', '30210', { unit_of_measurement: 'km' }],
	['sensor.wagon_battery', 'battery_charge_level', '72', { unit_of_measurement: '%' }],
	['sensor.wagon_distance_battery', 'distance_to_empty_battery', '410', { unit_of_measurement: 'km' }],
	['sensor.wagon_charging_status', 'charging_status', 'charging'],
	['sensor.wagon_target', 'target_battery_charge_level', '90', { unit_of_measurement: '%' }],
	['sensor.wagon_trip', 'trip_meter_manual', '88.4', { unit_of_measurement: 'km', friendly_name: 'Wagon Trip meter' }],
	['sensor.wagon_vin', 'vin', 'X'],
	[
		'binary_sensor.wagon_door',
		'door_front_left',
		'on',
		{ device_class: 'door', friendly_name: 'Wagon Door front left' },
	],
	['binary_sensor.wagon_window', 'window_front_left', 'on', { device_class: 'window' }],
	[
		'binary_sensor.wagon_oil',
		'oil_level_warning',
		'on',
		{ device_class: 'problem', friendly_name: 'Wagon Oil level' },
		'diagnostic',
	],
	['button.wagon_climate_start', 'climatization_start', 'unknown', { friendly_name: 'Wagon Start climatization' }],
	['button.wagon_honk_flash', 'honk_flash', 'unknown'],
	['button.wagon_flash', 'flash', 'unknown'],
];

describe('a car of an integration the dashboards don’t know', () => {
	it('is a car, with its level, range, doors, warnings and place', () => {
		const { car, view } = device('Wagon', WAGON);
		expect(car?.name).toBe('Wagon');
		expect(view).toMatchObject({
			available: true,
			battery: 72,
			charging: 'charging',
			locked: true,
			open: ['Door front left'],
			windowsOpen: 1,
			warnings: ['Oil level'],
			place: 'Home',
			odometer: { value: 30210, unit: 'km' },
		});
		expect(view && carEnergy(view)).toBe('72% · 410 km');
		expect(carGate('home', view?.zones ?? null, null)).toBeNull();
		expect(car?.entities).toMatchObject({ flash: 'button.wagon_flash', honk: 'button.wagon_honk_flash' });
	});

	it('lists its other controls and readings, never who it is', () => {
		const { car, states } = device('Wagon', WAGON);
		expect(car?.other?.controls).toEqual([{ entityId: 'button.wagon_climate_start', starts: true }]);
		expect(car?.other?.details).toEqual(['sensor.wagon_target', 'sensor.wagon_trip']);
		expect(entityLabel(car as Car, states['sensor.wagon_trip'] as HassEntity)).toBe('Trip meter');
	});

	it('keeps its other readings up to date, and only by them', () => {
		const watch = detailsWatch(device('Wagon', WAGON).car as Car);
		expect(touches(new Set(['sensor.wagon_trip']), watch)).toBe(true);
		expect(touches(new Set(['sensor.kitchen_temperature']), watch)).toBe(false);
	});

	it('leaves its lock, climate and doors out of the house’s', () => {
		const { hass, states } = device('Wagon', [...WAGON, ['climate.wagon', 'climate', 'off']]);
		expect(discoverDoorLocks(hass, states)).toEqual([]);
		expect(discoverThermostats(hass, states, undefined)).toEqual([]);
		expect(discoverOpenings(states, hass.entities)).toEqual([]);
	});

	it('is never taken for electric: starting its climate asks twice', () => {
		// "Battery" may be the 12V one of a petrol car
		expect(hasEngine(device('Wagon', WAGON).car as Car)).toBe('maybe');
		const petrol = device('Coupe', [...WAGON, ['sensor.wagon_fuel', 'fuel_level', 'unknown']]);
		expect(hasEngine(petrol.car as Car)).toBe('yes');
	});

	it('takes neither a 12V battery nor liters for how full it is', () => {
		const { view } = device('Pickup', [
			['sensor.p_odometer', 'odometer', '1'],
			['device_tracker.p_tracker', 'tracker', 'not_home', { in_zones: [] }],
			['sensor.p_12v', '12v_battery_level', '80', { unit_of_measurement: '%' }],
			['sensor.p_fuel', 'fuel', '41', { unit_of_measurement: 'L' }],
		]);
		expect(view).toMatchObject({ battery: null, fuel: null, place: 'Away' });
	});

	it('guesses nothing from a charging state it can’t read', () => {
		const at = (state: string) =>
			device(
				'Wagon',
				WAGON.map((row): Row => (row[1] === 'charging_status' ? [row[0], row[1], state] : row)),
			).view?.charging;
		expect(at('NOT_CHARGING')).toBeNull();
		expect(at('charge_error')).toBeNull();
		expect(at('CHARGING')).toBe('charging');
		expect(at('charge_ended')).toBe('plugged');
		expect(at('FINISHED_FULLY_CHARGED')).toBe('complete');
	});

	it('reads its doors’ locks when it has no lock to turn', () => {
		const rows = (state: string): Row[] => [
			['sensor.w_mileage', 'mileage', '5'],
			['sensor.w_range', 'electric_range', '5'],
			['binary_sensor.w_doors', 'doors_lock', state, { device_class: 'lock' }],
			['binary_sensor.w_moving', 'vehicle_in_motion', 'on', { device_class: 'moving' }],
		];
		expect(device('W', rows('on')).view?.locked).toBe(false);
		expect(device('W', rows('off')).view?.locked).toBe(true);
		const { view } = device('W', rows('off'));
		expect(view && carStatus(view)).toBe('Driving');
	});

	it('says whether its climate takes a temperature', () => {
		const climate = (supported_features: number) =>
			device('Wagon', [...WAGON, ['climate.wagon', 'climate', 'off', { supported_features }]]).view?.climate;
		expect(climate(384)?.adjustable).toBe(false);
		expect(climate(385)?.adjustable).toBe(true);
	});
});

describe('the major brands’ integrations', () => {
	// What each one's published code calls its controls and readings (`car-brands.json`, read in December
	// 2026), and which of them is what
	for (const [brand, { names, roles }] of Object.entries(brands)) {
		it(brand, () => {
			const rows = Object.entries(names).flatMap(([domain, keys]) =>
				keys.map((key): Row => [`${domain}.wagon_${key}`, key, 'unknown']),
			);
			const { car } = device('Wagon', rows, brand);
			const found = Object.entries(car?.entities ?? {}).map(([role, id]) => [role, id?.split('.wagon_')[1]]);
			expect(Object.fromEntries(found)).toEqual(roles);
			for (const id of car?.other?.details ?? []) expect(id).not.toMatch(/_(vin|token|latitude|address|ssid|geocode)/);
		});
	}
});

describe('what a car’s readings keep to themselves', () => {
	it('shows no VIN, address, coordinates or dump of data', () => {
		for (const state of [
			'1FTFW1E50NFA00000',
			'https://example.com/a',
			'51.50000, -0.12000',
			'{"a": 1}',
			'x'.repeat(61),
			'unknown',
			'',
		])
			expect(isShowable(state)).toBe(false);
		for (const state of ['88.4', 'Not Charging', 'fully_charged_now', '2026-12-04T10:00:00Z'])
			expect(isShowable(state)).toBe(true);
	});
});

describe('its doors', () => {
	const rows = (...sensors: Row[]): Row[] => [
		['lock.w_lock', 'lock', 'locked'],
		['sensor.w_odometer', 'odometer', '5'],
		...sensors,
	];

	it('are named for the door, not how it isn’t', () => {
		const name = 'W Door closed left front';
		const { view } = device('W', rows(['binary_sensor.w_a', '', 'on', { device_class: 'door', friendly_name: name }]));
		expect(view?.open).toEqual(['Door left front']);
	});

	it('count once, and never the charging cable or a brake', () => {
		const { view } = device(
			'W',
			rows(
				['binary_sensor.w_windows', 'windows', 'on', { device_class: 'window' }],
				['binary_sensor.w_window', 'window_driver', 'on', { device_class: 'window' }],
				['binary_sensor.w_port', 'charge_port_door', 'on', { device_class: 'door' }],
				['binary_sensor.w_cable', 'charge_cable_lock', 'on', { device_class: 'lock' }],
			),
		);
		expect(view).toMatchObject({ windowsOpen: 1, open: [], locked: true });
	});
});

describe('which devices are cars', () => {
	const found = (rows: string[], platform?: string) =>
		!!device(
			'It',
			rows.map((id): Row => [id, '', 'on']),
			platform,
		).car;

	it('knows other integrations’ cars by their entities', () => {
		// As some of them name theirs: with a lock or a tracker, or two readings only a car has
		expect(found(['lock.it_doorlock', 'sensor.it_odometer'])).toBe(true);
		expect(found(['device_tracker.it_location', 'sensor.it_fuel_autonomy'])).toBe(true);
		expect(found(['sensor.it_current_odometer', 'sensor.it_estimated_range'])).toBe(true);
		expect(found(['lock.it_closures', 'sensor.it_tire_pressure_front_left'])).toBe(true);
	});

	it('takes nothing else for one', () => {
		expect(found(['lock.it_front_door', 'sensor.it_battery_level', 'binary_sensor.it_door'])).toBe(false);
		expect(found(['climate.it_thermostat', 'sensor.it_temperature_range'])).toBe(false);
		expect(found(['sensor.it_fuel_level', 'binary_sensor.it_leak'])).toBe(false);
		expect(found(['device_tracker.it_tag', 'sensor.it_battery_level'])).toBe(false);
		expect(found(['vacuum.it_robot', 'device_tracker.it_place', 'sensor.it_mileage'])).toBe(false);
	});

	it('is not fooled by a phone in a car, which reports the car’s fuel and odometer', () => {
		const phone = [
			'device_tracker.it_phone',
			'sensor.it_car_odometer',
			'sensor.it_car_fuel',
			'sensor.it_car_range_remaining',
		];
		expect(found(phone, 'mobile_app')).toBe(false);
		expect(found(phone)).toBe(true);
	});

	it('goes by what the entities say, not a name they share', () => {
		// A smart lock named for the garage's fuel store
		expect(found(['lock.fuel_store_lock', 'sensor.fuel_store_battery'])).toBe(false);
		const { hass } = device('Fuel store', [
			['lock.fuel_store_lock', '', 'locked'],
			['sensor.fuel_store_battery', '', '90'],
		]);
		expect(isCarEntity(hass.entities, 'lock.fuel_store_lock')).toBe(false);
		expect([...entityKeys(Object.values(hass.entities ?? {})).values()]).toEqual(['lock', 'battery']);
	});
});
