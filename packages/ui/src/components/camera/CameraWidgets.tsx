/**
 * The widgets on a camera's picture (a light, a switch, a lock, a cover, a scene or another camera each).
 * What an administrator places them with is in `CameraWidgetDialogs.tsx`.
 *
 * @module
 */

import {
	Blinds,
	Cctv,
	CircleHelp,
	DoorClosed,
	DoorOpen,
	Lightbulb,
	Loader2,
	Lock,
	Power,
	Sparkles,
	Square,
	TriangleAlert,
	Unlock,
	Warehouse,
} from 'lucide-react';
import type React from 'preact/compat';
import { useLayoutEffect, useRef, useState } from 'preact/compat';
import { useEntity, useHassApi, useHassSelector } from '../../context/HassContext';
import { useBusy } from '../../hooks/useBusy';
import { useOptimistic } from '../../hooks/useOptimistic';
import {
	type CameraWidget,
	keepOnPicture,
	type Spot,
	spotAt,
	type WidgetKind,
	widgetView,
} from '../../lib/camera-widgets';
import type { CameraDevice } from '../../lib/cameras';
import { cn } from '../../lib/utils';
import { type DoorAction, type DoorView, isShading } from '../../lib/widget-doors';
import { type Box, type LayoutWidget, layoutWidgets, type WidgetPlace } from '../../lib/widget-layout';
import { IconCurtains } from '../Icons';
import { useDoorWidget } from './useDoorWidget';

const KIND_ICONS: Record<Exclude<WidgetKind, 'cover'>, React.FC<{ className?: string }>> = {
	light: Lightbulb,
	switch: Power,
	lock: Lock,
	scene: Sparkles,
	camera: Cctv,
};

const isStatefulScene = (entityId: string) => entityId.endsWith('_stateful_scene');

/** A closed cover's icon. */
function coverIcon(deviceClass: unknown): React.FC<{ className?: string }> {
	if (deviceClass === 'curtain') return IconCurtains;
	if (deviceClass === 'garage') return Warehouse;
	return isShading(deviceClass) ? Blinds : DoorClosed;
}

/** A widget's icon: its kind's (a Stateful Scenes switch shows as the scene it is), or its sort of cover's. */
export function widgetIcon(entityId: string, kind: WidgetKind, deviceClass: unknown): React.FC<{ className?: string }> {
	if (kind === 'cover') return coverIcon(deviceClass);
	return KIND_ICONS[kind === 'switch' && isStatefulScene(entityId) ? 'scene' : kind];
}

/** A lock's or cover's icon as it is now: Stop while a tap would stop it. */
function doorIcon(entityId: string, deviceClass: unknown, door: DoorView): React.FC<{ className?: string }> {
	if (door.action === 'stop') return Square;
	if (door.moving) return Loader2;
	if (door.tone === 'alarm') return TriangleAlert;
	if (entityId.startsWith('lock.')) return door.closed ? Lock : Unlock;
	const icon = coverIcon(deviceClass);
	return icon === DoorClosed && !door.closed ? DoorOpen : icon;
}

const ACTION_WORDS: Record<DoorAction, string> = {
	lock: 'Lock',
	unlock: 'Unlock',
	open: 'Open',
	close: 'Close',
	stop: 'Stop',
};
const TONES = {
	on: 'bg-primary text-primary-foreground',
	warning: 'bg-warning text-warning-foreground',
	alarm: 'bg-alarm text-alarm-foreground',
	off: 'bg-black/60 text-white hover:bg-black/80',
};

/** A scene that's done at once still shows it ran for this long. */
const SCENE_MIN_BUSY_MS = 600;
/** How far an arrow key moves a widget, as a fraction of the picture. */
const KEY_STEP = 0.02;
/** How far a finger moves before it drags a widget rather than taps it, in pixels. */
const DRAG_SLOP = 6;

const ARROWS: Record<string, Spot> = {
	ArrowLeft: { x: -KEY_STEP, y: 0 },
	ArrowRight: { x: KEY_STEP, y: 0 },
	ArrowUp: { x: 0, y: -KEY_STEP },
	ArrowDown: { x: 0, y: KEY_STEP },
};

/** What every widget on a picture shares. */
interface WidgetLayerProps {
	cameras: CameraDevice[];
	/** The picture's zoom: widgets move with it and keep their own size. */
	scale: number;
	/** Full screen: bigger, for a screen held away. */
	large: boolean;
	/** An administrator is placing them: a drag moves one, a tap opens it, and nothing is switched. */
	editing: boolean;
	onOpenCamera: (entityId: string) => void;
	onMove: (widget: CameraWidget, spot: Spot) => void;
	onEdit: (widget: CameraWidget) => void;
}

/** A button's diameter: on a phone or desktop, on a wall panel, full screen (`size-11`, `size-12`, `size-14`). */
const BUTTON = { default: 44, touch: 48, large: 56 };

/** The picture as the widgets are laid out on it: its size, the room under it, its buttons' size and what's over it. */
interface Measured {
	width: number;
	height: number;
	below: number;
	button: number;
	obstacles: Box[];
}

/**
 * An element's box inside `view` (positioned, around it), as laid out: transforms don't count, so neither
 * a zoom still easing out nor the dialog's opening changes it, as they do `getBoundingClientRect()`.
 */
function boxIn(view: HTMLElement, element: HTMLElement): Box {
	let [left, top] = [0, 0];
	for (let at: HTMLElement | null = element; at && at !== view; at = at.offsetParent as HTMLElement | null) {
		const parent = at.offsetParent;
		left += at.offsetLeft + (parent?.clientLeft ?? 0);
		top += at.offsetTop + (parent?.clientTop ?? 0);
	}
	return { left, top, right: left + element.offsetWidth, bottom: top + element.offsetHeight };
}

/**
 * A camera's widgets, each at its place; put it over the picture, filling it. On a small picture
 * they're moved apart and out of what's over it (anything marked `data-over-picture` in the same view).
 */
export const CameraWidgetLayer: React.FC<WidgetLayerProps & { widgets: CameraWidget[] }> = ({ widgets, ...shared }) => {
	const { cameras, scale, large, editing } = shared;
	const [layer, setLayer] = useState<HTMLDivElement | null>(null);
	const [measured, setMeasured] = useState<Measured | null>(null);
	const zoomed = scale > 1;

	const shown = useHassSelector(
		(hass) =>
			widgets.flatMap((widget): LayoutWidget[] => {
				const { id, entity_id, x, y } = widget;
				const view = widgetView(widget, hass?.states[entity_id], cameras);
				if (view.missing && !editing) return [];
				const door = (view.kind === 'lock' || view.kind === 'cover') && !view.missing;
				return [{ id, x, y, name: view.missing ? 'Missing' : view.name, lines: door ? 2 : 1 }];
			}),
		{ watch: (id) => widgets.some((widget) => widget.entity_id === id) },
	);

	// Measured only at no zoom, when the controls are as they'll be again (zoomed, there's one more)
	useLayoutEffect(() => {
		const view = layer?.closest<HTMLElement>('[data-slot="camera-view"]');
		if (!layer || !view || zoomed) return;
		const over = [...view.querySelectorAll<HTMLElement>('[data-over-picture]')];
		const measure = () => {
			const picture = boxIn(view, layer);
			const next: Measured = {
				width: picture.right - picture.left,
				height: picture.bottom - picture.top,
				below: Math.max(0, view.offsetHeight - picture.bottom),
				button: large ? BUTTON.large : layer.closest('[data-touch]') ? BUTTON.touch : BUTTON.default,
				obstacles: over.map((element) => {
					const box = boxIn(view, element);
					return {
						left: box.left - picture.left,
						top: box.top - picture.top,
						right: box.right - picture.left,
						bottom: box.bottom - picture.top,
					};
				}),
			};
			setMeasured((last) => (JSON.stringify(last) === JSON.stringify(next) ? last : next));
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(layer);
		for (const element of over) observer.observe(element);
		return () => observer.disconnect();
	}, [layer, zoomed, large, editing]);

	const places = measured ? layoutWidgets(shown, { ...measured, scale }) : {};
	return (
		<div ref={setLayer} className="absolute inset-0">
			{widgets.map((widget) => {
				const place = places[widget.id];
				return place && <CameraWidgetButton key={widget.id} widget={widget} place={place} {...shared} />;
			})}
		</div>
	);
};

/** A drag under way: where it began, where on the widget it was held, and whether it's moved yet. */
interface Drag {
	pointer: number;
	start: { x: number; y: number };
	hold: { x: number; y: number };
	moved: boolean;
	spot: Spot;
}

const CameraWidgetButton: React.FC<WidgetLayerProps & { widget: CameraWidget; place: WidgetPlace }> = ({
	widget,
	place,
	cameras,
	scale,
	large,
	editing,
	onOpenCamera,
	onMove,
	onEdit,
}) => {
	const { callService } = useHassApi();
	const entity = useEntity(widget.entity_id);
	const view = widgetView(widget, entity, cameras);
	const on = useOptimistic(view.on);
	const scene = useBusy();
	const { view: door, asking, tap } = useDoorWidget(widget.entity_id, entity, view.name);
	const [drag, setDrag] = useState<Drag | null>(null);
	// The click the browser sends as a drag's finger lifts, which isn't a tap
	const dragged = useRef(false);
	if (view.missing && !editing) return null;

	const { kind, name } = view;
	const running = scene.isBusy('run');
	const act = () => {
		if (dragged.current) {
			dragged.current = false;
			return;
		}
		if (editing) return onEdit(widget);
		if (kind === 'camera') return onOpenCamera(widget.entity_id);
		if (kind === 'scene') {
			if (running) return;
			scene.run('run', () =>
				Promise.all([
					callService('scene', 'turn_on', { entity_id: widget.entity_id }),
					new Promise((resolve) => setTimeout(resolve, SCENE_MIN_BUSY_MS)),
				]),
			);
			return;
		}
		if (door) return tap();
		on.set(!on.value);
		callService(kind, on.value ? 'turn_off' : 'turn_on', { entity_id: widget.entity_id });
	};

	const { x, y } = drag?.spot ?? place;
	const startDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
		if (!editing || drag || e.button !== 0) return;
		dragged.current = false;
		const button = e.currentTarget as HTMLButtonElement;
		button.setPointerCapture?.(e.pointerId);
		const box = button.getBoundingClientRect();
		setDrag({
			pointer: e.pointerId,
			start: { x: e.clientX, y: e.clientY },
			// Held off its middle, it doesn't jump under the finger
			hold: { x: e.clientX - box.left - box.width / 2, y: e.clientY - box.top - box.height / 2 },
			moved: false,
			spot: { x: place.x, y: place.y },
		});
	};
	const moveDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
		if (drag?.pointer !== e.pointerId) return;
		if (!drag.moved && Math.hypot(e.clientX - drag.start.x, e.clientY - drag.start.y) < DRAG_SLOP) return;
		const picture = (e.currentTarget as HTMLElement).closest('[data-slot="camera-picture"]');
		if (!picture) return;
		const point = { x: e.clientX - drag.hold.x, y: e.clientY - drag.hold.y };
		setDrag({ ...drag, moved: true, spot: keepOnPicture(spotAt(point, picture.getBoundingClientRect())) });
	};
	const endDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
		if (drag?.pointer !== e.pointerId) return;
		if (drag.moved) {
			dragged.current = true;
			onMove(widget, drag.spot);
		}
		setDrag(null);
	};
	const moveByKey = (e: React.KeyboardEvent<HTMLButtonElement>) => {
		const step = editing ? ARROWS[e.key] : undefined;
		if (!step) return;
		e.preventDefault();
		dragged.current = false;
		onMove(widget, keepOnPicture({ x: widget.x + step.x, y: widget.y + step.y }));
	};

	const Icon = view.missing
		? CircleHelp
		: door
			? doorIcon(widget.entity_id, entity?.attributes.device_class, door)
			: widgetIcon(widget.entity_id, kind, undefined);
	const spinning = running || (!!door?.moving && door.action !== 'stop');
	const toggles = !editing && (kind === 'light' || kind === 'switch');
	const label = editing
		? `Edit ${name}`
		: kind === 'camera'
			? `Show ${name}`
			: kind === 'scene'
				? `Run ${name}`
				: door
					? asking
						? `Tap again to ${asking} ${name}`
						: [`${name}: ${door.state}`, door.action && ACTION_WORDS[door.action]].filter(Boolean).join('. ')
					: `${name} ${on.value ? 'on' : 'off'}`;
	const tone = asking ? 'warning' : (door?.tone ?? (on.value ? 'on' : 'off'));
	// A lock's or cover's state in words: color alone doesn't say it
	const caption = asking ? `${ACTION_WORDS[asking]}? Tap again` : view.missing ? 'Missing' : name;
	// Where there's no room for it, the caption comes up over what's around it: to ask, or while held or focused
	const { side = 'below', shift = 0 } = place.caption ?? {};
	return (
		<button
			type="button"
			data-slot="camera-widget"
			// Over video, so always dark, but for what's on
			className={cn(
				'group/widget pointer-events-auto absolute flex size-11 touch:size-12 items-center justify-center rounded-full border border-white/30 shadow-md outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring disabled:opacity-50',
				!place.caption && 'hover:z-10 focus-visible:z-10 active:z-10',
				asking && 'z-10',
				TONES[tone],
				large && 'size-14 touch:size-14',
				editing && 'cursor-grab touch-none border-2 border-info border-dashed',
				drag?.moved && 'z-10 cursor-grabbing',
			)}
			style={{
				left: `${x * 100}%`,
				top: `${y * 100}%`,
				transform: `translate(-50%, -50%) scale(${1 / scale})`,
			}}
			disabled={!editing && !view.available}
			aria-label={label}
			aria-pressed={toggles ? on.value : undefined}
			aria-busy={spinning || undefined}
			title={label}
			onClick={act}
			onPointerDown={startDrag}
			onPointerMove={moveDrag}
			onPointerUp={endDrag}
			onPointerCancel={() => setDrag(null)}
			onKeyDown={moveByKey}
		>
			{spinning ? (
				<Loader2 className="size-5 animate-spin motion-reduce:animate-none" />
			) : (
				<Icon className={large ? 'size-6' : 'size-5'} />
			)}
			<span
				aria-live={door ? 'polite' : undefined}
				className={cn(
					'pointer-events-none absolute flex w-max max-w-32 flex-col rounded-sm bg-black/60 px-1.5 py-0.5 text-center text-white text-xs',
					side === 'above' ? 'bottom-full mb-1' : 'top-full mt-1',
					!place.caption && 'bg-black/80',
					!place.caption &&
						!asking &&
						'opacity-0 group-hover/widget:opacity-100 group-focus-visible/widget:opacity-100 group-active/widget:opacity-100',
				)}
				style={{ left: `calc(50% + ${shift}px)`, transform: 'translateX(-50%)' }}
			>
				<span className="truncate">{caption}</span>
				{door && !asking && !view.missing && <span className="truncate opacity-80">{door.state}</span>}
			</span>
		</button>
	);
};
