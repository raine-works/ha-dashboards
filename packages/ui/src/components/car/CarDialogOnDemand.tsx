/**
 * The cars' dialog, loaded the first time it opens (a chunk of its own, its map another), then kept
 * mounted so it closes with its usual slide.
 *
 * @module
 */

import type React from 'preact/compat';
import { lazy, Suspense, useState } from 'preact/compat';
import type { CarState } from './useCars';

const CarDialog = lazy(() => import('./CarDialog'));

/** `CarDialog`'s props: open or not, its close, the cars and the one to show first (its device's id). */
export interface CarDialogProps {
	isOpen: boolean;
	onClose: () => void;
	cars: readonly CarState[];
	initial?: string | null;
}

/** The cars' dialog, nothing until it first opens. */
export const CarDialogOnDemand: React.FC<CarDialogProps> = (props) => {
	const [opened, setOpened] = useState(false);
	if (props.isOpen && !opened) setOpened(true);
	if (!props.isOpen && !opened) return null;
	return (
		<Suspense fallback={null}>
			<CarDialog {...props} />
		</Suspense>
	);
};
