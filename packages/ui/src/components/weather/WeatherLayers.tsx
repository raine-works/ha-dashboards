/**
 * The weather effects' drawing (`WeatherEffects` loads it on demand). A few layers over the dashboard,
 * each painted once and then only moved or faded by the compositor (theme.css's `weather-` rules): a
 * tile of drops or flakes repeats across a layer that slides by exactly one tile, so it never shows a
 * seam and the page's main thread has nothing to do.
 *
 * @module
 */

import type React from 'preact/compat';
import { useId } from 'preact/compat';
import type { WeatherFall, WeatherScene } from '../../lib/weather-scene';

/** Numbers that look random and are the same on every draw (a small linear congruential generator). */
function scatter(seed: number) {
	let n = seed;
	return (from: number, to: number) => {
		n = (n * 16807) % 2147483647;
		return from + (n / 2147483647) * (to - from);
	};
}

/** One layer of what falls: a tile `size` px square, falling by its own height every `seconds`. */
interface FallLayer {
	kind: 'drop' | 'flake' | 'stone';
	size: number;
	seconds: number;
	/** How strongly it's drawn, 0–1; the far layers are fainter. */
	opacity: number;
	/** Each particle in the tile: its place, and its length (a drop) or radius. */
	particles: { x: number; y: number; r: number }[];
}

function layer(
	kind: FallLayer['kind'],
	seed: number,
	{
		size,
		count,
		r,
		seconds,
		opacity,
	}: { size: number; count: number; r: [number, number] } & Pick<FallLayer, 'seconds' | 'opacity'>,
): FallLayer {
	const pick = scatter(seed);
	const particles = Array.from({ length: count }, () => {
		const radius = pick(...r);
		// Whole inside the tile, so none is cut at its edge
		return { x: pick(4, size - 4), y: pick(radius + 2, size - radius - 2), r: radius };
	});
	return { kind, size, seconds, opacity, particles };
}

// Far to near: smaller, fainter and slower behind. The tiles differ in size, so together they don't
// visibly repeat.
const FAR_DROPS = layer('drop', 11, { size: 260, count: 8, r: [8, 13], seconds: 1.15, opacity: 0.26 });
const NEAR_DROPS = layer('drop', 29, { size: 380, count: 8, r: [15, 24], seconds: 1.05, opacity: 0.34 });
const HEAVY_DROPS = layer('drop', 47, { size: 310, count: 11, r: [18, 28], seconds: 0.7, opacity: 0.34 });
const FAR_FLAKES = layer('flake', 7, { size: 250, count: 7, r: [1.6, 2.2], seconds: 18, opacity: 0.3 });
const FLAKES = layer('flake', 19, { size: 340, count: 6, r: [2.8, 4], seconds: 17, opacity: 0.34 });
const NEAR_FLAKES = layer('flake', 83, { size: 480, count: 5, r: [5, 8], seconds: 17, opacity: 0.22 });
const STONES = layer('stone', 61, { size: 340, count: 7, r: [1.3, 2.1], seconds: 0.95, opacity: 0.45 });

const FALLS: Record<WeatherFall, FallLayer[]> = {
	rain: [FAR_DROPS, NEAR_DROPS],
	pour: [FAR_DROPS, NEAR_DROPS, HEAVY_DROPS],
	snow: [FAR_FLAKES, FLAKES, NEAR_FLAKES],
	sleet: [FAR_DROPS, FLAKES],
	hail: [FAR_DROPS, STONES],
};

/** What falls, one sliding layer each, all leaning with the wind. */
const Falling: React.FC<{ fall: WeatherFall; lean: number }> = ({ fall, lean }) => {
	const id = useId();
	return (
		<div className="weather-falling weather-lean" style={{ transform: `skewX(${lean}deg)` }}>
			{FALLS[fall].map(({ kind, size, seconds, opacity, particles }, i) => (
				<div
					key={`${kind}-${size}`}
					className={kind === 'flake' ? 'weather-sway' : 'weather-plain'}
					style={{ '--weather-time': `${7 + i * 2}s` } as React.CSSProperties}
				>
					<div
						data-kind={kind}
						className="weather-slide"
						style={{ '--weather-tile': `${size}px`, '--weather-time': `${seconds}s`, opacity } as React.CSSProperties}
					>
						<svg width="100%" height="100%" aria-hidden="true">
							<defs>
								{/* Flakes are soft to their edge: a crisp dot beside a word reads as punctuation */}
								<radialGradient id={`${id}-soft`}>
									<stop offset="25%" stopColor="currentColor" />
									<stop offset="100%" stopColor="currentColor" stopOpacity="0" />
								</radialGradient>
								<pattern id={`${id}-${i}`} width={size} height={size} patternUnits="userSpaceOnUse">
									{particles.map(({ x, y, r }) =>
										kind === 'drop' ? (
											<path key={x} d={`M${x} ${y - r}V${y + r}`} stroke="currentColor" strokeLinecap="round" />
										) : (
											<circle
												key={x}
												cx={x}
												cy={y}
												r={r}
												fill={kind === 'flake' ? `url(#${id}-soft)` : 'currentColor'}
											/>
										),
									)}
								</pattern>
							</defs>
							<rect width="100%" height="100%" fill={`url(#${id}-${i})`} />
						</svg>
					</div>
				</div>
			))}
		</div>
	);
};

/** The stars, in groups that twinkle out of step: x and y in %, and a size in px. */
const STARS = [3, 5, 9].map((seed) => {
	const pick = scatter(seed * 7919);
	return Array.from({ length: 6 }, () => ({ x: pick(2, 98), y: pick(3, 95), size: pick(7, 13) }));
});

/** Four soft points: a plain dot this small looks like a stuck pixel. */
const STAR = 'M5 0C5.2 3.6 6.4 4.8 10 5 6.4 5.2 5.2 6.4 5 10 4.8 6.4 3.6 5.2 0 5 3.6 4.8 4.8 3.6 5 0Z';

const Stars: React.FC = () => (
	<>
		{STARS.map((group, i) => (
			<div key={group[0]?.x} className="weather-stars" style={{ animationDelay: `${i * -2.6}s` }}>
				{group.map(({ x, y, size }) => (
					<svg
						key={x}
						className="absolute"
						style={{ left: `${x}%`, top: `${y}%`, width: size, height: size }}
						viewBox="0 0 10 10"
						aria-hidden="true"
					>
						<path d={STAR} fill="currentColor" />
					</svg>
				))}
			</div>
		))}
	</>
);

/** A gust: two or three lines, one curling over at its end. */
const GUSTS = [
	{ top: '9%', seconds: 13, delay: -2, d: 'M4 22H214c22 0 22-18 8-18-9 0-11 8-6 11M60 32H262' },
	{ top: '38%', seconds: 17, delay: -11, d: 'M30 10H250M4 20H190c20 0 20 16 7 16-8 0-9-7-5-10' },
	{ top: '66%', seconds: 15, delay: -6, d: 'M4 14H230M70 24H290' },
	{ top: '24%', seconds: 11, delay: -8, d: 'M10 20H240c20 0 20-16 7-16-8 0-9 7-5 10' },
];

const Wind: React.FC<{ strength: 1 | 2; heading: 1 | -1 }> = ({ strength, heading }) => (
	<div className="weather-falling absolute inset-0" style={{ transform: `scaleX(${heading})` }}>
		{GUSTS.slice(0, strength * 2).map(({ top, seconds, delay, d }) => (
			<svg
				key={top}
				className="weather-gust"
				style={{ top, animationDuration: `${seconds / (strength === 2 ? 1.5 : 1)}s`, animationDelay: `${delay}s` }}
				viewBox="0 0 300 40"
				aria-hidden="true"
			>
				<path d={d} fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
			</svg>
		))}
	</div>
);

/** The clouds: soft patches of shade along the top, each drifting its own way across and back. */
const CLOUDS = [
	{ left: '-12%', top: '-16%', width: '70%', height: '46%', seconds: 90 },
	{ left: '45%', top: '-20%', width: '75%', height: '50%', seconds: 120 },
	{ left: '10%', top: '-8%', width: '90%', height: '56%', seconds: 150 },
];

/**
 * One scene over the page below Home Assistant's toolbar. `paused` holds it still. It fades in, and
 * again when the kind of weather changes, so nothing ever pops.
 */
const WeatherLayers: React.FC<{ scene: WeatherScene; paused?: boolean }> = ({ scene, paused }) => {
	const { sky, sunX, clouds, fog, fall, wind, heading, lean, lightning } = scene;
	const kind = [sky, clouds, fog && 'fog', fall, wind > 0 && 'wind', lightning && 'lightning']
		.filter(Boolean)
		.join(' ');
	return (
		<div key={kind} aria-hidden="true" data-weather={kind} data-paused={paused ? '' : undefined} className="weather-fx">
			{sky === 'sun' && <div className="weather-sun" style={{ left: `${sunX}%` }} />}
			{sky === 'stars' && <Stars />}
			{CLOUDS.slice(0, clouds).map(({ seconds, ...place }) => (
				<div key={seconds} className="weather-cloud" style={{ ...place, animationDuration: `${seconds}s` }} />
			))}
			{fog && (
				<>
					<div className="weather-fog" />
					<div className="weather-fog" data-far="" />
				</>
			)}
			{lightning && <div className="weather-lightning" />}
			{wind !== 0 && <Wind strength={wind} heading={heading} />}
			{fall && <Falling fall={fall} lean={lean} />}
		</div>
	);
};

export default WeatherLayers;
