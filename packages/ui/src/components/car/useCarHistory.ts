/**
 * A car's readings over the last days, for its dialog's charts.
 *
 * @module
 */

import { useEffect, useState } from 'preact/compat';
import { useHassApi, useHassReady } from '../../context/HassContext';
import { DISTANCE_DAYS, type DistanceAnswer, dayStarts, HISTORY_DAYS, type HistoryAnswer } from '../../lib/car-history';

const REFRESH_MS = 5 * 60_000;

/** What `useCarHistory` found. */
export interface CarHistory {
	/** The sensors' own history; undefined until it's here. */
	history?: HistoryAnswer;
	/** The odometer's daily statistics; none for an odometer Home Assistant keeps none of. */
	distance?: DistanceAnswer;
	/** When both were read (ms). */
	at: number;
	/** Home Assistant refused the history. */
	error: boolean;
}

/**
 * The last `HISTORY_DAYS` days of `sensorIds` and the `odometerId`'s distance a day over
 * `DISTANCE_DAYS`, fetched on open and every 5 minutes while `enabled`. Another car starts over, so
 * one's readings never show as the other's.
 */
export function useCarHistory(
	carId: string,
	sensorIds: readonly string[],
	odometerId: string | undefined,
	enabled: boolean,
): CarHistory {
	const { getHass } = useHassApi();
	const ready = useHassReady();
	const [tick, setTick] = useState(0);
	const [state, setState] = useState<CarHistory & { carId: string }>({ carId, at: 0, error: false });
	const key = sensorIds.join(',');

	useEffect(() => {
		if (!enabled) return;
		const timer = setInterval(() => setTick((n) => n + 1), REFRESH_MS);
		return () => clearInterval(timer);
	}, [enabled]);

	useEffect(() => {
		const hass = getHass();
		if (!enabled || !ready || !key || !hass?.callWS) return;
		let cancelled = false;
		const now = Date.now();
		const period = (days: number) => ({
			start_time: new Date(dayStarts(days, now)[0]).toISOString(),
			end_time: new Date(now).toISOString(),
		});
		const history = hass.callWS<HistoryAnswer>({
			type: 'history/history_during_period',
			...period(HISTORY_DAYS),
			entity_ids: key.split(','),
			minimal_response: true,
			no_attributes: true,
			// Every reading, not only those Home Assistant thinks matter
			significant_changes_only: false,
		});
		// The history says how far it went too, so the statistics failing takes only the older days
		const distance = odometerId
			? hass
					.callWS<DistanceAnswer>({
						type: 'recorder/statistics_during_period',
						...period(DISTANCE_DAYS),
						statistic_ids: [odometerId],
						period: 'day',
						types: ['change'],
					})
					.catch(() => undefined)
			: undefined;
		Promise.all([history, distance])
			.then(([history, distance]) => {
				if (!cancelled) setState({ carId, history, distance, at: now, error: false });
			})
			.catch(() => {
				if (!cancelled) setState((s) => ({ ...(s.carId === carId ? s : { carId, at: 0 }), error: true }));
			});
		return () => {
			cancelled = true;
		};
	}, [enabled, ready, carId, key, odometerId, tick]);

	return state.carId === carId ? state : { at: 0, error: false };
}
