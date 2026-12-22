/**
 * The wall panel's timers: a header button counting down the next one, and the dialog with all of
 * them. They're Home Assistant's own (its timer lists), so every panel shows the same ones, with the
 * voice satellites' beside them, and they run on while a panel sleeps or reloads.
 */

import {
	Button,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	Input,
	NumberFlowClock,
	Progress,
} from '@app/ui/components';
import { useHassApi } from '@app/ui/hass';
import { useBusy } from '@app/ui/hooks/useBusy';
import { useNow } from '@app/ui/hooks/useNow';
import { formatClock } from '@app/ui/lib/time';
import {
	type HouseTimer,
	isTimerOpen,
	listCan,
	parseTimerMinutes,
	type TimerList,
	timerSecondsLeft,
	timersToShow,
	timerTitle,
} from '@app/ui/lib/timers';
import { useModule } from '@app/ui/modules';
import { Check, Pause, Play, Plus, RotateCcw, Timer, X } from 'lucide-react';
import type React from 'preact/compat';
import { useState } from 'preact/compat';
import { useTimers } from './useTimers';

const PRESET_MINUTES = [1, 3, 5, 10, 15];
/** Often enough that a second never shows late. */
const TICK_MS = 250;

/** Whole seconds left, ticking while it runs. */
function useSecondsLeft(timer: HouseTimer): number {
	return timerSecondsLeft(timer, useNow(timer.status === 'active', TICK_MS));
}

/** The time left in the header, in plain digits: a roll every second would be constant motion at the edge of the eye. */
const HeaderClock: React.FC<{ timer: HouseTimer }> = ({ timer }) => (
	<span className="font-mono tabular-nums">{formatClock(useSecondsLeft(timer))}</span>
);

/** A timer's clock, its digits rolling down, over how much of it is left. */
const TimerClock: React.FC<{ timer: HouseTimer }> = ({ timer }) => {
	const seconds = useSecondsLeft(timer);
	return (
		<>
			<NumberFlowClock
				seconds={seconds}
				trend={timer.status === 'active' ? -1 : undefined}
				className={`font-mono font-semibold text-3xl ${timer.status === 'paused' ? 'text-muted-foreground' : ''}`}
			/>
			<Progress className="col-span-2" value={timer.totalSeconds > 0 ? (seconds * 100) / timer.totalSeconds : 0} />
		</>
	);
};

/** One timer: what it's called, its clock, and what can be done with it. */
const TimerRow: React.FC<{ timer: HouseTimer; list: TimerList | undefined; onAgain?: () => Promise<unknown> }> = ({
	timer,
	list,
	onAgain,
}) => {
	const { callService } = useHassApi();
	const busy = useBusy();
	const act = (service: string, data: Record<string, unknown> = {}) =>
		busy.run(service, () =>
			callService('timer_list', service, { entity_id: timer.listId, timer_id: timer.id, ...data }),
		);
	const title = timerTitle(timer);
	const open = isTimerOpen(timer);
	const paused = timer.status === 'paused';
	const status = open ? (paused ? 'Paused' : undefined) : 'Done';
	// Whose it is, when it isn't the house's own: the satellite it was asked of
	const detail = [status, list && !list.ours ? list.name : undefined].filter(Boolean).join(' · ');
	return (
		<li className="flex flex-col gap-3 rounded-tile border p-pad" aria-label={title}>
			<div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2">
				<div className="min-w-0">
					<div className="truncate font-medium text-body">{title}</div>
					{detail && (
						<div className={`truncate text-sm ${open ? 'text-muted-foreground' : 'text-success'}`}>{detail}</div>
					)}
				</div>
				{open && <TimerClock timer={timer} />}
			</div>
			<div className="flex gap-2 *:flex-1">
				{open && listCan(list, 'pause') && (
					<Button
						size="md"
						variant="secondary"
						loading={busy.isBusy('pause_timer') || busy.isBusy('unpause_timer')}
						onClick={() => act(paused ? 'unpause_timer' : 'pause_timer')}
					>
						{paused ? <Play /> : <Pause />}
						{paused ? 'Resume' : 'Pause'}
					</Button>
				)}
				{open && listCan(list, 'addTime') && (
					<Button
						size="md"
						variant="secondary"
						loading={busy.isBusy('add_time')}
						onClick={() => act('add_time', { duration: { minutes: 1 } })}
					>
						<Plus />1 min
					</Button>
				)}
				{open && listCan(list, 'cancel') && (
					<Button size="md" variant="outline" loading={busy.isBusy('cancel_timer')} onClick={() => act('cancel_timer')}>
						<X />
						Cancel
					</Button>
				)}
				{!open && onAgain && (
					<Button
						size="md"
						variant="secondary"
						loading={busy.isBusy('again')}
						onClick={() => busy.run('again', onAgain)}
					>
						<RotateCcw />
						Again
					</Button>
				)}
				{!open && listCan(list, 'remove') && (
					<Button size="md" variant="outline" loading={busy.isBusy('remove_timer')} onClick={() => act('remove_timer')}>
						<Check />
						Dismiss
					</Button>
				)}
			</div>
		</li>
	);
};

/** Starts a timer: a length to tap or type, and a name if it wants one. */
const NewTimer: React.FC<{ onStart: (seconds: number, name?: string) => Promise<unknown> }> = ({ onStart }) => {
	const busy = useBusy();
	const [name, setName] = useState('');
	const [minutes, setMinutes] = useState('');
	const typed = parseTimerMinutes(minutes);
	const start = (key: string, seconds: number) => {
		setName('');
		setMinutes('');
		return busy.run(key, () => onStart(seconds, name.trim() || undefined));
	};
	return (
		<form
			className="flex flex-col gap-3"
			onSubmit={(e) => {
				e.preventDefault();
				if (typed) start('typed', typed);
			}}
		>
			<div className="flex gap-2">
				<Input
					className="h-11 flex-1"
					aria-label="Name"
					placeholder="Name (optional)"
					maxLength={60}
					value={name}
					onInput={(e) => setName(e.currentTarget.value)}
				/>
				<Input
					className="h-11 w-24"
					aria-label="Minutes"
					placeholder="Minutes"
					inputMode="decimal"
					aria-invalid={(minutes.trim() !== '' && !typed) || undefined}
					value={minutes}
					onInput={(e) => setMinutes(e.currentTarget.value)}
				/>
				<Button type="submit" size="md" disabled={!typed} loading={busy.isBusy('typed')}>
					Start
				</Button>
			</div>
			{/* A row the buttons share, never narrower than their content */}
			<div className="flex gap-2 *:flex-1">
				{PRESET_MINUTES.map((preset) => (
					<Button
						key={preset}
						variant="secondary"
						size="md"
						loading={busy.isBusy(`${preset}`)}
						onClick={() => start(`${preset}`, preset * 60)}
					>
						{`${preset} min`}
					</Button>
				))}
			</div>
		</form>
	);
};

/** `TimersDialog`'s props: the lists and every timer in them, and whether the dialog is open. */
export interface TimersDialogProps {
	lists: TimerList[];
	timers: HouseTimer[];
	isOpen: boolean;
	onClose: () => void;
}

/** Every timer in the house, and starting another. */
export const TimersDialog: React.FC<TimersDialogProps> = ({ lists, timers, isOpen, onClose }) => {
	const { callService } = useHassApi();
	const shown = timersToShow(timers, useNow(isOpen, 60_000));
	// The house's own list first: a satellite rings a timer itself, in its own room
	const target = lists.find((list) => list.available && listCan(list, 'create'));
	const start = (listId: string, seconds: number, name?: string) =>
		callService('timer_list', 'create_timer', { entity_id: listId, duration: { seconds }, ...(name && { name }) });
	const running = shown.filter((timer) => timer.status === 'active').length;
	return (
		<Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
			<DialogContent size="detail">
				<DialogHeader>
					<DialogTitle>Timers</DialogTitle>
					<DialogDescription>
						{shown.length === 0 ? 'Tap a length to start one' : running === 1 ? '1 running' : `${running} running`}
					</DialogDescription>
				</DialogHeader>
				{shown.length > 0 && (
					<ul className="flex flex-col gap-2">
						{shown.map((timer) => {
							const list = lists.find((l) => l.entityId === timer.listId);
							return (
								<TimerRow
									key={`${timer.listId} ${timer.id}`}
									timer={timer}
									list={list}
									onAgain={
										listCan(list, 'create') ? () => start(timer.listId, timer.createdSeconds, timer.name) : undefined
									}
								/>
							);
						})}
					</ul>
				)}
				{target && <NewTimer onStart={(seconds, name) => start(target.entityId, seconds, name)} />}
			</DialogContent>
		</Dialog>
	);
};

const Timers: React.FC = () => {
	const { lists, timers } = useTimers();
	const [isOpen, setIsOpen] = useState(false);
	const shown = timersToShow(timers, useNow(true, 60_000));
	const open = shown.filter(isTimerOpen);
	const next = open[0];
	// One that finished stays said until it's dismissed (or an hour on), after its toast has gone
	const done = shown.length > open.length;
	const label =
		open.length === 0
			? done
				? 'Timers: done'
				: 'Timers'
			: open.length === 1
				? 'Timers: 1 set'
				: `Timers: ${open.length} set`;
	return (
		<>
			{/* A plain icon like the header's other buttons; while a timer is set, the next one's countdown
			    beside it, and how many more there are */}
			<Button
				variant="secondary"
				size={next || done ? 'xl' : 'icon-xl'}
				onClick={() => setIsOpen(true)}
				aria-label={label}
				title="Timers"
			>
				{next?.status === 'paused' ? <Pause /> : <Timer />}
				{done && <span className="text-success">Done</span>}
				{next && <HeaderClock timer={next} />}
				{open.length > 1 && <span className="text-muted-foreground">+{open.length - 1}</span>}
			</Button>
			<TimersDialog lists={lists} timers={timers} isOpen={isOpen} onClose={() => setIsOpen(false)} />
		</>
	);
};

/** The header's Timers button and its dialog, in a house with a timer list (the `timers` module). */
export const PanelTimerAction: React.FC = () => (useModule('timers') ? <Timers /> : null);
