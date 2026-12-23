/**
 * What the weather effects draw: a weather entity's condition, wind and clouds, and the sun's place,
 * as a scene (components/weather/WeatherEffects.tsx). The numbers are rounded to steps, so a reading
 * that barely moves gives an equal scene and nothing re-renders.
 *
 * @module
 */
import type { HassEntity } from '../types/homeassistant';

/** What falls: rain, a downpour, snow, sleet (rain and snow) or hail (rain and stones). */
export type WeatherFall = 'rain' | 'pour' | 'snow' | 'sleet' | 'hail';

/** One moment's weather, as the effects draw it. */
export interface WeatherScene {
	/** The sun's glow or the stars, when the sky is clear enough to see them. */
	sky: 'sun' | 'stars' | null;
	/** Where the sun stands, % from the left: it rises on the left and sets on the right. */
	sunX: number;
	/** How much cloud drifts by: none, a little, some, overcast. */
	clouds: 0 | 1 | 2 | 3;
	fog: boolean;
	fall: WeatherFall | null;
	/** Lines of wind: none, a breeze worth showing, a strong wind. */
	wind: 0 | 1 | 2;
	/** Which way it blows across the screen, as on a map with north at the top: 1 right, -1 left. */
	heading: 1 | -1;
	/** How far what falls leans, in degrees; negative to the left. */
	lean: number;
	/** Faint flashes of lightning, now and then (lib/lightning.ts). */
	lightning: boolean;
}

/** What each condition shows, before the wind and the time of day (`clear`: the sun or the stars). */
const CONDITIONS: Record<
	string,
	{ clear?: true; clouds?: 1 | 2 | 3; fog?: true; fall?: WeatherFall; windy?: true; lightning?: true }
> = {
	'clear-night': { clear: true },
	sunny: { clear: true },
	partlycloudy: { clear: true, clouds: 1 },
	cloudy: { clouds: 3 },
	fog: { fog: true },
	rainy: { clouds: 2, fall: 'rain' },
	pouring: { clouds: 2, fall: 'pour' },
	snowy: { clouds: 1, fall: 'snow' },
	'snowy-rainy': { clouds: 2, fall: 'sleet' },
	hail: { clouds: 2, fall: 'hail' },
	lightning: { clouds: 3, lightning: true },
	'lightning-rainy': { clouds: 2, fall: 'pour', lightning: true },
	windy: { clear: true, windy: true },
	'windy-variant': { clouds: 2, windy: true },
};

/** Whether the effects have something to draw for a condition (not `exceptional`, nor `unavailable`). */
export const hasWeatherScene = (condition: string): boolean => Object.hasOwn(CONDITIONS, condition);

/** Home Assistant's wind speed units in km/h (Beaufort is a scale: its own formula below). */
const KMH: Record<string, number> = { 'km/h': 1, mph: 1.609, 'm/s': 3.6, kn: 1.852, 'ft/s': 1.097 };

/** Wind from here on gets its lines, whatever the condition (km/h): a fresh breeze, then a near gale. */
const BREEZE = 30;
const STRONG = 50;
/** The furthest anything leans, however hard it blows. */
const MAX_LEAN = 18;

const POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

const finite = (value: unknown): number | undefined =>
	typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** A wind speed attribute in km/h; 0 when it's missing or in a unit Home Assistant doesn't have. */
export function windKmh(speed: unknown, unit: unknown): number {
	const value = finite(speed);
	if (value === undefined || value <= 0) return 0;
	if (unit === 'Beaufort') return 3.01 * value ** 1.5;
	return value * (KMH[typeof unit === 'string' ? unit : 'km/h'] ?? 0);
}

/** Where the wind blows from, in degrees: Home Assistant gives a number or a compass point ("NW"). */
function bearingDegrees(bearing: unknown): number | undefined {
	if (typeof bearing !== 'string') return finite(bearing);
	const point = POINTS.indexOf(bearing.trim().toUpperCase());
	return point >= 0 ? point * 22.5 : undefined;
}

/**
 * The scene for a weather entity's state now, or null when there's nothing to draw (no such entity,
 * unavailable, `exceptional`). `sun` is `sun.sun`; without it, it's daytime unless the condition says
 * otherwise. `condition` stands in for the entity's own (a preview).
 */
export function weatherScene(
	weather: Pick<HassEntity, 'state' | 'attributes'> | undefined,
	sun?: Pick<HassEntity, 'state' | 'attributes'>,
	condition = weather?.state,
): WeatherScene | null {
	if (!weather || !condition || !hasWeatherScene(condition)) return null;
	const shows = CONDITIONS[condition] ?? {};
	const { wind_speed, wind_speed_unit, wind_bearing, cloud_coverage } = weather.attributes;

	const night = condition === 'clear-night' || (condition !== 'sunny' && sun?.state === 'below_horizon');
	// The sun climbs from the left edge to the middle and down the other side, whichever hemisphere
	const height = Math.min(1, Math.max(0, finite(sun?.attributes.elevation) ?? 45) / 60);
	const along = sun?.attributes.rising === true ? 10 + 40 * height : 90 - 40 * height;

	const speed = windKmh(wind_speed, wind_speed_unit);
	// It blows toward the other side from where it comes: a west wind (270°) to the right. Straight
	// from the north or south, or not known, it goes right.
	const from = bearingDegrees(wind_bearing);
	const heading = from !== undefined && Math.sin((from * Math.PI) / 180) > 0.01 ? -1 : 1;
	const lean = Math.round(Math.min(MAX_LEAN, speed * 0.4) / 3) * 3;

	return {
		sky: shows.clear ? (night ? 'stars' : 'sun') : null,
		sunX: Math.round(along / 5) * 5,
		clouds: condition === 'partlycloudy' && (finite(cloud_coverage) ?? 0) >= 60 ? 2 : (shows.clouds ?? 0),
		fog: !!shows.fog,
		fall: shows.fall ?? null,
		wind: speed >= STRONG ? 2 : speed >= BREEZE || shows.windy ? 1 : 0,
		heading,
		// Never -0, which isn't equal to 0 everywhere
		lean: lean === 0 ? 0 : lean * heading,
		lightning: !!shows.lightning,
	};
}
