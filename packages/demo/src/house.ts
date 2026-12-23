/**
 * The demo house: a made-up two-floor home with what most houses have (lights in rooms, two
 * thermostats, a front door lock and its contact, a garage door, a blind, a fan, a robot vacuum, weather, two
 * people, a to-do list and a calendar) and none of the integrations the optional modules need
 * (Music Assistant, Alarmo, cameras, pets…), so it shows the dashboards as a new house first
 * sees them. Everything in it is made up.
 */

import type { HassArea, HassDeviceRegistryEntry, HassEntity, HassEntityRegistryEntry, HassFloor } from '@app/ui/types';
import { TIMER_LIST } from './timers';

const NOW = new Date().toISOString();
/** The next time the clock says `hour`:`minute` (the sun's rising and setting). */
function nextAt(hour: number, minute: number): string {
	const at = new Date();
	at.setHours(hour, minute, 0, 0);
	if (at.getTime() <= Date.now()) at.setDate(at.getDate() + 1);
	return at.toISOString();
}

const entity = (entity_id: string, state: string, attributes: Record<string, unknown> = {}): HassEntity => ({
	entity_id,
	state,
	attributes,
	last_changed: NOW,
	last_updated: NOW,
});

/** The floor registry: upstairs and the main floor. */
export const FLOORS: Record<string, HassFloor> = {
	upstairs: { floor_id: 'upstairs', name: 'Upstairs', level: 2 },
	main_floor: { floor_id: 'main_floor', name: 'Main Floor', level: 1 },
};

/** The area registry, each room on its floor. */
export const AREAS: Record<string, HassArea> = {
	living_room: { area_id: 'living_room', name: 'Living Room', floor_id: 'main_floor' },
	kitchen: { area_id: 'kitchen', name: 'Kitchen', floor_id: 'main_floor' },
	entry: { area_id: 'entry', name: 'Entry', floor_id: 'main_floor' },
	garage: { area_id: 'garage', name: 'Garage', floor_id: 'main_floor' },
	bedroom: { area_id: 'bedroom', name: 'Bedroom', floor_id: 'upstairs' },
	office: { area_id: 'office', name: 'Office', floor_id: 'upstairs' },
};

const COLOR_LIGHT = {
	supported_color_modes: ['color_temp', 'hs'],
	min_color_temp_kelvin: 2000,
	max_color_temp_kelvin: 6500,
};
const light = (id: string, name: string, on: boolean, extra: Record<string, unknown> = {}) =>
	entity(`light.${id}`, on ? 'on' : 'off', {
		friendly_name: name,
		supported_color_modes: ['brightness'],
		...(on && { brightness: 180, color_mode: 'brightness' }),
		...extra,
	});

/** The integration's thermostat preset, as the demo has it. */
export const PRESET_SELECT = 'select.thermostat_preset';

/** The demo's thermostat presets: what each sets a thermostat to in Heat, in Cool, and in Auto (a range). */
export const DEMO_PRESETS: Record<string, { heat: number; cool: number; auto: [number, number] }> = {
	Home: { heat: 70, cool: 72, auto: [66, 74] },
	Away: { heat: 65, cool: 78, auto: [62, 80] },
	Sleep: { heat: 67, cool: 70, auto: [64, 72] },
	'Movie night': { heat: 71, cool: 71, auto: [68, 74] },
};

/** Every entity, with the area it's in (none: the house's own, like the weather). */
const ENTITIES: Array<[HassEntity, string | null, string[]?]> = [
	[
		light('living_room_lamp', 'Living Room Lamp', true, {
			...COLOR_LIGHT,
			color_mode: 'color_temp',
			color_temp_kelvin: 2700,
		}),
		'living_room',
		['household_light'],
	],
	[light('living_room_ceiling', 'Living Room Ceiling', false), 'living_room', ['household_light']],
	[light('kitchen_pendants', 'Kitchen Pendants', true), 'kitchen', ['household_light']],
	[light('kitchen_under_cabinet', 'Kitchen Under Cabinet', false), 'kitchen', ['household_light']],
	[light('entry_light', 'Entry Light', false), 'entry', ['household_light']],
	[
		light('bedroom_lamp', 'Bedroom Lamp', true, {
			...COLOR_LIGHT,
			color_mode: 'hs',
			hs_color: [280, 60],
			rgb_color: [190, 102, 255],
		}),
		'bedroom',
		['household_light'],
	],
	[light('office_desk', 'Office Desk Lamp', false), 'office', ['household_light']],
	[
		entity('climate.downstairs', 'heat', {
			friendly_name: 'Downstairs',
			hvac_modes: ['off', 'heat', 'cool', 'heat_cool'],
			current_temperature: 69,
			temperature: 70,
			min_temp: 50,
			max_temp: 90,
			hvac_action: 'heating',
		}),
		'living_room',
	],
	[
		entity('climate.upstairs', 'heat_cool', {
			friendly_name: 'Upstairs',
			hvac_modes: ['off', 'heat', 'cool', 'heat_cool'],
			current_temperature: 71,
			target_temp_low: 66,
			target_temp_high: 74,
			min_temp: 50,
			max_temp: 90,
			hvac_action: 'idle',
		}),
		'office',
	],
	// The integration's preset select, on the preset both thermostats are at (`DEMO_PRESETS`)
	[
		entity(PRESET_SELECT, 'Home', {
			friendly_name: 'Thermostat preset',
			options: ['Home', 'Away', 'Sleep', 'Movie night', 'override'],
		}),
		null,
	],
	// The integration's timer list (timers.ts keeps its timers)
	[entity(TIMER_LIST, '0', { friendly_name: 'House timers', supported_features: 63, announce_speaker: null }), null],
	[entity('lock.front_door', 'locked', { friendly_name: 'Front Door' }), 'entry'],
	[entity('binary_sensor.front_door_contact', 'off', { friendly_name: 'Front Door', device_class: 'door' }), 'entry'],
	[
		entity('binary_sensor.kitchen_window', 'on', { friendly_name: 'Kitchen Window', device_class: 'window' }),
		'kitchen',
	],
	[
		entity('cover.garage_door', 'closed', {
			friendly_name: 'Garage Door',
			device_class: 'garage',
			supported_features: 3,
		}),
		'garage',
	],
	[
		entity('cover.bedroom_blind', 'open', {
			friendly_name: 'Bedroom Blind',
			device_class: 'blind',
			current_position: 60,
			supported_features: 15,
		}),
		'bedroom',
	],
	[
		entity('fan.bedroom', 'off', {
			friendly_name: 'Bedroom Fan',
			percentage: 0,
			percentage_step: 10,
			oscillating: false,
			supported_features: 3,
		}),
		'bedroom',
	],
	[
		entity('vacuum.robot', 'docked', {
			friendly_name: 'Robot Vacuum',
			// Pause, stop, return home, fan speed, locate, state, start, clean area
			supported_features: 4 | 8 | 16 | 32 | 512 | 4096 | 8192 | 16384,
			fan_speed: 'Standard',
			fan_speed_list: ['Quiet', 'Standard', 'Turbo'],
			battery_level: 92,
		}),
		'living_room',
	],
	[
		entity('weather.home', 'partlycloudy', {
			friendly_name: 'Home',
			temperature: 58,
			temperature_unit: '°F',
			apparent_temperature: 55,
			humidity: 41,
			wind_speed: 8,
			wind_speed_unit: 'mph',
			wind_bearing: 225,
			pressure: 30.1,
			pressure_unit: 'inHg',
			visibility: 10,
			visibility_unit: 'mi',
			cloud_coverage: 40,
			uv_index: 3,
			supported_features: 3,
		}),
		null,
	],
	[entity('sun.sun', 'above_horizon', { next_setting: nextAt(20, 31), next_rising: nextAt(5, 38) }), null],
	[
		entity('person.alex', 'home', {
			friendly_name: 'Alex Rivera',
			user_id: 'demo-user',
			device_trackers: ['device_tracker.alex_phone'],
			latitude: 40.0,
			longitude: -91.8,
		}),
		null,
	],
	[
		entity('person.sam', 'not_home', {
			friendly_name: 'Sam Rivera',
			device_trackers: ['device_tracker.sam_phone'],
			latitude: 40.05,
			longitude: -91.7,
		}),
		null,
	],
	[entity('zone.home', '1', { friendly_name: 'Home', latitude: 40.0, longitude: -91.8, radius: 100 }), null],
	[entity('todo.chores', '3', { friendly_name: 'Chores', supported_features: 127 }), null],
	[entity('todo.shopping_list', '2', { friendly_name: 'Shopping List', supported_features: 15 }), null],
	[
		entity('calendar.family', 'off', {
			friendly_name: 'Family',
			message: 'Soccer practice',
			all_day: false,
			start_time: new Date(Date.now() + 26 * 3600_000).toISOString().slice(0, 19).replace('T', ' '),
			end_time: new Date(Date.now() + 27.5 * 3600_000).toISOString().slice(0, 19).replace('T', ' '),
		}),
		null,
	],
];

/** A fresh copy of every entity's state, keyed by entity id (the demo hass changes its own). */
export function demoStates(): Record<string, HassEntity> {
	return Object.fromEntries(ENTITIES.map(([state]) => [state.entity_id, { ...state }]));
}

/** A drawn snapshot (a lawn, a path and a house or a garage), as a camera's picture. */
const snapshot = (sky: string, ground: string, shape: string) =>
	`data:image/svg+xml,${encodeURIComponent(
		`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="${sky}"/><path d="M0 420h1280v300H0z" fill="${ground}"/>${shape}</svg>`,
	)}`;

/** The cameras of the demo with cameras (`createDemoHass(…, { cameras: true })`), and a scene for a widget. */
export const demoCameraStates = (): Record<string, HassEntity> =>
	Object.fromEntries(
		[
			entity('camera.front_yard', 'idle', {
				friendly_name: 'Front Yard',
				entity_picture: snapshot(
					'#31415e',
					'#26432f',
					'<path d="M700 200h420v300H700z" fill="#8a7a68"/><path d="M660 210 910 80l250 130z" fill="#4d3b35"/><path d="M860 350h100v150H860z" fill="#33251f"/><path d="M880 500h70l140 220H760z" fill="#7d7d82"/>',
				),
			}),
			entity('camera.driveway', 'idle', {
				friendly_name: 'Driveway',
				entity_picture: snapshot(
					'#4a4f63',
					'#54565c',
					'<path d="M240 160h800v300H240z" fill="#a09684"/><path d="M400 240h480v220H400z" fill="#dedad2"/>',
				),
			}),
			entity('scene.movie_night', 'unknown', { friendly_name: 'Movie Night' }),
		].map((state) => [state.entity_id, state]),
	);

/** The widgets on the demo's cameras (`raineworks_dashboards/camera_widgets/subscribe`). */
export const DEMO_CAMERA_WIDGETS: Record<string, unknown[]> = {
	front_yard: [
		{ id: 'entry', entity_id: 'light.entry_light', x: 0.71, y: 0.4, name: 'Porch' },
		{ id: 'living', entity_id: 'light.living_room_lamp', x: 0.55, y: 0.52 },
		{ id: 'driveway', entity_id: 'camera.driveway', x: 0.14, y: 0.6 },
		{ id: 'lock', entity_id: 'lock.front_door', x: 0.71, y: 0.66 },
		{ id: 'movie', entity_id: 'scene.movie_night', x: 0.38, y: 0.32, under: true },
	],
	driveway: [
		{ id: 'front', entity_id: 'camera.front_yard', x: 0.88, y: 0.5 },
		{ id: 'garage', entity_id: 'cover.garage_door', x: 0.5, y: 0.5 },
	],
};

/** The entity registry: each entity in its area, with its labels, on no device. */
export const DEMO_ENTITIES: Record<string, HassEntityRegistryEntry> = Object.fromEntries(
	ENTITIES.map(([state, area, labels]) => [
		state.entity_id,
		{
			entity_id: state.entity_id,
			area_id: area,
			device_id: null,
			labels: labels ?? [],
			hidden: false,
			// The preset and the timers are the integration's own; the dashboards find them by that
			...(state.entity_id === PRESET_SELECT
				? { platform: 'raineworks_dashboards', translation_key: 'thermostat_preset' }
				: { platform: state.entity_id === TIMER_LIST ? 'raineworks_dashboards' : 'demo' }),
		},
	]),
);

/** The device registry: empty, since every entity sits in its area directly. */
export const DEMO_DEVICES: Record<string, HassDeviceRegistryEntry> = {};

/** The rooms the robot vacuum's map is matched to (its entity settings' `vacuum.area_mapping`). */
export const DEMO_VACUUM_AREAS: Record<string, Record<string, string[]>> = {
	'vacuum.robot': { living_room: ['1'], kitchen: ['2'], entry: ['3'], office: ['4'] },
};

/** The to-do lists' items (`todo/item/subscribe`). */
export const DEMO_TODO: Record<string, Array<Record<string, unknown>>> = {
	'todo.chores': [
		{
			uid: 'c1',
			summary: 'Take out the recycling',
			status: 'needs_action',
			due: new Date().toISOString().slice(0, 10),
		},
		{ uid: 'c2', summary: 'Water the plants', status: 'needs_action', description: 'Assigned to Sam Rivera' },
		{ uid: 'c3', summary: 'Change the furnace filter', status: 'needs_action' },
	],
	'todo.shopping_list': [
		{ uid: 's1', summary: 'Milk', status: 'needs_action' },
		{ uid: 's2', summary: 'Coffee', status: 'needs_action' },
	],
};
