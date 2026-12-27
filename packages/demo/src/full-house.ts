/**
 * What the full demo house adds to the demo house (`createDemoHass(…, { full: true })`, `?full`): every
 * optional feature, for the documentation's pictures and for trying them without the integrations they
 * need. Music on four speakers with a queue and a library, an alarm, two TVs, two pets with a litter box and a
 * feeder, a washer and dryer, a receipt printer, a scent diffuser, a guest network, energy by circuit,
 * the daily brief, forecasts and a month of calendar events. Everything in it is made up: the people,
 * the songs and the channels too, and its artwork is drawn here.
 */

import { qrPath } from '@app/ui/lib/qr';
import type { HassArea, HassDeviceRegistryEntry, HassEntity, HassEntityRegistryEntry } from '@app/ui/types';
import { CAR_DEVICES, carDistance, carEntities, carHistory } from './cars';

type Data = Record<string, unknown>;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** When something in the demo happened or will: `hours` from now, in ISO. */
const at = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();

/** A drawn picture as a data URI. */
const svg = (size: number, body: string) =>
	`data:image/svg+xml,${encodeURIComponent(
		`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">${body}</svg>`,
	)}`;

/** An album cover: a sky, a sun and two hills in the album's colors. */
const cover = (sky: string, sun: string, hill: string, front: string, x = 64) =>
	svg(
		600,
		`<rect width="100" height="100" fill="${sky}"/><circle cx="${x}" cy="40" r="17" fill="${sun}"/><path d="M0 70Q28 46 58 66T100 60V100H0z" fill="${hill}"/><path d="M0 84Q34 66 66 82T100 78V100H0z" fill="${front}"/>`,
	);

/** An app's tile: a color and a shape. */
const appIcon = (color: string, shape: string) =>
	`data:image/svg+xml,${encodeURIComponent(
		`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 160 90"><rect width="160" height="90" fill="${color}"/>${shape}</svg>`,
	)}`;

/** A pet's portrait: a round face with ears, in its coat's colors. */
const petPicture = (background: string, coat: string, eyes: string) =>
	svg(
		200,
		`<rect width="100" height="100" fill="${background}"/><path d="M24 46 28 14 48 30zM76 46 72 14 52 30z" fill="${coat}"/><circle cx="50" cy="56" r="30" fill="${coat}"/><circle cx="39" cy="52" r="4.5" fill="${eyes}"/><circle cx="61" cy="52" r="4.5" fill="${eyes}"/><path d="M46 63h8l-4 5z" fill="#3b2a2a"/>`,
	);

const NOW = at(0);
const entity = (entity_id: string, state: string, attributes: Data = {}): HassEntity => ({
	entity_id,
	state,
	attributes,
	last_changed: NOW,
	last_updated: NOW,
});

/** An album of the demo's library, and its songs. */
interface Album {
	id: string;
	name: string;
	artist: string;
	image: string;
	songs: [name: string, seconds: number][];
}

const ALBUMS: Album[] = [
	{
		id: 'lanterns',
		name: 'Lanterns on the Lake Road',
		artist: 'Juniper Static',
		image: cover('#f2b36b', '#fff0c9', '#a24a4f', '#4a2545'),
		songs: [
			['Porchlight', 214],
			['Slow Ferry Home', 251],
			['Paper Boats', 198],
			['The Long Way Around', 236],
			['Half Past Summer', 222],
			['Lake Road', 305],
		],
	},
	{
		id: 'tidepools',
		name: 'Small Hours',
		artist: 'Marlow & the Tidepools',
		image: cover('#12263f', '#f4e9cd', '#2c5d7c', '#0b1826', 30),
		songs: [
			['Saltwater Radio', 207],
			['Nightlight', 188],
			['Undertow', 243],
		],
	},
	{
		id: 'greenhouse',
		name: 'Greenhouse Sessions',
		artist: 'Odette Vail',
		image: cover('#cfe6c4', '#f7d774', '#5e9c76', '#23513f', 50),
		songs: [
			['Fern', 176],
			['Windowsill', 201],
			['Rain on Glass', 229],
		],
	},
	{
		id: 'orbit',
		name: 'Satellite Kitchen',
		artist: 'Quiet Harbour Club',
		image: cover('#3b2a68', '#f58fb0', '#6a4bb0', '#1c1238', 72),
		songs: [
			['Orbit for Two', 233],
			['Kettle Song', 192],
			['Copper Moon', 218],
		],
	},
];

const artistItem = (name: string) => ({ media_type: 'artist', uri: `library://artist/${name}`, name });
const albumItem = (album: Album) => ({
	media_type: 'album',
	uri: `library://album/${album.id}`,
	name: album.name,
	image: album.image,
	artists: [artistItem(album.artist)],
});
const trackItem = (album: Album, [name]: Album['songs'][number]) => ({
	media_type: 'track',
	uri: `library://track/${album.id}/${name}`,
	name,
	image: album.image,
	artists: [artistItem(album.artist)],
	album: albumItem(album),
});

const LIBRARY: Record<string, unknown[]> = {
	album: ALBUMS.map(albumItem),
	artist: ALBUMS.map((a) => ({ ...artistItem(a.artist), image: a.image })),
	track: ALBUMS.flatMap((a) => a.songs.map((song) => trackItem(a, song))),
	playlist: [
		['Sunday Morning', '#fbd38d', '#fff7e0', '#e08e6d', '#8c4a3c'],
		['Dinner With Friends', '#7a2e3a', '#f6c177', '#a8475a', '#3d1420'],
		['Focus', '#a7c5d9', '#ffffff', '#5b87a6', '#27455c'],
		['Dance in the Kitchen', '#f0719b', '#ffe066', '#a13d82', '#4b1b57'],
	].map(([name, ...colors]) => ({
		media_type: 'playlist',
		uri: `library://playlist/${name}`,
		name,
		image: cover(...(colors as [string, string, string, string])),
	})),
	radio: [
		['Harbour FM', '#1f6f78', '#ffd58a', '#2f98a3', '#0e3b41'],
		['Late Night Jazz', '#1b1b3a', '#e9c46a', '#3f3f75', '#0d0d1f'],
	].map(([name, ...colors]) => ({
		media_type: 'radio',
		uri: `library://radio/${name}`,
		name,
		image: cover(...(colors as [string, string, string, string])),
	})),
	podcast: [
		{
			media_type: 'podcast',
			uri: 'library://podcast/slow-garden',
			name: 'The Slow Garden',
			image: cover('#dcefd0', '#f2a65a', '#7aa95c', '#35582c'),
		},
	],
};

const EPISODES: Array<[name: string, minutes: number, played: boolean, resume: number]> = [
	['What to plant in June', 38, false, 14],
	['A pond in a barrel', 44, false, 0],
	['Letting the lawn go', 31, true, 0],
];

/** The queue: the album that's playing, on its second song, then a few more. */
const QUEUE = [ALBUMS[0], ALBUMS[1], ALBUMS[3]]
	.filter((album): album is Album => !!album)
	.flatMap((album) => album.songs.map((song) => ({ album, song })));
const CURRENT = 1;

const queueItem = (index: number) => {
	const entry = QUEUE[index];
	if (!entry) return null;
	return {
		queue_item_id: `q${index}`,
		name: entry.song[0],
		duration: entry.song[1],
		media_item: trackItem(entry.album, entry.song),
	};
};

// Pause, seek, volume, mute, previous, next, play media, clear, play, shuffle, announce, repeat, group
const SPEAKER_FEATURES = 1 | 2 | 4 | 8 | 16 | 32 | 512 | 8192 | 16384 | 32768 | 262144 | 524288 | 1048576;

const speaker = (id: string, name: string, state: string, volume: number, extra: Data = {}) =>
	entity(`media_player.${id}`, state, {
		friendly_name: name,
		device_class: 'speaker',
		mass_player_type: 'player',
		supported_features: SPEAKER_FEATURES,
		volume_level: volume,
		is_volume_muted: false,
		shuffle: false,
		repeat: 'off',
		...extra,
	});

const [playing] = [QUEUE[CURRENT]];
const nowPlaying: Data = {
	media_title: playing?.song[0],
	media_artist: playing?.album.artist,
	media_album_name: playing?.album.name,
	media_duration: playing?.song[1],
	media_position: 96,
	media_position_updated_at: NOW,
	media_content_id: 'library://track/lanterns/Slow Ferry Home',
	entity_picture: playing?.album.image,
	active_queue: 'demo-queue',
	group_members: ['media_player.living_room', 'media_player.kitchen'],
};

const APPS = [
	['com.example.lumen', 'Lumen', appIcon('#5b2a86', '<circle cx="80" cy="45" r="20" fill="#f9d56e"/>')],
	['com.example.reelhouse', 'Reelhouse', appIcon('#b3262e', '<path d="M66 24v42l36-21z" fill="#fff"/>')],
	[
		'com.example.wavelength',
		'Wavelength',
		appIcon('#0f6e84', '<path d="M30 45q12-26 25 0t25 0 25 0 25 0" fill="none" stroke="#fff" stroke-width="7"/>'),
	],
	[
		'com.example.fieldside',
		'Fieldside',
		appIcon(
			'#1f7a3d',
			'<circle cx="80" cy="45" r="18" fill="none" stroke="#fff" stroke-width="6"/><path d="M80 10v70" stroke="#fff" stroke-width="4"/>',
		),
	],
	[
		'com.example.storytime',
		'Storytime',
		appIcon('#e58a1f', '<path d="M52 26h26q4 0 4 4v36q0-4-4-4H52zM112 26H86q-4 0-4 4v36q0-4 4-4h26z" fill="#fff"/>'),
	],
].map(([pkg, name, icon]) => ({ package: pkg, name, icon }));

// Pause, seek, volume, mute, previous, next, on, off, play media, volume step, source, play
const TV_FEATURES = 1 | 4 | 8 | 16 | 32 | 128 | 256 | 512 | 1024 | 2048 | 16384;

const tv = (id: string, name: string, state: string, extra: Data = {}) =>
	entity(`media_player.${id}`, state, {
		friendly_name: name,
		device_class: 'tv',
		supported_features: TV_FEATURES,
		apps: APPS,
		inputs: [
			{ id: 'hdmi1', name: 'Game console', port: 1, kind: 'console' },
			{ id: 'hdmi2', name: 'Record player', port: 2, kind: 'audio' },
		],
		...extra,
	});

/** The guest network's QR code, as an image entity's picture. */
const wifiPicture = () => {
	const { size, path } = qrPath('WIFI:T:WPA;S:Rivera Guests;P:pancakes-on-sunday;;');
	return `data:image/svg+xml,${encodeURIComponent(
		`<svg xmlns="http://www.w3.org/2000/svg" width="${size * 12}" height="${size * 12}" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${size}v${size}H0z"/><path d="${path}"/></svg>`,
	)}`;
};

/** The house's circuits: their share of the draw, by hour of the day where it varies. */
const CIRCUITS: Array<[id: string, name: string, watts: (hour: number) => number]> = [
	['heat_pump', 'Heat pump', (h) => (h < 7 || h > 20 ? 520 : 940)],
	['car_charger', 'Car charger', (h) => (h >= 1 && h < 5 ? 3400 : 0)],
	['water_heater', 'Water heater', (h) => (h === 6 || h === 7 || h === 20 ? 1500 : 60)],
	['kitchen_circuit', 'Kitchen', (h) => (h === 7 || h === 12 || h === 17 || h === 18 ? 780 : 140)],
	['laundry_circuit', 'Laundry', (h) => (h >= 16 && h <= 18 ? 620 : 5)],
	['office_circuit', 'Office', (h) => (h >= 9 && h < 18 ? 210 : 35)],
];
const UNTRACKED_WATTS = 190;

/** A steady variation of 0.8 to 1.2 for a moment and a circuit, so each day differs but every run is the same. */
const vary = (seed: number) => 0.8 + 0.4 * (Math.abs(Math.sin(seed * 12.9898) * 43758.5453) % 1);

const circuitWatts = (index: number, time: number): number => {
	const circuit = CIRCUITS[index];
	return circuit ? circuit[2](new Date(time).getHours()) * vary(Math.floor(time / HOUR) + index * 71) : 0;
};
const houseWatts = (time: number) =>
	CIRCUITS.reduce((sum, _, i) => sum + circuitWatts(i, time), UNTRACKED_WATTS * vary(Math.floor(time / HOUR)));

const energySensors = (): HassEntity[] => {
	const now = Date.now();
	const pair = (id: string, name: string, watts: number) => [
		entity(`sensor.${id}_energy`, '1200', {
			friendly_name: `${name} Energy`,
			device_class: 'energy',
			state_class: 'total_increasing',
			unit_of_measurement: 'kWh',
		}),
		entity(`sensor.${id}_power`, String(Math.round(watts)), {
			friendly_name: `${name} Power`,
			device_class: 'power',
			state_class: 'measurement',
			unit_of_measurement: 'W',
		}),
	];
	return [
		...pair('house', 'House', houseWatts(now)),
		...CIRCUITS.flatMap(([id, name], i) => pair(id, name, circuitWatts(i, now))),
	];
};

const PETS = [
	{ id: 'biscuit', name: 'Biscuit', visits: 4, weight: 11.2, picture: petPicture('#f6d8b8', '#d98f4e', '#2c5a3a') },
	{ id: 'pepper', name: 'Pepper', visits: 3, weight: 9.4, picture: petPicture('#c9d6e8', '#4a4d57', '#e2b93b') },
];

const appliance = (id: string, machine: string, job: string, minutes: number) => [
	entity(`sensor.${id}_machine_state`, machine, { friendly_name: `${id} machine state` }),
	entity(`sensor.${id}_job_state`, job, { friendly_name: `${id} job state` }),
	entity(`sensor.${id}_time_remaining`, String(minutes), { friendly_name: `${id} time remaining` }),
];

/** Where an entity sits and what it's from: its area, its integration, its labels and its device. */
type Place = { area?: string; platform?: string; labels?: string[]; device?: string; key?: string };

/** Every entity the full house adds, with its place in the registries. */
const added = (): Array<[HassEntity, Place?]> => [
	// More rooms' lights, and scenes (Stateful Scenes' switches) with the lights each sets
	...(
		[
			['dining_chandelier', 'Dining Room Chandelier', 'dining_room', 'on'],
			['dining_sideboard', 'Dining Room Sideboard', 'dining_room', 'off'],
			['playroom_night_light', 'Playroom Night Light', 'playroom', 'off'],
			['playroom_ceiling', 'Playroom Ceiling', 'playroom', 'off'],
		] as const
	).map(([id, name, area, state]): [HassEntity, Place] => [
		entity(`light.${id}`, state, {
			friendly_name: name,
			supported_color_modes: ['brightness'],
			...(state === 'on' && { brightness: 140, color_mode: 'brightness' }),
		}),
		{ area, labels: ['household_light'] },
	]),
	...(
		[
			['living_room_relaxed', 'Living Room Relaxed', 'living_room', 'on', ['light.living_room_lamp']],
			['living_room_reading', 'Living Room Reading', 'living_room', 'off', ['light.living_room_ceiling']],
			['living_room_movie', 'Living Room Movie', 'living_room', 'off', ['light.living_room_lamp']],
			['bedroom_wind_down', 'Bedroom Wind Down', 'bedroom', 'off', ['light.bedroom_lamp']],
		] as const
	).flatMap(
		([id, name, area, state, lights]): Array<[HassEntity, Place]> => [
			[entity(`switch.${id}_stateful_scene`, state, { friendly_name: `${name} Stateful Scene` }), { area }],
			[entity(`scene.${id}`, NOW, { friendly_name: name, entity_id: lights }), { area }],
		],
	),
	// The integration's Bedtime switches
	[entity('switch.home_bedtime', 'off', { friendly_name: 'Home Bedtime' }), { platform: 'raineworks_dashboards' }],
	...['bedroom', 'playroom'].map((area): [HassEntity, Place] => [
		entity(`switch.${area}_bedtime`, 'off', { friendly_name: `${area} Bedtime` }),
		{ area, labels: ['bedtime'], platform: 'raineworks_dashboards' },
	]),

	// Security: an alarm, a back door
	[
		entity('alarm_control_panel.home', 'disarmed', {
			friendly_name: 'Alarm',
			code_format: 'number',
			code_arm_required: true,
			supported_features: 3,
		}),
		{ platform: 'alarmo' },
	],
	[entity('lock.back_door', 'locked', { friendly_name: 'Back Door' }), { area: 'kitchen' }],
	[
		entity('binary_sensor.front_yard_person_detected', 'off', { friendly_name: 'Front Yard Person detected' }),
		{ area: 'entry' },
	],

	// Music Assistant's speakers: two playing together, and a record player's input
	[
		speaker('living_room', 'Living Room', 'playing', 0.34, nowPlaying),
		{ area: 'living_room', platform: 'music_assistant', labels: ['household_speaker'] },
	],
	[
		speaker('kitchen', 'Kitchen', 'playing', 0.26, nowPlaying),
		{ area: 'kitchen', platform: 'music_assistant', labels: ['household_speaker'] },
	],
	[
		speaker('bedroom', 'Bedroom', 'idle', 0.18),
		{ area: 'bedroom', platform: 'music_assistant', labels: ['household_speaker'] },
	],
	[
		speaker('office', 'Office', 'idle', 0.4),
		{ area: 'office', platform: 'music_assistant', labels: ['household_speaker'] },
	],
	[entity('binary_sensor.turntable_signal', 'off', { friendly_name: 'Turntable signal' })],

	// TVs, with their display players (Party mode's)
	[
		tv('living_room_tv', 'Living Room TV', 'playing', {
			app_id: 'com.example.reelhouse',
			app_name: 'Reelhouse',
			media_title: 'The Lighthouse Keepers',
			media_artist: 'Season 2, episode 4',
			entity_picture: cover('#20364f', '#f7e3a1', '#38617f', '#101c2b', 40),
			volume_level: 0.22,
			is_volume_muted: false,
		}),
		{ area: 'living_room', platform: 'googletv', device: 'living_room_tv' },
	],
	[
		entity('remote.living_room_tv', 'on', { friendly_name: 'Living Room TV' }),
		{ platform: 'googletv', device: 'living_room_tv' },
	],
	[
		entity('sensor.living_room_tv_activity', 'playing', { friendly_name: 'Living Room TV Activity' }),
		{ platform: 'googletv', device: 'living_room_tv' },
	],
	[tv('playroom_tv', 'Playroom TV', 'off'), { area: 'playroom', platform: 'googletv' }],
	[
		entity('media_player.living_room_tv_display', 'idle', {
			friendly_name: 'Living Room TV',
			device_class: 'tv',
			mass_player_type: 'display',
			supported_features: 512 | 256,
		}),
		{ platform: 'music_assistant' },
	],

	// Pets: two cats, a litter box and a feeder
	...PETS.flatMap(
		(pet): Array<[HassEntity, Place?]> => [
			[entity(`person.${pet.id}`, 'home', { friendly_name: pet.name, entity_picture: pet.picture })],
			[entity(`sensor.${pet.id}_visits_today`, String(pet.visits), { friendly_name: `${pet.name} Visits today` })],
			[
				entity(`sensor.${pet.id}_weight`, String(pet.weight), {
					friendly_name: `${pet.name} Weight`,
					unit_of_measurement: 'lb',
				}),
			],
		],
	),
	[
		entity('vacuum.laundry_room_litter_box', 'docked', { friendly_name: 'Laundry Room Litter Box' }),
		{ platform: 'litterrobot' },
	],
	[entity('sensor.laundry_room_status_code', 'rdy', { friendly_name: 'Laundry Room Status code' })],
	[
		entity('sensor.laundry_room_waste_drawer', '42', {
			friendly_name: 'Laundry Room Waste drawer',
			unit_of_measurement: '%',
		}),
	],
	[
		entity('sensor.laundry_room_litter_level', '78', {
			friendly_name: 'Laundry Room Litter level',
			unit_of_measurement: '%',
		}),
	],
	[entity('button.laundry_room_reset', 'unknown', { friendly_name: 'Laundry Room Reset' })],
	[entity('sensor.cat_feeder_food_level', '60', { friendly_name: 'Cat Feeder Food level', unit_of_measurement: '%' })],
	[entity('sensor.cat_feeder_last_feeding', at(-5), { friendly_name: 'Cat Feeder Last feeding' })],
	[entity('sensor.cat_feeder_next_feeding', at(1.5), { friendly_name: 'Cat Feeder Next feeding' })],
	[
		entity('sensor.cat_feeder_food_dispensed_today', '0.75', {
			friendly_name: 'Cat Feeder Food dispensed today',
			unit_of_measurement: 'cups',
		}),
	],
	[entity('button.cat_feeder_give_snack', at(-26), { friendly_name: 'Cat Feeder Give snack' })],

	// Two cars: an electric one charging at home, a petrol van out
	...carEntities(entity),

	// The washer running, the dryer done with
	...appliance('washer', 'run', 'rinse', 24).map((s): [HassEntity] => [s]),
	...appliance('dryer', 'stop', 'none', 0).map((s): [HassEntity] => [s]),

	// The family calendar's next event, which its events agree with (`calendarEvents`)
	[nextEvent()],

	// The receipt printer
	[
		entity('notify.receipt_printer', NOW, { friendly_name: 'Receipt printer' }),
		{ area: 'kitchen', platform: 'escpos_printer', device: 'printer' },
	],
	[entity('binary_sensor.receipt_printer_online', 'on'), { platform: 'escpos_printer', device: 'printer' }],
	[entity('sensor.receipt_printer_paper_status', 'ok'), { platform: 'escpos_printer', device: 'printer' }],

	// The scent diffuser
	[
		entity('switch.main_floor_scent_power', 'on', { friendly_name: 'Main Floor Scent Power' }),
		{ platform: 'everscent', device: 'diffuser' },
	],
	[entity('sensor.main_floor_scent_fragrance', 'Cedar & Fig'), { platform: 'everscent', device: 'diffuser' }],
	[entity('sensor.main_floor_scent_fragrance_category', 'Woody'), { platform: 'everscent', device: 'diffuser' }],
	[entity('sensor.main_floor_scent_concentration', '2', {}), { platform: 'everscent', device: 'diffuser' }],
	[entity('binary_sensor.main_floor_scent_fragrance_low', 'off'), { platform: 'everscent', device: 'diffuser' }],
	[entity('binary_sensor.main_floor_scent_online', 'on'), { platform: 'everscent', device: 'diffuser' }],
	[entity('binary_sensor.main_floor_scent_fan', 'on'), { platform: 'everscent', device: 'diffuser' }],
	[
		entity('fan.living_room', 'on', {
			friendly_name: 'Tower Fan',
			percentage: 40,
			percentage_step: 10,
			oscillating: true,
			supported_features: 3,
		}),
		{ area: 'living_room' },
	],
	[
		entity('cover.living_room_curtains', 'closed', {
			friendly_name: 'Curtains',
			device_class: 'curtain',
			current_position: 0,
			supported_features: 15,
		}),
		{ area: 'living_room' },
	],
	[entity('button.main_floor_scent_quick_scent', 'unknown'), { platform: 'everscent', device: 'diffuser' }],
	[entity('number.main_floor_scent_quick_scent_duration', '30'), { platform: 'everscent', device: 'diffuser' }],

	[
		entity('image.guest_wifi_qr_code', NOW, { friendly_name: 'Guest Wi-Fi QR code', entity_picture: wifiPicture() }),
		{ platform: 'unifi', device: 'guest_wifi' },
	],

	// The daily brief and the affirmation
	[
		entity('sensor.daily_brief', at(-3), {
			friendly_name: 'Daily brief',
			date: NOW.slice(0, 10),
			summary:
				'A mild day with a light breeze, and rain holding off until tonight. The dentist is at 10, and soccer practice moved to the north field. The recycling goes out this evening.',
			weather: {
				condition: 'partlycloudy',
				temperature: 58,
				high: 71,
				low: 52,
				precipitation_probability: 20,
				unit: '°F',
			},
			events: calendarEvents()
				.slice(0, 3)
				.map((e) => ({ ...e, calendar: 'Family' })),
			local_news: [
				'Library reopens | The main library opens its new reading garden on Saturday, with music from noon.',
				'Bridge work done early | The river bridge is back to two lanes a week ahead of plan.',
			],
			national_news: ['Train line extended | Two more towns join the coastal line from next month.'],
			world_news: ['A record harvest of olives | Growers report the best season in a decade.'],
		}),
	],
	[
		entity('sensor.daily_affirmation_alex', at(-3), {
			text: 'You have time for what matters today. Start with the small thing, and let it carry you to the next.',
		}),
	],

	...energySensors().map((s): [HassEntity] => [s]),
	...(['alex', 'sam'] as const).flatMap(
		(id, i): Array<[HassEntity]> => [
			[entity(`device_tracker.${id}_phone`, i ? 'not_home' : 'home', { friendly_name: `${id} phone` })],
			[entity(`sensor.${id}_phone_battery_level`, i ? '54' : '88', { unit_of_measurement: '%' })],
			[entity(`sensor.${id}_phone_battery_state`, i ? 'Not Charging' : 'Charging')],
		],
	),
];

/** The full house's rooms beyond the demo's. */
export const FULL_AREAS: Record<string, HassArea> = {
	dining_room: { area_id: 'dining_room', name: 'Dining Room', floor_id: 'main_floor' },
	playroom: { area_id: 'playroom', name: 'Playroom', floor_id: 'upstairs' },
};

/** The full house's devices: those whose name shows, or that hold several entities together. */
export const FULL_DEVICES: Record<string, HassDeviceRegistryEntry> = {
	...CAR_DEVICES,
	...Object.fromEntries(
		(
			[
				['living_room_tv', 'Living Room TV', 'living_room'],
				['printer', 'Receipt printer', 'kitchen'],
				['diffuser', 'Main Floor Scent', 'living_room'],
				['guest_wifi', 'Rivera Guests', null],
			] as const
		).map(([id, name, area_id]) => [id, { id, name, name_by_user: null, area_id } as HassDeviceRegistryEntry]),
	),
};

/** The full house's states and entity registry entries, to add to the demo's. */
export function fullHouse(): {
	states: Record<string, HassEntity>;
	entities: Record<string, HassEntityRegistryEntry>;
} {
	const list = added();
	return {
		states: Object.fromEntries(list.map(([state]) => [state.entity_id, state])),
		entities: Object.fromEntries(
			list.map(([state, place = {}]) => [
				state.entity_id,
				{
					entity_id: state.entity_id,
					area_id: place.area ?? null,
					device_id: place.device ?? null,
					labels: place.labels ?? [],
					hidden: false,
					platform: place.platform ?? 'demo',
					...(place.key && { translation_key: place.key }),
				},
			]),
		),
	};
}

/** The actions the full house's features look for, by domain. */
export const FULL_SERVICES: Record<string, string[]> = {
	alarmo: ['arm', 'disarm'],
	alarm_control_panel: ['alarm_arm_home', 'alarm_arm_away', 'alarm_disarm'],
	media_player: ['media_play_pause', 'volume_set', 'join', 'unjoin', 'play_media', 'select_source'],
	music_assistant: ['get_queue', 'get_queue_items', 'edit_queue', 'get_podcast_episodes', 'get_party_url', 'search'],
	script: ['notify_people', 'daily_brief_generate'],
	notify: ['send_message'],
};

/** The house settings the full house has: what discovery can't tell (docs/cards.md). */
export const FULL_HOUSE = {
	announce_speaker: 'media_player.kitchen',
	guest_wifi_qr: 'image.guest_wifi_qr_code',
	laundry: Object.fromEntries(
		['washer', 'dryer'].map((id) => [
			id,
			{
				machine_state: `sensor.${id}_machine_state`,
				job_state: `sensor.${id}_job_state`,
				time_remaining: `sensor.${id}_time_remaining`,
			},
		]),
	),
	live_inputs: [
		{
			name: 'Turntable',
			kind: 'turntable',
			uri: 'sendspin://audio_source/demo',
			signal: 'binary_sensor.turntable_signal',
		},
	],
};

/** The family calendar: a few weeks of made-up events, relative to today. */
function calendarEvents(): Array<{ summary: string; start: string; end: string; location?: string }> {
	const day = (offset: number, hour: number, minutes = 0) => {
		const d = new Date();
		return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset, hour, minutes).toISOString();
	};
	return [
		{ summary: 'Dentist', start: day(0, 10), end: day(0, 11), location: 'Maple Street Dental' },
		{ summary: 'Soccer practice', start: day(0, 18), end: day(0, 19, 30), location: 'North field' },
		{ summary: 'Pizza night', start: day(0, 19, 45), end: day(0, 21) },
		{ summary: 'Piano lesson', start: day(1, 16), end: day(1, 16, 45) },
		{ summary: 'Book club', start: day(2, 19), end: day(2, 21) },
		{ summary: 'Farmers market', start: day(3, 9), end: day(3, 11), location: 'Town square' },
		{ summary: 'Hike with the Lees', start: day(4, 8), end: day(4, 13) },
		{ summary: 'Car service', start: day(6, 9), end: day(6, 10) },
		{ summary: 'Piano recital', start: day(8, 17), end: day(8, 18, 30) },
		{ summary: 'Grandma visits', start: day(10, 12), end: day(10, 20) },
		{ summary: 'Soccer practice', start: day(-7, 18), end: day(-7, 19, 30) },
		{ summary: 'Piano lesson', start: day(-6, 16), end: day(-6, 16, 45) },
		{ summary: 'Garden day', start: day(-3, 10), end: day(-3, 15) },
	];
}

/** The calendar entity, on the next of its events. */
function nextEvent(): HassEntity {
	const next = calendarEvents().find((e) => Date.parse(e.start) > Date.now());
	const local = (iso?: string) => {
		const d = new Date(iso ?? Date.now());
		return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 19).replace('T', ' ');
	};
	return entity('calendar.family', 'off', {
		friendly_name: 'Family',
		message: next?.summary,
		all_day: false,
		start_time: local(next?.start),
		end_time: local(next?.end),
	});
}

/** The forecast `weather/subscribe_forecast` streams: two days by the hour, or ten days. */
function forecast(type: unknown) {
	const hour = new Date().setMinutes(0, 0, 0);
	if (type === 'hourly')
		return Array.from({ length: 48 }, (_, i) => {
			const time = hour + i * HOUR;
			const h = new Date(time).getHours();
			const rain = i > 5 && i < 12 ? 60 - Math.abs(i - 8) * 12 : 5;
			return {
				datetime: new Date(time).toISOString(),
				condition: rain > 30 ? 'rainy' : h < 6 || h > 20 ? 'clear-night' : i % 5 ? 'partlycloudy' : 'sunny',
				temperature: Math.round(61 - 10 * Math.cos(((h - 3) / 24) * 2 * Math.PI)),
				precipitation_probability: rain,
				precipitation: rain > 30 ? 0.05 : 0,
				humidity: 48 + (rain > 30 ? 25 : 0),
				wind_speed: 6 + (i % 6),
				wind_bearing: 200 + i,
			};
		});
	const days = [
		'partlycloudy',
		'rainy',
		'cloudy',
		'sunny',
		'sunny',
		'partlycloudy',
		'rainy',
		'windy',
		'sunny',
		'sunny',
	];
	return days.map((condition, i) => ({
		datetime: new Date(new Date().setHours(12, 0, 0, 0) + i * DAY).toISOString(),
		condition,
		temperature: Math.round(68 + 6 * vary(i)),
		templow: Math.round(46 + 7 * vary(i + 40)),
		precipitation_probability: condition === 'rainy' ? 70 : 10,
		precipitation: condition === 'rainy' ? 0.3 : 0,
		wind_speed: condition === 'windy' ? 19 : 7,
		wind_bearing: 210,
	}));
}

const PERIOD_MS: Record<string, number> = { '5minute': 5 * 60_000, hour: HOUR, day: DAY };

/** Long-term statistics for the energy meters and the pets' sensors, made up but the same every time. */
function statistics(message: Data) {
	const step = PERIOD_MS[String(message.period)] ?? HOUR;
	const from = Date.parse(String(message.start_time));
	const to = Math.min(Date.now(), message.end_time ? Date.parse(String(message.end_time)) : Date.now());
	const starts: number[] = [];
	for (let t = from; t < to; t += step) starts.push(t);
	const row = (id: string, start: number) => {
		const distance = carDistance(id, start, start + step);
		if (distance !== null) return { start, change: distance };
		const circuit = CIRCUITS.findIndex(([name]) => id.startsWith(`sensor.${name}_`));
		const watts = (t: number) => (circuit >= 0 ? circuitWatts(circuit, t) : houseWatts(t));
		if (id.endsWith('_energy')) {
			let kWh = 0;
			for (let t = start; t < Math.min(start + step, to); t += HOUR) kWh += watts(t) / 1000;
			return { start, change: kWh };
		}
		if (id.endsWith('_power')) return { start, mean: watts(start) * vary(start / step) };
		const pet = PETS.find((p) => id.startsWith(`sensor.${p.id}_`));
		const swing = vary(start / DAY + (pet?.visits ?? 0));
		if (pet && id.endsWith('_weight')) return { start, mean: pet.weight * (0.98 + 0.03 * swing) };
		if (pet) return { start, change: Math.round(pet.visits * swing) };
		return { start, change: Math.round(4 * swing) / 4 };
	};
	return Object.fromEntries(
		(message.statistic_ids as string[]).map((id) => [id, starts.map((start) => row(id, start))]),
	);
}

/** What the full house's actions with a response answer. */
function response(domain: unknown, service: unknown, data: Data, target: Data): unknown {
	if (domain === 'calendar') return { 'calendar.family': { events: calendarEvents() } };
	if (domain !== 'music_assistant') return {};
	const player = String(target.entity_id ?? '');
	if (service === 'get_library') return { items: LIBRARY[String(data.media_type)] ?? [] };
	if (service === 'search') {
		const query = String(data.name ?? '').toLowerCase();
		const found = (type: string) =>
			(LIBRARY[type] ?? []).filter((item) => JSON.stringify(item).toLowerCase().includes(query));
		return {
			artists: found('artist'),
			albums: found('album'),
			tracks: found('track'),
			playlists: found('playlist'),
			radio: found('radio'),
			podcasts: found('podcast'),
		};
	}
	if (service === 'get_queue')
		return { [player]: { items: QUEUE.length, current_item: queueItem(CURRENT), next_item: queueItem(CURRENT + 1) } };
	if (service === 'get_queue_items') {
		const offset = Number(data.offset ?? 0);
		const items = QUEUE.map(({ album, song: [name, duration] }, index) => ({
			id: `q${index}`,
			index,
			name,
			artist: album.artist,
			album: album.name,
			duration,
			image: album.image,
			uri: `library://track/${album.id}/${name}`,
		}));
		return {
			[player]: {
				current_index: CURRENT,
				total: items.length,
				offset,
				items: items.slice(offset, offset + Number(data.limit ?? items.length)),
			},
		};
	}
	if (service === 'get_podcast_episodes')
		return {
			total: EPISODES.length,
			offset: 0,
			episodes: EPISODES.map(([name, minutes, played, resume], i) => ({
				uri: `library://podcast_episode/${i}`,
				name,
				released: at(-24 * 7 * (i + 1)),
				duration: minutes * 60,
				resume: resume * 60,
				played,
			})),
		};
	if (service === 'get_party_url') return { url: 'https://party.example.com/join/rivera' };
	return {};
}

/** The songs of an album or playlist, as Home Assistant's media browser lists them. */
function browse(id: string) {
	const album = ALBUMS.find((a) => id.endsWith(`/${a.id}`));
	const songs = (album ? [album] : ALBUMS).flatMap((a) => a.songs.map((song) => ({ a, song })));
	return {
		children: songs.map(({ a, song }) => ({
			title: `${a.artist} - ${song[0]}`,
			media_content_id: `library://track/${a.id}/${song[0]}`,
			media_class: 'track',
			can_play: true,
			thumbnail: a.image,
		})),
	};
}

/**
 * The full house's answer to a websocket command, or undefined for one it has nothing of its own for.
 *
 * @param message The command, as `hass.callWS` is given it.
 */
export function fullAnswer(message: Data): unknown {
	switch (message.type) {
		case 'call_service':
			return {
				response: response(
					message.domain,
					message.service,
					(message.service_data as Data) ?? {},
					(message.target as Data) ?? {},
				),
			};
		// The integration's own answers: a household member's dashboards, with every theme
		case 'raineworks_dashboards/info':
			return { household: ['person.alex', 'person.sam'], house: FULL_HOUSE, motion: 'full' };
		case 'raineworks_dashboards/themes':
			return { house: 'raineworks', themes: [] };
		case 'raineworks_dashboards/config_entry':
			return { config_entry_id: 'demo-music' };
		case 'raineworks_dashboards/vacuum_areas':
			return { vacuums: { 'vacuum.robot': ['entry', 'kitchen', 'living_room', 'office'] } };
		case 'config_entries/get':
			return [{ entry_id: 'demo-music', state: 'loaded' }];
		case 'media_player/browse_media':
			return browse(String(message.media_content_id));
		case 'energy/get_prefs':
			return {
				energy_sources: [{ type: 'grid', stat_energy_from: 'sensor.house_energy' }],
				device_consumption: CIRCUITS.map(([id, name]) => ({ stat_consumption: `sensor.${id}_energy`, name })),
			};
		case 'history/history_during_period':
			return carHistory(message.entity_ids as string[], Date.parse(String(message.start_time)));
		case 'recorder/statistics_during_period':
			return statistics(message);
		case 'raineworks_dashboards/push/preferences':
			return {
				person: 'person.alex',
				categories: (
					[
						[
							'security',
							'Security and safety',
							"The alarm going off, doors left open, locks that didn't lock and cars started remotely",
						],
						['doorbell', 'Doorbell', 'Someone at the door'],
						['packages', 'Packages', 'A delivery left at the door'],
						['laundry', 'Laundry', 'The washer or dryer is done'],
						['cleaning', 'Cleaning', "A robot vacuum that's stuck or needs emptying"],
						['daily', 'Daily brief', "The morning's brief and reading"],
						['affirmations', 'Affirmations', 'Your daily affirmation and birthday wishes'],
						['todo', 'To-do', "Chores assigned to you, and reminders when they're due"],
						['messages', 'Messages', 'Messages from people in the household'],
						['house', 'House', 'Everything else the house tells you'],
					] as const
				).map(([id, name, description]) => ({
					id,
					name,
					description,
					always: id === 'security',
					enabled: id !== 'affirmations' && id !== 'laundry',
				})),
			};
		default:
			return undefined;
	}
}

/** What a subscription of the full house's sends at once, or undefined for one it has nothing for. */
export function fullEvent(message: Data): unknown {
	if (message.type === 'weather/subscribe_forecast') return { forecast: forecast(message.forecast_type) };
	if (message.type === 'persistent_notification/subscribe')
		return {
			type: 'current',
			notifications: {
				update: {
					notification_id: 'update',
					title: 'Backup finished',
					message: 'Last night’s backup is ready: 1.2 GB in 4 minutes.',
					created_at: at(-9),
				},
			},
		};
	return undefined;
}

const ALARM_STATES: Record<string, string> = {
	alarm_arm_home: 'armed_home',
	alarm_arm_away: 'armed_away',
	alarm_disarm: 'disarmed',
};

/**
 * What an action does to one of the full house's entities, or undefined for one that changes nothing here.
 *
 * @param domain The action's domain (`media_player`).
 * @param service Its name (`volume_set`).
 * @param data Its data.
 * @param before The entity as it is.
 */
export function fullAction(
	domain: string,
	service: string,
	data: Data,
	before: HassEntity,
): Partial<HassEntity> | undefined {
	if (domain === 'alarm_control_panel') {
		const state = ALARM_STATES[service];
		return state ? { state } : undefined;
	}
	if (domain !== 'media_player') return undefined;
	const isTv = before.attributes.device_class === 'tv';
	switch (service) {
		case 'media_play':
			return { state: 'playing' };
		case 'media_pause':
			return { state: 'paused' };
		case 'media_play_pause':
			return { state: before.state === 'playing' ? 'paused' : 'playing' };
		case 'clear_playlist':
			// What the queue held goes, as Music Assistant's does
			return {
				state: 'idle',
				attributes: Object.fromEntries(
					Object.keys(before.attributes)
						.filter((name) => name.startsWith('media_') || name === 'entity_picture')
						.map((name) => [name, undefined]),
				),
			};
		case 'volume_set':
			return { state: before.state, attributes: { volume_level: Number(data.volume_level) } };
		case 'volume_mute':
			return { state: before.state, attributes: { is_volume_muted: data.is_volume_muted === true } };
		case 'turn_on':
			return { state: isTv ? 'on' : 'idle' };
		case 'turn_off':
			return { state: 'off' };
		default:
			return undefined;
	}
}
