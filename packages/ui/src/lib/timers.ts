/**
 * Home Assistant's timer lists (`timer_list.*`): the house's own, the raineworks_dashboards
 * integration's, and each voice satellite's. Finding them, and keeping their timers from what
 * `timer_list/item/subscribe` sends.
 *
 * @module
 */

import type { HassEntity } from '../types/homeassistant';

/** What a list can do (Home Assistant's `TimerListEntityFeature`), as bits of `supported_features`. */
export const TIMER_FEATURES = { create: 1, pause: 2, cancel: 4, addTime: 8, remove: 16 } as const;

/** One of `TIMER_FEATURES`. */
export type TimerFeature = keyof typeof TIMER_FEATURES;

/** A finished timer stays listed this long, unless it's dismissed. */
export const FINISHED_SHOWN_MS = 60 * 60_000;

/** A timer list, as the dashboards show it. */
export interface TimerList {
	entityId: string;
	name: string;
	/** The house's own: where the dashboards' timers go, and announced by the integration. */
	ours: boolean;
	/** False while Home Assistant can't reach it. */
	available: boolean;
	/** Its `supported_features`. */
	features: number;
	/** Where the integration announces a finished timer (the house's list, with a speaker set). */
	announceSpeaker?: string;
}

/** A timer as Home Assistant's websocket gives it (lengths in seconds, times ISO). */
export interface TimerItem {
	timer_id: string;
	name: string | null;
	status: 'active' | 'paused' | 'finished' | 'cancelled';
	created_duration: number;
	total_duration: number;
	ended_at: string | null;
	/** Seconds left as Home Assistant sent it. */
	remaining: number;
}

/** What `timer_list/item/subscribe` sends: every timer first, then each change. */
export type TimerListMessage =
	| { type: 'timers'; timers: TimerItem[] }
	| {
			type: 'change';
			event_type: 'created' | 'paused' | 'unpaused' | 'time_changed' | 'finished' | 'cancelled' | 'removed';
			timer: TimerItem;
	  };

/** A timer to show. */
export interface HouseTimer {
	id: string;
	/** Its list's entity id. */
	listId: string;
	name?: string;
	status: TimerItem['status'];
	/** Seconds it was started with. */
	createdSeconds: number;
	/** The most it has had left, for the progress bar. */
	totalSeconds: number;
	/** When it ends by this device's clock (epoch ms), while it runs. */
	endsAt?: number;
	/** Seconds left while paused. */
	pausedSeconds: number;
	/** When it finished or was cancelled (epoch ms). */
	endedAt?: number;
}

/** What `discoverTimerLists` reads of `hass`. */
export interface TimerListSource {
	states: Record<string, HassEntity | undefined>;
	entities?: Record<string, { platform?: string; hidden?: boolean } | undefined>;
}

/** Every timer list that isn't hidden, the house's own first, then by name. */
export function discoverTimerLists({ states, entities }: TimerListSource): TimerList[] {
	const lists: TimerList[] = [];
	for (const [entityId, state] of Object.entries(states)) {
		if (!state || !entityId.startsWith('timer_list.')) continue;
		const entry = entities?.[entityId];
		if (entry?.hidden) continue;
		const speaker = state.attributes.announce_speaker;
		lists.push({
			entityId,
			name: String(state.attributes.friendly_name ?? entityId),
			ours: entry?.platform === 'raineworks_dashboards',
			available: state.state !== 'unavailable',
			features: Number(state.attributes.supported_features ?? 0),
			announceSpeaker: typeof speaker === 'string' ? speaker : undefined,
		});
	}
	return lists.sort((a, b) => Number(b.ours) - Number(a.ours) || a.name.localeCompare(b.name));
}

/**
 * The device of the house's own list, for Assist: a voice command that names it can start, ask about and
 * cancel timers there. Null in a house without one (Assist then says it can't set timers).
 */
export function timersDevice(hass: {
	entities?: Record<string, { platform?: string; device_id?: string | null } | undefined>;
}): string | null {
	const ours = Object.entries(hass.entities ?? {}).find(
		([id, entry]) => id.startsWith('timer_list.') && entry?.platform === 'raineworks_dashboards',
	);
	return ours?.[1]?.device_id ?? null;
}

/** Whether a list can do something. */
export const listCan = (list: TimerList | undefined, feature: TimerFeature): boolean =>
	!!list && (list.features & TIMER_FEATURES[feature]) !== 0;

/**
 * A timer from Home Assistant, received at `now`. Its end is counted from the seconds left, not read
 * from `finishes_at`: a wall panel's clock can be minutes off Home Assistant's.
 */
function toTimer(listId: string, item: TimerItem, now: number): HouseTimer {
	return {
		id: item.timer_id,
		listId,
		name: item.name?.trim() || undefined,
		status: item.status,
		createdSeconds: item.created_duration,
		totalSeconds: item.total_duration,
		endsAt: item.status === 'active' ? now + item.remaining * 1000 : undefined,
		pausedSeconds: item.status === 'paused' ? item.remaining : 0,
		endedAt: item.ended_at ? Date.parse(item.ended_at) : undefined,
	};
}

/** A list's timers after a message from Home Assistant, received at `now`. */
export function applyTimerMessage(
	timers: HouseTimer[],
	listId: string,
	message: TimerListMessage,
	now: number,
): HouseTimer[] {
	if (message.type === 'timers') return message.timers.map((item) => toTimer(listId, item, now));
	const { timer } = message;
	if (message.event_type === 'removed') return timers.filter((t) => t.id !== timer.timer_id);
	const next = toTimer(listId, timer, now);
	return timers.some((t) => t.id === next.id) ? timers.map((t) => (t.id === next.id ? next : t)) : [...timers, next];
}

/** Whole seconds left at `now`, rounded up (it shows 1 until it ends). */
export function timerSecondsLeft(timer: HouseTimer, now: number): number {
	if (timer.endsAt !== undefined) return Math.max(0, Math.ceil((timer.endsAt - now) / 1000));
	return Math.ceil(timer.pausedSeconds);
}

/** Running or paused, not over. */
export const isTimerOpen = (timer: HouseTimer) => timer.status === 'active' || timer.status === 'paused';

/**
 * The timers to list at `now`, in the order to look at them: just finished (latest first), running
 * (soonest first), then paused (least left first). Cancelled ones are gone, and finished ones after
 * `FINISHED_SHOWN_MS`.
 */
export function timersToShow(timers: HouseTimer[], now: number): HouseTimer[] {
	const rank = { finished: 0, active: 1, paused: 2, cancelled: 3 };
	return timers
		.filter((t) => isTimerOpen(t) || (t.status === 'finished' && now - (t.endedAt ?? 0) < FINISHED_SHOWN_MS))
		.sort(
			(a, b) =>
				rank[a.status] - rank[b.status] ||
				(b.endedAt ?? 0) - (a.endedAt ?? 0) ||
				(a.endsAt ?? 0) - (b.endsAt ?? 0) ||
				a.pausedSeconds - b.pausedSeconds,
		);
}

/** A length in words: "10 min", "1 hr 30 min", "45 sec". */
export function timerLength(seconds: number): string {
	const total = Math.round(seconds);
	const parts = [
		[Math.floor(total / 3600), 'hr'],
		[Math.floor((total % 3600) / 60), 'min'],
		[total % 60, 'sec'],
	] as const;
	return (
		parts
			.filter(([n]) => n > 0)
			.map(([n, unit]) => `${n} ${unit}`)
			.join(' ') || '0 sec'
	);
}

/** What a timer is called: its name, else its length ("10 min timer"). */
export const timerTitle = (timer: HouseTimer) => timer.name ?? `${timerLength(timer.createdSeconds)} timer`;

/** The most minutes a typed length can be (a day). */
export const MAX_TIMER_MINUTES = 24 * 60;

/** Seconds from typed minutes ("12", "1.5"), or undefined when it isn't a length a timer can have. */
export function parseTimerMinutes(text: string): number | undefined {
	const minutes = Number(text.trim().replace(',', '.'));
	if (!text.trim() || !Number.isFinite(minutes) || minutes <= 0 || minutes > MAX_TIMER_MINUTES) return undefined;
	return Math.max(1, Math.round(minutes * 60));
}
