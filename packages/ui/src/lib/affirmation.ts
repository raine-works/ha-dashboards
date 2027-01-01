/**
 * The household's daily affirmation: where it's stored, and reading it back.
 *
 * @module
 */
import type { HassEntity } from '../types/homeassistant';
import { isSameDay } from './calendar';

/**
 * The household's latest daily affirmation, one for everyone: the raineworks_dashboards integration's
 * sensor (its state when it was written, its `text` attribute the words;
 * `raineworks_dashboards.set_affirmation` writes it).
 */
export const AFFIRMATION_ENTITY = 'sensor.daily_affirmation';

/** A stored affirmation. */
export interface DailyAffirmation {
	/** When it was written. */
	at: Date;
	/** Its words, trimmed. */
	text: string;
}

/** The affirmation in its sensor; undefined until one has been stored. */
export function toAffirmation(entity?: HassEntity): DailyAffirmation | undefined {
	if (!entity) return undefined;
	const at = new Date(entity.state);
	const text = typeof entity.attributes.text === 'string' ? entity.attributes.text.trim() : '';
	return Number.isNaN(at.getTime()) || !text ? undefined : { at, text };
}

/** Written today. */
export const isAffirmationCurrent = (affirmation: DailyAffirmation, now = new Date()) => isSameDay(affirmation.at, now);
