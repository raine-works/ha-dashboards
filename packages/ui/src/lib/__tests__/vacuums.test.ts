import { describe, expect, it } from 'bun:test';
import type { HassEntity, HomeAssistant } from '../../types/homeassistant';
import {
	discoverVacuums,
	getVacuumView,
	newProblem,
	VACUUM_FEATURE,
	type Vacuum,
	vacuumProblem,
	vacuumRooms,
	vacuumSummary,
	vacuumWatch,
} from '../vacuums';

const entity = (entity_id: string, state: string, attributes: Record<string, unknown> = {}): HassEntity => ({
	entity_id,
	state,
	attributes,
	last_changed: '2026-12-04T10:00:00Z',
	last_updated: '2026-12-04T10:00:00Z',
});

// A Matter robot: start, pause, stop, dock, locate, rooms (no suction levels, no battery on the entity)
const MATTER =
	VACUUM_FEATURE.PAUSE |
	VACUUM_FEATURE.STOP |
	VACUUM_FEATURE.RETURN_HOME |
	VACUUM_FEATURE.LOCATE |
	VACUUM_FEATURE.START |
	VACUUM_FEATURE.CLEAN_AREA |
	4096;

const states = (overrides: Record<string, Partial<HassEntity>> = {}): Record<string, HassEntity> => {
	const base: Record<string, HassEntity> = {
		'vacuum.robby': entity('vacuum.robby', 'docked', { friendly_name: 'Robby', supported_features: MATTER }),
		'select.robby_clean_mode': entity('select.robby_clean_mode', 'Vacuum', {
			options: ['Quick Vacuum', 'Vacuum', 'Deep Mop'],
		}),
		'sensor.robby_operational_error': entity('sensor.robby_operational_error', 'no_error'),
		'sensor.robby_operational_state': entity('sensor.robby_operational_state', 'docked'),
		'sensor.robby_battery': entity('sensor.robby_battery', '83', { device_class: 'battery' }),
		'button.robby_identify': entity('button.robby_identify', 'unknown', { device_class: 'identify' }),
		'vacuum.litter_box': entity('vacuum.litter_box', 'docked', { friendly_name: 'Litter box' }),
		'vacuum.kitty_litter_box': entity('vacuum.kitty_litter_box', 'docked'),
		'vacuum.dusty': entity('vacuum.dusty', 'cleaning', {
			friendly_name: 'Dusty',
			supported_features: VACUUM_FEATURE.START | VACUUM_FEATURE.PAUSE | VACUUM_FEATURE.FAN_SPEED,
			fan_speed: 'Turbo',
			fan_speed_list: ['Quiet', 'Turbo'],
			battery_level: 41,
		}),
		'vacuum.hidden': entity('vacuum.hidden', 'docked'),
	};
	for (const [id, change] of Object.entries(overrides)) base[id] = { ...base[id], ...change } as HassEntity;
	return base;
};

const hass: Pick<HomeAssistant, 'entities' | 'devices' | 'areas'> = {
	entities: {
		'vacuum.robby': { entity_id: 'vacuum.robby', device_id: 'd-robby', platform: 'matter' },
		'select.robby_clean_mode': {
			entity_id: 'select.robby_clean_mode',
			device_id: 'd-robby',
			translation_key: 'clean_mode',
		},
		'sensor.robby_operational_error': {
			entity_id: 'sensor.robby_operational_error',
			device_id: 'd-robby',
			translation_key: 'operational_error',
		},
		'sensor.robby_operational_state': { entity_id: 'sensor.robby_operational_state', device_id: 'd-robby' },
		'sensor.robby_battery': { entity_id: 'sensor.robby_battery', device_id: 'd-robby' },
		'button.robby_identify': { entity_id: 'button.robby_identify', device_id: 'd-robby' },
		'vacuum.litter_box': { entity_id: 'vacuum.litter_box', platform: 'litterrobot' },
		'vacuum.dusty': { entity_id: 'vacuum.dusty', area_id: 'hall' },
		'vacuum.hidden': { entity_id: 'vacuum.hidden', hidden: true },
	},
	devices: { 'd-robby': { id: 'd-robby', name: 'Robby', name_by_user: 'Downstairs robot' } },
	areas: {
		hall: { area_id: 'hall', name: 'Hallway' },
		kitchen: { area_id: 'kitchen', name: 'Kitchen' },
		den: { area_id: 'den', name: 'Den' },
	} as HomeAssistant['areas'],
};

const robby = (): Vacuum => discoverVacuums(hass, states()).find((v) => v.entityId === 'vacuum.robby') as Vacuum;
const dusty = (): Vacuum => discoverVacuums(hass, states()).find((v) => v.entityId === 'vacuum.dusty') as Vacuum;

describe('discoverVacuums', () => {
	it('finds every robot vacuum, never a Litter-Robot or a hidden one', () => {
		expect(discoverVacuums(hass, states()).map((v) => v.entityId)).toEqual(['vacuum.robby', 'vacuum.dusty']);
	});

	it('names it by its device, and finds the entities on that device that say more', () => {
		expect(robby()).toEqual({
			entityId: 'vacuum.robby',
			name: 'Downstairs robot',
			area: undefined,
			modeSelect: 'select.robby_clean_mode',
			errorSensor: 'sensor.robby_operational_error',
			stateSensor: 'sensor.robby_operational_state',
			batterySensor: 'sensor.robby_battery',
			identifyButton: 'button.robby_identify',
		});
	});

	it('takes its own name and area without a device', () => {
		expect(dusty()).toMatchObject({
			name: 'Dusty',
			area: 'Hallway',
			modeSelect: null,
			errorSensor: null,
			identifyButton: null,
		});
	});

	it('watches the vacuums and their entities, nothing else', () => {
		const watch = vacuumWatch(discoverVacuums(hass, states()));
		expect(typeof watch === 'function' && watch('vacuum.anything')).toBe(true);
		expect(typeof watch === 'function' && watch('select.robby_clean_mode')).toBe(true);
		expect(typeof watch === 'function' && watch('sensor.kitchen_power')).toBe(false);
	});
});

describe('getVacuumView', () => {
	it('shows a docked Matter robot with its mode, battery and what it can do', () => {
		expect(getVacuumView(robby(), states())).toEqual({
			status: 'docked',
			label: 'Docked',
			problem: null,
			battery: 83,
			mode: 'Vacuum',
			modes: ['Quick Vacuum', 'Vacuum', 'Deep Mop'],
			modeKind: 'select',
			can: { start: true, pause: false, stop: false, dock: false, locate: true, rooms: true },
			since: '2026-12-04T10:00:00Z',
		});
	});

	it('says charging when its operational state does', () => {
		const view = getVacuumView(robby(), states({ 'sensor.robby_operational_state': { state: 'charging' } }));
		expect(view.status).toBe('charging');
		expect(view.label).toBe('Charging');
	});

	it('can pause, stop or send home a robot at work, not start it again', () => {
		const view = getVacuumView(robby(), states({ 'vacuum.robby': { state: 'cleaning' } }));
		expect(view.can).toEqual({ start: false, pause: true, stop: true, dock: true, locate: true, rooms: false });
	});

	it('carries on from a pause', () => {
		const view = getVacuumView(robby(), states({ 'vacuum.robby': { state: 'paused' } }));
		expect(view.can.start).toBe(true);
		expect(view.can.pause).toBe(false);
	});

	it('leads with its problem', () => {
		const view = getVacuumView(
			robby(),
			states({
				'vacuum.robby': { state: 'error' },
				'sensor.robby_operational_error': { state: 'dust_bin_full', last_changed: '2026-12-04T11:00:00Z' },
			}),
		);
		expect(view).toMatchObject({ status: 'error', label: 'Bin full', problem: 'Bin full' });
		expect(view.since).toBe('2026-12-04T11:00:00Z');
	});

	it('takes suction levels as its modes, and its battery from the entity, without a device', () => {
		expect(getVacuumView(dusty(), states())).toMatchObject({
			status: 'cleaning',
			battery: 41,
			mode: 'Turbo',
			modes: ['Quiet', 'Turbo'],
			modeKind: 'fan_speed',
			can: { pause: true, stop: false, dock: false, locate: false, rooms: false },
		});
	});

	it('does nothing while offline', () => {
		const view = getVacuumView(robby(), states({ 'vacuum.robby': { state: 'unavailable' } }));
		expect(view.status).toBe('unavailable');
		expect(view.label).toBe('Offline');
		expect(Object.values(view.can).some(Boolean)).toBe(false);
	});

	it('offers no modes when the mode select is offline', () => {
		const view = getVacuumView(robby(), states({ 'select.robby_clean_mode': { state: 'unavailable' } }));
		expect(view.modeKind).toBeNull();
		expect(view.modes).toEqual([]);
	});
});

describe('vacuumProblem', () => {
	it('puts what went wrong in a few words', () => {
		expect(vacuumProblem('stuck', 'error')).toBe('Stuck');
		expect(vacuumProblem('failed_to_find_charging_dock', 'returning')).toBe("Can't find its dock");
	});

	it('says something readable for an error it doesn’t know', () => {
		expect(vacuumProblem('side_brush_tangled', 'error')).toBe('Side brush tangled');
	});

	it('is nothing when all is well, or when it only refused a command', () => {
		for (const state of ['no_error', 'unknown', 'unavailable', 'command_invalid_in_state'])
			expect(vacuumProblem(state, 'docked')).toBeNull();
	});

	it('still asks for help when the vacuum says error with nothing more', () => {
		expect(vacuumProblem(undefined, 'error')).toBe('Needs help');
		expect(vacuumProblem('no_error', 'error')).toBe('Needs help');
	});
});

describe('newProblem', () => {
	it('is a problem appearing or changing, never the first sight or one going away', () => {
		expect(newProblem(null, 'Bin full')).toBe(true);
		expect(newProblem('Stuck', 'Bin full')).toBe(true);
		expect(newProblem(undefined, 'Bin full')).toBe(false);
		expect(newProblem('Bin full', 'Bin full')).toBe(false);
		expect(newProblem('Bin full', null)).toBe(false);
	});
});

describe('vacuumSummary', () => {
	const at = (status: string, problem: string | null = null) => ({
		vacuum: robby(),
		view: { ...getVacuumView(robby(), states()), status, problem } as ReturnType<typeof getVacuumView>,
	});

	it('is nothing while every vacuum is at rest', () => {
		expect(vacuumSummary([at('docked'), at('charging'), at('idle'), at('unavailable')])).toBeNull();
	});

	it('puts a problem before a vacuum at work', () => {
		expect(vacuumSummary([at('cleaning'), at('error', 'Bin full')])).toEqual({
			entityId: 'vacuum.robby',
			name: 'Downstairs robot',
			status: 'error',
			label: 'Bin full',
			description: 'Downstairs robot: bin full',
		});
	});

	it('says cleaning, returning or paused, in that order', () => {
		expect(vacuumSummary([at('paused'), at('returning')])?.label).toBe('Returning');
		expect(vacuumSummary([at('paused'), at('cleaning')])?.label).toBe('Cleaning');
	});
});

describe('vacuumRooms', () => {
	it('names the matched areas, by name, once each, leaving out one that’s gone', () => {
		expect(vacuumRooms(['kitchen', 'den', 'kitchen', 'attic'], hass.areas)).toEqual([
			{ id: 'den', name: 'Den' },
			{ id: 'kitchen', name: 'Kitchen' },
		]);
	});
});

describe('locate', () => {
	// Home Assistant's Matter vacuums send vacuum.locate as an Identify of 0 seconds, which does nothing
	it('goes through its Identify button, even without the vacuum’s own locate', () => {
		const states_ = states({
			'vacuum.robby': { attributes: { supported_features: MATTER & ~VACUUM_FEATURE.LOCATE } },
		});
		expect(getVacuumView(robby(), states_).can.locate).toBe(true);
	});

	it('is off while its Identify button is offline', () => {
		const view = getVacuumView(robby(), states({ 'button.robby_identify': { state: 'unavailable' } }));
		expect(view.can.locate).toBe(false);
	});

	it('watches the Identify button', () => {
		const watch = vacuumWatch(discoverVacuums(hass, states()));
		expect(typeof watch === 'function' && watch('button.robby_identify')).toBe(true);
	});
});
