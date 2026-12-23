/**
 * Cars: discovery, what each one is doing, and whether the dashboard may control it from here.
 *
 * A car is a device of a car integration (`CAR_PLATFORMS`). What it can do comes from the entities it
 * has, found by what their integration calls them (`ROLES`), so a car with less (a petrol car, a
 * Kia beside a Tesla) shows less rather than differently. Supporting another integration is adding
 * its platform and its names for the same things.
 *
 * @module
 */
import type { HassEntity, HomeAssistant } from '../types/homeassistant';
import { type CarControls, isCarEntity } from './car-platforms';
import type { EntityWatch } from './hass-store';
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
}

/**
 * Every car Home Assistant has (`CAR_PLATFORMS`), by name, with its entities (never a hidden one).
 * A device disabled or removed takes its car with it; a new one shows up on its own.
 */
export function discoverCars(hass: Pick<HomeAssistant, 'entities' | 'devices'>): Car[] {
	const byDevice = new Map<string, Map<string, string>>();
	for (const entry of Object.values(hass.entities ?? {})) {
		if (!entry.device_id || entry.hidden || !entry.translation_key || !isCarEntity(hass.entities, entry.entity_id))
			continue;
		const found = byDevice.get(entry.device_id) ?? new Map<string, string>();
		const key = `${entry.entity_id.slice(0, entry.entity_id.indexOf('.'))}.${entry.translation_key}`;
		if (!found.has(key)) found.set(key, entry.entity_id);
		byDevice.set(entry.device_id, found);
	}

	const cars: Car[] = [];
	for (const [id, found] of byDevice) {
		const entities: Car['entities'] = {};
		for (const role of Object.keys(ROLES) as CarRole[]) {
			const [domain, keys] = ROLES[role];
			for (const key of keys) {
				const entityId = found.get(`${domain}.${key}`);
				if (!entityId) continue;
				entities[role] = entityId;
				break;
			}
		}
		if (!CAR_MARKERS.some((role) => entities[role])) continue;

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
		const device = hass.devices?.[id];
		cars.push({
			id,
			name: device?.name_by_user || device?.name || 'Car',
			...(device?.model && { model: device.model }),
			entities,
			openings,
			windows,
			warnings,
		});
	}
	return cars.sort((a, b) => a.name.localeCompare(b.name));
}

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
		const value = num(of(role)?.state);
		return value === null ? null : Math.round(Math.min(100, Math.max(0, value)));
	};

	const lock = of('lock')?.state;
	const charging = chargingOf(of('chargingState')?.state, of('charging')?.state, of('pluggedIn')?.state);
	const end = charging === 'charging' ? of('chargeEnd') : undefined;
	const endMinutes = num(end?.state);
	const shift = of('shift')?.state.toLowerCase();
	const tracker = of('location');
	const climate = of('climate');
	const windowStates = car.windows.map((id) => states[id]?.state).filter((state) => state === 'on' || state === 'off');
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
		open: [...new Set(car.openings.filter((o) => isOpen(o.entityId)).map((o) => o.label))],
		windowsOpen: windowStates.length
			? windowStates.filter((state) => state === 'on').length
			: windowCover
				? Number(windowCover !== 'closed')
				: null,
		climate: climate ? climateOf(climate) : null,
		inside: measure('insideTemp') ?? (inside === null ? null : { value: inside, unit: '°' }),
		outside: measure('outsideTemp'),
		driving: !!shift && shift !== 'p',
		engineOn: of('engine')?.state === 'on',
		odometer: measure('odometer'),
		warnings: [...new Set(car.warnings.filter((w) => states[w.entityId]?.state === 'on').map((w) => w.label))],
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

function climateOf(entity: HassEntity): CarClimate {
	const { temperature, min_temp, max_temp, target_temp_step, hvac_modes } = entity.attributes;
	const modes = Array.isArray(hvac_modes) ? hvac_modes.map(String) : [];
	return {
		on: entity.state !== 'off',
		target: num(temperature),
		min: num(min_temp) ?? 60,
		max: num(max_temp) ?? 85,
		step: num(target_temp_step) || 1,
		startMode: modes.find((mode) => mode !== 'off') ?? 'heat_cool',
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
		]),
	);
	return (id) => ids.has(id) || id.startsWith('zone.') || id.startsWith('person.');
}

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
 * Whether starting the car's climate can start an engine: by the entities it has, never by what they
 * report now (a fuel sensor that's unavailable doesn't make a car electric), and yes unless it's known
 * to be electric.
 */
export const hasEngine = ({ entities }: Car): boolean => !!entities.fuel || !entities.battery;
