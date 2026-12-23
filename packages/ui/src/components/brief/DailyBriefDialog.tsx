/**
 * The Daily dialog: the daily brief (with Play on a speaker or a speaker group), a person's daily
 * affirmation, and the Study tab.
 *
 * @module
 */

import {
	BookOpen,
	CalendarDays,
	Flag,
	Globe,
	Heart,
	Link,
	Loader2,
	MapPin,
	Newspaper,
	Pause,
	Play,
	RefreshCw,
	Speaker,
	Square,
} from 'lucide-react';
import type React from 'preact/compat';
import { useEffect, useState } from 'preact/compat';
import { useEntity, useHassApi, useHassSelector } from '../../context/HassContext';
import { useBusy } from '../../hooks/useBusy';
import { useNow } from '../../hooks/useNow';
import { useParkedNow } from '../../hooks/useParkedNow';
import {
	affirmationEntity,
	type DailyAffirmation,
	formerAffirmationEntity,
	isAffirmationCurrent,
	toAffirmation,
} from '../../lib/affirmation';
import { isBirthdayOf } from '../../lib/birthdays';
import {
	BRIEF_PLAYBACK_WATCH,
	type BriefEvent,
	type BriefPlayback,
	type BriefStory,
	type BriefWeather,
	briefAudioFile,
	briefPosition,
	briefTarget,
	DAILY_BRIEF_ENTITY,
	type DailyBrief,
	formatBriefEventTime,
	formatBriefUpdated,
	formatWhen,
	isBriefCurrent,
	recordingPlayback,
	toDailyBrief,
} from '../../lib/brief';
import { houseConfig } from '../../lib/house-config';
import { discoverIntercomSpeakers, type IntercomTarget, intercomTargets } from '../../lib/intercom';
import { formatTrackTime } from '../../lib/music';
import { householdPerson } from '../../lib/people';
import { SCRIPTURE_AUDIO_FILE } from '../../lib/scripture';
import { readStored, writeStored } from '../../lib/storage';
import { formatDegrees, formatWeatherCondition } from '../../lib/weather';
import { HolidayCharacter, HolidayPeek, useBirthdays } from '../holiday/HolidayEgg';
import { IconX } from '../Icons';
import { Artwork, MEDIA_ICONS, PlayingBars } from '../music/Artwork';
import { MusicDialog } from '../music/MusicDialog';
import { confirmTvTakeover } from '../music/TvAudioConfirm';
import { requestPlayPause, useShownState } from '../music/useMusic';
import {
	Alert,
	AlertDescription,
	Button,
	Card,
	ChipRow,
	CountBadge,
	Degrees,
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	EmptyState,
	Progress,
	Tabs,
	TabsContent,
	TabsList,
	TabsTrigger,
	toast,
	toggleVariants,
} from '../ui';
import { WeatherIcon } from '../weather/WeatherIcon';
import { BriefCard } from './BriefCard';
import { StudyView } from './StudyView';

const GENERATE_SCRIPT = 'script.daily_brief_generate';
const PLAY_SCRIPT = 'script.daily_brief_announce';
const AUDIO_SCRIPT = 'script.daily_brief_audio';
const SCRIPTURE_PLAY_SCRIPT = 'script.daily_scripture_announce';
// The speaker Play last used, per device (a group's leader when it was a group: the pick follows that
// speaker into and out of groups)
const SPEAKER_KEY = 'daily-brief-speaker';
// A stopped speaker can report the brief for a few seconds more (and keeps it loaded, as if paused)
const STOPPED_MS = 20_000;
// After Play, a speaker shows "Starting…" until it reports playing, for this long at most once the
// play script is done (Music Assistant can take 15s to report a new item playing)
const STARTING_MS = 30_000;

/** The latest daily brief (undefined until one has been built). */
export function useDailyBrief(): DailyBrief | undefined {
	const entity = useEntity(DAILY_BRIEF_ENTITY);
	return toDailyBrief(entity);
}

/**
 * The signed-in household member's latest daily affirmation: null for an account that isn't one
 * (the wall panels, the admin), undefined until one has been stored.
 */
export function useDailyAffirmation(): DailyAffirmation | null | undefined {
	const personId = useHassSelector(
		(hass) => (hass ? householdPerson(hass.states, hass.user?.id)?.entity_id : undefined),
		{
			watch: (id) => id.startsWith('person.'),
		},
	);
	// The integration's sensor, else the house's own helper
	const sensor = useEntity(personId ? affirmationEntity(personId) : '');
	const former = useEntity(personId ? formerAffirmationEntity(personId) : '');
	return personId ? toAffirmation(sensor ?? former) : null;
}

// Else the house's announcing speaker (the house settings)
const readSpeaker = () => readStored(SPEAKER_KEY) || houseConfig().announceSpeaker || '';

/** The brief's weather: now, big, beside the day's high, low and chance of rain. */
const WeatherSection: React.FC<{ weather?: BriefWeather }> = ({ weather }) => {
	if (!weather) {
		return (
			<Card className="justify-center gap-0 p-4">
				<span className="text-muted-foreground text-sm">No weather in this brief.</span>
			</Card>
		);
	}
	const stats = [
		{ label: 'High', value: formatDegrees(weather.high) },
		{ label: 'Low', value: formatDegrees(weather.low) },
		{ label: 'Rain', value: `${weather.precipitationProbability ?? 0}%` },
	];
	return (
		<Card className="flex-row items-center justify-between gap-4 px-4 py-3">
			<div className="flex min-w-0 items-center gap-3">
				<WeatherIcon condition={weather.condition} className="size-10 shrink-0" />
				<div className="flex min-w-0 flex-col gap-1">
					<span className="font-semibold text-3xl tabular-nums leading-none">
						<Degrees value={weather.temperature} />
					</span>
					<span className="truncate text-muted-foreground text-sm">{formatWeatherCondition(weather.condition)}</span>
				</div>
			</div>
			<dl className="flex shrink-0 divide-x text-center">
				{stats.map((stat) => (
					<div key={stat.label} className="flex flex-col gap-0.5 px-3 last:pr-0">
						<dt className="text-muted-foreground text-xs">{stat.label}</dt>
						<dd className="font-medium tabular-nums">{stat.value}</dd>
					</div>
				))}
			</dl>
		</Card>
	);
};

/**
 * Today's calendar, a strip beside the weather: its name at the left (over the events on a phone),
 * then each event with its calendar (and where), its time at the right, side by side where they fit.
 */
const TodaySection: React.FC<{ events: BriefEvent[] }> = ({ events }) => (
	<Card className="min-w-0 gap-0 py-0 sm:flex-row sm:items-stretch">
		<div className="flex shrink-0 items-center gap-2 px-4 font-semibold max-sm:border-b max-sm:py-3 sm:border-r">
			<CalendarDays className="size-5 shrink-0 text-info" />
			Today
		</div>
		{events.length === 0 ? (
			<p className="flex items-center px-4 py-3 text-muted-foreground text-sm">Nothing on the calendar.</p>
		) : (
			// As many side by side as have room for their name and time; the outer lines are clipped away
			<div className="min-w-0 flex-1 overflow-hidden">
				<ul className="-mr-px -mb-px grid h-full grid-cols-[repeat(auto-fit,minmax(17rem,1fr))]">
					{events.map((event) => (
						<li
							key={`${event.calendar}|${event.start.getTime()}|${event.summary}`}
							className="flex items-center gap-3 border-r border-b px-4 py-3"
						>
							<div className="flex min-w-0 flex-1 flex-col">
								<span className="truncate font-medium">{event.summary}</span>
								<span className="truncate text-muted-foreground text-sm">
									{[event.calendar, event.location].filter(Boolean).join(' · ')}
								</span>
							</div>
							<span className="shrink-0 text-muted-foreground text-sm tabular-nums">{formatBriefEventTime(event)}</span>
						</li>
					))}
				</ul>
			</div>
		)}
	</Card>
);

/**
 * One section of the news: each story a headline over a sentence about it (a story from an older
 * brief, without a headline, is its sentence alone).
 */
const NewsSection: React.FC<{
	icon: React.ComponentType<{ className?: string }>;
	tone: string;
	title: string;
	stories: BriefStory[];
}> = ({ icon, tone, title, stories }) => (
	<BriefCard icon={icon} tone={tone} title={title}>
		{stories.length === 0 ? (
			<p className="px-4 py-3 text-muted-foreground text-sm">No stories found.</p>
		) : (
			<ul className="flex flex-col divide-y">
				{stories.map((story) => (
					<li key={`${story.headline}|${story.text}`} className="wrap-break-word flex flex-col gap-1 px-4 py-3">
						{story.headline && <span className="text-balance font-medium leading-snug">{story.headline}</span>}
						<span className={story.headline ? 'text-muted-foreground text-sm' : 'max-2xl:text-sm'}>{story.text}</span>
					</li>
				))}
			</ul>
		)}
	</BriefCard>
);

/** What a recording is, for its playback bar: its title, placeholder art, and a word for the buttons. */
interface RecordingKind {
	/** Its title ("Daily Brief"). */
	title: string;
	/** Its placeholder art. */
	icon: React.ComponentType<{ className?: string }>;
	/** What's playing, for the buttons' labels: "brief", "scripture". */
	what: string;
}

const BRIEF_RECORDING: RecordingKind = { title: 'Daily Brief', icon: MEDIA_ICONS.brief, what: 'brief' };
const SCRIPTURE_RECORDING: RecordingKind = { title: "Today's scripture", icon: BookOpen, what: 'scripture' };

/**
 * The recording on a speaker or a group, as the music player shows what's playing: its art (bars
 * over it while it plays), its title, every speaker it's heard on (a group's leader first) and how far
 * along it is; Speakers (the music dialog's Speakers tab, over this one: who plays along, the group's
 * and each speaker's volume), Pause / Resume and Stop. "Starting…" from Play until the speaker reports
 * it playing (it reports a new item idle, like a pause, while it loads).
 */
const PlaybackBar: React.FC<{
	playback: BriefPlayback;
	starting: boolean;
	onStop: () => void;
	kind: RecordingKind;
}> = ({ playback, starting, onStop, kind }) => {
	const { callService } = useHassApi();
	// A pause or resume just tapped shows at once (here and in the music player) until it's reported
	const state = useShownState(playback.entityId, playback.state);
	const playing = state === 'playing';
	const now = useNow(playing);
	const position = briefPosition({ ...playback, state: playing ? 'playing' : 'paused' }, now);
	const duration = playback.duration;
	const [speakersOpen, setSpeakersOpen] = useState(false);
	const loading = starting && !playing;
	const grouped = playback.members.length > 1;
	const where = playback.members.join(' + ');
	const { what } = kind;

	return (
		<div className="flex shrink-0 items-center gap-3 rounded-lg border bg-card p-2">
			<span className="relative shrink-0">
				<Artwork fallback={kind.icon} className="size-12" />
				{playing && (
					<span className="absolute inset-0 flex items-end justify-end rounded-md bg-linear-to-tl from-black/60 via-transparent to-transparent p-1 text-white">
						<PlayingBars className="h-3" />
					</span>
				)}
			</span>
			<div className="flex min-w-0 flex-1 flex-col gap-1">
				<div className="flex items-baseline gap-2">
					<span className="flex min-w-0 flex-1 items-center gap-1.5 truncate font-semibold text-sm">
						{loading && <Loader2 className="size-3.5 shrink-0 animate-spin" />}
						<span className="truncate">{kind.title}</span>
					</span>
					<span className="shrink-0 text-muted-foreground text-xs tabular-nums">
						{formatTrackTime(position)}
						{duration ? ` / ${formatTrackTime(duration)}` : ''}
					</span>
				</div>
				{/* Where it's heard: every speaker of a group, so none plays it unnoticed */}
				<span className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs" title={where}>
					{grouped ? <Link className="size-3.5 shrink-0" /> : <Speaker className="size-3.5 shrink-0" />}
					<span className="truncate">
						{loading ? 'Starting on' : playing ? 'Playing on' : 'Paused on'} {where}
						{loading ? '…' : ''}
					</span>
				</span>
				<Progress
					value={duration ? (position / duration) * 100 : 0}
					className="h-1"
					aria-label={`Progress of the ${what}`}
				/>
			</div>
			<Button
				variant="outline"
				size="icon-lg"
				onClick={() => setSpeakersOpen(true)}
				aria-label={grouped ? `Speakers playing the ${what}: ${where}` : `Speakers playing the ${what}`}
				title="Speakers"
				className="relative"
			>
				<Speaker />
				{grouped && <CountBadge>{playback.members.length}</CountBadge>}
			</Button>
			<MusicDialog
				isOpen={speakersOpen}
				onClose={() => setSpeakersOpen(false)}
				initialPlayer={playback.entityId}
				initialTab="speakers"
			/>
			<Button
				variant="outline"
				size="icon-lg"
				onClick={() => requestPlayPause(callService, playback.entityId, !playing)}
				disabled={loading}
				aria-label={playing ? `Pause the ${what}` : `Resume the ${what}`}
				title={playing ? 'Pause' : 'Resume'}
			>
				{playing ? <Pause /> : <Play className="translate-x-px" />}
			</Button>
			<Button variant="outline" size="icon-lg" onClick={onStop} aria-label={`Stop the ${what}`} title="Stop">
				<Square className="scale-90 fill-current" />
			</Button>
		</div>
	);
};

/**
 * Where Play sends the recording: each speaker on its own and each group as one chip (named for all
 * its speakers, with bars while any of them plays something), as the music player lists them, since a
 * recording sent to a grouped speaker plays on its whole group; and Speakers, the music dialog's
 * Speakers tab for the picked one, to group speakers or split one off before playing. Labeled at its
 * left (above it on a phone).
 */
const PlayOn: React.FC<{
	targets: IntercomTarget[];
	picked: IntercomTarget | undefined;
	onPick: (target: IntercomTarget) => void;
}> = ({ targets, picked, onPick }) => {
	const [speakersOpen, setSpeakersOpen] = useState(false);
	return (
		<div className="flex min-w-0 grow basis-64 items-center gap-3 max-sm:basis-full max-sm:flex-col max-sm:items-stretch max-sm:gap-2">
			<span className="shrink-0 font-semibold text-muted-foreground text-xs uppercase tracking-wide">Play on</span>
			<div className="flex min-w-0 flex-1 items-center gap-2">
				<ChipRow role="group" aria-label="Play on" className="min-w-0">
					{targets.map((target) => {
						const isOn = target.id === picked?.id;
						const grouped = target.members.length > 1;
						const busy = target.members.some((m) => m.isPlaying);
						return (
							<button
								key={target.id}
								type="button"
								aria-pressed={isOn}
								data-state={isOn ? 'on' : 'off'}
								onClick={() => onPick(target)}
								aria-label={grouped ? `${target.name} (a group of ${target.members.length})` : target.name}
								title={
									grouped
										? `A group: the ${target.members.length} speakers hear it together. Split them in Speakers to play on one.`
										: undefined
								}
								className={toggleVariants({ variant: 'chip', size: 'xl' })}
							>
								{/* A group's mark, as the music player links its speakers */}
								{grouped && <Link />}
								{target.name}
								{busy && <PlayingBars className="h-3" />}
							</button>
						);
					})}
				</ChipRow>
				<Button
					variant="outline"
					size="xl"
					onClick={() => setSpeakersOpen(true)}
					disabled={!picked}
					aria-label={picked ? `Speakers: group or split ${picked.name}` : 'Speakers'}
					title="Group speakers, or split one off"
					className="shrink-0"
				>
					<Speaker />
					<span className="max-sm:hidden">Speakers</span>
				</Button>
				<MusicDialog
					isOpen={speakersOpen}
					onClose={() => setSpeakersOpen(false)}
					initialPlayer={picked?.id}
					initialTab="speakers"
				/>
			</div>
		</div>
	);
};

const without = (record: Record<string, number>, id: string) => {
	if (!(id in record)) return record;
	const next = { ...record };
	delete next[id];
	return next;
};

/**
 * A recording the dialog plays (the brief's, the scripture's) on the speakers: the speakers that
 * have it loaded (`recordingPlayback()`, matched by `file`), "Starting…" from Play until a speaker
 * reports it playing (or a while after the play script is done), and Stop, hidden at once while
 * the speaker still reports it.
 */
function useRecordingPlayback(
	file: string | undefined,
	duration: number | undefined,
	playScript: string,
	/** Where Play can send it (`intercomTargets()`), to name one still loading it. */
	targets: IntercomTarget[],
	/** The dialog is open: closed (it stays mounted), no speaker is scanned. */
	enabled: boolean,
) {
	const { callService } = useHassApi();
	const running = useEntity(playScript)?.state === 'on';
	const parkedNow = useParkedNow(enabled);
	const loaded = useHassSelector(
		(hass) => (enabled && hass ? recordingPlayback(hass.states, file, duration, parkedNow) : []),
		{ watch: BRIEF_PLAYBACK_WATCH },
	);
	// Speakers just stopped (epoch ms), hidden while they still report the recording
	const [stopped, setStopped] = useState<Record<string, number>>({});
	// Speakers Play was just sent to (epoch ms), "Starting…" until they report it playing
	const [startedAt, setStartedAt] = useState<Record<string, number>>({});

	// "Starting…" runs out on time: one re-render when the first one does, not one a second for the
	// whole dialog
	const [tick, setTick] = useState(() => Date.now());
	useEffect(() => {
		const times = Object.values(startedAt);
		if (times.length === 0) return;
		const timer = setTimeout(() => setTick(Date.now()), Math.max(0, Math.min(...times) + STARTING_MS - Date.now()));
		return () => clearTimeout(timer);
	}, [startedAt]);
	const isStarting = (id: string) => {
		const at = startedAt[id];
		return at !== undefined && (running || tick - at < STARTING_MS);
	};
	const playingIds = loaded.filter((p) => p.state === 'playing').map((p) => p.entityId);
	useEffect(() => {
		setStartedAt((current) => {
			let next = current;
			for (const id of Object.keys(current)) {
				if (playingIds.includes(id) || (!running && Date.now() - current[id] >= STARTING_MS)) next = without(next, id);
			}
			return next;
		});
	}, [playingIds.join('|'), running, tick]);

	const playbacks: BriefPlayback[] = loaded.filter((p) => {
		const at = stopped[p.entityId];
		return at === undefined || (p.state === 'playing' && Date.now() - at > STOPPED_MS);
	});
	// A speaker still loading the recording may report what it had before: show it starting anyway
	for (const id of Object.keys(startedAt)) {
		if (!isStarting(id) || playbacks.some((p) => p.entityId === id)) continue;
		const target = targets.find((t) => t.id === id);
		const members = target?.members.map((m) => m.name) ?? [id];
		playbacks.push({ entityId: id, name: target?.name ?? id, members, state: 'paused', duration });
	}

	return {
		playbacks,
		isStarting,
		/** Play was just sent to the speaker (a group's: its leader) */
		begin: (id: string) => {
			setStopped((current) => without(current, id));
			setStartedAt((current) => ({ ...current, [id]: Date.now() }));
		},
		/** Play didn't reach it */
		cancel: (id: string) => setStartedAt((current) => without(current, id)),
		stop: (p: BriefPlayback) => {
			setStartedAt((current) => without(current, p.entityId));
			setStopped((current) => ({ ...current, [p.entityId]: Date.now() }));
			callService('media_player', 'media_stop', { entity_id: p.entityId });
		},
	};
}

/** Whether today is the signed-in household member's birthday (the Birthdays calendar). */
function useMemberBirthday(): boolean {
	const name = useHassSelector(
		(hass) => (hass ? householdPerson(hass.states, hass.user?.id)?.attributes.friendly_name : undefined),
		{ watch: (id) => id.startsWith('person.') },
	);
	const birthdays = useBirthdays();
	return isBirthdayOf(birthdays, typeof name === 'string' ? name : undefined);
}

const AffirmationView: React.FC<{ affirmation?: DailyAffirmation; now: Date; birthday: boolean }> = ({
	affirmation,
	now,
	birthday,
}) =>
	affirmation ? (
		<div className="-mx-1 flex min-h-0 flex-1 flex-col overflow-y-auto px-1">
			{/* The words fill the tab, centered: they're all there is to read here */}
			<Card className="min-h-min flex-1 items-center justify-center gap-0 px-6 py-10 short:py-6 text-center">
				<figure className="flex max-w-3xl flex-col items-center gap-6 short:gap-3">
					{/* On their birthday (this morning's opens with a happy birthday), the cupcake */}
					{birthday ? (
						<HolidayCharacter id="birthday" animated className="size-12" />
					) : (
						<span className="flex size-12 items-center justify-center rounded-lg bg-chart-5/10 text-chart-5">
							<Heart className="size-6" />
						</span>
					)}
					<blockquote className="wrap-break-word text-balance font-medium text-2xl leading-snug sm:text-3xl xl:text-4xl xl:leading-tight">
						{affirmation.text}
					</blockquote>
					<figcaption className="text-muted-foreground text-sm">{formatWhen(affirmation.at, now)}</figcaption>
				</figure>
			</Card>
		</div>
	) : (
		<EmptyState icon={<HolidayPeek className="size-10" fallback={<Heart className="size-10" />} />}>
			No affirmation yet. A new one arrives every morning at 7.
		</EmptyState>
	);

/** The Daily dialog's tabs. */
export type DailyBriefTab = 'brief' | 'affirmation' | 'study';

/** {@link DailyBriefDialog}'s props. */
export interface DailyBriefDialogProps {
	/** Whether the dialog is open. */
	isOpen: boolean;
	/** Called when it's dismissed. */
	onClose: () => void;
	/** The tab it opens on (the affirmation notification's link opens `affirmation`); the brief by default. */
	tab?: DailyBriefTab;
}

/**
 * The daily brief (built at 7 AM: weather, today's calendar, local, national and world news, what's trending on X), with
 * Play on a picked speaker or speaker group (remembered per device; a grouped speaker is picked as its
 * group, which is where it would be heard; Speakers groups or splits them first): the brief's
 * recording, shown as the music player shows what's playing, with Speakers, Pause / Resume and Stop and Refresh to build it again; a Study tab with today's scripture
 * and this week's Come, Follow Me lesson (`StudyView`). A household member signed in also gets a
 * Daily Affirmation tab: their own latest one (`useDailyAffirmation()`).
 */
export const DailyBriefDialog: React.FC<DailyBriefDialogProps> = ({ isOpen, onClose, tab: openTab = 'brief' }) => {
	const { callService, waitFor } = useHassApi();
	const brief = useDailyBrief();
	const busy = useBusy();
	const generating = useEntity(GENERATE_SCRIPT)?.state === 'on';
	const starting = useEntity(PLAY_SCRIPT)?.state === 'on';
	const recording = useEntity(AUDIO_SCRIPT)?.state === 'on';
	const startingScripture = useEntity(SCRIPTURE_PLAY_SCRIPT)?.state === 'on';
	const audio = brief?.audio;
	const speakers = useHassSelector((hass) => (isOpen && hass ? discoverIntercomSpeakers(hass.states, hass) : []), {
		watch: ['media_player'],
	});
	// Each speaker on its own and each group as one, as they're grouped now
	const targets = intercomTargets(speakers.filter((s) => s.available));
	const briefAudio = useRecordingPlayback(
		audio && briefAudioFile(audio.url),
		audio?.duration,
		PLAY_SCRIPT,
		targets,
		isOpen,
	);
	const scriptureAudio = useRecordingPlayback(SCRIPTURE_AUDIO_FILE, undefined, SCRIPTURE_PLAY_SCRIPT, targets, isOpen);
	const [speaker, setSpeaker] = useState(readSpeaker);
	const [now, setNow] = useState(() => new Date());
	const affirmation = useDailyAffirmation();
	const birthday = useMemberBirthday();
	const [tab, setTab] = useState<DailyBriefTab>(openTab);
	// The wall panels (no household member signed in) have no affirmation
	const shown = affirmation === null && tab === 'affirmation' ? 'brief' : tab;

	useEffect(() => {
		if (isOpen) {
			setNow(new Date());
			setTab(openTab);
		}
	}, [isOpen, openTab]);

	// The remembered speaker's group (or the speaker) while it's around, else the first
	const target = briefTarget(targets, speaker);

	const pickTarget = (picked: IntercomTarget) => {
		setSpeaker(picked.id);
		writeStored(SPEAKER_KEY, picked.id);
	};

	/** Whether Play may go ahead: a speaker playing its TV's sound asks first. */
	const confirmTargets = async (picked: IntercomTarget) => {
		const tv = picked.members.find((m) => m.tvAudio);
		return !tv || (await confirmTvTakeover(tv.name));
	};
	// A group by its leader (its first speaker): the recording goes on the leader's queue, which the
	// whole group plays; one call per group, so a group never starts it twice
	const targetSpeakers = (picked: IntercomTarget) => [picked.id];

	// Both scripts run for a while; their buttons stay busy until each reports it's running, then
	// while it runs
	const start = (key: string, script: string, variables?: Record<string, unknown>) =>
		busy.run(key, async () => {
			// The caller reports a failure (its own toast, at once rather than after the wait)
			const data = variables ? { entity_id: script, variables } : { entity_id: script };
			const sent = await callService('script', 'turn_on', data, { errors: 'throw' }).then(
				() => true,
				() => false,
			);
			return sent && waitFor((hass) => hass.states[script]?.state === 'on');
		});

	const play = async () => {
		if (!target || !(await confirmTargets(target))) return;
		const id = target.id;
		briefAudio.begin(id);
		const started = await start('play', PLAY_SCRIPT, { target_speakers: targetSpeakers(target) });
		if (!started) {
			briefAudio.cancel(id);
			toast.error("Couldn't play the brief", { description: target.name });
		}
	};

	const refresh = async () => {
		const started = await start('refresh', GENERATE_SCRIPT);
		if (!started) toast.error("Couldn't refresh the brief");
	};

	const playScripture = async () => {
		if (!target || !(await confirmTargets(target))) return;
		const id = target.id;
		scriptureAudio.begin(id);
		const started = await start('scripture', SCRIPTURE_PLAY_SCRIPT, { target_speakers: targetSpeakers(target) });
		if (!started) {
			scriptureAudio.cancel(id);
			toast.error("Couldn't play today's scripture", { description: target.name });
		}
	};

	// Where both tabs play (one pick, remembered per device)
	const playOn = <PlayOn targets={targets} picked={target} onPick={pickTarget} />;

	const refreshing = generating || busy.isBusy('refresh');
	const current = brief && isBriefCurrent(brief, now);

	return (
		<Dialog open={isOpen} onOpenChange={(value) => !value && onClose()}>
			<DialogContent size="workspace" showCloseButton={false}>
				<Tabs
					value={shown}
					onValueChange={(value) => setTab(value as DailyBriefTab)}
					className="flex min-h-0 flex-1 flex-col gap-4 short:gap-2"
				>
					{/* One row inside the dialog's padding: the title, the tabs and the close button, centered on
					    one line and ending at the content's edge (on phones the tabs take a row of their own) */}
					<DialogHeader className="shrink-0 flex-row flex-wrap items-center justify-start gap-3 text-left max-sm:px-0 sm:pr-0 touch:sm:pr-0">
						<div className="flex min-w-0 flex-1 flex-col gap-1">
							<DialogTitle>Daily</DialogTitle>
							<DialogDescription className="short:hidden">
								{shown === 'study'
									? "Today's scripture and this week's Come, Follow Me lesson"
									: shown === 'affirmation'
										? affirmation
											? isAffirmationCurrent(affirmation, now)
												? birthday
													? 'Happy birthday! Your affirmation for today'
													: 'Your affirmation for today'
												: `Your affirmation from ${formatWhen(affirmation.at, now)}`
											: 'A new affirmation every morning'
										: brief
											? `${brief.date} · Updated ${formatBriefUpdated(brief, now)}`
											: 'Weather, calendar and news'}
							</DialogDescription>
						</div>
						<TabsList className="max-sm:order-last">
							<TabsTrigger value="brief" className="px-4">
								<Newspaper />
								Brief
							</TabsTrigger>
							{affirmation !== null && (
								<TabsTrigger value="affirmation" className="px-4">
									<Heart />
									Affirmation
								</TabsTrigger>
							)}
							<TabsTrigger value="study" className="px-4">
								<BookOpen />
								Study
							</TabsTrigger>
						</TabsList>
						<DialogClose />
					</DialogHeader>

					<TabsContent value="affirmation" className="flex min-h-0 flex-col">
						<AffirmationView affirmation={affirmation ?? undefined} now={now} birthday={birthday} />
					</TabsContent>

					<TabsContent value="study" className="flex min-h-0 flex-col">
						<StudyView
							active={isOpen}
							playOn={playOn}
							onPlay={playScripture}
							playing={startingScripture || busy.isBusy('scripture')}
							canPlay={!!target}
							playback={scriptureAudio.playbacks.map((p) => (
								<PlaybackBar
									key={p.entityId}
									playback={p}
									starting={scriptureAudio.isStarting(p.entityId)}
									onStop={() => scriptureAudio.stop(p)}
									kind={SCRIPTURE_RECORDING}
								/>
							))}
						/>
					</TabsContent>

					<TabsContent value="brief" className="flex min-h-0 flex-col gap-4 short:gap-2">
						{brief && !current && (
							<Alert variant="warning" className="shrink-0">
								<AlertDescription>
									This brief is from {formatBriefUpdated(brief, now)}. Refresh for today's.
								</AlertDescription>
							</Alert>
						)}
						{brief ? (
							// The day (weather, calendar) in a strip over the news, which takes the height that's
							// left; it all scrolls together when it needs more
							<div className="-mx-1 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-1">
								<div className="grid shrink-0 gap-3 md:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
									<WeatherSection weather={brief.weather} />
									<TodaySection events={brief.events} />
								</div>
								<div className="grid min-h-min shrink-0 gap-3 sm:grid-cols-2 xl:flex-1 xl:grid-cols-4">
									<NewsSection icon={MapPin} tone="text-foreground" title="Local" stories={brief.news.local} />
									<NewsSection icon={Flag} tone="text-foreground" title="National" stories={brief.news.national} />
									<NewsSection icon={Globe} tone="text-foreground" title="World" stories={brief.news.world} />
									<NewsSection
										icon={IconX}
										tone="size-4.5 text-foreground"
										title="Trending"
										stories={brief.news.trending}
									/>
								</div>
							</div>
						) : (
							<EmptyState icon={<HolidayPeek className="size-10" fallback={<Newspaper className="size-10" />} />}>
								{refreshing ? 'Putting together the brief…' : 'No brief yet. It arrives every morning at 7.'}
							</EmptyState>
						)}

						{briefAudio.playbacks.map((p) => (
							<PlaybackBar
								key={p.entityId}
								playback={p}
								starting={briefAudio.isStarting(p.entityId)}
								onStop={() => briefAudio.stop(p)}
								kind={BRIEF_RECORDING}
							/>
						))}

						{/* On a phone's full-screen dialog the actions sit at the bottom edge */}
						<div className="mt-auto flex shrink-0 flex-wrap items-center gap-2 border-t pt-3">
							{brief && playOn}
							{/* On phones the buttons share the dialog's full width */}
							<div className="ml-auto flex gap-2 max-sm:w-full max-sm:*:flex-1">
								<Button variant="outline" size="xl" onClick={refresh} loading={refreshing}>
									<RefreshCw />
									{brief ? 'Refresh' : 'Create brief'}
								</Button>
								{brief && (
									<Button
										size="xl"
										onClick={play}
										loading={starting || busy.isBusy('play')}
										disabled={!target}
										title={recording || (starting && !audio) ? 'Recording the brief…' : undefined}
									>
										<Play />
										Play
									</Button>
								)}
							</div>
						</div>
					</TabsContent>
				</Tabs>
			</DialogContent>
		</Dialog>
	);
};

/** {@link DailyBriefDialog}, as the default export `lazy()` loads. */
export default DailyBriefDialog;
