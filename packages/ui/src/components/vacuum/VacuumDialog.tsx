/**
 * A robot vacuum's dialog: what it's doing (its problem first), its battery, Start / Pause, Stop,
 * Dock and Locate, its clean mode, and the rooms to clean. With several vacuums, a chip each picks
 * the one shown.
 *
 * @module
 */

import { BatteryMedium, House, MapPin, Pause, Play, Square, TriangleAlert } from 'lucide-react';
import type React from 'preact/compat';
import { useState } from 'preact/compat';
import { useEntity, useHassApi } from '../../context/HassContext';
import { useBusy } from '../../hooks/useBusy';
import { useOptimistic } from '../../hooks/useOptimistic';
import { formatTime } from '../../lib/time';
import { cn } from '../../lib/utils';
import { VACUUM_FEATURE, type VacuumStatus, vacuumSupports } from '../../lib/vacuums';
import { IconRobotVacuum } from '../Icons';
import {
	Alert,
	AlertDescription,
	AlertTitle,
	Button,
	ChipRow,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	IconTile,
	type IconTone,
} from '../ui';
import { useVacuumRooms, type VacuumState } from './useVacuums';

/** Each status's icon tile: at work blue, a problem amber, charging green, at rest muted. */
const VACUUM_TONES: Record<VacuumStatus, IconTone> = {
	cleaning: 'info',
	returning: 'info',
	paused: 'off',
	docked: 'off',
	charging: 'success',
	idle: 'off',
	error: 'warning',
	unavailable: 'off',
};

const HEADING = 'font-semibold text-muted-foreground text-xs uppercase tracking-wide';

/** The controls and picks for one vacuum. */
const VacuumControls: React.FC<{ state: VacuumState; rooms: { id: string; name: string }[] }> = ({ state, rooms }) => {
	const { callService, waitFor } = useHassApi();
	const busy = useBusy();
	const { vacuum, view } = state;
	const entityId = vacuum.entityId;
	const entity = useEntity(entityId);
	const supports = (feature: number) => vacuumSupports(entity, feature);
	const mode = useOptimistic(view.mode);
	const [picked, setPicked] = useState<string[]>([]);

	// Busy until the vacuum reports what was asked (or 10s), never only until Home Assistant answers
	const act = (key: string, service: string, until: readonly string[], data: Record<string, unknown> = {}) =>
		busy.run(key, async () => {
			if ((await callService('vacuum', service, { entity_id: entityId, ...data })) === undefined) return false;
			if (until.length > 0) await waitFor((hass) => until.includes(hass.states[entityId]?.state ?? ''));
			return true;
		});

	// Its Identify button when it has one (see `Vacuum.identifyButton`), busy until the press is recorded
	const identify = vacuum.identifyButton;
	const identifyState = useEntity(identify ?? '');
	const locate = () =>
		identify
			? busy.run('locate', async () => {
					const before = identifyState?.state;
					if ((await callService('button', 'press', { entity_id: identify })) === undefined) return false;
					await waitFor((hass) => hass.states[identify]?.state !== before);
					return true;
				})
			: act('locate', 'locate', []);

	const setMode = (value: string) => {
		mode.set(value);
		if (view.modeKind === 'select' && vacuum.modeSelect)
			callService('select', 'select_option', { entity_id: vacuum.modeSelect, option: value });
		else callService('vacuum', 'set_fan_speed', { entity_id: entityId, fan_speed: value });
	};
	const togglePick = (id: string) =>
		setPicked((list) => (list.includes(id) ? list.filter((p) => p !== id) : [...list, id]));
	const cleanRooms = () =>
		act('rooms', 'clean_area', ['cleaning'], { cleaning_area_id: picked }).then((done) => {
			if (done) setPicked([]);
		});

	const moving = view.status === 'cleaning' || view.status === 'returning';
	const offline = view.status === 'unavailable';
	const roomsSupported = supports(VACUUM_FEATURE.CLEAN_AREA);

	return (
		<div className="flex flex-col gap-5">
			{view.problem && (
				<Alert variant="warning">
					<TriangleAlert />
					<AlertTitle>{view.problem}</AlertTitle>
					{view.since && <AlertDescription>Since {formatTime(new Date(view.since))}</AlertDescription>}
				</Alert>
			)}

			{/* One slot for Start and Pause, so the row never shifts as it starts and stops */}
			{/* Locate (a beep) is an icon at the row's end, so the three that move it share the width */}
			{/* A phone hasn't room for all four at full padding: tighter there, and Locate wraps on the narrowest */}
			<div className="flex flex-wrap gap-2 *:flex-1 *:data-[size=icon-xl]:flex-none max-sm:*:data-[size=xl]:px-3">
				{(supports(VACUUM_FEATURE.START) || supports(VACUUM_FEATURE.PAUSE)) &&
					(moving && supports(VACUUM_FEATURE.PAUSE) ? (
						<Button
							size="xl"
							onClick={() => act('go', 'pause', ['paused', 'idle', 'docked'])}
							loading={busy.isBusy('go')}
							disabled={!view.can.pause}
						>
							<Pause />
							Pause
						</Button>
					) : (
						<Button
							size="xl"
							onClick={() => act('go', 'start', ['cleaning'])}
							loading={busy.isBusy('go')}
							disabled={!view.can.start}
						>
							<Play />
							{view.status === 'paused' ? 'Resume' : 'Start'}
						</Button>
					))}
				{supports(VACUUM_FEATURE.STOP) && (
					<Button
						variant="outline"
						size="xl"
						onClick={() => act('stop', 'stop', ['idle', 'docked', 'paused'])}
						loading={busy.isBusy('stop')}
						disabled={!view.can.stop}
					>
						<Square />
						Stop
					</Button>
				)}
				{supports(VACUUM_FEATURE.RETURN_HOME) && (
					<Button
						variant="outline"
						size="xl"
						onClick={() => act('dock', 'return_to_base', ['returning', 'docked'])}
						loading={busy.isBusy('dock')}
						disabled={!view.can.dock}
					>
						<House />
						Dock
					</Button>
				)}
				{(identify || supports(VACUUM_FEATURE.LOCATE)) && (
					<Button
						variant="outline"
						size="icon-xl"
						onClick={locate}
						loading={busy.isBusy('locate')}
						disabled={!view.can.locate}
						aria-label="Locate: it beeps where it is"
						title="Locate"
					>
						<MapPin />
					</Button>
				)}
			</div>

			{view.modes.length > 0 && (
				<section className="flex flex-col gap-2">
					<h3 className={HEADING}>{view.modeKind === 'fan_speed' ? 'Suction' : 'Mode'}</h3>
					<div className="flex flex-wrap gap-2">
						{view.modes.map((option) => (
							<Button
								key={option}
								variant={mode.value === option ? 'default' : 'outline'}
								size="lg"
								onClick={() => setMode(option)}
								disabled={offline}
								aria-pressed={mode.value === option}
							>
								{option}
							</Button>
						))}
					</div>
				</section>
			)}

			{roomsSupported && (
				<section className="flex flex-col gap-2">
					<h3 className={HEADING}>Rooms</h3>
					{rooms.length > 0 ? (
						<>
							<div className="flex flex-wrap gap-2">
								{rooms.map((room) => (
									<Button
										key={room.id}
										variant={picked.includes(room.id) ? 'default' : 'outline'}
										size="lg"
										onClick={() => togglePick(room.id)}
										disabled={offline}
										aria-pressed={picked.includes(room.id)}
									>
										{room.name}
									</Button>
								))}
							</div>
							<Button
								size="xl"
								onClick={cleanRooms}
								loading={busy.isBusy('rooms')}
								disabled={picked.length === 0 || !view.can.rooms}
							>
								<Play />
								{picked.length === 0
									? 'Pick rooms to clean'
									: `Clean ${picked.length === 1 ? (rooms.find((r) => r.id === picked[0])?.name ?? '1 room') : `${picked.length} rooms`}`}
							</Button>
						</>
					) : (
						<p className="text-muted-foreground text-sm">
							Match its map's rooms to areas in Home Assistant (the vacuum's settings) to clean them one by one
						</p>
					)}
				</section>
			)}
		</div>
	);
};

/**
 * The vacuums' dialog: the one picked (`initial`, else the first that needs a look, else the
 * first), and a chip each to switch when there are several.
 */
export const VacuumDialog: React.FC<{
	isOpen: boolean;
	onClose: () => void;
	vacuums: readonly VacuumState[];
	/** The vacuum to show first (a header chip's, a push's link). */
	initial?: string | null;
}> = ({ isOpen, onClose, vacuums, initial }) => {
	const [pick, setPick] = useState<string | null>(null);
	const ids = vacuums.map((v) => v.vacuum.entityId);
	const rooms = useVacuumRooms(ids, isOpen);
	const shown =
		vacuums.find((v) => v.vacuum.entityId === pick) ??
		vacuums.find((v) => v.vacuum.entityId === initial) ??
		vacuums.find((v) => v.view.status === 'error' || v.view.status === 'cleaning') ??
		vacuums[0];
	const close = () => {
		setPick(null);
		onClose();
	};

	return (
		<Dialog open={isOpen} onOpenChange={(open) => !open && close()}>
			<DialogContent size="detail" className="gap-5">
				<DialogHeader>
					<DialogTitle>{shown?.vacuum.name ?? 'Vacuum'}</DialogTitle>
					<DialogDescription>{shown ? (shown.vacuum.area ?? 'Robot vacuum') : 'No robot vacuums'}</DialogDescription>
				</DialogHeader>
				{vacuums.length > 1 && (
					<ChipRow>
						{vacuums.map((v) => (
							<Button
								key={v.vacuum.entityId}
								variant={v === shown ? 'default' : 'outline'}
								size="lg"
								onClick={() => setPick(v.vacuum.entityId)}
								aria-pressed={v === shown}
							>
								{v.vacuum.name}
							</Button>
						))}
					</ChipRow>
				)}
				{shown && (
					<>
						<div className="flex items-center gap-3">
							<IconTile tone={VACUUM_TONES[shown.view.status]}>
								<IconRobotVacuum
									className={cn(shown.view.status === 'cleaning' && 'animate-pulse motion-reduce:animate-none')}
								/>
							</IconTile>
							<div className="flex min-w-0 flex-1 flex-col">
								<span className="truncate font-medium text-body">{shown.view.label}</span>
								<span className="truncate text-caption text-muted-foreground touch:text-sm">
									{shown.view.mode
										? `${shown.view.mode}${shown.view.modeKind === 'fan_speed' ? ' suction' : ''}`
										: shown.vacuum.name}
								</span>
							</div>
							{shown.view.battery !== null && (
								<span className="flex shrink-0 items-center gap-1 text-muted-foreground text-sm tabular-nums">
									<BatteryMedium className="size-4" />
									{shown.view.battery}%
								</span>
							)}
						</div>
						<VacuumControls key={shown.vacuum.entityId} state={shown} rooms={rooms[shown.vacuum.entityId] ?? []} />
					</>
				)}
			</DialogContent>
		</Dialog>
	);
};

/** {@link VacuumDialog}, as the default export `lazy()` loads. */
export default VacuumDialog;
