import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { render } from 'preact';
import { HassProvider, useHassSelector } from '../../context/HassContext';
import { recordingPlayback } from '../../lib/brief';
import { createHassStore } from '../../lib/hass-store';
import type { HomeAssistant } from '../../types/homeassistant';
import { useParkedNow } from '../useParkedNow';

// Preact looks at the page's document as it renders; nothing here draws into it
const page = globalThis as { document?: unknown };
const realDocument = page.document;
beforeAll(() => {
	page.document = {};
});
afterAll(() => {
	page.document = realDocument;
});

describe('useParkedNow', () => {
	it('drops a finished recording when its minute is up, with no update from Home Assistant', async () => {
		const file = 'daily-brief-2026-12-18.mp3';
		const kitchen = {
			entity_id: 'media_player.kitchen',
			state: 'idle',
			attributes: {
				mass_player_type: 'player',
				media_content_id: file,
				media_duration: 122,
				media_position: 0,
				// Its minute is up a moment from now
				media_position_updated_at: new Date(Date.now() - 60_000 + 300).toISOString(),
			},
			last_changed: '',
			last_updated: '',
		};
		const store = createHassStore({ states: { [kitchen.entity_id]: kitchen } } as unknown as HomeAssistant);
		const shown: number[] = [];
		const Speakers = () => {
			const now = useParkedNow();
			shown.push(useHassSelector((hass) => recordingPlayback(hass?.states ?? {}, file, undefined, now)).length);
			return null;
		};
		// As much of a DOM node as Preact needs to draw nothing into
		const root = { nodeType: 1, childNodes: [], firstChild: null } as unknown as Element;
		render(
			<HassProvider store={store}>
				<Speakers />
			</HassProvider>,
			root,
		);
		expect(shown).toEqual([1]);
		await Bun.sleep(700);
		expect(shown.at(-1)).toBe(0);
		render(null, root);
	});
});
