/**
 * Cover art for music: the cover or a placeholder by kind, the playing bars and the blurred backdrop.
 *
 * @module
 */

import {
	AudioLines,
	CassetteTape,
	Disc,
	Disc3,
	Laptop,
	type LucideIcon,
	MicVocal,
	Music,
	Newspaper,
	RadioReceiver,
	Tv,
} from 'lucide-react';
import type React from 'preact/compat';
import { useState } from 'preact/compat';
import type { LiveInputKind } from '../../lib/house-config';
import { fullSizeCover, type LiveInput, liveInputKind, type MediaKind, type MusicPlayer } from '../../lib/music';
import { cn } from '../../lib/utils';

/** Placeholder art for each kind of media, when there's no cover or it doesn't load. */
export const MEDIA_ICONS: Record<MediaKind, LucideIcon> = {
	music: Music,
	radio: RadioReceiver,
	podcast: MicVocal,
	brief: Newspaper,
};

/** The icon of what's plugged into a live input. */
const LIVE_INPUT_ICONS: Record<LiveInputKind, LucideIcon> = {
	turntable: Disc3,
	cd: Disc,
	cassette: CassetteTape,
	radio: RadioReceiver,
	computer: Laptop,
	other: AudioLines,
};

/** A live input's icon, by what's plugged into it. */
export const liveInputIcon = (input: Pick<LiveInput, 'kind'>): LucideIcon => LIVE_INPUT_ICONS[liveInputKind(input)];

/** Whether a player's placeholder turns while it plays: a live input's record or CD does. */
export const artSpins = (player: Pick<MusicPlayer, 'liveInput'>): boolean =>
	!!player.liveInput && ['turntable', 'cd'].includes(liveInputKind(player.liveInput));

/** A player's placeholder: a TV for the TV's sound, a live input's own icon, else by what it plays. */
export const playerArtIcon = (player: Pick<MusicPlayer, 'kind' | 'liveInput' | 'tvAudio'>): LucideIcon =>
	player.tvAudio ? Tv : player.liveInput ? liveInputIcon(player.liveInput) : MEDIA_ICONS[player.kind];

// Smaller than this is a site icon (radio stations' favicons), not cover art: show the placeholder
const MIN_COVER_PX = 64;

/** Whether an image `src` failed (or was too small to be a cover); keyed by URL, so a new one starts fresh. */
function useFailedImage(src?: string) {
	const [failedSrc, setFailedSrc] = useState<string>();
	return {
		failed: !!src && failedSrc === src,
		onError: () => setFailedSrc(src),
		onLoad: (e: Event) => {
			const img = e.currentTarget as HTMLImageElement;
			if (img.naturalWidth < MIN_COVER_PX || img.naturalHeight < MIN_COVER_PX) setFailedSrc(src);
		},
	};
}

/**
 * Cover art, or an icon (a music note by default) when there is none, it fails to load, or it's a
 * tiny site icon; the icon, faint, shows behind the cover while it loads. `spin` turns the icon like a
 * record (a playing turntable or CD player); `badge` keeps the icon on the cover's corner, for the cover
 * of a song recognised in a live input.
 */
export const Artwork: React.FC<{
	src?: string;
	round?: boolean;
	fallback?: LucideIcon;
	spin?: boolean;
	badge?: boolean;
	className?: string;
}> = ({ src: given, round, fallback: Fallback = Music, spin, badge, className }) => {
	const src = fullSizeCover(given);
	const { failed, onError, onLoad } = useFailedImage(src);
	return (
		<div
			className={cn(
				'relative flex shrink-0 items-center justify-center overflow-hidden bg-muted text-muted-foreground',
				round ? 'rounded-full' : 'rounded-md',
				className,
			)}
		>
			{src && !failed ? (
				<>
					{/* The placeholder: the kind's icon, faint, behind the cover until the cover's pixels arrive
					    and cover it. The cover itself is the plain image in the flow that always showed on the
					    wall panels; it never waits on a load event or lazy-load quirks to appear */}
					<span aria-hidden className="absolute top-0 left-0 flex size-full items-center justify-center">
						<Fallback className="size-2/5 opacity-40" />
					</span>
					<img
						src={src}
						alt=""
						loading="lazy"
						className="relative size-full object-cover"
						onError={onError}
						onLoad={onLoad}
					/>
					{/* Bottom left: the small covers' playing bars are bottom right */}
					{badge && (
						<span
							aria-hidden
							className="absolute bottom-[5%] left-[5%] flex size-1/4 min-h-4 min-w-4 items-center justify-center rounded-full bg-background/85 p-[3%] text-foreground shadow-md"
						>
							<Fallback className={cn('size-full', spin && 'animate-record-spin motion-reduce:animate-none')} />
						</span>
					)}
				</>
			) : (
				<Fallback className={cn('size-2/5', spin && 'animate-record-spin motion-reduce:animate-none')} />
			)}
		</div>
	);
};

const BAR_DELAYS = ['0s', '-0.3s', '-0.6s'];

/** Three bouncing bars: something is playing (still while paused, and for reduced motion). */
export const PlayingBars: React.FC<{ paused?: boolean; className?: string }> = ({ paused, className }) => (
	<span aria-hidden className={cn('inline-flex h-3.5 items-end gap-0.5', className)}>
		{BAR_DELAYS.map((delay) => (
			<span
				key={delay}
				style={{ animationDelay: delay }}
				className={cn(
					'h-full w-0.75 origin-bottom rounded-full bg-current motion-reduce:animate-none',
					paused ? 'scale-y-40' : 'animate-eq-bar',
				)}
			/>
		))}
	</span>
);

/** The cover, blurred and faded behind a card's content (the card needs `relative isolate overflow-hidden`). */
export const ArtBackdrop: React.FC<{ src?: string }> = ({ src: given }) => {
	const src = fullSizeCover(given);
	const { failed, onError, onLoad } = useFailedImage(src);
	if (!src || failed) return null;
	return (
		<img
			src={src}
			alt=""
			aria-hidden
			onError={onError}
			onLoad={onLoad}
			className="pointer-events-none absolute inset-0 -z-10 size-full scale-125 object-cover opacity-25 blur-3xl saturate-150 dark:opacity-35"
		/>
	);
};
