import { describe, expect, it } from "vitest";
import type { ForecastAssumptions, ForecastPeriod } from "./api/forecasting";
import { computeForecastInsights, computeObservedRange, periodNetFlow } from "./forecastInsights";

const period = (month: string, income: number, expense: number, ending: number): ForecastPeriod => ({ month_start: month, predicted_income_minor: income, predicted_expense_minor: expense, predicted_subscription_minor: 10000, predicted_savings_minor: 5000, predicted_ending_balance_minor: ending, planned_income_minor: null, planned_expense_minor: null, planned_savings_minor: null, evaluation: null });

describe("forecast insights", () => {
  it("does not subtract subscriptions or savings again from net flow", () => {
    expect(periodNetFlow(period("2026-12-01", 100000, 50000, 350000))).toBe(50000);
  });
  it("reports growth with the lowest point at today", () => {
    const result = computeForecastInsights([period("2026-12-01", 100000, 50000, 350000), period("2027-01-01", 100000, 50000, 400000)], 300000);
    expect(result).toMatchObject({ trend: "growing", monthlyNet: 50000, endingBalance: 400000, lowestBalance: 300000, lowestMonthStart: null, firstNegativeMonthStart: null, startsNegative: false });
  });
  it("finds the first month that ends below zero and the lowest month", () => {
    const result = computeForecastInsights([period("2026-12-01", 20000, 70000, 50000), period("2027-01-01", 20000, 70000, 0), period("2027-02-01", 20000, 70000, -50000), period("2027-03-01", 20000, 70000, -100000)], 100000);
    expect(result.firstNegativeMonthStart).toBe("2027-02-01");
    expect(result.lowestMonthStart).toBe("2027-03-01");
    expect(result.trend).toBe("declining");
  });
  it("applies the what-if adjustment cumulatively per month", () => {
    const result = computeForecastInsights([period("2026-12-01", 100000, 90000, 110000), period("2027-01-01", 100000, 90000, 120000)], 100000, -30000);
    expect(result.points.map((point) => point.balance)).toEqual([80000, 60000]);
    expect(result.points.map((point) => point.baseBalance)).toEqual([110000, 120000]);
    expect(result.monthlyNet).toBe(-20000);
    expect(result.trend).toBe("declining");
  });
  it("flags a negative balance today", () => {
    expect(computeForecastInsights([period("2026-12-01", 100000, 50000, -50000)], -100000).startsNegative).toBe(true);
  });
  it("handles an empty outlook", () => {
    expect(computeForecastInsights([], 12345)).toMatchObject({ endingBalance: 12345, lowestBalance: 12345, trend: "flat" });
  });
});

const expenses = [60000, 60000, 90000, 30000, 60000, 60000];
const assumptions = (over: Partial<ForecastAssumptions> = {}): ForecastAssumptions => ({
  history_start: "2026-05-01", history_end: "2026-10-31", active_months_with_activity: 6, average_income_minor: 100000, average_non_subscription_expense_minor: 60000, normalized_active_subscription_minor: 10000, average_savings_contribution_minor: 0, starting_balance_minor: 300000,
  history: expenses.map((expense, index) => ({ month_start: `2026-${String(index + 5).padStart(2, "0")}-01`, ending_balance_minor: 0, net_flow_minor: 0, income_minor: 100000, expense_minor: expense })),
  ...over,
});

describe("observed range", () => {
  it("measures the weakest and strongest month against the six-month average, income and expenses together", () => {
    expect(computeObservedRange(assumptions())).toEqual({ lowMonthlyMinor: -30000, highMonthlyMinor: 30000, weakestMonthStart: "2026-07-01", strongestMonthStart: "2026-08-01" });
  });
  it("is unavailable with too little activity, missing monthly flows or no spread", () => {
    expect(computeObservedRange(assumptions({ active_months_with_activity: 2 }))).toBeNull();
    expect(computeObservedRange(assumptions({ history: undefined }))).toBeNull();
    expect(computeObservedRange(assumptions({ history: assumptions().history!.map((month) => ({ ...month, income_minor: null })) }))).toBeNull();
    expect(computeObservedRange(assumptions({ history: assumptions().history!.map((month) => ({ ...month, expense_minor: 60000 })) }))).toBeNull();
  });
  it("widens the weak and strong cases by one month of spread per month and finds when the weak case goes negative", () => {
    const range = computeObservedRange(assumptions());
    const result = computeForecastInsights([period("2026-12-01", 100000, 60000, 140000), period("2027-01-01", 100000, 60000, 180000), period("2027-02-01", 100000, 60000, 220000)], 100000, 0, range);
    expect(result.weakCaseEnding).toBe(130000);
    expect(result.strongCaseEnding).toBe(310000);
    expect(result.firstNegativeWeakCaseMonthStart).toBeNull();
    const tight = computeForecastInsights([period("2026-12-01", 100000, 60000, 40000), period("2027-01-01", 100000, 60000, 40000)], 10000, 0, range);
    expect(tight.firstNegativeWeakCaseMonthStart).toBe("2027-01-01");
    expect(computeForecastInsights([period("2026-12-01", 100000, 60000, 140000)], 100000).weakCaseEnding).toBeNull();
  });
});
