/**
 * The demo's cars, made up: an electric one at home on its charger, as Teslemetry reports a Tesla, and
 * a petrol van out, as Kia Connect reports one. Their entities carry the translation keys the
 * dashboards find them by (`lib/cars.ts`).
 */

import type { HassDeviceRegistryEntry, HassEntity } from '@app/ui/types';

/** An entity of a car: its id's name, its translation key, its state and its attributes. */
type Row = [domain: string, key: string, state: string, attributes?: Record<string, unknown>];

const HOME = { latitude: 40.0, longitude: -91.8 };
const TEMPS = { min_temp: 60, max_temp: 82, target_temp_step: 1 };
const READ_WRITE = { supported_features: 3 };

/** A pressure sensor for each tire. */
const tires = (key: string, places: string[], psi: string[]): Row[] =>
	places.map((place, i) => ['sensor', `${key}_${place}`, psi[i], { unit_of_measurement: 'psi' }]);

const HATCHBACK: Row[] = [
	['lock', 'vehicle_state_locked', 'locked'],
	[
		'climate',
		'driver_temp',
		'off',
		{ ...TEMPS, temperature: 70, current_temperature: 58, hvac_modes: ['heat_cool', 'off'] },
	],
	['device_tracker', 'location', 'home', { ...HOME, in_zones: ['zone.home'], source_type: 'gps' }],
	['sensor', 'charge_state_battery_level', '64', { unit_of_measurement: '%', device_class: 'battery' }],
	['sensor', 'charge_state_battery_range', '198.4', { unit_of_measurement: 'mi' }],
	['sensor', 'charge_state_charging_state', 'charging'],
	['sensor', 'charge_state_minutes_to_full_charge', new Date(Date.now() + 95 * 60_000).toISOString()],
	['sensor', 'charge_state_charger_power', '7.2', { unit_of_measurement: 'kW', device_class: 'power' }],
	['sensor', 'climate_state_inside_temp', '58', { unit_of_measurement: '°F' }],
	...tires('vehicle_state_tpms_pressure', ['fl', 'fr', 'rl', 'rr'], ['42', '42', '41', '42']),
	['sensor', 'climate_state_outside_temp', '41', { unit_of_measurement: '°F' }],
	['sensor', 'drive_state_shift_state', 'p'],
	['sensor', 'vehicle_state_odometer', '8214.6', { unit_of_measurement: 'mi' }],
	['switch', 'charge_state_charging_state', 'on'],
	['switch', 'vehicle_state_sentry_mode', 'off'],
	['number', 'charge_state_charge_limit_soc', '80', { min: 50, max: 100 }],
	['cover', 'vehicle_state_ft', 'closed', { supported_features: 1, device_class: 'door' }],
	['cover', 'vehicle_state_rt', 'closed', { ...READ_WRITE, device_class: 'door' }],
	['cover', 'windows', 'closed', { ...READ_WRITE, device_class: 'window' }],
	['button', 'flash_lights', 'unknown'],
	['button', 'honk', 'unknown'],
	['button', 'wake', 'unknown'],
];

const VAN: Row[] = [
	['lock', 'door_lock', 'locked'],
	['climate', 'climate_control', 'off', { ...TEMPS, temperature: 72, hvac_modes: ['off', 'auto'] }],
	[
		'device_tracker',
		'location',
		'not_home',
		{ latitude: HOME.latitude + 0.021, longitude: HOME.longitude + 0.034, in_zones: [], source_type: 'gps' },
	],
	['sensor', 'fuel_level', '58', { unit_of_measurement: '%' }],
	['sensor', 'total_driving_range', '271', { unit_of_measurement: 'mi' }],
	['sensor', 'odometer', '23180', { unit_of_measurement: 'mi' }],
	['sensor', 'outside_temperature', '41', { unit_of_measurement: '°F' }],
	...tires('tire_pressure', ['front_left', 'front_right', 'rear_left', 'rear_right'], ['35', '34', '35', '35']),
	['sensor', 'last_updated_at', new Date(Date.now() - 12 * 60_000).toISOString()],
	['binary_sensor', 'front_left_door_is_open', 'off', { device_class: 'door' }],
	['binary_sensor', 'trunk_is_open', 'off', { device_class: 'door' }],
	['binary_sensor', 'front_left_window_is_open', 'off', { device_class: 'window' }],
	['binary_sensor', 'engine_is_running', 'off'],
	['binary_sensor', 'washer_fluid_warning_is_on', 'on', { device_class: 'problem' }],
	['button', 'force_refresh', 'unknown'],
];

const CARS = [
	{ id: 'hatchback', name: 'Hatchback', model: 'Electric hatchback', platform: 'teslemetry', rows: HATCHBACK },
	{ id: 'van', name: 'Family Van', model: 'Seven-seat van', platform: 'kia_uvo', rows: VAN },
];

/** Each car's entities, with what the registries say of them. */
export const carEntities = (
	entity: (id: string, state: string, attributes?: Record<string, unknown>) => HassEntity,
): [HassEntity, { platform: string; device: string; key: string }][] =>
	CARS.flatMap(({ id, name, platform, rows }) =>
		rows.map(([domain, key, state, attributes]): [HassEntity, { platform: string; device: string; key: string }] => [
			entity(`${domain}.${id}_${key}`, state, { friendly_name: `${name} ${key.replaceAll('_', ' ')}`, ...attributes }),
			{ platform, device: `car_${id}`, key },
		]),
	);

/** The cars' devices. */
export const CAR_DEVICES: Record<string, HassDeviceRegistryEntry> = Object.fromEntries(
	CARS.map(({ id, name, model }) => [`car_${id}`, { id: `car_${id}`, name, model, area_id: null }]),
);

const HOUR = 3_600_000;
/** How far each car goes, hour by hour: to work and back on weekdays, an errand on some evenings and weekends. */
const milesIn = (van: boolean, time: number) => {
	const date = new Date(time);
	const [hour, day] = [date.getHours(), date.getDate()];
	const weekend = date.getDay() % 6 === 0;
	if (weekend) return hour === 11 || hour === 15 ? 6 + ((day * 7) % 17) : 0;
	if (hour === 8 || hour === 17) return (van ? 7 : 14) + (day % 3);
	return hour === 19 && day % (van ? 2 : 3) === 0 ? 5 + (day % 5) : 0;
};

/** The hours of a period, oldest first. */
const hoursOf = (from: number, to: number) =>
	Array.from({ length: Math.ceil((to - from) / HOUR) }, (_, i) => from + i * HOUR);

/** How far a car's odometer moved in a period, for its statistics; null for any other sensor. */
export function carDistance(entityId: string, from: number, to: number): number | null {
	if (!/^sensor\.(hatchback|van)_.*odometer$/.test(entityId)) return null;
	return hoursOf(from, Math.min(to, Date.now())).reduce((sum, t) => sum + milesIn(entityId.includes('van'), t), 0);
}

/** A car's sensors over a period, as Home Assistant's history answers: each ends at what it is now. */
export function carHistory(ids: readonly string[], from: number): Record<string, { s: string; lu: number }[]> {
	const hours = hoursOf(from, Date.now());
	const of = (id: string): number[] => {
		const van = id.includes('van');
		const miles = hours.map((t) => milesIn(van, t));
		const at = (t: number) => new Date(t).getHours();
		// Overnight, two nights in three; the van fills up on a Saturday
		const charges = (t: number) => !van && at(t) < 3 && new Date(t).getDate() % 3 !== 0;
		if (/battery_level|fuel_level/.test(id)) {
			let level = van ? 46 : 58;
			const levels = hours.map((t, i) => {
				level -= miles[i] * (van ? 0.27 : 0.42);
				if (charges(t)) level = Math.min(80, level + 12);
				if (van && new Date(t).getDay() === 6 && at(t) === 12) level = 96;
				return level;
			});
			const target = van ? 58 : 64;
			const drift = target - levels[levels.length - 1];
			return levels.map((l, i) => Math.round(Math.max(4, Math.min(100, l + (drift * i) / levels.length))));
		}
		if (id.endsWith('charger_power')) return hours.map((t) => (charges(t) ? 7.2 : 0));
		if (id.endsWith('odometer')) {
			let left = (van ? 23_180 : 8214.6) - miles.reduce((a, b) => a + b, 0);
			return miles.map((m) => {
				left += m;
				return left;
			});
		}
		const outside = (t: number) => Math.round(41 - 8 * Math.cos(((at(t) - 3) / 12) * Math.PI));
		if (id.endsWith('inside_temp')) return hours.map((t, i) => (miles[i] ? 70 : outside(t) + 12));
		return /outside_temp/.test(id) ? hours.map(outside) : [];
	};
	return Object.fromEntries(
		ids.map((id) => [id, of(id).map((value, i) => ({ s: String(value), lu: hours[i] / 1000 }))]),
	);
}
