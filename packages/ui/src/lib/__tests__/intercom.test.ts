import { beforeAll, describe, expect, it } from 'bun:test';
import type { HassEntity, HomeAssistant } from '../../types/homeassistant';
import {
	ANNOUNCEMENT_PRESETS,
	AnnouncementSkipped,
	announceTargets,
	broadcastRecording,
	broadcastText,
	discoverIntercomSpeakers,
	type IntercomSpeaker,
	intercomTargetLabel,
	intercomTargets,
	PHONE_MESSAGE_MAX,
	PHONE_PRESETS,
	phoneMessage,
	phoneMessageSender,
	purgeStaleRecordings,
	TV_COMPACT_MAX,
	TV_MEDIUM_MAX,
	tvCard,
	tvDelivery,
	tvRouting,
} from '../intercom';
import { useFixtureHouse } from './house-fixture';

useFixtureHouse();

/** MediaPlayerEntityFeature.MEDIA_ANNOUNCE: discovery lists only players that announce. */
const ANNOUNCE = 1048576;

const player = (entity_id: string, state: string, attributes: HassEntity['attributes']): HassEntity => ({
	entity_id,
	state,
	attributes: { supported_features: ANNOUNCE, ...attributes },
	last_changed: '',
	last_updated: '',
});

describe('intercomTargets', () => {
	const speaker = (entityId: string, name: string, groupMembers: string[] = []): IntercomSpeaker => ({
		entityId,
		name,
		available: true,
		isPlaying: false,
		tvAudio: false,
		groupMembers,
	});
	const GROUP = ['media_player.kitchen', 'media_player.library'];

	it('makes a group one row, its leader first, where its first member was listed', () => {
		const rows = intercomTargets([
			speaker('media_player.den', 'Den'),
			speaker('media_player.library', 'Library', GROUP),
			speaker('media_player.kitchen', 'Kitchen', GROUP),
		]);
		expect(rows.map((r) => [r.id, r.name, r.members.map((m) => m.entityId)])).toEqual([
			['media_player.den', 'Den', ['media_player.den']],
			['media_player.kitchen', 'Kitchen + Library', GROUP],
		]);
	});

	it("leaves out a group's member the house didn't list", () => {
		const rows = intercomTargets([
			speaker('media_player.kitchen', 'Kitchen', [...GROUP, 'media_player.garage']),
			speaker('media_player.library', 'Library', [...GROUP, 'media_player.garage']),
		]);
		expect(rows).toHaveLength(1);
		expect(rows[0].members.map((m) => m.entityId)).toEqual(GROUP);
	});
});

describe('discoverIntercomSpeakers', () => {
	it("lists only Music Assistant's players where it's in use (it wraps each speaker), sorted by name", () => {
		const states = Object.fromEntries(
			[
				player('media_player.kitchen_kitchen', 'idle', { friendly_name: 'Kitchen', mass_player_type: 'player' }),
				player('media_player.basement', 'playing', { friendly_name: 'Basement', app_id: 'music_assistant' }),
				player('media_player.theater_tv', 'on', { friendly_name: 'Home Theater TV', app_id: 'com.netflix.ninja' }),
				player('media_player.living_room_living_room_speaker', 'idle', { friendly_name: 'G6 Instant Speaker' }),
				player('media_player.athena', 'unavailable', { friendly_name: 'Athena', mass_player_type: 'player' }),
				// A soundbar playing its TV's sound
				player('media_player.home_theater', 'playing', {
					friendly_name: 'Home Theater',
					mass_player_type: 'player',
					source: 'TV',
					app_id: 'tv',
					active_queue: null,
				}),
			].map((e) => [e.entity_id, e]),
		);

		expect(discoverIntercomSpeakers(states)).toEqual([
			{
				entityId: 'media_player.athena',
				name: 'Athena',
				available: false,
				isPlaying: false,
				tvAudio: false,
				groupMembers: [],
			},
			{
				entityId: 'media_player.basement',
				name: 'Basement',
				available: true,
				isPlaying: true,
				tvAudio: false,
				groupMembers: [],
			},
			{
				entityId: 'media_player.home_theater',
				name: 'Home Theater',
				available: true,
				isPlaying: true,
				tvAudio: true,
				groupMembers: [],
			},
			{
				entityId: 'media_player.kitchen_kitchen',
				name: 'Kitchen',
				available: true,
				isPlaying: false,
				tvAudio: false,
				groupMembers: [],
			},
		]);
	});

	it('lists any speaker, never a TV', () => {
		const states = Object.fromEntries(
			[
				player('media_player.porch', 'idle', { friendly_name: 'Porch', device_class: 'speaker' }),
				player('media_player.den', 'playing', { friendly_name: 'Den' }),
				player('media_player.theater_tv', 'on', { friendly_name: 'Home Theater TV', device_class: 'tv' }),
				player('media_player.loft_tv', 'on', { friendly_name: 'Loft TV' }),
				player('media_player.hidden', 'idle', { friendly_name: 'Hidden' }),
			].map((e) => [e.entity_id, e]),
		);
		const hass = {
			entities: {
				'media_player.loft_tv': { entity_id: 'media_player.loft_tv', platform: 'googletv' },
				'media_player.hidden': { entity_id: 'media_player.hidden', hidden: true },
			},
			devices: {},
		} as unknown as Pick<HomeAssistant, 'entities' | 'devices'>;

		expect(discoverIntercomSpeakers(states, hass).map((s) => s.entityId)).toEqual([
			'media_player.den',
			'media_player.porch',
		]);
	});

	it('lists only players that play announcements', () => {
		const states = Object.fromEntries(
			[
				player('media_player.porch', 'idle', { friendly_name: 'Porch' }),
				player('media_player.doorbell', 'idle', { friendly_name: 'Doorbell', supported_features: 512 }),
			].map((e) => [e.entity_id, e]),
		);
		expect(discoverIntercomSpeakers(states).map((s) => s.entityId)).toEqual(['media_player.porch']);
	});

	it("lists the house's picks, in their order, when it has some", () => {
		const states = Object.fromEntries(
			[
				player('media_player.kitchen', 'idle', { friendly_name: 'Kitchen', mass_player_type: 'player' }),
				player('media_player.den', 'idle', { friendly_name: 'Den' }),
				player('media_player.doorbell', 'idle', { friendly_name: 'Doorbell', supported_features: 512 }),
			].map((e) => [e.entity_id, e]),
		);
		// A pick Music Assistant doesn't wrap is listed too; one gone or that can't announce isn't
		expect(
			discoverIntercomSpeakers(states, null, [
				'media_player.den',
				'media_player.kitchen',
				'media_player.gone',
				'media_player.doorbell',
			]).map((s) => s.entityId),
		).toEqual(['media_player.den', 'media_player.kitchen']);
	});

	it("leaves out Music Assistant's browser players", () => {
		const states = Object.fromEntries(
			[
				player('media_player.kitchen_kitchen', 'idle', { friendly_name: 'Kitchen', mass_player_type: 'player' }),
				player('media_player.web_chrome_on_mac_2', 'idle', {
					friendly_name: 'Web (Chrome on Mac)',
					mass_player_type: 'player',
				}),
			].map((e) => [e.entity_id, e]),
		);
		const hass = {
			entities: {
				'media_player.web_chrome_on_mac_2': { entity_id: 'media_player.web_chrome_on_mac_2', device_id: 'chrome' },
			},
			devices: { chrome: { id: 'chrome', model: 'Web Player' } },
		};
		expect(discoverIntercomSpeakers(states, hass).map((s) => s.name)).toEqual(['Kitchen']);
	});
});

describe('broadcastRecording', () => {
	const options = { speakers: ['media_player.kitchen_kitchen'], volume: 60, chime: false };
	const samples = new Float32Array(1600);
	const signedPath = '/media/local/intercom_1.wav?authSig=x';

	beforeAll(() => {
		(globalThis as { window?: unknown }).window = { location: { origin: 'https://panel.test' } };
	});

	const fakeHass = (upload: Response, config?: HomeAssistant['config']) => {
		const calls: { service: string; data?: Record<string, unknown> }[] = [];
		const hass = {
			states: {},
			config,
			fetchWithAuth: async () => upload,
			callWS: async () => ({ url: signedPath }),
			callService: async (domain: string, service: string, data?: Record<string, unknown>) => {
				calls.push({ service: `${domain}.${service}`, data });
			},
		} as unknown as HomeAssistant;
		return { hass, calls };
	};
	const uploaded = () => Response.json({ media_content_id: 'media-source://media_source/local/intercom_1.wav' });

	it("announces the uploaded clip by the external URL, as Home Assistant's own announcement", async () => {
		const { hass, calls } = fakeHass(uploaded(), { external_url: 'https://ha.example.com' });
		await broadcastRecording(hass, samples, 16000, options);
		// No Music Assistant needed: any player that announces, at the message's volume where it takes one
		expect(calls).toEqual([
			{
				service: 'media_player.play_media',
				data: {
					entity_id: options.speakers,
					media_content_type: 'music',
					media_content_id: `https://ha.example.com${signedPath}`,
					announce: true,
					extra: { announce_volume: 60, volume: 60, use_pre_announce: false },
				},
			},
		]);
	});

	it('plays the same clip on the TVs as an announcement over what is on', async () => {
		const { hass, calls } = fakeHass(uploaded(), { external_url: 'https://ha.example.com' });
		const tv = 'media_player.master_suite_master_suite_tv';
		await broadcastRecording(hass, samples, 16000, { ...options, tvs: [tv] });
		expect(calls).toContainEqual({
			service: 'media_player.play_media',
			data: {
				entity_id: [tv],
				media_content_type: 'music',
				media_content_id: `https://ha.example.com${signedPath}`,
				announce: true,
			},
		});
		// TVs alone: no speakers' call
		const tvOnly = fakeHass(uploaded(), { external_url: 'https://ha.example.com' });
		await broadcastRecording(tvOnly.hass, samples, 16000, { ...options, speakers: [], tvs: [tv] });
		expect(tvOnly.calls.map((c) => c.service)).toEqual(['media_player.play_media']);
	});

	it("uploads to the integration when it's loaded: any user, no local media", async () => {
		const posted: { path: string; init?: RequestInit }[] = [];
		const asked: unknown[] = [];
		const hass = {
			states: {},
			config: { external_url: 'https://ha.example.com', components: ['raineworks_dashboards'] },
			fetchWithAuth: async (path: string, init?: RequestInit) => {
				posted.push({ path, init });
				return Response.json({ url: '/api/raineworks_dashboards/clips/abc.wav?authSig=y' });
			},
			callWS: async (msg: unknown) => asked.push(msg),
			callService: async () => {},
			user: { is_admin: false },
		} as unknown as HomeAssistant;
		const calls: unknown[] = [];
		hass.callService = (async (_d: string, _s: string, data: unknown) => calls.push(data)) as never;
		await broadcastRecording(hass, samples, 16000, options);
		expect(posted.map((p) => p.path)).toEqual(['/api/raineworks_dashboards/clips']);
		expect(posted[0]?.init?.headers).toEqual({ 'Content-Type': 'audio/wav' });
		// No local media upload, resolve or removal
		expect(asked).toEqual([]);
		expect((calls[0] as { media_content_id: string }).media_content_id).toBe(
			'https://ha.example.com/api/raineworks_dashboards/clips/abc.wav?authSig=y',
		);
		// And no sweep of local media: the integration deletes its clips
		expect(await purgeStaleRecordings({ ...hass, user: { is_admin: true } } as never)).toBe(0);
		expect(asked).toEqual([]);
	});

	it('falls back to the page origin without an external URL', async () => {
		const { hass, calls } = fakeHass(uploaded(), { external_url: null });
		await broadcastRecording(hass, samples, 16000, options);
		expect(calls[0].data?.media_content_id).toBe(`https://panel.test${signedPath}`);
	});

	it('explains the admin requirement when the upload is unauthorized', async () => {
		const { hass, calls } = fakeHass(new Response(null, { status: 401 }));
		await expect(broadcastRecording(hass, samples, 16000, options)).rejects.toThrow('admin user');
		expect(calls).toEqual([]);
	});
});

describe('purgeStaleRecordings', () => {
	const now = 1_800_000_000_000;
	const minutesAgo = (m: number) => now - m * 60_000;
	const item = (title: string) => ({ title, media_content_id: `media-source://media_source/local/${title}` });

	const fakeHass = (isAdmin = true) => {
		const removed: string[] = [];
		const hass = {
			states: {},
			user: { id: 'u', name: 'Panel', is_admin: isAdmin, is_owner: false },
			callWS: async (msg: Record<string, unknown>) => {
				if (msg.type === 'media_source/browse_media') {
					return {
						children: [
							item(`intercom_${minutesAgo(30)}.wav`),
							item(`intercom_${minutesAgo(2)}.wav`),
							item('doorbell_snapshot.jpg'),
							item(`intercom_${minutesAgo(30)}.mp3`),
						],
					};
				}
				removed.push(String(msg.media_content_id));
				return null;
			},
		} as unknown as HomeAssistant;
		return { hass, removed };
	};

	it('removes only intercom clips older than the max age', async () => {
		const { hass, removed } = fakeHass();
		expect(await purgeStaleRecordings(hass, 10 * 60_000, now)).toBe(1);
		expect(removed).toEqual([`media-source://media_source/local/intercom_${minutesAgo(30)}.wav`]);
	});

	it('does nothing for non-admin users', async () => {
		const { hass, removed } = fakeHass(false);
		expect(await purgeStaleRecordings(hass, 10 * 60_000, now)).toBe(0);
		expect(removed).toEqual([]);
	});
});

describe('phone messages', () => {
	it('titles a message with its sender and keeps it to the limit', () => {
		const sent = phoneMessage('Robin', `  ${'x'.repeat(PHONE_MESSAGE_MAX + 20)}  `, 1000);
		expect(sent.title).toBe('From Robin');
		expect(sent.message).toHaveLength(PHONE_MESSAGE_MAX);
		expect(sent.data.tag).toBe('intercom_1000');
		expect(phoneMessage(undefined, 'Hi').title).toBe('From home');
	});

	it('names the person, else the wall panel', () => {
		expect(phoneMessageSender('Robin', 'Kitchen wall panel')).toBe('Robin');
		expect(phoneMessageSender(undefined, 'Kitchen wall panel')).toBe('the Kitchen wall panel');
		expect(phoneMessageSender(undefined, undefined)).toBeUndefined();
	});

	it('has quick messages within the limit', () => {
		for (const { presets } of PHONE_PRESETS)
			for (const preset of presets) expect(preset.length).toBeLessThanOrEqual(PHONE_MESSAGE_MAX);
	});

	it('keeps quick messages and categories unique', () => {
		for (const categories of [PHONE_PRESETS, ANNOUNCEMENT_PRESETS]) {
			const ids = categories.map((c) => c.id);
			expect(new Set(ids).size).toBe(ids.length);
			for (const { presets } of categories) expect(presets.length).toBeGreaterThan(0);
		}
		const phones = PHONE_PRESETS.flatMap((c) => c.presets);
		expect(new Set(phones).size).toBe(phones.length);
		const labels = ANNOUNCEMENT_PRESETS.flatMap((c) => c.presets.map((p) => p.label));
		expect(new Set(labels).size).toBe(labels.length);
	});
});

describe('announceTargets', () => {
	const speaker = (id: string, members?: string[]) =>
		({ entity_id: id, state: 'idle', attributes: members ? { group_members: members } : {} }) as unknown as HassEntity;
	const states = {
		'media_player.library': speaker('media_player.library', [
			'media_player.library',
			'media_player.left',
			'media_player.right',
		]),
		'media_player.left': speaker('media_player.left', [
			'media_player.library',
			'media_player.left',
			'media_player.right',
		]),
		'media_player.right': speaker('media_player.right', [
			'media_player.library',
			'media_player.left',
			'media_player.right',
		]),
		'media_player.kitchen': speaker('media_player.kitchen', ['media_player.kitchen']),
		'media_player.basement': speaker('media_player.basement'),
	};

	it("sends it to every speaker picked, a group's members too", () => {
		// A Sonos plays a native announcement on itself alone: the leader's never reached the others
		expect(announceTargets(states, ['media_player.left', 'media_player.right', 'media_player.library'])).toEqual([
			'media_player.left',
			'media_player.right',
			'media_player.library',
		]);
	});

	it('sends it to each speaker once', () => {
		expect(
			announceTargets(states, [
				'media_player.kitchen',
				'media_player.left',
				'media_player.kitchen',
				'media_player.basement',
			]),
		).toEqual(['media_player.kitchen', 'media_player.left', 'media_player.basement']);
	});
});

describe('broadcastText on the TVs', () => {
	it("says it on each TV in the house's voice, and on the speakers as before", async () => {
		const calls: { service: string; data?: Record<string, unknown> }[] = [];
		const hass = {
			states: {},
			services: { script: { play_announcement: {} } },
			callService: async (domain: string, service: string, data?: Record<string, unknown>) => {
				calls.push({ service: `${domain}.${service}`, data });
			},
		} as unknown as HomeAssistant;
		const tv = 'media_player.master_suite_master_suite_tv';
		await broadcastText(hass, 'Dinner is ready', {
			speakers: ['media_player.kitchen_kitchen'],
			tvs: [tv],
			volume: 60,
			chime: true,
		});
		expect(calls.map((c) => c.service).sort()).toEqual(['script.play_announcement', 'tts.speak']);
		// The script would also say it on every TV that's on: the dashboards send to the picked TVs themselves
		expect(calls.find((c) => c.service === 'script.play_announcement')?.data?.tvs).toBe(false);
		expect(calls.find((c) => c.service === 'tts.speak')?.data).toEqual({
			entity_id: 'tts.house_voice',
			media_player_entity_id: tv,
			message: 'Dinner is ready',
			options: { voice: 'nova' },
		});
	});
});

describe('intercomTargetLabel', () => {
	const name = (id: string) => ({ 'media_player.kitchen': 'Kitchen', 'media_player.tv': 'Master Suite TV' })[id] ?? id;
	it('names one, counts several, joins speakers and TVs', () => {
		expect(intercomTargetLabel(['media_player.kitchen'], [], name)).toBe('Kitchen');
		expect(intercomTargetLabel(['a', 'b'], [], name)).toBe('2 speakers');
		expect(intercomTargetLabel(['a', 'b'], ['media_player.tv'], name)).toBe('2 speakers and Master Suite TV');
		expect(intercomTargetLabel([], ['x', 'y'], name)).toBe('2 TVs');
		expect(intercomTargetLabel([], [], name)).toBe('nothing');
	});
});

describe("broadcastText through the integration's announce", () => {
	it("uses it when it's there: a person's own, so no quiet hours, and no TVs from here", async () => {
		const calls: { service: string; data?: Record<string, unknown> }[] = [];
		const hass = {
			states: {},
			services: { raineworks_dashboards: { announce: {} }, script: { play_announcement: {} } },
			callService: async (domain: string, service: string, data?: Record<string, unknown>) => {
				calls.push({ service: `${domain}.${service}`, data });
			},
		} as unknown as HomeAssistant;
		await broadcastText(hass, 'Dinner', { speakers: ['media_player.kitchen'], volume: 80, chime: true });
		expect(calls).toEqual([
			{
				service: 'raineworks_dashboards.announce',
				data: {
					message: 'Dinner',
					speakers: ['media_player.kitchen'],
					volume: 80,
					chime: true,
					quiet_hours: false,
					tvs: false,
				},
			},
		]);
	});
});

describe('tvCard', () => {
	it('sizes the card to the message, up long enough to read', () => {
		expect(tvCard('Dinner is ready')).toEqual({ size: 'compact', duration: 6 });
		expect(tvCard('x'.repeat(TV_COMPACT_MAX)).size).toBe('compact');
		expect(tvCard('x'.repeat(TV_COMPACT_MAX + 1)).size).toBe('medium');
		expect(tvCard('x'.repeat(TV_MEDIUM_MAX)).size).toBe('medium');
		const long = 'word '.repeat(40);
		expect(tvCard(long)).toEqual({ size: 'large', duration: 17 });
		// Never shorter than 6 seconds or longer than 30
		expect(tvCard('word '.repeat(200)).duration).toBe(30);
		// Surrounding spaces don't count
		expect(tvCard(`   ${'x'.repeat(TV_COMPACT_MAX)}   `).size).toBe('compact');
	});
});

/** A made-up house's registries: the Den's TV and speaker share a room (the speaker by its device). */
const rooms = {
	entities: {
		'media_player.den_tv': { entity_id: 'media_player.den_tv', area_id: 'den' },
		'media_player.den_speaker': { entity_id: 'media_player.den_speaker', device_id: 'dev-den-speaker' },
		'media_player.loft_tv': { entity_id: 'media_player.loft_tv', area_id: 'loft' },
		'media_player.porch_speaker': { entity_id: 'media_player.porch_speaker', area_id: 'porch' },
		'media_player.attic_tv': { entity_id: 'media_player.attic_tv' },
	},
	devices: { 'dev-den-speaker': { id: 'dev-den-speaker', area_id: 'den' } },
} as unknown as Pick<HomeAssistant, 'entities' | 'devices'>;

describe('tvDelivery', () => {
	const tvs = ['media_player.den_tv', 'media_player.loft_tv', 'media_player.attic_tv'];
	it("leaves the speech to a picked speaker in the TV's room", () => {
		expect(tvDelivery(rooms, tvs, ['media_player.den_speaker', 'media_player.porch_speaker'])).toEqual({
			speak: ['media_player.loft_tv', 'media_player.attic_tv'],
			show: ['media_player.den_tv'],
		});
	});
	it('has every TV speak when no picked speaker shares its room (or it has no room)', () => {
		expect(tvDelivery(rooms, tvs, [])).toEqual({ speak: tvs, show: [] });
		expect(tvDelivery(rooms, tvs, ['media_player.porch_speaker']).show).toEqual([]);
	});
});

describe('broadcastText with TV cards and a syncing integration', () => {
	const fake = (services: Record<string, Record<string, unknown>>) => {
		const calls: { service: string; data?: Record<string, unknown> }[] = [];
		const hass = {
			states: {},
			...rooms,
			services,
			callService: async (domain: string, service: string, data?: Record<string, unknown>) => {
				calls.push({ service: `${domain}.${service}`, data });
			},
		} as unknown as HomeAssistant;
		return { hass, calls };
	};
	const syncing = {
		raineworks_dashboards: { announce: { fields: { sync: {} } } },
		googletv: { notify: {} },
	};
	const long = 'The pizza is here, everyone please come down to the kitchen before it gets cold, thank you!';

	it('shows it on every TV, speaks on the speakers in sync and on the TVs with no speaker in their room', async () => {
		const { hass, calls } = fake(syncing);
		await broadcastText(hass, long, {
			speakers: ['media_player.den_speaker'],
			tvs: ['media_player.den_tv', 'media_player.loft_tv'],
			volume: 50,
			chime: true,
		});
		expect(calls.find((c) => c.service === 'googletv.notify')?.data).toEqual({
			entity_id: ['media_player.loft_tv', 'media_player.den_tv'],
			title: 'Announcement',
			message: long,
			icon: 'mdi:bullhorn',
			size: 'medium',
			duration: tvCard(long).duration,
		});
		expect(calls.find((c) => c.service === 'raineworks_dashboards.announce')?.data).toEqual({
			message: long,
			speakers: ['media_player.den_speaker'],
			volume: 50,
			chime: true,
			quiet_hours: false,
			// The Den's TV only shows it: the Den's speaker says it
			tvs: ['media_player.loft_tv'],
			sync: true,
		});
		// The integration plays the TVs' speech: no text-to-speech pill of their own
		expect(calls.some((c) => c.service === 'tts.speak')).toBe(false);
	});

	it('sends a message for the TVs alone through the integration too, with no speakers', async () => {
		const { hass, calls } = fake(syncing);
		await broadcastText(hass, 'Hi', { speakers: [], tvs: ['media_player.loft_tv'], volume: 50, chime: false });
		expect(calls.map((c) => c.service).sort()).toEqual(['googletv.notify', 'raineworks_dashboards.announce']);
		expect(calls.find((c) => c.service === 'googletv.notify')?.data).toMatchObject({ title: 'Hi', size: 'compact' });
		expect(calls.find((c) => c.service === 'raineworks_dashboards.announce')?.data).toMatchObject({
			speakers: [],
			tvs: ['media_player.loft_tv'],
		});
	});

	it("shows it on a TV in a picked speaker's room, and the other TVs speak it themselves, with an older integration", async () => {
		const { hass, calls } = fake({ raineworks_dashboards: { announce: {} }, googletv: { notify: {} } });
		await broadcastText(hass, 'Dinner', {
			speakers: ['media_player.den_speaker'],
			tvs: ['media_player.den_tv', 'media_player.loft_tv'],
			volume: 50,
			chime: true,
		});
		expect(calls.find((c) => c.service === 'googletv.notify')?.data?.entity_id).toEqual(['media_player.den_tv']);
		expect(calls.find((c) => c.service === 'tts.speak')?.data?.media_player_entity_id).toBe('media_player.loft_tv');
		const announced = calls.find((c) => c.service === 'raineworks_dashboards.announce')?.data;
		expect(announced?.tvs).toBe(false);
		expect(announced && 'sync' in announced).toBe(false);
	});
});

describe('broadcastRecording through a syncing integration', () => {
	it('sends the clip to the announce, leaving out a TV whose room has a picked speaker', async () => {
		(globalThis as { window?: unknown }).window = { location: { origin: 'https://panel.test' } };
		const calls: { service: string; data?: Record<string, unknown> }[] = [];
		const hass = {
			states: {},
			...rooms,
			config: { external_url: 'https://ha.example.com', components: ['raineworks_dashboards'] },
			services: { raineworks_dashboards: { announce: { fields: { sync: {} } } }, googletv: { notify: {} } },
			fetchWithAuth: async () => Response.json({ url: '/api/raineworks_dashboards/clips/a.wav?authSig=x' }),
			// The integration's announce is called for its answer (call_service with return_response)
			callWS: async (msg: { domain: string; service: string; service_data: Record<string, unknown> }) => {
				calls.push({ service: `${msg.domain}.${msg.service}`, data: msg.service_data });
				return { response: { speakers: ['media_player.den_speaker'] } };
			},
			callService: async (domain: string, service: string, data?: Record<string, unknown>) => {
				calls.push({ service: `${domain}.${service}`, data });
			},
		} as unknown as HomeAssistant;
		await broadcastRecording(hass, new Float32Array(1600), 16000, {
			speakers: ['media_player.den_speaker'],
			tvs: ['media_player.den_tv'],
			volume: 40,
			chime: true,
		});
		expect(calls).toEqual([
			{
				service: 'raineworks_dashboards.announce',
				data: {
					url: 'https://ha.example.com/api/raineworks_dashboards/clips/a.wav?authSig=x',
					speakers: ['media_player.den_speaker'],
					volume: 40,
					chime: true,
					quiet_hours: false,
					tvs: false,
					sync: true,
				},
			},
		]);
	});

	it("says so when the integration played it nowhere, and doesn't try another way", async () => {
		(globalThis as { window?: unknown }).window = { location: { origin: 'https://panel.test' } };
		const calls: string[] = [];
		const hass = {
			states: {},
			...rooms,
			config: { external_url: 'https://ha.example.com', components: ['raineworks_dashboards'] },
			services: { raineworks_dashboards: { announce: { fields: { sync: {} } } }, script: { play_announcement: {} } },
			fetchWithAuth: async () => Response.json({ url: '/api/raineworks_dashboards/clips/a.wav?authSig=x' }),
			callWS: async () => ({ response: { skipped: 'no_speakers', unsupported: ['media_player.den_speaker'] } }),
			callService: async (domain: string, service: string) => {
				calls.push(`${domain}.${service}`);
			},
		} as unknown as HomeAssistant;
		const options = { speakers: ['media_player.den_speaker'], volume: 40, chime: true };
		await expect(broadcastRecording(hass, new Float32Array(1600), 16000, options)).rejects.toThrow(
			'none of them can play it right now',
		);
		await expect(broadcastText(hass, 'Dinner', options)).rejects.toBeInstanceOf(AnnouncementSkipped);
		// No other way tried: it could play twice where part of it already played
		expect(calls).toEqual([]);
	});
});

describe('tvRouting', () => {
	const tvs = ['media_player.den_tv', 'media_player.loft_tv'];
	it('splits by room only when the TVs take a card, so "Text only" is what the send does', () => {
		const withCards = { ...rooms, services: { googletv: { notify: {} } } };
		expect(tvRouting(withCards, tvs, ['media_player.den_speaker'])).toEqual({
			speak: ['media_player.loft_tv'],
			show: ['media_player.den_tv'],
		});
		// No cards: a TV can't show it alone, so every TV speaks and none is text only
		expect(tvRouting({ ...rooms, services: {} }, tvs, ['media_player.den_speaker'])).toEqual({ speak: tvs, show: [] });
	});
});

describe('broadcastRecording on the TVs', () => {
	it("leaves a TV in a picked speaker's room silent, with or without a syncing integration", async () => {
		(globalThis as { window?: unknown }).window = { location: { origin: 'https://panel.test' } };
		const calls: { service: string; data?: Record<string, unknown> }[] = [];
		const hass = {
			states: {},
			...rooms,
			config: { external_url: 'https://ha.example.com', components: ['raineworks_dashboards'] },
			services: { raineworks_dashboards: { announce: {} }, googletv: { notify: {} } },
			fetchWithAuth: async () => Response.json({ url: '/api/raineworks_dashboards/clips/a.wav?authSig=x' }),
			callWS: async () => ({}),
			callService: async (domain: string, service: string, data?: Record<string, unknown>) => {
				calls.push({ service: `${domain}.${service}`, data });
			},
		} as unknown as HomeAssistant;
		await broadcastRecording(hass, new Float32Array(1600), 16000, {
			speakers: ['media_player.den_speaker'],
			tvs: ['media_player.den_tv', 'media_player.loft_tv'],
			volume: 40,
			chime: false,
		});
		// The speaker and the Loft's TV each get it; the Den's TV, in the speaker's room, doesn't
		const played = calls.filter((c) => c.service === 'media_player.play_media').map((c) => c.data?.entity_id);
		expect(played).toEqual([['media_player.den_speaker'], ['media_player.loft_tv']]);
	});
});
