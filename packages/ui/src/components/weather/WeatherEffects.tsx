/**
 * The weather effects: what it's doing outside, faintly over the whole dashboard (rain, snow, drifting
 * clouds, the sun's glow, and a sleepy little cloud where there's room), from the weather entity as it changes. Off unless the house turns them on
 * (the integration's Weather effects option, `house.weather_effects`). `?weather=<condition>` shows
 * one whatever the weather and the option (`?weather=snowy`), until the page reloads.
 *
 * @module
 */

import type React from 'preact/compat';
import { lazy, Suspense } from 'preact/compat';
import { useEntity, useHassSelector } from '../../context/HassContext';
import { useHouseConfig } from '../../context/HouseConfig';
import { useModule } from '../../context/Modules';
import { useLinkedParams } from '../../hooks/useLinkedParams';
import { hasWeatherScene, weatherScene } from '../../lib/weather-scene';
import { ErrorBoundary } from '../layout/ErrorBoundary';
import { useOpenDialogCount } from '../ui/dialog';

// Drawn only where they're on: a chunk of its own
const WeatherLayers = lazy(() => import('./WeatherLayers'));

/** The scene now, re-rendering only when it changes (weather-scene.ts rounds it). */
const LiveWeather: React.FC<{ condition?: string }> = ({ condition }) => {
	const { weather: configured } = useHouseConfig();
	const sun = useEntity('sun.sun');
	const scene = useHassSelector(
		(hass) =>
			weatherScene(
				(configured && hass?.states[configured]) ||
					Object.values(hass?.states ?? {}).find((s) => s.entity_id.startsWith('weather.')),
				sun,
				condition,
			),
		{ watch: ['weather'] },
	);
	// Still behind a dialog, whose blur would otherwise be drawn again every frame
	const paused = useOpenDialogCount() > 0;
	if (!scene) return null;
	return <WeatherLayers scene={scene} paused={paused} />;
};

/**
 * The weather over a whole dashboard, mounted once by the page's own card; nothing while it's off.
 * Decoration only: hidden from screen readers, never in the way of a tap, and a crash or a chunk that
 * doesn't load costs only the effect.
 */
export const WeatherEffects: React.FC = () => {
	const on = useModule('weather_effects');
	const [linked] = useLinkedParams(['weather']);
	const preview = linked && hasWeatherScene(linked.weather) ? linked.weather : undefined;
	if (!on && !preview) return null;
	return (
		<ErrorBoundary name="Weather effects" frame={() => null}>
			<Suspense fallback={null}>
				<LiveWeather condition={preview} />
			</Suspense>
		</ErrorBoundary>
	);
};
