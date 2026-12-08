import type { ForecastHistoryMonth, ForecastPeriod } from "./api/forecasting";

export const monthLabel = (value: string) => new Intl.DateTimeFormat(undefined, { month: "short", year: "2-digit" }).format(new Date(`${value.slice(0, 7)}-01T00:00:00`));

/**
 * Net cash flow for one forecast month.
 * `predicted_expense_minor` already includes subscriptions, and savings contributions are goal tracking
 * only (they never leave the ledger balance), so neither is subtracted again here.
 */
export const periodNetFlow = (period: ForecastPeriod) => period.predicted_income_minor - period.predicted_expense_minor;

export type ObservedFlowRange = { minimumDeviationMinor: number; maximumDeviationMinor: number };

export function computeObservedFlowRange(history: ForecastHistoryMonth[], periods: ForecastPeriod[]): ObservedFlowRange | null {
  if (!periods.length || history.length < 2) return null;
  const observedFlows: number[] = [];
  for (const month of history) {
    if (typeof month.income_minor !== "number" || !Number.isFinite(month.income_minor)
      || typeof month.expense_minor !== "number" || !Number.isFinite(month.expense_minor)) return null;
    observedFlows.push(month.income_minor - month.expense_minor);
  }
  const expectedFlow = periods.reduce((sum, period) => sum + periodNetFlow(period), 0) / periods.length;
  const monthlySubscription = periods.reduce((sum, period) => sum + period.predicted_subscription_minor, 0) / periods.length;
  const deviations = observedFlows.map((flow) => flow - monthlySubscription - expectedFlow);
  const minimumDeviationMinor = Math.min(...deviations);
  const maximumDeviationMinor = Math.max(...deviations);
  return minimumDeviationMinor === maximumDeviationMinor
    ? null
    : { minimumDeviationMinor, maximumDeviationMinor };
}

export function monthlyAdjustmentForGoal(periods: ForecastPeriod[], targetBalanceMinor: number, monthStart: string): number | null {
  const monthIndex = periods.findIndex((period) => period.month_start === monthStart);
  if (!Number.isSafeInteger(targetBalanceMinor) || targetBalanceMinor < 0 || monthIndex < 0) return null;
  const baselineBalance = periods[monthIndex].predicted_ending_balance_minor;
  if (!Number.isSafeInteger(baselineBalance)) return null;
  const difference = targetBalanceMinor - baselineBalance;
  return difference > 0 ? Math.ceil(difference / (monthIndex + 1)) : Math.floor(difference / (monthIndex + 1));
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
};

export function computeForecastInsights(periods: ForecastPeriod[], startingBalance: number, scenarioMonthlyAdjustmentMinor = 0): ForecastInsights {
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
  };
}
