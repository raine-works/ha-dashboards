import { describe, expect, it } from 'bun:test';
import { discoverThermostatPreset, presetChoices } from '../climate';

const OURS = { platform: 'raineworks_dashboards', translation_key: 'thermostat_preset' };

describe('discoverThermostatPreset', () => {
	it("finds the integration's select, whatever it was renamed to, before the house's helper", () => {
		expect(
			discoverThermostatPreset({
				states: { 'select.house_climate': {}, 'input_select.thermostat_preset': {} },
				entities: { 'select.house_climate': OURS },
			}),
		).toBe('select.house_climate');
	});

	it("falls back to the helper, never another integration's select or one that's gone", () => {
		expect(
			discoverThermostatPreset({
				states: { 'select.thermostat_preset': {}, 'input_select.thermostat_preset': {} },
				entities: { 'select.thermostat_preset': { ...OURS, platform: 'other' }, 'select.gone': OURS },
			}),
		).toBe('input_select.thermostat_preset');
		expect(discoverThermostatPreset({ states: {} })).toBeUndefined();
	});
});

describe('presetChoices', () => {
	it('offers every preset but Override, which is only shown', () => {
		expect(presetChoices(['Home', 'Movie night', 'override'])).toEqual(['Home', 'Movie night']);
		expect(presetChoices(undefined)).toEqual([]);
	});
});
