/**
 * The widgets on a camera's picture (a light, a switch, a scene or another camera each) and what an
 * administrator places them with: the picker, and a widget's name and removal.
 *
 * @module
 */

import { Cctv, Check, CircleHelp, Lightbulb, Loader2, Power, Search, Sparkles, Trash2 } from 'lucide-react';
import type React from 'preact/compat';
import { useId, useRef, useState } from 'preact/compat';
import { useEntity, useHassApi, useHassSelector } from '../../context/HassContext';
import { useBusy } from '../../hooks/useBusy';
import { useOptimistic } from '../../hooks/useOptimistic';
import {
	type CameraWidget,
	findChoices,
	keepOnPicture,
	MAX_WIDGET_NAME,
	type Spot,
	spotAt,
	WIDGET_KINDS,
	type WidgetChoice,
	type WidgetKind,
	widgetChoices,
	widgetView,
} from '../../lib/camera-widgets';
import type { CameraDevice } from '../../lib/cameras';
import { cn } from '../../lib/utils';
import {
	Button,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	EmptyState,
	Input,
	Tabs,
	TabsList,
	TabsTrigger,
} from '../ui';

const KIND_ICONS: Record<WidgetKind, React.FC<{ className?: string }>> = {
	light: Lightbulb,
	switch: Power,
	scene: Sparkles,
	camera: Cctv,
};
const KIND_NAMES: Record<WidgetKind, string> = {
	light: 'Lights',
	switch: 'Switches',
	scene: 'Scenes',
	camera: 'Cameras',
};

const isStatefulScene = (entityId: string) => entityId.endsWith('_stateful_scene');

/** A widget's icon: its kind's (a Stateful Scenes switch shows as the scene it is). */
const widgetIcon = (entityId: string, kind: WidgetKind) =>
	KIND_ICONS[kind === 'switch' && isStatefulScene(entityId) ? 'scene' : kind];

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

/** A camera's widgets, each at its place; put it over the picture, filling it. */
export const CameraWidgetLayer: React.FC<WidgetLayerProps & { widgets: CameraWidget[] }> = ({ widgets, ...shared }) => (
	<>
		{widgets.map((widget) => (
			<CameraWidgetButton key={widget.id} widget={widget} {...shared} />
		))}
	</>
);

/** A drag under way: where it began, where on the widget it was held, and whether it's moved yet. */
interface Drag {
	pointer: number;
	start: { x: number; y: number };
	hold: { x: number; y: number };
	moved: boolean;
	spot: Spot;
}

const CameraWidgetButton: React.FC<WidgetLayerProps & { widget: CameraWidget }> = ({
	widget,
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
		on.set(!on.value);
		callService(kind, on.value ? 'turn_off' : 'turn_on', { entity_id: widget.entity_id });
	};

	const { x, y } = drag?.spot ?? widget;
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
			spot: { x: widget.x, y: widget.y },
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

	const Icon = view.missing ? CircleHelp : widgetIcon(widget.entity_id, kind);
	const toggles = !editing && (kind === 'light' || kind === 'switch');
	const label = editing
		? `Edit ${name}`
		: kind === 'camera'
			? `Show ${name}`
			: kind === 'scene'
				? `Run ${name}`
				: `${name} ${on.value ? 'on' : 'off'}`;
	return (
		<button
			type="button"
			data-slot="camera-widget"
			// Over video, so always dark, but for what's on
			className={cn(
				'pointer-events-auto absolute flex size-11 touch:size-12 items-center justify-center rounded-full border border-white/30 shadow-md outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring disabled:opacity-50',
				on.value ? 'bg-primary text-primary-foreground' : 'bg-black/60 text-white hover:bg-black/80',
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
			aria-busy={running || undefined}
			title={label}
			onClick={act}
			onPointerDown={startDrag}
			onPointerMove={moveDrag}
			onPointerUp={endDrag}
			onPointerCancel={() => setDrag(null)}
			onKeyDown={moveByKey}
		>
			{running ? (
				<Loader2 className="size-5 animate-spin motion-reduce:animate-none" />
			) : (
				<Icon className={large ? 'size-6' : 'size-5'} />
			)}
			<span className="pointer-events-none absolute top-full mt-1 max-w-28 truncate rounded-sm bg-black/60 px-1.5 py-0.5 text-white text-xs">
				{view.missing ? 'Missing' : name}
			</span>
		</button>
	);
};

/** Pick what a new widget is for: the house's lights, switches, scenes and other cameras. */
export const AddWidgetDialog: React.FC<{
	open: boolean;
	/** The view it goes on (`cameraViewKey`), which it can't switch to. */
	view: string;
	cameras: CameraDevice[];
	onPick: (entityId: string) => void;
	onClose: () => void;
}> = ({ open, view, cameras, onPick, onClose }) => (
	<Dialog open={open} onOpenChange={(value) => !value && onClose()}>
		<DialogContent size="detail">
			<DialogHeader>
				<DialogTitle>Add Widget</DialogTitle>
				<DialogDescription>Pick what it's for, then drag it into place</DialogDescription>
			</DialogHeader>
			{open && <WidgetPicker view={view} cameras={cameras} onPick={onPick} />}
		</DialogContent>
	</Dialog>
);

const WidgetPicker: React.FC<{ view: string; cameras: CameraDevice[]; onPick: (entityId: string) => void }> = ({
	view,
	cameras,
	onPick,
}) => {
	const [kind, setKind] = useState<WidgetKind>('light');
	const [typed, setTyped] = useState('');
	// Read as it opens: the names and rooms, not the states
	const choices = useHassSelector((hass) => (hass ? widgetChoices(hass, cameras, view) : []), { watch: [] });
	const found = findChoices(choices, kind, typed);
	return (
		<div className="flex min-w-0 flex-col gap-3">
			<Tabs value={kind} onValueChange={(value) => setKind(value as WidgetKind)}>
				<TabsList className="w-full">
					{WIDGET_KINDS.map((value) => (
						<TabsTrigger key={value} value={value}>
							{KIND_NAMES[value]}
						</TabsTrigger>
					))}
				</TabsList>
			</Tabs>
			<div className="relative">
				<Search className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted-foreground" />
				<Input
					type="search"
					value={typed}
					onInput={(e) => setTyped((e.target as HTMLInputElement).value)}
					placeholder="Find by name or room"
					aria-label="Find by name or room"
					className="h-12 pl-10 text-base md:text-base"
				/>
			</div>
			{/* As tall with one match as with many, so the dialog doesn't jump while typing */}
			<ul
				className="-mx-2 flex h-[calc(var(--panel-height)*0.45)] flex-col overflow-y-auto"
				aria-label={KIND_NAMES[kind]}
			>
				{found.map((choice) => (
					<li key={choice.entityId}>
						<ChoiceRow choice={choice} onPick={onPick} />
					</li>
				))}
				{found.length === 0 && (
					<li>
						<EmptyState icon={<Search className="size-10" />}>
							{typed.trim() ? `Nothing called “${typed.trim()}”` : `No ${KIND_NAMES[kind].toLowerCase()} to add`}
						</EmptyState>
					</li>
				)}
			</ul>
		</div>
	);
};

const ChoiceRow: React.FC<{ choice: WidgetChoice; onPick: (entityId: string) => void }> = ({ choice, onPick }) => {
	const Icon = widgetIcon(choice.entityId, choice.kind);
	return (
		<button
			type="button"
			onClick={() => onPick(choice.entityId)}
			className="flex min-h-12 touch:min-h-14 w-full items-center gap-3 rounded-control px-2 text-left outline-none hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-ring/50"
		>
			<Icon className="size-5 shrink-0 text-muted-foreground" />
			<span className="flex min-w-0 flex-1 flex-col">
				<span className="truncate font-medium text-body">{choice.name}</span>
				{choice.area && <span className="truncate text-caption text-muted-foreground">{choice.area}</span>}
			</span>
		</button>
	);
};

/** A placed widget's own name, and taking it off the picture. */
export const EditWidgetDialog: React.FC<{
	/** The widget being edited (null: closed). */
	widget: CameraWidget | null;
	cameras: CameraDevice[];
	/** Its new name; undefined goes back to the entity's. */
	onRename: (widget: CameraWidget, name: string | undefined) => void;
	onRemove: (widget: CameraWidget) => void;
	onClose: () => void;
}> = ({ widget, cameras, onRename, onRemove, onClose }) => (
	<Dialog open={!!widget} onOpenChange={(open) => !open && onClose()}>
		<DialogContent size="detail">
			{widget && (
				<EditWidgetFields key={widget.id} widget={widget} cameras={cameras} onRename={onRename} onRemove={onRemove} />
			)}
		</DialogContent>
	</Dialog>
);

const EditWidgetFields: React.FC<{
	widget: CameraWidget;
	cameras: CameraDevice[];
	onRename: (widget: CameraWidget, name: string | undefined) => void;
	onRemove: (widget: CameraWidget) => void;
}> = ({ widget, cameras, onRename, onRemove }) => {
	const [name, setName] = useState(widget.name ?? '');
	const entity = useEntity(widget.entity_id);
	const { name: ownName, missing } = widgetView({ entity_id: widget.entity_id }, entity, cameras);
	const id = useId();
	return (
		<form
			className="contents"
			onSubmit={(e: Event) => {
				e.preventDefault();
				onRename(widget, name.trim() || undefined);
			}}
		>
			<DialogHeader>
				<DialogTitle>Edit Widget</DialogTitle>
				<DialogDescription>
					{missing ? `${widget.entity_id} isn't in Home Assistant any more` : ownName}
				</DialogDescription>
			</DialogHeader>
			<div className="flex flex-col gap-2">
				<label htmlFor={`${id}-name`} className="font-medium text-sm">
					Name
				</label>
				<Input
					id={`${id}-name`}
					value={name}
					onInput={(e) => setName((e.target as HTMLInputElement).value)}
					placeholder={ownName}
					maxLength={MAX_WIDGET_NAME}
					enterKeyHint="done"
					className="h-12 text-base md:text-base"
				/>
			</div>
			<DialogFooter>
				<Button type="button" variant="outline" size="xl" onClick={() => onRemove(widget)} className="sm:mr-auto">
					<Trash2 />
					Remove
				</Button>
				<Button type="submit" size="xl">
					<Check />
					Save
				</Button>
			</DialogFooter>
		</form>
	);
};
