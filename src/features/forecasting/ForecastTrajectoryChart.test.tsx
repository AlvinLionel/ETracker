import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ForecastTrajectoryChart } from "./ForecastTrajectoryChart";
import type { ForecastHistoryMonth, ForecastPeriod } from "./api/forecasting";

const period = (month: string, ending: number): ForecastPeriod => ({ month_start: month, predicted_income_minor: 100000, predicted_expense_minor: 50000, predicted_subscription_minor: 10000, predicted_savings_minor: 5000, predicted_ending_balance_minor: ending, planned_income_minor: null, planned_expense_minor: null, planned_savings_minor: null, evaluation: null });
const periods = [period("2026-12-01", 350000), period("2027-01-01", 400000)];
const history: ForecastHistoryMonth[] = [
  { month_start: "2026-09-01", ending_balance_minor: 240000, net_flow_minor: 20000 },
  { month_start: "2026-10-01", ending_balance_minor: 300000, net_flow_minor: 60000 },
];
const table = () => screen.getByRole("table", { name: /Actual history and deterministic forecast values/ });

describe("ForecastTrajectoryChart", () => {
  it("plots actual history, today and the forecast on one timeline", () => {
    render(<ForecastTrajectoryChart periods={periods} history={history} startingBalance={300000} historyEnd="2026-10-31" currency="KES" />);
    const rows = within(table()).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(5);
    expect(rows.map((row) => within(row).getAllByRole("cell")[0].textContent)).toEqual(["Actual", "Actual", "Today", "Forecast", "Forecast"]);
    expect(screen.getByText(/Actual balance, past 2 months/)).toBeInTheDocument();
  });
  it("uses income less expenses for forecast net flow without subtracting subscriptions again", () => {
    render(<ForecastTrajectoryChart periods={periods} startingBalance={300000} historyEnd="2026-10-31" currency="KES" />);
    const forecastRow = within(table()).getAllByRole("row")[2];
    expect(forecastRow).toHaveTextContent("KES 500.00");
    expect(forecastRow).not.toHaveTextContent("KES 350.00");
  });
  it("still renders for snapshots saved before history existed", () => {
    render(<ForecastTrajectoryChart periods={periods} startingBalance={300000} historyEnd="2026-10-31" currency="KES" />);
    expect(within(table()).getAllByRole("row")).toHaveLength(4);
    expect(screen.queryByText(/Actual balance, past/)).not.toBeInTheDocument();
  });
  it("shows a readout with the what-if balance when navigating by keyboard", () => {
    render(<ForecastTrajectoryChart periods={periods} history={history} startingBalance={300000} historyEnd="2026-10-31" currency="KES" scenarioMonthlyAdjustmentMinor={-10000} />);
    const readout = screen.getByTestId("forecast-readout");
    expect(readout).toHaveTextContent(/Hover or tap/);
    const region = screen.getByRole("region", { name: /Forecast balance and cash flow chart/ });
    fireEvent.keyDown(region, { key: "ArrowRight" });
    expect(readout).toHaveTextContent("Today");
    fireEvent.keyDown(region, { key: "ArrowRight" });
    expect(readout).toHaveTextContent(/Forecast/);
    expect(readout).toHaveTextContent(/KES\s?3,?500\.00/);
    expect(readout).toHaveTextContent(/What-if.*KES\s?3,?400\.00/);
    fireEvent.keyDown(region, { key: "Escape" });
    expect(readout).toHaveTextContent(/Hover or tap/);
  });
  it("marks the lowest projected point only for a dip that recovers", () => {
    const svgText = (list: ForecastPeriod[]) => { const { container, unmount } = render(<ForecastTrajectoryChart periods={list} startingBalance={300000} historyEnd="2026-10-31" currency="KES" />); const text = container.querySelector("svg")?.textContent ?? ""; unmount(); return text; };
    expect(svgText([period("2026-12-01", 250000), period("2027-01-01", 200000), period("2027-02-01", 260000)])).toMatch(/Lowest/);
    expect(svgText([period("2026-12-01", 250000), period("2027-01-01", 200000)])).not.toMatch(/Lowest/);
    expect(svgText(periods)).not.toMatch(/Lowest/);
  });
  it("shows a historical range and overlays planned and evaluated net flow", () => {
    const evaluated = {
      ...period("2026-12-01", 350000),
      planned_income_minor: 90000,
      planned_expense_minor: 70000,
      evaluation: { actual_income_minor: 80000, actual_expense_minor: 65000, actual_savings_minor: 0, income_variance_minor: -20000, expense_variance_minor: 15000, savings_variance_minor: -5000, limitations: [] },
    };
    const observedHistory: ForecastHistoryMonth[] = [
      { month_start: "2026-09-01", ending_balance_minor: 240000, net_flow_minor: 20000, income_minor: 100000, expense_minor: 50000 },
      { month_start: "2026-10-01", ending_balance_minor: 300000, net_flow_minor: 60000, income_minor: 80000, expense_minor: 50000 },
      { month_start: "2026-11-01", ending_balance_minor: 300000, net_flow_minor: 0, income_minor: 120000, expense_minor: 30000 },
    ];
    render(<ForecastTrajectoryChart periods={[evaluated]} history={observedHistory} startingBalance={300000} historyEnd="2026-11-30" currency="KES" />);
    expect(screen.getByText(/Observed min\/max range \(not probability\)/)).toBeInTheDocument();
    const forecastRow = within(table()).getAllByRole("row").find((row) => row.textContent?.includes("Dec 26"));
    expect(forecastRow).toHaveTextContent("KES 200.00");
    const region = screen.getByRole("region", { name: /Forecast balance and cash flow chart/ });
    fireEvent.keyDown(region, { key: "ArrowRight" });
    fireEvent.keyDown(region, { key: "ArrowRight" });
    fireEvent.keyDown(region, { key: "ArrowRight" });
    expect(screen.getByTestId("forecast-readout")).toHaveTextContent(/Planned net flow.*KES 200\.00/);
    expect(screen.getByTestId("forecast-readout")).toHaveTextContent(/Actual net flow.*KES 150\.00/);
  });
});
