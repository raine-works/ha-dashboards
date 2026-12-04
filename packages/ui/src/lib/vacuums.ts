/**
 * Robot vacuums: discovery, what each one is doing, its problems, the header chip's summary and the
 * rooms it can clean.
 *
 * Any `vacuum.*` counts but a Litter-Robot (Home Assistant's litterrobot integration makes its litter
 * box a vacuum too; the pets dialog shows it). What a vacuum entity doesn't say comes from the
 * entities on its device, found by what their integration calls them, so a Matter vacuum (a Matic,
 * say) and a Roborock both work: its clean mode (`select`), its error and operational state
 * (`sensor`), its battery.
 *
 * @module
 */
import type { HassEntity, HomeAssistant } from '../types/homeassistant';
import type { EntityWatch } from './hass-store';
import { entityArea } from './lights';
import { isUnavailable } from './values';

/** `vacuum` supported_features bits the dashboards use. */
export const VACUUM_FEATURE = {
	PAUSE: 4,
	STOP: 8,
	RETURN_HOME: 16,
	FAN_SPEED: 32,
	LOCATE: 512,
	START: 8192,
	/** `vacuum.clean_area`: the rooms its map's areas are matched to in Home Assistant. */
	CLEAN_AREA: 16384,
} as const;

/** Whether a vacuum's `supported_features` has a feature. */
export const vacuumSupports = (entity: HassEntity | undefined, feature: number) =>
	((Number(entity?.attributes.supported_features) || 0) & feature) === feature;

/** A robot vacuum the dashboards show, with the entities on its device they read. */
export interface Vacuum {
	/** `vacuum.*` */
	entityId: string;
	/** Its device's name (the one given in Home Assistant first), else its own. */
	name: string;
	/** Its area's name, when it has one. */
	area?: string;
	/** Its clean modes (`select.*`: Matter's Quick / Deep / Mop…), or null. */
	modeSelect: string | null;
	/** What's wrong with it (`sensor.*`: Matter's operational error), or null. */
	errorSensor: string | null;
	/** What it's doing in more detail than the vacuum's state (Matter's operational state: charging), or null. */
	stateSensor: string | null;
	/** Its battery's level (`sensor.*` with the battery device class), or null. */
	batterySensor: string | null;
	/**
	 * Its Identify button (`button.*` with the identify device class), or null. Locate presses it
	 * when there is one: Home Assistant's Matter vacuums send `vacuum.locate` as an Identify of 0
	 * seconds, which Matter takes as "stop identifying", so a Matic does nothing; the button asks for 15.
	 */
	identifyButton: string | null;
}

/** A Litter-Robot's litter box, a `vacuum` to Home Assistant, which the pets dialog shows instead. */
export const isLitterBox = (entityId: string, platform: string | undefined) =>
	platform === 'litterrobot' || /_litter_box$/.test(entityId);

const objectId = (entityId: string) => entityId.slice(entityId.indexOf('.') + 1);

const MODE_KEYS = new Set(['clean_mode', 'cleaning_mode', 'mop_mode']);
const ERROR_KEYS = new Set(['operational_error', 'vacuum_error', 'error']);
const STATE_KEYS = new Set(['operational_state']);

/** The entity on a device that's of a kind: by its translation key, else by how its id ends. */
function companion(
	ids: string[],
	domain: string,
	keys: Set<string>,
	hass: Pick<HomeAssistant, 'entities'>,
): string | null {
	const ofDomain = ids.filter((id) => id.startsWith(`${domain}.`));
	const byKey = ofDomain.find((id) => keys.has(hass.entities?.[id]?.translation_key ?? ''));
	if (byKey) return byKey;
	return ofDomain.find((id) => [...keys].some((key) => objectId(id).endsWith(`_${key}`))) ?? null;
}

/**
 * Every robot vacuum Home Assistant shows (not hidden, never a Litter-Robot), by name, with the
 * entities on its device that say more than it does. A new one shows up on its own.
 */
export function discoverVacuums(
	hass: Pick<HomeAssistant, 'entities' | 'devices' | 'areas'>,
	states: Record<string, HassEntity>,
): Vacuum[] {
	const byDevice = new Map<string, string[]>();
	for (const entry of Object.values(hass.entities ?? {})) {
		if (!entry.device_id) continue;
		const ids = byDevice.get(entry.device_id) ?? [];
		ids.push(entry.entity_id);
		byDevice.set(entry.device_id, ids);
	}
	return Object.values(states)
		.filter((s) => {
			if (!s.entity_id.startsWith('vacuum.')) return false;
			const entry = hass.entities?.[s.entity_id];
			return !entry?.hidden && !isLitterBox(s.entity_id, entry?.platform);
		})
		.map((s): Vacuum => {
			const entry = hass.entities?.[s.entity_id];
			const device = entry?.device_id ? hass.devices?.[entry.device_id] : undefined;
			const ids = (entry?.device_id && byDevice.get(entry.device_id)) || [];
			const areaId = entityArea(hass, s.entity_id);
			return {
				entityId: s.entity_id,
				name:
					device?.name_by_user ||
					device?.name ||
					(s.attributes.friendly_name as string | undefined) ||
					objectId(s.entity_id),
				area: areaId ? (hass.areas?.[areaId]?.name ?? undefined) : undefined,
				modeSelect: companion(ids, 'select', MODE_KEYS, hass),
				errorSensor: companion(ids, 'sensor', ERROR_KEYS, hass),
				stateSensor: companion(ids, 'sensor', STATE_KEYS, hass),
				batterySensor:
					ids.find((id) => id.startsWith('sensor.') && states[id]?.attributes.device_class === 'battery') ?? null,
				identifyButton:
					ids.find((id) => id.startsWith('button.') && states[id]?.attributes.device_class === 'identify') ?? null,
			};
		})
		.sort((a, b) => a.name.localeCompare(b.name));
}

/** What the vacuums' selectors read: every vacuum, and the entities on their devices. */
export function vacuumWatch(vacuums: readonly Vacuum[]): EntityWatch {
	const ids = new Set(
		vacuums.flatMap((v) =>
			[v.modeSelect, v.errorSensor, v.stateSensor, v.batterySensor, v.identifyButton].filter(Boolean),
		),
	);
	return (id) => id.startsWith('vacuum.') || ids.has(id);
}

// Matter's RVC operational errors (and the like from other integrations), in a few words each
const PROBLEMS: Record<string, string> = {
	unable_to_start_or_resume: "Can't start",
	unable_to_complete_operation: "Couldn't finish",
	failed_to_find_charging_dock: "Can't find its dock",
	stuck: 'Stuck',
	dust_bin_missing: 'Bin missing',
	dust_bin_full: 'Bin full',
	water_tank_empty: 'Water tank empty',
	water_tank_missing: 'Water tank missing',
	water_tank_lid_open: 'Water tank lid open',
	mop_cleaning_pad_missing: 'Mop pad missing',
	low_battery: 'Battery low',
	cannot_reach_target_area: "Can't reach the room",
	dirty_water_tank_full: 'Dirty water tank full',
	dirty_water_tank_missing: 'Dirty water tank missing',
	wheels_jammed: 'Wheels jammed',
	brush_jammed: 'Brush jammed',
	navigation_sensor_obscured: 'Sensors need cleaning',
};
// Nothing wrong; or a command it refused, a reply rather than something wrong with it
const NO_PROBLEM = new Set(['', 'no_error', 'none', 'ok', 'unknown', 'unavailable', 'command_invalid_in_state']);

/**
 * What's wrong with a vacuum, in a few words ("Bin full"), or null: its error sensor's state, else
 * "Needs help" when the vacuum itself says `error` with nothing to say why.
 */
export function vacuumProblem(error: string | undefined, vacuumState: string | undefined): string | null {
	if (error !== undefined && !NO_PROBLEM.has(error))
		return PROBLEMS[error] ?? error.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
	return vacuumState === 'error' ? 'Needs help' : null;
}

/** What a vacuum is doing. */
export type VacuumStatus =
	| 'cleaning'
	| 'returning'
	| 'paused'
	| 'docked'
	| 'charging'
	| 'idle'
	| 'error'
	| 'unavailable';

const STATUS_LABELS: Record<VacuumStatus, string> = {
	cleaning: 'Cleaning',
	returning: 'Returning to its dock',
	paused: 'Paused',
	docked: 'Docked',
	charging: 'Charging',
	idle: 'Ready',
	error: 'Needs help',
	unavailable: 'Offline',
};

/** A vacuum as the header chip and the dialog show it (`getVacuumView`). */
export interface VacuumView {
	status: VacuumStatus;
	/** The status in words ("Cleaning", "Charging"), or its problem ("Bin full"). */
	label: string;
	/** What's wrong ("Bin full"), or null. */
	problem: string | null;
	/** Battery, 0–100, or null when it doesn't say. */
	battery: number | null;
	/** Its clean mode now ("Deep Vacuum"), or null. */
	mode: string | null;
	/** The clean modes it offers (its mode select's options, else its suction levels). */
	modes: string[];
	/** How a mode is set: its select, its suction (`vacuum.set_fan_speed`), or not at all. */
	modeKind: 'select' | 'fan_speed' | null;
	/** What it can be told to do now. */
	can: { start: boolean; pause: boolean; stop: boolean; dock: boolean; locate: boolean; rooms: boolean };
	/** When what it shows last changed (ISO): its problem's, else the vacuum's. */
	since: string;
}

const strings = (value: unknown): string[] =>
	Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

const level = (entity: HassEntity | undefined): number | null => {
	if (!entity || isUnavailable(entity.state)) return null;
	const n = Number.parseFloat(entity.state);
	return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : null;
};

/** A vacuum's view from its entity and the entities on its device. */
export function getVacuumView(vacuum: Vacuum, states: Record<string, HassEntity>): VacuumView {
	const entity = states[vacuum.entityId];
	const error = vacuum.errorSensor ? states[vacuum.errorSensor] : undefined;
	const select = vacuum.modeSelect ? states[vacuum.modeSelect] : undefined;
	const state = entity?.state ?? 'unavailable';
	const offline = isUnavailable(state);
	const problem = offline ? null : vacuumProblem(error?.state, state);

	let status: VacuumStatus;
	if (offline) status = 'unavailable';
	else if (problem) status = 'error';
	else if (state === 'cleaning' || state === 'returning' || state === 'paused' || state === 'idle') status = state;
	else if (state === 'docked')
		status = vacuum.stateSensor && states[vacuum.stateSensor]?.state === 'charging' ? 'charging' : 'docked';
	else status = 'idle';

	const selectModes = select && !isUnavailable(select.state) ? strings(select.attributes.options) : [];
	const fanSpeeds = vacuumSupports(entity, VACUUM_FEATURE.FAN_SPEED) ? strings(entity?.attributes.fan_speed_list) : [];
	const modeKind = selectModes.length > 0 ? 'select' : fanSpeeds.length > 0 ? 'fan_speed' : null;
	const fanSpeed = entity?.attributes.fan_speed;

	const can = (feature: number) => !offline && vacuumSupports(entity, feature);
	const moving = status === 'cleaning' || status === 'returning';
	const atRest = status === 'docked' || status === 'charging' || status === 'idle' || status === 'error';
	const battery =
		level(vacuum.batterySensor ? states[vacuum.batterySensor] : undefined) ??
		(typeof entity?.attributes.battery_level === 'number'
			? Math.max(0, Math.min(100, Math.round(entity.attributes.battery_level)))
			: null);

	return {
		status,
		label: problem ?? STATUS_LABELS[status],
		problem,
		battery,
		mode:
			modeKind === 'select'
				? (select?.state ?? null)
				: modeKind === 'fan_speed' && typeof fanSpeed === 'string'
					? fanSpeed
					: null,
		modes: modeKind === 'select' ? selectModes : fanSpeeds,
		modeKind,
		can: {
			// A paused vacuum carries on with start, as Home Assistant's own card does
			start: can(VACUUM_FEATURE.START) && (atRest || status === 'paused'),
			pause: can(VACUUM_FEATURE.PAUSE) && moving,
			stop: can(VACUUM_FEATURE.STOP) && (moving || status === 'paused'),
			dock: can(VACUUM_FEATURE.RETURN_HOME) && status !== 'docked' && status !== 'charging' && status !== 'returning',
			// Its Identify button (`unknown` until first pressed, so only `unavailable` is offline), else the vacuum's own locate
			locate: vacuum.identifyButton
				? !offline && (states[vacuum.identifyButton]?.state ?? 'unavailable') !== 'unavailable'
				: can(VACUUM_FEATURE.LOCATE),
			rooms: can(VACUUM_FEATURE.CLEAN_AREA) && (atRest || status === 'paused'),
		},
		since: (problem && error?.last_changed) || entity?.last_changed || '',
	};
}

/** A problem that's new since the vacuum was last seen: something to tell someone about. */
export const newProblem = (previous: string | null | undefined, current: string | null): boolean =>
	previous !== undefined && current !== null && current !== previous;

/** The header chip: the vacuum that most needs a look (one with a problem, else one at work), or none. */
export interface VacuumSummary {
	entityId: string;
	name: string;
	status: 'error' | 'cleaning' | 'returning' | 'paused';
	/** A word or two ("Bin full", "Cleaning"). */
	label: string;
	/** For the chip's tooltip and screen readers ("Matic: bin full"). */
	description: string;
}

const SUMMARY_ORDER = ['error', 'cleaning', 'returning', 'paused'] as const;
const SHORT: Record<(typeof SUMMARY_ORDER)[number], string> = {
	error: 'Needs help',
	cleaning: 'Cleaning',
	returning: 'Returning',
	paused: 'Paused',
};

/**
 * The header chip's vacuum: a problem first, then one cleaning, returning or paused; null while every
 * vacuum is docked, ready or offline (the chip goes).
 */
export function vacuumSummary(vacuums: readonly { vacuum: Vacuum; view: VacuumView }[]): VacuumSummary | null {
	for (const status of SUMMARY_ORDER) {
		const found = vacuums.find((v) => v.view.status === status);
		if (!found) continue;
		const label = status === 'error' ? (found.view.problem ?? SHORT.error) : SHORT[status];
		return {
			entityId: found.vacuum.entityId,
			name: found.vacuum.name,
			status,
			label,
			description: `${found.vacuum.name}: ${label.charAt(0).toLowerCase()}${label.slice(1)}`,
		};
	}
	return null;
}

/** A room a vacuum can clean: a Home Assistant area its map is matched to. */
export interface VacuumRoom {
	/** The area's id (`vacuum.clean_area`'s `cleaning_area_id`). */
	id: string;
	/** The area's name. */
	name: string;
}

/**
 * The rooms a vacuum can clean, by name: the areas its map's rooms are matched to (the integration
 * reads that from the entity's settings), leaving out any area that's gone.
 */
export function vacuumRooms(areaIds: readonly string[], areas: Pick<HomeAssistant, 'areas'>['areas']): VacuumRoom[] {
	return [...new Set(areaIds)]
		.filter((id) => areas?.[id])
		.map((id) => ({ id, name: areas?.[id]?.name ?? id }))
		.sort((a, b) => a.name.localeCompare(b.name));
}
