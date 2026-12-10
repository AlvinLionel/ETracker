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
    expect(readout).toHaveTextContent("KES 3,500.00");
    expect(readout).toHaveTextContent(/What-if.*KES 3,400\.00/);
    fireEvent.keyDown(region, { key: "Escape" });
    expect(readout).toHaveTextContent(/Hover or tap/);
  });
  it("exposes planned and evaluated net flow in the accessible readout and table", () => {
    const evaluated = {
      ...periods[0],
      planned_income_minor: 120000,
      planned_expense_minor: 70000,
      evaluation: {
        actual_income_minor: 110000,
        actual_expense_minor: 80000,
        actual_savings_minor: 5000,
        income_variance_minor: 10000,
        expense_variance_minor: -10000,
        savings_variance_minor: 0,
        limitations: [],
      },
    };
    render(<ForecastTrajectoryChart periods={[evaluated]} startingBalance={300000} historyEnd="2026-10-31" currency="KES" />);
    const region = screen.getByRole("region", { name: /Forecast balance and cash flow chart/ });
    fireEvent.keyDown(region, { key: "ArrowRight" });
    fireEvent.keyDown(region, { key: "ArrowRight" });
    const readout = screen.getByTestId("forecast-readout");
    expect(readout).toHaveTextContent("Planned net flow +KES 500.00");
    expect(readout).toHaveTextContent("Actual net flow +KES 300.00");
    expect(within(table()).getByRole("columnheader", { name: "Planned net flow" })).toBeInTheDocument();
    expect(within(table()).getAllByRole("row")[2]).toHaveTextContent("KES 500.00");
    expect(within(table()).getAllByRole("row")[2]).toHaveTextContent("KES 300.00");
  });
  it("marks the lowest projected point only for a dip that recovers", () => {
    const svgText = (list: ForecastPeriod[]) => { const { container, unmount } = render(<ForecastTrajectoryChart periods={list} startingBalance={300000} historyEnd="2026-10-31" currency="KES" />); const text = container.querySelector("svg")?.textContent ?? ""; unmount(); return text; };
    expect(svgText([period("2026-12-01", 250000), period("2027-01-01", 200000), period("2027-02-01", 260000)])).toMatch(/Lowest/);
    expect(svgText([period("2026-12-01", 250000), period("2027-01-01", 200000)])).not.toMatch(/Lowest/);
    expect(svgText(periods)).not.toMatch(/Lowest/);
  });
  it("draws an observed-range band centred on the line being viewed and lists it in the table", () => {
    const range = { lowMonthlyMinor: -30000, highMonthlyMinor: 30000, weakestMonthStart: "2026-07-01", strongestMonthStart: "2026-08-01" };
    const { container, rerender } = render(<ForecastTrajectoryChart periods={periods} startingBalance={300000} historyEnd="2026-10-31" currency="KES" observedRange={range} />);
    expect(screen.getByText(/Range if every month matched your weakest or strongest recent month/)).toBeInTheDocument();
    expect(within(table()).getByRole("columnheader", { name: "Observed range" })).toBeInTheDocument();
    const rows = within(table()).getAllByRole("row");
    expect(rows[2]).toHaveTextContent("KES 3,200.00 to KES 3,800.00");
    expect(rows[3]).toHaveTextContent("KES 3,400.00 to KES 4,600.00");
    expect(container.querySelectorAll("polygon")).toHaveLength(2); // balance area + range band
    rerender(<ForecastTrajectoryChart periods={periods} startingBalance={300000} historyEnd="2026-10-31" currency="KES" scenarioMonthlyAdjustmentMinor={-10000} observedRange={range} />);
    expect(within(table()).getAllByRole("row")[2]).toHaveTextContent("KES 3,100.00 to KES 3,700.00");
  });
  it("omits the band entirely when there is no observed range", () => {
    render(<ForecastTrajectoryChart periods={periods} startingBalance={300000} historyEnd="2026-10-31" currency="KES" />);
    expect(screen.queryByRole("columnheader", { name: "Observed range" })).not.toBeInTheDocument();
    expect(screen.queryByText(/weakest or strongest recent month/)).not.toBeInTheDocument();
  });
});
