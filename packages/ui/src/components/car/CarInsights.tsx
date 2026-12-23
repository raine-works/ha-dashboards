/**
 * The cars dialog's readings and charts: how full it's been, how far it went, what it charged, its
 * temperatures and its tires. Each is there only for a car that reports it.
 *
 * @module
 */

import { Gauge, Milestone, Route, Thermometer, Zap } from 'lucide-react';
import type React from 'preact/compat';
import { lazy, Suspense } from 'preact/compat';
import { useHassSelector } from '../../context/HassContext';
import {
	type CarExtras,
	carExtras,
	DISTANCE_DAYS,
	dailyDistance,
	dailyEnergy,
	dayStarts,
	drawable,
	formatPressure,
	HISTORY_DAYS,
	readingsOf,
	seriesRows,
	TIRE_POSITIONS,
	totalOf,
} from '../../lib/car-history';
import { formatMeasure, type Measure } from '../../lib/cars';
import { watchEntityIds } from '../../lib/hass-store';
import { cn } from '../../lib/utils';
import { isUnavailable } from '../../lib/values';
import { ChartCard, ChartStatus, ReadingTile } from '../ui';
import type { CarSeries } from './CarCharts';
import { useCarHistory } from './useCarHistory';
import type { CarState } from './useCars';

// Recharts loads when the dialog first opens, in the chunk the other dialogs' charts share
const loadCharts = () => import('./CarCharts');
const TrendChart = lazy(() => loadCharts().then((m) => ({ default: m.TrendChart })));
const DayBars = lazy(() => loadCharts().then((m) => ({ default: m.DayBars })));

const DAY_MS = 24 * 3_600_000;
const HALF_HOUR_MS = 30 * 60_000;
const FILL = 'absolute inset-0 aspect-auto';

const BATTERY = { key: 'battery', name: 'Charge', color: 'var(--chart-3)' };
const FUEL = { key: 'fuel', name: 'Fuel', color: 'var(--chart-4)' };
const INSIDE = { key: 'inside', name: 'Inside', color: 'var(--chart-4)' };
const OUTSIDE = { key: 'outside', name: 'Outside', color: 'var(--chart-1)' };

/** Its tires' pressures, each where it is on the car, amber when the car warns about them. */
const Tires: React.FC<{ tires: Partial<Record<(typeof TIRE_POSITIONS)[number], Measure>>; warn: boolean }> = ({
	tires,
	warn,
}) => (
	<div className="absolute inset-0 flex items-center justify-center gap-4">
		{(['left', 'right'] as const).map((side) => (
			<dl key={side} className={cn('flex flex-col gap-8', side === 'left' ? 'text-right' : 'order-last')}>
				{TIRE_POSITIONS.filter((position) => position.endsWith(side)).map((position) => {
					const tire = tires[position];
					return (
						<div key={position} className="flex flex-col gap-0.5">
							<dt className="text-muted-foreground text-xs">{position.startsWith('front') ? 'Front' : 'Rear'}</dt>
							<dd className={cn('whitespace-nowrap font-semibold tabular-nums', warn && 'text-warning')}>
								{tire ? formatPressure(tire) : '—'}
							</dd>
						</div>
					);
				})}
			</dl>
		))}
		{/* The car from above, its nose up */}
		<svg viewBox="0 0 64 128" aria-hidden className="h-32 shrink-0 fill-none stroke-2 stroke-muted-foreground">
			<g className={cn('stroke-none', warn ? 'fill-warning' : 'fill-foreground')}>
				<rect x="4" y="24" width="7" height="20" rx="3" />
				<rect x="53" y="24" width="7" height="20" rx="3" />
				<rect x="4" y="86" width="7" height="20" rx="3" />
				<rect x="53" y="86" width="7" height="20" rx="3" />
			</g>
			<path className="fill-muted" d="M12 22C12 9 20 4 32 4s20 5 20 18v84c0 12-6 18-20 18s-20-6-20-18Z" />
			<path d="M17 46c8-6 22-6 30 0l-3 12c-7-3-17-3-24 0ZM18 100l3-12c7 3 15 3 22 0l3 12c-8 5-20 5-28 0Z" />
		</svg>
	</div>
);

/** The sensors `CarInsights` reads by id that aren't a role's, as they are now. */
const useExtras = (state: CarState) => {
	const extras: CarExtras = useHassSelector((hass) => carExtras(state.car, hass?.entities), { watch: [] });
	const ids = [extras.power, ...Object.values(extras.tires)].filter((id) => id !== undefined);
	const now = useHassSelector(
		(hass) => {
			const measure = (id?: string): Measure | undefined => {
				const entity = id ? hass?.states[id] : undefined;
				if (!entity || isUnavailable(entity.state) || !Number.isFinite(Number(entity.state))) return undefined;
				return { value: Number(entity.state), unit: String(entity.attributes.unit_of_measurement ?? '') };
			};
			return {
				power: measure(extras.power),
				powerUnit: String(hass?.states[extras.power ?? '']?.attributes.unit_of_measurement ?? 'kW'),
				tires: Object.fromEntries(
					Object.entries(extras.tires).flatMap(([position, id]) => {
						const pressure = measure(id);
						return pressure ? [[position, pressure]] : [];
					}),
				),
			};
		},
		{ watch: watchEntityIds(ids) },
	);
	return { extras, ...now };
};

/** What a car's been doing: its readings now, then a chart of each thing Home Assistant has kept. */
export const CarInsights: React.FC<{ state: CarState; isOpen: boolean; children?: React.ReactNode }> = ({
	state,
	isOpen,
	children,
}) => {
	const { car, view } = state;
	const { entities } = car;
	const { extras, power, powerUnit, tires } = useExtras(state);
	// A tank in liters isn't a level: only what the bars above show as one is charted as one
	const battery = view.battery === null ? undefined : entities.battery;
	const fuel = view.fuel === null ? undefined : entities.fuel;
	const ids = [battery, fuel, entities.insideTemp, entities.outsideTemp, entities.odometer, extras.power];
	const { history, distance, at, error } = useCarHistory(
		car.id,
		ids.filter((id) => id !== undefined),
		entities.odometer,
		isOpen,
	);

	const levels = seriesRows(
		{ battery: readingsOf(history, battery), fuel: readingsOf(history, fuel) },
		dayStarts(HISTORY_DAYS, at)[0],
		at,
	);
	const temperatures = seriesRows(
		{ inside: readingsOf(history, entities.insideTemp), outside: readingsOf(history, entities.outsideTemp) },
		at - DAY_MS,
		at,
		HALF_HOUR_MS,
	);
	const distances = entities.odometer
		? dailyDistance(distance?.[entities.odometer], readingsOf(history, entities.odometer), at)
		: [];
	const energy = dailyEnergy(readingsOf(history, extras.power), powerUnit, at);
	const charged = totalOf(energy);

	const levelSeries: CarSeries[] = [...(battery ? [BATTERY] : []), ...(fuel ? [FUEL] : [])];
	const shownLevels = levelSeries.filter((s) => drawable(levels, s.key));
	const shownTemperatures: CarSeries[] = [INSIDE, OUTSIDE].filter((s) => drawable(temperatures, s.key));
	const distanceUnit = view.odometer?.unit ?? '';
	const degrees = (view.inside ?? view.outside)?.unit ?? '°';
	const far = (value: number) => formatMeasure({ value, unit: distanceUnit });
	const kwh = (value: number) => `${value < 10 ? value.toFixed(1) : Math.round(value)} kWh`;
	const week = totalOf(distances, HISTORY_DAYS);
	// The cards every car's history has are there from the start, so little moves when it arrives
	const waiting = !history && !error;
	const loading = <ChartStatus />;
	const status = <ChartStatus error={error ? "Couldn't get its history" : history ? 'No history yet' : undefined} />;
	const warnTires = view.warnings.some((warning) => /tire|tyre/i.test(warning));

	return (
		<>
			<div className="grid shrink-0 grid-cols-2 gap-2 empty:hidden max-lg:*:last:odd:col-span-2 lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none">
				{(distances.length > 0 || (waiting && entities.odometer)) && (
					<ReadingTile
						icon={Route}
						label="Last 7 days"
						value={waiting ? '…' : far(week)}
						detail={waiting ? undefined : `${far(distances.at(-1)?.value ?? 0)} today`}
					/>
				)}
				{view.odometer && <ReadingTile icon={Milestone} label="Odometer" value={formatMeasure(view.odometer)} />}
				{view.outside && (
					<ReadingTile
						icon={Thermometer}
						label="Outside"
						value={formatMeasure(view.outside)}
						detail={view.inside ? `${formatMeasure(view.inside)} inside` : undefined}
					/>
				)}
				{!view.outside && view.inside && (
					<ReadingTile icon={Thermometer} label="Inside" value={formatMeasure(view.inside)} />
				)}
				{power && view.charging === 'charging' ? (
					<ReadingTile icon={Zap} label="Charging at" value={`${Number(power.value.toFixed(1))} ${power.unit}`} />
				) : (
					view.engineOn && <ReadingTile icon={Gauge} label="Engine" value="Running" />
				)}
			</div>

			{levelSeries.length > 0 && (
				<ChartCard
					title={levelSeries.length > 1 ? 'Charge and fuel' : levelSeries[0].name}
					detail={`Last ${HISTORY_DAYS} days`}
					legend={shownLevels}
					// In two columns the charts share out whatever height the panel has left
					className="h-64 shrink-0 md:h-auto md:grow md:basis-64"
				>
					{shownLevels.length > 0 ? (
						<Suspense fallback={loading}>
							<TrendChart
								rows={levels}
								series={shownLevels}
								format={(value) => `${Math.round(value)}%`}
								domain={[0, 100]}
								days
								className={FILL}
							/>
						</Suspense>
					) : (
						status
					)}
				</ChartCard>
			)}

			<div className="grid shrink-0 gap-4 empty:hidden md:grow lg:grid-cols-2 lg:*:last:odd:col-span-2">
				{(distances.length > 0 || (waiting && entities.odometer)) && (
					<ChartCard
						title="Driven"
						detail={
							waiting
								? undefined
								: `${far(totalOf(distances))} in ${distances.length === 1 ? 'a day' : `${Math.min(distances.length, DISTANCE_DAYS)} days`}`
						}
						className="min-h-52"
					>
						{waiting ? (
							loading
						) : (
							<Suspense fallback={loading}>
								<DayBars rows={distances} name="Driven" color="var(--chart-1)" format={far} className={FILL} />
							</Suspense>
						)}
					</ChartCard>
				)}
				{charged > 0.1 && (
					<ChartCard title="Charged" detail={`About ${kwh(charged)} in ${HISTORY_DAYS} days`} className="min-h-52">
						<Suspense fallback={loading}>
							<DayBars rows={energy} name="Charged" color="var(--chart-3)" format={kwh} className={FILL} />
						</Suspense>
					</ChartCard>
				)}
				{shownTemperatures.length > 0 && (
					<ChartCard title="Temperature" detail="Last 24 hours" legend={shownTemperatures} className="min-h-52">
						<Suspense fallback={loading}>
							<TrendChart
								rows={temperatures}
								series={shownTemperatures}
								format={(value) => formatMeasure({ value, unit: degrees.slice(0, 1) })}
								className={FILL}
							/>
						</Suspense>
					</ChartCard>
				)}
				{Object.keys(tires).length > 0 && (
					<ChartCard title="Tires" detail={warnTires ? 'Check the pressure' : undefined} className="min-h-52">
						<Tires tires={tires} warn={warnTires} />
					</ChartCard>
				)}
				{children}
			</div>
		</>
	);
};
