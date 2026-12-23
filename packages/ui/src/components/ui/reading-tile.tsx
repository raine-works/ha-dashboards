/**
 * Panel extension: a labeled reading in a feature dialog's grid of them (the weather's, the cars').
 *
 * @module
 */

import type { LucideIcon } from 'lucide-react';
import type React from 'preact/compat';

/** A labeled reading: its label on top, the value at the bottom, with a line under it when there's more to say. */
export const ReadingTile: React.FC<{ icon: LucideIcon; label: string; value: string; detail?: string }> = ({
	icon: Icon,
	label,
	value,
	detail,
}) => (
	<div className="flex min-w-0 flex-col justify-between gap-2 rounded-lg border bg-card p-3">
		<span className="flex items-center gap-1.5 font-semibold text-muted-foreground text-xs uppercase tracking-wide">
			<Icon className="size-3.5 shrink-0" />
			<span className="truncate">{label}</span>
		</span>
		<span className="flex min-w-0 flex-col gap-1">
			<span className="truncate font-semibold text-xl leading-tight">{value}</span>
			{detail && <span className="truncate text-muted-foreground text-xs">{detail}</span>}
		</span>
	</div>
);
