/**
 * A section group's devices by floor, as Lighting lists its rooms: the floor's name, then its devices
 * on one surface.
 *
 * @module
 */

import type { ComponentChildren } from 'preact';
import type { FloorGroup } from '../../lib/floors';
import { SectionGroup } from './Section';

/** Each floor's rows (`groupByFloor()`) under its name; `children` draws one row, with its key. */
export function FloorGroups<T>({
	groups,
	children,
}: {
	groups: FloorGroup<T>[];
	children: (item: T) => ComponentChildren;
}) {
	return (
		<>
			{groups.map((group) => (
				<div key={group.floorId ?? ''} className="flex min-w-0 flex-col gap-1.5">
					{/* A step below the group's own label, so "Fans" and "Upstairs" don't read as two groups */}
					{group.name && <h4 className="truncate px-1 text-caption text-muted-foreground">{group.name}</h4>}
					<SectionGroup surface>{group.items.map(children)}</SectionGroup>
				</div>
			))}
		</>
	);
}
