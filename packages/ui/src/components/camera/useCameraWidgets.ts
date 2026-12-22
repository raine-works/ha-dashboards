/**
 * The camera viewer's widgets, live from the integration, and saving them.
 *
 * @module
 */

import { useEffect, useState } from 'preact/compat';
import { useHassApi, useHassConnection } from '../../context/HassContext';
import { type CameraWidget, type CameraWidgets, parseCameraWidgets } from '../../lib/camera-widgets';
import { INTEGRATION } from '../../lib/household';
import { serviceErrorMessage } from '../../lib/service-calls';
import { toast } from '../ui';

/**
 * Every view's widgets while `enabled`, and as they change (`camera_widgets/subscribe`).
 *
 * @returns `views` by `cameraViewKey`; `supported`, false until the integration answers (one from
 * before widgets never does, so nothing shows); and `save(view, widgets)`, which shows an
 * administrator's list at once and puts the old one back, with a toast, when it's refused.
 */
export function useCameraWidgets(enabled: boolean) {
	const connection = useHassConnection();
	const { getHass } = useHassApi();
	const [reported, setReported] = useState<CameraWidgets | null>(null);
	// Lists on their way to Home Assistant, over the reported ones
	const [saving, setSaving] = useState<CameraWidgets>({});

	useEffect(() => {
		if (!enabled || !connection?.subscribeMessage) return;
		let cancelled = false;
		let unsubscribe: (() => void) | undefined;
		connection
			.subscribeMessage<{ views?: unknown }>(
				(event) => {
					if (!cancelled) setReported(parseCameraWidgets(event.views));
				},
				{ type: `${INTEGRATION}/camera_widgets/subscribe` },
			)
			.then((unsub) => {
				if (cancelled) unsub();
				else unsubscribe = unsub;
			})
			.catch((error) => console.debug("The integration doesn't have camera widgets:", error));
		return () => {
			cancelled = true;
			unsubscribe?.();
			setReported(null);
		};
	}, [enabled, connection]);

	const save = (view: string, widgets: CameraWidget[]) => {
		setSaving((current) => ({ ...current, [view]: widgets }));
		const send = getHass()?.callWS?.({ type: `${INTEGRATION}/camera_widgets/save`, view, widgets });
		(send ?? Promise.reject(new Error('Not connected to Home Assistant')))
			.catch((error) => {
				toast.error("Couldn't save the camera's widgets", { description: serviceErrorMessage(error) });
			})
			.finally(() => {
				// Reported by now (the change comes before the answer), unless a newer list is on its way
				setSaving((current) => {
					if (current[view] !== widgets) return current;
					return Object.fromEntries(Object.entries(current).filter(([key]) => key !== view));
				});
			});
	};

	return { views: { ...reported, ...saving } as CameraWidgets, supported: reported !== null, save };
}
