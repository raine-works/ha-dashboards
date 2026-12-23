/**
 * The weather's little character: a sleepy cloud (or the sun, or the moon) acting out what it's doing
 * outside. It wears a wool hat in the snow, drips in the rain and puffs its cheeks in the wind. It only
 * ever sits where the page is empty, so it covers nothing, and isn't there when nothing is.
 *
 * @module
 */

import type React from 'preact/compat';
import { useEffect, useId, useRef, useState } from 'preact/compat';
import { type Box, isOpen, openSpot } from '../../lib/open-spot';
import type { WeatherScene } from '../../lib/weather-scene';

/** Its sizes, the largest that fits first; it's drawn in a 240×180 box. */
const SIZES = [176, 140, 108].map((width) => ({ width, height: width * 0.75 }));
/** How often it checks that its place is still empty, and how long after a scroll it comes back, in ms. */
const CHECK_MS = 4000;
const SETTLE_MS = 700;

/** Everything on the page to keep clear of: cards, controls, pictures and text, within the layer's box. */
function occupied(layer: Element): Box[] {
	const page = layer.parentElement;
	if (!page) return [];
	const origin = layer.getBoundingClientRect();
	const boxes: Box[] = [];
	for (const el of page.querySelectorAll('*')) {
		const solid = el.matches('.bg-card, button, a, input, img, video, canvas, svg');
		if (!solid && (el.childElementCount > 0 || !el.textContent?.trim())) continue;
		if (layer.contains(el)) continue;
		const { x, y, width, height } = el.getBoundingClientRect();
		if (width > 0 && height > 0) boxes.push({ x: x - origin.x, y: y - origin.y, width, height });
	}
	return boxes;
}

/** An empty place for it, kept while it stays empty; `moving` while the page scrolls. */
function useOpenSpot(paused: boolean) {
	const anchor = useRef<HTMLDivElement>(null);
	const [spot, setSpot] = useState<Box | null>(null);
	const [moving, setMoving] = useState(false);
	useEffect(() => {
		const layer = anchor.current?.closest('.weather-fx');
		if (!layer || paused) return;
		const check = () => {
			if (document.hidden) return;
			const blocked = occupied(layer);
			const { width, height } = layer.getBoundingClientRect();
			setSpot((now) =>
				now && now.x + now.width <= width && now.y + now.height <= height && isOpen(now, blocked)
					? now
					: openSpot({ width, height }, blocked, SIZES),
			);
		};
		let settle: ReturnType<typeof setTimeout> | undefined;
		const scrolled = () => {
			setMoving(true);
			clearTimeout(settle);
			settle = setTimeout(() => {
				check();
				setMoving(false);
			}, SETTLE_MS);
		};
		const root = layer.getRootNode();
		const first = setTimeout(check, SETTLE_MS);
		const timer = setInterval(check, CHECK_MS);
		root.addEventListener('scroll', scrolled, { capture: true, passive: true });
		window.addEventListener('scroll', scrolled, { passive: true });
		window.addEventListener('resize', scrolled);
		return () => {
			clearTimeout(first);
			clearTimeout(settle);
			clearInterval(timer);
			root.removeEventListener('scroll', scrolled, { capture: true });
			window.removeEventListener('scroll', scrolled);
			window.removeEventListener('resize', scrolled);
			setMoving(false);
		};
	}, [paused]);
	return { anchor, spot, moving };
}

const CLOUD = 'M56 104a24 24 0 0 1-3-47.8a30 30 0 0 1 51-16.2a37 37 0 0 1 65 14.2a25 25 0 0 1 13 49.8Z';

/** Closed eyes, pink cheeks, and a smile or a puff, around (x, y). */
const Face: React.FC<{ x: number; y: number; puff?: boolean }> = ({ x, y, puff }) => (
	<g transform={`translate(${x} ${y})`}>
		<g className="weather-face" fill="none" strokeWidth="2.4" strokeLinecap="round">
			<path d="M-18 0q5 4.5 10 0M8 0q5 4.5 10 0" />
			{puff ? <circle cx="0" cy="10" r="2.6" /> : <path d="M-3.5 8q3.5 3.5 7 0" />}
		</g>
		<ellipse className="weather-cheek" cx="-22" cy="8.5" rx="5.5" ry="3.2" />
		<ellipse className="weather-cheek" cx="22" cy="8.5" rx="5.5" ry="3.2" />
	</g>
);

/** The sun's rays, a layer of their own that turns slowly around (x, y) in the 240×180 box. */
const Rays: React.FC<{ x: number; y: number }> = ({ x, y }) => (
	<div className="weather-rays" style={{ left: `${((x - 60) / 240) * 100}%`, top: `${((y - 60) / 180) * 100}%` }}>
		<svg width="100%" height="100%" viewBox="-60 -60 120 120" aria-hidden="true">
			{Array.from({ length: 12 }, (_, i) => (
				<path
					key={i * 30}
					d={i % 2 ? 'M0-43V-51' : 'M0-43V-55'}
					transform={`rotate(${i * 30})`}
					stroke="currentColor"
					strokeWidth="3.4"
					strokeLinecap="round"
				/>
			))}
		</svg>
	</div>
);

/** What drips or drifts out from under the cloud: where along it, and when. */
const DRIPS = [
	{ x: 32, delay: 0 },
	{ x: 44, delay: -1.5 },
	{ x: 55, delay: -0.7 },
	{ x: 66, delay: -2.1 },
];

/** Whether a drip is a flake: all of them in snow, every other one in sleet. */
const isFlake = (fall: WeatherScene['fall'], i: number) =>
	fall === 'snow' || fall === 'hail' || (fall === 'sleet' && i % 2 === 1);

/** The character for a scene. Faces the way the wind blows. */
export const WeatherFriend: React.FC<{ scene: WeatherScene; paused: boolean }> = ({ scene, paused }) => {
	const { sky, clouds, fog, fall, wind, heading, lightning } = scene;
	const { anchor, spot, moving } = useOpenSpot(paused);
	const id = useId();
	const cloudy = clouds > 0 || fog || fall !== null || wind > 0;
	const hat = fall === 'snow' || fall === 'sleet';
	// Behind the cloud's shoulder, or in the middle on its own
	const [x, y, r] = cloudy ? [158, 52, 30] : [120, 86, 38];
	return (
		<div ref={anchor} className="weather-friend-anchor">
			{spot && (
				<div
					key={`${spot.x} ${spot.y} ${spot.width}`}
					className="weather-friend"
					data-away={moving ? '' : undefined}
					style={{ left: spot.x, top: spot.y, width: spot.width, height: spot.height }}
				>
					<div className="weather-doze">
						{sky === 'sun' && <Rays x={x} y={y} />}
						<svg className="absolute inset-0" width="100%" height="100%" viewBox="0 0 240 180" aria-hidden="true">
							<defs>
								<linearGradient id={`${id}-cloud`} x1="0" y1="0" x2="0" y2="1">
									<stop className="weather-cloud-top" offset="0%" />
									<stop className="weather-cloud-base" offset="100%" />
								</linearGradient>
							</defs>
							{sky === 'sun' && <circle className="weather-friend-sun" cx={x} cy={y} r={r} />}
							{sky === 'stars' && (
								<g>
									<circle className="weather-friend-moon" cx={x} cy={y} r={r} />
									<g className="weather-crater">
										<circle cx={x + r * 0.45} cy={y - r * 0.5} r={r * 0.15} />
										<circle cx={x + r * 0.05} cy={y - r * 0.68} r={r * 0.09} />
										<circle cx={x - r * 0.55} cy={y + r * 0.58} r={r * 0.12} />
									</g>
								</g>
							)}
							{cloudy ? (
								<g>
									<path d={CLOUD} fill={`url(#${id}-cloud)`} />
									{/* Always the right way round: only the breath goes with the wind */}
									<Face x={120} y={76} puff={wind > 0 && !fall} />
									{hat && (
										<g transform="translate(135 33) rotate(10)">
											<path className="weather-hat" d="M-23 0a23 21 0 0 1 46 0Z" />
											<rect className="weather-hat-band" x="-27" y="-4" width="54" height="10" rx="5" />
											<circle className="weather-hat-band" cy="-21" r="6" />
										</g>
									)}
									{fog && (
										<path
											className="weather-mist"
											d="M44 116H150M168 116H190M66 130H98M114 130H196"
											fill="none"
											strokeWidth="5"
											strokeLinecap="round"
										/>
									)}
								</g>
							) : (
								<Face x={x} y={y - 2} />
							)}
						</svg>
						{fall &&
							DRIPS.map((drip, i) => (
								<svg
									key={drip.x}
									className="weather-drip weather-falling"
									data-flake={isFlake(fall, i) ? '' : undefined}
									style={{ left: `${drip.x}%`, animationDelay: `${drip.delay}s` }}
									viewBox="0 0 10 14"
									aria-hidden="true"
								>
									{isFlake(fall, i) ? (
										<circle cx="5" cy="7" r="3" fill="currentColor" />
									) : (
										<path d="M5 1c3.6 5 4 6.5 4 8a4 4 0 0 1-8 0c0-1.5.4-3 4-8Z" fill="currentColor" />
									)}
								</svg>
							))}
						{lightning && (
							<svg className="weather-bolt weather-falling" viewBox="0 0 24 34" aria-hidden="true">
								<path
									d="M14 2L4 19h7L9 32 20 14h-7Z"
									fill="currentColor"
									stroke="currentColor"
									strokeWidth="2"
									strokeLinejoin="round"
								/>
							</svg>
						)}
						{wind > 0 && !fall && (
							<svg
								className="weather-breath weather-falling"
								style={heading === 1 ? { left: '82%' } : { right: '82%', transform: 'scaleX(-1)' }}
								viewBox="0 0 44 40"
								aria-hidden="true"
							>
								<path
									d="M3 14H26c8 0 8-10 2-10M3 22H40M3 30H20c7 0 7 8 1 8"
									fill="none"
									stroke="currentColor"
									strokeWidth="2.2"
									strokeLinecap="round"
								/>
							</svg>
						)}
					</div>
				</div>
			)}
		</div>
	);
};
