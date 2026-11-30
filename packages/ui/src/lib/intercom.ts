/**
 * The intercom: which speakers can take an announcement, how a voice clip or a text message gets
 * to them (and to TVs), and the quick messages for speakers and phones.
 *
 * @module
 */
import type { HassEntity, HomeAssistant } from '../types/homeassistant';
import { INTEGRATION } from './household';
import { entityArea } from './lights';
import { isSpeaker, isTvAudio } from './music';
import { callForResponse } from './service-calls';
import { speakWithFallback } from './tts';
import { isUnavailable } from './values';
import { encodeWav } from './wav';

/** A speaker the intercom can announce on. */
export interface IntercomSpeaker {
	/** The speaker's `media_player` entity id. */
	entityId: string;
	/** Its friendly name, else its object id with spaces. */
	name: string;
	/** False while Home Assistant reports it unavailable or unknown. */
	available: boolean;
	/** Whether it's playing something now. */
	isPlaying: boolean;
	/** Playing its TV's sound (a soundbar on its TV input): left out of announcements. */
	tvAudio: boolean;
	/** Its group, leader first (`group_members`); empty when it's on its own. */
	groupMembers: string[];
}

/**
 * One row of the Messages dialog's speakers: a speaker on its own, or a whole group (Music
 * Assistant's or Sonos's), which hears a message as one: the integration plays it on all of it.
 */
export interface IntercomTarget {
	/** The row's key: the speaker's, or the group leader's entity id. */
	id: string;
	/** The speaker's name, or the group's members' names ("Kitchen + Library"). */
	name: string;
	/** The speakers it is: one, or the group's, leader first. */
	members: IntercomSpeaker[];
}

/**
 * The speakers as the dialog's rows: each group once (where its first listed member was), its
 * members in the group's order; a speaker on its own as itself. Only listed speakers count: one
 * of a group the house didn't pick isn't added.
 */
export function intercomTargets(speakers: IntercomSpeaker[]): IntercomTarget[] {
	const byId = new Map(speakers.map((s) => [s.entityId, s]));
	const placed = new Set<string>();
	const targets: IntercomTarget[] = [];
	for (const speaker of speakers) {
		if (placed.has(speaker.entityId)) continue;
		const group =
			speaker.groupMembers.length > 1
				? speaker.groupMembers.flatMap((id) => {
						const member = byId.get(id);
						return member && !placed.has(id) ? [member] : [];
					})
				: [];
		const members = group.length > 1 ? group : [speaker];
		for (const member of members) placed.add(member.entityId);
		targets.push({
			id: members[0].entityId,
			name: members.map((m) => m.name).join(' + '),
			members,
		});
	}
	return targets;
}

/** Where an announcement goes and how it sounds. */
export interface BroadcastOptions {
	/** The speakers' `media_player` entity ids, each sent the announcement (grouped or not). */
	speakers: string[];
	/**
	 * TVs to say it on too (Raineworks TV's `media_player`s): spoken over whatever's on, the show
	 * ducking, and shown as a card sized to the message. A TV in the room of one of the speakers
	 * only shows it (`tvDelivery`). The volume and chime are the speakers': a TV keeps its own
	 * volume, so a message is never louder than what's on.
	 */
	tvs?: string[];
	/** Announcement volume, 0-100. */
	volume: number;
	/** Play the chime first (the holiday's sound in a holiday's days). */
	chime: boolean;
}

// Clips staged in HA local media are removed after they've had time to play
const RECORDING_CLEANUP_MS = 60000;
/** How old a clip in local media gets before `purgeStaleRecordings` sweeps it (the timed cleanup missed it). */
export const RECORDING_MAX_AGE_MS = 10 * 60 * 1000;

/** Whether a `media_player` is a TV (its device class, or Raineworks TV's): TVs are picked apart. */
const isTvPlayer = (s: HassEntity, hass?: Pick<HomeAssistant, 'entities' | 'devices'> | null) =>
	s.attributes.device_class === 'tv' || hass?.entities?.[s.entity_id]?.platform === 'googletv';

/** `MediaPlayerEntityFeature.MEDIA_ANNOUNCE`: the player plays an announcement over its music itself. */
const MEDIA_ANNOUNCE = 1048576;

/** Whether a player plays announcements: the only kind an announcement goes to. */
export const playsAnnouncements = (s: HassEntity): boolean =>
	(Number(s.attributes.supported_features) & MEDIA_ANNOUNCE) !== 0;

/**
 * The speakers an announcement can go to. The ones the house picked (`chosen`, the integration's
 * Messages speakers), in that order; else every `media_player` that plays announcements and isn't a
 * TV, by name. Where Music Assistant is in use, its players only: it wraps each speaker in one of its
 * own, so the speaker's own entity would list it twice. Browser players and hidden ones are left out
 * (`isSpeaker`).
 */
export function discoverIntercomSpeakers(
	states: Record<string, HassEntity>,
	hass?: Pick<HomeAssistant, 'entities' | 'devices'> | null,
	chosen?: readonly string[],
): IntercomSpeaker[] {
	const toSpeaker = (s: HassEntity): IntercomSpeaker => ({
		entityId: s.entity_id,
		name: s.attributes.friendly_name || s.entity_id.replace('media_player.', '').replace(/_/g, ' '),
		available: !isUnavailable(s.state),
		isPlaying: s.state === 'playing',
		tvAudio: isTvAudio(s.attributes),
		groupMembers: Array.isArray(s.attributes.group_members) ? s.attributes.group_members.map(String) : [],
	});
	if (chosen?.length) {
		return chosen.flatMap((id) => {
			const state = states[id];
			return state && playsAnnouncements(state) ? [toSpeaker(state)] : [];
		});
	}
	const players = Object.values(states).filter(
		(s) =>
			s.entity_id.startsWith('media_player.') &&
			playsAnnouncements(s) &&
			!isTvPlayer(s, hass) &&
			isSpeaker(s.entity_id, hass),
	);
	const music = players.filter(
		(s) => s.attributes.mass_player_type !== undefined || s.attributes.app_id === 'music_assistant',
	);
	return (music.length > 0 ? music : players).map(toSpeaker).sort((a, b) => a.name.localeCompare(b.name));
}

const RECORDING_NAME = /^intercom_(\d+)\.wav$/;
const LOCAL_MEDIA = 'media-source://media_source/local';

/**
 * Base for clip URLs handed to the speakers. Prefer HA's external URL: it is the route
 * Music Assistant (on the HA host) is known to reach; internal hostnames may resolve to a
 * proxy it can't use.
 */
const clipBaseUrl = (hass: HomeAssistant) => hass.config?.external_url || window.location.origin;

/** The integration's clip upload (any signed-in user), when it's loaded. */
export const CLIP_UPLOAD_PATH = `/api/${INTEGRATION}/clips`;

/** Whether the raineworks_dashboards integration takes the clips (it uploads, signs and deletes them). */
export const integrationTakesClips = (hass: Pick<HomeAssistant, 'config'>) =>
	!!hass.config?.components?.includes(INTEGRATION);

/**
 * Stage a clip where the speakers can fetch it: the integration's clip upload (any signed-in user;
 * it signs the URL and deletes the clip after ten minutes), else Home Assistant's local media
 * (admins only, deleted after RECORDING_CLEANUP_MS and by purgeStaleRecordings).
 */
async function stageRecording(hass: HomeAssistant, wav: Blob): Promise<string> {
	if (!hass.fetchWithAuth || !hass.callWS) throw new Error('Home Assistant connection not ready');
	if (integrationTakesClips(hass)) {
		const upload = await hass.fetchWithAuth(CLIP_UPLOAD_PATH, {
			method: 'POST',
			body: wav,
			headers: { 'Content-Type': 'audio/wav' },
		});
		if (!upload.ok) throw new Error(`Upload failed (HTTP ${upload.status})`);
		const { url } = (await upload.json()) as { url?: string };
		if (!url) throw new Error('Upload gave no URL');
		return `${clipBaseUrl(hass)}${url}`;
	}

	const filename = `intercom_${Date.now()}.wav`;
	const form = new FormData();
	form.append('media_content_id', LOCAL_MEDIA);
	form.append('file', wav, filename);

	const upload = await hass.fetchWithAuth('/api/media_source/local_source/upload', { method: 'POST', body: form });
	if (upload.status === 401) throw new Error('Voice messages require a Home Assistant admin user');
	if (!upload.ok) throw new Error(`Upload failed (HTTP ${upload.status})`);
	const { media_content_id: uploadedId } = (await upload.json()) as { media_content_id?: string };
	const mediaContentId = (uploadedId || `${LOCAL_MEDIA}/${filename}`).replace('local//', 'local/');

	const resolved = await hass.callWS<{ url?: string }>({
		type: 'media_source/resolve_media',
		media_content_id: mediaContentId,
	});
	if (!resolved?.url) throw new Error('Failed to resolve uploaded audio');

	// Best effort; purgeStaleRecordings catches anything this misses (e.g. the page closed)
	setTimeout(() => {
		hass.callWS?.({ type: 'media_source/local_source/remove', media_content_id: mediaContentId }).catch(() => {});
	}, RECORDING_CLEANUP_MS);

	return resolved.url.startsWith('http') ? resolved.url : `${clipBaseUrl(hass)}${resolved.url}`;
}

/**
 * The speakers an announcement goes to: every one picked, once each, grouped or not. Music
 * Assistant plays an announcement on the player it's sent to, and a native one (a Sonos audio
 * clip) on that speaker alone, so sending it to a group's leader only left the rest of the group
 * silent. Members of one group play it one after another (Music Assistant locks the group).
 */
export function announceTargets(_states: Record<string, HassEntity | undefined>, speakers: string[]): string[] {
	return [...new Set(speakers)];
}

/** Raineworks TV's card for a message: its size, and how long it stays up (seconds). */
export interface TvCard {
	size: 'compact' | 'medium' | 'large';
	duration: number;
}

/** The longest message the one-line compact card shows whole. */
export const TV_COMPACT_MAX = 40;
/** The longest message the medium card shows whole (its three lines); longer ones get the large card. */
export const TV_MEDIUM_MAX = 110;

/**
 * The card a message gets on a TV: compact for a few words, medium, or large for a long one, up
 * long enough to read (about three words a second, 6 to 30 seconds).
 */
export function tvCard(message: string): TvCard {
	const text = message.trim();
	const words = text.split(/\s+/).filter(Boolean).length;
	const size = text.length <= TV_COMPACT_MAX ? 'compact' : text.length <= TV_MEDIUM_MAX ? 'medium' : 'large';
	return { size, duration: Math.min(30, Math.max(6, Math.round(4 + words / 3))) };
}

/** Which TVs speak a message, and which only show it (a picked speaker in their room says it). */
export interface TvDelivery {
	speak: string[];
	show: string[];
}

/**
 * Split the picked TVs by room (Home Assistant's areas, an entity's own else its device's): a TV
 * in the same room as a picked speaker only shows the message, leaving the speaker to say it, so
 * the room doesn't hear it twice. A TV with no picked speaker in its room says it, as before.
 */
export function tvDelivery(
	registries: Pick<HomeAssistant, 'entities' | 'devices'>,
	tvs: string[],
	speakers: string[],
): TvDelivery {
	const rooms = new Set(speakers.map((id) => entityArea(registries, id)).filter(Boolean));
	const delivery: TvDelivery = { speak: [], show: [] };
	for (const tv of tvs) {
		const room = entityArea(registries, tv);
		(room && rooms.has(room) ? delivery.show : delivery.speak).push(tv);
	}
	return delivery;
}

/** The integration's announce, when it's new enough to sync the speakers and take a clip and named TVs. */
const announceSyncs = (hass: Pick<HomeAssistant, 'services'>) => {
	const announce = hass.services?.[INTEGRATION]?.announce as { fields?: Record<string, unknown> } | undefined;
	return !!announce?.fields?.sync;
};

/** Why the integration's announce played nowhere, as the dialog says it. */
const SKIPPED: Record<string, string> = {
	no_speakers: 'none of them can play it right now',
	quiet_hours: "it's quiet hours",
	no_speech: "the voice couldn't say it",
};

/** An announcement the integration played nowhere; its message says why, as the dialog shows it. */
export class AnnouncementSkipped extends Error {
	constructor(readonly reason: string) {
		super(`Not announced: ${SKIPPED[reason] ?? reason}`);
		this.name = 'AnnouncementSkipped';
	}
}

/**
 * The integration's announce, waiting for its answer: rejects with `AnnouncementSkipped` when it
 * played nowhere (it answers `skipped` rather than failing), so a message that went nowhere is
 * never reported sent.
 */
async function integrationAnnounce(hass: HomeAssistant, data: Record<string, unknown>): Promise<void> {
	if (!hass.callWS) {
		await hass.callService(INTEGRATION, 'announce', data);
		return;
	}
	const answer = await callForResponse<{ skipped?: string }>(hass, INTEGRATION, 'announce', data);
	if (answer?.skipped) throw new AnnouncementSkipped(answer.skipped);
}

/** Whether the TVs take a card (Raineworks TV's googletv.notify). */
const tvsShowCards = (hass: Pick<HomeAssistant, 'services'>) => !!hass.services?.googletv?.notify;

/**
 * How a message reaches the picked TVs, as `broadcastText` and `broadcastRecording` send it (and the
 * Messages dialog labels it): split by room (`tvDelivery`) when the TVs take a card, so a TV in a
 * picked speaker's room stays silent (a text message shows on it; a voice clip leaves it be); else
 * every TV speaks, since one couldn't show it alone.
 */
export function tvRouting(
	hass: Pick<HomeAssistant, 'services' | 'entities' | 'devices'>,
	tvs: string[],
	speakers: string[],
): TvDelivery {
	return tvsShowCards(hass) ? tvDelivery(hass, tvs, speakers) : { speak: tvs, show: [] };
}

/** Show a message on TVs as a card sized to it (compact: the message is its one line). */
function showOnTvs(hass: HomeAssistant, tvs: string[], message: string): Promise<unknown> {
	const { size, duration } = tvCard(message);
	const text = message.trim();
	return hass.callService('googletv', 'notify', {
		entity_id: tvs,
		...(size === 'compact' ? { title: text } : { title: 'Announcement', message: text }),
		icon: 'mdi:bullhorn',
		size,
		duration,
	});
}

/**
 * Upload a voice clip (the integration's clip upload, else HA local media) and announce it on the
 * selected speakers and TVs: through the integration's announce when it syncs (the chime joined to
 * it, the idle speakers in sync), else as Home Assistant's own announcement on each (no chime).
 * Either way the TVs are `tvRouting`'s: when they take a
 * card, a TV in a picked speaker's room is left out (the speaker plays it); else every TV picked plays it.
 * @param samples Mono samples in -1…1, encoded to a WAV with a short silence at each end.
 * @throws When the connection isn't ready, the upload fails (local media needs an admin), or a
 *   service call fails.
 */
export async function broadcastRecording(
	hass: HomeAssistant,
	samples: Float32Array,
	sampleRate: number,
	{ speakers, tvs = [], volume, chime }: BroadcastOptions,
): Promise<void> {
	// A TV in a picked speaker's room leaves the clip to the speaker
	const { speak } = tvRouting(hass, tvs, speakers);
	if (speakers.length === 0 && speak.length === 0) return;

	// 200ms head lets speaker DACs un-mute; 500ms tail avoids cutting off the last word
	const wav = new Blob([encodeWav(samples, sampleRate, 0.2, 0.5)], { type: 'audio/wav' });
	const url = await stageRecording(hass, wav);

	if (announceSyncs(hass)) {
		// The integration joins the chime (the holiday's, the house's or its own) to the clip
		await integrationAnnounce(hass, {
			url,
			speakers,
			volume,
			chime,
			quiet_hours: false,
			tvs: speak.length > 0 ? speak : false,
			sync: true,
		});
		return;
	}

	await Promise.all([
		// Home Assistant's own announcement (the speaker's music lowers and comes back), at the
		// message's volume where the player takes one (Music Assistant's field, then Sonos's), with
		// Music Assistant's chime where it's in use (nothing joins ours to the clip here)
		speakers.length > 0 &&
			hass.callService('media_player', 'play_media', {
				entity_id: announceTargets(hass.states, speakers),
				media_content_type: 'music',
				media_content_id: url,
				announce: true,
				extra: { announce_volume: volume, volume, use_pre_announce: chime },
			}),
		// The TVs play it as an announcement over what's on (the URL is signed, so they can load it)
		speak.length > 0 &&
			hass.callService('media_player', 'play_media', {
				entity_id: speak,
				media_content_type: 'music',
				media_content_id: url,
				announce: true,
			}),
	]);
}

/**
 * Delete intercom clips (intercom_<epoch ms>.wav) older than maxAgeMs from HA local media.
 * The filename carries its upload time, so no file metadata is needed. Admin only.
 * @returns How many clips it deleted: 0 for non-admins, or when the integration takes the clips.
 */
export async function purgeStaleRecordings(
	hass: HomeAssistant,
	maxAgeMs = RECORDING_MAX_AGE_MS,
	now = Date.now(),
): Promise<number> {
	// The integration deletes its own clips; local media needs an admin
	if (!hass.callWS || !hass.user?.is_admin || integrationTakesClips(hass)) return 0;
	const listing = await hass.callWS<{ children?: { title: string; media_content_id: string }[] }>({
		type: 'media_source/browse_media',
		media_content_id: LOCAL_MEDIA,
	});
	const stale = (listing.children ?? []).filter((item) => {
		const match = RECORDING_NAME.exec(item.title);
		return match && now - Number(match[1]) > maxAgeMs;
	});
	await Promise.all(
		stale.map((item) =>
			hass.callWS?.({ type: 'media_source/local_source/remove', media_content_id: item.media_content_id }),
		),
	);
	return stale.length;
}

/**
 * Speak a text announcement. Prefers the integration's announce, then script.play_announcement (the
 * house's own script), then plain tts.speak per speaker. A person
 * asked for it (the intercom, the kitchen timer), so it plays during the script's quiet hours too.
 *
 * The TVs: each shows the message as a card sized to it, and those with no picked speaker in their
 * room also say it (`tvDelivery`). Through an integration that syncs, it plays their speech as a
 * plain clip (no text of its own, so the card is the only text); else each says it with
 * text-to-speech, which shows the message on its own small pill.
 */
export async function broadcastText(
	hass: HomeAssistant,
	message: string,
	{ speakers, tvs = [], volume, chime }: BroadcastOptions,
): Promise<void> {
	const { speak, show } = tvRouting(hass, tvs, speakers);
	const viaIntegration = tvsShowCards(hass) && announceSyncs(hass);
	const shown = viaIntegration ? [...speak, ...show] : show;
	await Promise.all([
		shown.length > 0 && showOnTvs(hass, shown, message),
		(speakers.length > 0 || (viaIntegration && speak.length > 0)) &&
			announceText(hass, message, { speakers, volume, chime }, viaIntegration ? speak : []),
		// The TVs speak it over what's on in the house's voice (Raineworks TV plays text-to-speech as
		// an announcement)
		...(viaIntegration ? [] : speak).map((tv) =>
			speakWithFallback((data) => hass.callService('tts', 'speak', data), tv, message, hass.states),
		),
	]);
}

/**
 * Text on the speakers, through the first way that works. `tvs` go with it to the
 * integration's announce (only one that syncs is given any); if that fails, they say it themselves.
 */
async function announceText(
	hass: HomeAssistant,
	message: string,
	{ speakers, volume, chime }: BroadcastOptions,
	tvs: string[] = [],
): Promise<void> {
	// The integration's announce (the house's voice, a holiday's chime), a person's own: no quiet hours
	if (hass.services?.[INTEGRATION]?.announce) {
		const data = {
			message,
			speakers,
			volume,
			chime,
			quiet_hours: false,
			// Only the TVs picked in the intercom, never every TV that's on (the kitchen timer)
			tvs: tvs.length > 0 ? tvs : false,
		};
		// One that syncs is the way: its failure is the message's (another way could play it twice,
		// on speakers that already heard part of it)
		if (announceSyncs(hass)) return integrationAnnounce(hass, { ...data, sync: true });
		try {
			await hass.callService(INTEGRATION, 'announce', data);
			return;
		} catch (err) {
			console.warn('[Intercom] raineworks_dashboards.announce failed:', err);
		}
	}
	await Promise.all(
		tvs.map((tv) => speakWithFallback((data) => hass.callService('tts', 'speak', data), tv, message, hass.states)),
	);
	// Only TVs: the other ways would fall back to the house's own speakers
	if (speakers.length === 0) return;

	if (hass.services?.script?.play_announcement) {
		try {
			await hass.callService('script', 'play_announcement', {
				message,
				target_speakers: speakers,
				volume,
				cache: false,
				use_pre_announce: chime,
				quiet_hours: false,
				// The TVs only when picked in the intercom (sent separately), never from the kitchen timer
				tvs: false,
			});
			return;
		} catch (err) {
			console.warn('[Intercom] script.play_announcement failed:', err);
		}
	}

	for (const speaker of speakers) {
		await speakWithFallback((data) => hass.callService('tts', 'speak', data), speaker, message, hass.states);
	}
}

/** What an announcement goes to: "Kitchen", "2 speakers", "2 speakers and Master Suite TV". */
export function intercomTargetLabel(speakers: string[], tvs: string[], name: (id: string) => string): string {
	const one = (ids: string[], noun: string) =>
		ids.length === 1 ? name(ids[0]) : ids.length > 1 ? `${ids.length} ${noun}` : undefined;
	return [one(speakers, 'speakers'), one(tvs, 'TVs')].filter(Boolean).join(' and ') || 'nothing';
}

/**
 * The longest message the intercom sends to a phone: about what the iPhone lock screen and
 * Android's collapsed notification show without cutting it off.
 */
export const PHONE_MESSAGE_MAX = 150;

/** A set of quick messages under one heading: a category chip picks which set shows. */
export interface PresetCategory<T> {
	id: string;
	label: string;
	presets: T[];
	/** The picker opens on it, whatever was picked before (a holiday's, in its days). */
	featured?: boolean;
}

/** A quick announcement: the chip's label, and what the speakers say. */
export interface AnnouncementPreset {
	label: string;
	message: string;
}

/** Quick announcements for the speakers, by category; the fun ones are meant to get a laugh. */
export const ANNOUNCEMENT_PRESETS: PresetCategory<AnnouncementPreset>[] = [
	{
		id: 'meals',
		label: 'Meals',
		presets: [
			{ label: 'Dinner is ready', message: 'Dinner is ready, please come to the kitchen!' },
			{ label: 'Breakfast is ready', message: 'Breakfast is ready, come and eat!' },
			{ label: 'Lunch is ready', message: 'Lunch is ready, please come to the kitchen.' },
			{ label: 'Come set the table', message: 'Can someone please come help set the table?' },
			{ label: 'Snack time', message: 'Snack time! Come to the kitchen.' },
			{ label: 'Dessert is served', message: 'Dessert is served! Come get it while it lasts.' },
		],
	},
	{
		id: 'family',
		label: 'Family',
		presets: [
			{ label: 'Come here please', message: 'Can someone please come here for a moment?' },
			{ label: 'Family meeting', message: 'Family meeting in the living room now, please!' },
			{ label: 'Family prayer', message: 'Time for family prayer, please come to the living room.' },
			{ label: 'Someone at the door', message: 'Someone is at the front door!' },
			{ label: 'Leaving in 5 minutes', message: 'We are leaving in five minutes, please get ready.' },
			{ label: 'Shoes on, we’re leaving', message: 'Shoes on and out to the car, we are leaving now!' },
			{ label: 'Help with groceries', message: 'Groceries are here! Please come help carry them in.' },
			{ label: 'Movie time', message: 'Movie time! Head down to the theater room.' },
		],
	},
	{
		id: 'chores',
		label: 'Chores',
		presets: [
			{ label: 'Feed the pets', message: 'Please feed Chai and Rue their food.' },
			{ label: 'Clean up time', message: 'Clean up time! Please pick up your things.' },
			{ label: 'Tidy your room', message: 'Please go tidy up your room.' },
			{ label: 'Unload the dishwasher', message: 'The dishwasher is clean, please unload it.' },
			{ label: 'Take out the garbage', message: 'Please take out the garbage.' },
			{ label: 'Laundry is done', message: 'The laundry is done, please come switch it over.' },
			{ label: 'Homework time', message: 'Homework time! Please get started on your homework.' },
		],
	},
	{
		id: 'bedtime',
		label: 'Bedtime',
		presets: [
			{ label: 'Time for bed', message: 'Time to wind down and get ready for bed.' },
			{ label: 'Lights out in 10', message: 'Lights out in ten minutes!' },
			{ label: 'Brush your teeth', message: 'Time to brush your teeth and get your pajamas on.' },
			{ label: 'Quiet please', message: 'Quiet please, someone is sleeping.' },
			{ label: 'Rise and shine', message: 'Good morning! Rise and shine, time to get up.' },
		],
	},
	{
		id: 'fun',
		label: 'Fun',
		presets: [
			{ label: 'Dance party!', message: 'Emergency dance party! Everyone to the kitchen, now!' },
			{ label: 'The floor is lava', message: 'Attention: the floor is lava. Repeat, the floor is lava!' },
			{
				label: 'Captain speaking',
				message:
					'This is your captain speaking. We are beginning our descent into dinner. Please return to the kitchen.',
			},
			{
				label: 'Royal decree',
				message: 'Hear ye, hear ye! By royal decree, all citizens shall report to the kitchen at once.',
			},
			{ label: 'Pirate call', message: 'Ahoy, mateys! Grub is up in the galley. All hands on deck!' },
			{
				label: 'Robot mode',
				message: 'Beep boop. Humans detected upstairs. Please report to the kitchen for refueling. Beep.',
			},
			{
				label: 'Earthlings',
				message: 'Attention, earthlings. The mothership requests your presence in the kitchen. Resistance is futile.',
			},
			{
				label: 'And the crowd goes wild',
				message: 'And the crowd goes wild! Dinner has entered the building!',
			},
			{
				label: 'Cookie investigation',
				message: 'This is an official investigation. Who ate the last cookie? Come forward now.',
			},
			{
				label: 'Hug break',
				message: 'Mandatory hug break. Please report to the nearest family member for a hug.',
			},
			{
				label: 'The cats complain',
				message: 'Chai and Rue have filed a formal complaint. Their food bowls are empty and they are not happy.',
			},
			{ label: 'Tickle monster', message: 'Warning: the tickle monster is on the loose. Hide while you can!' },
		],
	},
];

/** Quick messages for phones, by category, short enough to read at a glance. */
export const PHONE_PRESETS: PresetCategory<string>[] = [
	{
		id: 'everyday',
		label: 'Everyday',
		presets: [
			'Dinner is ready!',
			'Can you call me?',
			'Please come downstairs',
			'Please come home',
			'Where are you?',
			'Check your messages',
		],
	},
	{
		id: 'on-the-way',
		label: 'On the way',
		presets: [
			'On my way home',
			'Running a little late',
			'Leaving in 5 minutes',
			'Be there in 10',
			'I’m outside',
			'Can you pick me up?',
		],
	},
	{
		id: 'errands',
		label: 'Errands',
		presets: [
			'Can you grab milk on the way home?',
			'Need anything from the store?',
			'Did you lock the door?',
			'Did you close the garage?',
			'Don’t forget your homework',
		],
	},
	{
		id: 'love',
		label: 'Love',
		presets: [
			'Love you!',
			'Proud of you!',
			'Thinking of you',
			'Have a great day!',
			'Good luck today!',
			'You’ve got this!',
		],
	},
	{
		id: 'fun',
		label: 'Fun',
		presets: [
			'Ice cream run? 🍦',
			'Pizza night? 🍕',
			'Dance party when you get home 💃',
			'Bring snacks or don’t come home 😄',
			'The cats miss you 🐱',
			'Hug required upon arrival 🤗',
			'Send memes',
			'The royal court requests your presence 👑',
		],
	},
];

/**
 * A message for household phones (`script.notify_people`): titled with who sent it ("From Alex",
 * "From the Kitchen wall panel"), the text trimmed and kept to `PHONE_MESSAGE_MAX`. Each gets its
 * own tag, so a second message never replaces the first; tapping one opens the Home dashboard.
 */
export function phoneMessage(sender: string | undefined, text: string, now = Date.now()) {
	return {
		title: sender ? `From ${sender}` : 'From home',
		message: text.trim().slice(0, PHONE_MESSAGE_MAX),
		data: {
			tag: `intercom_${now}`,
			group: 'intercom',
			channel: 'Intercom',
			clickAction: '/dashboard-home/home',
			url: '/dashboard-home/home',
		},
	};
}

/** Who a phone message is from: the signed-in household member's first name, else the wall panel ("the Kitchen wall panel"). */
export function phoneMessageSender(firstName: string | undefined, wallPanel: string | undefined): string | undefined {
	return firstName ?? (wallPanel ? `the ${wallPanel}` : undefined);
}
