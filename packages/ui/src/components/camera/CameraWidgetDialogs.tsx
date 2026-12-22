/**
 * What an administrator places a camera's widgets with: the picker, and a widget's name and removal.
 * Loaded the first time someone edits them (`CameraModal.tsx`).
 *
 * @module
 */

import { Check, Search, Trash2 } from 'lucide-react';
import type React from 'preact/compat';
import { useId, useState } from 'preact/compat';
import { useEntity, useHassApi, useHassSelector } from '../../context/HassContext';
import {
	type CameraWidget,
	findChoices,
	MAX_WIDGET_NAME,
	WIDGET_KINDS,
	type WidgetChoice,
	type WidgetKind,
	widgetChoices,
	widgetView,
} from '../../lib/camera-widgets';
import type { CameraDevice } from '../../lib/cameras';
import {
	Button,
	ChipRow,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	EmptyState,
	Input,
} from '../ui';
import { widgetIcon } from './CameraWidgets';

const KIND_NAMES: Record<WidgetKind, string> = {
	light: 'Lights',
	switch: 'Switches',
	lock: 'Locks',
	cover: 'Covers',
	scene: 'Scenes',
	camera: 'Cameras',
};

/** Pick what a new widget is for: the house's lights, switches, locks, covers, scenes and other cameras. */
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
				<DialogDescription>
					Pick what it's for, then drag it into place. Scenes start under the picture
				</DialogDescription>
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
			<ChipRow role="radiogroup" aria-label="Kind of widget" className="shrink-0">
				{WIDGET_KINDS.map((value) => (
					<Button
						key={value}
						type="button"
						role="radio"
						aria-checked={value === kind}
						variant={value === kind ? 'default' : 'outline'}
						size="sm"
						onClick={() => setKind(value)}
					>
						{KIND_NAMES[value]}
					</Button>
				))}
			</ChipRow>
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
	const { getHass } = useHassApi();
	const Icon = widgetIcon(choice.entityId, choice.kind, getHass()?.states[choice.entityId]?.attributes.device_class);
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

/** A placed widget's own name, whether it's on the picture or under it, and removing it. */
export const EditWidgetDialog: React.FC<{
	/** The widget being edited (null: closed). */
	widget: CameraWidget | null;
	cameras: CameraDevice[];
	/** Its new name (undefined goes back to the entity's) and whether it's under the picture. */
	onSave: (widget: CameraWidget, change: Pick<CameraWidget, 'name' | 'under'>) => void;
	onRemove: (widget: CameraWidget) => void;
	onClose: () => void;
}> = ({ widget, cameras, onSave, onRemove, onClose }) => (
	<Dialog open={!!widget} onOpenChange={(open) => !open && onClose()}>
		<DialogContent size="detail">
			{widget && (
				<EditWidgetFields key={widget.id} widget={widget} cameras={cameras} onSave={onSave} onRemove={onRemove} />
			)}
		</DialogContent>
	</Dialog>
);

const EditWidgetFields: React.FC<{
	widget: CameraWidget;
	cameras: CameraDevice[];
	onSave: (widget: CameraWidget, change: Pick<CameraWidget, 'name' | 'under'>) => void;
	onRemove: (widget: CameraWidget) => void;
}> = ({ widget, cameras, onSave, onRemove }) => {
	const [name, setName] = useState(widget.name ?? '');
	const [under, setUnder] = useState(!!widget.under);
	const entity = useEntity(widget.entity_id);
	const { name: ownName, missing } = widgetView({ entity_id: widget.entity_id }, entity, cameras);
	const id = useId();
	return (
		<form
			className="contents"
			onSubmit={(e: Event) => {
				e.preventDefault();
				onSave(widget, { name: name.trim() || undefined, under: under || undefined });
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
			<div className="flex flex-col gap-2">
				<span id={`${id}-place`} className="font-medium text-sm">
					Place
				</span>
				<div role="radiogroup" aria-labelledby={`${id}-place`} className="flex gap-2">
					{[false, true].map((value) => (
						<Button
							key={String(value)}
							type="button"
							role="radio"
							aria-checked={value === under}
							variant={value === under ? 'default' : 'outline'}
							size="xl"
							onClick={() => setUnder(value)}
							className="flex-1"
						>
							{value ? 'Under it' : 'On the picture'}
						</Button>
					))}
				</div>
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
