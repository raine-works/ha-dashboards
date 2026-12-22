/** Opening a camera from a link in the page's URL (a notification's tap action). */

import { useEffect, useState } from 'preact/compat';
import { linkedCamera, linkedEvent } from '../lib/cameras';
import { watchLocation } from './useLinkedParams';

/** What a camera link asks for. */
export interface LinkedCamera {
	/** The camera entity. */
	camera: string;
	/** The UniFi Protect event it's about, if any: its clip opens once it's over. */
	event?: string;
	/** Different for each link followed, so the same one tapped again opens afresh. */
	key: number;
}

/**
 * A camera to open from the page's link (`?camera=<entity>`, e.g. a package notification's tap
 * action, with `&event=<event id>` for a doorbell's ring), checked on load and on Home Assistant's
 * in-app navigation (the Companion app navigates to a notification's URL when it's already open).
 * The parameters are taken off the URL once read, so a reload doesn't open the camera again. `clear`
 * when the viewer closes.
 */
export function useLinkedCamera(): [LinkedCamera | undefined, () => void] {
	const [linked, setLinked] = useState<LinkedCamera | undefined>();

	useEffect(
		() =>
			watchLocation(() => {
				const camera = linkedCamera(window.location.search);
				if (!camera) return;
				const event = linkedEvent(window.location.search);
				setLinked((last) => ({ camera, event, key: (last?.key ?? 0) + 1 }));
				const url = new URL(window.location.href);
				url.searchParams.delete('camera');
				url.searchParams.delete('event');
				window.history.replaceState(window.history.state, '', url);
			}),
		[],
	);

	return [linked, () => setLinked(undefined)];
}
