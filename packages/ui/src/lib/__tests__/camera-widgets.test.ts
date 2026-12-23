import { describe, expect, it } from 'bun:test';
import type { HassEntity } from '../../types/homeassistant';
import {
	type CameraWidget,
	cameraViewKey,
	findChoices,
	freeSpot,
	keepOnPicture,
	newWidget,
	parseCameraWidgets,
	spotAt,
	widgetChoices,
	widgetView,
} from '../camera-widgets';
import { discoverCameras } from '../cameras';

const entity = (entity_id: string, friendly_name: string, state = 'off'): HassEntity => ({
	entity_id,
	state,
	attributes: { friendly_name },
	last_changed: '',
	last_updated: '',
});
const states = Object.fromEntries(
	[
		entity('camera.front_door_medium_resolution_channel', 'Front Door Medium resolution channel', 'idle'),
		entity('camera.front_door_package_camera', 'Front Door Package Camera', 'idle'),
		entity('camera.garden', 'Garden', 'unavailable'),
		entity('light.porch', 'Porch Light', 'on'),
		entity('light.old_lamp', 'Old Lamp', 'unavailable'),
		entity('switch.fountain', 'Fountain'),
		entity('switch.camera_status_light', 'Status Light'),
		entity('switch.den_movie_stateful_scene', 'Movie Stateful Scene'),
		entity('switch.bedroom_secret_stateful_scene', 'Secret Stateful Scene'),
		entity('scene.evening', 'Evening', 'unknown'),
		entity('lock.front_door', 'Front Door Lock', 'locked'),
		{
			...entity('cover.garage', 'Garage Door', 'open'),
			attributes: { friendly_name: 'Garage Door', supported_features: 11 },
		},
		{ ...entity('cover.vent', 'Vent', 'open'), attributes: { friendly_name: 'Vent', supported_features: 240 } },
	].map((e) => [e.entity_id, e]),
);
const cameras = discoverCameras(states);
const widget = (entity_id: string, extra: Partial<CameraWidget> = {}): CameraWidget => ({
	id: entity_id,
	entity_id,
	x: 0.5,
	y: 0.5,
	...extra,
});

describe('newWidget', () => {
	it('starts a scene under the picture and anything else on it', () => {
		expect(newWidget('a', 'scene.evening', [])).toEqual({
			id: 'a',
			entity_id: 'scene.evening',
			x: 0.5,
			y: 0.5,
			under: true,
		});
		expect(newWidget('a', 'switch.den_movie_stateful_scene', []).under).toBe(true);
		expect(newWidget('a', 'light.porch', [])).toEqual({ id: 'a', entity_id: 'light.porch', x: 0.5, y: 0.5 });
	});

	it('leaves room for the widgets on the picture, not for those under it', () => {
		expect(newWidget('a', 'light.porch', [widget('lock.front_door')]).x).not.toBe(0.5);
		expect(newWidget('a', 'light.porch', [widget('scene.evening', { under: true })]).x).toBe(0.5);
	});
});

describe('cameraViewKey', () => {
	it("is the same for a camera's every channel, and the package lens's own", () => {
		expect(cameraViewKey('camera.front_door_high_resolution_channel')).toBe('front_door');
		expect(cameraViewKey('camera.front_door_medium_resolution_channel')).toBe('front_door');
		expect(cameraViewKey('camera.front_door_package_camera')).toBe('front_door/package');
		expect(cameraViewKey('camera.garden')).toBe('garden');
	});
});

describe('parseCameraWidgets', () => {
	it('keeps widgets and leaves out anything else', () => {
		const lamp = widget('light.porch', { name: 'Porch' });
		const scene = widget('scene.evening', { under: true });
		expect(
			parseCameraWidgets({
				garden: [
					lamp,
					scene,
					{ ...lamp, under: 'yes' },
					null,
					{ id: 'x' },
					widget('climate.hall'),
					widget('light.porch', { x: Number.NaN }),
				],
				broken: 'no',
			}),
		).toEqual({ garden: [lamp, scene, lamp] });
		expect(parseCameraWidgets(undefined)).toEqual({});
	});
});

describe('placing a widget', () => {
	it('reads a point as a fraction of the picture, wherever the picture is on the screen', () => {
		const picture = { left: 100, top: 50, width: 800, height: 400 };
		expect(spotAt({ x: 300, y: 250 }, picture)).toEqual({ x: 0.25, y: 0.5 });
		expect(spotAt({ x: 300, y: 250 }, { ...picture, width: 0 })).toEqual({ x: 0.5, y: 0.5 });
	});

	it('keeps one dragged off the picture on it', () => {
		const { x, y } = keepOnPicture({ x: -3, y: 7 });
		expect(x).toBeGreaterThan(0);
		expect(y).toBeLessThan(1);
		expect(keepOnPicture({ x: 0.3, y: 0.6 })).toEqual({ x: 0.3, y: 0.6 });
	});

	it('puts a new one in the middle, then where no other is', () => {
		const placed: CameraWidget[] = [];
		for (let i = 0; i < 24; i++) placed.push(widget('light.porch', { id: String(i), ...freeSpot(placed) }));
		expect(placed[0]).toMatchObject({ x: 0.5, y: 0.5 });
		expect(new Set(placed.map(({ x, y }) => `${x},${y}`)).size).toBe(24);
	});
});

describe('widgetView', () => {
	const view = (id: string, name?: string) => widgetView({ entity_id: id, name }, states[id], cameras);

	it("shows a light or switch's state, under its own name when it has one", () => {
		expect(view('light.porch')).toMatchObject({ kind: 'light', name: 'Porch Light', on: true, available: true });
		expect(view('switch.fountain', 'Water')).toMatchObject({ name: 'Water', on: false, available: true });
		expect(view('light.old_lamp')).toMatchObject({ available: false, missing: false });
	});

	it('runs a scene never run before, and names a Stateful Scene for its scene', () => {
		expect(view('scene.evening')).toMatchObject({ on: false, available: true });
		expect(view('switch.den_movie_stateful_scene').name).toBe('Movie');
	});

	it("finds a camera by any channel, and shows one that's offline", () => {
		expect(view('camera.front_door_high_resolution_channel')).toMatchObject({ name: 'Front Door', missing: false });
		expect(view('camera.front_door_package_camera').name).toBe('Front Door package');
		expect(view('camera.garden').available).toBe(true);
	});

	it('says when its entity is gone', () => {
		expect(view('light.gone')).toMatchObject({ available: false, missing: true });
		expect(view('camera.gone')).toMatchObject({ available: false, missing: true });
	});
});

describe('widgetChoices', () => {
	const hass = {
		states,
		entities: {
			'light.porch': { entity_id: 'light.porch', area_id: 'entry' },
			'light.old_lamp': { entity_id: 'light.old_lamp', hidden: true },
			'switch.camera_status_light': {
				entity_id: 'switch.camera_status_light',
				entity_category: 'config' as const,
			},
			'switch.bedroom_secret_stateful_scene': {
				entity_id: 'switch.bedroom_secret_stateful_scene',
				labels: ['private_scene'],
			},
		},
		devices: {},
		areas: { entry: { area_id: 'entry', name: 'Entry' } },
	};

	it('offers what can be tapped and the other cameras, but nothing hidden, private, a setting or only tilting', () => {
		const choices = widgetChoices(hass, cameras, 'front_door');
		expect(choices.map((c) => c.entityId)).toEqual([
			'scene.evening',
			'switch.fountain',
			'lock.front_door',
			'camera.front_door_package_camera',
			'cover.garage',
			'camera.garden',
			'switch.den_movie_stateful_scene',
			'light.porch',
		]);
	});

	it('never offers a car’s lock or switches', () => {
		const car = { 'switch.fountain': { entity_id: 'switch.fountain', platform: 'kia_uvo', device_id: 'van' } };
		const choices = widgetChoices({ ...hass, entities: { ...hass.entities, ...car } }, cameras, 'front_door');
		expect(choices.map((c) => c.entityId)).not.toContain('switch.fountain');
	});

	it('finds by name or room, within a kind', () => {
		const choices = widgetChoices(hass, cameras, 'garden');
		expect(findChoices(choices, 'light', 'entry porch').map((c) => c.name)).toEqual(['Porch Light']);
		expect(findChoices(choices, 'switch', 'porch')).toEqual([]);
		expect(findChoices(choices, 'camera', '')).toHaveLength(2);
	});
});
