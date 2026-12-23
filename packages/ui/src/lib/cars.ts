/**
 * Cars: discovery, what each one is doing, and whether the dashboard may control it from here.
 *
 * What a car can do comes from the entities it has, so a car with less (a petrol car, a Kia beside a
 * Tesla) shows less rather than differently. The integrations in `CAR_PLATFORMS` are known by their own
 * names for things (`ROLES`). A car of any other is found by what it reports (`otherCars`): its roles by
 * the words in its entities' names (`WORDS`), its doors, windows and warnings by Home Assistant's
 * device classes, and whatever is left over listed as it is (`others`, `details`).
 *
 * @module
 */
import type { HassEntity, HassEntityRegistryEntry, HomeAssistant } from '../types/homeassistant';
import { CAR_PLATFORMS, type CarControls, entityKeys, otherCars } from './car-platforms';
import { type EntityWatch, watchEntityIds } from './hass-store';
import { haversineMeters } from './people';
import { isUnavailable } from './values';

/** What each thing a car has is called, by integration: `[domain, translation keys]`, the first found wins. */
const ROLES = {
	lock: ['lock', ['door_lock', 'vehicle_state_locked']],
	climate: ['climate', ['climate_control', 'driver_temp', 'primary']],
	location: ['device_tracker', ['location']],
	battery: ['sensor', ['ev_battery_percentage', 'charge_state_battery_level', 'charge_state_usable_battery_level']],
	fuel: ['sensor', ['fuel_level']],
	range: ['sensor', ['total_driving_range', 'charge_state_battery_range', 'ev_driving_range', 'fuel_driving_range']],
	odometer: ['sensor', ['odometer', 'vehicle_state_odometer']],
	insideTemp: ['sensor', ['climate_state_inside_temp']],
	outsideTemp: ['sensor', ['outside_temperature', 'climate_state_outside_temp']],
	chargingState: ['sensor', ['charge_state_charging_state']],
	chargeEnd: ['sensor', ['charge_state_minutes_to_full_charge', 'ev_estimated_current_charge_duration']],
	charging: ['binary_sensor', ['ev_battery_is_charging']],
	pluggedIn: ['binary_sensor', ['ev_battery_is_plugged_in', 'charge_state_conn_charge_cable']],
	shift: ['sensor', ['drive_state_shift_state']],
	engine: ['binary_sensor', ['engine_is_running']],
	updated: ['sensor', ['last_updated_at']],
	chargeSwitch: ['switch', ['charge_state_charging_state', 'ev_charging']],
	chargeLimit: ['number', ['charge_state_charge_limit_soc']],
	chargePort: ['cover', ['charge_state_charge_port_door_open']],
	trunk: ['cover', ['vehicle_state_rt']],
	frunk: ['cover', ['vehicle_state_ft']],
	windows: ['cover', ['windows']],
	ventWindows: ['button', ['vent_all_windows']],
	closeWindows: ['button', ['close_all_windows']],
	sentry: ['switch', ['vehicle_state_sentry_mode']],
	flash: ['button', ['flash_lights', 'start_hazard_lights']],
	honk: ['button', ['honk', 'start_hazard_lights_and_horn']],
	refresh: ['button', ['force_refresh', 'wake']],
} as const satisfies Record<string, readonly [string, readonly string[]]>;

/** One of the things a car can have (`ROLES`). */
export type CarRole = keyof typeof ROLES;

/**
 * The same for a car of any other integration, by the words its names end with, the best match first,
 * and the words that make one something else. Whether a level is a percentage shows only in its state.
 */
const WORDS: Partial<Record<CarRole, { ends: readonly RegExp[]; not?: RegExp }>> = {
	lock: {
		ends: [/(^|_)(doors?|vehicle|closures)(_?(locks?|locked))?$/, /./],
		not: /charg|port|trunk|tailgate|guard|fuel|glove/,
	},
	climate: { ends: [/./], not: /overheat|aux|seat|pet/ },
	location: { ends: [/(^|_)(location|position|tracker)$/, /./], not: /route|destination/ },
	battery: {
		ends: [
			/(^|_)(state_of_charge|soc)$/,
			/(^|_)(battery_(level|percentage|percent|charge_level|soc)|remaining_battery_percent)$/,
		],
		not: /12v|twelve|starter|service|aux|key|fob|target|min|max|limit|volt|threshold|since|trip|end_of|profile/,
	},
	fuel: {
		ends: [/fuel_percent(age)?$/, /(fuel|tank)_level(_percent)?$/, /(^|_)(fuel|remaining_fuel|fuel_amount)$/],
		not: /average|low|warning/,
	},
	range: {
		ends: [
			/(^|_)(total_range|range_total|driving_range|combined_range)$/,
			/^(estimated_|remaining_)?range$/,
			/(^|_)((electric|battery|ev|estimated|remaining)_range|range_electric|range_ac_off|battery_autonomy|autonomy|distance_to_empty(_battery)?)$/,
			/(^|_)(range|fuelrange|range_(fuel|gas|liquid)|distance_to_empty_tank)$/,
		],
		not: /full_charge|adblue|threshold|added|session|service|after|since|discharge|unavailable/,
	},
	odometer: { ends: [/(^|_)(odometer|mileage)(_(km|mi))?$/], not: /trip|charging|overall/ },
	insideTemp: {
		ends: [/(^|_)(inside|interior|internal|cabin)_?temp(erature)?$/, /(^|_)temperature_(inside|interior)$/],
	},
	outsideTemp: {
		ends: [
			/(^|_)(outside|exterior|external|outdoor|ambient(_air)?)_?temp(erature)?$/,
			/(^|_)temperature_(outside|exterior)$/,
		],
	},
	chargingState: { ends: [/(^|_)(charging|charge)_(status|state)$/], not: /schedul/ },
	chargeSwitch: {
		ends: [/(^|_)(charging(_switch|_enabled)?|charger|elvehcharge)$/],
		not: /direct|quiet|schedul|polling/,
	},
	chargeLimit: { ends: [/(^|_)(charge_limit(_target)?|target_soc|max_soc|charg(e|ing)_target)$/], not: /location/ },
	chargePort: { ends: [/(^|_)(charge_?port(_door)?|charger_door)$/] },
	engine: { ends: [/(^|_)engine(_(on|running|is_running|status|state))?$/], not: /check|light|warn|fault|block/ },
	trunk: { ends: [/(^|_)(trunk|tailgate|liftgate|boot|hatch|rear_cargo)$/] },
	frunk: { ends: [/(^|_)(frunk|hood|bonnet|front_cargo)$/] },
	windows: { ends: [/(^|_)windows$/] },
	flash: {
		ends: [/(^|_)(flash|flash_(lights|indicators)|light_flash|hazard_lights)$/, /^(button_)?lights$/, /sigpos_start/],
		not: /honk|horn|trailer|alert|stop/,
	},
	honk: {
		ends: [/^(?!.*(light|flash|alert))(.*_)?(horn|honk|buzzer)$/, /(^|_)(honk|horn)(_|$)/],
		not: /stop|cancel/,
	},
	refresh: {
		ends: [
			/(^|_)(wake|wake_?up|wake_vehicle(_experimental)?)$/,
			/(^|_)((force|request|deep)_refresh|refresh_vehicle_(status|data)|force_data_(update|refresh))$/,
			/(^|_)(refresh|update_(vehicle_)?data|get_current_overview)$/,
		],
	},
};

/** A battery called only that is the one that drives the car when the car also charges: else it's the 12V one. */
const CHARGES = /(^|_)(charging|charge_limit|plugged)(_|$)/;

/** A control of an unknown integration's that may start the engine or burn fuel, whatever its name says it starts. */
const STARTS =
	/engine|ignition|start_vehicle|remote_?start|autostart|climat|air_?con|precond|preheat|preclimat|hvac|webasto|auxiliary|aux_?heat/;
/**
 * What starts nothing, though its name says one of those: `STARTS` leaves these out. Some are choices for the
 * next start ("Front Defrost with Climate", "Climate Desired Defrost").
 */
const STARTS_NOTHING = /(^|_)(stop|cancel|battery|departure|rpm|enginerpm|with_climate|desired)(_|$)/;
/**
 * Sensors that would read as an open or unlocked car, and aren't: the charging cable's latch and door, a
 * parking brake (some file it as a lock).
 */
const NOT_OPENINGS = /(charg|plug|cable).*(lock|door|port|flap)|brake.*status/;
/** One sensor for all the doors or windows, beside one for each. */
const ALL_OF = /^(any_)?(doors?|windows?)(_open)?$/;
/** What isn't listed: who the car or its owner is, where it is (the map's to show), and its integration's own workings. */
const NOT_DETAILS =
	/(^|_)(vin|gps|ids?|token|key|pin|passw\w*|secret|api|image|url|registration\w*|licen[cs]e|plate|serial\w*|imei|iccid|imsi|msisdn|phone\w*|e?mail|owner|user(name)?|account|address|street|latitude|longitude|coordinates|location|position|destination|ssid|(mac|ip)_address|recall|warranty|plan|geocode\w*|active_driver|next_stop\w*|altitude|elevation|heading|bearing|dealer\w*|messages|wifi\w*|cellular\w*)(_|$)/;

/** Doors and lids by the integrations' names for their sensors, in the words a person uses. */
const OPENINGS: Record<string, string> = {
	front_left_door_is_open: 'Front left door',
	front_right_door_is_open: 'Front right door',
	back_left_door_is_open: 'Rear left door',
	back_right_door_is_open: 'Rear right door',
	trunk_is_open: 'Trunk',
	hood_is_open: 'Hood',
	sunroof_is_open: 'Sunroof',
	vehicle_state_df: 'Front driver door',
	vehicle_state_dr: 'Rear driver door',
	vehicle_state_pf: 'Front passenger door',
	vehicle_state_pr: 'Rear passenger door',
	vehicle_state_ft: 'Frunk',
	vehicle_state_rt: 'Trunk',
	vehicle_state_sun_roof_state: 'Sunroof',
	tonneau: 'Tonneau',
};

/** Its windows' sensors (on = open). */
const WINDOWS = new Set([
	'front_left_window_is_open',
	'front_right_window_is_open',
	'back_left_window_is_open',
	'back_right_window_is_open',
	'vehicle_state_fd_window',
	'vehicle_state_fp_window',
	'vehicle_state_rd_window',
	'vehicle_state_rp_window',
]);

/** Its warnings' sensors (on = a problem). Each wheel's says the same thing: tires are listed once. */
const WARNINGS: Record<string, string> = {
	fuel_level_is_low: 'Fuel is low',
	washer_fluid_warning_is_on: 'Washer fluid is low',
	brake_fluid_warning_is_on: 'Check the brake fluid',
	smart_key_battery_warning_is_on: 'The key’s battery is low',
};
const isTireWarning = (key: string) =>
	/^tire_pressure_.*_warning_is_on$/.test(key) || key.startsWith('vehicle_state_tpms_soft_warning_');

/** What makes a device a car, not a home battery or a wall charger of the same integration. */
const CAR_MARKERS: readonly CarRole[] = ['lock', 'location', 'odometer', 'battery'];

/** A car the dashboards show, with the entities it has. */
export interface Car {
	/** Its device's id. */
	id: string;
	/** Its device's name (the one given in Home Assistant first). */
	name: string;
	/** Its model, when the integration says. */
	model?: string;
	/** What it has, by role. */
	entities: Partial<Record<CarRole, string>>;
	/** Its doors' and lids' sensors and covers, with what to call each. */
	openings: { entityId: string; label: string }[];
	/** Its windows' sensors. */
	windows: string[];
	/** Its warnings' sensors, with what each means. */
	warnings: { entityId: string; label: string }[];
	/** A car of an integration the dashboards don't know by name: what else it has. */
	other?: {
		/** Its on/off sensors, told apart by device class once they have a state. */
		sensors: string[];
		/** Its controls with no role; `starts` may start its engine. */
		controls: { entityId: string; starts: boolean }[];
		/** Its sensors with no role. */
		details: string[];
	};
}

/** Whether a name is a role's, by its words. */
const roleKey = (keys: Map<string, string>, role: CarRole): string | undefined => {
	const words = WORDS[role];
	const [domain] = ROLES[role];
	const candidates = [...keys].filter(([id, key]) => id.startsWith(`${domain}.`) && !words?.not?.test(key));
	for (const end of words?.ends ?? []) {
		const match = candidates.find(([, key]) => end.test(key));
		if (match) return match[0];
	}
	return undefined;
};

const mayStart = (key: string) => STARTS.test(key) && !STARTS_NOTHING.test(key);

/** Its on/off sensors (diagnostics too: warnings often are), but one for all its doors when each has its own. */
function openingSensors(keys: Map<string, string>): string[] {
	const sensors = [...keys].filter(([id, key]) => id.startsWith('binary_sensor.') && !NOT_OPENINGS.test(key));
	const eachOf = (kind: string) => sensors.some(([, key]) => key.includes(kind) && !ALL_OF.test(key));
	const each = { door: eachOf('door'), window: eachOf('window') };
	return sensors
		.filter(([, key]) => !(ALL_OF.test(key) && each[key.includes('door') ? 'door' : 'window']))
		.map(([id]) => id);
}

/** What a car of an integration the dashboards don't know has (`WORDS`, then what's left). */
function otherCar(entries: readonly HassEntityRegistryEntry[]): Pick<Car, 'entities' | 'other'> {
	const keys = entityKeys(entries);
	const entities: Car['entities'] = {};
	for (const role of Object.keys(ROLES) as CarRole[]) {
		const entityId = roleKey(keys, role);
		if (entityId) entities[role] = entityId;
	}
	const bare = entries.find(
		(entry) => keys.get(entry.entity_id) === 'battery' && entry.entity_id.startsWith('sensor.'),
	);
	if (bare && !entities.battery && [...keys.values()].some((key) => CHARGES.test(key)))
		entities.battery = bare.entity_id;
	const taken = new Set(Object.values(entities));
	const rest = entries.filter((entry) => !entry.entity_category && !taken.has(entry.entity_id));
	const of = (...domains: string[]) =>
		rest.map((entry) => entry.entity_id).filter((id) => domains.includes(id.slice(0, id.indexOf('.'))));
	return {
		entities,
		other: {
			sensors: openingSensors(keys),
			controls: of('button', 'switch', 'cover', 'lock').map((entityId) => ({
				entityId,
				starts: mayStart(keys.get(entityId) ?? ''),
			})),
			details: of('sensor').filter((id) => !NOT_DETAILS.test(keys.get(id) ?? '')),
		},
	};
}

/** What a car of an integration in `CAR_PLATFORMS` has; null for its home battery or wall charger. */
function knownCar(
	entries: readonly HassEntityRegistryEntry[],
): Pick<Car, 'entities' | 'openings' | 'windows' | 'warnings'> | null {
	const found = new Map<string, string>();
	for (const { entity_id, translation_key } of entries) {
		const key = `${entity_id.slice(0, entity_id.indexOf('.'))}.${translation_key}`;
		if (translation_key && !found.has(key)) found.set(key, entity_id);
	}
	const entities: Car['entities'] = {};
	for (const role of Object.keys(ROLES) as CarRole[]) {
		const [domain, keys] = ROLES[role];
		const key = keys.find((name) => found.has(`${domain}.${name}`));
		if (key) entities[role] = found.get(`${domain}.${key}`);
	}
	if (!CAR_MARKERS.some((role) => entities[role])) return null;

	const openings: Car['openings'] = [];
	const windows: string[] = [];
	const warnings: Car['warnings'] = [];
	for (const [kind, entityId] of found) {
		const [domain, key] = [kind.slice(0, kind.indexOf('.')), kind.slice(kind.indexOf('.') + 1)];
		if (domain === 'binary_sensor' || domain === 'cover') {
			const label = OPENINGS[key];
			if (label) openings.push({ entityId, label });
		}
		if (domain !== 'binary_sensor') continue;
		if (WINDOWS.has(key)) windows.push(entityId);
		if (WARNINGS[key]) warnings.push({ entityId, label: WARNINGS[key] });
		else if (isTireWarning(key)) warnings.push({ entityId, label: 'Check the tire pressure' });
	}
	return { entities, openings, windows, warnings };
}

/**
 * Every car Home Assistant has, by name, with its entities (never a hidden one). A device disabled or
 * removed takes its car with it; a new one shows up on its own.
 */
export function discoverCars(hass: Pick<HomeAssistant, 'entities' | 'devices'>): Car[] {
	if (!hass.entities) return [];
	const others = otherCars(hass.entities);
	const byDevice = new Map<string, HassEntityRegistryEntry[]>();
	for (const entry of Object.values(hass.entities)) {
		const id = entry.device_id;
		if (!id || entry.hidden || !(others.has(id) || CAR_PLATFORMS.has(entry.platform ?? ''))) continue;
		const list = byDevice.get(id);
		if (list) list.push(entry);
		else byDevice.set(id, [entry]);
	}

	const cars: Car[] = [];
	for (const [id, entries] of byDevice) {
		const parts = others.has(id) ? otherCar(entries) : knownCar(entries);
		if (!parts) continue;
		const device = hass.devices?.[id];
		cars.push({
			id,
			name: device?.name_by_user || device?.name || 'Car',
			...(device?.model && { model: device.model }),
			openings: [],
			windows: [],
			warnings: [],
			...parts,
		});
	}
	return cars.sort((a, b) => a.name.localeCompare(b.name));
}

/** An entity's name without the car's: "Tank lid" for "Wagon Tank lid". */
export function entityLabel(car: Pick<Car, 'name'>, entity: HassEntity): string {
	const name =
		entity.attributes.friendly_name ?? entity.entity_id.slice(entity.entity_id.indexOf('.') + 1).replaceAll('_', ' ');
	const own = name.startsWith(`${car.name} `) ? name.slice(car.name.length + 1) : name;
	return capitalized(own);
}

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** What a reading never shows, whatever it's called: a VIN, a web address, coordinates, or a dump of data. */
const PRIVATE_VALUE = /^(?=.*\d)[A-HJ-NPR-Z0-9]{17}$|:\/\/|-?\d{1,3}\.\d{4,}\s*,\s*-?\d{1,3}\.\d{4,}|^[[{]/i;
/** The longest reading shown: anything longer is a dump of data too. */
const MAX_READING = 60;

/** Whether one of a car's other readings (`other.details`) can be shown: it has a value, and gives nobody away. */
export const isShowable = (state: string): boolean =>
	!isUnavailable(state) && state !== '' && state.length <= MAX_READING && !PRIVATE_VALUE.test(state);

/** A number with the unit Home Assistant reports it in. */
export interface Measure {
	value: number;
	unit: string;
}

/** How its charging stands: `plugged` is a cable in and nothing flowing. */
export type CarCharging = 'charging' | 'complete' | 'plugged' | 'unplugged';

/** Its climate control as it is now. */
export interface CarClimate {
	on: boolean;
	/** The temperature it's set to. */
	target: number | null;
	min: number;
	max: number;
	step: number;
	/** The mode that starts it (its first that isn't off). */
	startMode: string;
	/** It takes a temperature; one that doesn't only starts and stops. */
	adjustable: boolean;
}

/** What a car is doing now (`getCarView`); null wherever it doesn't say. */
export interface CarView {
	/** Its integration reports something: false while the car or its service can't be reached. */
	available: boolean;
	/** 0–100. */
	battery: number | null;
	/** 0–100. */
	fuel: number | null;
	range: Measure | null;
	charging: CarCharging | null;
	/** When charging ends (ISO), while it charges. */
	chargeEnds: string | null;
	/** Minutes of charging left, from an integration that says that instead of a time. */
	chargeMinutes: number | null;
	locked: boolean | null;
	/** Doors and lids open, by name. */
	open: string[];
	/** Windows open, how many; null when it doesn't say. */
	windowsOpen: number | null;
	climate: CarClimate | null;
	inside: Measure | null;
	outside: Measure | null;
	/** On the road: out of park. */
	driving: boolean;
	/** Its engine runs (a remote start counts). */
	engineOn: boolean;
	odometer: Measure | null;
	warnings: string[];
	latitude: number | null;
	longitude: number | null;
	/** Every zone it's in; null while where it is isn't known. */
	zones: string[] | null;
	/** "Home", a zone's name, "Away" or "Unknown". */
	place: string;
	/** Last heard from (ISO), or null. */
	updated: string | null;
}

type States = Record<string, HassEntity | undefined>;

const num = (value: unknown): number | null => {
	if (value == null || value === '') return null;
	const n = Number(value);
	return Number.isFinite(n) ? n : null;
};

const zoneName = (zone: HassEntity) => zone.attributes.friendly_name ?? zone.entity_id.slice(5);

/**
 * Every zone a tracker or a person is in: what Home Assistant lists (`in_zones`), else the one its
 * state names and those its position is inside. Null while its place isn't known, which is not the
 * same as being in none.
 */
export function zonesOf(entity: HassEntity | undefined, states: States): string[] | null {
	if (!entity || isUnavailable(entity.state)) return null;
	const listed = entity.attributes.in_zones;
	if (Array.isArray(listed)) return listed.filter((id): id is string => typeof id === 'string');
	const [lat, lon] = [num(entity.attributes.latitude), num(entity.attributes.longitude)];
	const found: string[] = [];
	for (const id in states) {
		const zone = id.startsWith('zone.') ? states[id] : undefined;
		if (!zone) continue;
		const named = entity.state === 'home' ? id === 'zone.home' : zoneName(zone) === entity.state;
		const [zoneLat, zoneLon] = [num(zone.attributes.latitude), num(zone.attributes.longitude)];
		const inside =
			lat !== null &&
			lon !== null &&
			zoneLat !== null &&
			zoneLon !== null &&
			haversineMeters(lat, lon, zoneLat, zoneLon) <= (num(zone.attributes.radius) ?? 0);
		if (named || inside) found.push(id);
	}
	return found;
}

/** Where a tracker is, in words. */
function placeOf(entity: HassEntity | undefined, states: States): string {
	if (!entity || isUnavailable(entity.state)) return 'Unknown';
	if (entity.state === 'home') return 'Home';
	if (entity.state === 'not_home') return 'Away';
	return states[entity.state]?.attributes.friendly_name ?? entity.state;
}

/** The lids another integration's car opens, by role: open, they're openings too. */
const LIDS = [
	['trunk', 'Trunk'],
	['frunk', 'Frunk'],
] as const;

/** A car's `CarView` from the latest states. */
export function getCarView(car: Car, states: States): CarView {
	const { entities } = car;
	const of = (role: CarRole) => {
		const id = entities[role];
		const entity = id ? states[id] : undefined;
		return entity && !isUnavailable(entity.state) ? entity : undefined;
	};
	const measure = (role: CarRole): Measure | null => {
		const entity = of(role);
		const value = num(entity?.state);
		return value === null ? null : { value, unit: String(entity?.attributes.unit_of_measurement ?? '') };
	};
	const percent = (role: CarRole) => {
		const entity = of(role);
		const value = num(entity?.state);
		// Liters in the tank, or volts, aren't how full it is
		const unit = entity?.attributes.unit_of_measurement;
		return value === null || (unit && unit !== '%') ? null : Math.round(Math.min(100, Math.max(0, value)));
	};

	// Another integration's sensors, by what Home Assistant says each is
	const sensors = (car.other?.sensors ?? []).flatMap((id) => {
		const entity = states[id];
		return entity && (entity.state === 'on' || entity.state === 'off') ? [entity] : [];
	});
	const byClass = (...classes: string[]) => sensors.filter((s) => classes.includes(String(s.attributes.device_class)));
	const onOf = (deviceClass: string) => {
		const found = byClass(deviceClass);
		return found.length ? (found.some((s) => s.state === 'on') ? 'on' : 'off') : undefined;
	};
	const labels = (found: HassEntity[]) => found.filter((s) => s.state === 'on').map((s) => entityLabel(car, s));
	// "Door closed left front", on while it's open, is a door: what it's called isn't how it is
	const doorLabels = (found: HassEntity[]) =>
		labels(found).map((label) => capitalized(label.replace(/\s*\b(is )?(open|closed)\b/gi, '').trim()) || label);

	// A lock's sensor is on while it's unlocked
	const latch = onOf('lock');
	const lock = of('lock')?.state ?? (latch && (latch === 'on' ? 'unlocked' : 'locked'));
	const plugged = of('pluggedIn')?.state ?? onOf('plug');
	const charging = car.other
		? (otherCharging(of('chargingState')?.state) ?? chargingOf(undefined, onOf('battery_charging'), plugged))
		: chargingOf(of('chargingState')?.state, of('charging')?.state, plugged);
	const end = charging === 'charging' ? of('chargeEnd') : undefined;
	const endMinutes = num(end?.state);
	const shift = of('shift')?.state.toLowerCase();
	const tracker = of('location');
	const climate = of('climate');
	const windowStates = [...car.windows.map((id) => states[id]?.state), ...byClass('window').map((s) => s.state)].filter(
		(state) => state === 'on' || state === 'off',
	);
	const windowCover = of('windows')?.state;
	const isOpen = (id: string) => ['on', 'open', 'opening'].includes(states[id]?.state ?? '');
	const inside = num(climate?.attributes.current_temperature);

	return {
		available: Object.values(entities).some((id) => {
			const state = states[id]?.state;
			// A button is there whatever the car does: it says nothing about reaching it
			return !id.startsWith('button.') && !!state && !isUnavailable(state);
		}),
		battery: percent('battery'),
		fuel: percent('fuel'),
		range: measure('range'),
		charging,
		chargeEnds: end && endMinutes === null && !Number.isNaN(Date.parse(end.state)) ? end.state : null,
		chargeMinutes: endMinutes !== null && endMinutes > 0 ? Math.round(endMinutes) : null,
		// Locking and unlocking are neither yet
		locked: lock === 'locked' ? true : lock === 'unlocked' ? false : null,
		// A lid some cars have both a sensor and a cover for counts once
		open: [
			...new Set([
				...car.openings.filter((o) => isOpen(o.entityId)).map((o) => o.label),
				...doorLabels(byClass('door', 'opening', 'garage_door')),
				...(car.other ? LIDS.filter(([role]) => isOpen(entities[role] ?? '')).map(([, label]) => label) : []),
			]),
		],
		windowsOpen: windowStates.length
			? windowStates.filter((state) => state === 'on').length
			: windowCover
				? Number(windowCover !== 'closed')
				: null,
		climate: climate ? climateOf(climate) : null,
		inside: measure('insideTemp') ?? (inside === null ? null : { value: inside, unit: '°' }),
		outside: measure('outsideTemp'),
		driving: (!!shift && shift !== 'p') || onOf('moving') === 'on',
		engineOn: of('engine')?.state === 'on',
		odometer: measure('odometer'),
		warnings: [
			...new Set([
				...car.warnings.filter((w) => states[w.entityId]?.state === 'on').map((w) => w.label),
				...labels(byClass('problem')),
			]),
		],
		latitude: num(tracker?.attributes.latitude),
		longitude: num(tracker?.attributes.longitude),
		zones: zonesOf(tracker, states),
		place: placeOf(tracker, states),
		updated: of('updated')?.state ?? newest(car, states),
	};
}

/** The latest any of its entities changed, for an integration that doesn't say when it last heard from the car. */
function newest(car: Car, states: States): string | null {
	let latest: string | null = null;
	for (const id of Object.values(car.entities)) {
		const entity = states[id];
		if (!entity || isUnavailable(entity.state) || id.startsWith('button.')) continue;
		if (!latest || Date.parse(entity.last_updated) > Date.parse(latest)) latest = entity.last_updated;
	}
	return latest;
}

/** Charging from Tesla's one state, else from a pair of sensors (charging, plugged in). */
function chargingOf(state?: string, charging?: string, plugged?: string): CarCharging | null {
	if (state) {
		if (state === 'charging' || state === 'starting') return 'charging';
		if (state === 'complete') return 'complete';
		return state === 'disconnected' ? 'unplugged' : 'plugged';
	}
	if (charging === 'on') return 'charging';
	if (plugged === 'on') return 'plugged';
	return plugged === 'off' ? 'unplugged' : null;
}

const CHARGING = new Set(['charging', 'charge_in_progress', 'charging_system_charging', 'ac_charging', 'dc_charging']);
const CHARGED = new Set(['complete', 'charging_complete', 'done', 'fully_charged', 'finished_fully_charged']);
const PLUGGED = new Set([
	'plugged_in',
	'connected',
	'waiting_for_charging',
	'waiting_for_planned_charge',
	'charge_ended',
	'ready_for_charging',
]);
const UNPLUGGED = new Set(['disconnected', 'unplugged', 'not_plugged_in', 'not_connected']);

/** Another integration's word for its charging; null for one that could mean anything, never a guess. */
function otherCharging(state?: string): CarCharging | null {
	const word = state?.toLowerCase().replace(/[^a-z]+/g, '_') ?? '';
	if (CHARGING.has(word)) return 'charging';
	if (CHARGED.has(word)) return 'complete';
	if (PLUGGED.has(word)) return 'plugged';
	return UNPLUGGED.has(word) ? 'unplugged' : null;
}

/** `climate` supported_features: takes one target temperature. */
const TARGET_TEMPERATURE = 1;

function climateOf(entity: HassEntity): CarClimate {
	const { temperature, min_temp, max_temp, target_temp_step, hvac_modes, supported_features } = entity.attributes;
	const modes = Array.isArray(hvac_modes) ? hvac_modes.map(String) : [];
	return {
		on: entity.state !== 'off',
		target: num(temperature),
		min: num(min_temp) ?? 60,
		max: num(max_temp) ?? 85,
		step: num(target_temp_step) || 1,
		startMode: modes.find((mode) => mode !== 'off') ?? 'heat_cool',
		adjustable: supported_features === undefined || (Number(supported_features) & TARGET_TEMPERATURE) !== 0,
	};
}

/** A `watch` for what `getCarView` reads of these cars, and the zones and people `carGate` does. */
export function carsWatch(cars: readonly Car[]): EntityWatch {
	const ids = new Set(
		cars.flatMap((car) => [
			...Object.values(car.entities),
			...car.openings.map((o) => o.entityId),
			...car.windows,
			...car.warnings.map((w) => w.entityId),
			...(car.other ? [...car.other.sensors, ...car.other.controls.map((c) => c.entityId), ...car.other.details] : []),
		]),
	);
	return (id) => ids.has(id) || id.startsWith('zone.') || id.startsWith('person.');
}

/** What a car's other readings (`other.details`) watch: each of them, by id. */
export const detailsWatch = (car: Pick<Car, 'other'>): EntityWatch => watchEntityIds(car.other?.details ?? []);

/** "1 hr 20 min" of charging left, or null when it doesn't say (or it's about to end). */
export function chargeLeft(view: Pick<CarView, 'chargeEnds' | 'chargeMinutes'>, now: number): string | null {
	const minutes =
		view.chargeMinutes ?? (view.chargeEnds ? Math.round((Date.parse(view.chargeEnds) - now) / 60_000) : 0);
	if (minutes < 1) return null;
	const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
	return [hours > 0 && `${hours} hr`, rest > 0 && `${rest} min`].filter(Boolean).join(' ');
}

/** A measure in words: "214 mi", "12,480 mi", "68°F" (degrees take no space). */
export const formatMeasure = ({ value, unit }: Measure) =>
	`${Math.round(value).toLocaleString('en-US')}${unit.startsWith('°') || !unit ? '' : ' '}${unit}`;

/** What a car is doing in a word or two, the most telling first. */
export function carStatus(view: CarView): string {
	if (!view.available) return 'Offline';
	if (view.driving) return 'Driving';
	if (view.charging === 'charging') return 'Charging';
	// A remote start: the climate runs with nobody in it
	if (view.climate?.on) return 'Climate on';
	if (view.engineOn) return 'Running';
	if (view.charging === 'complete') return 'Charged';
	if (view.charging === 'plugged') return 'Plugged in';
	return 'Parked';
}

/** How much it has left to drive on: "82% · 246 mi", its battery's level first where it has both. */
export function carEnergy(view: CarView): string | null {
	const level = view.battery ?? view.fuel;
	const parts = [level !== null && `${level}%`, view.range && formatMeasure(view.range)].filter(Boolean);
	return parts.length ? parts.join(' · ') : null;
}

/** What the header's chip says of the cars. */
export interface CarSummary {
	/** The car it's about. */
	id: string;
	/** `attention`: something's open while it's parked. */
	tone: 'attention' | 'charging';
	/** A word or two ("Trunk open", "64%"). */
	label: string;
	/** The whole of it, for its tooltip and screen readers. */
	description: string;
}

/**
 * The header chip: a parked car left open first (a door, a lid), else one charging; null when no car
 * needs a look. An unlocked car isn't news: many are, in their own garage.
 */
export function carSummary(cars: readonly { car: Car; view: CarView }[]): CarSummary | null {
	const open = cars.find(({ view }) => view.open.length > 0 && !view.driving);
	if (open) {
		const [first] = open.view.open;
		const label = open.view.open.length > 1 ? `${open.view.open.length} open` : `${first} open`;
		return { id: open.car.id, tone: 'attention', label, description: `${open.car.name}: ${label}` };
	}
	const charging = cars.find(({ view }) => view.charging === 'charging');
	if (!charging) return null;
	const level = charging.view.battery;
	return {
		id: charging.car.id,
		tone: 'charging',
		label: level === null ? 'Charging' : `${level}%`,
		description: `${charging.car.name}: charging${level === null ? '' : `, ${level}%`}`,
	};
}

/**
 * The zones this dashboard is in: a wall panel is at home; anyone else's is where Home Assistant has
 * them (null when it doesn't know). An account that's nobody's (a shared tablet) counts as at home.
 */
export function dashboardZones(states: States, userId: string | undefined, wallPanel: boolean): string[] | null {
	if (wallPanel) return ['zone.home'];
	for (const id in states) {
		const person = id.startsWith('person.') ? states[id] : undefined;
		if (person && userId && person.attributes.user_id === userId) return zonesOf(person, states);
	}
	return ['zone.home'];
}

/**
 * Why a car's controls are off from here, or null when they work. A place that isn't known never
 * counts as the right one. It's the dashboards' own guard against a stray tap: Home Assistant still
 * lets whoever may use the car's entities control them elsewhere.
 */
export function carGate(controls: CarControls, car: string[] | null, dashboard: string[] | null): string | null {
	if (controls === 'anywhere') return null;
	if (!car) return 'Where the car is isn’t known, so its controls are off';
	if (controls === 'home') return car.includes('zone.home') ? null : 'Its controls work while it’s home';
	if (!dashboard) return 'Where you are isn’t known, so its controls are off';
	return car.some((zone) => dashboard.includes(zone)) ? null : 'Its controls work while you’re in the same place';
}

/** The cars with a known position as the people map's pins (`MapPin`). */
export function carPins(cars: readonly { car: Car; view: CarView }[]) {
	return cars.flatMap(({ car, view }) =>
		view.latitude === null || view.longitude === null
			? []
			: [
					{
						entityId: car.entities.location ?? car.id,
						name: car.name,
						shortName: car.name,
						initials: '',
						isHome: !!view.zones?.includes('zone.home'),
						zone: view.zones?.[0] ? { entityId: view.zones[0], name: view.place } : null,
						latitude: view.latitude,
						longitude: view.longitude,
						car: true,
					},
				],
	);
}

/**
 * Whether starting the car's climate starts an engine (`maybe` when it can't be told: a car of an
 * integration the dashboards don't know, whose "battery" may be its 12V one). It goes by the entities the
 * car has, never by what they report now (a fuel sensor that's unavailable doesn't make a car electric).
 */
export function hasEngine({ entities, other }: Car): 'yes' | 'maybe' | 'no' {
	if (entities.fuel) return 'yes';
	if (other) return 'maybe';
	return entities.battery ? 'no' : 'yes';
}
