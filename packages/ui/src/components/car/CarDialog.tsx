/**
 * The cars' dialog: how much each has left to drive on, what it's doing and its controls (each there
 * when the car has it, and off with the reason where the house's Car controls setting says so) beside
 * its readings, their charts (CarInsights.tsx) and where it is. Loaded when it first opens (CarDialogOnDemand.tsx).
 *
 * @module
 */

import {
	AppWindow,
	BatteryCharging,
	CarFront,
	Car as CarIcon,
	Clock,
	Fan,
	Fuel,
	Lightbulb,
	Loader2,
	Lock,
	LockOpen,
	MapPin,
	MapPinOff,
	Megaphone,
	Minus,
	Package,
	Play,
	Plug,
	Plus,
	Power,
	RefreshCw,
	ShieldCheck,
	SlidersHorizontal,
	TriangleAlert,
	Warehouse,
} from 'lucide-react';
import type React from 'preact/compat';
import { lazy, Suspense, useState } from 'preact/compat';
import { useEntity, useHassApi, useHassSelector } from '../../context/HassContext';
import { useBusy } from '../../hooks/useBusy';
import { useNow } from '../../hooks/useNow';
import { useOptimistic } from '../../hooks/useOptimistic';
import { climateActions } from '../../lib/car-start';
import {
	type Car,
	type CarClimate,
	type CarRole,
	type CarView,
	carPins,
	carStatus,
	chargeLeft,
	detailsWatch,
	entityLabel,
	formatMeasure,
	hasEngine,
	isShowable,
} from '../../lib/cars';
import { formatAgo } from '../../lib/people';
import { formatTime } from '../../lib/time';
import { cn } from '../../lib/utils';
import { useMapZones, usePlace } from '../people/useLocation';
import {
	Alert,
	AlertDescription,
	AlertTitle,
	Button,
	ChipRow,
	ConfirmButton,
	DeviceRow,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	IconTile,
	NumberFlow,
	Progress,
	Slider,
	Switch,
} from '../ui';
import type { CarDialogProps } from './CarDialogOnDemand';
import { CarInsights } from './CarInsights';
import { type CarState, useCarGate } from './useCars';
import { useStartGate } from './useStartGate';

// The map brings Leaflet (~150KB): only for a car whose place is known
const PeopleMap = lazy(() => import('../people/PeopleMap').then((m) => ({ default: m.PeopleMap })));

/** The charts' card (`ChartCard`), for what sits beside them. */
const CARD = 'flex shrink-0 flex-col rounded-lg border bg-card';

/** `cover` supported_features: can be closed from here (Tesla's frunk only opens). */
const COVER_CLOSE = 2;

/** Why its engine can't be started now, under what would start it. */
const StartBlocked: React.FC<{ reason: string }> = ({ reason }) => (
	<p className="flex gap-2 text-sm text-warning">
		<Warehouse className="mt-0.5 size-4 shrink-0" />
		{reason}
	</p>
);

/** Its climate: a target to start it at, changed while it runs only when asked (a car takes seconds to answer). */
const ClimateControl: React.FC<{
	car: Car;
	climate: CarClimate;
	entityId: string;
	/** Whether starting its climate starts an engine. */
	engine: ReturnType<typeof hasEngine>;
	inside: string | null;
	disabled: boolean;
	/** Why its engine can't be started now (`startGate`); stopping it always works. */
	blocked: string | null;
}> = ({ car, climate, entityId, engine, inside, disabled, blocked }) => {
	const { callService, waitFor } = useHassApi();
	const busy = useBusy();
	const [picked, setPicked] = useState<number | null>(null);
	const target = picked ?? climate.target ?? Math.round((climate.min + climate.max) / 2);
	const step = (by: number) =>
		setPicked(Math.min(climate.max, Math.max(climate.min, Math.round((target + by * climate.step) * 10) / 10)));
	const run = () =>
		busy.run('run', async () => {
			for (const { service, data } of climateActions(car, climate, target))
				if ((await callService('climate', service, { entity_id: entityId, ...data })) === undefined) return;
			await waitFor((hass) => (hass.states[entityId]?.state ?? 'off') !== 'off');
		});
	const stop = () =>
		busy.run('stop', async () => {
			if ((await callService('climate', 'turn_off', { entity_id: entityId })) === undefined) return;
			await waitFor((hass) => hass.states[entityId]?.state === 'off');
		});
	const start = climate.adjustable ? `Start at ${target}°` : 'Start';
	const changed = climate.on && picked !== null && picked !== climate.target;

	return (
		<div className="flex flex-col gap-2">
			<DeviceRow
				icon={<Fan className={cn(climate.on && 'animate-spin motion-reduce:animate-none')} />}
				tone={climate.on ? 'info' : 'off'}
				name="Climate"
				status={[climate.on ? 'On' : 'Off', inside && `${inside} inside`].filter(Boolean).join(' · ')}
				trailing={
					climate.adjustable && (
						<>
							<Button
								variant="secondary"
								size="icon-md"
								onClick={() => step(-1)}
								disabled={disabled || target <= climate.min}
								aria-label="Cooler"
							>
								<Minus />
							</Button>
							<span className="min-w-14 whitespace-nowrap text-center text-title tabular-nums">
								<NumberFlow value={target} suffix="°" />
							</span>
							<Button
								variant="secondary"
								size="icon-md"
								onClick={() => step(1)}
								disabled={disabled || target >= climate.max}
								aria-label="Warmer"
							>
								<Plus />
							</Button>
						</>
					)
				}
			/>
			<div className="flex gap-2 *:flex-1">
				{(!climate.on || changed) &&
					(engine !== 'no' && !climate.on ? (
						<ConfirmButton
							size="lg"
							icon={<Fan />}
							label={start}
							confirmLabel={engine === 'yes' ? 'Tap to start the engine' : 'Tap to start'}
							onConfirm={run}
							loading={busy.isBusy('run')}
							disabled={disabled || blocked !== null}
						/>
					) : (
						<Button
							variant={climate.on ? 'default' : 'outline'}
							size="lg"
							onClick={run}
							loading={busy.isBusy('run')}
							// Some cars (Kia's) take a new temperature by stopping the engine and starting it again
							disabled={disabled || blocked !== null}
						>
							<Fan />
							{climate.on ? `Set to ${target}°` : start}
						</Button>
					))}
				{climate.on && (
					<Button variant="outline" size="lg" onClick={stop} loading={busy.isBusy('stop')} disabled={disabled}>
						Stop
					</Button>
				)}
			</div>
			{blocked && (!climate.on || changed) ? (
				<StartBlocked reason={blocked} />
			) : engine !== 'no' && !climate.on ? (
				<p className="text-caption text-muted-foreground touch:text-sm">
					{engine === 'yes'
						? 'Starts the engine: never in a closed garage.'
						: 'If it has an engine, this starts it: never in a closed garage.'}
				</p>
			) : null}
		</div>
	);
};

/** A trunk or frunk: opened after a second tap, closed at once where the car can. */
const LidRow: React.FC<{ entityId: string; name: string; disabled: boolean }> = ({ entityId, name, disabled }) => {
	const { callService, waitFor } = useHassApi();
	const busy = useBusy();
	const entity = useEntity(entityId);
	const features = Number(entity?.attributes.supported_features) || 0;
	const open = entity?.state === 'open';
	const move = (service: 'open_cover' | 'close_cover') =>
		busy.run('move', async () => {
			if ((await callService('cover', service, { entity_id: entityId })) === undefined) return;
			await waitFor((hass) => hass.states[entityId]?.state === (service === 'open_cover' ? 'open' : 'closed'));
		});
	// The integration was given read access only: its state, nothing to press
	const canClose = (features & COVER_CLOSE) !== 0;
	return (
		<DeviceRow
			icon={<Package />}
			tone={open ? 'warning' : 'off'}
			name={name}
			status={open ? 'Open' : entity?.state === 'closed' ? 'Closed' : 'Unknown'}
			statusTone={open ? 'warning' : undefined}
			trailing={
				features === 0 || (open && !canClose) ? undefined : open ? (
					<Button
						variant="default"
						size="md"
						onClick={() => move('close_cover')}
						loading={busy.isBusy('move')}
						disabled={disabled}
						className="min-w-28"
					>
						Close
					</Button>
				) : (
					<ConfirmButton
						size="md"
						icon={<Package />}
						label="Open"
						confirmLabel="Tap to open"
						onConfirm={() => move('open_cover')}
						loading={busy.isBusy('move')}
						disabled={disabled}
					/>
				)
			}
		/>
	);
};

/** A switch of the car's (Sentry), optimistic until the car reports it. */
const SwitchRow: React.FC<{ entityId: string; name: string; icon: React.ReactNode; disabled: boolean }> = ({
	entityId,
	name,
	icon,
	disabled,
}) => {
	const { callService } = useHassApi();
	const entity = useEntity(entityId);
	const on = useOptimistic(entity?.state === 'on');
	return (
		<DeviceRow
			icon={icon}
			tone={on.value ? 'on' : 'off'}
			name={name}
			status={on.value ? 'On' : 'Off'}
			trailing={
				<Switch
					checked={on.value}
					onCheckedChange={(checked: boolean) => {
						on.set(checked);
						callService('switch', checked ? 'turn_on' : 'turn_off', { entity_id: entityId });
					}}
					disabled={disabled}
					aria-label={name}
				/>
			}
		/>
	);
};

/** How far to charge it, sent when it's let go. */
const ChargeLimit: React.FC<{ entityId: string; disabled: boolean }> = ({ entityId, disabled }) => {
	const { callService } = useHassApi();
	const entity = useEntity(entityId);
	const limit = useOptimistic(Number(entity?.state) || 0);
	const [dragged, setDragged] = useState<number | null>(null);
	if (!limit.value) return null;
	return (
		<div className="flex flex-col gap-2">
			<div className="flex justify-between text-sm">
				<span className="text-muted-foreground">Charge limit</span>
				<span className="tabular-nums">{dragged ?? limit.value}%</span>
			</div>
			<Slider
				aria-label="Charge limit"
				value={limit.value}
				min={Number(entity?.attributes.min) || 50}
				max={Number(entity?.attributes.max) || 100}
				step={5}
				disabled={disabled}
				onValueChange={setDragged}
				onValueCommit={(value) => {
					setDragged(null);
					limit.set(value);
					callService('number', 'set_value', { entity_id: entityId, value });
				}}
			/>
		</div>
	);
};

const CHARGING_WORDS = {
	charging: 'Charging',
	complete: 'Charged',
	plugged: 'Plugged in',
	unplugged: 'Not plugged in',
} as const;

/** Everything a car can be asked to do from here. */
const CarControls: React.FC<{ state: CarState; gate: string | null; blocked: string | null; now: number }> = ({
	state,
	gate,
	blocked,
	now,
}) => {
	const { car, view } = state;
	const { entities } = car;
	const { callService, waitFor } = useHassApi();
	const busy = useBusy();
	const off = gate !== null || !view.available;

	/** An action, its button busy until Home Assistant reports `done` (or stops waiting). */
	const act = (key: string, service: string, role: CarRole, done?: (state: string | undefined) => boolean) => {
		const id = entities[role];
		if (!id) return;
		busy.run(key, async () => {
			if ((await callService(id.slice(0, id.indexOf('.')), service, { entity_id: id })) === undefined) return;
			if (done) await waitFor((hass) => done(hass.states[id]?.state));
		});
	};
	const press = (role: CarRole) => act(role, 'press', role);

	const windowsOpen = view.windowsOpen ?? 0;
	const vent = entities.windows ?? entities.ventWindows;
	const shut = entities.windows ?? entities.closeWindows;
	const windowsCover = useEntity(entities.windows ?? '');
	const windowsReadOnly = !!entities.windows && !Number(windowsCover?.attributes.supported_features);
	const left = chargeLeft(view, now);
	const charging = view.charging === 'charging';

	return (
		<div className="flex flex-col gap-4">
			{(entities.lock || view.locked !== null || view.open.length > 0) && (
				<DeviceRow
					icon={view.locked === false ? <LockOpen /> : <Lock />}
					tone={view.open.length ? 'warning' : view.locked ? 'success' : 'off'}
					name="Doors"
					status={
						view.open.length
							? `${view.open.join(', ')} open`
							: view.locked === null
								? 'Unknown'
								: view.locked
									? 'Locked'
									: 'Unlocked'
					}
					statusTone={view.open.length ? 'warning' : undefined}
					trailing={
						!entities.lock ? undefined : view.locked === false ? (
							<Button
								size="md"
								onClick={() => act('lock', 'lock', 'lock', (s) => s === 'locked')}
								loading={busy.isBusy('lock')}
								disabled={off}
								className="min-w-28"
							>
								<Lock />
								Lock
							</Button>
						) : (
							<ConfirmButton
								size="md"
								icon={<LockOpen />}
								label="Unlock"
								confirmLabel="Tap to unlock"
								onConfirm={() => act('lock', 'unlock', 'lock', (s) => s === 'unlocked')}
								loading={busy.isBusy('lock')}
								disabled={off}
							/>
						)
					}
				/>
			)}

			{view.climate && entities.climate && (
				<ClimateControl
					car={car}
					climate={view.climate}
					entityId={entities.climate}
					engine={hasEngine(car)}
					inside={view.inside && formatMeasure(view.inside)}
					disabled={off}
					blocked={blocked}
				/>
			)}

			{view.charging && (
				<div className="flex flex-col gap-3">
					<DeviceRow
						icon={charging ? <BatteryCharging /> : <Plug />}
						tone={charging || view.charging === 'complete' ? 'success' : 'off'}
						name="Charging"
						status={charging && left ? `${left} left` : CHARGING_WORDS[view.charging]}
						trailing={
							entities.chargeSwitch && view.charging !== 'unplugged' && view.charging !== 'complete' ? (
								<Button
									variant="outline"
									size="md"
									onClick={() =>
										act(
											'charge',
											charging ? 'turn_off' : 'turn_on',
											'chargeSwitch',
											(s) => s === (charging ? 'off' : 'on'),
										)
									}
									loading={busy.isBusy('charge')}
									disabled={off}
									className="min-w-28"
								>
									{charging ? 'Stop' : 'Start'}
								</Button>
							) : undefined
						}
					/>
					{entities.chargeLimit && <ChargeLimit entityId={entities.chargeLimit} disabled={off} />}
				</div>
			)}

			{entities.trunk && <LidRow entityId={entities.trunk} name="Trunk" disabled={off} />}
			{entities.frunk && <LidRow entityId={entities.frunk} name="Frunk" disabled={off} />}
			{entities.chargePort && <LidRow entityId={entities.chargePort} name="Charge port" disabled={off} />}

			{(view.windowsOpen !== null || vent) && (
				<DeviceRow
					icon={<AppWindow />}
					tone={windowsOpen > 0 ? 'warning' : 'off'}
					name="Windows"
					status={view.windowsOpen === null ? undefined : windowsOpen > 0 ? 'Open' : 'Closed'}
					statusTone={windowsOpen > 0 ? 'warning' : undefined}
					trailing={
						windowsReadOnly || (windowsOpen > 0 ? !shut : !vent) ? undefined : windowsOpen > 0 ? (
							<Button
								size="md"
								onClick={() =>
									entities.windows
										? act('windows', 'close_cover', 'windows', (s) => s === 'closed')
										: press('closeWindows')
								}
								loading={busy.isBusy('windows') || busy.isBusy('closeWindows')}
								disabled={off}
								className="min-w-28"
							>
								Close
							</Button>
						) : (
							<ConfirmButton
								size="md"
								icon={<AppWindow />}
								label="Vent"
								confirmLabel="Tap to vent"
								onConfirm={() =>
									entities.windows ? act('windows', 'open_cover', 'windows', (s) => s === 'open') : press('ventWindows')
								}
								loading={busy.isBusy('windows') || busy.isBusy('ventWindows')}
								disabled={off}
							/>
						)
					}
				/>
			)}

			{entities.sentry && (
				<SwitchRow entityId={entities.sentry} name="Sentry Mode" icon={<ShieldCheck />} disabled={off} />
			)}

			{(entities.flash || entities.honk || entities.refresh) && (
				<div className="flex flex-wrap gap-2 *:flex-1">
					{entities.flash && (
						<Button
							variant="outline"
							size="lg"
							onClick={() => press('flash')}
							loading={busy.isBusy('flash')}
							disabled={off}
						>
							<Lightbulb />
							Flash
						</Button>
					)}
					{entities.honk && (
						<ConfirmButton
							size="lg"
							icon={<Megaphone />}
							label="Honk"
							confirmLabel="Tap to honk"
							onConfirm={() => press('honk')}
							loading={busy.isBusy('honk')}
							disabled={off}
						/>
					)}
					{/* Never off: where the car is may be old news, and only asking it says so */}
					{entities.refresh && (
						<Button variant="outline" size="lg" onClick={() => press('refresh')} loading={busy.isBusy('refresh')}>
							<RefreshCw />
							Update
						</Button>
					)}
				</div>
			)}
		</div>
	);
};

/** One of another integration's controls: what it does is only its name, so doing it takes a second tap. */
const OtherControl: React.FC<{
	car: Car;
	entityId: string;
	disabled: boolean;
	/** It may start the engine, which can't be now: turning it off still works. */
	blocked: boolean;
}> = ({ car, entityId, disabled, blocked }) => {
	const { callService, waitFor } = useHassApi();
	const busy = useBusy();
	const entity = useEntity(entityId);
	if (!entity) return null;
	const domain = entityId.slice(0, entityId.indexOf('.'));
	const name = entityLabel(car, entity);
	if (domain === 'cover') return <LidRow entityId={entityId} name={name} disabled={disabled} />;
	const run = (service: string, done?: string) =>
		busy.run('run', async () => {
			if ((await callService(domain, service, { entity_id: entityId })) === undefined) return;
			if (done) await waitFor((hass) => hass.states[entityId]?.state === done);
		});
	const { state } = entity;
	const common = { size: 'md', loading: busy.isBusy('run'), disabled } as const;
	return (
		<DeviceRow
			icon={domain === 'lock' ? <Lock /> : <SlidersHorizontal />}
			tone={state === 'on' ? 'on' : 'off'}
			name={name}
			longName
			status={domain === 'button' ? undefined : (OTHER_STATES[state] ?? 'Unknown')}
			trailing={
				state === 'on' || state === 'unlocked' ? (
					<Button
						{...common}
						onClick={() => (state === 'on' ? run('turn_off', 'off') : run('lock', 'locked'))}
						className="min-w-28"
					>
						{state === 'on' ? 'Turn off' : 'Lock'}
					</Button>
				) : domain === 'button' ? (
					<ConfirmButton
						{...common}
						disabled={disabled || blocked}
						icon={<Play />}
						label="Run"
						confirmLabel="Tap to run"
						onConfirm={() => run('press')}
					/>
				) : domain === 'switch' ? (
					<ConfirmButton
						{...common}
						disabled={disabled || blocked}
						icon={<Power />}
						label="Turn on"
						confirmLabel="Tap to turn on"
						onConfirm={() => run('turn_on', 'on')}
					/>
				) : (
					<ConfirmButton
						{...common}
						icon={<LockOpen />}
						label="Unlock"
						confirmLabel="Tap to unlock"
						onConfirm={() => run('unlock', 'unlocked')}
					/>
				)
			}
		/>
	);
};

const OTHER_STATES: Record<string, string> = { on: 'On', off: 'Off', locked: 'Locked', unlocked: 'Unlocked' };

/** What else a car of an integration the dashboards don't know has: its controls, and its readings. */
const OtherParts: React.FC<{
	car: Car;
	gate: string | null;
	blocked: string | null;
	/** The climate's row above already says why it can't be started. */
	explained: boolean;
	available: boolean;
}> = ({ car, gate, blocked, explained, available }) => {
	const [all, setAll] = useState(false);
	const { controls = [], details = [] } = car.other ?? {};
	const readings = useHassSelector(
		(hass) =>
			all
				? details.flatMap((id) => {
						const entity = hass?.states[id];
						if (!entity || !isShowable(entity.state)) return [];
						const unit = entity.attributes.unit_of_measurement;
						const time = entity.attributes.device_class === 'timestamp' && formatTime(new Date(entity.state));
						return [
							{
								id,
								label: entityLabel(car, entity),
								value: time || [entity.state.replaceAll('_', ' '), unit].filter(Boolean).join(unit === '%' ? '' : ' '),
							},
						];
					})
				: [],
		{ watch: detailsWatch(car) },
	);
	return (
		<>
			{controls.map(({ entityId, starts }) => (
				<OtherControl
					key={entityId}
					car={car}
					entityId={entityId}
					disabled={gate !== null || !available}
					blocked={starts && blocked !== null}
				/>
			))}
			{controls.some((control) => control.starts) &&
				(blocked ? (
					!explained && <StartBlocked reason={blocked} />
				) : (
					<p className="text-caption text-muted-foreground touch:text-sm">
						Some of these can start the engine or a heater that burns fuel: never in a closed garage.
					</p>
				))}
			{details.length > 0 && (
				<Button variant="outline" size="lg" onClick={() => setAll(!all)} aria-expanded={all} className="mt-auto">
					{all ? 'Show less' : 'Show everything it reports'}
				</Button>
			)}
			{readings.length > 0 && (
				<dl className="flex flex-col gap-2 text-sm">
					{readings.map(({ id, label, value }) => (
						<div key={id} className="flex justify-between gap-4">
							<dt className="min-w-0 text-muted-foreground">{label}</dt>
							<dd className="min-w-0 wrap-break-word text-right tabular-nums">{value}</dd>
						</div>
					))}
				</dl>
			)}
		</>
	);
};

/** Where it is: the place in words over a map of it and the zones. */
const CarPlace: React.FC<{ state: CarState; isOpen: boolean; now: number }> = ({ state, isOpen, now }) => {
	const { car, view } = state;
	const zones = useMapZones(isOpen);
	const street = usePlace({ ...view, inZone: !!view.zones?.length }, isOpen);
	const pins = carPins([state]);
	const ago = view.updated ? formatAgo(view.updated, now) : undefined;
	// A car that never says where it is still says when it was last heard from
	const located = car.entities.location !== undefined;
	if (!located && !ago) return null;
	return (
		<section className={cn(CARD, 'gap-3 p-3', pins.length > 0 ? 'min-h-52' : 'self-start')}>
			<DeviceRow
				icon={!located ? <Clock /> : pins.length ? <MapPin /> : <MapPinOff />}
				tone={view.place === 'Home' ? 'success' : 'off'}
				name={located ? (street ?? view.place) : 'Last heard from'}
				status={located && ago ? `Updated ${ago.toLowerCase()}` : ago}
			/>
			{isOpen && pins.length > 0 && (
				<Suspense
					fallback={
						<div className="flex h-48 items-center justify-center gap-2 rounded-lg border text-muted-foreground text-sm">
							<Loader2 className="size-4 animate-spin" />
							Loading the map…
						</div>
					}
				>
					<div className="relative min-h-48 flex-1">
						<PeopleMap key={car.id} people={pins} zones={zones} focus={null} className="absolute inset-0" />
					</div>
				</Suspense>
			)}
		</section>
	);
};

/** How much is left in it: the battery's and the tank's levels, each as a bar where it has one. */
const Energy: React.FC<{ view: CarView }> = ({ view }) => {
	const bars = [
		{ level: view.battery, label: 'Battery', Icon: BatteryCharging, low: 20 },
		{ level: view.fuel, label: 'Fuel', Icon: Fuel, low: 12 },
	].flatMap((bar) => (bar.level === null ? [] : [{ ...bar, level: bar.level }]));
	return (
		<>
			{bars.map(({ level, label, Icon, low }) => (
				<div key={label} className="flex items-center gap-3">
					<Icon className="size-5 shrink-0 text-muted-foreground" aria-label={label} />
					<Progress
						value={level}
						variant={level <= low ? 'warning' : label === 'Battery' ? 'success' : 'default'}
						aria-label={`${label}: ${level}%`}
						className="flex-1"
					/>
					{/* The line above says the first; a plug-in hybrid's second says its own */}
					{bars.length > 1 && <span className="text-muted-foreground text-sm tabular-nums">{level}%</span>}
				</div>
			))}
		</>
	);
};

/**
 * The cars' dialog: the one picked (`initial`, else the first), with a chip each to switch when there
 * are several.
 */
export const CarDialog: React.FC<CarDialogProps> = ({ isOpen, onClose, cars, initial }) => {
	const [pick, setPick] = useState<string | null>(null);
	const now = useNow(isOpen, 30_000);
	const shown = cars.find((c) => c.car.id === pick) ?? cars.find((c) => c.car.id === initial) ?? cars[0];
	const gate = useCarGate(shown?.view);
	const blocked = useStartGate(shown);
	const close = () => {
		setPick(null);
		onClose();
	};

	const level = shown && (shown.view.battery ?? shown.view.fuel);
	return (
		<Dialog open={isOpen} onOpenChange={(open) => !open && close()}>
			<DialogContent size="workspace">
				<DialogHeader>
					<DialogTitle>{shown?.car.name ?? 'Cars'}</DialogTitle>
					<DialogDescription>{shown ? (shown.car.model ?? 'Car') : 'No cars'}</DialogDescription>
				</DialogHeader>
				{cars.length > 1 && (
					<ChipRow className="shrink-0">
						{cars.map((c) => (
							<Button
								key={c.car.id}
								variant={c === shown ? 'default' : 'outline'}
								size="lg"
								onClick={() => setPick(c.car.id)}
								aria-pressed={c === shown}
							>
								{c.car.name}
							</Button>
						))}
					</ChipRow>
				)}
				{shown && (
					// Only this scrolls, never the title and the close button: all of it on a phone, each column side by side
					<div
						key={shown.car.id}
						className="grid min-h-0 flex-1 content-start gap-4 max-md:overflow-y-auto md:grid-cols-[minmax(0,1fr)_22rem] md:content-stretch lg:grid-cols-[minmax(0,1fr)_24rem]"
					>
						{/* Now and what it can be asked to do: first on a phone, at the side elsewhere */}
						<div className="flex min-w-0 flex-col gap-4 md:col-start-2 md:row-start-1 md:min-h-0 md:overflow-y-auto">
							<section className={cn(CARD, 'gap-4 p-4')}>
								<div className="flex items-center gap-4">
									<IconTile tone={shown.view.charging === 'charging' ? 'success' : shown.view.driving ? 'info' : 'off'}>
										{shown.view.driving ? <CarFront /> : <CarIcon />}
									</IconTile>
									{level != null && (
										<span className="font-light text-5xl tabular-nums leading-none tracking-tight">
											<NumberFlow value={level} suffix="%" />
										</span>
									)}
									<div className="flex min-w-0 flex-1 flex-col">
										<span className="truncate font-semibold text-lg">
											{shown.view.range ? formatMeasure(shown.view.range) : carStatus(shown.view)}
										</span>
										{shown.view.range && (
											<span className="truncate text-muted-foreground text-sm">{carStatus(shown.view)}</span>
										)}
									</div>
								</div>
								<Energy view={shown.view} />
							</section>
							{shown.view.warnings.length > 0 && (
								<Alert variant="warning" className="shrink-0">
									<TriangleAlert />
									<AlertTitle>{shown.view.warnings[0]}</AlertTitle>
									{shown.view.warnings.length > 1 && (
										<AlertDescription>{shown.view.warnings.slice(1).join(' · ')}</AlertDescription>
									)}
								</Alert>
							)}
							{gate && (
								<Alert className="shrink-0">
									<Lock />
									<AlertTitle>{gate}</AlertTitle>
								</Alert>
							)}
							{/* Gone for a car with nothing to control */}
							<section className={cn(CARD, 'gap-4 p-4 has-[>div:only-child:empty]:hidden md:grow')}>
								<CarControls state={shown} gate={gate} blocked={blocked} now={now} />
								{shown.car.other && (
									<OtherParts
										car={shown.car}
										gate={gate}
										blocked={blocked}
										explained={shown.view.climate?.on === false}
										available={shown.view.available}
									/>
								)}
							</section>
						</div>
						{/* What it's been doing, and where it is */}
						<div className="flex min-w-0 flex-col gap-4 md:col-start-1 md:row-start-1 md:min-h-0 md:overflow-y-auto">
							<CarInsights state={shown} isOpen={isOpen}>
								<CarPlace state={shown} isOpen={isOpen} now={now} />
							</CarInsights>
						</div>
					</div>
				)}
			</DialogContent>
		</Dialog>
	);
};

/** {@link CarDialog}, as the default export `lazy()` loads. */
export default CarDialog;
