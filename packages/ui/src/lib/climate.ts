/**
 * Climate: the thermostats the climate card shows, and a setpoint step for a house without the
 * adjust script.
 *
 * @module
 */
import type { HassEntity, HomeAssistant } from '../types/homeassistant';
import { isCarEntity } from './car-platforms';
import type { ThermostatZone } from './house-config';

/** The preset's option while the thermostats match no preset (set by hand): shown, never picked. */
export const OVERRIDE_PRESET = 'override';

/** The helper a house kept its preset in before the integration had presets: read when there's no select. */
const PRESET_HELPER = 'input_select.thermostat_preset';

/**
 * The entity with the house-wide thermostat preset: the integration's select (found by what it is, so
 * a renamed one still is), else the house's own helper, `input_select.thermostat_preset`. Undefined
 * when there's neither.
 */
export function discoverThermostatPreset(hass: {
	states: Record<string, unknown>;
	entities?: Record<string, { platform?: string; translation_key?: string }>;
}): string | undefined {
	const ours = Object.entries(hass.entities ?? {}).find(
		([id, entry]) =>
			id.startsWith('select.') &&
			entry.platform === 'raineworks_dashboards' &&
			entry.translation_key === 'thermostat_preset' &&
			!!hass.states[id],
	);
	return ours?.[0] ?? (hass.states[PRESET_HELPER] ? PRESET_HELPER : undefined);
}

/** The presets to pick from: the entity's options without Override. */
export const presetChoices = (options: string[] | undefined): string[] =>
	(options ?? []).filter((option) => option !== OVERRIDE_PRESET);

/** A thermostat the climate card shows. */
export interface Thermostat {
	entityId: string;
	/** The house settings' name for it, else its friendly name. */
	name: string;
}

/**
 * The thermostats the climate card shows: the house settings' `thermostats` (in their order, with
 * their names), else every visible `climate.*` by name but a car's.
 */
export function discoverThermostats(
	hass: Pick<HomeAssistant, 'entities'>,
	states: Record<string, HassEntity | undefined>,
	configured: ThermostatZone[] | undefined,
): Thermostat[] {
	const nameOf = (id: string) => `${states[id]?.attributes.friendly_name ?? id.slice(id.indexOf('.') + 1)}`;
	if (configured)
		return configured.map((zone) => ({ entityId: zone.entityId, name: zone.name ?? nameOf(zone.entityId) }));
	return Object.keys(states)
		.filter((id) => id.startsWith('climate.') && !hass.entities?.[id]?.hidden && !isCarEntity(hass.entities, id))
		.map((entityId) => ({ entityId, name: nameOf(entityId) }))
		.sort((a, b) => a.name.localeCompare(b.name));
}

const int = (value: unknown, fallback: number) => {
	const n = Math.trunc(Number(value));
	return Number.isFinite(n) && value != null && value !== '' ? n : fallback;
};

/**
 * `climate.set_temperature`'s data for a setpoint step, as script.adjust_thermostat_temperature does
 * it, for a house without the script: one setpoint in Heat or Cool, the range together in Auto
 * (keeping its gap, so it never squeezes together at the edges), clamped to the thermostat's own
 * limits; null when it's off or in a mode without a setpoint.
 */
export function stepSetpoint(entity: HassEntity | undefined, step: number): Record<string, number> | null {
	if (!entity) return null;
	const a = entity.attributes;
	const min = int(a.min_temp, 50);
	const max = int(a.max_temp, 90);
	if (entity.state === 'heat_cool') {
		const low = int(a.target_temp_low, 65);
		const gap = Math.max(int(a.target_temp_high, 75) - low, 0);
		const newLow = Math.max(Math.min(low + step, max - gap), min);
		return { target_temp_low: newLow, target_temp_high: Math.min(newLow + gap, max) };
	}
	if (entity.state === 'heat' || entity.state === 'cool')
		return { temperature: Math.max(Math.min(int(a.temperature, 70) + step, max), min) };
	return null;
}
