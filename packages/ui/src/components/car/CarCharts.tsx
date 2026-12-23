/**
 * The cars dialog's Recharts charts (shadcn's chart), loaded with import() when the dialog first
 * opens, like the weather and pets dialogs': Recharts stays out of the bundle every page loads.
 *
 * @module
 */

import type React from 'preact/compat';
import { useId } from 'preact/compat';
import {
	Area,
	Bar,
	BarChart,
	CartesianGrid,
	ComposedChart,
	Line,
	type TooltipContentProps,
	XAxis,
	YAxis,
} from 'recharts';
import { type CarRow, dayStarts, HISTORY_DAYS } from '../../lib/car-history';
import { formatTime } from '../../lib/time';
import { type ChartConfig, ChartContainer, ChartTooltip, ChartTooltipContent } from '../ui/chart';
import { ChartTooltipRow } from '../ui/chart-tooltip-row';

/** A line of a chart: its key in the rows, its name and its color (`var(--chart-<n>)`). */
export interface CarSeries {
	key: string;
	name: string;
	color: string;
}

const weekday = (at: number) => new Date(at).toLocaleDateString('en-US', { weekday: 'short' });
const day = (at: number) =>
	new Date(at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const hour = (at: number) => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric' });

const configFor = (series: readonly CarSeries[]): ChartConfig =>
	Object.fromEntries(series.map((s) => [s.key, { label: s.name, color: s.color }]));

const tooltip =
	(series: readonly CarSeries[], format: (value: number) => string, label: (at: number) => string) =>
	({ active, payload }: TooltipContentProps<number, string>) => {
		if (!active || !payload?.length) return null;
		const row = payload[0].payload as CarRow;
		return (
			<ChartTooltipContent
				active
				payload={payload.slice(0, 1)}
				label={label(row.at)}
				labelFormatter={(text) => text}
				formatter={() => (
					<div className="flex w-full flex-col gap-1">
						{series.map((s) => {
							const value = row[s.key];
							return value == null ? null : (
								<ChartTooltipRow key={s.key} fill={s.color} name={s.name} value={format(value)} />
							);
						})}
					</div>
				)}
			/>
		);
	};

/**
 * Readings over time: the first series as an area, any other as a line over it. `domain` fixes the
 * scale (0–100 for a level), else it follows the readings; `days` ticks each midnight of a week, else
 * the hours of a day.
 */
export const TrendChart: React.FC<{
	rows: CarRow[];
	series: CarSeries[];
	format: (value: number) => string;
	domain?: [number, number];
	days?: boolean;
	className?: string;
}> = ({ rows, series, format, domain, days = false, className }) => {
	const fill = `car-${useId().replace(/[^\w-]/g, '')}`;
	const [first, ...others] = series;
	const midnights = dayStarts(HISTORY_DAYS, rows.at(-1)?.at ?? 0);
	return (
		<ChartContainer config={configFor(series)} className={className}>
			<ComposedChart data={rows} accessibilityLayer margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
				<defs>
					<linearGradient id={fill} x1="0" y1="0" x2="0" y2="1">
						<stop offset="0%" stopColor={`var(--color-${first.key})`} stopOpacity={0.3} />
						<stop offset="100%" stopColor={`var(--color-${first.key})`} stopOpacity={0.02} />
					</linearGradient>
				</defs>
				<CartesianGrid vertical={false} />
				<XAxis
					dataKey="at"
					type="number"
					scale="time"
					domain={['dataMin', 'dataMax']}
					ticks={days ? midnights : undefined}
					tickFormatter={days ? weekday : hour}
					tickLine={false}
					axisLine={false}
					tickMargin={8}
					minTickGap={24}
				/>
				<YAxis
					tickLine={false}
					axisLine={false}
					width={44}
					tickCount={domain ? 5 : 4}
					domain={domain ?? [(min: number) => Math.floor(min - 2), (max: number) => Math.ceil(max + 2)]}
					allowDecimals={false}
					tickFormatter={format}
				/>
				<ChartTooltip
					cursor={{ stroke: 'var(--border)' }}
					content={tooltip(series, format, (at) => `${day(at)}, ${formatTime(new Date(at))}`)}
				/>
				<Area
					dataKey={first.key}
					type="monotone"
					stroke={`var(--color-${first.key})`}
					strokeWidth={2}
					fill={`url(#${fill})`}
					isAnimationActive={false}
				/>
				{others.map((s) => (
					<Line
						key={s.key}
						dataKey={s.key}
						type="monotone"
						stroke={`var(--color-${s.key})`}
						strokeWidth={2}
						dot={false}
						isAnimationActive={false}
					/>
				))}
			</ComposedChart>
		</ChartContainer>
	);
};

/** A total a day as columns (how far it went, how much it charged), today last. */
export const DayBars: React.FC<{
	rows: { at: number; value: number }[];
	name: string;
	color: string;
	format: (value: number) => string;
	className?: string;
}> = ({ rows, name, color, format, className }) => {
	const series = [{ key: 'value', name, color }];
	return (
		<ChartContainer config={configFor(series)} className={className}>
			<BarChart data={rows} accessibilityLayer margin={{ top: 8, right: 0, bottom: 0, left: 0 }}>
				<CartesianGrid vertical={false} />
				<XAxis
					dataKey="at"
					tickFormatter={weekday}
					tickLine={false}
					axisLine={false}
					tickMargin={8}
					interval="equidistantPreserveStart"
					minTickGap={4}
				/>
				<YAxis tickLine={false} axisLine={false} width={32} tickCount={4} allowDecimals={false} />
				<ChartTooltip cursor={{ fill: 'var(--muted)', opacity: 0.6 }} content={tooltip(series, format, day)} />
				<Bar
					dataKey="value"
					fill="var(--color-value)"
					maxBarSize={28}
					radius={[4, 4, 0, 0]}
					isAnimationActive={false}
				/>
			</BarChart>
		</ChartContainer>
	);
};
