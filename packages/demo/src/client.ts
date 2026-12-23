/**
 * The demo page: one dashboard card on the demo house (`?card=home` by default; `?card=panel` a wall
 * panel on the main floor with the timer, `?floor=upstairs` for another floor), the way Lovelace
 * mounts it: setConfig with the card's options, then a new hass on every change. `?light` shows the
 * light color scheme, `?theme=<id>` another theme, `?cameras` two cameras with widgets, as an administrator, and `?full`
 * every optional feature too (music, an alarm, TVs, pets…: full-house.ts).
 */

import { FULL_HOUSE } from './full-house';
import { createDemoHass } from './hass';

// The dashboards bundle, served as it's built (not bundled into this page), imported as Home
// Assistant's loader resource imports it
const BUNDLE = '/dist/dashboards.js';
await import(BUNDLE);

const params = new URLSearchParams(location.search);
const panel = params.get('card') === 'panel';
const tag = panel ? 'wall-panel-dashboard' : 'home-dashboard';
const options = panel ? { name: 'Demo wall panel', floor: params.get('floor') ?? 'main_floor', timer: true } : {};

// Home Assistant's stream player, which the viewer falls back to: here, the camera's still picture
customElements.define(
	'ha-camera-stream',
	class extends HTMLElement {
		set stateObj(camera: { attributes: { entity_picture?: string } }) {
			this.style.background = `center / contain no-repeat url("${camera.attributes.entity_picture ?? ''}")`;
		}
	},
);

await customElements.whenDefined(tag);
const card = document.createElement(tag) as HTMLElement & {
	setConfig(config: Record<string, unknown>): void;
	hass: unknown;
};
const full = params.has('full');
// No house settings: what a new house sees, everything found by discovery (the full house has some)
card.setConfig({
	type: `custom:${tag}`,
	...options,
	house: full ? FULL_HOUSE : {},
	...(params.has('light') && { color_scheme: 'light' }),
	// A theme by id (`?theme=neutral`); the house theme, Raineworks, otherwise
	...(params.get('theme') && { theme: params.get('theme') }),
});
const demo = createDemoHass(
	(hass) => {
		card.hass = hass;
	},
	{ full, cameras: full || params.has('cameras') },
);
card.hass = demo.get();
document.body.append(card);
// For trying things from the console: demo.set('binary_sensor.kitchen_window', 'off')
Object.assign(window, { demo });
