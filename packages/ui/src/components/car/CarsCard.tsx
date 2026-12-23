/**
 * The cars as a section of their own (the `raineworks-cars` card): a row per car, opening its dialog.
 *
 * @module
 */

import { Car } from 'lucide-react';
import type React from 'preact/compat';
import { useState } from 'preact/compat';
import { type CarView, carEnergy, carStatus } from '../../lib/cars';
import { withErrorBoundary } from '../layout/ErrorBoundary';
import { SectionGroup } from '../layout/Section';
import { DeviceRow } from '../ui';
import { CarDialogOnDemand } from './CarDialogOnDemand';
import { useCars } from './useCars';

/** A car in one line, what's open first: "Trunk open", else "82% · 246 mi · Parked · Home". */
const lineOf = (view: CarView) =>
	view.open.length > 0
		? `${view.open.join(', ')} open`
		: [carEnergy(view), carStatus(view), view.place !== 'Unknown' && view.place].filter(Boolean).join(' · ');

const CarsCardContent: React.FC = () => {
	const cars = useCars();
	const [open, setOpen] = useState<string | null>(null);
	return (
		<>
			<SectionGroup label="Cars" surface>
				{cars.map(({ car, view }) => (
					<DeviceRow
						key={car.id}
						icon={<Car />}
						tone={view.open.length ? 'warning' : view.charging === 'charging' ? 'success' : 'off'}
						name={car.name}
						status={lineOf(view)}
						statusTone={view.open.length ? 'warning' : undefined}
						onOpen={() => setOpen(car.id)}
					/>
				))}
			</SectionGroup>
			<CarDialogOnDemand isOpen={open !== null} onClose={() => setOpen(null)} cars={cars} initial={open} />
		</>
	);
};

/** Every car, a row each; a crash here leaves the rest of the page working. */
export const CarsCard = withErrorBoundary(CarsCardContent, 'Cars');
