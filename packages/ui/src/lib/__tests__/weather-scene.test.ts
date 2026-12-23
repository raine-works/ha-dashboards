import { describe, expect, it } from 'bun:test';
import { hasWeatherScene, weatherScene, windKmh } from '../weather-scene';

const weather = (state: string, attributes: Record<string, unknown> = {}) => ({ state, attributes });
const day = { state: 'above_horizon', attributes: { elevation: 30, rising: true } };
const night = { state: 'below_horizon', attributes: { elevation: -20, rising: false } };
const windy = (speed: number, bearing: unknown = 270) => ({
	wind_speed: speed,
	wind_speed_unit: 'km/h',
	wind_bearing: bearing,
});

describe('weatherScene', () => {
	it('draws each of Home Assistant’s conditions but exceptional', () => {
		const shown = (condition: string) => {
			const s = weatherScene(weather(condition), day);
			return (
				s && [s.sky, s.clouds, s.fog && 'fog', s.fall, s.wind && 'wind', s.lightning && 'lightning'].filter(Boolean)
			);
		};
		expect(shown('sunny')).toEqual(['sun']);
		expect(shown('clear-night')).toEqual(['stars']);
		expect(shown('partlycloudy')).toEqual(['sun', 1]);
		expect(shown('cloudy')).toEqual([3]);
		expect(shown('fog')).toEqual(['fog']);
		expect(shown('rainy')).toEqual([2, 'rain']);
		expect(shown('pouring')).toEqual([2, 'pour']);
		expect(shown('snowy')).toEqual([1, 'snow']);
		expect(shown('snowy-rainy')).toEqual([2, 'sleet']);
		expect(shown('hail')).toEqual([2, 'hail']);
		expect(shown('lightning')).toEqual([3, 'lightning']);
		expect(shown('lightning-rainy')).toEqual([2, 'pour', 'lightning']);
		expect(shown('windy')).toEqual(['sun', 'wind']);
		expect(shown('windy-variant')).toEqual([2, 'wind']);
	});

	it('draws nothing without weather to draw', () => {
		expect(weatherScene(undefined, day)).toBeNull();
		for (const state of ['exceptional', 'unavailable', 'unknown', '', 'constructor'])
			expect(weatherScene(weather(state), day), state).toBeNull();
		expect(hasWeatherScene('toString')).toBe(false);
	});

	it('shows the stars instead of the sun once it has set', () => {
		expect(weatherScene(weather('partlycloudy'), night)?.sky).toBe('stars');
		expect(weatherScene(weather('windy'), night)?.sky).toBe('stars');
		// The condition names the time of day itself, and without sun.sun it's day
		expect(weatherScene(weather('sunny'), night)?.sky).toBe('sun');
		expect(weatherScene(weather('partlycloudy'))?.sky).toBe('sun');
	});

	it('moves the sun from the left in the morning to the right in the evening', () => {
		const at = (elevation: number, rising: boolean) =>
			weatherScene(weather('sunny'), { state: 'above_horizon', attributes: { elevation, rising } })?.sunX;
		expect([at(0, true), at(30, true), at(75, true), at(30, false), at(0, false)]).toEqual([10, 30, 50, 70, 90]);
	});

	it('leans what falls with the wind, up to a point', () => {
		const lean = (speed: number, bearing?: unknown) => weatherScene(weather('rainy', windy(speed, bearing)), day)?.lean;
		expect(weatherScene(weather('rainy'), day)?.lean).toBe(0);
		expect(lean(20)).toBe(9);
		expect(lean(20, 90)).toBe(-9);
		expect(lean(20, 'NE')).toBe(-9);
		expect(lean(20, 'wsw')).toBe(9);
		// From the north, or nobody knows
		for (const bearing of [0, 360, 180, null, 'VRB']) expect(lean(20, bearing), String(bearing)).toBe(9);
		expect(lean(200)).toBe(18);
		expect(Object.is(lean(0, 90), 0)).toBe(true);
	});

	it('adds lines of wind to any condition once it blows', () => {
		const wind = (speed: number) => weatherScene(weather('rainy', windy(speed)), day)?.wind;
		expect([wind(29), wind(30), wind(49), wind(50)]).toEqual([0, 1, 1, 2]);
	});

	it('clouds over a partly cloudy sky with its cloud coverage', () => {
		expect(weatherScene(weather('partlycloudy', { cloud_coverage: 40 }), day)?.clouds).toBe(1);
		expect(weatherScene(weather('partlycloudy', { cloud_coverage: 70 }), day)?.clouds).toBe(2);
	});

	it('gives an equal scene for readings that barely move, so nothing redraws', () => {
		const now = (speed: number, elevation: number) =>
			weatherScene(weather('rainy', windy(speed)), {
				state: 'above_horizon',
				attributes: { elevation, rising: true },
			});
		expect(now(20, 30)).toEqual(now(20.8, 31));
	});

	it('previews another condition over the same wind', () => {
		const scene = weatherScene(weather('sunny', windy(20)), day, 'snowy');
		expect(scene).toMatchObject({ fall: 'snow', sky: null, lean: 9 });
	});
});

describe('windKmh', () => {
	it('reads every unit Home Assistant has', () => {
		expect(windKmh(10, 'km/h')).toBe(10);
		expect(windKmh(10, 'mph')).toBeCloseTo(16.09);
		expect(windKmh(10, 'm/s')).toBeCloseTo(36);
		expect(windKmh(10, 'kn')).toBeCloseTo(18.52);
		expect(windKmh(10, 'ft/s')).toBeCloseTo(10.97);
		expect(windKmh(5, 'Beaufort')).toBeCloseTo(33.65, 1);
		expect(windKmh(10, undefined)).toBe(10);
	});

	it('is calm for anything it can’t read', () => {
		for (const speed of [undefined, null, 'fast', Number.NaN, -3, 0]) expect(windKmh(speed, 'km/h')).toBe(0);
		expect(windKmh(10, 'furlongs')).toBe(0);
	});
});
