import type { ForecastAssumptions, ForecastPeriod } from "./api/forecasting";

export const monthLabel = (value: string) => new Intl.DateTimeFormat(undefined, { month: "short", year: "2-digit" }).format(new Date(`${value.slice(0, 7)}-01T00:00:00`));

/**
 * Net cash flow for one forecast month.
 * `predicted_expense_minor` already includes subscriptions, and savings contributions are goal tracking
 * only (they never leave the ledger balance), so neither is subtracted again here.
 */
export const periodNetFlow = (period: ForecastPeriod) => period.predicted_income_minor - period.predicted_expense_minor;

/**
 * How far a typical month can drift from the forecast's average, measured on your own recent months.
 * Income and expenses are combined: a month's deviation is its income less expenses, minus the same figure for the six-month average.
 * It is a range of what already happened, not a probability.
 */
export type ObservedRange = {
  /** Most a month fell short of the average net flow (zero or negative). */
  lowMonthlyMinor: number;
  /** Most a month beat the average net flow (zero or positive). */
  highMonthlyMinor: number;
  weakestMonthStart: string;
  strongestMonthStart: string;
};

export function computeObservedRange(assumptions: ForecastAssumptions): ObservedRange | null {
  const history = assumptions.history ?? [];
  // Too little activity makes the spread meaningless, and snapshots saved before monthly flows existed cannot be measured.
  if (history.length < 3 || assumptions.active_months_with_activity < 3) return null;
  const flows = history.flatMap((month) => (month.income_minor == null || month.expense_minor == null ? [] : [{ monthStart: month.month_start, net: month.income_minor - month.expense_minor }]));
  if (flows.length < history.length) return null;
  const averageNet = assumptions.average_income_minor - assumptions.average_non_subscription_expense_minor;
  const weakest = flows.reduce((worst, month) => (month.net < worst.net ? month : worst));
  const strongest = flows.reduce((best, month) => (month.net > best.net ? month : best));
  const lowMonthlyMinor = Math.min(0, weakest.net - averageNet);
  const highMonthlyMinor = Math.max(0, strongest.net - averageNet);
  if (lowMonthlyMinor === 0 && highMonthlyMinor === 0) return null;
  return { lowMonthlyMinor, highMonthlyMinor, weakestMonthStart: weakest.monthStart, strongestMonthStart: strongest.monthStart };
}

export type ProjectedPoint = { monthStart: string; baseBalance: number; balance: number };

export type ForecastInsights = {
  points: ProjectedPoint[];
  endingBalance: number;
  lowestBalance: number;
  /** month_start of the lowest projected balance, or null when today's balance is the lowest. */
  lowestMonthStart: string | null;
  /** First projected month that ends below zero, or null. */
  firstNegativeMonthStart: string | null;
  startsNegative: boolean;
  monthlyNet: number;
  trend: "growing" | "declining" | "flat";
  /** Balance at the end of the outlook if every month matched the weakest / strongest recent month. Null without an observed range. */
  weakCaseEnding: number | null;
  strongCaseEnding: number | null;
  /** First month the weak case ends below zero, or null. */
  firstNegativeWeakCaseMonthStart: string | null;
};

export function computeForecastInsights(periods: ForecastPeriod[], startingBalance: number, scenarioMonthlyAdjustmentMinor = 0, range: ObservedRange | null = null): ForecastInsights {
  const points = periods.map((period, index) => ({
    monthStart: period.month_start,
    baseBalance: period.predicted_ending_balance_minor,
    balance: period.predicted_ending_balance_minor + scenarioMonthlyAdjustmentMinor * (index + 1),
  }));
  let lowestBalance = startingBalance;
  let lowestMonthStart: string | null = null;
  for (const point of points) {
    if (point.balance < lowestBalance) { lowestBalance = point.balance; lowestMonthStart = point.monthStart; }
  }
  const baseNet = periods.length ? Math.round(periods.reduce((sum, period) => sum + periodNetFlow(period), 0) / periods.length) : 0;
  const monthlyNet = baseNet + scenarioMonthlyAdjustmentMinor;
  return {
    points,
    endingBalance: points.length ? points[points.length - 1].balance : startingBalance,
    lowestBalance,
    lowestMonthStart,
    firstNegativeMonthStart: points.find((point) => point.balance < 0)?.monthStart ?? null,
    startsNegative: startingBalance < 0,
    monthlyNet,
    trend: monthlyNet > 0 ? "growing" : monthlyNet < 0 ? "declining" : "flat",
    weakCaseEnding: range && points.length ? points[points.length - 1].balance + points.length * range.lowMonthlyMinor : null,
    strongCaseEnding: range && points.length ? points[points.length - 1].balance + points.length * range.highMonthlyMinor : null,
    firstNegativeWeakCaseMonthStart: range ? points.find((point, index) => point.balance + (index + 1) * range.lowMonthlyMinor < 0)?.monthStart ?? null : null,
  };
}

export function monthlyAdjustmentForGoal(periods: ForecastPeriod[], targetBalanceMinor: number, monthStart: string): number | null {
  const monthIndex = periods.findIndex((period) => period.month_start === monthStart);
  if (!Number.isSafeInteger(targetBalanceMinor) || targetBalanceMinor < 0 || monthIndex < 0) return null;
  const baselineBalance = periods[monthIndex].predicted_ending_balance_minor;
  if (!Number.isSafeInteger(baselineBalance)) return null;
  const difference = targetBalanceMinor - baselineBalance;
  if (!Number.isSafeInteger(difference)) return null;
  return difference > 0 ? Math.ceil(difference / (monthIndex + 1)) : Math.floor(difference / (monthIndex + 1));
}
