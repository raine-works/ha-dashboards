import { describe, expect, it } from 'bun:test';
import type { HassEntity } from '../../types/homeassistant';
import { AFFIRMATION_ENTITY, isAffirmationCurrent, toAffirmation } from '../affirmation';
import { formatWhen } from '../brief';

const sensor = (state: string, text?: unknown) =>
	({ entity_id: AFFIRMATION_ENTITY, state, attributes: { text } }) as unknown as HassEntity;

describe("the household's affirmation", () => {
	it('is one sensor for everyone', () => {
		expect(AFFIRMATION_ENTITY).toBe('sensor.daily_affirmation');
	});

	it('is when it was written, with its words in an attribute (no 255-character cut)', () => {
		const long = 'You are steady. '.repeat(30);
		expect(toAffirmation(sensor('2026-11-21T14:00:00+00:00', ` ${long}`))).toEqual({
			at: new Date('2026-11-21T14:00:00Z'),
			text: long.trim(),
		});
	});

	it('is for the day it was written', () => {
		const at = new Date(2026, 9, 25, 8, 12);
		const read = toAffirmation(sensor(at.toISOString(), 'You are enough.'));
		expect(read).toEqual({ at, text: 'You are enough.' });
		expect(isAffirmationCurrent(read as NonNullable<typeof read>, new Date(2026, 9, 25, 21))).toBe(true);
		expect(isAffirmationCurrent(read as NonNullable<typeof read>, new Date(2026, 9, 26, 7))).toBe(false);
		expect(formatWhen(at, new Date(2026, 9, 26, 7))).toBe('Yesterday 8:12 AM');
	});

	it('is nothing until one is stored', () => {
		expect(toAffirmation(undefined)).toBeUndefined();
		expect(toAffirmation(sensor('unknown', 'Hi'))).toBeUndefined();
		expect(toAffirmation(sensor('unavailable'))).toBeUndefined();
		expect(toAffirmation(sensor('2026-11-21T14:00:00+00:00', ''))).toBeUndefined();
		expect(toAffirmation(sensor('2026-11-21T14:00:00+00:00', 12))).toBeUndefined();
	});
});
