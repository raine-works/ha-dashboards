/**
 * What a lock's or a cover's widget on a camera's picture shows, and what a tap on it does.
 *
 * @module
 */
import type { HassEntity } from '../types/homeassistant';
import { type GaragePending, garagePendingDone, garageStatus, lockStatus } from './security';

/** What a tap asks for. */
export type DoorAction = 'lock' | 'unlock' | 'open' | 'close' | 'stop';

/** An action on its way, until Home Assistant reports it done. */
export type DoorPending = 'locking' | 'unlocking' | GaragePending;

/** What an action shows as while it's on its way. */
export const DOOR_PENDING: Record<DoorAction, DoorPending> = {
	lock: 'locking',
	unlock: 'unlocking',
	open: 'opening',
	close: 'closing',
	stop: 'stopping',
};

/** The cover service for each cover action. */
export const COVER_SERVICES = { open: 'open_cover', close: 'close_cover', stop: 'stop_cover' } as const;

/** A lock or cover, as its widget shows it. */
export interface DoorView {
	/** Its state in words ("Locked", "Opening…"). */
	state: string;
	/** Locked or shut: its icon is the closed one. */
	closed: boolean;
	/** On its way. */
	moving: boolean;
	/** `warning` for a way in that's open or unlocked, `alarm` for a jammed lock, `on` for an open shade. */
	tone?: 'on' | 'warning' | 'alarm';
	/** What a tap does; none while there's nothing to do (offline, or on its way with no stopping it). */
	action?: DoorAction;
	/** The action lets someone in, so it takes a second tap. */
	confirm: boolean;
}

const SHADING_CLASSES: readonly unknown[] = ['awning', 'blind', 'curtain', 'damper', 'shade', 'shutter'];
/**
 * Whether a cover (its device class) is one nobody walks in through. Any other, one with no device
 * class included, is taken for a way in.
 */
export const isShading = (deviceClass: unknown) => SHADING_CLASSES.includes(deviceClass);

const SUPPORT_OPEN = 1;
const SUPPORT_CLOSE = 2;
const SUPPORT_STOP = 8;
// A curtain robot creeps to 1% after closing
const SHADE_CLOSED_AT_MOST = 1;

/** Whether a cover opens and closes; one that only tilts can't be a widget. */
export function opensAndCloses(entity: HassEntity): boolean {
	const features = entity.attributes.supported_features;
	return typeof features !== 'number' || ((features & SUPPORT_OPEN) !== 0 && (features & SUPPORT_CLOSE) !== 0);
}

const LOCK_VIEWS: Record<ReturnType<typeof lockStatus>, DoorView> = {
	locked: { state: 'Locked', closed: true, moving: false, action: 'unlock', confirm: true },
	unlocked: { state: 'Unlocked', closed: false, moving: false, tone: 'warning', action: 'lock', confirm: false },
	locking: { state: 'Locking…', closed: true, moving: true, confirm: false },
	unlocking: { state: 'Unlocking…', closed: false, moving: true, confirm: false },
	jammed: { state: 'Jammed', closed: false, moving: false, tone: 'alarm', action: 'lock', confirm: false },
	offline: { state: 'Offline', closed: true, moving: false, confirm: false },
};

/**
 * What a lock shows and does: one that isn't locked locks at a tap, a locked one unlocks at two.
 *
 * @param pending An action sent and not reported yet.
 * @param fault Whether its last lock failed (`lockFaultsIn`).
 */
export const lockDoorView = (entity: HassEntity | undefined, pending?: DoorPending, fault = false): DoorView =>
	LOCK_VIEWS[lockStatus(entity?.state, pending === 'locking' || pending === 'unlocking' ? pending : undefined, fault)];

/**
 * What a cover shows and does: a closed one opens (at two taps when it's a way in: a garage door, a
 * gate), an open or partly open one closes, and one that's moving stops, when it can.
 *
 * @param pending An action sent and not reported yet.
 */
export function coverDoorView(entity: HassEntity | undefined, pending?: DoorPending): DoorView {
	const { device_class: deviceClass, current_position: position, supported_features } = entity?.attributes ?? {};
	const shading = isShading(deviceClass);
	const sent = pending === 'opening' || pending === 'closing' || pending === 'stopping' ? pending : undefined;
	const reported = garageStatus(entity?.state, sent, position);
	const crept = shading && reported === 'stopped' && Number(position) <= SHADE_CLOSED_AT_MOST;
	const status = crept ? 'closed' : reported;
	const tone = shading ? 'on' : 'warning';
	switch (status) {
		case 'offline':
			return { state: 'Offline', closed: true, moving: false, confirm: false };
		case 'closed':
			return { state: 'Closed', closed: true, moving: false, action: 'open', confirm: !shading };
		case 'open':
			return { state: 'Open', closed: false, moving: false, tone, action: 'close', confirm: false };
		case 'stopped':
			return { state: `${position}% open`, closed: false, moving: false, tone, action: 'close', confirm: false };
		default: {
			const canStop = ((Number(supported_features) || 0) & SUPPORT_STOP) !== 0 && sent !== 'stopping';
			return {
				state: status === 'opening' ? 'Opening…' : 'Closing…',
				closed: false,
				moving: true,
				tone,
				action: canStop ? 'stop' : undefined,
				confirm: false,
			};
		}
	}
}

/** Whether Home Assistant has reported an action done. A jammed lock is done locking. */
export function doorPendingDone(pending: DoorPending, state: string | undefined): boolean {
	if (pending === 'locking') return state === 'locked' || state === 'jammed';
	if (pending === 'unlocking') return state === 'unlocked' || state === 'open';
	return garagePendingDone(pending, state);
}
