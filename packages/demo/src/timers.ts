/** The demo's House timers: Home Assistant's timer list, kept in the page, for the panel's Timers dialog. */

import type { TimerItem, TimerListMessage } from '@app/ui/lib/timers';

/** The integration's timer list. */
export const TIMER_LIST = 'timer_list.house_timers';

/** What the demo's `timer_list` actions take. */
type TimerData = { timer_id?: unknown; name?: unknown; duration?: { minutes?: number; seconds?: number } };

/** A kept timer: what Home Assistant would send of it, its end by the clock while it runs, and its finish. */
interface Kept {
	item: TimerItem;
	endsAt?: number;
	finish?: ReturnType<typeof setTimeout>;
}

/** The list: its actions, and its subscribers. `onCount` gets the number running whenever it may have changed. */
export function createDemoTimers(onCount: (running: number) => void) {
	const timers = new Map<string, Kept>();
	const listeners = new Set<(message: TimerListMessage) => void>();
	let nextId = 1;

	const sent = ({ item, endsAt }: Kept): TimerItem => ({
		...item,
		remaining: endsAt === undefined ? item.remaining : Math.max(0, (endsAt - Date.now()) / 1000),
	});

	const tell = (event_type: Extract<TimerListMessage, { type: 'change' }>['event_type'], timer: Kept) => {
		onCount([...timers.values()].filter((t) => t.item.status === 'active').length);
		for (const listener of listeners) listener({ type: 'change', event_type, timer: sent(timer) });
	};

	/** Stop its clock, keeping what's left. */
	const hold = (timer: Kept) => {
		clearTimeout(timer.finish);
		timer.item.remaining = sent(timer).remaining;
		timer.endsAt = undefined;
	};

	const end = (timer: Kept, status: 'finished' | 'cancelled') => {
		hold(timer);
		Object.assign(timer.item, { status, remaining: 0, ended_at: new Date().toISOString() });
		tell(status, timer);
	};

	const run = (timer: Kept, seconds: number) => {
		clearTimeout(timer.finish);
		timer.item.status = 'active';
		timer.endsAt = Date.now() + seconds * 1000;
		timer.finish = setTimeout(() => end(timer, 'finished'), seconds * 1000);
	};

	return {
		/** A `timer_list` action, as Home Assistant's does it (one that doesn't apply does nothing). */
		act(service: string, { timer_id, name, duration }: TimerData) {
			const seconds = (duration?.minutes ?? 0) * 60 + (duration?.seconds ?? 0);
			if (service === 'create_timer') {
				const timer: Kept = {
					item: {
						timer_id: `demo-${nextId++}`,
						name: typeof name === 'string' ? name : null,
						status: 'active',
						created_duration: seconds,
						total_duration: seconds,
						ended_at: null,
						remaining: seconds,
					},
				};
				timers.set(timer.item.timer_id, timer);
				run(timer, seconds);
				return tell('created', timer);
			}
			const timer = timers.get(String(timer_id));
			if (!timer) return;
			const { status } = timer.item;
			if (service === 'remove_timer') {
				hold(timer);
				timers.delete(timer.item.timer_id);
				return tell('removed', timer);
			}
			if (status !== 'active' && status !== 'paused') return;
			if (service === 'cancel_timer') return end(timer, 'cancelled');
			if (service === 'pause_timer' && status === 'active') {
				hold(timer);
				timer.item.status = 'paused';
				return tell('paused', timer);
			}
			if (service === 'unpause_timer' && status === 'paused') {
				run(timer, timer.item.remaining);
				return tell('unpaused', timer);
			}
			if (service === 'add_time') {
				const left = sent(timer).remaining + seconds;
				timer.item.total_duration = Math.max(timer.item.total_duration, left);
				if (status === 'active') run(timer, left);
				else timer.item.remaining = left;
				tell('time_changed', timer);
			}
		},
		/** `timer_list/item/subscribe`: every timer, then each change. Returns the unsubscribe. */
		subscribe(listener: (message: TimerListMessage) => void) {
			listeners.add(listener);
			queueMicrotask(() => listener({ type: 'timers', timers: [...timers.values()].map(sent) }));
			return () => {
				listeners.delete(listener);
			};
		},
	};
}
