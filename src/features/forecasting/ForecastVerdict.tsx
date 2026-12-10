import type { ForecastPeriod } from "./api/forecasting";
import { formatMoney } from "../../shared/formatMoney";
import { computeForecastInsights, monthLabel, type ObservedRange } from "./forecastInsights";

type ForecastVerdictProps = {
  periods: ForecastPeriod[];
  startingBalance: number;
  currency: string;
  scenarioMonthlyAdjustmentMinor?: number;
  footnote?: string;
  observedRange?: ObservedRange | null;
};

type Tone = "negative" | "warning" | "positive" | "neutral";
const toneColor: Record<Tone, string> = {
  negative: "var(--workspace-negative)",
  warning: "var(--workspace-warning, var(--workspace-muted))",
  positive: "var(--workspace-positive)",
  neutral: "var(--workspace-muted)",
};

export function ForecastVerdict({ periods, startingBalance, currency, scenarioMonthlyAdjustmentMinor = 0, footnote, observedRange = null }: ForecastVerdictProps) {
  if (!periods.length) return null;
  const insights = computeForecastInsights(periods, startingBalance, scenarioMonthlyAdjustmentMinor, observedRange);
  const money = (minor: number) => formatMoney(minor, currency);
  const lastMonth = monthLabel(periods[periods.length - 1].month_start);
  const perMonth = money(Math.abs(insights.monthlyNet));

  let headline: string;
  let tone: Tone;
  if (insights.startsNegative) {
    headline = "Your ledger balance is below zero today.";
    tone = "negative";
  } else if (insights.firstNegativeMonthStart) {
    headline = `At this pace your balance drops below zero in ${monthLabel(insights.firstNegativeMonthStart)}.`;
    tone = "negative";
  } else if (insights.trend === "declining") {
    headline = `Your balance falls by about ${perMonth} a month but stays above zero through ${lastMonth}.`;
    tone = "warning";
  } else if (insights.trend === "growing") {
    headline = `Your balance grows by about ${perMonth} a month, reaching ${money(insights.endingBalance)} by ${lastMonth}.`;
    tone = "positive";
  } else {
    headline = `Your balance stays roughly level through ${lastMonth}.`;
    tone = "neutral";
  }

  const lowestWhen = insights.lowestMonthStart ? monthLabel(insights.lowestMonthStart) : "today";
  // When the lowest point is simply the end of a steady decline, showing it twice says nothing new: show today's balance instead.
  const lowestIsEnd = insights.lowestMonthStart === periods[periods.length - 1].month_start;
  const scenarioActive = scenarioMonthlyAdjustmentMinor !== 0;

  // A second sentence on how far an ordinary bad (or good) month could move things, from the person's own recent months.
  let rangeLine: { text: string; warn: boolean } | null = null;
  if (observedRange && insights.weakCaseEnding !== null && insights.strongCaseEnding !== null) {
    const weakest = monthLabel(observedRange.weakestMonthStart);
    if (!insights.startsNegative && !insights.firstNegativeMonthStart && insights.firstNegativeWeakCaseMonthStart) {
      rangeLine = { text: `If every month went like ${weakest}, your weakest recent month, the balance would drop below zero in ${monthLabel(insights.firstNegativeWeakCaseMonthStart)}.`, warn: true };
    } else {
      rangeLine = { text: `If every month matched your weakest or strongest recent month, you would end ${lastMonth} between ${money(insights.weakCaseEnding)} and ${money(insights.strongCaseEnding)}.`, warn: false };
    }
  }

  return <section aria-label="Forecast summary" className="workspace-panel rounded-lg p-5" style={{ borderLeft: `4px solid ${toneColor[tone]}` }}>
    {scenarioActive && <p className="workspace-muted mb-1 text-xs">Including your what-if changes</p>}
    <p className="max-w-3xl text-xl font-semibold leading-snug tracking-tight">{headline}</p>
    {rangeLine && <p className="mt-2 max-w-3xl text-sm" style={{ color: rangeLine.warn ? "var(--workspace-negative)" : "var(--workspace-muted)" }}>{rangeLine.text}</p>}
    <dl className="mt-4 grid gap-x-8 gap-y-3 sm:grid-cols-3">
      {lowestIsEnd
        ? <div><dt className="workspace-muted text-xs">Balance today</dt><dd className="mt-0.5 font-mono text-base font-semibold tabular-nums">{money(startingBalance)}</dd></div>
        : <div><dt className="workspace-muted text-xs">Lowest balance</dt><dd className="mt-0.5 font-mono text-base font-semibold tabular-nums">{money(insights.lowestBalance)}<span className="workspace-muted ml-2 font-sans text-xs font-normal">{lowestWhen}</span></dd></div>}
      <div><dt className="workspace-muted text-xs">Balance at end of outlook</dt><dd className="mt-0.5 font-mono text-base font-semibold tabular-nums">{money(insights.endingBalance)}<span className="workspace-muted ml-2 font-sans text-xs font-normal">{lastMonth}</span></dd></div>
      <div><dt className="workspace-muted text-xs">Average monthly change</dt><dd className="mt-0.5 font-mono text-base font-semibold tabular-nums" style={{ color: insights.monthlyNet < 0 ? "var(--workspace-negative)" : undefined }}>{insights.monthlyNet > 0 ? "+" : ""}{money(insights.monthlyNet)}</dd></div>
    </dl>
    {footnote && <p className="workspace-muted mt-4 border-t border-[var(--workspace-line)] pt-3 text-xs">{footnote}</p>}
  </section>;
}
