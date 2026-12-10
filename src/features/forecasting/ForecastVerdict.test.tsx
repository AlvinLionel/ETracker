import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ForecastVerdict } from "./ForecastVerdict";
import type { ForecastPeriod } from "./api/forecasting";

const period = (month: string, ending: number): ForecastPeriod => ({ month_start: month, predicted_income_minor: 100000, predicted_expense_minor: 60000, predicted_subscription_minor: 10000, predicted_savings_minor: 0, predicted_ending_balance_minor: ending, planned_income_minor: null, planned_expense_minor: null, planned_savings_minor: null, evaluation: null });
const range = { lowMonthlyMinor: -30000, highMonthlyMinor: 30000, weakestMonthStart: "2026-07-01", strongestMonthStart: "2026-08-01" };

describe("ForecastVerdict range line", () => {
  it("warns when an ordinary weak month pattern would push the balance below zero even though the average does not", () => {
    render(<ForecastVerdict periods={[period("2026-12-01", 20000), period("2027-01-01", 30000)]} startingBalance={10000} currency="KES" observedRange={range} />);
    expect(screen.getByRole("region", { name: "Forecast summary" })).toHaveTextContent(/If every month went like Jul 26, your weakest recent month, the balance would drop below zero in Dec 26\./);
  });
  it("otherwise states the range the balance could end in", () => {
    render(<ForecastVerdict periods={[period("2026-12-01", 340000), period("2027-01-01", 380000)]} startingBalance={300000} currency="KES" observedRange={range} />);
    expect(screen.getByRole("region", { name: "Forecast summary" })).toHaveTextContent(/end Jan 27 between KES 3,200\.00 and KES 4,400\.00/);
  });
  it("says nothing about a range without one", () => {
    render(<ForecastVerdict periods={[period("2026-12-01", 340000)]} startingBalance={300000} currency="KES" />);
    expect(screen.getByRole("region", { name: "Forecast summary" })).not.toHaveTextContent(/weakest/);
  });
});
