/**
 * The vacuums' dialog, loaded the first time it opens (a chunk of its own, ~15KB with its controls),
 * then kept mounted so it closes with its usual slide.
 *
 * @module
 */

import type React from 'preact/compat';
import { lazy, Suspense, useState } from 'preact/compat';
import type { VacuumState } from './useVacuums';

const VacuumDialog = lazy(() => import('./VacuumDialog'));

/** `VacuumDialog`'s props: open or not, its close, the vacuums and the one to show first. */
export interface VacuumDialogProps {
	isOpen: boolean;
	onClose: () => void;
	vacuums: readonly VacuumState[];
	initial?: string | null;
}

/** The vacuums' dialog, nothing until it first opens. */
export const VacuumDialogOnDemand: React.FC<VacuumDialogProps> = (props) => {
	const [opened, setOpened] = useState(false);
	if (props.isOpen && !opened) setOpened(true);
	if (!props.isOpen && !opened) return null;
	return (
		<Suspense fallback={null}>
			<VacuumDialog {...props} />
		</Suspense>
	);
};
