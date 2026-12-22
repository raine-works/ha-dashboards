/** The house's timers, live from Home Assistant's timer lists, with a toast (and a chime) as one finishes. */

import { toast } from '@app/ui/components';
import { useHassApi, useHassConnection, useHassSelector } from '@app/ui/hass';
import {
	applyTimerMessage,
	discoverTimerLists,
	type HouseTimer,
	type TimerItem,
	type TimerList,
	type TimerListMessage,
	timerTitle,
} from '@app/ui/lib/timers';
import { type Chime, playChime } from '@app/ui/lib/tones';
import type { HomeAssistant } from '@app/ui/types';
import { useEffect, useState } from 'preact/compat';

/** Three rising notes, heard across a kitchen. */
const DONE_CHIME: Chime = {
	notes: [{ frequency: 660 }, { frequency: 880, atMs: 220 }, { frequency: 1320, atMs: 440 }],
	decayMs: 500,
	lengthMs: 1600,
};

/** How long a list's count and the timers here may differ before subscribing again. */
const STALE_MS = 3000;

// Module level: selectors stay out of the React Compiler's way
const timerLists = (hass: HomeAssistant | null): TimerList[] => (hass ? discoverTimerLists(hass) : []);

const activeCounts = (hass: HomeAssistant | null): Record<string, string> =>
	Object.fromEntries(timerLists(hass).map((list) => [list.entityId, hass?.states[list.entityId]?.state ?? '']));

const isTimerList = (id: string) => id.startsWith('timer_list.');

/**
 * Says a timer is done on this panel. The integration announces the house's own on its speaker and a
 * voice satellite rings its own, so the panel chimes only for the house's with no speaker to say it.
 */
function showDone(hass: HomeAssistant | null, listId: string, item: TimerItem) {
	const [timer] = applyTimerMessage([], listId, { type: 'timers', timers: [item] }, Date.now());
	if (timer) toast.success(`${timerTitle(timer)} is done`, { id: `timer:${timer.id}`, duration: 15_000 });
	const list = timerLists(hass).find((l) => l.entityId === listId);
	if (!list?.ours) return;
	const speaker = list.announceSpeaker && hass?.states[list.announceSpeaker]?.state;
	if (!speaker || speaker === 'unavailable' || speaker === 'unknown') playChime(DONE_CHIME, 0.4);
}

/**
 * Every timer list and its timers. Home Assistant sends each change as it happens; the subscriptions
 * start again when a list comes back (its integration reloaded), which leaves the old ones silent.
 *
 * @returns the lists (the house's own first) and all their timers, cancelled and finished ones too.
 */
export function useTimers(): { lists: TimerList[]; timers: HouseTimer[] } {
	const { getHass } = useHassApi();
	const connection = useHassConnection();
	const lists = useHassSelector(timerLists, { watch: isTimerList });
	const counts = useHassSelector(activeCounts, { watch: isTimerList });
	const [byList, setByList] = useState<Record<string, HouseTimer[]>>({});
	const [attempt, setAttempt] = useState(0);
	const reachable = lists
		.filter((list) => list.available)
		.map((list) => list.entityId)
		.sort()
		.join(' ');

	// `attempt` subscribes again when a subscription has gone silent
	useEffect(() => {
		const ids = reachable ? reachable.split(' ') : [];
		setByList((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => ids.includes(id))));
		if (!connection?.subscribeMessage) return;
		let stopped = false;
		const unsubscribes: Array<() => void> = [];
		const end = (unsubscribe: () => void) => {
			// The list may be gone, and its subscription with it: ending it then just fails
			Promise.resolve()
				.then(unsubscribe)
				.catch(() => {});
		};
		for (const id of ids) {
			connection
				.subscribeMessage<TimerListMessage>(
					(message) => {
						if (stopped) return;
						setByList((prev) => ({ ...prev, [id]: applyTimerMessage(prev[id] ?? [], id, message, Date.now()) }));
						if (message.type === 'change' && message.event_type === 'finished') showDone(getHass(), id, message.timer);
					},
					{ type: 'timer_list/item/subscribe', entity_id: id },
				)
				.then((unsubscribe) => {
					if (stopped) end(unsubscribe);
					else unsubscribes.push(unsubscribe);
				})
				.catch((error) => console.error(`Couldn't subscribe to ${id}:`, error));
		}
		return () => {
			stopped = true;
			unsubscribes.forEach(end);
		};
	}, [connection, reachable, attempt]);

	// A reload too quick to see as unavailable: the list's own count says the timers here are old
	const stale = Object.entries(byList).some(
		([id, timers]) =>
			counts[id] !== undefined && counts[id] !== String(timers.filter((timer) => timer.status === 'active').length),
	);
	useEffect(() => {
		if (!stale) return;
		const timer = setTimeout(() => setAttempt((n) => n + 1), STALE_MS);
		return () => clearTimeout(timer);
	}, [stale, attempt]);

	return { lists, timers: Object.values(byList).flat() };
}
