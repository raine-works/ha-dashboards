/**
 * A lock's or a cover's widget: what it shows, live, and what tapping it does.
 *
 * @module
 */

import { useEffect, useRef, useState } from 'preact/compat';
import { CONFIRM_TIMEOUT_MS, useHassApi, useHassSelector } from '../../context/HassContext';
import { discoverDoorLocks, LOCK_FAULTS_ENTITY, lockFaultEntity, lockFaultsIn } from '../../lib/security';
import { serviceErrorMessage } from '../../lib/service-calls';
import {
	COVER_SERVICES,
	coverDoorView,
	DOOR_PENDING,
	type DoorAction,
	type DoorPending,
	doorPendingDone,
	lockDoorView,
} from '../../lib/widget-doors';
import type { HassEntity } from '../../types/homeassistant';
import { toast } from '../ui';

/** How long a first tap waits for the second. */
const ASK_MS = 4000;
/** A second tap sooner than this is a double tap, not an answer. */
const DOUBLE_TAP_MS = 350;

/**
 * A lock's or cover's state and its tap, or a null `view` for a widget of another kind.
 *
 * @returns `view` (with the action on its way), `asking` (the action waiting for its second tap, which
 * unlocking and opening a way in take) and `tap()`. An action Home Assistant refuses says so in a
 * toast, and the widget goes back to what's reported.
 */
export function useDoorWidget(entityId: string, entity: HassEntity | undefined, name: string) {
	const { callService, getHass } = useHassApi();
	const [pending, setPending] = useState<DoorPending | undefined>();
	// Locking an open door waits for it to close (script.safe_lock_door), however long that takes
	const [held, setHeld] = useState(false);
	const [asking, setAsking] = useState<DoorAction | undefined>();
	const askedAt = useRef(0);
	const isLock = entityId.startsWith('lock.');
	const isCover = entityId.startsWith('cover.');

	// The lock's door contact, and whether its last lock failed
	const lock = useHassSelector(
		(hass) => {
			if (!hass || !isLock) return null;
			return {
				contactId: discoverDoorLocks(hass, hass.states).find((door) => door.id === entityId)?.contactId,
				fault: lockFaultsIn(hass.states, [entityId]).has(entityId),
			};
		},
		{
			watch: (id) =>
				isLock &&
				(id === entityId ||
					id === LOCK_FAULTS_ENTITY ||
					id === lockFaultEntity(entityId) ||
					(id.startsWith('binary_sensor.') && getHass()?.states[id]?.attributes.device_class === 'door')),
		},
	);

	const state = entity?.state;
	useEffect(() => {
		if (pending && doorPendingDone(pending, state)) setPending(undefined);
	}, [pending, state]);
	useEffect(() => {
		if (!pending || held) return;
		const timer = setTimeout(() => setPending(undefined), CONFIRM_TIMEOUT_MS);
		return () => clearTimeout(timer);
	}, [pending, held]);
	useEffect(() => {
		if (!asking) return;
		const timer = setTimeout(() => setAsking(undefined), ASK_MS);
		return () => clearTimeout(timer);
	}, [asking]);

	const view = isLock ? lockDoorView(entity, pending, lock?.fault) : isCover ? coverDoorView(entity, pending) : null;

	const send = (action: DoorAction) => {
		setPending(DOOR_PENDING[action]);
		const waits = action === 'lock' && !!lock?.contactId;
		setHeld(waits);
		const sent =
			action === 'lock' && lock?.contactId
				? callService(
						'script',
						'safe_lock_door',
						{ lock_entity: entityId, door_sensor: lock.contactId },
						{ errors: 'throw' },
					)
				: action === 'lock' || action === 'unlock'
					? callService('lock', action, { entity_id: entityId }, { errors: 'throw' })
					: callService('cover', COVER_SERVICES[action], { entity_id: entityId }, { errors: 'throw' });
		sent.then(
			() => setHeld(false),
			(error) => {
				setHeld(false);
				setPending(undefined);
				toast.error(`Couldn't ${action} ${name}`, {
					id: `camera-widget:${entityId}`,
					description: serviceErrorMessage(error),
				});
			},
		);
	};

	// Asked about something it no longer does (someone locked it meanwhile): not asked
	const waiting = asking && view?.action === asking ? asking : undefined;
	const tap = () => {
		const action = view?.action;
		if (!view || !action) return;
		if (view.confirm && waiting !== action) {
			askedAt.current = Date.now();
			setAsking(action);
			return;
		}
		if (view.confirm && Date.now() - askedAt.current < DOUBLE_TAP_MS) return;
		setAsking(undefined);
		send(action);
	};

	return { view, asking: waiting, tap };
}
