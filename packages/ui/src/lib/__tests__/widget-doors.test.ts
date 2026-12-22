import { describe, expect, it } from 'bun:test';
import type { HassEntity } from '../../types/homeassistant';
import { coverDoorView, doorPendingDone, lockDoorView, opensAndCloses } from '../widget-doors';

const entity = (entity_id: string, state: string, attributes: HassEntity['attributes'] = {}): HassEntity => ({
	entity_id,
	state,
	attributes,
	last_changed: '',
	last_updated: '',
});
const lock = (state: string) => entity('lock.front_door', state);
// Opens, closes and stops
const cover = (state: string, attributes: HassEntity['attributes'] = {}) =>
	entity('cover.garage', state, { device_class: 'garage', supported_features: 11, ...attributes });

describe('lockDoorView', () => {
	it('takes a second tap to unlock, and one to lock', () => {
		expect(lockDoorView(lock('locked'))).toMatchObject({ state: 'Locked', action: 'unlock', confirm: true });
		expect(lockDoorView(lock('unlocked'))).toMatchObject({ action: 'lock', confirm: false, tone: 'warning' });
	});

	it('shows an action on its way, with nothing to tap', () => {
		const view = lockDoorView(lock('locked'), 'unlocking');
		expect(view).toMatchObject({ state: 'Unlocking…', moving: true });
		expect(view.action).toBeUndefined();
	});

	it('says when it jammed or its last lock failed, and tries again', () => {
		expect(lockDoorView(lock('jammed'))).toMatchObject({ tone: 'alarm', action: 'lock' });
		expect(lockDoorView(lock('unlocked'), undefined, true)).toMatchObject({ state: 'Jammed', action: 'lock' });
	});

	it("never does anything to one it can't read", () => {
		for (const gone of [undefined, lock('unavailable'), lock('unknown')]) {
			expect(lockDoorView(gone)).toMatchObject({ state: 'Offline' });
			expect(lockDoorView(gone).action).toBeUndefined();
		}
	});
});

describe('coverDoorView', () => {
	it('takes a second tap to open a way in, and one to close it', () => {
		for (const device_class of ['garage', 'gate', 'door', undefined])
			expect(coverDoorView(cover('closed', { device_class }))).toMatchObject({ action: 'open', confirm: true });
		expect(coverDoorView(cover('open'))).toMatchObject({ action: 'close', confirm: false, tone: 'warning' });
	});

	it('opens a shade at one tap', () => {
		const shade = { device_class: 'shade' };
		expect(coverDoorView(cover('closed', shade))).toMatchObject({ action: 'open', confirm: false });
		expect(coverDoorView(cover('open', shade)).tone).toBe('on');
		// Crept open a little after closing
		expect(coverDoorView(cover('open', { ...shade, current_position: 1 })).state).toBe('Closed');
	});

	it('closes one stopped partway', () => {
		expect(coverDoorView(cover('open', { current_position: 40 }))).toMatchObject({
			state: '40% open',
			action: 'close',
		});
	});

	it('stops one that moves, when it can', () => {
		expect(coverDoorView(cover('opening'))).toMatchObject({ state: 'Opening…', action: 'stop' });
		expect(coverDoorView(cover('closed'), 'opening')).toMatchObject({ moving: true, action: 'stop' });
		expect(coverDoorView(cover('opening'), 'stopping').action).toBeUndefined();
		expect(coverDoorView(cover('closing', { supported_features: 3 })).action).toBeUndefined();
	});

	it("never does anything to one it can't read", () => {
		expect(coverDoorView(cover('unavailable')).action).toBeUndefined();
		expect(coverDoorView(undefined)).toMatchObject({ state: 'Offline', confirm: false });
	});
});

it('knows when an action is done', () => {
	expect(doorPendingDone('locking', 'unlocked')).toBe(false);
	expect(doorPendingDone('locking', 'locked')).toBe(true);
	expect(doorPendingDone('locking', 'jammed')).toBe(true);
	expect(doorPendingDone('unlocking', 'unlocked')).toBe(true);
	expect(doorPendingDone('opening', 'opening')).toBe(false);
	expect(doorPendingDone('closing', 'closed')).toBe(true);
	expect(doorPendingDone('stopping', 'open')).toBe(true);
});

it('leaves out covers that only tilt', () => {
	expect(opensAndCloses(cover('open'))).toBe(true);
	expect(opensAndCloses(entity('cover.old', 'open'))).toBe(true);
	expect(opensAndCloses(cover('open', { supported_features: 240 }))).toBe(false);
});
