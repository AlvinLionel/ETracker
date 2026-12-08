import { describe, expect, it } from "vitest";
import type { ForecastHistoryMonth, ForecastPeriod } from "./api/forecasting";
import { computeForecastInsights, computeObservedFlowRange, monthlyAdjustmentForGoal, periodNetFlow } from "./forecastInsights";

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
  it("uses observed monthly income and expenses to derive a non-probabilistic range", () => {
    const history: ForecastHistoryMonth[] = [
      { month_start: "2026-09-01", ending_balance_minor: 0, net_flow_minor: 0, income_minor: 100000, expense_minor: 50000 },
      { month_start: "2026-10-01", ending_balance_minor: 0, net_flow_minor: 0, income_minor: 80000, expense_minor: 50000 },
      { month_start: "2026-11-01", ending_balance_minor: 0, net_flow_minor: 0, income_minor: 120000, expense_minor: 30000 },
    ];
    const forecast = [period("2026-12-01", 100000, 50000, 350000), period("2027-01-01", 100000, 50000, 400000)];
    expect(computeObservedFlowRange(history, forecast)).toEqual({ minimumDeviationMinor: -30000, maximumDeviationMinor: 30000 });
    expect(computeObservedFlowRange(history.map(({ income_minor: _income, expense_minor: _expense, ...month }) => month), forecast)).toBeNull();
    expect(computeObservedFlowRange(history.map((month) => ({ ...month, income_minor: 100000, expense_minor: 50000 })), forecast)).toBeNull();
  });
  it("calculates a constant monthly adjustment for a selected target month", () => {
    const forecast = [period("2026-12-01", 100000, 50000, 350000), period("2027-01-01", 100000, 50000, 400000)];
    expect(monthlyAdjustmentForGoal(forecast, 440000, "2027-01-01")).toBe(20000);
    expect(monthlyAdjustmentForGoal(forecast, 360000, "2027-01-01")).toBe(-20000);
    expect(monthlyAdjustmentForGoal(forecast, 100000, "2028-01-01")).toBeNull();
    expect(monthlyAdjustmentForGoal(forecast, -1, "2027-01-01")).toBeNull();
  });
});
