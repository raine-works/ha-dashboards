import { describe, expect, it } from 'bun:test';
import type { HassEntity, HassEntityRegistryEntry, HomeAssistant } from '../../types/homeassistant';
import { discoverOpenings } from '../alerts';
import {
	type Car,
	type CarView,
	carEnergy,
	carGate,
	carPins,
	carStatus,
	carSummary,
	carsWatch,
	chargeLeft,
	dashboardZones,
	discoverCars,
	formatMeasure,
	getCarView,
	hasEngine,
	zonesOf,
} from '../cars';
import { discoverThermostats } from '../climate';
import { discoverDoorLocks, discoverGarageBays } from '../security';

type Row = [domain: string, key: string, state: string, attributes?: Record<string, unknown>];

const entity = (entity_id: string, state: string, attributes: Record<string, unknown> = {}): HassEntity => ({
	entity_id,
	state,
	attributes,
	last_changed: '2026-12-04T10:00:00Z',
	last_updated: '2026-12-04T10:00:00Z',
});

const ZONES = [
	entity('zone.home', '1', { friendly_name: 'Home', latitude: 40, longitude: -91.8, radius: 100 }),
	entity('zone.office', '0', { friendly_name: 'Office', latitude: 40.1, longitude: -91.8, radius: 200 }),
];

/** A house with these devices' entities, ids `<domain>.<device>_<key>`. */
function house(devices: Record<string, { platform: string; name?: string; rows: Row[]; hidden?: string[] }>) {
	const states: Record<string, HassEntity> = Object.fromEntries(ZONES.map((z) => [z.entity_id, z]));
	const entities: Record<string, HassEntityRegistryEntry> = {};
	for (const [device_id, { platform, rows, hidden }] of Object.entries(devices))
		for (const [domain, translation_key, state, attributes] of rows) {
			const entity_id = `${domain}.${device_id}_${translation_key}`;
			states[entity_id] = entity(entity_id, state, attributes);
			entities[entity_id] = {
				entity_id,
				device_id,
				platform,
				translation_key,
				hidden: hidden?.includes(translation_key),
			};
		}
	const hass = {
		states,
		entities,
		devices: Object.fromEntries(Object.entries(devices).map(([id, { name }]) => [id, { id, name: name ?? id }])),
	} as unknown as HomeAssistant;
	return { hass, states };
}

const ELECTRIC: Row[] = [
	['lock', 'vehicle_state_locked', 'unlocked'],
	['lock', 'charge_state_charge_port_latch', 'locked'],
	['climate', 'climate_state_cabin_overheat_protection', 'off'],
	[
		'climate',
		'driver_temp',
		'off',
		{
			temperature: 21,
			min_temp: 15,
			max_temp: 28,
			target_temp_step: 0.5,
			current_temperature: 9,
			hvac_modes: ['heat_cool', 'off'],
		},
	],
	['device_tracker', 'route', 'not_home', { latitude: 1, longitude: 1 }],
	['device_tracker', 'location', 'home', { latitude: 40, longitude: -91.8, in_zones: ['zone.home'] }],
	['sensor', 'charge_state_battery_level', '63.6'],
	['sensor', 'charge_state_battery_range', '198.4', { unit_of_measurement: 'mi' }],
	['sensor', 'charge_state_charging_state', 'charging'],
	['sensor', 'charge_state_minutes_to_full_charge', '2026-12-04T11:35:00Z'],
	['sensor', 'drive_state_shift_state', 'p'],
	['cover', 'vehicle_state_rt', 'closed', { device_class: 'door' }],
	['cover', 'windows', 'open', { device_class: 'window' }],
	['binary_sensor', 'vehicle_state_df', 'off', { device_class: 'door' }],
];

const PETROL: Row[] = [
	['lock', 'door_lock', 'locked'],
	[
		'climate',
		'climate_control',
		'off',
		{ temperature: null, min_temp: 62, max_temp: 82, target_temp_step: 1, hvac_modes: ['off', 'auto'] },
	],
	['device_tracker', 'location', 'not_home', { latitude: 40.05, longitude: -91.7, in_zones: [] }],
	['sensor', 'car_battery_percentage', '91', { device_class: 'battery' }],
	['sensor', 'fuel_level', '10'],
	['sensor', 'total_driving_range', '1271', { unit_of_measurement: 'km' }],
	['sensor', 'last_updated_at', '2026-12-04T09:00:00Z'],
	['binary_sensor', 'trunk_is_open', 'on', { device_class: 'door' }],
	['binary_sensor', 'front_left_window_is_open', 'off', { device_class: 'window' }],
	['binary_sensor', 'fuel_level_is_low', 'on'],
	['binary_sensor', 'tire_pressure_front_left_warning_is_on', 'on'],
	['binary_sensor', 'tire_pressure_all_warning_is_on', 'on'],
	['binary_sensor', 'engine_is_running', 'off'],
];

const both = () =>
	house({
		van: { platform: 'kia_uvo', name: 'Van', rows: PETROL },
		hatch: { platform: 'teslemetry', name: 'Hatchback', rows: ELECTRIC },
		charger: { platform: 'teslemetry', name: 'Wall charger', rows: [['sensor', 'wall_connector_state', 'idle']] },
		door: { platform: 'zwave_js', name: 'Front door', rows: [['lock', 'door_lock', 'locked']] },
	});

const viewOf = (rows: Row[], platform = 'kia_uvo') => {
	const { hass, states } = house({ car: { platform, rows } });
	const [car] = discoverCars(hass);
	return getCarView(car as Car, states);
};

describe('discoverCars', () => {
	it('finds each integration’s cars by name, never their chargers or a door’s lock', () => {
		expect(discoverCars(both().hass).map((c) => c.name)).toEqual(['Hatchback', 'Van']);
	});

	it('takes the doors’ lock, the cabin’s climate and the car’s place, not their namesakes', () => {
		const [hatch] = discoverCars(both().hass);
		expect(hatch?.entities).toMatchObject({
			lock: 'lock.hatch_vehicle_state_locked',
			climate: 'climate.hatch_driver_temp',
			location: 'device_tracker.hatch_location',
		});
	});

	it('leaves out what’s hidden', () => {
		const { hass } = house({ car: { platform: 'kia_uvo', rows: PETROL, hidden: ['door_lock'] } });
		expect(discoverCars(hass)[0]?.entities.lock).toBeUndefined();
	});

	it('copes with registries not there yet', () => {
		expect(discoverCars({} as HomeAssistant)).toEqual([]);
	});
});

describe('the house’s own sections', () => {
	it('leave a car’s lock, climate and doors out', () => {
		const { hass, states } = both();
		expect(discoverDoorLocks(hass, states).map((l) => l.id)).toEqual(['lock.door_door_lock']);
		expect(discoverGarageBays(hass, states)).toEqual([]);
		expect(discoverThermostats(hass, states, undefined)).toEqual([]);
		expect(discoverOpenings(states, hass.entities)).toEqual([]);
	});
});

describe('getCarView', () => {
	it('reads an electric car', () => {
		const view = viewOf(ELECTRIC, 'teslemetry');
		expect(view).toMatchObject({
			available: true,
			battery: 64,
			fuel: null,
			charging: 'charging',
			locked: false,
			open: [],
			windowsOpen: 1,
			driving: false,
			place: 'Home',
			zones: ['zone.home'],
			climate: { on: false, target: 21, step: 0.5, startMode: 'heat_cool' },
		});
		expect(chargeLeft(view, Date.parse('2026-12-04T10:00:00Z'))).toBe('1 hr 35 min');
		expect(carEnergy(view)).toBe('64% · 198 mi');
		expect(carStatus(view)).toBe('Charging');
	});

	it('reads a petrol car, its 12V battery never taken for a charge', () => {
		const view = viewOf(PETROL);
		expect(view).toMatchObject({
			battery: null,
			fuel: 10,
			charging: null,
			locked: true,
			open: ['Trunk'],
			windowsOpen: 0,
			place: 'Away',
			zones: [],
			updated: '2026-12-04T09:00:00Z',
			climate: { target: null, startMode: 'auto' },
		});
		// The tires say it once, however many wheels do
		expect(view.warnings).toEqual(['Fuel is low', 'Check the tire pressure']);
		expect(carEnergy(view)).toBe('10% · 1,271 km');
		expect(carStatus(view)).toBe('Parked');
	});

	it('says nothing it doesn’t know when the car can’t be reached', () => {
		const view = viewOf(
			[...PETROL.map(([d, k]): Row => [d, k, 'unavailable']), ['button', 'force_refresh', '2026-12-04T09:00:00Z']],
			'kia_uvo',
		);
		expect(view).toMatchObject({ available: false, locked: null, fuel: null, open: [], zones: null, place: 'Unknown' });
		expect(view.updated).toBeNull();
		expect(carStatus(view)).toBe('Offline');
		expect(carEnergy(view)).toBeNull();
	});

	it('reads charging from a pair of sensors too', () => {
		const pair = (charging: string, plugged: string) =>
			viewOf([
				['sensor', 'ev_battery_percentage', '50'],
				['sensor', 'ev_estimated_current_charge_duration', '40'],
				['binary_sensor', 'ev_battery_is_charging', charging],
				['binary_sensor', 'ev_battery_is_plugged_in', plugged],
			]);
		expect(pair('on', 'on')).toMatchObject({ charging: 'charging', chargeMinutes: 40 });
		expect(chargeLeft(pair('on', 'on'), 0)).toBe('40 min');
		expect(pair('off', 'on')).toMatchObject({ charging: 'plugged', chargeMinutes: null });
		expect(pair('off', 'off').charging).toBe('unplugged');
	});

	it('knows a car on the road', () => {
		expect(
			carStatus(
				viewOf([
					['sensor', 'odometer', '5'],
					['sensor', 'drive_state_shift_state', 'd'],
				]),
			),
		).toBe('Driving');
	});
});

describe('formatMeasure', () => {
	it('groups thousands and sets degrees against their number', () => {
		expect(formatMeasure({ value: 12480.4, unit: 'mi' })).toBe('12,480 mi');
		expect(formatMeasure({ value: 67.6, unit: '°F' })).toBe('68°F');
	});
});

describe('carsWatch', () => {
	it('follows the cars’ own entities, zones and people, not the rest of the house', () => {
		const watch = carsWatch(discoverCars(both().hass));
		if (typeof watch !== 'function') throw new Error('a test of ids');
		expect(watch('binary_sensor.van_trunk_is_open')).toBe(true);
		expect(watch('zone.home')).toBe(true);
		expect(watch('lock.door_door_lock')).toBe(false);
	});
});

describe('carSummary', () => {
	const cars = (change: (name: string, view: CarView) => Partial<CarView>) => {
		const { hass, states } = both();
		return discoverCars(hass).map((car) => {
			const view = getCarView(car, states);
			return { car, view: { ...view, ...change(car.name, view) } };
		});
	};

	it('puts one left open before one charging', () => {
		expect(carSummary(cars(() => ({})))).toMatchObject({ id: 'van', tone: 'attention', label: 'Trunk open' });
		expect(carSummary(cars(() => ({ open: [] })))).toMatchObject({ id: 'hatch', tone: 'charging', label: '64%' });
	});

	it('is quiet about a door open on the road, and an unlocked car', () => {
		expect(carSummary(cars((name) => (name === 'Van' ? { driving: true } : { charging: 'unplugged' })))).toBeNull();
	});
});

describe('zonesOf', () => {
	const states = Object.fromEntries(ZONES.map((z) => [z.entity_id, z]));

	it('finds the zones by name and by position when Home Assistant doesn’t list them', () => {
		expect(zonesOf(entity('device_tracker.a', 'home'), states)).toEqual(['zone.home']);
		expect(zonesOf(entity('device_tracker.a', 'Office'), states)).toEqual(['zone.office']);
		expect(zonesOf(entity('device_tracker.a', 'not_home', { latitude: 40, longitude: -91.8 }), states)).toEqual([
			'zone.home',
		]);
		expect(zonesOf(entity('device_tracker.a', 'not_home', { latitude: 41, longitude: -91.8 }), states)).toEqual([]);
	});

	it('tells unknown from nowhere', () => {
		expect(zonesOf(undefined, states)).toBeNull();
		expect(zonesOf(entity('device_tracker.a', 'unavailable'), states)).toBeNull();
	});
});

describe('where a car can be controlled', () => {
	const person = (state: string, zones: string[]) => ({
		'person.alex': entity('person.alex', state, { user_id: 'u-alex', in_zones: zones }),
	});

	it('is anywhere unless the house says otherwise', () => {
		expect(carGate('anywhere', null, null)).toBeNull();
	});

	it('is home only: the car’s place, not yours', () => {
		expect(carGate('home', ['zone.home', 'zone.street'], [])).toBeNull();
		expect(carGate('home', ['zone.office'], ['zone.office'])).toContain('home');
		expect(carGate('home', [], ['zone.home'])).toContain('home');
	});

	it('is the same zone: both of you in one', () => {
		expect(carGate('same_zone', ['zone.office'], ['zone.office'])).toBeNull();
		expect(carGate('same_zone', ['zone.home'], ['zone.office'])).toContain('same place');
		// Both away is not together
		expect(carGate('same_zone', [], [])).toContain('same place');
	});

	it('is nowhere while a place isn’t known', () => {
		expect(carGate('home', null, ['zone.home'])).toContain('car');
		expect(carGate('same_zone', null, ['zone.home'])).toContain('car');
		expect(carGate('same_zone', ['zone.home'], null)).toContain('you');
	});

	it('has a wall panel at home, and anyone else where their person is', () => {
		expect(dashboardZones(person('Office', ['zone.office']), 'u-alex', true)).toEqual(['zone.home']);
		expect(dashboardZones(person('Office', ['zone.office']), 'u-alex', false)).toEqual(['zone.office']);
		expect(dashboardZones(person('unknown', []), 'u-alex', false)).toBeNull();
		expect(dashboardZones(person('Office', ['zone.office']), 'u-tablet', false)).toEqual(['zone.home']);
	});
});

describe('hasEngine', () => {
	const carOf = (rows: Row[]) => {
		const { hass, states } = house({ car: { platform: 'kia_uvo', rows } });
		const [car] = discoverCars(hass);
		return { car: car as Car, view: getCarView(car as Car, states) };
	};

	it('holds while the fuel level isn’t reported: starting its climate still needs the second tap', () => {
		for (const state of ['unknown', 'unavailable']) {
			const { car, view } = carOf(
				PETROL.map((row) => (row[1] === 'fuel_level' ? ['sensor', 'fuel_level', state] : row)),
			);
			expect(view).toMatchObject({ available: true, fuel: null });
			expect(hasEngine(car)).toBe('yes');
		}
	});

	it('is no only for a car known to be electric', () => {
		expect(hasEngine(carOf(ELECTRIC).car)).toBe('no');
		// Its fuel sensor turned off in Home Assistant, a petrol car says nothing of either
		expect(hasEngine(carOf(PETROL.filter(([, key]) => key !== 'fuel_level')).car)).toBe('yes');
		// A plug-in hybrid has both
		expect(hasEngine(carOf([...PETROL, ['sensor', 'ev_battery_percentage', '50']]).car)).toBe('yes');
	});
});

describe('carPins', () => {
	it('puts the cars whose place is known on the map', () => {
		const { hass, states } = both();
		const pins = carPins(discoverCars(hass).map((car) => ({ car, view: getCarView(car, states) })));
		expect(pins).toMatchObject([
			{ name: 'Hatchback', isHome: true, car: true },
			{ name: 'Van', isHome: false, zone: null, car: true },
		]);
		delete states['device_tracker.van_location'];
		expect(carPins(discoverCars(hass).map((car) => ({ car, view: getCarView(car, states) })))).toHaveLength(1);
	});
});
