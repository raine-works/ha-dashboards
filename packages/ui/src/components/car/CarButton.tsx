/**
 * The header's car chip: shown while a parked car has something open or one is charging, opening its
 * dialog.
 *
 * @module
 */

import { Car } from 'lucide-react';
import type React from 'preact/compat';
import { useState } from 'preact/compat';
import { type CarSummary, carEnergy, carSummary } from '../../lib/cars';
import { cn } from '../../lib/utils';
import { Button, type ButtonProps } from '../ui';
import { CarDialogOnDemand } from './CarDialogOnDemand';
import { useCars } from './useCars';

/** Each summary's classes, in theme status tokens: its icon and its dot. */
const STYLES: Record<CarSummary['tone'], { text: string; dot: string }> = {
	attention: { text: 'text-warning', dot: 'bg-warning' },
	charging: { text: 'text-success', dot: 'bg-success' },
};

/**
 * The cars in the header: shown only while one needs a look (open while parked, amber, first; else
 * charging); its label goes below xl, where a dot says the same. `always` keeps it as an icon
 * otherwise (the phone header, which has no More menu).
 */
export const CarButton: React.FC<{ size?: ButtonProps['size']; always?: boolean; className?: string }> = ({
	size = 'md',
	always,
	className,
}) => {
	const cars = useCars();
	const [open, setOpen] = useState<string | null>(null);
	const summary = carSummary(cars);
	const first = cars[0];
	if (!first || (!summary && !always && open === null)) return null;

	const style = summary ? STYLES[summary.tone] : undefined;
	const iconOnly = size === 'sm' || size === 'icon-sm' || size === 'icon-md';
	const description =
		summary?.description ??
		(cars.length > 1 ? `${cars.length} cars` : [first.car.name, carEnergy(first.view)].filter(Boolean).join(': '));
	return (
		<>
			{(summary || always) && (
				<Button
					variant="secondary"
					size={size}
					onClick={() => setOpen(summary?.id ?? '')}
					aria-label={`Car: ${description}`}
					title={description}
					className={cn('relative', className)}
				>
					<Car className={style?.text} />
					{summary && !iconOnly && <span className="max-xl:hidden">{summary.label}</span>}
					{style && (
						<span
							className={cn('absolute top-1.5 right-1.5 size-2 rounded-full', !iconOnly && 'xl:hidden', style.dot)}
						/>
					)}
				</Button>
			)}
			<CarDialogOnDemand isOpen={open !== null} onClose={() => setOpen(null)} cars={cars} initial={open} />
		</>
	);
};
