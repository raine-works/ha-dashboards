import { describe, expect, it } from 'bun:test';
import type { HassEntity } from '../../types/homeassistant';
import {
	applyTimerMessage,
	discoverTimerLists,
	FINISHED_SHOWN_MS,
	type HouseTimer,
	listCan,
	parseTimerMinutes,
	type TimerItem,
	timerLength,
	timerSecondsLeft,
	timersDevice,
	timersToShow,
	timerTitle,
} from '../timers';

const NOW = 1_800_000_000_000;
const LIST = 'timer_list.house_timers';

const list = (id: string, attributes: Record<string, unknown> = {}, state = '0') =>
	({ entity_id: id, state, attributes, last_changed: '', last_updated: '' }) as HassEntity;

const item = (over: Partial<TimerItem> = {}): TimerItem => ({
	timer_id: 'a',
	name: null,
	status: 'active',
	created_duration: 600,
	total_duration: 600,
	ended_at: null,
	remaining: 600,
	...over,
});

const start = (...items: TimerItem[]) => applyTimerMessage([], LIST, { type: 'timers', timers: items }, NOW);

describe('discoverTimerLists', () => {
	it("puts the house's own first, whatever it's called, and leaves hidden ones out", () => {
		const lists = discoverTimerLists({
			states: {
				'timer_list.bedside': list('timer_list.bedside', { friendly_name: 'Bedside', supported_features: 7 }),
				'timer_list.renamed': list('timer_list.renamed', {
					friendly_name: 'Zed',
					supported_features: 63,
					announce_speaker: 'media_player.den',
				}),
				'timer_list.hidden': list('timer_list.hidden'),
				'timer_list.gone': list('timer_list.gone', {}, 'unavailable'),
				'timer.old': list('timer.old'),
			},
			entities: { 'timer_list.renamed': { platform: 'raineworks_dashboards' }, 'timer_list.hidden': { hidden: true } },
		});
		expect(lists.map((l) => [l.entityId, l.ours, l.available])).toEqual([
			['timer_list.renamed', true, true],
			['timer_list.bedside', false, true],
			['timer_list.gone', false, false],
		]);
		expect(lists[0]?.announceSpeaker).toBe('media_player.den');
		expect(listCan(lists[0], 'addTime')).toBe(true);
		expect(listCan(lists[1], 'pause')).toBe(true);
		expect(listCan(lists[1], 'addTime')).toBe(false);
		expect(listCan(undefined, 'create')).toBe(false);
	});
});

describe('timersDevice', () => {
	it("is the house's own list's, never a satellite's", () => {
		const satellite = { platform: 'esphome', device_id: 'satellite' };
		const entities = {
			'timer_list.bedside': satellite,
			'timer_list.house_timers': { platform: 'raineworks_dashboards', device_id: 'house' },
		};
		expect(timersDevice({ entities })).toBe('house');
		expect(timersDevice({ entities: { 'timer_list.bedside': satellite } })).toBeNull();
		expect(timersDevice({})).toBeNull();
	});
});

describe('applyTimerMessage', () => {
	it('counts by the seconds left, not a clock that may be off', () => {
		const [timer] = start(item({ remaining: 90.4 }));
		expect(timerSecondsLeft(timer as HouseTimer, NOW)).toBe(91);
		expect(timerSecondsLeft(timer as HouseTimer, NOW + 60_000)).toBe(31);
		expect(timerSecondsLeft(timer as HouseTimer, NOW + 600_000)).toBe(0);
	});

	it('follows each change, leaving the other timers alone', () => {
		let timers = start(item(), item({ timer_id: 'b' }));
		const change = (event_type: 'created' | 'paused' | 'removed', timer: TimerItem) => {
			timers = applyTimerMessage(timers, LIST, { type: 'change', event_type, timer }, NOW);
		};
		change('paused', item({ status: 'paused', remaining: 300 }));
		change('created', item({ timer_id: 'c', name: ' Pasta ' }));
		expect(timers.map((t) => [t.id, t.status, t.name])).toEqual([
			['a', 'paused', undefined],
			['b', 'active', undefined],
			['c', 'active', 'Pasta'],
		]);
		expect(timerSecondsLeft(timers[0] as HouseTimer, NOW + 500_000)).toBe(300);
		change('removed', item({ timer_id: 'b' }));
		expect(timers.map((t) => t.id)).toEqual(['a', 'c']);
		// A new snapshot (reconnected) replaces everything
		expect(applyTimerMessage(timers, LIST, { type: 'timers', timers: [] }, NOW)).toEqual([]);
	});
});

describe('timersToShow', () => {
	it('lists finished, then the soonest, then paused; never cancelled or long finished', () => {
		const ended = (ms: number) => new Date(NOW - ms).toISOString();
		const timers = start(
			item({ timer_id: 'late', remaining: 500 }),
			item({ timer_id: 'paused', status: 'paused', remaining: 5 }),
			item({ timer_id: 'soon', remaining: 50 }),
			item({ timer_id: 'cancelled', status: 'cancelled', remaining: 0, ended_at: ended(1000) }),
			item({ timer_id: 'done', status: 'finished', remaining: 0, ended_at: ended(1000) }),
			item({ timer_id: 'old', status: 'finished', remaining: 0, ended_at: ended(FINISHED_SHOWN_MS) }),
		);
		expect(timersToShow(timers, NOW).map((t) => t.id)).toEqual(['done', 'soon', 'late', 'paused']);
	});
});

describe('words', () => {
	it('names a timer by its name, else its length', () => {
		expect(start(item({ name: 'Pasta' })).map(timerTitle)).toEqual(['Pasta']);
		expect(start(item()).map(timerTitle)).toEqual(['10 min timer']);
		expect([5400, 45, 3600, 0].map(timerLength)).toEqual(['1 hr 30 min', '45 sec', '1 hr', '0 sec']);
	});

	it('reads typed minutes', () => {
		expect(['12', '1.5', '0,5', ' 7 '].map(parseTimerMinutes)).toEqual([720, 90, 30, 420]);
		expect(['', '0', '-3', 'x', '1441'].map(parseTimerMinutes)).toEqual(Array(5).fill(undefined));
	});
});
