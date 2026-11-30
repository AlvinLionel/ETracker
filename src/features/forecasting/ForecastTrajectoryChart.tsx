import type { ForecastPeriod } from "./api/forecasting";
import { formatMoney } from "../../shared/formatMoney";

type ForecastTrajectoryChartProps = {
  periods: ForecastPeriod[];
  startingBalance: number;
  historyEnd: string;
  currency: string;
  scenarioMonthlyAdjustmentMinor?: number;
};

export function ForecastTrajectoryChart({ periods, startingBalance, historyEnd, currency, scenarioMonthlyAdjustmentMinor = 0 }: ForecastTrajectoryChartProps) {
  const points = [
    { month: historyEnd, balance: startingBalance, netFlow: 0, baseline: true },
    ...periods.map((period) => ({
      month: period.month_start,
      balance: period.predicted_ending_balance_minor,
      netFlow: period.predicted_income_minor - period.predicted_expense_minor - period.predicted_subscription_minor - period.predicted_savings_minor,
      baseline: false,
    })),
  ];
  const scenarioBalances = points.map((point, index) => point.balance + (index === 0 ? 0 : scenarioMonthlyAdjustmentMinor * index));
  const width = Math.max(820, points.length * 72 + 118);
  const height = 390;
  const left = 112, right = 24;
  const top = 34, balanceBottom = 214, flowTop = 266, flowBottom = 346;
  const plotWidth = width - left - right;
  const balanceMin = Math.min(0, ...points.map((point) => point.balance), ...scenarioBalances);
  const balanceMax = Math.max(1, ...points.map((point) => point.balance), ...scenarioBalances);
  const balanceRange = balanceMax - balanceMin || 1;
  const yBalance = (value: number) => balanceBottom - (value - balanceMin) / balanceRange * (balanceBottom - top);
  const xPoint = (index: number) => left + index * plotWidth / Math.max(1, points.length - 1);
  const flows = points.slice(1).map((point) => point.netFlow);
  const flowMax = Math.max(1, ...flows.map(Math.abs));
  const flowZero = (flowTop + flowBottom) / 2;
  const flowScale = (flowBottom - flowTop) / 2 / flowMax;
  const flowBarWidth = Math.min(34, plotWidth / Math.max(1, flows.length) * 0.52);
  const monthLabel = (value: string) => new Intl.DateTimeFormat(undefined, { month: "short", year: "2-digit" }).format(new Date(`${value.slice(0, 7)}-01T00:00:00`));
  const balanceLine = points.map((point, index) => `${xPoint(index)},${yBalance(point.balance)}`).join(" ");
  const areaPoints = `${xPoint(0)},${balanceBottom} ${points.map((point, index) => `${xPoint(index)},${yBalance(point.balance)}`).join(" ")} ${xPoint(points.length - 1)},${balanceBottom}`;
  const balanceLabel = (value: number) => new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(value / 100);
  const forecastStart = xPoint(0);

  return <>
    <div className="overflow-x-auto rounded-md border border-[var(--workspace-line)] bg-[var(--workspace-surface)] p-2 sm:p-4" role="region" aria-label="Forecast balance and cash flow chart" tabIndex={0}>
      <svg className="block min-w-[820px] w-full" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Projected ending balance and net monthly cash flow from ${historyEnd.slice(0, 7)} through ${periods[periods.length - 1]?.month_start.slice(0, 7)}`} aria-describedby="forecast-trajectory-description">
        <title>Projected balance and monthly net cash flow</title>
        <desc id="forecast-trajectory-description">The upper chart compares the saved projected balance with your temporary what-if balance. The lower bars show monthly net cash flow around zero. Values use {currency}; these deterministic projections do not imply a probability range.</desc>
        <defs><linearGradient id="forecast-balance-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--workspace-accent)" stopOpacity="0.2"/><stop offset="100%" stopColor="var(--workspace-accent)" stopOpacity="0.015"/></linearGradient></defs>
        <rect x={forecastStart} y={top} width={width - right - forecastStart} height={balanceBottom - top} fill="var(--workspace-subtle-surface)" opacity="0.45" />
        {[0, 1, 2, 3, 4].map((step) => {
          const value = balanceMin + balanceRange * step / 4;
          const y = yBalance(value);
          return <g key={step}>
            <line x1={left} x2={width - right} y1={y} y2={y} stroke="var(--workspace-line)" strokeDasharray={step === 0 ? undefined : "3 5"} />
            <text x={left - 10} y={y + 4} textAnchor="end" fill="var(--workspace-muted)" fontSize="10">{balanceLabel(value)}</text>
          </g>;
        })}
        <text x="4" y={top + 8} fill="var(--workspace-muted)" fontSize="10">{currency} balance</text>
        {points.length > 1 && <polygon points={areaPoints} fill="url(#forecast-balance-fill)" />}
        {points.length > 1 && <polyline points={balanceLine} fill="none" stroke="var(--workspace-accent)" strokeWidth="3.5" strokeDasharray="8 5" strokeLinejoin="round" strokeLinecap="round" />}
        {scenarioMonthlyAdjustmentMinor !== 0 && <polyline points={scenarioBalances.map((value, index) => `${xPoint(index)},${yBalance(value)}`).join(" ")} fill="none" stroke="var(--workspace-info)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />}
        <line x1={forecastStart} x2={forecastStart} y1={top} y2={flowBottom} stroke="var(--workspace-muted)" strokeWidth="1.5" strokeDasharray="4 5" />
        <text x={forecastStart + 7} y={top + 12} fill="var(--workspace-muted)" fontSize="9">FORECAST START</text>
        {points.map((point, index) => <g key={`${point.month}-${index}`}>
          <circle cx={xPoint(index)} cy={yBalance(point.balance)} r={point.baseline ? 5 : 4.5} fill={point.baseline ? "var(--workspace-surface)" : "var(--workspace-accent)"} stroke="var(--workspace-accent)" strokeWidth="2">
            <title>{point.baseline ? "Starting ledger balance" : "Projected ending balance"} · {monthLabel(point.month)}: {formatMoney(point.balance, currency)}</title>
          </circle>
          <text x={xPoint(index)} y={height - 14} textAnchor="middle" fill="var(--workspace-muted)" fontSize="10">{monthLabel(point.month)}</text>
        </g>)}
        <text x="4" y={flowTop + 8} fill="var(--workspace-muted)" fontSize="10">Monthly net flow</text>
        {[0, 0.5, 1].map((fraction) => { const value = flowMax * fraction; const y = flowZero - value * flowScale; return <g key={fraction}><line x1={left} x2={width - right} y1={y} y2={y} stroke="var(--workspace-line)" strokeDasharray="3 5"/><text x={left - 10} y={y + 4} textAnchor="end" fill="var(--workspace-muted)" fontSize="9">{balanceLabel(value)}</text></g>; })}
        <line x1={left} x2={width - right} y1={flowZero} y2={flowZero} stroke="var(--workspace-muted)" strokeWidth="1.2" />
        {points.slice(1).map((point, index) => {
          const center = (xPoint(index) + xPoint(index + 1)) / 2;
          const barHeight = Math.max(1, Math.abs(point.netFlow) * flowScale);
          return <rect key={`flow-${point.month}-${index}`} x={center - flowBarWidth / 2} y={point.netFlow >= 0 ? flowZero - barHeight : flowZero} width={flowBarWidth} height={barHeight} rx="2" fill={point.netFlow >= 0 ? "var(--workspace-positive)" : "var(--workspace-negative)"}>
            <title>{monthLabel(point.month)} net cash flow: {formatMoney(point.netFlow, currency)}</title>
          </rect>;
        })}
      </svg>
    </div>
    <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-600" aria-hidden="true">
      <span className="inline-flex items-center gap-2"><span className="h-0.5 w-5 border-t-2 border-dashed" style={{ borderColor: "var(--workspace-accent)" }} />Projected ending balance</span>
      {scenarioMonthlyAdjustmentMinor !== 0 && <span className="inline-flex items-center gap-2"><span className="h-0.5 w-5" style={{ backgroundColor: "var(--workspace-info)" }} />What-if balance</span>}
      <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: "var(--workspace-positive)" }} />Positive monthly net cash flow</span>
      <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: "var(--workspace-negative)" }} />Negative monthly net cash flow</span>
    </div>
    <table className="sr-only">
      <caption>Exact deterministic forecast values in {currency}</caption>
      <thead><tr><th scope="col">Month</th><th scope="col">Ending balance</th><th scope="col">Net cash flow</th></tr></thead>
      <tbody>{points.map((point, index) => <tr key={`${point.month}-table-${index}`}><th scope="row">{monthLabel(point.month)}</th><td>{formatMoney(point.balance, currency)}</td><td>{point.baseline ? "Starting balance" : formatMoney(point.netFlow, currency)}</td></tr>)}</tbody>
    </table>
  </>;
}
