/**
 * The weather effects' drawing (`WeatherEffects` loads it on demand). A few layers over the dashboard,
 * each painted once and then only moved or faded by the compositor (weather.css): a
 * tile of drops or flakes repeats across a layer that slides by exactly one tile, so it never shows a
 * seam and the page's main thread has nothing to do. The exception is a gust of wind, drawn line by line as
 * it blows: one or two at a time, with quiet between them.
 *
 * @module
 */

import type React from 'preact/compat';
import { useEffect, useId, useState } from 'preact/compat';
import { makeGust, makeLeaf } from '../../lib/gusts';
import { makeFlash } from '../../lib/lightning';
import type { WeatherFall, WeatherScene } from '../../lib/weather-scene';
import styles from './weather.css' with { type: 'text' };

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

/** One gust after another, each made up as the last one ends, its lines drawn as it blows. */
const Gusts: React.FC<{ strength: 1 | 2; paused: boolean }> = ({ strength, paused }) => {
	const [gust, setGust] = useState(() => makeGust(strength));
	// Nothing at all between gusts: even an animation waiting for its delay costs every frame
	const [blowing, setBlowing] = useState(false);
	const { id, left, top, width, height, pause, seconds, lines } = gust;
	useEffect(() => {
		if (blowing || paused) return;
		const timer = setTimeout(() => setBlowing(true), pause * 1000);
		return () => clearTimeout(timer);
	}, [blowing, paused, pause]);
	if (!blowing) return null;
	return (
		<svg
			key={id}
			className="weather-gust"
			style={{ left: `${left}%`, top: `${top}%`, width, height, animationDuration: `${seconds}s` }}
			viewBox={`0 0 ${width} ${height}`}
			onAnimationEnd={(e) => {
				if (e.target !== e.currentTarget) return;
				setBlowing(false);
				setGust(makeGust(strength));
			}}
			aria-hidden="true"
		>
			{lines.map(({ d, start }) => (
				<path
					key={d}
					d={d}
					pathLength="100"
					style={{ animationDuration: `${seconds * (1 - start)}s`, animationDelay: `${seconds * start}s` }}
				/>
			))}
		</svg>
	);
};

/** One flash of lightning after another, each made up as the last one dies away. */
const Lightning: React.FC<{ paused: boolean }> = ({ paused }) => {
	const [flash, setFlash] = useState(makeFlash);
	const [lit, setLit] = useState(false);
	const { id, left, width, strength, flickers, pause, seconds } = flash;
	useEffect(() => {
		if (lit || paused) return;
		const timer = setTimeout(() => setLit(true), pause * 1000);
		return () => clearTimeout(timer);
	}, [lit, paused, pause]);
	if (!lit) return null;
	return (
		<div
			key={id}
			className="weather-lightning weather-falling"
			data-flickers={flickers}
			style={
				{
					left: `${left - width / 2}%`,
					width: `${width}%`,
					'--weather-strength': strength,
					animationDuration: `${seconds}s`,
				} as React.CSSProperties
			}
			onAnimationEnd={() => {
				setLit(false);
				setFlash(makeFlash());
			}}
		/>
	);
};

/** One leaf after another tumbling across, each at its own height and pace. */
const Leaves: React.FC<{ strength: 1 | 2 }> = ({ strength }) => {
	const [leaf, setLeaf] = useState(() => makeLeaf(strength));
	const { id, top, size, pause, seconds, bob, spin, sway, color } = leaf;
	return (
		<div
			key={id}
			className="weather-leaf"
			data-color={color}
			style={{ top: `${top}%`, animationDuration: `${seconds}s`, animationDelay: `${pause}s` }}
			onAnimationEnd={(e) => {
				if (e.target === e.currentTarget) setLeaf(makeLeaf(strength));
			}}
		>
			<div
				className="weather-bob"
				style={{ '--weather-sway': `${sway}px`, animationDuration: `${bob}s` } as React.CSSProperties}
			>
				<svg
					className="weather-spin"
					style={{
						width: size,
						animationDuration: `${Math.abs(spin)}s`,
						animationDirection: spin < 0 ? 'reverse' : 'normal',
					}}
					viewBox="0 0 24 14"
					aria-hidden="true"
				>
					<path d="M4 7C8 0 18 0 23 7 18 14 8 14 4 7Z" fill="currentColor" />
					<path d="M1 7H18" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
				</svg>
			</div>
		</div>
	);
};

/** The wind: gusts, and leaves when nothing else is falling; twice as many in a strong one. */
const Wind: React.FC<{ strength: 1 | 2; heading: 1 | -1; leaves: boolean; paused: boolean }> = ({
	strength,
	heading,
	leaves,
	paused,
}) => (
	<div className="weather-falling absolute inset-0" style={{ transform: `scaleX(${heading})` }}>
		<Gusts strength={strength} paused={paused} />
		{strength === 2 && <Gusts strength={strength} paused={paused} />}
		{leaves && (
			<>
				<Leaves strength={strength} />
				<Leaves strength={strength} />
				{strength === 2 && <Leaves strength={strength} />}
			</>
		)}
	</div>
);

/** Two cloud outlines in a 200×100 box: round puffs over a flat base. */
const CLOUD_SHAPES = [
	'M36 84a24 24 0 0 1-3-47.8a30 30 0 0 1 51-16.2a37 37 0 0 1 65 14.2a25 25 0 0 1 13 49.8Z',
	'M30 82a19 19 0 0 1 1-38a25 25 0 0 1 37-15a33 33 0 0 1 59-2a24 24 0 0 1 34 19a18.2 18.2 0 0 1 9 36Z',
];

/**
 * The clouds, near ones larger: where each floats, how long it takes to cross, how far across it
 * starts (0–1), and how strongly it's drawn. `at` spreads the first few over the page.
 */
const CLOUDS = [
	{ shape: 0, top: 1, scale: 1, seconds: 170, at: 0.62, opacity: 1 },
	{ shape: 1, top: 15, scale: 0.6, seconds: 230, at: 0.24, opacity: 0.8 },
	{ shape: 1, top: 24, scale: 0.85, seconds: 190, at: 0.84, opacity: 0.85 },
	{ shape: 0, top: -5, scale: 0.75, seconds: 210, at: 0.4, opacity: 0.9 },
	{ shape: 1, top: 4, scale: 1.1, seconds: 160, at: 0.1, opacity: 0.9 },
	{ shape: 0, top: 30, scale: 0.65, seconds: 240, at: 0.52, opacity: 0.7 },
];
/** How many float by for each amount of cloud. */
const CLOUD_COUNT = [0, 2, 4, 6] as const;

/** Clouds floating past with the wind, soft at their edges and fading out toward their base. */
const Clouds: React.FC<{ amount: 1 | 2 | 3; heading: 1 | -1 }> = ({ amount, heading }) => {
	const id = useId();
	return (
		<>
			{CLOUDS.slice(0, CLOUD_COUNT[amount]).map(({ shape, top, scale, seconds, at, opacity }, i) => (
				<div
					key={seconds}
					className="weather-cloud"
					style={
						{
							top: `${top}%`,
							'--weather-strength': opacity,
							'--weather-scale': scale,
							'--weather-at': at,
							animationDuration: `${seconds}s`,
							// Already under way, so the sky isn't empty at first
							animationDelay: `${-seconds * (heading === 1 ? at : 1 - at)}s`,
							animationDirection: heading === 1 ? 'normal' : 'reverse',
						} as React.CSSProperties
					}
				>
					<svg width="100%" height="100%" viewBox="0 0 200 100" overflow="visible" aria-hidden="true">
						<defs>
							<linearGradient id={`${id}-${i}`} x1="0" y1="0" x2="0" y2="1">
								<stop offset="0%" stopColor="currentColor" />
								<stop offset="100%" stopColor="currentColor" stopOpacity="0.1" />
							</linearGradient>
							<filter id={`${id}-${i}-soft`} x="-10%" y="-20%" width="120%" height="140%">
								<feGaussianBlur stdDeviation="1.6" />
							</filter>
						</defs>
						<path d={CLOUD_SHAPES[shape]} fill={`url(#${id}-${i})`} filter={`url(#${id}-${i}-soft)`} />
					</svg>
				</div>
			))}
		</>
	);
};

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
			<style>{styles}</style>
			{sky === 'sun' && <div className="weather-sun" style={{ left: `${sunX}%` }} />}
			{sky === 'stars' && <Stars />}
			{clouds !== 0 && !fall && <Clouds amount={clouds} heading={heading} />}
			{fog && (
				<>
					<div className="weather-fog" />
					<div className="weather-fog" data-far="" />
				</>
			)}
			{lightning && <Lightning paused={paused === true} />}
			{wind !== 0 && <Wind strength={wind} heading={heading} leaves={!fall} paused={paused === true} />}
			{fall && <Falling fall={fall} lean={lean} />}
		</div>
	);
};

export default WeatherLayers;
