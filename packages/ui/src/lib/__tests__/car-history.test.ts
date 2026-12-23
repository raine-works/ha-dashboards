import { describe, expect, it } from 'bun:test';
import type { HassEntityRegistryEntry } from '../../types/homeassistant';
import {
	carExtras,
	DISTANCE_DAYS,
	dailyDistance,
	dailyEnergy,
	dayStarts,
	drawable,
	formatPressure,
	HISTORY_DAYS,
	readingsOf,
	seriesRows,
	totalOf,
} from '../car-history';
import brands from './car-brands.json';

const HOUR = 3_600_000;
const NOW = new Date(2026, 5, 20, 15, 0).getTime();
const today = dayStarts(1, NOW)[0];

const registry = (keys: string[], more: Partial<HassEntityRegistryEntry> = {}) =>
	Object.fromEntries(
		keys.map((key) => {
			const entity_id = `sensor.wagon_${key}`;
			return [entity_id, { entity_id, translation_key: key, device_id: 'wagon', platform: 'x', ...more }];
		}),
	);

describe('carExtras', () => {
	const tires = (...keys: string[]) => carExtras({ id: 'wagon' }, registry(keys)).tires;

	it('finds the four tires whatever order the words come in, and Tesla’s short ones', () => {
		expect(Object.keys(tires('tire_pressure_front_left', 'rear_right_tyre_pressure'))).toEqual([
			'front_left',
			'rear_right',
		]);
		expect(tires('tire_pressure_left_front').front_left).toBe('sensor.wagon_tire_pressure_left_front');
		const tesla = ['fl', 'fr', 'rl', 'rr'].map((end) => `vehicle_state_tpms_pressure_${end}`);
		expect(Object.keys(tires(...tesla)).sort()).toEqual(['front_left', 'front_right', 'rear_left', 'rear_right']);
	});

	it('takes no warning, advised pressure or unplaced tire for one', () => {
		expect(
			tires('tire_pressure_status_front_left', 'recommended_tire_pressure_front', 'tire_pressure_0', 'tirepressure'),
		).toEqual({});
	});

	it('leaves out other devices’ and hidden entities', () => {
		const keys = ['charging_power', 'tire_pressure_front_left'];
		expect(carExtras({ id: 'van' }, registry(keys))).toEqual({ tires: {} });
		expect(carExtras({ id: 'wagon' }, registry(keys, { hidden: true }))).toEqual({ tires: {} });
	});

	it('finds the charging power of the brands that report it, never the most it could take', () => {
		const power = (brand: keyof typeof brands) =>
			carExtras({ id: 'wagon' }, registry((brands[brand].names as { sensor: string[] }).sensor)).power;
		for (const brand of ['audiconnect', 'volvo', 'porscheconnect', 'polestar_api', 'renault'] as const)
			expect(power(brand)).toBe('sensor.wagon_charging_power');
		expect(power('tesla_custom')).toBe('sensor.wagon_charger_power');
		expect(power('subaru')).toBeUndefined();
	});
});

describe('formatPressure', () => {
	it('keeps the tenth only bar needs', () => {
		expect(formatPressure({ value: 2.93, unit: 'bar' })).toBe('2.9 bar');
		expect(formatPressure({ value: 41.6, unit: 'psi' })).toBe('42 psi');
	});
});

describe('readingsOf', () => {
	it('reads the compressed history, a gap where the car could not say', () => {
		const answer = { 'sensor.b': ['64', 'unavailable', '', '0'].map((s, i) => ({ s, lu: i })) };
		expect(readingsOf(answer, 'sensor.b').map((r) => r.value)).toEqual([64, null, null, 0]);
		expect(readingsOf(answer, 'sensor.b')[1].at).toBe(1000);
		expect(readingsOf(answer, undefined)).toEqual([]);
		expect(readingsOf(undefined, 'sensor.b')).toEqual([]);
	});
});

describe('seriesRows', () => {
	const from = NOW - 4 * HOUR;

	it('keeps the last reading through the hours it says nothing, and ends now', () => {
		const battery = [
			{ at: from + HOUR, value: 80 },
			{ at: from + 1.5 * HOUR, value: null },
			{ at: from + 2.5 * HOUR, value: 60 },
		];
		const rows = seriesRows({ battery }, from, NOW - 0.5 * HOUR);
		expect(rows.map((r) => r.battery)).toEqual([null, 80, 80, 60, 60]);
		expect(rows.at(-1)?.at).toBe(NOW - 0.5 * HOUR);
	});

	it('is drawable from two values on', () => {
		expect(drawable(seriesRows({ a: [{ at: NOW, value: 1 }] }, from, NOW), 'a')).toBe(false);
		expect(drawable(seriesRows({ a: [{ at: from, value: 1 }] }, from, NOW), 'a')).toBe(true);
		expect(drawable(seriesRows({ a: [] }, from, NOW), 'a')).toBe(false);
	});
});

describe('dailyDistance', () => {
	const days = dayStarts(DISTANCE_DAYS, NOW);

	it('is each day’s statistics, from the first that has any', () => {
		const rows = dailyDistance(
			[
				{ start: days[11], change: 12 },
				{ start: days[13], change: 5 },
			],
			[],
			NOW,
		);
		expect(rows).toEqual([
			{ at: days[11], value: 12 },
			{ at: days[12], value: 0 },
			{ at: days[13], value: 5 },
		]);
		expect(totalOf(rows, 2)).toBe(5);
	});

	it('trusts the odometer itself for today, which the statistics are behind on', () => {
		const odometer = [
			{ at: today - HOUR, value: 1000 },
			{ at: today + HOUR, value: 1018 },
		];
		expect(dailyDistance([{ start: today, change: 7 }], odometer, NOW)).toEqual([
			{ at: today - 24 * HOUR, value: 0 },
			{ at: today, value: 18 },
		]);
	});

	it('reads the odometer’s history without statistics, and never goes backwards', () => {
		const odometer = [
			{ at: days[11] + HOUR, value: 100 },
			{ at: days[12] + HOUR, value: 130 },
			{ at: days[12] + 2 * HOUR, value: null },
			{ at: days[13] + HOUR, value: 90 },
		];
		expect(dailyDistance(undefined, odometer, NOW).map((r) => r.value)).toEqual([0, 30, 0]);
		expect(dailyDistance(undefined, [], NOW)).toEqual([]);
	});
});

describe('dailyEnergy', () => {
	it('adds up the power over the time it charged, split at midnight', () => {
		const power = [
			{ at: today - 2 * HOUR, value: 7 },
			{ at: today + HOUR, value: 0 },
			{ at: today + 2 * HOUR, value: null },
		];
		const rows = dailyEnergy(power, 'kW', NOW);
		expect(rows).toHaveLength(HISTORY_DAYS);
		expect(rows.slice(-3).map((r) => r.value)).toEqual([0, 14, 7]);
		expect(totalOf(dailyEnergy(power, 'W', NOW))).toBeCloseTo(0.021);
	});

	it('is nothing for a car that never said', () => {
		expect(dailyEnergy([{ at: today, value: null }], 'kW', NOW)).toEqual([]);
	});
});
