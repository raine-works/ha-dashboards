/**
 * The camera viewer's widgets: buttons an administrator places on a camera's picture, each for a
 * light, a switch, a lock, a cover, a scene or another camera. The integration keeps them (`camera_widgets.py`);
 * what's here is how they're keyed, placed, named and picked.
 *
 * @module
 */
import type { HassEntity, HomeAssistant } from '../types/homeassistant';
import { type CameraDevice, cameraPrefix, findCamera } from './cameras';
import { isCarEntity } from './car-platforms';
import { entityArea, PRIVATE_SCENE_LABEL } from './lights';
import { finiteNumber, isUnavailable, trimmedString } from './values';
import { opensAndCloses } from './widget-doors';

/**
 * What a widget is for: it toggles a light or switch, locks or unlocks a lock, opens or closes a cover
 * (a garage door, a gate, a shade), runs a scene, or shows another camera.
 */
export type WidgetKind = 'light' | 'switch' | 'lock' | 'cover' | 'scene' | 'camera';

/** The kinds, in the order the picker lists them. */
export const WIDGET_KINDS: readonly WidgetKind[] = ['light', 'switch', 'lock', 'cover', 'scene', 'camera'];

/** The most widgets one view holds (the integration refuses more). */
export const MAX_WIDGETS = 24;
/** The longest name a widget can be given. */
export const MAX_WIDGET_NAME = 40;

/** A widget on a camera's picture. */
export interface CameraWidget {
	id: string;
	/** Its light, switch, lock, cover, scene or camera. */
	entity_id: string;
	/** Its center on the picture: a fraction of its width from the left, of its height from the top. */
	x: number;
	y: number;
	/** Its own name; the entity's when it has none. */
	name?: string;
	/** In the row under the picture, not on it. It keeps its place for when it's put back. */
	under?: boolean;
}

/** A place on the picture, as fractions of its width and height. */
export interface Spot {
	x: number;
	y: number;
}

/** Each view's widgets, by `cameraViewKey`. */
export type CameraWidgets = Record<string, CameraWidget[]>;

/**
 * The view a camera entity shows: its device's prefix, whichever resolution channel it is, or
 * `<prefix>/package` for a doorbell's package lens, whose picture is another one.
 */
export const cameraViewKey = (entityId: string): string =>
	`${cameraPrefix(entityId)}${/_package_camera(_insecure)?$/.test(entityId) ? '/package' : ''}`;

/** What an entity's widget would do, or undefined for one that can't be a widget. */
export function widgetKind(entityId: string): WidgetKind | undefined {
	const domain = entityId.slice(0, entityId.indexOf('.'));
	return WIDGET_KINDS.find((kind) => kind === domain);
}

/** The views in the integration's message, leaving out anything that isn't a widget. */
export function parseCameraWidgets(views: unknown): CameraWidgets {
	if (!views || typeof views !== 'object') return {};
	const parsed: CameraWidgets = {};
	for (const [view, list] of Object.entries(views)) {
		if (!Array.isArray(list)) continue;
		parsed[view] = list.flatMap((item: Record<string, unknown> | null) => {
			const id = trimmedString(item?.id);
			const entityId = trimmedString(item?.entity_id);
			const x = finiteNumber(item?.x);
			const y = finiteNumber(item?.y);
			if (!id || !entityId || x === undefined || y === undefined || !widgetKind(entityId)) return [];
			const name = trimmedString(item?.name);
			return [
				{
					id,
					entity_id: entityId,
					...keepOnPicture({ x, y }),
					...(name && { name }),
					...(item?.under === true && { under: true }),
				},
			];
		});
	}
	return parsed;
}

const EDGE = 0.04;

/** A place kept far enough in from the picture's edges for its widget to be seen and tapped. */
export function keepOnPicture({ x, y }: Spot): Spot {
	const clamp = (v: number) => Math.min(1 - EDGE, Math.max(EDGE, v));
	return { x: clamp(x), y: clamp(y) };
}

/** Where a point on the screen is on the picture (its box on the screen, zoomed or not). */
export function spotAt(
	point: { x: number; y: number },
	picture: { left: number; top: number; width: number; height: number },
): Spot {
	if (!picture.width || !picture.height) return { x: 0.5, y: 0.5 };
	return { x: (point.x - picture.left) / picture.width, y: (point.y - picture.top) / picture.height };
}

/** A new widget for an entity: a scene, which is nowhere in the picture, starts under it. */
export function newWidget(id: string, entityId: string, widgets: readonly CameraWidget[]): CameraWidget {
	const under = widgetKind(entityId) === 'scene' || entityId.endsWith('_stateful_scene');
	return { id, entity_id: entityId, ...freeSpot(widgets.filter((w) => !w.under)), ...(under && { under }) };
}

/** Where a new widget goes: the middle, or the first place out from it no other widget is on. */
export function freeSpot(widgets: readonly CameraWidget[]): Spot {
	const columns = [0.5, 0.35, 0.65, 0.2, 0.8];
	const rows = [0.5, 0.3, 0.7, 0.15, 0.85];
	for (const y of rows)
		for (const x of columns)
			if (!widgets.some((w) => Math.abs(w.x - x) < 0.1 && Math.abs(w.y - y) < 0.1)) return { x, y };
	return { x: 0.5, y: 0.5 };
}

/** What a widget shows now. */
export interface WidgetView {
	kind: WidgetKind;
	name: string;
	/** A light or switch that's on; nothing else ever is (`widget-doors.ts` has a lock's or cover's state). */
	on: boolean;
	/** False while what it's for can't be used. A camera that's offline can still be shown. */
	available: boolean;
	/** Whether this house (or this person) has no such entity: hidden, but for an administrator to remove. */
	missing: boolean;
}

const SCENE_SUFFIX = /\s*stateful scene$/i;

const entityName = (entity: HassEntity) =>
	String(entity.attributes.friendly_name ?? entity.entity_id).replace(SCENE_SUFFIX, '');

/** A widget's name and state, from its entity (a camera's from its device). */
export function widgetView(
	widget: Pick<CameraWidget, 'entity_id' | 'name'>,
	entity: HassEntity | undefined,
	cameras: CameraDevice[],
): WidgetView {
	const kind = widgetKind(widget.entity_id) ?? 'switch';
	if (kind === 'camera') {
		const found = findCamera(cameras, widget.entity_id);
		return {
			kind,
			name: widget.name ?? (found ? cameraName(found) : widget.entity_id),
			on: false,
			available: !!found,
			missing: !found,
		};
	}
	return {
		kind,
		name: widget.name ?? (entity ? entityName(entity) : widget.entity_id),
		on: (kind === 'light' || kind === 'switch') && entity?.state === 'on',
		// A scene that was never run is `unknown`, and runs
		available: kind === 'scene' ? !!entity && entity.state !== 'unavailable' : !!entity && !isUnavailable(entity.state),
		missing: !entity,
	};
}

const cameraName = ({ camera, packageLens }: { camera: CameraDevice; packageLens: boolean }) =>
	packageLens ? `${camera.label} package` : camera.label;

/** Something a widget can be added for, as the picker lists it. */
export interface WidgetChoice {
	entityId: string;
	kind: WidgetKind;
	name: string;
	/** The room it's in. */
	area?: string;
}

/**
 * Everything a widget on `view` can be for, by name: lights, switches (Stateful Scenes among them),
 * locks, covers that open and close, and scenes, but the hidden ones, a device's settings, a car's (its own dialog asks
 * twice and keeps the Car controls limit; a widget would do neither) and private scenes (everyone would see them), and every camera view but this one.
 */
export function widgetChoices(
	hass: Pick<HomeAssistant, 'states' | 'entities' | 'devices' | 'areas'>,
	cameras: CameraDevice[],
	view: string,
): WidgetChoice[] {
	const choices: WidgetChoice[] = [];
	for (const entity of Object.values(hass.states)) {
		const kind = widgetKind(entity.entity_id);
		if (!kind || kind === 'camera' || (kind === 'cover' && !opensAndCloses(entity))) continue;
		const entry = hass.entities?.[entity.entity_id];
		if (isCarEntity(hass.entities, entity.entity_id)) continue;
		if (entry?.hidden || entry?.entity_category || entry?.labels?.includes(PRIVATE_SCENE_LABEL)) continue;
		const area = entityArea(hass, entity.entity_id);
		choices.push({
			entityId: entity.entity_id,
			kind,
			name: entityName(entity),
			area: area ? hass.areas?.[area]?.name : undefined,
		});
	}
	for (const camera of cameras)
		for (const [entityId, packageLens] of [
			[camera.entityId, false],
			[camera.pipEntityId, true],
		] as const)
			if (entityId && cameraViewKey(entityId) !== view)
				choices.push({ entityId, kind: 'camera', name: cameraName({ camera, packageLens }) });
	return choices.sort((a, b) => a.name.localeCompare(b.name) || a.entityId.localeCompare(b.entityId));
}

/** The choices of a kind whose name or room has every word typed, in any order. */
export function findChoices(choices: readonly WidgetChoice[], kind: WidgetKind, typed: string): WidgetChoice[] {
	const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
	return choices.filter((choice) => {
		const text = `${choice.name} ${choice.area ?? ''}`.toLowerCase();
		return choice.kind === kind && words.every((word) => text.includes(word));
	});
}
