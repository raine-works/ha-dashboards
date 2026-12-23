/**
 * A `hass` for the demo house: what the dashboards read (states, registries, services, config, the
 * user) and do (callService changes the states the way Home Assistant would, roughly; callWS and
 * the connection's subscriptions answer with the demo's data or nothing). Each change makes a new
 * hass object with the changed entity's state replaced, as Home Assistant does, and hands it to
 * `onChange` (the page sets it on every card).
 */

import { isCarEntity } from '@app/ui/lib/car-platforms';
import type { HassEntity, HomeAssistant } from '@app/ui/types';
import { FULL_AREAS, FULL_DEVICES, FULL_SERVICES, fullAction, fullAnswer, fullEvent, fullHouse } from './full-house';
import {
	AREAS,
	DEMO_CAMERA_WIDGETS,
	DEMO_DEVICES,
	DEMO_ENTITIES,
	DEMO_PRESETS,
	DEMO_TODO,
	DEMO_VACUUM_AREAS,
	demoCameraStates,
	demoStates,
	FLOORS,
	PRESET_SELECT,
} from './house';
import { createDemoTimers, TIMER_LIST } from './timers';

type Data = Record<string, unknown>;

const SERVICES: Record<string, string[]> = {
	light: ['turn_on', 'turn_off', 'toggle'],
	switch: ['turn_on', 'turn_off', 'toggle'],
	lock: ['lock', 'unlock'],
	cover: ['open_cover', 'close_cover', 'stop_cover', 'set_cover_position'],
	climate: ['set_temperature', 'set_hvac_mode', 'turn_on', 'turn_off'],
	number: ['set_value'],
	button: ['press'],
	select: ['select_option'],
	fan: ['turn_on', 'turn_off', 'set_percentage', 'oscillate'],
	todo: ['add_item', 'update_item', 'remove_item'],
	persistent_notification: ['dismiss', 'dismiss_all'],
	scene: ['create', 'turn_on'],
	tts: ['speak'],
	vacuum: ['start', 'pause', 'stop', 'return_to_base', 'locate', 'set_fan_speed', 'clean_area'],
};

/** What a robot vacuum does on each action (`locate` only beeps). */
const VACUUM_STATES: Record<string, string> = {
	start: 'cleaning',
	clean_area: 'cleaning',
	pause: 'paused',
	stop: 'idle',
	return_to_base: 'returning',
};

const ids = (data: Data): string[] => {
	const id = data.entity_id;
	return Array.isArray(id) ? id.map(String) : id ? [String(id)] : [];
};

/**
 * The demo hass, and `set()` for the page to apply a state change from outside (a door opening).
 *
 * @param onChange Handed each new hass.
 * @param options `cameras`: two cameras with widgets on their pictures, and an administrator, who can change them.
 * `full`: those, and every other optional feature (`full-house.ts`), whose settings are `FULL_HOUSE`.
 */
export function createDemoHass(
	onChange: (hass: HomeAssistant) => void,
	{ full = false, cameras = full }: { full?: boolean; cameras?: boolean } = {},
) {
	const extra = full ? fullHouse() : undefined;
	let hass: HomeAssistant;
	const now = () => new Date().toISOString();

	const update = (changes: Record<string, (s: HassEntity) => Partial<HassEntity>>) => {
		const states = { ...hass.states };
		for (const [id, change] of Object.entries(changes)) {
			const before = states[id];
			if (!before) continue;
			const next = change(before);
			states[id] = {
				...before,
				...next,
				attributes: { ...before.attributes, ...(next.attributes ?? {}) },
				last_changed: next.state && next.state !== before.state ? now() : before.last_changed,
				last_updated: now(),
			};
		}
		hass = { ...hass, states };
		onChange(hass);
	};

	const each = (data: Data, change: (s: HassEntity) => Partial<HassEntity>) =>
		update(Object.fromEntries(ids(data).map((id) => [id, change])));

	/** What the preset that's on sets a thermostat in `mode` to (nothing when it's off, or on Override). */
	const presetSetpoints = (mode: string): Record<string, unknown> => {
		const preset = DEMO_PRESETS[hass.states[PRESET_SELECT]?.state ?? ''];
		if (preset && (mode === 'heat' || mode === 'cool')) return { temperature: preset[mode] };
		if (preset && mode === 'heat_cool') return { target_temp_low: preset.auto[0], target_temp_high: preset.auto[1] };
		return {};
	};

	const timers = createDemoTimers((running) => update({ [TIMER_LIST]: () => ({ state: String(running) }) }));

	/** What each action does to the demo house. */
	const act = (domain: string, service: string, data: Data) => {
		const on = (s: HassEntity) => (service === 'toggle' ? s.state !== 'on' : service === 'turn_on');
		if (domain === 'light' || domain === 'switch' || (domain === 'fan' && service.startsWith('turn_'))) {
			// All off: by label
			if (data.label_id) {
				const labeled = Object.values(hass.entities ?? {}).filter((e) => e.labels?.includes(String(data.label_id)));
				return each({ entity_id: labeled.map((e) => e.entity_id) }, () => ({ state: 'off' }));
			}
			return each(data, (s) => {
				const lit = on(s);
				const brightness =
					data.brightness_pct != null ? Math.round((Number(data.brightness_pct) / 100) * 255) : s.attributes.brightness;
				return {
					state: lit ? 'on' : 'off',
					attributes: lit ? { brightness: brightness ?? 255, color_mode: s.attributes.color_mode ?? 'brightness' } : {},
				};
			});
		}
		if (domain === 'lock') return each(data, () => ({ state: service === 'lock' ? 'locked' : 'unlocked' }));
		// The house's script that locks a door once it's closed, which the demo's is
		if (domain === 'script' && service === 'safe_lock_door')
			return each({ entity_id: data.lock_entity }, () => ({ state: 'locked' }));
		if (domain === 'cover') {
			const position = service === 'open_cover' ? 100 : service === 'close_cover' ? 0 : Number(data.position ?? 0);
			if (service === 'stop_cover') return;
			return each(data, () => ({
				state: position > 0 ? 'open' : 'closed',
				attributes: { current_position: position },
			}));
		}
		// The cars' climates start and stop, a house-wide preset never reaching them. A temperature is only kept
		// for the next start, whatever mode comes with it, as most cars' integrations do
		if (domain === 'climate' && ids(data).some((id) => isCarEntity(hass.entities, id)))
			return each(data, (s): Partial<HassEntity> => {
				if (service === 'set_temperature')
					return { attributes: { ...s.attributes, temperature: Number(data.temperature) } };
				return { state: service === 'turn_off' ? 'off' : String(data.hvac_mode ?? 'heat_cool') };
			});
		if (domain === 'number') return each(data, () => ({ state: String(data.value) }));
		if (domain === 'climate') {
			each(data, (s) =>
				service === 'set_hvac_mode'
					? { state: String(data.hvac_mode), attributes: presetSetpoints(String(data.hvac_mode)) }
					: { state: s.state, attributes: Object.fromEntries(Object.entries(data).filter(([k]) => k !== 'entity_id')) },
			);
			// Set by hand: no preset's setpoints any more
			if (service === 'set_temperature') each({ entity_id: PRESET_SELECT }, () => ({ state: 'override' }));
			return;
		}
		if (full && (domain === 'media_player' || domain === 'alarm_control_panel'))
			return each(data, (s) => fullAction(domain, service, data, s) ?? {});
		if (domain === 'timer_list') return timers.act(service, data);
		if (domain === 'select') {
			each(data, () => ({ state: String(data.option) }));
			const zones = Object.keys(hass.states).filter(
				(id) => id.startsWith('climate.') && !isCarEntity(hass.entities, id),
			);
			return each({ entity_id: zones }, (s) => ({ attributes: presetSetpoints(s.state) }));
		}
		if (domain === 'fan') {
			if (service === 'set_percentage')
				return each(data, () => ({
					state: Number(data.percentage) > 0 ? 'on' : 'off',
					attributes: { percentage: Number(data.percentage) },
				}));
			if (service === 'oscillate') return each(data, () => ({ attributes: { oscillating: !!data.oscillating } }));
		}
		if (domain === 'vacuum') {
			if (service === 'set_fan_speed') return each(data, () => ({ attributes: { fan_speed: String(data.fan_speed) } }));
			const next = VACUUM_STATES[service];
			if (next) each(data, () => ({ state: next }));
			// Home a few seconds after it's sent there
			if (service === 'return_to_base') setTimeout(() => each(data, () => ({ state: 'docked' })), 4000);
		}
	};

	let cameraWidgets = DEMO_CAMERA_WIDGETS;
	const widgetListeners = new Set<() => void>();

	/** Answers to subscriptions (the to-do lists' items, the timers, the cameras' widgets; nothing else streams). */
	const subscribeMessage = async <T>(callback: (event: T) => void, message: Data) => {
		if (message.type === 'timer_list/item/subscribe') return timers.subscribe((event) => callback(event as T));
		if (cameras && message.type === 'raineworks_dashboards/camera_widgets/subscribe') {
			const send = () => callback({ views: cameraWidgets } as T);
			widgetListeners.add(send);
			queueMicrotask(send);
			return () => widgetListeners.delete(send);
		}
		const event = full ? fullEvent(message) : undefined;
		if (event !== undefined) {
			queueMicrotask(() => callback(event as T));
			return () => {};
		}
		if (message.type === 'todo/item/subscribe')
			queueMicrotask(() => callback({ items: DEMO_TODO[String(message.entity_id)] ?? [] } as T));
		if (message.type === 'persistent_notification/subscribe')
			queueMicrotask(() => callback({ type: 'current', notifications: {} } as T));
		return () => {};
	};

	hass = {
		states: { ...demoStates(), ...(cameras && demoCameraStates()), ...extra?.states },
		entities: { ...DEMO_ENTITIES, ...extra?.entities },
		devices: { ...DEMO_DEVICES, ...(full && FULL_DEVICES) },
		areas: { ...AREAS, ...(full && FULL_AREAS) },
		floors: FLOORS,
		services: Object.fromEntries(
			Object.entries({ ...SERVICES, ...(full && FULL_SERVICES) }).map(([domain, list]) => [
				domain,
				Object.fromEntries(list.map((s) => [s, {}])),
			]),
		),
		config: {
			unit_system: { length: 'mi' },
			components: ['assist_pipeline', 'todo', 'calendar', 'weather', ...(full ? ['raineworks_dashboards'] : [])],
		},
		themes: { darkMode: true },
		user: { id: 'demo-user', name: 'Alex Rivera', is_admin: cameras, is_owner: false },
		callService: async (domain, service, data = {}) => {
			act(domain, service, data);
			return {};
		},
		callWS: async <T>(message: Data) => {
			// A service call with a response (calendars' events, scripts): none in the demo
			if (message.type === 'call_service') {
				act(String(message.domain), String(message.service), (message.service_data as Data) ?? {});
				return ((full && fullAnswer(message)) || { response: {} }) as T;
			}
			if (message.type === 'raineworks_dashboards/camera_widgets/save') {
				cameraWidgets = { ...cameraWidgets, [String(message.view)]: message.widgets as unknown[] };
				for (const send of widgetListeners) send();
				return null as T;
			}
			// The vacuum's rooms, as an administrator reads them from its entity settings
			if (message.type === 'config/entity_registry/get') {
				const mapping = DEMO_VACUUM_AREAS[String(message.entity_id)];
				return { entity_id: message.entity_id, options: mapping ? { vacuum: { area_mapping: mapping } } : {} } as T;
			}
			return ((full && fullAnswer(message)) || []) as T;
		},
		connection: {
			subscribeEvents: async () => () => {},
			subscribeMessage,
			sendMessagePromise: async () => ({}),
			connected: true,
			addEventListener: () => {},
			removeEventListener: () => {},
		},
	} as HomeAssistant;

	return {
		get: () => hass,
		/** Change an entity's state from outside, as a device would (the kitchen window closing). */
		set: (id: string, state: string, attributes: Data = {}) => update({ [id]: () => ({ state, attributes }) }),
	};
}
