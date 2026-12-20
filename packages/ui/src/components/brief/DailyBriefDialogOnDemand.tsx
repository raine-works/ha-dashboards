/**
 * The Daily dialog, loaded the first time it opens (a chunk of its own: the brief, the affirmation,
 * the Study tab and their playback), then kept mounted so it closes with its usual slide.
 *
 * @module
 */

import type React from 'preact/compat';
import { lazy, Suspense, useState } from 'preact/compat';
import type { DailyBriefDialogProps } from './DailyBriefDialog';

const DailyBriefDialog = lazy(() => import('./DailyBriefDialog'));

/** The Daily dialog, nothing until it first opens (a `?brief=1` link opens it as a tap does). */
export const DailyBriefDialogOnDemand: React.FC<DailyBriefDialogProps> = (props) => {
	const [opened, setOpened] = useState(false);
	if (props.isOpen && !opened) setOpened(true);
	if (!props.isOpen && !opened) return null;
	return (
		<Suspense fallback={null}>
			<DailyBriefDialog {...props} />
		</Suspense>
	);
};
