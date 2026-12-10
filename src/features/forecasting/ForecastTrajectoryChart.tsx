import { useState, type KeyboardEvent, type PointerEvent } from "react";
import type { ForecastHistoryMonth, ForecastPeriod } from "./api/forecasting";
import { formatMoney } from "../../shared/formatMoney";
import { monthLabel, periodNetFlow, type ObservedRange } from "./forecastInsights";

type ForecastTrajectoryChartProps = {
  periods: ForecastPeriod[];
  startingBalance: number;
  historyEnd: string;
  currency: string;
  /** Actual month-end balances for the months the forecast was built from. Missing on snapshots saved before history was stored. */
  history?: ForecastHistoryMonth[];
  scenarioMonthlyAdjustmentMinor?: number;
  /** When set, a band shows where the balance would land if every month matched your weakest or strongest recent month. */
  observedRange?: ObservedRange | null;
};

type PointKind = "history" | "today" | "forecast";
type ChartPoint = {
  month: string;
  label: string;
  kind: PointKind;
  balance: number;
  netFlow: number | null;
  plannedNetFlow: number | null;
  actualNetFlow: number | null;
  /** Balance with the what-if change applied. Null for past months, which the what-if cannot change. */
  scenarioBalance: number | null;
  /** Edges of the observed-range band; null for past months or when there is no range. */
  lowBalance: number | null;
  highBalance: number | null;
};

const kindLabel: Record<PointKind, string> = { history: "Actual", today: "Today", forecast: "Forecast" };
const compact = (value: number) => new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(value / 100);
/** Round axis bounds and step (1, 2 or 5 times a power of ten) so ticks read as 100K, 150K, 200K rather than 120.5K, 180.8K. */
function niceScale(min: number, max: number, tickCount: number) {
  const raw = ((max - min) || 1) / tickCount;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const normalized = raw / magnitude;
  const step = (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10) * magnitude;
  return { low: Math.floor(min / step) * step, high: Math.ceil(max / step) * step, step };
}
const signed = (value: number, currency: string) => `${value > 0 ? "+" : ""}${formatMoney(value, currency)}`;

export function ForecastTrajectoryChart({ periods, startingBalance, historyEnd, currency, history = [], scenarioMonthlyAdjustmentMinor = 0, observedRange = null }: ForecastTrajectoryChartProps) {
  const [active, setActive] = useState<number | null>(null);
  const scenarioActive = scenarioMonthlyAdjustmentMinor !== 0;

  const points: ChartPoint[] = [
    ...history.map((month): ChartPoint => ({ month: month.month_start, label: monthLabel(month.month_start), kind: "history", balance: month.ending_balance_minor, netFlow: month.net_flow_minor, plannedNetFlow: null, actualNetFlow: null, scenarioBalance: null, lowBalance: null, highBalance: null })),
    { month: historyEnd, label: "Today", kind: "today", balance: startingBalance, netFlow: null, plannedNetFlow: null, actualNetFlow: null, scenarioBalance: startingBalance, lowBalance: null, highBalance: null },
    ...periods.map((period, index): ChartPoint => ({
      month: period.month_start,
      label: monthLabel(period.month_start),
      kind: "forecast",
      balance: period.predicted_ending_balance_minor,
      netFlow: periodNetFlow(period),
      plannedNetFlow: period.planned_income_minor === null && period.planned_expense_minor === null ? null : (period.planned_income_minor ?? 0) - (period.planned_expense_minor ?? 0),
      actualNetFlow: period.evaluation ? period.evaluation.actual_income_minor - period.evaluation.actual_expense_minor : null,
      scenarioBalance: period.predicted_ending_balance_minor + scenarioMonthlyAdjustmentMinor * (index + 1),
      lowBalance: null,
      highBalance: null,
    })),
  ];
  const todayIndex = history.length;
  const lastIndex = points.length - 1;
  // The band is centred on the line the person is looking at (the what-if line when one is set) and widens by one month's spread per month.
  if (observedRange) {
    for (let index = todayIndex + 1; index <= lastIndex; index += 1) {
      const centre = scenarioActive ? points[index].scenarioBalance ?? points[index].balance : points[index].balance;
      const months = index - todayIndex;
      points[index].lowBalance = centre + months * observedRange.lowMonthlyMinor;
      points[index].highBalance = centre + months * observedRange.highMonthlyMinor;
    }
  }
  const hasBand = observedRange !== null && lastIndex > todayIndex;

  const width = Math.max(820, points.length * 64 + 162);
  const height = 416;
  const left = 84, right = 78;
  const top = 44, balanceBottom = 238, flowTop = 294, flowBottom = 374;
  const plotWidth = width - left - right;
  const step = plotWidth / Math.max(1, lastIndex);
  const xPoint = (index: number) => left + index * step;

  const allValues = points.flatMap((point) => [point.balance, ...(point.scenarioBalance === null ? [] : [point.scenarioBalance]), ...(point.lowBalance === null ? [] : [point.lowBalance]), ...(point.highBalance === null ? [] : [point.highBalance])]);
  const scale = niceScale(Math.min(0, ...allValues), Math.max(1, ...allValues), 4);
  const balanceMin = scale.low;
  const balanceMax = scale.high;
  const balanceRange = balanceMax - balanceMin || 1;
  const balanceTicks = Array.from({ length: Math.round(balanceRange / scale.step) + 1 }, (_, index) => balanceMin + index * scale.step);
  const yBalance = (value: number) => balanceBottom - ((value - balanceMin) / balanceRange) * (balanceBottom - top);

  const flows = points.flatMap((point) => [point.netFlow, point.plannedNetFlow, point.actualNetFlow].filter((value): value is number => value !== null));
  const flowMax = niceScale(0, Math.max(1, ...flows.map(Math.abs)), 2).high;
  const flowZero = (flowTop + flowBottom) / 2;
  const flowScale = (flowBottom - flowTop) / 2 / flowMax;
  const flowBarWidth = Math.min(30, step * 0.5);

  const linePoints = (from: number, to: number, value: (point: ChartPoint) => number) => points.slice(from, to + 1).map((point, offset) => `${xPoint(from + offset)},${yBalance(value(point))}`).join(" ");
  const baseValue = (point: ChartPoint) => point.balance;
  const scenarioValue = (point: ChartPoint) => point.scenarioBalance ?? point.balance;
  const displayedValue = scenarioActive ? scenarioValue : baseValue;
  const hasHistory = history.length > 0;
  const hasForecast = lastIndex > todayIndex;

  const areaPoints = `${xPoint(0)},${balanceBottom} ${linePoints(0, lastIndex, baseValue)} ${xPoint(lastIndex)},${balanceBottom}`;
  const gapPoints = [
    ...points.slice(todayIndex).map((point, offset) => `${xPoint(todayIndex + offset)},${yBalance(point.balance)}`),
    ...points.slice(todayIndex).map((point, offset) => `${xPoint(todayIndex + offset)},${yBalance(scenarioValue(point))}`).reverse(),
  ].join(" ");

  const bandEdge = (pick: (point: ChartPoint) => number | null) => points.slice(todayIndex).map((point, offset) => `${xPoint(todayIndex + offset)},${yBalance(pick(point) ?? displayedValue(point))}`);
  const bandPoints = hasBand ? [...bandEdge((point) => point.highBalance), ...bandEdge((point) => point.lowBalance).reverse()].join(" ") : "";

  let lowestIndex = todayIndex;
  for (let index = todayIndex; index <= lastIndex; index += 1) if (displayedValue(points[index]) < displayedValue(points[lowestIndex])) lowestIndex = index;
  // A callout only adds information for a dip that is followed by recovery; the end label already covers a steady decline.
  const showLowest = lowestIndex > todayIndex && lowestIndex < lastIndex;
  const lowestValue = displayedValue(points[lowestIndex]);
  const lowestX = Math.min(width - right - 56, Math.max(left + 56, xPoint(lowestIndex)));
  const lowestAbove = yBalance(lowestValue) - 16 > top + 10;

  const endBase = points[lastIndex].balance;
  const endScenario = scenarioValue(points[lastIndex]);

  const activePoint = active !== null && active <= lastIndex ? points[active] : null;

  const indexFromPointer = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width) return null;
    const viewX = ((event.clientX - rect.left) / rect.width) * width;
    return Math.min(lastIndex, Math.max(0, Math.round((viewX - left) / step)));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = active ?? todayIndex;
    const next = event.key === "ArrowRight" ? Math.min(lastIndex, active === null ? todayIndex : current + 1)
      : event.key === "ArrowLeft" ? Math.max(0, current - 1)
      : event.key === "Home" ? 0
      : event.key === "End" ? lastIndex
      : event.key === "Escape" ? null
      : undefined;
    if (next === undefined) return;
    event.preventDefault();
    setActive(next);
  };

  const rangeStart = hasHistory ? history[0].month_start.slice(0, 7) : historyEnd.slice(0, 7);
  const rangeEnd = periods[periods.length - 1]?.month_start.slice(0, 7);

  return <>
    <div className="mb-2 flex min-h-[3.25rem] flex-wrap items-center gap-x-6 gap-y-1 rounded-md border border-[var(--workspace-line)] bg-[var(--workspace-subtle-surface)] px-3 py-2 text-sm" data-testid="forecast-readout" aria-live="polite">
      {activePoint ? <>
        <span className="flex items-center gap-2"><strong>{activePoint.label}</strong><span className="rounded-sm border border-[var(--workspace-line)] px-1.5 py-0.5 text-[11px]">{kindLabel[activePoint.kind]}</span></span>
        <span>Balance <strong className="font-mono tabular-nums">{formatMoney(activePoint.balance, currency)}</strong></span>
        {activePoint.netFlow !== null && <span>Net flow <strong className="font-mono tabular-nums" style={{ color: activePoint.netFlow >= 0 ? "var(--workspace-positive)" : "var(--workspace-negative)" }}>{signed(activePoint.netFlow, currency)}</strong></span>}
        {scenarioActive && activePoint.kind === "forecast" && activePoint.scenarioBalance !== null && <span>What-if <strong className="font-mono tabular-nums" style={{ color: "var(--workspace-info)" }}>{formatMoney(activePoint.scenarioBalance, currency)}</strong> <span className="workspace-muted">({signed(activePoint.scenarioBalance - activePoint.balance, currency)})</span></span>}
        {activePoint.plannedNetFlow !== null && <span>Planned net flow <strong className="font-mono tabular-nums">{signed(activePoint.plannedNetFlow, currency)}</strong></span>}
        {activePoint.actualNetFlow !== null && <span>Actual net flow <strong className="font-mono tabular-nums">{signed(activePoint.actualNetFlow, currency)}</strong></span>}
        {activePoint.lowBalance !== null && activePoint.highBalance !== null && <span>Range <strong className="font-mono tabular-nums">{formatMoney(activePoint.lowBalance, currency)}</strong> to <strong className="font-mono tabular-nums">{formatMoney(activePoint.highBalance, currency)}</strong></span>}
      </> : <span className="workspace-muted text-xs">Hover or tap the chart, or use the left and right arrow keys, to read any month.</span>}
    </div>
    <div className="overflow-x-auto rounded-md border border-[var(--workspace-line)] bg-[var(--workspace-surface)] p-2 sm:p-4" role="region" aria-label="Forecast balance and cash flow chart" tabIndex={0} onKeyDown={onKeyDown} onBlur={() => setActive(null)}>
      <svg className="block min-w-[820px] w-full touch-pan-y" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Actual and projected balance with monthly flows from ${rangeStart} through ${rangeEnd}`} aria-describedby="forecast-trajectory-description" onPointerMove={(event) => { const index = indexFromPointer(event); if (index !== null) setActive(index); }} onPointerDown={(event) => { const index = indexFromPointer(event); if (index !== null) setActive(index); }} onPointerLeave={(event) => { if (event.pointerType === "mouse") setActive(null); }}>
        <title>Projected balance and monthly net cash flow</title>
        <desc id="forecast-trajectory-description">The upper chart shows actual and projected balances. The shaded band, when present, carries weakest and strongest observed monthly net-flow differences forward and is not a probability range. The lower bars show historical balance changes or forecast net flow; diamonds show planned net flow and circles show evaluated actual net flow. Values use {currency}.</desc>
        <defs><linearGradient id="forecast-balance-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--workspace-accent)" stopOpacity="0.18"/><stop offset="100%" stopColor="var(--workspace-accent)" stopOpacity="0.01"/></linearGradient></defs>

        {hasForecast && <rect x={xPoint(todayIndex)} y={top} width={width - right - xPoint(todayIndex)} height={balanceBottom - top} fill="var(--workspace-subtle-surface)" opacity="0.5" />}
        {balanceMin < 0 && <rect x={left} y={yBalance(0)} width={plotWidth} height={balanceBottom - yBalance(0)} fill="var(--workspace-negative)" opacity="0.07" />}

        {balanceTicks.map((value, tick) => {
          const y = yBalance(value);
          return <g key={tick}>
            <line x1={left} x2={width - right} y1={y} y2={y} stroke="var(--workspace-line)" strokeDasharray={tick === 0 ? undefined : "3 5"} />
            <text x={left - 10} y={y + 4} textAnchor="end" fill="var(--workspace-muted)" fontSize="10">{compact(value)}</text>
          </g>;
        })}
        {balanceMin < 0 && <g><line x1={left} x2={width - right} y1={yBalance(0)} y2={yBalance(0)} stroke="var(--workspace-negative)" strokeWidth="1.2" /><text x={width - right + 6} y={yBalance(0) + 4} fill="var(--workspace-negative)" fontSize="10">Zero</text></g>}
        <text x="4" y={top - 18} fill="var(--workspace-muted)" fontSize="10">{currency} balance</text>

        {lastIndex > 0 && <polygon points={areaPoints} fill="url(#forecast-balance-fill)" />}
        {hasBand && <g pointerEvents="none">
          <polygon points={bandPoints} fill="var(--workspace-accent)" opacity="0.13" />
          <polyline points={bandEdge((point) => point.highBalance).join(" ")} fill="none" stroke="var(--workspace-accent)" strokeWidth="1" strokeDasharray="2 4" opacity="0.7" />
          <polyline points={bandEdge((point) => point.lowBalance).join(" ")} fill="none" stroke="var(--workspace-accent)" strokeWidth="1" strokeDasharray="2 4" opacity="0.7" />
        </g>}
        {scenarioActive && hasForecast && <polygon points={gapPoints} fill="var(--workspace-info)" opacity="0.14" />}
        {hasHistory && <polyline points={linePoints(0, todayIndex, baseValue)} fill="none" stroke="var(--workspace-accent)" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />}
        {hasForecast && <polyline points={linePoints(todayIndex, lastIndex, baseValue)} fill="none" stroke="var(--workspace-accent)" strokeWidth="3.5" strokeDasharray="8 5" strokeLinejoin="round" strokeLinecap="round" />}
        {scenarioActive && hasForecast && <polyline points={linePoints(todayIndex, lastIndex, scenarioValue)} fill="none" stroke="var(--workspace-info)" strokeWidth="2.75" strokeLinejoin="round" strokeLinecap="round" />}

        <line x1={xPoint(todayIndex)} x2={xPoint(todayIndex)} y1={top - 6} y2={flowBottom} stroke="var(--workspace-muted)" strokeWidth="1.5" strokeDasharray="4 5" />
        {hasHistory && <text x={xPoint(todayIndex) - 7} y={top + 6} textAnchor="end" fill="var(--workspace-muted)" fontSize="10">Actual</text>}
        {hasForecast && <text x={xPoint(todayIndex) + 7} y={top + 6} fill="var(--workspace-muted)" fontSize="10">Forecast</text>}

        {activePoint && <g pointerEvents="none">
          <rect x={xPoint(active as number) - step / 2} y={top - 6} width={step} height={flowBottom - top + 6} fill="var(--workspace-accent)" opacity="0.07" />
          <line x1={xPoint(active as number)} x2={xPoint(active as number)} y1={top - 6} y2={flowBottom} stroke="var(--workspace-accent)" strokeWidth="1" />
        </g>}

        {showLowest && <g pointerEvents="none">
          <circle cx={xPoint(lowestIndex)} cy={yBalance(lowestValue)} r="9" fill="none" stroke={lowestValue < 0 ? "var(--workspace-negative)" : "var(--workspace-muted)"} strokeWidth="1.5" />
          <text x={lowestX} y={lowestAbove ? yBalance(lowestValue) - 16 : yBalance(lowestValue) + 24} textAnchor="middle" fill={lowestValue < 0 ? "var(--workspace-negative)" : "var(--workspace-muted)"} fontSize="10" fontWeight="600">Lowest {compact(lowestValue)}</text>
        </g>}

        {points.map((point, index) => <circle key={`${point.month}-${index}`} cx={xPoint(index)} cy={yBalance(point.balance)} r={point.kind === "today" ? 5.5 : active === index ? 5.5 : 3.75} fill={point.kind === "forecast" ? "var(--workspace-accent)" : "var(--workspace-surface)"} stroke="var(--workspace-accent)" strokeWidth={point.kind === "history" ? 1.75 : 2.25} />)}
        {scenarioActive && points.slice(todayIndex + 1).map((point, offset) => <circle key={`scenario-${point.month}-${offset}`} cx={xPoint(todayIndex + 1 + offset)} cy={yBalance(scenarioValue(point))} r={active === todayIndex + 1 + offset ? 5 : 3} fill="var(--workspace-info)" />)}
        {hasForecast && <g pointerEvents="none">
          <text x={width - right + 8} y={yBalance(endBase) + (scenarioActive && endScenario >= endBase ? 12 : scenarioActive ? -4 : 4)} fill="var(--workspace-accent)" fontSize="11" fontWeight="600">{compact(endBase)}</text>
          {scenarioActive && <text x={width - right + 8} y={yBalance(endScenario) + (endScenario >= endBase ? -4 : 12)} fill="var(--workspace-info)" fontSize="11" fontWeight="600">{compact(endScenario)}</text>}
        </g>}

        <text x="4" y={flowTop - 14} fill="var(--workspace-muted)" fontSize="10">Monthly net flow</text>
        {[1, 0.5, -0.5, -1].map((fraction) => {
          const value = flowMax * fraction;
          const y = flowZero - value * flowScale;
          return <g key={fraction}><line x1={left} x2={width - right} y1={y} y2={y} stroke="var(--workspace-line)" strokeDasharray="3 5" /><text x={left - 10} y={y + 4} textAnchor="end" fill="var(--workspace-muted)" fontSize="9">{compact(value)}</text></g>;
        })}
        <line x1={left} x2={width - right} y1={flowZero} y2={flowZero} stroke="var(--workspace-muted)" strokeWidth="1.2" />
        <text x={left - 10} y={flowZero + 4} textAnchor="end" fill="var(--workspace-muted)" fontSize="9">0</text>
        {points.map((point, index) => {
          if (point.netFlow === null) return null;
          const barHeight = Math.max(1, Math.abs(point.netFlow) * flowScale);
          return <rect key={`flow-${point.month}-${index}`} x={xPoint(index) - flowBarWidth / 2} y={point.netFlow >= 0 ? flowZero - barHeight : flowZero} width={flowBarWidth} height={barHeight} rx="2" fill={point.netFlow >= 0 ? "var(--workspace-positive)" : "var(--workspace-negative)"} opacity={point.kind === "history" ? 0.55 : 1} />;
        })}
        {points.map((point, index) => point.plannedNetFlow === null ? null : <rect key={`plan-${point.month}-${index}`} x={xPoint(index) - 4} y={flowZero - point.plannedNetFlow * flowScale - 4} width="8" height="8" fill="var(--workspace-surface)" stroke="var(--workspace-info)" strokeWidth="2" transform={`rotate(45 ${xPoint(index)} ${flowZero - point.plannedNetFlow * flowScale})`} />)}
        {points.map((point, index) => point.actualNetFlow === null ? null : <circle key={`actual-${point.month}-${index}`} cx={xPoint(index)} cy={flowZero - point.actualNetFlow * flowScale} r="4.5" fill="var(--workspace-surface)" stroke="var(--workspace-warning)" strokeWidth="2" />)}

        {points.map((point, index) => <text key={`label-${point.month}-${index}`} x={xPoint(index)} y={height - 14} textAnchor="middle" fill={active === index || point.kind === "today" ? "var(--workspace-ink, currentColor)" : "var(--workspace-muted)"} fontSize="10" fontWeight={active === index || point.kind === "today" ? 600 : 400}>{point.label}</text>)}
      </svg>
    </div>
    <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-600" aria-hidden="true">
      {hasHistory && <span className="inline-flex items-center gap-2"><span className="h-0.5 w-5" style={{ backgroundColor: "var(--workspace-accent)" }} />Actual balance, past {history.length} months</span>}
      <span className="inline-flex items-center gap-2"><span className="h-0.5 w-5 border-t-2 border-dashed" style={{ borderColor: "var(--workspace-accent)" }} />Projected ending balance</span>
      {scenarioActive && <span className="inline-flex items-center gap-2"><span className="h-0.5 w-5" style={{ backgroundColor: "var(--workspace-info)" }} />What-if balance</span>}
      {hasBand && <span className="inline-flex items-center gap-2"><span className="h-2.5 w-5 rounded-sm" style={{ backgroundColor: "var(--workspace-accent)", opacity: 0.2 }} />Range if every month matched your weakest or strongest recent month</span>}
      {points.some((point) => point.plannedNetFlow !== null) && <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rotate-45 border-2" style={{ borderColor: "var(--workspace-info)" }} />Planned net flow</span>}
      {points.some((point) => point.actualNetFlow !== null) && <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full border-2" style={{ borderColor: "var(--workspace-warning)" }} />Evaluated actual net flow</span>}
      <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: "var(--workspace-positive)" }} />Positive monthly net cash flow</span>
      <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: "var(--workspace-negative)" }} />Negative monthly net cash flow</span>
    </div>
    <table className="sr-only">
      <caption>Actual history and deterministic forecast values in {currency}</caption>
      <thead><tr><th scope="col">Month</th><th scope="col">Basis</th><th scope="col">Ending balance</th><th scope="col">Balance change or projected net flow</th><th scope="col">What-if ending balance</th><th scope="col">Planned net flow</th><th scope="col">Evaluated actual net flow</th>{hasBand && <th scope="col">Observed range</th>}</tr></thead>
      <tbody>{points.map((point, index) => <tr key={`${point.month}-table-${index}`}><th scope="row">{point.label}</th><td>{kindLabel[point.kind]}</td><td>{formatMoney(point.balance, currency)}</td><td>{point.netFlow === null ? "Starting balance" : formatMoney(point.netFlow, currency)}</td><td>{!scenarioActive || point.kind === "history" ? "Not applied" : formatMoney(point.scenarioBalance ?? point.balance, currency)}</td><td>{point.plannedNetFlow === null ? "Not available" : formatMoney(point.plannedNetFlow, currency)}</td><td>{point.actualNetFlow === null ? "Not evaluated" : formatMoney(point.actualNetFlow, currency)}</td>{hasBand && <td>{point.lowBalance !== null && point.highBalance !== null ? `${formatMoney(point.lowBalance, currency)} to ${formatMoney(point.highBalance, currency)}` : "Not available"}</td>}</tr>)}</tbody>
    </table>
  </>;
}
