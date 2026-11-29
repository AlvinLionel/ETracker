import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DailyTrendChart, DashboardCashFlowChart } from "./AnalyticsCharts";
import type { AnalyticsPoint } from "./api/analytics";

const points: AnalyticsPoint[] = Array.from({ length: 50 }, (_, index) => {
  const date = new Date(Date.UTC(2026, 9, 1 + index)).toISOString().slice(0, 10);
  return { period: date, income_minor: index % 5 === 0 ? 120_000 : 0, expense_minor: index % 3 === 0 ? 35_000 : 0, refund_minor: 0 };
});

describe("cash flow charts", () => {
  it("plots daily income and expenses as two lines on a month-marked axis", () => {
    const { container } = render(<DashboardCashFlowChart points={points} currency="KES" />);
    expect(screen.getByRole("img", { name: /Daily income and expenses from/ })).toBeInTheDocument();
    expect(container.querySelectorAll("polyline")).toHaveLength(2);
    expect(screen.getByRole("table", { name: "Daily income and gross expenses in KES" })).toBeInTheDocument();
  });

  it("zooms to a clicked location and resets when clicking outside the chart", () => {
    const { container } = render(<DailyTrendChart points={points} currency="KES" />);
    const svg = screen.getByRole("img", { name: /Daily income, expenses, refunds and net cash flow/ });
    vi.spyOn(svg, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: 1200, bottom: 340, width: 1200, height: 340, toJSON: () => ({}) });
    fireEvent.click(screen.getByRole("slider", { name: /click to zoom/ }), { clientX: 600 });
    expect(screen.getByText(/Zoomed to/)).toBeInTheDocument();
    expect(svg).toHaveAttribute("aria-label", expect.stringContaining("through"));
    fireEvent.click(container.firstElementChild!);
    expect(screen.queryByText(/Zoomed to/)).not.toBeInTheDocument();
  });
});
