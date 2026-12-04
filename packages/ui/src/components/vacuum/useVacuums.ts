/**
 * The robot vacuums as the header chip and the dialog read them: each one with what it's doing, the
 * rooms each can clean, and the toast when one gets a problem.
 *
 * @module
 */

import { useEffect, useState } from 'preact/compat';
import { useHassApi, useHassReady, useHassSelector } from '../../context/HassContext';
import { isRecent, serverNow } from '../../lib/alerts';
import { INTEGRATION } from '../../lib/household';
import {
	discoverVacuums,
	getVacuumView,
	newProblem,
	type Vacuum,
	type VacuumRoom,
	type VacuumView,
	vacuumRooms,
	vacuumWatch,
} from '../../lib/vacuums';
import type { HomeAssistant } from '../../types/homeassistant';
import { toast } from '../ui';

/** A vacuum with what it's doing now. */
export interface VacuumState {
	vacuum: Vacuum;
	view: VacuumView;
}

/** Every robot vacuum (discovered) with its view; re-renders only when a vacuum or its own entities change. */
export function useVacuums(): VacuumState[] {
	const vacuums = useHassSelector((hass) => (hass ? discoverVacuums(hass, hass.states) : []), { watch: ['vacuum'] });
	const watch = vacuumWatch(vacuums);
	return useHassSelector(
		(hass) => vacuums.map((vacuum) => ({ vacuum, view: getVacuumView(vacuum, hass?.states ?? {}) })),
		{ watch },
	);
}

/** Each vacuum's mapped area ids, as Home Assistant's entity settings keep them. */
type AreaMap = Record<string, string[]>;

interface RegistryOptions {
	options?: { vacuum?: { area_mapping?: Record<string, unknown[]> } };
}

/**
 * The areas each vacuum's map is matched to: from the integration, which answers any user; else from
 * Home Assistant's entity settings, which only answer an administrator. Nothing when neither can say.
 */
async function loadAreaMaps(hass: HomeAssistant, vacuumIds: readonly string[]): Promise<AreaMap> {
	const callWS = hass.callWS;
	if (!callWS) return {};
	if (hass.config?.components?.includes(INTEGRATION)) {
		const answer = await callWS<{ vacuums?: AreaMap }>({ type: `${INTEGRATION}/vacuum_areas` });
		return answer?.vacuums ?? {};
	}
	const entries = await Promise.all(
		vacuumIds.map((entity_id) =>
			callWS<RegistryOptions>({ type: 'config/entity_registry/get', entity_id })
				.then((entry): [string, string[]] => [
					entity_id,
					Object.entries(entry?.options?.vacuum?.area_mapping ?? {})
						.filter(([, segments]) => Array.isArray(segments) && segments.length > 0)
						.map(([area]) => area),
				])
				.catch((): [string, string[]] => [entity_id, []]),
		),
	);
	return Object.fromEntries(entries);
}

/**
 * The rooms each vacuum can clean (by name), read while `active` (the dialog is open): a room
 * matched in Home Assistant since shows the next time it opens. Empty while loading or when they
 * can't be read.
 */
export function useVacuumRooms(vacuumIds: readonly string[], active: boolean): Record<string, VacuumRoom[]> {
	const { getHass } = useHassApi();
	const ready = useHassReady();
	const areas = useHassSelector((hass) => hass?.areas, { watch: [] });
	const [maps, setMaps] = useState<AreaMap>({});
	const key = vacuumIds.join(',');
	useEffect(() => {
		const hass = getHass();
		if (!active || !ready || !hass?.callWS || !key) return;
		let current = true;
		loadAreaMaps(hass, key.split(','))
			.then((loaded) => {
				if (current) setMaps(loaded);
			})
			.catch((err) => console.warn("Raineworks Dashboards: couldn't read the vacuums' rooms", err));
		return () => {
			current = false;
		};
	}, [active, ready, key]);
	return Object.fromEntries(vacuumIds.map((id) => [id, vacuumRooms(maps[id] ?? [], areas)]));
}

/**
 * A toast when a vacuum gets a problem ("Bin full"), as it happens (never one it already had when the
 * page loaded or it came back online), and away once the problem is gone. `onView` opens it.
 */
export function useVacuumProblemToasts(vacuums: readonly VacuumState[], onView: (entityId: string) => void) {
	const { getHass } = useHassApi();
	// Each vacuum's problem as last seen; absent until first seen, and while it's offline (state, not a
	// ref, so the React Compiler keeps the hook)
	const [seen, setSeen] = useState<Record<string, string | null>>({});
	const key = vacuums.map(({ vacuum, view }) => `${vacuum.entityId}:${view.status}:${view.problem ?? ''}`).join('|');
	useEffect(() => {
		const next: Record<string, string | null> = {};
		const now = serverNow(getHass()?.states);
		for (const { vacuum, view } of vacuums) {
			if (view.status === 'unavailable') continue;
			const before = vacuum.entityId in seen ? seen[vacuum.entityId] : undefined;
			const id = `vacuum:${vacuum.entityId}`;
			if (newProblem(before, view.problem) && isRecent(view.since, now)) {
				toast.warning(`${vacuum.name} needs help`, {
					id,
					// "Needs help" says nothing the title doesn't
					description: view.problem === 'Needs help' ? undefined : (view.problem ?? undefined),
					duration: 60_000,
					action: { label: 'View', onClick: () => onView(vacuum.entityId) },
				});
			} else if (before && !view.problem) toast.dismiss(id);
			next[vacuum.entityId] = view.problem;
		}
		setSeen(next);
	}, [key]);
}
