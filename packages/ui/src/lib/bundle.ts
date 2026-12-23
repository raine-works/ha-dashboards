/**
 * Which dashboards bundle this page runs, so it can tell when a newer one is installed. The bundle is
 * dashboards-<hash>.js wherever it's served (the integration's /raineworks_dashboards/, or
 * anywhere else), so the running module's own URL names it, and version.json sits beside it.
 *
 * @module
 */

/** `dashboards-<hash>.js` from a bundle's URL; null when it isn't one (a dev or test build). */
export function bundleFile(url: string | undefined): string | null {
	if (!url) return null;
	const match = /\/(dashboards-[0-9a-f]{12}\.js)(?:[?#].*)?$/.exec(url);
	return match ? match[1] : null;
}

/**
 * version.json beside a deployed bundle (it names the bundle installed last); null when it isn't one.
 *
 * It's asked for by the running bundle's name (`?for=`), because Home Assistant's service worker answers
 * from its cache first and only then fetches, whatever the request's `cache` mode says. Under one shared
 * address, the first page on a new release would be told the release before it is the latest.
 */
export function versionUrl(url: string | undefined): string | null {
	const file = bundleFile(url);
	return url && file ? new URL(`version.json?for=${file}`, url).href : null;
}

/** Where a tab keeps the bundle it last reloaded itself for. */
const RELOADED_FOR = 'raineworks-dashboards-reloaded-for';

/**
 * Whether the page may reload itself to get `file`: once per bundle in a tab, and it counts as used once
 * this says yes. A page that comes back on the old bundle (Home Assistant's service worker serves the page it
 * has when the server is slow or down) would otherwise reload every time it's looked at. False too
 * where the tab can't remember it (storage blocked): nothing would stop it going round.
 */
export function mayReloadFor(file: string, storage: () => Pick<Storage, 'getItem' | 'setItem'>): boolean {
	try {
		const kept = storage();
		if (kept.getItem(RELOADED_FOR) === file) return false;
		kept.setItem(RELOADED_FOR, file);
		return true;
	} catch {
		return false;
	}
}
