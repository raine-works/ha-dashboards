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
