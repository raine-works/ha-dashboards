/**
 * The widgets on a camera's picture (a light, a switch, a lock, a cover, a scene or another camera each):
 * a small icon where an administrator put it, or a named button in the row under the picture. An icon
 * says nothing in words but a lock or cover that isn't shut; holding one shows its name, and never
 * switches it.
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
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/compat';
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
import { LOCK_FAULTS_ENTITY, lockFaultEntity, lockFaultsIn } from '../../lib/security';
import { cn } from '../../lib/utils';
import { coverDoorView, type DoorAction, type DoorView, isShading, lockDoorView } from '../../lib/widget-doors';
import { type Box, type LayoutWidget, layoutWidgets, type WidgetPlace } from '../../lib/widget-layout';
import { type Zoom, zoomedBox, zoomedSpot } from '../../lib/zoom';
import type { HomeAssistant } from '../../types/homeassistant';
import { IconCurtains } from '../Icons';
import { ChipRow } from '../ui';
import { useDoorWidget } from './useDoorWidget';
import { ZOOM_EASE } from './usePinchZoom';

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
	off: 'bg-black/60 text-white',
};

/** A scene that's done at once still shows it ran for this long. */
const SCENE_MIN_BUSY_MS = 600;
/** How far an arrow key moves a widget, as a fraction of the picture. */
const KEY_STEP = 0.02;
/** How long a press is held to show a widget's name; lifting then isn't a tap. */
const HOLD_MS = 350;
/** How long the name stays once let go, since the finger was in the way. */
const HOLD_LINGER_MS = 1200;
/** How far a finger moves before it drags a widget rather than taps it, in pixels. */
const DRAG_SLOP = 6;

const ARROWS: Record<string, Spot> = {
	ArrowLeft: { x: -KEY_STEP, y: 0 },
	ArrowRight: { x: KEY_STEP, y: 0 },
	ArrowUp: { x: 0, y: -KEY_STEP },
	ArrowDown: { x: 0, y: KEY_STEP },
};

/** Whether a lock or cover says its state: open, unlocked, jammed, on its way or offline, not shut as it should be. */
const isLoud = (door: DoorView) => !!door.tone || door.moving || !door.action;

/** A lock or cover as Home Assistant has it (its widget also knows what was just asked of it); null for the rest. */
function doorIn(hass: HomeAssistant | null, entityId: string): DoorView | null {
	const entity = hass?.states[entityId];
	if (entityId.startsWith('cover.')) return coverDoorView(entity);
	if (!hass || !entityId.startsWith('lock.')) return null;
	return lockDoorView(entity, undefined, lockFaultsIn(hass.states, [entityId]).has(entityId));
}

/** What every widget on a picture shares. */
interface WidgetLayerProps {
	cameras: CameraDevice[];
	/** The picture's zoom: widgets move with it and keep their own size. */
	zoom: Zoom;
	/** The zoom's last change eases, and so do they. */
	smooth: boolean;
	/** Full screen: bigger, for a screen held away. */
	large: boolean;
	/** An administrator is placing them: a drag moves one, a tap opens it, and nothing is switched. */
	editing: boolean;
	onOpenCamera: (entityId: string) => void;
	onMove: (widget: CameraWidget, spot: Spot) => void;
	onEdit: (widget: CameraWidget) => void;
}

/**
 * What a finger can tap and the icon drawn in its middle: on a phone or desktop, on a wall panel, full
 * screen (`size-11` and `size-7`, `size-12` and `size-8`, `size-14` and `size-10`).
 */
const SIZES = {
	default: { button: 44, mark: 28 },
	touch: { button: 48, mark: 32 },
	large: { button: 56, mark: 40 },
};

/** The picture as the widgets are laid out on it: its size, the room under it, its buttons' sizes and what's over it. */
interface Measured {
	width: number;
	height: number;
	below: number;
	button: number;
	mark: number;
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
	const { cameras, zoom, large, editing } = shared;
	const [layer, setLayer] = useState<HTMLDivElement | null>(null);
	const [measured, setMeasured] = useState<Measured | null>(null);
	const zoomed = zoom.scale > 1;

	const shown = useHassSelector(
		(hass) =>
			widgets.flatMap((widget): LayoutWidget[] => {
				const { id, entity_id, x, y } = widget;
				const view = widgetView(widget, hass?.states[entity_id], cameras);
				if (view.missing && !editing) return [];
				const name = view.missing ? 'Missing' : view.name;
				const door = view.missing ? null : doorIn(hass, entity_id);
				const loud = !!door && isLoud(door);
				return [
					{
						id,
						x,
						y,
						caption: editing ? [name] : loud ? [door.state] : [],
						// A lock or cover asks for its second tap here too
						peek: door ? [name, 'Unlock? Tap again'] : [name],
					},
				];
			}),
		{
			watch: (id) =>
				id === LOCK_FAULTS_ENTITY ||
				widgets.some((widget) => widget.entity_id === id || lockFaultEntity(widget.entity_id) === id),
		},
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
				...(large ? SIZES.large : layer.closest('[data-touch]') ? SIZES.touch : SIZES.default),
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

	const places = measured ? layoutWidgets(shown, { ...measured, scale: zoom.scale }) : {};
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

/** What a widget is and does, wherever it's drawn: over the picture or in the row under it. */
function useWidget(
	widget: CameraWidget,
	{ cameras, editing, onOpenCamera, onEdit }: Pick<WidgetLayerProps, 'cameras' | 'editing' | 'onOpenCamera' | 'onEdit'>,
) {
	const { callService } = useHassApi();
	const entity = useEntity(widget.entity_id);
	const view = widgetView(widget, entity, cameras);
	const on = useOptimistic(view.on);
	const scene = useBusy();
	const { view: door, asking, tap } = useDoorWidget(widget.entity_id, entity, view.name);

	const { kind, name } = view;
	const running = scene.isBusy('run');
	const act = () => {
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

	const Icon = view.missing
		? CircleHelp
		: door
			? doorIcon(widget.entity_id, entity?.attributes.device_class, door)
			: widgetIcon(widget.entity_id, kind, undefined);
	const spinning = running || (!!door?.moving && door.action !== 'stop');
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
	const tone: keyof typeof TONES = asking ? 'warning' : (door?.tone ?? (on.value ? 'on' : 'off'));
	const toggles = !editing && (kind === 'light' || kind === 'switch');
	return {
		Icon,
		spinning,
		tone,
		asking,
		/** Its name, or what a second tap would do. */
		title: asking ? `${ACTION_WORDS[asking]}? Tap again` : view.missing ? 'Missing' : name,
		// Color alone doesn't say it
		/** A lock's or cover's state in words; `loud` when it isn't shut as it should be. */
		state: door && !asking && !editing && !view.missing ? door.state : undefined,
		loud: !!door && isLoud(door),
		/** Nothing to show: its entity is gone, and only an administrator placing them can remove it. */
		hidden: view.missing && !editing,
		/** What every way of drawing it puts on its button. */
		button: {
			type: 'button',
			'data-slot': 'camera-widget',
			disabled: !editing && !view.available,
			'aria-label': label,
			'aria-pressed': toggles ? on.value : undefined,
			'aria-busy': spinning || undefined,
			title: label,
		} as const,
		act,
	};
}

/**
 * The widgets kept under the picture, named, in a row that scrolls sideways. Renders nothing visible
 * when this house has none of what they're for.
 */
export const CameraWidgetRow: React.FC<
	Pick<WidgetLayerProps, 'cameras' | 'editing' | 'onOpenCamera' | 'onEdit'> & { widgets: CameraWidget[] }
> = ({ widgets, ...shared }) => (
	<ChipRow role="group" aria-label="Widgets under the picture" className="shrink-0 empty:hidden">
		{widgets.map((widget) => (
			<CameraWidgetChip key={widget.id} widget={widget} {...shared} />
		))}
	</ChipRow>
);

const CameraWidgetChip: React.FC<
	Pick<WidgetLayerProps, 'cameras' | 'editing' | 'onOpenCamera' | 'onEdit'> & { widget: CameraWidget }
> = ({ widget, ...shared }) => {
	const { Icon, spinning, tone, title, state, hidden, button, act } = useWidget(widget, shared);
	if (hidden) return null;
	return (
		<button
			{...button}
			onClick={act}
			className={cn(
				'flex h-11 touch:h-12 max-w-64 items-center gap-2 rounded-full border border-transparent px-4 font-medium text-sm outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50',
				tone === 'off' ? 'bg-secondary text-secondary-foreground hover:bg-secondary/80' : TONES[tone],
				shared.editing && 'border-info border-dashed',
			)}
		>
			{spinning ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" /> : <Icon className="size-4" />}
			<span className="truncate" aria-live={state ? 'polite' : undefined}>
				{state ? `${title} · ${state}` : title}
			</span>
		</button>
	);
};

const CameraWidgetButton: React.FC<WidgetLayerProps & { widget: CameraWidget; place: WidgetPlace }> = ({
	widget,
	place,
	cameras,
	zoom,
	smooth,
	large,
	editing,
	onOpenCamera,
	onMove,
	onEdit,
}) => {
	const { Icon, spinning, tone, asking, title, state, loud, hidden, button, act } = useWidget(widget, {
		cameras,
		editing,
		onOpenCamera,
		onEdit,
	});
	const [drag, setDrag] = useState<Drag | null>(null);
	const [held, setHeld] = useState(false);
	const holding = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	// The click the browser sends as a drag's or a hold's finger lifts, which isn't a tap
	const notATap = useRef(false);
	useEffect(() => () => clearTimeout(holding.current), []);
	if (hidden) return null;

	const { x, y } = drag?.spot ?? place;
	const startHold = () => {
		clearTimeout(holding.current);
		setHeld(false);
		holding.current = setTimeout(() => {
			notATap.current = true;
			setHeld(true);
		}, HOLD_MS);
	};
	const endHold = () => {
		clearTimeout(holding.current);
		if (held) holding.current = setTimeout(() => setHeld(false), HOLD_LINGER_MS);
	};
	const press = (e: React.PointerEvent<HTMLButtonElement>) => {
		if (drag || e.button !== 0) return;
		notATap.current = false;
		if (!editing) return startHold();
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
		setDrag({
			...drag,
			moved: true,
			spot: keepOnPicture(spotAt(point, zoomedBox(picture.getBoundingClientRect(), zoom))),
		});
	};
	const lift = (e: React.PointerEvent<HTMLButtonElement>) => {
		endHold();
		if (drag?.pointer !== e.pointerId) return;
		if (drag.moved) {
			notATap.current = true;
			onMove(widget, drag.spot);
		}
		setDrag(null);
	};
	const moveByKey = (e: React.KeyboardEvent<HTMLButtonElement>) => {
		notATap.current = false;
		const step = editing ? ARROWS[e.key] : undefined;
		if (!step) return;
		e.preventDefault();
		onMove(widget, keepOnPicture({ x: widget.x + step.x, y: widget.y + step.y }));
	};

	const stays = !!asking || (!!place.caption && (editing || loud));
	const { side, shift } = (!asking && place.caption) || place.peek;
	return (
		<button
			{...button}
			data-held={held || undefined}
			className={cn(
				'group/widget pointer-events-auto absolute flex size-11 touch:size-12 select-none items-center justify-center rounded-full outline-none [-webkit-touch-callout:none] hover:z-10 focus-visible:z-10 focus-visible:ring-[3px] focus-visible:ring-ring disabled:opacity-50 data-held:z-10',
				asking && 'z-10',
				large && 'size-14 touch:size-14',
				editing && 'cursor-grab touch-none',
				drag?.moved && 'z-10 cursor-grabbing',
			)}
			style={{
				...zoomedSpot({ x, y }, zoom),
				transform: 'translate(-50%, -50%)',
				transition: smooth && !drag ? `left ${ZOOM_EASE}, top ${ZOOM_EASE}` : undefined,
			}}
			onClick={() => {
				if (notATap.current) notATap.current = false;
				else act();
			}}
			onPointerDown={press}
			onPointerMove={moveDrag}
			onPointerUp={lift}
			onPointerLeave={endHold}
			// A long press shows the name, not the browser's menu
			onContextMenu={(e) => e.preventDefault()}
			onPointerCancel={() => {
				endHold();
				setDrag(null);
			}}
			onKeyDown={moveByKey}
		>
			{/* Over video, so always dark, but for what's on */}
			<span
				className={cn(
					'flex size-7 touch:size-8 items-center justify-center rounded-full shadow-md transition-colors',
					TONES[tone],
					large && 'size-10 touch:size-10',
					editing && 'border-2 border-info border-dashed',
				)}
			>
				{spinning ? (
					<Loader2 className={cn('size-4 animate-spin motion-reduce:animate-none', large && 'size-5')} />
				) : (
					<Icon className={large ? 'size-5' : 'size-4'} />
				)}
			</span>
			<span
				aria-live={state ? 'polite' : undefined}
				className={cn(
					'pointer-events-none absolute flex w-max max-w-32 flex-col rounded-sm bg-black/70 px-1.5 py-0.5 text-center text-white text-xs',
					side === 'above' ? 'bottom-full' : 'top-full',
					// By the icon, which is smaller than its button
					stays && !asking && (side === 'above' ? '-mb-1' : '-mt-1'),
					!stays &&
						'opacity-0 group-hover/widget:opacity-100 group-focus-visible/widget:opacity-100 group-data-held/widget:opacity-100',
				)}
				style={{ left: `calc(50% + ${shift}px)`, transform: 'translateX(-50%)' }}
			>
				<span
					className={cn(
						'truncate',
						state &&
							stays &&
							'hidden group-hover/widget:inline group-focus-visible/widget:inline group-data-held/widget:inline',
					)}
				>
					{title}
				</span>
				{state && <span className="truncate">{state}</span>}
			</span>
		</button>
	);
};
