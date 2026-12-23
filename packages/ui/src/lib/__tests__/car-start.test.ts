import { describe, expect, it } from 'bun:test';
import type { HomeAssistant } from '../../types/homeassistant';
import { type GarageDoor, garageDoors, startGate } from '../car-start';
import type { Car } from '../cars';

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
