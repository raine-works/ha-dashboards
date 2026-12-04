/**
 * The header's robot vacuum chip: shown while a vacuum cleans, heads home, is paused or needs help,
 * opening its dialog. Also owns the problem toasts and the `?vacuum=<entity>` link a push opens.
 *
 * @module
 */

import type React from 'preact/compat';
import { useEffect, useState } from 'preact/compat';
import { useLinkedParams } from '../../hooks/useLinkedParams';
import { cn } from '../../lib/utils';
import { type VacuumSummary, vacuumSummary } from '../../lib/vacuums';
import { IconRobotVacuum } from '../Icons';
import { Button, type ButtonProps } from '../ui';
import { useVacuumProblemToasts, useVacuums } from './useVacuums';
import { VacuumDialogOnDemand } from './VacuumDialogOnDemand';

/** Each summary's classes, in theme status tokens: its icon and its dot. */
const STYLES: Record<VacuumSummary['status'], { text: string; dot: string }> = {
	error: { text: 'text-warning', dot: 'bg-warning' },
	cleaning: { text: 'text-info', dot: 'bg-info animate-pulse motion-reduce:animate-none' },
	returning: { text: 'text-info', dot: 'bg-info' },
	paused: { text: 'text-muted-foreground', dot: 'bg-muted-foreground' },
};

/**
 * The vacuums in the header: shown only while one needs a look (a problem, amber, first; else
 * cleaning or heading home, blue; else paused); its label goes below xl, where a dot says the same.
 * `always` keeps it as an icon while they're all docked (the phone header, which has no More menu).
 */
export const VacuumButton: React.FC<{ size?: ButtonProps['size']; always?: boolean; className?: string }> = ({
	size = 'md',
	always,
	className,
}) => {
	const vacuums = useVacuums();
	const [open, setOpen] = useState<string | null>(null);
	const [link, clearLink] = useLinkedParams(['vacuum']);
	useEffect(() => {
		if (link) setOpen(link.vacuum);
	}, [link]);
	useVacuumProblemToasts(vacuums, setOpen);
	const summary = vacuumSummary(vacuums);
	if (vacuums.length === 0 || (!summary && !always && open === null)) return null;

	const style = summary ? STYLES[summary.status] : undefined;
	const iconOnly = size === 'sm' || size === 'icon-sm' || size === 'icon-md';
	const description = summary?.description ?? `${vacuums.length === 1 ? vacuums[0]?.vacuum.name : 'Vacuums'}: docked`;
	return (
		<>
			{(summary || always) && (
				<Button
					variant="secondary"
					size={size}
					onClick={() => setOpen(summary?.entityId ?? '')}
					aria-label={`Vacuum: ${description}`}
					title={description}
					className={cn('relative', className)}
				>
					<IconRobotVacuum className={style?.text} />
					{summary && !iconOnly && <span className="max-xl:hidden">{summary.label}</span>}
					{style && (
						<span
							className={cn('absolute top-1.5 right-1.5 size-2 rounded-full', !iconOnly && 'xl:hidden', style.dot)}
						/>
					)}
				</Button>
			)}
			<VacuumDialogOnDemand
				isOpen={open !== null}
				onClose={() => {
					setOpen(null);
					clearLink();
				}}
				vacuums={vacuums}
				initial={open}
			/>
		</>
	);
};
