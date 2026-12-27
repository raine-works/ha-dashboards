import { describe, expect, it } from 'bun:test';
import type { HomeAssistant } from '../../types/homeassistant';
import { groupByFloor, nameWithRoom } from '../floors';

const hass = {
	floors: {
		basement: { floor_id: 'basement', name: 'Basement', level: -1 },
		main: { floor_id: 'main', name: 'Main Floor', level: 0 },
		upstairs: { floor_id: 'upstairs', name: 'Upstairs', level: 1 },
		attic: { floor_id: 'attic', name: 'Attic', level: 2 },
	},
	areas: {
		den: { area_id: 'den', name: 'Den', floor_id: 'basement' },
		kitchen: { area_id: 'kitchen', name: 'Kitchen', floor_id: 'main' },
		playroom: { area_id: 'playroom', name: 'Playroom', floor_id: 'upstairs' },
		office: { area_id: 'office', name: 'Office', floor_id: 'upstairs' },
		shed: { area_id: 'shed', name: 'Shed', floor_id: null },
		moved: { area_id: 'moved', name: 'Moved', floor_id: 'a_deleted_floor' },
	},
} as unknown as HomeAssistant;

const inArea = (areaId?: string) => ({ id: areaId ?? 'none', areaId });
const shape = (groups: ReturnType<typeof groupByFloor<ReturnType<typeof inArea>>>) =>
	groups.map((group) => [group.name, group.items.map((item) => item.id)]);

describe('groupByFloor', () => {
	const items = ['den', 'kitchen', 'office', 'playroom'].map(inArea);

	it('divides a list by floor, top first, leaving out floors with nothing', () => {
		expect(shape(groupByFloor(hass, items))).toEqual([
			['Upstairs', ['office', 'playroom']],
			['Main Floor', ['kitchen']],
			['Basement', ['den']],
		]);
	});

	it("puts a panel's own floor first, then the nearest", () => {
		expect(shape(groupByFloor(hass, items, 'basement')).map(([name]) => name)).toEqual([
			'Basement',
			'Main Floor',
			'Upstairs',
		]);
	});

	it("keeps what's on no floor, last", () => {
		expect(shape(groupByFloor(hass, [inArea(), inArea('shed'), inArea('moved'), inArea('kitchen')]))).toEqual([
			['Main Floor', ['kitchen']],
			['Other', ['none', 'shed', 'moved']],
		]);
	});

	it('gives a house without floors one list, no heading', () => {
		expect(shape(groupByFloor({ ...hass, floors: undefined }, items))).toEqual([
			[undefined, ['den', 'kitchen', 'office', 'playroom']],
		]);
		expect(groupByFloor(hass, [])).toEqual([]);
	});
});

describe('nameWithRoom', () => {
	it('puts the room in front, so two of a kind can be told apart', () => {
		expect(nameWithRoom('Tower Fan', 'Playroom')).toBe('Playroom Tower Fan');
	});

	it('leaves a name that says its room, or has none', () => {
		expect(nameWithRoom('Office Blind', 'Office')).toBe('Office Blind');
		expect(nameWithRoom('Fan in Sam’s room', "Sam's Room")).toBe('Fan in Sam’s room');
		expect(nameWithRoom('Tower Fan', undefined)).toBe('Tower Fan');
	});
});
