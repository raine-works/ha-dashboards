/**
 * The cars dialog's charts and tires: which of a car's sensors they read, and Home Assistant's history
 * and statistics of them as rows a chart draws. Only the dialog imports it, so it loads with it.
 *
 * @module
 */
import type { HassEntityRegistryEntry } from '../types/homeassistant';
import { entityKeys } from './car-platforms';
import type { Car, Measure } from './cars';

/** How many days the charts of its levels, charging and temperatures cover, today included. */
export const HISTORY_DAYS = 7;
/** How many days the distance chart covers, today included, from the longer-kept statistics. */
export const DISTANCE_DAYS = 14;

const HOUR_MS = 3_600_000;

/** Where a tire is. */
export type TirePosition = 'front_left' | 'front_right' | 'rear_left' | 'rear_right';
/** The tires as they're drawn: front first, left to right. */
export const TIRE_POSITIONS: readonly TirePosition[] = ['front_left', 'front_right', 'rear_left', 'rear_right'];

/** What the dialog shows of a car beyond its roles (`Car.entities`). */
export interface CarExtras {
	/** Its charging power's sensor. */
	power?: string;
	/** Its tires' pressure sensors. */
	tires: Partial<Record<TirePosition, string>>;
}

/** Not Renault's `admissible_charging_power`, the most it could take. */
const POWER = /^(?!.*(admissible|max|limit)).*(charging_power|charger_power|elvehchargingpower)$/;
/** A tire's pressure, not its warning, its advised pressure or its temperature. */
const TIRE = /(tire|tyre).*pressure|tpms/;
const NOT_PRESSURE = /recommend|status|warning|temp|wear|time|target|cold/;

/** Which tire a name is about: "front_left", "left_front" and Tesla's "fl". */
function tirePosition(key: string): TirePosition | null {
	const [, end, side] = /_([fr])([lr])$/.exec(key) ?? [];
	const front = end === 'f' || /front/.test(key);
	const rear = end === 'r' || /rear|back/.test(key);
	const left = side === 'l' || /left/.test(key);
	const right = side === 'r' || /right/.test(key);
	if (front === rear || left === right) return null;
	return `${front ? 'front' : 'rear'}_${left ? 'left' : 'right'}`;
}

/** Its charging power and tire pressures, by their names; never a hidden entity. */
export function carExtras(car: Pick<Car, 'id'>, entities: Record<string, HassEntityRegistryEntry> = {}): CarExtras {
	const own = Object.values(entities).filter((entry) => entry.device_id === car.id && !entry.hidden);
	const extras: CarExtras = { tires: {} };
	for (const [id, key] of entityKeys(own)) {
		if (!id.startsWith('sensor.')) continue;
		if (POWER.test(key)) extras.power ??= id;
		const position = TIRE.test(key) && !NOT_PRESSURE.test(key) ? tirePosition(key) : null;
		if (position) extras.tires[position] ??= id;
	}
	return extras;
}

/** A tire's pressure in words: bar to a tenth ("2.9 bar"), anything else whole ("42 psi"). */
export const formatPressure = ({ value, unit }: Measure) =>
	`${unit.toLowerCase() === 'bar' ? value.toFixed(1) : Math.round(value)} ${unit}`.trim();

/** A sensor's reading and when it began (ms); null while it couldn't say. */
export interface Reading {
	at: number;
	value: number | null;
}

/** `history/history_during_period`'s answer (compressed): each entity's states, `lu` in seconds. */
export type HistoryAnswer = Record<string, { s: string; lu: number }[] | undefined>;

/** An entity's history as readings, oldest first. */
export const readingsOf = (answer: HistoryAnswer | undefined, entityId: string | undefined): Reading[] =>
	((entityId && answer?.[entityId]) || []).map(({ s, lu }) => {
		const value = s === '' ? Number.NaN : Number(s);
		return { at: lu * 1000, value: Number.isFinite(value) ? value : null };
	});

/** A chart's row: when, and each series' value then (null before its first reading). */
export type CarRow = { at: number } & Record<string, number | null>;

/**
 * Several sensors at even steps from `from` to `now`, each keeping its last reading until the next: a
 * sleeping car reports nothing, and its battery is still what it was.
 */
export function seriesRows(
	series: Record<string, readonly Reading[]>,
	from: number,
	now: number,
	step = HOUR_MS,
): CarRow[] {
	const times: number[] = [];
	for (let t = from; t < now; t += step) times.push(t);
	times.push(now);
	const rows = times.map((at): CarRow => ({ at }));
	for (const [key, readings] of Object.entries(series)) {
		let i = 0;
		let last: number | null = null;
		for (const row of rows) {
			for (; i < readings.length && readings[i].at <= row.at; i++) last = readings[i].value ?? last;
			row[key] = last;
		}
	}
	return rows;
}

/** Whether a series has enough in it to draw: two rows with a value. */
export const drawable = (rows: readonly CarRow[], key: string) => rows.filter((row) => row[key] != null).length > 1;

/** The starts of the last `days` days, today last, in local time. */
export function dayStarts(days: number, now: number): number[] {
	const today = new Date(now);
	return Array.from({ length: days }, (_, i) =>
		new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1 - i)).getTime(),
	);
}

/** Each day's rows: its start, its end (now, for today). */
const dayRanges = (days: number, now: number) => {
	const starts = dayStarts(days, now);
	return starts.map((start, i) => ({ start, end: starts[i + 1] ?? now }));
};

/** `recorder/statistics_during_period`'s answer for the odometer: each day's `change`. */
export type DistanceAnswer = Record<string, { start: number; change?: number | null }[] | undefined>;

/**
 * How far it went each day: Home Assistant's statistics of the odometer, else its history (an odometer
 * without statistics). Today's are up to an hour old, so today is whichever says more. The days before
 * either knows of the car are left off.
 */
export function dailyDistance(
	statistics: DistanceAnswer[string],
	odometer: readonly Reading[],
	now: number,
): { at: number; value: number }[] {
	const known = odometer.filter((r): r is { at: number; value: number } => r.value !== null);
	const before = (time: number) => known.findLast((r) => r.at <= time)?.value;
	const days = dayRanges(DISTANCE_DAYS, now).map(({ start, end }) => {
		const change = statistics?.find((row) => row.start >= start && row.start < end)?.change ?? null;
		const last = before(end);
		const first = before(start) ?? known.find((r) => r.at < end)?.value;
		const driven = last === undefined || first === undefined ? null : last - first;
		const value = change === null ? driven : end === now ? Math.max(change, driven ?? 0) : change;
		return { at: start, value: value === null ? null : Math.max(0, value) };
	});
	const from = days.findIndex((day) => day.value !== null);
	return from < 0 ? [] : days.slice(from).map(({ at, value }) => ({ at, value: value ?? 0 }));
}

/** How much went into its battery each day (kWh), from the power it charged at; nothing without a reading. */
export function dailyEnergy(power: readonly Reading[], unit: string, now: number): { at: number; value: number }[] {
	if (!power.some((r) => r.value !== null)) return [];
	const scale = unit === 'W' ? 0.001 : 1;
	return dayRanges(HISTORY_DAYS, now).map(({ start, end }) => ({
		at: start,
		value: power.reduce((sum, reading, i) => {
			const [from, to] = [Math.max(start, reading.at), Math.min(end, power[i + 1]?.at ?? now)];
			return to > from ? sum + (Math.max(0, reading.value ?? 0) * scale * (to - from)) / HOUR_MS : sum;
		}, 0),
	}));
}

/** The total of the last `days` rows. */
export const totalOf = (rows: readonly { value: number }[], days = rows.length) =>
	rows.slice(-days).reduce((sum, row) => sum + row.value, 0);
