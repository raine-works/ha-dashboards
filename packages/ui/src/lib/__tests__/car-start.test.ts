import { describe, expect, it } from 'bun:test';
import type { HomeAssistant } from '../../types/homeassistant';
import { climateActions, type GarageDoor, garageDoors, startGate } from '../car-start';
import { type Car, discoverCars } from '../cars';

const car = (entities: Car['entities'], other?: Car['other']): Car => ({
	id: 'wagon',
	name: 'Wagon',
	entities,
	openings: [],
	windows: [],
	warnings: [],
	other,
});
const GAS = car({ fuel: 'sensor.wagon_fuel_level' });
const HOME = ['zone.home'];
const door = (status: GarageDoor['status'], name = 'Garage Door'): GarageDoor => ({ name, status });

describe('startGate', () => {
	it('lets an engine start at home only with the garage open', () => {
		expect(startGate(GAS, HOME, [door('open')])).toBeNull();
		expect(startGate(GAS, HOME, [door('closed')])).toBe(
			'Garage Door is closed. Starting it needs the garage open while the car’s home.',
		);
	});

	it('takes anything but open and online for shut', () => {
		for (const status of ['offline', 'opening', 'closing', 'stopped'] as const)
			expect(startGate(GAS, HOME, [door(status)])).toStartWith('Garage Door is ');
	});

	it('needs every door, and names the ones in the way', () => {
		const reason = startGate(GAS, HOME, [door('open', 'East'), door('closed', 'West'), door('offline', 'Shop')]);
		expect(reason).toStartWith('West is closed, Shop is offline.');
	});

	it('doesn’t apply away from home, but does when where it is isn’t known', () => {
		expect(startGate(GAS, ['zone.office'], [door('closed')])).toBeNull();
		expect(startGate(GAS, [], [door('closed')])).toBeNull();
		expect(startGate(GAS, null, [door('closed')])).toEndWith('unless the car’s known to be away.');
	});

	it('leaves an electric car alone, and counts one that may have an engine', () => {
		expect(startGate(car({ battery: 'sensor.wagon_soc' }), HOME, [door('closed')])).toBeNull();
		const unknown = car({ battery: 'sensor.wagon_battery' }, { sensors: [], controls: [], details: [] });
		expect(startGate(unknown, HOME, [door('closed')])).not.toBeNull();
	});

	it('has nothing to check in a house without a garage door', () => {
		expect(startGate(GAS, HOME, [])).toBeNull();
	});
});

describe('garageDoors', () => {
	const cover = (entity_id: string, state: string, attributes = {}) => ({
		entity_id,
		state,
		attributes: { device_class: 'garage', ...attributes },
	});
	const hass = (...covers: ReturnType<typeof cover>[]) =>
		({
			states: Object.fromEntries(covers.map((c) => [c.entity_id, c])),
			entities: { 'cover.wagon_tailgate': { entity_id: 'cover.wagon_tailgate', platform: 'kia_uvo' } },
		}) as unknown as HomeAssistant;

	it('reads each door’s state, a door open partway or unreachable as such', () => {
		expect(
			garageDoors(
				hass(
					cover('cover.a', 'open', { friendly_name: 'East Garage Door', current_position: 100 }),
					cover('cover.b', 'open', { current_position: 20 }),
					cover('cover.c', 'unavailable'),
				),
			),
		).toEqual([
			{ name: 'East Garage Door', status: 'open' },
			{ name: 'cover.b', status: 'stopped' },
			{ name: 'cover.c', status: 'offline' },
		]);
	});

	it('never takes a car’s tailgate for one', () => {
		expect(garageDoors(hass(cover('cover.wagon_tailgate', 'closed')))).toEqual([]);
	});
});

describe('climateActions', () => {
	const off = { on: false, adjustable: true, startMode: 'heat_cool' };
	const other: Car['other'] = { sensors: [], controls: [], details: [] };
	const services = (...args: Parameters<typeof climateActions>) => climateActions(...args).map((a) => a.service);

	it('starts it with the mode on its own: most integrations drop one sent with the temperature', () => {
		expect(climateActions({ other }, off, 70)).toEqual([
			{ service: 'set_temperature', data: { temperature: 70 } },
			{ service: 'set_hvac_mode', data: { hvac_mode: 'heat_cool' } },
		]);
		expect(services({}, off, 70)).toEqual(['set_temperature', 'set_hvac_mode']);
		expect(services({ other }, { ...off, adjustable: false }, 70)).toEqual(['set_hvac_mode']);
	});

	it('sends a new temperature while it runs once to a car known by name, with the mode to another', () => {
		expect(services({}, { ...off, on: true }, 70)).toEqual(['set_temperature']);
		expect(services({ other }, { ...off, on: true }, 70)).toEqual(['set_temperature', 'set_hvac_mode']);
	});
});

describe('a car told by its names', () => {
	it('has its engine, and only what starts it counts as starting it', () => {
		const ids = [
			'climate.suv_climate',
			'sensor.suv_fuel_level',
			'sensor.suv_odometer',
			'binary_sensor.suv_engine',
			'binary_sensor.suv_check_engine_light',
			'lock.suv_door_lock',
			'button.suv_remote_start',
			'button.suv_remote_stop',
			'switch.suv_front_defrost_with_climate',
		];
		const hass = {
			states: Object.fromEntries(ids.map((id) => [id, { entity_id: id, state: 'off', attributes: {} }])),
			entities: Object.fromEntries(
				ids.map((id) => [id, { entity_id: id, platform: 'ha_kia_hyundai', device_id: 'suv' }]),
			),
			devices: { suv: { id: 'suv', name: 'SUV' } },
		} as unknown as HomeAssistant;
		const [suv] = discoverCars(hass);
		expect(suv?.entities.engine).toBe('binary_sensor.suv_engine');
		expect(suv?.other?.controls.filter((c) => c.starts).map((c) => c.entityId)).toEqual(['button.suv_remote_start']);
	});
});
