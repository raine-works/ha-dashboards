import { describe, expect, it } from 'bun:test';
import { parseCameraWidgets } from '@app/ui/lib/camera-widgets';
import { parseHouseConfig } from '@app/ui/lib/house-config';
import { type ModuleHass, moduleReport } from '@app/ui/lib/modules';
import { applyTimerMessage, type HouseTimer, type TimerListMessage, timerSecondsLeft } from '@app/ui/lib/timers';
import { FULL_HOUSE } from './full-house';
import { createDemoHass } from './hass';

describe('the demo house', () => {
	it('changes its states the way Home Assistant would', async () => {
		let updates = 0;
		const demo = createDemoHass(() => updates++);
		const before = demo.get();
		await before.callService('light', 'toggle', { entity_id: 'light.office_desk' });
		const after = demo.get();
		expect(after.states['light.office_desk']?.state).toBe('on');
		// A new hass with only the changed entity replaced
		expect(after).not.toBe(before);
		expect(after.states['light.kitchen_pendants']).toBe(before.states['light.kitchen_pendants']);
		await after.callService('light', 'turn_off', { label_id: 'household_light' });
		expect(
			Object.values(demo.get().states).filter((s) => s.entity_id.startsWith('light.') && s.state === 'on'),
		).toEqual([]);
		await demo.get().callService('lock', 'unlock', { entity_id: 'lock.front_door' });
		expect(demo.get().states['lock.front_door']?.state).toBe('unlocked');
		expect(updates).toBe(3);
	});

	it('puts the thermostats on a preset, each for its mode, and shows Override once one is set by hand', async () => {
		const demo = createDemoHass(() => {});
		const pick = (option: string) =>
			demo.get().callService('select', 'select_option', { entity_id: 'select.thermostat_preset', option });
		await pick('Sleep');
		expect(demo.get().states['climate.downstairs']?.attributes.temperature).toBe(67);
		expect(demo.get().states['climate.upstairs']?.attributes.target_temp_low).toBe(64);
		await demo.get().callService('climate', 'set_temperature', { entity_id: 'climate.downstairs', temperature: 74 });
		expect(demo.get().states['select.thermostat_preset']?.state).toBe('override');
	});

	it('runs several timers at once, each paused, added to and cancelled on its own', async () => {
		const demo = createDemoHass(() => {});
		const list = 'timer_list.house_timers';
		let timers: HouseTimer[] = [];
		const stop = await demo.get().connection?.subscribeMessage?.<TimerListMessage>(
			(message) => {
				timers = applyTimerMessage(timers, list, message, Date.now());
			},
			{ type: 'timer_list/item/subscribe', entity_id: list },
		);
		const act = (service: string, data: Record<string, unknown>) =>
			demo.get().callService('timer_list', service, { entity_id: list, ...data });
		await act('create_timer', { name: 'Pasta', duration: { minutes: 10 } });
		await act('create_timer', { duration: { seconds: 300 } });
		expect(demo.get().states[list]?.state).toBe('2');
		const [pasta, five] = timers.map((t) => t.id);
		await act('pause_timer', { timer_id: pasta });
		await act('add_time', { timer_id: pasta, duration: { minutes: 1 } });
		expect(timers.map((t) => t.status)).toEqual(['paused', 'active']);
		expect(timers[0] && timerSecondsLeft(timers[0], Date.now())).toBe(660);
		await act('unpause_timer', { timer_id: pasta });
		await act('cancel_timer', { timer_id: five });
		expect(timers.map((t) => t.status)).toEqual(['active', 'cancelled']);
		await act('remove_timer', { timer_id: pasta });
		expect(timers.map((t) => t.id)).toEqual([five as string]);
		expect(demo.get().states[list]?.state).toBe('0');
		stop?.();
	});

	it('has the core modules and none of the optional integrations', () => {
		const report = moduleReport({ hass: createDemoHass(() => {}).get() as ModuleHass, house: parseHouseConfig({}) });
		const on = report.filter((r) => r.state === 'on').map((r) => r.id);
		expect(on).toEqual(
			expect.arrayContaining([
				'lighting',
				'security',
				'climate',
				'thermostat_presets',
				'timers',
				'covers',
				'fans',
				'weather',
				'calendar',
				'todo',
				'people',
			]),
		);
		for (const id of ['music', 'cameras', 'alarm', 'pets', 'tvs', 'daily', 'laundry'])
			expect(report.find((r) => r.id === id)?.state, id).toBe('missing');
	});

	it('has cameras with widgets when asked, and keeps the changes to them', async () => {
		const demo = createDemoHass(() => {}, { cameras: true });
		const report = moduleReport({ hass: demo.get() as ModuleHass, house: parseHouseConfig({}) });
		expect(report.find((r) => r.id === 'cameras')?.state).toBe('on');
		let views: Record<string, unknown[]> = {};
		await demo.get().connection?.subscribeMessage?.<{ views: Record<string, unknown[]> }>(
			(event) => {
				views = event.views;
			},
			{ type: 'raineworks_dashboards/camera_widgets/subscribe' },
		);
		await Promise.resolve();
		// Each widget is for something the demo has
		const targets = parseCameraWidgets(views);
		expect(Object.keys(targets)).toEqual(['front_yard', 'driveway']);
		for (const widget of Object.values(targets).flat()) expect(demo.get().states[widget.entity_id]).toBeDefined();
		await demo.get().callWS?.({ type: 'raineworks_dashboards/camera_widgets/save', view: 'driveway', widgets: [] });
		expect(views.driveway).toEqual([]);
		expect(views.front_yard).toHaveLength(5);
	});

	it('has every feature as the full house', () => {
		// The weather effects are an option, which `?weather=` shows in the demo
		const house = parseHouseConfig({ ...FULL_HOUSE, weather_effects: true });
		const report = moduleReport({ hass: createDemoHass(() => {}, { full: true }).get() as ModuleHass, house });
		expect(report.filter((r) => r.state !== 'on')).toEqual([]);
	});

	it('starts a car with its mode alone, keeping the temperature set before', async () => {
		const demo = createDemoHass(() => {}, { full: true });
		const van = 'climate.van_climate_control';
		await demo.get().callService('climate', 'set_temperature', { entity_id: van, temperature: 70, hvac_mode: 'auto' });
		expect(demo.get().states[van]?.state).toBe('off');
		await demo.get().callService('climate', 'set_hvac_mode', { entity_id: van, hvac_mode: 'auto' });
		expect(demo.get().states[van]).toMatchObject({ state: 'auto', attributes: { temperature: 70 } });
	});

	it('answers for the integration as the full house, and leaves its own actions working', async () => {
		const demo = createDemoHass(() => {}, { full: true });
		const hass = demo.get();
		expect(await hass.callWS?.<unknown>({ type: 'raineworks_dashboards/info' })).toMatchObject({
			household: ['person.alex', 'person.sam'],
		});
		await hass.callService('media_player', 'media_pause', { entity_id: 'media_player.living_room' });
		expect(demo.get().states['media_player.living_room']?.state).toBe('paused');
		await hass.callService('media_player', 'clear_playlist', { entity_id: 'media_player.living_room' });
		expect(demo.get().states['media_player.living_room']?.state).toBe('idle');
		expect(demo.get().states['media_player.living_room']?.attributes.media_title).toBeUndefined();
	});
});
